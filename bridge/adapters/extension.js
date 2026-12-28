'use strict';

/**
 * 第四层：扩展适配器（ExtensionAdapter）
 *
 * 复用官方 MSMP WebSocket 连接，识别并接入：
 * 1. 官方协议允许的“自定义命名空间”扩展（本面板约定 `4ypanel:*` 方法/通知）；
 * 2. 社区已知扩展：MSMP Enhanced（`msmpenhanced:command/run`、`command/suggest`）与
 *    msmp-console-mod（`console:send`），作为结构化命令执行/输出通道；
 * 3. 扩展可补齐的能力（世界天气读取、上床/起床事件、世界时间/天气事件、玩家内存态批量查询）。
 *
 * 所有方法名都来自 rpc.discover，不存在时自动忽略。
 */

const { createBridgeError, ERROR_CODES } = require('../errors');

const COMMAND_METHOD_CANDIDATES = [
    '4ypanel:command/run',
    '4ypanel:commands/run',
    'msmpenhanced:command/run',
    'console:send'
];
const WEATHER_METHOD_CANDIDATES = [
    '4ypanel:world/weather',
    '4ypanel:world/get_weather',
    '4ypanel:weather/get'
];
const WORLD_TIME_METHOD_CANDIDATES = [
    '4ypanel:world/time',
    '4ypanel:world/time/get',
    '4ypanel:world/state'
];
const PLAYERS_STATE_METHOD_CANDIDATES = [
    '4ypanel:players/state',
    '4ypanel:players/get_all',
    '4ypanel:players/state/all'
];
const BED_ENTER_NOTIFS = [
    '4ypanel:notification/player/bed_enter',
    '4ypanel:notification/players/bed_enter',
    'notification/4ypanel/player/bed_enter'
];
const BED_LEAVE_NOTIFS = [
    '4ypanel:notification/player/bed_leave',
    '4ypanel:notification/players/bed_leave',
    'notification/4ypanel/player/bed_leave'
];
const WORLD_TIME_NOTIFS = [
    '4ypanel:notification/world/time',
    '4ypanel:notification/world/time_changed',
    'notification/4ypanel/world/time'
];
const WORLD_WEATHER_NOTIFS = [
    '4ypanel:notification/world/weather',
    '4ypanel:notification/world/weather_changed',
    'notification/4ypanel/world/weather'
];
const PLAYER_EVENT_NOTIFS = {
    'player.chat': ['4ypanel:notification/player/chat', 'notification/4ypanel/player/chat'],
    'player.death': ['4ypanel:notification/player/death', 'notification/4ypanel/player/death'],
    'player.advancement': ['4ypanel:notification/player/advancement', 'notification/4ypanel/player/advancement']
};

function flattenComponent(component) {
    if (component === null || component === undefined) return '';
    if (typeof component === 'string') return component;
    if (typeof component === 'number' || typeof component === 'boolean') return String(component);
    if (Array.isArray(component)) return component.map(flattenComponent).join('');
    if (typeof component === 'object') {
        if (typeof component.text === 'string') {
            return component.text + (component.extra ? flattenComponent(component.extra) : '');
        }
        if (typeof component.literal === 'string') return component.literal;
        if (typeof component.translate === 'string') {
            if (typeof component.fallback === 'string') return component.fallback;
            if (Array.isArray(component.args)) return component.translate + ' ' + component.args.map(flattenComponent).join(' ');
            return component.translate;
        }
        if (component.content !== undefined) return flattenComponent(component.content);
        return '';
    }
    return String(component);
}

function flattenResult(res) {
    if (res === null || res === undefined) return '';
    if (typeof res === 'string') return res;
    if (Array.isArray(res)) return res.map(flattenComponent).filter(s => s !== '').join('\n');
    if (typeof res === 'object') {
        if (Array.isArray(res.messages)) return res.messages.map(flattenComponent).filter(s => s !== '').join('\n');
        if (res.messages !== undefined) return flattenResult(res.messages);
        if (typeof res.output === 'string') return res.output;
        if (typeof res.text === 'string') return res.text;
        if (res.result !== undefined) return flattenResult(res.result);
        if (typeof res.literal === 'string') return res.literal;
    }
    return String(res);
}

function normalizeWeatherName(value) {
    const s = String(value === null || value === undefined ? '' : (typeof value === 'object' ? (value.weather || value.type || '') : value)).trim().toLowerCase();
    if (!s) return null;
    if (s === 'storm' || s === 'thunderstorm' || s === 'thunder_storm') return 'thunder';
    if (['clear', 'rain', 'thunder'].includes(s)) return s;
    if (s.includes('thunder')) return 'thunder';
    if (s.includes('rain') || s.includes('snow')) return 'rain';
    if (s.includes('clear') || s.includes('sun')) return 'clear';
    return null;
}

class ExtensionAdapter {
    constructor(options = {}) {
        this.client = options.client;
        this.instanceId = options.instanceId || 'default';
        this.runtime = options.runtime || null;
        this.capabilities = new Set();
        this.commandMethod = null;
        this.weatherMethod = null;
        this.worldTimeMethod = null;
        this.playersStateMethod = null;
        this._notifHandlers = new Map(); // actualNotifName -> handler
        this._unsubNotification = null;
        this._unsubReconnect = null;
    }

