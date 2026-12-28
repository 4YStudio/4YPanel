#!/usr/bin/env node
'use strict';

/**
 * M9 测试：第三层（数据包采样器）能力触发、按需生成、版本格式与降级。
 * 运行：node scripts/test-scroll-bridge-m9.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const config = require('../bridge/config.js');
const samplerMod = require('../bridge/adapters/sampler.js');
const { encodePacket, decodePackets } = require('../bridge/adapters/rcon.js');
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
                if (p.type === 3) socket.write(encodePacket(p.body === password ? p.id : -1, 2, ''));
                else if (p.type === 2) {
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
    console.log('== sampler generation ==');
    await test('capability triggers cover all sampler capabilities (incl. health/food/xp/game_mode.read)', () => {
        for (const cap of samplerMod.SAMPLER_CAPABILITIES) {
            assert.strictEqual(samplerMod.manifestsNeedSampler([{ optional: [cap] }]), true, `optional ${cap} should trigger sampler`);
            assert.strictEqual(samplerMod.manifestsNeedSampler([{ requires: [cap] }]), true, `requires ${cap} should trigger sampler`);
        }
        assert.strictEqual(samplerMod.manifestsNeedSampler([{ requires: ['players.list'] }]), false);
        const needed = samplerMod.getNeededSamplerCapabilities([{ optional: ['players.food', 'world.time.get', 'messages.send'] }]);
        assert.deepStrictEqual(Array.from(needed).sort(), ['players.food', 'world.time.get']);
    });
    await test('pack_format maps by MC version', () => {
        assert.strictEqual(samplerMod.getPackFormat('1.16.5'), 6);
        assert.strictEqual(samplerMod.getPackFormat('1.17.1'), 7);
        assert.strictEqual(samplerMod.getPackFormat('1.18.2'), 8);
        assert.strictEqual(samplerMod.getPackFormat('1.19.2'), 10);
        assert.strictEqual(samplerMod.getPackFormat('1.20.1'), 15);
        assert.strictEqual(samplerMod.getPackFormat('1.20.4'), 26);
        assert.strictEqual(samplerMod.getPackFormat('1.20.6'), 41);
        assert.strictEqual(samplerMod.getPackFormat('1.21.1'), 48);
        assert.strictEqual(samplerMod.getPackFormat('1.21.4'), 61);
        assert.strictEqual(samplerMod.getPackFormat('1.21.5'), 71);
        assert.strictEqual(samplerMod.getPackFormat('26.3'), 71);
    });
    await test('capturePlayers=false generates time-only datapack (no capture function / @a call)', () => {
        const instDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m9-dp-'));
        fs.writeFileSync(path.join(instDir, 'server.properties'), 'level-name=world\n', 'utf8');
        fs.mkdirSync(path.join(instDir, 'world'), { recursive: true });
        fs.writeFileSync(path.join(instDir, 'world', 'level.dat'), 'x');
        const res = samplerMod.deploySamplerDatapack({ instDir, mcVersion: '1.20.4', tickInterval: 20, capturePlayers: false });
        assert.strictEqual(res.deployed, true);
        assert.strictEqual(res.capturePlayers, false);
        const dir = samplerMod.getDatapackDir(instDir, 'world');
        const meta = JSON.parse(fs.readFileSync(path.join(dir, 'pack.mcmeta'), 'utf8'));
        assert.strictEqual(meta.pack.pack_format, 26);
        const sample = fs.readFileSync(path.join(dir, 'data', 'scrollbridge', 'function', 'sample.mcfunction'), 'utf8');
        assert.ok(sample.includes('time query daytime'));
        assert.ok(!sample.includes('capture'));
        assert.strictEqual(fs.existsSync(path.join(dir, 'data', 'scrollbridge', 'function', 'capture.mcfunction')), false);
        const load = fs.readFileSync(path.join(dir, 'data', 'scrollbridge', 'function', 'load.mcfunction'), 'utf8');
        assert.ok(load.includes('scrollbridge_timer'));
        assert.ok(!load.includes('scrollbridge_x'));

        // 再切回需要玩家数据的模式：应生成 capture 文件并移除旧的时间-only capture 缺失状态
        const res2 = samplerMod.deploySamplerDatapack({ instDir, mcVersion: '1.20.4', tickInterval: 20, capturePlayers: true });
        assert.strictEqual(res2.capturePlayers, true);
        assert.ok(fs.existsSync(path.join(dir, 'data', 'scrollbridge', 'function', 'capture.mcfunction')));
        assert.ok(fs.readFileSync(path.join(dir, 'data', 'scrollbridge', 'function', 'sample.mcfunction'), 'utf8').includes('capture'));

        samplerMod.removeSamplerDatapack({ instDir });
        assert.strictEqual(fs.existsSync(dir), false);
        fs.rmSync(instDir, { recursive: true, force: true });
    });

    console.log('== engine integration ==');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m9-'));
    const instDir = path.join(tmpRoot, 'instances', 'test');
    fs.mkdirSync(path.join(instDir, 'world'), { recursive: true });
    fs.writeFileSync(path.join(instDir, 'server.properties'), 'server-port=25565\nlevel-name=world\n', 'utf8');
    fs.writeFileSync(path.join(instDir, 'world', 'level.dat'), 'x');
    await config.ensureRconConfig(instDir);
    const st = config.readState(instDir);
    const rconMock = await startMockRcon({
        password: st.rcon.password,
        respond: (cmd) => {
            if (cmd.includes('scoreboard players get')) return 'Unknown scoreboard objective'; // 模拟数据包尚未 reload
            if (cmd.includes('data get storage scrollbridge:snapshot time')) return 'Unknown storage';
            if (cmd.includes('time query minecraft:day') || cmd.includes('time query daytime')) return 'The time is 7000';
            if (cmd.includes('data get entity Steve Pos')) return 'Steve has the following entity data: [1.5d, 70.0d, 2.0d]';
            if (cmd.includes('data get entity Steve Dimension')) return 'Steve has the following entity data: "minecraft:overworld"';
            if (cmd.includes('data get entity Steve Health')) return 'Steve has the following entity data: 19.0f';
            if (cmd.includes('data get entity Steve playerGameType')) return 'Steve has the following entity data: 0';
            return 'ok';
        }
    });
    st.rcon.port = rconMock.port;
    config.writeState(instDir, st);

    // 只声明 world.time.get 的卷轴
    const timeDir = path.join(instDir, 'scrolls', 'time-only');
    fs.mkdirSync(timeDir, { recursive: true });
    fs.writeFileSync(path.join(timeDir, 'scroll.json'), JSON.stringify({
        id: 'time-only', apiVersion: '1', requires: ['world.time.get'], optional: [],
        name: 'TimeOnly', main: 'index.js', enabled: true, permissions: ['command', 'events', 'players']
    }));
    fs.writeFileSync(path.join(timeDir, 'index.js'), 'module.exports = async (scroll) => { global.__m9ctx = scroll; };');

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
    const ctx = global.__m9ctx;

    await test('time-only scroll deploys time-only datapack; adding player-state scroll upgrades + reloads', async () => {
        const dir = samplerMod.getDatapackDir(instDir, 'world');
        assert.ok(fs.existsSync(dir));
        assert.strictEqual(fs.existsSync(path.join(dir, 'data', 'scrollbridge', 'function', 'capture.mcfunction')), false);
        assert.strictEqual(engine.getBridgeStatus('test').sampler.deployed, true);

        // 新增一个只声明 players.food 的卷轴 → 需要玩家采样，应升级数据包并触发 reload
        const foodDir = path.join(instDir, 'scrolls', 'food-only');
        fs.mkdirSync(foodDir, { recursive: true });
        fs.writeFileSync(path.join(foodDir, 'scroll.json'), JSON.stringify({
            id: 'food-only', apiVersion: '1', requires: ['players.food'], optional: [],
            name: 'FoodOnly', main: 'index.js', enabled: true, permissions: ['command', 'events', 'players']
        }));
        fs.writeFileSync(path.join(foodDir, 'index.js'), 'module.exports = async (scroll) => {};');
        await engine.loadScroll('test', 'food-only');
        await waitFor(() => fs.existsSync(path.join(dir, 'data', 'scrollbridge', 'function', 'capture.mcfunction')), 1000);
        assert.ok(fs.existsSync(path.join(dir, 'data', 'scrollbridge', 'function', 'capture.mcfunction')), 'capture should be generated after adding food-only scroll');
        await waitFor(() => stdinWrites.includes('reload'), 1000);
        assert.ok(stdinWrites.includes('reload'), 'expected reload after sampler upgrade');

        // 再加载同能力卷轴 → 不重复部署/reload
        const reloadCount = stdinWrites.filter(x => x === 'reload').length;
        const food2Dir = path.join(instDir, 'scrolls', 'food-only2');
        fs.mkdirSync(food2Dir, { recursive: true });
        fs.writeFileSync(path.join(food2Dir, 'scroll.json'), JSON.stringify({
            id: 'food-only2', apiVersion: '1', requires: ['players.food'], optional: [],
            name: 'FoodOnly2', main: 'index.js', enabled: true, permissions: ['command', 'events', 'players']
        }));
        fs.writeFileSync(path.join(food2Dir, 'index.js'), 'module.exports = async (scroll) => {};');
        await engine.loadScroll('test', 'food-only2');
        assert.strictEqual(stdinWrites.filter(x => x === 'reload').length, reloadCount, 'should not reload again when sampler config unchanged');
    });

    await test('sampler read failures fall back to RCON data get / time query seamlessly', async () => {
        await engine.connectInstanceBridge('test', { rconRetries: 3, smpRetries: 0 });
        const ok = await waitFor(() => engine.getBridgeStatus('test').rcon.connected, 3000);
        assert.ok(ok, 'rcon not connected');
        // 采样器 scoreboard 读失败（Unknown objective）→ runtime 回退 data get
        const p = await ctx.players.get('Steve');
        assert.deepStrictEqual(p.pos, { x: 1.5, y: 70, z: 2 });
        assert.strictEqual(p.dimension, 'overworld');
        assert.strictEqual(p.health, 19);
        assert.strictEqual(p.gameMode, 'survival');
        // 时间采样 storage 读取失败 → 回退 RCON time query
        assert.strictEqual(await ctx.world.time.get(), 7000);
        assert.ok(rconMock.commands.some(c => c.includes('data get storage scrollbridge:snapshot time')));
        assert.ok(rconMock.commands.some(c => c.includes('time query minecraft:day')));
    });

    await test('cleanup removes sampler datapack', () => {
        engine.closeInstanceBridge('test');
        engine.unloadInstance('test');
        assert.strictEqual(fs.existsSync(samplerMod.getDatapackDir(instDir, 'world')), false);
    });

    await rconMock.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    console.log(`\n通过 ${passed} 项测试`);
    if (process.exitCode) process.exit(process.exitCode);
})();
