/**
 * 玩家成长中心 · 基础层（工具 / Dialog 基元 / 配置 / 档案 / 成就 / 通用键）
 * 由 index.js 按顺序装配；所有状态都在工厂函数内创建，支持多实例互不干扰。
 */
const path = require('path');

// 卷轴根目录（shop-catalog.json / craft-items.json 与 index.js 同级）
const SCROLL_ROOT = path.join(__dirname, '..');

module.exports = (ctx) => {
    // ---- 跨模块引用（ctx 由 index.js 注入） ----
    const { scroll } = ctx;

    const cfg = scroll.config || {};

    // 兼容层没有同步 isServerRunning：通过事件与 server.status() 维护本地布尔标记
    let serverRunningFlag = false;
    const serverRunning = () => serverRunningFlag;
    const setServerRunning = (v) => { serverRunningFlag = !!v; };

    const num = (v, fallback, min, max) => {
        const n = Number(v);
        if (!Number.isFinite(n)) return fallback;
        return Math.max(min, Math.min(max, Math.round(n)));
    };

    const instanceId = scroll.instanceId || 'default';

    // Bridge API v1 引擎已支持带称号/队伍前缀的聊天解析
    const ENGINE_TITLE_PREFIX_SAFE = true;

    // ==================== 通用工具 ====================
    const dateKey = (d = new Date()) => {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    };

    const yesterdayKey = () => {
        const d = new Date();
        d.setDate(d.getDate() - 1);
        return dateKey(d);
    };

    const fmtInt = (n) => String(Math.round(Number(n) || 0));

    const fmtDuration = (seconds) => {
        const s = Math.max(0, Number(seconds) || 0);
        if (s >= 3600) {
            const h = s / 3600;
            return `${h >= 100 ? Math.round(h) : h.toFixed(1).replace(/\.0$/, '')} 小时`;
        }
        return `${Math.max(1, Math.round(s / 60))} 分钟`;
    };

    const fmtDurationShort = (sec) => {
        const s = Math.max(0, Math.floor(sec));
        const m = Math.floor(s / 60);
        const r = s % 60;
        return r ? `${m} 分 ${r} 秒` : `${m} 分钟`;
    };

    const fmtDistance = (meters) => {
        const m = Math.max(0, Number(meters) || 0);
        if (m >= 1000) return `${(m / 1000).toFixed(m >= 10000 ? 0 : 1).replace(/\.0$/, '')} 公里`;
        return `${Math.round(m)} 米`;
    };

    const safeCall = (fn) => {
        try {
            const ret = fn();
            if (ret && typeof ret.catch === 'function') return ret.catch(() => {});
            return ret;
        } catch (_) { return undefined; }
    };

    const reply = (player, msg, replyFn) => {
        if (typeof replyFn === 'function') return replyFn(msg);
        return safeCall(() => scroll.messages.send(player, msg));
    };

    const replyLines = async (player, lines, replyFn) => {
        for (const line of lines) {
            if (line) await reply(player, line, replyFn);
        }
    };

    const makeBar = (cur, target, width = 10) => {
        const w = Math.max(4, Math.min(20, Number(width) || 10));
        const c = Math.max(0, Number(cur) || 0);
        const t = Math.max(1, Number(target) || 1);
        const ratio = Math.max(0, Math.min(1, c / t));
        const filled = Math.round(ratio * w);
        const color = ratio >= 1 ? '§a' : ratio >= 0.5 ? '§e' : '§c';
        const fillText = filled > 0 ? `${color}${'■'.repeat(filled)}` : '';
        return `${fillText}§8${'□'.repeat(Math.max(0, w - filled))} §7${Math.floor(ratio * 100)}%`;
    };

    const sendRichComponent = async (player, component, fallbackText, replyFn) => {
        if (scroll.messages && typeof scroll.messages.send === 'function') {
            try {
                const ret = scroll.messages.send(player, component);
                if (ret && typeof ret.then === 'function') await ret;
                return true;
            } catch (_) {}
        }
        await reply(player, fallbackText, replyFn);
        return false;
    };

    const richButton = (label, suggest, hover, color = 'aqua') => ({
        text: label,
        color,
        bold: true,
        clickEvent: { action: 'suggest_command', value: String(suggest || '') },
        hoverEvent: { action: 'show_text', value: String(hover || `点击填入: ${suggest || ''}`) }
    });

    const sendButtonRow = async (player, buttons, fallbackText, replyFn) => {
        const component = [];
        buttons.forEach((b, i) => {
            if (i > 0) component.push({ text: ' §8| ' });
            component.push(richButton(b.label, b.suggest, b.hover, b.color || 'aqua'));
        });
        return sendRichComponent(player, component, fallbackText, replyFn);
    };

    // ==================== 26.4+ 原生 Dialog 图形界面 ====================
    const UI_OBJECTIVE = 'pg_ui';

    const MC_VERSION = String((scroll.mc && scroll.mc.version) || '').trim();

    const DIALOG_SUPPORTED = scroll.mc && scroll.mc.version ? scroll.mc.atLeast('1.21.6') : true;

    let uiObjectiveReady = false;

    const ensureUiObjective = async (force = false) => {
        if (uiObjectiveReady && !force) return true;
        if (!scroll.capabilities.has('scoreboard.write')) return false;
        if (!ctx.serverRunning()) return false;
        try {
            await scroll.world.scoreboard.addObjective(UI_OBJECTIVE, 'trigger');
            uiObjectiveReady = true;
            return true;
        } catch (_) {
            uiObjectiveReady = false;
            return false;
        }
    };

    const dialogActiveUntil = new Map();

    const sendDialog = async (player, dialog) => {
        if (!player || !dialog) return false;
        if (!scroll.capabilities.has('ui.dialog') || !DIALOG_SUPPORTED) return false;
        const name = String(player).trim();
        if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) return false;
        try {
            if (!(await ensureUiObjective())) return false;
            await scroll.world.scoreboard.setScore(UI_OBJECTIVE, name, 0);
            if (typeof scroll.world.scoreboard.enableTrigger === 'function') {
                await scroll.world.scoreboard.enableTrigger(UI_OBJECTIVE, name);
            }
            const ok = await scroll.messages.dialog(name, dialog);
            if (ok !== false) {
                dialogActiveUntil.set(name.toLowerCase(), { name, until: Date.now() + 120 * 1000 });
                return true;
            }
            return false;
        } catch (_) {
            return false;
        }
    };

    const dlgButton = (label, suggest, tooltip, width = 300, color = 'aqua') => {
        const button = { label: color ? { text: String(label), color } : { text: String(label) }, width };
        if (tooltip) button.tooltip = { text: String(tooltip) };
        if (suggest) button.action = { type: 'suggest_command', command: String(suggest) };
        return button;
    };

    const dlgTrigger = (label, code, tooltip, width = 300, color = 'aqua') => {
        const button = dlgButton(label, null, tooltip, width, color);
        button.action = { type: 'run_command', command: `/trigger ${UI_OBJECTIVE} set ${Number(code)}` };
        return button;
    };

    const dlgExit = (label = '关闭') => ({ label: { text: label, color: 'gray' }, width: 100 });

    const makeDialog = ({ title, body, actions, columns = 1, exitLabel = '关闭' }) => {
        const bodyList = Array.isArray(body) ? body.filter(Boolean) : [{ type: 'minecraft:plain_message', contents: String(body || ''), width: 340 }];
        return {
            type: 'minecraft:multi_action',
            title: { text: String(title), color: 'gold', bold: true },
            body: bodyList.length ? bodyList : [{ type: 'minecraft:plain_message', contents: '§7暂无内容', width: 340 }],
            actions: (actions || []).length ? actions : [dlgButton('返回', null, null, 150, 'gray')],
            columns: Math.max(1, Math.min(4, Number(columns) || 1)),
            exit_action: dlgExit(exitLabel),
            can_close_with_escape: true,
            pause: false
        };
    };

    const brightenDialogText = (text) => String(text || '').replace(/§8/g, '§7');

    const plainLine = (text, width = 340) => ({ type: 'minecraft:plain_message', contents: brightenDialogText(text), width });

    const itemRow = (itemId, description, options = {}) => {
        const count = Math.max(1, Math.round(Number(options.count) || 1));
        const item = { id: String(itemId || 'minecraft:stone'), count };
        if (options.components) item.components = options.components;
        return {
            type: 'minecraft:item',
            item,
            description: { contents: brightenDialogText(description), width: Math.max(120, Math.min(340, Number(options.descWidth) || 310)) },
            show_decoration: options.showDecoration !== false,
            show_tooltip: options.showTooltip !== false,
            width: Math.max(16, Math.min(32, Number(options.iconSize) || 20)),
            height: Math.max(16, Math.min(32, Number(options.iconSize) || 20))
        };
    };

    const offerItemComponents = (offer) => {
        const ench = Array.isArray(offer && offer.enchants) ? offer.enchants : [];
        if (!ench.length) return null;
        const map = {};
        for (const e of ench) if (e && e.id) map[e.id] = Math.max(1, Number(e.level) || 1);
        if (!Object.keys(map).length) return null;
        const component = offer.gives && offer.gives.item === 'minecraft:enchanted_book'
            ? 'minecraft:stored_enchantments'
            : 'minecraft:enchantments';
        return { [component]: map };
    };

    const dlgActionObj = (code) => ({ type: 'run_command', command: `/trigger ${UI_OBJECTIVE} set ${Number(code)}` });

    const makeConfirmationDialog = ({ title, body, yesLabel, yesCode, yesTooltip, noLabel = '返回集市', noCode = 2, noTooltip }) => {
        const bodyList = Array.isArray(body) ? body.filter(Boolean) : [plainLine(body || '')];
        const yes = { label: { text: String(yesLabel || '确认'), color: 'green', bold: true }, width: 160 };
        if (yesTooltip) yes.tooltip = { text: String(yesTooltip) };
        if (yesCode) yes.action = dlgActionObj(yesCode);
        const no = { label: { text: String(noLabel || '取消'), color: 'gray' }, width: 160 };
        if (noTooltip) no.tooltip = { text: String(noTooltip) };
        if (noCode) no.action = dlgActionObj(noCode);
        return {
            type: 'minecraft:confirmation',
            title: { text: String(title || '确认'), color: 'gold', bold: true },
            body: bodyList.length ? bodyList : [plainLine('')],
            yes,
            no,
            can_close_with_escape: true,
            pause: false
        };
    };

    const offerEnchantTextLines = (offer) => (Array.isArray(offer && offer.enchants) ? offer.enchants : [])
        .map(e => `§d✦ §f${e.name} ${romanNum(e.level)} §7- ${e.desc || '无说明'}`);

    // ==================== 配置 ====================
    const CURRENCY_ITEM = (/^[a-z0-9_.:-]+$/i.test(String(cfg.currencyItem || '').trim()) ? String(cfg.currencyItem).trim() : 'minecraft:emerald');

    const CURRENCY_LABEL = String(cfg.currencyLabel || '绿宝石').trim() || '绿宝石';

    const SIGNIN_BASE = num(cfg.signinBaseReward, 1, 1, 5);

    const SIGNIN_STREAK_EVERY = num(cfg.signinStreakBonusEveryDays, 7, 0, 60);

    const SIGNIN_STREAK_BONUS = num(cfg.signinStreakBonusAmount, 2, 1, 10);

    const SIGNIN_MONTH_TARGET = num(cfg.signinMonthTargetDays, 20, 0, 31);

    const SIGNIN_MONTH_BONUS = num(cfg.signinMonthBonusAmount, 5, 1, 20);

    const SIGNIN_STREAK_GIFT_ENABLED = cfg.signinStreakGift !== false;

    const QUEST_CHEST_ENABLED = cfg.questChestEnabled !== false;

    const QUEST_DAILY_CHEST_NEED = num(cfg.questDailyChestNeed, 3, 1, 5);

    const QUEST_DAILY_CHEST_EMERALDS = num(cfg.questDailyChestEmeralds, 3, 1, 10);

    const QUEST_WEEKLY_CHEST_NEED = num(cfg.questWeeklyChestNeed, 3, 1, 4);

    const QUEST_WEEKLY_CHEST_EMERALDS = num(cfg.questWeeklyChestEmeralds, 5, 1, 15);

    const BOUNTY_ENABLED = cfg.bountyEnabled !== false;

    const BOUNTY_SLOTS = num(cfg.bountySlots, 2, 1, 3);

    const BOUNTY_DAILY_LIMIT = num(cfg.bountyDailyLimit, 2, 1, 5);

    const BOUNTY_POOL = [
        { id: 'rotten_flesh', name: '腐肉收购', item: 'minecraft:rotten_flesh', count: 32, reward: 3 },
        { id: 'bone', name: '骨头收购', item: 'minecraft:bone', count: 24, reward: 3 },
        { id: 'string', name: '蛛丝收购', item: 'minecraft:string', count: 24, reward: 3 },
        { id: 'gunpowder', name: '火药收购', item: 'minecraft:gunpowder', count: 16, reward: 4 },
        { id: 'spider_eye', name: '蛛眼收购', item: 'minecraft:spider_eye', count: 12, reward: 4 },
        { id: 'slime_ball', name: '黏液球收购', item: 'minecraft:slime_ball', count: 12, reward: 4 },
        { id: 'wheat', name: '小麦收购', item: 'minecraft:wheat', count: 32, reward: 3 },
        { id: 'leather', name: '皮革收购', item: 'minecraft:leather', count: 16, reward: 4 },
        { id: 'feather', name: '羽毛收购', item: 'minecraft:feather', count: 24, reward: 3 },
        { id: 'coal', name: '煤炭收购', item: 'minecraft:coal', count: 32, reward: 3 },
        { id: 'copper_ingot', name: '铜锭收购', item: 'minecraft:copper_ingot', count: 16, reward: 4 },
        { id: 'iron_ingot', name: '铁锭收购', item: 'minecraft:iron_ingot', count: 8, reward: 5 },
        { id: 'ender_pearl', name: '末影珍珠收购', item: 'minecraft:ender_pearl', count: 4, reward: 6 },
        { id: 'blaze_rod', name: '烈焰棒收购', item: 'minecraft:blaze_rod', count: 4, reward: 7 }
    ];

    const QUESTS = {
        mine: { label: '挖掘方块', target: num(cfg.questMineTarget, 60, 10, 500), reward: num(cfg.questMineReward, 1, 1, 10), unit: '个' },
        kill: { label: '击杀生物', target: num(cfg.questKillTarget, 15, 5, 200), reward: num(cfg.questKillReward, 1, 1, 10), unit: '只' },
        play: { label: '在线时长', targetSeconds: num(cfg.questPlayTargetMinutes, 30, 5, 240) * 60, reward: num(cfg.questPlayReward, 1, 1, 10), unit: '秒' },
        distance: { label: '移动距离', target: num(cfg.questDistanceTarget, 500, 50, 5000), reward: num(cfg.questDistanceReward, 1, 1, 10), unit: '米' },
        craft: { label: '工作台合成', target: num(cfg.questCraftTarget, 30, 5, 300), reward: num(cfg.questCraftReward, 1, 1, 10), unit: '件' },
        pickup: { label: '拾取物品', target: num(cfg.questPickupTarget, 50, 10, 500), reward: num(cfg.questPickupReward, 1, 1, 10), unit: '个' },
        trade: { label: '村民交易', target: num(cfg.questTradeTarget, 5, 1, 50), reward: num(cfg.questTradeReward, 1, 1, 10), unit: '次' },
        fish: { label: '钓鱼', target: num(cfg.questFishTarget, 5, 1, 50), reward: num(cfg.questFishReward, 1, 1, 10), unit: '条' },
        breed: { label: '繁殖动物', target: num(cfg.questBreedTarget, 3, 1, 20), reward: num(cfg.questBreedReward, 1, 1, 10), unit: '次' },
        sleep: { label: '安稳入睡', target: 1, reward: 1, unit: '次' }
    };

    const DAILY_POOL_KEYS = ['mine', 'kill', 'play', 'distance', 'craft', 'pickup', 'trade', 'fish', 'breed', 'sleep'];

    const DAILY_QUEST_COUNT = num(cfg.dailyQuestCount, 3, 1, 5);

    const DAILY_CHALLENGE_ENABLED = cfg.dailyChallengeEnabled !== false;

    const DAILY_CHALLENGE_MULTIPLIER = Math.max(2, Math.min(4, Number(cfg.dailyChallengeMultiplier) || 2));

    const DAILY_CHALLENGE_REWARD = num(cfg.dailyChallengeReward, 2, 1, 5);

    const AUTO_CLAIM = cfg.questAutoClaim !== false;

    const WEEK_QUESTS = {
        play: { label: '本周在线', targetSeconds: num(cfg.weekPlayTargetMinutes, 180, 30, 1200) * 60, reward: num(cfg.weekPlayReward, 2, 1, 10) },
        mine: { label: '本周挖掘', target: num(cfg.weekMineTarget, 400, 50, 5000), reward: num(cfg.weekMineReward, 1, 1, 10) },
        kill: { label: '本周击杀', target: num(cfg.weekKillTarget, 80, 10, 1000), reward: num(cfg.weekKillReward, 1, 1, 10) },
        distance: { label: '本周移动', target: num(cfg.weekDistanceTarget, 5000, 500, 50000), reward: num(cfg.weekDistanceReward, 1, 1, 10) }
    };

    const SEASON_QUESTS = {
        play: { label: '赛季在线', targetSeconds: num(cfg.seasonPlayTargetHours, 10, 1, 200) * 3600, reward: num(cfg.seasonPlayReward, 2, 1, 10) },
        mine: { label: '赛季挖掘', target: num(cfg.seasonMineTarget, 1500, 100, 50000), reward: num(cfg.seasonMineReward, 2, 1, 10) },
        kill: { label: '赛季击杀', target: num(cfg.seasonKillTarget, 300, 20, 10000), reward: num(cfg.seasonKillReward, 2, 1, 10) },
        distance: { label: '赛季移动', target: num(cfg.seasonDistanceTargetKm, 20, 1, 500) * 1000, reward: num(cfg.seasonDistanceReward, 2, 1, 10) }
    };

    const ONLINE_REWARD_INTERVAL_SEC = num(cfg.onlineRewardMinutes, 60, 10, 240) * 60;

    const ONLINE_REWARD_AMOUNT = num(cfg.onlineRewardAmount, 1, 1, 5);

    const ONLINE_REWARD_MAX = num(cfg.onlineRewardMaxPerDay, 2, 1, 10);

    const COMEBACK_ENABLED = cfg.enableComebackGift !== false;

    const COMEBACK_DAYS = num(cfg.comebackDays, 7, 1, 60);

    const COMEBACK_EMERALDS = num(cfg.comebackEmeralds, 2, 1, 10);

    const COMEBACK_BREAD = num(cfg.comebackBreadCount, 4, 0, 32);

    const ENABLE_PROFILE_LOOKUP = cfg.enableProfileLookup !== false;

    const LEADERBOARD_LIMIT = Math.max(3, Math.min(20, Number(cfg.leaderboardLimit) || 10));

    const ENABLE_PREFIX = cfg.enableTitlePrefix !== false && ENGINE_TITLE_PREFIX_SAFE;

    const NOTIFY_TITLE_UNLOCK = cfg.notifyTitleUnlock !== false;

    const TITLE_CHECK_MS = Math.max(15, Math.min(600, Number(cfg.titleCheckIntervalSeconds) || 60)) * 1000;

    // ==================== 每日村民集市配置 ====================
    let SHOP_CATALOG = { professions: {}, itemNames: {}, enchants: {}, trades: [] };

    try {
        const catalogPath = path.join(SCROLL_ROOT, 'shop-catalog.json');
        SHOP_CATALOG = require(catalogPath) || SHOP_CATALOG;
    } catch (err) {
        if (scroll.logger && typeof scroll.logger.warn === 'function') scroll.logger.warn(`村民集市目录加载失败: ${err.message}`);
    }

    const SHOP_ENABLED = cfg.shopEnabled !== false && Array.isArray(SHOP_CATALOG.trades) && SHOP_CATALOG.trades.length > 0;

    const SHOP_BUY_SLOTS = num(cfg.shopBuySlots, 4, 1, 5);

    const SHOP_SELL_SLOTS = num(cfg.shopSellSlots, 1, 0, 3);

    const SHOP_DAILY_BUY_LIMIT = num(cfg.shopDailyBuyLimit, 5, 1, 50);

    const SHOP_DAILY_SELL_LIMIT = num(cfg.shopDailySellLimit, 2, 1, 20);

    const SHOP_DAILY_SELL_EMERALD_CAP = num(cfg.shopDailySellEmeraldCap, 6, 1, 100);

    const SHOP_SELL_PER_TRADE = num(cfg.shopSellLimitPerTrade, 1, 1, 5);

    const BLIND_BOX_ENABLED = cfg.blindBoxEnabled !== false;

    const BLIND_BOX_DAILY_LIMIT = num(cfg.blindBoxDailyLimit, 1, 1, 5);

    const BLIND_BOXES = [
        {
            id: 'blind_box_normal', tier: 'normal', name: '普通盲盒', cost: 32,
            icon: 'minecraft:chest', color: 'gold',
            summary: '铁锭、金锭、红石、青金石、钻石、食物、附魔书等'
        },
        {
            id: 'blind_box_super', tier: 'super', name: '超级盲盒', cost: 64,
            icon: 'minecraft:ender_chest', color: 'light_purple',
            summary: '钻石、下界合金碎片、远古残骸、附魔装备、附魔金苹果、不死图腾等'
        }
    ];

    const BLIND_BOX_LOOT = {
        normal: [
            { weight: 20, item: 'minecraft:iron_ingot', count: 64 },
            { weight: 14, item: 'minecraft:gold_ingot', count: 32 },
            { weight: 12, item: 'minecraft:redstone', count: 48 },
            { weight: 10, item: 'minecraft:lapis_lazuli', count: 32 },
            { weight: 6, item: 'minecraft:diamond', count: 8 },
            { weight: 12, item: 'minecraft:cooked_beef', count: 32 },
            { weight: 8, item: 'minecraft:golden_apple', count: 8 },
            { weight: 8, item: 'minecraft:bread', count: 32 },
            { weight: 10, kind: 'random_book', tier: 'normal' }
        ],
        super: [
            { weight: 18, item: 'minecraft:diamond', count: 24 },
            { weight: 10, item: 'minecraft:netherite_scrap', count: 8 },
            { weight: 6, item: 'minecraft:ancient_debris', count: 4 },
            { weight: 14, kind: 'random_book', tier: 'super' },
            { weight: 12, kind: 'random_gear', tier: 'super' },
            { weight: 10, item: 'minecraft:golden_apple', count: 16 },
            { weight: 4, item: 'minecraft:enchanted_golden_apple', count: 2 },
            { weight: 6, item: 'minecraft:totem_of_undying', count: 1 },
            { weight: 3, item: 'minecraft:nether_star', count: 1 },
            { weight: 8, item: 'minecraft:diamond_block', count: 4 },
            { weight: 9, item: 'minecraft:gold_block', count: 16 }
        ]
    };

    const parseShopLevelWeights = (raw) => {
        const def = [38, 26, 18, 12, 6];
        const parts = String(raw || '').split(/[，,\s]+/).map(x => Number(String(x).trim())).filter(n => Number.isFinite(n) && n >= 0);
        if (parts.length !== 5 || parts.reduce((a, b) => a + b, 0) <= 0) return def;
        return parts;
    };

    const SHOP_LEVEL_WEIGHTS = parseShopLevelWeights(cfg.shopLevelWeights);

    const ACHIEVEMENTS = [
        // ---- 探索 ----
        { id: 'first_mine', name: '初次挖掘', desc: '累计挖掘 1 个方块', field: 'mined_blocks', need: 1, category: '探索' },
        { id: 'miner_500', name: '小试矿镐', desc: '累计挖掘 500 个方块', field: 'mined_blocks', need: 500, category: '探索' },
        { id: 'miner_2000', name: '熟练矿工', desc: '累计挖掘 2000 个方块', field: 'mined_blocks', need: 2000, category: '探索' },
        { id: 'miner_5000', name: '勤劳矿工', desc: '累计挖掘 5000 个方块', field: 'mined_blocks', need: 5000, category: '探索' },
        { id: 'miner_20000', name: '深层探索者', desc: '累计挖掘 20000 个方块', field: 'mined_blocks', need: 20000, category: '探索' },
        { id: 'first_kill', name: '初次击杀', desc: '累计击杀 1 只生物', field: 'mob_kills', need: 1, category: '探索' },
        { id: 'hunter_50', name: '初露锋芒', desc: '累计击杀 50 只生物', field: 'mob_kills', need: 50, category: '探索' },
        { id: 'hunter_300', name: '狩猎好手', desc: '累计击杀 300 只生物', field: 'mob_kills', need: 300, category: '探索' },
        { id: 'hunter_1000', name: '怪物克星', desc: '累计击杀 1000 只生物', field: 'mob_kills', need: 1000, category: '探索' },
        { id: 'hunter_5000', name: '怪物猎人', desc: '累计击杀 5000 只生物', field: 'mob_kills', need: 5000, category: '探索' },
        { id: 'hunter_10000', name: '怪物噩梦', desc: '累计击杀 10000 只生物', field: 'mob_kills', need: 10000, category: '探索' },
        { id: 'first_death', name: '初次阵亡', desc: '经历第一次阵亡', field: 'deaths', need: 1, category: '探索' },
        { id: 'deaths_10', name: '屡败屡战', desc: '累计阵亡 10 次', field: 'deaths', need: 10, category: '探索' },
        { id: 'deaths_50', name: '越战越勇', desc: '累计阵亡 50 次', field: 'deaths', need: 50, category: '探索' },
        { id: 'deaths_100', name: '百折不挠', desc: '累计阵亡 100 次', field: 'deaths', need: 100, category: '探索' },
        { id: 'walk_1km', name: '千里之行', desc: '累计移动 1 公里', field: 'distance_meters', need: 1000, category: '探索' },
        { id: 'walk_10km', name: '徒步旅行者', desc: '累计移动 10 公里', field: 'distance_meters', need: 10000, category: '探索' },
        { id: 'walk_100km', name: '环游世界', desc: '累计移动 100 公里', field: 'distance_meters', need: 100000, category: '探索' },
        { id: 'walk_500km', name: '远征者', desc: '累计移动 500 公里', field: 'distance_meters', need: 500000, category: '探索' },
        { id: 'play_1h', name: '初来乍到', desc: '累计在线 1 小时', field: 'playtime_seconds', need: 3600, category: '探索' },
        { id: 'play_10h', name: '久经沙场', desc: '累计在线 10 小时', field: 'playtime_seconds', need: 36000, category: '探索' },
        { id: 'veteran_50h', name: '资深冒险家', desc: '累计在线 50 小时', field: 'playtime_seconds', need: 180000, category: '探索' },
        { id: 'play_100h', name: '世界居民', desc: '累计在线 100 小时', field: 'playtime_seconds', need: 360000, category: '探索' },
        { id: 'play_500h', name: '传奇旅人', desc: '累计在线 500 小时', field: 'playtime_seconds', need: 1800000, category: '探索' },
        // ---- 财富 ----
        { id: 'first_emerald', name: '第一桶金', desc: '累计获得 1 个绿宝石', field: 'emeralds_earned', need: 1, category: '财富' },
        { id: 'emerald_10', name: '小有收获', desc: '累计获得 10 个绿宝石', field: 'emeralds_earned', need: 10, category: '财富' },
        { id: 'savings_64', name: '小有积蓄', desc: '累计获得 64 个绿宝石', field: 'emeralds_earned', need: 64, category: '财富' },
        { id: 'emerald_200', name: '腰缠万贯', desc: '累计获得 200 个绿宝石', field: 'emeralds_earned', need: 200, category: '财富' },
        { id: 'emerald_500', name: '富甲一方', desc: '累计获得 500 个绿宝石', field: 'emeralds_earned', need: 500, category: '财富' },
        { id: 'emerald_1000', name: '绿宝石大亨', desc: '累计获得 1000 个绿宝石', field: 'emeralds_earned', need: 1000, category: '财富' },
        // ---- 任务与签到 ----
        { id: 'signin_1', name: '初次签到', desc: '累计签到 1 天', field: 'signin_total', need: 1, category: '任务与签到' },
        { id: 'signin_7', name: '坚持不懈', desc: '连续签到 7 天', field: 'signin_streak', need: 7, category: '任务与签到' },
        { id: 'signin_30', name: '月度全勤', desc: '连续签到 30 天', field: 'signin_streak', need: 30, category: '任务与签到' },
        { id: 'signin_60', name: '签到六十天', desc: '累计签到 60 天', field: 'signin_total', need: 60, category: '任务与签到' },
        { id: 'quests_1', name: '初试任务', desc: '累计完成 1 个任务', field: 'quests_completed_total', need: 1, category: '任务与签到' },
        { id: 'quests_10', name: '任务达人', desc: '累计完成 10 个任务', field: 'quests_completed_total', need: 10, category: '任务与签到' },
        { id: 'quests_50', name: '任务专家', desc: '累计完成 50 个任务', field: 'quests_completed_total', need: 50, category: '任务与签到' },
        { id: 'quests_200', name: '任务大师', desc: '累计完成 200 个任务', field: 'quests_completed_total', need: 200, category: '任务与签到' },
        // ---- 生活技能 ----
        { id: 'craft_10', name: '手工入门', desc: '工作台合成 10 件物品', field: 'crafted_total', need: 10, category: '生活技能' },
        { id: 'craft_100', name: '工艺熟练', desc: '工作台合成 100 件物品', field: 'crafted_total', need: 100, category: '生活技能' },
        { id: 'craft_500', name: '工匠大师', desc: '工作台合成 500 件物品', field: 'crafted_total', need: 500, category: '生活技能' },
        { id: 'pickup_100', name: '拾荒者', desc: '累计拾取 100 件物品', field: 'pickedup_total', need: 100, category: '生活技能' },
        { id: 'pickup_1000', name: '资源收集者', desc: '累计拾取 1000 件物品', field: 'pickedup_total', need: 1000, category: '生活技能' },
        { id: 'trade_10', name: '初次交易', desc: '与村民交易 10 次', field: 'traded_total', need: 10, category: '生活技能' },
        { id: 'trade_100', name: '商贾之路', desc: '与村民交易 100 次', field: 'traded_total', need: 100, category: '生活技能' },
        { id: 'fish_10', name: '垂钓新手', desc: '累计钓鱼 10 条', field: 'fish_total', need: 10, category: '生活技能' },
        { id: 'fish_100', name: '垂钓大师', desc: '累计钓鱼 100 条', field: 'fish_total', need: 100, category: '生活技能' },
        { id: 'breed_10', name: '牧场主', desc: '累计繁殖动物 10 次', field: 'bred_total', need: 10, category: '生活技能' },
        { id: 'sleep_7', name: '安稳睡者', desc: '累计睡觉 7 次', field: 'slept_total', need: 7, category: '生活技能' },
        // ---- 集市活动 ----
        { id: 'shop_buy_1', name: '集市初体验', desc: '在集市购买 1 次商品', field: 'shop_buy_total_alltime', need: 1, category: '集市活动' },
        { id: 'shop_buy_10', name: '集市常客', desc: '在集市购买 10 次商品', field: 'shop_buy_total_alltime', need: 10, category: '集市活动' },
        { id: 'shop_buy_50', name: '集市大客户', desc: '在集市购买 50 次商品', field: 'shop_buy_total_alltime', need: 50, category: '集市活动' },
        { id: 'bounty_1', name: '初次委托', desc: '完成 1 次每日委托', field: 'bounty_total_alltime', need: 1, category: '集市活动' },
        { id: 'bounty_10', name: '委托达人', desc: '完成 10 次每日委托', field: 'bounty_total_alltime', need: 10, category: '集市活动' },
        { id: 'blindbox_1', name: '开箱新手', desc: '开启 1 个盲盒', field: 'blindbox_total_alltime', need: 1, category: '集市活动' },
        { id: 'blindbox_10', name: '盲盒收藏家', desc: '开启 10 个盲盒', field: 'blindbox_total_alltime', need: 10, category: '集市活动' },
        { id: 'chest_1', name: '第一个宝箱', desc: '开启 1 个任务宝箱', field: 'chest_total_alltime', need: 1, category: '集市活动' },
        { id: 'chest_10', name: '宝箱猎人', desc: '开启 10 个任务宝箱', field: 'chest_total_alltime', need: 10, category: '集市活动' },
        { id: 'comeback_1', name: '久别重逢', desc: '触发一次回归礼包', field: 'comebacks_total', need: 1, category: '集市活动' },
        // ---- 成就收集 ----
        { id: 'achievements_10', name: '成就收集者', desc: '解锁 10 个成就', field: 'achievements_count', need: 10, category: '成就收集' },
        { id: 'achievements_20', name: '徽章收藏家', desc: '解锁 20 个成就', field: 'achievements_count', need: 20, category: '成就收集' },
        { id: 'achievements_30', name: '成就达人', desc: '解锁 30 个成就', field: 'achievements_count', need: 30, category: '成就收集' },
        { id: 'achievements_40', name: '成就宗师', desc: '解锁 40 个成就', field: 'achievements_count', need: 40, category: '成就收集' }
    ];

    const DEFAULT_MILESTONES = {
        playtime: [1, 3, 5, 10, 20, 50, 100, 200, 500],
        distance: [1, 3, 5, 10, 25, 50, 100, 250, 500, 1000],
        mined: [100, 500, 2000, 5000, 10000, 25000, 50000, 100000],
        kills: [50, 200, 500, 1000, 5000, 10000],
        deaths: [10, 25, 50, 100, 250]
    };

    const parseMilestones = (raw, fallback) => {
        if (raw === undefined || raw === null || !String(raw).trim()) return fallback.slice();
        const nums = String(raw).split(/[\s,，;；]+/).map(Number).filter(n => Number.isFinite(n) && n > 0);
        const uniq = Array.from(new Set(nums)).sort((a, b) => a - b);
        return uniq.length ? uniq : fallback.slice();
    };

    const DISPLAY_MILESTONES = {
        playtime: parseMilestones(cfg.playtimeMilestones, DEFAULT_MILESTONES.playtime),
        distance: parseMilestones(cfg.distanceMilestones, DEFAULT_MILESTONES.distance),
        mined: parseMilestones(cfg.miningMilestones, DEFAULT_MILESTONES.mined),
        kills: parseMilestones(cfg.killMilestones, DEFAULT_MILESTONES.kills),
        deaths: parseMilestones(cfg.deathMilestones, DEFAULT_MILESTONES.deaths)
    };

    const MILESTONES = {
        playtime: DISPLAY_MILESTONES.playtime.map(h => Math.round(h * 3600)),
        distance: DISPLAY_MILESTONES.distance.map(km => Math.round(km * 1000)),
        mined: DISPLAY_MILESTONES.mined,
        kills: DISPLAY_MILESTONES.kills,
        deaths: DISPLAY_MILESTONES.deaths
    };

    const fmtMilestone = (metric, value) => {
        if (metric === 'playtime') return `${value} 小时`;
        if (metric === 'distance') return `${value} 公里`;
        if (metric === 'mined') return `${value} 个方块`;
        if (metric === 'kills') return `${value} 只生物`;
        if (metric === 'deaths') return `${value} 次阵亡`;
        return String(value);
    };

    const milestoneMessage = (player, metric, displayValue) => {
        switch (metric) {
            case 'playtime': return `§6[冒险里程碑] §e玩家 §b${player} §e累计在线时长达到 §a${displayValue}§e！继续探索这片世界吧！`;
            case 'distance': return `§6[冒险里程碑] §e玩家 §b${player} §e累计移动距离达到 §a${displayValue}§e！脚步不停，风景无限！`;
            case 'mined': return `§6[冒险里程碑] §e玩家 §b${player} §e累计挖掘方块达到 §a${displayValue}§e！勤劳的双手正在改变世界！`;
            case 'kills': return `§6[冒险里程碑] §e玩家 §b${player} §e累计击杀生物达到 §a${displayValue}§e！这片大陆的怪物开始记住你了！`;
            case 'deaths': return `§6[冒险里程碑] §e玩家 §b${player} §e历经 §a${displayValue}§e仍未放弃冒险！愿下一次旅途更加顺利！`;
            default: return `§6[冒险里程碑] §e玩家 §b${player} §e达成里程碑：§a${displayValue}§e！`;
        }
    };

    // ==================== 累计档案 / 里程碑 ====================
    let profiles = scroll.storage.get('profiles', {});

    if (!profiles || typeof profiles !== 'object' || Array.isArray(profiles)) profiles = {};


    const getProfile = (player) => {
        if (!profiles[player]) {
            profiles[player] = {
                playSeconds: 0, distanceMeters: 0, mined: 0, kills: 0, deaths: 0, sessions: 0,
                achieved: {}, statsSeeded: false, updatedAt: Date.now()
            };
        }
        const p = profiles[player];
        p.achieved = p.achieved || {};
        for (const k of ['playSeconds', 'distanceMeters', 'mined', 'kills', 'deaths', 'sessions']) {
            if (!Number.isFinite(p[k])) p[k] = 0;
        }
        return p;
    };

    let dirty = false;

    const saveProfiles = (force = false) => {
        if (!force && !dirty) return;
        scroll.storage.set('profiles', profiles);
        dirty = false;
    };

    const mirrorProfileToShared = (player, profile) => {
        try {
            if (!profile || !scroll.playerData || typeof scroll.playerData.set !== 'function') return;
            scroll.playerData.set(player, {
                playtime_seconds: Math.round(Number(profile.playSeconds) || 0),
                distance_meters: Math.round(Number(profile.distanceMeters) || 0),
                mined_blocks: Math.round(Number(profile.mined) || 0),
                mob_kills: Math.round(Number(profile.kills) || 0),
                deaths: Math.round(Number(profile.deaths) || 0)
            });
        } catch (_) {}
    };

    const metricValue = (profile, metric) => {
        switch (metric) {
            case 'playtime': return profile.playSeconds;
            case 'distance': return profile.distanceMeters;
            case 'mined': return profile.mined;
            case 'kills': return profile.kills;
            case 'deaths': return profile.deaths;
            default: return 0;
        }
    };

    const announceMilestone = (player, metric, displayValue) => {
        safeCall(() => scroll.messages.send('@a', milestoneMessage(player, metric, displayValue)));
        if (cfg.milestoneSound !== false) {
            safeCall(() => scroll.messages.sound('@a', 'entity.player.levelup'));
        }
        if (cfg.milestoneBroadcastTitle !== false) {
            safeCall(() => scroll.messages.title('@a', {
                title: '冒险里程碑',
                subtitle: `${player} 达成 ${displayValue}`,
                color: 'gold', fadeIn: 10, stay: 55, fadeOut: 15
            }));
        }
    };

    const checkMilestones = (player, metric, { silent = false } = {}) => {
        const profile = getProfile(player);
        const thresholds = MILESTONES[metric] || [];
        const displays = DISPLAY_MILESTONES[metric] || [];
        const value = metricValue(profile, metric);
        let reached = false;
        for (let i = 0; i < thresholds.length; i++) {
            const threshold = thresholds[i];
            const key = `${metric}:${threshold}`;
            if (value >= threshold && !profile.achieved[key]) {
                profile.achieved[key] = true;
                reached = true;
                if (!silent) announceMilestone(player, metric, fmtMilestone(metric, displays[i] ?? threshold));
            }
        }
        if (reached) dirty = true;
    };

    const checkAllSilent = (player) => { for (const m of Object.keys(MILESTONES)) checkMilestones(player, m, { silent: true }); };

    // 每日任务档案（共享 playerData 内字段 quest_*）
    const getShared = (player) => (scroll.playerData ? (scroll.playerData.get(player) || {}) : {});

    const saveShared = (player, patch) => { if (scroll.playerData) scroll.playerData.set(player, patch); };

    const weekKey = (d = new Date()) => {
        const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
        const day = (copy.getDay() + 6) % 7; // 周一为一周开始
        copy.setDate(copy.getDate() - day);
        return dateKey(copy);
    };

    const seasonKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

    const makeDailyRng = (seedStr) => {
        let h = 2166136261;
        for (let i = 0; i < seedStr.length; i++) {
            h ^= seedStr.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        let a = h >>> 0;
        return () => {
            a = (a + 0x6D2B79F5) >>> 0;
            let t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    };

    const romanNum = (n) => {
        const num = Math.max(1, Math.min(20, Math.round(Number(n) || 1)));
        const table = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
        let left = num, out = '';
        for (const [v, sym] of table) while (left >= v) { out += sym; left -= v; }
        return out;
    };

    // ==================== 奖励 / 成就 / 周期 ====================
    const awardCurrency = async (player, amount) => {
        const n = Math.max(0, Math.round(Number(amount) || 0));
        if (!player || n <= 0) return false;
        let ok = false;
        try { ok = await scroll.players.give(player, CURRENCY_ITEM, n); } catch (_) { ok = false; }
        if (ok !== false && scroll.playerData) {
            scroll.playerData.add(player, 'emeralds_earned', n);
        }
        return ok !== false;
    };

    const achievementProgress = (a, shared, ownedSet) => {
        const owned = ownedSet || new Set(Array.isArray(shared && shared.achievements) ? shared.achievements : []);
        if (a.field === 'achievements_count') return owned.size;
        if (a.field === 'signin_streak') return Number(shared && shared.signin_streak) || 0;
        if (a.field === 'quests_completed_total') return Number(shared && shared.quests_completed_total) || 0;
        return statNum(shared, a.field);
    };

    // 通知/奖励幂等账本：独立存放在卷轴 storage 中，即使共享档案在重启后出现异常回滚，
    // 也不会重复提示“获得成就/称号/任务奖励”。（与 profiles.json 相互校验、可自动恢复）
    const NOTIFY_LEDGER_KEY = 'notify_ledger_v1';
    let notifyLedger = {};
    try {
        const raw = scroll.storage.get(NOTIFY_LEDGER_KEY, {});
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) notifyLedger = raw;
    } catch (_) { notifyLedger = {}; }
    const saveNotifyLedger = () => { try { scroll.storage.set(NOTIFY_LEDGER_KEY, notifyLedger); } catch (_) {} };
    const getLedgerEntry = (player) => {
        const key = String(player || '').toLowerCase();
        let e = notifyLedger[key];
        if (!e || typeof e !== 'object') e = {};
        if (!Array.isArray(e.achievements)) e.achievements = [];
        if (!Array.isArray(e.titles)) e.titles = [];
        for (const kind of ['week', 'season', 'daily']) {
            const slot = e[kind];
            if (!slot || typeof slot !== 'object') { e[kind] = { key: '', claimed: {} }; }
            else {
                if (typeof slot.key !== 'string') slot.key = '';
                if (!slot.claimed || typeof slot.claimed !== 'object' || Array.isArray(slot.claimed)) slot.claimed = {};
            }
        }
        notifyLedger[key] = e;
        return e;
    };
    const ledgerListAdd = (player, kind, ids) => {
        if (!ids || !ids.length) return false;
        const e = getLedgerEntry(player);
        let changed = false;
        for (const id of ids) {
            if (id && !e[kind].includes(id)) { e[kind].push(id); changed = true; }
        }
        if (changed) saveNotifyLedger();
        return changed;
    };
    const ledgerClaimedMap = (player, kind, periodKey) => {
        const e = getLedgerEntry(player);
        const slot = e[kind];
        if (slot && slot.key === periodKey && slot.claimed) return { ...slot.claimed };
        return {};
    };
    const ledgerSaveClaimed = (player, kind, periodKey, claimed) => {
        const e = getLedgerEntry(player);
        e[kind] = { key: String(periodKey || ''), claimed: { ...(claimed || {}) } };
        saveNotifyLedger();
    };

    const checkAchievements = async (player, { notify = true, replyFn = null } = {}) => {
        if (!player || !scroll.playerData) return [];
        const shared = getShared(player);
        const ledgerEntry = getLedgerEntry(player);
        const sharedOwned = new Set(Array.isArray(shared.achievements) ? shared.achievements : []);
        let ledgerSeeded = false;
        for (const id of sharedOwned) {
            if (!ledgerEntry.achievements.includes(id)) { ledgerEntry.achievements.push(id); ledgerSeeded = true; }
        }
        if (ledgerSeeded) saveNotifyLedger();
        const owned = new Set([...sharedOwned, ...ledgerEntry.achievements]);
        const newly = [];
        for (const a of ACHIEVEMENTS) {
            if (owned.has(a.id)) continue;
            const cur = achievementProgress(a, shared, owned);
            if (cur >= a.need) { owned.add(a.id); newly.push(a); }
        }
        const merged = Array.from(owned);
        const sharedMissing = merged.some(id => !sharedOwned.has(id));
        if (newly.length || sharedMissing) {
            saveShared(player, { achievements: merged });
        }
        if (newly.length) {
            ledgerListAdd(player, 'achievements', newly.map(a => a.id));
            if (notify) {
                for (const a of newly) {
                    await reply(player, `§a[成就] 解锁成就：§b${a.name} §7（${a.desc}）`, replyFn);
                }
            }
        }
        return newly;
    };

    const teamName = (t) => `pt_${t.id}`;

    const statNum = (profile, field) => Number.isFinite(Number(profile?.[field])) ? Number(profile[field]) : 0;

    const formatTitleStat = (field, value) => {
        const n = Number(value) || 0;
        if (field === 'playtime_seconds') return fmtDuration(n);
        if (field === 'distance_meters') return fmtDistance(n);
        if (field === 'mined_blocks') return `${Math.round(n)} 个方块`;
        if (field === 'mob_kills') return `${Math.round(n)} 只生物`;
        if (field === 'deaths') return `${Math.round(n)} 次`;
        if (field === 'emeralds_earned') return `${Math.round(n)} 个${CURRENCY_LABEL}`;
        if (field === 'signin_streak' || field === 'signin_total') return `${Math.round(n)} 天`;
        if (field === 'quests_completed_total') return `${Math.round(n)} 个任务`;
        if (field === 'crafted_total') return `${Math.round(n)} 件`;
        if (field === 'pickedup_total') return `${Math.round(n)} 件`;
        if (field === 'traded_total') return `${Math.round(n)} 次`;
        if (field === 'fish_total') return `${Math.round(n)} 条`;
        if (field === 'bred_total') return `${Math.round(n)} 只`;
        if (field === 'slept_total') return `${Math.round(n)} 次`;
        if (field === 'shop_buy_total_alltime' || field === 'shop_sell_total_alltime') return `${Math.round(n)} 次`;
        if (field === 'bounty_total_alltime') return `${Math.round(n)} 次`;
        if (field === 'blindbox_total_alltime') return `${Math.round(n)} 个`;
        if (field === 'chest_total_alltime') return `${Math.round(n)} 个`;
        if (field === 'achievements_count') return `${Math.round(n)} 个`;
        if (field === 'comebacks_total') return `${Math.round(n)} 次`;
        return fmtInt(n);
    };

    const findProfileEntry = (name) => {
        const raw = String(name || '').trim();
        if (!raw) return { name: raw, profile: null };
        if (profiles[raw]) return { name: raw, profile: profiles[raw] };
        const lower = raw.toLowerCase();
        for (const k of Object.keys(profiles)) {
            if (k.toLowerCase() === lower) return { name: k, profile: profiles[k] };
        }
        return { name: raw, profile: null };
    };

    // 跨模块共享的可变标记（lib/stats 等模块通过 ctx.markDirty() 触发保存）
    const markDirty = () => { dirty = true; };

    // ---- 导出到共享上下文 ----
    Object.assign(ctx, { cfg, num, instanceId, ENGINE_TITLE_PREFIX_SAFE, dateKey,
        yesterdayKey, fmtInt, fmtDuration, fmtDurationShort, fmtDistance, safeCall, reply,
        replyLines, makeBar, sendRichComponent, richButton, sendButtonRow, UI_OBJECTIVE, MC_VERSION,
        DIALOG_SUPPORTED, ensureUiObjective, dialogActiveUntil, sendDialog, dlgButton, dlgTrigger,
        dlgExit, makeDialog, brightenDialogText, plainLine, itemRow, offerItemComponents,
        dlgActionObj, makeConfirmationDialog, offerEnchantTextLines, CURRENCY_ITEM, CURRENCY_LABEL,
        SIGNIN_BASE, SIGNIN_STREAK_EVERY, SIGNIN_STREAK_BONUS, SIGNIN_MONTH_TARGET,
        SIGNIN_MONTH_BONUS, SIGNIN_STREAK_GIFT_ENABLED, QUEST_CHEST_ENABLED, QUEST_DAILY_CHEST_NEED,
        QUEST_DAILY_CHEST_EMERALDS, QUEST_WEEKLY_CHEST_NEED, QUEST_WEEKLY_CHEST_EMERALDS,
        BOUNTY_ENABLED, BOUNTY_SLOTS, BOUNTY_DAILY_LIMIT, BOUNTY_POOL, QUESTS, DAILY_POOL_KEYS,
        DAILY_QUEST_COUNT, DAILY_CHALLENGE_ENABLED, DAILY_CHALLENGE_MULTIPLIER,
        DAILY_CHALLENGE_REWARD, AUTO_CLAIM, WEEK_QUESTS, SEASON_QUESTS, ONLINE_REWARD_INTERVAL_SEC,
        ONLINE_REWARD_AMOUNT, ONLINE_REWARD_MAX, COMEBACK_ENABLED, COMEBACK_DAYS, COMEBACK_EMERALDS,
        COMEBACK_BREAD, ENABLE_PROFILE_LOOKUP, LEADERBOARD_LIMIT, ENABLE_PREFIX, NOTIFY_TITLE_UNLOCK,
        TITLE_CHECK_MS, SHOP_ENABLED, SHOP_BUY_SLOTS, SHOP_SELL_SLOTS, SHOP_DAILY_BUY_LIMIT,
        SHOP_DAILY_SELL_LIMIT, SHOP_DAILY_SELL_EMERALD_CAP, SHOP_SELL_PER_TRADE, BLIND_BOX_ENABLED,
        BLIND_BOX_DAILY_LIMIT, BLIND_BOXES, BLIND_BOX_LOOT, parseShopLevelWeights,
        SHOP_LEVEL_WEIGHTS, ACHIEVEMENTS, DEFAULT_MILESTONES, parseMilestones, DISPLAY_MILESTONES,
        MILESTONES, fmtMilestone, milestoneMessage, getProfile, saveProfiles, mirrorProfileToShared,
        metricValue, announceMilestone, checkMilestones, checkAllSilent, getShared, saveShared,
        weekKey, seasonKey, makeDailyRng, romanNum, awardCurrency, checkAchievements, achievementProgress, teamName,
        getLedgerEntry, ledgerListAdd, ledgerClaimedMap, ledgerSaveClaimed, saveNotifyLedger,
        statNum, formatTitleStat, findProfileEntry, SHOP_CATALOG, markDirty, serverRunning, setServerRunning });
};
