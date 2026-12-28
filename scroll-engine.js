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
const { adaptCommand, normalizeMinecraftLogLine, getServerVersion, isModernMcVersion } = require('./mc-compat.js');
const crypto = require('crypto');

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

const DEFAULT_SCROLL_ENTRY = 'index.js';
const SCROLL_ENTRY_RE = /\.(?:js|cjs|mjs)$/i;

/**
 * 解析卷轴入口文件的相对路径：优先使用 scroll.json 的 main 字段，缺省 index.js。
 * 只接受卷轴目录内的脚本文件，非法值一律回退到 index.js（保持旧卷轴兼容）。
 */
function resolveScrollEntryRel(manifest) {
    const raw = manifest && typeof manifest.main === 'string' ? manifest.main.trim() : '';
    if (!raw) return DEFAULT_SCROLL_ENTRY;
    const normalized = raw.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
    if (!normalized || normalized.includes('\0')) return DEFAULT_SCROLL_ENTRY;
    if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return DEFAULT_SCROLL_ENTRY;
    if (!SCROLL_ENTRY_RE.test(normalized)) return DEFAULT_SCROLL_ENTRY;
    if (normalized.split('/').some(seg => !seg || seg === '.' || seg === '..')) return DEFAULT_SCROLL_ENTRY;
    return normalized;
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
    // 是否隐藏卷轴发送到服务端的指令回显（面板控制台中的 "> [卷轴] ..." 行）
    hideCommandOutput: false,
    // 面板是否曾主动下发过 sendCommandFeedback false（用于安全回滚，不影响管理员手动配置）
    panelSilenced: false,
    // 是否已完成「旧版本无条件静默」的一次性纠偏
    legacyHealed: false
};
const VALID_FEEDBACK_MODES = ['auto', 'silent', 'native'];

