#!/usr/bin/env node
'use strict';

/**
 * M16 测试：player-growth 自定义称号（付费、长度限制、颜色选择、不可占用成就称号）。
 * 运行：node scripts/test-scroll-bridge-m16.js
 */
const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'docs', 'scrolls_shop', 'src', 'player-growth');
const MODULES = ['./lib/core', './lib/stats', './lib/shop', './lib/quests', './lib/rank', './lib/views', './lib/dialog-views'];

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
    const dialogs = [];
    const schedules = [];
    const scores = new Map();
    const shared = Object.assign({}, opts.shared || {});
    let itemCount = opts.itemCount === undefined ? 100 : opts.itemCount;
    const removed = [];
    const m = {
        config: Object.assign({ enableTitlePrefix: false }, opts.config || {}),
        mc: { version: '26.4', atLeast: () => true },
        storage: { get: (k, d) => storage.has(k) ? storage.get(k) : d, set: (k, v) => storage.set(k, v) },
        capabilities: {
            has: (c) => (opts.caps || []).includes(c)
                || ['players.count_item', 'players.remove_item', 'players.give', 'scoreboard.read', 'scoreboard.write', 'ui.dialog', 'messages.send'].includes(c)
        },
        events: { on: (n, fn) => { if (!events.has(n)) events.set(n, []); events.get(n).push(fn); } },
        commands: { register: (d) => commands.set(d.command, d) },
        schedule: (ms, fn) => schedules.push({ ms, fn }),
        logger: { info() {}, warn() {}, error() {} },
        messages: {
            send: async (t, msg) => messages.push({ kind: 'send', t, msg }),
            sound: async (t, id) => messages.push({ kind: 'sound', t, id }),
            title: async (t, o) => messages.push({ kind: 'title', t, o }),
            dialog: async (t, d) => { dialogs.push({ t, d }); return true; }
        },
        world: {
            scoreboard: {
                addObjective: async () => true,
                setScore: async (o, e, v) => { scores.set(e, v); return true; },
                getScore: async (o, e) => (scores.has(e) ? scores.get(e) : null),
                enableTrigger: async () => true,
                removeObjective: async () => true,
                resetScore: async () => true
            },
            teams: {
                create: async () => true, remove: async () => true,
                setPrefix: async () => true, setSuffix: async () => true,
                setColor: async () => true, join: async () => true, leave: async () => true
            },
            time: { get: async () => 1000, set: async () => true, add: async () => true },
            weather: { set: async () => true },
            gamerules: async () => ({}),
            setGamerule: async () => true,
            clearItems: async () => true
        },
        players: {
            list: async () => ['Steve'].map(n => ({ name: n })),
            get: async () => ({ pos: { x: 0, y: 64, z: 0 }, dimension: 'overworld', online: true }),
            has: async () => true,
            onlineCount: async () => 1,
            give: async () => true,
            countItem: async (p, item) => itemCount,
            removeItem: async (p, item, n) => { if (itemCount < n) return false; itemCount -= n; removed.push({ item, n }); return true; },
            teleport: async () => true,
            effect: async () => true,
            stats: async () => null
        },
        playerData: {
            get: () => Object.assign({}, shared),
            set: (p, patch) => { Object.assign(shared, patch); },
            add: (p, f, d) => { shared[f] = (Number(shared[f]) || 0) + (Number(d) || 0); return shared[f]; },
            all: () => [],
            leaderboard: () => []
        },
        server: { status: async () => ({ started: true }), save: async () => true },
        sleep: async () => {},
        dataDir: '/tmp/fake-data',
        instanceId: 'test'
    };
    return { scroll: m, commands, events, messages, dialogs, schedules, storage, shared, removed, getItemCount: () => itemCount };
}

function loadScroll(mock) {
    const ctx = { scroll: mock.scroll };
    for (const rel of MODULES) require(path.join(ROOT, rel))(ctx);
    return ctx;
}

