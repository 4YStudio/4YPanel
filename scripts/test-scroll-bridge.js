#!/usr/bin/env node
'use strict';

/**
 * M1 契约层基础测试：能力目录 / manifest v2 校验 / 旧接口扫描 / 引擎加载拦截。
 * 运行：node scripts/test-scroll-bridge.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const bridge = require('../bridge');
const ScrollEngine = require('../scroll-engine.js');

let passed = 0;
function test(name, fn) {
    try {
        fn();
        passed++;
        console.log(`  [PASS] ${name}`);
    } catch (err) {
        console.error(`  [FAIL] ${name}`);
        console.error('        ', err && err.stack ? err.stack : err);
        process.exitCode = 1;
    }
}

async function asyncTest(name, fn) {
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

const validManifest = () => ({
    id: 'demo',
    apiVersion: '1',
    requires: ['players.list'],
    optional: ['messages.send', 'ui.dialog'],
    name: { zh: '演示', en: 'Demo' },
    main: 'index.js'
});

function writeScroll(root, id, manifest, code) {
    const dir = path.join(root, 'instances', 'test', 'scrolls', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'scroll.json'), JSON.stringify(manifest, null, 2), 'utf8');
    fs.writeFileSync(path.join(dir, 'index.js'), code, 'utf8');
    return dir;
}

(async () => {
    console.log('== bridge/capabilities ==');
    test('parse/compare versions handles 1.20.4 vs 26.3', () => {
        assert.strictEqual(bridge.compareVersions('1.20.4', '1.14'), 1);
        assert.strictEqual(bridge.compareVersions('1.12.2', '1.13'), -1);
        assert.strictEqual(bridge.compareVersions('26.3', '26.0'), 1);
        assert.strictEqual(bridge.compareVersions('1.20.4', '1.20.4'), 0);
    });
    test('capability matrix reflects version gates', () => {
        const old = bridge.computeCapabilities({ mcVersion: '1.12.2' }).capabilities;
        assert.strictEqual(old.has('entity.villager.trade'), false);
        assert.strictEqual(old.has('ui.dialog'), false);
        assert.strictEqual(old.has('players.stats'), false);

        const mid = bridge.computeCapabilities({ mcVersion: '1.20.4' }).capabilities;
        assert.strictEqual(mid.has('entity.villager.trade'), true);
        assert.strictEqual(mid.has('players.stats'), true);
        assert.strictEqual(mid.has('ui.dialog'), false);

        const modern = bridge.computeCapabilities({ mcVersion: '26.3' }).capabilities;
        assert.strictEqual(modern.has('ui.dialog'), true);
        assert.strictEqual(modern.has('players.list'), true);
    });
    test('runtime probed/denied adjusts capability set', () => {
        const env = bridge.computeCapabilities({ mcVersion: '1.20.4', probed: { 'ui.dialog': true }, denied: ['players.stats'] });
        assert.strictEqual(env.capabilities.has('ui.dialog'), true);
        assert.strictEqual(env.capabilities.has('players.stats'), false);
    });
    test('unknown/missing capability helpers', () => {
        assert.deepStrictEqual(bridge.unknownCapabilities(['players.list', 'nope.cap']), ['nope.cap']);
        assert.deepStrictEqual(bridge.missingCapabilities(['a', 'b', 'c'], new Set(['b'])), ['a', 'c']);
    });

    console.log('== bridge/manifest ==');
    test('valid manifest passes', () => {
        const r = bridge.validateManifest(validManifest());
        assert.strictEqual(r.ok, true);
        assert.deepStrictEqual(r.normalized.requires, ['players.list']);
    });
    test('legacy manifest rejected with LEGACY_SCROLL_UNSUPPORTED', () => {
        const r = bridge.validateManifest({ id: 'old-scroll', name: 'Old' });
        assert.strictEqual(r.ok, false);
        assert.strictEqual(r.errors[0].code, bridge.ERROR_CODES.LEGACY_SCROLL_UNSUPPORTED);
    });
    test('unsupported apiVersion rejected', () => {
        const r = bridge.validateManifest({ ...validManifest(), apiVersion: '2' });
        assert.strictEqual(r.ok, false);
        assert.strictEqual(r.errors[0].code, bridge.ERROR_CODES.UNSUPPORTED_API_VERSION);
    });
    test('unknown capability rejected', () => {
        const r = bridge.validateManifest({ ...validManifest(), requires: ['entity.villager.trade', 'made.up'] });
        assert.strictEqual(r.ok, false);
        assert.ok(r.errors.some(e => e.code === bridge.ERROR_CODES.UNKNOWN_CAPABILITY && e.capability === 'made.up'));
    });
    test('requires/optional overlap rejected', () => {
        const r = bridge.validateManifest({ ...validManifest(), requires: ['players.list'], optional: ['players.list'] });
        assert.strictEqual(r.ok, false);
        assert.ok(r.errors.some(e => e.message.includes('不能包含同一能力')));
    });
    test('invalid version requirement rejected', () => {
        const r = bridge.validateManifest({ ...validManifest(), minVersion: 'abc' });
        assert.strictEqual(r.ok, false);
        assert.ok(r.errors.some(e => e.field === 'minVersion'));
    });
    test('source scan detects legacy APIs, ignores comments and new API', () => {
        const bad = [
            'scroll.sendCommand("say hi");',
            'scroll.onLog((e) => {});',
            'const { sendMessage } = scroll;',
            'scroll.raw.command("x");'
        ];
        for (const code of bad) {
            const issues = bridge.scanSourceCode(code, 'index.js');
            assert.ok(issues.length > 0, `expected issue for: ${code}`);
        }
        const good = `
            // scroll.sendCommand is not used anymore
            /* scroll.onLog(...) legacy comment */
            scroll.events.on('player.join', () => {});
            scroll.messages.send('@a', { text: 'hi' });
        `;
        assert.deepStrictEqual(bridge.scanSourceCode(good, 'index.js'), []);
    });
    test('validateScrollDirectory: valid ok / legacy fail', () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m1-'));
        const goodDir = path.join(tmp, 'good');
        fs.mkdirSync(goodDir);
        fs.writeFileSync(path.join(goodDir, 'scroll.json'), JSON.stringify(validManifest()), 'utf8');
        fs.writeFileSync(path.join(goodDir, 'index.js'), 'module.exports = async (scroll) => {};', 'utf8');
        assert.strictEqual(bridge.validateScrollDirectory(goodDir).ok, true);

        const badDir = path.join(tmp, 'bad');
        fs.mkdirSync(badDir);
        fs.writeFileSync(path.join(badDir, 'scroll.json'), JSON.stringify({ id: 'bad' }), 'utf8');
        fs.writeFileSync(path.join(badDir, 'index.js'), 'module.exports = async (scroll) => { scroll.onLog(() => {}); };', 'utf8');
        const badCheck = bridge.validateScrollDirectory(badDir);
        assert.strictEqual(badCheck.ok, false);
        assert.ok(badCheck.errors.some(e => e.code === bridge.ERROR_CODES.LEGACY_SCROLL_UNSUPPORTED));
        fs.rmSync(tmp, { recursive: true, force: true });
    });

    console.log('== engine load gate ==');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-engine-m1-'));
    const oldDir = writeScroll(tmpRoot, 'old-scroll',
        { id: 'old-scroll', name: 'Old', enabled: true },
        'module.exports = async (scroll) => { scroll.onLog(() => {}); };');
    writeScroll(tmpRoot, 'new-scroll', { ...validManifest(), id: 'new-scroll', enabled: true },
        'module.exports = async (scroll) => { global.__newScrollLoaded = true; };');
    writeScroll(tmpRoot, 'forbidden-scroll', { ...validManifest(), id: 'forbidden-scroll', enabled: true },
        'module.exports = async (scroll) => { scroll.sendCommand("say forbidden"); };');

    const engine = new ScrollEngine({
        projectRoot: tmpRoot,
        instancesDir: path.join(tmpRoot, 'instances'),
        getInstanceDir: (id) => path.join(tmpRoot, 'instances', id),
        getInstances: () => [{ id: 'test' }],
        instancesState: new Map(),
        getActiveInstanceId: () => 'test',
        appendLog: () => {}
    });
    await asyncTest('legacy / forbidden scrolls are rejected at load, valid one loads', async () => {
        await engine.loadInstanceScrolls('test');
        const holder = engine.getOrCreateHolder('test');
        assert.strictEqual(holder.scrolls.has('old-scroll'), false);
        assert.strictEqual(holder.scrolls.has('forbidden-scroll'), false);
        assert.strictEqual(holder.scrolls.has('new-scroll'), true);
        assert.strictEqual(holder.scrolls.get('new-scroll').active, true);
        const all = engine.getAllScrolls('test');
        const oldItem = all.find(s => s.id === 'old-scroll');
        assert.ok(oldItem);
        assert.strictEqual(oldItem.compatible, false);
        assert.strictEqual(oldItem.apiVersion, null);
        assert.strictEqual(oldItem.enabled, false);
        assert.ok(oldItem.compatibility.errors.some(e => e.code === bridge.ERROR_CODES.LEGACY_SCROLL_UNSUPPORTED));
        const forbiddenItem = all.find(s => s.id === 'forbidden-scroll');
        assert.strictEqual(forbiddenItem.compatible, false);
        assert.ok(forbiddenItem.compatibility.errors.some(e => e.code === bridge.ERROR_CODES.FORBIDDEN_API));
        const newItem = all.find(s => s.id === 'new-scroll');
        assert.strictEqual(newItem.compatible, true);
        assert.strictEqual(newItem.active, true);
        // countEnabledScrolls 不应计入不兼容卷轴
        assert.strictEqual(engine.countEnabledScrolls('test'), 1);
    });

    fs.rmSync(tmpRoot, { recursive: true, force: true });

    console.log(`\n通过 ${passed} 项测试`);
    if (process.exitCode) process.exit(process.exitCode);
})();
