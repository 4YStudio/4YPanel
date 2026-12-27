/**
 * 4YPanel - 卷轴引擎 (Scroll Engine)
 * 轻量、免侵入的 Minecraft 控制台事件驱动与自动化脚本系统
 * 
 * 核心设计架构：
 * 1. 实例级隔离：卷轴存放于各 MC 实例目录 instances/<instanceId>/scrolls/，互不干扰；
 * 2. 独立事件总线：日志、进出服、聊天、死亡事件按 instanceId 精准路由分发；
 * 3. 独立上下文沙盒：指令下发、定时器调度、持久化存储 (.storage/) 均与实例严格绑定；
 * 4. 平滑兼容与迁移：启动时自动将根目录历史卷轴平滑迁移至 default 实例。
 */
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const multer = require('multer');
const axios = require('axios');
const { adaptCommand, normalizeMinecraftLogLine, getServerVersion } = require('./mc-compat.js');

function sanitizeScrollId(raw) {
    if (typeof raw !== 'string') return null;
    const id = raw.trim();
    if (!id || id === '.' || id === '..' || id.startsWith('.') || id.length > 128) return null;
    if (/[\/\\\0]/.test(id)) return null;
    if (id !== path.basename(id)) return null;
    return id;
}

function isPathWithin(target, parent, allowEqual = false) {
    const rel = path.relative(path.resolve(parent), path.resolve(target));
    if (rel === '') return allowEqual;
    return !rel.startsWith('..') && !path.isAbsolute(rel);
}

function extractZipSafely(zip, destDir) {
    const base = path.resolve(destDir);
    for (const entry of zip.getEntries()) {
        const rawName = String(entry.entryName || '');
        if (!rawName || rawName.includes('\0')) throw new Error('ZIP 包含非法条目路径');
        const normalized = rawName.replace(/\\/g, '/');
        if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
            throw new Error(`ZIP 包含绝对路径条目: ${rawName}`);
        }
        const target = path.resolve(base, normalized);
        if (!isPathWithin(target, base, true)) {
            throw new Error(`ZIP 包含路径穿越条目: ${rawName}`);
        }
    }
    zip.extractAllTo(destDir, true);
}

/**
 * 卷轴系统实例级默认设置
 * commandFeedback:
 *   - 'auto'   智能模式：仅当本实例存在已启用的卷轴时才静默指令反馈（默认，兼容插件/模组服）
 *   - 'silent' 始终静默：无论是否安装卷轴都下发 gamerule sendCommandFeedback false（旧版行为）
 *   - 'native' 交由服务器管理：面板完全不修改该 gamerule
 */
const DEFAULT_SETTINGS = {
    commandFeedback: 'auto',
    // 面板是否曾主动下发过 sendCommandFeedback false（用于安全回滚，不影响管理员手动配置）
    panelSilenced: false,
    // 是否已完成「旧版本无条件静默」的一次性纠偏
    legacyHealed: false
};
const VALID_FEEDBACK_MODES = ['auto', 'silent', 'native'];

class ScrollEngine {
    constructor(options = {}) {
        this.projectRoot = options.projectRoot || process.cwd();
        this.instancesDir = options.instancesDir || path.join(this.projectRoot, 'instances');
        this.getInstanceDir = options.getInstanceDir || ((id) => path.join(this.instancesDir, id));
        this.getInstances = options.getInstances || (() => []);
        this.instancesState = options.instancesState || null;
        this.getActiveInstanceId = options.getActiveInstanceId || (() => 'default');
        this.appendLog = options.appendLog || null;
        this.io = options.io || null;
        this.getMcVersion = options.getServerVersion || ((iid, state) => getServerVersion(this.resolveInstanceDir(iid), state));

        // 临时上传目录
        this.tmpUploadDir = path.join(this.projectRoot, 'data', 'tmp_uploads');
        if (!fs.existsSync(this.tmpUploadDir)) fs.mkdirSync(this.tmpUploadDir, { recursive: true });

        /**
         * 实例级卷轴与事件容器映射:
         * instanceId -> {
         *   instanceId: string,
         *   scrollsDir: string,
         *   storageDir: string,
         *   scrolls: Map<scrollId, ScrollRecord>,
         *   eventListeners: { playerJoin, playerQuit, chat, death, log, serverStart, serverStop }
         * }
         */
        this.instanceHolders = new Map();
    }

    /**
     * 获取指定实例的根目录
     */
    resolveInstanceDir(instanceId) {
        if (typeof this.getInstanceDir === 'function') {
            const dir = this.getInstanceDir(instanceId);
            if (dir) return dir;
        }
        return path.join(this.instancesDir, instanceId);
    }

    /**
     * 获取指定实例的卷轴存储目录: instances/<instanceId>/scrolls
     */
    getInstanceScrollsDir(instanceId) {
        const instDir = this.resolveInstanceDir(instanceId);
        return path.join(instDir, 'scrolls');
    }

    /**
     * 获取指定实例的卷轴持久化存储目录: instances/<instanceId>/scrolls/.storage
     */
    getInstanceStorageDir(instanceId) {
        return path.join(this.getInstanceScrollsDir(instanceId), '.storage');
    }

    /**
     * 卷轴系统实例级设置文件: instances/<instanceId>/scrolls/settings.json
     */
    getInstanceSettingsFile(instanceId) {
        return path.join(this.getInstanceScrollsDir(instanceId), 'settings.json');
    }

