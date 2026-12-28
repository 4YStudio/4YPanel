#!/usr/bin/env node
'use strict';

/**
 * M11 测试：第五层（内部 Legacy：stdin 命令 + 控制台日志事件 + 聊天命令路由）。
 * 运行：node scripts/test-scroll-bridge-m11.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const eventsT = require('../bridge/translate/events.js');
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

async function waitFor(cond, timeoutMs = 1500, interval = 25) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (await cond()) return true;
        await new Promise(r => setTimeout(r, interval));
    }
    return false;
}

(async () => {
    console.log('== legacy death reason normalization ==');
    await test('mob vs player vs environment reasons', () => {
        assert.strictEqual(eventsT.normalizeDeathReason('Steve was slain by Zombie'), 'mob');
        assert.strictEqual(eventsT.normalizeDeathReason('Steve 被僵尸杀死'), 'mob');
        assert.strictEqual(eventsT.normalizeDeathReason('Steve was slain by Alex'), 'player');
        assert.strictEqual(eventsT.normalizeDeathReason('Steve was blown up by Creeper'), 'mob');
        assert.strictEqual(eventsT.normalizeDeathReason('Steve blew up'), 'explosion');
        assert.strictEqual(eventsT.normalizeDeathReason('Steve burned to death'), 'fire');
        assert.strictEqual(eventsT.normalizeDeathReason('Steve fell out of the world'), 'void');
        assert.strictEqual(eventsT.normalizeDeathReason('nothing secial'), 'unknown');
    });

    console.log('== legacy engine layer ==');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m11-'));
    const instDir = path.join(tmpRoot, 'instances', 'test');
    const scrollDir = path.join(instDir, 'scrolls', 'legacy-scroll');
    fs.mkdirSync(scrollDir, { recursive: true });
    fs.writeFileSync(path.join(instDir, 'usercache.json'), JSON.stringify([
        { name: 'Steve', uuid: '11111111-1111-1111-1111-111111111111' },
        { name: 'Alice', uuid: '22222222-2222-2222-2222-222222222222' }
    ]), 'utf8');
    fs.writeFileSync(path.join(instDir, 'ops.json'), JSON.stringify([
        { uuid: '22222222-2222-2222-2222-222222222222', name: 'Alice', level: 4 }
    ]), 'utf8');
    fs.writeFileSync(path.join(scrollDir, 'scroll.json'), JSON.stringify({
        id: 'legacy-scroll', apiVersion: '1',
        requires: ['commands.register', 'messages.send'],
        optional: ['events.player.chat', 'events.player.death', 'events.player.advancement',
            'events.world.explosion', 'events.server.saving', 'events.server.saved'],
        name: 'Legacy', main: 'index.js', enabled: true,
        permissions: ['command', 'events', 'players']
    }));
    fs.writeFileSync(path.join(scrollDir, 'index.js'), `
module.exports = async function(scroll) {
    global.__m11ctx = scroll;
    global.__m11events = [];
    global.__m11adminRan = 0;
    for (const name of ['player.join','player.quit','player.chat','player.death','player.advancement',
        'world.explosion','server.start','server.stop','server.saving','server.saved']) {
        scroll.events.on(name, (e) => global.__m11events.push([name, e]));
    }
    scroll.commands.register({
        command: '!ping', description: 'ping', cooldown: 1,
        handler: ({ player, reply }) => { reply('pong ' + player); }
    });
    scroll.commands.register({
        command: '!admin', description: 'admin', adminOnly: true,
        handler: ({ player, reply }) => { global.__m11adminRan++; reply('admin ok'); }
    });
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
    const ctx = global.__m11ctx;

    await test('legacy stdin command fallback for semantic APIs (no RCON/ext)', async () => {
        stdinWrites.length = 0;
        await ctx.players.give('Steve', 'minecraft:bread', 2);
        await ctx.world.time.setDay();
        await ctx.messages.send('@a', 'hello legacy');
        assert.ok(stdinWrites.some(c => c.includes('give Steve minecraft:bread 2')));
        assert.ok(stdinWrites.some(c => c === 'time set 1000'));
        assert.ok(stdinWrites.some(c => c.includes('tellraw @a')));
    });

    await test('chat commands: execution, cooldown, adminOnly via ops.json, player.chat event fired too', async () => {
        stdinWrites.length = 0;
        global.__m11events.length = 0;
        engine.handleConsoleLog('test', '[12:00:00] [Server thread/INFO]: <Steve> !ping');
        await waitFor(() => stdinWrites.some(c => c.includes('pong Steve')), 1000);
        assert.ok(stdinWrites.some(c => c.includes('timeraw') || c.includes('tellraw Steve')), JSON.stringify(stdinWrites));
        assert.ok(global.__m11events.some(e => e[0] === 'player.chat' && e[1].message === '!ping'), 'player.chat should fire for handled command too');

        // 冷却（cooldown 1s）
        stdinWrites.length = 0;
        engine.handleConsoleLog('test', '[12:00:01] [Server thread/INFO]: <Steve> !ping');
        await waitFor(() => stdinWrites.some(c => c.includes('冷却')), 1000);
        assert.ok(stdinWrites.some(c => c.includes('冷却')), JSON.stringify(stdinWrites));

        // 非 OP 使用 adminOnly → 拒绝
        stdinWrites.length = 0;
        engine.handleConsoleLog('test', '[12:00:02] [Server thread/INFO]: <Steve> !admin');
        await waitFor(() => stdinWrites.some(c => c.includes('仅管理员') || c.includes('权限')), 1000);
        assert.strictEqual(global.__m11adminRan, 0);
        assert.ok(stdinWrites.some(c => c.includes('仅管理员') || c.includes('权限')));

        // OP（Alice，在 ops.json 中）→ 允许
        stdinWrites.length = 0;
        engine.handleConsoleLog('test', '[12:00:03] [Server thread/INFO]: <Alice> !admin');
        await waitFor(() => global.__m11adminRan === 1, 1000);
        assert.strictEqual(global.__m11adminRan, 1);
        await waitFor(() => stdinWrites.some(c => c.includes('admin ok')), 1000);
        assert.ok(stdinWrites.some(c => c.includes('admin ok')));

        // !help 汇总
        stdinWrites.length = 0;
        engine.handleConsoleLog('test', '[12:00:04] [Server thread/INFO]: <Steve> !help');
        await waitFor(() => stdinWrites.some(c => c.includes('可用命令帮助')), 1000);
        assert.ok(stdinWrites.some(c => c.includes('可用命令帮助')));
        assert.ok(stdinWrites.some(c => c.includes('!ping')));
    });

    await test('log events: join/quit/death/advancement/saving/saved/explosion', async () => {
        engine.handleConsoleLog('test', '[12:00:05] [Server thread/INFO]: Saving the game (this may take a moment!)');
        engine.handleConsoleLog('test', '[12:00:06] [Server thread/INFO]: Saved the game');
        engine.handleConsoleLog('test', '[12:00:07] [Server thread/INFO]: Steve fell from a high place');
        engine.handleConsoleLog('test', '[12:00:08] [Server thread/INFO]: Steve has made the advancement [Stone Age]');
        engine.handleConsoleLog('test', '[12:00:09] [Server thread/INFO]: Primed TNT exploded');
        await waitFor(() => ['server.saving', 'server.saved', 'player.death', 'player.advancement', 'world.explosion']
            .every(n => global.__m11events.some(e => e[0] === n)), 1000);
        for (const n of ['server.saving', 'server.saved', 'player.death', 'player.advancement', 'world.explosion']) {
            assert.ok(global.__m11events.some(e => e[0] === n), `missing legacy event ${n}`);
        }
        const death = global.__m11events.find(e => e[0] === 'player.death')[1];
        assert.strictEqual(death.reasonCode, 'fall');
        const expl = global.__m11events.find(e => e[0] === 'world.explosion')[1];
        assert.strictEqual(expl.source, 'tnt');
    });

    await test('explosion event has no false positives from chat or death messages', async () => {
        global.__m11events.length = 0;
        engine.handleConsoleLog('test', '[12:00:10] [Server thread/INFO]: <Steve> TNT exploded lol');
        await new Promise(r => setTimeout(r, 50));
        engine.handleConsoleLog('test', '[12:00:11] [Server thread/INFO]: Steve was blown up by Creeper');
        await new Promise(r => setTimeout(r, 50));
        assert.strictEqual(global.__m11events.filter(e => e[0] === 'world.explosion').length, 0, JSON.stringify(global.__m11events));
        const death = global.__m11events.find(e => e[0] === 'player.death');
        assert.ok(death);
        assert.strictEqual(death[1].reasonCode, 'mob');
    });

    await test('legacy lifecycle events: join/quit/start/stop', async () => {
        global.__m11events.length = 0;
        engine.handlePlayerJoin('test', 'Steve', 'Steve joined the game');
        engine.handlePlayerQuit('test', 'Steve', 'Steve left the game');
        engine.handleServerStart('test');
        engine.handleServerStop('test');
        for (const n of ['player.join', 'player.quit', 'server.start', 'server.stop']) {
            assert.ok(global.__m11events.some(e => e[0] === n), `missing ${n}`);
        }
        const join = global.__m11events.find(e => e[0] === 'player.join')[1];
        assert.strictEqual(join.player.name, 'Steve');
        assert.strictEqual(join.player.id, '11111111-1111-1111-1111-111111111111');
    });

    await test('cleanup', () => {
        engine.unloadInstance('test');
    });

    fs.rmSync(tmpRoot, { recursive: true, force: true });
    console.log(`\n通过 ${passed} 项测试`);
    if (process.exitCode) process.exit(process.exitCode);
})();
