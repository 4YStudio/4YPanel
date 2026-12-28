#!/usr/bin/env node
'use strict';

/**
 * M10 测试：第四层（ExtensionAdapter：自定义命名空间 + 社区扩展命令通道 + 扩展事件/能力）。
 * 运行：node scripts/test-scroll-bridge-m10.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const config = require('../bridge/config.js');
const { createSmpClient, createSmpAdapter } = require('../bridge/adapters/smp.js');
const { createExtensionAdapter, flattenResult, normalizeWeatherName } = require('../bridge/adapters/extension.js');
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
    if (payload.length < 126) header = Buffer.from([0x81, payload.length]);
    else { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 126; header.writeUInt16BE(payload.length, 2); }
    return Buffer.concat([header, payload]);
}
function parseClientFrames(buf) {
    const texts = []; let rest = buf;
    while (rest.length >= 2) {
        const b0 = rest[0], b1 = rest[1];
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let len = b1 & 0x7f, offset = 2;
        if (len === 126) { if (rest.length < 4) break; len = rest.readUInt16BE(2); offset = 4; }
        else if (len === 127) { if (rest.length < 10) break; len = Number(rest.readBigUInt64BE(2)); offset = 10; }
        let maskKey = null;
        if (masked) { if (rest.length < offset + 4) break; maskKey = rest.slice(offset, offset + 4); offset += 4; }
        if (rest.length < offset + len) break;
        let payload = rest.slice(offset, offset + len);
        if (maskKey) { const out = Buffer.allocUnsafe(payload.length); for (let i = 0; i < payload.length; i++) out[i] = payload[i] ^ maskKey[i % 4]; payload = out; }
        rest = rest.slice(offset + len);
        if (opcode === 0x1) texts.push(payload.toString('utf8'));
    }
    return { texts, rest };
}

function startMockMsmp({ secret, schema, respond }) {
    const calls = [];
    const sockets = new Set();
    const server = http.createServer();
    server.on('upgrade', (req, socket) => {
        if (req.headers['authorization'] !== `Bearer ${secret}`) {
            socket.write('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n'); socket.destroy(); return;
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
                let msg; try { msg = JSON.parse(text); } catch (_) { continue; }
                calls.push(msg);
                let result;
                if (msg.method === 'rpc.discover') result = schema;
                else result = respond ? respond(msg) : { ok: true };
                if (result instanceof Error) {
                    socket.write(encodeServerFrame(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: result.message } })));
                } else {
                    socket.write(encodeServerFrame(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })));
                }
            }
        });
        socket.on('close', () => sockets.delete(socket));
        socket.on('error', () => sockets.delete(socket));
    });
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
        server, port: server.address().port, calls,
        notify(method, params) {
            const frame = encodeServerFrame(JSON.stringify({ jsonrpc: '2.0', method, params }));
            for (const s of sockets) { try { s.write(frame); } catch (_) {} }
        },
        close() { for (const s of sockets) { try { s.destroy(); } catch (_) {} } return new Promise(r => server.close(r)); }
    })));
}

async function waitFor(cond, timeoutMs = 3000, interval = 40) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) { if (await cond()) return true; await new Promise(r => setTimeout(r, interval)); }
    return false;
}

const EXT_SCHEMA = {
    protocolVersion: '3.1.0',
    methods: [
        { name: '4ypanel:command/run', params: [{ name: 'command' }] },
        { name: '4ypanel:world/weather', params: [] },
        { name: '4ypanel:world/time', params: [] },
        { name: '4ypanel:players/state', params: [] },
        { name: 'minecraft:server/system_message', params: [{ name: 'message' }, { name: 'overlay' }] }
    ],
    notifications: [
        { name: '4ypanel:notification/player/bed_enter' },
        { name: '4ypanel:notification/player/bed_leave' },
        { name: '4ypanel:notification/world/time' },
        { name: '4ypanel:notification/world/weather' },
        { name: '4ypanel:notification/player/chat' },
        { name: '4ypanel:notification/player/death' },
        { name: '4ypanel:notification/player/advancement' }
    ]
};

function createExtResponder(record) {
    return (msg) => {
        if (msg.method === '4ypanel:world/weather') return { weather: 'rain' };
        if (msg.method === '4ypanel:world/time') return { time: 13000 };
        if (msg.method === '4ypanel:players/state') {
            return [{
                id: 'u1', name: 'Steve', pos: { x: 5.5, y: 64, z: -1 }, dimension: 'minecraft:the_nether',
                health: 20, gameMode: 'survival', food: 18, level: 7
            }];
        }
        if (msg.method === '4ypanel:command/run') {
            const raw = msg.params && msg.params[0];
            const command = typeof raw === 'string' ? raw : (raw && raw.command) || '';
            if (record) record.commands.push(command);
            if (command.startsWith('scoreboard players get Steve shop')) {
                return { messages: [{ text: 'Steve has 42 [shop]' }] };
            }
            if (command.startsWith('list')) return { messages: [{ text: 'There are 1 of a max of 20 players online: Steve' }] };
            if (command.startsWith('time query')) return { messages: [{ text: 'The time is 8000' }] };
            return { messages: [{ text: 'ok' }] };
        }
        if (msg.method === 'minecraft:server/system_message') return { sent: true };
        return { ok: true };
    };
}

(async () => {
    console.log('== extension adapter unit ==');
    const secret = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcd'.slice(0, 40);
    const mock = await startMockMsmp({ secret, schema: EXT_SCHEMA, respond: createExtResponder(null) });

    await test('detects 4ypanel custom namespace capabilities, methods and notifications', async () => {
        const client = createSmpClient({ host: '127.0.0.1', port: mock.port, secret, autoReconnect: false });
        await client.connect();
        await client.discover();
        const adapter = createExtensionAdapter({ client, instanceId: 'test' });
        const caps = adapter.computeCapabilities();
        for (const cap of ['world.weather.get', 'world.time.get', 'players.position', 'players.health',
            'players.game_mode.read', 'players.food', 'players.xp',
            'events.player.bed_events', 'events.world.time', 'events.world.weather',
            'events.player.chat', 'events.player.death', 'events.player.advancement']) {
            assert.ok(caps.has(cap), `missing extension cap ${cap}`);
        }
        assert.strictEqual(adapter.supportsCommand, true);
        assert.strictEqual(await adapter.getWeather(), 'rain');
        assert.strictEqual(await adapter.getWorldTime(), 13000);
        const states = await adapter.getPlayersState();
        assert.strictEqual(states[0].name, 'Steve');
        assert.deepStrictEqual(states[0].pos, { x: 5.5, y: 64, z: -1 });
        assert.strictEqual(states[0].dimension, 'the_nether');
        assert.strictEqual(states[0].health, 20);
        assert.strictEqual(states[0].gameMode, 'survival');
        assert.strictEqual(states[0].food, 18);
        assert.strictEqual(states[0].level, 7);
        const run = await adapter.runCommand('scoreboard players get Steve shop');
        assert.strictEqual(run.ok, true);
        assert.strictEqual(run.output, 'Steve has 42 [shop]');
        client.close();
    });

    await test('community extension detection: msmpenhanced:command/run + text flatten', async () => {
        const schema = {
            protocolVersion: '3.1.0',
            methods: [{ name: 'msmpenhanced:command/run', params: [{ name: 'command' }] }],
            notifications: []
        };
        const m2 = await startMockMsmp({
            secret, schema,
            respond: (msg) => {
                if (msg.method === 'msmpenhanced:command/run') {
                    return { messages: [{ text: 'Hello world', bold: true }] };
                }
                return { ok: true };
            }
        });
        const client = createSmpClient({ host: '127.0.0.1', port: m2.port, secret, autoReconnect: false });
        await client.connect();
        await client.discover();
        const adapter = createExtensionAdapter({ client, instanceId: 'test' });
        adapter.computeCapabilities();
        assert.strictEqual(adapter.commandMethod, 'msmpenhanced:command/run');
        const res = await adapter.runCommand('say hi');
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.output, 'Hello world');
        client.close();
        await m2.close();
    });
    await test('helper flatten / weather normalization', () => {
        assert.strictEqual(flattenResult({ messages: [{ text: 'A', extra: [{ text: 'B' }] }, 'C'] }), 'AB\nC');
        assert.strictEqual(flattenResult({ output: 'out' }), 'out');
        assert.strictEqual(normalizeWeatherName('thunderstorm'), 'thunder');
        assert.strictEqual(normalizeWeatherName({ weather: 'snow' }), 'rain');
        assert.strictEqual(normalizeWeatherName('CLEAR'), 'clear');
    });

    console.log('== engine integration (extension over MSMP, no RCON / no sampler) ==');
    const mockRecord = { commands: [] };
    const mock2 = await startMockMsmp({ secret, schema: EXT_SCHEMA, respond: createExtResponder(mockRecord) });
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m10-'));
    const instDir = path.join(tmpRoot, 'instances', 'test');
    fs.mkdirSync(instDir, { recursive: true });
    fs.writeFileSync(path.join(instDir, 'server.properties'), 'server-port=25565\nmanagement-server-secret=' + secret + '\n', 'utf8');
    await config.ensureManagementConfig(instDir);
    const stateJson = config.readState(instDir);
    stateJson.management.port = mock2.port;
    config.writeState(instDir, stateJson);

    const scrollDir = path.join(instDir, 'scrolls', 'm10');
    fs.mkdirSync(scrollDir, { recursive: true });
    fs.writeFileSync(path.join(scrollDir, 'scroll.json'), JSON.stringify({
        id: 'm10', apiVersion: '1',
        requires: ['commands.register', 'messages.send'],
        optional: ['world.weather.get', 'world.time.get', 'players.position', 'players.health',
            'players.food', 'players.xp', 'players.game_mode.read', 'scoreboard.read',
            'events.player.bed_events', 'events.world.time', 'events.world.weather',
            'events.player.chat', 'events.player.death', 'events.player.advancement'],
        name: 'M10', main: 'index.js', enabled: true, permissions: ['command', 'events', 'players']
    }));
    fs.writeFileSync(path.join(scrollDir, 'index.js'), `
module.exports = async function(scroll) {
    global.__m10ctx = scroll;
    global.__m10events = [];
    for (const name of ['player.bed_enter','player.bed_leave','world.time','world.weather',
        'player.chat','player.death','player.advancement']) {
        scroll.events.on(name, (e) => global.__m10events.push([name, e]));
    }
    return { destroy: async () => {} };
};
`);
    const stdinWrites = [];
    const instState = {
        status: 'running',
        process: { stdin: { destroyed: false, writable: true, on() {}, write(s) { stdinWrites.push(String(s).trim()); return true; } }, killed: false },
        onlinePlayers: new Set(['Steve']),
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
    const ctx = global.__m10ctx;
    await engine.connectInstanceBridge('test', { smpRetries: 3, rconRetries: 0 });
    const connected = await waitFor(() => engine.getBridgeStatus('test').smp.connected, 4000);
    assert.ok(connected, 'MSMP did not connect: ' + JSON.stringify(engine.getBridgeStatus('test')));

    await test('extension capabilities & status exposed; commands/queries routed through extension', async () => {
        const st = engine.getBridgeStatus('test');
        assert.strictEqual(st.extension.connected, true);
        assert.strictEqual(st.extension.commandChannel, true);
        assert.ok(st.extension.capabilities.includes('world.weather.get'));
        for (const cap of ['world.weather.get', 'world.time.get', 'players.position', 'players.health', 'players.game_mode.read',
            'players.food', 'players.xp', 'scoreboard.read', 'events.player.bed_events', 'events.world.time', 'events.world.weather']) {
            assert.strictEqual(ctx.capabilities.has(cap), true, `missing ctx cap ${cap}`);
        }
        // 扩展字段查询（无 RCON、无采样器）
        assert.strictEqual(await ctx.world.weather.get(), 'rain');
        const t = await ctx.world.time.get();
        assert.strictEqual(t, 13000);
        const p = await ctx.players.get('Steve');
        assert.deepStrictEqual(p.pos, { x: 5.5, y: 64, z: -1 });
        assert.strictEqual(p.dimension, 'the_nether');
        assert.strictEqual(p.health, 20);
        assert.strictEqual(p.gameMode, 'survival');
        assert.strictEqual(p.food, 18);
        assert.strictEqual(p.level, 7);

        // 命令输出查询与动作全部走扩展命令通道（不依赖 RCON/stdin）
        mockRecord.commands.length = 0;
        stdinWrites.length = 0;
        assert.strictEqual(await ctx.world.scoreboard.getScore('shop', 'Steve'), 42);
        await ctx.players.give('Steve', 'minecraft:bread', 2);
        const list = await ctx.players.list();
        assert.deepStrictEqual(list.map(x => x.name), ['Steve']);
        assert.ok(mockRecord.commands.some(c => c.includes('scoreboard players get Steve shop')));
        assert.ok(mockRecord.commands.some(c => c.includes('give Steve minecraft:bread 2')));
        assert.ok(mockRecord.commands.some(c => c === 'list'));
        assert.strictEqual(stdinWrites.some(c => c.includes('give Steve')), false, 'must not use stdin when extension command channel works');
    });

    await test('extension notifications map to semantic events', async () => {
        global.__m10events.length = 0;
        mock2.notify('4ypanel:notification/player/bed_enter', [{ player: { id: 'u1', name: 'Steve' } }]);
        mock2.notify('4ypanel:notification/player/bed_leave', [{ player: { id: 'u1', name: 'Steve' } }]);
        mock2.notify('4ypanel:notification/world/time', [{ time: 14000, day: 3 }]);
        mock2.notify('4ypanel:notification/world/weather', [{ weather: 'thunder' }]);
        mock2.notify('4ypanel:notification/player/chat', [{ player: { name: 'Steve' }, message: 'hi all' }]);
        mock2.notify('4ypanel:notification/player/death', [{ player: { name: 'Steve' }, message: 'Steve fell', reason: 'fall' }]);
        mock2.notify('4ypanel:notification/player/advancement', [{ player: { name: 'Steve' }, advancement: 'Stone Age' }]);
        await waitFor(() => global.__m10events.length >= 7, 1500);
        const names = global.__m10events.map(e => e[0]);
        for (const n of ['player.bed_enter', 'player.bed_leave', 'world.time', 'world.weather',
            'player.chat', 'player.death', 'player.advancement']) {
            assert.ok(names.includes(n), `missing event ${n}: ${JSON.stringify(names)}`);
        }
        const weatherEv = global.__m10events.find(e => e[0] === 'world.weather')[1];
        assert.strictEqual(weatherEv.weather, 'thunder');
        const timeEv = global.__m10events.find(e => e[0] === 'world.time')[1];
        assert.strictEqual(timeEv.time, 14000);
        const deathEv = global.__m10events.find(e => e[0] === 'player.death')[1];
        assert.strictEqual(deathEv.reasonCode, 'fall');
        assert.strictEqual(deathEv.player.name, 'Steve');
    });

    await test('cleanup', () => {
        engine.closeInstanceBridge('test');
        engine.unloadInstance('test');
    });

    await mock.close();
    await mock2.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    console.log(`\n通过 ${passed} 项测试`);
    if (process.exitCode) process.exit(process.exitCode);
})();