    supportsMethod(name) {
        return !!(this.client && this.client.hasMethod(name));
    }

    supportsNotification(name) {
        return !!(this.client && this.client.hasNotification(name));
    }

    _resolveMethod(candidates) {
        if (!this.client) return null;
        for (const candidate of candidates) {
            if (this.client.hasMethod(candidate)) {
                // 返回 rpc.discover 中的真实方法名（保留可能存在的尾部斜杠形式）
                for (const actual of this.client.availableMethods) {
                    if (String(actual).replace(/\/+$/, '') === candidate.replace(/\/+$/, '')) return actual;
                }
                return candidate;
            }
        }
        return null;
    }

    _resolveNotification(candidates) {
        if (!this.client) return null;
        for (const candidate of candidates) {
            if (this.client.hasNotification(candidate)) {
                for (const actual of this.client.availableNotifications) {
                    if (String(actual).replace(/\/+$/, '') === candidate.replace(/\/+$/, '')) return actual;
                }
                return candidate;
            }
        }
        return null;
    }

    computeCapabilities() {
        const caps = new Set();
        this.commandMethod = null;
        this.weatherMethod = null;
        this.worldTimeMethod = null;
        this.playersStateMethod = null;
        if (!this.client || !this.client.connected) {
            this.capabilities = caps;
            return caps;
        }
        this.commandMethod = this._resolveMethod(COMMAND_METHOD_CANDIDATES);
        this.weatherMethod = this._resolveMethod(WEATHER_METHOD_CANDIDATES);
        this.worldTimeMethod = this._resolveMethod(WORLD_TIME_METHOD_CANDIDATES);
        this.playersStateMethod = this._resolveMethod(PLAYERS_STATE_METHOD_CANDIDATES);

        if (this.weatherMethod) caps.add('world.weather.get');
        if (this.worldTimeMethod) caps.add('world.time.get');
        if (this.playersStateMethod) {
            for (const cap of ['players.position', 'players.health', 'players.game_mode.read', 'players.food', 'players.xp']) caps.add(cap);
        }
        if (this._resolveNotification(BED_ENTER_NOTIFS) || this._resolveNotification(BED_LEAVE_NOTIFS)) {
            caps.add('events.player.bed_events');
        }
        if (this._resolveNotification(WORLD_TIME_NOTIFS)) caps.add('events.world.time');
        if (this._resolveNotification(WORLD_WEATHER_NOTIFS)) caps.add('events.world.weather');
        for (const eventName of Object.keys(PLAYER_EVENT_NOTIFS)) {
            if (this._resolveNotification(PLAYER_EVENT_NOTIFS[eventName])) {
                const cap = eventName === 'player.chat' ? 'events.player.chat'
                    : eventName === 'player.death' ? 'events.player.death'
                        : 'events.player.advancement';
                caps.add(cap);
            }
        }
        this.capabilities = caps;
        return caps;
    }

    get supportsCommand() {
        return !!(this.commandMethod && this.client && this.client.connected);
    }

    bindNotifications() {
        if (this._unsubNotification || !this.client) return;
        this._unsubNotification = this.client.on('notification', (msg) => this._handleNotification(msg));
        this._unsubReconnect = this.client.on('reconnected', () => {
            this.computeCapabilities();
            if (this.runtime) this.runtime.invalidateCapabilities();
        });
    }

    _handleNotification(msg) {
        if (!msg || !this.runtime) return;
        const method = String(msg.method || '').replace(/\/+$/, '');
        const paramsRaw = msg.params;
        const paramsArray = Array.isArray(paramsRaw) ? paramsRaw : (paramsRaw !== undefined && paramsRaw !== null ? [paramsRaw] : []);
        const first = paramsArray.length ? paramsArray[0] : null;
        const now = Date.now();
        const emit = (eventName, payload) => {
            if (this.runtime && typeof this.runtime.emit === 'function') {
                this.runtime.emit(eventName, Object.assign({ instanceId: this.instanceId, at: now }, payload));
            }
        };
        const matchAny = (candidates) => {
            for (const c of candidates) {
                if (String(c).replace(/\/+$/, '') === method) return true;
            }
            return false;
        };
        if (matchAny(BED_ENTER_NOTIFS)) {
            const p = first && first.player ? first.player : first;
            const player = p && typeof p === 'object'
                ? { id: p.id || p.uuid || null, name: p.name || '' }
                : { id: null, name: String(p || '') };
            if (player.name) emit('player.bed_enter', { player });
            return;
        }
        if (matchAny(BED_LEAVE_NOTIFS)) {
            const p = first && first.player ? first.player : first;
            const player = p && typeof p === 'object'
                ? { id: p.id || p.uuid || null, name: p.name || '' }
                : { id: null, name: String(p || '') };
            if (player.name) emit('player.bed_leave', { player });
            return;
        }
        if (matchAny(WORLD_TIME_NOTIFS)) {
            const payload = first && typeof first === 'object' ? first : { time: first };
            emit('world.time', { time: payload.time !== undefined ? Number(payload.time) : null, day: payload.day !== undefined ? payload.day : null });
            return;
        }
        if (matchAny(WORLD_WEATHER_NOTIFS)) {
            const payload = first && typeof first === 'object' ? first : { weather: first };
            emit('world.weather', { weather: normalizeWeatherName(payload) || payload.weather || null });
            return;
        }
        for (const [eventName, candidates] of Object.entries(PLAYER_EVENT_NOTIFS)) {
            if (!matchAny(candidates)) continue;
            const rawPlayer = first && first.player ? first.player : first;
            const player = rawPlayer && typeof rawPlayer === 'object'
                ? { id: rawPlayer.id || rawPlayer.uuid || null, name: rawPlayer.name || '' }
                : { id: null, name: String(rawPlayer || '') };
            const payload = { player };
            if (first && typeof first === 'object') {
                if (first.message !== undefined) payload.message = first.message;
                if (first.reasonCode !== undefined) payload.reasonCode = first.reasonCode;
                if (first.reason !== undefined && payload.reasonCode === undefined) payload.reasonCode = first.reason;
                if (first.advancement !== undefined) payload.advancement = first.advancement;
            }
            emit(eventName, payload);
            return;
        }
    }

