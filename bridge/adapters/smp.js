'use strict';

/**
 * 官方 Minecraft Server Management Protocol（MSMP）适配器。
 *
 * 传输：WebSocket + JSON-RPC 2.0，Bearer 鉴权（本机 loopback）。
 * 能力发现：连接后调用 rpc.discover，严格按返回 schema 构造位置参数；
 * 协议跨版本变更（1.0.0 → 3.1.0）时不硬编码版本表。
 * 通知：players/joined|left、server/started|stopping|saved 等 → 语义事件。
 */

const { SimpleWebSocket } = require('./ws-client.js');
const { createBridgeError, ERROR_CODES } = require('../errors');
const { compareVersions } = require('../capabilities');

function supportsMsmpVersion(mcVersion) {
    if (!mcVersion) return true; // 版本未知时允许尝试，连接失败自动降级
    const v = String(mcVersion).trim();
    if (/^2[6-9](?:\.|$)/.test(v)) return true;
    const cmp = compareVersions(v, '1.21.9');
    return cmp !== null && cmp >= 0;
}

/** 便携消息内容 → MSMP Message schema（仅支持 literal / translatable） */
function toMsmpMessage(content) {
    if (typeof content === 'string') return { literal: content };
    if (content && typeof content === 'object' && !Array.isArray(content)) {
        if (typeof content.literal === 'string') return { literal: content.literal };
        if (typeof content.translatable === 'string') {
            const out = { translatable: content.translatable };
            if (Array.isArray(content.translatableParams)) out.translatableParams = content.translatableParams;
            return out;
        }
        if (typeof content.text === 'string') return { literal: content.text };
    }
    return { literal: String(content == null ? '' : content) };
}

function isPlainMessage(content) {
    if (typeof content === 'string') return !/(?:§|¤)[0-9a-fk-or]/i.test(content);
    if (content && typeof content === 'object' && !Array.isArray(content)) {
        const allowedKeys = ['text', 'literal', 'translatable', 'translatableParams'];
        const badKeys = Object.keys(content).filter(k => !allowedKeys.includes(k));
        if (badKeys.length) return false;
        if (typeof content.text === 'string' && /(?:§|¤)[0-9a-fk-or]/i.test(content.text)) return false;
        if (typeof content.literal === 'string' && /(?:§|¤)[0-9a-fk-or]/i.test(content.literal)) return false;
        return true;
    }
    return false;
}

function normalizeName(name) {
    return String(name || '').replace(/\/+$/, '');
}

class SmpClient {
    constructor(options = {}) {
        this.host = options.host || '127.0.0.1';
        this.port = Number(options.port) || 0;
        this.secret = String(options.secret || '');
        this.requestTimeoutMs = Math.max(500, Number(options.requestTimeoutMs) || 5000);
        this.autoReconnect = options.autoReconnect !== false;
        this.ws = null;
        this.connected = false;
        this.manualClose = false;
        this._nextId = 1;
        this._pending = new Map();
        this._listeners = new Map(); // eventName -> Set
        this.schema = null;
        this.methodDefs = new Map();
        this.notificationDefs = new Map();
        this.availableMethods = new Set();
        this.availableNotifications = new Set();
        this.protocolVersion = null;
        this.lastError = null;
        this._reconnectTimer = null;
        this._reconnectAttempt = 0;
    }

    on(event, handler) {
        if (!this._listeners.has(event)) this._listeners.set(event, new Set());
        this._listeners.get(event).add(handler);
        return () => { const set = this._listeners.get(event); if (set) set.delete(handler); };
    }

    _emit(event, ...args) {
        const set = this._listeners.get(event);
        if (!set) return;
        for (const handler of Array.from(set)) {
            try { handler(...args); } catch (err) {
                console.error(`[SmpClient] 监听器 ${event} 异常:`, err);
            }
        }
    }

    get url() {
        return `ws://${this.host}:${this.port}`;
    }

    async connect() {
        this.manualClose = false;
        await this._open();
    }

