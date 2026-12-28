#!/usr/bin/env node
'use strict';

/**
 * M6 测试：bug 修复验证 + 扩展语义 API 验证。
 * 运行：node scripts/test-scroll-bridge-m6.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const config = require('../bridge/config.js');
const cmds = require('../bridge/translate/commands.js');
const samplerMod = require('../bridge/adapters/sampler.js');
const { createRconClient, encodePacket, decodePackets } = require('../bridge/adapters/rcon.js');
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

async function waitFor(cond, timeoutMs = 3000, interval = 40) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (await cond()) return true;
        await new Promise(r => setTimeout(r, interval));
    }
    return false;
}

function startMockRcon(handlers = {}) {
    const commands = [];
    const password = handlers.password || 'pw';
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
                    const out = handlers.respond ? handlers.respond(p.body) : 'ok';
                    socket.write(encodePacket(p.id, 0, String(out == null ? 'ok' : out)));
                }
            }
        });
    });
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
        server, port: server.address().port, commands,
        close() { return new Promise(r => server.close(r)); }
    })));
}

(async () => {
    console.log('== bug fixes ==');
    await test('config: restore on untouched instance does not delete user rcon config', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m6-cfg-'));
        const prop = path.join(dir, 'server.properties');
        fs.writeFileSync(prop, 'enable-rcon=true\nrcon.port=25575\nrcon.password=userpass\n', 'utf8');
        const changed = config.restoreAllBridgeConfig(dir);
        assert.strictEqual(changed, false);
        const map = config.readPropertiesMap(prop);
        assert.strictEqual(map['enable-rcon'], 'true');
        assert.strictEqual(map['rcon.port'], '25575');
        assert.strictEqual(map['rcon.password'], 'userpass');
        fs.rmSync(dir, { recursive: true, force: true });
    });
    await test('config: duplicate keys are all overwritten on patch and restored', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m6-cfg2-'));
        const prop = path.join(dir, 'server.properties');
        fs.writeFileSync(prop, 'motd=A\nrcon.port=111\nrcon.port=222\n', 'utf8');
        const r = await config.ensureRconConfig(dir);
        const content = fs.readFileSync(prop, 'utf8');
        const portLines = content.split('\n').filter(l => l.startsWith('rcon.port='));
        assert.strictEqual(portLines.length, 2);
        assert.ok(portLines.every(l => l === `rcon.port=${r.port}`), 'all duplicate keys must be overwritten: ' + JSON.stringify(portLines));
        config.restoreRconConfig(dir);
        const restoredMap = config.readPropertiesMap(prop);
        assert.strictEqual(restoredMap['rcon.port'], '222'); // 原文件重复键的有效值（最后一项）
        fs.rmSync(dir, { recursive: true, force: true });
    });
    await test('rcon: failed connect rejects without leaving stale queued commands', async () => {
        const freePort = await config.allocateFreePort();
        const client = createRconClient({ host: '127.0.0.1', port: freePort, password: 'pw', connectTimeoutMs: 500, commandTimeoutMs: 500 });
        await assert.rejects(() => client.execute('ls'));
        assert.strictEqual(client._queue.length, 0, 'queue must be empty after failed connect');
        const mock = await startMockRcon({ password: 'pw' });
        // 换到 mock 端口模拟服务端后来才启动
        client.port = mock.port;
        await client.connect();
        await client.execute('later');
        assert.deepStrictEqual(mock.commands, ['later']);
        client.close();
        await mock.close();
    });
    await test('command builders reject injection attempts', () => {
        assert.throws(() => cmds.targetToString('Steve extra'));
        assert.throws(() => cmds.targetToString('@a]'));
        assert.ok(cmds.targetToString('@a').startsWith('@a'));
        assert.throws(() => cmds.giveCommand('Steve', 'bread 1 extra', 1));
        assert.throws(() => cmds.effectCommand('Steve', 'speed extra', {}, '1.20.4'));
        assert.throws(() => cmds.soundCommand('@a', 'sound extra'));
        assert.throws(() => cmds.gameruleSetCommand('mobGriefing', 'false extra'));
        assert.strictEqual(cmds.gameruleSetCommand('mobGriefing', false), 'gamerule mobGriefing false');
        assert.strictEqual(cmds.teleportCommand('Steve', 'Alex'), 'tp Steve Alex');
        assert.throws(() => cmds.teleportCommand('Steve', 'Alex extra'));
    });

    console.log('== extended APIs ==');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m6-'));
    const instDir = path.join(tmpRoot, 'instances', 'test');
    fs.mkdirSync(path.join(instDir, 'world'), { recursive: true });
    fs.writeFileSync(path.join(instDir, 'server.properties'), 'server-port=25565\nlevel-name=world\n', 'utf8');
    fs.writeFileSync(path.join(instDir, 'world', 'level.dat'), 'x');
    fs.writeFileSync(path.join(instDir, 'usercache.json'), JSON.stringify([{ name: 'Steve', uuid: '11111111-1111-1111-1111-111111111111' }]), 'utf8');
    await config.ensureRconConfig(instDir);
    const st = config.readState(instDir);
    const rconMock = await startMockRcon({
        password: st.rcon.password,
        respond: (cmd) => {
            if (cmd.includes('data get storage scrollbridge:snapshot time')) return 'Storage scrollbridge:snapshot has the following contents: 6000';
            if (/scrollbridge_x(?![a-z])/i.test(cmd)) return 'Steve has 1234 [scrollbridge_x]';
            if (/scrollbridge_y(?![a-z])/i.test(cmd)) return 'Steve has 6400 [scrollbridge_y]';
            if (/scrollbridge_z(?![a-z])/i.test(cmd)) return 'Steve has -250 [scrollbridge_z]';
            if (/scrollbridge_dim(?![a-z])/i.test(cmd)) return 'Steve has 1 [scrollbridge_dim]';
            if (/scrollbridge_health(?![a-z])/i.test(cmd)) return 'Steve has 1850 [scrollbridge_health]';
            if (/scrollbridge_gm(?![a-z])/i.test(cmd)) return 'Steve has 1 [scrollbridge_gm]';
            if (/scrollbridge_food(?![a-z])/i.test(cmd)) return 'Steve has 17 [scrollbridge_food]';
            if (/scrollbridge_xp(?![a-z])/i.test(cmd)) return 'Steve has 12 [scrollbridge_xp]';
            if (cmd.includes('scoreboard players get Steve shop')) return 'Steve has 42 [shop]';
            return 'ok';
        }
    });
    st.rcon.port = rconMock.port;
    config.writeState(instDir, st);

    const scrollDir = path.join(instDir, 'scrolls', 'm6');
    fs.mkdirSync(scrollDir, { recursive: true });
    fs.writeFileSync(path.join(scrollDir, 'scroll.json'), JSON.stringify({
        id: 'm6', apiVersion: '1',
        requires: ['commands.register', 'messages.send'],
        optional: ['players.position', 'players.health', 'players.game_mode.read', 'scoreboard.read', 'world.time.get'],
        name: 'M6', main: 'index.js', enabled: true,
        permissions: ['command', 'events', 'players', 'storage', 'schedule']
    }));
    fs.writeFileSync(path.join(scrollDir, 'index.js'), `
module.exports = async function(scroll) {
    global.__m6ctx = scroll;
    global.__m6once = 0;
    scroll.events.once('player.join', () => { global.__m6once++; });
    return { destroy: async () => {} };
};
`);
    const cmdLog = [];
    const fakeStdin = { destroyed: false, writable: true, on() {}, write(s) { cmdLog.push(String(s).trim()); return true; } };
    const instState = {
        status: 'running',
        process: { stdin: fakeStdin, killed: false },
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
    const ctx = global.__m6ctx;
    await engine.connectInstanceBridge('test', { rconRetries: 3, smpRetries: 0 });
    await waitFor(() => engine.getBridgeStatus('test').rcon.connected, 3000);

    await test('capabilities include new sampler/rcon-provided abilities', () => {
        for (const cap of ['players.position', 'players.health', 'players.game_mode.read', 'world.time.get', 'scoreboard.read', 'scoreboard.write', 'world.clear_items', 'players.clear_inventory']) {
            assert.strictEqual(ctx.capabilities.has(cap), true, `missing ${cap}`);
        }
    });

    await test('input validation rejects injection via context methods', async () => {
        await assert.rejects(() => ctx.players.give('Steve', 'bread 1 extra', 1), err => err.code === 'INVALID_ARGUMENT');
        await assert.rejects(() => ctx.messages.send('Steve extra', 'hi'), err => err.code === 'INVALID_ARGUMENT');
        await assert.rejects(() => ctx.players.kick('Steve', 'bad\nop @a'), err => err.code === 'INVALID_ARGUMENT');
    });

    await test('players.get fills pos/health/gameMode from sampler; offline skips queries', async () => {
        const p = await ctx.players.get('Steve');
        assert.deepStrictEqual(p.pos, { x: 12.34, y: 64, z: -2.5 });
        assert.strictEqual(p.dimension, 'the_nether');
        assert.strictEqual(p.health, 18.5);
        assert.strictEqual(p.gameMode, 'creative');
        assert.strictEqual(p.food, 17);
        assert.strictEqual(p.level, 12);
        assert.strictEqual(p.online, true);

        const before = rconMock.commands.length;
        const ghost = await ctx.players.get('Ghost');
        assert.strictEqual(ghost.online, false);
        assert.strictEqual(ghost.pos, null);
        assert.strictEqual(rconMock.commands.length, before, 'offline player should not trigger RCON queries');
    });

    await test('players.has / onlineCount / clearInventory', async () => {
        assert.strictEqual(await ctx.players.has('Steve'), true);
        assert.strictEqual(await ctx.players.has('Ghost'), false);
        assert.strictEqual(await ctx.players.onlineCount(), 1);
        assert.strictEqual(await ctx.players.clearInventory('Steve'), true);
        await waitFor(() => rconMock.commands.some(c => c === 'clear Steve'), 1000);
        assert.ok(rconMock.commands.some(c => c === 'clear Steve'), 'expected clear command: ' + JSON.stringify(rconMock.commands));
    });

    await test('events.once fires only once', () => {
        global.__m6once = 0;
        engine.handlePlayerJoin('test', 'Alex', 'Alex joined the game');
        engine.handlePlayerJoin('test', 'Bob', 'Bob joined the game');
        assert.strictEqual(global.__m6once, 1);
    });

    await test('world time convenience helpers + isDay', async () => {
        await ctx.world.time.setDay();
        await ctx.world.time.setNight();
        assert.ok(rconMock.commands.some(c => c === 'time set 1000'), 'missing time set 1000: ' + JSON.stringify(rconMock.commands.slice(-8)));
        assert.ok(rconMock.commands.some(c => c === 'time set 13000'));
        assert.strictEqual(await ctx.world.time.isDay(), true); // mock time 6000
    });

    await test('scoreboard API: write commands + RCON-backed read', async () => {
        await ctx.world.scoreboard.addObjective('shop', 'dummy');
        await ctx.world.scoreboard.setScore('shop', 'Steve', 10);
        const score = await ctx.world.scoreboard.getScore('shop', 'Steve');
        assert.strictEqual(score, 42);
        await ctx.world.scoreboard.removeObjective('shop');
        assert.ok(rconMock.commands.some(c => c === 'scoreboard objectives add shop dummy'), 'missing add: ' + JSON.stringify(rconMock.commands.slice(-10)));
        assert.ok(rconMock.commands.some(c => c === 'scoreboard players set Steve shop 10'));
        assert.ok(rconMock.commands.some(c => c === 'scoreboard objectives remove shop'));
    });

    await test('messages.broadcast / server.broadcast aliases', async () => {
        const before = rconMock.commands.length;
        await ctx.messages.broadcast({ text: 'b1' });
        await ctx.server.broadcast({ text: 'b2', color: 'gold' });
        await waitFor(() => rconMock.commands.slice(before).filter(c => c.startsWith('tellraw @a')).length >= 2, 1000);
        assert.ok(rconMock.commands.slice(before).filter(c => c.startsWith('tellraw @a')).length >= 2, 'missing broadcasts: ' + JSON.stringify(rconMock.commands.slice(before)));
    });

    await test('additional player/world/team APIs produce adapted commands', async () => {
        const before = rconMock.commands.length;
        await ctx.players.addExperience('Steve', 5);
        await ctx.players.clearEffects('Steve');
        await ctx.players.setSpawn('Steve', { x: 0, y: 64, z: 0 });
        await ctx.world.scoreboard.resetScore('shop', 'Steve');
        await ctx.world.teams.create('vip');
        await ctx.world.teams.setPrefix('vip', { text: '[VIP] ', color: 'gold' });
        await ctx.world.teams.setColor('vip', 'gold');
        await ctx.world.teams.join('vip', 'Steve');
        await ctx.world.teams.leave('Steve');
        await ctx.world.teams.remove('vip');
        const issued = rconMock.commands.slice(before);
        assert.ok(issued.includes('xp add Steve 5 levels'), JSON.stringify(issued));
        assert.ok(issued.includes('effect clear Steve'));
        assert.ok(issued.includes('spawnpoint Steve 0 64 0'));
        assert.ok(issued.includes('scoreboard players reset Steve shop'));
        assert.ok(issued.includes('team add vip'));
        assert.ok(issued.some(c => c.startsWith('team modify vip prefix {') || c.includes('VIP')), JSON.stringify(issued));
        assert.ok(issued.includes('team modify vip color gold'));
        assert.ok(issued.includes('team join vip Steve'));
        assert.ok(issued.includes('team leave Steve'));
        assert.ok(issued.includes('team remove vip'));
        assert.strictEqual(ctx.capabilities.has('teams.write'), true);
        assert.strictEqual(ctx.capabilities.has('players.food'), true);
        assert.strictEqual(ctx.capabilities.has('players.xp'), true);
    });

    await test('rcon stale-queue & cleanup still ok', () => {
        engine.closeInstanceBridge('test');
        engine.unloadInstance('test');
        assert.strictEqual(engine.instanceHolders.has('test'), false);
    });

    await rconMock.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });

    console.log(`\n通过 ${passed} 项测试`);
    if (process.exitCode) process.exit(process.exitCode);
})();
