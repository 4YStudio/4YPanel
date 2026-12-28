#!/usr/bin/env node
'use strict';

/**
 * M13 测试：卷轴调试台后端（运行遥测 / 事件注入 / 模拟聊天 / 调试状态聚合）。
 * 运行：node scripts/test-scroll-bridge-m13.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ScrollEngine = require('../scroll-engine.js');

let passed = 0;
async function test(name, fn) {
    try { await fn(); passed++; console.log(`  [PASS] ${name}`); }
    catch (err) { console.error(`  [FAIL] ${name}`); console.error('        ', err && err.stack ? err.stack : err); process.exitCode = 1; }
}
async function waitFor(cond, timeoutMs = 1500, interval = 25) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) { if (await cond()) return true; await new Promise(r => setTimeout(r, interval)); }
    return false;
}

(async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m13-'));
    const instDir = path.join(tmpRoot, 'instances', 'test');
    const scrollDir = path.join(instDir, 'scrolls', 'debug-demo');
    fs.mkdirSync(scrollDir, { recursive: true });
    fs.writeFileSync(path.join(scrollDir, 'scroll.json'), JSON.stringify({
        id: 'debug-demo', apiVersion: '1',
        requires: ['commands.register', 'messages.send'],
        optional: ['world.weather.get', 'players.position'],
        name: '调试示例', main: 'index.js', enabled: true,
        permissions: ['command', 'events', 'players', 'storage', 'schedule']
    }));
    fs.writeFileSync(path.join(scrollDir, 'index.js'), `
module.exports = async function(scroll) {
    global.__m13ctx = scroll;
    global.__m13events = [];
    scroll.events.on('player.join', ({ player }) => { global.__m13events.push(['join', player.name]); });
    scroll.events.on('player.chat', ({ player, message }) => { global.__m13events.push(['chat', player.name, message]); });
    scroll.events.on('player.death', (ev) => { global.__m13events.push(['death', ev.player.name, ev.reasonCode]); });
    scroll.commands.register({
        command: '!dbg', description: '调试命令', aliases: ['!调试'],
        handler: async ({ player, reply }) => {
            global.__m13events.push(['cmd', player]);
            await reply('debug pong ' + player);
        }
    });
    scroll.schedule(60 * 1000, () => {});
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
    const logs = ['[系统] 测试日志行 1', '[系统] 测试日志行 2'];
    const engine = new ScrollEngine({
        projectRoot: tmpRoot,
        instancesDir: path.join(tmpRoot, 'instances'),
        getInstanceDir: (id) => path.join(tmpRoot, 'instances', id),
        getInstances: () => [{ id: 'test' }],
        instancesState: new Map([['test', instState]]),
        getActiveInstanceId: () => 'test',
        appendLog: () => {},
        getLogs: () => logs
    });
    await engine.loadInstanceScrolls('test');
    const ctx = global.__m13ctx;

    await test('debug state aggregates bridge/scroll metadata, listeners, commands, timers and logs', () => {
        const st = engine.getDebugState('test');
        assert.strictEqual(st.instanceId, 'test');
        assert.ok(st.bridge && typeof st.bridge.native === 'boolean');
        assert.ok(Array.isArray(st.capabilities));
        assert.ok(st.capabilityLayers['messages.send'].includes('legacy'));
        assert.deepStrictEqual(st.logs, logs);
        const s = st.scrolls.find(x => x.id === 'debug-demo');
        assert.ok(s);
        assert.strictEqual(s.apiVersion, '1');
        assert.strictEqual(s.timers, 1);
        assert.ok(s.listenerCount >= 3);
        assert.ok(s.semanticListeners.some(l => l.event === 'player.join'));
        assert.ok(s.registeredCommands.some(c => c.command === '!dbg'));
        assert.deepStrictEqual(s.requiresMissing, []);
        assert.ok(s.optionalMissing.includes('world.weather.get'));
        assert.ok(s.optionalMissing.includes('players.position')); // 无 RCON/采样器时位置能力不可用
    });

    await test('emitDebugEvent injects normalized semantic events and records telemetry', async () => {
        const st0 = engine.getDebugState('test');
        assert.strictEqual(st0.debug.events.length >= 0, true);
        engine.emitDebugEvent('test', 'player.join', { player: 'Alex' });
        engine.emitDebugEvent('test', 'player.chat', { player: 'Alex', message: 'hello world' });
        engine.emitDebugEvent('test', 'player.death', { player: 'Alex', message: 'Alex was slain by Zombie' });
        await waitFor(() => global.__m13events.length >= 3, 500);
        assert.deepStrictEqual(global.__m13events[0], ['join', 'Alex']);
        assert.deepStrictEqual(global.__m13events[1], ['chat', 'Alex', 'hello world']);
        assert.deepStrictEqual(global.__m13events[2], ['death', 'Alex', 'mob']);
        const st = engine.getDebugState('test');
        const evNames = st.debug.events.map(e => e.event);
        assert.ok(evNames.includes('player.join'));
        assert.ok(evNames.includes('player.chat'));
        assert.ok(evNames.includes('player.death'));
        const s = st.scrolls.find(x => x.id === 'debug-demo');
        assert.ok(s.debug.listeners.total >= 3);
        assert.ok(s.debug.listeners.events['player.join'].count >= 1);
        assert.throws(() => engine.emitDebugEvent('test', 'not.a.real.event', {}), /未知事件名/);
    });

    await test('debugSimulateChat dispatches registered command and records API calls/commands', async () => {
        global.__m13events.length = 0;
        stdinWrites.length = 0;
        engine.debugSimulateChat('test', 'Steve', '!dbg hello');
        await waitFor(() => global.__m13events.some(e => e[0] === 'cmd'), 800);
        await waitFor(() => stdinWrites.some(c => c.includes('debug pong Steve')), 800);
        assert.ok(global.__m13events.some(e => e[0] === 'cmd' && e[1] === 'Steve'));
        assert.ok(stdinWrites.some(c => c.includes('debug pong Steve')), JSON.stringify(stdinWrites));
        // player.chat 也应触发
        assert.ok(global.__m13events.some(e => e[0] === 'chat' && e[2] === '!dbg hello'));
        const st = engine.getDebugState('test');
        const s = st.scrolls.find(x => x.id === 'debug-demo');
        assert.ok(s.debug.api['commands.register'].count >= 1);
        assert.ok(s.debug.api['messages.send']);
        assert.ok(st.debug.apiCalls.some(c => c.scrollId === 'debug-demo' && c.method === 'messages.send' && c.ok));
        assert.ok(st.debug.commands.some(c => c.via === 'stdin' && c.command.includes('tellraw Steve')));
        assert.throws(() => engine.debugSimulateChat('test', 'bad name', '!dbg'), /无效的玩家名/);
    });

    await test('API errors are recorded in telemetry (CAPABILITY_UNAVAILABLE)', async () => {
        let caught = null;
        try { await ctx.world.weather.get(); } catch (err) { caught = err; }
        assert.ok(caught && caught.code === 'CAPABILITY_UNAVAILABLE');
        const st = engine.getDebugState('test');
        const calls = st.debug.apiCalls.filter(c => c.method === 'world.weather.get');
        assert.ok(calls.length >= 1);
        assert.strictEqual(calls[calls.length - 1].ok, false);
        assert.ok(String(calls[calls.length - 1].error).includes('CAPABILITY_UNAVAILABLE'));
        const s = st.scrolls.find(x => x.id === 'debug-demo');
        assert.ok(s.debug.api['world.weather.get'].errors >= 1);
    });

    await test('handler errors are captured per scroll', async () => {
        // 追加一个会抛错的临时监听（通过上下文 events.on 注册，属于 debug-demo）
        const off = ctx.events.on('player.advancement', () => { throw new Error('boom-handler'); });
        engine.emitDebugEvent('test', 'player.advancement', { player: 'Alex', advancement: 'Test' });
        await waitFor(() => engine.getDebugState('test').debug.errors.some(e => String(e.message).includes('boom-handler')), 800);
        const st = engine.getDebugState('test');
        const err = st.debug.errors.find(e => e.message.includes('boom-handler'));
        assert.ok(err);
        assert.strictEqual(err.scrollId, 'debug-demo');
        assert.strictEqual(err.event, 'player.advancement');
        off();
    });

    await test('clearDebugState resets telemetry buffers', () => {
        engine.clearDebugState('test');
        const st = engine.getDebugState('test');
        assert.strictEqual(st.debug.events.length, 0);
        assert.strictEqual(st.debug.commands.length, 0);
        assert.strictEqual(st.debug.apiCalls.length, 0);
        assert.strictEqual(st.debug.errors.length, 0);
    });

    engine.unloadInstance('test');
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    console.log(`\n通过 ${passed} 项测试`);
    if (process.exitCode) process.exit(process.exitCode);
})();
