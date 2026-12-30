#!/usr/bin/env node
'use strict';

/**
 * M17 测试：player-growth 世界BOSS（面板服务、管理员控制、安全生成、发光、伤害归因、并列排名、离线补发、force 与 forceload 归属）。
 * 运行：node scripts/test-scroll-bridge-m17.js
 */
const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..', 'docs', 'scrolls_shop', 'src', 'player-growth');
const { scanRiskDirectory } = require('../bridge');
const MODULES = ['./lib/core', './lib/stats', './lib/boss'];

let passed = 0;
async function test(name, fn) {
    try { await fn(); passed++; console.log(`  [PASS] ${name}`); }
    catch (err) { console.error(`  [FAIL] ${name}`); console.error('        ', err && err.stack ? err.stack : err); process.exitCode = 1; }
}

function makeMock(opts = {}) {
    const storage = new Map();
    const commands = new Map();
    const events = new Map();
    const messages = [];
    const schedules = [];
    const scores = new Map();
    const shared = {};
    const gives = [];
    const killed = [];
    const removed = [];
    const bossbars = [];
    const chunkOps = [];
    let registeredService = null;
    const spawned = [];
    const mounted = [];
    const objectives = [];
    const effectCalls = [];
    const playerEffects = [];
    const damages = [];
    const titles = [];
    const sounds = [];
    const state = {
        alive: false,
        health: 500,
        pos: { x: 20, y: 64, z: 20 },
        online: opts.online || ['Steve', 'Alex'],
        skills: opts.skills || {},
        minionCount: opts.minionCount || 0
    };
    const m = {
        config: Object.assign({ worldBossEnabled: true, enableTitlePrefix: false, worldBossPresetPool: 'abyss_lord' }, opts.config || {}),
        mc: { version: '26.4', atLeast: () => true },
        storage: { get: (k, d) => storage.has(k) ? storage.get(k) : d, set: (k, v) => storage.set(k, v) },
        capabilities: {
            has: (c) => (opts.caps || []).includes(c) || [
                'world.entities.spawn','world.entities.query','world.entities.remove','world.entities.mount','world.entities.effect',
                'world.terrain.findSurface','world.chunks.forceload','world.bossbar',
                'scoreboard.read','scoreboard.write','players.give','players.list','players.position',
                'messages.send','messages.sound','messages.title','events.player.join','players.effect','players.damage'
            ].includes(c)
        },
        events: { on: (n, fn) => { if (!events.has(n)) events.set(n, []); events.get(n).push(fn); return () => {}; } },
        commands: { register: (d) => commands.set(d.command, d) },
        schedule: (ms, fn) => { schedules.push({ ms, fn }); return () => {}; },
        logger: { info() {}, warn() {}, error() {} },
        registerService: (name, svc) => { if (name === 'panel:test' || name === 'worldBoss' || String(name).startsWith('panel:')) registeredService = svc; return () => {}; },
        messages: {
            send: async (t, msg) => messages.push({ kind: 'send', t, msg }),
            sound: async (t, id, opts) => { sounds.push({ t, id, opts }); messages.push({ kind: 'sound', t, id, opts }); },
            title: async (t, opts) => { titles.push({ t, opts }); messages.push({ kind: 'title', t, opts }); }
        },
        world: {
            entities: {
                spawn: async (type, pos, options) => {
                    spawned.push({ type, pos, options });
                    if (options && Array.isArray(options.tags) && options.tags.includes('pg_worldboss_minion')) {
                        state.minionCount = (Number(state.minionCount) || 0) + 1;
                    } else {
                        state.alive = true; state.health = options.maxHealth || 500; state.pos = { x: pos.x, y: pos.y, z: pos.z };
                    }
                    return true;
                },
                query: async (selector, options) => {
                    if (String(selector).includes('pg_worldboss_minion')) {
                        const c = Number(state.minionCount) || 0;
                        return { exists: c > 0, count: c, health: null, pos: null };
                    }
                    return { exists: state.alive, count: state.alive ? 1 : 0, health: state.alive ? state.health : null, pos: state.alive ? state.pos : null };
                },
                remove: async (selector, options) => {
                    removed.push({ selector, options });
                    if (String(selector).includes('pg_worldboss_minion')) state.minionCount = 0;
                    else if (String(selector) === '@e[tag=pg_worldboss]' || String(selector) === '@e[tag=pg_worldboss_part]') state.alive = false;
                    return true;
                },
                mount: async (rider, vehicle, options) => { mounted.push({ rider, vehicle, options }); return true; },
                effect: async (selector, effect, options) => { effectCalls.push({ selector, effect, options }); return true; }
            },
            terrain: {
                findSurface: async (center, options) => {
                    const p = state.skills.place || { x: center.x + 10.5, y: 64, z: center.z + 0.5 };
                    return p;
                }
            },
            chunks: {
                isForceLoaded: async (pos, options) => state.skills.alreadyLoaded === true,
                forceLoad: async (pos, options) => { chunkOps.push({ op: 'add', pos, options }); return true; },
                release: async (pos, options) => { chunkOps.push({ op: 'remove', pos, options }); return true; }
            },
            bossbar: {
                show: async (id, title, options) => { bossbars.push({ op: 'show', id, title, options }); return true; },
                update: async (id, options) => { bossbars.push({ op: 'update', id, options }); return true; },
                clear: async (id) => { bossbars.push({ op: 'clear', id }); return true; }
            },
            scoreboard: {
                addObjective: async (obj, criterion) => { objectives.push({ obj, criterion }); return true; },
                removeObjective: async () => true,
                getScore: async (objective, entry) => scores.has(entry) ? scores.get(entry) : null,
                setScore: async (objective, entry, value) => { scores.set(entry, value); return true; },
                resetScore: async () => true,
                enableTrigger: async () => true
            }
        },
        players: {
            list: async () => state.online.map(name => ({ name })),
            get: async (name) => ({ name, pos: { x: 10, y: 64, z: 10 }, dimension: 'overworld', online: state.online.includes(name) }),
            give: async (player, item, count) => { gives.push({ player, item, count }); return true; },
            effect: async (player, effect, options) => { playerEffects.push({ player, effect, options }); return true; },
            damage: async (player, amount, options) => { damages.push({ player, amount, options }); return true; },
            has: async (name) => state.online.includes(name)
        },
        playerData: {
            get: () => Object.assign({}, shared),
            set: (p, patch) => Object.assign(shared, patch),
            add: (p, f, d) => { shared[f] = (Number(shared[f]) || 0) + (Number(d) || 0); return shared[f]; }
        },
        server: { status: async () => ({ started: true }), save: async () => true },
        sleep: async () => {},
        dataDir: '/tmp/fake-data',
        instanceId: 'test'
    };
    return { scroll: m, commands, events, messages, schedules, storage, scores, gives, removed, bossbars, chunkOps, spawned, mounted, objectives, effectCalls, playerEffects, damages, titles, sounds, state, shared, getService: () => registeredService };
}

