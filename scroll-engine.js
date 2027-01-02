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
const {
    ERROR_CODES,
    validateManifest,
    validateScrollPackage,
    validateScrollDirectory,
    scanSourceCode,
    scanScrollDirectory,
    scanRiskDirectory,
    describeErrors
} = require('./bridge');
const { applySemanticApi } = require('./bridge/context.js');
const { createRuntime } = require('./bridge/runtime.js');
const { normalizeDeathReason, EVENT_NAMES } = require('./bridge/translate/events.js');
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
    { pattern: /^Changed title display times for /i, command: /\btitle\s+/i },
    { pattern: /^Displayed dialog to /i, command: /\bdialog\s+show\b/i },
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

// 卷轴卸载时用于中止挂起的 sleep()，让卷轴内部 async 流程能及时退出
function createScrollCancelError() {
    const err = new Error('scroll unloaded');
    err.__scrollCancelled = true;
    return err;
}

class ScrollEngine {
    constructor(options = {}) {
        this.projectRoot = options.projectRoot || process.cwd();
        this.instancesDir = options.instancesDir || path.join(this.projectRoot, 'instances');
        this.getInstanceDir = options.getInstanceDir || ((id) => path.join(this.instancesDir, id));
        this.getInstances = options.getInstances || (() => []);
        this.instancesState = options.instancesState || null;
        this.getActiveInstanceId = options.getActiveInstanceId || (() => 'default');
        this.appendLog = options.appendLog || null;
        this.getLogs = typeof options.getLogs === 'function' ? options.getLogs : (() => []);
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
        // 实例级指令限流令牌桶（防止异常脚本把服务端主线程打满）
        this._cmdRate = new Map();
        this._cmdRateWarnAt = new Map();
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
        const now = Date.now();
        const cached = this._settingsCache.get(iid);
        // 设置文件只由面板自身写入（saveInstanceSettings / setInstanceRuntimeFlags 会主动失效缓存）；
        // 对磁盘的 mtime 校验最多每 3 秒一次，避免每条控制台日志都执行同步 stat 系统调用。
        if (cached && (now - (cached.checkedAt || 0) < 3000)) {
            return { ...cached.settings };
        }
        let stat = null;
        try {
            if (fs.existsSync(file)) stat = fs.statSync(file);
        } catch (_) {
            stat = null;
        }
        const cacheKey = `${stat ? stat.mtimeMs : 0}:${stat ? stat.size : 0}`;
        if (cached && cached.key === cacheKey) {
            cached.checkedAt = now;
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
        this._settingsCache.set(iid, { key: cacheKey, settings: { ...merged }, checkedAt: now });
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
            mode: settings.commandFeedback,
            bridge: this.getBridgeStatus(iid)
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
                // 不兼容（旧接口/未声明 apiVersion）的卷轴记录，仅用于面板展示，不会被加载运行
                incompatible: new Map(),
                services: new Map(),
                commandCooldowns: new Map(),
                // 语义事件总线（Bridge API v1 / 按实例）
                semanticEvents: new Map(),
                unavailableEvents: new Set(),
                bridgeRuntime: null,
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
     * 获取卷轴通过 registerService 暴露的命名服务
     */
    getScrollService(instanceId, serviceName) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const name = String(serviceName || '').trim();
        if (!name) return null;
        const holder = this.instanceHolders.get(iid);
        if (!holder || !holder.services) return null;
        const entry = holder.services.get(name);
        return entry && entry.service ? entry.service : null;
    }

    /**
     * 获取指定卷轴注册的通用操作面板服务（约定服务实现 getPanel + invokePanelAction）。
     * 面板不感知具体卷轴业务，只按卷轴自己声明的描述渲染与调用。
     */
    getScrollPanelService(instanceId, scrollId) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const holder = this.instanceHolders.get(iid);
        if (!holder || !holder.services || !scrollId) return null;
        for (const entry of holder.services.values()) {
            if (!entry || entry.owner !== scrollId) continue;
            const svc = entry.service;
            if (svc && typeof svc.getPanel === 'function' && typeof svc.invokePanelAction === 'function') return svc;
        }
        return null;
    }