    async _open() {
        if (this.connected) return;
        if (!this.port) throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, 'MSMP 端口未配置');
        if (this.ws) {
            try { this.ws.close(1000, 'reconnect'); } catch (_) {}
            this.ws = null;
        }
        const ws = new SimpleWebSocket(this.url, {
            headers: { Authorization: `Bearer ${this.secret}` },
            connectTimeoutMs: 5000
        });
        this.ws = ws;
        ws.on('message', (text) => { if (this.ws === ws) this._handleMessage(text); });
        ws.on('close', () => { if (this.ws === ws) this._handleClose(); });
        ws.on('error', (err) => { this.lastError = err && err.message ? err.message : String(err); });
        try {
            await ws.connect();
        } catch (err) {
            if (this.ws === ws) this.ws = null;
            throw createBridgeError(ERROR_CODES.SERVER_NOT_READY, `MSMP 连接失败: ${err.message}`);
        }
        if (this.manualClose || this.ws !== ws) {
            try { ws.close(1000, 'stale'); } catch (_) {}
            return;
        }
        this.connected = true;
        this.lastError = null;
        this._reconnectAttempt = 0;
        this.emitConnected();
    }

    emitConnected() {
        this._emit('connected');
    }

    _handleClose() {
        const wasConnected = this.connected;
        this.connected = false;
        this.ws = null;
        for (const [, pending] of this._pending) {
            clearTimeout(pending.timer);
            pending.reject(createBridgeError(ERROR_CODES.SERVER_NOT_READY, 'MSMP 连接已断开'));
        }
        this._pending.clear();
        if (wasConnected) this._emit('disconnect');
        // 只有“曾经连接成功过”的断开才自动重连；首次连接失败由调用方显式重试，
        // 避免与引擎的重试循环叠加导致重复连接。
        if (!wasConnected || this.manualClose || !this.autoReconnect) return;
        this._scheduleReconnect();
    }

    _scheduleReconnect() {
        if (this._reconnectTimer || this.manualClose) return;
        const attempt = ++this._reconnectAttempt;
        if (attempt > 6) return;
        const delay = Math.min(30000, 800 * Math.pow(2, attempt - 1));
        this._reconnectTimer = setTimeout(async () => {
            this._reconnectTimer = null;
            if (this.manualClose) return;
            try {
                await this._open();
                await this.discover();
                this._emit('reconnected');
            } catch (err) {
                this.lastError = err && err.message ? err.message : String(err);
                this._scheduleReconnect();
            }
        }, delay);
        if (this._reconnectTimer.unref) this._reconnectTimer.unref();
    }

    _handleMessage(text) {
        let msg;
        try { msg = JSON.parse(text); } catch (_) { return; }
        if (!msg || typeof msg !== 'object') return;
        if (msg.id !== undefined && msg.id !== null && this._pending.has(msg.id)) {
            const pending = this._pending.get(msg.id);
            this._pending.delete(msg.id);
            clearTimeout(pending.timer);
            if (msg.error) {
                const errObj = msg.error || {};
                const numCode = Number(errObj.code);
                const code = numCode === -32601 ? ERROR_CODES.CAPABILITY_UNAVAILABLE
                    : numCode === -32602 ? ERROR_CODES.INVALID_ARGUMENT
                    : numCode === -32001 ? ERROR_CODES.SERVER_NOT_READY
                    : ERROR_CODES.INTERNAL;
                pending.reject(createBridgeError(code, errObj.message || 'MSMP 调用失败', { details: errObj }));
            } else {
                pending.resolve(msg.result);
            }
            return;
        }
        if (msg.method) {
            // 通知（无 id）或服务端请求（有 id 但未匹配，按通知处理）
            this._emit('notification', msg);
        }
    }

    /**
     * 调用 JSON-RPC 方法（params 必须已是位置参数数组或 undefined）。
     */
    request(method, params, options = {}) {
        const timeoutMs = Math.max(200, Number(options.timeoutMs) || this.requestTimeoutMs);
        return new Promise((resolve, reject) => {
            if (!this.connected || !this.ws) {
                reject(createBridgeError(ERROR_CODES.SERVER_NOT_READY, 'MSMP 未连接'));
                return;
            }
            const id = this._nextId++;
            if (this._nextId > 1000000) this._nextId = 1;
            const payload = { jsonrpc: '2.0', id, method };
            if (params !== undefined && params !== null) payload.params = params;
            const timer = setTimeout(() => {
                if (this._pending.has(id)) {
                    this._pending.delete(id);
                    reject(createBridgeError(ERROR_CODES.TIMEOUT, `MSMP 调用超时: ${method}`));
                }
            }, timeoutMs);
            this._pending.set(id, { resolve, reject, timer, method });
            try {
                this.ws.send(JSON.stringify(payload));
            } catch (err) {
                clearTimeout(timer);
                this._pending.delete(id);
                reject(createBridgeError(ERROR_CODES.SERVER_NOT_READY, `MSMP 发送失败: ${err.message}`));
            }
        });
    }

    hasMethod(name) {
        if (!name) return false;
        const base = normalizeName(name);
        if (this.availableMethods.has(base)) return true;
        for (const m of this.availableMethods) {
            if (normalizeName(m) === base) return true;
        }
        return false;
    }

    hasNotification(name) {
        if (!name) return false;
        const base = normalizeName(name);
        if (this.availableNotifications.has(base)) return true;
        for (const n of this.availableNotifications) {
            if (normalizeName(n) === base) return true;
        }
        return false;
    }

    _getMethodDef(method) {
        const base = normalizeName(method);
        if (this.methodDefs.has(base)) return this.methodDefs.get(base);
        for (const [k, v] of this.methodDefs) {
            if (normalizeName(k) === base) return v;
        }
        return null;
    }

    /**
     * 根据 rpc.discover 的 schema 把命名参数对象转换成位置参数数组。
     */
    buildParams(method, arg) {
        if (arg === undefined) return undefined;
        if (Array.isArray(arg)) return arg;
        if (arg === null || typeof arg !== 'object') return [arg];
        const def = this._getMethodDef(method);
        const paramDefs = def && (def.params || def.parameters);
        if (Array.isArray(paramDefs) && paramDefs.length) {
            const names = paramDefs.map(p => (typeof p === 'string' ? p : (p && (p.name || p.title))));
            if (names.every(n => typeof n === 'string' && n)) {
                const provided = names.map(n => Object.prototype.hasOwnProperty.call(arg, n));
                if (provided.some(Boolean)) {
                    let lastIdx = -1;
                    for (let i = 0; i < names.length; i++) {
                        if (provided[i] || (paramDefs[i] && (paramDefs[i].required || paramDefs[i].default !== undefined))) lastIdx = i;
                    }
                    const out = [];
                    for (let i = 0; i <= lastIdx; i++) {
                        const name = names[i];
                        if (Object.prototype.hasOwnProperty.call(arg, name)) out.push(arg[name]);
                        else if (paramDefs[i] && paramDefs[i].default !== undefined) out.push(paramDefs[i].default);
                        else out.push(null);
                    }
                    return out;
                }
                // 容错：接口参数名与 schema 名称不一致但只有一个数组参数时，直接透传该数组
                const argKeys = Object.keys(arg);
                if (argKeys.length === 1 && Array.isArray(arg[argKeys[0]]) && paramDefs.length === 1) {
                    return [arg[argKeys[0]]];
                }
            }
        }
        return [arg];
    }

    async call(method, arg, options = {}) {
        const params = this.buildParams(method, arg);
        return this.request(method, params, options);
    }

    async discover() {
        const result = await this.request('rpc.discover', undefined, { timeoutMs: 5000 });
        this.schema = result || null;
        this.methodDefs = new Map();
        this.notificationDefs = new Map();
        this.availableMethods = new Set();
        this.availableNotifications = new Set();
        this.protocolVersion = null;

        const root = result && typeof result === 'object' ? (result.methods || result.notifications || result.openrpc || result['$schema'] ? result : (result.result && typeof result.result === 'object' ? result.result : result)) : {};
        if (root && typeof root === 'object') {
            for (const key of ['version', 'protocolVersion', 'protocol_version', 'apiVersion']) {
                if (root[key]) { this.protocolVersion = String(root[key]); break; }
            }
            if (!this.protocolVersion && root.info && (root.info.version || root.info.title)) {
                this.protocolVersion = root.info.version ? String(root.info.version) : null;
            }
            const rawMethods = root.methods || root.methodList || null;
            if (Array.isArray(rawMethods)) {
                for (const m of rawMethods) {
                    if (m && m.name) { const n = normalizeName(m.name); this.methodDefs.set(n, m); this.availableMethods.add(n); }
                }
            } else if (rawMethods && typeof rawMethods === 'object') {
                for (const [k, v] of Object.entries(rawMethods)) {
                    const n = normalizeName(k);
                    this.methodDefs.set(n, v && typeof v === 'object' ? v : {});
                    this.availableMethods.add(n);
                }
            }
            // 容错：部分 schema 把方法直接作为顶层键
            if (!this.availableMethods.size && root && typeof root === 'object') {
                for (const [k, v] of Object.entries(root)) {
                    if (/^[a-z0-9_-]+:[A-Za-z0-9_/.-]+$/.test(k) && v && typeof v === 'object') {
                        const n = normalizeName(k);
                        this.methodDefs.set(n, v);
                        this.availableMethods.add(n);
                    }
                }
            }
            const rawNotifs = root.notifications || root.events || root.notificationList || null;
            if (Array.isArray(rawNotifs)) {
                for (const item of rawNotifs) {
                    const name = item && (item.name || item.method);
                    if (name) { const n = normalizeName(name); this.notificationDefs.set(n, item); this.availableNotifications.add(n); }
                }
            } else if (rawNotifs && typeof rawNotifs === 'object') {
                for (const [k, v] of Object.entries(rawNotifs)) {
                    const n = normalizeName(k);
                    this.notificationDefs.set(n, v && typeof v === 'object' ? v : {});
                    this.availableNotifications.add(n);
                }
            }
            if (!this.availableNotifications.size) {
                for (const [k, v] of Object.entries(root)) {
                    if (/^[a-z0-9_-]+:notification\//.test(k)) {
                        const n = normalizeName(k);
                        this.notificationDefs.set(n, v && typeof v === 'object' ? v : {});
                        this.availableNotifications.add(n);
                    }
                }
            }
        }
        return {
            protocolVersion: this.protocolVersion,
            methods: Array.from(this.availableMethods),
            notifications: Array.from(this.availableNotifications)
        };
    }

    close() {
        this.manualClose = true;
        if (this._reconnectTimer) { clearTimeout(this._reconnectTimer); this._reconnectTimer = null; }
        this.connected = false;
        if (this.ws) {
            try { this.ws.close(1000, 'bye'); } catch (_) {}
            this.ws = null;
        }
        for (const [, pending] of this._pending) {
            clearTimeout(pending.timer);
            pending.reject(createBridgeError(ERROR_CODES.SERVER_NOT_READY, 'MSMP 连接已主动关闭'));
        }
        this._pending.clear();
    }
}