async function loadScroll(mock) {
    const ctx = { scroll: mock.scroll };
    for (const rel of MODULES) require(path.join(ROOT, rel))(ctx);
    ctx.setServerRunning(true);
    await ctx.refreshOnlineAsync().catch(() => {});
    return ctx;
}

async function runPoll(mock) {
    const timer = mock.schedules.find(s => s.ms === 1000);
    assert.ok(timer, 'poll schedule exists');
    await timer.fn();
    await new Promise(r => setTimeout(r, 80));
}

(async () => {
    console.log('== world boss admin panel & core fixes ==');

    await test('no public !boss command; panel service registered; status fields complete', async () => {
        const mock = makeMock();
        const ctx = await loadScroll(mock);
        assert.ok(!mock.commands.has('!boss'), '!boss chat command must not be registered');
        const svc = mock.getService();
        assert.ok(svc && typeof svc.start === 'function' && typeof svc.stop === 'function' && typeof svc.status === 'function');
        const st = svc.status();
        assert.strictEqual(st.enabled, true);
        assert.strictEqual(st.minDamagePercent, 2);
        assert.strictEqual(st.minSpawnDistance, 10);
        assert.strictEqual(st.maxSpawnDistance, 24);
        assert.ok(st.glowingSeconds >= 3600, 'glowing duration long enough');
        assert.ok(st.followRange >= 64, 'boss follow range should be high: ' + st.followRange);
        assert.strictEqual(st.maxMinions, 4);
        assert.ok(st.presets.every(p => Array.isArray(p.skills) && p.skills.length >= 2), 'every preset must have at least 2 skills');
        assert.ok(Array.isArray(st.onlinePlayers) && st.onlinePlayers.includes('Steve'));
        const panel = await svc.getPanel();
        assert.strictEqual(panel.title, '世界BOSS 控制');
        assert.ok(Array.isArray(panel.status) && panel.status.some(x => x.label === '坐标'));
        assert.ok(Array.isArray(panel.fields) && panel.fields.some(f => f.key === 'player' && f.type === 'select'));
        assert.ok(Array.isArray(panel.actions) && panel.actions.some(a => a.id === 'start') && panel.actions.some(a => a.id === 'stop'));
        const inv = await svc.invokePanelAction('start', { player: 'Steve', force: false });
        assert.strictEqual(inv.ok, true, JSON.stringify(inv));
        assert.ok(inv.panel && inv.panel.actions.find(a => a.id === 'stop').disabled === false);
        const stopInv = await svc.invokePanelAction('stop', {});
        assert.strictEqual(stopInv.ok, true);
    });

    await test('dangerous boss type blocked unless explicitly allowed', async () => {
        const mock = makeMock({ config: { worldBossType: 'minecraft:wither' } });
        const ctx = await loadScroll(mock);
        const svc = mock.getService();
        const res = await svc.start({});
        assert.strictEqual(res.ok, false);
        assert.ok(res.error.includes('高风险') || res.error.includes('禁用'), res.error);
        assert.strictEqual(mock.spawned.length, 0);
    });

    await test('start via panel: safe surface near player, coords+near player broadcast, long glowing effect, loot cleared', async () => {
        const mock = makeMock({ online: ['Steve', 'Alex'] });
        const ctx = await loadScroll(mock);
        const svc = mock.getService();
        const res = await svc.start({ player: 'Alex' });
        assert.strictEqual(res.ok, true, JSON.stringify(res));
        assert.strictEqual(mock.spawned.length, 1);
        const sp = mock.spawned[0];
        assert.strictEqual(sp.type, 'minecraft:wither_skeleton');
        assert.strictEqual(sp.options.clearDrops, true);
        assert.ok(sp.options.equipment.some(e => e.item.includes('minecraft:netherite_sword[enchantments={sharpness:4}]')), JSON.stringify(sp.options.equipment));
        assert.ok(sp.options.equipment.some(e => e.slot === 'armor.head' && e.item.includes('unbreakable={}')), 'undead boss must get unbreakable helmet: ' + JSON.stringify(sp.options.equipment));
        assert.ok(sp.options.effects.some(e => e.id === 'minecraft:glowing' && e.seconds >= 3600), JSON.stringify(sp.options.effects));
        assert.ok(mock.chunkOps.some(o => o.op === 'add'));
        const status = svc.status();
        assert.strictEqual(status.active, true);
        assert.strictEqual(status.nearPlayer, 'Alex');
        assert.deepStrictEqual(status.pos, { x: 20.5, y: 64, z: 10.5 });
        const out = mock.messages.filter(x => x.kind === 'send' && x.t === '@a').map(x => x.msg).join('\n');
        assert.ok(out.includes('Alex') && out.includes('X 21 Y 64 Z 11'), out);
        assert.ok(out.includes('发光'), out);
        // stop cleans boss/bossbar/forceload
        const stop = await svc.stop({});
        assert.strictEqual(stop.ok, true);
        assert.ok(mock.removed.some(r => r.selector.includes('pg_worldboss')));
        assert.ok(mock.bossbars.some(b => b.op === 'clear'));
        assert.ok(mock.chunkOps.some(o => o.op === 'remove'));
    });

    await test('pre-existing force-loaded chunk is never released', async () => {
        const mock = makeMock();
        mock.state.skills.alreadyLoaded = true;
        const ctx = await loadScroll(mock);
        const svc = mock.getService();
        const res = await svc.start({});
        assert.strictEqual(res.ok, true);
        assert.ok(!mock.chunkOps.some(o => o.op === 'add'), 'should not add already loaded chunk');
        await svc.stop({});
        assert.ok(!mock.chunkOps.some(o => o.op === 'remove'), 'must not release pre-existing forceload');
    });

    await test('force start bypasses daily limit/cooldown and does not consume daily count', async () => {
        const mock = makeMock();
        const ctx = await loadScroll(mock);
        const svc = mock.getService();
        // pre-set daily count at limit
        mock.storage.set('worldBoss', { day: new Date().toISOString().slice(0, 10), count: 1, lastEndAt: Date.now(), pendingRewards: [] });
        const ctx2 = { scroll: mock.scroll };
        // reload core+boss with updated storage (core/stats already loaded; simplest create new mock)
        const mock2 = makeMock();
        mock2.state.skills = {};
        const ctxNew = loadScroll(mock2);
        void ctx; void ctx2; void ctxNew;
        // make separate test with stored state pre-set before load
        const mock3 = makeMock();
        const storage3 = mock3.scroll.storage;
        const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; })();
        storage3.set('worldBoss', { day: today, count: 1, lastEndAt: Date.now(), pendingRewards: [] });
        const ctx3 = await loadScroll(mock3);
        const svc3 = mock3.getService();
        const normal = await svc3.start({});
        assert.strictEqual(normal.ok, false, 'daily limit should block normal start');
        const cdBefore = svc3.status().cooldownRemainingSeconds;
        const forced = await svc3.start({ force: true });
        assert.strictEqual(forced.ok, true, JSON.stringify(forced));
        assert.strictEqual(svc3.status().dailyCount, 1, 'force start must not consume daily count');
        await svc3.stop({});
        assert.strictEqual(svc3.status().dailyCount, 1, 'force stop must not consume daily count');
        assert.ok(svc3.status().cooldownRemainingSeconds <= cdBefore && svc3.status().cooldownRemainingSeconds > 0, 'force fight must not reset/extend existing cooldown');
    });

    await test('damage attribution uses boss HP loss + proximity, threshold excludes low damage, ties share rank, offline gets pending reward', async () => {
        const mock = makeMock({ online: ['Steve', 'Alex', 'Bob', 'Carol'] });
        const ctx = await loadScroll(mock);
        const svc = mock.getService();
        const start = await svc.start({});
        assert.strictEqual(start.ok, true, JSON.stringify(start));
        // 首轮轮询初始化 lastScores
        await runPoll(mock);
        // Steve 250 raw, Alex 250 raw (并列), Bob 50 raw (低于 2% = 76 raw 门槛), Carol 150 raw（稍后离线）
        mock.scores.set('Steve', 250);
        mock.scores.set('Alex', 250);
        mock.scores.set('Bob', 50);
        mock.scores.set('Carol', 150);
        mock.state.health = 340; // 380 -> 340，掉 40 血 = 400 raw
        await runPoll(mock);
        // Carol 离线（同步 stats 在线集合，模拟 player.quit）
        mock.state.online = ['Steve', 'Alex', 'Bob'];
        await ctx.refreshOnlineAsync();
        // 击杀 Boss：需要连续 3 次查询确认消失，避免瞬时查询失败/区块未加载导致误判击杀
        mock.state.alive = false;
        await runPoll(mock);
        assert.strictEqual(svc.status().active, true, 'single missing poll must not finish fight');
        await runPoll(mock);
        assert.strictEqual(svc.status().active, true, 'two missing polls still wait for confirmation');
        await runPoll(mock);
        const st = svc.status();
        assert.strictEqual(st.active, false);
        assert.ok(st.lastResult && st.lastResult.outcome === 'killed', JSON.stringify(st.lastResult));
        const names = st.lastResult.participants.map(p => p.name).sort();
        assert.deepStrictEqual(names, ['Alex', 'Carol', 'Steve'], JSON.stringify(st.lastResult.participants));
        const steve = st.lastResult.participants.find(p => p.name === 'Steve');
        const alex = st.lastResult.participants.find(p => p.name === 'Alex');
        assert.strictEqual(steve.rank, 1);
        assert.strictEqual(alex.rank, 1);
        assert.strictEqual(steve.reward, 20);
        assert.strictEqual(alex.reward, 20);
        const carol = st.lastResult.participants.find(p => p.name === 'Carol');
        assert.strictEqual(carol.rank, 3, 'tie rank 1 x2 then next rank is 3 (competition ranking)');
        assert.ok(!st.lastResult.participants.some(p => p.name === 'Bob'), 'Bob should be below 2% threshold');
        // Steve/Alex online 已发放（币 + 排名 1 额外钻石×2）; Carol 离线进入待补发（币 + 排名 3 金苹果×2）
        const onlineGives = mock.gives.map(g => `${g.player}:${g.item}:${g.count}`).sort();
        assert.ok(onlineGives.includes('Steve:minecraft:emerald:20'), JSON.stringify(onlineGives));
        assert.ok(onlineGives.includes('Steve:minecraft:diamond:2'), JSON.stringify(onlineGives));
        assert.ok(onlineGives.includes('Alex:minecraft:emerald:20'), JSON.stringify(onlineGives));
        assert.ok(onlineGives.includes('Alex:minecraft:diamond:2'), JSON.stringify(onlineGives));
        assert.ok(!onlineGives.some(x => x.startsWith('Carol:')), JSON.stringify(onlineGives));
        assert.strictEqual(st.pendingRewardCount, 2, 'Carol should have currency + bonus item pending');
        // 面板状态应展示战利品设置
        assert.ok(st.rewardSummary.includes('20') && st.rewardSummary.includes('绿宝石'), st.rewardSummary);
        assert.ok(st.bonusLootSummary.includes('钻石') && st.bonusLootSummary.includes('金苹果') && st.bonusLootSummary.includes('原版掉落'), st.bonusLootSummary);
        // Carol 重新上线后补发
        mock.state.online.push('Carol');
        await ctx.refreshOnlineAsync();
        const delivered = await svc.deliverPending();
        assert.strictEqual(delivered.delivered, 2);
        assert.ok(mock.gives.some(g => g.player === 'Carol' && g.item === 'minecraft:emerald' && g.count === 8), JSON.stringify(mock.gives));
        assert.ok(mock.gives.some(g => g.player === 'Carol' && g.item === 'minecraft:golden_apple' && g.count === 2), JSON.stringify(mock.gives));
        assert.strictEqual(svc.status().pendingRewardCount, 0);
    });

    await test('boss preset pool: multiple templates exposed; selected preset applied; pool filtering/random works', async () => {
        const mock = makeMock({ config: { worldBossPresetPool: '' }, online: ['Steve'] });
        const ctx = await loadScroll(mock);
        const svc = mock.getService();
        const panel = await svc.getPanel();
        const presetField = panel.fields.find(f => f.key === 'preset');
        assert.ok(presetField && presetField.options.length >= 15, 'preset options should include many bosses: ' + JSON.stringify(presetField && presetField.options));
        assert.ok(['abyss_lord','frost_queen','plague_priest','bandit_king','nether_warlord','drowned_general','lava_tyrant','husk_pharaoh','spider_queen','skeleton_king','zombie_lancer','spider_jockey','skeleton_cavalry','wither_cavalry'].every(id => presetField.options.some(o => o.value === id)));
        assert.ok(presetField.options.find(o => o.value === 'zombie_lancer').label.includes('骑乘'), JSON.stringify(presetField.options.find(o => o.value === 'zombie_lancer')));
        const res = await svc.start({ preset: 'lava_tyrant' });
        assert.strictEqual(res.ok, true, JSON.stringify(res));
        assert.strictEqual(mock.spawned[0].type, 'minecraft:zoglin');
        assert.strictEqual(mock.spawned[0].options.maxHealth, 480);
        assert.ok(mock.spawned[0].options.name.text.includes('熔岩暴君'));
        assert.ok(mock.spawned[0].options.effects.some(e => e.id === 'minecraft:glowing'));
        assert.ok(mock.spawned[0].options.effects.some(e => e.id === 'minecraft:fire_resistance'), 'boss should have long fire resistance against daylight burning');
        const status = svc.status();
        assert.strictEqual(status.presetId, 'lava_tyrant');
        assert.strictEqual(status.name, '熔岩暴君');
        await svc.stop({});
        // piglin brute preset must be immune to overworld zombification
        const pigRes = await svc.start({ preset: 'nether_warlord', force: true });
        assert.strictEqual(pigRes.ok, true, JSON.stringify(pigRes));
        assert.strictEqual(mock.spawned[mock.spawned.length - 1].type, 'minecraft:piglin_brute');
        assert.strictEqual(mock.spawned[mock.spawned.length - 1].options.noZombification, true);
        assert.ok(mock.spawned[mock.spawned.length - 1].options.effects.some(e => e.id === 'minecraft:fire_resistance'));
        await svc.stop({});
        const bad = await svc.start({ preset: 'not_a_boss' });
        assert.strictEqual(bad.ok, false);
        assert.ok(bad.error.includes('未知'), bad.error);
        // pool filtering + random selection
        const mock2 = makeMock({ config: { worldBossPresetPool: 'frost_queen,spider_queen' }, online: ['Steve'] });
        const ctx2 = await loadScroll(mock2);
        const svc2 = mock2.getService();
        const panel2 = await svc2.getPanel();
        const pf2 = panel2.fields.find(f => f.key === 'preset');
        assert.deepStrictEqual(pf2.options.filter(o => o.value).map(o => o.value).sort(), ['frost_queen', 'spider_queen']);
        const rr = await svc2.start({});
        assert.strictEqual(rr.ok, true, JSON.stringify(rr));
        assert.ok(['minecraft:stray', 'minecraft:spider'].includes(mock2.spawned[0].type), mock2.spawned[0].type);
        await svc2.stop({});
        const disabled = await svc2.start({ preset: 'abyss_lord' });
        assert.strictEqual(disabled.ok, false);
        assert.ok(disabled.error.includes('未在') || disabled.error.includes('未知'), disabled.error);
        void ctx; void ctx2;
    });

    await test('composite mounted boss: rider + mount spawned, mounted by /ride, enchanted gear, cleanup both tags', async () => {
        const mock = makeMock({ config: { worldBossPresetPool: '' }, online: ['Steve'] });
        const ctx = await loadScroll(mock);
        const svc = mock.getService();
        const res = await svc.start({ preset: 'zombie_lancer' });
        assert.strictEqual(res.ok, true, JSON.stringify(res));
        assert.strictEqual(mock.spawned.length, 2, 'rider + mount should both spawn');
        const rider = mock.spawned[0];
        const mount = mock.spawned[1];
        assert.strictEqual(rider.type, 'minecraft:zombie');
        assert.ok(rider.options.tags.includes('pg_worldboss'));
        const trident = rider.options.equipment.find(e => e.item.startsWith('minecraft:trident'));
        assert.ok(trident && trident.item.includes('[enchantments={sharpness:4}]'), JSON.stringify(rider.options.equipment));
        assert.strictEqual(mount.type, 'minecraft:zombie_horse');
        assert.ok(mount.options.tags.includes('pg_worldboss_part'));
        assert.ok(mount.options.effects.some(e => e.id === 'minecraft:glowing') && mount.options.effects.some(e => e.id === 'minecraft:fire_resistance'));
        assert.strictEqual(mount.options.clearDrops, true);
        assert.strictEqual(mock.mounted.length, 1);
        assert.ok(mock.mounted[0].rider.includes('@e[tag=pg_worldboss,limit=1]'));
        assert.ok(mock.mounted[0].vehicle.includes('@e[tag=pg_worldboss_part,limit=1]'));
        assert.strictEqual(svc.status().presetId, 'zombie_lancer');
        await svc.stop({});
        assert.ok(mock.removed.some(r => r.selector.includes('@e[tag=pg_worldboss]')));
        assert.ok(mock.removed.some(r => r.selector.includes('@e[tag=pg_worldboss_part]')));
        void ctx;
    });

    await test('boss skills run (debuff + self buff + minion summon) and mod tracker mode uses dummy objective', async () => {
        const mock = makeMock({ config: { worldBossPresetPool: 'abyss_lord' }, online: ['Steve', 'Alex'] });
        mock.scores.set('#ready', 1);
        const ctx = await loadScroll(mock);
        const svc = mock.getService();
        const realNow = Date.now;
        try {
            const base = realNow();
            Date.now = () => base + 1000;
            const res = await svc.start({});
            assert.strictEqual(res.ok, true, JSON.stringify(res));
            const lastObj = mock.objectives[mock.objectives.length - 1];
            assert.strictEqual(lastObj.obj, 'pg_wbdmg');
            assert.strictEqual(lastObj.criterion, 'dummy', 'mod tracker mode must use dummy objective');
            const status = svc.status();
            assert.strictEqual(status.trackerMode, 'mod');
            assert.ok(status.skills.length >= 2, JSON.stringify(status.skills));
            assert.strictEqual(mock.spawned[0].options.followRange, 128, 'boss should get high follow_range');
            // first skill at +6s: 深渊压制 (true AoE damage + strong debuffs + title/sound warning)
            Date.now = () => base + 7000;
            await runPoll(mock);
            assert.ok(mock.messages.some(x => x.kind === 'send' && String(x.msg || '').includes('世界Boss技能') && String(x.msg || '').includes('深渊压制')), JSON.stringify(mock.messages.slice(-3)));
            assert.ok(mock.playerEffects.some(e => e.effect === 'minecraft:slowness' && e.options.amplifier === 2), JSON.stringify(mock.playerEffects));
            assert.ok(mock.playerEffects.some(e => e.effect === 'minecraft:weakness' && e.options.amplifier === 2), JSON.stringify(mock.playerEffects));
            assert.ok(mock.damages.some(d => d.amount === 5 && d.options.type === 'minecraft:magic'), JSON.stringify(mock.damages));
            assert.ok(mock.titles.some(t => t.opts && t.opts.title && String(t.opts.title.text).includes('深渊压制')), JSON.stringify(mock.titles));
            assert.ok(mock.sounds.some(s => s.id === 'entity.wither.shoot'), JSON.stringify(mock.sounds));
            // at +15s: 暗影护盾 (self buffs) + 亡者召唤 (minions)
            Date.now = () => base + 15000;
            await runPoll(mock);
            assert.ok(mock.effectCalls.some(e => String(e.effect).includes('resistance')), JSON.stringify(mock.effectCalls));
            assert.ok(mock.effectCalls.some(e => String(e.effect).includes('regeneration')), JSON.stringify(mock.effectCalls));
            const minions = mock.spawned.filter(sp => sp.options && Array.isArray(sp.options.tags) && sp.options.tags.includes('pg_worldboss_minion'));
            assert.ok(minions.length >= 2, JSON.stringify(mock.spawned.map(x=>x.options && x.options.tags)));
            for (const mn of minions) {
                assert.notStrictEqual(mn.options.tags[0], 'pg_worldboss_minion', 'unique tag first so runtime targets the newly spawned minion');
                assert.ok(mn.options.equipment.some(e => e.slot === 'weapon.mainhand' && e.item.includes('minecraft:stone_sword')), 'every minion must receive equipment: ' + JSON.stringify(mn.options.equipment));
                assert.ok(mn.options.equipment.some(e => e.slot === 'armor.head' && e.item.includes('unbreakable={}')), 'undead minion must get unbreakable sun helmet: ' + JSON.stringify(mn.options.equipment));
                assert.strictEqual(mn.options.followRange, 96, 'minion follow range');
                assert.ok(Number.isFinite(mn.pos.y) && mn.pos.y > 0, 'minion spawn position from safe surface search');
            }
            assert.ok(mock.messages.some(x => String(x.msg || '').includes('亡者召唤')));
            await svc.stop({});
            assert.ok(mock.removed.some(r => r.selector.includes('pg_worldboss_minion')), 'minions should be cleaned up');
        } finally {
            Date.now = realNow;
        }
        void ctx;
    });

    await test('skeleton_king summons undead minions with unbreakable helmets and bows', async () => {
        const mock = makeMock({ config: { worldBossPresetPool: 'skeleton_king' }, online: ['Steve'] });
        const ctx = await loadScroll(mock);
        const svc = mock.getService();
        const realNow = Date.now;
        try {
            const base = realNow();
            Date.now = () => base + 1000;
            const res = await svc.start({});
            assert.strictEqual(res.ok, true, JSON.stringify(res));
            Date.now = () => base + 11000; // skeleton_guards firstDelay 10
            await runPoll(mock);
            const minions = mock.spawned.filter(sp => sp.options && Array.isArray(sp.options.tags) && sp.options.tags.includes('pg_worldboss_minion'));
            assert.strictEqual(minions.length, 2);
            for (const mn of minions) {
                assert.strictEqual(mn.type, 'minecraft:skeleton');
                assert.ok(mn.options.equipment.some(e => e.slot === 'weapon.mainhand' && e.item.includes('minecraft:bow')), JSON.stringify(mn.options.equipment));
                assert.ok(mn.options.equipment.some(e => e.slot === 'armor.head' && e.item.includes('unbreakable={}')), 'skeleton minions need unbreakable helmet: ' + JSON.stringify(mn.options.equipment));
            }
            // boss itself also gets unbreakable helmet
            const boss = mock.spawned[0];
            assert.ok(boss.options.equipment.some(e => e.slot === 'armor.head' && e.item.includes('unbreakable={}')), JSON.stringify(boss.options.equipment));
            await svc.stop({});
        } finally {
            Date.now = realNow;
        }
        void ctx;
    });

    await test('player-growth source passes static risk scan with zero warnings', async () => {
        const warnings = scanRiskDirectory(ROOT);
        assert.deepStrictEqual(warnings.map(w => `${w.code}@${w.file}:${w.line}`), [], JSON.stringify(warnings));
    });

    await test('boss stays active while missing briefly; confirms kill after 3 polls', async () => {
        const mock = makeMock({ online: ['Steve'] });
        const ctx = await loadScroll(mock);
        const svc = mock.getService();
        const res = await svc.start({ player: 'Steve' });
        assert.strictEqual(res.ok, true, JSON.stringify(res));
        await runPoll(mock);
        mock.state.alive = false;
        await runPoll(mock);
        assert.strictEqual(svc.status().active, true);
        assert.strictEqual(mock.gives.length, 0, 'no reward before death confirmed');
        await runPoll(mock);
        assert.strictEqual(svc.status().active, true);
        await runPoll(mock);
        assert.strictEqual(svc.status().active, false);
        assert.strictEqual(svc.status().lastResult.outcome, 'killed');
        void ctx;
    });

    await test('minion summon skill skipped at cap and resumes below cap', async () => {
        const mock = makeMock({ config: { worldBossPresetPool: 'abyss_lord' }, online: ['Steve'] });
        mock.state.minionCount = 4;
        const ctx = await loadScroll(mock);
        const svc = mock.getService();
        const realNow = Date.now;
        try {
            const base = realNow();
            Date.now = () => base + 1000;
            const res = await svc.start({});
            assert.strictEqual(res.ok, true, JSON.stringify(res));
            // +13s reached 亡者召唤 (firstDelay 12) but minions are full (4/4)
            Date.now = () => base + 13000;
            await runPoll(mock);
            assert.ok(!mock.messages.some(x => String(x.msg || '').includes('亡者召唤')), 'summon skill must not broadcast at cap');
            assert.strictEqual(mock.spawned.filter(sp => sp.options && Array.isArray(sp.options.tags) && sp.options.tags.includes('pg_worldboss_minion')).length, 0, 'no minions spawned at cap');
            // below cap: skill is still ready and summons up to the cap
            mock.state.minionCount = 2;
            Date.now = () => base + 14000;
            await runPoll(mock);
            assert.ok(mock.messages.some(x => String(x.msg || '').includes('亡者召唤')), 'summon skill resumes when below cap');
            const spawnedMinions = mock.spawned.filter(sp => sp.options && Array.isArray(sp.options.tags) && sp.options.tags.includes('pg_worldboss_minion'));
            assert.strictEqual(spawnedMinions.length, 2, 'remaining slots should be filled exactly to cap');
            assert.strictEqual(mock.state.minionCount, 4, 'total minions must not exceed cap');
            await svc.stop({});
        } finally {
            Date.now = realNow;
        }
        void ctx;
    });

    await test('moving boss force-loads following chunks and cleanup releases every owned chunk', async () => {
        const mock = makeMock({ online: ['Steve'] });
        const ctx = await loadScroll(mock);
        const svc = mock.getService();
        const res = await svc.start({ player: 'Steve' });
        assert.strictEqual(res.ok, true, JSON.stringify(res));
        await runPoll(mock);
        const addsBefore = mock.chunkOps.filter(o => o.op === 'add').length;
        assert.ok(addsBefore >= 1, 'spawn chunks should be force-loaded');
        // boss moved far away from spawn; next poll must track and force-load its new chunk area
        mock.state.pos = { x: 500, y: 64, z: 500 };
        await runPoll(mock);
        const addsAfter = mock.chunkOps.filter(o => o.op === 'add');
        assert.ok(addsAfter.some(o => Math.floor(o.pos.x / 16) === Math.floor(500 / 16) && Math.floor(o.pos.z / 16) === Math.floor(500 / 16)), JSON.stringify(addsAfter.slice(-12)));
        const killOrderStart = mock.chunkOps.length;
        await svc.stop({});
        const releases = mock.chunkOps.filter(o => o.op === 'remove');
        const addedKeys = new Set(addsAfter.map(o => `${o.options.dimension}:${o.pos.x},${o.pos.z}`));
        const releasedKeys = new Set(releases.map(o => `${o.options.dimension}:${o.pos.x},${o.pos.z}`));
        assert.deepStrictEqual(Array.from(releasedKeys).sort(), Array.from(addedKeys).sort(), 'all owned chunks must be released on cleanup');
        assert.ok(mock.chunkOps.length >= killOrderStart);
        assert.ok(mock.removed.some(r => r.selector.includes('pg_worldboss')) && mock.removed.some(r => r.selector.includes('pg_worldboss_minion')));
        void ctx;
    });

    await test('world boss can only spawn in the overworld', async () => {
        const mock = makeMock({ online: ['Steve'] });
        mock.scroll.players.get = async () => ({ name: 'Steve', pos: { x: 10, y: 64, z: 10 }, dimension: 'minecraft:the_nether', online: true });
        const ctx = await loadScroll(mock);
        const svc = mock.getService();
        const res = await svc.start({});
        assert.strictEqual(res.ok, false, JSON.stringify(res));
        assert.ok(res.error.includes('主世界'), res.error);
        assert.strictEqual(mock.spawned.length, 0);
        void ctx;
    });

    await test('concurrent start calls cannot spawn two bosses', async () => {
        const mock = makeMock();
        let release = null;
        const orig = mock.scroll.world.terrain.findSurface;
        mock.scroll.world.terrain.findSurface = async (center, options) => {
            await new Promise(r => { release = r; });
            return orig(center, options);
        };
        const ctx = await loadScroll(mock);
        const svc = mock.getService();
        const p1 = svc.start({});
        const p2 = await svc.start({});
        assert.strictEqual(p2.ok, false, 'second concurrent start must be rejected');
        assert.ok(p2.error.includes('生成中') || p2.error.includes('生成'), p2.error);
        await new Promise(r => setTimeout(r, 20));
        if (release) release();
        const r1 = await p1;
        assert.strictEqual(r1.ok, true, JSON.stringify(r1));
        assert.strictEqual(mock.spawned.length, 1);
    });

    console.log(`\n通过 ${passed} 项测试`);
    if (process.exitCode) process.exit(process.exitCode);
})();
