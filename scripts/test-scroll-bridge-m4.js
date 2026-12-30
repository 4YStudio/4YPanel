#!/usr/bin/env node
'use strict';

/**
 * M4 测试：数据包采样器生成/清理 + SamplerAdapter + 引擎能力解锁 + stats 文件数据源。
 * 运行：node scripts/test-scroll-bridge-m4.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const config = require('../bridge/config.js');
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

function startMockRconSampler(args = {}) {
    const x = args.x ?? 1234, y = args.y ?? 6400, z = args.z ?? -250, dim = args.dim ?? 0;
    const time = args.time ?? 6000;
    const password = args.password || 'pw';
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
                    let out = '';
                    if (p.body.includes('data get storage scrollbridge:snapshot time')) {
                        out = `Storage scrollbridge:snapshot has the following contents: ${time}`;
                    } else if (p.body.includes('scoreboard players get')) {
                        const m = p.body.match(/scrollbridge_(x|y|z|dim)/);
                        const key = m ? m[1] : 'x';
                        const val = { x, y, z, dim }[key];
                        // 随机使用中文风格回包，验证解析不依赖英文
                        out = key === 'y' ? `Steve 拥有 ${val} [scrollbridge_${key}]` : `Steve has ${val} [scrollbridge_${key}]`;
                    } else {
                        out = 'ok';
                    }
                    socket.write(encodePacket(p.id, 0, out));
                }
            }
        });
    });
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
        server, port: server.address().port, commands,
        close() { return new Promise(r => server.close(r)); }
    })));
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
    console.log('== sampler datapack ==');
    await test('deploy generates versioned functions, dual dirs, load/tick tags, cleanup', () => {
        const instDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m4-dp-'));
        fs.writeFileSync(path.join(instDir, 'server.properties'), 'level-name=world\n', 'utf8');
        fs.mkdirSync(path.join(instDir, 'world'), { recursive: true });
        fs.writeFileSync(path.join(instDir, 'world', 'level.dat'), 'x');

        const modern = samplerMod.deploySamplerDatapack({ instDir, mcVersion: '26.3', tickInterval: 40 });
        assert.strictEqual(modern.deployed, true);
        const dir = samplerMod.getDatapackDir(instDir, 'world');
        assert.strictEqual(dir, modern.dir);
        const meta = JSON.parse(fs.readFileSync(path.join(dir, 'pack.mcmeta'), 'utf8'));
        assert.ok(meta.pack.supported_formats);
        const sampleModern = fs.readFileSync(path.join(dir, 'data', 'scrollbridge', 'function', 'sample.mcfunction'), 'utf8');
        assert.ok(sampleModern.includes('time query minecraft:day'));
        assert.ok(sampleModern.includes('execute store result storage scrollbridge:snapshot time int 1'));
        const capture = fs.readFileSync(path.join(dir, 'data', 'scrollbridge', 'function', 'capture.mcfunction'), 'utf8');
        assert.ok(capture.includes('data get entity @s Pos[0] 100'));
        // 维度判定必须走 location_check 谓词（execute in + if entity @s 恒真，会把所有玩家判成末地）
        assert.ok(capture.includes('execute as @s at @s if predicate scrollbridge:dim_overworld run scoreboard players set @s scrollbridge_dim 0'));
        assert.ok(capture.includes('execute as @s at @s if predicate scrollbridge:dim_the_nether run scoreboard players set @s scrollbridge_dim 1'));
        assert.ok(capture.includes('execute as @s at @s if predicate scrollbridge:dim_the_end run scoreboard players set @s scrollbridge_dim 2'));
        assert.ok(!capture.includes('execute in minecraft:the_end if entity @s run scoreboard players set @s scrollbridge_dim 2'));
        for (const pname of ['dim_overworld', 'dim_the_nether', 'dim_the_end']) {
            assert.ok(fs.existsSync(path.join(dir, 'data', 'scrollbridge', 'predicate', pname + '.json')), 'missing predicate ' + pname);
            assert.ok(fs.existsSync(path.join(dir, 'data', 'scrollbridge', 'predicates', pname + '.json')), 'missing legacy predicate ' + pname);
        }
        const pred = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'scrollbridge', 'predicate', 'dim_the_end.json'), 'utf8'));
        assert.strictEqual(pred.type, 'minecraft:location_check');
        assert.strictEqual(pred.predicate.dimension, 'minecraft:the_end');
        assert.ok(fs.existsSync(path.join(dir, 'data', 'minecraft', 'tags', 'function', 'tick.json')));
        assert.ok(fs.existsSync(path.join(dir, 'data', 'scrollbridge', 'functions', 'tick.mcfunction')));
        assert.ok(fs.readFileSync(path.join(dir, 'data', 'scrollbridge', 'functions', 'tick.mcfunction'), 'utf8').includes('matches 40..'));

        const legacy = samplerMod.deploySamplerDatapack({ instDir, mcVersion: '1.20.4', tickInterval: 20 });
        assert.strictEqual(legacy.deployed, true);
        const sampleLegacy = fs.readFileSync(path.join(dir, 'data', 'scrollbridge', 'function', 'sample.mcfunction'), 'utf8');
        assert.ok(sampleLegacy.includes('time query daytime'));

        const old = samplerMod.deploySamplerDatapack({ instDir, mcVersion: '1.12.2' });
        assert.strictEqual(old.deployed, false);
        assert.strictEqual(old.skipped, 'unsupported_version');

        samplerMod.removeSamplerDatapack({ instDir });
        assert.strictEqual(fs.existsSync(dir), false);
        fs.rmSync(instDir, { recursive: true, force: true });
    });
    await test('parseLastInt tolerant to en/zh output', () => {
        assert.strictEqual(samplerMod.parseLastInt('Steve has -1234 [scrollbridge_x]'), -1234);
        assert.strictEqual(samplerMod.parseLastInt('Steve 拥有 6400 [scrollbridge_y]'), 6400);
        assert.strictEqual(samplerMod.parseLastInt('Storage scrollbridge:snapshot has the following contents: 18000'), 18000);
        assert.strictEqual(samplerMod.parseLastInt('no numbers'), null);
    });

    console.log('== sampler adapter + engine integration ==');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m4-'));
    const instDir = path.join(tmpRoot, 'instances', 'test');
    fs.mkdirSync(path.join(instDir, 'world', 'players', 'stats'), { recursive: true });
    fs.writeFileSync(path.join(instDir, 'server.properties'), 'server-port=25565\nlevel-name=world\n', 'utf8');
    fs.writeFileSync(path.join(instDir, 'world', 'level.dat'), 'x');
    const uuid = '11111111-2222-3333-4444-555555555555';
    fs.writeFileSync(path.join(instDir, 'usercache.json'), JSON.stringify([{ name: 'Steve', uuid }]), 'utf8');
    fs.writeFileSync(path.join(instDir, 'world', 'players', 'stats', `${uuid}.json`), JSON.stringify({
        'minecraft:custom': {
            'minecraft:play_time': 72000,
            'minecraft:walk_one_cm': 50000,
            'minecraft:mob_kills': 7,
            'minecraft:deaths': 2,
            'minecraft:jump': 12
        },
        'minecraft:mined': { 'minecraft:stone': 100, 'minecraft:dirt': 50 }
    }), 'utf8');
    await config.ensureRconConfig(instDir);
    const st0 = config.readState(instDir);
    const rconMock = await startMockRconSampler({ x: 1234, y: 6400, z: -250, dim: 1, time: 6000, password: st0.rcon.password });
    st0.rcon.port = rconMock.port;
    config.writeState(instDir, st0);

    const scrollDir = path.join(instDir, 'scrolls', 'sampler-scroll');
    fs.mkdirSync(scrollDir, { recursive: true });
    fs.writeFileSync(path.join(scrollDir, 'scroll.json'), JSON.stringify({
        id: 'sampler-scroll', apiVersion: '1',
        requires: ['players.position', 'world.time.get'],
        optional: [],
        name: '采样测试', main: 'index.js', enabled: true,
        permissions: ['events', 'players', 'storage', 'schedule']
    }));
    fs.writeFileSync(path.join(scrollDir, 'index.js'), `
module.exports = async function(scroll) {
    global.__m4ctx = scroll;
    return { destroy: async () => {} };
};
`);
    const stdinWrites = [];
    const fakeStdin = { destroyed: false, writable: true, on() {}, write(s) { stdinWrites.push(String(s).trim()); return true; } };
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
    const ctx = global.__m4ctx;

    await test('sampler deployed on scroll load; RCON attach unlocks position/time capabilities', async () => {
        // 加载卷轴时已部署数据包
        assert.ok(fs.existsSync(samplerMod.getDatapackDir(instDir, 'world')));
        await engine.connectInstanceBridge('test', { rconRetries: 3, smpRetries: 0 });
        const ok = await waitFor(() => engine.getBridgeStatus('test').rcon.connected, 3000);
        assert.ok(ok, 'rcon did not connect');
        assert.strictEqual(ctx.capabilities.has('players.position'), true);
        assert.strictEqual(ctx.capabilities.has('world.time.get'), true);
        assert.strictEqual(ctx.capabilities.has('server.settings'), false);

        const t = await ctx.world.time.get();
        assert.strictEqual(t, 6000);
        const st = await ctx.players.get('Steve');
        assert.strictEqual(st.online, true);
        assert.deepStrictEqual(st.pos, { x: 12.34, y: 64, z: -2.5 });
        assert.strictEqual(st.dimension, 'the_nether');
        assert.ok(rconMock.commands.some(c => c.includes('data get storage scrollbridge:snapshot time')));
        assert.ok(rconMock.commands.some(c => c.includes('scoreboard players get Steve scrollbridge_x')));
        assert.ok(stdinWrites.some(c => c === 'reload'), 'expected reload after deploying sampler');
    });

    await test('stats file data source returns normalized fields (zero commands)', async () => {
        const s = await ctx.players.stats('Steve');
        assert.ok(s);
        assert.strictEqual(s.playSeconds, 3600);
        assert.strictEqual(s.distanceMeters, 500);
        assert.strictEqual(s.mined, 150);
        assert.strictEqual(s.kills, 7);
        assert.strictEqual(s.deaths, 2);
        assert.strictEqual(s.jumps, 12);
        // 再读一次走文件，不产生额外 RCON/命令
        const before = rconMock.commands.length;
        await ctx.players.stats('Steve');
        assert.strictEqual(rconMock.commands.length, before);
    });

    await test('removeSampler / unloadInstance cleans datapack and downgrades sampler capabilities', async () => {
        engine.removeSampler('test');
        assert.strictEqual(fs.existsSync(samplerMod.getDatapackDir(instDir, 'world')), false);
        assert.strictEqual(engine.getBridgeStatus('test').sampler.deployed, false);
        // 采样器移除后，位置能力可由 RCON data get 兜底（mock 不返回坐标 → pos 为 null）
        assert.strictEqual(ctx.capabilities.has('players.position'), true);
        const fallbackInfo = await ctx.players.get('Steve');
        assert.strictEqual(fallbackInfo.pos, null);
        // 重新部署后卸载实例应清理
        samplerMod.deploySamplerDatapack({ instDir, mcVersion: '26.3' });
        assert.ok(fs.existsSync(samplerMod.getDatapackDir(instDir, 'world')));
        engine.closeInstanceBridge('test');
        engine.unloadInstance('test');
        assert.strictEqual(fs.existsSync(samplerMod.getDatapackDir(instDir, 'world')), false);
    });

    await rconMock.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });

    console.log(`\n通过 ${passed} 项测试`);
    if (process.exitCode) process.exit(process.exitCode);
})();
