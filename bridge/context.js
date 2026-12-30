'use strict';

/**
 * 卷轴沙盒语义 API（Bridge API v1）。
 *
 * 兼容层是卷轴与 MC 实例之间的唯一通道：
 * - 卷轴可见的只有语义 API（events/players/world/server/messages/commands）+ 能力查询；
 * - 不暴露 sendCommand / onLog / raw 等直通接口；
 * - 语法差异由 translate 层翻译，能力缺失抛结构化 BridgeError。
 */

const { BRIDGE_API_VERSION, createBridgeError, ERROR_CODES } = require('./errors');
const caps = require('./capabilities');
const cmds = require('./translate/commands');
const { serializeContent } = require('./translate/text');
const { EVENT_NAMES, EVENT_CAPABILITY } = require('./translate/events');

/** 旧式 API：必须从卷轴上下文中移除（旧卷轴已在校验阶段被拒绝） */
const LEGACY_KEYS = Object.freeze([
    'sendCommand',
    'onLog',
    'onChat',
    'onDeath',
    'onAdvancement',
    'onPlayerJoin',
    'onPlayerQuit',
    'onServerStart',
    'onServerStop',
    'onEvent',
    'emitEvent',
    'broadcast',
    'sendMessage',
    'sendActionBar',
    'sendTitle',
    'playSound',
    'sendRichMessage',
    'sendButton',
    'sendPagedMessages',
    'silenceCommandFeedback',
    'getOnlinePlayers',
    'isServerRunning',
    'getMcVersion',
    'isModernVersion',
    'adaptCommand',
    'registerCommand',
    'registerCommands'
]);