(async () => {
    console.log('== custom title (player-growth 2.2.0) ==');
    await test('中文按 2 字符计算，长度上限 20', () => {
        const mock = makeMock();
        const ctx = loadScroll(mock);
        assert.strictEqual(ctx.displayWeight('中文'), 4);
        assert.strictEqual(ctx.displayWeight('ab中文'), 6);
        assert.ok(ctx.validateCustomText('一'.repeat(11)).error.includes('过长'));
        assert.strictEqual(ctx.validateCustomText('一'.repeat(10)).text, '一'.repeat(10));
        assert.ok(ctx.validateCustomText('   ').error.includes('不能为空'));
        console.log('        ok');
    });
    await test('禁止使用成就称号名称与保留字', () => {
        const mock = makeMock();
        const ctx = loadScroll(mock);
        for (const name of ['冒险家', '传奇', '矿王', 'ADVENTURER', '自定义', 'diy']) {
            assert.ok(ctx.validateCustomText(name).error, name);
        }
    });
    await test('扣除 32 绿宝石并写入/佩戴自定义称号', async () => {
        const mock = makeMock({ itemCount: 40 });
        const ctx = loadScroll(mock);
        await ctx.handleCustomTitle('Steve', ['我的称号', 'gold']);
        assert.deepStrictEqual(mock.removed, [{ item: 'minecraft:emerald', n: 32 }]);
        assert.strictEqual(mock.getItemCount(), 8);
        assert.deepStrictEqual({ text: mock.shared.customTitle.text, color: mock.shared.customTitle.color }, { text: '我的称号', color: 'gold' });
        assert.strictEqual(mock.shared.activeTitle, 'custom');
        const out = mock.messages.map(x => x.msg || '').join('\n');
        assert.ok(out.includes('已更新自定义称号'), out);
    });
    await test('绿宝石不足时不扣费也不写入', async () => {
        const mock = makeMock({ itemCount: 10 });
        const ctx = loadScroll(mock);
        await ctx.handleCustomTitle('Steve', ['穷鬼', 'red']);
        assert.strictEqual(mock.removed.length, 0);
        assert.ok(!mock.shared.customTitle);
        assert.ok(mock.messages.some(x => (x.msg || '').includes('不足')));
    });
    await test('颜色选择界面 + 动作码 160 生效', async () => {
        const mock = makeMock({ itemCount: 100 });
        const ctx = loadScroll(mock);
        ctx.setServerRunning(true);
        await ctx.ensureUiObjective();
        await ctx.handleCustomTitle('Steve', ['夜色']);
        const dlg = mock.dialogs[mock.dialogs.length - 1];
        assert.ok(dlg && dlg.d, 'color picker dialog');
        assert.strictEqual(dlg.d.actions.length, ctx.CUSTOM_COLORS.length);
        const goldIdx = ctx.CUSTOM_COLORS.findIndex(c => c.id === 'gold');
        assert.strictEqual(dlg.d.actions[goldIdx].action.command, `/trigger pg_ui set ${160 + goldIdx}`);
        await ctx.handleUiTrigger('Steve', 160 + goldIdx);
        await new Promise(r => setTimeout(r, 100));
        assert.strictEqual(mock.shared.customTitle.text, '夜色');
        assert.strictEqual(mock.shared.customTitle.color, 'gold');
    });
    await test('titleById 解析自定义称号与成就称号互不干扰', () => {
        const mock = makeMock({ shared: { customTitle: { text: '夜行者', color: 'dark_purple' }, activeTitle: 'custom', titles: ['adventurer'] } });
        const ctx = loadScroll(mock);
        const shared = ctx.getShared('Steve');
        const custom = ctx.titleById('custom', shared);
        assert.ok(custom && custom.isCustom && custom.prefix === '[夜行者] ' && custom.color === 'dark_purple');
        assert.ok(ctx.titleById('夜行者', shared).isCustom);
        const ach = ctx.titleById('adventurer', shared);
        assert.ok(ach && !ach.isCustom && ach.name === '冒险家');
    });
    await test('未解锁的成就称号仍不可佩戴', async () => {
        const mock = makeMock({ shared: { titles: [] } });
        const ctx = loadScroll(mock);
        await ctx.handleTitleSelect('Steve', ['legend'], null);
        const out = mock.messages.map(x => x.msg || '').join('\n');
        assert.ok(out.includes('尚未解锁'), out);
        assert.ok(!mock.shared.activeTitle);
    });
    await test('通知账本防止重启后成就/称号/每周/赛季重复发奖与重复提示', async () => {
        const mock = makeMock({ shared: { emeralds_earned: 100, signin_total: 1, signin_streak: 1 } });
        const ctx = loadScroll(mock);
        ctx.setServerRunning(true);
        await ctx.refreshOnlineAsync();
        await ctx.checkAchievements('Steve', { notify: false });
        await ctx.unlockTitles('Steve', { notify: false });
        const ledger = mock.storage.get('notify_ledger_v1', {});
        const entry = ledger.steve || {};
        assert.ok(Array.isArray(entry.achievements) && entry.achievements.length > 0, 'achievement ledger seeded');
        assert.ok(Array.isArray(entry.titles) && entry.titles.length > 0, 'title ledger seeded');
        // 模拟共享档案在重启后丢失成就/称号字段
        delete mock.shared.achievements;
        delete mock.shared.titles;
        mock.messages.length = 0;
        await ctx.checkAchievements('Steve', { notify: true });
        await ctx.unlockTitles('Steve', { notify: true });
        const outAch = mock.messages.map(x => x.msg || '').join('\n');
        assert.ok(!outAch.includes('[成就]') && !outAch.includes('[称号]'), 'no repeated achievement/title notifications: ' + outAch);
        assert.ok(Array.isArray(mock.shared.achievements) && mock.shared.achievements.length > 0, 'achievements restored from ledger');
        assert.ok(Array.isArray(mock.shared.titles) && mock.shared.titles.length > 0, 'titles restored from ledger');
        // 每周/赛季任务账本
        const prof = ctx.getProfile('Steve');
        prof.playSeconds = 100000;
        prof.distanceMeters = 100000;
        prof.mined = 100000;
        prof.kills = 1000;
        mock.shared.week_key = ctx.weekKey();
        mock.shared.season_key = ctx.seasonKey();
        for (const k of ['week_base_play', 'week_base_distance', 'week_base_mined', 'week_base_kills', 'season_base_play', 'season_base_distance', 'season_base_mined', 'season_base_kills']) mock.shared[k] = 0;
        await ctx.syncPeriodicProgress('Steve', { notify: false });
        const before = mock.shared.emeralds_earned;
        assert.ok(before > 100, 'weekly/season rewards paid once');
        assert.strictEqual(Object.keys(mock.shared.week_claimed || {}).sort().join(','), 'distance,kill,mine,play');
        assert.strictEqual(Object.keys(mock.shared.season_claimed || {}).sort().join(','), 'distance,kill,mine,play');
        // 模拟重启后任务领取字段丢失
        delete mock.shared.week_claimed;
        delete mock.shared.season_claimed;
        mock.messages.length = 0;
        await ctx.syncPeriodicProgress('Steve', { notify: true });
        assert.strictEqual(mock.shared.emeralds_earned, before, 'no duplicate reward payout after restart');
        const outQ = mock.messages.map(x => x.msg || '').join('\n');
        assert.ok(!outQ.includes('每周任务') && !outQ.includes('赛季任务'), 'no repeated task notifications: ' + outQ);
        assert.strictEqual(Object.keys(mock.shared.week_claimed || {}).sort().join(','), 'distance,kill,mine,play');
        assert.strictEqual(Object.keys(mock.shared.season_claimed || {}).sort().join(','), 'distance,kill,mine,play');
    });

    console.log(`\n通过 ${passed} 项测试`);
    if (process.exitCode) process.exit(process.exitCode);
})();
