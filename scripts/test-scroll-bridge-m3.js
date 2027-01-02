#!/usr/bin/env node
'use strict';

/**
 * M3 测试：WS 客户端 / MSMP 客户端与适配器 / RCON+SMP 生命周期接线 / 事件去重 / 能力动态解锁。
 * 运行：node scripts/test-scroll-bridge-m3.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');
const crypto = require('crypto');

const config = require('../bridge/config.js');
const { encodePacket, decodePackets } = require('../bridge/adapters/rcon.js');
const { createSmpClient, createSmpAdapter } = require('../bridge/adapters/smp.js');
const ScrollEngine = require('../scroll-engine.js');

let passed = 0;
async function test(name, fn) {
    try {
        await fn();
        passed++;
        console.log(`  [PASS] ${name}`);
    } catch (err) {
        console.error(`  [FAIL] ${name}`);
        console.error('        ', err && err.stack ? err.stack : err);
        process.exitCode = 1;
    }
}

function encodeServerFrame(text) {
    const payload = Buffer.from(text, 'utf8');
    let header;
    if (payload.length < 126) {
        header = Buffer.from([0x81, payload.length]);
    } else if (payload.length < 65536) {
        header = Buffer.alloc(4);
        header[0] = 0x81; header[1] = 126; header.writeUInt16BE(payload.length, 2);
    } else {
        header = Buffer.alloc(10);
        header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(payload.length), 2);
    }
    return Buffer.concat([header, payload]);
}

function parseClientFrames(buf) {
    const texts = [];
    let rest = buf;
    while (rest.length >= 2) {
        const b0 = rest[0], b1 = rest[1];
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let len = b1 & 0x7f;
        let offset = 2;
        if (len === 126) { if (rest.length < 4) break; len = rest.readUInt16BE(2); offset = 4; }
        else if (len === 127) { if (rest.length < 10) break; len = Number(rest.readBigUInt64BE(2)); offset = 10; }
        let maskKey = null;
        if (masked) { if (rest.length < offset + 4) break; maskKey = rest.slice(offset, offset + 4); offset += 4; }
        if (rest.length < offset + len) break;
        let payload = rest.slice(offset, offset + len);
        if (maskKey) {
            const out = Buffer.allocUnsafe(payload.length);
            for (let i = 0; i < payload.length; i++) out[i] = payload[i] ^ maskKey[i % 4];
            payload = out;
        }
        rest = rest.slice(offset + len);
        if (opcode === 0x1) texts.push(payload.toString('utf8'));
        else if (opcode === 0x8) { /* close */ }
    }
    return { texts, rest };
}

const SCHEMA = {
    protocolVersion: '3.1.0',
    methods: [
        { name: 'minecraft:players', params: [] },
        { name: 'minecraft:players/kick', params: [{ name: 'kick' }] },
        { name: 'minecraft:server/status', params: [] },
        { name: 'minecraft:server/save', params: [{ name: 'flush' }] },
        { name: 'minecraft:server/stop', params: [] },
        { name: 'minecraft:server/system_message', params: [{ name: 'message' }, { name: 'overlay' }, { name: 'receivingPlayers' }] },
        { name: 'minecraft:gamerules', params: [] },
        { name: 'minecraft:gamerules/update', params: [{ name: 'gamerule' }] },
        { name: 'minecraft:serversettings/difficulty', params: [] },
        { name: 'minecraft:serversettings/motd', params: [] },
        { name: 'minecraft:serversettings/motd/set', params: [{ name: 'motd' }] }
    ],
    notifications: [
        { name: 'minecraft:notification/players/joined' },
        { name: 'minecraft:notification/players/left' },
        { name: 'minecraft:notification/server/started' },
        { name: 'minecraft:notification/server/stopping' },
        { name: 'minecraft:notification/server/saved' }
    ]
};

