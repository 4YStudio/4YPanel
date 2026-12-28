#!/usr/bin/env node
'use strict';

/**
 * M2 测试：RCON 客户端 / config 注入回滚 / translate / 语义 API 与事件。
 * 运行：node scripts/test-scroll-bridge-m2.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const bridge = require('../bridge');
const { createRconClient, encodePacket, decodePackets } = require('../bridge/adapters/rcon.js');
const config = require('../bridge/config.js');
const text = require('../bridge/translate/text.js');
const cmds = require('../bridge/translate/commands.js');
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

async function startMockRcon({ password = 'secret' } = {}) {
    const server = net.createServer((socket) => {
        let buf = Buffer.alloc(0);
        socket.on('data', chunk => {
            buf = Buffer.concat([buf, chunk]);
            const { packets, rest } = decodePackets(buf);
            buf = rest;
            for (const p of packets) {
                if (p.type === 3) {
                    if (p.body === password) socket.write(encodePacket(p.id, 2, ''));
                    else socket.write(encodePacket(-1, 2, ''));
                } else if (p.type === 2) {
                    socket.write(encodePacket(p.id, 0, `echo:${p.body}`));
                }
            }
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return { server, port: server.address().port };
}

(async () => {
    console.log('== bridge/adapters/rcon ==');
    await test('rcon: connect, auth, request-id echo, close', async () => {
        const { server, port } = await startMockRcon({ password: 'pw123' });
        const client = createRconClient({ host: '127.0.0.1', port, password: 'pw123', commandTimeoutMs: 2000 });
        await client.connect();
        assert.strictEqual(client.connected, true);
        const out1 = await client.execute('list');
        const out2 = await client.execute('save-all');
        assert.strictEqual(out1, 'echo:list');
        assert.strictEqual(out2, 'echo:save-all');
        client.close();
        await new Promise(resolve => server.close(resolve));
    });
    await test('rcon: wrong password rejected', async () => {
        const { server, port } = await startMockRcon({ password: 'pw123' });
        const client = createRconClient({ host: '127.0.0.1', port, password: 'bad', commandTimeoutMs: 1000, connectTimeoutMs: 1000 });
        await assert.rejects(() => client.connect(), /鉴权失败/);
        client.close();
        await new Promise(resolve => server.close(resolve));
    });

    console.log('== bridge/config ==');
    await test('config: rcon inject is stable across calls and restore recovers originals', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-cfg-'));
        const propFile = path.join(dir, 'server.properties');
        fs.writeFileSync(propFile, [
            '# comment line',
            'server-port=25565',
            'enable-rcon=false',
            'rcon.port=25575',
            'rcon.password=oldpass',
            'motd=Hello'
        ].join('\n'), 'utf8');
        const a = await config.ensureRconConfig(dir);
        const b = await config.ensureRconConfig(dir);
        assert.strictEqual(a.port, b.port);
        assert.strictEqual(a.password, b.password);
        const map = config.readPropertiesMap(propFile);
        assert.strictEqual(map['enable-rcon'], 'true');
        assert.strictEqual(map['rcon.port'], String(a.port));
        assert.strictEqual(map['rcon.password'], a.password);
        const textAfter = fs.readFileSync(propFile, 'utf8');
        assert.ok(textAfter.includes('# comment line'));
        assert.ok(textAfter.includes('server-port=25565'));

        config.restoreRconConfig(dir);
        const restored = config.readPropertiesMap(propFile);
        assert.strictEqual(restored['enable-rcon'], 'false');
        assert.strictEqual(restored['rcon.port'], '25575');
        assert.strictEqual(restored['rcon.password'], 'oldpass');
        assert.ok(fs.readFileSync(propFile, 'utf8').includes('# comment line'));
        fs.rmSync(dir, { recursive: true, force: true });
    });
    await test('config: management config inject sets loopback + tls off and restores', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-cfg2-'));
        const propFile = path.join(dir, 'server.properties');
        fs.writeFileSync(propFile, 'server-port=25565\n', 'utf8');
        const a = await config.ensureManagementConfig(dir);
        assert.strictEqual(a.host, '127.0.0.1');
        const map = config.readPropertiesMap(propFile);
        assert.strictEqual(map['management-server-enabled'], 'true');
        assert.strictEqual(map['management-server-host'], '127.0.0.1');
        assert.strictEqual(map['management-server-port'], String(a.port));
        assert.strictEqual(map['management-server-tls-enabled'], 'false');
        config.restoreManagementConfig(dir);
        const restored = config.readPropertiesMap(propFile);
        assert.strictEqual(restored['management-server-enabled'], undefined);
        assert.strictEqual(restored['management-server-port'], undefined);
        fs.rmSync(dir, { recursive: true, force: true });
    });

    console.log('== bridge/translate ==');
    await test('text: JSON for 1.20.4, SNBT for 26.3, click/hover normalized', () => {
        const content = { text: 'Hi', color: 'gold', bold: true, click: '/help', hover: '提示' };
        const legacy = text.serializeContent(content, '1.20.4');
        const parsed = JSON.parse(legacy);
        assert.strictEqual(parsed.text, 'Hi');
        assert.strictEqual(parsed.clickEvent.action, 'run_command');
        assert.strictEqual(parsed.clickEvent.value, '/help');
        assert.strictEqual(parsed.hoverEvent.contents, '提示');

        const modern = text.serializeContent(content, '26.3');
        assert.ok(modern.includes('text:"Hi"'));
        assert.ok(modern.includes('click_event'));
        assert.ok(!/"text"\s*:/.test(modern));
    });
    await test('commands: builders + legacy/modern adaptation + injection guard', () => {
        assert.strictEqual(cmds.giveCommand('Steve', 'minecraft:bread', 8), 'give Steve minecraft:bread 8');
        assert.strictEqual(cmds.teleportCommand('Steve', { x: 1, y: 64, z: -2 }), 'tp Steve 1 64 -2');
        assert.strictEqual(cmds.timeSetCommand(1000), 'time set 1000');
        assert.strictEqual(cmds.weatherCommand('clear'), 'weather clear');
        assert.notStrictEqual(cmds.effectCommand('Steve', 'minecraft:speed', { seconds: 30, amplifier: 1 }, '1.20.4').indexOf('effect give'), -1);
        assert.ok(cmds.effectCommand('Steve', '1', { seconds: 30, amplifier: 1 }, '1.12.2').startsWith('effect Steve '));
        assert.throws(() => cmds.giveCommand('Steve', 'bread', 1).length ? cmds.kickCommand('Steve', 'bad\nop @a') : null);
        assert.throws(() => cmds.targetToString('@a\nop'));
        assert.throws(() => cmds.weatherCommand('storm'));
        const titleCmds = cmds.titleCommand('@a', { title: 'T', subtitle: 'S', fadeIn: 5, stay: 40, fadeOut: 5 }, '1.20.4');
        assert.strictEqual(titleCmds.length, 3);
        assert.ok(titleCmds[0].startsWith('title @a times'));
    });
    await test('events: death reason normalization across en/zh', () => {
        assert.strictEqual(eventsT.normalizeDeathReason('Steve fell from a high place'), 'fall');
        assert.strictEqual(eventsT.normalizeDeathReason('Steve 从高处摔落'), 'fall');
        assert.strictEqual(eventsT.normalizeDeathReason('Steve tried to swim in lava'), 'lava');
        assert.strictEqual(eventsT.normalizeDeathReason('Steve drowned'), 'drown');
        assert.strictEqual(eventsT.normalizeDeathReason('Steve was slain by Zombie'), 'mob');
        assert.strictEqual(eventsT.normalizeDeathReason('Steve 被僵尸杀死'), 'mob');
        assert.strictEqual(eventsT.normalizeDeathReason('Steve was slain by Alex'), 'player');
        assert.strictEqual(eventsT.normalizeDeathReason('something odd'), 'unknown');
    });

    console.log('== engine semantic API (M2) ==');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m2-'));
    const cmdLog = [];
    const stdin = { destroyed: false, writable: true, on() {}, write(s) { cmdLog.push(String(s).trim()); return true; } };
    const state = {
        status: 'running',
        process: { stdin, killed: false },
        onlinePlayers: new Set(['Steve']),
        detectedVersion: { mc: '26.3', loader: 'Paper' }
    };
    fs.mkdirSync(path.join(tmpRoot, 'instances', 'test', 'scrolls', 'sem'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, 'instances', 'test', 'scrolls', 'sem', 'scroll.json'), JSON.stringify({
        id: 'sem', apiVersion: '1', requires: ['players.list'], optional: ['ui.dialog'],
        name: '语义测试', main: 'index.js', enabled: true, permissions: ['command', 'events', 'players', 'storage', 'schedule']
    }));
    fs.writeFileSync(path.join(tmpRoot, 'instances', 'test', 'scrolls', 'sem', 'index.js'), `
module.exports = async function(scroll) {
    global.__semCtx = scroll;
    global.__semEvents = [];
    scroll.events.on('player.join', (e) => global.__semEvents.push(['join', e]));
    scroll.events.on('player.death', (e) => global.__semEvents.push(['death', e]));
    scroll.events.on('player.bed_enter', (e) => global.__semEvents.push(['bed', e]));
    scroll.commands.register({
        command: '!ping', description: 'ping', handler: ({ player, reply }) => { global.__pingBy = player; reply('pong'); }
    });
    await scroll.messages.send('@a', { text: 'hello', color: 'gold' });
    await scroll.players.give('Steve', 'minecraft:bread', 2);
    return { destroy: async () => {} };
};
`);
    const engine = new ScrollEngine({
        projectRoot: tmpRoot,
        instancesDir: path.join(tmpRoot, 'instances'),
        getInstanceDir: (id) => path.join(tmpRoot, 'instances', id),
        getInstances: () => [{ id: 'test' }],
        instancesState: new Map([['test', state]]),
        getActiveInstanceId: () => 'test',
        appendLog: () => {}
    });
    await engine.loadInstanceScrolls('test');
    const ctx = global.__semCtx;

    await test('context: legacy APIs are removed; semantic namespaces present', () => {
        assert.ok(ctx);
        for (const banned of ['sendCommand', 'onLog', 'onChat', 'onDeath', 'broadcast', 'raw', 'getMcVersion']) {
            assert.strictEqual(ctx[banned], undefined, `${banned} should not be exposed`);
        }
        assert.strictEqual(ctx.api.version, '1');
        assert.ok(ctx.events && typeof ctx.events.on === 'function');
        assert.ok(ctx.players && ctx.world && ctx.server && ctx.messages && ctx.commands);
        assert.ok(ctx.storage && ctx.storage.get);
    });
    await test('mc/capabilities: version gates + provider intersection', () => {
        assert.strictEqual(ctx.mc.version, '26.3');
        assert.strictEqual(ctx.mc.atLeast('1.20'), true);
        assert.strictEqual(ctx.capabilities.has('ui.dialog'), true);
        assert.strictEqual(ctx.capabilities.has('players.list'), true);
        assert.strictEqual(ctx.capabilities.has('world.gamerules.set'), true);
        assert.strictEqual(ctx.capabilities.has('world.gamerules.get'), false); // 尚无 provider
        assert.strictEqual(ctx.capabilities.has('players.position'), false); // 尚无采样器
        assert.strictEqual(ctx.capabilities.has('made.up'), false);
        const missing = ctx.capabilities.missing(['players.list', 'players.position']);
        assert.deepStrictEqual(missing, ['players.position']);
        assert.throws(() => ctx.capabilities.require(['players.list', 'ui.dialog', 'players.position']), /缺少必需能力/);
    });
    await test('messages/players actions generate adapted commands', async () => {
        assert.ok(cmdLog.some(c => c.includes('tellraw @a')), `expected tellraw in ${JSON.stringify(cmdLog)}`);
        // 26.3 走 SNBT 文本组件
        assert.ok(cmdLog.some(c => c.includes('tellraw @a {text:"hello"')), 'expected SNBT text component');
        assert.ok(cmdLog.some(c => c.includes('give Steve minecraft:bread 2')), 'expected give command');
        const list = await ctx.players.list();
        assert.deepStrictEqual(list, [{ id: null, name: 'Steve' }]);
        const got = await ctx.players.get('Steve');
        assert.strictEqual(got.online, true);
        assert.strictEqual(got.pos, null);
        assert.strictEqual(await ctx.players.stats('Steve'), null); // 文件不存在 → null
        await assert.rejects(() => ctx.world.time.get(), err => err.code === 'CAPABILITY_UNAVAILABLE');
        await assert.rejects(() => ctx.world.gamerules(), err => err.code === 'CAPABILITY_UNAVAILABLE');
        await assert.rejects(() => ctx.players.teleport('Steve', 'bad\nop @a'), err => err.code === 'INVALID_ARGUMENT');
    });
    await test('events: join/death/chat/unavailable events delivered via semantic bus', () => {
        engine.handlePlayerJoin('test', 'Steve', 'Steve joined the game');
        assert.strictEqual(global.__semEvents.length, 1);
        assert.strictEqual(global.__semEvents[0][0], 'join');
        assert.strictEqual(global.__semEvents[0][1].player.name, 'Steve');

        engine.handleConsoleLog('test', '[12:00:00] [Server thread/INFO]: Steve fell from a high place');
        const death = global.__semEvents.find(e => e[0] === 'death');
        assert.ok(death, 'expected death event');
        assert.strictEqual(death[1].reasonCode, 'fall');
        assert.strictEqual(death[1].player.name, 'Steve');

        // 不支持的 bed 事件：注册不报错但标记 unavailable
        assert.ok(engine.getBridgeRuntime('test').getUnavailableEvents().includes('player.bed_enter'));

        // 聊天命令路由（新 API commands.register）
        engine.handleConsoleLog('test', '[12:00:01] [Server thread/INFO]: <Steve> !ping');
        assert.strictEqual(global.__pingBy, 'Steve');
        assert.ok(cmdLog.some(c => c.includes('pong')), 'expected reply command');
    });
    await test('server facade: status + save/stop commands', async () => {
        const st = await ctx.server.status();
        assert.strictEqual(st.started, true);
        assert.strictEqual(st.onlineCount, 1);
        assert.strictEqual(st.version.name, '26.3');
        await ctx.server.save(true);
        assert.ok(cmdLog.some(c => c === 'save-all flush'));
        await ctx.server.stop();
        assert.ok(cmdLog.some(c => c === 'stop'));
    });
    await test('unload removes semantic listeners and disposes timers', () => {
        engine.unloadScroll('test', 'sem');
        const before = global.__semEvents.length;
        engine.handlePlayerJoin('test', 'Steve', 'Steve joined the game');
        assert.strictEqual(global.__semEvents.length, before);
        assert.strictEqual(engine.getOrCreateHolder('test').scrolls.has('sem'), false);
    });

    fs.rmSync(tmpRoot, { recursive: true, force: true });

    console.log(`\n通过 ${passed} 项测试`);
    if (process.exitCode) process.exit(process.exitCode);
})();