function applySemanticApi(ctx, deps) {
    const { runtime, holder, instanceId, scrollId, manifest } = deps;
    const baseRegisterCommand = typeof ctx.registerCommand === 'function' ? ctx.registerCommand : null;

    for (const key of LEGACY_KEYS) {
        try { delete ctx[key]; } catch (_) {}
    }

    const mcVersion = () => runtime.getMcVersion();
    const ensure = (capId) => runtime.requireCapability(capId);
    const runCommand = async (command) => {
        const ok = await runtime.executeCommand(command);
        if (!ok) {
            throw createBridgeError(ERROR_CODES.SERVER_NOT_READY, `服务器未就绪或指令被限流（${String(command).slice(0, 48)}）`);
        }
        return true;
    };
    const targetStr = (target) => {
        try { return cmds.targetToString(target); }
        catch (err) { throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, err.message); }
    };
    const cleanPlayerName = (player) => {
        const raw = typeof player === 'string' ? player : (player && typeof player === 'object' ? (player.name || player.id) : '');
        const name = String(raw || '').trim();
        if (!name) throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, '缺少玩家名');
        if (name.startsWith('@')) throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, 'players.* 需要具体玩家名/UUID，不接受选择器');
        if (!/^[A-Za-z0-9_.-]{1,40}$/.test(name)) throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, `无效的玩家名: ${name}`);
        return name;
    };

    ctx.api = Object.freeze({ version: BRIDGE_API_VERSION });

    ctx.mc = {
        get version() { return runtime.getMcVersion(); },
        get loader() { return runtime.getLoader(); },
        get core() { return runtime.getCore(); },
        get protocol() {
            const state = runtime.getState();
            const detected = state && (state.detectedVersion || state.versionInfo);
            return detected && detected.protocol !== undefined ? detected.protocol : null;
        },
        atLeast(v) {
            const cmp = caps.compareVersions(runtime.getMcVersion(), v);
            return cmp !== null && cmp >= 0;
        }
    };

    const capabilityApi = {
        has(id) {
            if (!caps.isCapabilityKnown(id)) return false;
            return runtime.getCapabilities().has(id);
        },
        list() {
            return Array.from(runtime.getCapabilities());
        },
        missing(ids = []) {
            const list = Array.isArray(ids) ? ids : [ids];
            return caps.missingCapabilities(list, runtime.getCapabilities());
        },
        require(ids) {
            const missing = capabilityApi.missing(ids);
            if (missing.length) {
                throw createBridgeError(
                    ERROR_CODES.CAPABILITY_UNAVAILABLE,
                    `缺少必需能力: ${missing.join(', ')}`,
                    { capability: missing[0], details: { missing } }
                );
            }
            return true;
        }
    };
    ctx.capabilities = capabilityApi;

    ctx.events = {
        on(name, handler) {
            if (!EVENT_NAMES.includes(name)) {
                throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, `未知事件名: ${name}`);
            }
            if (typeof handler !== 'function') {
                throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, '事件处理器必须是函数');
            }
            const capId = EVENT_CAPABILITY[name];
            // 能力可能在桥连接/采样器部署后才解锁（卷轴通常在启动早期加载）：
            // 事件监听始终注册，仅在当前不可用时标记 unavailable 供面板提示，避免永久丢失监听。
            if (capId && !runtime.hasCapability(capId)) {
                runtime.markEventUnavailable(name);
            }
            return runtime.on(name, handler, scrollId);
        },
        once(name, handler) {
            if (typeof handler !== 'function') {
                throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, '事件处理器必须是函数');
            }
            let off = () => {};
            let fired = false;
            const wrapped = (payload) => {
                if (fired) return;
                fired = true;
                try { off(); } catch (_) {}
                return handler(payload);
            };
            off = this.on(name, wrapped);
            return off;
        }
    };

    ctx.players = {
        async list() {
            return runtime.listPlayers();
        },
        async get(player) {
            const name = cleanPlayerName(player);
            const onlineNames = runtime.getOnlineNames();
            const online = onlineNames.some(n => String(n).toLowerCase() === name.toLowerCase());
            const base = {
                id: runtime.resolveUuid(name),
                name,
                pos: null,
                dimension: null,
                health: null,
                gameMode: null,
                food: null,
                level: null,
                online
            };
            const canState = online && (
                runtime.hasCapability('players.position') ||
                runtime.hasCapability('players.health') ||
                runtime.hasCapability('players.game_mode.read') ||
                runtime.hasCapability('players.food') ||
                runtime.hasCapability('players.xp')
            );
            if (canState && typeof runtime.getPlayerState === 'function') {
                const extra = await runtime.getPlayerState(name).catch(() => null);
                if (extra && typeof extra === 'object') {
                    if (extra.pos !== undefined && extra.pos !== null) base.pos = extra.pos;
                    if (extra.dimension !== undefined && extra.dimension !== null) base.dimension = extra.dimension;
                    if (extra.health !== undefined && extra.health !== null) base.health = extra.health;
                    if (extra.gameMode !== undefined && extra.gameMode !== null) base.gameMode = extra.gameMode;
                    if (extra.food !== undefined && extra.food !== null) base.food = extra.food;
                    if (extra.level !== undefined && extra.level !== null) base.level = extra.level;
                }
            }
            return base;
        },
        async has(player) {
            const name = cleanPlayerName(player).toLowerCase();
            const list = await ctx.players.list();
            return list.some(p => String(p.name || '').toLowerCase() === name || (p.id && String(p.id).toLowerCase() === name));
        },
        async onlineCount() {
            const list = await ctx.players.list();
            return list.length;
        },
        async clearInventory(player) {
            ensure('players.clear_inventory');
            const name = cleanPlayerName(player);
            try { return await runCommand(cmds.clearInventoryCommand(name)); }
            catch (err) { throw toBridgeArg(err); }
        },
        async countItem(player, item) {
            ensure('players.count_item');
            const name = cleanPlayerName(player);
            let command;
            try { command = cmds.clearItemCommand(name, item, 0); }
            catch (err) { throw toBridgeArg(err); }
            const res = await runtime.executeCommandWithOutput(command, { capability: 'players.count_item' });
            const text = String(res.output || '');
            const clean = text.replace(/\[[^\]]*\]/g, ' ');
            const m = clean.match(/(?:Found|Removed|找到|移除|清除|拥有)\s*(\d+)/i);
            if (m) return Number(m[1]);
            if (/No items|没有找到|未找到|没有匹配/i.test(clean)) return 0;
            const nums = clean.match(/\d+/g);
            return nums && nums.length ? Number(nums[0]) : 0;
        },
        async removeItem(player, item, count = 1) {
            ensure('players.remove_item');
            const name = cleanPlayerName(player);
            try { return await runCommand(cmds.clearItemCommand(name, item, Math.max(1, Math.floor(Number(count) || 1)))); }
            catch (err) { throw toBridgeArg(err); }
        },
        async addExperience(player, levels) {
            ensure('players.xp.add');
            const name = cleanPlayerName(player);
            try { return await runCommand(cmds.xpAddLevelsCommand(name, levels)); }
            catch (err) { throw toBridgeArg(err); }
        },
        async clearEffects(player) {
            ensure('players.clear_effects');
            const name = cleanPlayerName(player);
            try { return await runCommand(cmds.clearEffectsCommand(name)); }
            catch (err) { throw toBridgeArg(err); }
        },
        async setSpawn(player, pos) {
            ensure('players.spawnpoint');
            const name = cleanPlayerName(player);
            try { return await runCommand(cmds.spawnpointCommand(name, pos)); }
            catch (err) { throw toBridgeArg(err); }
        },
        async stats(player) {
            ensure('players.stats');
            const name = cleanPlayerName(player);
            return runtime.readPlayerStats(name);
        },
        async give(player, item, count = 1) {
            ensure('players.give');
            const name = cleanPlayerName(player);
            try { return await runCommand(cmds.giveCommand(name, item, count)); }
            catch (err) { throw toBridgeArg(err); }
        },
        async teleport(player, destination) {
            ensure('players.teleport');
            const name = cleanPlayerName(player);
            try { return await runCommand(cmds.teleportCommand(name, destination)); }
            catch (err) { throw toBridgeArg(err); }
        },
        async kick(player, message) {
            ensure('players.kick');
            const name = cleanPlayerName(player);
            try { return await runtime.kickPlayer(name, message); }
            catch (err) { throw toBridgeArg(err); }
        },
        async effect(player, effectId, options = {}) {
            ensure('players.effect');
            const name = cleanPlayerName(player);
            try { return await runCommand(cmds.effectCommand(name, effectId, options, mcVersion())); }
            catch (err) { throw toBridgeArg(err); }
        },
        async damage(player, amount, options = {}) {
            ensure('players.damage');
            const name = cleanPlayerName(player);
            try { return await runCommand(cmds.damagePlayerCommand(name, amount, options)); }
            catch (err) { throw toBridgeArg(err); }
        },
        async setGameMode(player, mode) {
            ensure('players.game_mode');
            const name = cleanPlayerName(player);
            try { return await runCommand(cmds.gameModeCommand(name, mode)); }
            catch (err) { throw toBridgeArg(err); }
        }
    };

    ctx.world = {
        time: {
            async get() {
                ensure('world.time.get');
                if (typeof runtime.getWorldTime === 'function') return runtime.getWorldTime();
                throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '当前实例暂无可用的世界时间数据源', { capability: 'world.time.get' });
            },
            async set(ticks) {
                ensure('world.time.set');
                try { return await runCommand(cmds.timeSetCommand(ticks)); }
                catch (err) { throw toBridgeArg(err); }
            },
            async add(ticks) {
                ensure('world.time.add');
                try { return await runCommand(cmds.timeAddCommand(ticks)); }
                catch (err) { throw toBridgeArg(err); }
            },
            async setDay() {
                ensure('world.time.set');
                try { return await runCommand(cmds.timeSetCommand(1000)); }
                catch (err) { throw toBridgeArg(err); }
            },
            async setNight() {
                ensure('world.time.set');
                try { return await runCommand(cmds.timeSetCommand(13000)); }
                catch (err) { throw toBridgeArg(err); }
            },
            async isDay() {
                ensure('world.time.get');
                const t = await runtime.getWorldTime();
                return t >= 0 && t < 12000;
            }
        },
        weather: {
            async get() {
                ensure('world.weather.get');
                if (typeof runtime.getWeather === 'function') return runtime.getWeather();
                throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '当前实例暂无可用的天气数据源', { capability: 'world.weather.get' });
            },
            async set(state) {
                ensure('world.weather.set');
                try { return await runCommand(cmds.weatherCommand(state)); }
                catch (err) { throw toBridgeArg(err); }
            }
        },
        async gamerules() {
            ensure('world.gamerules.get');
            return await runtime.getGamerules();
        },
        async getGamerule(key) {
            ensure('world.gamerules.get');
            const all = await ctx.world.gamerules();
            return all && Object.prototype.hasOwnProperty.call(all, key) ? all[key] : undefined;
        },
        async setGamerule(key, value) {
            ensure('world.gamerules.set');
            try { return await runtime.setGamerule(key, value); }
            catch (err) { throw toBridgeArg(err); }
        },
        async clearItems() {
            ensure('world.clear_items');
            try { return await runCommand(cmds.clearItemsCommand(mcVersion())); }
            catch (err) { throw toBridgeArg(err); }
        },
        entities: {
            async spawn(type, pos, options = {}) {
                ensure('world.entities.spawn');
                try { return await runtime.spawnEntity(type, pos, options); }
                catch (err) { throw toBridgeArg(err); }
            },
            async query(selector, options = {}) {
                ensure('world.entities.query');
                try { return await runtime.queryEntity(selector, options); }
                catch (err) { throw toBridgeArg(err); }
            },
            async remove(selector, options = {}) {
                ensure('world.entities.remove');
                try { return await runtime.removeEntities(selector, options); }
                catch (err) { throw toBridgeArg(err); }
            },
            async mount(rider, vehicle, options = {}) {
                ensure('world.entities.mount');
                try { return await runtime.mountEntity(rider, vehicle, options); }
                catch (err) { throw toBridgeArg(err); }
            },
            async effect(selector, effectId, options = {}) {
                ensure('world.entities.effect');
                try { return await runtime.effectEntity(selector, effectId, options); }
                catch (err) { throw toBridgeArg(err); }
            }
        },
        chunks: {
            async forceLoad(pos, options = {}) {
                ensure('world.chunks.forceload');
                try { return await runtime.forceLoadChunk(pos, options); }
                catch (err) { throw toBridgeArg(err); }
            },
                async release(pos, options = {}) {
                ensure('world.chunks.forceload');
                try { return await runtime.releaseChunk(pos, options); }
                catch (err) { throw toBridgeArg(err); }
            },
            async isForceLoaded(pos, options = {}) {
                ensure('world.chunks.forceload');
                try { return await runtime.isChunkForceLoaded(pos, options); }
                catch (err) { throw toBridgeArg(err); }
            }
        },
        terrain: {
            async findSurface(center, options = {}) {
                ensure('world.terrain.findSurface');
                try { return await runtime.findSurface(center, options); }
                catch (err) { throw toBridgeArg(err); }
            }
        },
        bossbar: {
            async show(id, title, options = {}) {
                ensure('world.bossbar');
                try { return await runtime.bossbarShow(id, title, options); }
                catch (err) { throw toBridgeArg(err); }
            },
            async update(id, options = {}) {
                ensure('world.bossbar');
                try { return await runtime.bossbarUpdate(id, options); }
                catch (err) { throw toBridgeArg(err); }
            },
            async clear(id) {
                ensure('world.bossbar');
                try { return await runtime.bossbarClear(id); }
                catch (err) { throw toBridgeArg(err); }
            }
        },
        scoreboard: {
            async addObjective(objective, criterion = 'dummy') {
                ensure('scoreboard.write');
                try { return await runCommand(cmds.scoreboardAddObjectiveCommand(objective, criterion)); }
                catch (err) { throw toBridgeArg(err); }
            },
            async removeObjective(objective) {
                ensure('scoreboard.write');
                try { return await runCommand(cmds.scoreboardRemoveObjectiveCommand(objective)); }
                catch (err) { throw toBridgeArg(err); }
            },
            async setScore(objective, entry, value) {
                ensure('scoreboard.write');
                try { return await runCommand(cmds.scoreboardSetScoreCommand(objective, entry, value)); }
                catch (err) { throw toBridgeArg(err); }
            },
            async getScore(objective, entry) {
                ensure('scoreboard.read');
                let command;
                try { command = cmds.scoreboardGetScoreCommand(objective, entry); }
                catch (err) { throw toBridgeArg(err); }
                const res = await runtime.executeCommandWithOutput(command, { capability: 'scoreboard.read' });
                const clean = String(res.output || '').replace(/\[[^\]]*\]/g, ' ');
                const matches = clean.match(/-?\d+/g);
                if (!matches || !matches.length) return null;
                return Number(matches[matches.length - 1]);
            },
            async resetScore(objective, entry) {
                ensure('scoreboard.write');
                try { return await runCommand(cmds.scoreboardResetScoreCommand(objective, entry)); }
                catch (err) { throw toBridgeArg(err); }
            },
            async enableTrigger(objective, entry) {
                ensure('scoreboard.write');
                try { return await runCommand(cmds.scoreboardEnableTriggerCommand(objective, entry)); }
                catch (err) { throw toBridgeArg(err); }
            }
        },
        teams: {
            async create(name) {
                ensure('teams.write');
                try { return await runCommand(cmds.teamCreateCommand(name)); }
                catch (err) { throw toBridgeArg(err); }
            },
            async remove(name) {
                ensure('teams.write');
                try { return await runCommand(cmds.teamRemoveCommand(name)); }
                catch (err) { throw toBridgeArg(err); }
            },
            async setPrefix(name, content) {
                ensure('teams.write');
                try { return await runCommand(cmds.teamSetPrefixCommand(name, content, mcVersion())); }
                catch (err) { throw toBridgeArg(err); }
            },
            async setSuffix(name, content) {
                ensure('teams.write');
                try { return await runCommand(cmds.teamSetSuffixCommand(name, content, mcVersion())); }
                catch (err) { throw toBridgeArg(err); }
            },
            async setColor(name, color) {
                ensure('teams.write');
                try { return await runCommand(cmds.teamSetColorCommand(name, color)); }
                catch (err) { throw toBridgeArg(err); }
            },
            async join(team, player) {
                ensure('teams.write');
                try { return await runCommand(cmds.teamJoinCommand(team, player)); }
                catch (err) { throw toBridgeArg(err); }
            },
            async leave(player) {
                ensure('teams.write');
                try { return await runCommand(cmds.teamLeaveCommand(player)); }
                catch (err) { throw toBridgeArg(err); }
            }
        }
    };

    ctx.server = {
        async status() {
            ensure('server.status');
            return await runtime.getServerStatus();
        },
        async save(flush = true) {
            ensure('server.save');
            return await runtime.saveServer(flush !== false);
        },
        async stop() {
            ensure('server.stop');
            return await runtime.stopServer();
        },
        async settings() {
            ensure('server.settings');
            return await runtime.getServerSettings();
        },
        async setSetting(key, value) {
            ensure('server.settings');
            return await runtime.setServerSetting(key, value);
        },
        async broadcast(content) {
            ensure('messages.send');
            return await ctx.messages.send('@a', content);
        },
        async getSetting(key) {
            ensure('server.settings');
            return await runtime.getServerSetting(key);
        },
        allowlist: {
            async list() { ensure('server.allowlist'); return await runtime.getAllowlist(); },
            async add(players) { ensure('server.allowlist'); return await runtime.addAllowlist(players); },
            async remove(players) { ensure('server.allowlist'); return await runtime.removeAllowlist(players); },
            async clear() { ensure('server.allowlist'); return await runtime.clearAllowlist(); },
            async enable() { ensure('server.allowlist'); return await runtime.setAllowlistEnabled(true); },
            async disable() { ensure('server.allowlist'); return await runtime.setAllowlistEnabled(false); }
        },
        operators: {
            async list() { ensure('server.operators'); return await runtime.getOperators(); },
            async add(players) { ensure('server.operators'); return await runtime.addOperators(players); },
            async remove(players) { ensure('server.operators'); return await runtime.removeOperators(players); },
            async clear() { ensure('server.operators'); return await runtime.clearOperators(); }
        },
        bans: {
            async list() { ensure('server.bans'); return await runtime.getBans(); },
            async add(entries) { ensure('server.bans'); return await runtime.addBans(entries); },
            async remove(entries) { ensure('server.bans'); return await runtime.removeBans(entries); },
            async clear() { ensure('server.bans'); return await runtime.clearBans(); }
        },
        ipBans: {
            async list() { ensure('server.ip_bans'); return await runtime.getIpBans(); },
            async add(entries) { ensure('server.ip_bans'); return await runtime.addIpBans(entries); },
            async remove(entries) { ensure('server.ip_bans'); return await runtime.removeIpBans(entries); },
            async clear() { ensure('server.ip_bans'); return await runtime.clearIpBans(); }
        }
    };

    ctx.messages = {
        async send(target, content) {
            ensure('messages.send');
            try {
                return await runtime.sendMessage(target, content, { overlay: false });
            } catch (err) { throw toBridgeArg(err); }
        },
        async actionbar(target, content) {
            ensure('messages.actionbar');
            try {
                return await runtime.sendMessage(target, content, { overlay: true });
            } catch (err) { throw toBridgeArg(err); }
        },
        async title(target, options = {}) {
            ensure('messages.title');
            try {
                const list = cmds.titleCommand(target, options, mcVersion());
                for (const command of list) await runCommand(command);
                return true;
            } catch (err) { throw toBridgeArg(err); }
        },
        async sound(target, soundId, options = {}) {
            ensure('messages.sound');
            try {
                return await runCommand(cmds.soundCommand(target, soundId, options));
            } catch (err) { throw toBridgeArg(err); }
        },
        async broadcast(content) {
            ensure('messages.send');
            return await ctx.messages.send('@a', content);
        },
        async dialog(player, dialogSpec) {
            ensure('ui.dialog');
            try {
                return await runCommand(cmds.dialogShowCommand(player, dialogSpec));
            } catch (err) { throw toBridgeArg(err); }
        }
    };

    ctx.commands = {
        register(entry) {
            ensure('commands.register');
            if (typeof baseRegisterCommand !== 'function') {
                throw createBridgeError(ERROR_CODES.INTERNAL, '命令注册未就绪');
            }
            return baseRegisterCommand(entry);
        }
    };

    // ==================== 调试遥测：记录卷轴 API 调用（供面板调试台/兼容层优化） ====================
    if (runtime && typeof runtime.recordApi === 'function') {
        const summarizeArg = (arg) => {
            try {
                if (typeof arg === 'function') return '[Function]';
                if (typeof arg === 'string') return arg.length > 80 ? arg.slice(0, 80) + '…' : arg;
                if (arg === undefined) return 'undefined';
                if (arg === null) return null;
                if (typeof arg !== 'object') return arg;
                const str = JSON.stringify(arg, (k, v) => {
                    if (typeof v === 'function') return '[Function]';
                    if (typeof v === 'string' && v.length > 120) return v.slice(0, 120) + '…';
                    return v;
                });
                return str && str.length > 180 ? str.slice(0, 180) + '…' : (str === undefined ? String(arg) : str);
            } catch (_) { return String(arg); }
        };
        const summarizeResult = (res) => {
            try {
                if (res === undefined) return 'undefined';
                if (res === null) return 'null';
                if (typeof res === 'function') return '[Function]';
                if (typeof res === 'string') return res.length > 80 ? res.slice(0, 80) + '…' : res;
                if (typeof res === 'number' || typeof res === 'boolean') return String(res);
                if (Array.isArray(res)) return `[${res.length} items]`;
                if (typeof res === 'object') {
                    const keys = Object.keys(res);
                    const str = JSON.stringify(res, (k, v) => (typeof v === 'function' ? '[Function]' : (typeof v === 'string' && v.length > 100 ? v.slice(0, 100) + '…' : v)));
                    return str && str.length > 140 ? str.slice(0, 140) + '…' : (str || ('{object:' + keys.length + '}'));
                }
                return String(res);
            } catch (_) { return '[unserializable]'; }
        };
        const wrapNamespace = (target, prefix) => {
            if (!target || typeof target !== 'object') return;
            for (const key of Object.keys(target)) {
                const val = target[key];
                if (typeof val === 'function') {
                    const methodName = `${prefix}.${key}`;
                    const orig = val;
                    target[key] = function (...args) {
                        const started = Date.now();
                        const argsSummary = args.map(summarizeArg).join(', ').slice(0, 240);
                        try {
                            const ret = orig.apply(target, args);
                            if (ret && typeof ret.then === 'function') {
                                return ret.then(
                                    (res) => { runtime.recordApi(scrollId, methodName, argsSummary, true, summarizeResult(res), null, Date.now() - started); return res; },
                                    (err) => {
                                        const code = err && err.code ? err.code : (err && err.message ? err.message : 'error');
                                        runtime.recordApi(scrollId, methodName, argsSummary, false, null, code, Date.now() - started);
                                        throw err;
                                    }
                                );
                            }
                            runtime.recordApi(scrollId, methodName, argsSummary, true, summarizeResult(ret), null, Date.now() - started);
                            return ret;
                        } catch (err) {
                            const code = err && err.code ? err.code : (err && err.message ? err.message : 'error');
                            runtime.recordApi(scrollId, methodName, argsSummary, false, null, code, Date.now() - started);
                            throw err;
                        }
                    };
                } else if (val && typeof val === 'object' && !Array.isArray(val)) {
                    wrapNamespace(val, `${prefix}.${key}`);
                }
            }
        };
        for (const ns of ['events', 'players', 'world', 'server', 'messages', 'commands', 'files']) {
            wrapNamespace(ctx[ns], ns);
        }
    }

    return ctx;
}

function toBridgeArg(err) {
    if (err && err.name === 'BridgeError') return err;
    return createBridgeError(ERROR_CODES.INVALID_ARGUMENT, err && err.message ? err.message : String(err));
}

module.exports = {
    applySemanticApi,
    LEGACY_KEYS
};