function startMockMsmp({ secret, schema = SCHEMA }) {
    const calls = [];
    const sockets = new Set();
    const server = http.createServer();
    server.on('upgrade', (req, socket) => {
        if (req.headers['authorization'] !== `Bearer ${secret}`) {
            socket.write('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n');
            socket.destroy();
            return;
        }
        const key = req.headers['sec-websocket-key'];
        const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
        socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
        sockets.add(socket);
        let buf = Buffer.alloc(0);
        socket.on('data', (chunk) => {
            buf = Buffer.concat([buf, chunk]);
            const { texts, rest } = parseClientFrames(buf);
            buf = rest;
            for (const text of texts) {
                let msg;
                try { msg = JSON.parse(text); } catch (_) { continue; }
                calls.push(msg);
                let result;
                switch (msg.method) {
                    case 'rpc.discover': result = schema; break;
                    case 'minecraft:players': result = [{ id: '11111111-1111-1111-1111-111111111111', name: 'Steve' }]; break;
                    case 'minecraft:server/status': result = { started: true, players: [{ id: '11111111-1111-1111-1111-111111111111', name: 'Steve' }], version: { name: '26.3', protocol: 774 } }; break;
                    case 'minecraft:gamerules': result = [{ key: 'keep_inventory', value: 'true' }, { key: 'mob_griefing', value: 'false' }]; break;
                    case 'minecraft:gamerules/update': result = { key: msg.params && msg.params[0] && msg.params[0].key, value: msg.params && msg.params[0] && msg.params[0].value }; break;
                    case 'minecraft:server/system_message': result = { sent: true }; break;
                    case 'minecraft:server/save': result = { saving: true }; break;
                    case 'minecraft:server/stop': result = { stopping: true }; break;
                    case 'minecraft:players/kick': result = { kicked: [] }; break;
                    case 'minecraft:serversettings/difficulty': result = { difficulty: 'normal' }; break;
                    case 'minecraft:serversettings/motd': result = { motd: 'Hello' }; break;
                    case 'minecraft:serversettings/motd/set': result = { motd: msg.params && msg.params[0] && msg.params[0].motd }; break;
                    default: {
                        socket.write(encodeServerFrame(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } })));
                        continue;
                    }
                }
                socket.write(encodeServerFrame(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })));
            }
        });
        socket.on('close', () => sockets.delete(socket));
        socket.on('error', () => sockets.delete(socket));
    });
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            resolve({
                server,
                port: server.address().port,
                calls,
                notify(method, params) {
                    const frame = encodeServerFrame(JSON.stringify({ jsonrpc: '2.0', method, params }));
                    for (const s of sockets) { try { s.write(frame); } catch (_) {} }
                },
                close() { for (const s of sockets) { try { s.destroy(); } catch (_) {} } return new Promise(r => server.close(r)); }
            });
        });
    });
}

function startMockRcon({ password }) {
    const commands = [];
    const server = net.createServer((socket) => {
        let buf = Buffer.alloc(0);
        socket.on('data', (chunk) => {
            buf = Buffer.concat([buf, chunk]);
            const { packets, rest } = decodePackets(buf);
            buf = rest;
            for (const p of packets) {
                if (p.type === 3) {
                    socket.write(encodePacket(p.body === password ? p.id : -1, 2, ''));
                } else if (p.type === 2) {
                    commands.push(p.body);
                    socket.write(encodePacket(p.id, 0, 'ok'));
                }
            }
        });
    });
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            resolve({ server, port: server.address().port, commands, close() { return new Promise(r => server.close(r)); } });
        });
    });
}

async function waitFor(cond, timeoutMs = 3000, interval = 50) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (await cond()) return true;
        await new Promise(r => setTimeout(r, interval));
    }
    return false;
}