// 卷轴后台指令产生的服务端回显特征：
// pattern 匹配回显正文；command 限定最近确实发送过该类型指令，避免误伤玩家/系统自身消息。
const SCROLL_COMMAND_RESPONSE_RULES = [
    { pattern: /has the following entity data:/i, command: /\bdata\s+get\b/i },
    { pattern: /^No entity was found\b/i, command: /\bdata\s+get\b/i },
    { pattern: /^Found no (?:matching )?entity/i, command: /\bdata\s+get\b/i },
    { pattern: /^That entity cannot be found/i, command: /\bdata\s+get\b/i },
    { pattern: /^No data was found/i, command: /\bdata\s+get\b/i },
    { pattern: /^Can't get value of .*; none is set/i, command: /\bscoreboard\s+/i },
    { pattern: / has -?\d+ \[[A-Za-z0-9_]+\]$/i, command: /\bscoreboard\s+/i },
    { pattern: /^Set \[[^\]]+\] for \d+ entit(?:y|ies) to -?\d+/i, command: /\bscoreboard\s+/i },
    { pattern: /^Nothing changed\. That trigger is already enabled/i, command: /\bscoreboard\s+/i },
    { pattern: /^Enabled trigger /i, command: /\bscoreboard\s+/i },
    { pattern: /^Target either already has the tag or has too many tags/i, command: /(?:^|\s)tag\s+/i },
    { pattern: /^Removed tag .* from /i, command: /(?:^|\s)tag\s+/i },
    { pattern: /^Added tag .* to /i, command: /(?:^|\s)tag\s+/i },
    { pattern: /^Target does not have this tag/i, command: /(?:^|\s)tag\s+/i },
    { pattern: /^Team prefix set to /i, command: /(?:^|\s)team\s+/i },
    { pattern: /^Nothing changed\. That team already has that color/i, command: /(?:^|\s)team\s+/i },
    { pattern: /^A team already exists by that name/i, command: /(?:^|\s)team\s+/i },
    { pattern: /^Team /i, command: /(?:^|\s)team\s+/i },
    { pattern: /^An objective already exists by that name/i, command: /\bscoreboard\s+objectives?\b/i },
    { pattern: /^Objective /i, command: /\bscoreboard\s+objectives?\b/i },
    { pattern: /^No items were found on player /i, command: /\bclear\s+/i },
    { pattern: /^Found \d+ matching item\(s\) on player /i, command: /\bclear\s+/i },
    { pattern: /^Removed \d+ item\(s\) from player /i, command: /\bclear\s+/i },
    { pattern: /^Gave \d+ \[.*\] to /i, command: /\bgive\s+/i },
    { pattern: /^Could not give /i, command: /\bgive\s+/i },
    { pattern: /^Saving the game \(this may take a moment!\)/i, command: /\bsave-all\b/i },
    { pattern: /^Saved the game$/i, command: /\bsave-all\b/i },
    { pattern: /^Game rule .* (?:is already set to|has been updated to|is set to|was set to)/i, command: /\bgamerule\s+/i },
    { pattern: /^Showing new (?:actionbar )?title for /i, command: /\btitle\s+/i },
    { pattern: /^The sound is too far away to be heard/i, command: /\bplaysound\b/i },
    { pattern: /^Played sound /i, command: /\bplaysound\b/i },
    { pattern: /^There are \d+ .*players online/i, command: /\blist\b/i },
    { pattern: /^There are \d+ of a max of \d+ players online/i, command: /\blist\b/i },
    { pattern: /<--\[HERE\]$/i, command: null },
    { pattern: /^Unknown or incomplete command/i, command: null },
    { pattern: /^Incorrect argument for command/i, command: null },
    { pattern: /^Found no player/i, command: null },
    { pattern: /^No player was found/i, command: null },
    { pattern: /^That player cannot be found/i, command: null },
    { pattern: /^Player not found/i, command: null },
    { pattern: /^Teleported .* to /i, command: null }
];
const SCROLL_RECENT_COMMAND_WINDOW_MS = 10000;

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
        // 实例卷轴设置缓存（按 settings.json 的 mtime/size 失效，避免每条指令都读盘）
        this._settingsCache = new Map();
        // 最近发送的卷轴后台指令（用于识别并隐藏对应的服务端控制台回显）
        this._recentCommands = new Map();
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
        let stat = null;
        try {
            if (fs.existsSync(file)) stat = fs.statSync(file);
        } catch (_) {
            stat = null;
        }
        const cacheKey = `${stat ? stat.mtimeMs : 0}:${stat ? stat.size : 0}`;
        const cached = this._settingsCache.get(iid);
        if (cached && cached.key === cacheKey) {
            return { ...cached.settings };
        }
        let stored = {};
        try {
            if (stat) {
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
        merged.hideCommandOutput = !!merged.hideCommandOutput;
        merged.panelSilenced = !!merged.panelSilenced;
        merged.legacyHealed = !!merged.legacyHealed;
        this._settingsCache.set(iid, { key: cacheKey, settings: { ...merged } });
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
            if (patch.hideCommandOutput !== undefined) {
                settings.hideCommandOutput = !!patch.hideCommandOutput;
            }
        }

        const file = this.getInstanceSettingsFile(iid);
        try {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, JSON.stringify(settings, null, 2), 'utf8');
        } catch (e) {
            console.error(`[ScrollEngine:${iid}] 保存卷轴设置失败:`, e.message);
        }
        this._settingsCache.delete(iid);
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
        this._settingsCache.delete(iid);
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
                scrollDataDir: path.join(scrollsDir, '.data'),
                scrolls: new Map(),
                services: new Map(),
                commandCooldowns: new Map(),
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
            try { fs.mkdirSync(path.join(scrollsDir, '.data'), { recursive: true }); } catch (_) {}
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

        const scrollDir = path.join(holder.scrollsDir, scrollId);
        const entryRel = resolveScrollEntryRel(manifest);
        const entryPath = path.resolve(scrollDir, entryRel);
        if (!isPathWithin(entryPath, scrollDir)) {
            throw new Error(`卷轴 ${scrollId} 入口文件路径非法: ${entryRel}`);
        }
        if (!fs.existsSync(entryPath)) {
            throw new Error(`卷轴 ${scrollId} 缺少入口文件 ${entryRel}`);
        }

        const context = this.createContext(instanceId, scrollId, manifest);
        const record = {
            id: scrollId,
            instanceId,
            manifest,
            active: false,
            context,
            entryPath,
            entryRel,
            timers: new Set(),
            listeners: [],
            commands: []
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
                    record.loadedAt = Date.now();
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

        // 3. 清理该卷轴注册的跨卷轴服务
        if (holder.services) {
            for (const [serviceName, entry] of Array.from(holder.services.entries())) {
                if (entry && entry.owner === scrollId) holder.services.delete(serviceName);
            }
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

        // 每个卷轴独立数据文件夹: instances/<instanceId>/scrolls/.data/<scrollId>/
        const scrollDataDir = path.join(holder.scrollDataDir, scrollId);
        try { fs.mkdirSync(scrollDataDir, { recursive: true }); } catch (_) {}
        const legacyStorageFile = path.join(holder.storageDir, `${scrollId}.json`);
        const storageFile = path.join(scrollDataDir, 'storage.json');
        if (!fs.existsSync(storageFile) && fs.existsSync(legacyStorageFile)) {
            try {
                fs.copyFileSync(legacyStorageFile, storageFile);
                try { fs.unlinkSync(legacyStorageFile); } catch (_) {}
            } catch (_) {}
        }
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
                fs.mkdirSync(scrollDataDir, { recursive: true });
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
            const rec = holder.scrolls.get(scrollId);
            if (rec) rec.lastError = { where: String(event || ''), message: String(err && err.message ? err.message : message).slice(0, 500), time: Date.now() };
            if (self.appendLog) {
                const name = (manifest && (manifest.name?.zh || manifest.name)) || scrollId;
                self.appendLog(instanceId, `[卷轴:${name}] [错误] ${event} 处理器异常: ${message}\n`);
            }
        };

        // 能力声明门禁：清单未声明 permissions 时保持旧卷轴完全兼容（全部允许）；
        // 一旦声明了 permissions 数组，则只允许使用其中声明的能力（支持通配符 '*'）。
        const declaredPermissions = Array.isArray(manifest.permissions) ? manifest.permissions.map(String) : null;
        const hasCapability = (cap) => !declaredPermissions || declaredPermissions.includes('*') || declaredPermissions.includes(cap);
        const guardCapability = (cap, methodName, fallback) => {
            if (hasCapability(cap)) return { ok: true };
            logHandlerError('permission', new Error(`卷轴未声明权限 "${cap}"，调用 ${methodName} 被拒绝`));
            return { ok: false, value: fallback };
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

        const addRegisteredCommand = (entry) => {
            if (!entry) return;
            const record = holder.scrolls.get(scrollId);
            if (!record) return;
            let command = '';
            let description = '';
            let usage = '';
            let aliases = [];
            let handler = null;
            let adminOnly = false;
            let hidden = false;
            let cooldown = 0;
            if (typeof entry === 'string') {
                command = entry.trim();
            } else if (typeof entry === 'object') {
                const rawCmd = entry.command ?? entry.name ?? entry.cmd ?? '';
                command = typeof rawCmd === 'string' ? rawCmd.trim() : '';
                description = entry.description ?? entry.desc ?? entry.help ?? '';
                usage = entry.usage ?? '';
                if (Array.isArray(entry.aliases)) aliases = entry.aliases.filter(a => typeof a === 'string' && a.trim()).map(a => a.trim());
                else if (typeof entry.aliases === 'string') aliases = entry.aliases.split(/[,，\s]+/).filter(Boolean);
                handler = typeof entry.handler === 'function' ? entry.handler : null;
                adminOnly = entry.adminOnly === true || entry.opOnly === true;
                hidden = entry.hidden === true;
                const cd = Number(entry.cooldown);
                cooldown = Number.isFinite(cd) && cd > 0 ? cd : 0;
            }
            if (!command && aliases.length) command = aliases.shift();
            if (!command) return;
            if (!command.startsWith('!') && !command.startsWith('/')) command = '!' + command;
            usage = String(usage || command).trim();
            description = String(description || '').trim();
            aliases = Array.from(new Set(aliases.filter(a => a && a !== command)));
            if (!Array.isArray(record.commands)) record.commands = [];
            const exists = record.commands.find(c => c.command.toLowerCase() === command.toLowerCase());
            if (exists) {
                exists.description = description || exists.description;
                exists.usage = usage || exists.usage;
                exists.aliases = Array.from(new Set([...(exists.aliases || []), ...aliases])).filter(a => a.toLowerCase() !== command.toLowerCase());
                if (handler) exists.handler = handler;
                if (adminOnly) exists.adminOnly = true;
                if (hidden) exists.hidden = true;
                if (cooldown) exists.cooldown = cooldown;
                return;
            }
            record.commands.push({ command, aliases, usage, description, handler, adminOnly, hidden, cooldown });
        };

        const atomicWriteJson = (file, value) => {
            try {
                fs.mkdirSync(path.dirname(file), { recursive: true });
                const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
                fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
                fs.renameSync(tmp, file);
                return true;
            } catch (e) {
                logHandlerError('storage', e);
                return false;
            }
        };

        const resolveDataPath = (relative) => {
            const rel = String(relative == null ? '' : relative).replace(/\0/g, '');
            const target = path.resolve(scrollDataDir, rel);
            if (!isPathWithin(target, scrollDataDir, true)) throw new Error('禁止访问数据目录之外的路径');
            return target;
        };

        const loadUsercacheList = () => {
            try {
                const p = path.join(self.resolveInstanceDir(instanceId), 'usercache.json');
                if (!fs.existsSync(p)) return [];
                const arr = JSON.parse(fs.readFileSync(p, 'utf8'));
                return Array.isArray(arr) ? arr : [];
            } catch (_) { return []; }
        };
        const resolveProfileKey = (player) => {
            const raw = String(player == null ? '' : player).trim();
            if (!raw) return 'name:';
            if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) return 'uuid:' + raw.toLowerCase();
            const hit = loadUsercacheList().find(it => it && it.name && String(it.name).toLowerCase() === raw.toLowerCase());
            if (hit && hit.uuid) return 'uuid:' + String(hit.uuid).toLowerCase();
            return 'name:' + raw.toLowerCase();
        };

        // 实例级跨卷轴共享玩家档案文件: instances/<id>/scrolls/.data/profiles.json
        const profilesFile = path.join(holder.scrollsDir, '.data', 'profiles.json');
        const loadProfilesCache = () => {
            if (holder._profilesCache && typeof holder._profilesCache === 'object') return holder._profilesCache;
            try {
                const data = fs.existsSync(profilesFile) ? JSON.parse(fs.readFileSync(profilesFile, 'utf8')) : {};
                holder._profilesCache = (data && typeof data === 'object' && !Array.isArray(data)) ? data : {};
            } catch (_) { holder._profilesCache = {}; }
            return holder._profilesCache;
        };
        const saveProfilesCache = () => atomicWriteJson(profilesFile, loadProfilesCache());
        const cloneProfile = (p) => {
            try { return JSON.parse(JSON.stringify(p)); } catch (_) { return { ...p }; }
        };
        const resolveExistingProfile = (player) => {
            const profiles = loadProfilesCache();
            const raw = String(player == null ? '' : player).trim();
            const key = resolveProfileKey(raw);
            if (profiles[key]) return { key, profile: profiles[key] };
            const lower = raw.toLowerCase();
            for (const [k, p] of Object.entries(profiles)) {
                if (p && ((p.name && String(p.name).toLowerCase() === lower) || (p.uuid && String(p.uuid).toLowerCase() === lower))) {
                    return { key: k, profile: p };
                }
            }
            return { key, profile: null };
        };

        // 实例级跨卷轴共享键值存储
        const sharedStorageFile = path.join(holder.scrollsDir, '.data', 'shared.json');
        const loadSharedCache = () => {
            if (holder._sharedStorageCache && typeof holder._sharedStorageCache === 'object') return holder._sharedStorageCache;
            try {
                const data = fs.existsSync(sharedStorageFile) ? JSON.parse(fs.readFileSync(sharedStorageFile, 'utf8')) : {};
                holder._sharedStorageCache = (data && typeof data === 'object' && !Array.isArray(data)) ? data : {};
            } catch (_) { holder._sharedStorageCache = {}; }
            return holder._sharedStorageCache;
        };
        const saveSharedCache = () => atomicWriteJson(sharedStorageFile, loadSharedCache());

        // Cron 解析（5 段: 分 时 日 月 周；支持 * , - /）
        const matchCronField = (field, value, min, max) => {
            const f = String(field || '*').trim();
            if (!f) return true;
            for (const part of f.split(',')) {
                let range = part, step = 1;
                if (range.includes('/')) {
                    const [r, s] = range.split('/');
                    range = r; step = Math.max(1, parseInt(s, 10) || 1);
                }
                let lo, hi;
                if (range === '*') { lo = min; hi = max; }
                else if (range.includes('-')) {
                    const [a, b] = range.split('-').map(v => parseInt(v, 10));
                    lo = Number.isFinite(a) ? a : min; hi = Number.isFinite(b) ? b : max;
                } else {
                    lo = hi = parseInt(range, 10);
                }
                if (!Number.isFinite(lo) || !Number.isFinite(hi)) return false;
                if (value >= lo && value <= hi && ((value - lo) % step === 0)) return true;
            }
            return false;
        };
        const cronMatches = (expr, date) => {
            const parts = String(expr || '').trim().split(/\s+/);
            if (parts.length !== 5) return false;
            return matchCronField(parts[0], date.getMinutes(), 0, 59)
                && matchCronField(parts[1], date.getHours(), 0, 23)
                && matchCronField(parts[2], date.getDate(), 1, 31)
                && matchCronField(parts[3], date.getMonth() + 1, 1, 12)
                && matchCronField(parts[4], date.getDay(), 0, 6);
        };

        const httpAllowed = (urlStr) => {
            try {
                const u = new URL(String(urlStr));
                if (!['http:', 'https:'].includes(u.protocol)) return false;
                const allowedHosts = manifest.allowedHosts;
                if (Array.isArray(allowedHosts) && allowedHosts.length > 0) {
                    const host = u.hostname.toLowerCase();
                    return allowedHosts.some(a => {
                        const h = String(a || '').trim().toLowerCase().replace(/^\./, '');
                        return h && (host === h || host.endsWith('.' + h));
                    });
                }
                return true;
            } catch (_) { return false; }
        };
        const httpRequest = async (method, urlStr, dataOrOptions, maybeOptions) => {
            let data = dataOrOptions;
            let options = maybeOptions || {};
            if (method === 'GET' || method === 'DELETE') {
                options = dataOrOptions || {};
                data = undefined;
            }
            if (!httpAllowed(urlStr)) throw new Error('HTTP 请求目标不在允许的域名范围内');
            const { timeout = 8000, headers = {}, maxRedirects = 3, ...rest } = options || {};
            return axios({
                method,
                url: urlStr,
                data,
                headers,
                timeout: Math.max(500, Math.min(30000, Number(timeout) || 8000)),
                maxRedirects,
                ...rest
            });
        };

        const ctx = {
            id: scrollId,
            instanceId,
            manifest,
            config: manifest.config || {},
            // 每个卷轴独立的可读写数据文件夹（更新/重装卷轴不会丢失）
            dataDir: scrollDataDir,
            getDataDir: () => scrollDataDir,
            dataPath: (relative) => resolveDataPath(relative),
            storageFile,

            // 注册 /help 中展示的聊天指令（可被 !help 自动汇总）
            registerCommand: (command, description = '', options = {}) => {
                if (command && typeof command === 'object') return addRegisteredCommand(command);
                return addRegisteredCommand({ command, description, ...(options || {}) });
            },
            registerCommands: (list) => {
                if (!Array.isArray(list)) return;
                for (const item of list) addRegisteredCommand(item);
            },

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

            // 获取当前实例在线玩家列表（与面板状态同步）
            getOnlinePlayers: (targetInstanceId) => {
                const iid = targetInstanceId || instanceId;
                const state = self.instancesState ? (self.instancesState.get ? self.instancesState.get(iid) : self.instancesState[iid]) : null;
                if (!state || !state.onlinePlayers) return [];
                try { return Array.from(state.onlinePlayers); } catch (_) { return []; }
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
            },

            // 实例级跨卷轴共享存储
            sharedStorage: {
                get: (key, defaultValue) => {
                    const cache = loadSharedCache();
                    return cache[key] !== undefined ? cache[key] : defaultValue;
                },
                set: (key, value) => {
                    const cache = loadSharedCache();
                    cache[key] = value;
                    saveSharedCache();
                },
                delete: (key) => {
                    const cache = loadSharedCache();
                    delete cache[key];
                    saveSharedCache();
                },
                has: (key) => Object.prototype.hasOwnProperty.call(loadSharedCache(), key),
                keys: () => Object.keys(loadSharedCache()),
                getAll: () => ({ ...loadSharedCache() }),
                clear: () => {
                    holder._sharedStorageCache = {};
                    saveSharedCache();
                }
            },

            // 跨卷轴共享玩家档案（按 UUID 优先，历史数据/离线兼容名字）
            playerData: {
                keyOf: (player) => resolveProfileKey(player),
                get: (player) => {
                    const { profile } = resolveExistingProfile(player);
                    return profile ? cloneProfile(profile) : null;
                },
                set: (player, patch = {}) => {
                    const profiles = loadProfilesCache();
                    const { key, profile } = resolveExistingProfile(player);
                    const rawName = String(player || '').trim();
                    const now = Date.now();
                    const base = profile || { createdAt: now };
                    if (!base.name && rawName) base.name = rawName;
                    if (!base.uuid) {
                        const k = resolveProfileKey(rawName);
                        if (k.startsWith('uuid:')) base.uuid = k.slice(5);
                    }
                    Object.assign(base, patch || {});
                    if (!base.name && rawName) base.name = rawName;
                    base.updatedAt = now;
                    profiles[key] = base;
                    saveProfilesCache();
                    return cloneProfile(base);
                },
                add: (player, field, delta = 1) => {
                    if (!field) return 0;
                    const profiles = loadProfilesCache();
                    const { key, profile } = resolveExistingProfile(player);
                    const rawName = String(player || '').trim();
                    const now = Date.now();
                    const base = profile || { createdAt: now };
                    if (!base.name && rawName) base.name = rawName;
                    if (!base.uuid) {
                        const k = resolveProfileKey(rawName);
                        if (k.startsWith('uuid:')) base.uuid = k.slice(5);
                    }
                    const next = (Number.isFinite(Number(base[field])) ? Number(base[field]) : 0) + (Number(delta) || 0);
                    base[field] = next;
                    base.updatedAt = now;
                    profiles[key] = base;
                    saveProfilesCache();
                    return next;
                },
                increment: (player, field, delta = 1) => ctx.playerData.add(player, field, delta),
                remove: (player) => {
                    const profiles = loadProfilesCache();
                    const { key, profile } = resolveExistingProfile(player);
                    if (!profile) return false;
                    delete profiles[key];
                    saveProfilesCache();
                    return true;
                },
                all: () => {
                    const profiles = loadProfilesCache();
                    return Object.entries(profiles).map(([key, p]) => ({ key, ...cloneProfile(p) }));
                },
                leaderboard: (field, limit = 10) => {
                    if (!field) return [];
                    const max = Math.max(1, Math.min(100, Number(limit) || 10));
                    const profiles = loadProfilesCache();
                    return Object.entries(profiles)
                        .map(([key, p]) => ({
                            key,
                            name: (p && p.name) || key,
                            uuid: (p && p.uuid) || null,
                            value: Number.isFinite(Number(p && p[field])) ? Number(p[field]) : 0,
                            profile: cloneProfile(p || {})
                        }))
                        .sort((a, b) => b.value - a.value)
                        .slice(0, max);
                }
            },

            // 跨卷轴服务总线
            registerService: (name, service) => {
                const key = String(name || '').trim();
                if (!key) throw new Error('registerService 需要服务名');
                holder.services.set(key, { owner: scrollId, service });
                return () => {
                    const cur = holder.services.get(key);
                    if (cur && cur.owner === scrollId) holder.services.delete(key);
                };
            },
            getService: (name) => {
                const entry = holder.services.get(String(name || '').trim());
                return entry ? entry.service : null;
            },
            hasService: (name) => holder.services.has(String(name || '').trim()),
            listServices: () => Array.from(holder.services.keys()),

            // 自定义跨卷轴事件总线
            onEvent: (eventName, handler) => addListener(String(eventName || 'custom'), handler),
            emitEvent: (eventName, payload = {}) => {
                const name = String(eventName || 'custom');
                const set = holder.eventListeners[name];
                if (!set) return;
                for (const handler of set) {
                    try {
                        const ret = handler({ instanceId, event: name, ...payload });
                        if (ret && typeof ret.catch === 'function') ret.catch(err => logHandlerError('event:' + name, err));
                    } catch (err) { logHandlerError('event:' + name, err); }
                }
            },

            // 版本兼容辅助
            getMcVersion: (targetInstanceId) => {
                const iid = targetInstanceId || instanceId;
                const state = self.instancesState ? (self.instancesState.get ? self.instancesState.get(iid) : self.instancesState[iid]) : null;
                try { return self.getMcVersion(iid, state) || null; } catch (_) { return null; }
            },
            isModernVersion: (targetInstanceId) => {
                const iid = targetInstanceId || instanceId;
                const state = self.instancesState ? (self.instancesState.get ? self.instancesState.get(iid) : self.instancesState[iid]) : null;
                try { return isModernMcVersion(self.getMcVersion(iid, state)); } catch (_) { return false; }
            },
            adaptCommand: (command, targetInstanceId) => {
                const iid = targetInstanceId || instanceId;
                const state = self.instancesState ? (self.instancesState.get ? self.instancesState.get(iid) : self.instancesState[iid]) : null;
                try { return adaptCommand(command, self.getMcVersion(iid, state)); } catch (_) { return command; }
            },

            // 简单 Cron 调度（5 段：分 时 日 月 周，支持 * , - /）
            scheduleCron: (expr, taskFn) => {
                if (typeof taskFn !== 'function') throw new Error('scroll.scheduleCron 需要一个任务函数');
                if (String(expr || '').trim().split(/\s+/).length !== 5) throw new Error('无效的 Cron 表达式，需要 5 段');
                let lastKey = '';
                const timer = setInterval(() => {
                    const now = new Date();
                    const key = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}-${now.getHours()}-${now.getMinutes()}`;
                    if (key === lastKey) return;
                    if (!cronMatches(expr, now)) return;
                    lastKey = key;
                    try {
                        const ret = taskFn({ instanceId, date: now });
                        if (ret && typeof ret.catch === 'function') ret.catch(err => logHandlerError('scheduleCron', err));
                    } catch (err) { logHandlerError('scheduleCron', err); }
                }, 15000);
                const timers = recordTimers();
                if (timers) timers.add(timer);
                return () => {
                    clearInterval(timer);
                    if (timers) timers.delete(timer);
                };
            },

            // HTTP 请求辅助（支持 allowedHosts 白名单）
            http: {
                request: (options = {}) => {
                    const method = String(options.method || 'GET').toUpperCase();
                    if (method === 'GET' || method === 'DELETE') return httpRequest(method, options.url, options);
                    return httpRequest(method, options.url, options.data, options);
                },
                get: (url, options = {}) => httpRequest('GET', url, options),
                post: (url, data, options = {}) => httpRequest('POST', url, data, options),
                delete: (url, options = {}) => httpRequest('DELETE', url, options)
            },

            // 富文本与分页内置工具
            sendRichMessage: async (player, component, targetInstanceId) => {
                const iid = targetInstanceId || instanceId;
                const target = player || '@a';
                return self.sendCommand(iid, `tellraw ${target} ${JSON.stringify(component)}`);
            },
            sendButton: async (player, label, runCommand, hoverText = '', targetInstanceId) => {
                const iid = targetInstanceId || instanceId;
                const component = {
                    text: String(label || ''),
                    color: 'aqua',
                    bold: true,
                    clickEvent: { action: 'run_command', value: String(runCommand || '') },
                    hoverEvent: { action: 'show_text', value: String(hoverText || '点击执行') }
                };
                return self.sendCommand(iid, `tellraw ${player} ${JSON.stringify(component)}`);
            },
            sendPagedMessages: async (player, lines = [], page = 1, pageSize = 8, title = '') => {
                const list = Array.isArray(lines) ? lines.slice() : [];
                const size = Math.max(1, Math.min(30, Number(pageSize) || 8));
                const totalPages = Math.max(1, Math.ceil(list.length / size));
                const cur = Math.max(1, Math.min(totalPages, Number(page) || 1));
                if (title) await ctx.sendMessage(player, title);
                const slice = list.slice((cur - 1) * size, cur * size);
                for (const line of slice) await ctx.sendMessage(player, line);
                if (totalPages > 1) await ctx.sendMessage(player, `§7第 ${cur}/${totalPages} 页`);
                return { page: cur, totalPages, total: list.length };
            }
        };

        // 能力声明门禁包装（仅当 manifest.permissions 明确声明时生效）
        const wrapCap = (target, key, cap) => {
            const orig = target && target[key];
            if (typeof orig !== 'function') return;
            const isAsync = orig.constructor && orig.constructor.name === 'AsyncFunction';
            target[key] = (...args) => {
                const checked = guardCapability(cap, key, undefined);
                if (!checked.ok) return isAsync ? Promise.resolve(undefined) : undefined;
                return orig.apply(target, args);
            };
        };
        const capMap = {
            command: ['sendCommand', 'broadcast', 'sendMessage', 'sendActionBar', 'sendTitle', 'playSound', 'silenceCommandFeedback', 'registerCommand', 'registerCommands', 'sendRichMessage', 'sendButton', 'sendPagedMessages'],
            storage: ['getDataDir', 'dataPath'],
            schedule: ['schedule', 'scheduleOnce', 'scheduleCron'],
            events: ['onPlayerJoin', 'onPlayerQuit', 'onChat', 'onDeath', 'onAdvancement', 'onLog', 'onServerStart', 'onServerStop', 'onEvent', 'emitEvent'],
            players: ['getOnlinePlayers'],
            service: ['registerService', 'getService', 'hasService', 'listServices']
        };
        for (const [cap, keys] of Object.entries(capMap)) {
            for (const key of keys) wrapCap(ctx, key, cap);
        }
        for (const ns of ['storage', 'sharedStorage', 'playerData']) {
            const cap = ns === 'playerData' || ns === 'sharedStorage' ? 'storage' : 'storage';
            for (const key of Object.keys(ctx[ns] || {})) wrapCap(ctx[ns], key, cap);
        }
        for (const key of Object.keys(ctx.http || {})) wrapCap(ctx.http, key, 'http');
        return ctx;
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
            this.recordRecentScrollCommand(iid, adapted);
            const settings = this.getInstanceSettings(iid);
            if (this.appendLog && !settings.hideCommandOutput) {
                this.appendLog(iid, `> [卷轴] ${adapted}\n`);
            }
            return true;
        } catch (e) {
            return false;
        }
    }

    /**
     * 记录最近一次卷轴后台指令（用于隐藏对应的服务端控制台响应）
     */
    recordRecentScrollCommand(instanceId, command) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const now = Date.now();
        const list = (this._recentCommands.get(iid) || []).filter(item => now - item.at <= SCROLL_RECENT_COMMAND_WINDOW_MS);
        list.push({ at: now, command: String(command || '') });
        if (list.length > 50) list.splice(0, list.length - 50);
        this._recentCommands.set(iid, list);
    }

    /**
     * 获取最近窗口内的卷轴后台指令列表（供控制台回显过滤使用）
     */
    getRecentScrollCommands(instanceId) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const now = Date.now();
        const list = this._recentCommands.get(iid);
        if (!list || !list.length) return [];
        const kept = list.filter(item => now - item.at <= SCROLL_RECENT_COMMAND_WINDOW_MS);
        if (kept.length !== list.length) this._recentCommands.set(iid, kept);
        return kept;
    }

    /**
     * 判断指定实例最近是否有卷轴后台指令
     */
    hasRecentScrollCommand(instanceId) {
        return this.getRecentScrollCommands(instanceId).length > 0;
    }

    /**
     * 当实例开启「隐藏卷轴指令输出」时，过滤将要显示在面板控制台/日志中的行；
     * 原始日志仍会继续分发给卷轴事件处理器，因此不会影响卷轴的数据解析与判定。
     */
    filterConsoleMessageForDisplay(instanceId, msg) {
        if (!msg) return msg;
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        let settings;
        try {
            settings = this.getInstanceSettings(iid);
        } catch (_) {
            return msg;
        }
        if (!settings.hideCommandOutput) return msg;

        const raw = String(msg);
        const eol = raw.includes('\r\n') ? '\r\n' : '\n';
        const hadTrailingNewline = /\r?\n$/.test(raw);
        const lines = raw.split(/\r?\n/);
        if (hadTrailingNewline) lines.pop();
        const recentCommands = this.getRecentScrollCommands(iid);
        const kept = [];
        for (const line of lines) {
            const cleanLine = line
                .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
                .replace(/(?:§|¤)[0-9a-fk-or]/gi, '');
            if (/^\s*>\s*\[卷轴\]/.test(cleanLine)) continue;
            if (recentCommands.length) {
                let body = cleanLine.replace(/^.*?\]:\s*/, '').replace(/^\[Not Secure\]\s*/i, '').replace(/^System chat:\s*/i, '').trim();
                if (body && SCROLL_COMMAND_RESPONSE_RULES.some(rule => rule.pattern.test(body) && (!rule.command || recentCommands.some(item => rule.command.test(item.command))))) continue;
            }
            kept.push(line);
        }
        if (!kept.length) return '';
        return kept.join(eol) + (hadTrailingNewline ? eol : '');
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

            // 兼容队伍/称号前缀：<[猎手] Henvei> message、<[称号] [前缀] Player> message
            const chatMatch = line.match(/(?:<|\[Chat\]\s*<)([^<>]+)>\s*(.*)/);
            if (chatMatch) {
                const inner = chatMatch[1].trim();
                const nameMatch = inner.match(/([a-zA-Z0-9_.-]{1,16})\s*$/);
                if (!nameMatch) continue;
                const player = nameMatch[1];
                const message = chatMatch[2].trim();
                if (/^!(?:help|帮助)$/i.test(message)) {
                    try { this.sendScrollHelp(instanceId, player); } catch (e) {
                        console.error(`[ScrollEngine:${instanceId}] 发送 !help 失败:`, e);
                    }
                    continue;
                }
                try {
                    if (this.dispatchChatCommand(instanceId, player, message, line)) continue;
                } catch (e) {
                    console.error(`[ScrollEngine:${instanceId}] 分发聊天指令失败:`, e);
                }
                for (const handler of holder.eventListeners.chat) {
                    try { handler({ instanceId, player, message, raw: line }); } catch (e) {}
                }
                continue; // 聊天内容不参与死亡判定，避免玩家在聊天中伪造死亡消息
            }

            // 成就/进度广播（支持 26.x 归一化日志与中英文客户端文本）
            const bodyNoPrefix = body.replace(/^(?:\[[^\]]+\]\s*)+/, '');
            const advMatch = bodyNoPrefix.match(/^([a-zA-Z0-9_.-]+)\s+(?:has made the advancement|has completed the challenge|has reached the goal|完成了进度|达成了进度|完成了挑战|达成了目标)\s*(?:\[([^\]]+)\]|(.+))?$/i);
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
            const deathMatch = bodyNoPrefix.match(/^([a-zA-Z0-9_.-]+)\s+((?:was\s+|died\b|fell\s+|blew\s+up\b|burned\b|drowned\b|suffocated\b|starved\b|froze\b|hit\s+the\s+ground\b|experienced\s+kinetic\b|walked\s+into\b|tried\s+to\s+swim\b|discovered\s+the\s+floor\b|withered\b|succumbed\b|went\s+up\s+in\s+flames\b|went\s+off\s+with\s+a\s+bang\b|left\s+the\s+confines\b|squished\b|pricked\b|poked\b|crammed\b|roasted\b|frozen\b|speared\b|pummeled\b|squashed\b|skewered\b|obliterated\b|stung\b|struck\b|smote\b|slain\b|killed\b|crashed\b|dehydrated\b|didn't\s+want\s+to\s+live\b).*)$/i);
            if (deathMatch) {
                player = deathMatch[1];
                deathReason = deathMatch[2].trim();
            } else {
                const cnDeath = bodyNoPrefix.match(/^([a-zA-Z0-9_.-]+)\s+((?:被|摔死|溺死|烧死|被射杀|被炸死|在墙里窒息|从高处摔落|饿死|冻死|窒息|烧焦|烤死|挤死|刺死|蛰死|被砸死).*)$/);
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
     * 判断玩家是否为 OP（读取实例 ops.json + usercache.json）
     */
    isPlayerOp(instanceId, player) {
        try {
            const instDir = this.resolveInstanceDir(instanceId);
            const opsPath = path.join(instDir, 'ops.json');
            if (!fs.existsSync(opsPath)) return false;
            const ops = JSON.parse(fs.readFileSync(opsPath, 'utf8'));
            if (!Array.isArray(ops) || !ops.length) return false;
            const nameLower = String(player || '').toLowerCase();
            const uuidSet = new Set(ops.map(o => String(o && o.uuid || '').toLowerCase()).filter(Boolean));
            let uuid = '';
            try {
                const cachePath = path.join(instDir, 'usercache.json');
                if (fs.existsSync(cachePath)) {
                    const arr = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
                    const hit = Array.isArray(arr) ? arr.find(x => x && x.name && String(x.name).toLowerCase() === nameLower) : null;
                    if (hit && hit.uuid) uuid = String(hit.uuid).toLowerCase();
                }
            } catch (_) {}
            return ops.some(o => {
                if (!o) return false;
                if (o.uuid && uuid && String(o.uuid).toLowerCase() === uuid) return true;
                if (o.name && String(o.name).toLowerCase() === nameLower) return true;
                return false;
            });
        } catch (_) { return false; }
    }

    /**
     * 统一聊天指令路由：匹配卷轴注册的命令，处理权限/冷却并调用 handler。
     * 返回 true 表示已由统一路由处理，false 表示交给旧版 onChat 监听器。
     */
    dispatchChatCommand(instanceId, player, message, rawLine) {
        const holder = this.instanceHolders.get(instanceId);
        if (!holder || !message) return false;
        const text = String(message).trim();
        if (!text) return false;
        const token = text.split(/\s+/)[0];
        const tokenLower = token.toLowerCase();
        let matched = null;
        let matchedRecord = null;
        for (const [scrollId, record] of holder.scrolls) {
            if (!record || record.active === false) continue;
            if (record.manifest && record.manifest.enabled === false) continue;
            const cmds = Array.isArray(record.commands) ? record.commands : [];
            for (const cmd of cmds) {
                if (!cmd || !cmd.command) continue;
                const names = [cmd.command, ...(Array.isArray(cmd.aliases) ? cmd.aliases : [])];
                if (names.some(n => String(n || '').toLowerCase() === tokenLower)) {
                    matched = cmd;
                    matchedRecord = record;
                    break;
                }
            }
            if (matched) break;
        }
        if (!matched) return false;
        const scrollName = matchedRecord?.manifest
            ? (typeof matchedRecord.manifest.name === 'object' ? (matchedRecord.manifest.name.zh || matchedRecord.manifest.name.en || matchedRecord.id) : (matchedRecord.manifest.name || matchedRecord.id))
            : (matchedRecord?.id || '');
        const reply = (msg) => {
            try { this.sendCommand(instanceId, `tellraw ${player} ${JSON.stringify({ text: String(msg) })}`); } catch (_) {}
        };
        if (matched.adminOnly && !this.isPlayerOp(instanceId, player)) {
            reply('§c[权限] 该命令仅管理员/OP 可用。');
            return true;
        }
        const now = Date.now();
        const cooldownMs = (Number(matched.cooldown) > 0 ? Number(matched.cooldown) : 0) * 1000;
        const cdKey = `${matchedRecord.id}:${matched.command.toLowerCase()}:${String(player).toLowerCase()}`;
        if (cooldownMs > 0) {
            const last = holder.commandCooldowns.get(cdKey) || 0;
            const remain = cooldownMs - (now - last);
            if (remain > 0) {
                reply(`§c[冷却] 命令 ${matched.command} 冷却中，请 §e${Math.ceil(remain / 1000)} §c秒后再试。`);
                return true;
            }
        }
        if (typeof matched.handler !== 'function') {
            // 仅声明了元数据的旧版卷轴：放行给 onChat 自行解析
            return false;
        }
        if (cooldownMs > 0) holder.commandCooldowns.set(cdKey, now);
        const argsText = text.slice(token.length).trim();
        const args = argsText ? argsText.split(/\s+/) : [];
        const ctx = matchedRecord.context;
        const payload = {
            instanceId,
            player,
            command: matched.command,
            alias: token,
            args,
            argsText,
            message: text,
            raw: rawLine,
            scrollName,
            reply,
            sendMessage: reply,
            broadcast: (msg) => ctx.broadcast(msg),
            sendActionBar: (msg) => ctx.sendActionBar(player, msg),
            playSound: (sound) => ctx.playSound(player, sound),
            dataDir: ctx.dataDir,
            storage: ctx.storage,
            playerData: ctx.playerData,
            sharedStorage: ctx.sharedStorage,
            service: {
                register: (name, impl) => ctx.registerService(name, impl),
                get: (name) => ctx.getService(name),
                has: (name) => ctx.hasService(name),
                list: () => ctx.listServices()
            }
        };
        try {
            const ret = matched.handler(payload);
            if (ret && typeof ret.catch === 'function') {
                ret.catch(err => {
                    const msg = err && err.message ? err.message : String(err);
                    try { if (matchedRecord) matchedRecord.lastError = { where: 'command:' + matched.command, message: msg.slice(0, 500), time: Date.now() }; } catch (_) {}
                    console.error(`[ScrollEngine:${instanceId}] 命令 ${matched.command} 执行异常:`, err);
                    reply(`§c[错误] 命令执行失败: ${msg}`);
                });
            }
        } catch (err) {
            const msg = err && err.message ? err.message : String(err);
            if (matchedRecord) matchedRecord.lastError = { where: 'command:' + matched.command, message: msg.slice(0, 500), time: Date.now() };
            console.error(`[ScrollEngine:${instanceId}] 命令 ${matched.command} 执行异常:`, err);
            reply(`§c[错误] 命令执行失败: ${msg}`);
        }
        return true;
    }

    /**
     * 汇总并发送当前实例所有活跃卷轴注册的聊天指令说明（!help / !帮助）
     */
    sendScrollHelp(instanceId, player) {
        const holder = this.instanceHolders.get(instanceId);
        if (!holder || !player) return;
        const entries = [{
            command: '!help',
            aliases: ['!帮助'],
            usage: '!help',
            description: '显示当前服务器所有可用命令与说明',
            scrollName: '系统'
        }];
        const seen = new Set(['!help']);
        const addEntry = (raw, scrollName) => {
            if (!raw || !raw.command || raw.hidden) return;
            const command = String(raw.command).trim();
            if (!command) return;
            const key = command.toLowerCase();
            if (seen.has(key)) return;
            seen.add(key);
            entries.push({
                command,
                aliases: Array.isArray(raw.aliases) ? raw.aliases : [],
                usage: raw.usage || command,
                description: raw.description || '',
                scrollName: scrollName || ''
            });
        };
        for (const [scrollId, record] of holder.scrolls) {
            if (!record || record.active === false) continue;
            if (record.manifest && record.manifest.enabled === false) continue;
            const manifest = record.manifest || {};
            const scrollName = typeof manifest.name === 'object'
                ? (manifest.name.zh || manifest.name.en || scrollId)
                : (manifest.name || scrollId);
            const cmds = Array.isArray(record.commands) ? record.commands : [];
            for (const cmd of cmds) addEntry(cmd, scrollName);
        }
        entries.sort((a, b) => a.command.localeCompare(b.command));
        const sendLine = (line) => {
            this.sendCommand(instanceId, `tellraw ${player} ${JSON.stringify({ text: line })}`);
        };
        sendLine('§6========== §e可用命令帮助 §6==========');
        const maxLines = 30;
        for (const item of entries.slice(0, maxLines)) {
            const usage = item.usage || item.command;
            const aliasText = item.aliases && item.aliases.length
                ? ` §8(别名: ${item.aliases.join(' / ')})`
                : '';
            const scrollTag = item.scrollName ? ` §8[${item.scrollName}]` : '';
            sendLine(`§e${usage} §7- ${item.description || '无说明'}${aliasText}${scrollTag}`);
        }
        if (entries.length > maxLines) {
            sendLine(`§7... 还有 ${entries.length - maxLines} 条命令未显示`);
        }
        sendLine(`§6==================================`);
        if (typeof this.sendCommand === 'function') {
            // 帮助信息使用控制台指令发送，不额外触发卷轴聊天事件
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
                lastError: record ? (record.lastError || null) : null,
                config: manifest.config || {},
                configSchema: manifest.configSchema || [],
                permissions: Array.isArray(manifest.permissions) ? manifest.permissions : [],
                dependencies: Array.isArray(manifest.dependencies) ? manifest.dependencies : [],
                entry: resolveScrollEntryRel(manifest),
                dependencyWarnings: (Array.isArray(manifest.dependencies) ? manifest.dependencies : []).filter(dep => {
                    const depRec = holder.scrolls.get(dep);
                    return !depRec || !depRec.active;
                }).map(dep => `缺少依赖卷轴: ${dep}`),
                commands: record && Array.isArray(record.commands) ? record.commands : [],
                stats: {
                    active: !!(record && record.active),
                    timers: record && record.timers ? record.timers.size : 0,
                    listeners: record && record.listeners ? record.listeners.length : 0,
                    commands: record && Array.isArray(record.commands) ? record.commands.length : 0,
                    loadedAt: record ? (record.loadedAt || null) : null
                }
            });
        }
        return list;
    }

    /**
     * 校验并规范化卷轴配置补丁
     */
    validateConfigPatch(manifest, patch) {
        const out = {};
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { ok: false, error: '配置格式错误', patch: out };
        const schema = manifest && manifest.configSchema;
        const fields = new Map();
        if (Array.isArray(schema)) {
            for (const item of schema) if (item && typeof item === 'object' && item.key) fields.set(item.key, item);
        } else if (schema && typeof schema === 'object') {
            for (const [key, def] of Object.entries(schema)) {
                if (def && typeof def === 'object' && !Array.isArray(def)) fields.set(key, def);
                else fields.set(key, { type: typeof def === 'boolean' ? 'boolean' : (typeof def === 'number' ? 'number' : 'text') });
            }
        }
        for (const [key, rawVal] of Object.entries(patch)) {
            const field = fields.get(key);
            if (!field) { out[key] = rawVal; continue; }
            const type = String(field.type || 'text').toLowerCase();
            const label = field.title || field.label || key;
            if (type === 'boolean') {
                if (typeof rawVal === 'boolean') out[key] = rawVal;
                else if (typeof rawVal === 'string') {
                    const v = rawVal.trim().toLowerCase();
                    if (['true', '1', 'on', 'yes'].includes(v)) out[key] = true;
                    else if (['false', '0', 'off', 'no', ''].includes(v)) out[key] = false;
                    else return { ok: false, error: `${label} 必须是布尔值`, patch: out };
                } else if (rawVal === 1 || rawVal === 0) out[key] = !!rawVal;
                else return { ok: false, error: `${label} 必须是布尔值`, patch: out };
            } else if (type === 'number') {
                const num = Number(rawVal);
                if (!Number.isFinite(num)) return { ok: false, error: `${label} 必须是数字`, patch: out };
                if (field.min !== undefined && num < Number(field.min)) return { ok: false, error: `${label} 不能小于 ${field.min}`, patch: out };
                if (field.max !== undefined && num > Number(field.max)) return { ok: false, error: `${label} 不能大于 ${field.max}`, patch: out };
                out[key] = num;
            } else if (type === 'select') {
                const options = Array.isArray(field.options) ? field.options : [];
                const match = options.find(o => (o && typeof o === 'object') ? String(o.value) === String(rawVal) : String(o) === String(rawVal));
                if (match === undefined) return { ok: false, error: `${label} 不是可选项`, patch: out };
                out[key] = (match && typeof match === 'object') ? match.value : match;
            } else {
                if (rawVal !== null && typeof rawVal === 'object') return { ok: false, error: `${label} 必须是文本`, patch: out };
                const str = rawVal === null || rawVal === undefined ? '' : String(rawVal);
                if (field.maxLength !== undefined && str.length > Number(field.maxLength)) return { ok: false, error: `${label} 长度不能超过 ${field.maxLength}`, patch: out };
                out[key] = str;
            }
        }
        return { ok: true, patch: out };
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
            if (body.hideCommandOutput !== undefined && typeof body.hideCommandOutput !== 'boolean') {
                return res.status(400).json({ error: '隐藏指令输出设置必须为布尔值' });
            }

            const patch = { commandFeedback: body.commandFeedback };
            if (body.hideCommandOutput !== undefined) patch.hideCommandOutput = body.hideCommandOutput;
            const settings = this.saveInstanceSettings(req.instanceId, patch);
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

            const checked = this.validateConfigPatch(manifest, req.body.config || {});
            if (!checked.ok) return res.status(400).json({ error: checked.error });
            manifest.config = { ...(manifest.config || {}), ...checked.patch };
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
            const scrollDir = path.join(holder.scrollsDir, id);
            const manifestPath = path.join(scrollDir, 'scroll.json');
            if (!isPathWithin(scrollDir, holder.scrollsDir)) {
                return res.status(400).json({ error: '无效的卷轴路径' });
            }

            let manifestStr = '{}';
            let manifestObj = {};
            if (fs.existsSync(manifestPath)) {
                manifestStr = fs.readFileSync(manifestPath, 'utf8');
                try { manifestObj = JSON.parse(manifestStr) || {}; } catch (_) { manifestObj = {}; }
            }
            const entryRel = resolveScrollEntryRel(manifestObj);
            const entryPath = path.resolve(scrollDir, entryRel);
            if (!isPathWithin(entryPath, scrollDir)) {
                return res.status(400).json({ error: '无效的卷轴入口路径' });
            }
            if (!fs.existsSync(entryPath)) return res.status(404).json({ error: `卷轴入口文件不存在: ${entryRel}` });

            const code = fs.readFileSync(entryPath, 'utf8');
            res.json({ code, manifest: manifestStr, entry: entryRel });
        });

        // 5. 保存卷轴代码并热重载
        router.post('/:id/code', scrollGuard, withInstance, async (req, res) => {
            const id = sanitizeScrollId(req.params.id);
            if (!id) return res.status(400).json({ error: '无效的卷轴 ID' });
            const holder = this.getOrCreateHolder(req.instanceId);
            const scrollDir = path.join(holder.scrollsDir, id);
            const manifestPath = path.join(scrollDir, 'scroll.json');
            if (!isPathWithin(scrollDir, holder.scrollsDir)) {
                return res.status(400).json({ error: '无效的卷轴路径' });
            }
            const { code, manifestStr } = req.body;

            // 清单优先使用本次提交的内容；否则读取磁盘上的 scroll.json，以其中的 main 定位入口
            let manifestObj = null;
            if (typeof manifestStr === 'string') {
                try {
                    manifestObj = JSON.parse(manifestStr);
                } catch (e) {
                    return res.status(400).json({ error: 'scroll.json 格式错误: ' + e.message });
                }
            } else if (fs.existsSync(manifestPath)) {
                try { manifestObj = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch (_) { manifestObj = null; }
            }

            const entryRel = resolveScrollEntryRel(manifestObj);
            const entryPath = path.resolve(scrollDir, entryRel);
            if (!isPathWithin(entryPath, scrollDir)) {
                return res.status(400).json({ error: '无效的卷轴入口路径' });
            }

            if (typeof manifestStr === 'string') {
                fs.writeFileSync(manifestPath, JSON.stringify(manifestObj, null, 2), 'utf8');
            }
            if (typeof code === 'string') {
                fs.mkdirSync(path.dirname(entryPath), { recursive: true });
                fs.writeFileSync(entryPath, code, 'utf8');
            }

            try {
                await this.loadScroll(req.instanceId, id);
                res.json({ success: true, entry: entryRel });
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

                // 入口文件校验（main 字段缺省为 index.js）
                const entryRel = resolveScrollEntryRel(meta);
                if (!zip.getEntry(entryRel)) {
                    throw new Error(`无效的卷轴包：缺少入口文件 ${entryRel}`);
                }

                // 包哈希与静态风险扫描（辅助安全提示，不阻断旧版兼容卷轴）
                let zipSha256 = '';
                try { zipSha256 = crypto.createHash('sha256').update(fs.readFileSync(req.file.path)).digest('hex'); } catch (_) {}
                const riskFindings = [];
                try {
                    for (const entry of zip.getEntries()) {
                        if (!entry.entryName || !/\.(js|mjs|cjs)$/i.test(entry.entryName)) continue;
                        const code = entry.getData().toString('utf8');
                        const patterns = [
                            [/require\(\s*['"](?:node:)?(fs|fs-extra)['"]\s*\)/, '直接访问文件系统 (fs)'],
                            [/require\(\s*['"](?:node:)?child_process['"]\s*\)/, '启动外部进程 (child_process)'],
                            [/require\(\s*['"](?:node:)?(?:net|tls|dgram)['"]\s*\)/, '直接网络套接字 (net/tls)'],
                            [/\beval\s*\(|new\s+Function\s*\(/, '动态执行代码 (eval/Function)'],
                            [/\bprocess\.(?:exit|kill|binding|mainModule)\b/, '访问进程控制接口 (process)']
                        ];
                        for (const [re, label] of patterns) {
                            if (re.test(code)) riskFindings.push(`${entry.entryName}: ${label}`);
                        }
                    }
                } catch (_) {}
                const riskLevel = riskFindings.some(f => f.includes('外部进程') || f.includes('进程控制')) ? 'high'
                    : (riskFindings.length ? 'medium' : 'low');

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
                        scrollId,
                        sha256: zipSha256,
                        permissions: Array.isArray(meta.permissions) ? meta.permissions : [],
                        risk: { level: riskLevel, findings: riskFindings }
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
                // 商店索引提供 sha256 时校验压缩包完整性
                let expectedSha = typeof req.body.sha256 === 'string' ? req.body.sha256 : '';
                if (!expectedSha) {
                    try {
                        const shopJsonPath2 = path.join(this.projectRoot, 'docs', 'scrolls_shop', 'scrolls.json');
                        if (fs.existsSync(shopJsonPath2)) {
                            const shopList = JSON.parse(fs.readFileSync(shopJsonPath2, 'utf8'));
                            const shopItem = Array.isArray(shopList) ? shopList.find(s => s && s.id === id) : null;
                            if (shopItem && shopItem.sha256) expectedSha = shopItem.sha256;
                        }
                    } catch (_) {}
                }
                if (expectedSha) {
                    const actualSha = crypto.createHash('sha256').update(zipBuffer).digest('hex');
                    if (actualSha !== String(expectedSha).toLowerCase()) {
                        return res.status(400).json({ error: '卷轴包 SHA-256 校验失败，可能已被篡改或下载不完整' });
                    }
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