    /**
     * 读取实例的卷轴系统设置（缺省值自动补齐）
     */
    getInstanceSettings(instanceId) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const file = this.getInstanceSettingsFile(iid);
        let stored = {};
        try {
            if (fs.existsSync(file)) {
                const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
                if (parsed && typeof parsed === 'object') stored = parsed;
            }
        } catch (e) {
            console.warn(`[ScrollEngine:${iid}] 读取卷轴设置失败，已回退默认值:`, e.message);
        }
        const merged = { ...DEFAULT_SETTINGS, ...stored };
        if (!VALID_FEEDBACK_MODES.includes(merged.commandFeedback)) {
            merged.commandFeedback = DEFAULT_SETTINGS.commandFeedback;
        }
        return merged;
    }

    /**
     * 保存实例的卷轴系统设置（仅接受受支持的字段与取值）
     */
    saveInstanceSettings(instanceId, patch = {}) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const settings = this.getInstanceSettings(iid);

        if (patch && typeof patch === 'object') {
            if (patch.commandFeedback !== undefined && VALID_FEEDBACK_MODES.includes(patch.commandFeedback)) {
                settings.commandFeedback = patch.commandFeedback;
            }
        }

        const file = this.getInstanceSettingsFile(iid);
        try {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, JSON.stringify(settings, null, 2), 'utf8');
        } catch (e) {
            console.error(`[ScrollEngine:${iid}] 保存卷轴设置失败:`, e.message);
        }
        return settings;
    }

    /**
     * 写入内部状态标记（panelSilenced / legacyHealed），不改变用户可见的策略
     */
    setInstanceRuntimeFlags(instanceId, flags = {}) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const settings = this.getInstanceSettings(iid);
        let changed = false;
        Object.keys(flags).forEach((k) => {
            if (flags[k] !== undefined && !!settings[k] !== !!flags[k]) {
                settings[k] = !!flags[k];
                changed = true;
            }
        });
        if (!changed) return settings;

        const file = this.getInstanceSettingsFile(iid);
        try {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, JSON.stringify(settings, null, 2), 'utf8');
        } catch (e) {
            console.error(`[ScrollEngine:${iid}] 写入卷轴运行标记失败:`, e.message);
        }
        return settings;
    }

    /**
     * 统计实例内已启用的卷轴数量
     */
    countEnabledScrolls(instanceId) {
        try {
            return this.getAllScrolls(instanceId).filter(s => s.enabled).length;
        } catch (e) {
            return 0;
        }
    }

    /**
     * 判断当前实例是否应当静默控制台指令反馈
     * - silent: 始终静默
     * - auto:   仅当存在已启用卷轴时静默（无卷轴时完全不影响服务器，插件/模组保持原版行为）
     * - native: 交给服务器自身管理，面板不干预
     */
    shouldSilenceCommandFeedback(instanceId) {
        const settings = this.getInstanceSettings(instanceId);
        if (settings.commandFeedback === 'native') return false;
        if (settings.commandFeedback === 'silent') return true;
        return this.countEnabledScrolls(instanceId) > 0;
    }

    /**
     * 按当前策略把 gamerule sendCommandFeedback 应用（或恢复）到实例进程
     * 返回 { applied, silenced, restored, mode, reason }
     */
    applyCommandFeedback(instanceId) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const holder = this.getOrCreateHolder(iid);
        const settings = this.getInstanceSettings(iid);
        const mode = settings.commandFeedback;

        const state = this.instancesState ? (this.instancesState.get ? this.instancesState.get(iid) : this.instancesState[iid]) : null;
        const canWrite = !!(state && state.process && !state.process.killed && state.process.stdin);

        const shouldSilence = this.shouldSilenceCommandFeedback(iid);

        if (shouldSilence) {
            if (!canWrite) {
                return { applied: false, silenced: false, mode, reason: 'server_not_running' };
            }
            this.sendCommand(iid, 'gamerule sendCommandFeedback false');
            holder.commandFeedbackSilenced = true;
            this.setInstanceRuntimeFlags(iid, { panelSilenced: true, legacyHealed: true });
            return { applied: true, silenced: true, mode, reason: 'scrolls_present' };
        }

        // 无需静默：只要面板此前下发过静默，就安全回滚为 true（不覆盖服务器的原生配置）
        const wasSilencedByPanel = holder.commandFeedbackSilenced || settings.panelSilenced;

        if (wasSilencedByPanel) {
            holder.commandFeedbackSilenced = false;
            if (!canWrite) {
                // 服务器未运行时不落盘标记，等真正启动后再回滚
                return { applied: false, silenced: false, restored: false, mode, reason: 'server_not_running' };
            }
            this.sendCommand(iid, 'gamerule sendCommandFeedback true');
            this.setInstanceRuntimeFlags(iid, { panelSilenced: false, legacyHealed: true });
            return { applied: true, silenced: false, restored: true, mode, reason: 'policy_released' };
        }

        // native 模式：面板彻底不干预该项 gamerule（仅记录纠偏标记，避免后续再试探）
        if (mode === 'native') {
            if (!settings.legacyHealed) this.setInstanceRuntimeFlags(iid, { legacyHealed: true });
            return { applied: false, silenced: false, mode, reason: 'native_managed' };
        }

        // 旧版本（<= 2.6.3）曾在每次启动时无条件静默且不会回滚，这里做一次性纠偏
        if (!settings.legacyHealed) {
            if (!canWrite) {
                return { applied: false, silenced: false, restored: false, mode, reason: 'server_not_running', pendingHeal: true };
            }
            this.sendCommand(iid, 'gamerule sendCommandFeedback true');
            this.setInstanceRuntimeFlags(iid, { panelSilenced: false, legacyHealed: true });
            return { applied: true, silenced: false, restored: true, mode, reason: 'legacy_heal' };
        }

        return { applied: false, silenced: false, mode, reason: 'no_scrolls' };
    }

    /**
     * 卷轴增减后重新评估（仅智能模式需要动态跟随卷轴数量变化）
     */
    reevaluateCommandFeedback(instanceId) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        try {
            if (this.getInstanceSettings(iid).commandFeedback !== 'auto') return null;
            return this.applyCommandFeedback(iid);
        } catch (e) {
            return null;
        }
    }

    /**
     * 前端展示用的运行时状态快照
     */
    getFeedbackRuntime(instanceId) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const holder = this.instanceHolders.get(iid);
        const state = this.instancesState ? (this.instancesState.get ? this.instancesState.get(iid) : this.instancesState[iid]) : null;
        const settings = this.getInstanceSettings(iid);
        return {
            serverRunning: !!(state && state.process && !state.process.killed),
            serverStatus: (state && state.status) || 'stopped',
            enabledScrolls: this.countEnabledScrolls(iid),
            silenced: holder ? !!holder.commandFeedbackSilenced : false,
            effectiveSilence: this.shouldSilenceCommandFeedback(iid),
            mode: settings.commandFeedback
        };
    }

    /**
     * 获取或初始化指定实例的容器
     */
    getOrCreateHolder(instanceId) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        if (!this.instanceHolders.has(iid)) {
            const scrollsDir = this.getInstanceScrollsDir(iid);
            const storageDir = this.getInstanceStorageDir(iid);

            if (!fs.existsSync(scrollsDir)) fs.mkdirSync(scrollsDir, { recursive: true });
            if (!fs.existsSync(storageDir)) fs.mkdirSync(storageDir, { recursive: true });

            this.instanceHolders.set(iid, {
                instanceId: iid,
                scrollsDir,
                storageDir,
                scrolls: new Map(),
                // 是否由面板下发过 gamerule sendCommandFeedback false（用于安全恢复）
                commandFeedbackSilenced: false,
                eventListeners: {
                    playerJoin: new Set(),
                    playerQuit: new Set(),
                    chat: new Set(),
                    death: new Set(),
                    advancement: new Set(),
                    log: new Set(),
                    serverStart: new Set(),
                    serverStop: new Set()
                }
            });
        }
        return this.instanceHolders.get(iid);
    }

    /**
     * 初始化卷轴引擎
     */
    async init() {
        console.log('[ScrollEngine] 正在初始化卷轴引擎 (MC 实例级隔离模式)...');

        // 1. 平滑迁移检查：如果旧版根目录 scrolls/ 存在，将其内容拷贝迁移到 default 实例
        await this.migrateLegacyRootScrolls();

        // 2. 加载所有已知实例的卷轴
        let instances = [];
        try {
            instances = typeof this.getInstances === 'function' ? this.getInstances() : [];
        } catch (_) {}

        if (instances && instances.length > 0) {
            for (const inst of instances) {
                if (inst && inst.id) {
                    await this.loadInstanceScrolls(inst.id);
                }
            }
        } else {
            await this.loadInstanceScrolls('default');
        }

        let totalScrolls = 0;
        for (const holder of this.instanceHolders.values()) {
            totalScrolls += holder.scrolls.size;
        }

        console.log(`[ScrollEngine] 卷轴引擎初始化完毕，当前维护 ${this.instanceHolders.size} 个实例环境，共加载 ${totalScrolls} 个卷轴`);
    }

    /**
     * 平滑迁移旧版根目录 scrolls/
     */
    async migrateLegacyRootScrolls() {
        try {
            const legacyDir = path.join(this.projectRoot, 'scrolls');
            const defaultScrollsDir = this.getInstanceScrollsDir('default');

            if (fs.existsSync(legacyDir)) {
                const entries = fs.readdirSync(legacyDir, { withFileTypes: true }).filter(e => e.isDirectory());
                if (entries.length > 0) {
                    if (!fs.existsSync(defaultScrollsDir)) {
                        fs.mkdirSync(defaultScrollsDir, { recursive: true });
                    }
                    let migratedCount = 0;
                    for (const entry of entries) {
                        const src = path.join(legacyDir, entry.name);
                        const dest = path.join(defaultScrollsDir, entry.name);
                        if (!fs.existsSync(dest)) {
                            fs.cpSync(src, dest, { recursive: true });
                            migratedCount++;
                        }
                    }
                    if (migratedCount > 0) {
                        console.log(`[ScrollEngine] 已将旧版根目录下的 ${migratedCount} 个卷轴平滑迁移至 default 实例目录: ${defaultScrollsDir}`);
                    }
                }
            }
        } catch (err) {
            console.warn('[ScrollEngine] 迁移根目录旧卷轴时发生轻微异常 (已忽略):', err.message);
        }
    }

    /**
     * 加载指定实例的所有卷轴
     */
    async loadInstanceScrolls(instanceId) {
        const holder = this.getOrCreateHolder(instanceId);
        if (!fs.existsSync(holder.scrollsDir)) return;

        const entries = fs.readdirSync(holder.scrollsDir, { withFileTypes: true });
        for (const entry of entries) {
            if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
            const scrollId = entry.name;
            try {
                await this.loadScroll(instanceId, scrollId);
            } catch (err) {
                console.error(`[ScrollEngine:${instanceId}] 加载卷轴 [${scrollId}] 失败:`, err.message);
            }
        }
    }

    /**
     * 读取指定实例卷轴的 manifest
     */
    readManifest(instanceId, scrollId) {
        const safeId = sanitizeScrollId(scrollId);
        if (!safeId) return null;
        scrollId = safeId;
        const holder = this.getOrCreateHolder(instanceId);
        const manifestPath = path.join(holder.scrollsDir, scrollId, 'scroll.json');
        if (!fs.existsSync(manifestPath)) return null;
        try {
            const raw = fs.readFileSync(manifestPath, 'utf8');
            return JSON.parse(raw);
        } catch (e) {
            return null;
        }
    }

    /**
     * 保存指定实例卷轴的 manifest
     */
    saveManifest(instanceId, scrollId, manifest) {
        const safeId = sanitizeScrollId(scrollId);
        if (!safeId) throw new Error('无效的卷轴 ID');
        scrollId = safeId;
        const holder = this.getOrCreateHolder(instanceId);
        const manifestPath = path.join(holder.scrollsDir, scrollId, 'scroll.json');
        fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
    }

    /**
     * 合并卷轴配置默认值（兼容 configSchema 对象/数组两种格式，以及旧版无 config 字段的卷轴清单）
     */
    applyConfigDefaults(manifest) {
        if (!manifest || typeof manifest !== 'object') return manifest;
        const schema = manifest.configSchema;
        const config = (manifest.config && typeof manifest.config === 'object' && !Array.isArray(manifest.config))
            ? { ...manifest.config }
            : {};
        const fields = [];
        if (Array.isArray(schema)) {
            for (const item of schema) {
                if (item && typeof item === 'object' && item.key) fields.push({ key: item.key, ...item });
            }
        } else if (schema && typeof schema === 'object') {
            for (const [key, def] of Object.entries(schema)) {
                if (def && typeof def === 'object' && !Array.isArray(def)) fields.push({ key, ...def });
                else fields.push({ key, type: typeof def === 'boolean' ? 'boolean' : (typeof def === 'number' ? 'number' : 'text'), default: def });
            }
        }
        for (const field of fields) {
            if (config[field.key] === undefined && field.default !== undefined) {
                config[field.key] = field.default;
            }
            // 兼容旧版配置中布尔/数字被保存为字符串的情况
            if (field.type === 'boolean' && typeof config[field.key] === 'string') {
                const v = config[field.key].trim().toLowerCase();
                if (v === 'true' || v === '1' || v === 'on') config[field.key] = true;
                else if (v === 'false' || v === '0' || v === 'off') config[field.key] = false;
            } else if (field.type === 'number' && typeof config[field.key] === 'string' && config[field.key].trim() !== '' && Number.isFinite(Number(config[field.key]))) {
                config[field.key] = Number(config[field.key]);
            }
        }
        manifest.config = config;
        return manifest;
    }

    /**
     * 加载并运行指定实例下的一个卷轴
     */
    async loadScroll(instanceId, scrollId) {
        const safeId = sanitizeScrollId(scrollId);
        if (!safeId) throw new Error('无效的卷轴 ID');
        scrollId = safeId;
        const holder = this.getOrCreateHolder(instanceId);
        this.unloadScroll(instanceId, scrollId); // 先清理旧实例资源

        const manifest = this.readManifest(instanceId, scrollId);
        if (!manifest) return null;
        this.applyConfigDefaults(manifest);

        const entryPath = path.join(holder.scrollsDir, scrollId, 'index.js');
        if (!fs.existsSync(entryPath)) {
            throw new Error(`卷轴 ${scrollId} 缺少入口文件 index.js`);
        }

        const context = this.createContext(instanceId, scrollId, manifest);
        const record = {
            id: scrollId,
            instanceId,
            manifest,
            active: false,
            context,
            entryPath,
            timers: new Set(),
            listeners: []
        };

        holder.scrolls.set(scrollId, record);

        if (manifest.enabled !== false) {
            try {
                // 清理该卷轴目录下的 require 缓存实现热重载
                const scrollDirPrefix = path.join(holder.scrollsDir, scrollId) + path.sep;
                for (const key of Object.keys(require.cache)) {
                    if (key === entryPath || key.startsWith(scrollDirPrefix)) delete require.cache[key];
                }
                const scrollFunc = require(entryPath);
                if (typeof scrollFunc === 'function') {
                    const scrollExports = await scrollFunc(context);
                    if (scrollExports) {
                        record.exports = scrollExports;
                    }
                    record.active = true;
                    const displayName = typeof manifest.name === 'object' ? (manifest.name.zh || manifest.name.en || scrollId) : (manifest.name || scrollId);
                    console.log(`[ScrollEngine:${instanceId}] 卷轴 [${displayName}] 已成功激活`);
                }
            } catch (err) {
                record.active = false;
                record.error = err.message;
                // 启动失败时清理已注册的定时器与监听，避免残留
                if (record.timers) {
                    for (const timer of record.timers) {
                        clearInterval(timer);
                        clearTimeout(timer);
                    }
                    record.timers.clear();
                }
                if (record.listeners) {
                    for (const { event, handler } of record.listeners) {
                        if (holder.eventListeners[event]) holder.eventListeners[event].delete(handler);
                    }
                    record.listeners = [];
                }
                console.error(`[ScrollEngine:${instanceId}] 卷轴 [${scrollId}] 运行抛出异常:`, err);
            }
        }

        return record;
    }

    /**
     * 停用并卸载指定实例下的一个卷轴（清理该卷轴在当前实例下的所有定时器与监听）
     */
    unloadScroll(instanceId, scrollId) {
        const safeId = sanitizeScrollId(scrollId);
        if (!safeId) return;
        scrollId = safeId;
        const holder = this.instanceHolders.get(instanceId);
        if (!holder) return;

        const record = holder.scrolls.get(scrollId);
        if (!record) return;

        // 0. 执行卷轴自定义销毁清理钩子（destroy / cleanup）
        if (record.exports) {
            try {
                const cleanupResult = typeof record.exports.destroy === 'function'
                    ? record.exports.destroy()
                    : (typeof record.exports === 'function' ? record.exports() : null);
                if (cleanupResult && typeof cleanupResult.catch === 'function') {
                    cleanupResult.catch(err => {
                        console.error(`[ScrollEngine:${instanceId}] 卷轴 [${scrollId}] 异步卸载钩子执行异常:`, err);
                    });
                }
            } catch (err) {
                console.error(`[ScrollEngine:${instanceId}] 卷轴 [${scrollId}] 卸载钩子执行异常:`, err);
            }
        }

        // 1. 清理该卷轴在当前实例下注册的所有定时器
        if (record.timers) {
            for (const timer of record.timers) {
                clearInterval(timer);
                clearTimeout(timer);
            }
            record.timers.clear();
        }

        // 2. 解除该卷轴在当前实例下的所有事件监听
        if (record.listeners) {
            for (const { event, handler } of record.listeners) {
                if (holder.eventListeners[event]) {
                    holder.eventListeners[event].delete(handler);
                }
            }
            record.listeners = [];
        }

        record.active = false;
        holder.scrolls.delete(scrollId);
    }

    /**
     * 卸载清理整个实例的所有卷轴（例如实例被删除时调用）
     */
    unloadInstance(instanceId) {
        const holder = this.instanceHolders.get(instanceId);
        if (!holder) return;

        for (const scrollId of Array.from(holder.scrolls.keys())) {
            this.unloadScroll(instanceId, scrollId);
        }
        this.instanceHolders.delete(instanceId);
        console.log(`[ScrollEngine] 实例 [${instanceId}] 的卷轴环境已全部卸载`);
    }

    /**
     * 为卷轴生成专属的实例级上下文沙盒 (ScrollContext)
     */
    createContext(instanceId, scrollId, manifest) {
        const self = this;
        const holder = this.getOrCreateHolder(instanceId);

        const recordTimers = () => holder.scrolls.get(scrollId)?.timers;
        const recordListeners = () => holder.scrolls.get(scrollId)?.listeners;

        // 独立存储文件: instances/<instanceId>/scrolls/.storage/<scrollId>.json
        const storageFile = path.join(holder.storageDir, `${scrollId}.json`);
        let storageCache = null;

        const loadStorage = () => {
            if (storageCache !== null) return storageCache;
            try {
                if (fs.existsSync(storageFile)) {
                    storageCache = JSON.parse(fs.readFileSync(storageFile, 'utf8'));
                } else {
                    storageCache = {};
                }
            } catch {
                storageCache = {};
            }
            return storageCache;
        };

        const saveStorage = () => {
            try {
                fs.mkdirSync(path.dirname(storageFile), { recursive: true });
                const tmpFile = `${storageFile}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
                fs.writeFileSync(tmpFile, JSON.stringify(storageCache || {}, null, 2), 'utf8');
                fs.renameSync(tmpFile, storageFile);
            } catch (e) {
                try { /* best effort cleanup handled below */ } catch (_) {}
            }
        };

        const formatLogArg = (arg) => {
            if (typeof arg === 'string') return arg;
            try {
                return JSON.stringify(arg);
            } catch (_) {
                return String(arg);
            }
        };

        const logHandlerError = (event, err) => {
            const message = err && err.stack ? err.stack : (err && err.message ? err.message : String(err));
            console.error(`[Scroll:${instanceId}:${scrollId}] 事件 ${event} 处理器异常:`, err);
            if (self.appendLog) {
                const name = (manifest && (manifest.name?.zh || manifest.name)) || scrollId;
                self.appendLog(instanceId, `[卷轴:${name}] [错误] ${event} 处理器异常: ${message}\n`);
            }
        };

        const addListener = (event, handler) => {
            if (!holder.eventListeners[event]) holder.eventListeners[event] = new Set();
            const wrapped = (payload) => {
                try {
                    const ret = handler(payload);
                    if (ret && typeof ret.catch === 'function') {
                        ret.catch(err => logHandlerError(event, err));
                    }
                } catch (err) {
                    logHandlerError(event, err);
                }
            };
            holder.eventListeners[event].add(wrapped);
            const listeners = recordListeners();
            if (listeners) listeners.push({ event, handler: wrapped });
            return () => {
                if (holder.eventListeners[event]) holder.eventListeners[event].delete(wrapped);
            };
        };

        return {
            id: scrollId,
            instanceId,
            manifest,
            config: manifest.config || {},

            logger: {
                info: (...args) => {
                    const msg = args.map(formatLogArg).join(' ');
                    console.log(`[Scroll:${instanceId}:${scrollId}]`, msg);
                    if (self.appendLog) {
                        const name = (manifest && (manifest.name?.zh || manifest.name)) || scrollId;
                        self.appendLog(instanceId, `[卷轴:${name}] ${msg}\n`);
                    }
                },
                warn: (...args) => {
                    const msg = args.map(formatLogArg).join(' ');
                    console.warn(`[Scroll:${instanceId}:${scrollId}]`, msg);
                    if (self.appendLog) {
                        const name = (manifest && (manifest.name?.zh || manifest.name)) || scrollId;
                        self.appendLog(instanceId, `[卷轴:${name}] [警告] ${msg}\n`);
                    }
                },
                error: (...args) => {
                    const msg = args.map(formatLogArg).join(' ');
                    console.error(`[Scroll:${instanceId}:${scrollId}]`, msg);
                    if (self.appendLog) {
                        const name = (manifest && (manifest.name?.zh || manifest.name)) || scrollId;
                        self.appendLog(instanceId, `[卷轴:${name}] [错误] ${msg}\n`);
                    }
                }
            },

            sleep: (ms) => new Promise(resolve => {
                const timers = recordTimers();
                const timer = setTimeout(() => {
                    if (timers) timers.delete(timer);
                    resolve();
                }, Math.max(0, Number(ms) || 0));
                if (timers) timers.add(timer);
            }),

            // 事件订阅（绑定在本实例总线上）
            onPlayerJoin: (handler) => addListener('playerJoin', handler),
            onPlayerQuit: (handler) => addListener('playerQuit', handler),
            onChat: (handler) => addListener('chat', handler),
            onDeath: (handler) => addListener('death', handler),
            onAdvancement: (handler) => addListener('advancement', handler),
            onLog: (handler) => addListener('log', handler),
            onServerStart: (handler) => addListener('serverStart', handler),
            onServerStop: (handler) => addListener('serverStop', handler),

            // 定时任务调度（精准作用于当前实例）
            schedule: (intervalMs, taskFn) => {
                if (typeof taskFn !== 'function') throw new Error('scroll.schedule 需要一个任务函数');
                const ms = Math.max(10, Number(intervalMs) || 1000);
                const timer = setInterval(() => {
                    try {
                        const ret = taskFn(instanceId);
                        if (ret && typeof ret.catch === 'function') {
                            ret.catch(err => logHandlerError('schedule', err));
                        }
                    } catch (err) {
                        logHandlerError('schedule', err);
                    }
                }, ms);
                const timers = recordTimers();
                if (timers) timers.add(timer);
                return () => {
                    clearInterval(timer);
                    if (timers) timers.delete(timer);
                };
            },

            // 一次性延迟任务（与 schedule 一样绑定卷轴生命周期，支持取消）
            scheduleOnce: (delayMs, taskFn) => {
                if (typeof taskFn !== 'function') throw new Error('scroll.scheduleOnce 需要一个任务函数');
                const ms = Math.max(0, Number(delayMs) || 0);
                const timers = recordTimers();
                const timer = setTimeout(() => {
                    if (timers) timers.delete(timer);
                    try {
                        const ret = taskFn(instanceId);
                        if (ret && typeof ret.catch === 'function') {
                            ret.catch(err => logHandlerError('scheduleOnce', err));
                        }
                    } catch (err) {
                        logHandlerError('scheduleOnce', err);
                    }
                }, ms);
                if (timers) timers.add(timer);
                return () => {
                    clearTimeout(timer);
                    if (timers) timers.delete(timer);
                };
            },

            // 命令发送：默认直接下发给当前所属实例
            sendCommand: (command, targetInstanceId) => {
                const iid = targetInstanceId || instanceId;
                return self.sendCommand(iid, command);
            },

            // 查询服务器是否处于运行就绪状态
            isServerRunning: (targetInstanceId) => {
                const iid = targetInstanceId || instanceId;
                const state = self.instancesState ? (self.instancesState.get ? self.instancesState.get(iid) : self.instancesState[iid]) : null;
                return !!(state && state.status === 'running' && state.process);
            },

            // 静默控制台指令回显，避免卷轴与后台任务向游戏客户端聊天栏广播 [Server: ...]
            silenceCommandFeedback: (targetInstanceId) => {
                const iid = targetInstanceId || instanceId;
                return self.sendCommand(iid, 'gamerule sendCommandFeedback false');
            },

            // 便捷全屏大标题
            sendTitle: async (player, options = {}, targetInstanceId) => {
                const iid = targetInstanceId || instanceId;
                const title = options.title || '';
                const subtitle = options.subtitle || '';
                const color = options.color || 'gold';
                const fadeIn = options.fadeIn ?? 10;
                const stay = options.stay ?? 60;
                const fadeOut = options.fadeOut ?? 20;

                self.sendCommand(iid, `title ${player} times ${fadeIn} ${stay} ${fadeOut}`);
                if (subtitle) {
                    self.sendCommand(iid, `title ${player} subtitle ${JSON.stringify({ text: String(subtitle), color: 'yellow' })}`);
                }
                if (title) {
                    self.sendCommand(iid, `title ${player} title ${JSON.stringify({ text: String(title), color, bold: true })}`);
                }
            },

            // 便捷 ActionBar
            sendActionBar: async (player, message, targetInstanceId) => {
                const iid = targetInstanceId || instanceId;
                const json = JSON.stringify({ text: message });
                self.sendCommand(iid, `title ${player} actionbar ${json}`);
            },

            // 便捷聊天全服广播
            broadcast: async (message, targetInstanceId) => {
                const iid = targetInstanceId || instanceId;
                const json = JSON.stringify({ text: message });
                self.sendCommand(iid, `tellraw @a ${json}`);
            },

            // 便捷私聊信息
            sendMessage: async (player, message, targetInstanceId) => {
                const iid = targetInstanceId || instanceId;
                const json = JSON.stringify({ text: message });
                self.sendCommand(iid, `tellraw ${player} ${json}`);
            },

            // 便捷音效播放
            playSound: async (player, sound = 'entity.experience_orb.pickup', targetInstanceId) => {
                const iid = targetInstanceId || instanceId;
                const target = player || '@a';
                self.sendCommand(iid, `playsound ${sound} master ${target}`);
            },

            // 持久化存储 API（实例隔离）
            storage: {
                get: (key, defaultValue) => {
                    const cache = loadStorage();
                    return cache[key] !== undefined ? cache[key] : defaultValue;
                },
                set: (key, value) => {
                    const cache = loadStorage();
                    cache[key] = value;
                    saveStorage();
                },
                delete: (key) => {
                    const cache = loadStorage();
                    delete cache[key];
                    saveStorage();
                },
                has: (key) => Object.prototype.hasOwnProperty.call(loadStorage(), key),
                keys: () => Object.keys(loadStorage()),
                getAll: () => ({ ...loadStorage() }),
                clear: () => {
                    storageCache = {};
                    saveStorage();
                }
            }
        };
    }

    /**
     * 发送控制台命令到指定实例进程
     */
    sendCommand(instanceId, command) {
        if (!command) return false;
        const iid = instanceId || this.getActiveInstanceId();
        const state = this.instancesState ? (this.instancesState.get ? this.instancesState.get(iid) : this.instancesState[iid]) : null;
        if (!state || !state.process) return false;
        try {
            const mcVersion = this.getMcVersion(iid, state);
            const adapted = adaptCommand(command, mcVersion);
            state.process.stdin.write(adapted + '\n');
            if (this.appendLog) this.appendLog(iid, `> [卷轴] ${adapted}\n`);
            return true;
        } catch (e) {
            return false;
        }
    }

    /**
     * 捕获并分发控制台日志事件（按 instanceId 隔离）
     */
    handleConsoleLog(instanceId, logLine) {
        if (!logLine) return;
        const holder = this.instanceHolders.get(instanceId);
        if (!holder) return;

        // 统一日志格式：去除 26.x 的 System chat 通道、ANSI 颜色并归一化 time/gamerule 输出
        const normalizedLog = normalizeMinecraftLogLine(logLine);
        const lines = normalizedLog.split(/\r?\n/).map(l => l.trimEnd()).filter(Boolean);

        // 1. 触发该实例的通用 onLog（按行分发：一个 stdout 数据块可能包含多行输出，
        // 例如 26.x 会把 Pos 与 Dimension 两条 data get 回包合并在同一数据块中）
        for (const line of lines) {
            for (const handler of holder.eventListeners.log) {
                try { handler({ instanceId, line, raw: line }); } catch (e) {}
            }
        }
        const extractBody = (line) => {
            // 去掉形如 "[13:00:00] [Server thread/INFO]: " 的日志前缀，保留消息正文
            let body = line.replace(/^.*?\]:\s*/, '');
            body = body.replace(/^\[Not Secure\]\s*/i, '').trim();
            return body;
        };

        // 2. 匹配玩家聊天消息: <Player> message 或 [Chat] <Player> message
        // 3. 匹配死亡消息（包含原版英文字符串、新版格式及主流核心汉化日志）
        for (const line of lines) {
            const body = extractBody(line);

            const chatMatch = line.match(/(?:<|\[Chat\]\s*<)\s*([a-zA-Z0-9_.-]+)\s*>\s*(.*)/);
            if (chatMatch) {
                const player = chatMatch[1];
                const message = chatMatch[2].trim();
                for (const handler of holder.eventListeners.chat) {
                    try { handler({ instanceId, player, message, raw: line }); } catch (e) {}
                }
                continue; // 聊天内容不参与死亡判定，避免玩家在聊天中伪造死亡消息
            }

            // 成就/进度广播（支持 26.x 归一化日志与中英文客户端文本）
            const advMatch = body.match(/^([a-zA-Z0-9_.-]+)\s+(?:has made the advancement|has completed the challenge|has reached the goal|完成了进度|达成了进度|完成了挑战|达成了目标)\s*(?:\[([^\]]+)\]|(.+))?$/i);
            if (advMatch) {
                const advPlayer = advMatch[1];
                const advName = (advMatch[2] || advMatch[3] || '').trim();
                for (const handler of holder.eventListeners.advancement) {
                    try { handler({ instanceId, player: advPlayer, advancement: advName, raw: line }); } catch (e) {}
                }
                continue;
            }

            let player = null;
            let deathReason = null;
            const deathMatch = body.match(/^([a-zA-Z0-9_.-]+)\s+((?:was\s+|died\b|fell\s+|blew\s+up\b|burned\b|drowned\b|suffocated\b|starved\b|froze\b|hit\s+the\s+ground\b|experienced\s+kinetic\b|walked\s+into\b|tried\s+to\s+swim\b|discovered\s+the\s+floor\b|withered\b|succumbed\b|went\s+up\s+in\s+flames\b|went\s+off\s+with\s+a\s+bang\b|left\s+the\s+confines\b|squished\b|pricked\b|poked\b|crammed\b|roasted\b|frozen\b|speared\b|pummeled\b|squashed\b|skewered\b|obliterated\b|stung\b|struck\b|smote\b|slain\b|killed\b|crashed\b|dehydrated\b|didn't\s+want\s+to\s+live\b).*)$/i);
            if (deathMatch) {
                player = deathMatch[1];
                deathReason = deathMatch[2].trim();
            } else {
                const cnDeath = body.match(/^([a-zA-Z0-9_.-]+)\s+((?:被|摔死|溺死|烧死|被射杀|被炸死|在墙里窒息|从高处摔落|饿死|冻死|窒息|烧焦|烤死|挤死|刺死|蛰死|被砸死).*)$/);
                if (cnDeath) {
                    player = cnDeath[1];
                    deathReason = cnDeath[2].trim();
                }
            }
            if (player) {
                for (const handler of holder.eventListeners.death) {
                    try { handler({ instanceId, player, deathReason, reason: line.trim(), raw: line }); } catch (e) {}
                }
            }
        }
    }

    /**
     * 服务端启动成功事件分发（按 instanceId 隔离）
     */
    handleServerStart(instanceId) {
        const holder = this.instanceHolders.get(instanceId);
        if (!holder) return;

        // 按实例的「指令反馈策略」决定是否静默后台指令回显：
        // 默认智能模式下，只有存在已启用卷轴时才会下发 gamerule sendCommandFeedback false，
        // 未安装卷轴的插件服/模组服将完全保持服务器原版行为，避免插件或模组功能异常。
        try {
            const result = this.applyCommandFeedback(instanceId);
            if (result && result.silenced) {
                console.log(`[ScrollEngine:${instanceId}] 已按「${result.mode}」策略静默控制台指令反馈`);
            }
        } catch (e) {
            console.warn(`[ScrollEngine:${instanceId}] 应用指令反馈策略失败 (已忽略):`, e.message);
        }

        for (const handler of holder.eventListeners.serverStart) {
            try { handler({ instanceId }); } catch (e) {
                console.error(`[ScrollEngine:${instanceId}] 执行 serverStart 钩子失败:`, e);
            }
        }
    }

    /**
     * 服务端停止/关闭事件分发（按 instanceId 隔离）
     */
    handleServerStop(instanceId) {
        const holder = this.instanceHolders.get(instanceId);
        if (!holder) return;

        for (const handler of holder.eventListeners.serverStop) {
            try { handler({ instanceId }); } catch (e) {
                console.error(`[ScrollEngine:${instanceId}] 执行 serverStop 钩子失败:`, e);
            }
        }
    }

    /**
     * 玩家加入事件分发（按 instanceId 隔离）
     */
    handlePlayerJoin(instanceId, player, raw) {
        const holder = this.instanceHolders.get(instanceId);
        if (!holder) return;

        for (const handler of holder.eventListeners.playerJoin) {
            try { handler({ instanceId, player, raw: raw || '' }); } catch (e) {
                console.error(`[ScrollEngine:${instanceId}] 执行 playerJoin 钩子失败:`, e);
            }
        }
    }

    /**
     * 玩家退出事件分发（按 instanceId 隔离）
     */
    handlePlayerQuit(instanceId, player, raw) {
        const holder = this.instanceHolders.get(instanceId);
        if (!holder) return;

        for (const handler of holder.eventListeners.playerQuit) {
            try { handler({ instanceId, player, raw: raw || '' }); } catch (e) {
                console.error(`[ScrollEngine:${instanceId}] 执行 playerQuit 钩子失败:`, e);
            }
        }
    }

    /**
     * 获取指定实例的所有卷轴列表（用于前端展示）
     */
    getAllScrolls(instanceId) {
        const holder = this.getOrCreateHolder(instanceId);
        const list = [];
        if (!fs.existsSync(holder.scrollsDir)) return list;

        const entries = fs.readdirSync(holder.scrollsDir, { withFileTypes: true });
        for (const entry of entries) {
            if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
            const scrollId = entry.name;
            const manifest = this.readManifest(instanceId, scrollId);
            if (!manifest) continue;

            const record = holder.scrolls.get(scrollId);
            list.push({
                id: scrollId,
                instanceId,
                name: manifest.name || scrollId,
                version: manifest.version || '1.0.0',
                author: manifest.author || 'Anonymous',
                description: manifest.description || '',
                icon: manifest.icon || 'fa-scroll',
                category: manifest.category || 'tools',
                color: manifest.color || '#8b5cf6',
                enabled: manifest.enabled !== false,
                active: record ? record.active : false,
                error: record ? record.error : null,
                config: manifest.config || {},
                configSchema: manifest.configSchema || []
            });
        }
        return list;
    }

    /**
     * 注册 REST API 路由 (集成 withInstance 中间件)
     */
    registerRoutes(app, requireAuth, withInstance, requirePermission) {
        const router = require('express').Router();
        const scrollGuard = (typeof requirePermission === 'function') ? requirePermission('instance.properties') : requireAuth;

        // 1. 获取当前实例的所有卷轴
        router.get('/', scrollGuard, withInstance, (req, res) => {
            res.json({ scrolls: this.getAllScrolls(req.instanceId) });
        });

        // 1.1 获取当前实例的卷轴系统设置（含运行时状态）
        router.get('/settings', scrollGuard, withInstance, (req, res) => {
            res.json({
                settings: this.getInstanceSettings(req.instanceId),
                runtime: this.getFeedbackRuntime(req.instanceId)
            });
        });

        // 1.2 更新当前实例的卷轴系统设置，并在服务器运行时立即生效
        router.post('/settings', scrollGuard, withInstance, (req, res) => {
            const body = req.body || {};
            if (body.commandFeedback !== undefined && !VALID_FEEDBACK_MODES.includes(body.commandFeedback)) {
                return res.status(400).json({ error: '不支持的指令反馈策略' });
            }

            const settings = this.saveInstanceSettings(req.instanceId, { commandFeedback: body.commandFeedback });
            let applied = null;
            try {
                applied = this.applyCommandFeedback(req.instanceId);
            } catch (e) {
                applied = { applied: false, reason: 'apply_failed' };
            }

            res.json({
                success: true,
                settings,
                applied,
                runtime: this.getFeedbackRuntime(req.instanceId)
            });
        });

        // 2. 切换当前实例指定卷轴的启用状态
        router.post('/:id/toggle', scrollGuard, withInstance, async (req, res) => {
            const id = sanitizeScrollId(req.params.id);
            if (!id) return res.status(400).json({ error: '无效的卷轴 ID' });
            const manifest = this.readManifest(req.instanceId, id);
            if (!manifest) return res.status(404).json({ error: '卷轴不存在' });

            const enabled = req.body.enabled !== undefined ? Boolean(req.body.enabled) : !manifest.enabled;
            manifest.enabled = enabled;
            this.saveManifest(req.instanceId, id, manifest);

            try {
                if (enabled) {
                    await this.loadScroll(req.instanceId, id);
                } else {
                    this.unloadScroll(req.instanceId, id);
                }
            } catch (err) {
                return res.status(500).json({ error: err.message });
            }

            // 智能模式下跟随卷轴增减动态调整指令反馈策略
            this.reevaluateCommandFeedback(req.instanceId);

            res.json({ success: true, enabled });
        });

        // 3. 修改当前实例指定卷轴的配置
        router.post('/:id/config', scrollGuard, withInstance, async (req, res) => {
            const id = sanitizeScrollId(req.params.id);
            if (!id) return res.status(400).json({ error: '无效的卷轴 ID' });
            const manifest = this.readManifest(req.instanceId, id);
            if (!manifest) return res.status(404).json({ error: '卷轴不存在' });

            manifest.config = { ...(manifest.config || {}), ...(req.body.config || {}) };
            this.saveManifest(req.instanceId, id, manifest);

            // 热重载使配置即时生效
            if (manifest.enabled !== false) {
                try {
                    await this.loadScroll(req.instanceId, id);
                } catch (err) {
                    return res.status(500).json({ error: '配置已保存但载入失败: ' + err.message });
                }
            }

            res.json({ success: true, config: manifest.config });
        });

        // 4. 获取卷轴代码
        router.get('/:id/code', scrollGuard, withInstance, (req, res) => {
            const id = sanitizeScrollId(req.params.id);
            if (!id) return res.status(400).json({ error: '无效的卷轴 ID' });
            const holder = this.getOrCreateHolder(req.instanceId);
            const entryPath = path.join(holder.scrollsDir, id, 'index.js');
            const manifestPath = path.join(holder.scrollsDir, id, 'scroll.json');
            if (!isPathWithin(entryPath, holder.scrollsDir) || !isPathWithin(manifestPath, holder.scrollsDir)) {
                return res.status(400).json({ error: '无效的卷轴路径' });
            }
            if (!fs.existsSync(entryPath)) return res.status(404).json({ error: '卷轴代码不存在' });

            const code = fs.readFileSync(entryPath, 'utf8');
            let manifestStr = '{}';
            if (fs.existsSync(manifestPath)) {
                manifestStr = fs.readFileSync(manifestPath, 'utf8');
            }
            res.json({ code, manifest: manifestStr });
        });

        // 5. 保存卷轴代码并热重载
        router.post('/:id/code', scrollGuard, withInstance, async (req, res) => {
            const id = sanitizeScrollId(req.params.id);
            if (!id) return res.status(400).json({ error: '无效的卷轴 ID' });
            const holder = this.getOrCreateHolder(req.instanceId);
            const entryPath = path.join(holder.scrollsDir, id, 'index.js');
            const manifestPath = path.join(holder.scrollsDir, id, 'scroll.json');
            if (!isPathWithin(entryPath, holder.scrollsDir) || !isPathWithin(manifestPath, holder.scrollsDir)) {
                return res.status(400).json({ error: '无效的卷轴路径' });
            }
            const { code, manifestStr } = req.body;

            if (typeof code === 'string') {
                fs.writeFileSync(entryPath, code, 'utf8');
            }
            if (typeof manifestStr === 'string') {
                try {
                    const parsed = JSON.parse(manifestStr);
                    fs.writeFileSync(manifestPath, JSON.stringify(parsed, null, 2), 'utf8');
                } catch (e) {
                    return res.status(400).json({ error: 'scroll.json 格式错误: ' + e.message });
                }
            }

            try {
                await this.loadScroll(req.instanceId, id);
                res.json({ success: true });
            } catch (err) {
                res.status(500).json({ error: '保存成功但载入失败: ' + err.message });
            }
        });

        // 6. 删除当前实例下的卷轴
        router.post('/:id/delete', scrollGuard, withInstance, (req, res) => {
            const id = sanitizeScrollId(req.params.id);
            if (!id) return res.status(400).json({ error: '无效的卷轴 ID' });
            this.unloadScroll(req.instanceId, id);
            const holder = this.getOrCreateHolder(req.instanceId);
            const targetDir = path.join(holder.scrollsDir, id);
            if (!isPathWithin(targetDir, holder.scrollsDir)) return res.status(400).json({ error: '无效的卷轴路径' });
            if (fs.existsSync(targetDir)) {
                fs.rmSync(targetDir, { recursive: true, force: true });
            }
            this.reevaluateCommandFeedback(req.instanceId);
            res.json({ success: true });
        });

        // 7. 导出当前实例下的卷轴为 ZIP
        router.get('/:id/export', scrollGuard, withInstance, (req, res) => {
            try {
                const id = sanitizeScrollId(req.params.id);
                if (!id) return res.status(400).json({ error: '无效的卷轴 ID' });
                const holder = this.getOrCreateHolder(req.instanceId);
                const targetDir = path.join(holder.scrollsDir, id);
                if (!isPathWithin(targetDir, holder.scrollsDir)) return res.status(400).json({ error: '无效的卷轴路径' });
                if (!fs.existsSync(targetDir)) {
                    return res.status(404).json({ error: '卷轴目录不存在' });
                }

                const zip = new AdmZip();
                zip.addLocalFolder(targetDir);
                const buffer = zip.toBuffer();

                res.set('Content-Type', 'application/zip');
                res.set('Content-Disposition', `attachment; filename="${id}.zip"`);
                res.send(buffer);
            } catch (e) {
                res.status(500).json({ error: '导出卷轴失败: ' + e.message });
            }
        });

        // 8. 上传本地 ZIP 卷轴并解析 (第一阶段：解析元数据与预览)
        const scrollUpload = multer({ dest: this.tmpUploadDir });

        router.post('/upload', scrollGuard, withInstance, scrollUpload.single('scroll'), async (req, res) => {
            if (!req.file) return res.status(400).json({ error: '未接收到上传的文件' });

            try {
                const zip = new AdmZip(req.file.path);
                const manifestEntry = zip.getEntry('scroll.json');
                if (!manifestEntry) {
                    throw new Error('无效的卷轴包：ZIP 内未找到 scroll.json 清单文件');
                }

                const meta = JSON.parse(manifestEntry.getData().toString('utf8'));
                const scrollId = sanitizeScrollId(meta.id);
                if (!scrollId) throw new Error('scroll.json 中缺少有效的 id（不能包含路径字符或以 . 开头）');

                // 解压到临时目录以备预览和二次确认安装（防止 Zip Slip）
                const tempDirName = `scroll_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
                const tempDir = path.join(this.tmpUploadDir, tempDirName);
                fs.mkdirSync(tempDir, { recursive: true });
                extractZipSafely(zip, tempDir);

                // 检查是否为已有卷轴更新
                const holder = this.getOrCreateHolder(req.instanceId);
                const existingRecord = holder.scrolls.get(scrollId);
                const existingManifest = existingRecord?.manifest || this.readManifest(req.instanceId, scrollId);

                try { fs.unlinkSync(req.file.path); } catch (e) {}

                res.json({
                    success: true,
                    analysis: {
                        manifest: meta,
                        existing: existingManifest ? {
                            id: scrollId,
                            version: existingManifest.version || '1.0.0',
                            name: existingManifest.name || scrollId,
                            description: existingManifest.description || '',
                            manifest: existingManifest
                        } : null,
                        isUpdate: !!existingManifest,
                        tempDir,
                        scrollId
                    }
                });
            } catch (err) {
                try { if (req.file) fs.unlinkSync(req.file.path); } catch (e) {}
                res.status(500).json({ error: err.message });
            }
        });

        // 8.1 确认安装卷轴 (第二阶段：正式部署到实例并热加载)
        router.post('/install-confirm', scrollGuard, withInstance, async (req, res) => {
            try {
                const safeScrollId = sanitizeScrollId(req.body.scrollId);
                const { tempDir } = req.body;
                if (!tempDir || !safeScrollId) return res.status(400).json({ error: '缺少必要安装信息或卷轴 ID 非法' });

                // 安全路径校验：tempDir 必须在 tmpUploadDir 内部，且 scrollId 不能逃出实例卷轴目录
                const resolvedTempDir = path.resolve(tempDir);
                const resolvedTmpUpload = path.resolve(this.tmpUploadDir);
                if (!isPathWithin(resolvedTempDir, resolvedTmpUpload)) {
                    return res.status(400).json({ error: '非法的临时部署路径' });
                }

                if (!fs.existsSync(resolvedTempDir)) {
                    return res.status(400).json({ error: '安装临时文件已失效，请重新上传' });
                }

                try {
                    const tempManifestPath = path.join(resolvedTempDir, 'scroll.json');
                    if (fs.existsSync(tempManifestPath)) {
                        const tempManifest = JSON.parse(fs.readFileSync(tempManifestPath, 'utf8'));
                        if (tempManifest && tempManifest.id !== undefined && sanitizeScrollId(tempManifest.id) !== safeScrollId) {
                            return res.status(400).json({ error: '卷轴 ID 与临时清单不一致' });
                        }
                    }
                } catch (_) { }

                const holder = this.getOrCreateHolder(req.instanceId);
                const targetDir = path.join(holder.scrollsDir, safeScrollId);
                if (!isPathWithin(targetDir, holder.scrollsDir)) {
                    return res.status(400).json({ error: '非法的卷轴部署路径' });
                }
                const scrollId = safeScrollId;

                // 如果存在旧版本，先卸载并清理
                if (fs.existsSync(targetDir)) {
                    this.unloadScroll(req.instanceId, scrollId);
                    try { fs.rmSync(targetDir, { recursive: true, force: true }); } catch (e) {}
                }

                fs.mkdirSync(targetDir, { recursive: true });
                fs.cpSync(resolvedTempDir, targetDir, { recursive: true });

                // 加载并激活卷轴
                const scrollRecord = await this.loadScroll(req.instanceId, scrollId);

                // 清理临时目录
                try { fs.rmSync(resolvedTempDir, { recursive: true, force: true }); } catch (e) {}

                // 新增卷轴后按智能模式重新评估指令反馈策略
                this.reevaluateCommandFeedback(req.instanceId);

                res.json({
                    success: true,
                    id: scrollId,
                    scroll: scrollRecord?.manifest || { id: scrollId }
                });
            } catch (err) {
                res.status(500).json({ error: err.message });
            }
        });

        // 9. 远程或在线商店一键安装卷轴至当前实例
        router.post('/install-remote', scrollGuard, withInstance, async (req, res) => {
            try {
                const safeId = sanitizeScrollId(req.body.id);
                const { downloadUrl } = req.body;
                if (!safeId) return res.status(400).json({ error: '缺少卷轴 ID 或 ID 非法' });
                const id = safeId;

                let zipBuffer = null;
                const docsRoot = path.resolve(this.projectRoot, 'docs');
                const localZip = path.resolve(docsRoot, 'scrolls_shop', `${id}.zip`);

                if (isPathWithin(localZip, docsRoot) && fs.existsSync(localZip)) {
                    zipBuffer = fs.readFileSync(localZip);
                } else if (typeof downloadUrl === 'string' && downloadUrl) {
                    if (downloadUrl.startsWith('./') || downloadUrl.startsWith('/')) {
                        const rel = downloadUrl.replace(/^\.?\//, '');
                        const localRelPath = path.resolve(docsRoot, rel);
                        if (isPathWithin(localRelPath, docsRoot) && fs.existsSync(localRelPath)) {
                            zipBuffer = fs.readFileSync(localRelPath);
                        }
                    } else if (downloadUrl.startsWith('http://') || downloadUrl.startsWith('https://')) {
                        const resp = await axios.get(downloadUrl, { responseType: 'arraybuffer', timeout: 15000 });
                        zipBuffer = Buffer.from(resp.data);
                    } else {
                        return res.status(400).json({ error: '不支持的卷轴下载地址' });
                    }
                }

                if (!zipBuffer) {
                    return res.status(404).json({ error: '未能定位或下载卷轴 ZIP 压缩包' });
                }

                const zip = new AdmZip(zipBuffer);
                const manifestEntry = zip.getEntry('scroll.json');
                if (!manifestEntry) return res.status(400).json({ error: '无效的卷轴包：缺少 scroll.json' });
                let zipManifest;
                try {
                    zipManifest = JSON.parse(manifestEntry.getData().toString('utf8'));
                } catch (e) {
                    return res.status(400).json({ error: 'scroll.json 格式错误: ' + e.message });
                }
                if (sanitizeScrollId(zipManifest.id) !== id) {
                    return res.status(400).json({ error: '卷轴包 ID 与请求 ID 不一致' });
                }

                const holder = this.getOrCreateHolder(req.instanceId);
                const targetDir = path.join(holder.scrollsDir, id);
                if (!isPathWithin(targetDir, holder.scrollsDir)) {
                    return res.status(400).json({ error: '非法的卷轴部署路径' });
                }
                if (fs.existsSync(targetDir)) {
                    this.unloadScroll(req.instanceId, id);
                    fs.rmSync(targetDir, { recursive: true, force: true });
                }
                fs.mkdirSync(targetDir, { recursive: true });
                extractZipSafely(zip, targetDir);

                await this.loadScroll(req.instanceId, id);
                this.reevaluateCommandFeedback(req.instanceId);
                res.json({ success: true, id });
            } catch (e) {
                res.status(500).json({ error: '安装卷轴失败: ' + e.message });
            }
        });

        // 10. 获取在线商店卷轴列表（附带当前实例的比对状态）
        router.get('/market', scrollGuard, withInstance, async (req, res) => {
            try {
                const shopJsonPath = path.join(this.projectRoot, 'docs', 'scrolls_shop', 'scrolls.json');
                let marketItems = [];
                if (fs.existsSync(shopJsonPath)) {
                    marketItems = JSON.parse(fs.readFileSync(shopJsonPath, 'utf8'));
                }

                const installedList = this.getAllScrolls(req.instanceId);
                const installedMap = new Map();
                installedList.forEach(s => installedMap.set(s.id, s));

                const cleanVer = (v) => String(v || '').replace(/^[vV]/, '').trim();
                const result = marketItems.map(item => {
                    const inst = installedMap.get(item.id);
                    return {
                        ...item,
                        installed: !!inst,
                        installedVersion: inst ? inst.version : null,
                        hasUpdate: inst ? (cleanVer(inst.version) !== cleanVer(item.version)) : false
                    };
                });

                res.json({ scrolls: result });
            } catch (err) {
                res.status(500).json({ error: '获取卷轴市场失败: ' + err.message });
            }
        });

        app.use('/api/scrolls', router);
    }
}

module.exports = ScrollEngine;