(async () => {
    console.log('== MSMP client/adapter ==');
    const secret = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcd'.slice(0, 40);
    const msmp = await startMockMsmp({ secret });
    await test('smp client: bearer auth, discover, buildParams from schema, notifications', async () => {
        const client = createSmpClient({ host: '127.0.0.1', port: msmp.port, secret, autoReconnect: false });
        await client.connect();
        const info = await client.discover();
        assert.strictEqual(info.protocolVersion, '3.1.0');
        assert.ok(client.hasMethod('minecraft:players'));
        assert.ok(client.hasNotification('minecraft:notification/players/joined'));

        const notifications = [];
        client.on('notification', (msg) => notifications.push(msg));
        msmp.notify('minecraft:notification/players/joined', [{ id: 'abc', name: 'Steve' }]);
        await waitFor(() => notifications.length > 0, 1000);
        assert.strictEqual(notifications[0].method, 'minecraft:notification/players/joined');

        // schema 驱动的位置参数：message / overlay 按顺序输出；未提供的可选尾参省略
        await client.call('minecraft:server/system_message', { message: { text: 'hi' }, overlay: false });
        const call = msmp.calls.filter(c => c.method === 'minecraft:server/system_message').pop();
        assert.ok(Array.isArray(call.params));
        assert.deepStrictEqual(call.params, [{ text: 'hi' }, false]);

        // 未知方法 → CAPABILITY_UNAVAILABLE
        await assert.rejects(() => client.call('minecraft:not/exist'), err => err.code === 'CAPABILITY_UNAVAILABLE');
        client.close();
    });

    await test('smp adapter: capability mapping from discover + method wrappers', async () => {
        const client = createSmpClient({ host: '127.0.0.1', port: msmp.port, secret, autoReconnect: false });
        await client.connect();
        await client.discover();
        const adapter = createSmpAdapter({ client, instanceId: 'test' });
        const caps = adapter.computeCapabilities();
        for (const cap of ['players.list', 'players.kick', 'server.status', 'server.save', 'server.stop', 'messages.send', 'messages.actionbar', 'world.gamerules.get', 'world.gamerules.set', 'server.settings', 'events.player.join', 'events.player.quit', 'events.server.start', 'events.server.stop', 'events.server.saved']) {
            assert.ok(caps.has(cap), `missing cap ${cap}`);
        }
        const players = await adapter.listPlayers();
        assert.deepStrictEqual(players.map(p => p.name), ['Steve']);
        const rules = await adapter.gamerules();
        assert.strictEqual(rules.keep_inventory, 'true');
        await adapter.updateGamerule('mob_griefing', true);
        const upd = msmp.calls.filter(c => c.method === 'minecraft:gamerules/update').pop();
        assert.deepStrictEqual(upd.params, [{ key: 'mob_griefing', value: true }]);
        const st = await adapter.status();
        assert.strictEqual(st.version.name, '26.3');
        assert.strictEqual(await adapter.getSetting('difficulty'), 'normal');
        assert.deepStrictEqual(adapter.settingsMethodKeys().sort(), ['difficulty', 'motd']);
        client.close();
    });

    await test('smp wrong secret rejected (401)', async () => {
        const client = createSmpClient({ host: '127.0.0.1', port: msmp.port, secret: 'wrong', autoReconnect: false, requestTimeoutMs: 1000 });
        await assert.rejects(() => client.connect(), /MSMP 连接失败/);
        client.close();
    });

    console.log('== engine bridge lifecycle (RCON + MSMP) ==');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m3-'));
    const instDir = path.join(tmpRoot, 'instances', 'test');
    fs.mkdirSync(instDir, { recursive: true });
    fs.writeFileSync(path.join(instDir, 'server.properties'), [
        'server-port=25565',
        'management-server-secret=' + secret,
        'level-name=world'
    ].join('\n'), 'utf8');
    // 预注入配置，再用 mock 端口覆盖 rcon/management port
    await config.ensureRconConfig(instDir);
    await config.ensureManagementConfig(instDir);
    const rconMock = await startMockRcon({ password: config.readState(instDir).rcon.password });
    const stateJson = config.readState(instDir);
    stateJson.management.port = msmp.port;
    stateJson.rcon.port = rconMock.port;
    config.writeState(instDir, stateJson);
    // 连到 mock rcon 端口：修改 server.properties 中 rcon.port 以匹配 state？runtime 用 state 中端口
    // ensureRconConfig 读取 state 端口，所以直接改 state 即可（连接逻辑读 state）

    // scrolls
    const scrollDir = path.join(instDir, 'scrolls', 'sem3');
    fs.mkdirSync(scrollDir, { recursive: true });
    fs.writeFileSync(path.join(scrollDir, 'scroll.json'), JSON.stringify({
        id: 'sem3', apiVersion: '1', requires: ['players.list'],
        optional: ['world.gamerules.get', 'server.settings', 'messages.send', 'players.position'],
        name: 'M3 语义', main: 'index.js', enabled: true,
        permissions: ['command', 'events', 'players', 'storage', 'schedule']
    }));
    fs.writeFileSync(path.join(scrollDir, 'index.js'), `
module.exports = async function(scroll) {
    global.__m3ctx = scroll;
    global.__m3events = [];
    scroll.events.on('player.join', (e) => global.__m3events.push(['join', e]));
    scroll.events.on('server.saved', (e) => global.__m3events.push(['saved', e]));
    scroll.events.on('player.death', (e) => global.__m3events.push(['death', e]));
    return { destroy: async () => {} };
};
`);

    const stdinWrites = [];
    const fakeStdin = { destroyed: false, writable: true, on() {}, write(s) { stdinWrites.push(String(s).trim()); return true; } };
    const instState = {
        status: 'running',
        process: { stdin: fakeStdin, killed: false },
        onlinePlayers: new Set(),
        detectedVersion: { mc: '26.3', loader: 'Paper' }
    };
    const engine = new ScrollEngine({
        projectRoot: tmpRoot,
        instancesDir: path.join(tmpRoot, 'instances'),
        getInstanceDir: (id) => path.join(tmpRoot, 'instances', id),
        getInstances: () => [{ id: 'test' }],
        instancesState: new Map([['test', instState]]),
        getActiveInstanceId: () => 'test',
        appendLog: () => {}
    });
    await engine.loadInstanceScrolls('test');
    const ctx = global.__m3ctx;

    await test('connectInstanceBridge attaches RCON + MSMP and unlocks capabilities', async () => {
        await engine.connectInstanceBridge('test', { smpRetries: 3, rconRetries: 3 });
        const ok = await waitFor(() => {
            const st = engine.getBridgeStatus('test');
            return st.smp.connected && st.rcon.connected;
        }, 4000);
        assert.ok(ok, 'bridge did not connect: ' + JSON.stringify(engine.getBridgeStatus('test')));
        const st = engine.getBridgeStatus('test');
        assert.strictEqual(st.native, true);
        assert.strictEqual(st.smp.protocolVersion, '3.1.0');
        assert.ok(st.smp.methods.includes('minecraft:players'));
        assert.ok(st.capabilities.includes('world.gamerules.get'));
        assert.ok(st.capabilities.includes('server.settings'));
        assert.strictEqual(ctx.capabilities.has('world.gamerules.get'), true);
        assert.strictEqual(ctx.capabilities.has('server.settings'), true);
        assert.strictEqual(ctx.capabilities.has('players.position'), true); // RCON data get 兜底
        assert.strictEqual(ctx.mc.version, '26.3');
    });

    await test('semantic API routes to MSMP / RCON', async () => {
        const players = await ctx.players.list();
        assert.deepStrictEqual(players.map(p => p.name), ['Steve']);
        const st = await ctx.server.status();
        assert.strictEqual(st.started, true);
        assert.strictEqual(st.version.name, '26.3');
        const rules = await ctx.world.gamerules();
        assert.strictEqual(rules.mob_griefing, 'false');
        await ctx.world.setGamerule('keep_inventory', false);
        await ctx.messages.send('@a', 'smp hello');
        const sysCall = msmp.calls.filter(c => c.method === 'minecraft:server/system_message').pop();
        assert.ok(sysCall, 'expected mp system_message call');
        assert.strictEqual(sysCall.params[1], false);
        assert.deepStrictEqual(sysCall.params[0], { literal: 'smp hello' });

        const settings = await ctx.server.settings();
        assert.strictEqual(settings.difficulty, 'normal');
        await ctx.server.setSetting('motd', 'Updated');

        // RCON 路径：玩家动作
        await ctx.players.give('Steve', 'minecraft:bread', 3);
        await waitFor(() => rconMock.commands.some(c => c.includes('give Steve minecraft:bread 3')), 1500);
        assert.ok(rconMock.commands.some(c => c.includes('give Steve minecraft:bread 3')), 'expected rcon give: ' + JSON.stringify(rconMock.commands));
        await ctx.server.save(true);
        assert.ok(msmp.calls.some(c => c.method === 'minecraft:server/save'), 'expected smp save');
    });

    await test('notifications feed semantic events; log/notification duplicates deduped', async () => {
        global.__m3events.length = 0;
        msmp.notify('minecraft:notification/players/joined', [{ id: '22222222-2222-2222-2222-222222222222', name: 'Alex' }]);
        await waitFor(() => global.__m3events.some(e => e[0] === 'join'), 1500);
        assert.strictEqual(global.__m3events.filter(e => e[0] === 'join').length, 1);
        // 同一玩家经日志路径再次 join → 应被去重
        engine.handlePlayerJoin('test', 'Alex', 'Alex joined the game');
        await new Promise(r => setTimeout(r, 100));
        assert.strictEqual(global.__m3events.filter(e => e[0] === 'join').length, 1);
        // saved 通知
        msmp.notify('minecraft:notification/server/saved', []);
        await waitFor(() => global.__m3events.some(e => e[0] === 'saved'), 1500);
        assert.ok(global.__m3events.some(e => e[0] === 'saved'));
        // 死亡仍走日志
        engine.handleConsoleLog('test', '[12:00:00] [Server thread/INFO]: Alex tried to swim in lava');
        const death = global.__m3events.find(e => e[0] === 'death');
        assert.ok(death && death[1].reasonCode === 'lava');
    });

    await test('fallback: closeInstanceBridge disconnects and capabilities downgrade', async () => {
        engine.closeInstanceBridge('test');
        const st = engine.getBridgeStatus('test');
        assert.strictEqual(st.native, false);
        assert.strictEqual(st.smp.connected, false);
        assert.strictEqual(st.rcon.connected, false);
        // 卷轴语义 API 仍可用（降级到 legacy 能力层）
        assert.strictEqual(await ctx.capabilities.has('players.list'), true);
        assert.strictEqual(ctx.capabilities.has('world.gamerules.get'), false);
        await assert.rejects(() => ctx.world.gamerules(), err => err.code === 'CAPABILITY_UNAVAILABLE');
    });

    await test('reconnect reuses runtime so loaded scroll context regains capabilities', async () => {
        const runtimeBefore = engine.getBridgeRuntime('test');
        await engine.connectInstanceBridge('test', { smpRetries: 3, rconRetries: 3 });
        const ok = await waitFor(() => {
            const st = engine.getBridgeStatus('test');
            return st.smp.connected && st.rcon.connected;
        }, 4000);
        assert.ok(ok, 'bridge did not reconnect: ' + JSON.stringify(engine.getBridgeStatus('test')));
        assert.strictEqual(engine.getBridgeRuntime('test'), runtimeBefore, 'connect must not replace runtime bound to loaded scrolls');
        assert.strictEqual(ctx.capabilities.has('world.gamerules.get'), true);
        assert.strictEqual(ctx.capabilities.has('scoreboard.read'), true);
        assert.strictEqual(ctx.capabilities.has('world.entities.query'), true);
        const rules = await ctx.world.gamerules();
        assert.strictEqual(rules.mob_griefing, 'false');
    });

    engine.closeInstanceBridge('test');
    engine.unloadInstance('test');
    await msmp.close();
    await rconMock.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });

    console.log(`\n通过 ${passed} 项测试`);
    if (process.exitCode) process.exit(process.exitCode);
})();