    /**
     * 获取（或创建）指定实例的兼容层运行时
     */
    getBridgeRuntime(instanceId) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const holder = this.getOrCreateHolder(iid);
        if (!holder.bridgeRuntime) {
            holder.bridgeRuntime = createRuntime({ engine: this, holder, instanceId: iid });
        }
        return holder.bridgeRuntime;
    }

    /**
     * 实例就绪/启动后尝试连接原生桥（MSMP + RCON），失败自动降级不阻塞
     */
    async connectInstanceBridge(instanceId, options = {}) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const holder = this.getOrCreateHolder(iid);
        // 复用同一个 runtime 对象：已加载卷轴的上下文在创建时就绑定了它，
        // 若在此处替换成新对象，卷轴会继续访问已关闭的旧 runtime（例如服务器重启后
        // scoreboard.read 等读取能力全部消失，Dialog 按钮点击无反应、世界 Boss 缺能力）。
        const runtime = this.getBridgeRuntime(iid);
        try { runtime.close(); } catch (_) {}
        const epoch = (holder.bridgeEpoch = (Number(holder.bridgeEpoch) || 0) + 1);
        const instDir = this.resolveInstanceDir(iid);
        const bridgeConfig = require('./bridge/config.js');
        holder.bridgeErrors = holder.bridgeErrors || {};

        // 0. 按需部署数据包采样器（位置 / 世界时间），仅针对声明了相关能力的兼容卷轴
        try {
            this.prepareSampler(iid, { reload: options.reloadSampler !== false });
        } catch (err) {
            holder.bridgeErrors = holder.bridgeErrors || {};
            holder.bridgeErrors.sampler = err.message;
        }

        let state = bridgeConfig.readState(instDir);
        // 若配置尚未注入（例如实例由旧流程启动），补一次注入（下次重启生效）
        if (options.injectIfMissing) {
            try {
                if (!state.rcon) await bridgeConfig.ensureRconConfig(instDir);
                if (!state.management) await bridgeConfig.ensureManagementConfig(instDir);
                state = bridgeConfig.readState(instDir);
            } catch (err) {
                holder.bridgeErrors.config = err.message;
            }
        }

        // 1. RCON
        if (state.rcon && state.rcon.port && state.rcon.password) {
            try {
                const { createRconClient } = require('./bridge/adapters/rcon.js');
                const client = createRconClient({ host: '127.0.0.1', port: state.rcon.port, password: state.rcon.password });
                runtime.attachRconClient(client);
                this._startRconConnectRetry(iid, runtime, client, options.rconRetries !== undefined ? Number(options.rconRetries) : 12, epoch);
            } catch (err) {
                holder.bridgeErrors.rcon = err.message;
            }
        }

        // 2. MSMP（官方 Server Management Protocol）：仅 MC 1.21.9+ / 26.x 可用
        let smpSupported = true;
        try {
            const { supportsMsmpVersion } = require('./bridge/adapters/smp.js');
            smpSupported = supportsMsmpVersion(runtime.getMcVersion());
        } catch (_) { smpSupported = true; }
        if (state.management && state.management.port && smpSupported) {
            this._startSmpConnect(iid, runtime, state.management.port, options.smpRetries !== undefined ? Number(options.smpRetries) : 20, holder, epoch);
        }
        return this.getBridgeStatus(iid);
    }

    _startRconConnectRetry(instanceId, runtime, client, attempts, epoch) {
        const isCurrent = () => {
            const holder = this.getOrCreateHolder(instanceId);
            return holder.bridgeRuntime === runtime
                && runtime.rconClient === client
                && (epoch === undefined || Number(holder.bridgeEpoch) === Number(epoch));
        };
        const tryOnce = async (left) => {
            if (!isCurrent()) {
                try { client.close(); } catch (_) {}
                return;
            }
            const holder = this.getOrCreateHolder(instanceId);
            try {
                await client.connect();
                if (!isCurrent()) {
                    try { client.close(); } catch (_) {}
                    return;
                }
                holder.bridgeErrors = holder.bridgeErrors || {};
                holder.bridgeErrors.rcon = null;
                return;
            } catch (err) {
                if (!isCurrent()) return;
                if (left <= 0) {
                    holder.bridgeErrors = holder.bridgeErrors || {};
                    holder.bridgeErrors.rcon = err && err.message ? err.message : String(err);
                    return;
                }
                const timer = setTimeout(() => tryOnce(left - 1), 1200);
                if (timer.unref) timer.unref();
            }
        };
        tryOnce(attempts);
    }

    _startSmpConnect(instanceId, runtime, port, attempts, holder, epoch) {
        const bridgeConfig = require('./bridge/config.js');
        const instDir = this.resolveInstanceDir(instanceId);
        const isCurrent = () => {
            const h = this.getOrCreateHolder(instanceId);
            return h.bridgeRuntime === runtime
                && (epoch === undefined || Number(h.bridgeEpoch) === Number(epoch));
        };
        let smpVersionOk = true;
        try {
            const { supportsMsmpVersion } = require('./bridge/adapters/smp.js');
            smpVersionOk = supportsMsmpVersion(runtime.getMcVersion());
        } catch (_) {}
        if (!smpVersionOk) {
            holder.bridgeErrors = holder.bridgeErrors || {};
            holder.bridgeErrors.smp = '当前 MC 版本不支持 Server Management Protocol（需要 1.21.9+）';
            return;
        }
        const tryOnce = async (left) => {
            if (!isCurrent()) return;
            let client = null;
            try {
                const secret = bridgeConfig.readManagementSecret(instDir);
                if (!secret) {
                    if (!isCurrent()) return;
                    if (left <= 0) {
                        holder.bridgeErrors = holder.bridgeErrors || {};
                        holder.bridgeErrors.smp = '未读取到 management-server-secret（服务端可能不支持 MSMP 或尚未完成初始化）';
                        return;
                    }
                    const timer = setTimeout(() => tryOnce(left - 1), 1000);
                    if (timer.unref) timer.unref();
                    return;
                }
                const { createSmpClient, createSmpAdapter } = require('./bridge/adapters/smp.js');
                client = createSmpClient({ host: '127.0.0.1', port, secret, autoReconnect: true });
                const adapter = createSmpAdapter({ client, instanceId, runtime });
                await client.connect();
                await client.discover();
                // 连接期间实例可能已停止/桥已重建：避免把旧连接挂到已变更的运行时
                if (!isCurrent()) {
                    try { client.close(); } catch (_) {}
                    return;
                }
                adapter.computeCapabilities();
                runtime.attachSmpAdapter(adapter);
                try {
                    const { createExtensionAdapter } = require('./bridge/adapters/extension.js');
                    const ext = createExtensionAdapter({ client, instanceId, runtime });
                    ext.computeCapabilities();
                    runtime.attachExtensionAdapter(ext);
                } catch (extErr) {
                    console.warn(`[ScrollEngine:${instanceId}] 扩展适配器初始化失败（已忽略）:`, extErr && extErr.message ? extErr.message : extErr);
                }
                holder.bridgeErrors = holder.bridgeErrors || {};
                holder.bridgeErrors.smp = null;
                if (this.appendLog) {
                    const extDesc = runtime.extensionAdapter
                        ? `，扩展能力 ${runtime.extensionAdapter.capabilities.size}${runtime.extensionAdapter.supportsCommand ? ' + 命令通道' : ''}`
                        : '';
                    this.appendLog(instanceId, `[卷轴桥] 已连接 MSMP（协议 ${client.protocolVersion || '未知'}，方法 ${client.availableMethods.size}，通知 ${client.availableNotifications.size}${extDesc}）\n`);
                }
            } catch (err) {
                if (client) { try { client.close(); } catch (_) {} }
                if (!isCurrent()) return;
                if (left <= 0) {
                    holder.bridgeErrors = holder.bridgeErrors || {};
                    holder.bridgeErrors.smp = err && err.message ? err.message : String(err);
                    console.warn(`[ScrollEngine:${instanceId}] MSMP 连接失败（将使用降级通道）:`, holder.bridgeErrors.smp);
                    return;
                }
                const timer = setTimeout(() => tryOnce(left - 1), 1500);
                if (timer.unref) timer.unref();
            }
        };
        tryOnce(attempts);
    }

    closeInstanceBridge(instanceId) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const holder = this.instanceHolders.get(iid);
        if (!holder) return;
        holder.bridgeEpoch = (Number(holder.bridgeEpoch) || 0) + 1;
        try { if (holder.bridgeRuntime) holder.bridgeRuntime.close(); } catch (_) {}
        // 保留 runtime 对象本身：卷轴上下文持有它的引用；服务器下次启动时
        // connectInstanceBridge 会在同一对象上重新挂载新的 RCON / MSMP 连接。
        holder.bridgeErrors = {};
    }

    getBridgeStatus(instanceId) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const holder = this.getOrCreateHolder(iid);
        const runtime = holder.bridgeRuntime;
        if (!runtime) {
            return {
                native: false,
                smp: { connected: false, protocolVersion: null, methods: [], notifications: [], capabilities: [], lastError: null },
                rcon: { connected: false, port: null, lastError: null },
                capabilities: [],
                sampler: { deployed: false, dir: null, tickInterval: null },
                extension: { connected: false, commandChannel: false, capabilities: [] },
                unavailableEvents: []
            };
        }
        const smp = runtime.smpAdapter;
        const rcon = runtime.rconClient;
        const capabilities = Array.from(runtime.getCapabilities());
        const errors = holder.bridgeErrors || {};
        return {
            native: runtime.hasSmp(),
            smp: {
                connected: runtime.hasSmp(),
                protocolVersion: smp && smp.client ? smp.client.protocolVersion : null,
                methods: smp && smp.client ? Array.from(smp.client.availableMethods) : [],
                notifications: smp && smp.client ? Array.from(smp.client.availableNotifications) : [],
                capabilities: smp ? Array.from(smp.capabilities) : [],
                lastError: (smp && smp.client && smp.client.lastError) || errors.smp || null
            },
            rcon: {
                connected: !!(rcon && rcon.connected),
                port: rcon ? rcon.port : null,
                lastError: (rcon && rcon.connected) ? null : (runtime.lastRconError || (rcon && rcon.lastError) || errors.rcon || null)
            },
            capabilities,
            sampler: {
                deployed: !!(runtime.sampler && runtime.sampler.deployed),
                dir: runtime.sampler ? runtime.sampler.dir : null,
                tickInterval: runtime.sampler ? runtime.sampler.tickInterval : null
            },
            extension: {
                connected: !!(smp && smp.client && smp.client.connected && runtime.extensionAdapter),
                commandChannel: !!(runtime.extensionAdapter && runtime.extensionAdapter.supportsCommand),
                capabilities: runtime.extensionAdapter ? Array.from(runtime.extensionAdapter.capabilities) : []
            },
            unavailableEvents: runtime.getUnavailableEvents ? runtime.getUnavailableEvents() : []
        };
    }

    _enabledCompatibleManifests(instanceId) {
        const holder = this.instanceHolders.get(instanceId);
        if (!holder) return [];
        const out = [];
        for (const record of holder.scrolls.values()) {
            if (!record || record.destroyed) continue;
            if (record.manifest && record.manifest.enabled === false) continue;
            out.push(record.manifest);
        }
        return out;
    }

    _instanceNeedsSampler(instanceId) {
        try {
            const sampler = require('./bridge/adapters/sampler.js');
            return sampler.manifestsNeedSampler(this._enabledCompatibleManifests(instanceId));
        } catch (_) { return false; }
    }

    /**
     * 按需部署/接入数据包采样器（位置 / 世界时间）
     */
    prepareSampler(instanceId, options = {}) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const holder = this.getOrCreateHolder(iid);
        const runtime = this.getBridgeRuntime(iid);
        const samplerMod = require('./bridge/adapters/sampler.js');
        const neededCaps = samplerMod.getNeededSamplerCapabilities(this._enabledCompatibleManifests(iid));
        const needed = neededCaps.size > 0;
        if (!needed) {
            if (options.removeIfUnused) this.removeSampler(iid, { reload: !!options.reload });
            return { deployed: false, needed: false };
        }
        const instDir = this.resolveInstanceDir(iid);
        const mcVersion = runtime.getMcVersion();
        if (!samplerMod.isSamplerVersionSupported(mcVersion)) {
            return { deployed: false, needed: true, skipped: 'unsupported_version' };
        }
        const tickInterval = Math.max(20, Math.min(200, Number(options.tickInterval) || 20));
        const capturePlayers = Array.from(neededCaps).some(cap => samplerMod.PLAYER_SAMPLER_CAPABILITIES.includes(cap));
        const existing = runtime.sampler;
        if (existing && existing.deployed && existing.dir && existing.tickInterval === tickInterval
            && existing.capturePlayers === capturePlayers && require('fs').existsSync(existing.dir)) {
            return { deployed: true, needed: true, dir: existing.dir, tickInterval, capturePlayers, reused: true };
        }
        const levelName = samplerMod.getLevelNameFromProperties(instDir);
        const prevCapturePlayers = existing ? existing.capturePlayers : null;
        const prevTickInterval = existing ? existing.tickInterval : null;
        const result = samplerMod.deploySamplerDatapack({ instDir, levelName, mcVersion, tickInterval, capturePlayers });
        if (!result.deployed) {
            return { deployed: false, needed: true, skipped: result.skipped || 'deploy_failed', dir: result.dir };
        }
        const wasAttached = !!(runtime.sampler && runtime.sampler.deployed);
        const changed = !wasAttached || prevCapturePlayers !== result.capturePlayers || prevTickInterval !== result.tickInterval;
        const adapter = samplerMod.createSamplerAdapter({
            runtime,
            instanceId: iid,
            deployed: true,
            dir: result.dir,
            tickInterval: result.tickInterval,
            capturePlayers: result.capturePlayers
        });
        runtime.attachSampler(adapter);
        if (options.reload && changed) {
            try {
                const state = runtime.getState();
                const running = !!(state && state.process && !state.process.killed && state.status === 'running');
                if (running) {
                    if (runtime.rconClient && runtime.rconClient.connected) {
                        runtime.rconClient.execute('reload').catch(() => {});
                    } else {
                        this.sendCommand(iid, 'reload');
                    }
                    if (this.appendLog) this.appendLog(iid, `[卷轴桥] 已部署数据包采样器 ${samplerMod.DATAPACK_NAME}（每 ${result.tickInterval} tick 采样）\n`);
                }
            } catch (_) {}
        }
        return { deployed: true, needed: true, dir: result.dir, tickInterval: result.tickInterval };
    }

    removeSampler(instanceId, options = {}) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const samplerMod = require('./bridge/adapters/sampler.js');
        const instDir = this.resolveInstanceDir(iid);
        const existed = require('fs').existsSync(samplerMod.getDatapackDir(instDir, samplerMod.getLevelNameFromProperties(instDir)));
        samplerMod.removeSamplerDatapack({ instDir });
        const holder = this.instanceHolders.get(iid);
        if (holder && holder.bridgeRuntime) {
            holder.bridgeRuntime.attachSampler(null);
        }
        if (existed && options.reload) {
            try {
                const holderNow = this.instanceHolders.get(iid);
                const runtime = holderNow && holderNow.bridgeRuntime;
                if (runtime && runtime.rconClient && runtime.rconClient.connected) {
                    runtime.rconClient.execute('reload').catch(() => {});
                } else {
                    this.sendCommand(iid, 'reload');
                }
            } catch (_) {}
        }
        return { removed: existed };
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

        // 强制经由兼容层：未声明 apiVersion 或使用旧式直通接口的卷轴一律不加载（仅记录不兼容状态供面板展示）
        const manifestCheck = validateManifest(manifest);
        const compatIssues = manifestCheck.errors.slice();
        if (manifestCheck.ok) {
            const scrollDirPath = path.join(holder.scrollsDir, scrollId);
            try {
                const dirIssues = scanScrollDirectory(scrollDirPath);
                const seen = new Set(compatIssues.map(it => `${it.code}|${it.message}`));
                for (const it of dirIssues) {
                    const key = `${it.code}|${it.message}`;
                    if (!seen.has(key)) { seen.add(key); compatIssues.push(it); }
                }
            } catch (_) {}
        }
        if (compatIssues.length) {
            const record = {
                id: scrollId,
                instanceId,
                manifest,
                active: false,
                enabled: false,
                incompatible: true,
                compatibility: { ok: false, errors: compatIssues },
                error: '不兼容：' + describeErrors(compatIssues),
                timers: new Set(),
                listeners: [],
                commands: [],
                loadedAt: null
            };
            holder.incompatible = holder.incompatible || new Map();
            holder.incompatible.set(scrollId, record);
            if (manifest.enabled !== false) {
                console.warn(`[ScrollEngine:${instanceId}] 卷轴 [${scrollId}] 不兼容，已跳过加载: ${describeErrors(compatIssues)}`);
            }
            return record;
        }
        if (holder.incompatible) holder.incompatible.delete(scrollId);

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
            commands: [],
            riskWarnings: []
        };
        try {
            record.riskWarnings = scanRiskDirectory(path.join(holder.scrollsDir, scrollId));
        } catch (_) { record.riskWarnings = []; }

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
                    try {
                        if (this._instanceNeedsSampler(instanceId)) {
                            const st = this.getBridgeRuntime(instanceId).getState();
                            const running = !!(st && st.process && !st.process.killed && st.status === 'running');
                            this.prepareSampler(instanceId, { reload: running });
                        }
                    } catch (_) {}
                }
            } catch (err) {
                record.active = false;
                record.error = err.message;
                record.destroyed = true;
                // 启动失败时清理已注册的定时器、挂起的 sleep 与监听，避免残留
                if (record.pendingSleeps) {
                    for (const [timer, reject] of record.pendingSleeps) {
                        clearTimeout(timer);
                        try { reject(createScrollCancelError()); } catch (_) {}
                    }
                    record.pendingSleeps.clear();
                }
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
                try {
                    const rt = this.getBridgeRuntime(instanceId);
                    if (rt && typeof rt.cancelTimersForScroll === 'function') rt.cancelTimersForScroll(scrollId, 'load_failed');
                } catch (_) {}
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
        if (holder.incompatible && holder.incompatible.has(scrollId)) holder.incompatible.delete(scrollId);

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

        // 1. 标记已销毁并中止挂起的 sleep()，避免卷轴内部 async 流程在卸载后继续跑（且后续定时器不再被追踪）
        record.destroyed = true;
        if (record.pendingSleeps) {
            for (const [timer, reject] of record.pendingSleeps) {
                clearTimeout(timer);
                try { reject(createScrollCancelError()); } catch (_) {}
            }
            record.pendingSleeps.clear();
        }

        // 2. 清理该卷轴在当前实例下注册的所有定时器
        if (record.timers) {
            for (const timer of record.timers) {
                clearInterval(timer);
                clearTimeout(timer);
            }
            record.timers.clear();
        }
        try {
            const rt = holder.bridgeRuntime || self.getBridgeRuntime(instanceId);
            if (rt && typeof rt.cancelTimersForScroll === 'function') rt.cancelTimersForScroll(scrollId, 'unloaded');
        } catch (_) {}

        // 2.5 将尚未落盘的异步存储写入立即刷盘，避免卸载后丢失最后一次数据
        try {
            if (typeof holder._flushAtomicWrites === 'function') holder._flushAtomicWrites();
        } catch (_) {}

        // 2. 解除该卷轴在当前实例下的所有事件监听（旧总线 + 语义事件总线）
        if (record.listeners) {
            for (const { event, handler } of record.listeners) {
                if (holder.eventListeners[event]) {
                    holder.eventListeners[event].delete(handler);
                }
            }
            record.listeners = [];
        }
        try {
            if (holder.bridgeRuntime && typeof holder.bridgeRuntime.removeOwnerListeners === 'function') {
                holder.bridgeRuntime.removeOwnerListeners(scrollId);
            }
        } catch (_) {}

        // 3. 清理该卷轴注册的跨卷轴服务
        if (holder.services) {
            for (const [serviceName, entry] of Array.from(holder.services.entries())) {
                if (entry && entry.owner === scrollId) holder.services.delete(serviceName);
            }
        }

        record.active = false;
        holder.scrolls.delete(scrollId);

        // 若不再有卷轴需要采样器，则清理数据包并摘除采样能力
        try {
            if (this._instanceNeedsSampler(instanceId) === false) {
                const runtime = holder.bridgeRuntime;
                if (runtime && runtime.sampler) this.removeSampler(instanceId, { reload: true });
            }
        } catch (_) {}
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
        try {
            const samplerMod = require('./bridge/adapters/sampler.js');
            samplerMod.removeSamplerDatapack({ instDir: this.resolveInstanceDir(instanceId) });
        } catch (_) {}
        try { if (holder.bridgeRuntime) holder.bridgeRuntime.close(); } catch (_) {}
        this.instanceHolders.delete(instanceId);
        console.log(`[ScrollEngine] 实例 [${instanceId}] 的卷轴环境已全部卸载`);
    }

    /**
     * 为卷轴生成专属的实例级上下文沙盒 (ScrollContext)
     */
    createContext(instanceId, scrollId, manifest) {
        const self = this;
        const holder = this.getOrCreateHolder(instanceId);

        const recordTimers = () => {
            const rec = holder.scrolls.get(scrollId);
            return rec && !rec.destroyed ? rec.timers : null;
        };
        const recordListeners = () => {
            const rec = holder.scrolls.get(scrollId);
            return rec && !rec.destroyed ? rec.listeners : null;
        };
        const isAlive = () => {
            const rec = holder.scrolls.get(scrollId);
            return !!(rec && !rec.destroyed);
        };
        const runtimeRef = () => {
            try { return self.getBridgeRuntime(instanceId); } catch (_) { return null; }
        };
        const captureStack = (skip = 3) => {
            try {
                const lines = String(new Error().stack || '').split('\n');
                return lines.slice(skip, skip + 8).join('\n').slice(0, 1000);
            } catch (_) { return ''; }
        };
        const MAX_SCROLL_FILE_BYTES = 20 * 1024 * 1024;
        const MAX_TRANSFER_BYTES = 50 * 1024 * 1024;
        const byteSize = (v) => {
            try {
                if (typeof v === 'string') return Buffer.byteLength(v, 'utf8');
                if (Buffer.isBuffer(v)) return v.length;
                return Buffer.byteLength(JSON.stringify(v), 'utf8');
            } catch (_) { return 0; }
        };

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
            queueAtomicWrite(storageFile, () => storageCache || {});
        };

        // 异步防抖原子写：避免 storage / sharedStorage / playerData 的高频 set 用 writeFileSync 阻塞面板事件循环。
        // 写请求在同一实例内共享队列，串行化（写临时文件 -> rename）且合并短时间内的多次变更。
        const pendingWrites = (holder._writeQueues = holder._writeQueues || new Map());
        const flushAtomicWrite = (file) => {
            const st = pendingWrites.get(file);
            if (!st || st.writing || !st.dirty) return;
            st.dirty = false;
            st.writing = true;
            let payload;
            try {
                payload = JSON.stringify(st.getValue(), null, 2);
            } catch (_) {
                st.writing = false;
                return;
            }
            try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch (_) {}
            const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
            fs.writeFile(tmp, payload, 'utf8', (err) => {
                if (err) {
                    st.writing = false;
                    if (st.dirty) st.timer = setTimeout(flushAtomicWrite, 120, file);
                    return;
                }
                fs.rename(tmp, file, (renameErr) => {
                    st.writing = false;
                    if (renameErr) { try { fs.unlink(tmp, () => {}); } catch (_) {} }
                    if (st.dirty) st.timer = setTimeout(flushAtomicWrite, 60, file);
                });
            });
        };
        const queueAtomicWrite = (file, getValue) => {
            let st = pendingWrites.get(file);
            if (!st) {
                st = { timer: null, writing: false, dirty: false, getValue };
                pendingWrites.set(file, st);
            }
            st.getValue = getValue;
            st.dirty = true;
            if (st.writing || st.timer) return;
            st.timer = setTimeout(() => {
                const s = pendingWrites.get(file);
                if (s) s.timer = null;
                flushAtomicWrite(file);
            }, 60);
        };
        holder._flushAtomicWrites = () => {
            for (const file of Array.from(pendingWrites.keys())) {
                const st = pendingWrites.get(file);
                if (st && st.timer) { clearTimeout(st.timer); st.timer = null; }
                flushAtomicWrite(file);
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
            if (err && err.__scrollCancelled) return; // 卷轴卸载触发的正常取消，不记为错误
            try {
                const rt = self.getBridgeRuntime(instanceId);
                if (rt && typeof rt._recordDebugError === 'function') rt._recordDebugError(scrollId, event, err);
            } catch (_) {}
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
            if (!isAlive()) return () => {};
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
        const saveProfilesCache = () => queueAtomicWrite(profilesFile, () => loadProfilesCache());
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
        const saveSharedCache = () => queueAtomicWrite(sharedStorageFile, () => loadSharedCache());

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
        const nextCronRunAt = (expr, fromDate = new Date()) => {
            try {
                const d = new Date(fromDate.getTime());
                d.setSeconds(0, 0);
                d.setMinutes(d.getMinutes() + 1);
                for (let i = 0; i < 60 * 24 * 8; i++) {
                    if (cronMatches(expr, d)) return d.getTime();
                    d.setMinutes(d.getMinutes() + 1);
                }
            } catch (_) {}
            return null;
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
        const httpRequest = async (method, urlStr, dataOrOptions, maybeOptions, meta = {}) => {
            const httpMethod = String(method || 'GET').toUpperCase();
            let data = dataOrOptions;
            let options = maybeOptions || {};
            if (httpMethod === 'GET' || httpMethod === 'DELETE') {
                options = dataOrOptions || {};
                data = undefined;
            }
            const { timeout = 8000, headers = {}, maxRedirects = 3, ...rest } = options || {};
            const timeoutMs = Math.max(500, Math.min(30000, Number(timeout) || 8000));
            const rt = runtimeRef();
            const requestId = (rt && typeof rt.beginNetwork === 'function')
                ? rt.beginNetwork({
                    scrollId,
                    kind: meta.kind || 'http',
                    method: httpMethod,
                    url: String(urlStr || ''),
                    headers: headers || {},
                    data,
                    timeoutMs,
                    filePath: meta.filePath || null,
                    stack: captureStack()
                })
                : null;
            if (!httpAllowed(urlStr)) {
                const err = new Error('HTTP 请求目标不在允许的域名范围内');
                if (rt && requestId && typeof rt.finishNetwork === 'function') {
                    rt.finishNetwork(requestId, { ok: false, error: err.message, status: null, durationMs: 0 });
                }
                throw err;
            }
            const startedAt = Date.now();
            try {
                const resp = await axios({
                    method: httpMethod,
                    url: urlStr,
                    data,
                    headers,
                    timeout: timeoutMs,
                    maxRedirects,
                    ...rest
                });
                if (rt && requestId && typeof rt.finishNetwork === 'function') {
                    rt.finishNetwork(requestId, {
                        ok: true,
                        status: resp && resp.status !== undefined ? resp.status : null,
                        statusText: resp && resp.statusText ? resp.statusText : null,
                        headers: resp && resp.headers ? resp.headers : {},
                        data: resp ? resp.data : undefined,
                        durationMs: Date.now() - startedAt
                    });
                }
                return resp;
            } catch (err) {
                const response = err && err.response;
                if (rt && requestId && typeof rt.finishNetwork === 'function') {
                    rt.finishNetwork(requestId, {
                        ok: false,
                        status: response && response.status !== undefined ? response.status : null,
                        statusText: response && response.statusText ? response.statusText : null,
                        headers: response && response.headers ? response.headers : undefined,
                        data: response ? response.data : undefined,
                        error: err && err.message ? err.message : String(err),
                        durationMs: Date.now() - startedAt
                    });
                }
                throw err;
            }
        };

        const scrollPackageDir = path.join(holder.scrollsDir, scrollId);
        const instanceRootDir = self.resolveInstanceDir(instanceId);
        const resolveScopedFile = (rootDir, relative) => {
            const raw = String(relative == null ? '' : relative).replace(/\0/g, '').trim();
            if (!raw) throw new Error('文件路径不能为空');
            const target = path.resolve(rootDir, raw);
            if (!isPathWithin(target, rootDir, true)) throw new Error('禁止访问卷轴数据目录之外的路径');
            return target;
        };
        const fileRelDisplay = (rootDir, target) => path.relative(rootDir, target).replace(/\\/g, '/') || '.';
        const isAllowedInstanceReadPath = (rel) => {
            const r = String(rel || '').replace(/^\.\//, '');
            if (r === 'server.properties' || r === 'usercache.json') return true;
            if (/^[^/]+\/(?:players\/stats|stats)\/[^/]+\.json$/.test(r)) return true;
            return false;
        };
        const tracedFile = async (op, rootName, rootDir, relative, extra, fn) => {
            const rt = runtimeRef();
            const startedAt = Date.now();
            const rawRel = String(relative == null ? '' : relative);
            const fileId = (rt && typeof rt.beginFile === 'function')
                ? rt.beginFile({ scrollId, op, root: rootName, path: rawRel, detail: extra || null, stack: captureStack() })
                : null;
            try {
                const target = resolveScopedFile(rootDir, rawRel);
                const rel = fileRelDisplay(rootDir, target);
                if (rootName === 'instance' && !isAllowedInstanceReadPath(rel)) {
                    throw new Error('实例文件读取仅允许 server.properties、usercache.json 与玩家统计文件');
                }
                const out = await fn(target, rel);
                if (rt && fileId && typeof rt.finishFile === 'function') {
                    rt.finishFile(fileId, {
                        ok: true,
                        path: rel,
                        bytes: out && out.bytes !== undefined ? out.bytes : undefined,
                        durationMs: Date.now() - startedAt,
                        detail: out && out.detail !== undefined ? out.detail : (extra || null)
                    });
                }
                return out ? out.value : undefined;
            } catch (err) {
                if (rt && fileId && typeof rt.finishFile === 'function') {
                    rt.finishFile(fileId, {
                        ok: false,
                        error: err && err.message ? err.message : String(err),
                        durationMs: Date.now() - startedAt
                    });
                }
                throw err;
            }
        };
        const readScopedTextOrBuffer = async (target, rel, options) => {
            const encoding = options && options.encoding ? String(options.encoding) : 'utf8';
            const stat = await fs.promises.stat(target);
            if (!stat.isFile()) throw new Error('目标不是文件');
            if (stat.size > MAX_SCROLL_FILE_BYTES) throw new Error(`文件过大 (${stat.size} bytes > ${MAX_SCROLL_FILE_BYTES})`);
            const buf = await fs.promises.readFile(target);
            const value = encoding === 'buffer' ? buf : buf.toString(encoding === 'base64' ? 'base64' : (encoding || 'utf8'));
            return { value, bytes: buf.length, detail: { encoding, size: buf.length, path: rel } };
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
                    const rt = runtimeRef();
                    if (rt && typeof rt.recordConsole === 'function') rt.recordConsole(scrollId, 'info', msg);
                    if (self.appendLog) {
                        const name = (manifest && (manifest.name?.zh || manifest.name)) || scrollId;
                        self.appendLog(instanceId, `[卷轴:${name}] ${msg}\n`);
                    }
                },
                warn: (...args) => {
                    const msg = args.map(formatLogArg).join(' ');
                    console.warn(`[Scroll:${instanceId}:${scrollId}]`, msg);
                    const rt = runtimeRef();
                    if (rt && typeof rt.recordConsole === 'function') rt.recordConsole(scrollId, 'warn', msg);
                    if (self.appendLog) {
                        const name = (manifest && (manifest.name?.zh || manifest.name)) || scrollId;
                        self.appendLog(instanceId, `[卷轴:${name}] [警告] ${msg}\n`);
                    }
                },
                error: (...args) => {
                    const msg = args.map(formatLogArg).join(' ');
                    console.error(`[Scroll:${instanceId}:${scrollId}]`, msg);
                    const rt = runtimeRef();
                    if (rt && typeof rt.recordConsole === 'function') rt.recordConsole(scrollId, 'error', msg);
                    if (self.appendLog) {
                        const name = (manifest && (manifest.name?.zh || manifest.name)) || scrollId;
                        self.appendLog(instanceId, `[卷轴:${name}] [错误] ${msg}\n`);
                    }
                }
            },

            sleep: (ms) => new Promise((resolve, reject) => {
                const rec = holder.scrolls.get(scrollId);
                if (!rec || rec.destroyed) return reject(createScrollCancelError());
                const delay = Math.max(0, Number(ms) || 0);
                const startedAt = Date.now();
                const rt = runtimeRef();
                const timerId = (rt && typeof rt.createTimerRecord === 'function')
                    ? rt.createTimerRecord({ scrollId, type: 'sleep', name: 'sleep', delayMs: delay, nextRunAt: startedAt + delay, stack: captureStack() })
                    : null;
                const timer = setTimeout(() => {
                    if (rec.timers) rec.timers.delete(timer);
                    if (rec.pendingSleeps) rec.pendingSleeps.delete(timer);
                    if (rt && timerId && typeof rt.recordTimerRun === 'function') {
                        rt.recordTimerRun(timerId, { ok: true, durationMs: Date.now() - startedAt });
                    }
                    if (rt && timerId && typeof rt.finishTimer === 'function') rt.finishTimer(timerId, { reason: 'completed' });
                    resolve();
                }, delay);
                if (rec.timers) rec.timers.add(timer);
                if (!rec.pendingSleeps) rec.pendingSleeps = new Map();
                rec.pendingSleeps.set(timer, reject);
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

            // 定时任务调度（精准作用于当前实例，所有执行均写入调试遥测）
            schedule: (intervalMs, taskFn) => {
                if (typeof taskFn !== 'function') throw new Error('scroll.schedule 需要一个任务函数');
                if (!isAlive()) return () => {};
                const ms = Math.max(10, Number(intervalMs) || 1000);
                const rt = runtimeRef();
                const timerId = (rt && typeof rt.createTimerRecord === 'function')
                    ? rt.createTimerRecord({ scrollId, type: 'interval', name: taskFn.name || '', intervalMs: ms, nextRunAt: Date.now() + ms, stack: captureStack() })
                    : null;
                let inFlight = false;
                const timer = setInterval(() => {
                    if (!isAlive()) { clearInterval(timer); if (rt && timerId && typeof rt.cancelTimer === 'function') rt.cancelTimer(timerId, 'disposed'); return; }
                    // 上一轮异步任务尚未结束时跳过本轮，避免慢任务重叠造成指令风暴
                    if (inFlight) return;
                    const runStart = Date.now();
                    let ret;
                    try {
                        ret = taskFn(instanceId);
                    } catch (err) {
                        if (rt && timerId && typeof rt.recordTimerRun === 'function') {
                            rt.recordTimerRun(timerId, { ok: false, error: err && err.message ? err.message : String(err), durationMs: Date.now() - runStart, nextRunAt: Date.now() + ms });
                        }
                        logHandlerError('schedule', err);
                        return;
                    }
                    if (ret && typeof ret.then === 'function') {
                        inFlight = true;
                        if (rt && timerId && typeof rt.updateTimerRecord === 'function') rt.updateTimerRecord(timerId, { inFlight: true, lastRunAt: runStart });
                        ret.then(() => {
                            inFlight = false;
                            if (rt && timerId && typeof rt.recordTimerRun === 'function') {
                                rt.recordTimerRun(timerId, { ok: true, durationMs: Date.now() - runStart, nextRunAt: Date.now() + ms });
                            }
                        }, (err) => {
                            inFlight = false;
                            if (rt && timerId && typeof rt.recordTimerRun === 'function') {
                                rt.recordTimerRun(timerId, { ok: false, error: err && err.message ? err.message : String(err), durationMs: Date.now() - runStart, nextRunAt: Date.now() + ms });
                            }
                            logHandlerError('schedule', err);
                        });
                    } else if (rt && timerId && typeof rt.recordTimerRun === 'function') {
                        rt.recordTimerRun(timerId, { ok: true, durationMs: Date.now() - runStart, nextRunAt: Date.now() + ms });
                    }
                }, ms);
                const timers = recordTimers();
                if (timers) timers.add(timer);
                return () => {
                    clearInterval(timer);
                    if (timers) timers.delete(timer);
                    if (rt && timerId && typeof rt.cancelTimer === 'function') rt.cancelTimer(timerId, 'disposed');
                };
            },

            // 一次性延迟任务（与 schedule 一样绑定卷轴生命周期，支持取消）
            scheduleOnce: (delayMs, taskFn) => {
                if (typeof taskFn !== 'function') throw new Error('scroll.scheduleOnce 需要一个任务函数');
                if (!isAlive()) return () => {};
                const ms = Math.max(0, Number(delayMs) || 0);
                const rt = runtimeRef();
                const timerId = (rt && typeof rt.createTimerRecord === 'function')
                    ? rt.createTimerRecord({ scrollId, type: 'once', name: taskFn.name || '', delayMs: ms, nextRunAt: Date.now() + ms, stack: captureStack() })
                    : null;
                const timers = recordTimers();
                const timer = setTimeout(() => {
                    if (timers) timers.delete(timer);
                    if (!isAlive()) { if (rt && timerId && typeof rt.cancelTimer === 'function') rt.cancelTimer(timerId, 'disposed'); return; }
                    const runStart = Date.now();
                    try {
                        const ret = taskFn(instanceId);
                        if (ret && typeof ret.then === 'function') {
                            if (rt && timerId && typeof rt.updateTimerRecord === 'function') rt.updateTimerRecord(timerId, { inFlight: true, lastRunAt: runStart });
                            ret.then(() => {
                                if (rt && timerId && typeof rt.recordTimerRun === 'function') rt.recordTimerRun(timerId, { ok: true, durationMs: Date.now() - runStart });
                                if (rt && timerId && typeof rt.finishTimer === 'function') rt.finishTimer(timerId, { reason: 'completed' });
                            }, err => {
                                if (rt && timerId && typeof rt.recordTimerRun === 'function') rt.recordTimerRun(timerId, { ok: false, error: err && err.message ? err.message : String(err), durationMs: Date.now() - runStart });
                                if (rt && timerId && typeof rt.finishTimer === 'function') rt.finishTimer(timerId, { reason: 'failed' });
                                logHandlerError('scheduleOnce', err);
                            });
                        } else {
                            if (rt && timerId && typeof rt.recordTimerRun === 'function') rt.recordTimerRun(timerId, { ok: true, durationMs: Date.now() - runStart });
                            if (rt && timerId && typeof rt.finishTimer === 'function') rt.finishTimer(timerId, { reason: 'completed' });
                        }
                    } catch (err) {
                        if (rt && timerId && typeof rt.recordTimerRun === 'function') rt.recordTimerRun(timerId, { ok: false, error: err && err.message ? err.message : String(err), durationMs: Date.now() - runStart });
                        if (rt && timerId && typeof rt.finishTimer === 'function') rt.finishTimer(timerId, { reason: 'failed' });
                        logHandlerError('scheduleOnce', err);
                    }
                }, ms);
                if (timers) timers.add(timer);
                return () => {
                    clearTimeout(timer);
                    if (timers) timers.delete(timer);
                    if (rt && timerId && typeof rt.cancelTimer === 'function') rt.cancelTimer(timerId, 'disposed');
                };
            },

            // 命令发送：默认直接下发给当前所属实例
            sendCommand: (command, targetInstanceId) => {
                if (!isAlive()) return false;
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
                if (!isAlive()) return false;
                const iid = targetInstanceId || instanceId;
                return self.sendCommand(iid, 'gamerule sendCommandFeedback false');
            },

            // 便捷全屏大标题
            sendTitle: async (player, options = {}, targetInstanceId) => {
                if (!isAlive()) return;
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
                if (!isAlive()) return;
                const iid = targetInstanceId || instanceId;
                const json = JSON.stringify({ text: message });
                self.sendCommand(iid, `title ${player} actionbar ${json}`);
            },

            // 便捷聊天全服广播
            broadcast: async (message, targetInstanceId) => {
                if (!isAlive()) return;
                const iid = targetInstanceId || instanceId;
                const json = JSON.stringify({ text: message });
                self.sendCommand(iid, `tellraw @a ${json}`);
            },

            // 便捷私聊信息
            sendMessage: async (player, message, targetInstanceId) => {
                if (!isAlive()) return;
                const iid = targetInstanceId || instanceId;
                const json = JSON.stringify({ text: message });
                self.sendCommand(iid, `tellraw ${player} ${json}`);
            },

            // 便捷音效播放
            playSound: async (player, sound = 'entity.experience_orb.pickup', targetInstanceId) => {
                if (!isAlive()) return;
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
                    const rt = runtimeRef();
                    if (rt && typeof rt.recordStorageOp === 'function') rt.recordStorageOp(scrollId, 'storage', 'set', key, byteSize(value));
                },
                delete: (key) => {
                    const cache = loadStorage();
                    delete cache[key];
                    saveStorage();
                    const rt = runtimeRef();
                    if (rt && typeof rt.recordStorageOp === 'function') rt.recordStorageOp(scrollId, 'storage', 'delete', key);
                },
                has: (key) => Object.prototype.hasOwnProperty.call(loadStorage(), key),
                keys: () => Object.keys(loadStorage()),
                getAll: () => ({ ...loadStorage() }),
                clear: () => {
                    storageCache = {};
                    saveStorage();
                    const rt = runtimeRef();
                    if (rt && typeof rt.recordStorageOp === 'function') rt.recordStorageOp(scrollId, 'storage', 'clear');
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
                    const rt = runtimeRef();
                    if (rt && typeof rt.recordStorageOp === 'function') rt.recordStorageOp(scrollId, 'sharedStorage', 'set', key, byteSize(value));
                },
                delete: (key) => {
                    const cache = loadSharedCache();
                    delete cache[key];
                    saveSharedCache();
                    const rt = runtimeRef();
                    if (rt && typeof rt.recordStorageOp === 'function') rt.recordStorageOp(scrollId, 'sharedStorage', 'delete', key);
                },
                has: (key) => Object.prototype.hasOwnProperty.call(loadSharedCache(), key),
                keys: () => Object.keys(loadSharedCache()),
                getAll: () => ({ ...loadSharedCache() }),
                clear: () => {
                    holder._sharedStorageCache = {};
                    saveSharedCache();
                    const rt = runtimeRef();
                    if (rt && typeof rt.recordStorageOp === 'function') rt.recordStorageOp(scrollId, 'sharedStorage', 'clear');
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
                    const rt = runtimeRef();
                    if (rt && typeof rt.recordStorageOp === 'function') rt.recordStorageOp(scrollId, 'playerData', 'set', rawName || key, byteSize(patch));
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
                    const rt = runtimeRef();
                    if (rt && typeof rt.recordStorageOp === 'function') rt.recordStorageOp(scrollId, 'playerData', 'add', `${rawName || key}.${field}`, byteSize(next));
                    return next;
                },
                increment: (player, field, delta = 1) => ctx.playerData.add(player, field, delta),
                remove: (player) => {
                    const profiles = loadProfilesCache();
                    const { key, profile } = resolveExistingProfile(player);
                    if (!profile) return false;
                    delete profiles[key];
                    saveProfilesCache();
                    const rt = runtimeRef();
                    if (rt && typeof rt.recordStorageOp === 'function') rt.recordStorageOp(scrollId, 'playerData', 'remove', key);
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
                const exprStr = String(expr || '').trim();
                if (exprStr.split(/\s+/).length !== 5) throw new Error('无效的 Cron 表达式，需要 5 段');
                if (!isAlive()) return () => {};
                const rt = runtimeRef();
                const timerId = (rt && typeof rt.createTimerRecord === 'function')
                    ? rt.createTimerRecord({ scrollId, type: 'cron', name: taskFn.name || '', cron: exprStr, nextRunAt: nextCronRunAt(exprStr), stack: captureStack() })
                    : null;
                let lastKey = '';
                let inFlight = false;
                const timer = setInterval(() => {
                    if (!isAlive()) { clearInterval(timer); if (rt && timerId && typeof rt.cancelTimer === 'function') rt.cancelTimer(timerId, 'disposed'); return; }
                    const now = new Date();
                    const key = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}-${now.getHours()}-${now.getMinutes()}`;
                    if (key === lastKey) return;
                    if (!cronMatches(exprStr, now)) return;
                    lastKey = key;
                    if (inFlight) return;
                    const runStart = Date.now();
                    if (rt && timerId && typeof rt.updateTimerRecord === 'function') {
                        rt.updateTimerRecord(timerId, { inFlight: true, lastRunAt: runStart, nextRunAt: nextCronRunAt(exprStr, now) });
                    }
                    try {
                        const ret = taskFn({ instanceId, date: now });
                        if (ret && typeof ret.then === 'function') {
                            inFlight = true;
                            ret.then(() => {
                                inFlight = false;
                                if (rt && timerId && typeof rt.recordTimerRun === 'function') rt.recordTimerRun(timerId, { ok: true, durationMs: Date.now() - runStart, nextRunAt: nextCronRunAt(exprStr) });
                            }, err => {
                                inFlight = false;
                                if (rt && timerId && typeof rt.recordTimerRun === 'function') rt.recordTimerRun(timerId, { ok: false, error: err && err.message ? err.message : String(err), durationMs: Date.now() - runStart, nextRunAt: nextCronRunAt(exprStr) });
                                logHandlerError('scheduleCron', err);
                            });
                        } else if (rt && timerId && typeof rt.recordTimerRun === 'function') {
                            rt.recordTimerRun(timerId, { ok: true, durationMs: Date.now() - runStart, nextRunAt: nextCronRunAt(exprStr) });
                        }
                    } catch (err) {
                        if (rt && timerId && typeof rt.recordTimerRun === 'function') rt.recordTimerRun(timerId, { ok: false, error: err && err.message ? err.message : String(err), durationMs: Date.now() - runStart, nextRunAt: nextCronRunAt(exprStr) });
                        logHandlerError('scheduleCron', err);
                    }
                }, 15000);
                const timers = recordTimers();
                if (timers) timers.add(timer);
                return () => {
                    clearInterval(timer);
                    if (timers) timers.delete(timer);
                    if (rt && timerId && typeof rt.cancelTimer === 'function') rt.cancelTimer(timerId, 'disposed');
                };
            },

            // 受控文件 API（仅限卷轴数据目录；读包内/实例文件为只读受限路径；所有操作写入调试遥测）
            files: {
                async read(relative, options = {}) {
                    return tracedFile('read', 'data', scrollDataDir, relative, { encoding: (options && options.encoding) || 'utf8' }, async (target, rel) => readScopedTextOrBuffer(target, rel, options));
                },
                async write(relative, data, options = {}) {
                    return tracedFile('write', 'data', scrollDataDir, relative, { size: byteSize(data) }, async (target, rel) => {
                        const buf = Buffer.isBuffer(data) ? data : (data instanceof Uint8Array ? Buffer.from(data) : Buffer.from(String(data == null ? '' : data), 'utf8'));
                        if (buf.length > MAX_SCROLL_FILE_BYTES) throw new Error(`写入内容过大 (${buf.length} bytes > ${MAX_SCROLL_FILE_BYTES})`);
                        if (!options || options.createDirs !== false) await fs.promises.mkdir(path.dirname(target), { recursive: true });
                        await fs.promises.writeFile(target, buf);
                        return { value: { path: rel, bytes: buf.length }, bytes: buf.length, detail: { size: buf.length, createdDirs: !options || options.createDirs !== false } };
                    });
                },
                async append(relative, data) {
                    return tracedFile('append', 'data', scrollDataDir, relative, { size: byteSize(data) }, async (target, rel) => {
                        const buf = Buffer.isBuffer(data) ? data : (data instanceof Uint8Array ? Buffer.from(data) : Buffer.from(String(data == null ? '' : data), 'utf8'));
                        if (buf.length > MAX_SCROLL_FILE_BYTES) throw new Error(`追加内容过大 (${buf.length} bytes > ${MAX_SCROLL_FILE_BYTES})`);
                        await fs.promises.mkdir(path.dirname(target), { recursive: true });
                        await fs.promises.appendFile(target, buf);
                        return { value: { path: rel, bytes: buf.length }, bytes: buf.length, detail: { size: buf.length } };
                    });
                },
                async delete(relative, options = {}) {
                    return tracedFile('delete', 'data', scrollDataDir, relative, { recursive: !!(options && options.recursive) }, async (target, rel) => {
                        let stat;
                        try { stat = await fs.promises.lstat(target); } catch (err) { if (err && err.code === 'ENOENT') return { value: false, detail: { deleted: false } }; throw err; }
                        if (stat.isDirectory()) {
                            if (!(options && options.recursive === true)) throw new Error('目标是目录，需要 options.recursive=true 才能递归删除');
                            await fs.promises.rm(target, { recursive: true, force: true });
                        } else {
                            await fs.promises.unlink(target);
                        }
                        return { value: true, detail: { deleted: true, isDirectory: stat.isDirectory(), recursive: !!(options && options.recursive) } };
                    });
                },
                async exists(relative) {
                    return tracedFile('exists', 'data', scrollDataDir, relative, null, async (target) => {
                        try { await fs.promises.access(target); return { value: true, detail: { exists: true } }; }
                        catch (_) { return { value: false, detail: { exists: false } }; }
                    });
                },
                async stat(relative) {
                    return tracedFile('stat', 'data', scrollDataDir, relative, null, async (target, rel) => {
                        try {
                            const st = await fs.promises.stat(target);
                            const value = { path: rel, size: st.size, isFile: st.isFile(), isDirectory: st.isDirectory(), mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs };
                            return { value, bytes: st.size, detail: { exists: true, size: st.size, isDirectory: st.isDirectory() } };
                        } catch (err) {
                            if (err && err.code === 'ENOENT') return { value: null, detail: { exists: false } };
                            throw err;
                        }
                    });
                },
                async list(relative = '.') {
                    return tracedFile('list', 'data', scrollDataDir, relative, null, async (target, rel) => {
                        const entries = await fs.promises.readdir(target, { withFileTypes: true });
                        const out = [];
                        for (const e of entries) {
                            const full = path.join(target, e.name);
                            let st = null;
                            try { st = await fs.promises.stat(full); } catch (_) {}
                            out.push({
                                name: e.name,
                                path: rel === '.' ? e.name : `${rel}/${e.name}`,
                                isDirectory: !!e.isDirectory(),
                                isFile: !!e.isFile(),
                                size: st ? st.size : 0,
                                mtimeMs: st ? st.mtimeMs : null
                            });
                        }
                        out.sort((a, b) => (a.isDirectory === b.isDirectory ? a.name.localeCompare(b.name) : (a.isDirectory ? -1 : 1)));
                        return { value: out, detail: { count: out.length, path: rel } };
                    });
                },
                async mkdir(relative) {
                    return tracedFile('mkdir', 'data', scrollDataDir, relative, null, async (target, rel) => {
                        await fs.promises.mkdir(target, { recursive: true });
                        return { value: true, detail: { path: rel, recursive: true } };
                    });
                },
                async readPackage(relative, options = {}) {
                    return tracedFile('readPackage', 'package', scrollPackageDir, relative, { encoding: (options && options.encoding) || 'utf8' }, async (target, rel) => readScopedTextOrBuffer(target, rel, options));
                },
                async readInstance(relative, options = {}) {
                    return tracedFile('readInstance', 'instance', instanceRootDir, relative, { encoding: (options && options.encoding) || 'utf8' }, async (target, rel) => readScopedTextOrBuffer(target, rel, options));
                },
                async download(url, relative, options = {}) {
                    const opts = options && typeof options === 'object' ? options : {};
                    const maxBytes = Math.max(1024, Math.min(MAX_TRANSFER_BYTES, Number(opts.maxBytes) || 10 * 1024 * 1024));
                    return tracedFile('download', 'data', scrollDataDir, relative, { url: String(url || ''), maxBytes }, async (target, rel) => {
                        const reqOpts = {
                            responseType: 'arraybuffer',
                            timeout: opts.timeout,
                            headers: opts.headers || {},
                            maxRedirects: opts.maxRedirects,
                            maxContentLength: maxBytes + 1024
                        };
                        const resp = await httpRequest('GET', url, reqOpts, undefined, { kind: 'download', filePath: rel });
                        const buf = Buffer.isBuffer(resp && resp.data) ? resp.data : Buffer.from((resp && resp.data) || []);
                        if (buf.length > maxBytes) throw new Error(`下载文件过大 (${buf.length} bytes > ${maxBytes})`);
                        await fs.promises.mkdir(path.dirname(target), { recursive: true });
                        await fs.promises.writeFile(target, buf);
                        return {
                            value: { path: rel, bytes: buf.length, status: resp.status, headers: resp.headers || {} },
                            bytes: buf.length,
                            detail: { url: String(url || ''), status: resp.status, size: buf.length, maxBytes }
                        };
                    });
                },
                async upload(relative, url, options = {}) {
                    const opts = options && typeof options === 'object' ? options : {};
                    return tracedFile('upload', 'data', scrollDataDir, relative, { url: String(url || '') }, async (target, rel) => {
                        const st = await fs.promises.stat(target);
                        if (!st.isFile()) throw new Error('上传目标不是文件');
                        if (st.size > MAX_TRANSFER_BYTES) throw new Error(`上传文件过大 (${st.size} bytes > ${MAX_TRANSFER_BYTES})`);
                        const buf = await fs.promises.readFile(target);
                        const method = String(opts.method || 'POST').toUpperCase();
                        const headers = Object.assign({ 'content-type': 'application/octet-stream' }, opts.headers || {});
                        const resp = await httpRequest(method, url, buf, {
                            timeout: opts.timeout,
                            headers,
                            maxRedirects: opts.maxRedirects
                        }, { kind: 'upload', filePath: rel });
                        return {
                            value: { path: rel, bytes: buf.length, status: resp.status, headers: resp.headers || {} },
                            bytes: buf.length,
                            detail: { url: String(url || ''), method, status: resp.status, size: buf.length }
                        };
                    });
                }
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
                if (!isAlive()) return false;
                const iid = targetInstanceId || instanceId;
                const target = player || '@a';
                return self.sendCommand(iid, `tellraw ${target} ${JSON.stringify(component)}`);
            },
            sendButton: async (player, label, runCommand, hoverText = '', targetInstanceId) => {
                if (!isAlive()) return false;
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

        // 安装 Bridge API v1 语义层（移除旧式直通 API，接入能力/事件/适配器路由）
        applySemanticApi(ctx, {
            runtime: self.getBridgeRuntime(instanceId),
            holder,
            instanceId,
            scrollId,
            manifest
        });

        // 能力声明门禁包装（仅当 manifest.permissions 明确声明时生效）
        const wrapPath = (rawPath, cap) => {
            const parts = String(rawPath).split('.');
            let target = ctx;
            for (let i = 0; i < parts.length - 1; i++) {
                target = target && target[parts[i]];
            }
            const key = parts[parts.length - 1];
            if (!target || typeof target[key] !== 'function') return;
            const orig = target[key];
            const isAsync = orig.constructor && orig.constructor.name === 'AsyncFunction';
            target[key] = (...args) => {
                const checked = guardCapability(cap, rawPath, undefined);
                if (!checked.ok) return isAsync ? Promise.resolve(undefined) : undefined;
                return orig.apply(target, args);
            };
        };
        const capMap = {
            command: [
                'messages.send', 'messages.actionbar', 'messages.title', 'messages.sound', 'messages.broadcast', 'messages.dialog',
                'commands.register',
                'players.give', 'players.teleport', 'players.kick', 'players.effect', 'players.damage', 'players.setGameMode', 'players.clearInventory', 'players.countItem', 'players.removeItem',
                'players.addExperience', 'players.clearEffects', 'players.setSpawn',
                'world.time.set', 'world.time.add', 'world.time.setDay', 'world.time.setNight', 'world.time.isDay',
                'world.weather.set', 'world.gamerules', 'world.setGamerule', 'world.clearItems',
                'world.entities.spawn', 'world.entities.query', 'world.entities.remove', 'world.entities.mount', 'world.entities.effect',
                'world.chunks.forceLoad', 'world.chunks.release', 'world.chunks.isForceLoaded',
                'world.terrain.findSurface',
                'world.bossbar.show', 'world.bossbar.update', 'world.bossbar.clear',
                'world.scoreboard.addObjective', 'world.scoreboard.removeObjective',
                'world.scoreboard.setScore', 'world.scoreboard.getScore', 'world.scoreboard.resetScore', 'world.scoreboard.enableTrigger',
                'world.teams.create', 'world.teams.remove', 'world.teams.setPrefix', 'world.teams.setSuffix',
                'world.teams.setColor', 'world.teams.join', 'world.teams.leave',
                'server.save', 'server.stop', 'server.broadcast', 'server.getSetting',
                'server.allowlist.list', 'server.allowlist.add', 'server.allowlist.remove', 'server.allowlist.clear', 'server.allowlist.enable', 'server.allowlist.disable',
                'server.operators.list', 'server.operators.add', 'server.operators.remove', 'server.operators.clear',
                'server.bans.list', 'server.bans.add', 'server.bans.remove', 'server.bans.clear',
                'server.ipBans.list', 'server.ipBans.add', 'server.ipBans.remove', 'server.ipBans.clear'
            ],
            storage: ['getDataDir', 'dataPath'],
            schedule: ['schedule', 'scheduleOnce', 'scheduleCron'],
            events: ['events.on', 'events.once'],
            players: ['players.list', 'players.get', 'players.stats', 'players.has', 'players.onlineCount'],
            files: ['files.read', 'files.write', 'files.append', 'files.delete', 'files.exists', 'files.stat', 'files.list', 'files.mkdir', 'files.readPackage', 'files.readInstance', 'files.download', 'files.upload'],
            service: ['registerService', 'getService', 'hasService', 'listServices']
        };
        for (const [cap, paths] of Object.entries(capMap)) {
            for (const p of paths) wrapPath(p, cap);
        }
        for (const ns of ['storage', 'sharedStorage', 'playerData']) {
            for (const key of Object.keys(ctx[ns] || {})) wrapPath(`${ns}.${key}`, 'storage');
        }
        for (const key of Object.keys(ctx.http || {})) wrapPath(`http.${key}`, 'http');
        return ctx;
    }

    /**
     * 发送控制台命令到指定实例进程
     */
    sendCommand(instanceId, command) {
        if (!command) return false;
        const iid = instanceId || this.getActiveInstanceId();
        const state = this.instancesState ? (this.instancesState.get ? this.instancesState.get(iid) : this.instancesState[iid]) : null;
        const stdin = state && state.process && state.process.stdin;
        // 进程存在不代表 stdin 仍可写（重启/崩溃过程中 destroyed 或 writable=false）
        if (!state || !state.process || !stdin || stdin.destroyed || stdin.writable === false) return false;
        try {
            if (!this._consumeCommandToken(iid)) return false;
            const mcVersion = this.getMcVersion(iid, state);
            const adapted = adaptCommand(command, mcVersion);
            // 绑定一次性 error 监听，防止向已关闭的管道写入触发未捕获异常导致面板进程退出
            if (!stdin.__scrollErrorBound) {
                stdin.__scrollErrorBound = true;
                stdin.on('error', (err) => {
                    console.warn(`[ScrollEngine:${iid}] 指令管道异常（已忽略）:`, err && err.message ? err.message : err);
                });
            }
            stdin.write(adapted + '\n');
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
     * 实例级卷轴指令限流（令牌桶）：容量 120，平均 40 条/秒。
     * 正常脚本启动突发与日常轮询远低于该阈值；超限时丢弃指令并节流告警，保护服务端主线程与日志管线。
     */
    _consumeCommandToken(instanceId) {
        const now = Date.now();
        const capacity = 120;
        const refillPerSecond = 40;
        let bucket = this._cmdRate.get(instanceId);
        if (!bucket) {
            bucket = { tokens: capacity, last: now };
            this._cmdRate.set(instanceId, bucket);
        }
        const elapsedSec = Math.max(0, now - bucket.last) / 1000;
        bucket.last = now;
        bucket.tokens = Math.min(capacity, bucket.tokens + elapsedSec * refillPerSecond);
        if (bucket.tokens < 1) {
            const lastWarn = this._cmdRateWarnAt.get(instanceId) || 0;
            if (now - lastWarn > 10000) {
                this._cmdRateWarnAt.set(instanceId, now);
                console.warn(`[ScrollEngine:${instanceId}] 卷轴指令速率超限（> ${refillPerSecond}/s），已跳过部分指令`);
            }
            return false;
        }
        bucket.tokens -= 1;
        return true;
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
        const recentCommands = this.getRecentScrollCommands(iid);
        const hasRpcSaveLog = /RPC Connection #\d+: Save everything\./i.test(raw);
        // 快路径：既不在指令回显窗口内、也不含卷轴/Rcon/内部存档日志标记时直接放行，避免逐行切分与正则匹配
        if (!hasRpcSaveLog && !recentCommands.length && !raw.includes('[卷轴]') && !raw.includes('[Rcon:')) return msg;
        const eol = raw.includes('\r\n') ? '\r\n' : '\n';
        const hadTrailingNewline = /\r?\n$/.test(raw);
        const lines = raw.split(/\r?\n/);
        if (hadTrailingNewline) lines.pop();
        const kept = [];
        for (const line of lines) {
            const cleanLine = line
                .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
                .replace(/(?:§|¤)[0-9a-fk-or]/gi, '');
            if (/^\s*>\s*\[卷轴\]/.test(cleanLine)) continue;
            let body = cleanLine.replace(/^.*?\]:\s*/, '').replace(/^\[Not Secure\]\s*/i, '').replace(/^System chat:\s*/i, '').trim();
            // 面板内部 RCON 通道仅由卷轴兼容层使用：隐藏卷轴指令输出时，整行过滤 Rcon 指令反馈
            if (/^\[Rcon:/i.test(body)) continue;
            // 隐藏 MSMP server/save 内部 RPC 存档日志（不影响原始日志文件与卷轴事件）
            if (/^RPC Connection #\d+: Save everything\./i.test(body)) continue;
            if (recentCommands.length && body) {
                if (SCROLL_COMMAND_RESPONSE_RULES.some(rule => rule.pattern.test(body) && (!rule.command || recentCommands.some(item => rule.command.test(item.command))))) continue;
            }
            kept.push(line);
        }
        if (!kept.length) return '';
        return kept.join(eol) + (hadTrailingNewline ? eol : '');
    }

    /**
     * 捕获并分发控制台日志事件（按 instanceId 隔离）
     */
    handleConsoleLog(instanceId, logLine, alreadyNormalized = false) {
        if (!logLine) return;
        const holder = this.instanceHolders.get(instanceId);
        if (!holder) return;

        const runtime = this.getBridgeRuntime(instanceId);
        const hasChatEvent = runtime.hasListeners('player.chat');
        const hasDeathEvent = runtime.hasListeners('player.death');
        const hasAdvancementEvent = runtime.hasListeners('player.advancement');
        const hasSavedEvent = runtime.hasListeners('server.saved');
        const hasSavingEvent = runtime.hasListeners('server.saving');
        const hasExplosionEvent = runtime.hasListeners('world.explosion');
        let hasChatCommands = false;
        for (const rec of holder.scrolls.values()) {
            if (rec && !rec.destroyed && Array.isArray(rec.commands) && rec.commands.length > 0) { hasChatCommands = true; break; }
        }
        // 无任何语义事件监听/聊天命令时直接跳过整条日志解析链
        if (!hasChatEvent && !hasDeathEvent && !hasAdvancementEvent && !hasSavedEvent && !hasSavingEvent && !hasExplosionEvent && !hasChatCommands) return;

        // 统一日志格式：去除 26.x 的 System chat 通道、ANSI 颜色并归一化 time/gamerule 输出
        const normalizedLog = alreadyNormalized ? logLine : normalizeMinecraftLogLine(logLine);
        const lines = normalizedLog.split(/\r?\n/).map(l => l.trimEnd()).filter(Boolean);

        const extractBody = (line) => {
            // 去掉形如 "[13:00:00] [Server thread/INFO]: " 的日志前缀，保留消息正文
            let body = line.replace(/^.*?\]:\s*/, '');
            body = body.replace(/^\[Not Secure\]\s*/i, '').trim();
            return body;
        };

        for (const line of lines) {
            const body = extractBody(line);

            // 1. 玩家聊天事件（兼容队伍/称号前缀）
            if (hasChatEvent || hasChatCommands) {
                const chatMatch = line.match(/(?:<|\[Chat\]\s*<)([^<>]+)>\s*(.*)/);
                if (chatMatch) {
                    const inner = chatMatch[1].trim();
                    const nameMatch = inner.match(/([a-zA-Z0-9_.-]{1,16})\s*$/);
                    if (!nameMatch) continue;
                    const playerName = nameMatch[1];
                    const message = chatMatch[2].trim();
                    if (/^!(?:help|帮助)$/i.test(message)) {
                        try { this.sendScrollHelp(instanceId, playerName); } catch (e) {
                            console.error(`[ScrollEngine:${instanceId}] 发送 !help 失败:`, e);
                        }
                        continue;
                    }
                    try {
                        this.dispatchChatCommand(instanceId, playerName, message, line);
                    } catch (e) {
                        console.error(`[ScrollEngine:${instanceId}] 分发聊天指令失败:`, e);
                    }
                    if (hasChatEvent) {
                        runtime.emit('player.chat', {
                            instanceId,
                            player: runtime.playerObject(playerName),
                            message,
                            raw: line,
                            at: Date.now()
                        });
                    }
                    continue;
                }
            }

            // 2. 世界保存开始/完成事件（server.saving / server.saved）
            if (hasSavingEvent && /(?:Saving the game|Saving worlds|正在保存|开始保存)/i.test(body)) {
                runtime.emit('server.saving', { instanceId, at: Date.now() });
                continue;
            }
            if (hasSavedEvent && /(?:Saved the game|保存完成|世界已保存)/i.test(body)) {
                runtime.emit('server.saved', { instanceId, at: Date.now() });
                continue;
            }

            // 2.5 爆炸/高危实体事件（规范化事件，避免卷轴接触原始日志；排除聊天与普通死亡播报）
            const looksLikeChatLine = /(?:<|\[Chat\]\s*<)[^<>]+>/.test(line);
            const explosionMatch = !looksLikeChatLine && /(?:primed_tnt|explod(?:e|ed|ion)|\bTNT\b|Wither block|凋灵.*(?:爆炸|生成)|苦力怕.*爆炸|creeper.*explod)/i.test(body);
            if (hasExplosionEvent && explosionMatch) {
                let source = 'unknown';
                if (/TNT|primed_tnt/i.test(body)) source = 'tnt';
                else if (/Wither|凋灵/i.test(body)) source = 'wither';
                else if (/creeper|苦力怕/i.test(body)) source = 'creeper';
                runtime.emit('world.explosion', {
                    instanceId,
                    source,
                    message: body,
                    at: Date.now()
                });
                continue;
            }

            const bodyNoPrefix = body.replace(/^(?:\[[^\]]+\]\s*)+/, '');

            // 3. 进度/成就广播（中英文客户端文本与 26.x 归一化日志）
            if (hasAdvancementEvent) {
                const advMatch = bodyNoPrefix.match(/^([a-zA-Z0-9_.-]+)\s+(?:has made the advancement|has completed the challenge|has reached the goal|完成了进度|达成了进度|完成了挑战|达成了目标)\s*(?:\[([^\]]+)\]|(.+))?$/i);
                if (advMatch) {
                    const advPlayer = advMatch[1];
                    const advName = (advMatch[2] || advMatch[3] || '').trim();
                    runtime.emit('player.advancement', {
                        instanceId,
                        player: runtime.playerObject(advPlayer),
                        advancement: advName,
                        raw: line,
                        at: Date.now()
                    });
                    continue;
                }
            }

            // 4. 死亡事件（规范化 reasonCode，不依赖本地化文本）
            if (hasDeathEvent) {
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
                    runtime.emit('player.death', {
                        instanceId,
                        player: runtime.playerObject(player),
                        reasonCode: normalizeDeathReason(deathReason),
                        message: deathReason,
                        raw: line,
                        at: Date.now()
                    });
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
            const cachePath = path.join(instDir, 'usercache.json');
            let opsMtime = 0, cacheMtime = 0;
            try { opsMtime = fs.statSync(opsPath).mtimeMs; } catch (_) {}
            try { if (fs.existsSync(cachePath)) cacheMtime = fs.statSync(cachePath).mtimeMs; } catch (_) {}
            const holder = this.getOrCreateHolder(instanceId);
            holder._opCache = holder._opCache || {};
            const cacheKey = `${opsMtime}:${cacheMtime}`;
            if (!holder._opCache[instanceId] || holder._opCache[`${instanceId}:key`] !== cacheKey) {
                const ops = JSON.parse(fs.readFileSync(opsPath, 'utf8'));
                const uuidByName = new Map();
                if (cachePath && fs.existsSync(cachePath)) {
                    try {
                        const arr = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
                        if (Array.isArray(arr)) {
                            for (const x of arr) {
                                if (x && x.name && x.uuid) uuidByName.set(String(x.name).toLowerCase(), String(x.uuid).toLowerCase());
                            }
                        }
                    } catch (_) {}
                }
                const opNames = new Set();
                const opUuids = new Set();
                if (Array.isArray(ops)) {
                    for (const o of ops) {
                        if (!o) continue;
                        if (o.name) opNames.add(String(o.name).toLowerCase());
                        if (o.uuid) opUuids.add(String(o.uuid).toLowerCase());
                    }
                }
                holder._opCache[instanceId] = { opNames, opUuids, uuidByName };
                holder._opCache[`${instanceId}:key`] = cacheKey;
            }
            const cache = holder._opCache[instanceId];
            if (!cache || !cache.opNames.size) return false;
            const nameLower = String(player || '').toLowerCase();
            if (cache.opNames.has(nameLower)) return true;
            const uuid = cache.uuidByName.get(nameLower);
            return !!(uuid && cache.opUuids.has(uuid));
        } catch (_) { return false; }
    }

    /**
     * 统一聊天指令路由：匹配卷轴注册的命令，处理权限/冷却并调用 handler。
     * 返回 true 表示已由统一路由处理，false 表示交给旧版 onChat 监听器。
     */
    isPlayerOnlineName(instanceId, player) {
        try {
            const state = this.instancesState && (typeof this.instancesState.get === 'function' ? this.instancesState.get(instanceId) : this.instancesState[instanceId]);
            if (!state || !state.onlinePlayers) return false;
            const lower = String(player || '').toLowerCase();
            for (const n of state.onlinePlayers) if (String(n || '').toLowerCase() === lower) return true;
        } catch (_) {}
        return false;
    }

    dispatchChatCommand(instanceId, player, message, rawLine, options = {}) {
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
            try {
                const c = matchedRecord && matchedRecord.context;
                const p = c && c.messages && c.messages.send ? c.messages.send(player, String(msg)) : null;
                if (p && typeof p.catch === 'function') p.catch(() => {});
            } catch (_) {}
        };
        if (matched.adminOnly) {
            if (!this.isPlayerOp(instanceId, player)) {
                reply('§c[权限] 该命令仅管理员/OP 可用。');
                return true;
            }
            // 调试模拟聊天不能以离线 OP 名字绕过在线身份校验（防止令牌泄露后被用于离线管理员命令）
            if (options && options.simulated === true && !this.isPlayerOnlineName(instanceId, player)) {
                reply('§c[权限] 调试模拟聊天不能以离线管理员身份执行管理员/OP 命令。');
                return true;
            }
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
        if (cooldownMs > 0) {
            holder.commandCooldowns.set(cdKey, now);
            if (holder.commandCooldowns.size > 500) {
                const cutoff = now - 3600 * 1000;
                for (const [k, ts] of holder.commandCooldowns) {
                    if (ts < cutoff) holder.commandCooldowns.delete(k);
                }
            }
        }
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
            broadcast: (msg) => {
                try {
                    const p = ctx.messages && ctx.messages.send ? ctx.messages.send('@a', String(msg)) : null;
                    if (p && typeof p.catch === 'function') p.catch(() => {});
                } catch (_) {}
            },
            sendActionBar: (msg) => {
                try {
                    const p = ctx.messages && ctx.messages.actionbar ? ctx.messages.actionbar(player, String(msg)) : null;
                    if (p && typeof p.catch === 'function') p.catch(() => {});
                } catch (_) {}
            },
            playSound: (sound) => {
                try {
                    const p = ctx.messages && ctx.messages.sound ? ctx.messages.sound(player, sound) : null;
                    if (p && typeof p.catch === 'function') p.catch(() => {});
                } catch (_) {}
            },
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
        try {
            this.getBridgeRuntime(instanceId).emit('server.start', { instanceId, at: Date.now() });
        } catch (_) {}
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
        try {
            this.getBridgeRuntime(instanceId).emit('server.stop', { instanceId, at: Date.now() });
        } catch (_) {}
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
        try {
            const runtime = this.getBridgeRuntime(instanceId);
            runtime.emit('player.join', {
                instanceId,
                player: runtime.playerObject(player),
                at: Date.now()
            });
        } catch (_) {}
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
        try {
            const runtime = this.getBridgeRuntime(instanceId);
            runtime.emit('player.quit', {
                instanceId,
                player: runtime.playerObject(player),
                at: Date.now()
            });
        } catch (_) {}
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
            const incompatibleRecord = holder.incompatible ? holder.incompatible.get(scrollId) : null;
            const manifestCheck = validateManifest(manifest);
            const compatibilityErrors = incompatibleRecord
                ? (incompatibleRecord.compatibility?.errors || [])
                : (manifestCheck.ok ? [] : manifestCheck.errors);
            const compatible = manifestCheck.ok && !incompatibleRecord;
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
                enabled: compatible && manifest.enabled !== false,
                active: record ? record.active : false,
                error: record ? record.error : (incompatibleRecord ? incompatibleRecord.error : (compatible ? null : '不兼容：' + describeErrors(compatibilityErrors))),
                lastError: record ? (record.lastError || null) : null,
                apiVersion: manifest.apiVersion !== undefined && manifest.apiVersion !== null ? String(manifest.apiVersion) : null,
                requires: Array.isArray(manifest.requires) ? manifest.requires : [],
                optional: Array.isArray(manifest.optional) ? manifest.optional : [],
                compatible,
                compatibility: { ok: compatible, errors: compatibilityErrors },
                incompatibleReason: compatible ? null : describeErrors(compatibilityErrors),
                config: manifest.config || {},
                configSchema: manifest.configSchema || [],
                permissions: Array.isArray(manifest.permissions) ? manifest.permissions : [],
                hasPanel: !!this.getScrollPanelService(instanceId, scrollId),
                riskWarnings: record && Array.isArray(record.riskWarnings) ? record.riskWarnings : [],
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
     * 卷轴调试台：聚合兼容层状态 + 运行遥测 + 已加载卷轴详情
     */
    getDebugState(instanceId) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const holder = this.getOrCreateHolder(iid);
        const runtime = this.getBridgeRuntime(iid);
        const caps = Array.from(runtime.getCapabilities());
        const capSet = new Set(caps);
        const codeLayers = {};
        try {
            const capsMod = require('./bridge/capabilities.js');
            for (const c of caps) codeLayers[c] = capsMod.getSupportedLayers(c);
        } catch (_) {}
        const bridge = this.getBridgeStatus(iid);
        const snap = typeof runtime.getDebugSnapshot === 'function' ? runtime.getDebugSnapshot()
            : { startedAt: Date.now(), events: [], commands: [], errors: [], apiCalls: [], scrolls: {} };
        const allScrolls = this.getAllScrolls(iid);
        const scrolls = allScrolls.map(item => {
            const rec = holder.scrolls.get(item.id);
            const debugScroll = (snap.scrolls && snap.scrolls[item.id]) || { api: {}, listeners: { total: 0, errors: 0, events: {} } };
            const requires = Array.isArray(item.requires) ? item.requires : [];
            const optional = Array.isArray(item.optional) ? item.optional : [];
            const requiresMissing = requires.filter(c => !capSet.has(c));
            const optionalMissing = optional.filter(c => !capSet.has(c));
            const semanticListeners = [];
            for (const [ev, set] of (holder.semanticEvents || new Map())) {
                let count = 0;
                for (const h of set) if (h && h.__owner === item.id) count++;
                if (count > 0) semanticListeners.push({ event: ev, count });
            }
            let storageKeys = 0;
            let storageSize = 0;
            try {
                const f = path.join(holder.scrollDataDir, item.id, 'storage.json');
                if (fs.existsSync(f)) {
                    storageSize = fs.statSync(f).size;
                    try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); storageKeys = Object.keys(j || {}).length; } catch (_) {}
                }
            } catch (_) {}
            const registeredCommands = rec && Array.isArray(rec.commands) ? rec.commands.map(c => ({
                command: c.command,
                aliases: c.aliases || [],
                description: c.description || '',
                usage: c.usage || '',
                cooldown: c.cooldown || 0,
                adminOnly: !!c.adminOnly,
                hidden: !!c.hidden
            })) : [];
            return {
                id: item.id,
                name: item.name,
                version: item.version,
                apiVersion: item.apiVersion,
                enabled: item.enabled,
                active: item.active,
                compatible: item.compatible,
                error: item.error,
                lastError: item.lastError,
                incompatibleReason: item.incompatibleReason,
                requires,
                optional,
                requiresMissing,
                optionalMissing,
                permissions: Array.isArray(item.permissions) ? item.permissions : [],
                riskWarnings: Array.isArray(item.riskWarnings) ? item.riskWarnings : [],
                semanticListeners,
                listenerCount: semanticListeners.reduce((a, b) => a + b.count, 0),
                timers: rec && rec.timers ? rec.timers.size : 0,
                loadedAt: rec ? (rec.loadedAt || null) : null,
                registeredCommands,
                storageKeys,
                storageSize,
                debug: debugScroll
            };
        });
        let logs = [];
        try { logs = this.getLogs(iid) || []; } catch (_) { logs = []; }
        return {
            instanceId: iid,
            at: Date.now(),
            bridge,
            capabilities: caps,
            capabilityLayers: codeLayers,
            scrolls,
            debug: {
                startedAt: snap.startedAt || Date.now(),
                events: snap.events.slice(-150),
                commands: snap.commands.slice(-150),
                errors: snap.errors.slice(-100),
                apiCalls: snap.apiCalls.slice(-250),
                timers: Array.isArray(snap.timers) ? snap.timers.slice(-120) : [],
                network: Array.isArray(snap.network) ? snap.network.slice(-120) : [],
                files: Array.isArray(snap.files) ? snap.files.slice(-150) : [],
                timeline: Array.isArray(snap.timeline) ? snap.timeline.slice(-250) : [],
                console: Array.isArray(snap.console) ? snap.console.slice(-150) : []
            },
            logs: Array.isArray(logs) ? logs.slice(-120) : []
        };
    }

    /**
     * 调试台：向当前实例注入一个规范化语义事件（会真实触发已启用卷轴的事件处理逻辑）
     */
    emitDebugEvent(instanceId, eventName, input = {}) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const name = String(eventName || '').trim();
        if (!EVENT_NAMES.includes(name)) throw new Error(`未知事件名: ${name}`);
        const runtime = this.getBridgeRuntime(iid);
        const ip = (input && typeof input === 'object') ? input : {};
        const payload = { instanceId: iid, at: Date.now() };
        const playerRaw = ip.player !== undefined ? ip.player : (ip.playerName !== undefined ? ip.playerName : 'DebugPlayer');
        const playerName = typeof playerRaw === 'string' ? playerRaw.trim() : (playerRaw && playerRaw.name ? String(playerRaw.name) : '');
        const safePlayerName = playerName && /^[A-Za-z0-9_]{1,16}$/.test(playerName) ? playerName : 'DebugPlayer';
        if (name.startsWith('player.')) payload.player = runtime.playerObject(safePlayerName);
        const clipText = (value, max = 256) => String(value == null ? '' : value).slice(0, max);
        if (name === 'player.chat') {
            payload.message = clipText(ip.message ?? '', 512);
            payload.raw = `<${payload.player.name}> ${payload.message}`;
        } else if (name === 'player.death') {
            payload.message = clipText(ip.message ?? '', 512);
            payload.reasonCode = ip.reasonCode || normalizeDeathReason(payload.message);
            payload.raw = payload.message;
        } else if (name === 'player.advancement') {
            payload.advancement = clipText(ip.advancement || ip.message || 'Debug Advancement', 256);
        } else if (name === 'world.explosion') {
            payload.source = clipText(ip.source || 'debug', 64);
            payload.message = clipText(ip.message || 'Debug explosion', 512);
        } else if (name === 'world.time') {
            payload.time = Number(ip.time ?? 0);
            if (ip.day !== undefined) payload.day = Number(ip.day);
        } else if (name === 'world.weather') {
            payload.weather = clipText(ip.weather || 'clear', 32);
        } else if (name === 'world.gamerules.updated') {
            payload.gamerule = ip.gamerule || { key: 'debug_rule', value: true };
        } else if (name === 'world.upgrade') {
            payload.phase = clipText(ip.phase || 'started', 64);
            if (ip.progress !== undefined) payload.progress = Number(ip.progress);
            if (ip.reason !== undefined) payload.reason = clipText(ip.reason, 256);
        } else if (name === 'server.management') {
            payload.group = clipText(ip.group || 'operators', 64);
            payload.action = clipText(ip.action || 'added', 64);
            payload.entry = ip.entry || { name: safePlayerName };
        } else if (name === 'server.status') {
            payload.status = ip.status || { started: true, players: [], version: { name: runtime.getMcVersion() } };
        }
        runtime.emit(name, payload);
        return { success: true, event: name, payload };
    }

    /**
     * 调试台：模拟玩家在聊天栏输入消息（触发 player.chat 与已注册聊天命令）
     */
    debugSimulateChat(instanceId, playerName, message) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const name = String(playerName || '').trim();
        if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) throw new Error('无效的玩家名（1-16 位字母/数字/下划线）');
        const msg = String(message ?? '').trim();
        if (!msg) throw new Error('消息不能为空');
        if (msg.length > 512) throw new Error('消息过长（最多 512 字符）');
        const runtime = this.getBridgeRuntime(iid);
        const rawLine = `<${name}> ${msg}`;
        if (/^!(?:help|帮助)$/i.test(msg)) {
            try { this.sendScrollHelp(iid, name); } catch (_) {}
        } else {
            try { this.dispatchChatCommand(iid, name, msg, rawLine, { simulated: true }); } catch (err) {
                console.error(`[ScrollEngine:${iid}] 调试聊天指令分发失败:`, err);
            }
        }
        runtime.emit('player.chat', {
            instanceId: iid,
            player: runtime.playerObject(name),
            message: msg,
            raw: rawLine,
            at: Date.now()
        });
        return { success: true };
    }

    clearDebugState(instanceId) {
        const iid = instanceId || this.getActiveInstanceId() || 'default';
        const runtime = this.getBridgeRuntime(iid);
        if (runtime && typeof runtime.clearDebug === 'function') runtime.clearDebug();
        return { success: true };
    }

    /**
     * 注册 REST API 路由 (集成 withInstance 中间件)
     */
    registerRoutes(app, requireAuth, withInstance, requirePermission) {
        const router = require('express').Router();
        const scrollGuard = (typeof requirePermission === 'function') ? requirePermission('instance.properties') : requireAuth;

        // 0. 通用卷轴操作面板 API：面板只按卷轴自己声明的 getPanel 描述渲染与调用，不硬编码任何具体卷轴
        router.get('/:id/panel', scrollGuard, withInstance, async (req, res) => {
            const id = sanitizeScrollId(req.params.id);
            if (!id) return res.status(400).json({ error: '无效的卷轴 ID' });
            const svc = this.getScrollPanelService(req.instanceId, id);
            if (!svc) return res.status(404).json({ error: '该卷轴未提供操作面板，或尚未启用/加载完成' });
            try {
                const panel = await svc.getPanel();
                res.json({ success: true, panel });
            } catch (err) {
                res.status(500).json({ error: err && err.message ? err.message : String(err) });
            }
        });
        router.post('/:id/panel/:action', scrollGuard, withInstance, async (req, res) => {
            const id = sanitizeScrollId(req.params.id);
            const action = String(req.params.action || '').trim();
            if (!id) return res.status(400).json({ error: '无效的卷轴 ID' });
            if (!/^[A-Za-z0-9_-]{1,48}$/.test(action)) return res.status(400).json({ error: '无效的操作名称' });
            const svc = this.getScrollPanelService(req.instanceId, id);
            if (!svc) return res.status(404).json({ error: '该卷轴未提供操作面板，或尚未启用/加载完成' });
            try {
                const body = req.body && typeof req.body === 'object' ? req.body : {};
                const values = body.values && typeof body.values === 'object' ? body.values : {};
                const result = await svc.invokePanelAction(action, values);
                const panel = (result && result.panel) ? result.panel : await svc.getPanel();
                res.json({ success: !result || result.ok !== false, ...(result || {}), panel });
            } catch (err) {
                res.status(500).json({ success: false, error: err && err.message ? err.message : String(err) });
            }
        });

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

        // 调试台：状态快照 / 事件注入 / 模拟聊天 / 清空遥测
        router.get('/debug/state', scrollGuard, withInstance, (req, res) => {
            try {
                res.json(this.getDebugState(req.instanceId));
            } catch (err) {
                res.status(500).json({ error: '获取调试状态失败: ' + err.message });
            }
        });

        router.post('/debug/emit', scrollGuard, withInstance, (req, res) => {
            try {
                const eventName = String((req.body && (req.body.event || req.body.eventName)) || '').trim();
                if (!eventName) return res.status(400).json({ error: '缺少事件名 event' });
                const result = this.emitDebugEvent(req.instanceId, eventName, req.body.payload || {});
                res.json({ ...result, state: this.getDebugState(req.instanceId) });
            } catch (err) {
                res.status(400).json({ success: false, error: err.message });
            }
        });

        router.post('/debug/chat', scrollGuard, withInstance, (req, res) => {
            try {
                const result = this.debugSimulateChat(req.instanceId, req.body && req.body.player, req.body && req.body.message);
                res.json({ ...result, state: this.getDebugState(req.instanceId) });
            } catch (err) {
                res.status(400).json({ success: false, error: err.message });
            }
        });

        router.post('/debug/clear', scrollGuard, withInstance, (req, res) => {
            try {
                res.json({ ...this.clearDebugState(req.instanceId), state: this.getDebugState(req.instanceId) });
            } catch (err) {
                res.status(500).json({ error: err.message });
            }
        });

        // 2. 切换当前实例指定卷轴的启用状态
        router.post('/:id/toggle', scrollGuard, withInstance, async (req, res) => {
            const id = sanitizeScrollId(req.params.id);
            if (!id) return res.status(400).json({ error: '无效的卷轴 ID' });
            const manifest = this.readManifest(req.instanceId, id);
            if (!manifest) return res.status(404).json({ error: '卷轴不存在' });

            const enabled = req.body.enabled !== undefined ? Boolean(req.body.enabled) : !manifest.enabled;
            if (enabled) {
                const holder = this.getOrCreateHolder(req.instanceId);
                const dirCheck = validateScrollDirectory(path.join(holder.scrollsDir, id));
                if (!dirCheck.ok) {
                    return res.status(400).json({
                        error: '卷轴不兼容：' + describeErrors(dirCheck.errors),
                        code: dirCheck.errors[0]?.code || ERROR_CODES.INVALID_MANIFEST,
                        issues: dirCheck.errors
                    });
                }
            }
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

            const holderForCheck = this.getOrCreateHolder(req.instanceId);
            const dirCheck = validateScrollDirectory(path.join(holderForCheck.scrollsDir, id));
            if (!dirCheck.ok) {
                return res.status(400).json({
                    error: '卷轴不兼容：' + describeErrors(dirCheck.errors),
                    code: dirCheck.errors[0]?.code || ERROR_CODES.INVALID_MANIFEST,
                    issues: dirCheck.errors
                });
            }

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

            // 保存前强制兼容层契约校验（manifest + 源码旧接口扫描）
            if (manifestObj) {
                const manifestCheck = validateManifest(manifestObj);
                const saveIssues = manifestCheck.errors.slice();
                if (typeof code === 'string') {
                    saveIssues.push(...scanSourceCode(code, entryRel));
                }
                if (!manifestCheck.ok || saveIssues.length) {
                    return res.status(400).json({
                        error: '卷轴不兼容：' + describeErrors(saveIssues),
                        code: saveIssues[0]?.code || ERROR_CODES.INVALID_MANIFEST,
                        issues: saveIssues
                    });
                }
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

                // 强制兼容层契约校验：缺少 apiVersion / 使用旧接口 / 未知能力的卷轴直接拒绝
                const sources = [];
                for (const entry of zip.getEntries()) {
                    if (!entry || entry.isDirectory || !/\.(?:js|cjs|mjs)$/i.test(entry.entryName || '')) continue;
                    try { sources.push({ name: entry.entryName, code: entry.getData().toString('utf8') }); } catch (_) {}
                }
                const packageCheck = validateScrollPackage(meta, sources);
                if (!packageCheck.ok) {
                    try { fs.unlinkSync(req.file.path); } catch (_) {}
                    return res.status(400).json({
                        error: '卷轴不兼容：' + describeErrors(packageCheck.errors),
                        code: packageCheck.errors[0]?.code || ERROR_CODES.INVALID_MANIFEST,
                        issues: packageCheck.errors
                    });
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

                // 安装前再次校验（防止临时目录在预览后被替换为旧卷轴/旧接口）
                const confirmCheck = validateScrollDirectory(resolvedTempDir);
                if (!confirmCheck.ok) {
                    return res.status(400).json({
                        error: '卷轴不兼容：' + describeErrors(confirmCheck.errors),
                        code: confirmCheck.errors[0]?.code || ERROR_CODES.INVALID_MANIFEST,
                        issues: confirmCheck.errors
                    });
                }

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
                // 强制兼容层契约校验：旧卷轴 / 旧接口直接拒绝
                {
                    const remoteSources = [];
                    for (const entry of zip.getEntries()) {
                        if (!entry || entry.isDirectory || !/\.(?:js|cjs|mjs)$/i.test(entry.entryName || '')) continue;
                        try { remoteSources.push({ name: entry.entryName, code: entry.getData().toString('utf8') }); } catch (_) {}
                    }
                    const remoteCheck = validateScrollPackage(zipManifest, remoteSources);
                    if (!remoteCheck.ok) {
                        return res.status(400).json({
                            error: '卷轴不兼容：' + describeErrors(remoteCheck.errors),
                            code: remoteCheck.errors[0]?.code || ERROR_CODES.INVALID_MANIFEST,
                            issues: remoteCheck.errors
                        });
                    }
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
                    const compatCheck = validateManifest({
                        id: item.id,
                        apiVersion: item.apiVersion,
                        requires: item.requires,
                        optional: item.optional,
                        minVersion: item.minVersion,
                        maxVersion: item.maxVersion
                    });
                    return {
                        ...item,
                        apiVersion: item.apiVersion !== undefined && item.apiVersion !== null ? String(item.apiVersion) : null,
                        requires: Array.isArray(item.requires) ? item.requires : [],
                        optional: Array.isArray(item.optional) ? item.optional : [],
                        compatible: compatCheck.ok,
                        compatibility: { ok: compatCheck.ok, errors: compatCheck.errors },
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
