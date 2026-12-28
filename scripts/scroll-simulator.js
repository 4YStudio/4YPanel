#!/usr/bin/env node
/**
 * 卷轴本地模拟器（无需启动 MC 服务端）
 * 用法:
 *   node scripts/scroll-simulator.js <scrollDir> [--online Alice,Bob] [--join Alice] [--chat "Alice:!hello Bob"] [--death "Alice:was slain by Zombie"] [--log "..."]
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const args = process.argv.slice(2);
if (!args[0]) {
    console.error('用法: node scripts/scroll-simulator.js <scrollDir> [--online A,B] [--join A] [--chat "A:!cmd arg"] [--death "A:reason"] [--log "line"]');
    process.exit(1);
}
const scrollDir = path.resolve(args[0]);
const getOpt = (name) => {
    const idx = args.indexOf('--' + name);
    return idx >= 0 ? args[idx + 1] : null;
};
const getAllOpts = (name) => {
    const out = [];
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--' + name && args[i + 1] !== undefined) out.push(args[i + 1]);
    }
    return out;
};
const manifest = JSON.parse(fs.readFileSync(path.join(scrollDir, 'scroll.json'), 'utf8'));

// 入口文件：优先 scroll.json 的 main 字段（缺省 index.js），仅接受卷轴目录内的脚本
function resolveEntryRel(meta) {
    const raw = meta && typeof meta.main === 'string' ? meta.main.trim() : '';
    if (!raw) return 'index.js';
    const normalized = raw.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
    if (!normalized || !/\.(?:js|cjs|mjs)$/i.test(normalized)) return 'index.js';
    if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return 'index.js';
    if (normalized.split('/').some(seg => !seg || seg === '.' || seg === '..')) return 'index.js';
    return normalized;
}
const entryRel = resolveEntryRel(manifest);
const entryPath = path.resolve(scrollDir, entryRel);
const entryPrefix = path.resolve(scrollDir) + path.sep;
if (!entryPath.startsWith(entryPrefix)) {
    console.error('入口文件不在卷轴目录内: ' + entryRel);
    process.exit(1);
}
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-sim-'));
const dataDir = path.join(tmpRoot, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const storage = {};
const shared = {};
const profiles = {};
const online = new Set(String(getOpt('online') || '').split(',').map(s => s.trim()).filter(Boolean));
const handlers = {};
const commands = [];
const schedules = [];
const out = [];
const timers = [];

const config = {};
const schema = manifest.configSchema || {};
if (Array.isArray(schema)) schema.forEach(f => { if (f && f.key && f.default !== undefined) config[f.key] = f.default; });
else Object.entries(schema).forEach(([k, f]) => { if (f && typeof f === 'object' && f.default !== undefined) config[k] = f.default; });
Object.assign(config, manifest.config || {});

const addListener = (event, handler) => {
    if (!handlers[event]) handlers[event] = [];
    handlers[event].push(handler);
    return () => { handlers[event] = (handlers[event] || []).filter(h => h !== handler); };
};
const emit = (event, payload) => {
    for (const h of (handlers[event] || []).slice()) {
        try {
            const ret = h(payload);
            if (ret && typeof ret.catch === 'function') ret.catch(err => out.push('[ERROR] ' + err.message));
        } catch (e) { out.push('[ERROR] ' + e.message); }
    }
};
const kv = (store) => ({
    get: (k, d) => store[k] !== undefined ? store[k] : d,
    set: (k, v) => { store[k] = v; },
    delete: (k) => { delete store[k]; },
    has: (k) => Object.prototype.hasOwnProperty.call(store, k),
    keys: () => Object.keys(store),
    getAll: () => ({ ...store }),
    clear: () => { Object.keys(store).forEach(k => delete store[k]); }
});
const playerData = {
    keyOf: (p) => 'name:' + String(p || '').toLowerCase(),
    get: (p) => profiles[playerData.keyOf(p)] ? JSON.parse(JSON.stringify(profiles[playerData.keyOf(p)])) : null,
    set: (p, patch = {}) => {
        const k = playerData.keyOf(p);
        profiles[k] = { ...(profiles[k] || {}), name: String(p), ...patch, updatedAt: Date.now() };
        return { ...profiles[k] };
    },
    add: (p, field, delta = 1) => {
        const k = playerData.keyOf(p);
        profiles[k] = { ...(profiles[k] || {}), name: String(p) };
        profiles[k][field] = (Number(profiles[k][field]) || 0) + (Number(delta) || 0);
        return profiles[k][field];
    },
    increment: (p, f, d) => playerData.add(p, f, d),
    remove: (p) => { const k = playerData.keyOf(p); if (profiles[k]) { delete profiles[k]; return true; } return false; },
    all: () => Object.entries(profiles).map(([key, p]) => ({ key, ...p })),
    leaderboard: (field, limit = 10) => Object.entries(profiles).map(([key, p]) => ({ key, name: p.name || key, uuid: p.uuid || null, value: Number(p[field]) || 0, profile: p })).sort((a, b) => b.value - a.value).slice(0, limit)
};
const services = new Map();
const scroll = {
    id: manifest.id,
    instanceId: 'sim',
    manifest,
    config,
    dataDir,
    getDataDir: () => dataDir,
    dataPath: (rel) => path.join(dataDir, String(rel || '').replace(/\.\./g, '')),
    storageFile: path.join(dataDir, 'storage.json'),
    logger: { info: (...a) => out.push('[INFO] ' + a.join(' ')), warn: (...a) => out.push('[WARN] ' + a.join(' ')), error: (...a) => out.push('[ERROR] ' + a.join(' ')) },
    storage: kv(storage),
    sharedStorage: kv(shared),
    playerData,
    registerCommand: (entry) => { if (entry && typeof entry === 'object') commands.push(entry); else commands.push({ command: String(entry || '') }); },
    registerCommands: (list) => { for (const e of list || []) scroll.registerCommand(e); },
    onPlayerJoin: h => addListener('playerJoin', h),
    onPlayerQuit: h => addListener('playerQuit', h),
    onChat: h => addListener('chat', h),
    onDeath: h => addListener('death', h),
    onAdvancement: h => addListener('advancement', h),
    onLog: h => addListener('log', h),
    onServerStart: h => addListener('serverStart', h),
    onServerStop: h => addListener('serverStop', h),
    onEvent: (n, h) => addListener(String(n), h),
    emitEvent: (n, p = {}) => emit(String(n), { instanceId: 'sim', ...p }),
    schedule: (ms, fn) => { const t = setInterval(() => fn('sim'), ms); t.unref(); timers.push({ type: 'interval', t }); return () => clearInterval(t); },
    scheduleOnce: (ms, fn) => { const t = setTimeout(() => fn('sim'), ms); t.unref(); timers.push({ type: 'timeout', t }); return () => clearTimeout(t); },
    scheduleCron: () => () => {},
    sleep: (ms) => new Promise(r => setTimeout(r, Math.min(ms, 50))),
    isServerRunning: () => true,
    getOnlinePlayers: () => Array.from(online),
    sendCommand: (cmd) => { out.push('[CMD] ' + cmd); return true; },
    silenceCommandFeedback: () => true,
    sendTitle: async (p, o) => out.push(`[TITLE ${p}] ${(o && (o.title || o.subtitle)) || ''}`),
    sendActionBar: async (p, m) => out.push(`[ACTIONBAR ${p}] ${m}`),
    broadcast: async (m) => out.push('[BROADCAST] ' + m),
    sendMessage: async (p, m) => out.push(`[MSG ${p}] ${m}`),
    playSound: async (p, s) => out.push(`[SOUND ${p}] ${s}`),
    sendRichMessage: async (p, c) => out.push(`[RICH ${p}] ${JSON.stringify(c)}`),
    sendButton: async (p, l, c) => out.push(`[BUTTON ${p}] ${l} -> ${c}`),
    sendPagedMessages: async (p, lines = [], page = 1, size = 8, title = '') => { out.push(`[PAGED ${p}] ${title} (${lines.length} lines)`); return { page, totalPages: Math.ceil(lines.length / size), total: lines.length }; },
    registerService: (n, impl) => { services.set(n, impl); return () => services.delete(n); },
    getService: (n) => services.get(n) || null,
    hasService: (n) => services.has(n),
    listServices: () => Array.from(services.keys()),
    getMcVersion: () => '26.4',
    isModernVersion: () => true,
    adaptCommand: (c) => c,
    http: { request: async () => { throw new Error('模拟器未启用真实 HTTP'); }, get: async () => { throw new Error('模拟器未启用真实 HTTP'); }, post: async () => { throw new Error('模拟器未启用真实 HTTP'); }, delete: async () => { throw new Error('模拟器未启用真实 HTTP'); } }
};

(async () => {
    // 清理整个卷轴目录的 require 缓存，保证 lib/ 下的子模块也能热加载
    for (const key of Object.keys(require.cache)) {
        if (key === entryPath || key.startsWith(entryPrefix)) delete require.cache[key];
    }
    const mod = require(entryPath);
    if (typeof mod !== 'function') throw new Error(entryRel + ' 必须导出 async function(scroll)');
    const exportsObj = await mod(scroll);
    const onlineList = String(getOpt('online') || '').split(',').map(s => s.trim()).filter(Boolean);
    for (const p of onlineList) online.add(p);
    if (onlineList.length) emit('playerJoin', { instanceId: 'sim', player: onlineList[0], raw: '' });
    for (const j of getAllOpts('join')) emit('playerJoin', { instanceId: 'sim', player: j, raw: '' });
    for (const raw of getAllOpts('log')) {
        const m = raw.match(/^([^:]+):(.*)$/);
        if (m) emit('log', { instanceId: 'sim', line: m[2], raw: m[2] });
        else emit('log', { instanceId: 'sim', line: raw, raw });
    }
    for (const d of getAllOpts('death')) {
        const [player, ...rest] = d.split(':');
        emit('death', { instanceId: 'sim', player, deathReason: rest.join(':'), raw: '' });
    }
    for (const chat of getAllOpts('chat')) {
        const idx = chat.indexOf(':');
        const player = idx >= 0 ? chat.slice(0, idx) : 'Alice';
        const message = idx >= 0 ? chat.slice(idx + 1) : chat;
        if (!online.has(player)) online.add(player);
        const token = message.trim().split(/\s+/)[0].toLowerCase();
        let handled = false;
        for (const cmd of commands) {
            const names = [cmd.command, ...(cmd.aliases || [])].filter(Boolean).map(x => String(x).toLowerCase());
            if (names.includes(token) && typeof cmd.handler === 'function') {
                const argsText = message.trim().slice(token.length).trim();
                const payload = {
                    instanceId: 'sim', player, command: cmd.command, alias: token,
                    args: argsText ? argsText.split(/\s+/) : [], argsText, message,
                    scrollName: typeof manifest.name === 'object' ? (manifest.name.zh || manifest.name.en) : manifest.name,
                    reply: (m) => out.push(`[MSG ${player}] ${m}`),
                    sendMessage: (m) => out.push(`[MSG ${player}] ${m}`),
                    broadcast: (m) => out.push('[BROADCAST] ' + m),
                    sendActionBar: (m) => out.push(`[ACTIONBAR ${player}] ${m}`),
                    playSound: (s) => out.push(`[SOUND ${player}] ${s}`),
                    dataDir, storage: scroll.storage, playerData, sharedStorage: scroll.sharedStorage,
                    service: { register: scroll.registerService, get: scroll.getService, has: scroll.hasService, list: scroll.listServices }
                };
                const ret = cmd.handler(payload);
                if (ret && typeof ret.catch === 'function') await ret;
                handled = true;
                break;
            }
        }
        if (!handled) emit('chat', { instanceId: 'sim', player, message, raw: '' });
    }
    await new Promise(r => setTimeout(r, 120));
    console.log('=== ' + (manifest.name && (manifest.name.zh || manifest.name)) + ' 模拟结果 ===');
    if (commands.length) {
        console.log('注册命令:');
        for (const c of commands) console.log('  ' + (c.usage || c.command) + (c.aliases && c.aliases.length ? ' (别名: ' + c.aliases.join(' / ') + ')' : '') + ' - ' + (c.description || ''));
    }
    console.log('输出:');
    for (const l of out) console.log('  ' + l);
    for (const t of timers) { try { t.type === 'interval' ? clearInterval(t.t) : clearTimeout(t.t); } catch (_) {} }
    try { if (exportsObj && typeof exportsObj.destroy === 'function') await exportsObj.destroy(); } catch (_) {}
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
    process.exit(0);
})().catch(err => {
    console.error('模拟失败:', err);
    for (const t of timers) { try { t.type === 'interval' ? clearInterval(t.t) : clearTimeout(t.t); } catch (_) {} }
    process.exit(1);
});