const METHOD_VARIANTS = (base) => [base, `${base}/`];

class SmpAdapter {
    constructor(options = {}) {
        this.client = options.client;
        this.instanceId = options.instanceId || 'default';
        this.runtime = options.runtime || null;
        this.capabilities = new Set();
        this.mappedEvents = new Map();
        this._gameruleKeyMap = new Map();
        this._notificationUnsub = null;
    }

    supportsMethod(base) {
        const names = METHOD_VARIANTS(base);
        return names.some(n => this.client.hasMethod(n));
    }

    supportsNotification(name) {
        return this.client.hasNotification(name);
    }

    computeCapabilities() {
        const caps = new Set();
        const c = this.client;
        if (!c || !c.connected) { this.capabilities = caps; return caps; }
        if (this.supportsMethod('minecraft:players')) caps.add('players.list');
        if (this.supportsMethod('minecraft:players/kick')) caps.add('players.kick');
        if (this.supportsMethod('minecraft:server/status')) caps.add('server.status');
        if (this.supportsMethod('minecraft:server/save')) caps.add('server.save');
        if (this.supportsMethod('minecraft:server/stop')) caps.add('server.stop');
        if (this.supportsMethod('minecraft:server/system_message')) {
            caps.add('messages.send');
            caps.add('messages.actionbar');
        }
        if (this.supportsMethod('minecraft:gamerules')) caps.add('world.gamerules.get');
        if (this.supportsMethod('minecraft:gamerules/update')) caps.add('world.gamerules.set');
        if (this.supportsMethod('minecraft:allowlist')) caps.add('server.allowlist');
        if (this.supportsMethod('minecraft:operators')) caps.add('server.operators');
        if (this.supportsMethod('minecraft:bans')) caps.add('server.bans');
        if (this.supportsMethod('minecraft:ip_bans')) caps.add('server.ip_bans');
        if (Array.from(c.availableMethods).some(m => normalizeName(m).startsWith('minecraft:serversettings/'))) {
            caps.add('server.settings');
        }
        if (this.supportsNotification('minecraft:notification/players/joined')) caps.add('events.player.join');
        if (this.supportsNotification('minecraft:notification/players/left')) caps.add('events.player.quit');
        if (this.supportsNotification('minecraft:notification/server/started')) caps.add('events.server.start');
        if (this.supportsNotification('minecraft:notification/server/stopping')) caps.add('events.server.stop');
        if (this.supportsNotification('minecraft:notification/server/saved')) caps.add('events.server.saved');
        if (this.supportsNotification('minecraft:notification/server/saving')) caps.add('events.server.saving');
        if (this.supportsNotification('minecraft:notification/server/status')) caps.add('events.server.status');
        if (this.supportsNotification('minecraft:notification/server/activity')) caps.add('events.server.activity');
        if (this.supportsNotification('minecraft:notification/gamerules/updated')) caps.add('events.world.gamerules');
        if (this.supportsNotification('minecraft:notification/world/upgrade_started')
            || this.supportsNotification('minecraft:notification/world/upgrade_progress')
            || this.supportsNotification('minecraft:notification/world/upgrade_finished')
            || this.supportsNotification('minecraft:notification/world/upgrade_failed')) caps.add('events.world.upgrade');
        if (['operators','allowlist','bans','ip_bans'].some(group =>
            this.supportsNotification(`minecraft:notification/${group}/added`)
            || this.supportsNotification(`minecraft:notification/${group}/removed`))) caps.add('events.server.management');
        this.capabilities = caps;
        return caps;
    }

