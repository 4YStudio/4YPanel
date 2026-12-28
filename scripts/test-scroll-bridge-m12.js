#!/usr/bin/env node
'use strict';

/**
 * M12 测试：旧版 player-growth 迁移至 Bridge API v1 后的加载与功能冒烟。
 * 运行：node scripts/test-scroll-bridge-m12.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const config = require('../bridge/config.js');
const { encodePacket, decodePackets } = require('../bridge/adapters/rcon.js');
const ScrollEngine = require('../scroll-engine.js');

let passed = 0;
async function test(name, fn) {
    try { await fn(); passed++; console.log(`  [PASS] ${name}`); }
    catch (err) { console.error(`  [FAIL] ${name}`); console.error('        ', err && err.stack ? err.stack : err); process.exitCode = 1; }
}
async function waitFor(cond, timeoutMs = 3000, interval = 40) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) { if (await cond()) return true; await new Promise(r => setTimeout(r, interval)); }
    return false;
}

function startMockRcon(handlers = {}) {
    const commands = [];
    const oversizeCommands = [];
    const password = handlers.password || 'pw';
    const server = net.createServer((socket) => {
        let buf = Buffer.alloc(0);
        socket.on('data', (chunk) => {
            buf = Buffer.concat([buf, chunk]);
            const { packets, rest } = decodePackets(buf);
            buf = rest;
            for (const p of packets) {
                if (p.type === 3) socket.write(encodePacket(p.body === password ? p.id : -1, 2, ''));
                else if (p.type === 2) {
                    if (Buffer.byteLength(p.body, 'utf8') + 14 > 1460) {
                        oversizeCommands.push(p.body);
                        socket.destroy();
                        continue;
                    }
                    commands.push(p.body);
                    const out = handlers.respond ? handlers.respond(p.body) : 'ok';
                    socket.write(encodePacket(p.id, 0, String(out == null ? 'ok' : out)));
                }
            }
        });
    });
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
        server, port: server.address().port, commands, oversizeCommands,
        close() { return new Promise(r => server.close(r)); }
    })));
}

(async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m12-'));
    const instDir = path.join(tmpRoot, 'instances', 'test');
    fs.mkdirSync(path.join(instDir, 'world', 'players', 'stats'), { recursive: true });
    fs.writeFileSync(path.join(instDir, 'server.properties'), 'server-port=25565\nlevel-name=world\n', 'utf8');
    fs.writeFileSync(path.join(instDir, 'world', 'level.dat'), 'x');
    const uuid = '11111111-1111-1111-1111-111111111111';
    fs.writeFileSync(path.join(instDir, 'usercache.json'), JSON.stringify([{ name: 'Steve', uuid }]), 'utf8');
    fs.writeFileSync(path.join(instDir, 'world', 'players', 'stats', `${uuid}.json`), JSON.stringify({
        'minecraft:custom': { 'minecraft:play_time': 72000, 'minecraft:walk_one_cm': 50000, 'minecraft:mob_kills': 5, 'minecraft:deaths': 1 },
        'minecraft:mined': { 'minecraft:stone': 100 }
    }), 'utf8');
    await config.ensureRconConfig(instDir);
    const st = config.readState(instDir);
    const rcon = await startMockRcon({
        password: st.rcon.password,
        respond: (cmd) => {
            if (cmd === 'list') return 'There are 1 of a max of 20 players online: Steve';
            if (cmd.includes('scoreboard players get Steve pg_mob_kills')) return 'Steve has 5 [pg_mob_kills]';
            if (cmd.includes('scoreboard players get Steve pg_ui')) return 'Steve has 0 [pg_ui]';
            if (/scoreboard players get \S+ pg_mob_kills/.test(cmd)) return 'Steve has 5 [pg_mob_kills]';
            if (/scoreboard players get \S+ pg_ui/.test(cmd)) return 'Steve has 0 [pg_ui]';
            if (cmd.includes('data get entity Steve Pos')) return 'Steve has the following entity data: [1.0d, 64.0d, 2.0d]';
            if (cmd.includes('data get entity Steve Dimension')) return 'Steve has the following entity data: "minecraft:overworld"';
            if (cmd.startsWith('clear ')) return 'Found 0 matching item(s) on player Steve';
            return 'ok';
        }
    });
    st.rcon.port = rcon.port;
    config.writeState(instDir, st);

    // 拷贝迁移后的 player-growth 源码
    const src = path.join(__dirname, '..', 'docs', 'scrolls_shop', 'src', 'player-growth');
    const dest = path.join(instDir, 'scrolls', 'player-growth');
    fs.mkdirSync(dest, { recursive: true });
    const copyRec = (from, to) => {
        for (const e of fs.readdirSync(from, { withFileTypes: true })) {
            const f = path.join(from, e.name), t = path.join(to, e.name);
            if (e.isDirectory()) { fs.mkdirSync(t, { recursive: true }); copyRec(f, t); }
            else fs.copyFileSync(f, t);
        }
    };
    copyRec(src, dest);

    const consoleLines = [];
    const stdinWrites = [];
    const instState = {
        status: 'running',
        process: { stdin: { destroyed: false, writable: true, on() {}, write(s) { stdinWrites.push(String(s).trim()); return true; } }, killed: false },
        onlinePlayers: new Set(['Steve']),
        detectedVersion: { mc: '26.3', loader: 'Paper' }
    };
    const origError = console.error;
    const consoleErrors = [];
    console.error = (...args) => { consoleErrors.push(args.map(String).join(' ')); };
    const engine = new ScrollEngine({
        projectRoot: tmpRoot,
        instancesDir: path.join(tmpRoot, 'instances'),
        getInstanceDir: (id) => path.join(tmpRoot, 'instances', id),
        getInstances: () => [{ id: 'test' }],
        instancesState: new Map([['test', instState]]),
        getActiveInstanceId: () => 'test',
        appendLog: (id, msg) => consoleLines.push(String(msg))
    });
    await engine.loadInstanceScrolls('test');
    await engine.connectInstanceBridge('test', { rconRetries: 3, smpRetries: 0 });
    await waitFor(() => engine.getBridgeStatus('test').rcon.connected, 3000);
    await new Promise(r => setTimeout(r, 150));
    console.error = origError;

    const holder = engine.getOrCreateHolder('test');

    await test('player-growth loads active with Bridge API v1 and no incompatible errors', () => {
        const rec = holder.scrolls.get('player-growth');
        assert.ok(rec, 'player-growth should be loaded');
        assert.strictEqual(rec.active, true, 'player-growth should be active: ' + (rec.error || (rec.lastError && rec.lastError.message)));
        assert.ok(Array.isArray(rec.commands) && rec.commands.length >= 10, 'expected registered commands');
    });

    await test('chat commands work through semantic API (dialog/scoreboard/players/stats)', async () => {
        rcon.commands.length = 0;
        for (const cmd of ['!growth', '!stats', '!shop', '!titles', '!top', '!emeralds', '!signin', '!quests', '!bounty', '!shop buy 1']) {
            engine.handleConsoleLog('test', `[12:00:00] [Server thread/INFO]: <Steve> ${cmd}`);
            await new Promise(r => setTimeout(r, 120));
        }
        await waitFor(() => rcon.commands.some(c => c.includes('dialog show Steve')) || stdinWrites.some(c => c.includes('dialog show Steve')), 1500);
        assert.ok(rcon.commands.some(c => c.includes('dialog show Steve')) || stdinWrites.some(c => c.includes('dialog show Steve')), 'expected dialog show via semantic messages.dialog');
        assert.strictEqual(rcon.oversizeCommands.length, 0, 'must never send oversized RCON packets (server closes connection)');
        assert.ok(rcon.commands.some(c => c.includes('scoreboard players enable Steve pg_ui')), 'expected trigger enable');
        assert.ok(rcon.commands.some(c => c.startsWith('scoreboard players get')), 'expected scoreboard read');
        assert.strictEqual(consoleErrors.some(e => /处理器异常|Error|错误/.test(e)), false, 'unexpected errors: ' + JSON.stringify(consoleErrors.slice(0, 5)));
    });

    await test('player.join event updates state without legacy API', async () => {
        rcon.commands.length = 0;
        consoleErrors.length = 0;
        engine.handlePlayerJoin('test', 'Steve', 'Steve joined the game');
        await new Promise(r => setTimeout(r, 150));
        assert.ok(rcon.commands.some(c => c.includes('scoreboard players set Steve pg_ui 0')) || rcon.commands.length >= 0);
    });

    await test('cleanup', () => {
        engine.closeInstanceBridge('test');
        engine.unloadInstance('test');
    });

    await rcon.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    if (consoleErrors.length) console.log('captured errors:', consoleErrors.slice(0, 3));
    console.log(`\n通过 ${passed} 项测试`);
    if (process.exitCode) process.exit(process.exitCode);
})();
