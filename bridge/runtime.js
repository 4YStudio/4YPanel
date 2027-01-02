'use strict';

/**
 * 单个实例的兼容层运行时（M2 骨架）。
 *
 * 职责：
 * - 计算并缓存能力快照（版本/加载器静态矩阵 ∩ 当前已实现 provider）；
 * - 语义事件总线（规范化事件名 + 安全调用）；
 * - 内部命令执行（目前走引擎 stdin/Rcon 接管点，后续接 MSMP/RCON 适配器）；
 * - 只读数据源（stats JSON / usercache / server.properties）。
 *
 * 注意：这是兼容层内部实现；卷轴永远看不到 raw command/log 接口。
 */

const fs = require('fs');
const path = require('path');
const { computeCapabilities, isCapabilityKnown, compareVersions } = require('./capabilities');
const { createBridgeError, ERROR_CODES } = require('./errors');
const cmds = require('./translate/commands.js');
const { normalizeContent, isPlainContent } = require('./translate/text.js');
const { MAX_COMMAND_BYTES: RCON_MAX_COMMAND_BYTES } = require('./adapters/rcon.js');

const FEATURE_CAPABILITIES = new Set(['entity.villager.trade', 'ui.dialog']);

// M2 已实现 provider 的能力（未列出的能力即使静态矩阵支持也会被标记为不可用，避免假成功）
const PROVIDED_CAPABILITIES = new Set([
    'players.list',
    'players.kick',
    'players.give',
    'players.teleport',
    'players.effect',
    'players.damage',
    'players.game_mode',
    'players.clear_inventory',
    'players.remove_item',
    'players.xp.add',
    'players.clear_effects',
    'players.spawnpoint',
    'teams.write',
    'scoreboard.write',
    'players.stats',
    'world.time.set',
    'world.time.add',
    'world.weather.set',
    'world.clear_items',
    'world.entities.spawn',
    'world.entities.remove',
    'world.entities.mount',
    'world.entities.effect',
    'world.chunks.forceload',
    'world.bossbar',
    'world.gamerules.set',
    'server.status',
    'server.save',
    'server.stop',
    'messages.send',
    'messages.broadcast',
    'messages.actionbar',
    'messages.title',
    'messages.sound',
    'events.player.join',
    'events.player.quit',
    'events.player.chat',
    'events.player.death',
    'events.player.advancement',
    'events.server.start',
    'events.server.stop',
    'events.server.saved',
    'events.server.saving',
    'events.world.explosion',
    'commands.register',
    'server.allowlist',
    'server.operators',
    'server.bans',
    'server.ip_bans'
]);

class InstanceBridgeRuntime {
    constructor(options = {}) {
        this.engine = options.engine || null;
        this.holder = options.holder || null;
        this.instanceId = options.instanceId || 'default';
        this._capsCache = null;
        this._capsKey = '';
        this._usercache = null;
        this._usercacheAt = 0;
        this.rconClient = null;
        this.smpAdapter = null;
        this.extensionAdapter = null;
        this.sampler = null;
        this.lastRconError = null;
        this._recentEvents = new Map();
        this._settingsCache = null;
        this._settingsCacheAt = 0;
        this._extensionPlayersCache = null;
        this._debugSeq = 0;
        this.debug = {
            startedAt: Date.now(),
            events: [],
            commands: [],
            errors: [],
            apiCalls: [],
            apiByScroll: new Map(),
            listenerByScroll: new Map(),
            timers: new Map(),
            network: [],
            files: [],
            timeline: [],
            console: []
        };
        if (this.holder) {
            if (!this.holder.semanticEvents) this.holder.semanticEvents = new Map();
            if (!this.holder.unavailableEvents) this.holder.unavailableEvents = new Set();
            if (!this.holder.eventListeners) {
                this.holder.eventListeners = {};
            }
        }
    }

    _truncateText(text, max = 400) {
        const s = String(text == null ? '' : text);
        return s.length > max ? s.slice(0, max) + '…' : s;
    }

    _safeStringify(value, max = 400) {
        try {
            if (typeof value === 'string') return this._truncateText(value, max);
            if (value === undefined) return 'undefined';
            if (typeof value === 'function') return '[Function]';
            const str = JSON.stringify(value, (key, val) => {
                if (typeof val === 'function') return '[Function]';
                if (typeof val === 'string' && val.length > 200) return val.slice(0, 200) + '…';
                return val;
            });
            if (str === undefined) return String(value);
            return this._truncateText(str, max);
        } catch (_) {
            return this._truncateText(String(value), max);
        }
    }

    _debugPush(list, entry, max) {
        list.push(entry);
        if (list.length > max) list.splice(0, list.length - max);
    }

    _recordDebugEvent(eventName, payload, listeners = 0, suppressed = false) {
        try {
            const p = payload && typeof payload === 'object' ? payload : {};
            const summary = {};
            if (p.player && typeof p.player === 'object') summary.player = p.player.name || p.player.id || '';
            if (p.message !== undefined) summary.message = this._truncateText(p.message, 160);
            if (p.reasonCode !== undefined) summary.reasonCode = p.reasonCode;
            if (p.advancement !== undefined) summary.advancement = this._truncateText(p.advancement, 120);
            if (p.source !== undefined) summary.source = p.source;
            if (p.time !== undefined) summary.time = p.time;
            if (p.weather !== undefined) summary.weather = p.weather;
            if (p.status !== undefined) summary.status = this._safeStringify(p.status, 120);
            if (p.phase !== undefined) summary.phase = p.phase;
            if (p.group !== undefined) summary.group = p.group;
            this._debugPush(this.debug.events, {
                at: Date.now(),
                event: eventName,
                listeners,
                suppressed: !!suppressed,
                summary
            }, 200);
        } catch (_) {}
    }

    _recordDebugCommand(command, via, ok = true, error = null, output = null) {
        try {
            this._debugPush(this.debug.commands, {
                at: Date.now(),
                command: this._truncateText(command, 300),
                via,
                ok: ok !== false,
                error: error ? this._truncateText(error, 200) : null,
                output: output !== null && output !== undefined ? this._truncateText(output, 240) : null
            }, 250);
        } catch (_) {}
    }

    _recordDebugError(scrollId, event, err) {
        try {
            const message = err && err.message ? err.message : String(err);
            this._debugPush(this.debug.errors, {
                at: Date.now(),
                scrollId: scrollId || null,
                event: event || null,
                message: this._truncateText(message, 300)
            }, 150);
        } catch (_) {}
    }

    _nextDebugId(prefix) {
        this._debugSeq = (this._debugSeq || 0) + 1;
        return `${prefix}-${this._debugSeq}`;
    }

    _sizeOf(value) {
        try {
            if (value === undefined || value === null) return 0;
            if (Buffer.isBuffer(value)) return value.length;
            if (value instanceof ArrayBuffer) return value.byteLength;
            if (ArrayBuffer.isView(value)) return value.byteLength;
            if (typeof value === 'string') return Buffer.byteLength(value, 'utf8');
            if (typeof value === 'object') return Buffer.byteLength(JSON.stringify(value), 'utf8');
            return Buffer.byteLength(String(value), 'utf8');
        } catch (_) { return 0; }
    }

    _previewValue(value, max = 1200) {
        try {
            if (value === undefined || value === null) return null;
            if (Buffer.isBuffer(value)) return `<Buffer ${value.length} bytes>`;
            if (value instanceof ArrayBuffer) return `<ArrayBuffer ${value.byteLength} bytes>`;
            if (ArrayBuffer.isView(value)) return `<${value.constructor ? value.constructor.name : 'View'} ${value.byteLength} bytes>`;
            if (typeof value === 'string') return this._truncateText(value, max);
            if (typeof value !== 'object') return String(value);
            const json = JSON.stringify(value, (k, v) => {
                if (Buffer.isBuffer(v)) return `<Buffer ${v.length} bytes>`;
                if (typeof v === 'string' && v.length > 500) return v.slice(0, 500) + '…';
                return v;
            });
            return this._truncateText(json === undefined ? String(value) : json, max);
        } catch (_) { return this._truncateText(String(value), max); }
    }

