/**
 * 玩家成长中心 · 聊天视图与个人数据命令
 * 由 index.js 按顺序装配；所有状态都在工厂函数内创建，支持多实例互不干扰。
 */

module.exports = (ctx) => {
    // ---- 跨模块引用（ctx 由 index.js 注入） ----
    const ACHIEVEMENTS = ctx.ACHIEVEMENTS;
    const AUTO_CLAIM = ctx.AUTO_CLAIM;
    const BOUNTY_DAILY_LIMIT = ctx.BOUNTY_DAILY_LIMIT;
    const BOUNTY_ENABLED = ctx.BOUNTY_ENABLED;
    const CURRENCY_LABEL = ctx.CURRENCY_LABEL;
    const DIALOG_SUPPORTED = ctx.DIALOG_SUPPORTED;
    const DISPLAY_MILESTONES = ctx.DISPLAY_MILESTONES;
    const ENABLE_PROFILE_LOOKUP = ctx.ENABLE_PROFILE_LOOKUP;
    const MILESTONES = ctx.MILESTONES;
    const ONLINE_REWARD_MAX = ctx.ONLINE_REWARD_MAX;
    const QUESTS = ctx.QUESTS;
    const QUEST_CHEST_ENABLED = ctx.QUEST_CHEST_ENABLED;
    const SEASON_QUESTS = ctx.SEASON_QUESTS;
    const SHOP_DAILY_BUY_LIMIT = ctx.SHOP_DAILY_BUY_LIMIT;
    const SHOP_DAILY_SELL_EMERALD_CAP = ctx.SHOP_DAILY_SELL_EMERALD_CAP;
    const SHOP_DAILY_SELL_LIMIT = ctx.SHOP_DAILY_SELL_LIMIT;
    const SHOP_ENABLED = ctx.SHOP_ENABLED;
    const WEEK_QUESTS = ctx.WEEK_QUESTS;
    const achievementProgress = ctx.achievementProgress;
    const checkAchievements = ctx.checkAchievements;
    const dateKey = ctx.dateKey;
    const dlgTrigger = ctx.dlgTrigger;
    const ensureBountyDay = ctx.ensureBountyDay;
    const ensureShopDay = ctx.ensureShopDay;
    const findProfileEntry = ctx.findProfileEntry;
    const flushStatsForQuests = ctx.flushStatsForQuests;
    const fmtDistance = ctx.fmtDistance;
    const fmtDuration = ctx.fmtDuration;
    const fmtDurationShort = ctx.fmtDurationShort;
    const fmtInt = ctx.fmtInt;
    const fmtMilestone = ctx.fmtMilestone;
    const getDailyChallengeForDay = ctx.getDailyChallengeForDay;
    const getDailyQuestKeys = ctx.getDailyQuestKeys;
    const getProfile = ctx.getProfile;
    const getShared = ctx.getShared;
    const itemRow = ctx.itemRow;
    const makeBar = ctx.makeBar;
    const makeDialog = ctx.makeDialog;
    const metricValue = ctx.metricValue;
    const plainLine = ctx.plainLine;
    const questChestState = ctx.questChestState;
    const refreshPlayerKills = ctx.refreshPlayerKills;
    const reply = ctx.reply;
    const replyLines = ctx.replyLines;
    const sendButtonRow = ctx.sendButtonRow;
    const sendDialog = ctx.sendDialog;
    const statNum = ctx.statNum;
    const syncPeriodicProgress = ctx.syncPeriodicProgress;
    const syncPlayerStats = ctx.syncPlayerStats;
    const syncQuests = ctx.syncQuests;
    const titleById = ctx.titleById;
    const tryOpenGrowthDialog = (...args) => ctx.tryOpenGrowthDialog(...args);
    const tryOpenQuestsDialog = (...args) => ctx.tryOpenQuestsDialog(...args);
    const unlockTitles = ctx.unlockTitles;

    // ==================== 个人数据命令 ====================
    const formatMetricCurrent = (metric, value) => {
        if (metric === 'playtime') return fmtDuration(value);
        if (metric === 'distance') return fmtDistance(value);
        if (metric === 'mined') return `${fmtInt(value)} 个`;
        if (metric === 'kills') return `${fmtInt(value)} 只`;
        if (metric === 'deaths') return `${fmtInt(value)} 次`;
        return fmtInt(value);
    };

    const nextMilestoneInfo = (metric, profile) => {
        const thresholds = MILESTONES[metric] || [];
        const displays = DISPLAY_MILESTONES[metric] || [];
        const value = metricValue(profile, metric);
        let done = 0;
        for (const t of thresholds) if (value >= t) done++;
        const idx = thresholds.findIndex(t => value < t);
        if (idx === -1) return { done, total: thresholds.length, ratio: 1, nextText: '已全部达成', target: thresholds[thresholds.length - 1] || 1 };
        return {
            done,
            total: thresholds.length,
            ratio: thresholds[idx] > 0 ? value / thresholds[idx] : 0,
            nextText: fmtMilestone(metric, displays[idx] ?? thresholds[idx]),
            target: thresholds[idx]
        };
    };

    const showStats = async (player, replyFn) => {
        await flushStatsForQuests();
        await refreshPlayerKills(player);
        syncPlayerStats(player);
        await checkAchievements(player, { notify: false });
        const profile = getProfile(player);
        const shared = getShared(player);
        const earned = Number(shared.emeralds_earned) || 0;
        const title = titleById(shared.activeTitle, shared);
        const achCount = Array.isArray(shared.achievements) ? shared.achievements.length : 0;
        if (DIALOG_SUPPORTED) {
            const body = [
                plainLine(`§8冒险档案 §8· §f${player}`, 340),
                itemRow('minecraft:emerald', `§7累计获得 §a${fmtInt(earned)} §7个${CURRENCY_LABEL}\n§7签到 §a${Number(shared.signin_total) || 0} §7天（连续 §a${Number(shared.signin_streak) || 0}§7）`),
                itemRow('minecraft:clock', `§7在线时长 §a${fmtDuration(profile.playSeconds)}\n§7移动距离 §a${fmtDistance(profile.distanceMeters)}`),
                itemRow('minecraft:diamond_pickaxe', `§7挖掘 §a${fmtInt(profile.mined)} 个 §8| §7击杀 §a${fmtInt(profile.kills)} 只 §8| §7阵亡 §a${fmtInt(profile.deaths)} 次`),
                itemRow('minecraft:book', `§7当前称号 §b${title ? title.name : '未佩戴'} §8| §7成就 §a${achCount}/${ACHIEVEMENTS.length}`)
            ];
            const actions = [
                dlgTrigger('里程碑', 14, '查看下一里程碑目标', 155, 'gold'),
                dlgTrigger('任务', 3, '查看今日任务', 155, 'aqua'),
                dlgTrigger('成长中心', 1, '返回成长中心主菜单', 155, 'green')
            ];
            const opened = await sendDialog(player, makeDialog({ title: '冒险档案', body, actions, columns: 2 }));
            if (opened) return;
        }
        const lines = [
            `§6==== §e冒险档案 §6· §b${player} §6====`,
            `§7在线时长: §a${fmtDuration(profile.playSeconds)} §8| §7移动距离: §a${fmtDistance(profile.distanceMeters)}`,
            `§7挖掘方块: §a${fmtInt(profile.mined)} 个 §8| §7击杀生物: §a${fmtInt(profile.kills)} 只 §8| §7阵亡: §a${fmtInt(profile.deaths)} 次`,
            `§7累计获得${CURRENCY_LABEL}: §a${fmtInt(earned)} 个 §8| §7签到: §a${Number(shared.signin_total) || 0} 天（连续 ${Number(shared.signin_streak) || 0} 天）`,
            `§7当前称号: §b${title ? title.name : '未佩戴'} §8| §7成就: §a${achCount}/${ACHIEVEMENTS.length}`,
            '§8使用 !milestones 查看下一目标，!growth 查看成长总览'
        ];
        await replyLines(player, lines, replyFn);
        await sendButtonRow(player, [
            { label: '里程碑', suggest: '!milestones', hover: '查看里程碑进度' },
            { label: '任务', suggest: '!quests', hover: '查看每日任务' },
            { label: '成长总览', suggest: '!growth', hover: '查看成长中心总览' }
        ], '§8快捷: !milestones ｜ !quests ｜ !growth', replyFn);
    };

    const showMilestones = async (player, replyFn) => {
        await flushStatsForQuests();
        await refreshPlayerKills(player);
        syncPlayerStats(player);
        const profile = getProfile(player);
        const defs = [
            ['playtime', '在线时长'], ['distance', '移动距离'], ['mined', '挖掘方块'],
            ['kills', '击杀生物'], ['deaths', '阵亡次数']
        ];
        const lines = [`§6==== §e冒险里程碑目标 §6· §b${player} §6====`];
        for (const [metric, label] of defs) {
            const info = nextMilestoneInfo(metric, profile);
            const current = formatMetricCurrent(metric, metricValue(profile, metric));
            const bar = info.nextText === '已全部达成' ? '§a已全部达成' : makeBar(metricValue(profile, metric), info.target, 8);
            lines.push(`§7${label}: §a${current} §8→ §e${info.nextText} §7[${info.done}/${info.total}] ${bar}`);
        }
        lines.push('§8达成里程碑时全服通知（可配置），输入 !stats 返回冒险档案');
        if (DIALOG_SUPPORTED) {
            const icons = {
                playtime: 'minecraft:clock', distance: 'minecraft:compass', mined: 'minecraft:diamond_pickaxe',
                kills: 'minecraft:iron_sword', deaths: 'minecraft:skeleton_skull'
            };
            const body = [plainLine(`§8冒险里程碑 §8· §f${player}`, 340)];
            for (const [metric, label] of defs) {
                const info = nextMilestoneInfo(metric, profile);
                const current = formatMetricCurrent(metric, metricValue(profile, metric));
                const bar = info.nextText === '已全部达成' ? '§a已全部达成' : makeBar(metricValue(profile, metric), info.target, 8);
                body.push(itemRow(icons[metric] || 'minecraft:paper',
                    `§7${label} §a${current} §8→ §e${info.nextText} §7[${info.done}/${info.total}]\n${bar}`,
                    { showTooltip: false, descWidth: 300 }
                ));
            }
            const actions = [
                dlgTrigger('冒险档案', 12, '查看累计数据', 155, 'white'),
                dlgTrigger('成长中心', 1, '返回成长中心主菜单', 155, 'gold')
            ];
            const opened = await sendDialog(player, makeDialog({ title: '冒险里程碑', body, actions, columns: 2 }));
            if (opened) return;
        }
        await replyLines(player, lines, replyFn);
    };

    const fmtStat = (field, value) => {
        const n = Number(value) || 0;
        if (field === 'playtime_seconds') return fmtDuration(n);
        if (field === 'distance_meters') return fmtDistance(n);
        if (field === 'mined_blocks') return `${Math.round(n)} 个方块`;
        if (field === 'mob_kills') return `${Math.round(n)} 只生物`;
        if (field === 'deaths') return `${Math.round(n)} 次`;
        if (field === 'emeralds_earned') return `${Math.round(n)} 个${CURRENCY_LABEL}`;
        return fmtInt(n);
    };

    const questProgressText = (key, cur, target) => {
        if (key === 'play') return `${fmtDurationShort(cur)} / ${fmtDurationShort(target)}`;
        if (key === 'distance') return `${Math.floor(cur)} / ${target} 米`;
        const unit = QUESTS[key]?.unit || (key === 'mine' ? '个' : key === 'kill' ? '只' : '');
        return `${Math.floor(cur)} / ${target} ${unit}`.trim();
    };

    const showDailyQuests = async (player, replyFn, options = {}) => {
        const synced = await syncQuests(player, { notify: false });
        const qp = synced.profile || {};
        const progress = synced.progress || {};
        const keys = synced.keys || getDailyQuestKeys(dateKey());
        const challenge = synced.challenge || null;
        const claimed = qp.quest_claimed || {};
        const completed = synced.completed || [];
        const totalCount = keys.length + (challenge ? 1 : 0);
        const doneCount = keys.filter(k => claimed[k]).length + (challenge && claimed.challenge ? 1 : 0);
        const lines = [`§6==== §e今日任务 §6· §a${doneCount}/${totalCount} §6====`];
        for (const { key, q, kind } of completed) {
            lines.push(`§a[${kind === 'challenge' ? '每日挑战' : '每日任务'}] §7完成「§b${q.label}§7」！已发放 §e${q.reward} 个${CURRENCY_LABEL}§a（实物奖励）`);
        }
        for (const a of (synced.newAchievements || [])) lines.push(`§a[成就] §b${a.name} §7- ${a.desc}`);
        let claimable = false;
        for (const key of keys) {
            const q = QUESTS[key];
            if (!q) continue;
            const target = key === 'play' ? q.targetSeconds : q.target;
            const rawCur = key === 'play' ? (progress.play || 0) : (progress[key] || 0);
            const cur = Math.min(rawCur, target);
            if (!claimed[key] && rawCur >= target) claimable = true;
            const status = claimed[key] ? '§a[已领取]' : (rawCur >= target ? '§e[可领取]' : '§7[进行中]');
            lines.push(`§7- §b${q.label} §f${questProgressText(key, cur, target)} ${makeBar(cur, target, 8)} §7奖励 §e${q.reward}${CURRENCY_LABEL} ${status}`);
        }
        if (challenge) {
            const rawCur = challenge.baseKey === 'play' ? (progress.play || 0) : (progress[challenge.baseKey] || 0);
            const cur = Math.min(rawCur, challenge.target);
            if (!claimed.challenge && rawCur >= challenge.target) claimable = true;
            const status = claimed.challenge ? '§a[已领取]' : (rawCur >= challenge.target ? '§e[可领取]' : '§7[进行中]');
            lines.push(`§6- 挑战 §b${challenge.label.replace(/^挑战·/, '')} §f${questProgressText(challenge.baseKey, cur, challenge.target)} ${makeBar(cur, challenge.target, 8)} §7奖励 §e${challenge.reward}${CURRENCY_LABEL} ${status}`);
        }
        lines.push(`§7累计获得实物奖励: §e${Number(getShared(player).emeralds_earned) || 0} §7个${CURRENCY_LABEL}`);
        if (!AUTO_CLAIM && claimable) lines.push('§e任务已完成，输入 §f!quests claim §e领取奖励');
        lines.push('§8查看周常: !quests weekly ｜ 赛季: !quests season ｜ 全部: !quests all');
        await replyLines(player, lines, replyFn);
        if (options.buttons !== false) {
            await sendButtonRow(player, [
                { label: '每周', suggest: '!quests weekly', hover: '查看每周任务' },
                { label: '赛季', suggest: '!quests season', hover: '查看赛季任务' },
                { label: '全部任务', suggest: '!quests all', hover: '查看全部任务' },
                { label: '领取奖励', suggest: '!quests claim', hover: '领取已完成的任务奖励' }
            ], '§8快捷: !quests weekly ｜ !quests season ｜ !quests all ｜ !quests claim', replyFn);
        }
    };

    const showWeeklyQuests = async (player, replyFn, options = {}) => {
        syncPlayerStats(player);
        const result = await syncPeriodicProgress(player, { notify: false, scope: 'week' });
        const shared = result.shared || getShared(player);
        const claimed = shared.week_claimed || {};
        const completed = (result.completed || []).filter(c => c.kind === 'week');
        const doneCount = ['play', 'mine', 'kill', 'distance'].filter(k => claimed[k]).length;
        const lines = [`§6==== §e本周任务 §6· §a${doneCount}/4 §6====`];
        for (const c of completed) {
            lines.push(`§a[每周任务] §7完成「§b${c.q.label}§7」！已发放 §e${c.reward} 个${CURRENCY_LABEL}§a（实物奖励）`);
        }
        for (const a of (result.newAchievements || [])) lines.push(`§a[成就] §b${a.name} §7- ${a.desc}`);
        const defs = [
            ['play', shared.week_play_seconds, WEEK_QUESTS.play.targetSeconds],
            ['mine', shared.week_mined_blocks, WEEK_QUESTS.mine.target],
            ['kill', shared.week_kill_count, WEEK_QUESTS.kill.target],
            ['distance', shared.week_distance_meters, WEEK_QUESTS.distance.target]
        ];
        let claimable = false;
        for (const [key, rawCur, target] of defs) {
            const q = WEEK_QUESTS[key];
            if (!q) continue;
            const raw = Number(rawCur) || 0;
            const cur = Math.min(raw, target);
            if (!claimed[key] && raw >= target) claimable = true;
            const status = claimed[key] ? '§a[已领取]' : (raw >= target ? '§e[可领取]' : '§7[进行中]');
            lines.push(`§7- §b${q.label} §f${questProgressText(key, cur, target)} ${makeBar(cur, target, 8)} §7奖励 §e${q.reward}${CURRENCY_LABEL} ${status}`);
        }
        if (!AUTO_CLAIM && claimable) lines.push('§e任务已完成，输入 §f!quests claim weekly §e领取奖励');
        lines.push('§8每周一 0 点重置，所有提示仅自己可见');
        await replyLines(player, lines, replyFn);
        if (options.buttons !== false) {
            await sendButtonRow(player, [
                { label: '每日', suggest: '!quests', hover: '查看每日任务' },
                { label: '赛季', suggest: '!quests season', hover: '查看赛季任务' },
                { label: '领取奖励', suggest: '!quests claim weekly', hover: '领取每周任务奖励' }
            ], '§8快捷: !quests ｜ !quests season ｜ !quests claim weekly', replyFn);
        }
    };

    const showSeasonQuests = async (player, replyFn, options = {}) => {
        syncPlayerStats(player);
        const result = await syncPeriodicProgress(player, { notify: false, scope: 'season' });
        const shared = result.shared || getShared(player);
        const claimed = shared.season_claimed || {};
        const completed = (result.completed || []).filter(c => c.kind === 'season');
        const doneCount = ['play', 'mine', 'kill', 'distance'].filter(k => claimed[k]).length;
        const lines = [`§6==== §e本月赛季任务 §6· §a${doneCount}/4 §6====`];
        for (const c of completed) {
            lines.push(`§a[赛季任务] §7完成「§b${c.q.label}§7」！已发放 §e${c.reward} 个${CURRENCY_LABEL}§a（实物奖励）`);
        }
        for (const a of (result.newAchievements || [])) lines.push(`§a[成就] §b${a.name} §7- ${a.desc}`);
        const defs = [
            ['play', shared.season_play_seconds, SEASON_QUESTS.play.targetSeconds],
            ['mine', shared.season_mined_blocks, SEASON_QUESTS.mine.target],
            ['kill', shared.season_kill_count, SEASON_QUESTS.kill.target],
            ['distance', shared.season_distance_meters, SEASON_QUESTS.distance.target]
        ];
        let claimable = false;
        for (const [key, rawCur, target] of defs) {
            const q = SEASON_QUESTS[key];
            if (!q) continue;
            const raw = Number(rawCur) || 0;
            const cur = Math.min(raw, target);
            if (!claimed[key] && raw >= target) claimable = true;
            const status = claimed[key] ? '§a[已领取]' : (raw >= target ? '§e[可领取]' : '§7[进行中]');
            lines.push(`§7- §b${q.label} §f${questProgressText(key, cur, target)} ${makeBar(cur, target, 8)} §7奖励 §e${q.reward}${CURRENCY_LABEL} ${status}`);
        }
        if (!AUTO_CLAIM && claimable) lines.push('§e任务已完成，输入 §f!quests claim season §e领取奖励');
        lines.push(`§7赛季活跃度: §a${Number(shared.season_activity) || 0} §8（计入 !top season）`);
        lines.push('§8每月 1 日重置；所有提示仅自己可见');
        await replyLines(player, lines, replyFn);
        if (options.buttons !== false) {
            await sendButtonRow(player, [
                { label: '每日', suggest: '!quests', hover: '查看每日任务' },
                { label: '每周', suggest: '!quests weekly', hover: '查看每周任务' },
                { label: '领取奖励', suggest: '!quests claim season', hover: '领取赛季任务奖励' }
            ], '§8快捷: !quests ｜ !quests weekly ｜ !quests claim season', replyFn);
        }
    };

    const claimQuests = async (player, args, replyFn, options = {}) => {
        await flushStatsForQuests();
        const mode = String((args && args[0]) || 'all').trim().toLowerCase();
        const wantDaily = /^(all|全部|daily|每日|日)$/.test(mode) || !mode;
        const wantWeekly = /^(all|全部|week|weekly|周|周常|每周)$/.test(mode);
        const wantSeason = /^(all|全部|season|month|赛季|月|月常|本月)$/.test(mode);
        if (!wantDaily && !wantWeekly && !wantSeason) {
            await reply(player, '§e[任务] 用法: §f!quests claim [daily|weekly|season|all]', replyFn);
            return;
        }
        const completed = [];
        const newAchMap = new Map();
        if (wantDaily) {
            const res = await syncQuests(player, { notify: false, forceClaim: true });
            completed.push(...(res.completed || []));
            for (const a of (res.newAchievements || [])) newAchMap.set(a.id, a);
        }
        if (wantWeekly) {
            const res = await syncPeriodicProgress(player, { notify: false, forceClaim: true, scope: 'week' });
            completed.push(...(res.completed || []).filter(c => c.kind === 'week'));
            for (const a of (res.newAchievements || [])) newAchMap.set(a.id, a);
        }
        if (wantSeason) {
            const res = await syncPeriodicProgress(player, { notify: false, forceClaim: true, scope: 'season' });
            completed.push(...(res.completed || []).filter(c => c.kind === 'season'));
            for (const a of (res.newAchievements || [])) newAchMap.set(a.id, a);
        }
        if (!completed.length) {
            if (options.openDialog && DIALOG_SUPPORTED) {
                const opened = await tryOpenQuestsDialog(player, 'all', '§7当前没有可领取的任务奖励，完成任务后会自动或手动领取。');
                if (opened) return;
            }
            await reply(player, '§7[任务] 当前没有可领取的任务奖励。', replyFn);
            return;
        }
        if (options.openDialog && DIALOG_SUPPORTED) {
            const total = completed.reduce((sum, c) => sum + (Number(c.reward ?? (c.q && c.q.reward)) || 0), 0);
            const targetMode = /^(week|weekly|周|周常|每周)$/.test(mode) ? 'weekly'
                : /^(season|month|赛季|月|月常|本月)$/.test(mode) ? 'season'
                : /^(daily|每日|日)$/.test(mode) ? 'daily' : 'all';
            const achText = Array.from(newAchMap.values()).map(a => `\n§a[成就] §b${a.name}`).join('');
            const opened = await tryOpenQuestsDialog(player, targetMode, `§a已领取 ${completed.length} 项任务奖励，共 ${total} 个${CURRENCY_LABEL}${achText}`);
            if (opened) return;
        }
        const lines = [`§6==== §e任务奖励领取 §6====`];
        for (const c of completed) {
            const tag = c.kind === 'challenge' ? '每日挑战' : c.kind === 'week' ? '每周任务' : c.kind === 'season' ? '赛季任务' : '每日任务';
            const reward = Number(c.reward ?? (c.q && c.q.reward)) || 0;
            lines.push(`§a[${tag}] §7完成「§b${c.q.label}§7」！已发放 §e${reward} 个${CURRENCY_LABEL}§a`);
        }
        for (const a of newAchMap.values()) lines.push(`§a[成就] §b${a.name} §7- ${a.desc}`);
        lines.push(`§7共领取 §e${completed.length} §7项任务奖励，累计获得 §a${Number(getShared(player).emeralds_earned) || 0} §7个${CURRENCY_LABEL}`);
        await replyLines(player, lines, replyFn);
    };

    const showQuests = async (player, args, replyFn) => {
        const mode = String((args && args[0]) || 'daily').trim().toLowerCase();
        if (/^(claim|领取|领奖)$/.test(mode)) await flushStatsForQuests();
        else await flushStatsForQuests();
        if (/^(claim|领取|领奖)$/.test(mode)) return claimQuests(player, args.slice(1), replyFn);
        if (DIALOG_SUPPORTED) {
            const opened = await tryOpenQuestsDialog(player, mode);
            if (opened) return;
        }
        if (/^(all|全部)$/.test(mode)) {
            await showDailyQuests(player, replyFn, { buttons: false });
            await showWeeklyQuests(player, replyFn, { buttons: false });
            await showSeasonQuests(player, replyFn, { buttons: false });
            await sendButtonRow(player, [
                { label: '每日', suggest: '!quests', hover: '查看每日任务' },
                { label: '每周', suggest: '!quests weekly', hover: '查看每周任务' },
                { label: '赛季', suggest: '!quests season', hover: '查看赛季任务' },
                { label: '领取奖励', suggest: '!quests claim', hover: '领取已完成任务奖励' }
            ], '§8快捷: !quests ｜ !quests weekly ｜ !quests season ｜ !quests claim', replyFn);
            return;
        }
        if (/^(week|weekly|周|周常|每周)$/.test(mode)) return showWeeklyQuests(player, replyFn);
        if (/^(season|month|赛季|月|月常|本月)$/.test(mode)) return showSeasonQuests(player, replyFn);
        if (/^(daily|day|每日|日|今天|today)$/.test(mode)) return showDailyQuests(player, replyFn);
        await reply(player, '§e[任务] 用法: §f!quests [daily|weekly|season|all|claim]', replyFn);
    };

    const achievementCurrent = (a, shared) => achievementProgress(a, shared);

    const ACHIEVEMENT_CATEGORY_ORDER = ['探索', '财富', '任务与签到', '生活技能', '集市活动', '成就收集'];
    const ACHIEVEMENT_CATEGORY_ICONS = {
        '探索': 'minecraft:compass', '财富': 'minecraft:emerald', '任务与签到': 'minecraft:book',
        '生活技能': 'minecraft:crafting_table', '集市活动': 'minecraft:chest', '成就收集': 'minecraft:nether_star'
    };
    const groupAchievements = () => {
        const groups = new Map();
        for (const a of ACHIEVEMENTS) {
            const cat = a.category || '其他';
            if (!groups.has(cat)) groups.set(cat, []);
            groups.get(cat).push(a);
        }
        return groups;
    };
    const achievementFieldIcons = {
        mined_blocks: 'minecraft:diamond_pickaxe', mob_kills: 'minecraft:diamond_sword', deaths: 'minecraft:skeleton_skull',
        emeralds_earned: 'minecraft:emerald', distance_meters: 'minecraft:compass', playtime_seconds: 'minecraft:clock',
        signin_streak: 'minecraft:clock', signin_total: 'minecraft:clock', quests_completed_total: 'minecraft:book',
        crafted_total: 'minecraft:crafting_table', pickedup_total: 'minecraft:hopper', traded_total: 'minecraft:emerald',
        fish_total: 'minecraft:fishing_rod', bred_total: 'minecraft:wheat', slept_total: 'minecraft:red_bed',
        shop_buy_total_alltime: 'minecraft:chest', bounty_total_alltime: 'minecraft:paper',
        blindbox_total_alltime: 'minecraft:chest', chest_total_alltime: 'minecraft:chest',
        comebacks_total: 'minecraft:compass', achievements_count: 'minecraft:nether_star'
    };
    const achievementIconOverrides = {
        first_mine: 'minecraft:wooden_pickaxe', first_kill: 'minecraft:iron_sword', first_death: 'minecraft:skeleton_skull',
        first_emerald: 'minecraft:emerald', walk_1km: 'minecraft:compass', signin_7: 'minecraft:clock',
        quests_10: 'minecraft:book', miner_5000: 'minecraft:diamond_pickaxe', hunter_1000: 'minecraft:diamond_sword',
        veteran_50h: 'minecraft:clock', savings_64: 'minecraft:emerald_block', signin_30: 'minecraft:clock'
    };
    const achievementIcon = (a) => achievementIconOverrides[a.id] || achievementFieldIcons[a.field] || 'minecraft:paper';

    const showAchievements = async (player, replyFn, category = '') => {
        await flushStatsForQuests();
        await refreshPlayerKills(player);
        syncPlayerStats(player);
        const newly = await checkAchievements(player, { notify: false });
        const shared = getShared(player);
        const owned = new Set(Array.isArray(shared.achievements) ? shared.achievements : []);
        const groups = groupAchievements();
        const cats = ACHIEVEMENT_CATEGORY_ORDER.filter(c => groups.has(c));
        const activeCat = cats.includes(category) ? category : '';
        if (DIALOG_SUPPORTED) {
            const body = [];
            if (activeCat) {
                const list = groups.get(activeCat) || [];
                const catOwned = list.filter(a => owned.has(a.id)).length;
                body.push(plainLine(`§8我的成就 §8· §a${owned.size}/${ACHIEVEMENTS.length} §8| §6【${activeCat}】 §7${catOwned}/${list.length}`, 340));
                if (newly.length) body.push(plainLine(newly.map(a => `§a[新成就] §b${a.name} §7- ${a.desc}`).join('\n'), 340));
                for (const a of list) {
                    const desc = owned.has(a.id)
                        ? `§a[已达成] §b${a.name} §7- ${a.desc}`
                        : `§8[未达成] §7${a.name} §8- ${a.desc}\n§7进度 ${fmtInt(achievementCurrent(a, shared))}/${fmtInt(a.need)}`;
                    body.push(itemRow(achievementIcon(a), desc, { showTooltip: false, descWidth: 300 }));
                }
                body.push(plainLine('§8成就为纯收集徽章，不影响数值；解锁提示仅自己可见', 340));
            } else {
                body.push(plainLine(`§8我的成就 §8· §a${owned.size}/${ACHIEVEMENTS.length}\n§7完成度 ${makeBar(owned.size, ACHIEVEMENTS.length, 12)}`, 340));
                if (newly.length) body.push(plainLine(newly.map(a => `§a[新成就] §b${a.name} §7- ${a.desc}`).join('\n'), 340));
                for (const cat of cats) {
                    const list = groups.get(cat) || [];
                    const catOwned = list.filter(a => owned.has(a.id)).length;
                    body.push(itemRow(ACHIEVEMENT_CATEGORY_ICONS[cat] || 'minecraft:paper',
                        `§6${cat} §7${catOwned}/${list.length}\n${makeBar(catOwned, list.length, 10)}\n§8点击下方按钮查看该分类成就`,
                        { showTooltip: false, descWidth: 300 }
                    ));
                }
                body.push(plainLine('§8成就为纯收集徽章，不影响数值；点击分类按钮查看详细进度', 340));
            }
            const actions = [];
            cats.forEach((cat, i) => {
                actions.push(dlgTrigger(cat, 140 + i, `查看「${cat}」分类成就`, 155, activeCat === cat ? 'green' : 'yellow'));
            });
            if (activeCat) actions.push(dlgTrigger('成就总览', 10, '返回成就分类总览', 155, 'gray'));
            actions.push(dlgTrigger('我的称号', 11, '查看与切换称号', 155, 'red'));
            actions.push(dlgTrigger('冒险档案', 12, '查看累计数据', 155, 'white'));
            actions.push(dlgTrigger('成长中心', 1, '返回成长中心主菜单', 155, 'gold'));
            const opened = await sendDialog(player, makeDialog({ title: activeCat ? `我的成就 · ${activeCat}` : '我的成就', body, actions, columns: 2 }));
            if (opened) return;
        }
        const lines = [`§6==== §e我的成就 §6· §a${owned.size}/${ACHIEVEMENTS.length} §6====`];
        lines.push(`§7完成度: ${makeBar(owned.size, ACHIEVEMENTS.length, 12)}`);
        for (const a of newly) lines.push(`§a[新成就] §b${a.name} §7- ${a.desc}`);
        const showCats = activeCat ? [activeCat] : cats;
        for (const cat of showCats) {
            const list = groups.get(cat) || [];
            lines.push(`§6【${cat}】 §7${list.filter(a => owned.has(a.id)).length}/${list.length}`);
            for (const a of list) {
                if (owned.has(a.id)) {
                    lines.push(`§a[已达成] §b${a.name} §7- ${a.desc}`);
                } else {
                    const cur = achievementCurrent(a, shared);
                    lines.push(`§8[未达成] §7${a.name} §8- ${a.desc} §7(${fmtInt(cur)}/${fmtInt(a.need)})`);
                }
            }
        }
        lines.push('§8成就为纯收集徽章，不影响数值；解锁提示仅自己可见');
        await replyLines(player, lines, replyFn);
        await sendButtonRow(player, [
            { label: '称号', suggest: '!titles', hover: '查看称号徽章' },
            { label: '成长总览', suggest: '!growth', hover: '返回成长中心总览' },
            { label: '冒险档案', suggest: '!stats', hover: '查看累计数据' }
        ], '§8快捷: !titles ｜ !growth ｜ !stats', replyFn);
    };

    const showProfile = async (player, args, replyFn) => {
        const arg = String((args && args[0]) || '').trim();
        const target = arg || player;
        if (target.toLowerCase() !== String(player).toLowerCase() && !ENABLE_PROFILE_LOOKUP) {
            await reply(player, '§c[档案] 服主已关闭查看其他玩家档案。', replyFn);
            return;
        }
        if (target.toLowerCase() === String(player).toLowerCase()) {
            await flushStatsForQuests();
            await refreshPlayerKills(player);
            syncPlayerStats(player);
            await checkAchievements(player, { notify: false });
        }
        const entry = findProfileEntry(target);
        const shared = getShared(entry.profile ? entry.name : target) || {};
        const hasProfile = !!entry.profile;
        const hasShared = Object.keys(shared).length > 0;
        if (!hasProfile && !hasShared) {
            await reply(player, `§7[档案] 找不到玩家 §e${target} §7的成长数据。`, replyFn);
            return;
        }
        const prof = entry.profile || {};
        const displayName = entry.profile ? entry.name : (shared.name || target);
        const activeTitle = titleById(shared.activeTitle, shared);
        const earned = Number(shared.emeralds_earned) || 0;
        const lines = [
            `§6==== §e玩家档案 §6· §b${displayName} §6====`,
            `§7在线时长: §a${fmtDuration(prof.playSeconds || shared.playtime_seconds || 0)} §8| §7移动距离: §a${fmtDistance(prof.distanceMeters || shared.distance_meters || 0)}`,
            `§7挖掘方块: §a${fmtInt(prof.mined || shared.mined_blocks || 0)} 个 §8| §7击杀生物: §a${fmtInt(prof.kills || shared.mob_kills || 0)} 只 §8| §7阵亡: §a${fmtInt(prof.deaths || shared.deaths || 0)} 次`,
            `§7累计获得${CURRENCY_LABEL}: §a${fmtInt(earned)} 个 §8| §7连续签到: §a${Number(shared.signin_streak) || 0} §7天`,
            `§7赛季活跃: §a${Number(shared.season_activity) || 0} §8| §7成就: §a${Array.isArray(shared.achievements) ? shared.achievements.length : 0}/${ACHIEVEMENTS.length} §8| §7称号: §b${activeTitle ? activeTitle.name : '未佩戴'}`,
            `§8以上为公开成长数据，仅自己可见`
        ];
        await replyLines(player, lines, replyFn);
        await sendButtonRow(player, [
            { label: '排行榜', suggest: '!top', hover: '查看各类排行榜' },
            { label: '成长总览', suggest: '!growth', hover: '返回成长总览' }
        ], '§8快捷: !top ｜ !growth', replyFn);
    };

    const showGrowth = async (player, replyFn) => {
        await flushStatsForQuests();
        if (DIALOG_SUPPORTED) {
            const opened = await tryOpenGrowthDialog(player);
            if (opened) return;
        }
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
        const lines = [
            `§6==== §e玩家成长中心 §6· §b${player} §6====`,
            `§7在线时长: §a${fmtDuration(profile.playSeconds)} §8| §7移动距离: §a${fmtDistance(profile.distanceMeters)}`,
            `§7挖掘方块: §a${fmtInt(profile.mined)} §8| §7击杀生物: §a${fmtInt(profile.kills)} §8| §7阵亡: §a${fmtInt(profile.deaths)}`,
            `§7累计获得${CURRENCY_LABEL}: §a${fmtInt(shared.emeralds_earned)} 个 §8| §7连续签到: §a${Number(shared.signin_streak) || 0} 天 ${todaySigned ? '§a（今日已签）' : '§e（今日未签）'}`,
            `§7每日任务: §a${dailyDone}/${dailyTotal} §8| §7每周任务: §a${Object.keys(weeklyClaimed).length}/4 §8| §7赛季任务: §a${Object.keys(seasonClaimed).length}/4`,
            `§7称号: §b${activeTitle ? activeTitle.name : '未佩戴'} §8| §7成就: §a${Array.isArray(shared.achievements) ? shared.achievements.length : 0}/${ACHIEVEMENTS.length}`,
            `§7在线奖励: §a${Number(shared.online_reward_claimed_today) || 0}/${ONLINE_REWARD_MAX} §7（今日）`
        ];
        if (SHOP_ENABLED) {
            const shopShared = ensureShopDay(player);
            lines.push(`§7今日集市: §a已购 ${Number(shopShared.shop_buy_total) || 0}/${SHOP_DAILY_BUY_LIMIT} §8| §a已售 ${Number(shopShared.shop_sell_total) || 0}/${SHOP_DAILY_SELL_LIMIT} §8| §a卖得 ${Number(shopShared.shop_sell_emeralds) || 0}/${SHOP_DAILY_SELL_EMERALD_CAP}`);
        }
        if (QUEST_CHEST_ENABLED) {
            const cs = questChestState(player);
            lines.push(`§7任务宝箱: §a每日 ${cs.dailyDone}/${cs.dailyNeed}§7（${cs.dailyClaimed ? '已领' : '未领'}） §8| §a每周 ${cs.weeklyDone}/${cs.weeklyNeed}§7（${cs.weeklyClaimed ? '已领' : '未领'}）`);
        }
        if (BOUNTY_ENABLED) {
            const bs = ensureBountyDay(player);
            lines.push(`§7每日委托: §a${Number(bs.bounty_total) || 0}/${BOUNTY_DAILY_LIMIT} §7次（!bounty 查看）`);
        }
        if (typeof ctx.worldBossSummaryLines === 'function') {
            for (const line of ctx.worldBossSummaryLines()) lines.push(line);
        }
        for (const c of (qres.completed || [])) {
            const tag = c.kind === 'challenge' ? '每日挑战' : '每日任务';
            lines.push(`§a[${tag}] §7完成「§b${c.q.label}§7」！已发放 §e${c.reward} 个${CURRENCY_LABEL}`);
        }
        for (const c of (pres.completed || [])) {
            const tag = c.kind === 'week' ? '每周任务' : '赛季任务';
            lines.push(`§a[${tag}] §7完成「§b${c.q.label}§7」！已发放 §e${c.reward} 个${CURRENCY_LABEL}`);
        }
        for (const a of newAch) lines.push(`§a[新成就] §b${a.name} §7- ${a.desc}`);
        for (const t of newTitles) lines.push(`§a[新称号] §b${t.name} §7- ${t.desc}（输入 §f!title ${t.name}§7 佩戴）`);
        lines.push('§8点击下方按钮或输入命令查看详情（所有信息仅自己可见）');
        await replyLines(player, lines, replyFn);
        const buttons = [
            { label: '每日任务', suggest: '!quests', hover: '查看每日任务' },
            { label: '每周任务', suggest: '!quests weekly', hover: '查看每周任务' },
            { label: '赛季任务', suggest: '!quests season', hover: '查看赛季任务' },
            { label: '签到', suggest: '!signin', hover: '每日签到领取绿宝石' },
            { label: '签到日历', suggest: '!calendar', hover: '查看连续签到与月度全勤' },
            { label: '任务宝箱', suggest: '!chest', hover: '查看任务宝箱进度' },
            { label: '每日委托', suggest: '!bounty', hover: '上交物品换取绿宝石' },
            { label: '世界BOSS', suggest: '!boss status', hover: '查看世界BOSS状态' },
            { label: '集市', suggest: '!shop', hover: '查看每日村民集市' },
            { label: '排行', suggest: '!top', hover: '查看排行榜' }
        ];
        await sendButtonRow(player, buttons, '§8快捷: !quests ｜ !quests weekly ｜ !quests season ｜ !signin ｜ !shop ｜ !top', replyFn);
    };

    // ---- 导出到共享上下文 ----
    Object.assign(ctx, { formatMetricCurrent, nextMilestoneInfo, showStats, showMilestones, fmtStat,
        questProgressText, showDailyQuests, showWeeklyQuests, showSeasonQuests, claimQuests,
        showQuests, achievementCurrent, showAchievements, showProfile, showGrowth,
        ACHIEVEMENT_CATEGORY_ORDER });
};
