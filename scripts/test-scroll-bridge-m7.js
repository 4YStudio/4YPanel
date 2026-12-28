#!/usr/bin/env node
'use strict';

/**
 * M7 测试：第一层（MSMP）完整覆盖 + 所有开放接口的能力/层级登记完整性。
 * 运行：node scripts/test-scroll-bridge-m7.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const bridge = require('../bridge');
const config = require('../bridge/config.js');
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

const SCHEMA = {
    protocolVersion: '3.1.0',
    methods: [
        { name: 'minecraft:players', params: [] },
        { name: 'minecraft:server/status', params: [] },
        { name: 'minecraft:server/system_message', params: [{ name: 'message' }, { name: 'overlay' }, { name: 'receivingPlayers' }] },
        { name: 'minecraft:gamerules', params: [] },
        { name: 'minecraft:serversettings/pvp', params: [] },
        { name: 'minecraft:serversettings/pvp/set', params: [{ name: 'pvp' }] },
        { name: 'minecraft:serversettings/hardcore', params: [] },
        { name: 'minecraft:serversettings/difficulty', params: [] },
        { name: 'minecraft:serversettings/max_players', params: [] },
        { name: 'minecraft:serversettings/max_players/set', params: [{ name: 'max' }] },
        { name: 'minecraft:allowlist', params: [] },
        { name: 'minecraft:allowlist/add', params: [{ name: 'add' }] },
        { name: 'minecraft:allowlist/remove', params: [{ name: 'remove' }] },
        { name: 'minecraft:allowlist/clear', params: [] },
        { name: 'minecraft:operators', params: [] },
        { name: 'minecraft:operators/add', params: [{ name: 'add' }] },
        { name: 'minecraft:operators/remove', params: [{ name: 'remove' }] },
        { name: 'minecraft:operators/clear', params: [] },
        { name: 'minecraft:bans', params: [] },
        { name: 'minecraft:bans/add', params: [{ name: 'add' }] },
        { name: 'minecraft:bans/remove', params: [{ name: 'remove' }] },
        { name: 'minecraft:bans/clear', params: [] },
        { name: 'minecraft:ip_bans', params: [] },
        { name: 'minecraft:ip_bans/add', params: [{ name: 'add' }] },
        { name: 'minecraft:ip_bans/remove', params: [{ name: 'remove' }] },
        { name: 'minecraft:ip_bans/clear', params: [] }
    ],
    notifications: [
        { name: 'minecraft:notification/players/joined' },
        { name: 'minecraft:notification/players/left' },
        { name: 'minecraft:notification/server/started' },
        { name: 'minecraft:notification/server/stopping' },
        { name: 'minecraft:notification/server/saving' },
        { name: 'minecraft:notification/server/saved' },
        { name: 'minecraft:notification/server/status' },
        { name: 'minecraft:notification/server/activity' },
        { name: 'minecraft:notification/gamerules/updated' },
        { name: 'minecraft:notification/operators/added' },
        { name: 'minecraft:notification/operators/removed' },
        { name: 'minecraft:notification/world/upgrade_started' },
        { name: 'minecraft:notification/world/upgrade_progress' },
        { name: 'minecraft:notification/world/upgrade_finished' },
        { name: 'minecraft:notification/world/upgrade_failed' }
    ]
};

function startMockMsmp({ secret, schema = SCHEMA }) {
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
                switch (msg.method) {
                    case 'rpc.discover': result = schema; break;
                    case 'minecraft:players': result = [{ id: '11111111-1111-1111-1111-111111111111', name: 'Steve' }]; break;
                    case 'minecraft:server/status': result = { started: true, players: [], version: { name: '26.3', protocol: 774 } }; break;
                    case 'minecraft:gamerules': result = []; break;
                    case 'minecraft:server/system_message': result = { sent: true }; break;
                    case 'minecraft:serversettings/pvp': result = { pvp: true }; break;
                    case 'minecraft:serversettings/hardcore': result = { hardcore: false }; break;
                    case 'minecraft:serversettings/difficulty': result = { difficulty: 'normal' }; break;
                    case 'minecraft:serversettings/max_players': result = { max_players: 20 }; break;
                    case 'minecraft:serversettings/max_players/set': result = { max_players: msg.params && msg.params[0] }; break;
                    case 'minecraft:serversettings/pvp/set': result = { pvp: msg.params && msg.params[0] }; break;
                    case 'minecraft:allowlist': result = [{ id: 'u1', name: 'Steve' }]; break;
                    case 'minecraft:allowlist/add': result = [{ id: 'u2', name: 'Alex' }]; break;
                    case 'minecraft:operators': result = [{ player: { id: 'u1', name: 'Steve' }, level: 4 }]; break;
                    case 'minecraft:operators/add': result = [{ player: { id: 'u2', name: 'Alex' }, level: 4 }]; break;
                    case 'minecraft:bans': result = [{ player: { id: 'u3', name: 'Griefer' } }]; break;
                    case 'minecraft:bans/add': result = [{ player: { id: 'u4', name: 'Bad' } }]; break;
                    case 'minecraft:ip_bans': result = [{ ip: '127.0.0.1' }]; break;
                    case 'minecraft:ip_bans/add': result = [{ ip: '10.0.0.5' }]; break;
                    default:
                        if (/clear$/.test(msg.method)) result = [];
                        else if (/remove$/.test(msg.method)) result = [];
                        else {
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

(async () => {
    console.log('== capability registry completeness ==');
    await test('every catalog capability has a layer mapping and every context capability check is in catalog', () => {
        const catalogIds = new Set(bridge.CAPABILITY_IDS);
        for (const id of catalogIds) {
            const layers = bridge.getSupportedLayers(id);
            assert.ok(layers.length > 0, `capability ${id} missing layer mapping`);
            for (const l of layers) {
                assert.ok(['msmp', 'rcon', 'sampler', 'files', 'legacy', 'extension', 'native'].includes(l), `invalid layer ${l} for ${id}`);
            }
        }
        // 每个层至少覆盖一个能力
        for (const layer of ['msmp', 'rcon', 'sampler', 'files', 'legacy', 'extension', 'native']) {
            assert.ok(bridge.getLayerCapabilities(layer).length > 0, `layer ${layer} has no capabilities`);
        }
        // 开放接口中的能力检查必须全部登记在能力目录
        const ctxSrc = fs.readFileSync(path.join(__dirname, '..', 'bridge', 'context.js'), 'utf8');
        const capsUsed = [...ctxSrc.matchAll(/ensure\('([^']+)'\)/g)].map(m => m[1]);
        assert.ok(capsUsed.length > 10);
        for (const cap of capsUsed) {
            assert.ok(catalogIds.has(cap), `context ensure() uses unknown capability: ${cap}`);
            assert.ok(bridge.getSupportedLayers(cap).length > 0, `used capability ${cap} has no layer mapping`);
        }
    });
    await test('MSMP layer maps all MSMP-native capabilities', () => {
        const msmpCaps = bridge.getLayerCapabilities('msmp');
        for (const expected of ['players.list', 'players.kick', 'server.status', 'server.save', 'server.stop', 'server.settings',
            'server.allowlist', 'server.operators', 'server.bans', 'server.ip_bans',
            'messages.send', 'messages.actionbar', 'world.gamerules.get', 'world.gamerules.set',
            'events.player.join', 'events.player.quit', 'events.server.saving', 'events.server.saved']) {
            assert.ok(msmpCaps.includes(expected), `msmp layer missing ${expected}`);
        }
    });

    console.log('== MSMP adapter full coverage ==');
    const secret = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcd'.slice(0, 40);
    const msmp = await startMockMsmp({ secret });
    await test('smp adapter: management capabilities + calls + params', async () => {
        const client = createSmpClient({ host: '127.0.0.1', port: msmp.port, secret, autoReconnect: false });
        await client.connect();
        await client.discover();
        const adapter = createSmpAdapter({ client, instanceId: 'test' });
        const caps = adapter.computeCapabilities();
        for (const cap of ['server.allowlist', 'server.operators', 'server.bans', 'server.ip_bans', 'server.settings', 'events.server.saving']) {
            assert.ok(caps.has(cap), `smp adapter missing ${cap}`);
        }
        const al = await adapter.allowlist();
        assert.deepStrictEqual(al.map(p => p.name), ['Steve']);
        await adapter.allowlistAdd('Alex');
        const addCall = msmp.calls.filter(c => c.method === 'minecraft:allowlist/add').pop();
        assert.deepStrictEqual(addCall.params, [[{ name: 'Alex' }]]);
        await adapter.allowlistRemove('Steve');
        await adapter.allowlistClear();
        await adapter.operators();
        await adapter.operatorsAdd('Alex');
        await adapter.operatorsRemove('Alex');
        await adapter.operatorsClear();
        await adapter.bans();
        await adapter.bansAdd('Griefer');
        await adapter.bansRemove('Griefer');
        await adapter.bansClear();
        await adapter.ipBans();
        await adapter.ipBansAdd('10.0.0.5');
        await adapter.ipBansRemove('10.0.0.5');
        await adapter.ipBansClear();
        assert.deepStrictEqual(adapter.settingsMethodKeys().sort(), ['difficulty', 'hardcore', 'max_players', 'pvp']);
        assert.strictEqual(await adapter.getSetting('pvp'), true);
        assert.strictEqual(await adapter.getSetting('hardcore'), false);
        client.close();
    });

    console.log('== runtime/context MSMP-first routing ==');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m7-'));
    const instDir = path.join(tmpRoot, 'instances', 'test');
    fs.mkdirSync(instDir, { recursive: true });
    fs.writeFileSync(path.join(instDir, 'server.properties'), 'server-port=25565\nmanagement-server-secret=' + secret + '\n', 'utf8');
    await config.ensureManagementConfig(instDir);
    const stateJson = config.readState(instDir);
    stateJson.management.port = msmp.port;
    config.writeState(instDir, stateJson);

    const scrollDir = path.join(instDir, 'scrolls', 'm7');
    fs.mkdirSync(scrollDir, { recursive: true });
    fs.writeFileSync(path.join(scrollDir, 'scroll.json'), JSON.stringify({
        id: 'm7', apiVersion: '1',
        requires: ['commands.register', 'messages.send'],
        optional: ['server.allowlist', 'server.operators', 'server.bans', 'server.settings',
            'events.server.saving', 'events.server.status', 'events.server.activity',
            'events.server.management', 'events.world.gamerules', 'events.world.upgrade'],
        name: 'M7', main: 'index.js', enabled: true,
        permissions: ['command', 'events']
    }));
    fs.writeFileSync(path.join(scrollDir, 'index.js'), `
module.exports = async function(scroll) {
    global.__m7ctx = scroll;
    global.__m7events = [];
    global.__m7extra = [];
    scroll.events.on('server.saving', (e) => global.__m7events.push(e));
    for (const name of ['server.status','server.activity','server.management','world.gamerules.updated','world.upgrade']) {
        scroll.events.on(name, (e) => global.__m7extra.push([name, e]));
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
    const ctx = global.__m7ctx;
    await engine.connectInstanceBridge('test', { smpRetries: 3, rconRetries: 0 });
    const connected = await waitFor(() => engine.getBridgeStatus('test').smp.connected, 4000);
    assert.ok(connected, 'MSMP did not connect: ' + JSON.stringify(engine.getBridgeStatus('test')));

    await test('server management APIs routed to MSMP', async () => {
        for (const cap of ['server.allowlist', 'server.operators', 'server.bans', 'server.ip_bans', 'server.settings', 'events.server.saving']) {
            assert.strictEqual(ctx.capabilities.has(cap), true, `capability ${cap} not enabled`);
        }
        const list = await ctx.server.allowlist.list();
        assert.deepStrictEqual(list.map(x => x.name), ['Steve']);
        const added = await ctx.server.allowlist.add('Alex');
        assert.ok(Array.isArray(added));
        await ctx.server.allowlist.remove('Steve');
        await ctx.server.allowlist.clear();
        await ctx.server.operators.list();
        await ctx.server.operators.add({ name: 'Alex', level: 3 });
        await ctx.server.operators.remove('Alex');
        await ctx.server.bans.list();
        await ctx.server.bans.add({ name: 'Griefer', reason: 'grief' });
        await ctx.server.bans.remove('Griefer');
        await ctx.server.ipBans.add('10.0.0.5');
        await ctx.server.ipBans.remove('10.0.0.5');
        assert.ok(msmp.calls.some(c => c.method === 'minecraft:allowlist/add'));
        assert.ok(msmp.calls.some(c => c.method === 'minecraft:operators/add'));
        assert.ok(msmp.calls.some(c => c.method === 'minecraft:bans/add'));
        assert.ok(msmp.calls.some(c => c.method === 'minecraft:ip_bans/add'));
    });

    await test('server.settings dynamically exposes discovered keys (pvp/hardcore/difficulty)', async () => {
        const settings = await ctx.server.settings();
        assert.strictEqual(settings.pvp, true);
        assert.strictEqual(settings.hardcore, false);
        assert.strictEqual(settings.difficulty, 'normal');
        assert.strictEqual(settings.max_players, 20);
        assert.strictEqual(await ctx.server.getSetting('pvp'), true);
        await ctx.server.setSetting('pvp', false);
        const setCall = msmp.calls.filter(c => c.method === 'minecraft:serversettings/pvp/set').pop();
        assert.deepStrictEqual(setCall.params, [false]);
        // 参数名与设置键不同的情况（max_players/set 的参数名是 max）也必须构造 [50]
        await ctx.server.setSetting('max_players', 50);
        const maxCall = msmp.calls.filter(c => c.method === 'minecraft:serversettings/max_players/set').pop();
        assert.deepStrictEqual(maxCall.params, [50]);
    });

    await test('server.saving event from MSMP notification and legacy log fallback', async () => {
        global.__m7events.length = 0;
        msmp.notify('minecraft:notification/server/saving', []);
        await waitFor(() => global.__m7events.length > 0, 1500);
        assert.ok(global.__m7events.length >= 1);
        await new Promise(r => setTimeout(r, 1600)); // 越过去重窗口
        global.__m7events.length = 0;
        engine.handleConsoleLog('test', '[12:00:00] [Server thread/INFO]: Saving the game (this may take a moment!)');
        await waitFor(() => global.__m7events.length > 0, 1000);
        assert.ok(global.__m7events.length >= 1, 'expected legacy log server.saving event');
    });

    await test('plain messages go through MSMP (literal schema); rich/styled messages fall back to commands', async () => {
        const beforeSmp = msmp.calls.filter(c => c.method === 'minecraft:server/system_message').length;
        await ctx.messages.send('@a', 'plain hello');
        const sysCalls = msmp.calls.filter(c => c.method === 'minecraft:server/system_message');
        assert.strictEqual(sysCalls.length, beforeSmp + 1);
        assert.deepStrictEqual(sysCalls[sysCalls.length - 1].params[0], { literal: 'plain hello' });
        assert.strictEqual(sysCalls[sysCalls.length - 1].params[1], false);

        await ctx.messages.send('Steve', 'hi steve');
        const sysCalls2 = msmp.calls.filter(c => c.method === 'minecraft:server/system_message');
        assert.deepStrictEqual(sysCalls2[sysCalls2.length - 1].params, [{ literal: 'hi steve' }, false, [{ name: 'Steve' }]]);

        const beforeRich = msmp.calls.filter(c => c.method === 'minecraft:server/system_message').length;
        stdinWrites.length = 0;
        await ctx.messages.send('@a', { text: 'rich', color: 'gold' });
        await ctx.messages.actionbar('@a', '§agreen bar');
        await new Promise(r => setTimeout(r, 50));
        assert.strictEqual(msmp.calls.filter(c => c.method === 'minecraft:server/system_message').length, beforeRich, 'rich content must not use MSMP literal-only system_message');
        assert.ok(stdinWrites.some(c => c.includes('tellraw @a') && c.includes('rich')), JSON.stringify(stdinWrites));
        assert.ok(stdinWrites.some(c => c.includes('title @a actionbar') && c.includes('green')), JSON.stringify(stdinWrites));

        await ctx.messages.actionbar('@a', 'plain bar');
        const sysCalls3 = msmp.calls.filter(c => c.method === 'minecraft:server/system_message');
        assert.strictEqual(sysCalls3[sysCalls3.length - 1].params[1], true);
        assert.deepStrictEqual(sysCalls3[sysCalls3.length - 1].params[0], { literal: 'plain bar' });
    });

    await test('all documented MSMP notifications map to semantic events', async () => {
        global.__m7extra.length = 0;
        msmp.notify('minecraft:notification/server/status', [{ started: true, players: [] }]);
        msmp.notify('minecraft:notification/server/activity', []);
        msmp.notify('minecraft:notification/gamerules/updated', [{ key: 'pvp', value: false }]);
        msmp.notify('minecraft:notification/operators/added', [{ player: { name: 'Alex' }, level: 4 }]);
        msmp.notify('minecraft:notification/world/upgrade_progress', [{ progress: 0.5 }]);
        await waitFor(() => global.__m7extra.length >= 5, 1500);
        const names = global.__m7extra.map(x => x[0]);
        assert.ok(names.includes('server.status'));
        assert.ok(names.includes('server.activity'));
        assert.ok(names.includes('world.gamerules.updated'));
        assert.ok(names.includes('server.management'));
        assert.ok(names.includes('world.upgrade'));
        const statusEv = global.__m7extra.find(x => x[0] === 'server.status')[1];
        assert.ok(statusEv.status && statusEv.status.started === true);
        const mgmtEv = global.__m7extra.find(x => x[0] === 'server.management')[1];
        assert.strictEqual(mgmtEv.group, 'operators');
        assert.strictEqual(mgmtEv.action, 'added');
        const upgradeEv = global.__m7extra.find(x => x[0] === 'world.upgrade')[1];
        assert.strictEqual(upgradeEv.phase, 'progress');
        assert.strictEqual(upgradeEv.progress, 0.5);
    });

    await test('MSMP version gate + player validation + missing method capability error', async () => {
        const { supportsMsmpVersion, SmpAdapter } = require('../bridge/adapters/smp.js');
        assert.strictEqual(supportsMsmpVersion('1.20.4'), false);
        assert.strictEqual(supportsMsmpVersion('1.21.8'), false);
        assert.strictEqual(supportsMsmpVersion('1.21.9'), true);
        assert.strictEqual(supportsMsmpVersion('26.3'), true);
        assert.strictEqual(supportsMsmpVersion(null), true);
        await assert.rejects(() => ctx.players.kick('Steve', 'bad\nop @a'), err => err.code === 'INVALID_ARGUMENT');
        // 适配器层对不存在的子方法给出明确 CAPABILITY_UNAVAILABLE
        const client = createSmpClient({ host: '127.0.0.1', port: msmp.port, secret, autoReconnect: false });
        await client.connect();
        await client.discover();
        const adapter = createSmpAdapter({ client, instanceId: 'test' });
        adapter.computeCapabilities();
        await assert.rejects(() => adapter._call('players.kick', 'minecraft:not/exist', {}), err => err.code === 'CAPABILITY_UNAVAILABLE');
        await assert.rejects(() => adapter.allowlistAdd('bad\nname'), err => err.code === 'INVALID_ARGUMENT');
        client.close();
    });

    await test('cleanup', () => {
        engine.closeInstanceBridge('test');
        engine.unloadInstance('test');
    });

    await msmp.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    console.log(`\n通过 ${passed} 项测试`);
    if (process.exitCode) process.exit(process.exitCode);
})();
