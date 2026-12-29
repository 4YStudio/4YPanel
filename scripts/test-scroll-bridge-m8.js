#!/usr/bin/env node
'use strict';

/**
 * M8 测试：第二层（RCON + 列表文件回退）覆盖与边界。
 * 运行：node scripts/test-scroll-bridge-m8.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const config = require('../bridge/config.js');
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
    const sockets = new Set();
    const password = handlers.password || 'pw';
    let currentDropOn = handlers.dropOn || null;
    const server = net.createServer((socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
        socket.on('error', () => sockets.delete(socket));
        let buf = Buffer.alloc(0);
        socket.on('data', (chunk) => {
            buf = Buffer.concat([buf, chunk]);
            const { packets, rest } = decodePackets(buf);
            buf = rest;
            for (const p of packets) {
                if (p.type === 3) {
                    if (handlers.sendEmptyBeforeAuth) socket.write(encodePacket(p.id, 0, ''));
                    socket.write(encodePacket(p.body === password ? p.id : -1, 2, ''));
                } else if (p.type === 2) {
                    commands.push(p.body);
                    if (currentDropOn && currentDropOn(p.body)) { socket.destroy(); continue; }
                    if (handlers.noReply && handlers.noReply(p.body)) continue;
                    let out;
                    if (handlers.respond) out = handlers.respond(p.body);
                    else out = 'ok';
                    if (out === undefined) out = 'ok';
                    socket.write(encodePacket(p.id, 0, out));
                }
            }
        });
    });
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
        server, port: server.address().port, commands,
        setDropOn(fn) { currentDropOn = fn || null; },
        dropClients() { for (const s of sockets) { try { s.destroy(); } catch (_) {} } },
        close() { for (const s of sockets) { try { s.destroy(); } catch (_) {} } return new Promise(r => server.close(r)); }
    })));
}

(async () => {
    console.log('== rcon client robustness ==');
    await test('rcon: ignores stray empty RESPONSE packet before auth response', async () => {
        const mock = await startMockRcon({ password: 'pw2', sendEmptyBeforeAuth: true });
        const client = createRconClient({ host: '127.0.0.1', port: mock.port, password: 'pw2', commandTimeoutMs: 1000 });
        await client.connect();
        assert.strictEqual(client.connected, true);
        assert.strictEqual(await client.execute('ping'), 'ok');
        client.close();
        await mock.close();
    });
    await test('rcon: unexpected disconnect triggers auto-reconnect and capabilities resume', async () => {
        const mock = await startMockRcon({ password: 'rpw' });
        const client = createRconClient({ host: '127.0.0.1', port: mock.port, password: 'rpw', commandTimeoutMs: 1000 });
        await client.connect();
        assert.strictEqual(await client.execute('first'), 'ok');
        mock.dropClients();
        await waitFor(() => !client.connected, 1000);
        const reconnected = await waitFor(() => client.connected, 4000);
        assert.ok(reconnected, 'RCON client did not auto-reconnect');
        assert.strictEqual(await client.execute('second'), 'ok');
        assert.ok(mock.commands.includes('second'));
        client.close();
        await mock.close();
    });
    await test('rcon: command sent before server closes socket rejects with requestSent=true and no retry', async () => {
        const mock = await startMockRcon({ password: 'dpw', dropOn: c => c === 'explode' });
        const client = createRconClient({ host: '127.0.0.1', port: mock.port, password: 'dpw', commandTimeoutMs: 1000 });
        await client.connect();
        await assert.rejects(
            () => client.execute('explode'),
            err => err && err.requestSent === true
        );
        assert.ok(mock.commands.includes('explode'));
        assert.ok(await waitFor(() => client.connected, 4000), 'RCON client did not auto-reconnect after send-close');
        client.close();
        await mock.close();
    });
    await test('rcon: disconnect marks only the already-sent command requestSent, not queued ones', async () => {
        const mock = await startMockRcon({ password: 'qpw', dropOn: c => c === 'one' });
        const client = createRconClient({ host: '127.0.0.1', port: mock.port, password: 'qpw', commandTimeoutMs: 1000 });
        await client.connect();
        const p1 = client.execute('one');
        const p2 = client.execute('two');
        const [r1, r2] = await Promise.all([
            p1.then(() => null, e => e),
            p2.then(() => null, e => e)
        ]);
        assert.ok(r1 && r1.requestSent === true, 'in-flight sent command should have requestSent=true');
        assert.ok(r2 && r2.requestSent !== true, 'queued unsent command must NOT have requestSent=true');
        assert.strictEqual(mock.commands.includes('two'), false, 'queued command should never have reached the socket');
        client.close();
        await mock.close();
    });
    await test('rcon: multi-chunk response (>=3800 bytes) is joined', async () => {
        const server = net.createServer((socket) => {
            let buf = Buffer.alloc(0);
            socket.on('data', (chunk) => {
                buf = Buffer.concat([buf, chunk]);
                const { packets, rest } = decodePackets(buf);
                buf = rest;
                for (const p of packets) {
                    if (p.type === 3) socket.write(encodePacket(p.id, 2, ''));
                    else if (p.type === 2) {
                        const part1 = 'A'.repeat(3900);
                        socket.write(encodePacket(p.id, 0, part1));
                        setTimeout(() => socket.write(encodePacket(p.id, 0, 'TAIL')), 5);
                    }
                }
            });
        });
        await new Promise(r => server.listen(0, '127.0.0.1', r));
        const client = createRconClient({ host: '127.0.0.1', port: server.address().port, password: 'x', commandTimeoutMs: 1500 });
        await client.connect();
        const out = await client.execute('long');
        assert.ok(out.endsWith('TAIL'), 'expected joined chunks ending with TAIL');
        assert.strictEqual(out.length, 3904);
        client.close();
        await new Promise(r => server.close(r));
    });

    console.log('== RCON layer fallbacks (no MSMP, no sampler) ==');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m8-'));
    const instDir = path.join(tmpRoot, 'instances', 'test');
    fs.mkdirSync(instDir, { recursive: true });
    fs.writeFileSync(path.join(instDir, 'server.properties'), 'server-port=25565\nlevel-name=world\n', 'utf8');
    fs.writeFileSync(path.join(instDir, 'whitelist.json'), JSON.stringify([{ uuid: 'u1', name: 'Steve' }]), 'utf8');
    fs.writeFileSync(path.join(instDir, 'ops.json'), JSON.stringify([{ uuid: 'u2', name: 'Admin', level: 4, bypassesPlayerLimit: false }]), 'utf8');
    fs.writeFileSync(path.join(instDir, 'banned-players.json'), JSON.stringify([{ uuid: 'u3', name: 'Griefer', reason: 'rules', expires: 'forever' }]), 'utf8');
    fs.writeFileSync(path.join(instDir, 'banned-ips.json'), JSON.stringify([{ ip: '10.0.0.9', reason: 'scan' }]), 'utf8');
    await config.ensureRconConfig(instDir);
    const st = config.readState(instDir);
    const rconMock = await startMockRcon({
        password: st.rcon.password,
        noReply: (cmd) => cmd.includes('silentcmd'),
        respond: (cmd) => {
            if (cmd === 'list') return 'There are 2 of a max of 20 players online: Steve, Alex';
            if (cmd.includes('data get entity Steve Pos')) return 'Steve has the following entity data: [12.5d, 64.0d, -3.25d]';
            if (cmd.includes('data get entity Steve Dimension')) return 'Steve has the following entity data: "minecraft:the_nether"';
            if (cmd.includes('data get entity Steve Health')) return 'Steve has the following entity data: 18.5f';
            if (cmd.includes('data get entity Steve playerGameType')) return 'Steve has the following entity data: 1';
            if (cmd.includes('data get entity Steve foodLevel')) return 'Steve has the following entity data: 17';
            if (cmd.includes('data get entity Steve XpLevel')) return 'Steve has the following entity data: 12';
            if (cmd.includes('time query minecraft:day') || cmd.includes('time query daytime')) return 'The time is 6000';
            if (cmd.includes('data get entity ErrorPlayer Pos')) return 'No entity was found: 123';
            return 'ok';
        }
    });
    st.rcon.port = rconMock.port;
    config.writeState(instDir, st);

    const scrollDir = path.join(instDir, 'scrolls', 'm8');
    fs.mkdirSync(scrollDir, { recursive: true });
    fs.writeFileSync(path.join(scrollDir, 'scroll.json'), JSON.stringify({
        id: 'm8', apiVersion: '1',
        requires: ['commands.register', 'messages.send'],
        optional: ['players.position', 'players.health', 'players.game_mode.read', 'players.food', 'players.xp',
            'players.list', 'world.time.get', 'scoreboard.read', 'server.allowlist', 'server.operators',
            'server.bans', 'server.ip_bans'],
        name: 'M8', main: 'index.js', enabled: true,
        permissions: ['command', 'events', 'players']
    }));
    fs.writeFileSync(path.join(scrollDir, 'index.js'), `
module.exports = async function(scroll) {
    global.__m8ctx = scroll;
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
    const ctx = global.__m8ctx;
    await engine.connectInstanceBridge('test', { rconRetries: 3, smpRetries: 0 });
    const connected = await waitFor(() => engine.getBridgeStatus('test').rcon.connected, 3000);
    assert.ok(connected, 'RCON did not connect: ' + JSON.stringify(engine.getBridgeStatus('test')));

    await test('RCON unlocks query/read capabilities without sampler or MSMP', () => {
        for (const cap of ['players.list', 'players.position', 'players.health', 'players.game_mode.read', 'players.food', 'players.xp', 'world.time.get', 'scoreboard.read', 'server.allowlist', 'server.operators', 'server.bans', 'server.ip_bans']) {
            assert.strictEqual(ctx.capabilities.has(cap), true, `missing ${cap}`);
        }
        assert.strictEqual(engine.getBridgeStatus('test').sampler.deployed, false);
    });

    await test('players.list parses RCON list output (en) and caches briefly', async () => {
        const before = rconMock.commands.filter(c => c === 'list').length;
        const list = await ctx.players.list();
        assert.deepStrictEqual(list.map(p => p.name), ['Steve', 'Alex']);
        assert.ok(instState.onlinePlayers.has('Alex'), 'online player table should sync');
        await ctx.players.list();
        const after = rconMock.commands.filter(c => c === 'list').length;
        assert.strictEqual(after - before, 1, 'second list() within 500ms should use cache');
    });

    await test('data get error output with digits is not mis-parsed as coordinates', async () => {
        const st = await engine.getBridgeRuntime('test')._readPlayerStateRcon('ErrorPlayer');
        assert.strictEqual(st.pos, null);
        assert.strictEqual(st.health, null);
    });

    await test('players.get falls back to RCON data get (pos/dimension/health/gameMode/food/level)', async () => {
        const p = await ctx.players.get('Steve');
        assert.deepStrictEqual(p.pos, { x: 12.5, y: 64, z: -3.25 });
        assert.strictEqual(p.dimension, 'the_nether');
        assert.strictEqual(p.health, 18.5);
        assert.strictEqual(p.gameMode, 'creative');
        assert.strictEqual(p.food, 17);
        assert.strictEqual(p.level, 12);
    });

    await test('players.list resyncs stale local online table even from cached query', async () => {
        instState.onlinePlayers.clear();
        const list = await ctx.players.list();
        assert.ok(list.some(p => p.name === 'Steve'));
        assert.ok(instState.onlinePlayers.has('Steve'), 'online table should be resynced from cached list');
        const p = await ctx.players.get('Steve');
        assert.strictEqual(p.online, true);
        assert.deepStrictEqual(p.pos, { x: 12.5, y: 64, z: -3.25 });
    });

    await test('world.time.get falls back to RCON time query (translated for 26.x)', async () => {
        const t = await ctx.world.time.get();
        assert.strictEqual(t, 6000);
        assert.ok(rconMock.commands.includes('time query minecraft:day'));
    });

    await test('management APIs fall back to list files + RCON commands', async () => {
        assert.deepStrictEqual((await ctx.server.allowlist.list()).map(x => x.name), ['Steve']);
        await ctx.server.allowlist.add('Alex');
        await ctx.server.allowlist.remove('Steve');
        await ctx.server.allowlist.clear();
        assert.ok(rconMock.commands.includes('whitelist add Alex'));
        assert.ok(rconMock.commands.includes('whitelist remove Steve'));

        const ops = await ctx.server.operators.list();
        assert.strictEqual(ops[0].name, 'Admin');
        await ctx.server.operators.add('Alex');
        await ctx.server.operators.remove('Admin');
        await ctx.server.operators.clear();
        assert.ok(rconMock.commands.includes('op Alex'));
        assert.ok(rconMock.commands.includes('deop Admin'));

        const bans = await ctx.server.bans.list();
        assert.strictEqual(bans[0].name, 'Griefer');
        await ctx.server.bans.add({ name: 'Alex', reason: 'spam' });
        await ctx.server.bans.remove('Griefer');
        await ctx.server.bans.clear();
        assert.ok(rconMock.commands.some(c => c.startsWith('ban Alex')));
        assert.ok(rconMock.commands.includes('pardon Griefer'));

        const ipBans = await ctx.server.ipBans.list();
        assert.strictEqual(ipBans[0].ip, '10.0.0.9');
        await ctx.server.ipBans.add({ ip: '10.0.0.5', reason: 'scan' });
        await ctx.server.ipBans.remove('10.0.0.9');
        await ctx.server.ipBans.clear();
        assert.ok(rconMock.commands.some(c => c.startsWith('ban-ip 10.0.0.5')));
        assert.ok(rconMock.commands.includes('pardon 10.0.0.9'));

        await ctx.server.allowlist.enable();
        await ctx.server.allowlist.disable();
        assert.ok(rconMock.commands.includes('whitelist on'));
        assert.ok(rconMock.commands.includes('whitelist off'));
    });

    await test('RCON timeout does NOT fall back to stdin (avoid duplicate execution)', async () => {
        const runtime = engine.getBridgeRuntime('test');
        runtime.rconClient.commandTimeoutMs = 250;
        stdinWrites.length = 0;
        await assert.rejects(
            () => ctx.players.give('Steve', 'silentcmd', 1),
            err => err.code === 'TIMEOUT'
        );
        assert.ok(rconMock.commands.some(c => c.includes('give Steve silentcmd 1')));
        assert.strictEqual(stdinWrites.some(c => c.includes('silentcmd')), false, 'must not duplicate command via stdin');
        runtime.rconClient.commandTimeoutMs = 5000;
    });

    await test('RCON connection drop after send does NOT duplicate command via stdin', async () => {
        const runtime = engine.getBridgeRuntime('test');
        rconMock.setDropOn(c => c.includes('dropcmd'));
        stdinWrites.length = 0;
        const ok = await ctx.players.give('Steve', 'dropcmd', 1);
        assert.notStrictEqual(ok, false);
        assert.ok(rconMock.commands.some(c => c.includes('give Steve dropcmd 1')));
        assert.strictEqual(stdinWrites.some(c => c.includes('dropcmd')), false, 'must not duplicate after socket close');
        rconMock.setDropOn(null);
        await waitFor(() => runtime.rconClient && runtime.rconClient.connected, 4000);
    });

    await test('oversized command (>1200 bytes, under old 4000 guess) bypasses RCON and uses stdin without dropping connection', async () => {
        stdinWrites.length = 0;
        rconMock.commands.length = 0;
        const longCmd = 'say ' + 'x'.repeat(1500);
        const ok = await engine.getBridgeRuntime('test').executeCommand(longCmd);
        assert.strictEqual(ok, true);
        assert.strictEqual(rconMock.commands.some(c => c.includes('xxxx')), false, 'must not send oversized packet via RCON');
        assert.ok(stdinWrites.some(c => c.includes('xxxx')), 'expected fallback to stdin');
        assert.strictEqual(engine.getBridgeStatus('test').rcon.connected, true);
    });

    await test('rcon: client rejects oversized command locally without closing socket', async () => {
        const mock = await startMockRcon({ password: 'lpw' });
        const client = createRconClient({ host: '127.0.0.1', port: mock.port, password: 'lpw', commandTimeoutMs: 1000 });
        await client.connect();
        await assert.rejects(
            () => client.execute('y'.repeat(1500)),
            err => err && err.code === 'INVALID_ARGUMENT'
        );
        assert.strictEqual(client.connected, true);
        assert.strictEqual(mock.commands.length, 0);
        client.close();
        await mock.close();
    });

    await test('hideCommandOutput filters stdin echo, RCON feedback and bridge command responses', async () => {
        engine.saveInstanceSettings('test', { hideCommandOutput: true });
        await ctx.messages.broadcast('hidden-test');
        assert.ok(rconMock.commands.some(c => c.startsWith('tellraw @a')), 'expected RCON tellraw command');
        const rconLine = '[21:00:00] [Server thread/INFO]: System chat: [Rcon: Gave 1 [Emerald] to Steve]';
        const dialogLine = '[21:00:00] [Server thread/INFO]: System chat: [Rcon: Displayed dialog to Steve]';
        const echoLine = '> [卷轴] tellraw @a {"text":"hi"}\n';
        const chatLine = '[21:00:01] [Server thread/INFO]: [Not Secure] <[探险家] Steve> !help';
        const deathLine = '[21:00:02] [Server thread/INFO]: System chat: Steve fell from a high place';
        const rconFeedback = '[21:00:02] [Server thread/INFO]: System chat: [Rcon: Teleported Steve to Alex]';
        assert.strictEqual(engine.filterConsoleMessageForDisplay('test', rconLine), '');
        assert.strictEqual(engine.filterConsoleMessageForDisplay('test', dialogLine), '');
        assert.strictEqual(engine.filterConsoleMessageForDisplay('test', echoLine), '');
        assert.strictEqual(engine.filterConsoleMessageForDisplay('test', rconFeedback), '');
        assert.strictEqual(engine.filterConsoleMessageForDisplay('test', chatLine), chatLine);
        assert.strictEqual(engine.filterConsoleMessageForDisplay('test', deathLine), deathLine);
        // 关闭隐藏后恢复全部展示
        engine.saveInstanceSettings('test', { hideCommandOutput: false });
        assert.strictEqual(engine.filterConsoleMessageForDisplay('test', rconLine), rconLine);
        assert.strictEqual(engine.filterConsoleMessageForDisplay('test', echoLine), echoLine);
    });

    await test('cleanup', () => {
        engine.closeInstanceBridge('test');
        engine.unloadInstance('test');
    });

    await rconMock.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    console.log(`\n通过 ${passed} 项测试`);
    if (process.exitCode) process.exit(process.exitCode);
})();
