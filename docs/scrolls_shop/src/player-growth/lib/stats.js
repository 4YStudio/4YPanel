/**
 * 玩家成长中心 · 统计数据（在线 / 记分板 / 击杀 / 位置采样 / 每日基线）
 * 由 index.js 按顺序装配；所有状态都在工厂函数内创建，支持多实例互不干扰。
 */
const path = require('path');

// 卷轴根目录（shop-catalog.json / craft-items.json 与 index.js 同级）
const SCROLL_ROOT = path.join(__dirname, '..');

module.exports = (ctx) => {
    // ---- 跨模块引用（ctx 由 index.js 注入） ----
    const CURRENCY_ITEM = ctx.CURRENCY_ITEM;
    const CURRENCY_LABEL = ctx.CURRENCY_LABEL;
    const DAILY_CHALLENGE_ENABLED = ctx.DAILY_CHALLENGE_ENABLED;
    const DAILY_CHALLENGE_MULTIPLIER = ctx.DAILY_CHALLENGE_MULTIPLIER;
    const DAILY_CHALLENGE_REWARD = ctx.DAILY_CHALLENGE_REWARD;
    const DAILY_POOL_KEYS = ctx.DAILY_POOL_KEYS;
    const DAILY_QUEST_COUNT = ctx.DAILY_QUEST_COUNT;
    const ONLINE_REWARD_AMOUNT = ctx.ONLINE_REWARD_AMOUNT;
    const ONLINE_REWARD_INTERVAL_SEC = ctx.ONLINE_REWARD_INTERVAL_SEC;
    const ONLINE_REWARD_MAX = ctx.ONLINE_REWARD_MAX;
    const QUESTS = ctx.QUESTS;
    const UI_OBJECTIVE = ctx.UI_OBJECTIVE;
    const checkAchievements = ctx.checkAchievements;
    const checkAllSilent = ctx.checkAllSilent;
    const checkMilestones = ctx.checkMilestones;
    const dateKey = ctx.dateKey;
    const dialogActiveUntil = ctx.dialogActiveUntil;
    const ensureUiObjective = ctx.ensureUiObjective;
    const getProfile = ctx.getProfile;
    const getShared = ctx.getShared;
    const handleUiTrigger = (...args) => ctx.handleUiTrigger(...args);
    const makeDailyRng = ctx.makeDailyRng;
    const markDirty = ctx.markDirty;
    const mirrorProfileToShared = ctx.mirrorProfileToShared;
    const reply = ctx.reply;
    const saveShared = ctx.saveShared;
    const { scroll } = ctx;

    // ==================== 在线玩家 / 统计文件 ====================
    const onlineSet = new Set();

    const sessionLastTick = new Map();

    const liveMobKills = new Map();

    // 记录已经成功读取过实时击杀（记分板）的玩家，避免用滞后的统计文件重建基线
    const liveKillsKnown = new Set();

    // 记分板原始分数（目标创建后累计），每日击杀任务直接用它算增量，不受统计文件写盘延迟影响
    const lastKillScore = new Map();

    // 同步读取本地在线玩家缓存（事件/列表刷新维护）
    const refreshOnline = () => Array.from(onlineSet);

    const refreshOnlineAsync = async () => {
        let list = [];
        let fetched = false;
        try {
            const players = await scroll.players.list();
            list = (players || []).map(p => (typeof p === 'string' ? p : (p && p.name) || ''));
            fetched = true;
        } catch (_) { fetched = false; }
        // 查询失败时保留上一次在线玩家集合，避免瞬时断线导致在线时长/任务自动发奖全部停摆
        if (!fetched) return Array.from(onlineSet);
        const junk = new Set([UI_OBJECTIVE.toLowerCase(), KILL_OBJECTIVE.toLowerCase()]);
        const next = new Set(list.map(p => String(p || '').replace(/(?:§|¤)[0-9a-fk-or]/gi, '').trim())
            .filter(name => name && !junk.has(name.toLowerCase())));
        for (const p of next) if (!sessionLastTick.has(p)) sessionLastTick.set(p, Date.now());
        for (const p of Array.from(sessionLastTick.keys())) if (!next.has(p)) sessionLastTick.delete(p);
        onlineSet.clear();
        for (const p of next) onlineSet.add(p);
        return Array.from(next);
    };

    // 通过 Bridge 受控文件 API 读取实例文件（不再直接使用 Node fs，所有读取纳入调试台文件审计）
    const statsFileCache = new Map();
    let levelCache = { value: 'world', at: 0 };
    let userCacheState = { map: new Map(), at: 0 };
    const STATS_CACHE_TTL_MS = 4000;

    const readInstanceText = async (relative) => {
        if (!scroll.files || typeof scroll.files.readInstance !== 'function') return null;
        try {
            const out = await scroll.files.readInstance(relative);
            if (typeof out === 'string') return out;
            if (out && typeof out.value === 'string') return out.value;
            if (out && typeof Buffer !== 'undefined' && Buffer.isBuffer(out)) return out.toString('utf8');
        } catch (_) {}
        return null;
    };

    const loadLevelName = async (force = false) => {
        if (!force && Date.now() - levelCache.at < 30000) return levelCache.value;
        const text = await readInstanceText('server.properties');
        let value = 'world';
        if (text) {
            for (const line of text.split(/\r?\n/)) {
                if (line.trim().startsWith('level-name=')) {
                    const v = line.split('=').slice(1).join('=').trim();
                    if (v && !v.includes('..') && !path.isAbsolute(v)) { value = v; break; }
                }
            }
        }
        levelCache = { value, at: Date.now() };
        return value;
    };

    const getLevelName = () => levelCache.value;

    const loadUserCache = async (force = false) => {
        if (!force && Date.now() - userCacheState.at < 5000) return userCacheState.map;
        const map = new Map();
        const text = await readInstanceText('usercache.json');
        if (text) {
            try {
                const arr = JSON.parse(text);
                if (Array.isArray(arr)) for (const it of arr) if (it && it.name && it.uuid) map.set(String(it.name).toLowerCase(), String(it.uuid));
            } catch (_) {}
        }
        userCacheState = { map, at: Date.now() };
        return map;
    };

    const getUserCacheMap = () => new Map(userCacheState.map);

    const statsFileCandidates = (player) => {
        const key = String(player || '').toLowerCase();
        const uuid = userCacheState.map.get(key);
        if (!uuid) return [];
        const level = levelCache.value || 'world';
        // 路径相对实例根目录，供受控 readInstance 白名单校验
        const safeLevel = String(level).replace(/^[/\\]+/, '').replace(/\\/g, '/');
        return [
            `${safeLevel}/players/stats/${uuid}.json`,
            `world/players/stats/${uuid}.json`,
            `${safeLevel}/stats/${uuid}.json`,
            `world/stats/${uuid}.json`
        ];
    };

    const resolveStatsFile = (player) => {
        const hit = statsFileCache.get(String(player || '').toLowerCase());
        return hit && hit.path ? hit.path : null;
    };

    // 工作台合成白名单：26.4 的 minecraft:crafted 不只在工作台累加——
    // FurnaceResultSlot（熔炼/烟熏/高炉/营火）与 MerchantResultSlot（村民交易）同样会调用 onCraftedBy，
    // 直接求和会把交易/冶炼产物算成“合成”，导致合成任务凭空完成。
    let CRAFT_ITEM_IDS = new Set();
    try {
        const list = require(path.join(SCROLL_ROOT, 'craft-items.json'));
        if (Array.isArray(list)) CRAFT_ITEM_IDS = new Set(list.map(x => String(x)));
    } catch (err) {
        if (scroll.logger && typeof scroll.logger.warn === 'function') scroll.logger.warn(`合成白名单加载失败: ${err.message}`);
    }

    const parseStatsData = (data) => {
        const stats = (data && data.stats) || {};
        const custom = stats['minecraft:custom'] || stats['custom'] || {};
        const numc = (obj, key) => Number.isFinite(Number(obj?.[key])) ? Number(obj[key]) : 0;
        const playTicks = numc(custom, 'minecraft:play_time') || numc(custom, 'play_time');
        let distanceCm = 0;
        for (const [k, v] of Object.entries(custom)) {
            const key = k.replace(/^minecraft:/, '');
            if (key.endsWith('_one_cm') && Number.isFinite(Number(v))) distanceCm += Number(v);
        }
        const sumMap = (map) => {
            let total = 0;
            for (const v of Object.values(map || {})) if (Number.isFinite(Number(v))) total += Number(v);
            return total;
        };
        const minedMap = stats['minecraft:mined'] || stats['mined'] || {};
        let mined = 0;
        for (const v of Object.values(minedMap)) if (Number.isFinite(Number(v))) mined += Number(v);
        let kills = numc(custom, 'minecraft:mob_kills') || numc(custom, 'mob_kills');
        if (!kills) kills = sumMap(stats['minecraft:killed'] || stats['killed'] || {});
        const deaths = numc(custom, 'minecraft:deaths') || numc(custom, 'deaths');
        const craftedMap = stats['minecraft:crafted'] || stats['crafted'] || {};
        let crafted = 0;
        if (CRAFT_ITEM_IDS.size) {
            for (const [k, v] of Object.entries(craftedMap)) {
                const id = k.startsWith('minecraft:') ? k : `minecraft:${k}`;
                if (CRAFT_ITEM_IDS.has(id) && Number.isFinite(Number(v))) crafted += Number(v);
            }
        } else {
            crafted = sumMap(craftedMap);
        }
        const used = sumMap(stats['minecraft:used'] || stats['used'] || {});
        const pickedUp = sumMap(stats['minecraft:picked_up'] || stats['picked_up'] || {});
        const broken = sumMap(stats['minecraft:broken'] || stats['broken'] || {});
        const traded = numc(custom, 'minecraft:traded_with_villager') || numc(custom, 'traded_with_villager');
        const fishCaught = numc(custom, 'minecraft:fish_caught') || numc(custom, 'fish_caught');
        const animalsBred = numc(custom, 'minecraft:animals_bred') || numc(custom, 'animals_bred');
        const slept = numc(custom, 'minecraft:sleep_in_bed') || numc(custom, 'sleep_in_bed');
        const jumps = numc(custom, 'minecraft:jump') || numc(custom, 'jump');
        return { playSeconds: playTicks / 20, distanceMeters: distanceCm / 100, mined, kills, deaths, crafted, used, pickedUp, broken, traded, fishCaught, animalsBred, slept, jumps };
    };

    const refreshPlayerStatsFiles = async (player, options = {}) => {
        if (!player) return null;
        const key = String(player).toLowerCase();
        const force = !!(options && options.force);
        const cached = statsFileCache.get(key);
        if (!force && cached && Date.now() - cached.at < STATS_CACHE_TTL_MS) return cached.stats;
        if (!scroll.files || typeof scroll.files.readInstance !== 'function') {
            return cached ? cached.stats : null;
        }
        await loadLevelName(force);
        await loadUserCache(force);
        const candidates = statsFileCandidates(player);
        if (!candidates.length) {
            statsFileCache.set(key, { path: null, stats: null, at: Date.now() });
            return null;
        }
        let pathHit = null;
        let text = null;
        for (const rel of candidates) {
            const got = await readInstanceText(rel);
            if (got !== null) { pathHit = rel; text = got; break; }
        }
        let stats = null;
        if (text !== null) {
            try { stats = parseStatsData(JSON.parse(text)); } catch (_) { stats = null; }
        }
        statsFileCache.set(key, { path: pathHit, stats, at: Date.now() });
        return stats;
    };

    const readStatsFileRaw = (player) => {
        const hit = statsFileCache.get(String(player || '').toLowerCase());
        return hit && hit.stats ? { ...hit.stats } : null;
    };

    const readVanillaStats = (player) => {
        const raw = readStatsFileRaw(player);
        const liveKills = liveMobKills.get(String(player || '').toLowerCase());
        if (!raw) {
            if (Number.isFinite(liveKills)) return { playSeconds: 0, distanceMeters: 0, mined: 0, kills: liveKills, deaths: 0 };
            return null;
        }
        if (Number.isFinite(liveKills) && liveKills > raw.kills) raw.kills = liveKills;
        return raw;
    };

    // 实时击杀统计：原版记分板统计目标（兼容 26.x 统计文件延迟写入）
    const KILL_OBJECTIVE = 'pg_mob_kills';

    let killObjectiveReady = false;

    const ensureKillObjective = async (force = false) => {
        if (killObjectiveReady && !force) return true;
        if (!ctx.serverRunning()) return false;
        if (!scroll.capabilities.has('scoreboard.write')) return false;
        try {
            await scroll.world.scoreboard.addObjective(KILL_OBJECTIVE, 'minecraft.custom:minecraft.mob_kills');
            killObjectiveReady = true;
            return true;
        } catch (_) {
            killObjectiveReady = false;
            return false;
        }
    };

    const pendingScoreQueries = new Map();

    const liveKillQueryAt = new Map();

    let killAnchors = {};

    try {
        // 使用 v2 键：旧版锚点把 scoreBase 固定写成 0，会把这之前的历史分数重复计入总击杀
        const savedAnchors = scroll.storage.get('kill_anchors_v2', {});
        if (savedAnchors && typeof savedAnchors === 'object' && !Array.isArray(savedAnchors)) killAnchors = savedAnchors;
    } catch (_) { killAnchors = {}; }

    const saveKillAnchors = () => {
        try { scroll.storage.set('kill_anchors_v2', killAnchors); } catch (_) {}
    };

    const refreshPlayerKills = async (player, force = false) => {
        if (!player) return null;
        const key = String(player).toLowerCase();
        const last = liveKillQueryAt.get(key) || 0;
        if (!force && Date.now() - last < 1200) {
            return liveMobKills.has(key) ? liveMobKills.get(key) : null;
        }
        await refreshPlayerStatsFiles(player, { force: force === true });
        const rawStats = readStatsFileRaw(player);
        const fileKills = rawStats ? Math.max(0, Number(rawStats.kills) || 0) : 0;
        if (typeof ctx.serverRunning === 'function' && !ctx.serverRunning()) {
            return liveMobKills.has(key) ? liveMobKills.get(key) : fileKills;
        }
        let score = null;
        if (scroll.capabilities.has('scoreboard.read')) {
            if (await ensureKillObjective()) {
                liveKillQueryAt.set(key, Date.now());
                let rawScore = null;
                try { rawScore = await scroll.world.scoreboard.getScore(KILL_OBJECTIVE, player); } catch (_) { rawScore = null; }
                if (rawScore !== null && rawScore !== undefined) score = Math.max(0, Number(rawScore) || 0);
            }
        }
        if (score === null) {
            // 查询失败或超时：保留已缓存值/回退统计文件，不改动基线
            return liveMobKills.has(key) ? liveMobKills.get(key) : fileKills;
        }
        liveKillsKnown.add(key);
        lastKillScore.set(key, score);
        let anchor = killAnchors[key];
        if (!anchor || !Number.isFinite(Number(anchor.scoreBase)) || !Number.isFinite(Number(anchor.totalBase))) {
            // 记分板分数是“目标创建后累计击杀”，建立锚点时必须用当前分数作为 scoreBase；
            // 写成 0 会把目标创建之前的历史击杀重复加一遍（曾导致一进服击杀任务就完成）
            anchor = { scoreBase: score, totalBase: fileKills };
            killAnchors[key] = anchor;
            saveKillAnchors();
        }
        let total;
        if (score < anchor.scoreBase) {
            // 目标被重建/分数被重置，重新以当前文件和实时缓存为基线
            anchor.scoreBase = score;
            anchor.totalBase = Math.max(fileKills, Number(liveMobKills.get(key)) || 0);
            total = anchor.totalBase;
            saveKillAnchors();
        } else {
            total = anchor.totalBase + Math.max(0, score - anchor.scoreBase);
            if (fileKills > total) {
                anchor.totalBase = fileKills;
                anchor.scoreBase = score;
                total = fileKills;
                saveKillAnchors();
            }
        }
        // 以锚点计算结果为准（允许向下修正旧版本锚点高估的历史击杀数）
        liveMobKills.set(key, total);
        return total;
    };

    const uiTriggerInFlight = new Set();

    const pollDialogTriggers = async () => {
        if (!ctx.serverRunning()) return;
        const now = Date.now();
        for (const [key, info] of Array.from(dialogActiveUntil.entries())) {
            if (!info || info.until <= now) {
                dialogActiveUntil.delete(key);
                if (scroll.capabilities.has('scoreboard.write')) {
                    try {
                        const nm = info && info.name ? info.name : key;
                        await scroll.world.scoreboard.setScore(UI_OBJECTIVE, nm, 0);
                    } catch (_) {}
                }
            }
        }
        if (!dialogActiveUntil.size) return;
        if (!scroll.capabilities.has('scoreboard.read')) return;
        for (const [key, info] of Array.from(dialogActiveUntil.entries())) {
            const nm = info && info.name ? info.name : key;
            let score = null;
            try { score = await scroll.world.scoreboard.getScore(UI_OBJECTIVE, nm); } catch (_) { score = null; }
            if (score && Number(score) > 0) {
                const inflightKey = nm.toLowerCase();
                if (uiTriggerInFlight.has(inflightKey)) continue;
                uiTriggerInFlight.add(inflightKey);
                try {
                    Promise.resolve(handleUiTrigger(nm, score)).catch(() => {}).finally(() => uiTriggerInFlight.delete(inflightKey));
                } catch (_) { uiTriggerInFlight.delete(inflightKey); }
            }
        }
    };

    const resetDialogBridge = async () => {
        dialogActiveUntil.clear();
        uiTriggerInFlight.clear();
        if (!ctx.serverRunning()) return;
        if (!scroll.capabilities.has('scoreboard.write')) return;
        await ensureUiObjective(true).catch(() => {});
        for (const p of refreshOnline()) {
            try { await scroll.world.scoreboard.setScore(UI_OBJECTIVE, p, 0); } catch (_) {}
        }
    };

    let statsFlushAt = 0;
    const STATS_SAVE_MIN_INTERVAL_MS = 60000;

    // options.save === false 时只刷新已落盘的统计文件读取缓存，不触发服务端存档（后台 20s 轮询不再刷屏/频繁存盘）
    const flushStatsForQuests = async (options = {}) => {
        if (!ctx.serverRunning()) return;
        const wantSave = !(options && options.save === false);
        if (wantSave) {
            const now = Date.now();
            if (now - statsFlushAt >= STATS_SAVE_MIN_INTERVAL_MS) {
                statsFlushAt = now;
                try { await scroll.server.save(false); } catch (_) {}
            }
        }
        for (const p of refreshOnline()) {
            await refreshPlayerStatsFiles(p, { force: true }).catch(() => {});
        }
    };

    const isPlayerOnline = (player) => {
        try {
            if (!player) return false;
            const lower = String(player).toLowerCase();
            for (const p of onlineSet) if (String(p).toLowerCase() === lower) return true;
            return false;
        } catch (_) { return false; }
    };

    const getDailyQuestKeys = (dayKeyStr) => {
        const arr = DAILY_POOL_KEYS.slice();
        const rng = makeDailyRng(`player-growth-daily:${dayKeyStr}`);
        for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr.slice(0, Math.min(DAILY_QUEST_COUNT, arr.length));
    };

    const getDailyChallengeForDay = (dayKeyStr, excludeKeys = null) => {
        if (!DAILY_CHALLENGE_ENABLED) return null;
        const daily = excludeKeys || getDailyQuestKeys(dayKeyStr);
        let pool = DAILY_POOL_KEYS.filter(k => k !== 'sleep' && !daily.includes(k));
        if (!pool.length) pool = DAILY_POOL_KEYS.filter(k => k !== 'sleep');
        const rng = makeDailyRng(`player-growth-challenge:${dayKeyStr}`);
        const baseKey = pool[Math.floor(rng() * pool.length)];
        const base = QUESTS[baseKey];
        if (!base) return null;
        const target = baseKey === 'play'
            ? Math.max(60, Math.round(base.targetSeconds * DAILY_CHALLENGE_MULTIPLIER))
            : Math.max(2, Math.round(base.target * DAILY_CHALLENGE_MULTIPLIER));
        return {
            key: 'challenge',
            baseKey,
            label: `挑战·${base.label}`,
            target,
            targetSeconds: target,
            reward: DAILY_CHALLENGE_REWARD,
            unit: base.unit || '次'
        };
    };

    // 基线算法版本：
    // v1 在用统计文件建立击杀基线后，合成统计包含熔炼/村民交易产物；
    // v2 击杀基线改用实时（统计文件与记分板取最大）值，合成只统计工作台白名单。
    // 版本不一致时当天基线就地重算，避免旧基线把新口径的进度压成负数或凭空完成。
    const QUEST_BASE_VERSION = 2;

    const readExtraBaseline = (stats) => ({
        craft: stats ? Number(stats.crafted) || 0 : 0,
        pickup: stats ? Number(stats.pickedUp) || 0 : 0,
        trade: stats ? Number(stats.traded) || 0 : 0,
        fish: stats ? Number(stats.fishCaught) || 0 : 0,
        breed: stats ? Number(stats.animalsBred) || 0 : 0,
        sleep: stats ? Number(stats.slept) || 0 : 0
    });

    const ensureQuestToday = (player) => {
        const p = getShared(player);
        const today = dateKey();
        const serverRunning = typeof ctx.serverRunning === 'function' ? !!ctx.serverRunning() : true;
        const stats = readVanillaStats(player);
        const prof = getProfile(player);
        const currentDistance = Math.max(Number(prof.distanceMeters) || 0, stats ? Number(stats.distanceMeters) || 0 : 0);
        const currentExtra = readExtraBaseline(stats);
        if (p.quest_date === today) {
            const patch = {};
            if (Number(p.quest_base_ver) !== QUEST_BASE_VERSION) {
                const key = String(player || '').toLowerCase();
                const liveKnown = liveKillsKnown.has(key) || !serverRunning;
                if (liveKnown) {
                    // 只用统计口径（文件与实时击杀取最大）重建基线；档案 kills 可能被旧锚点高估
                    patch.quest_base_kills = stats ? (Number(stats.kills) || 0) : (Number(liveMobKills.get(key)) || 0);
                    if (lastKillScore.has(key)) patch.quest_base_kill_score = lastKillScore.get(key);
                    patch.quest_base_extra = currentExtra;
                    patch.quest_base_ver = QUEST_BASE_VERSION;
                    // 旧基线误判出来的“已完成”作废，今日任务按新口径重新计算（已发奖励不回收）
                    patch.quest_claimed = {};
                } else if (!Number.isFinite(Number(p.quest_base_kills))) {
                    // 实时击杀还没读到：先补齐缺失值，等 refreshPlayerKills 成功后再按新口径重建
                    patch.quest_base_kills = stats ? (Number(stats.kills) || 0) : 0;
                }
            } else if (p.quest_base_distance === undefined || p.quest_base_distance === null) {
                patch.quest_base_distance = currentDistance;
            }
            if (!patch.quest_base_extra) {
                if (!p.quest_base_extra || typeof p.quest_base_extra !== 'object' || Array.isArray(p.quest_base_extra)) {
                    patch.quest_base_extra = currentExtra;
                } else {
                    const filled = { ...p.quest_base_extra };
                    let changed = false;
                    for (const k of Object.keys(currentExtra)) {
                        if (!Number.isFinite(Number(filled[k]))) { filled[k] = currentExtra[k]; changed = true; }
                    }
                    if (changed) patch.quest_base_extra = filled;
                }
            }
            if (p.online_reward_date !== today) {
                patch.online_reward_date = today;
                patch.online_reward_seconds = 0;
                patch.online_reward_claimed_today = 0;
            }
            if (Object.keys(patch).length) {
                saveShared(player, patch);
                return { ...p, ...patch };
            }
            return p;
        }
        const patch = {
            quest_date: today,
            quest_base_mined: Math.max(Number(stats && stats.mined) || 0, Number(prof.mined) || 0),
            quest_base_kills: stats ? stats.kills : (Number(prof.kills) || 0),
            quest_base_distance: currentDistance,
            quest_base_extra: currentExtra,
            quest_play_today_seconds: 0,
            quest_claimed: {},
            quest_base_ver: liveKillsKnown.has(String(player || '').toLowerCase()) || !serverRunning ? QUEST_BASE_VERSION : 1,
            online_reward_date: today,
            online_reward_seconds: 0,
            online_reward_claimed_today: 0
        };
        if (lastKillScore.has(String(player || '').toLowerCase())) {
            patch.quest_base_kill_score = lastKillScore.get(String(player || '').toLowerCase());
        }
        saveShared(player, patch);
        return { ...p, ...patch };
    };

    const addPlaytimeToShared = (player, deltaSeconds) => {
        if (!player || !scroll.playerData || !deltaSeconds || deltaSeconds <= 0) return;
        const p = ensureQuestToday(player);
        const today = dateKey();
        let onlineSec = p.online_reward_date === today ? (Number(p.online_reward_seconds) || 0) : 0;
        let onlineClaimed = p.online_reward_date === today ? (Number(p.online_reward_claimed_today) || 0) : 0;
        onlineSec += deltaSeconds;
        let rewarded = 0;
        while (onlineSec >= ONLINE_REWARD_INTERVAL_SEC && onlineClaimed < ONLINE_REWARD_MAX) {
            let ok = false;
            try {
                if (scroll.capabilities.has('players.give')) {
                    scroll.players.give(player, CURRENCY_ITEM, ONLINE_REWARD_AMOUNT).catch(() => {});
                    ok = true;
                }
            } catch (_) { ok = false; }
            if (!ok) break;
            onlineSec = Math.max(0, onlineSec - ONLINE_REWARD_INTERVAL_SEC);
            rewarded += ONLINE_REWARD_AMOUNT;
            onlineClaimed++;
        }
        saveShared(player, {
            quest_play_today_seconds: (Number(p.quest_play_today_seconds) || 0) + deltaSeconds,
            online_reward_date: today,
            online_reward_seconds: onlineSec,
            online_reward_claimed_today: onlineClaimed,
            last_seen_at: Date.now()
        });
        if (rewarded > 0) {
            scroll.playerData.add(player, 'emeralds_earned', rewarded);
            reply(player, `§a[在线奖励] 已发放 §e${rewarded} 个${CURRENCY_LABEL}§a（今日 ${onlineClaimed}/${ONLINE_REWARD_MAX} 次）。`);
            checkAchievements(player, { notify: true }).catch(() => {});
        }
    };

    // 累计时长与任务在线时长
    const accumulatePlayerPlaytime = (player, now = Date.now()) => {
        if (!player) return;
        const last = sessionLastTick.get(player);
        if (!last) { sessionLastTick.set(player, now); return; }
        const deltaMs = Math.min(Math.max(0, now - last), 120 * 1000);
        sessionLastTick.set(player, now);
        if (deltaMs <= 0) return;
        const profile = getProfile(player);
        profile.playSeconds += deltaMs / 1000;
        profile.updatedAt = now;
        markDirty();
        checkMilestones(player, 'playtime');
        mirrorProfileToShared(player, profile);
        addPlaytimeToShared(player, deltaMs / 1000);
    };

    const accumulatePlaytime = (now = Date.now()) => {
        for (const p of refreshOnline()) accumulatePlayerPlaytime(p, now);
    };

    // 位置采样距离
    const MAX_STEP_METERS = 300;

    const lastPosition = new Map();

    const lastDimension = new Map();

    const handleEntityData = (player, value) => {
        if (!player || !value) return;
        if (value.startsWith('[')) {
            const nums = value.match(/-?\d+(?:\.\d+)?/g);
            if (!nums || nums.length < 3) return;
            const pos = nums.slice(0, 3).map(Number);
            if (!pos.every(Number.isFinite)) return;
            const prev = lastPosition.get(player);
            if (prev) {
                const dx = pos[0] - prev[0], dy = pos[1] - prev[1], dz = pos[2] - prev[2];
                const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
                if (dist > 0 && dist <= MAX_STEP_METERS) {
                    const profile = getProfile(player);
                    profile.distanceMeters += dist;
                    profile.updatedAt = Date.now();
                    markDirty();
                    checkMilestones(player, 'distance');
                    mirrorProfileToShared(player, profile);
                }
            }
            lastPosition.set(player, pos);
        } else {
            const dimMatch = value.match(/[a-zA-Z0-9_.-]+(?::[a-zA-Z0-9_./-]+)?/);
            if (!dimMatch) return;
            const dim = dimMatch[0].toLowerCase();
            const prevDim = lastDimension.get(player);
            if (prevDim && prevDim !== dim) lastPosition.delete(player);
            lastDimension.set(player, dim);
        }
    };

    const applyPlayerState = (player, st) => {
        if (!player || !st) return;
        if (st.dimension !== undefined && st.dimension !== null) {
            const dim = String(st.dimension).toLowerCase();
            const prevDim = lastDimension.get(player);
            if (prevDim && prevDim !== dim) lastPosition.delete(player);
            lastDimension.set(player, dim);
        }
        if (st.pos) {
            const pos = [Number(st.pos.x), Number(st.pos.y), Number(st.pos.z)];
            if (!pos.every(Number.isFinite)) return;
            const prev = lastPosition.get(player);
            if (prev) {
                const dx = pos[0] - prev[0], dy = pos[1] - prev[1], dz = pos[2] - prev[2];
                const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
                if (dist > 0 && dist <= MAX_STEP_METERS) {
                    const profile = getProfile(player);
                    profile.distanceMeters += dist;
                    profile.updatedAt = Date.now();
                    markDirty();
                    checkMilestones(player, 'distance');
                    mirrorProfileToShared(player, profile);
                }
            }
            lastPosition.set(player, pos);
        }
    };

    const queryPositions = async () => {
        if (!ctx.serverRunning()) return;
        if (!scroll.capabilities.has('players.position')) return;
        const players = await refreshOnlineAsync();
        for (const player of players) {
            try {
                const st = await scroll.players.get(player);
                if (st) applyPlayerState(player, st);
            } catch (_) {}
        }
    };

    // 将原版累计统计同步到共享玩家档案（供成就 / 称号判定使用）
    const syncCumulativeStatsToShared = (player, data) => {
        if (!player || !data || !scroll.playerData) return;
        try {
            const shared = getShared(player);
            const patch = {};
            const put = (key, value) => {
                const n = Math.max(0, Math.round(Number(value) || 0));
                if (n > (Number(shared[key]) || 0)) patch[key] = n;
            };
            put('crafted_total', data.crafted);
            put('pickedup_total', data.pickedUp);
            put('traded_total', data.traded);
            put('fish_total', data.fishCaught);
            put('bred_total', data.animalsBred);
            put('slept_total', data.slept);
            if (Object.keys(patch).length) saveShared(player, patch);
        } catch (_) {}
    };

    // 原版统计同步（里程碑与任务共用）
    const syncPlayerStats = (player, { silentFirst = true } = {}) => {
        if (!player) return null;
        const data = readVanillaStats(player);
        if (!data) return null;
        syncCumulativeStatsToShared(player, data);
        const profile = getProfile(player);
        if (!profile.statsSeeded && silentFirst) {
            profile.playSeconds = Math.max(profile.playSeconds, data.playSeconds || 0);
            profile.distanceMeters = Math.max(profile.distanceMeters, data.distanceMeters || 0);
            profile.mined = Math.max(profile.mined, data.mined || 0);
            profile.kills = Math.max(profile.kills, data.kills || 0);
            profile.deaths = Math.max(profile.deaths, data.deaths || 0);
            profile.statsSeeded = true;
            checkAllSilent(player);
            mirrorProfileToShared(player, profile);
            markDirty();
            return data;
        }
        profile.statsSeeded = true;
        let changed = false;
        if (data.mined > profile.mined) { profile.mined = data.mined; changed = true; checkMilestones(player, 'mined'); }
        const currentKills = Math.max(0, Number(data.kills) || 0);
        if (currentKills !== profile.kills) {
            if (currentKills > profile.kills) checkMilestones(player, 'kills');
            profile.kills = currentKills;
            changed = true;
        }
        if (data.deaths > profile.deaths) { profile.deaths = data.deaths; changed = true; checkMilestones(player, 'deaths'); }
        const statDistance = Math.max(0, Number(data.distanceMeters) || 0);
        if (statDistance > (Number(profile.distanceMeters) || 0)) {
            profile.distanceMeters = statDistance;
            changed = true;
            checkMilestones(player, 'distance');
        }
        if (changed) {
            profile.updatedAt = Date.now();
            mirrorProfileToShared(player, profile);
            markDirty();
        }
        return data;
    };

    // ---- 导出到共享上下文 ----
    Object.assign(ctx, { onlineSet, sessionLastTick, liveMobKills, liveKillsKnown, lastKillScore,
        refreshOnline, refreshOnlineAsync, getLevelName, getUserCacheMap, resolveStatsFile, readStatsFileRaw,
        refreshPlayerStatsFiles, readVanillaStats, KILL_OBJECTIVE, ensureKillObjective, pendingScoreQueries,
        liveKillQueryAt, saveKillAnchors,
        refreshPlayerKills, pollDialogTriggers, resetDialogBridge, flushStatsForQuests,
        isPlayerOnline, getDailyQuestKeys, getDailyChallengeForDay, QUEST_BASE_VERSION,
        readExtraBaseline, ensureQuestToday, addPlaytimeToShared, accumulatePlayerPlaytime,
        accumulatePlaytime, MAX_STEP_METERS, lastPosition, lastDimension, handleEntityData,
        queryPositions, syncPlayerStats });
};
