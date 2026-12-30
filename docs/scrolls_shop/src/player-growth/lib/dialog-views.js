/**
 * 玩家成长中心 · Dialog 图形界面与按钮动作
 * 由 index.js 按顺序装配；所有状态都在工厂函数内创建，支持多实例互不干扰。
 */

module.exports = (ctx) => {
    // ---- 跨模块引用（ctx 由 index.js 注入） ----
    const ACHIEVEMENTS = ctx.ACHIEVEMENTS;
    const ACHIEVEMENT_CATEGORY_ORDER = ctx.ACHIEVEMENT_CATEGORY_ORDER;
    const AUTO_CLAIM = ctx.AUTO_CLAIM;
    const BLIND_BOXES = ctx.BLIND_BOXES;
    const BLIND_BOX_DAILY_LIMIT = ctx.BLIND_BOX_DAILY_LIMIT;
    const BLIND_BOX_ENABLED = ctx.BLIND_BOX_ENABLED;
    const BOUNTY_DAILY_LIMIT = ctx.BOUNTY_DAILY_LIMIT;
    const BOUNTY_ENABLED = ctx.BOUNTY_ENABLED;
    const CURRENCY_LABEL = ctx.CURRENCY_LABEL;
    const CUSTOM_COLORS = ctx.CUSTOM_COLORS || [];
    const CUSTOM_TITLE_ENABLED = ctx.CUSTOM_TITLE_ENABLED !== false;
    const DIALOG_SUPPORTED = ctx.DIALOG_SUPPORTED;
    const commitCustomTitle = ctx.commitCustomTitle;
    const customTitleFromProfile = ctx.customTitleFromProfile;
    const handleCustomTitle = ctx.handleCustomTitle;
    const LEADER_DIALOG_KEYS = ctx.LEADER_DIALOG_KEYS;
    const ONLINE_REWARD_MAX = ctx.ONLINE_REWARD_MAX;
    const QUESTS = ctx.QUESTS;
    const QUEST_CHEST_ENABLED = ctx.QUEST_CHEST_ENABLED;
    const SEASON_QUESTS = ctx.SEASON_QUESTS;
    const SHOP_DAILY_BUY_LIMIT = ctx.SHOP_DAILY_BUY_LIMIT;
    const SHOP_DAILY_SELL_EMERALD_CAP = ctx.SHOP_DAILY_SELL_EMERALD_CAP;
    const SHOP_DAILY_SELL_LIMIT = ctx.SHOP_DAILY_SELL_LIMIT;
    const SHOP_ENABLED = ctx.SHOP_ENABLED;
    const TITLES = ctx.TITLES;
    const UI_OBJECTIVE = ctx.UI_OBJECTIVE;
    const WEEK_QUESTS = ctx.WEEK_QUESTS;
    const applyTitle = ctx.applyTitle;
    const checkAchievements = ctx.checkAchievements;
    const claimQuestChests = ctx.claimQuestChests;
    const claimQuests = ctx.claimQuests;
    const claimSignin = ctx.claimSignin;
    const dateKey = ctx.dateKey;
    const dialogActiveUntil = ctx.dialogActiveUntil;
    const dlgTrigger = ctx.dlgTrigger;
    const ensureBountyDay = ctx.ensureBountyDay;
    const ensureShopDay = ctx.ensureShopDay;
    const flushStatsForQuests = ctx.flushStatsForQuests;
    const fmtDistance = ctx.fmtDistance;
    const fmtDuration = ctx.fmtDuration;
    const fmtInt = ctx.fmtInt;
    const getDailyChallengeForDay = ctx.getDailyChallengeForDay;
    const getDailyQuestKeys = ctx.getDailyQuestKeys;
    const getProfile = ctx.getProfile;
    const getShared = ctx.getShared;
    const getShopSnapshot = ctx.getShopSnapshot;
    const handleBlindBoxBuy = ctx.handleBlindBoxBuy;
    const handleBountySubmit = ctx.handleBountySubmit;
    const handleShopBuy = ctx.handleShopBuy;
    const handleShopSell = ctx.handleShopSell;
    const itemRow = ctx.itemRow;
    const makeBar = ctx.makeBar;
    const makeConfirmationDialog = ctx.makeConfirmationDialog;
    const makeDialog = ctx.makeDialog;
    const offerEnchantTextLines = ctx.offerEnchantTextLines;
    const offerItemComponents = ctx.offerItemComponents;
    const plainLine = ctx.plainLine;
    const questChestState = ctx.questChestState;
    const questProgressText = ctx.questProgressText;
    const romanNum = ctx.romanNum;
    const runShopQueue = ctx.runShopQueue;
    const { scroll } = ctx;
    const sendDialog = ctx.sendDialog;
    const shopCostsText = ctx.shopCostsText;
    const shopItemLabel = ctx.shopItemLabel;
    const showAchievements = ctx.showAchievements;
    const showBounties = ctx.showBounties;
    const showGrowth = ctx.showGrowth;
    const showMilestones = ctx.showMilestones;
    const showQuestChests = ctx.showQuestChests;
    const showQuests = ctx.showQuests;
    const showShop = ctx.showShop;
    const showShopLimit = ctx.showShopLimit;
    const showSigninCalendar = ctx.showSigninCalendar;
    const showStats = ctx.showStats;
    const showTitles = ctx.showTitles;
    const showTop = ctx.showTop;
    const syncPeriodicProgress = ctx.syncPeriodicProgress;
    const syncPlayerStats = ctx.syncPlayerStats;
    const syncQuests = ctx.syncQuests;
    const titleById = ctx.titleById;
    const unlockTitles = ctx.unlockTitles;

    // ==================== Dialog 视图构建 ====================
    const tryOpenGrowthDialog = async (player) => {
        if (!DIALOG_SUPPORTED) return false;
        await flushStatsForQuests();
        syncPlayerStats(player);
        const qres = await syncQuests(player, { notify: false });
        const pres = await syncPeriodicProgress(player, { notify: false });
        const achMap = new Map();
        for (const a of [...(qres.newAchievements || []), ...(pres.newAchievements || [])]) achMap.set(a.id, a);
        for (const a of await checkAchievements(player, { notify: false })) achMap.set(a.id, a);
        const newAch = Array.from(achMap.values());
        const newTitles = await unlockTitles(player, { notify: false });
        const profile = getProfile(player);
        const shared = getShared(player);
        const activeTitle = titleById(shared.activeTitle, shared);
        const dailyKeys = getDailyQuestKeys(dateKey());
        const dailyChallenge = getDailyChallengeForDay(dateKey(), dailyKeys);
        const dailyClaimed = shared.quest_claimed || {};
        const dailyDone = dailyKeys.filter(k => dailyClaimed[k]).length + (dailyChallenge && dailyClaimed.challenge ? 1 : 0);
        const dailyTotal = dailyKeys.length + (dailyChallenge ? 1 : 0);
        const weeklyClaimed = shared.week_claimed || {};
        const seasonClaimed = shared.season_claimed || {};
        const todaySigned = shared.signin_date === dateKey();
        const shopShared = SHOP_ENABLED ? ensureShopDay(player) : {};
        const body = [];
        body.push(plainLine(`§8📅 今日 §f${dateKey()} §8| §7所有数据仅自己可见`, 340));
        body.push(itemRow('minecraft:emerald',
            `§e累计获得 §a${fmtInt(shared.emeralds_earned)} §7个${CURRENCY_LABEL}\n§7签到 §a${Number(shared.signin_total) || 0} §7天（连续 §a${Number(shared.signin_streak) || 0}§7） ${todaySigned ? '§a今日已签' : '§e今日未签'}\n§7在线奖励 §a${Number(shared.online_reward_claimed_today) || 0}§7/${ONLINE_REWARD_MAX} §7（今日）`
        ));
        body.push(itemRow('minecraft:clock',
            `§7在线时长 §a${fmtDuration(profile.playSeconds)}\n§7移动距离 §a${fmtDistance(profile.distanceMeters)}\n§7挖掘 §a${fmtInt(profile.mined)} §8| §7击杀 §a${fmtInt(profile.kills)} §8| §7阵亡 §a${fmtInt(profile.deaths)}`
        ));
        body.push(itemRow('minecraft:book',
            `§7任务进度 §8: §a每日 ${dailyDone}/${dailyTotal} §8| §a每周 ${Object.keys(weeklyClaimed).length}/4 §8| §a赛季 ${Object.keys(seasonClaimed).length}/4\n§7称号 §b${activeTitle ? activeTitle.name : '未佩戴'} §8| §7成就 §a${Array.isArray(shared.achievements) ? shared.achievements.length : 0}/${ACHIEVEMENTS.length}`
        ));
        if (SHOP_ENABLED) {
            body.push(itemRow('minecraft:chest',
                `§7今日集市 §8: §a已购 ${Number(shopShared.shop_buy_total) || 0}/${SHOP_DAILY_BUY_LIMIT} §8| §a已售 ${Number(shopShared.shop_sell_total) || 0}/${SHOP_DAILY_SELL_LIMIT} §8| §a卖得 ${Number(shopShared.shop_sell_emeralds) || 0}/${SHOP_DAILY_SELL_EMERALD_CAP}\n§8点击下方「村民集市」按钮进入今日集市`
            ));
        }
        if (QUEST_CHEST_ENABLED) {
            const cs = questChestState(player);
            body.push(itemRow('minecraft:chest',
                `§6任务宝箱 §8: §a每日 ${cs.dailyDone}/${cs.dailyNeed}${cs.dailyClaimed ? ' 已领' : ''} §8| §a每周 ${cs.weeklyDone}/${cs.weeklyNeed}${cs.weeklyClaimed ? ' 已领' : ''}\n§8点击下方「任务宝箱」查看并领取`
            ));
        }
        if (BOUNTY_ENABLED) {
            const bs = ensureBountyDay(player);
            body.push(itemRow('minecraft:paper',
                `§6每日委托 §8: §a已提交 ${Number(bs.bounty_total) || 0}/${BOUNTY_DAILY_LIMIT} 次\n§8上交怪物掉落物或农作物换取绿宝石，点击下方「每日委托」查看`
            ));
        }
        const notices = [];
        for (const c of (qres.completed || [])) {
            const tag = c.kind === 'challenge' ? '每日挑战' : '每日任务';
            notices.push(`§a[${tag}] §7完成「${c.q.label}」 +${c.reward} ${CURRENCY_LABEL}`);
        }
        for (const c of (pres.completed || [])) {
            const tag = c.kind === 'week' ? '每周任务' : '赛季任务';
            notices.push(`§a[${tag}] §7完成「${c.q.label}」 +${c.reward} ${CURRENCY_LABEL}`);
        }
        for (const a of newAch) notices.push(`§a[成就] §b${a.name} §7已解锁`);
        for (const t of newTitles) notices.push(`§a[称号] §b${t.name} §7已解锁`);
        if (notices.length) body.push(plainLine(notices.join('\n'), 340));
        body.push(plainLine('§8点击下方按钮立即打开对应界面或执行操作', 340));
        const menuActions = [
            dlgTrigger('每日任务', 3, '查看今日任务进度与进度条', 155, 'aqua'),
            dlgTrigger('每周任务', 4, '查看本周任务进度', 155, 'aqua'),
            dlgTrigger('赛季任务', 5, '查看本赛季任务与活跃度', 155, 'aqua'),
            dlgTrigger('每日签到', 8, '每日签到领取绿宝石', 155, 'green'),
            dlgTrigger('签到日历', 15, '查看连续签到与月度全勤', 155, 'green'),
            dlgTrigger('任务宝箱', 16, '每日/每周任务宝箱进度与领取', 155, 'gold'),
            dlgTrigger('每日委托', 17, '上交物品换取绿宝石', 155, 'gold'),
            dlgTrigger('村民集市', 2, '打开今日村民集市', 155, 'gold'),
            dlgTrigger('排行榜', 9, '查看玩家排行榜', 155, 'light_purple'),
            dlgTrigger('成就徽章', 10, '查看成就收集进度', 155, 'yellow'),
            dlgTrigger('我的称号', 11, '查看与切换称号', 155, 'red'),
            dlgTrigger('冒险档案', 12, '查看累计数据与里程碑', 155, 'white')
        ];
        return sendDialog(player, makeDialog({
            title: '玩家成长中心',
            body,
            actions: menuActions,
            columns: 2
        }));
    };

    const tryOpenShopDialog = async (player, notice = '') => {
        if (!DIALOG_SUPPORTED || !SHOP_ENABLED) return false;
        const snapshot = getShopSnapshot();
        const shared = ensureShopDay(player) || {};
        const buyTotal = Number(shared.shop_buy_total) || 0;
        const sellTotal = Number(shared.shop_sell_total) || 0;
        const sellEmeralds = Number(shared.shop_sell_emeralds) || 0;
        const body = [];
        if (notice) body.push(plainLine(String(notice), 330));
        body.push(plainLine(`§e${snapshot.date} §8| §7买 §a${buyTotal}§7/${SHOP_DAILY_BUY_LIMIT} §8| §7收 §a${sellTotal}§7/${SHOP_DAILY_SELL_LIMIT} §8| §7卖得 §a${sellEmeralds}§7/${SHOP_DAILY_SELL_EMERALD_CAP}`, 330));
        for (const offer of snapshot.buy) {
            const used = Number(shared.shop_bought?.[offer.id]) || 0;
            const ench = (Array.isArray(offer.enchants) ? offer.enchants : []).map(e => `${e.name}${e.level > 1 ? romanNum(e.level) : ''}`).join('、');
            const cnt = offer.gives.count > 1 ? ` ×${offer.gives.count}` : '';
            body.push(itemRow(offer.gives.item,
                `§e[买${offer.slot}] §f${shopItemLabel(offer.gives.item)}${cnt}${ench ? ` §d${ench}` : ''}
§7支付 §e${shopCostsText(offer.costs)} §8| §7限购 §a${used}/${offer.limit}`,
                { count: offer.gives.count, components: offerItemComponents(offer), descWidth: 300 }
            ));
        }
        for (const offer of snapshot.sell) {
            const used = Number(shared.shop_sold?.[offer.id]) || 0;
            body.push(itemRow(offer.gives.item,
                `§a[收${offer.slot}] §7给出 §f${shopCostsText(offer.costs)}
§7获得 §a${shopItemLabel(offer.gives.item)}×${offer.gives.count} §8| §7限卖 §a${used}/${offer.limit}`,
                { count: offer.gives.count, descWidth: 300 }
            ));
        }
        if (BLIND_BOX_ENABLED && Array.isArray(snapshot.blindBoxes) && snapshot.blindBoxes.length) {
            body.push(plainLine('§d【每日盲盒】§7普通 32 / 超级 64 绿宝石§8（每日限购 1 个）', 330));
        }
        body.push(plainLine('§8点下方按钮确认交易；也可输入 §f!shop buy 1 §8/ §f!shop sell 1', 330));
        const actions = [];
        for (const offer of snapshot.buy) {
            actions.push(dlgTrigger(`§e[买${offer.slot}] §f${shopItemLabel(offer.gives.item)}`, 40 + offer.slot, `确认购买 ${shopItemLabel(offer.gives.item)}\n支付 ${shopCostsText(offer.costs)}`, 150, 'yellow'));
        }
        for (const offer of snapshot.sell) {
            actions.push(dlgTrigger(`§a[收${offer.slot}] §f${shopCostsText(offer.costs)}`, 50 + offer.slot, `确认出售：给出 ${shopCostsText(offer.costs)}`, 150, 'green'));
        }
        if (BLIND_BOX_ENABLED && Array.isArray(snapshot.blindBoxes) && snapshot.blindBoxes.length) {
            actions.push(dlgTrigger('每日盲盒', 19, '普通/超级盲盒，每日限购 1 个', 150, 'light_purple'));
        }
        actions.push(dlgTrigger('限购说明', 13, '查看每日限购与出售上限', 150, 'gray'));
        actions.push(dlgTrigger('成长中心', 1, '返回玩家成长中心', 150, 'gold'));
        return sendDialog(player, makeDialog({
            title: `今日村民集市 (${snapshot.date})`,
            body,
            actions,
            columns: 2
        }));
    };

    const tryOpenBlindBoxDialog = async (player) => {
        if (!DIALOG_SUPPORTED || !SHOP_ENABLED || !BLIND_BOX_ENABLED) return false;
        const snapshot = getShopSnapshot();
        const shared = ensureShopDay(player) || {};
        const boxes = Array.isArray(snapshot.blindBoxes) ? snapshot.blindBoxes : [];
        if (!boxes.length) return false;
        const usedTotal = Number(shared.blind_box_total) || 0;
        const rows = boxes.map(box => {
            const usedBox = Number((shared.blind_box_bought || {})[box.id]) || 0;
            return `§d${box.name} §e${box.cost} 绿宝石 §8(${usedBox >= 1 ? '§c今日已购' : '§a可购'}§8)\n§7${box.summary}`;
        });
        const body = [
            plainLine(`§7每日限购 ${BLIND_BOX_DAILY_LIMIT} 个，今日已购 §e${usedTotal}§7 个`, 330),
            plainLine(rows.join('\n'), 330)
        ];
        const actions = boxes.map(box => {
            const usedBox = Number((shared.blind_box_bought || {})[box.id]) || 0;
            return dlgTrigger(`${box.name} §e${box.cost}绿宝石`, 90 + box.slot, box.summary, 150, usedBox >= 1 ? 'gray' : (box.tier === 'super' ? 'light_purple' : 'gold'));
        });
        actions.push(dlgTrigger('返回集市', 2, '返回今日集市', 150, 'gold'));
        return sendDialog(player, makeDialog({ title: '每日盲盒', body, actions, columns: 2 }));
    };

    const tryOpenBlindBoxConfirmDialog = async (player, slot) => {
        if (!DIALOG_SUPPORTED || !SHOP_ENABLED || !BLIND_BOX_ENABLED) return false;
        const snapshot = getShopSnapshot();
        const shared = ensureShopDay(player) || {};
        const box = (snapshot.blindBoxes || []).find(b => b.slot === Number(slot));
        if (!box) return tryOpenShopDialog(player, '§c盲盒不存在，请重新打开集市。');
        const usedTotal = Number(shared.blind_box_total) || 0;
        const usedBox = Number((shared.blind_box_bought || {})[box.id]) || 0;
        const canBuy = usedTotal < BLIND_BOX_DAILY_LIMIT && usedBox < 1;
        const body = [
            itemRow(box.icon, `§d${box.name}\n§7价格: §e${box.cost} 个绿宝石\n§7奖励池: §f${box.summary}\n§7今日: ${canBuy ? '§a可购买（限购 1）' : '§c今日已购买' }`, { showTooltip: false, descWidth: 300 }),
            plainLine(canBuy ? `§8确认后将扣除 ${box.cost} 个绿宝石并随机获得奖励` : '§c该盲盒今日已购买或达到上限', 340)
        ];
        const yesCode = 80 + box.slot;
        const dialog = makeConfirmationDialog({
            title: `确认购买 · ${box.name}`, body,
            yesLabel: '开启盲盒', yesCode: canBuy ? yesCode : 0,
            yesTooltip: `花费 ${box.cost} 个绿宝石开启`, noLabel: '返回集市', noCode: 2
        });
        return sendDialog(player, dialog);
    };

    const tryOpenShopConfirmDialog = async (player, kind, slot) => {
        if (!DIALOG_SUPPORTED || !SHOP_ENABLED) return false;
        const snapshot = getShopSnapshot();
        const shared = ensureShopDay(player) || {};
        const isBuy = kind === 'buy';
        const pool = isBuy ? snapshot.buy : snapshot.sell;
        const idx = Number(slot);
        const offer = pool.find(o => o.slot === idx);
        if (!offer) return tryOpenShopDialog(player, '§c该商品已刷新，请重新选择。');
        const usedKey = isBuy ? shared.shop_bought : shared.shop_sold;
        const used = Number(usedKey?.[offer.id]) || 0;
        const remain = Math.max(0, offer.limit - used);
        const giveLabel = `${shopItemLabel(offer.gives.item)}${offer.gives.count > 1 ? ` ×${offer.gives.count}` : ''}`;
        const lines = [`§b${offer.professionName} §fLv.${offer.level} §8(${isBuy ? '购买' : '收购'})`];
        if (isBuy) {
            lines.push(`§7商品: §f${giveLabel}`);
            lines.push(`§7支付: §e${shopCostsText(offer.costs)}`);
            lines.push(`§7限购: ${remain > 0 ? `§a${used}/${offer.limit}（剩余 ${remain} 次）` : '§c今日已达上限'}`);
            lines.push(...offerEnchantTextLines(offer));
            if (offer.note) lines.push(`§7备注: §f${offer.note}`);
        } else {
            lines.push(`§7你需要给出: §f${shopCostsText(offer.costs)}`);
            lines.push(`§7你将获得: §a${giveLabel}`);
            lines.push(`§7限卖: ${remain > 0 ? `§a${used}/${offer.limit}（剩余 ${remain} 次）` : '§c今日已达上限'}`);
            lines.push(`§7今日出售获得绿宝石: §a${Number(shared.shop_sell_emeralds) || 0}§7/${SHOP_DAILY_SELL_EMERALD_CAP}`);
        }
        const body = [
            itemRow(offer.gives.item, lines.join('\n'), {
                count: offer.gives.count,
                components: isBuy ? offerItemComponents(offer) : null,
                descWidth: 300
            }),
            plainLine(isBuy
                ? `§8确认后将扣除 ${shopCostsText(offer.costs)} 并获得商品`
                : `§8确认后将扣除 ${shopCostsText(offer.costs)} 并获得 ${giveLabel}`, 340)
        ];
        const dialog = makeConfirmationDialog({
            title: isBuy ? `确认购买 · ${offer.professionName}` : `确认出售 · ${offer.professionName}`,
            body,
            yesLabel: isBuy ? '确认购买' : '确认出售',
            yesCode: (isBuy ? 20 : 30) + offer.slot,
            yesTooltip: isBuy ? `支付 ${shopCostsText(offer.costs)}` : `给出 ${shopCostsText(offer.costs)}`,
            noLabel: '返回集市',
            noCode: 2,
            noTooltip: '返回今日集市列表'
        });
        return sendDialog(player, dialog);
    };

    const QUEST_ICONS = {
        play: 'minecraft:clock',
        mine: 'minecraft:diamond_pickaxe',
        kill: 'minecraft:iron_sword',
        distance: 'minecraft:compass',
        craft: 'minecraft:crafting_table',
        pickup: 'minecraft:hopper',
        trade: 'minecraft:emerald',
        fish: 'minecraft:fishing_rod',
        breed: 'minecraft:wheat',
        sleep: 'minecraft:red_bed',
        challenge: 'minecraft:nether_star'
    };

    const tryOpenQuestsDialog = async (player, mode = 'daily', notice = '') => {
        if (!DIALOG_SUPPORTED) return false;
        await flushStatsForQuests();
        let m = String(mode || 'daily').toLowerCase();
        if (/^(week|weekly|周|周常|每周)$/.test(m)) m = 'weekly';
        else if (/^(season|month|赛季|月|月常|本月)$/.test(m)) m = 'season';
        else if (/^(all|全部)$/.test(m)) m = 'all';
        else m = 'daily';
        syncPlayerStats(player);
        const body = [];
        const notices = [];
        if (notice) body.push(plainLine(String(notice), 340));
        const achMap = new Map();
        let sharedAll = getShared(player);
        if (m === 'daily' || m === 'all') {
            const res = await syncQuests(player, { notify: false });
            for (const a of (res.newAchievements || [])) achMap.set(a.id, a);
            const qp = res.profile || {};
            const progress = res.progress || {};
            const keys = res.keys || getDailyQuestKeys(dateKey());
            const challenge = res.challenge || getDailyChallengeForDay(qp.quest_date || dateKey(), keys);
            const claimed = qp.quest_claimed || {};
            const totalCount = keys.length + (challenge ? 1 : 0);
            const done = keys.filter(k => claimed[k]).length + (challenge && claimed.challenge ? 1 : 0);
            for (const c of (res.completed || [])) {
                const tag = c.kind === 'challenge' ? '每日挑战' : '每日任务';
                notices.push(`§a[${tag}] §7完成「${c.q.label}」 +${c.reward} ${CURRENCY_LABEL}`);
            }
            if (m === 'daily') {
                body.push(plainLine(`§6今日任务 §8· §f${dateKey()} §8| §a已完成 ${done}/${totalCount}`, 340));
                for (const key of keys) {
                    const q = QUESTS[key];
                    if (!q) continue;
                    const target = key === 'play' ? q.targetSeconds : q.target;
                    const raw = key === 'play' ? (progress.play || 0) : (progress[key] || 0);
                    const cur = Math.min(raw, target);
                    const status = claimed[key] ? '§a已领取' : (raw >= target ? '§e可领取' : '§7进行中');
                    body.push(itemRow(QUEST_ICONS[key] || 'minecraft:paper',
                        `§b${q.label} §f${questProgressText(key, cur, target)} ${makeBar(cur, target, 8)}\n§7奖励 §e${q.reward} 个${CURRENCY_LABEL} §8| ${status}`,
                        { showTooltip: false, descWidth: 300 }
                    ));
                }
                if (challenge) {
                    const raw = challenge.baseKey === 'play' ? (progress.play || 0) : (progress[challenge.baseKey] || 0);
                    const cur = Math.min(raw, challenge.target);
                    const status = claimed.challenge ? '§a已领取' : (raw >= challenge.target ? '§e可领取' : '§7进行中');
                    body.push(itemRow(QUEST_ICONS.challenge || 'minecraft:nether_star',
                        `§6${challenge.label} §f${questProgressText(challenge.baseKey, cur, challenge.target)} ${makeBar(cur, challenge.target, 8)}\n§7奖励 §e${challenge.reward} 个${CURRENCY_LABEL} §8| ${status} §8(每日挑战)`,
                        { showTooltip: false, descWidth: 300 }
                    ));
                }
                sharedAll = getShared(player);
                if (!AUTO_CLAIM) {
                    const normalClaimable = keys.some(k => !claimed[k] && ((k === 'play' ? progress.play || 0 : (progress[k] || 0)) >= (k === 'play' ? QUESTS[k].targetSeconds : QUESTS[k].target)));
                    const challengeClaimable = challenge && !claimed.challenge && ((challenge.baseKey === 'play' ? progress.play || 0 : (progress[challenge.baseKey] || 0)) >= challenge.target);
                    if (normalClaimable || challengeClaimable) notices.push('§e有已完成任务可领取，点击下方「领取奖励」');
                }
            }
        }
        if (m === 'weekly' || m === 'season' || m === 'all') {
            const scope = m === 'weekly' ? 'week' : m === 'season' ? 'season' : 'all';
            const res = await syncPeriodicProgress(player, { notify: false, scope });
            for (const a of (res.newAchievements || [])) achMap.set(a.id, a);
            const shared = res.shared || getShared(player);
            sharedAll = shared;
            const buildPeriod = (kind, isSummary) => {
                const isWeek = kind === 'week';
                const defs = isWeek ? WEEK_QUESTS : SEASON_QUESTS;
                const claimed = isWeek ? (shared.week_claimed || {}) : (shared.season_claimed || {});
                const title = isWeek ? '本周任务' : '本月赛季任务';
                const done = ['play', 'mine', 'kill', 'distance'].filter(k => claimed[k]).length;
                for (const c of (res.completed || []).filter(c => c.kind === kind)) {
                    const tag = isWeek ? '每周任务' : '赛季任务';
                    notices.push(`§a[${tag}] §7完成「${c.q.label}」 +${c.reward} ${CURRENCY_LABEL}`);
                }
                if (isSummary) {
                    const rows = [
                        ['play', isWeek ? shared.week_play_seconds : shared.season_play_seconds, defs.play.targetSeconds],
                        ['mine', isWeek ? shared.week_mined_blocks : shared.season_mined_blocks, defs.mine.target],
                        ['kill', isWeek ? shared.week_kill_count : shared.season_kill_count, defs.kill.target],
                        ['distance', isWeek ? shared.week_distance_meters : shared.season_distance_meters, defs.distance.target]
                    ];
                    const desc = rows.map(([key, rawCur, target]) => `§8· §b${defs[key].label} §f${Math.min(Number(rawCur) || 0, target)}/${target}${key === 'play' ? '' : key === 'distance' ? ' 米' : ' 个'}`).join('  ');
                    body.push(itemRow(isWeek ? 'minecraft:book' : 'minecraft:enchanted_book',
                        `§6${title} §8· §a已完成 ${done}/4\n${desc}`, { showTooltip: false, descWidth: 300 }
                    ));
                } else {
                    body.push(plainLine(`§6${title} §8· §a已完成 ${done}/4`, 340));
                    const rows = [
                        ['play', isWeek ? shared.week_play_seconds : shared.season_play_seconds, defs.play.targetSeconds],
                        ['mine', isWeek ? shared.week_mined_blocks : shared.season_mined_blocks, defs.mine.target],
                        ['kill', isWeek ? shared.week_kill_count : shared.season_kill_count, defs.kill.target],
                        ['distance', isWeek ? shared.week_distance_meters : shared.season_distance_meters, defs.distance.target]
                    ];
                    for (const [key, rawCur, target] of rows) {
                        const q = defs[key];
                        if (!q) continue;
                        const raw = Number(rawCur) || 0;
                        const cur = Math.min(raw, target);
                        const status = claimed[key] ? '§a已领取' : (raw >= target ? '§e可领取' : '§7进行中');
                        body.push(itemRow(QUEST_ICONS[key] || 'minecraft:paper',
                            `§b${q.label} §f${questProgressText(key, cur, target)} ${makeBar(cur, target, 8)}\n§7奖励 §e${q.reward} 个${CURRENCY_LABEL} §8| ${status}`,
                            { showTooltip: false, descWidth: 300 }
                        ));
                    }
                    if (!isWeek) body.push(plainLine(`§7赛季活跃度 §a${Number(shared.season_activity) || 0} §8（计入 !top season）`, 340));
                }
            };
            if (m === 'weekly') buildPeriod('week', false);
            else if (m === 'season') buildPeriod('season', false);
            else {
                const dailyKeysAll = getDailyQuestKeys(dateKey());
                const dailyChallengeAll = getDailyChallengeForDay(dateKey(), dailyKeysAll);
                const dailyClaimedAll = getShared(player).quest_claimed || {};
                const dailyDone = dailyKeysAll.filter(k => dailyClaimedAll[k]).length + (dailyChallengeAll && dailyClaimedAll.challenge ? 1 : 0);
                const dailyTotal = dailyKeysAll.length + (dailyChallengeAll ? 1 : 0);
                body.push(plainLine(`§8📅 §f${dateKey()} §8| §7任务总览`, 340));
                body.push(itemRow('minecraft:paper', `§6每日任务 §8· §a已完成 ${dailyDone}/${dailyTotal}\n§8点击下方「每日任务」查看详情`, { showTooltip: false, descWidth: 300 }));
                buildPeriod('week', true);
                buildPeriod('season', true);
                body.push(plainLine(`§7赛季活跃度 §a${Number(shared.season_activity) || 0}`, 340));
            }
        }
        for (const a of achMap.values()) notices.push(`§a[成就] §b${a.name} §7- ${a.desc}`);
        if (notices.length) body.push(plainLine(notices.join('\n'), 340));
        body.push(plainLine('§8点击下方按钮立即切换任务页或领取奖励', 340));
        const actions = [
            dlgTrigger('每日任务', 3, '查看今日任务', 155, 'aqua'),
            dlgTrigger('每周任务', 4, '查看本周任务', 155, 'aqua'),
            dlgTrigger('赛季任务', 5, '查看赛季任务', 155, 'aqua'),
            dlgTrigger('全部概览', 6, '查看全部任务概览', 155, 'gray'),
            dlgTrigger('领取奖励', 7, '领取已完成的任务奖励', 155, 'green'),
            dlgTrigger('成长中心', 1, '返回成长中心主菜单', 155, 'gold')
        ];
        return sendDialog(player, makeDialog({
            title: m === 'weekly' ? '本周任务' : m === 'season' ? '赛季任务' : m === 'all' ? '任务总览' : '今日任务',
            body,
            actions,
            columns: 2
        }));
    };

    async function handleUiTrigger(playerName, code) {
        const name = String(playerName || '').trim();
        if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) return;
        const key = name.toLowerCase();
        const n = Math.round(Number(code));
        if (!Number.isFinite(n)) return;
        // /trigger 是一次性的：每次点击后必须清零并重新 enable，同时保留 tag，
        // 否则同一窗口内的后续点击会全部失效（表现为按钮点了没反应）。
        dialogActiveUntil.set(key, { name, until: Date.now() + 120 * 1000 });
        try {
            await scroll.world.scoreboard.setScore(UI_OBJECTIVE, name, 0);
            if (ctx.DIALOG_SUPPORTED) await scroll.world.scoreboard.enableTrigger(UI_OBJECTIVE, name);
        } catch (_) {}
        try { scroll.logger.info(`收到 Dialog 动作码 ${n}（${name}）`); } catch (_) {}
        if (n >= 21 && n <= 25) {
            const slot = n - 20;
            return runShopQueue(name, () => handleShopBuy(name, [String(slot)]));
        }
        if (n >= 31 && n <= 33) {
            const slot = n - 30;
            return runShopQueue(name, () => handleShopSell(name, [String(slot)]));
        }
        if (n >= 41 && n <= 45) {
            return await tryOpenShopConfirmDialog(name, 'buy', n - 40);
        }
        if (n >= 51 && n <= 53) {
            return await tryOpenShopConfirmDialog(name, 'sell', n - 50);
        }
        if (n >= 60 && n <= 65) {
            // 旧版称号按钮动作码（兼容已打开的旧界面）
            const title = TITLES[n - 60];
            if (title) {
                const shared = getShared(name);
                const owned = Array.isArray(shared.titles) ? shared.titles : [];
                if (owned.includes(title.id)) await applyTitle(name, title, { silent: true });
            }
            return await showTitles(name);
        }
        if (n >= 110 && n < 110 + TITLES.length) {
            const title = TITLES[n - 110];
            if (title) {
                const shared = getShared(name);
                const owned = Array.isArray(shared.titles) ? shared.titles : [];
                if (owned.includes(title.id)) await applyTitle(name, title, { silent: true });
            }
            return await showTitles(name);
        }
        if (n === 134) {
            // 佩戴自定义称号
            const custom = customTitleFromProfile(getShared(name));
            if (custom) await applyTitle(name, custom, { silent: true });
            return await showTitles(name);
        }
        if (n === 135) {
            // 保留当前文字，只弹出颜色选择（确认颜色时扣费）
            const custom = customTitleFromProfile(getShared(name));
            if (custom && typeof handleCustomTitle === 'function') await handleCustomTitle(name, [custom.name]);
            return;
        }
        if (n >= 160 && n < 160 + CUSTOM_COLORS.length) {
            const color = CUSTOM_COLORS[n - 160];
            if (color) await commitCustomTitle(name, color.id);
            return;
        }
        if (n >= 140 && n < 140 + ACHIEVEMENT_CATEGORY_ORDER.length) {
            const cat = ACHIEVEMENT_CATEGORY_ORDER[n - 140];
            if (cat) return await showAchievements(name, null, cat);
        }
        if (n >= 70 && n <= 76) {
            const key = LEADER_DIALOG_KEYS[n - 70];
            if (key) return await showTop(name, [key]);
        }
        if (n >= 90 && n <= 95) {
            return await tryOpenBlindBoxConfirmDialog(name, n - 90);
        }
        if (n >= 80 && n <= 85) {
            const box = BLIND_BOXES[n - 81];
            if (box) return runShopQueue(name, () => handleBlindBoxBuy(name, [box.tier]));
            return await showShop(name);
        }
        if (n >= 101 && n <= 103) {
            return runShopQueue(name, () => handleBountySubmit(name, n - 100));
        }
        try {
            switch (n) {
                case 1: return await showGrowth(name);
                case 2: return await showShop(name);
                case 3: return await showQuests(name, ['daily']);
                case 4: return await showQuests(name, ['weekly']);
                case 5: return await showQuests(name, ['season']);
                case 6: return await showQuests(name, ['all']);
                case 7: return await claimQuests(name, ['all'], undefined, { openDialog: true });
                case 8: return await claimSignin(name, null, { openDialog: true });
                case 9: return await showTop(name, []);
                case 10: return await showAchievements(name);
                case 11: return await showTitles(name);
                case 12: return await showStats(name);
                case 13: return await showShopLimit(name);
                case 14: return await showMilestones(name);
                case 15: return await showSigninCalendar(name);
                case 16: return await showQuestChests(name, []);
                case 17: return await showBounties(name, []);
                case 18: return await claimQuestChests(name, null, { openDialog: true });
                case 19: return await tryOpenBlindBoxDialog(name);
                case 66: await applyTitle(name, null, { silent: true }); return await showTitles(name);
            }
        } catch (err) {
            try { scroll.logger.warn(`Dialog 动作执行失败 (${n}): ${err && err.message ? err.message : err}`); } catch (_) {}
            return;
        }
        try { scroll.logger.warn(`未识别的 UI 动作码 ${n}（玩家 ${name}），已回退到集市主界面`); } catch (_) {}
        return await showShop(name);
    }

    // ---- 导出到共享上下文 ----
    Object.assign(ctx, { tryOpenGrowthDialog, tryOpenShopDialog, tryOpenBlindBoxDialog,
        tryOpenBlindBoxConfirmDialog, tryOpenShopConfirmDialog, QUEST_ICONS, tryOpenQuestsDialog,
        handleUiTrigger });
};
