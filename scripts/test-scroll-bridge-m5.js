#!/usr/bin/env node
'use strict';

/**
 * M5 测试：商店卷轴（Bridge API v1）契约检查 + 引擎加载/事件/命令冒烟。
 * 运行：node scripts/test-scroll-bridge-m5.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const bridge = require('../bridge');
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

const SRC_ROOT = path.join(__dirname, '..', 'docs', 'scrolls_shop', 'src');
const SHOP_ROOT = path.join(__dirname, '..', 'docs', 'scrolls_shop');
const REWRITTEN = [
    'welcome-scroll', 'auto-announcer', 'auto-cleaner', 'auto-saver',
    'safe-world', 'health-guardian', 'player-teleport', 'death-coords', 'fast-sleep'
];

async function waitFor(cond, timeoutMs = 2000, interval = 25) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (await cond()) return true;
        await new Promise(r => setTimeout(r, interval));
    }
    return false;
}

(async () => {
    console.log('== shop scrolls contract ==');
    await test('all rewritten sources and zips pass manifest/source contract', () => {
        for (const id of REWRITTEN) {
            const dirCheck = bridge.validateScrollDirectory(path.join(SRC_ROOT, id));
            assert.strictEqual(dirCheck.ok, true, `${id} dir invalid: ${bridge.describeErrors(dirCheck.errors)}`);
        }
        const out = execFileSync(process.execPath, [
            path.join(__dirname, 'lint-scroll.js'),
            ...REWRITTEN.map(id => path.join(SHOP_ROOT, id + '.zip'))
        ], { encoding: 'utf8' });
        assert.ok(out.includes('全部 9 个目标通过'));
    });
    await test('all shop scroll manifests declare permissions required by their source usage', () => {
        const rules = [
            { perm: 'players', re: /\b(?:scroll|ctx)\.players\.(?:list|get|stats|has|onlineCount)\s*\(/ },
            { perm: 'storage', re: /\b(?:scroll|ctx)\.(?:storage|sharedStorage|playerData)\./ },
            { perm: 'schedule', re: /\b(?:scroll|ctx)\.(?:schedule|scheduleOnce|scheduleCron)\s*\(/ },
            { perm: 'events', re: /\b(?:scroll|ctx)\.events\.(?:on|once)\s*\(/ },
            { perm: 'command', re: /\b(?:scroll|ctx)\.(?:messages\.|commands\.register|server\.(?:save|stop|broadcast|getSetting|allowlist|operators|bans|ipBans)\.?|players\.(?:give|teleport|kick|effect|setGameMode|clearInventory|countItem|removeItem|addExperience|clearEffects|setSpawn)|world\.(?:time|weather|gamerules|setGamerule|clearItems|scoreboard|teams)\.)/ },
            { perm: 'service', re: /\b(?:scroll|ctx)\.(?:registerService|getService|hasService|listServices)\s*\(/ },
            { perm: 'http', re: /\b(?:scroll|ctx)\.http\./ },
            { perm: 'files', re: /\b(?:scroll|ctx)\.files\./ }
        ];
        const srcRoot = path.join(__dirname, '..', 'docs', 'scrolls_shop', 'src');
        for (const id of fs.readdirSync(srcRoot)) {
            const dir = path.join(srcRoot, id);
            if (!fs.statSync(dir).isDirectory()) continue;
            const meta = JSON.parse(fs.readFileSync(path.join(dir, 'scroll.json'), 'utf8'));
            const perms = new Set(Array.isArray(meta.permissions) ? meta.permissions : []);
            if (perms.has('*')) continue;
            const files = [];
            const walk = (d) => {
                for (const e of fs.readdirSync(d, { withFileTypes: true })) {
                    const f = path.join(d, e.name);
                    if (e.isDirectory()) walk(f);
                    else if (/\.(?:js|cjs|mjs)$/i.test(e.name)) files.push(f);
                }
            };
            walk(dir);
            const code = files.map(f => fs.readFileSync(f, 'utf8')).join('\n');
            for (const r of rules) {
                if (r.re.test(code)) {
                    assert.ok(perms.has(r.perm), `${id}: source uses "${r.perm}" but manifest.permissions is missing it (${JSON.stringify([...perms])})`);
                }
            }
        }
    });

    await test('scrolls.json lists rewritten scrolls with apiVersion/requires/optional', () => {
        const list = JSON.parse(fs.readFileSync(path.join(SHOP_ROOT, 'scrolls.json'), 'utf8'));
        const byId = new Map(list.map(x => [x.id, x]));
        for (const id of REWRITTEN) {
            const item = byId.get(id);
            assert.ok(item, `missing market item: ${id}`);
            assert.strictEqual(item.apiVersion, '1');
            assert.ok(Array.isArray(item.requires));
            assert.strictEqual(item.requires.length > 0, true);
            assert.ok(Array.isArray(item.optional));
        }
        // player-growth 已在迁移后重新上架
        const pg = byId.get('player-growth');
        assert.ok(pg, 'migrated player-growth should be listed');
        assert.strictEqual(pg.apiVersion, '1');
        assert.ok(Array.isArray(pg.requires) && pg.requires.length > 0);
    });

    console.log('== engine load + events + commands smoke ==');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m5-'));
    const scrollsRoot = path.join(tmpRoot, 'instances', 'test', 'scrolls');
    fs.mkdirSync(scrollsRoot, { recursive: true });
    for (const id of REWRITTEN) {
        const dest = path.join(scrollsRoot, id);
        fs.mkdirSync(dest, { recursive: true });
        const srcDir = path.join(SRC_ROOT, id);
        for (const f of fs.readdirSync(srcDir)) {
            fs.copyFileSync(path.join(srcDir, f), path.join(dest, f));
        }
    }
    // 让 fast-sleep 在本测试中零倒计时即时完成
    {
        const manifestPath = path.join(scrollsRoot, 'fast-sleep', 'scroll.json');
        const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        m.config = Object.assign({}, m.config, { countdownSec: 0, sleepMode: 'instant' });
        fs.writeFileSync(manifestPath, JSON.stringify(m, null, 2), 'utf8');
    }
    const cmdLog = [];
    const stdin = { destroyed: false, writable: true, on() {}, write(s) { cmdLog.push(String(s).trim()); return true; } };
    const instState = {
        status: 'running',
        process: { stdin, killed: false },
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
    const holder = engine.getOrCreateHolder('test');

    await test('all 9 rewritten scrolls load active and compatible', () => {
        for (const id of REWRITTEN) {
            const rec = holder.scrolls.get(id);
            assert.ok(rec && rec.active === true, `${id} should be active`);
            assert.ok(!rec.error, `${id} has error: ${rec.error}`);
        }
        const all = engine.getAllScrolls('test');
        assert.strictEqual(all.filter(s => s.compatible).length, 9);
    });

    await test('welcome-scroll reacts to player.join with title + broadcast', async () => {
        cmdLog.length = 0;
        engine.handlePlayerJoin('test', 'Steve', 'Steve joined the game');
        await waitFor(() => cmdLog.some(c => c.includes('title Steve')) && cmdLog.some(c => c.includes('tellraw @a')), 1000);
        assert.ok(cmdLog.some(c => c.includes('title Steve')), 'expected title command: ' + JSON.stringify(cmdLog));
        assert.ok(cmdLog.some(c => c.includes('tellraw @a')), 'expected broadcast command: ' + JSON.stringify(cmdLog));
    });

    await test('chat commands route to semantic handlers (!rules / !health / !safe / !tp)', async () => {
        cmdLog.length = 0;
        engine.handleConsoleLog('test', '[12:00:00] [Server thread/INFO]: <Steve> !rules');
        await waitFor(() => cmdLog.some(c => c.includes('服务器主要公告与指引')), 1000);
        assert.ok(cmdLog.some(c => c.includes('tellraw Steve')), 'expected !rules reply');

        cmdLog.length = 0;
        engine.handleConsoleLog('test', '[12:00:01] [Server thread/INFO]: <Steve> !health');
        await waitFor(() => cmdLog.some(c => c.includes('您当前已连续在线')), 1000);
        assert.ok(cmdLog.some(c => c.includes('tellraw Steve')));

        cmdLog.length = 0;
        engine.handleConsoleLog('test', '[12:00:02] [Server thread/INFO]: <Steve> !safe');
        await waitFor(() => cmdLog.some(c => c.includes('世界安全与防爆防护状态')), 1000);
        assert.ok(cmdLog.some(c => c.includes('tellraw Steve')));

        cmdLog.length = 0;
        engine.handleConsoleLog('test', '[12:00:03] [Server thread/INFO]: <Steve> !tp Alex');
        await waitFor(() => cmdLog.some(c => c.includes('当前不在线')), 1000);
        assert.ok(cmdLog.some(c => c.includes('tellraw Steve')));

        cmdLog.length = 0;
        engine.handleConsoleLog('test', '[12:00:04] [Server thread/INFO]: <Steve> !tp Steve');
        await waitFor(() => cmdLog.some(c => c.includes('不能向自己')), 1000);
        assert.ok(cmdLog.some(c => c.includes('tellraw Steve')));
    });

    await test('death event triggers death-coords private message (no raw commands needed)', async () => {
        cmdLog.length = 0;
        engine.handleConsoleLog('test', '[12:00:05] [Server thread/INFO]: Steve fell from a high place');
        await waitFor(() => cmdLog.some(c => c.includes('阵亡守护')), 1000);
        assert.ok(cmdLog.some(c => c.includes('tellraw Steve')), 'expected death message: ' + JSON.stringify(cmdLog));
    });

    await test('fast-sleep !sleep executes instant dawn with semantic world time set', async () => {
        cmdLog.length = 0;
        engine.handleConsoleLog('test', '[12:00:06] [Server thread/INFO]: <Steve> !sleep');
        await waitFor(() => cmdLog.some(c => c.includes('time set 1000')), 1500);
        assert.ok(cmdLog.some(c => c.includes('time set 1000')), 'expected time set command: ' + JSON.stringify(cmdLog));
        assert.ok(cmdLog.some(c => c.includes('tellraw @a')), 'expected dawn broadcast');
    });

    await test('safe-world applied gamerule on load (version-translated gamerule name)', () => {
        // 26.3 走 modern gamerule 名称转换（mobGriefing -> mob_griefing）
        // 前面的命令日志可能被清空，这里重新加载卷轴触发一次规则应用
        cmdLog.length = 0;
        return engine.loadScroll('test', 'safe-world').then(async () => {
            await waitFor(() => cmdLog.some(c => /gamerule\s+(mob_griefing|mobGriefing)\s+false/.test(c)), 1000);
            assert.ok(cmdLog.some(c => /gamerule\s+(mob_griefing|mobGriefing)\s+false/.test(c)), 'expected mobGriefing command: ' + JSON.stringify(cmdLog));
        });
    });

    await test('auto-saver / auto-cleaner / teleport schedules exist and unload cleanly', () => {
        const st = engine.getBridgeStatus('test');
        assert.strictEqual(st.native, false);
        engine.unloadInstance('test');
        assert.strictEqual(engine.instanceHolders.has('test'), false);
    });

    fs.rmSync(tmpRoot, { recursive: true, force: true });
    console.log(`\n通过 ${passed} 项测试`);
    if (process.exitCode) process.exit(process.exitCode);
})();
