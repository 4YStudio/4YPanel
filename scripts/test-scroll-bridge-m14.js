#!/usr/bin/env node
'use strict';

/**
 * M14 测试：卷轴内部逻辑可观测性（定时器/网络/文件/存储时间线/卷轴日志/风险扫描）
 * 运行：node scripts/test-scroll-bridge-m14.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const ScrollEngine = require('../scroll-engine.js');

let passed = 0;
async function test(name, fn) {
    try { await fn(); passed++; console.log(`  [PASS] ${name}`); }
    catch (err) { console.error(`  [FAIL] ${name}`); console.error('        ', err && err.stack ? err.stack : err); process.exitCode = 1; }
}
async function waitFor(cond, timeoutMs = 1500, interval = 25) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) { if (await cond()) return true; await new Promise(r => setTimeout(r, interval)); }
    return false;
}

(async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-m14-'));
    const instDir = path.join(tmpRoot, 'instances', 'test');
    const scrollDir = path.join(instDir, 'scrolls', 'internal-demo');
    fs.mkdirSync(scrollDir, { recursive: true });
    fs.writeFileSync(path.join(instDir, 'server.properties'), 'level-name=world\nrcon.password=secret\n');
    fs.writeFileSync(path.join(instDir, 'ops.json'), '[]');
    fs.writeFileSync(path.join(scrollDir, 'package-data.json'), JSON.stringify({ hello: 'package' }));
    fs.writeFileSync(path.join(scrollDir, 'scroll.json'), JSON.stringify({
        id: 'internal-demo', apiVersion: '1', requires: [], optional: [],
        name: '内部逻辑示例', main: 'index.js', enabled: true,
        allowedHosts: ['127.0.0.1'],
        permissions: ['files', 'schedule', 'http', 'storage', 'events']
    }));
    fs.writeFileSync(path.join(scrollDir, 'index.js'), `
module.exports = async function(scroll) {
    global.__m14ctx = scroll;
    global.__m14timers = {};
    global.__m14timers.stopInterval = scroll.schedule(60000, function intervalTick() {});
    global.__m14timers.stopOnce = scroll.scheduleOnce(5000, function onceTick() {});
    scroll.scheduleOnce(30, function failingOnce() { throw new Error('timer-boom'); });
    global.__m14timers.stopCron = scroll.scheduleCron('0 3 * * *', function cronTick() {});
    scroll.logger.info('internal-demo ready');
    return { destroy: async () => {} };
};
`);

    // second scroll: no files permission + risky direct fs usage
    const deniedDir = path.join(instDir, 'scrolls', 'denied-demo');
    fs.mkdirSync(deniedDir, { recursive: true });
    fs.writeFileSync(path.join(deniedDir, 'scroll.json'), JSON.stringify({
        id: 'denied-demo', apiVersion: '1', requires: [], optional: [],
        name: '权限/风险示例', main: 'index.js', enabled: true,
        permissions: ['schedule']
    }));
    fs.writeFileSync(path.join(deniedDir, 'index.js'), `
const fs = require('fs');
module.exports = async function(scroll) {
    global.__m14denied = scroll;
    setTimeout(() => {}, 1000);
    return { destroy: async () => {} };
};
`);

    // local HTTP server for http/files download/upload
    const received = [];
    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', c => chunks.push(c));
        req.on('end', () => {
            const body = Buffer.concat(chunks);
            if (req.url === '/data') {
                res.writeHead(200, { 'Content-Type': 'application/json', 'X-Test': 'ok' });
                res.end(JSON.stringify({ ok: true, auth: req.headers.authorization || null }));
            } else if (req.url === '/file') {
                res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
                res.end(Buffer.from('downloaded-content'));
            } else if (req.url === '/upload') {
                received.push({ method: req.method, body: body.toString('utf8'), contentType: req.headers['content-type'] });
                res.writeHead(201, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ uploaded: body.length }));
            } else if (req.url === '/error') {
                res.writeHead(500, { 'Content-Type': 'text/plain' });
                res.end('server exploded');
            } else {
                res.writeHead(404); res.end('not found');
            }
        });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;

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
    const ctx = global.__m14ctx;

    await test('timers (interval/once/cron/sleep) are registered with detailed telemetry', async () => {
        await waitFor(() => engine.getDebugState('test').debug.errors.some(e => String(e.message).includes('timer-boom')), 1200);
        const st = engine.getDebugState('test');
        const timers = st.debug.timers.filter(t => t.scrollId === 'internal-demo');
        assert.ok(timers.some(t => t.type === 'interval' && t.intervalMs === 60000 && t.active));
        assert.ok(timers.some(t => t.type === 'once' && t.delayMs === 5000 && t.active));
        assert.ok(timers.some(t => t.type === 'cron' && t.cron === '0 3 * * *' && t.active));
        const failed = timers.find(t => t.type === 'once' && t.delayMs === 30);
        assert.ok(failed, 'expected failing once timer');
        assert.strictEqual(failed.active, false);
        assert.strictEqual(failed.errorCount, 1);
        assert.ok(String(failed.lastError).includes('timer-boom'));
        assert.ok(failed.lastRunAt);
        // sleep timer telemetry
        await ctx.sleep(25);
        const st2 = engine.getDebugState('test');
        assert.ok(st2.debug.timers.some(t => t.type === 'sleep' && t.scrollId === 'internal-demo' && t.runCount >= 1));
        // disposer cancels and marks inactive
        global.__m14timers.stopInterval();
        const st3 = engine.getDebugState('test');
        const interval = st3.debug.timers.find(t => t.type === 'interval' && t.intervalMs === 60000);
        assert.strictEqual(interval.active, false);
        assert.strictEqual(interval.cancelReason, 'disposed');
        assert.ok(st3.debug.timeline.some(e => e.kind === 'timer' && e.action === 'error'));
    });

    await test('HTTP requests record method/status/duration/headers/body and redact sensitive headers', async () => {
        const resp = await ctx.http.get(`http://127.0.0.1:${port}/data`, { headers: { Authorization: 'Bearer secret-token', 'X-Trace': 'abc' } });
        assert.strictEqual(resp.status, 200);
        await assert.rejects(() => ctx.http.get(`http://127.0.0.1:${port}/error`));
        await assert.rejects(() => ctx.http.get(`http://localhost:${port}/data`), /允许的域名/);
        const st = engine.getDebugState('test');
        const net = st.debug.network.filter(e => e.scrollId === 'internal-demo');
        const ok = net.find(e => e.url.endsWith('/data') && e.host === `127.0.0.1:${port}`);
        assert.ok(ok);
        assert.strictEqual(ok.method, 'GET');
        assert.strictEqual(ok.status, 200);
        assert.strictEqual(ok.ok, true);
        assert.strictEqual(ok.pending, false);
        assert.ok(ok.durationMs >= 0);
        assert.strictEqual(ok.requestHeaders.Authorization, '[REDACTED]');
        assert.strictEqual(ok.requestHeaders['X-Trace'], 'abc');
        assert.ok(ok.responseHeaders['content-type'].includes('application/json'));
        assert.ok(ok.responsePreview.includes('ok'));
        assert.ok(ok.stack && ok.stack.length > 0);
        const err = net.find(e => e.url.endsWith('/error'));
        assert.ok(err && err.ok === false && err.status === 500 && err.error);
        const denied = net.find(e => e.host.startsWith('localhost:'));
        assert.ok(denied && denied.ok === false && /允许的域名/.test(denied.error));
        assert.ok(st.debug.timeline.some(e => e.kind === 'network' && e.action === 'error'));
    });

    await test('files API is sandboxed and every operation is recorded in detail', async () => {
        const w = await ctx.files.write('notes/hello.txt', 'hello');
        assert.strictEqual(w.bytes, 5);
        await ctx.files.append('notes/hello.txt', ' world');
        const txt = await ctx.files.read('notes/hello.txt');
        assert.strictEqual(txt, 'hello world');
        assert.strictEqual(await ctx.files.exists('notes/hello.txt'), true);
        const st = await ctx.files.stat('notes/hello.txt');
        assert.strictEqual(st.size, 11);
        assert.strictEqual(st.isFile, true);
        const list = await ctx.files.list('notes');
        assert.ok(list.some(e => e.name === 'hello.txt' && e.isFile));
        await ctx.files.mkdir('nested/dir');
        assert.strictEqual(await ctx.files.delete('nested', { recursive: true }), true);
        assert.strictEqual(await ctx.files.delete('missing.txt'), false);
        const pkg = JSON.parse(await ctx.files.readPackage('package-data.json'));
        assert.strictEqual(pkg.hello, 'package');
        const props = await ctx.files.readInstance('server.properties');
        assert.ok(props.includes('level-name=world'));
        await assert.rejects(() => ctx.files.readInstance('ops.json'), /实例文件读取仅允许/);
        await assert.rejects(() => ctx.files.read('../outside.txt'), /禁止访问/);
        await assert.rejects(() => ctx.files.write('../../escape.txt', 'x'), /禁止访问/);
        const st2 = engine.getDebugState('test');
        const files = st2.debug.files.filter(e => e.scrollId === 'internal-demo');
        assert.ok(files.some(e => e.op === 'write' && e.root === 'data' && e.ok && e.bytes === 5));
        assert.ok(files.some(e => e.op === 'read' && e.ok && e.bytes === 11 && e.durationMs >= 0));
        assert.ok(files.some(e => e.op === 'readPackage' && e.root === 'package' && e.ok));
        assert.ok(files.some(e => e.op === 'readInstance' && e.root === 'instance' && e.ok));
        assert.ok(files.some(e => e.op === 'readInstance' && e.ok === false && /仅允许/.test(e.error)));
        assert.ok(files.some(e => e.op === 'write' && e.ok === false && /禁止访问/.test(e.error)));
        assert.ok(files.every(e => typeof e.durationMs === 'number' && e.stack));
        assert.ok(st2.debug.timeline.some(e => e.kind === 'file'));
    });

    await test('files download/upload go through HTTP tracing with file linkage', async () => {
        const dl = await ctx.files.download(`http://127.0.0.1:${port}/file`, 'downloads/got.bin');
        assert.strictEqual(dl.bytes, 'downloaded-content'.length);
        assert.strictEqual(dl.status, 200);
        assert.strictEqual(await ctx.files.read('downloads/got.bin'), 'downloaded-content');
        const ul = await ctx.files.upload('downloads/got.bin', `http://127.0.0.1:${port}/upload`, { headers: { 'X-From': 'scroll' } });
        assert.strictEqual(ul.status, 201);
        assert.ok(received.some(r => r.method === 'POST' && r.body === 'downloaded-content' && r.contentType === 'application/octet-stream'));
        const st = engine.getDebugState('test');
        const net = st.debug.network.filter(e => e.scrollId === 'internal-demo');
        const down = net.find(e => e.kind === 'download' && e.url.endsWith('/file'));
        assert.ok(down && down.status === 200 && down.filePath === 'downloads/got.bin');
        const up = net.find(e => e.kind === 'upload' && e.url.endsWith('/upload'));
        assert.ok(up && up.method === 'POST' && up.status === 201 && up.filePath === 'downloads/got.bin' && up.requestBytes === 18);
        const files = st.debug.files.filter(e => e.scrollId === 'internal-demo');
        assert.ok(files.some(e => e.op === 'download' && e.ok && e.bytes === 18));
        assert.ok(files.some(e => e.op === 'upload' && e.ok && e.bytes === 18));
    });

    await test('storage writes and scroll logger output are traced', () => {
        ctx.storage.set('counter', 1);
        ctx.storage.delete('counter');
        const st = engine.getDebugState('test');
        assert.ok(st.debug.timeline.some(e => e.kind === 'storage' && e.detail && e.detail.area === 'storage' && e.action === 'set'));
        assert.ok(st.debug.timeline.some(e => e.kind === 'storage' && e.action === 'delete'));
        const consoleRow = st.debug.console.find(c => c.scrollId === 'internal-demo' && String(c.message).includes('internal-demo ready'));
        assert.ok(consoleRow && consoleRow.level === 'info');
    });

    await test('risk scan flags direct fs/native timer usage without blocking load', () => {
        const st = engine.getDebugState('test');
        const denied = st.scrolls.find(s => s.id === 'denied-demo');
        assert.ok(denied && denied.active === true);
        const codes = (denied.riskWarnings || []).map(w => w.code);
        assert.ok(codes.includes('DIRECT_FS'), JSON.stringify(denied.riskWarnings));
        assert.ok(codes.includes('NATIVE_TIMER'), JSON.stringify(denied.riskWarnings));
        assert.ok(denied.riskWarnings.some(w => w.file === 'index.js' && w.line >= 1));
        const normal = st.scrolls.find(s => s.id === 'internal-demo');
        assert.deepStrictEqual(normal.riskWarnings, []);
        assert.ok(Array.isArray(normal.permissions) && normal.permissions.includes('files'));
    });

    await test('files permission gate rejects unauthorized access and records error', async () => {
        const denied = global.__m14denied;
        const res = await denied.files.read('x.txt');
        assert.strictEqual(res, undefined);
        const st = engine.getDebugState('test');
        assert.ok(st.debug.errors.some(e => e.scrollId === 'denied-demo' && /未声明权限 "files"/.test(e.message)));
    });

    await test('clearDebug resets history but keeps active timers (counters reset)', () => {
        engine.clearDebugState('test');
        const st = engine.getDebugState('test');
        assert.strictEqual(st.debug.network.length, 0);
        assert.strictEqual(st.debug.files.length, 0);
        assert.strictEqual(st.debug.timeline.length, 0);
        assert.strictEqual(st.debug.console.length, 0);
        assert.strictEqual(st.debug.errors.length, 0);
        const active = st.debug.timers.filter(t => t.scrollId === 'internal-demo' && t.active);
        assert.ok(active.length >= 2, 'active timers should remain visible after clear');
        assert.ok(active.every(t => t.runCount === 0));
    });

    engine.unloadInstance('test');
    await new Promise(r => server.close(r));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    console.log(`\n通过 ${passed} 项测试`);
    if (process.exitCode) process.exit(process.exitCode);
})();