    async runCommand(command) {
        if (!this.supportsCommand) {
            throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '扩展命令通道不可用');
        }
        const res = await this.client.call(this.commandMethod, { command: String(command) });
        if (res && typeof res === 'object' && res.success === false) {
            return { ok: false, output: flattenResult(res) };
        }
        if (res && typeof res === 'object' && res.ok === false) {
            return { ok: false, output: flattenResult(res) };
        }
        return { ok: true, output: flattenResult(res) };
    }

    async getWeather() {
        if (!this.weatherMethod) {
            throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '当前扩展不支持天气读取', { capability: 'world.weather.get' });
        }
        const res = await this.client.call(this.weatherMethod);
        const weather = normalizeWeatherName(res);
        if (!weather) {
            throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '扩展返回的天气值无法解析', { capability: 'world.weather.get' });
        }
        return weather;
    }

    async getWorldTime() {
        if (!this.worldTimeMethod) {
            throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '当前扩展不支持世界时间读取', { capability: 'world.time.get' });
        }
        const res = await this.client.call(this.worldTimeMethod);
        let value = null;
        if (typeof res === 'number') value = res;
        else if (res && typeof res === 'object') {
            if (res.time !== undefined) value = Number(res.time);
            else if (res.daytime !== undefined) value = Number(res.daytime);
        }
        if (!Number.isFinite(value)) {
            throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '扩展返回的世界时间无法解析', { capability: 'world.time.get' });
        }
        return ((Math.trunc(value) % 24000) + 24000) % 24000;
    }

    async getPlayersState() {
        if (!this.playersStateMethod) {
            throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '当前扩展不支持玩家状态查询', { capability: 'players.position' });
        }
        const res = await this.client.call(this.playersStateMethod);
        const list = Array.isArray(res) ? res : (res && Array.isArray(res.players) ? res.players : []);
        return list.map(item => {
            if (!item || typeof item !== 'object') return null;
            const posRaw = item.pos || item.position;
            let pos = null;
            if (posRaw && typeof posRaw === 'object') {
                const x = Number(posRaw.x), y = Number(posRaw.y), z = Number(posRaw.z);
                if ([x, y, z].every(Number.isFinite)) pos = { x, y, z };
            } else if (Array.isArray(posRaw) && posRaw.length >= 3) {
                const [x, y, z] = posRaw.map(Number);
                if ([x, y, z].every(Number.isFinite)) pos = { x, y, z };
            }
            const dim = item.dimension !== undefined ? String(item.dimension).replace(/^minecraft:/i, '') : null;
            const health = item.health !== undefined ? Number(item.health) : null;
            const food = item.food !== undefined ? Number(item.food) : (item.foodLevel !== undefined ? Number(item.foodLevel) : null);
            const level = item.level !== undefined ? Number(item.level) : (item.xpLevel !== undefined ? Number(item.xpLevel) : null);
            const gm = item.gameMode !== undefined ? String(item.gameMode) : null;
            return {
                id: item.id || item.uuid || null,
                name: item.name || '',
                pos,
                dimension: dim,
                health: health !== null && Number.isFinite(health) ? health : null,
                gameMode: gm,
                food: food !== null && Number.isFinite(food) ? food : null,
                level: level !== null && Number.isFinite(level) ? level : null
            };
        }).filter(Boolean);
    }
}

function createExtensionAdapter(options) {
    return new ExtensionAdapter(options);
}

module.exports = {
    ExtensionAdapter,
    createExtensionAdapter,
    flattenComponent,
    flattenResult,
    normalizeWeatherName,
    COMMAND_METHOD_CANDIDATES,
    WEATHER_METHOD_CANDIDATES,
    WORLD_TIME_METHOD_CANDIDATES,
    PLAYERS_STATE_METHOD_CANDIDATES
};