    _redactHeaders(headers) {
        if (!headers || typeof headers !== 'object') return {};
        const out = {};
        const sensitive = new Set(['authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'x-api-key', 'x-auth-token', 'x-remote-debug-token']);
        for (const [k, v] of Object.entries(headers)) {
            const key = String(k);
            if (sensitive.has(key.toLowerCase())) { out[key] = '[REDACTED]'; continue; }
            if (Array.isArray(v)) out[key] = v.map(x => this._truncateText(String(x), 240)).join(', ');
            else if (v !== undefined && v !== null) out[key] = this._truncateText(String(v), 300);
        }
        return out;
    }

    _pushTimeline(entry) {
        try {
            const item = Object.assign({ at: Date.now(), ok: true }, entry || {});
            this._debugPush(this.debug.timeline, item, 400);
        } catch (_) {}
    }

    createTimerRecord(info = {}) {
        try {
            const id = this._nextDebugId('timer');
            const rec = {
                id,
                scrollId: info.scrollId || null,
                type: info.type || 'interval',
                name: info.name || '',
                intervalMs: info.intervalMs !== undefined ? info.intervalMs : null,
                delayMs: info.delayMs !== undefined ? info.delayMs : null,
                cron: info.cron || null,
                createdAt: Date.now(),
                nextRunAt: info.nextRunAt !== undefined ? info.nextRunAt : null,
                lastRunAt: null,
                lastDurationMs: null,
                runCount: 0,
                errorCount: 0,
                inFlight: false,
                active: true,
                completedAt: null,
                cancelledAt: null,
                cancelReason: null,
                lastError: null,
                stack: this._truncateText(info.stack || '', 1000)
            };
            this.debug.timers.set(id, rec);
            if (this.debug.timers.size > 160) {
                for (const [k, v] of this.debug.timers) {
                    if (v && !v.active) {
                        this.debug.timers.delete(k);
                        if (this.debug.timers.size <= 120) break;
                    }
                }
            }
            this._pushTimeline({
                scrollId: rec.scrollId, kind: 'timer', action: 'create', ok: true,
                summary: `${rec.type} ${rec.name || ''}`.trim(),
                detail: { timerId: id, type: rec.type, intervalMs: rec.intervalMs, delayMs: rec.delayMs, cron: rec.cron, nextRunAt: rec.nextRunAt }
            });
            return id;
        } catch (_) { return null; }
    }

    updateTimerRecord(id, patch = {}) {
        try {
            const rec = this.debug.timers.get(id);
            if (!rec || !patch || typeof patch !== 'object') return;
            Object.assign(rec, patch);
        } catch (_) {}
    }

    recordTimerRun(id, info = {}) {
        try {
            const rec = this.debug.timers.get(id);
            if (!rec) return;
            const now = Date.now();
            const ok = info.ok !== false;
            rec.runCount = (rec.runCount || 0) + 1;
            rec.lastRunAt = now;
            rec.lastDurationMs = Math.max(0, Number(info.durationMs) || 0);
            rec.inFlight = false;
            if (info.nextRunAt !== undefined) rec.nextRunAt = info.nextRunAt;
            if (!ok) {
                rec.errorCount = (rec.errorCount || 0) + 1;
                rec.lastError = this._truncateText(info.error || 'error', 300);
            }
            this._pushTimeline({
                scrollId: rec.scrollId, kind: 'timer', action: ok ? 'run' : 'error', ok,
                durationMs: rec.lastDurationMs,
                summary: `${rec.type} ${rec.name || rec.id}`.trim(),
                detail: { timerId: id, runCount: rec.runCount, error: ok ? undefined : rec.lastError, nextRunAt: rec.nextRunAt }
            });
        } catch (_) {}
    }

    finishTimer(id, info = {}) {
        try {
            const rec = this.debug.timers.get(id);
            if (!rec) return;
            const now = Date.now();
            if (rec.active) {
                rec.active = false;
                rec.nextRunAt = null;
                rec.completedAt = now;
                rec.cancelledAt = now;
                rec.cancelReason = info.reason || 'completed';
                this._pushTimeline({
                    scrollId: rec.scrollId, kind: 'timer', action: rec.cancelReason === 'completed' ? 'complete' : 'cancel', ok: true,
                    summary: `${rec.type} ${rec.name || rec.id}`.trim(),
                    detail: { timerId: id, reason: rec.cancelReason }
                });
            }
        } catch (_) {}
    }

    cancelTimer(id, reason = 'cancelled') {
        this.finishTimer(id, { reason });
    }

    cancelTimersForScroll(scrollId, reason = 'unloaded') {
        try {
            for (const rec of this.debug.timers.values()) {
                if (rec && rec.scrollId === scrollId && rec.active) {
                    this.finishTimer(rec.id, { reason });
                }
            }
        } catch (_) {}
    }

    beginNetwork(info = {}) {
        try {
            const id = this._nextDebugId('net');
            const url = String(info.url || '');
            let host = '';
            let pathname = '';
            try { const u = new URL(url); host = u.host; pathname = u.pathname; } catch (_) {}
            const entry = {
                id,
                at: Date.now(),
                scrollId: info.scrollId || null,
                kind: info.kind || 'http',
                method: String(info.method || 'GET').toUpperCase(),
                url,
                host,
                path: pathname,
                status: null,
                statusText: null,
                ok: null,
                pending: true,
                durationMs: null,
                finishedAt: null,
                requestBytes: this._sizeOf(info.data),
                responseBytes: null,
                requestHeaders: this._redactHeaders(info.headers),
                responseHeaders: null,
                requestPreview: this._previewValue(info.data),
                responsePreview: null,
                error: null,
                timeoutMs: info.timeoutMs !== undefined ? info.timeoutMs : null,
                filePath: info.filePath || null,
                stack: this._truncateText(info.stack || '', 1000)
            };
            this.debug.network.push(entry);
            if (this.debug.network.length > 150) {
                const idx = this.debug.network.findIndex(e => !e.pending);
                this.debug.network.splice(idx >= 0 ? idx : 0, 1);
            }
            this._pushTimeline({
                scrollId: entry.scrollId, kind: 'network', action: 'start', ok: true,
                summary: `${entry.method} ${entry.url}`,
                detail: { requestId: id, kind: entry.kind, method: entry.method, url: entry.url }
            });
            return id;
        } catch (_) { return null; }
    }

    finishNetwork(id, patch = {}) {
        try {
            if (!id) return null;
            const entry = this.debug.network.find(e => e.id === id);
            if (!entry) return null;
            const finishedAt = Date.now();
            entry.pending = false;
            entry.finishedAt = finishedAt;
            entry.durationMs = patch.durationMs !== undefined ? Math.max(0, Number(patch.durationMs) || 0) : Math.max(0, finishedAt - entry.at);
            if (patch.status !== undefined) entry.status = patch.status;
            if (patch.statusText !== undefined) entry.statusText = patch.statusText;
            entry.ok = patch.ok !== undefined ? !!patch.ok : !!(entry.status !== null && entry.status >= 200 && entry.status < 400);
            if (patch.headers) entry.responseHeaders = this._redactHeaders(patch.headers);
            if (patch.data !== undefined) {
                entry.responseBytes = this._sizeOf(patch.data);
                entry.responsePreview = this._previewValue(patch.data);
            }
            if (patch.error) {
                entry.error = this._truncateText(typeof patch.error === 'string' ? patch.error : (patch.error.message || String(patch.error)), 400);
            }
            if (patch.filePath) entry.filePath = patch.filePath;
            this._pushTimeline({
                scrollId: entry.scrollId, kind: 'network', action: entry.ok ? 'finish' : 'error', ok: entry.ok,
                durationMs: entry.durationMs,
                summary: `${entry.method} ${entry.status !== null ? entry.status : 'ERR'} ${entry.url}`,
                detail: { requestId: id, status: entry.status, bytes: entry.responseBytes, error: entry.error || undefined }
            });
            return entry;
        } catch (_) { return null; }
    }

    beginFile(info = {}) {
        try {
            const id = this._nextDebugId('file');
            const entry = {
                id,
                at: Date.now(),
                scrollId: info.scrollId || null,
                op: info.op || 'read',
                root: info.root || 'data',
                path: String(info.path || ''),
                pending: true,
                ok: null,
                durationMs: null,
                finishedAt: null,
                bytes: info.bytes !== undefined ? info.bytes : null,
                error: null,
                detail: info.detail || null,
                stack: this._truncateText(info.stack || '', 1000)
            };
            this.debug.files.push(entry);
            if (this.debug.files.length > 250) {
                const idx = this.debug.files.findIndex(e => !e.pending);
                this.debug.files.splice(idx >= 0 ? idx : 0, 1);
            }
            this._pushTimeline({
                scrollId: entry.scrollId, kind: 'file', action: 'start', ok: true,
                summary: `${entry.op} ${entry.root}:${entry.path}`,
                detail: { fileId: id, op: entry.op, root: entry.root, path: entry.path }
            });
            return id;
        } catch (_) { return null; }
    }

    finishFile(id, patch = {}) {
        try {
            if (!id) return null;
            const entry = this.debug.files.find(e => e.id === id);
            if (!entry) return null;
            entry.pending = false;
            entry.finishedAt = Date.now();
            entry.durationMs = patch.durationMs !== undefined ? Math.max(0, Number(patch.durationMs) || 0) : Math.max(0, entry.finishedAt - entry.at);
            entry.ok = patch.ok !== false;
            if (patch.path) entry.path = patch.path;
            if (patch.bytes !== undefined) entry.bytes = patch.bytes;
            if (patch.error) entry.error = this._truncateText(typeof patch.error === 'string' ? patch.error : (patch.error.message || String(patch.error)), 400);
            if (patch.detail !== undefined) entry.detail = patch.detail;
            this._pushTimeline({
                scrollId: entry.scrollId, kind: 'file', action: entry.ok ? 'finish' : 'error', ok: entry.ok,
                durationMs: entry.durationMs,
                summary: `${entry.op} ${entry.root}:${entry.path}`,
                detail: { fileId: id, bytes: entry.bytes, error: entry.error || undefined }
            });
            return entry;
        } catch (_) { return null; }
    }

    recordStorageOp(scrollId, area, action, key, size, error) {
        this._pushTimeline({
            scrollId: scrollId || null, kind: 'storage', action: action || 'set', ok: !error,
            summary: `${area || 'storage'}.${action || 'set'}${key ? ' ' + key : ''}`,
            detail: { area: area || 'storage', key: key || null, bytes: size !== undefined ? size : null, error: error ? this._truncateText(String(error), 240) : undefined }
        });
    }

    recordConsole(scrollId, level, message) {
        try {
            this._debugPush(this.debug.console, {
                at: Date.now(),
                scrollId: scrollId || null,
                level: level || 'info',
                message: this._truncateText(message == null ? '' : String(message), 1000)
            }, 250);
        } catch (_) {}
    }

    recordApi(scrollId, method, argsSummary, ok, resultSummary, error, ms) {
        try {
            const now = Date.now();
            this._debugPush(this.debug.apiCalls, {
                at: now,
                scrollId: scrollId || null,
                method,
                args: argsSummary,
                ok: ok !== false,
                result: this._truncateText(resultSummary == null ? '' : String(resultSummary), 160),
                error: error ? this._truncateText(String(error), 200) : null,
                ms: Number(ms) || 0
            }, 300);
            const key = scrollId || '_unknown';
            let map = this.debug.apiByScroll.get(key);
            if (!map) { map = new Map(); this.debug.apiByScroll.set(key, map); }
            let rec = map.get(method);
            if (!rec) { rec = { count: 0, errors: 0, totalMs: 0, lastAt: 0, lastError: null }; map.set(method, rec); }
            rec.count++;
            if (ok === false) { rec.errors++; rec.lastError = this._truncateText(String(error || 'error'), 160); }
            rec.totalMs += Number(ms) || 0;
            rec.lastAt = now;
        } catch (_) {}
    }

    recordHandlerResult(scrollId, eventName, ok, err, ms) {
        try {
            const key = scrollId || '_unknown';
            let stats = this.debug.listenerByScroll.get(key);
            if (!stats) { stats = { total: 0, errors: 0, events: new Map() }; this.debug.listenerByScroll.set(key, stats); }
            stats.total++;
            let ev = stats.events.get(eventName);
            if (!ev) { ev = { count: 0, errors: 0, lastAt: 0 }; stats.events.set(eventName, ev); }
            ev.count++;
            ev.lastAt = Date.now();
            if (ok === false) {
                stats.errors++;
                ev.errors++;
                this._recordDebugError(scrollId, eventName, err);
            }
        } catch (_) {}
    }

    getDebugSnapshot() {
        const deepPlain = (value) => {
            if (value instanceof Map) {
                const obj = {};
                for (const [k, v] of value) obj[k] = deepPlain(v);
                return obj;
            }
            if (Array.isArray(value)) return value.map(deepPlain);
            if (value && typeof value === 'object') {
                const obj = {};
                for (const [k, v] of Object.entries(value)) obj[k] = deepPlain(v);
                return obj;
            }
            return value;
        };
        const serializeStatsMap = (outerMap) => deepPlain(outerMap || new Map());
        const scrolls = {};
        const apiByScroll = serializeStatsMap(this.debug.apiByScroll);
        const listenerByScroll = serializeStatsMap(this.debug.listenerByScroll);
        for (const key of new Set([...Object.keys(apiByScroll), ...Object.keys(listenerByScroll)])) {
            scrolls[key] = {
                api: apiByScroll[key] || {},
                listeners: listenerByScroll[key] || { total: 0, errors: 0, events: {} }
            };
        }
        return {
            startedAt: this.debug.startedAt,
            events: this.debug.events.slice(),
            commands: this.debug.commands.slice(),
            errors: this.debug.errors.slice(),
            apiCalls: this.debug.apiCalls.slice(),
            timers: deepPlain(Array.from(this.debug.timers.values())),
            network: deepPlain(this.debug.network.slice()),
            files: deepPlain(this.debug.files.slice()),
            timeline: deepPlain(this.debug.timeline.slice()),
            console: deepPlain(this.debug.console.slice()),
            scrolls
        };
    }

    clearDebug() {
        this.debug.events.length = 0;
        this.debug.commands.length = 0;
        this.debug.errors.length = 0;
        this.debug.apiCalls.length = 0;
        this.debug.apiByScroll.clear();
        this.debug.listenerByScroll.clear();
        this.debug.network.length = 0;
        this.debug.files.length = 0;
        this.debug.timeline.length = 0;
        this.debug.console.length = 0;
        for (const [id, rec] of Array.from(this.debug.timers.entries())) {
            if (!rec || !rec.active) {
                this.debug.timers.delete(id);
            } else {
                rec.runCount = 0;
                rec.errorCount = 0;
                rec.lastRunAt = null;
                rec.lastDurationMs = null;
                rec.lastError = null;
            }
        }
    }

    getState() {
        const state = this.engine && this.engine.instancesState
            ? (this.engine.instancesState.get ? this.engine.instancesState.get(this.instanceId) : this.engine.instancesState[this.instanceId])
            : null;
        return state || null;
    }

    getMcVersion() {
        try {
            const state = this.getState();
            return this.engine.getMcVersion(this.instanceId, state) || null;
        } catch (_) { return null; }
    }

    getLoader() {
        const state = this.getState();
        const detected = state && (state.detectedVersion || state.versionInfo);
        const loader = detected && (detected.loader || detected.type);
        return loader ? String(loader) : 'unknown';
    }

    getCore() {
        const loader = this.getLoader().toLowerCase();
        if (loader.includes('paper')) return 'paper';
        if (loader.includes('purpur')) return 'purpur';
        if (loader.includes('spigot')) return 'spigot';
        if (loader.includes('fabric')) return 'fabric';
        if (loader.includes('neoforge')) return 'neoforge';
        if (loader.includes('forge')) return 'forge';
        if (loader.includes('velocity')) return 'velocity';
        if (loader === 'unknown') return 'unknown';
        return loader;
    }

    invalidateCapabilities() {
        this._capsCache = null;
        this._capsKey = '';
    }

    getCapabilities() {
        const version = this.getMcVersion();
        const loader = this.getLoader();
        const core = this.getCore();
        const smpCaps = (this.smpAdapter && this.smpAdapter.client && this.smpAdapter.client.connected) ? this.smpAdapter.capabilities : null;
        const smpSig = smpCaps ? `${smpCaps.size}:${this.smpAdapter.client && this.smpAdapter.client.connected ? 1 : 0}` : '0';
        const rconSig = this.rconClient && this.rconClient.connected ? '1' : '0';
        const samplerReady = !!(this.sampler && this.sampler.deployed && rconSig === '1');
        const extConnected = !!(this.smpAdapter && this.smpAdapter.client && this.smpAdapter.client.connected && this.extensionAdapter);
        const extCaps = extConnected ? this.extensionAdapter.capabilities : null;
        const extHasCommand = !!(extConnected && this.extensionAdapter.supportsCommand);
        const extSig = extConnected ? `${extCaps.size}:${extHasCommand ? 1 : 0}` : '0';
        const key = `${version || ''}|${loader}|${core}|${smpSig}|${rconSig}|${samplerReady ? 1 : 0}|${extSig}`;
        if (this._capsCache && this._capsKey === key) return this._capsCache;

        const staticCaps = computeCapabilities({ mcVersion: version, loader, core }).capabilities;
        const caps = new Set();
        const samplerCaps = samplerReady
            ? new Set(['players.position', 'world.time.get', 'players.health', 'players.game_mode.read', 'players.food', 'players.xp'])
            : null;
        const outputChannel = rconSig === '1' || extHasCommand;
        let readCaps = null;
        if (outputChannel) {
            readCaps = new Set(['scoreboard.read', 'world.time.get', 'players.count_item', 'world.entities.query']);
            let dataGetOk = true;
            if (version) {
                const cmp = compareVersions(version, '1.13');
                dataGetOk = cmp !== null && cmp >= 0;
            }
            if (dataGetOk) {
                for (const cap of ['players.position', 'players.health', 'players.game_mode.read', 'players.food', 'players.xp']) readCaps.add(cap);
                let terrainOk = true;
                if (version) {
                    const cmpTerrain = compareVersions(version, '1.19.4');
                    terrainOk = cmpTerrain !== null && cmpTerrain >= 0;
                }
                if (terrainOk) readCaps.add('world.terrain.findSurface');
            }
        }
        const extraCaps = [smpCaps, samplerCaps, readCaps, extCaps].filter(Boolean);
        for (const id of staticCaps) {
            if (FEATURE_CAPABILITIES.has(id) || PROVIDED_CAPABILITIES.has(id) || extraCaps.some(set => set.has(id))) caps.add(id);
        }
        for (const set of extraCaps) {
            for (const id of set) if (isCapabilityKnown(id)) caps.add(id);
        }
        this._capsCache = caps;
        this._capsKey = key;
        return caps;
    }

    hasCapability(id) {
        if (!isCapabilityKnown(id)) return false;
        return this.getCapabilities().has(id);
    }

    requireCapability(id) {
        if (!this.hasCapability(id)) {
            throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, `当前实例不支持能力: ${id}`, { capability: id });
        }
        return true;
    }

    /** 内部命令执行（卷轴无感知）：优先 RCON，失败回退引擎 stdin；返回是否支持/已发送 */
    _recordRecentScrollCommand(command) {
        try {
            if (this.engine && typeof this.engine.recordRecentScrollCommand === 'function') {
                this.engine.recordRecentScrollCommand(this.instanceId, command);
            }
        } catch (_) {}
    }

    async executeCommand(command) {
        const version = this.getMcVersion();
        const adapted = cmds.translate(command, version);
        this._recordRecentScrollCommand(adapted);
        if (this._extensionSupportsCommand()) {
            try {
                const res = await this.extensionAdapter.runCommand(adapted);
                if (res && res.ok) {
                    this._recordDebugCommand(adapted, 'extension', true, null, res.output);
                    return true;
                }
            } catch (_) { /* 回退 RCON / stdin */ }
        }
        const rconSafe = this.rconClient && this.rconClient.connected
            && Buffer.byteLength(adapted, 'utf8') <= RCON_MAX_COMMAND_BYTES;
        if (rconSafe) {
            try {
                const out = await this.rconClient.execute(adapted);
                this.lastRconError = null;
                this._recordDebugCommand(adapted, 'rcon', true, null, out);
                return true;
            } catch (err) {
                this.lastRconError = err && err.message ? err.message : String(err);
                // 超时不能回退 stdin：命令可能已被服务端执行，回退会造成重复执行
                if (err && err.code === ERROR_CODES.TIMEOUT) {
                    this._recordDebugCommand(adapted, 'rcon', false, this.lastRconError);
                    throw err;
                }
                // 已写入 RCON 后连接断开：服务端多半已执行，不能再回退 stdin 造成重复执行
                if (err && err.requestSent) {
                    this._recordDebugCommand(adapted, 'rcon', true, '连接在发送后中断，未重试');
                    return true;
                }
                this._recordDebugCommand(adapted, 'rcon', false, this.lastRconError);
                // 其它连接类错误回退 stdin 通道
            }
        }
        if (!this.engine || typeof this.engine.sendCommand !== 'function') {
            this._recordDebugCommand(adapted, 'none', false, 'server_not_ready');
            return false;
        }
        const ok = this.engine.sendCommand(this.instanceId, command);
        this._recordDebugCommand(adapted, 'stdin', ok, ok ? null : 'stdin_or_rate_limited');
        return ok;
    }

    /**
     * 需要读取命令回包的内部查询（仅 RCON 通道；输出直接关联请求 ID，不解析控制台日志）
     */
    async executeCommandWithOutput(command, options = {}) {
        const version = this.getMcVersion();
        const adapted = cmds.translate(command, version);
        this._recordRecentScrollCommand(adapted);
        // 第四层：扩展命令通道优先（结构化输出，直读 JVM）
        if (this._extensionSupportsCommand()) {
            try {
                const res = await this.extensionAdapter.runCommand(adapted);
                if (res && res.ok) {
                    const out = String(res.output == null ? '' : res.output);
                    this._recordDebugCommand(adapted, 'extension', true, null, out);
                    return { ok: true, output: out };
                }
            } catch (_) { /* 回退 RCON */ }
        }
        if (!this.rconClient || !this.rconClient.connected) {
            this._recordDebugCommand(adapted, 'none', false, 'no_output_channel');
            throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '该查询需要 RCON 或扩展命令通道才能读取命令回包', { capability: options.capability || 'scoreboard.read' });
        }
        if (Buffer.byteLength(adapted, 'utf8') > RCON_MAX_COMMAND_BYTES) {
            this._recordDebugCommand(adapted, 'none', false, 'command_too_large_for_rcon');
            throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, `查询命令超过 RCON ${RCON_MAX_COMMAND_BYTES} 字节上限`, { capability: options.capability });
        }
        try {
            const output = await this.rconClient.execute(adapted, { timeoutMs: options.timeoutMs });
            this.lastRconError = null;
            const out = String(output == null ? '' : output);
            this._recordDebugCommand(adapted, 'rcon', true, null, out);
            return { ok: true, output: out };
        } catch (err) {
            this.lastRconError = err && err.message ? err.message : String(err);
            this._recordDebugCommand(adapted, 'rcon', false, this.lastRconError);
            throw createBridgeError(err && err.code ? err.code : ERROR_CODES.TIMEOUT, err && err.message ? err.message : 'RCON 命令执行失败', { capability: options.capability });
        }
    }

    async _isSafeSurface(pos, dimension) {
        const bx = Math.floor(Number(pos.x));
        const by = Math.floor(Number(pos.y));
        const bz = Math.floor(Number(pos.z));
        if (![bx, by, bz].every(Number.isFinite)) return false;
        const checks = [
            `if block ${bx} ${by} ${bz} #minecraft:air`,
            `if block ${bx} ${by + 1} ${bz} #minecraft:air`,
            `unless block ${bx} ${by - 1} ${bz} #minecraft:replaceable`,
            `unless block ${bx} ${by - 1} ${bz} #minecraft:leaves`,
            `unless block ${bx} ${by - 1} ${bz} minecraft:lava`,
            `unless block ${bx} ${by - 1} ${bz} minecraft:water`,
            `unless block ${bx} ${by - 1} ${bz} minecraft:cactus`,
            `unless block ${bx} ${by - 1} ${bz} minecraft:magma_block`,
            `unless block ${bx} ${by - 1} ${bz} minecraft:powder_snow`,
            `unless block ${bx} ${by} ${bz} minecraft:fire`,
            `unless block ${bx} ${by} ${bz} minecraft:soul_fire`,
            `unless block ${bx} ${by - 1} ${bz} minecraft:sweet_berry_bush`
        ];
        const cmd = cmds.withDimensionCommand(dimension, `execute ${checks.join(' ')}`);
        try {
            const res = await this.executeCommandWithOutput(cmd, { capability: 'world.terrain.findSurface', timeoutMs: 2500 });
            return /Test passed/i.test(String(res.output || ''));
        } catch (_) {
            return false;
        }
    }

    async findSurface(center, options = {}) {
        const cx = Number(center && center.x);
        const cz = Number(center && center.z);
        if (!Number.isFinite(cx) || !Number.isFinite(cz)) throw new Error('findSurface 中心坐标必须是数字');
        const opts = options && typeof options === 'object' ? options : {};
        const minDistance = Number.isFinite(Number(opts.minDistance)) ? Math.max(0, Number(opts.minDistance)) : 8;
        const maxDistance = Number.isFinite(Number(opts.maxDistance)) ? Number(opts.maxDistance) : 24;
        if (!(maxDistance > minDistance)) throw new Error('findSurface maxDistance 必须大于 minDistance');
        let maxHeight = Number.isFinite(Number(opts.maxHeight)) ? Number(opts.maxHeight) : 320;
        if (maxHeight < -64 || maxHeight > 320) throw new Error('findSurface maxHeight 超出范围');
        const dimension = opts.dimension || null;
        // 各维度可放置实体的高度上限不同：末地 0..255、下界 0..127、主世界 -64..319。
        // 标记实体生成在 maxHeight 处，超出维度上限会被服务端立刻清除，导致 spreadplayers 找不到实体。
        const dimKey = String(dimension || '').toLowerCase();
        if (dimKey.includes('the_end') || dimKey.endsWith(':end')) maxHeight = Math.min(maxHeight, 254);
        else if (dimKey.includes('the_nether') || dimKey.includes('nether')) maxHeight = Math.min(maxHeight, 126);
        const requireSafe = opts.requireSafe === true;
        const maxAttempts = requireSafe ? Math.max(1, Math.min(8, Math.floor(Number(opts.attempts) || 4))) : 1;
        const version = this.getMcVersion();
        const tag = `4ysurf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        const selector = `@e[tag=${tag},limit=1]`;
        const wrap = (cmd) => cmds.withDimensionCommand(dimension, cmd);
        let summoned = false;
        try {
            const summon = cmds.summonEntityCommand('minecraft:marker', { x: cx, y: maxHeight, z: cz }, {
                tags: [tag], persistent: false, noGravity: true
            }, version);
            const ok = await this.executeCommand(wrap(summon));
            if (!ok) return null;
            summoned = true;
            const spread = cmds.spreadPlayersCommand({ x: cx, z: cz }, minDistance, maxDistance, maxHeight, selector);
            for (let attempt = 0; attempt < maxAttempts; attempt++) {
                const spreadOk = await this.executeCommand(wrap(spread));
                if (!spreadOk) return null;
                const res = await this.executeCommandWithOutput(wrap(cmds.entityDataGetCommand(selector, 'Pos')), {
                    capability: 'world.terrain.findSurface', timeoutMs: 2500
                });
                const out = String(res.output || '');
                if (this._isDataGetFailure(out)) continue;
                const bracket = out.match(/\[([^\]]+)\]/);
                if (!bracket) continue;
                const nums = bracket[1].match(/-?\d+(?:\.\d+)?/g);
                if (!nums || nums.length < 3) continue;
                const x = Number(nums[0]), y = Number(nums[1]), z = Number(nums[2]);
                if (![x, y, z].every(Number.isFinite)) continue;
                const cand = {
                    x: Math.round(x * 1000) / 1000,
                    y: Math.round(y * 1000) / 1000,
                    z: Math.round(z * 1000) / 1000
                };
                if (requireSafe) {
                    const safe = await this._isSafeSurface(cand, dimension);
                    if (!safe) continue;
                }
                return cand;
            }
            return null;
        } finally {
            if (summoned) {
                try { await this.executeCommand(wrap(cmds.entityKillCommand(selector))); } catch (_) {}
            }
        }
    }

    async spawnEntity(type, pos, options = {}) {
        const version = this.getMcVersion();
        const opts = options && typeof options === 'object' ? options : {};
        const dimension = opts.dimension || null;
        const summon = cmds.summonEntityCommand(type, pos, opts, version);
        const ok = await this.executeCommand(cmds.withDimensionCommand(dimension, summon));
        if (!ok) return false;
        const tags = Array.isArray(opts.tags) ? opts.tags : (opts.tag ? [opts.tag] : []);
        const tag = tags[0];
        if (tag) {
            const selector = `@e[tag=${tag},limit=1]`;
            const attributes = [
                ['max_health', opts.maxHealth],
                ['attack_damage', opts.attackDamage],
                ['armor', opts.armor],
                ['movement_speed', opts.movementSpeed],
                ['knockback_resistance', opts.knockbackResistance],
                ['follow_range', opts.followRange]
            ];
            let maxHealth = null;
            for (const [attr, raw] of attributes) {
                if (raw === undefined || raw === null) continue;
                const n = Number(raw);
                if (!Number.isFinite(n)) continue;
                if (attr === 'max_health') maxHealth = n;
                try {
                    await this.executeCommand(cmds.withDimensionCommand(dimension, cmds.entityAttributeCommand(selector, attr, n, version)));
                } catch (_) {}
            }
            const health = Number(opts.health);
            const targetHealth = Number.isFinite(health) && health > 0 ? health : (maxHealth !== null ? maxHealth : null);
            if (targetHealth !== null || opts.clearDrops === true) {
                const nbt = [];
                if (targetHealth !== null) nbt.push(`Health:${targetHealth}f`);
                if (opts.clearDrops === true) {
                    // 世界 Boss 关闭原版掉落，避免每日刷下界合金装备/经验球破坏经济
                    nbt.push('DeathLootTable:"minecraft:empty"', 'HandDropChances:[0.0f,0.0f]', 'ArmorDropChances:[0.0f,0.0f,0.0f,0.0f]');
                }
                try {
                    await this.executeCommand(cmds.withDimensionCommand(dimension, cmds.entityDataMergeCommand(selector, `{${nbt.join(',')}}`)));
                } catch (_) {}
            }
            if (Array.isArray(opts.equipment)) {
                for (const eq of opts.equipment) {
                    if (!eq || !eq.slot || !eq.item) continue;
                    try {
                        await this.executeCommand(cmds.withDimensionCommand(dimension, cmds.itemReplaceEntityCommand(selector, eq.slot, eq.item)));
                    } catch (_) {}
                }
            }
            if (Array.isArray(opts.effects)) {
                for (const eff of opts.effects) {
                    if (!eff || !eff.id) continue;
                    try {
                        const cmd = cmds.effectCommand(selector, eff.id, {
                            seconds: eff.seconds,
                            amplifier: eff.amplifier,
                            hideParticles: eff.hideParticles
                        }, version);
                        await this.executeCommand(cmds.withDimensionCommand(dimension, cmd));
                    } catch (_) {}
                }
            }
        }
        return true;
    }

    async effectEntity(selector, effectId, options = {}) {
        const opts = options && typeof options === 'object' ? options : {};
        const dimension = opts.dimension || null;
        const version = this.getMcVersion();
        const cmd = cmds.effectCommand(selector, effectId, opts, version);
        return await this.executeCommand(cmds.withDimensionCommand(dimension, cmd));
    }

    async mountEntity(rider, vehicle, options = {}) {
        const dimension = options && options.dimension ? options.dimension : null;
        const cmd = cmds.withDimensionCommand(dimension, cmds.rideMountCommand(rider, vehicle));
        return await this.executeCommand(cmd);
    }

    async queryEntity(selector, options = {}) {
        const opts = options && typeof options === 'object' ? options : {};
        const dimension = opts.dimension ? opts.dimension : null;
        const includePos = opts.includePos === true;
        const base = () => (includePos ? { exists: false, count: 0, health: null, pos: null } : { exists: false, count: 0, health: null });
        const existsCmd = cmds.withDimensionCommand(dimension, cmds.entityExistsCommand(selector));
        let existsOutput;
        try {
            const res = await this.executeCommandWithOutput(existsCmd, { capability: 'world.entities.query', timeoutMs: 2000 });
            existsOutput = String(res.output || '');
        } catch (err) {
            throw err;
        }
        const passed = /Test passed/i.test(existsOutput);
        if (!passed) return base();
        let count = 1;
        const cm = existsOutput.match(/Count:\s*(\d+)/i);
        if (cm) count = Math.max(0, parseInt(cm[1], 10) || 0);
        let health = null;
        try {
            const hpCmd = cmds.withDimensionCommand(dimension, cmds.entityDataGetCommand(selector, 'Health'));
            const res = await this.executeCommandWithOutput(hpCmd, { capability: 'world.entities.query', timeoutMs: 2000 });
            const out = String(res.output || '');
            if (!this._isDataGetFailure(out)) {
                const matches = out.replace(/\[[^\]]*\]/g, ' ').match(/-?\d+(?:\.\d+)?/g);
                if (matches && matches.length) {
                    const n = Number(matches[matches.length - 1]);
                    if (Number.isFinite(n)) health = n;
                }
            }
        } catch (_) {}
        if (!includePos) return { exists: true, count, health };
        let pos = null;
        try {
            const posCmd = cmds.withDimensionCommand(dimension, cmds.entityDataGetCommand(selector, 'Pos'));
            const res = await this.executeCommandWithOutput(posCmd, { capability: 'world.entities.query', timeoutMs: 2000 });
            const out = String(res.output || '');
            if (!this._isDataGetFailure(out)) {
                const bracket = out.match(/\[([^\]]+)\]/);
                if (bracket) {
                    const nums = bracket[1].match(/-?\d+(?:\.\d+)?/g);
                    if (nums && nums.length >= 3) {
                        const x = Number(nums[0]), y = Number(nums[1]), z = Number(nums[2]);
                        if ([x, y, z].every(Number.isFinite)) pos = { x, y, z };
                    }
                }
            }
        } catch (_) {}
        return { exists: true, count, health, pos };
    }

    async removeEntities(selector, options = {}) {
        const dimension = options && options.dimension ? options.dimension : null;
        const cmd = cmds.withDimensionCommand(dimension, cmds.entityKillCommand(selector));
        const hasOutput = this._canOutputQuery();
        if (hasOutput) {
            try {
                await this.executeCommandWithOutput(cmd, { capability: 'world.entities.remove', timeoutMs: 2000 });
                return true;
            } catch (_) { /* fallback normal command */ }
        }
        return this.executeCommand(cmd);
    }

    async forceLoadChunk(pos, options = {}) {
        const x = Math.floor(Number(pos && pos.x));
        const z = Math.floor(Number(pos && pos.z));
        if (!Number.isFinite(x) || !Number.isFinite(z)) throw new Error('forceLoad 坐标必须是数字');
        const dimension = options && options.dimension ? options.dimension : null;
        return await this.executeCommand(cmds.withDimensionCommand(dimension, `forceload add ${x} ${z}`));
    }

    async releaseChunk(pos, options = {}) {
        const x = Math.floor(Number(pos && pos.x));
        const z = Math.floor(Number(pos && pos.z));
        if (!Number.isFinite(x) || !Number.isFinite(z)) throw new Error('release 坐标必须是数字');
        const dimension = options && options.dimension ? options.dimension : null;
        return await this.executeCommand(cmds.withDimensionCommand(dimension, `forceload remove ${x} ${z}`));
    }

    async isChunkForceLoaded(pos, options = {}) {
        const x = Math.floor(Number(pos && pos.x));
        const z = Math.floor(Number(pos && pos.z));
        if (!Number.isFinite(x) || !Number.isFinite(z)) throw new Error('isChunkForceLoaded 坐标必须是数字');
        const dimension = options && options.dimension ? options.dimension : null;
        const cmd = cmds.withDimensionCommand(dimension, cmds.forceloadQueryCommand(x, z));
        try {
            const res = await this.executeCommandWithOutput(cmd, { capability: 'world.chunks.forceload', timeoutMs: 2500 });
            const out = String(res.output || '');
            if (/not marked|未标记|未.*强制加载/i.test(out)) return false;
            if (/is marked|marked for force|已标记|已被强制加载|marked for force loading/i.test(out)) return true;
            return null;
        } catch (_) {
            return null;
        }
    }

    async bossbarShow(id, title, options = {}) {
        const opts = options && typeof options === 'object' ? options : {};
        const version = this.getMcVersion();
        let ok = true;
        try {
            await this.executeCommand(cmds.bossbarAddCommand(id, title, version));
            await this.executeCommand(cmds.bossbarSetCommand(id, 'color', opts.color || 'red'));
            if (opts.style) await this.executeCommand(cmds.bossbarSetCommand(id, 'style', opts.style));
            const max = Number(opts.max);
            if (Number.isFinite(max) && max > 0) await this.executeCommand(cmds.bossbarSetCommand(id, 'max', max));
            if (opts.value !== undefined) {
                const val = Number(opts.value);
                if (Number.isFinite(val)) await this.executeCommand(cmds.bossbarSetCommand(id, 'value', val));
            }
            const players = opts.players !== undefined ? opts.players : '@a';
            if (players) await this.executeCommand(cmds.bossbarSetCommand(id, 'players', players));
            await this.executeCommand(cmds.bossbarSetCommand(id, 'visible', opts.visible !== false));
            return ok;
        } catch (_) { return false; }
    }

    async bossbarUpdate(id, options = {}) {
        const opts = options && typeof options === 'object' ? options : {};
        try {
            if (opts.color) await this.executeCommand(cmds.bossbarSetCommand(id, 'color', opts.color));
            if (opts.style) await this.executeCommand(cmds.bossbarSetCommand(id, 'style', opts.style));
            if (opts.max !== undefined) {
                const max = Number(opts.max);
                if (Number.isFinite(max) && max > 0) await this.executeCommand(cmds.bossbarSetCommand(id, 'max', max));
            }
            if (opts.value !== undefined) {
                const val = Number(opts.value);
                if (Number.isFinite(val)) await this.executeCommand(cmds.bossbarSetCommand(id, 'value', val));
            }
            return true;
        } catch (_) { return false; }
    }

    async bossbarClear(id) {
        try {
            await this.executeCommand(cmds.bossbarRemoveCommand(id));
            return true;
        } catch (_) { return false; }
    }

    attachRconClient(client) {
        this.rconClient = client || null;
        this.invalidateCapabilities();
    }

    attachSmpAdapter(adapter) {
        this.smpAdapter = adapter || null;
        if (adapter && typeof adapter.bindNotifications === 'function') adapter.bindNotifications();
        this.invalidateCapabilities();
    }

    attachSampler(sampler) {
        this.sampler = sampler || null;
        this.invalidateCapabilities();
    }

    attachExtensionAdapter(adapter) {
        this.extensionAdapter = adapter || null;
        if (adapter && typeof adapter.bindNotifications === 'function') adapter.bindNotifications();
        this._extensionPlayersCache = null;
        this.invalidateCapabilities();
    }

    close() {
        try { if (this.smpAdapter && this.smpAdapter.client) this.smpAdapter.client.close(); } catch (_) {}
        try { if (this.rconClient) this.rconClient.close(); } catch (_) {}
        this.smpAdapter = null;
        this.extensionAdapter = null;
        this.rconClient = null;
        this.sampler = null;
        this._extensionPlayersCache = null;
        this.invalidateCapabilities();
    }

    _extensionSupportsCommand() {
        return !!(this.extensionAdapter && this.extensionAdapter.supportsCommand
            && this.smpAdapter && this.smpAdapter.client && this.smpAdapter.client.connected);
    }

    _canOutputQuery() {
        return this._extensionSupportsCommand() || !!(this.rconClient && this.rconClient.connected);
    }

    hasSmp() {
        return !!(this.smpAdapter && this.smpAdapter.client && this.smpAdapter.client.connected);
    }

    _syncOnlinePlayerNames(list) {
        try {
            const names = list.map(p => p && p.name).filter(Boolean);
            const state = this.getState();
            if (!state || !state.onlinePlayers) return;
            const current = Array.from(state.onlinePlayers);
            if (current.length !== names.length || current.some((n, i) => n !== names[i])) {
                state.onlinePlayers.clear();
                for (const n of names) state.onlinePlayers.add(n);
            }
        } catch (_) {}
    }

    async listPlayers() {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('players.list')) {
            try {
                const list = await this.smpAdapter.listPlayers();
                // 同步内部在线表，供其它只读能力与面板统计使用
                this._syncOnlinePlayerNames(list);
                return list;
            } catch (_) { /* 降级到本地在线表 */ }
        }
        // 第二/四层：list 查询回包解析（500ms 缓存避免轮询脚本频繁打查询通道）
        if (this._canOutputQuery()) {
            try {
                const now = Date.now();
                if (this._rconListCache && now - this._rconListCache.at < 500) {
                    const cachedList = this._rconListCache.value;
                    this._syncOnlinePlayerNames(cachedList);
                    return cachedList.map(p => ({ ...p }));
                }
                const res = await this.executeCommandWithOutput('list', { capability: 'players.list', timeoutMs: 2000 });
                const parsed = parseListOutput(res.output);
                if (parsed) {
                    const list = parsed.map(name => this.playerObject(name));
                    this._syncOnlinePlayerNames(list);
                    this._rconListCache = { at: now, value: list };
                    return list.map(p => ({ ...p }));
                }
            } catch (_) {}
        }
        return this.onlinePlayers();
    }

    async kickPlayer(player, message) {
        const name = typeof player === 'string' ? player : (player && player.name);
        if (message !== undefined && message !== null && /[\r\n\0]/.test(String(message))) {
            throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, '踢出原因不能包含换行或控制字符');
        }
        if (this.hasSmp() && this.smpAdapter.capabilities.has('players.kick')) {
            try {
                await this.smpAdapter.kick(player, message);
                return true;
            } catch (_) { /* fallback command */ }
        }
        return this.executeCommand(cmds.kickCommand(name, message));
    }

    _smpReceivingPlayers(target) {
        if (target === undefined || target === null) return { supported: true, players: undefined };
        if (typeof target === 'string') {
            const t = target.trim();
            if (!t) return { supported: false };
            if (/^@a$/i.test(t)) return { supported: true, players: undefined }; // 所有玩家
            if (/^@[prs]$/i.test(t)) return { supported: false }; // 其他选择器交给命令通道
            return { supported: true, players: [cmds.targetToString(t)] };
        }
        if (typeof target === 'object') {
            const spec = {};
            if (target.id) spec.id = target.id;
            if (target.name) spec.name = target.name;
            if (!spec.id && !spec.name) return { supported: false };
            return { supported: true, players: [spec] };
        }
        return { supported: false };
    }

    async sendMessage(target, content, options = {}) {
        const overlay = !!options.overlay;
        const capId = overlay ? 'messages.actionbar' : 'messages.send';
        if (this.hasSmp() && this.smpAdapter.capabilities.has(capId) && isPlainContent(content)) {
            const recv = this._smpReceivingPlayers(target);
            if (recv.supported) {
                try {
                    let receivingPlayers = recv.players;
                    if (Array.isArray(receivingPlayers)) {
                        receivingPlayers = receivingPlayers.map(p => (typeof p === 'string' ? this._playerSpecForSmp(p) : p));
                    }
                    await this.smpAdapter.systemMessage(content, { overlay, receivingPlayers });
                    return true;
                } catch (_) { /* 降级到命令 */ }
            }
        }
        try {
            const t = cmds.targetToString(target);
            if (overlay) {
                return await this.executeCommand(cmds.sayTargetMessageCommand('actionbar', t, content, this.getMcVersion()));
            }
            return await this.executeCommand(cmds.sayTargetMessageCommand('tellraw', t, content, this.getMcVersion()));
        } catch (err) {
            if (err && err.name === 'BridgeError') throw err;
            throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, err && err.message ? err.message : String(err));
        }
    }

    _playerSpecForSmp(player) {
        if (player && typeof player === 'object') {
            const spec = {};
            if (player.id) spec.id = player.id;
            if (player.name) spec.name = player.name;
            return spec;
        }
        const s = String(player || '').trim();
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return { id: s };
        return { name: s };
    }

    async getServerStatus() {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.status')) {
            try {
                const res = await this.smpAdapter.status();
                if (res && typeof res === 'object') {
                    const players = Array.isArray(res.players) ? res.players : [];
                    const ver = res.version && typeof res.version === 'object' ? res.version : {};
                    return {
                        started: !!res.started,
                        version: {
                            name: ver.name !== undefined ? ver.name : this.getMcVersion(),
                            protocol: ver.protocol !== undefined ? ver.protocol : null
                        },
                        onlineCount: players.length
                    };
                }
            } catch (_) {}
        }
        const state = this.getState();
        return {
            started: !!(state && state.process && !state.process.killed && state.status === 'running'),
            version: { name: this.getMcVersion(), protocol: null },
            onlineCount: this.getOnlineNames().length
        };
    }

    async saveServer(flush = true) {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.save')) {
            try {
                await this.smpAdapter.save(flush !== false);
                return true;
            } catch (_) {}
        }
        return this.executeCommand(cmds.saveCommand(flush !== false));
    }

    async stopServer() {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.stop')) {
            try {
                await this.smpAdapter.stop();
                return true;
            } catch (_) {}
        }
        return this.executeCommand(cmds.stopCommand());
    }

    async getGamerules() {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('world.gamerules.get')) {
            try { return await this.smpAdapter.gamerules(); } catch (err) {
                throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, err && err.message ? err.message : '无法读取 gamerules', { capability: 'world.gamerules.get' });
            }
        }
        throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '当前实例暂无可用的 gamerule 数据源', { capability: 'world.gamerules.get' });
    }

    async getWeather() {
        if (this.extensionAdapter && this.extensionAdapter.weatherMethod
            && this.smpAdapter && this.smpAdapter.client && this.smpAdapter.client.connected) {
            return this.extensionAdapter.getWeather();
        }
        throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '当前实例暂无可用的天气数据源', { capability: 'world.weather.get' });
    }

    async getWorldTime() {
        if (this.extensionAdapter && this.extensionAdapter.worldTimeMethod
            && this.smpAdapter && this.smpAdapter.client && this.smpAdapter.client.connected) {
            try { return await this.extensionAdapter.getWorldTime(); } catch (_) { /* 回退采样器/查询 */ }
        }
        if (this.sampler && this.sampler.deployed) {
            try { return await this.sampler.readTime(); } catch (_) { /* 回退 time query */ }
        }
        if (this._canOutputQuery()) {
            const now = Date.now();
            if (this._rconTimeCache && now - this._rconTimeCache.at < 500) return this._rconTimeCache.value;
            const res = await this.executeCommandWithOutput('time query daytime', { capability: 'world.time.get', timeoutMs: 2000 });
            const clean = String(res.output || '').replace(/\[[^\]]*\]/g, ' ');
            const matches = clean.match(/-?\d+/g);
            if (matches && matches.length) {
                const raw = Number(matches[matches.length - 1]);
                const value = ((raw % 24000) + 24000) % 24000;
                this._rconTimeCache = { at: now, value };
                return value;
            }
            throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '无法解析 RCON time query 回包', { capability: 'world.time.get' });
        }
        throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '当前实例暂无可用的世界时间数据源', { capability: 'world.time.get' });
    }

    async getPlayerState(player) {
        // 第四层：扩展批量玩家状态（JVM 内存态最准确）
        if (this.extensionAdapter && this.extensionAdapter.playersStateMethod
            && this.smpAdapter && this.smpAdapter.client && this.smpAdapter.client.connected) {
            try {
                const name = typeof player === 'string' ? player.trim() : (player && player.name ? String(player.name).trim() : '');
                if (name) {
                    const now = Date.now();
                    if (!this._extensionPlayersCache || now - this._extensionPlayersCache.at > 500) {
                        const list = await this.extensionAdapter.getPlayersState();
                        const map = new Map();
                        for (const item of list) {
                            if (item && item.name) map.set(String(item.name).toLowerCase(), item);
                        }
                        this._extensionPlayersCache = { at: now, map };
                    }
                    const hit = this._extensionPlayersCache.map.get(name.toLowerCase());
                    if (hit) return {
                        pos: hit.pos,
                        dimension: hit.dimension,
                        health: hit.health,
                        gameMode: hit.gameMode,
                        food: hit.food,
                        level: hit.level
                    };
                }
            } catch (_) { /* 回退采样器/RCON */ }
        }
        let sampled = null;
        if (this.sampler && this.sampler.deployed) {
            try {
                const st = await this.sampler.readPlayerState(player);
                if (st && st.pos) sampled = st;
                // 采样器尚无该玩家数据（刚进服/采样周期未到）→ RCON 即时查询兜底
            } catch (_) { /* 回退 RCON */ }
        }
        if (this._canOutputQuery()) {
            const needsRcon = !sampled
                || sampled.dimension === null
                || sampled.health === null
                || sampled.gameMode === null
                || sampled.food === null
                || sampled.level === null;
            if (!needsRcon) return sampled;
            try {
                const rconState = await this._readPlayerStateRcon(player);
                if (!sampled) return rconState;
                return {
                    pos: sampled.pos || rconState.pos,
                    dimension: sampled.dimension !== null ? sampled.dimension : rconState.dimension,
                    health: sampled.health !== null ? sampled.health : rconState.health,
                    gameMode: sampled.gameMode !== null ? sampled.gameMode : rconState.gameMode,
                    food: sampled.food !== null ? sampled.food : rconState.food,
                    level: sampled.level !== null ? sampled.level : rconState.level
                };
            } catch (_) {
                if (sampled) return sampled;
            }
        }
        if (sampled) return sampled;
        throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '当前实例暂无可用的玩家状态数据源', { capability: 'players.position' });
    }

    _isDataGetFailure(output) {
        return /No entity|Found no|No data|cannot be found|Can't get|could not be found|无法找到|找不到|未找到|没有找到|实体不存在/i.test(String(output || ''));
    }

    async _rconDataGet(playerName, dataPath, capability = 'players.position') {
        try {
            const res = await this.executeCommandWithOutput(`data get entity ${playerName} ${dataPath}`, { capability, timeoutMs: 2000 });
            const out = String(res.output || '');
            if (this._isDataGetFailure(out)) return '';
            return out;
        } catch (_) { return ''; }
    }

    async _readPlayerStateRcon(player) {
        const name = typeof player === 'string' ? player.trim() : (player && player.name ? String(player.name).trim() : '');
        if (!name) throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, '缺少玩家名');
        const key = name.toLowerCase();
        const now = Date.now();
        if (!this._rconPlayerCache) this._rconPlayerCache = new Map();
        const cached = this._rconPlayerCache.get(key);
        if (cached && now - cached.at < 750) return { ...cached.value, pos: cached.value.pos ? { ...cached.value.pos } : null };

        const [posOut, dimOut, healthOut, gmOut, foodOut, xpOut] = await Promise.all([
            this._rconDataGet(name, 'Pos'),
            this._rconDataGet(name, 'Dimension'),
            this._rconDataGet(name, 'Health', 'players.health'),
            this._rconDataGet(name, 'playerGameType', 'players.game_mode.read'),
            this._rconDataGet(name, 'foodLevel', 'players.food'),
            this._rconDataGet(name, 'XpLevel', 'players.xp')
        ]);
        const parseNum = (out, float = false) => {
            const clean = String(out || '').replace(/\[[^\]]*\]/g, ' ');
            const m = clean.match(/-?\d+(?:\.\d+)?/g);
            if (!m || !m.length) return null;
            const n = Number(m[m.length - 1].replace(/[dDfF]$/, ''));
            if (!Number.isFinite(n)) return null;
            return float ? n : Math.round(n);
        };
        let pos = null;
        {
            const clean = String(posOut || '').replace(/^.*?(?:data:|数据[:：])\s*/i, '');
            const nums = clean.match(/-?\d+(?:\.\d+)?(?:[dDfF](?![A-Za-z]))?/g);
            if (nums && nums.length >= 3) {
                const vals = nums.slice(0, 3).map(x => Number(String(x).replace(/[dDfF]$/, '')));
                if (vals.every(Number.isFinite)) pos = { x: vals[0], y: vals[1], z: vals[2] };
            }
        }
        let dimension = null;
        {
            let dim = null;
            const m = String(dimOut || '').match(/(?:minecraft:)?([a-z0-9_.-]+:[a-z0-9_./-]+)/i);
            dim = m ? m[1].replace(/^minecraft:/i, '').toLowerCase() : null;
            if (!dim && /overworld|主世界/i.test(dimOut)) dim = 'overworld';
            if (!dim && /the_nether|下界/i.test(dimOut)) dim = 'the_nether';
            if (!dim && /the_end|末地/i.test(dimOut)) dim = 'the_end';
            dimension = dim;
        }
        const health = parseNum(healthOut, true);
        const gmv = parseNum(gmOut, false);
        const GAMEMODE_BY_ID = { 0: 'survival', 1: 'creative', 2: 'adventure', 3: 'spectator' };
        const value = {
            pos,
            dimension,
            health,
            gameMode: gmv !== null && GAMEMODE_BY_ID[gmv] ? GAMEMODE_BY_ID[gmv] : null,
            food: parseNum(foodOut, false),
            level: parseNum(xpOut, false)
        };
        this._rconPlayerCache.set(key, { at: now, value });
        return { ...value, pos: value.pos ? { ...value.pos } : null };
    }

    async setGamerule(key, value) {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('world.gamerules.set')) {
            try {
                await this.smpAdapter.updateGamerule(key, value);
                return true;
            } catch (_) { /* 降级命令 */ }
        }
        return this.executeCommand(cmds.gameruleSetCommand(key, value));
    }

    _requireSmpCapability(capId) {
        if (!this.hasSmp() || !this.smpAdapter.capabilities.has(capId)) {
            throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, `当前实例不支持能力: ${capId}`, { capability: capId });
        }
    }

    _instDir() {
        try { return this.engine.resolveInstanceDir(this.instanceId); } catch (_) { return null; }
    }

    _readJsonArray(filename) {
        try {
            const dir = this._instDir();
            if (!dir) return [];
            const file = path.join(dir, filename);
            if (!fs.existsSync(file)) return [];
            const stat = fs.statSync(file);
            const key = `${stat.mtimeMs}:${stat.size}`;
            this._managementFileCache = this._managementFileCache || new Map();
            const cached = this._managementFileCache.get(filename);
            if (cached && cached.key === key) return cached.data;
            const data = JSON.parse(fs.readFileSync(file, 'utf8'));
            const arr = Array.isArray(data) ? data : [];
            this._managementFileCache.set(filename, { key, data: arr });
            return arr;
        } catch (_) { return []; }
    }

    _managementName(input) {
        if (typeof input === 'string') {
            const s = input.trim();
            if (!/^[A-Za-z0-9_.-]{1,40}$/.test(s)) throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, `无效的玩家名: ${input}`);
            return s;
        }
        if (input && typeof input === 'object') {
            const p = input.player && typeof input.player === 'object' ? input.player : input;
            const name = p.name || input.name;
            if (name && /^[A-Za-z0-9_.-]{1,40}$/.test(String(name))) return String(name);
            throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, '缺少有效的玩家名（无法对 UUID 执行名单命令）');
        }
        throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, '无效的玩家参数');
    }

    _managementEntries(input) {
        if (input === undefined || input === null) return [];
        return Array.isArray(input) ? input : [input];
    }

    async _runManagementCommand(command) {
        const ok = await this.executeCommand(command);
        if (!ok) throw createBridgeError(ERROR_CODES.SERVER_NOT_READY, `服务器未就绪，无法执行: ${command.split(' ')[0]}`);
        this._managementFileCache = null; // 下一次列表读取重新读文件
        return true;
    }

    async getAllowlist() {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.allowlist')) return this.smpAdapter.allowlist();
        return this._readJsonArray('whitelist.json').map(e => ({ id: e.uuid || e.id || null, name: e.name || '' }));
    }
    async addAllowlist(players) {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.allowlist')) return this.smpAdapter.allowlistAdd(players);
        for (const p of this._managementEntries(players)) await this._runManagementCommand(`whitelist add ${this._managementName(p)}`);
        return this.getAllowlist();
    }
    async removeAllowlist(players) {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.allowlist')) return this.smpAdapter.allowlistRemove(players);
        for (const p of this._managementEntries(players)) await this._runManagementCommand(`whitelist remove ${this._managementName(p)}`);
        return this.getAllowlist();
    }
    async clearAllowlist() {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.allowlist')) return this.smpAdapter.allowlistClear();
        const current = await this.getAllowlist();
        for (const entry of current) {
            if (entry.name) await this._runManagementCommand(`whitelist remove ${entry.name}`);
        }
        this._managementFileCache = null;
        return this.getAllowlist();
    }

    async setAllowlistEnabled(enabled) {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.settings')) {
            try {
                return await this.smpAdapter.setSetting('use_allowlist', !!enabled);
            } catch (_) { /* 回退命令 */ }
        }
        return this._runManagementCommand(`whitelist ${enabled ? 'on' : 'off'}`);
    }

    async getOperators() {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.operators')) return this.smpAdapter.operators();
        return this._readJsonArray('ops.json').map(e => {
            const uuid = e.uuid || null;
            const name = e.name || '';
            return { id: uuid, name, player: { id: uuid, name }, level: e.level, bypassesPlayerLimit: !!e.bypassesPlayerLimit };
        });
    }
    async addOperators(players) {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.operators')) return this.smpAdapter.operatorsAdd(players);
        for (const p of this._managementEntries(players)) await this._runManagementCommand(`op ${this._managementName(p)}`);
        return this.getOperators();
    }
    async removeOperators(players) {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.operators')) return this.smpAdapter.operatorsRemove(players);
        for (const p of this._managementEntries(players)) await this._runManagementCommand(`deop ${this._managementName(p)}`);
        return this.getOperators();
    }
    async clearOperators() {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.operators')) return this.smpAdapter.operatorsClear();
        const current = await this.getOperators();
        for (const entry of current) {
            const name = entry.name || (entry.player && entry.player.name);
            if (name) await this._runManagementCommand(`deop ${name}`);
        }
        return this.getOperators();
    }

    async getBans() {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.bans')) return this.smpAdapter.bans();
        return this._readJsonArray('banned-players.json').map(e => ({
            id: e.uuid || null,
            name: e.name || '',
            player: { id: e.uuid || null, name: e.name || '' },
            reason: e.reason,
            source: e.source,
            expires: e.expires
        }));
    }
    async addBans(entries) {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.bans')) return this.smpAdapter.bansAdd(entries);
        for (const item of this._managementEntries(entries)) {
            const name = this._managementName(item);
            const reason = item && typeof item === 'object' && item.reason ? cmds.sanitizeArg(item.reason, 'reason') : '';
            await this._runManagementCommand(`ban ${name}${reason ? ' ' + reason : ''}`);
        }
        return this.getBans();
    }
    async removeBans(entries) {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.bans')) return this.smpAdapter.bansRemove(entries);
        for (const item of this._managementEntries(entries)) await this._runManagementCommand(`pardon ${this._managementName(item)}`);
        return this.getBans();
    }
    async clearBans() {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.bans')) return this.smpAdapter.bansClear();
        const current = await this.getBans();
        for (const entry of current) {
            const name = entry.name || (entry.player && entry.player.name);
            if (name) await this._runManagementCommand(`pardon ${name}`);
        }
        return this.getBans();
    }

    async getIpBans() {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.ip_bans')) return this.smpAdapter.ipBans();
        return this._readJsonArray('banned-ips.json').map(e => ({ ip: e.ip, reason: e.reason, source: e.source, expires: e.expires }));
    }
    _ipEntry(input) {
        const ip = typeof input === 'string' ? input.trim() : (input && typeof input === 'object' ? String(input.ip || '').trim() : '');
        if (!ip || !/^[0-9a-fA-F:.]+$/.test(ip)) throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, `无效的 IP: ${ip}`);
        return ip;
    }
    async addIpBans(entries) {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.ip_bans')) return this.smpAdapter.ipBansAdd(entries);
        for (const item of this._managementEntries(entries)) {
            const ip = this._ipEntry(item);
            const reason = item && typeof item === 'object' && item.reason ? cmds.sanitizeArg(item.reason, 'reason') : '';
            await this._runManagementCommand(`ban-ip ${ip}${reason ? ' ' + reason : ''}`);
        }
        return this.getIpBans();
    }
    async removeIpBans(entries) {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.ip_bans')) return this.smpAdapter.ipBansRemove(entries);
        for (const item of this._managementEntries(entries)) await this._runManagementCommand(`pardon ${this._ipEntry(item)}`);
        return this.getIpBans();
    }
    async clearIpBans() {
        if (this.hasSmp() && this.smpAdapter.capabilities.has('server.ip_bans')) return this.smpAdapter.ipBansClear();
        const current = await this.getIpBans();
        for (const entry of current) if (entry.ip) await this._runManagementCommand(`pardon ${entry.ip}`);
        return this.getIpBans();
    }

    async getServerSettings(force = false) {
        const now = Date.now();
        if (!force && this._settingsCache && now - this._settingsCacheAt < 5000) return { ...this._settingsCache };
        if (!this.hasSmp() || !this.smpAdapter.capabilities.has('server.settings')) {
            throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '当前实例暂不支持读取服务端设置', { capability: 'server.settings' });
        }
        // 以 rpc.discover 探测到的 serversettings 方法为准（不硬编码版本字段表）
        const keys = this.smpAdapter.settingsMethodKeys();
        const out = {};
        const results = await Promise.all(keys.map(async (key) => {
            try { return [key, await this.smpAdapter.getSetting(key)]; }
            catch (_) { return [key, undefined]; }
        }));
        for (const [key, value] of results) {
            if (value !== undefined) out[key] = value;
        }
        this._settingsCache = out;
        this._settingsCacheAt = now;
        return { ...out };
    }

    async getServerSetting(key) {
        if (!this.hasSmp() || !this.smpAdapter.capabilities.has('server.settings')) {
            throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '当前实例暂不支持读取服务端设置', { capability: 'server.settings' });
        }
        return this.smpAdapter.getSetting(key);
    }

    async setServerSetting(key, value) {
        if (!this.hasSmp() || !this.smpAdapter.capabilities.has('server.settings')) {
            throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '当前实例暂不支持修改服务端设置', { capability: 'server.settings' });
        }
        const result = await this.smpAdapter.setSetting(key, value);
        this._settingsCache = null;
        return result;
    }

    getOnlineNames() {
        const state = this.getState();
        if (!state || !state.onlinePlayers) return [];
        try { return Array.from(state.onlinePlayers); } catch (_) { return []; }
    }

    loadUsercache(force = false) {
        const now = Date.now();
        if (!force && this._usercache && now - this._usercacheAt < 5000) return this._usercache;
        const map = new Map();
        try {
            const instDir = this.engine.resolveInstanceDir(this.instanceId);
            const file = path.join(instDir, 'usercache.json');
            if (fs.existsSync(file)) {
                const arr = JSON.parse(fs.readFileSync(file, 'utf8'));
                if (Array.isArray(arr)) {
                    for (const it of arr) {
                        if (it && it.name && it.uuid) map.set(String(it.name).toLowerCase(), String(it.uuid).toLowerCase());
                    }
                }
            }
        } catch (_) {}
        this._usercache = map;
        this._usercacheAt = now;
        return map;
    }

    resolveUuid(name) {
        if (!name) return null;
        const clean = String(name).trim();
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean)) return clean.toLowerCase();
        const hit = this.loadUsercache().get(clean.toLowerCase());
        return hit || null;
    }

    playerObject(name) {
        const clean = String(name || '').trim();
        return { id: this.resolveUuid(clean), name: clean };
    }

    onlinePlayers() {
        return this.getOnlineNames().filter(Boolean).map(name => this.playerObject(name));
    }

    readLevelName() {
        try {
            const instDir = this.engine.resolveInstanceDir(this.instanceId);
            const propFile = path.join(instDir, 'server.properties');
            if (fs.existsSync(propFile)) {
                const lines = fs.readFileSync(propFile, 'utf8').split(/\r?\n/);
                for (const line of lines) {
                    if (line.trim().startsWith('level-name=')) {
                        const v = line.split('=').slice(1).join('=').trim();
                        if (v && !v.includes('..') && !path.isAbsolute(v)) return v;
                    }
                }
            }
        } catch (_) {}
        return 'world';
    }

    resolveStatsFile(player) {
        try {
            const name = typeof player === 'string' ? player : (player && player.name);
            if (!name) return null;
            const uuid = this.resolveUuid(name);
            if (!uuid) return null;
            const instDir = this.engine.resolveInstanceDir(this.instanceId);
            const level = this.readLevelName();
            const candidates = [
                path.join(instDir, level, 'players', 'stats', `${uuid}.json`),
                path.join(instDir, 'world', 'players', 'stats', `${uuid}.json`),
                path.join(instDir, level, 'stats', `${uuid}.json`),
                path.join(instDir, 'world', 'stats', `${uuid}.json`)
            ];
            return candidates.find(p => fs.existsSync(p)) || null;
        } catch (_) { return null; }
    }

    readPlayerStats(player) {
        try {
            const file = this.resolveStatsFile(player);
            if (!file) return null;
            const stats = JSON.parse(fs.readFileSync(file, 'utf8'));
            const custom = stats['minecraft:custom'] || stats.custom || {};
            const num = (obj, key) => (obj && Number.isFinite(Number(obj[key])) ? Number(obj[key]) : 0);
            const sumMap = (obj) => {
                let total = 0;
                if (obj && typeof obj === 'object') {
                    for (const v of Object.values(obj)) if (Number.isFinite(Number(v))) total += Number(v);
                }
                return total;
            };
            const playTicks = num(custom, 'minecraft:play_time') || num(custom, 'play_time');
            let distanceCm = 0;
            for (const [key, value] of Object.entries(custom)) {
                const k = key.replace(/^minecraft:/, '');
                if (k === 'walk_one_cm' || k === 'sprint_one_cm' || k === 'crouch_one_cm' ||
                    k === 'swim_one_cm' || k === 'fly_one_cm' || k === 'aviate_one_cm' ||
                    k === 'climb_one_cm' || k === 'minecart_one_cm' || k === 'boat_one_cm' ||
                    k === 'horse_one_cm' || k === 'walk_on_water_one_cm' || k === 'walk_under_water_one_cm' ||
                    k === 'strider_one_cm' || k === 'pig_one_cm' || k === 'happy_ghast_one_cm' ||
                    k === 'nautilus_one_cm' || k === 'sprint_cm') {
                    if (Number.isFinite(Number(value))) distanceCm += Number(value);
                }
            }
            let kills = num(custom, 'minecraft:mob_kills') || num(custom, 'mob_kills');
            if (!kills) kills = sumMap(stats['minecraft:killed'] || stats.killed || {});
            const deaths = num(custom, 'minecraft:deaths') || num(custom, 'deaths');
            return {
                playSeconds: playTicks / 20,
                distanceMeters: distanceCm / 100,
                mined: sumMap(stats['minecraft:mined'] || stats.mined || {}),
                kills,
                deaths,
                crafted: sumMap(stats['minecraft:crafted'] || stats.crafted || {}),
                used: sumMap(stats['minecraft:used'] || stats.used || {}),
                pickedUp: sumMap(stats['minecraft:picked_up'] || stats.picked_up || {}),
                broken: sumMap(stats['minecraft:broken'] || stats.broken || {}),
                traded: num(custom, 'minecraft:traded_with_villager') || num(custom, 'traded_with_villager'),
                fishCaught: num(custom, 'minecraft:fish_caught') || num(custom, 'fish_caught'),
                animalsBred: num(custom, 'minecraft:animals_bred') || num(custom, 'animals_bred'),
                slept: num(custom, 'minecraft:sleep_in_bed') || num(custom, 'sleep_in_bed'),
                jumps: num(custom, 'minecraft:jump') || num(custom, 'jump')
            };
        } catch (_) { return null; }
    }

    // ==================== 语义事件总线 ====================

    on(eventName, handler, owner = null) {
        if (this.holder && !this.holder.semanticEvents.has(eventName)) {
            this.holder.semanticEvents.set(eventName, new Set());
        }
        const set = this.holder ? this.holder.semanticEvents.get(eventName) : null;
        if (!set) return () => {};
        const wrapped = (payload) => {
            const started = Date.now();
            try {
                const ret = handler(payload);
                if (ret && typeof ret.then === 'function') {
                    ret.then(() => this.recordHandlerResult(owner, eventName, true, null, Date.now() - started),
                        err => { this.recordHandlerResult(owner, eventName, false, err, Date.now() - started); this._reportHandlerError(eventName, err, owner); });
                    return;
                }
                this.recordHandlerResult(owner, eventName, true, null, Date.now() - started);
            } catch (err) {
                this.recordHandlerResult(owner, eventName, false, err, Date.now() - started);
                this._reportHandlerError(eventName, err, owner);
            }
        };
        // 保留原始引用与归属卷轴，卸载时按 owner 清理
        wrapped.__raw = handler;
        wrapped.__owner = owner;
        set.add(wrapped);
        return () => { set.delete(wrapped); };
    }

    removeOwnerListeners(owner) {
        if (!owner || !this.holder || !this.holder.semanticEvents) return;
        for (const set of this.holder.semanticEvents.values()) {
            for (const handler of Array.from(set)) {
                if (handler && handler.__owner === owner) set.delete(handler);
            }
        }
    }

    hasListeners(eventName) {
        if (!this.holder || !this.holder.semanticEvents) return false;
        const set = this.holder.semanticEvents.get(eventName);
        return !!(set && set.size > 0);
    }

    hasAnyListeners(eventNames = []) {
        return eventNames.some(n => this.hasListeners(n));
    }

    markEventUnavailable(eventName) {
        if (this.holder && this.holder.unavailableEvents) this.holder.unavailableEvents.add(eventName);
    }

    getUnavailableEvents() {
        if (!this.holder || !this.holder.unavailableEvents) return [];
        return Array.from(this.holder.unavailableEvents);
    }

    emit(eventName, payload) {
        const set = (this.holder && this.holder.semanticEvents) ? this.holder.semanticEvents.get(eventName) : null;
        if (!set || !set.size) {
            this._recordDebugEvent(eventName, payload, 0, false);
            return;
        }
        // 同一事件可能同时来自日志解析与 MSMP 通知：1.5s 内同主体去重
        const dedupeEvents = ['player.join', 'player.quit', 'server.start', 'server.stop', 'server.saved'];
        if (dedupeEvents.includes(eventName)) {
            const now = Date.now();
            const subject = eventName.startsWith('player.') && payload && payload.player
                ? String(payload.player.name || payload.player.id || '').toLowerCase()
                : '';
            const key = `${eventName}|${subject}`;
            const last = this._recentEvents.get(key) || 0;
            if (now - last < 1500) {
                this._recordDebugEvent(eventName, payload, set.size, true);
                return;
            }
            this._recentEvents.set(key, now);
            if (this._recentEvents.size > 300) {
                for (const [k, ts] of this._recentEvents) {
                    if (now - ts > 10000) this._recentEvents.delete(k);
                }
            }
        }
        this._recordDebugEvent(eventName, payload, set.size, false);
        for (const handler of Array.from(set)) {
            try {
                const ret = handler(payload);
                if (ret && typeof ret.then === 'function') {
                    ret.catch(err => this._reportHandlerError(eventName, err, handler.__owner || null));
                }
            } catch (err) {
                this._reportHandlerError(eventName, err, handler.__owner || null);
            }
        }
    }

    _reportHandlerError(eventName, err, owner = null) {
        if (err && err.__scrollCancelled) return;
        this._recordDebugError(owner, eventName, err);
        const message = err && err.message ? err.message : String(err);
        console.error(`[ScrollBridge:${this.instanceId}] 事件 ${eventName} 处理器异常:`, err);
        try {
            if (this.engine && typeof this.engine.appendLog === 'function') {
                this.engine.appendLog(this.instanceId, `[卷轴桥] 事件 ${eventName} 处理器异常: ${message}\n`);
            }
        } catch (_) {}
    }
}

function parseListOutput(output) {
    const text = String(output || '').trim();
    if (!text) return null;
    const patterns = [
        /There are\s+\d+[^:]*players online[:：]\s*(.*)$/i,
        /共有\s*\d+[^:：]*在线玩家[^:：]*[:：]\s*(.*)$/,
        /(?:players online|在线玩家)\s*[:：]\s*(.*)$/i
    ];
    for (const re of patterns) {
        const m = text.match(re);
        if (!m) continue;
        const body = (m[1] || '').trim();
        if (!body) return [];
        return body.split(/\s*,\s*/).map(n => n.replace(/(?:§|¤)[0-9a-fk-or]/gi, '').replace(/^\[.*?\]\s*/, '').trim()).filter(Boolean);
    }
    return null;
}

function createRuntime(options) {
    return new InstanceBridgeRuntime(options);
}

module.exports = {
    InstanceBridgeRuntime,
    createRuntime,
    PROVIDED_CAPABILITIES,
    FEATURE_CAPABILITIES
};
