#!/usr/bin/env node
'use strict';

/**
 * M15 测试：世界 Boss 兼容层接口（world.entities / world.chunks / world.bossbar）。
 * 运行：node scripts/test-scroll-bridge-m15.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const config = require('../bridge/config.js');
const cmds = require('../bridge/translate/commands.js');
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
    console.log('== world entity/bossbar command builders ==');
    await test('summon builder: modern SNBT CustomName + tags + flags; legacy JSON string CustomName', () => {
        const modern = cmds.summonEntityCommand('minecraft:wither_skeleton', { x: 10, y: 64, z: 20 }, {
            tags: ['pg_worldboss'], name: { text: '世界BOSS', color: 'red' }, maxHealth: 500
        }, '26.3');
        assert.ok(modern.includes('Tags:["pg_worldboss"]'), modern);
        assert.ok(modern.includes('CustomName:{text:"世界BOSS",color:"red"}'), modern);
        assert.ok(modern.includes('CustomNameVisible:1b'));
        assert.ok(modern.includes('PersistenceRequired:1b'));
        const piglin = cmds.summonEntityCommand('minecraft:piglin_brute', { x: 0, y: 64, z: 0 }, {
            tags: ['boss'], noZombification: true
        }, '26.3');
        assert.ok(piglin.includes('IsImmuneToZombification:1b'), piglin);
        const legacy = cmds.summonEntityCommand('minecraft:zombie', { x: 0, y: 64, z: 0 }, {
            tags: ['boss'], name: { text: 'Boss', color: 'red' }
        }, '1.20.4');
        assert.ok(legacy.includes('CustomName:"{\\"text\\":\\"Boss\\",\\"color\\":\\"red\\"}"'), legacy);
        assert.throws(() => cmds.summonEntityCommand('minecraft:zombie', { x: 0, y: 0, z: 0 }, {}, '26.3'), /tag/);
        assert.throws(() => cmds.summonEntityCommand('minecraft:zombie', { x: 0, y: 64, z: 0 }, { tags: ['bad tag'] }, '26.3'));
        assert.throws(() => cmds.summonEntityCommand('minecraft:zombie; op', { x: 0, y: 64, z: 0 }, { tags: ['x'] }, '26.3'));
    });
    await test('attribute / data merge / data get / exists / kill builders + dimension wrapper', () => {
        assert.strictEqual(cmds.entityAttributeCommand('@e[tag=pg_worldboss,limit=1]', 'max_health', 500, '1.20.4'),
            'attribute @e[tag=pg_worldboss,limit=1] generic.max_health base set 500');
        assert.strictEqual(cmds.entityAttributeCommand('@e[tag=pg_worldboss,limit=1]', 'max_health', 500, '26.3'),
            'attribute @e[tag=pg_worldboss,limit=1] minecraft:max_health base set 500');
        assert.strictEqual(cmds.entityDataMergeCommand('@e[tag=x,limit=1]', '{Health:500f}'),
            'data merge entity @e[tag=x,limit=1] {Health:500f}');
        assert.strictEqual(cmds.entityDataGetCommand('@e[tag=x,limit=1]', 'Health'),
            'data get entity @e[tag=x,limit=1] Health');
        assert.strictEqual(cmds.entityExistsCommand('@e[tag=x,limit=1]'), 'execute if entity @e[tag=x,limit=1]');
        assert.strictEqual(cmds.entityKillCommand('@e[tag=x]'), 'kill @e[tag=x]');
        assert.strictEqual(cmds.withDimensionCommand('overworld', 'kill @e[tag=x]'),
            'execute in minecraft:overworld run kill @e[tag=x]');
        assert.strictEqual(cmds.withDimensionCommand('the_nether', 'kill @e[tag=x]'),
            'execute in minecraft:the_nether run kill @e[tag=x]');
        assert.strictEqual(cmds.itemReplaceEntityCommand('@e[tag=x,limit=1]', 'weapon.mainhand', 'minecraft:netherite_sword'),
            'item replace entity @e[tag=x,limit=1] weapon.mainhand with minecraft:netherite_sword');
        assert.strictEqual(cmds.spreadPlayersCommand({ x: 0, z: 0 }, 10, 24, 320, '@e[tag=t,limit=1]'),
            'spreadplayers 0 0 10 24 under 320 false @e[tag=t,limit=1]');
        assert.throws(() => cmds.spreadPlayersCommand({ x: 0, z: 0 }, 30, 24, 320, '@e[tag=t]'));
        assert.throws(() => cmds.spreadPlayersCommand({ x: 0, z: 0 }, -1, 24, 320, '@e[tag=t]'));
        assert.throws(() => cmds.spreadPlayersCommand({ x: 0, z: 0 }, 10, 24, 500, '@e[tag=t]'));
        assert.throws(() => cmds.itemReplaceEntityCommand('@e[tag=x,limit=1]', 'inventory.0', 'minecraft:stone'));
        assert.throws(() => cmds.entityDataGetCommand('@e[tag=x,limit=1] extra', 'Health'));
        assert.strictEqual(cmds.rideMountCommand('@e[tag=r,limit=1]', '@e[tag=v,limit=1]'),
            'ride @e[tag=r,limit=1] mount @e[tag=v,limit=1]');
        assert.throws(() => cmds.rideMountCommand('Steve', '@e[tag=v,limit=1]'));
        assert.ok(cmds.itemReplaceEntityCommand('@e[tag=x,limit=1]', 'weapon.mainhand',
            'minecraft:netherite_sword[enchantments={sharpness:5,unbreaking:3}]').includes('[enchantments={sharpness:5,unbreaking:3}]'));
    });
    await test('bossbar builders validate color/style/id and produce SNBT title', () => {
        assert.strictEqual(cmds.bossbarAddCommand('pg_worldboss', { text: '世界BOSS', color: 'red', bold: true }, '26.3'),
            'bossbar add pg_worldboss {text:"世界BOSS",color:"red",bold:true}');
        assert.strictEqual(cmds.bossbarSetCommand('pg_worldboss', 'color', 'red'), 'bossbar set pg_worldboss color red');
        assert.strictEqual(cmds.bossbarSetCommand('pg_worldboss', 'style', 'notched_10'), 'bossbar set pg_worldboss style notched_10');
        assert.strictEqual(cmds.bossbarSetCommand('pg_worldboss', 'max', 500), 'bossbar set pg_worldboss max 500');
        assert.strictEqual(cmds.bossbarSetCommand('pg_worldboss', 'value', 321), 'bossbar set pg_worldboss value 321');
        assert.strictEqual(cmds.bossbarSetCommand('pg_worldboss', 'players', '@a'), 'bossbar set pg_worldboss players @a');
        assert.strictEqual(cmds.bossbarSetCommand('pg_worldboss', 'visible', true), 'bossbar set pg_worldboss visible true');
        assert.strictEqual(cmds.bossbarRemoveCommand('pg_worldboss'), 'bossbar remove pg_worldboss');
        assert.throws(() => cmds.bossbarSetCommand('pg_worldboss', 'color', 'rainbow'));
        assert.throws(() => cmds.bossbarAddCommand('bad id', 'x', '26.3'));
        assert.throws(() => cmds.bossbarSetCommand('pg_worldboss', 'max', -1));
    });

    console.log('== runtime routing / capabilities ==');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m15-'));
    const instDir = path.join(tmpRoot, 'instances', 'test');
    fs.mkdirSync(path.join(instDir, 'world'), { recursive: true });
    fs.writeFileSync(path.join(instDir, 'server.properties'), 'server-port=25565\nlevel-name=world\n', 'utf8');
    fs.writeFileSync(path.join(instDir, 'world', 'level.dat'), 'x');
    await config.ensureRconConfig(instDir);
    const st = config.readState(instDir);
    const rcon = await startMockRcon({
        password: st.rcon.password,
        respond: (cmd) => {
            if (cmd === 'list') return 'There are 1 of a max of 20 players online: Steve';
            if (cmd.includes('execute if entity @e[tag=pg_worldboss,limit=1]')) return 'Test passed. Count: 1';
            if (cmd.includes('data get entity @e[tag=pg_worldboss,limit=1] Health')) return 'BOSS has the following entity data: 321.0f';
            if (cmd.includes('execute if entity @e[tag=missing')) return 'Test failed';
            if (cmd.includes('if block ')) return 'Test passed';
            if (cmd.includes('forceload query')) {
                return cmd.includes('forceload query 10 10')
                    ? 'Chunk at [0, 0] in minecraft:overworld is marked for force loading'
                    : 'Chunk at [0, 0] in minecraft:overworld is not marked for force loading';
            }
            if (/data get entity @e\[tag=4ysurf_[^\]]+\] Pos/.test(cmd)) return 'Marker has the following entity data: [12.5d, 80.0d, 12.5d]';
            if (cmd.includes('data get entity @e[tag=pg_worldboss,limit=1] Pos')) return 'BOSS has the following entity data: [12.5d, 80.0d, 12.5d]';
            return 'ok';
        }
    });
    st.rcon.port = rcon.port;
    config.writeState(instDir, st);

    const scrollDir = path.join(instDir, 'scrolls', 'm15');
    fs.mkdirSync(scrollDir, { recursive: true });
    fs.writeFileSync(path.join(scrollDir, 'scroll.json'), JSON.stringify({
        id: 'm15', apiVersion: '1',
        requires: ['commands.register', 'messages.send'],
        optional: ['world.entities.spawn', 'world.entities.query', 'world.entities.remove', 'world.chunks.forceload', 'world.bossbar'],
        name: 'M15', main: 'index.js', enabled: true,
        permissions: ['command', 'events', 'players', 'storage', 'schedule']
    }));
    fs.writeFileSync(path.join(scrollDir, 'index.js'), `
module.exports = async function(scroll) {
    global.__m15ctx = scroll;
    return { destroy: async () => {} };
};
`);
    const instState = {
        status: 'running',
        process: { stdin: { destroyed: false, writable: true, on() {}, write() { return true; } }, killed: false },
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
    const ctx = global.__m15ctx;
    await engine.connectInstanceBridge('test', { rconRetries: 3, smpRetries: 0 });
    await waitFor(() => engine.getBridgeStatus('test').rcon.connected, 3000);

    await test('new world capabilities are exposed through capability map', () => {
        for (const cap of ['world.entities.spawn', 'world.entities.query', 'world.entities.remove', 'world.entities.mount', 'world.chunks.forceload', 'world.terrain.findSurface', 'world.bossbar']) {
            assert.strictEqual(ctx.capabilities.has(cap), true, `missing capability ${cap}`);
        }
    });

    await test('world.entities.spawn emits summon + attributes + health + equipment + effects', async () => {
        rcon.commands.length = 0;
        const ok = await ctx.world.entities.spawn('minecraft:wither_skeleton', { x: 10, y: 64, z: 20 }, {
            tags: ['pg_worldboss'],
            name: { text: '世界BOSS', color: 'red' },
            persistent: true,
            glowing: true,
            maxHealth: 500,
            health: 500,
            attackDamage: 12,
            armor: 8,
            movementSpeed: 0.28,
            dimension: 'overworld',
            equipment: [{ slot: 'weapon.mainhand', item: 'minecraft:netherite_sword' }],
            effects: [{ id: 'speed', amplifier: 1, seconds: 300 }]
        });
        assert.strictEqual(ok, true);
        const issued = rcon.commands;
        assert.ok(issued.some(c => c.startsWith('execute in minecraft:overworld run summon minecraft:wither_skeleton 10 64 20 {')), JSON.stringify(issued));
        const summon = issued.find(c => c.includes('summon minecraft:wither_skeleton'));
        assert.ok(summon.includes('Tags:["pg_worldboss"]'), summon);
        assert.ok(summon.includes('CustomName:{text:"世界BOSS",color:"red"}'), summon);
        assert.ok(summon.includes('Glowing:1b'), summon);
        assert.ok(issued.some(c => c.includes('attribute @e[tag=pg_worldboss,limit=1] minecraft:max_health base set 500')), JSON.stringify(issued));
        assert.ok(issued.some(c => c.includes('attribute @e[tag=pg_worldboss,limit=1] minecraft:attack_damage base set 12')), JSON.stringify(issued));
        assert.ok(issued.some(c => c.includes('attribute @e[tag=pg_worldboss,limit=1] minecraft:armor base set 8')), JSON.stringify(issued));
        assert.ok(issued.some(c => c.includes('attribute @e[tag=pg_worldboss,limit=1] minecraft:movement_speed base set 0.28')), JSON.stringify(issued));
        assert.ok(issued.some(c => c.includes('data merge entity @e[tag=pg_worldboss,limit=1] {Health:500f}')), JSON.stringify(issued));
        assert.ok(issued.some(c => c.includes('item replace entity @e[tag=pg_worldboss,limit=1] weapon.mainhand with minecraft:netherite_sword')), JSON.stringify(issued));
        assert.ok(issued.some(c => c.includes('effect give @e[tag=pg_worldboss,limit=1] speed 300 1')), JSON.stringify(issued));
    });

    await test('world.entities.query parses existence/count/health/pos and missing entity', async () => {
        rcon.commands.length = 0;
        const q = await ctx.world.entities.query('@e[tag=pg_worldboss,limit=1]', { dimension: 'overworld' });
        assert.deepStrictEqual(q, { exists: true, count: 1, health: 321 });
        assert.ok(rcon.commands.some(c => c.includes('execute in minecraft:overworld run execute if entity @e[tag=pg_worldboss,limit=1]')));
        assert.ok(rcon.commands.some(c => c.includes('data get entity @e[tag=pg_worldboss,limit=1] Health')));
        const qp = await ctx.world.entities.query('@e[tag=pg_worldboss,limit=1]', { dimension: 'overworld', includePos: true });
        assert.deepStrictEqual(qp.pos, { x: 12.5, y: 80, z: 12.5 });
        assert.ok(rcon.commands.some(c => c.includes('data get entity @e[tag=pg_worldboss,limit=1] Pos')));
        const missing = await ctx.world.entities.query('@e[tag=missing,limit=1]', { dimension: 'the_end', includePos: true });
        assert.strictEqual(missing.exists, false);
        assert.strictEqual(missing.health, null);
        assert.strictEqual(missing.pos, null);
    });

    await test('world.entities.spawn clearDrops disables vanilla loot and drop chances', async () => {
        rcon.commands.length = 0;
        const ok = await ctx.world.entities.spawn('minecraft:wither_skeleton', { x: 1, y: 64, z: 1 }, {
            tags: ['pg_worldboss'], maxHealth: 100, health: 100, clearDrops: true, dimension: 'overworld'
        });
        assert.strictEqual(ok, true);
        const merge = rcon.commands.find(c => c.includes('data merge entity @e[tag=pg_worldboss,limit=1]'));
        assert.ok(merge, JSON.stringify(rcon.commands));
        assert.ok(merge.includes('DeathLootTable:\"minecraft:empty\"'), merge);
        assert.ok(merge.includes('HandDropChances:[0.0f,0.0f]'), merge);
        assert.ok(merge.includes('ArmorDropChances:[0.0f,0.0f,0.0f,0.0f]'), merge);
    });

    await test('world.terrain.findSurface plants marker, spreads to surface, reads Pos and cleans marker', async () => {
        rcon.commands.length = 0;
        const pos = await ctx.world.terrain.findSurface({ x: 2, z: 3 }, {
            minDistance: 10, maxDistance: 24, maxHeight: 320, dimension: 'overworld'
        });
        assert.deepStrictEqual(pos, { x: 12.5, y: 80, z: 12.5 });
        const issued = rcon.commands;
        const markerTag = (issued.find(c => c.includes('summon minecraft:marker')) || '').match(/Tags:\["([^"]+)"\]/);
        assert.ok(markerTag && markerTag[1].startsWith('4ysurf_'), 'expected tagged surface marker: ' + JSON.stringify(issued));
        const tag = markerTag[1];
        assert.ok(issued.some(c => c.includes(`spreadplayers 2 3 10 24 under 320 false @e[tag=${tag},limit=1]`)), JSON.stringify(issued));
        assert.ok(issued.some(c => c.includes(`data get entity @e[tag=${tag},limit=1] Pos`)), JSON.stringify(issued));
        assert.ok(issued.some(c => c.includes(`kill @e[tag=${tag},limit=1]`)), JSON.stringify(issued));
        assert.ok(issued.filter(c => c.includes(`summon minecraft:marker`)).every(c => c.startsWith('execute in minecraft:overworld run ')));
    });

    await test('world.terrain.findSurface clamps maxHeight for the_end / the_nether', async () => {
        rcon.commands.length = 0;
        await ctx.world.terrain.findSurface({ x: 2, z: 3 }, { minDistance: 10, maxDistance: 24, maxHeight: 320, dimension: 'the_end' });
        const issuedEnd = rcon.commands;
        const markerEnd = issuedEnd.find(c => c.includes('summon minecraft:marker'));
        assert.ok(markerEnd && markerEnd.includes(' 254 '), 'end marker should be placed at safe y: ' + JSON.stringify(issuedEnd));
        assert.ok(issuedEnd.some(c => c.includes('spreadplayers 2 3 10 24 under 254 false')), JSON.stringify(issuedEnd));
        rcon.commands.length = 0;
        await ctx.world.terrain.findSurface({ x: 2, z: 3 }, { minDistance: 10, maxDistance: 24, maxHeight: 320, dimension: 'the_nether' });
        const issuedNether = rcon.commands;
        const markerNether = issuedNether.find(c => c.includes('summon minecraft:marker'));
        assert.ok(markerNether && markerNether.includes(' 126 '), 'nether marker should be clamped: ' + JSON.stringify(issuedNether));
        assert.ok(issuedNether.some(c => c.includes('spreadplayers 2 3 10 24 under 126 false')), JSON.stringify(issuedNether));
    });

    await test('world.terrain.findSurface requireSafe validates air/ground/fluids and retries', async () => {
        rcon.commands.length = 0;
        const pos = await ctx.world.terrain.findSurface({ x: 2, z: 3 }, {
            minDistance: 10, maxDistance: 24, maxHeight: 320, dimension: 'overworld', requireSafe: true, attempts: 2
        });
        assert.ok(pos && pos.y === 80, JSON.stringify(pos));
        const safety = rcon.commands.filter(c => c.includes('if block '));
        assert.strictEqual(safety.length, 1, 'safe candidate should be accepted after one check');
        assert.ok(safety[0].includes('if block 12 80 12 #minecraft:air'), safety[0]);
        assert.ok(safety[0].includes('unless block 12 79 12 #minecraft:replaceable'), safety[0]);
        assert.ok(safety[0].includes('unless block 12 79 12 #minecraft:leaves'), safety[0]);
    });

    await test('world.chunks.isForceLoaded parses forceload query output', async () => {
        rcon.commands.length = 0;
        assert.strictEqual(await ctx.world.chunks.isForceLoaded({ x: 1, z: 2 }, { dimension: 'overworld' }), false);
        assert.strictEqual(await ctx.world.chunks.isForceLoaded({ x: 10, z: 10 }, { dimension: 'overworld' }), true);
        assert.ok(rcon.commands.some(c => c.includes('forceload query 1 2')));
        assert.ok(rcon.commands.some(c => c.includes('forceload query 10 10')));
    });

    await test('world.entities.mount routes /ride mount within dimension', async () => {
        rcon.commands.length = 0;
        const ok = await ctx.world.entities.mount('@e[tag=pg_worldboss,limit=1]', '@e[tag=pg_worldboss_part,limit=1]', { dimension: 'overworld' });
        assert.strictEqual(ok, true);
        assert.ok(rcon.commands.includes('execute in minecraft:overworld run ride @e[tag=pg_worldboss,limit=1] mount @e[tag=pg_worldboss_part,limit=1]'), JSON.stringify(rcon.commands));
    });

    await test('world.entities.remove + world.chunks.forceLoad/release route via dimension', async () => {
        rcon.commands.length = 0;
        await ctx.world.chunks.forceLoad({ x: 12, z: -4 }, { dimension: 'the_nether' });
        await ctx.world.chunks.release({ x: 12, z: -4 }, { dimension: 'the_nether' });
        await ctx.world.entities.remove('@e[tag=pg_worldboss]', { dimension: 'overworld' });
        const issued = rcon.commands;
        assert.ok(issued.includes('execute in minecraft:the_nether run forceload add 12 -4'), JSON.stringify(issued));
        assert.ok(issued.includes('execute in minecraft:the_nether run forceload remove 12 -4'), JSON.stringify(issued));
        assert.ok(issued.includes('execute in minecraft:overworld run kill @e[tag=pg_worldboss]'), JSON.stringify(issued));
    });

    await test('players.damage emits /damage with type and capability routing', async () => {
        assert.strictEqual(cmds.damagePlayerCommand('Steve', 6, { type: 'magic' }), 'damage Steve 6 minecraft:magic');
        assert.strictEqual(cmds.damagePlayerCommand('Steve', 4.5, { type: 'minecraft:wither' }), 'damage Steve 4.5 minecraft:wither');
        assert.throws(() => cmds.damagePlayerCommand('Steve', 0));
        assert.throws(() => cmds.damagePlayerCommand('Steve', -2));
        assert.throws(() => cmds.damagePlayerCommand('Steve', 3, { type: 'bad type' }));
        rcon.commands.length = 0;
        const ok = await ctx.players.damage('Steve', 6, { type: 'magic' });
        assert.strictEqual(ok, true);
        assert.ok(rcon.commands.includes('damage Steve 6 minecraft:magic'), JSON.stringify(rcon.commands));
    });

    await test('world.bossbar.show/update/clear emit expected commands', async () => {
        rcon.commands.length = 0;
        await ctx.world.bossbar.show('pg_worldboss', { text: '世界BOSS', color: 'red', bold: true }, {
            color: 'red', max: 500, value: 500, players: '@a'
        });
        await ctx.world.bossbar.update('pg_worldboss', { max: 500, value: 321 });
        await ctx.world.bossbar.clear('pg_worldboss');
        const issued = rcon.commands;
        assert.ok(issued.some(c => c.startsWith('bossbar add pg_worldboss {') && c.includes('世界BOSS')), JSON.stringify(issued));
        assert.ok(issued.includes('bossbar set pg_worldboss color red'), JSON.stringify(issued));
        assert.ok(issued.includes('bossbar set pg_worldboss max 500'), JSON.stringify(issued));
        assert.ok(issued.includes('bossbar set pg_worldboss value 500'), JSON.stringify(issued));
        assert.ok(issued.includes('bossbar set pg_worldboss players @a'), JSON.stringify(issued));
        assert.ok(issued.includes('bossbar set pg_worldboss value 321'), JSON.stringify(issued));
        assert.ok(issued.includes('bossbar remove pg_worldboss'), JSON.stringify(issued));
    });

    await test('cleanup', () => {
        engine.closeInstanceBridge('test');
        engine.unloadInstance('test');
    });

    await rcon.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    console.log(`\n通过 ${passed} 项测试`);
    if (process.exitCode) process.exit(process.exitCode);
})();
