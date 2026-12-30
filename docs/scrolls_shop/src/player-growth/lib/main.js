/**
 * 玩家成长中心 · 事件 / 定时任务 / 命令注册 / 生命周期
 * 由 index.js 按顺序装配；所有状态都在工厂函数内创建，支持多实例互不干扰。
 */

module.exports = (ctx) => {
    // ---- 跨模块引用（ctx 由 index.js 注入） ----
    const COMEBACK_BREAD = ctx.COMEBACK_BREAD;
    const COMEBACK_DAYS = ctx.COMEBACK_DAYS;
    const COMEBACK_EMERALDS = ctx.COMEBACK_EMERALDS;
    const COMEBACK_ENABLED = ctx.COMEBACK_ENABLED;
    const CURRENCY_LABEL = ctx.CURRENCY_LABEL;
    const ENGINE_TITLE_PREFIX_SAFE = ctx.ENGINE_TITLE_PREFIX_SAFE;
    const KILL_OBJECTIVE = ctx.KILL_OBJECTIVE;
    const TITLES = ctx.TITLES;
    const TITLE_CHECK_MS = ctx.TITLE_CHECK_MS;
    const UI_OBJECTIVE = ctx.UI_OBJECTIVE;
    const accumulatePlayerPlaytime = ctx.accumulatePlayerPlaytime;
    const accumulatePlaytime = ctx.accumulatePlaytime;
    const applyTitle = ctx.applyTitle;
    const awardCurrency = ctx.awardCurrency;
    const checkAchievements = ctx.checkAchievements;
    const checkMilestones = ctx.checkMilestones;
    const claimSignin = ctx.claimSignin;
    const dialogActiveUntil = ctx.dialogActiveUntil;
    const ensureKillObjective = ctx.ensureKillObjective;
    const ensureQuestToday = ctx.ensureQuestToday;
    const ensureTeams = ctx.ensureTeams;
    const getProfile = ctx.getProfile;
    const getShared = ctx.getShared;
    const flushStatsForQuests = ctx.flushStatsForQuests;
    const handleShopCommand = ctx.handleShopCommand;
    const handleTitleSelect = ctx.handleTitleSelect;
    const isPlayerOnline = ctx.isPlayerOnline;
    const lastDimension = ctx.lastDimension;
    const lastPosition = ctx.lastPosition;
    const markDirty = ctx.markDirty;
    const mirrorProfileToShared = ctx.mirrorProfileToShared;
    const onlineSet = ctx.onlineSet;
    const pollDialogTriggers = ctx.pollDialogTriggers;
    const queryPositions = ctx.queryPositions;
    const refreshOnline = ctx.refreshOnline;
    const refreshOnlineAsync = ctx.refreshOnlineAsync;
    const setServerRunning = ctx.setServerRunning;
    const refreshPlayerKills = ctx.refreshPlayerKills;
    const reply = ctx.reply;
    const resetDialogBridge = ctx.resetDialogBridge;
    const resetTeamsReady = ctx.resetTeamsReady;
    const resolveStatsFile = ctx.resolveStatsFile;
    const saveProfiles = ctx.saveProfiles;
    const saveShared = ctx.saveShared;
    const { scroll } = ctx;
    const sessionLastTick = ctx.sessionLastTick;
    const showAchievements = ctx.showAchievements;
    const showBounties = ctx.showBounties;
    const showGrowth = ctx.showGrowth;
    const showMilestones = ctx.showMilestones;
    const showProfile = ctx.showProfile;
    const showQuestChests = ctx.showQuestChests;
    const showQuests = ctx.showQuests;
    const showSigninCalendar = ctx.showSigninCalendar;
    const showStats = ctx.showStats;
    const showTitles = ctx.showTitles;
    const showTop = ctx.showTop;
    const syncPeriodicProgress = ctx.syncPeriodicProgress;
    const syncPlayerStats = ctx.syncPlayerStats;
    const syncQuests = ctx.syncQuests;
    const titleById = ctx.titleById;
    const unlockTitles = ctx.unlockTitles;

    const playerNameOf = (p) => (p && typeof p === 'object' ? (p.name || '') : String(p || ''));

    // ==================== 事件 ====================
    scroll.events.on('player.join', async (ev) => {
        const player = playerNameOf(ev && ev.player);
        if (!player) return;
        onlineSet.add(player);
        if (ctx.serverRunning()) {
            try {
                if (scroll.capabilities.has('scoreboard.write')) {
                    await scroll.world.scoreboard.setScore(UI_OBJECTIVE, player, 0);
                }
                if (!ENGINE_TITLE_PREFIX_SAFE && scroll.capabilities.has('teams.write')) {
                    await scroll.world.teams.leave(player);
                }
            } catch (_) {}
        }
        sessionLastTick.set(player, Date.now());
        refreshOnlineAsync().catch(() => {});
        const profile = getProfile(player);
        profile.sessions++;
        profile.updatedAt = Date.now();
        markDirty();
        saveProfiles();
        const afterJoin = async () => {
            if (!isPlayerOnline(player)) return;
            const now = Date.now();
            const before = getShared(player);
            const lastSeen = Number(before.last_seen_at) || 0;
            let gifted = false;
            if (COMEBACK_ENABLED && lastSeen > 0 && now - lastSeen >= COMEBACK_DAYS * 86400000) {
                if (await awardCurrency(player, COMEBACK_EMERALDS)) {
                    gifted = true;
                    if (COMEBACK_BREAD > 0) {
                        try { await scroll.players.give(player, 'minecraft:bread', COMEBACK_BREAD); } catch (_) {}
                    }
                    saveShared(player, { comebacks_total: (Number(before.comebacks_total) || 0) + 1, last_seen_at: now });
                    const giftText = `${COMEBACK_EMERALDS} 个${CURRENCY_LABEL}${COMEBACK_BREAD > 0 ? ` + ${COMEBACK_BREAD} 个面包` : ''}`;
                    await reply(player, `§d[回归礼包] §e欢迎回来！离线超过 ${COMEBACK_DAYS} 天，已发放 ${giftText}。`);
                    await checkAchievements(player, { notify: true });
                }
            }
            if (!gifted) saveShared(player, { last_seen_at: now });
            if (scroll.config?.autoSigninOnJoin !== false) await claimSignin(player).catch(() => {});
            await refreshPlayerKills(player, true);
            // 受控文件读取完成后再判断是否有原版统计文件；缺失时直接把当前档案视为已初始化，避免首次同步重复发奖
            if (!resolveStatsFile(player)) profile.statsSeeded = true;
            // 基线必须在实时击杀同步之后建立，否则会用滞后的统计文件值做基准，导致一进服进度就超目标
            ensureQuestToday(player);
            syncPlayerStats(player);
            mirrorProfileToShared(player, getProfile(player));
            await syncPeriodicProgress(player, { notify: true }).catch(() => {});
            await syncQuests(player, { notify: true }).catch(() => {});
            await checkAchievements(player, { notify: true }).catch(() => {});
            await unlockTitles(player, { notify: true }).catch(() => {});
            const shared = getShared(player);
            const active = titleById(shared.activeTitle, shared);
            // 自定义称号不在 titles 解锁列表里，需单独放行恢复
            if (active && (active.isCustom || (Array.isArray(shared.titles) && shared.titles.includes(active.id)))) {
                await applyTitle(player, active, { silent: true }).catch(() => {});
            }
            saveProfiles();
        };
        if (typeof scroll.scheduleOnce === 'function') scroll.scheduleOnce(2300, afterJoin);
        else Promise.resolve().then(afterJoin);
    });

    scroll.events.on('player.quit', (ev) => {
        const player = playerNameOf(ev && ev.player);
        if (!player) return;
        accumulatePlayerPlaytime(player);
        const profile = getProfile(player);
        profile.updatedAt = Date.now();
        mirrorProfileToShared(player, profile);
        markDirty();
        onlineSet.delete(player);
        sessionLastTick.delete(player);
        lastPosition.delete(player);
        lastDimension.delete(player);
        dialogActiveUntil.delete(String(player).toLowerCase());
        saveProfiles(true);
        refreshOnlineAsync().catch(() => {});
        const afterQuit = async () => {
            try {
                if (typeof ctx.refreshPlayerStatsFiles === 'function') await ctx.refreshPlayerStatsFiles(player, { force: true }).catch(() => {});
                syncPlayerStats(player);
                await syncQuests(player, { notify: false });
                await syncPeriodicProgress(player, { notify: false });
                await checkAchievements(player, { notify: false });
                saveShared(player, { last_seen_at: Date.now() });
                saveProfiles();
            } catch (_) {}
        };
        if (typeof scroll.scheduleOnce === 'function') scroll.scheduleOnce(1800, afterQuit);
        else Promise.resolve().then(afterQuit);
    });

    scroll.events.on('player.death', (ev) => {
        const player = playerNameOf(ev && ev.player);
        if (!player) return;
        const profile = getProfile(player);
        profile.deaths++;
        profile.updatedAt = Date.now();
        markDirty();
        checkMilestones(player, 'deaths');
        mirrorProfileToShared(player, profile);
        checkAchievements(player, { notify: true }).catch(() => {});
        saveProfiles();
    });

    scroll.events.on('server.start', async () => {
        setServerRunning(true);
        await refreshOnlineAsync().catch(() => {});
        await ensureTeams(true).catch(() => {});
        await ensureKillObjective(true).catch(() => {});
        await resetDialogBridge().catch(() => {});
        try { if (typeof ctx.worldBossOnServerStart === 'function') await ctx.worldBossOnServerStart(); } catch (_) {}
        if (!ENGINE_TITLE_PREFIX_SAFE && scroll.capabilities.has('teams.write')) {
            for (const p of refreshOnline()) {
                try { await scroll.world.teams.leave(p); } catch (_) {}
            }
        }
        const now = Date.now();
        for (const p of refreshOnline()) sessionLastTick.set(p, now);
    });

    scroll.events.on('server.stop', async () => {
        try { if (typeof ctx.worldBossOnServerStop === 'function') await ctx.worldBossOnServerStop(); } catch (_) {}
        setServerRunning(false);
        accumulatePlaytime();
        saveProfiles(true);
        sessionLastTick.clear();
        onlineSet.clear();
        lastPosition.clear();
        lastDimension.clear();
        dialogActiveUntil.clear();
        resetTeamsReady();
    });

    // ==================== 定时任务 ====================
    scroll.schedule(10 * 1000, () => { accumulatePlaytime(); });

    scroll.schedule(5 * 1000, () => refreshOnlineAsync().catch(() => {}));

    scroll.schedule(10 * 1000, () => queryPositions().catch(() => {}));

    scroll.schedule(20 * 1000, async () => {
        if (!ctx.serverRunning()) return;
        // 后台轮询不再强制服务端存档（避免每 20 秒产生 RPC 存档日志），仅刷新已落盘的统计文件；玩家主动查看/操作时仍按节流保存
        await flushStatsForQuests({ save: false }).catch(() => {});
        await refreshOnlineAsync().catch(() => {});
        for (const p of refreshOnline()) {
            try {
                await refreshPlayerKills(p);
                syncPlayerStats(p);
                await syncPeriodicProgress(p, { notify: true }).catch(() => {});
                await syncQuests(p, { notify: true }).catch(() => {});
                await checkAchievements(p, { notify: true }).catch(() => {});
                await unlockTitles(p, { notify: true }).catch(() => {});
            } catch (_) {}
        }
        saveProfiles();
    });

    scroll.schedule(15 * 1000, () => { saveProfiles(); });

    scroll.schedule(1000, () => pollDialogTriggers().catch(() => {}));

    scroll.schedule(TITLE_CHECK_MS, async () => {
        if (!ctx.serverRunning()) return;
        for (const p of refreshOnline()) await unlockTitles(p, { notify: true }).catch(() => {});
    });

    // ==================== 命令注册 ====================
    const register = (entry) => {
        scroll.commands.register(entry);
    };

    register({
        command: '!stats', usage: '!stats', aliases: ['!mydata', '!我的数据', '!数据'],
        description: '查看个人冒险档案（在线/距离/挖掘/击杀/阵亡等，私聊）', cooldown: 2,
        handler: ({ player, reply: r }) => showStats(player, r)
    });

    register({
        command: '!milestones', usage: '!milestones', aliases: ['!里程碑'],
        description: '查看个人里程碑进度与下一目标（私聊）', cooldown: 2,
        handler: ({ player, reply: r }) => showMilestones(player, r)
    });

    register({
        command: '!signin', usage: '!signin', aliases: ['!checkin', '!签到'],
        description: '每日签到领取少量实物绿宝石（私聊）', cooldown: 3,
        handler: ({ player, reply: r }) => claimSignin(player, r)
    });

    register({
        command: '!quests', usage: '!quests [daily|weekly|season|all|claim]', aliases: ['!任务', '!每日任务'],
        description: '查看每日/每周/赛季任务与奖励进度，!quests claim 领取奖励（私聊）', cooldown: 3,
        handler: ({ player, args, reply: r }) => showQuests(player, args, r)
    });

    register({
        command: '!top', usage: '!top [emeralds|season|season_mined|season_kills|season_distance|season_playtime|playtime|distance|mined|kills|deaths]', aliases: ['!排行', '!排行榜'],
        description: '查看玩家排行榜（私聊，仅自己可见）', cooldown: 3,
        handler: ({ player, args, reply: r }) => showTop(player, args, r)
    });

    register({
        command: '!achievements', usage: '!achievements', aliases: ['!成就', '!徽章成就'],
        description: '查看自己的成就徽章解锁进度（私聊）', cooldown: 2,
        handler: ({ player, reply: r }) => showAchievements(player, r)
    });

    register({
        command: '!growth', usage: '!growth', aliases: ['!成长', '!成长中心'],
        description: '查看玩家成长中心总览与快捷入口（私聊）', cooldown: 2,
        handler: ({ player, reply: r }) => showGrowth(player, r)
    });

    register({
        command: '!profile', usage: '!profile [玩家]', aliases: ['!档案', '!玩家档案'],
        description: '查看自己或其他玩家的成长档案（私聊，可配置关闭他人查询）', cooldown: 2,
        handler: ({ player, args, reply: r }) => showProfile(player, args, r)
    });

    register({
        command: '!emeralds', usage: '!emeralds', aliases: ['!绿宝石', '!货币'],
        description: '查看自己累计获得的绿宝石数量（私聊）', cooldown: 2,
        handler: async ({ player, reply: r }) => {
            const earned = Number(getShared(player).emeralds_earned) || 0;
            await r(`§e[${CURRENCY_LABEL}] §7累计获得: §a${earned} 个${CURRENCY_LABEL}（私聊显示）`);
        }
    });

    register({
        command: '!titles', usage: '!titles', aliases: ['!称号', '!徽章'],
        description: '查看自己的称号与解锁进度（私聊）', cooldown: 2,
        handler: ({ player, reply: r }) => showTitles(player, r)
    });

    register({
        command: '!title', usage: '!title <称号名|clear>', aliases: ['!选择称号'],
        description: '佩戴或卸下已解锁的称号（私聊）', cooldown: 2,
        handler: ({ player, args, reply: r }) => handleTitleSelect(player, args, r)
    });

    register({
        command: '!shop', usage: '!shop [buy|sell|info|limit]', aliases: ['!商店', '!集市', '!村民商店'],
        description: '每日村民集市：查看/购买/出售全服同款商品（私聊，可点击填入命令）', cooldown: 2,
        handler: ({ player, args, reply: r }) => handleShopCommand(player, args, r)
    });

    register({
        command: '!calendar', usage: '!calendar', aliases: ['!签到日历', '!日历'],
        description: '查看连续签到日历与月度全勤进度（私聊）', cooldown: 2,
        handler: ({ player, reply: r }) => showSigninCalendar(player, r)
    });

    register({
        command: '!chest', usage: '!chest [claim]', aliases: ['!任务宝箱', '!宝箱'],
        description: '查看/领取每日与每周任务宝箱（私聊）', cooldown: 2,
        handler: ({ player, args, reply: r }) => showQuestChests(player, args, r)
    });

    register({
        command: '!bounty', usage: '!bounty [submit <序号>]', aliases: ['!委托', '!悬赏', '!悬赏板'],
        description: '每日委托：上交指定物品换取绿宝石（私聊）', cooldown: 2,
        handler: ({ player, args, reply: r }) => showBounties(player, args, r)
    });

    // 清理面板 /list 误解析产生的伪玩家档案（pg_ui / pg_mob_kills）
    try {
        if (scroll.playerData && typeof scroll.playerData.all === 'function' && typeof scroll.playerData.remove === 'function') {
            const junkNames = new Set([UI_OBJECTIVE.toLowerCase(), KILL_OBJECTIVE.toLowerCase()]);
            for (const row of scroll.playerData.all() || []) {
                const nm = String((row && row.name) || String((row && row.key) || '').replace(/^name:/, '')).trim();
                if (nm && junkNames.has(nm.toLowerCase())) {
                    scroll.playerData.remove(nm);
                    scroll.logger.info(`已清理伪玩家档案: ${nm}`);
                }
            }
        }
    } catch (_) {}

    // 初始化（异步获取服务器状态/在线玩家）
    (async () => {
        try {
            const status = await scroll.server.status();
            setServerRunning(!!(status && status.started));
        } catch (_) { setServerRunning(false); }
        await refreshOnlineAsync().catch(() => {});
        if (ctx.serverRunning()) {
            await ensureTeams(true).catch(() => {});
            await ensureKillObjective(true).catch(() => {});
            await resetDialogBridge().catch(() => {});
            if (!ENGINE_TITLE_PREFIX_SAFE && scroll.capabilities.has('teams.write')) {
                for (const p of refreshOnline()) {
                    try { await scroll.world.teams.leave(p); } catch (_) {}
                }
            }
        }
    })().catch(() => {});

        scroll.logger.info(`玩家成长中心 v2.4.0 已就绪（签到日历/每日/每周/赛季任务 + 在线/回归奖励 + 成就 + 排行榜 + ${TITLES.length} 个称号 + 每日村民集市 + 盲盒 + 任务宝箱 + 每日委托 + 世界BOSS）`);

    return {
        destroy: async () => {
            try { if (typeof ctx.worldBossOnDestroy === 'function') await ctx.worldBossOnDestroy(); } catch (_) {}
            accumulatePlaytime();
            saveProfiles(true);
            sessionLastTick.clear();
            onlineSet.clear();
            lastPosition.clear();
            lastDimension.clear();
            scroll.logger.info('玩家成长中心已注销');
        }
    };
};
