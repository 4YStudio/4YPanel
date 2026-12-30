/**
 * 玩家成长中心 · 每日/每周/赛季任务 / 签到 / 任务宝箱
 * 由 index.js 按顺序装配；所有状态都在工厂函数内创建，支持多实例互不干扰。
 */

module.exports = (ctx) => {
    // ---- 跨模块引用（ctx 由 index.js 注入） ----
    const AUTO_CLAIM = ctx.AUTO_CLAIM;
    const CURRENCY_LABEL = ctx.CURRENCY_LABEL;
    const DIALOG_SUPPORTED = ctx.DIALOG_SUPPORTED;
    const QUESTS = ctx.QUESTS;
    const QUEST_CHEST_ENABLED = ctx.QUEST_CHEST_ENABLED;
    const QUEST_DAILY_CHEST_EMERALDS = ctx.QUEST_DAILY_CHEST_EMERALDS;
    const QUEST_DAILY_CHEST_NEED = ctx.QUEST_DAILY_CHEST_NEED;
    const QUEST_WEEKLY_CHEST_EMERALDS = ctx.QUEST_WEEKLY_CHEST_EMERALDS;
    const QUEST_WEEKLY_CHEST_NEED = ctx.QUEST_WEEKLY_CHEST_NEED;
    const SEASON_QUESTS = ctx.SEASON_QUESTS;
    const SIGNIN_BASE = ctx.SIGNIN_BASE;
    const SIGNIN_MONTH_BONUS = ctx.SIGNIN_MONTH_BONUS;
    const SIGNIN_MONTH_TARGET = ctx.SIGNIN_MONTH_TARGET;
    const SIGNIN_STREAK_BONUS = ctx.SIGNIN_STREAK_BONUS;
    const SIGNIN_STREAK_EVERY = ctx.SIGNIN_STREAK_EVERY;
    const SIGNIN_STREAK_GIFT_ENABLED = ctx.SIGNIN_STREAK_GIFT_ENABLED;
    const WEEK_QUESTS = ctx.WEEK_QUESTS;
    const awardCurrency = ctx.awardCurrency;
    const checkAchievements = ctx.checkAchievements;
    const dateKey = ctx.dateKey;
    const dlgTrigger = ctx.dlgTrigger;
    const ensureQuestToday = ctx.ensureQuestToday;
    const flushStatsForQuests = ctx.flushStatsForQuests;
    const getDailyChallengeForDay = ctx.getDailyChallengeForDay;
    const getDailyQuestKeys = ctx.getDailyQuestKeys;
    const getProfile = ctx.getProfile;
    const getShared = ctx.getShared;
    const isPlayerOnline = ctx.isPlayerOnline;
    const itemRow = ctx.itemRow;
    const lastKillScore = ctx.lastKillScore;
    const makeBar = ctx.makeBar;
    const makeDialog = ctx.makeDialog;
    const plainLine = ctx.plainLine;
    const readVanillaStats = ctx.readVanillaStats;
    const refreshPlayerKills = ctx.refreshPlayerKills;
    const reply = ctx.reply;
    const replyLines = ctx.replyLines;
    const saveShared = ctx.saveShared;
    const ledgerClaimedMap = ctx.ledgerClaimedMap;
    const ledgerSaveClaimed = ctx.ledgerSaveClaimed;
    const syncPlayerStats = ctx.syncPlayerStats;
    const { scroll } = ctx;
    const seasonKey = ctx.seasonKey;
    const sendDialog = ctx.sendDialog;
    const weekKey = ctx.weekKey;
    const yesterdayKey = ctx.yesterdayKey;

    // 同一玩家并发同步保护（20 秒定时器与界面打开/命令可能同时触发，避免重复判定与重复发奖）
    const playerSyncLocks = new Map();
    const withPlayerSyncLock = (player, task) => {
        const key = String(player || '').toLowerCase();
        const prev = playerSyncLocks.get(key) || Promise.resolve();
        const next = prev.catch(() => {}).then(task);
        const settled = next.catch(() => {});
        playerSyncLocks.set(key, settled);
        settled.finally(() => {
            if (playerSyncLocks.get(key) === settled) playerSyncLocks.delete(key);
        });
        return next;
    };

    // ==================== 每日任务同步 ====================
    const syncQuestsLocked = async (player, { notify = true, replyFn = null, forceClaim = false } = {}) => {
        if (!player || !scroll.playerData) return { profile: {}, progress: {}, keys: [], challenge: null, completed: [] };
        await refreshPlayerKills(player);
        const qp = ensureQuestToday(player);
        const stats = readVanillaStats(player);
        const prof = getProfile(player);
        const minedTotal = Math.max(Number(stats && stats.mined) || 0, Number(prof.mined) || 0);
        const mine = Math.max(0, minedTotal - (Number(qp.quest_base_mined) || 0));
        // 击杀进度：优先用记分板增量（统计文件只在退出/保存时写盘，存在数分钟延迟，
        // 直接做差会出现“进服瞬间已完成”或 flush 时突然跳变）
        const killKey = String(player || '').toLowerCase();
        const rawKillScore = lastKillScore.has(killKey) ? Number(lastKillScore.get(killKey)) : null;
        let kill;
        if (rawKillScore !== null && Number.isFinite(rawKillScore)) {
            let baseScore = Number(qp.quest_base_kill_score);
            if (!Number.isFinite(baseScore) || rawKillScore < baseScore) {
                // 当天还没有分数基线，或目标被重建（分数回绕）：以当前分数为新基线
                baseScore = rawKillScore;
                saveShared(player, { quest_base_kill_score: baseScore });
            }
            kill = Math.max(0, rawKillScore - baseScore);
        } else {
            kill = stats
                ? Math.max(0, stats.kills - (Number(qp.quest_base_kills) || 0))
                : Math.max(0, (Number(prof.kills) || 0) - (Number(qp.quest_base_kills) || 0));
        }
        const play = Math.max(0, Number(qp.quest_play_today_seconds) || 0);
        // 移动距离：档案实时增量与原版统计文件取较大值，避免统计文件口径更高时基线压住进度永远为 0
        const distanceTotal = Math.max(Number(prof.distanceMeters) || 0, Number(stats && stats.distanceMeters) || 0);
        let baseDistance = Number(qp.quest_base_distance);
        if (!Number.isFinite(baseDistance)) baseDistance = distanceTotal;
        if (stats && baseDistance > distanceTotal) {
            baseDistance = distanceTotal;
            qp.quest_base_distance = baseDistance;
            saveShared(player, { quest_base_distance: baseDistance });
        }
        const distance = Math.max(0, distanceTotal - baseDistance);
        const baseExtra = (qp.quest_base_extra && typeof qp.quest_base_extra === 'object') ? qp.quest_base_extra : {};
        const extraDelta = (field, statField) => stats
            ? Math.max(0, (Number(stats[statField]) || 0) - (Number(baseExtra[field]) || 0))
            : 0;
        const craft = extraDelta('craft', 'crafted');
        const pickup = extraDelta('pickup', 'pickedUp');
        const trade = extraDelta('trade', 'traded');
        const fish = extraDelta('fish', 'fishCaught');
        const breed = extraDelta('breed', 'animalsBred');
        const sleep = extraDelta('sleep', 'slept');
        const progress = { mine, kill, play, distance, craft, pickup, trade, fish, breed, sleep };
        const dayKey = qp.quest_date || dateKey();
        const keys = getDailyQuestKeys(dayKey);
        const challenge = getDailyChallengeForDay(dayKey, keys);
        const claimed = { ...(qp.quest_claimed || {}) };
        const ledgerDaily = typeof ledgerClaimedMap === 'function' ? (ledgerClaimedMap(player, 'daily', dayKey) || {}) : {};
        let restoredDaily = false;
        for (const k of Object.keys(ledgerDaily)) {
            if (ledgerDaily[k] && !claimed[k]) { claimed[k] = true; restoredDaily = true; }
        }
        const completed = [];
        const canClaim = isPlayerOnline(player) && (AUTO_CLAIM || forceClaim);
        if (canClaim) {
            for (const key of keys) {
                const q = QUESTS[key];
                if (!q) continue;
                const cur = progress[key] || 0;
                const target = key === 'play' ? q.targetSeconds : q.target;
                if (cur >= target && !claimed[key]) {
                    if (await awardCurrency(player, q.reward)) {
                        claimed[key] = true;
                        completed.push({ kind: 'daily', key, q, reward: q.reward });
                    }
                }
            }
            if (challenge && !claimed.challenge) {
                const cur = progress[challenge.baseKey] || 0;
                if (cur >= challenge.target) {
                    if (await awardCurrency(player, challenge.reward)) {
                        claimed.challenge = true;
                        completed.push({
                            kind: 'challenge', key: 'challenge', baseKey: challenge.baseKey,
                            q: { label: challenge.label, reward: challenge.reward }, reward: challenge.reward
                        });
                    }
                }
            }
        }
        const ledgerDailyMissing = Object.keys(claimed).some(k => claimed[k] && !ledgerDaily[k]);
        let newAchievements = [];
        if (completed.length || restoredDaily) {
            const patch = { quest_claimed: claimed };
            if (completed.length) patch.quests_completed_total = (Number(qp.quests_completed_total) || 0) + completed.length;
            saveShared(player, patch);
        }
        if (typeof ledgerSaveClaimed === 'function' && (completed.length || restoredDaily || ledgerDailyMissing)) {
            ledgerSaveClaimed(player, 'daily', dayKey, claimed);
        }
        if (completed.length) {
            if (notify) {
                for (const { q, kind } of completed) {
                    const tag = kind === 'challenge' ? '每日挑战' : '每日任务';
                    await reply(player, `§a[${tag}] §7完成「§b${q.label}§7」！已发放 §e${q.reward} 个${CURRENCY_LABEL}§a（实物奖励）。`, replyFn);
                }
            }
            newAchievements = await checkAchievements(player, { notify, replyFn });
        }
        return { profile: { ...qp, quest_claimed: claimed }, progress, keys, challenge, completed, newAchievements };
    };
    const syncQuests = (player, options = {}) => withPlayerSyncLock(player, () => syncQuestsLocked(player, options));

    // 每周 / 赛季任务与进度（基于累计数据差值）
    const ensurePeriodBaselines = (player) => {
        if (!player || !scroll.playerData) return {};
        const shared = getShared(player);
        const prof = getProfile(player);
        const stats = readVanillaStats(player);
        const totals = {
            play: Number(prof.playSeconds) || 0,
            distance: Number(prof.distanceMeters) || 0,
            mined: Math.max(Number(stats && stats.mined) || 0, Number(prof.mined) || 0),
            kills: stats ? stats.kills : (Number(prof.kills) || 0)
        };
        const patch = {};
        const todayKills = (shared.quest_date === dateKey() && Number.isFinite(Number(shared.quest_base_kills)))
            ? Math.max(0, totals.kills - (Number(shared.quest_base_kills) || 0))
            : 0;
        const wk = weekKey();
        if (shared.week_key !== wk) {
            Object.assign(patch, {
                week_key: wk,
                week_base_play: totals.play,
                week_base_distance: totals.distance,
                week_base_mined: totals.mined,
                week_base_kills: Math.max(0, totals.kills - todayKills),
                week_claimed: {}
            });
        }
        const sk = seasonKey();
        if (shared.season_key !== sk) {
            Object.assign(patch, {
                season_key: sk,
                season_base_play: totals.play,
                season_base_distance: totals.distance,
                season_base_mined: totals.mined,
                season_base_kills: Math.max(0, totals.kills - todayKills),
                season_claimed: {}
            });
        }
        // 兼容旧版击杀锚点高估导致的历史基线：基线大于当前累计击杀时修正，
        // 并把今天已完成的任务击杀计入本周/本赛季，避免周/赛季进度卡在 0
        if (shared.week_key === wk && Number(shared.week_base_kills) > totals.kills) {
            patch.week_base_kills = Math.max(0, totals.kills - todayKills);
        }
        if (shared.season_key === sk && Number(shared.season_base_kills) > totals.kills) {
            patch.season_base_kills = Math.max(0, totals.kills - todayKills);
        }
        if (Object.keys(patch).length) {
            saveShared(player, patch);
            return { ...shared, ...patch, _totals: totals };
        }
        return { ...shared, _totals: totals };
    };

    const syncPeriodicProgressLocked = async (player, { notify = true, replyFn = null, forceClaim = false, scope = 'all' } = {}) => {
        if (!player || !scroll.playerData) return { shared: {}, week: {}, season: {}, completed: [] };
        await refreshPlayerKills(player);
        const shared = ensurePeriodBaselines(player);
        const totals = shared._totals || {};
        const week = {
            play: Math.max(0, (Number(totals.play) || 0) - (Number(shared.week_base_play) || 0)),
            distance: Math.max(0, (Number(totals.distance) || 0) - (Number(shared.week_base_distance) || 0)),
            mined: Math.max(0, (Number(totals.mined) || 0) - (Number(shared.week_base_mined) || 0)),
            kills: Math.max(0, (Number(totals.kills) || 0) - (Number(shared.week_base_kills) || 0))
        };
        const season = {
            play: Math.max(0, (Number(totals.play) || 0) - (Number(shared.season_base_play) || 0)),
            distance: Math.max(0, (Number(totals.distance) || 0) - (Number(shared.season_base_distance) || 0)),
            mined: Math.max(0, (Number(totals.mined) || 0) - (Number(shared.season_base_mined) || 0)),
            kills: Math.max(0, (Number(totals.kills) || 0) - (Number(shared.season_base_kills) || 0))
        };
        const weekClaimed = { ...(shared.week_claimed || {}) };
        const seasonClaimed = { ...(shared.season_claimed || {}) };
        const wkNow = weekKey();
        const skNow = seasonKey();
        const ledgerWeek = (shared.week_key === wkNow && typeof ledgerClaimedMap === 'function')
            ? (ledgerClaimedMap(player, 'week', wkNow) || {}) : {};
        const ledgerSeason = (shared.season_key === skNow && typeof ledgerClaimedMap === 'function')
            ? (ledgerClaimedMap(player, 'season', skNow) || {}) : {};
        let restoredWeek = false;
        let restoredSeason = false;
        for (const k of Object.keys(ledgerWeek)) {
            if (ledgerWeek[k] && !weekClaimed[k]) { weekClaimed[k] = true; restoredWeek = true; }
        }
        for (const k of Object.keys(ledgerSeason)) {
            if (ledgerSeason[k] && !seasonClaimed[k]) { seasonClaimed[k] = true; restoredSeason = true; }
        }
        const completed = [];
        const canClaim = isPlayerOnline(player) && (AUTO_CLAIM || forceClaim);
        if (canClaim && (scope === 'all' || scope === 'week')) {
            for (const key of ['play', 'mine', 'kill', 'distance']) {
                const q = WEEK_QUESTS[key];
                if (!q) continue;
                const cur = key === 'play' ? week.play : key === 'mine' ? week.mined : key === 'kill' ? week.kills : week.distance;
                const target = key === 'play' ? q.targetSeconds : q.target;
                if (cur >= target && !weekClaimed[key]) {
                    if (await awardCurrency(player, q.reward)) {
                        weekClaimed[key] = true;
                        completed.push({ kind: 'week', key, q, reward: q.reward });
                    }
                }
            }
        }
        if (canClaim && (scope === 'all' || scope === 'season')) {
            for (const key of ['play', 'mine', 'kill', 'distance']) {
                const q = SEASON_QUESTS[key];
                if (!q) continue;
                const cur = key === 'play' ? season.play : key === 'mine' ? season.mined : key === 'kill' ? season.kills : season.distance;
                const target = key === 'play' ? q.targetSeconds : q.target;
                if (cur >= target && !seasonClaimed[key]) {
                    if (await awardCurrency(player, q.reward)) {
                        seasonClaimed[key] = true;
                        completed.push({ kind: 'season', key, q, reward: q.reward });
                    }
                }
            }
        }
        const seasonActivity = Math.round((season.play / 60) + (season.distance / 100) + season.mined + season.kills * 3);
        const patch = {
            week_play_seconds: Math.round(week.play),
            week_distance_meters: Math.round(week.distance),
            week_mined_blocks: Math.round(week.mined),
            week_kill_count: Math.round(week.kills),
            season_play_seconds: Math.round(season.play),
            season_distance_meters: Math.round(season.distance),
            season_mined_blocks: Math.round(season.mined),
            season_kill_count: Math.round(season.kills),
            season_activity: seasonActivity,
            last_seen_at: Date.now()
        };
        const restoredPeriod = restoredWeek || restoredSeason;
        if (completed.length || restoredPeriod) {
            patch.week_claimed = weekClaimed;
            patch.season_claimed = seasonClaimed;
            if (completed.length) patch.quests_completed_total = (Number(shared.quests_completed_total) || 0) + completed.length;
        }
        saveShared(player, patch);
        if (typeof ledgerSaveClaimed === 'function') {
            const weekLedgerMissing = Object.keys(weekClaimed).some(k => weekClaimed[k] && !ledgerWeek[k]);
            const seasonLedgerMissing = Object.keys(seasonClaimed).some(k => seasonClaimed[k] && !ledgerSeason[k]);
            if (shared.week_key === wkNow && (restoredWeek || completed.some(c => c.kind === 'week') || weekLedgerMissing)) {
                ledgerSaveClaimed(player, 'week', wkNow, weekClaimed);
            }
            if (shared.season_key === skNow && (restoredSeason || completed.some(c => c.kind === 'season') || seasonLedgerMissing)) {
                ledgerSaveClaimed(player, 'season', skNow, seasonClaimed);
            }
        }
        let newAchievements = [];
        if (completed.length) {
            if (notify) {
                for (const c of completed) {
                    const tag = c.kind === 'week' ? '每周任务' : '赛季任务';
                    await reply(player, `§a[${tag}] §7完成「§b${c.q.label}§7」！已发放 §e${c.reward} 个${CURRENCY_LABEL}§a（实物奖励）。`, replyFn);
                }
            }
            newAchievements = await checkAchievements(player, { notify, replyFn });
        }
        return { shared: { ...shared, ...patch }, week, season, completed, newAchievements };
    };
    const syncPeriodicProgress = (player, options = {}) => withPlayerSyncLock(player, () => syncPeriodicProgressLocked(player, options));

    // ==================== 每日签到 ====================
    const signinHistoryMarks = (shared) => {
        const hist = new Set(Array.isArray(shared && shared.signin_history) ? shared.signin_history : []);
        const marks = [];
        for (let i = 6; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            const key = dateKey(d);
            marks.push(hist.has(key) ? `§a${key.slice(5)}▣` : `§8${key.slice(5)}▢`);
        }
        return marks.join(' §7');
    };

    const signinMonthDays = (shared) => (shared && shared.signin_month_key === dateKey().slice(0, 7) ? (Number(shared.signin_month_days) || 0) : 0);

    const buildSigninCalendarBody = (player) => {
        const shared = getShared(player);
        const todaySigned = shared.signin_date === dateKey();
        const streak = Number(shared.signin_streak) || 0;
        const days = signinMonthDays(shared);
        const body = [
            itemRow('minecraft:clock',
                `§e连续签到 §a${streak} §e天 ${todaySigned ? '§a（今日已签）' : '§e（今日未签）'}\n§7最近 7 天: ${signinHistoryMarks(shared)}\n§7累计签到 §a${Number(shared.signin_total) || 0} §7天`
            )
        ];
        if (SIGNIN_MONTH_TARGET > 0) {
            body.push(itemRow('minecraft:chest',
                `§6月度全勤 §a${days}§7/${SIGNIN_MONTH_TARGET} ${makeBar(days, SIGNIN_MONTH_TARGET, 10)}\n§7本月再签到 §e${Math.max(0, SIGNIN_MONTH_TARGET - days)} §7天可领取 §a${SIGNIN_MONTH_BONUS} §7个${CURRENCY_LABEL}`
            ));
        }
        const nextBonus = SIGNIN_STREAK_EVERY > 0 ? (streak % SIGNIN_STREAK_EVERY === 0 ? SIGNIN_STREAK_EVERY : SIGNIN_STREAK_EVERY - (streak % SIGNIN_STREAK_EVERY)) : 0;
        body.push(plainLine(`§7每日签到 §e${SIGNIN_BASE}§7 个${CURRENCY_LABEL}${SIGNIN_STREAK_EVERY > 0 ? `；每连续 ${SIGNIN_STREAK_EVERY} 天额外 §e${SIGNIN_STREAK_BONUS}§7 个${CURRENCY_LABEL}` : ''}`, 340));
        if (SIGNIN_STREAK_EVERY > 0 && nextBonus > 0) body.push(plainLine(`§8再连续签到 ${nextBonus} 天可获得连续奖励${SIGNIN_STREAK_GIFT_ENABLED ? '（另附面包 ×8）' : ''}`, 340));
        return body;
    };

    const signinDialogActions = () => ([
        dlgTrigger('立即签到', 8, '领取今日签到奖励', 155, 'green'),
        dlgTrigger('任务宝箱', 16, '查看任务宝箱', 155, 'gold'),
        dlgTrigger('成长中心', 1, '返回成长中心', 155, 'aqua')
    ]);

    const showSigninCalendar = async (player, replyFn) => {
        if (DIALOG_SUPPORTED) {
            const opened = await sendDialog(player, makeDialog({ title: '签到日历', body: buildSigninCalendarBody(player), actions: signinDialogActions(), columns: 3 }));
            if (opened) return true;
        }
        const shared = getShared(player);
        const lines = [
            '§6==== §e签到日历 §6====',
            `§7连续签到: §a${Number(shared.signin_streak) || 0} §7天 ${shared.signin_date === dateKey() ? '§a（今日已签）' : '§e（今日未签）'}`,
            `§7最近 7 天: ${signinHistoryMarks(shared)}`,
            `§7累计签到: §a${Number(shared.signin_total) || 0} §7天`
        ];
        if (SIGNIN_MONTH_TARGET > 0) lines.push(`§7月度全勤: §a${signinMonthDays(shared)}§7/${SIGNIN_MONTH_TARGET} ${makeBar(signinMonthDays(shared), SIGNIN_MONTH_TARGET, 10)} §8奖励 ${SIGNIN_MONTH_BONUS} 个${CURRENCY_LABEL}`);
        lines.push('§8输入 §f!signin §8领取今日奖励');
        await replyLines(player, lines, replyFn);
        return false;
    };

    const claimSignin = async (player, replyFn, options = {}) => {
        if (!player || !scroll.playerData) {
            await reply(player, '§c[签到] 玩家档案模块不可用。', replyFn);
            return;
        }
        const today = dateKey();
        const p = getShared(player);
        const last = String(p.signin_date || '');
        if (last === today) {
            const msg = `§e[签到] §7今天已经签到过啦（已连续 §a${Number(p.signin_streak) || 0} §7天）。`;
            if (options.openDialog && DIALOG_SUPPORTED) {
                const body = [
                    plainLine(msg, 340),
                    ...buildSigninCalendarBody(player)
                ];
                const actions = [
                    dlgTrigger('任务宝箱', 16, '查看任务宝箱', 155, 'gold'),
                    dlgTrigger('成长中心', 1, '返回成长中心', 155, 'gold'),
                    dlgTrigger('每日任务', 3, '查看今日任务', 155, 'aqua')
                ];
                const opened = await sendDialog(player, makeDialog({ title: '每日签到', body, actions, columns: 2 }));
                if (opened) return;
            }
            await reply(player, msg, replyFn);
            return;
        }
        const streak = last === yesterdayKey() ? (Number(p.signin_streak) || 0) + 1 : 1;
        let reward = SIGNIN_BASE;
        let bonus = 0;
        if (SIGNIN_STREAK_EVERY > 0 && streak % SIGNIN_STREAK_EVERY === 0) { bonus = SIGNIN_STREAK_BONUS; reward += bonus; }
        if (!(await awardCurrency(player, reward))) {
            await reply(player, '§c[签到] 发放奖励失败，请稍后再试（本次未记为已签到）。', replyFn);
            return;
        }
        const history = (Array.isArray(p.signin_history) ? p.signin_history.slice() : []).filter(d => d !== today);
        history.push(today);
        if (history.length > 31) history.splice(0, history.length - 31);
        const monthKey = today.slice(0, 7);
        const monthDays = (p.signin_month_key === monthKey ? (Number(p.signin_month_days) || 0) : 0) + 1;
        const patch = {
            signin_date: today,
            signin_streak: streak,
            signin_total: (Number(p.signin_total) || 0) + 1,
            signin_last_reward: reward,
            signin_history: history,
            signin_month_key: monthKey,
            signin_month_days: monthDays
        };
        let monthBonus = 0;
        if (SIGNIN_MONTH_TARGET > 0 && monthDays >= SIGNIN_MONTH_TARGET && p.signin_month_bonus_month !== monthKey) {
            if (await awardCurrency(player, SIGNIN_MONTH_BONUS)) {
                monthBonus = SIGNIN_MONTH_BONUS;
                patch.signin_month_bonus_month = monthKey;
                reward += monthBonus;
            }
        }
        if (bonus > 0 && SIGNIN_STREAK_GIFT_ENABLED) {
            try { await scroll.players.give(player, 'minecraft:bread', 8); } catch (_) {}
        }
        saveShared(player, patch);
        const nextBonus = SIGNIN_STREAK_EVERY > 0 ? (streak % SIGNIN_STREAK_EVERY === 0 ? SIGNIN_STREAK_EVERY : SIGNIN_STREAK_EVERY - (streak % SIGNIN_STREAK_EVERY)) : 0;
        if (options.openDialog && DIALOG_SUPPORTED) {
            await checkAchievements(player, { notify: false });
            const calendar = buildSigninCalendarBody(player);
            const body = [
                itemRow('minecraft:emerald',
                    `§a签到成功！\n§7连续签到 §e${streak} §7天\n§7获得 §e${reward} 个${CURRENCY_LABEL}${bonus > 0 ? `（含连续奖励 +${bonus}）` : ''}\n§7累计获得 §e${Number(getShared(player).emeralds_earned) || 0} 个${CURRENCY_LABEL}${SIGNIN_STREAK_EVERY > 0 && nextBonus > 0 ? `\n§8再连续签到 ${nextBonus} 天可额外获得 ${SIGNIN_STREAK_BONUS} 个${CURRENCY_LABEL}` : ''}`
                ),
                ...calendar.slice(1),
                plainLine(monthBonus > 0 ? `§6月度全勤奖励 +${monthBonus} 个${CURRENCY_LABEL} §8| §7奖励已发放到背包` : '§8奖励已发放到背包', 340)
            ];
            const actions = [
                dlgTrigger('任务宝箱', 16, '查看任务宝箱', 155, 'gold'),
                dlgTrigger('每日任务', 3, '查看今日任务', 155, 'aqua'),
                dlgTrigger('成长中心', 1, '返回成长中心', 155, 'gold')
            ];
            const opened = await sendDialog(player, makeDialog({ title: '每日签到', body, actions, columns: 2 }));
            if (opened) return;
        }
        await reply(player, `§6[每日签到] §a签到成功！已连续签到 §e${streak} §a天。`, replyFn);
        await reply(player, `§7获得实物奖励: §e${reward} 个${CURRENCY_LABEL}§7（已发放到背包${bonus ? `，含连续 ${SIGNIN_STREAK_EVERY} 天额外奖励 +${bonus}` : ''}）`, replyFn);
        if (SIGNIN_STREAK_EVERY > 0 && nextBonus > 0) {
            await reply(player, `§8再连续签到 ${nextBonus} 天可额外获得 ${SIGNIN_STREAK_BONUS} 个${CURRENCY_LABEL}`, replyFn);
        }
        await reply(player, `§7当前累计获得: §e${Number(getShared(player).emeralds_earned) || 0} §7个${CURRENCY_LABEL}`, replyFn);
        await checkAchievements(player, { notify: true, replyFn });
    };

    // ==================== 任务宝箱 ====================
    const questChestState = (player) => {
        const shared = getShared(player);
        const claimed = shared.quest_claimed || {};
        const dayKeyStr = shared.quest_date || dateKey();
        const keys = getDailyQuestKeys(dayKeyStr);
        const challenge = getDailyChallengeForDay(dayKeyStr, keys);
        const dailyDone = keys.filter(k => claimed[k]).length + (challenge && claimed.challenge ? 1 : 0);
        const weekClaimed = shared.week_claimed || {};
        const weeklyDone = ['play', 'mine', 'kill', 'distance'].filter(k => weekClaimed[k]).length;
        return {
            dailyDone,
            dailyNeed: QUEST_DAILY_CHEST_NEED,
            dailyReward: QUEST_DAILY_CHEST_EMERALDS,
            dailyClaimed: shared.quest_chest_daily_date === dateKey(),
            weeklyDone,
            weeklyNeed: QUEST_WEEKLY_CHEST_NEED,
            weeklyReward: QUEST_WEEKLY_CHEST_EMERALDS,
            weeklyClaimed: shared.quest_chest_week_key === weekKey()
        };
    };

    const claimQuestChests = async (player, replyFn, options = {}) => {
        if (!QUEST_CHEST_ENABLED) {
            await reply(player, '§7[任务宝箱] 任务宝箱当前未启用。', replyFn);
            return;
        }
        await flushStatsForQuests();
        syncPlayerStats(player);
        await syncQuests(player, { notify: false }).catch(() => {});
        await syncPeriodicProgress(player, { notify: false, scope: 'week' }).catch(() => {});
        const st = questChestState(player);
        const beforeShared = getShared(player);
        const patch = {};
        const gained = [];
        if (!st.dailyClaimed && st.dailyDone >= st.dailyNeed) {
            if (await awardCurrency(player, st.dailyReward)) {
                patch.quest_chest_daily_date = dateKey();
                gained.push({ label: '每日任务宝箱', reward: st.dailyReward, icon: 'minecraft:chest' });
            }
        }
        if (!st.weeklyClaimed && st.weeklyDone >= st.weeklyNeed) {
            if (await awardCurrency(player, st.weeklyReward)) {
                patch.quest_chest_week_key = weekKey();
                gained.push({ label: '每周任务宝箱', reward: st.weeklyReward, icon: 'minecraft:ender_chest' });
            }
        }
        if (gained.length) {
            patch.chest_total_alltime = (Number(beforeShared.chest_total_alltime) || 0) + gained.length;
        }
        if (Object.keys(patch).length) saveShared(player, patch);
        const after = questChestState(player);
        if (gained.length) await checkAchievements(player, { notify: false });
        if (options.openDialog && DIALOG_SUPPORTED) {
            const body = [];
            if (gained.length) {
                for (const g of gained) body.push(itemRow(g.icon, `§a${g.label} 已开启！\n§7获得 §e${g.reward} §7个${CURRENCY_LABEL}`, { showTooltip: false, descWidth: 300 }));
            } else {
                body.push(plainLine('§7暂无可领取的任务宝箱，继续完成任务吧。', 340));
            }
            body.push(plainLine(`§7每日宝箱 §a${after.dailyDone}/${after.dailyNeed} §8| §7每周宝箱 §a${after.weeklyDone}/${after.weeklyNeed}`, 340));
            const actions = [
                dlgTrigger('每日任务', 3, '查看今日任务', 155, 'aqua'),
                dlgTrigger('成长中心', 1, '返回成长中心', 155, 'gold')
            ];
            const opened = await sendDialog(player, makeDialog({ title: gained.length ? '任务宝箱已开启' : '任务宝箱', body, actions, columns: 2 }));
            if (opened) return;
        }
        if (!gained.length) {
            await reply(player, `§7[任务宝箱] 暂无可领取的宝箱（每日 ${after.dailyDone}/${after.dailyNeed}、每周 ${after.weeklyDone}/${after.weeklyNeed}）。`, replyFn);
            return;
        }
        for (const g of gained) await reply(player, `§a[任务宝箱] §7开启「§b${g.label}§7」获得 §e${g.reward} §7个${CURRENCY_LABEL}。`, replyFn);
        await checkAchievements(player, { notify: true, replyFn });
    };

    const showQuestChests = async (player, args, replyFn) => {
        if (!QUEST_CHEST_ENABLED) {
            await reply(player, '§7[任务宝箱] 任务宝箱当前未启用。', replyFn);
            return;
        }
        const mode = String((args && args[0]) || '').trim().toLowerCase();
        if (/^(claim|领取|开|开启)$/.test(mode)) return claimQuestChests(player, replyFn, { openDialog: DIALOG_SUPPORTED });
        await flushStatsForQuests();
        syncPlayerStats(player);
        await syncQuests(player, { notify: false });
        await syncPeriodicProgress(player, { notify: false, scope: 'week' }).catch(() => {});
        const st = questChestState(player);
        if (DIALOG_SUPPORTED) {
            const body = [
                itemRow('minecraft:chest',
                    `§6每日任务宝箱\n§7进度 §a${st.dailyDone}§7/${st.dailyNeed} ${makeBar(st.dailyDone, st.dailyNeed, 10)}\n§7奖励 §e${st.dailyReward} §7个${CURRENCY_LABEL}\n§7状态: ${st.dailyClaimed ? '§a已领取' : (st.dailyDone >= st.dailyNeed ? '§e可领取' : '§7进行中')}`,
                    { showTooltip: false, descWidth: 300 }
                ),
                itemRow('minecraft:ender_chest',
                    `§6每周任务宝箱\n§7进度 §a${st.weeklyDone}§7/${st.weeklyNeed} ${makeBar(st.weeklyDone, st.weeklyNeed, 10)}\n§7奖励 §e${st.weeklyReward} §7个${CURRENCY_LABEL}\n§7状态: ${st.weeklyClaimed ? '§a已领取' : (st.weeklyDone >= st.weeklyNeed ? '§e可领取' : '§7进行中')}`,
                    { showTooltip: false, descWidth: 300 }
                ),
                plainLine('§8完成任务后宝箱进度自动累计，点击下方领取', 340)
            ];
            const actions = [
                dlgTrigger('开启宝箱', 18, '领取已满足条件的任务宝箱', 155, 'green'),
                dlgTrigger('每日任务', 3, '查看今日任务', 155, 'aqua'),
                dlgTrigger('成长中心', 1, '返回成长中心', 155, 'gold')
            ];
            const opened = await sendDialog(player, makeDialog({ title: '任务宝箱', body, actions, columns: 2 }));
            if (opened) return;
        }
        await replyLines(player, [
            '§6==== §e任务宝箱 §6====',
            `§7每日宝箱: §a${st.dailyDone}§7/${st.dailyNeed} ${makeBar(st.dailyDone, st.dailyNeed, 10)} §8奖励 ${st.dailyReward} 个${CURRENCY_LABEL} §7${st.dailyClaimed ? '§a已领取' : (st.dailyDone >= st.dailyNeed ? '§e可领取' : '进行中')}`,
            `§7每周宝箱: §a${st.weeklyDone}§7/${st.weeklyNeed} ${makeBar(st.weeklyDone, st.weeklyNeed, 10)} §8奖励 ${st.weeklyReward} 个${CURRENCY_LABEL} §7${st.weeklyClaimed ? '§a已领取' : (st.weeklyDone >= st.weeklyNeed ? '§e可领取' : '进行中')}`,
            '§8输入 §f!chest claim §8领取已满足条件的宝箱'
        ], replyFn);
    };

    // ---- 导出到共享上下文 ----
    Object.assign(ctx, { syncQuests, ensurePeriodBaselines, syncPeriodicProgress, signinHistoryMarks,
        signinMonthDays, buildSigninCalendarBody, signinDialogActions, showSigninCalendar,
        claimSignin, questChestState, claimQuestChests, showQuestChests });
};