    bindNotifications() {
        if (this._notificationUnsub || !this.client) return;
        this._notificationUnsub = this.client.on('notification', (msg) => this._handleNotification(msg));
        this._reconnectUnsub = this.client.on('reconnected', () => {
            this.computeCapabilities();
            if (this.runtime) this.runtime.invalidateCapabilities();
        });
    }

    _handleNotification(msg) {
        const method = normalizeName(msg && msg.method);
        const paramsRaw = msg ? msg.params : null;
        const paramsArray = Array.isArray(paramsRaw) ? paramsRaw : (paramsRaw !== undefined && paramsRaw !== null ? [paramsRaw] : []);
        const first = paramsArray.length ? paramsArray[0] : null;
        const now = Date.now();
        const emit = (eventName, payload) => {
            if (this.runtime && typeof this.runtime.emit === 'function') {
                this.runtime.emit(eventName, Object.assign({ instanceId: this.instanceId, at: now }, payload));
            }
        };
        if (method === 'minecraft:notification/players/joined' || method === 'minecraft:notification/players/left') {
            const playerRaw = (first && first.player) ? first.player : first;
            const name = playerRaw && (playerRaw.name || playerRaw.id);
            if (!name) return;
            const player = { id: playerRaw.id || null, name: playerRaw.name || String(playerRaw.id) };
            emit(method.endsWith('/joined') ? 'player.join' : 'player.quit', { player });
            return;
        }
        if (method === 'minecraft:notification/server/started') { emit('server.start', {}); return; }
        if (method === 'minecraft:notification/server/stopping') { emit('server.stop', {}); return; }
        if (method === 'minecraft:notification/server/saved') { emit('server.saved', {}); return; }
        if (method === 'minecraft:notification/server/saving') { emit('server.saving', {}); return; }
        if (method === 'minecraft:notification/gamerules/updated') {
            emit('world.gamerules.updated', { gamerule: first });
            return;
        }
        if (method === 'minecraft:notification/server/activity') { emit('server.activity', {}); return; }
        if (method === 'minecraft:notification/server/status') {
            const st = first && first.status ? first.status : first;
            this.lastStatus = st || null;
            emit('server.status', { status: st });
            return;
        }
        const upgradePhase = {
            'minecraft:notification/world/upgrade_started': 'started',
            'minecraft:notification/world/upgrade_progress': 'progress',
            'minecraft:notification/world/upgrade_finished': 'finished',
            'minecraft:notification/world/upgrade_failed': 'failed'
        }[method];
        if (upgradePhase) {
            emit('world.upgrade', { phase: upgradePhase, progress: first && first.progress, reason: first && first.reason });
            return;
        }
        const mgmtMatch = method.match(/^minecraft:notification\/(operators|allowlist|bans|ip_bans)\/(added|removed)$/);
        if (mgmtMatch) {
            emit('server.management', { group: mgmtMatch[1], action: mgmtMatch[2], entry: first && (first.player || first) });
        }
    }

    async _call(capId, method, arg, options) {
        if (!this.supportsMethod(method)) {
            throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, `当前服务端不支持方法: ${method}`, { capability: capId });
        }
        return this.client.call(method, arg, options);
    }

    async listPlayers() {
        const res = await this._call('players.list', 'minecraft:players');
        const list = Array.isArray(res) ? res : (res && Array.isArray(res.players) ? res.players : []);
        return list.map(p => {
            if (typeof p === 'string') return { id: null, name: p };
            return { id: p && (p.id || p.uuid) ? String(p.id || p.uuid).toLowerCase() : null, name: p && (p.name || '') ? String(p.name) : '' };
        }).filter(p => p.name);
    }

    async status() {
        return this._call('server.status', 'minecraft:server/status');
    }

    async save(flush = true) {
        return this._call('server.save', 'minecraft:server/save', { flush: !!flush });
    }

    async stop() {
        return this._call('server.stop', 'minecraft:server/stop');
    }

    async kick(player, message) {
        const playerSpec = this._playerSpec(player);
        const kickEntry = { player: playerSpec };
        if (message !== undefined && message !== null && String(message).trim()) {
            kickEntry.message = { literal: String(message) };
        }
        return this._call('players.kick', 'minecraft:players/kick', { kick: [kickEntry] });
    }

    _playerSpec(player) {
        if (typeof player === 'string') {
            const name = player.trim();
            if (!name) throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, '缺少玩家名');
            if (/[\r\n\0]/.test(name)) throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, '玩家名含有非法字符');
            if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(name)) return { id: name };
            if (!/^[A-Za-z0-9_.-]{1,40}$/.test(name)) throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, `无效的玩家名: ${name}`);
            return { name };
        }
        if (player && typeof player === 'object') {
            const spec = {};
            if (player.id) spec.id = String(player.id);
            if (player.name) spec.name = String(player.name);
            if (!spec.id && !spec.name) throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, '玩家标识需要 id 或 name');
            if ((spec.name && /[\r\n\0]/.test(spec.name)) || (spec.id && /[\r\n\0]/.test(spec.id))) {
                throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, '玩家标识含有非法字符');
            }
            return spec;
        }
        throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, '无效的玩家标识');
    }

    async systemMessage(content, options = {}) {
        const spec = {
            message: toMsmpMessage(content),
            overlay: !!options.overlay
        };
        if (Array.isArray(options.receivingPlayers) && options.receivingPlayers.length) {
            spec.receivingPlayers = options.receivingPlayers.map(p => this._playerSpec(p));
        }
        const res = await this._call('messages.' + (options.overlay ? 'actionbar' : 'send'), 'minecraft:server/system_message', spec);
        return res;
    }

    async gamerules() {
        const res = await this._call('world.gamerules.get', 'minecraft:gamerules');
        const out = {};
        const list = Array.isArray(res) ? res : (res && Array.isArray(res.gamerules) ? res.gamerules : null);
        if (list) {
            for (const item of list) {
                if (!item) continue;
                const rawKey = String(item.key || item.name || item.rule || '');
                const key = normalizeName(rawKey.replace(/^minecraft[.:]/i, ''));
                if (!key) continue;
                if (rawKey) this._gameruleKeyMap.set(key, rawKey);
                out[key] = item.value !== undefined ? item.value : item;
            }
        } else if (res && typeof res === 'object') {
            for (const [k, v] of Object.entries(res)) {
                out[normalizeName(k.replace(/^minecraft[.:]/i, ''))] = v && typeof v === 'object' && v.value !== undefined ? v.value : v;
            }
        }
        return out;
    }

    async updateGamerule(key, value) {
        const mapped = this._gameruleKeyMap.get(key) || key;
        return this._call('world.gamerules.set', 'minecraft:gamerules/update', { gamerule: { key: mapped, value } });
    }

    _settingsMethodName(key, isSet) {
        const k = String(key || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
        if (!k) return null;
        return `minecraft:serversettings/${k}${isSet ? '/set' : ''}`;
    }

    async getSetting(key) {
        const method = this._settingsMethodName(key, false);
        if (!method || !this.supportsMethod(method)) {
            throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, `当前服务端不支持设置项: ${key}`, { capability: 'server.settings' });
        }
        const res = await this._call('server.settings', method);
        if (res && typeof res === 'object' && !Array.isArray(res)) {
            const vals = Object.values(res);
            return vals.length === 1 ? vals[0] : res;
        }
        return res;
    }

    async setSetting(key, value) {
        const method = this._settingsMethodName(key, true);
        if (!method || !this.supportsMethod(method)) {
            throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, `当前服务端不支持修改设置项: ${key}`, { capability: 'server.settings' });
        }
        const k = String(key || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
        // 方法参数名可能与设置键名不同（如 use_allowlist/set 的参数名为 use、max_players/set 为 max）：
        // 从 rpc.discover 的 schema 读取真实参数名，避免位置参数被包成对象导致服务端校验失败。
        let paramName = k;
        try {
            const def = this.client._getMethodDef(method);
            const paramDefs = def && (def.params || def.parameters);
            if (Array.isArray(paramDefs) && paramDefs.length === 1) {
                const p = paramDefs[0];
                const n = typeof p === 'string' ? p : (p && (p.name || p.title));
                if (typeof n === 'string' && n) paramName = n;
            }
        } catch (_) {}
        const res = await this._call('server.settings', method, { [paramName]: value });
        if (res && typeof res === 'object' && !Array.isArray(res)) {
            const vals = Object.values(res);
            return vals.length === 1 ? vals[0] : res;
        }
        return res;
    }

    _playerSpecsArg(input) {
        const arr = Array.isArray(input) ? input : [input];
        return arr.filter(x => x !== undefined && x !== null && String(x).trim() !== '').map(x => this._playerSpec(x));
    }

    _normalizePlayerListResult(res) {
        const list = Array.isArray(res) ? res : (res && typeof res === 'object'
            ? (Array.isArray(res.players) ? res.players
                : (Array.isArray(res.allowlist) ? res.allowlist
                    : (Array.isArray(res.operators) ? res.operators
                        : (Array.isArray(res.banlist) ? res.banlist : []))))
            : []);
        return list.map(item => {
            if (typeof item === 'string') return { id: null, name: item };
            if (item && typeof item === 'object') {
                const player = item.player && typeof item.player === 'object' ? item.player : item;
                return {
                    ...item,
                    id: player.id || player.uuid ? String(player.id || player.uuid).toLowerCase() : null,
                    name: player.name || ''
                };
            }
            return item;
        });
    }

    // ==================== Allowlist ====================
    async allowlist() { return this._normalizePlayerListResult(await this._call('server.allowlist', 'minecraft:allowlist')); }
    async allowlistAdd(players) { return this._normalizePlayerListResult(await this._call('server.allowlist', 'minecraft:allowlist/add', { add: this._playerSpecsArg(players) })); }
    async allowlistRemove(players) { return this._normalizePlayerListResult(await this._call('server.allowlist', 'minecraft:allowlist/remove', { remove: this._playerSpecsArg(players) })); }
    async allowlistClear() { return this._normalizePlayerListResult(await this._call('server.allowlist', 'minecraft:allowlist/clear')); }

    // ==================== Operators ====================
    async operators() { return this._normalizePlayerListResult(await this._call('server.operators', 'minecraft:operators')); }
    _operatorEntries(input) {
        const arr = Array.isArray(input) ? input : [input];
        return arr.filter(Boolean).map(x => {
            if (typeof x === 'string') return { player: this._playerSpec(x), level: 4 };
            if (x && typeof x === 'object') {
                const entry = { ...x };
                if (!entry.player) entry.player = this._playerSpec(entry);
                if (entry.level === undefined) entry.level = 4;
                delete entry.id;
                delete entry.uuid;
                delete entry.name;
                return entry;
            }
            return null;
        }).filter(Boolean);
    }
    async operatorsAdd(players) { return this._normalizePlayerListResult(await this._call('server.operators', 'minecraft:operators/add', { add: this._operatorEntries(players) })); }
    async operatorsRemove(players) { return this._normalizePlayerListResult(await this._call('server.operators', 'minecraft:operators/remove', { remove: this._operatorEntries(players) })); }
    async operatorsClear() { return this._normalizePlayerListResult(await this._call('server.operators', 'minecraft:operators/clear')); }

    // ==================== Bans / IP Bans ====================
    _banEntries(input) {
        const arr = Array.isArray(input) ? input : [input];
        return arr.filter(Boolean).map(x => {
            if (typeof x === 'string') return { player: this._playerSpec(x) };
            if (x && typeof x === 'object') {
                const entry = { ...x };
                if (!entry.player && (entry.name || entry.id)) entry.player = this._playerSpec(entry);
                delete entry.name;
                delete entry.id;
                delete entry.uuid;
                return entry;
            }
            return null;
        }).filter(Boolean);
    }
    async bans() { return this._normalizePlayerListResult(await this._call('server.bans', 'minecraft:bans')); }
    async bansAdd(players) { return this._normalizePlayerListResult(await this._call('server.bans', 'minecraft:bans/add', { add: this._banEntries(players) })); }
    async bansRemove(players) { return this._normalizePlayerListResult(await this._call('server.bans', 'minecraft:bans/remove', { remove: this._banEntries(players) })); }
    async bansClear() { return this._normalizePlayerListResult(await this._call('server.bans', 'minecraft:bans/clear')); }

    _ipBanEntries(input) {
        const arr = Array.isArray(input) ? input : [input];
        return arr.filter(Boolean).map(x => (typeof x === 'string' ? { ip: x } : (x && typeof x === 'object' ? { ...x } : null))).filter(Boolean);
    }
    async ipBans() { return this._normalizePlayerListResult(await this._call('server.ip_bans', 'minecraft:ip_bans')); }
    async ipBansAdd(entries) { return this._normalizePlayerListResult(await this._call('server.ip_bans', 'minecraft:ip_bans/add', { add: this._ipBanEntries(entries) })); }
    async ipBansRemove(entries) { return this._normalizePlayerListResult(await this._call('server.ip_bans', 'minecraft:ip_bans/remove', { remove: this._ipBanEntries(entries) })); }
    async ipBansClear() { return this._normalizePlayerListResult(await this._call('server.ip_bans', 'minecraft:ip_bans/clear')); }

    settingsMethodKeys() {
        const keys = new Set();
        for (const m of this.client.availableMethods || []) {
            const n = normalizeName(m);
            const match = n.match(/^minecraft:serversettings\/([a-z0-9_]+)$/);
            if (match) keys.add(match[1]);
        }
        return Array.from(keys);
    }
}

function createSmpClient(options) {
    return new SmpClient(options);
}

function createSmpAdapter(options) {
    return new SmpAdapter(options);
}

module.exports = {
    supportsMsmpVersion,
    toMsmpMessage,
    isPlainMessage,
    SmpClient,
    SmpAdapter,
    createSmpClient,
    createSmpAdapter,
    normalizeName
};
