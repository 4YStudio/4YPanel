/**
 * 玩家成长中心 · 排行榜 / 称号
 * 由 index.js 按顺序装配；所有状态都在工厂函数内创建，支持多实例互不干扰。
 */

module.exports = (ctx) => {
    // ---- 跨模块引用（ctx 由 index.js 注入） ----
    const cfg = ctx.cfg || {};
    const CURRENCY_ITEM = ctx.CURRENCY_ITEM;
    const CURRENCY_LABEL = ctx.CURRENCY_LABEL;
    const DIALOG_SUPPORTED = ctx.DIALOG_SUPPORTED;
    const ENABLE_PREFIX = ctx.ENABLE_PREFIX;
    const LEADERBOARD_LIMIT = ctx.LEADERBOARD_LIMIT;
    const NOTIFY_TITLE_UNLOCK = ctx.NOTIFY_TITLE_UNLOCK;
    const dlgTrigger = ctx.dlgTrigger;
    const dlgButton = ctx.dlgButton;
    const fmtDistance = ctx.fmtDistance;
    const fmtDuration = ctx.fmtDuration;
    const flushStatsForQuests = ctx.flushStatsForQuests;
    const formatTitleStat = ctx.formatTitleStat;
    const getShared = ctx.getShared;
    const itemRow = ctx.itemRow;
    const makeDialog = ctx.makeDialog;
    const plainLine = ctx.plainLine;
    const refreshPlayerKills = ctx.refreshPlayerKills;
    const reply = ctx.reply;
    const replyLines = ctx.replyLines;
    const saveShared = ctx.saveShared;
    const getLedgerEntry = ctx.getLedgerEntry;
    const ledgerListAdd = ctx.ledgerListAdd;
    const saveNotifyLedger = ctx.saveNotifyLedger;
    const { scroll } = ctx;
    const sendButtonRow = ctx.sendButtonRow;
    const sendDialog = ctx.sendDialog;
    const statNum = ctx.statNum;
    const syncPlayerStats = ctx.syncPlayerStats;
    const teamName = ctx.teamName;
    const consumeShopCosts = ctx.consumeShopCosts;
    const checkShopCosts = ctx.checkShopCosts;

    // ==================== 排行榜 / 称号 ====================
    const LEADER_CATS = {
        emeralds: { label: '累计绿宝石', field: 'emeralds_earned', fmt: n => `${Math.round(n)} 个${CURRENCY_LABEL}` },
        season: { label: '赛季活跃', field: 'season_activity', fmt: n => `${Math.round(n)} 活跃度` },
        season_mined: { label: '赛季挖掘', field: 'season_mined_blocks', fmt: n => `${Math.round(n)} 个` },
        season_kills: { label: '赛季击杀', field: 'season_kill_count', fmt: n => `${Math.round(n)} 只` },
        season_distance: { label: '赛季移动', field: 'season_distance_meters', fmt: n => fmtDistance(n) },
        season_playtime: { label: '赛季在线', field: 'season_play_seconds', fmt: n => fmtDuration(n) },
        playtime: { label: '在线时长', field: 'playtime_seconds', fmt: n => fmtDuration(n) },
        distance: { label: '移动距离', field: 'distance_meters', fmt: n => fmtDistance(n) },
        mined: { label: '挖掘方块', field: 'mined_blocks', fmt: n => `${Math.round(n)} 个` },
        kills: { label: '击杀生物', field: 'mob_kills', fmt: n => `${Math.round(n)} 只` },
        deaths: { label: '阵亡次数', field: 'deaths', fmt: n => `${Math.round(n)} 次` }
    };

    const LEADER_ALIASES = {
        '绿宝石': 'emeralds', emeralds: 'emeralds', emerald: 'emeralds', '货币': 'emeralds',
        '赛季': 'season', season: 'season', '活跃': 'season', '赛季活跃': 'season',
        '赛季挖掘': 'season_mined', '赛季击杀': 'season_kills', '赛季移动': 'season_distance', '赛季在线': 'season_playtime',
        '在线': 'playtime', '在线时长': 'playtime', playtime: 'playtime',
        '距离': 'distance', '移动': 'distance', '移动距离': 'distance', distance: 'distance',
        '挖掘': 'mined', '矿工': 'mined', mined: 'mined',
        '击杀': 'kills', '狩猎': 'kills', kills: 'kills',
        '阵亡': 'deaths', '死亡': 'deaths', deaths: 'deaths'
    };

    const LEADER_DIALOG_KEYS = ['emeralds', 'season', 'playtime', 'distance', 'mined', 'kills', 'deaths'];

    const LEADER_SHORT_LABELS = {
        emeralds: '绿宝石', season: '赛季活跃', playtime: '在线时长', distance: '移动距离',
        mined: '挖掘方块', kills: '击杀生物', deaths: '阵亡次数'
    };

    const showTop = async (player, args, replyFn) => {
        await flushStatsForQuests();
        await refreshPlayerKills(player);
        syncPlayerStats(player);
        const rawKey = String((args && args[0]) || 'emeralds').trim().toLowerCase();
        const key = LEADER_ALIASES[rawKey] || (LEADER_CATS[rawKey] ? rawKey : null);
        if (!key) {
            await replyLines(player, [
                '§e[排行] 用法: §f!top <类别>',
                '§7类别: §bemeralds §7绿宝石 | §bseason §7赛季活跃 | §bplaytime §7在线 | §bdistance §7移动',
                '§7      §bmined §7挖掘 | §bkills §7击杀 | §bdeaths §7阵亡',
                '§7赛季分项: §bseason_mined / season_kills / season_distance / season_playtime'
            ], replyFn);
            return;
        }
        const cat = LEADER_CATS[key];
        if (!scroll.playerData || typeof scroll.playerData.leaderboard !== 'function') {
            await reply(player, '§c[排行] 共享玩家档案暂不可用。', replyFn);
            return;
        }
        const list = scroll.playerData.leaderboard(cat.field, LEADERBOARD_LIMIT) || [];
        if (DIALOG_SUPPORTED) {
            const body = [];
            let myLine = '§7你的排名: §8暂未上榜（累计数据后自动进入）';
            try {
                const all = scroll.playerData.all ? scroll.playerData.all() : [];
                const lower = String(player).toLowerCase();
                const sorted = all.map(p => ({ p, value: Number(p[cat.field]) || 0 })).sort((a, b) => b.value - a.value);
                const myIndex = sorted.findIndex(x => (x.p.name && String(x.p.name).toLowerCase() === lower));
                if (myIndex >= 0) myLine = `§7你的排名: §e#${myIndex + 1} §b${sorted[myIndex].p.name || player} §7- §a${cat.fmt(sorted[myIndex].value)}`;
            } catch (_) {}
            body.push(plainLine(`§6${cat.label}排行榜 §8· §fTOP${list.length}\n${myLine}`, 340));
            if (!list.length) {
                body.push(itemRow('minecraft:paper', '§7暂无排行数据\n§8累计成长数据后自动上榜', { showTooltip: false }));
            } else {
                let rankText = '';
                let rank = 0;
                for (const item of list) {
                    rank++;
                    const medal = rank === 1 ? '§6①' : rank === 2 ? '§7②' : rank === 3 ? '§c③' : `§e${rank}.`;
                    const isMe = item.name && String(item.name).toLowerCase() === String(player).toLowerCase();
                    rankText += `${medal} ${isMe ? '§a' : '§b'}${item.name || item.key || '未知玩家'}${isMe ? ' §8(你)' : ''} §7- §a${cat.fmt(item.value)}\n`;
                }
                body.push(itemRow('minecraft:emerald', rankText.trim(), { showTooltip: false, descWidth: 300 }));
            }
            body.push(plainLine('§8点击下方类别按钮切换榜单；所有排行仅自己可见', 340));
            const actions = LEADER_DIALOG_KEYS.map((k, i) => dlgTrigger(
                LEADER_SHORT_LABELS[k] || k,
                70 + i,
                `查看${LEADER_CATS[k].label}排行榜`,
                155,
                k === key ? 'green' : 'aqua'
            ));
            actions.push(dlgTrigger('成长中心', 1, '返回成长中心主菜单', 155, 'gold'));
            const opened = await sendDialog(player, makeDialog({ title: '玩家排行榜', body, actions, columns: 2 }));
            if (opened) return;
        }
        await reply(player, `§6==== §e${cat.label}排行榜 §6 TOP${list.length} §6====`, replyFn);
        if (!list.length) await reply(player, '§7暂无排行数据。', replyFn);
        else {
            let rank = 0;
            for (const item of list) {
                rank++;
                const medal = rank === 1 ? '§6①' : rank === 2 ? '§7②' : rank === 3 ? '§c③' : `§e${rank}.`;
                const isMe = item.name && String(item.name).toLowerCase() === String(player).toLowerCase();
                await reply(player, `${medal} ${isMe ? '§a' : '§b'}${item.name || item.key || '未知玩家'} ${isMe ? '§8(你)' : ''}§7- §a${cat.fmt(item.value)}`, replyFn);
            }
        }
        try {
            const all = scroll.playerData.all ? scroll.playerData.all() : [];
            const lower = String(player).toLowerCase();
            const sorted = all.map(p => ({ p, value: Number(p[cat.field]) || 0 })).sort((a, b) => b.value - a.value);
            const myIndex = sorted.findIndex(x => (x.p.name && String(x.p.name).toLowerCase() === lower));
            if (myIndex >= 0) {
                await reply(player, `§7你的排名: §e#${myIndex + 1} §b${sorted[myIndex].p.name || player} §7- §a${cat.fmt(sorted[myIndex].value)}`, replyFn);
            } else {
                await reply(player, '§7你的排名: §8暂未上榜（累计数据后自动进入）', replyFn);
            }
        } catch (_) {}
        await reply(player, '§8切换榜单: §f!top season §8| §f!top playtime §8| §f!top mined §8| §f!top kills', replyFn);
    };

    const TITLES = [
        { id: 'adventurer', name: '冒险家', prefix: '[冒险家] ', color: 'aqua', field: 'playtime_seconds', need: 3600, desc: '累计在线 1 小时' },
        { id: 'miner', name: '矿工', prefix: '[矿工] ', color: 'gold', field: 'mined_blocks', need: 1000, desc: '累计挖掘 1000 个方块' },
        { id: 'traveler', name: '旅行家', prefix: '[旅行家] ', color: 'green', field: 'distance_meters', need: 10000, desc: '累计移动 10 公里' },
        { id: 'hunter', name: '猎手', prefix: '[猎手] ', color: 'red', field: 'mob_kills', need: 300, desc: '累计击杀 300 只生物' },
        { id: 'veteran', name: '老兵', prefix: '[老兵] ', color: 'light_purple', field: 'playtime_seconds', need: 36000, desc: '累计在线 10 小时' },
        { id: 'tycoon', name: '小富翁', prefix: '[小富翁] ', color: 'yellow', field: 'emeralds_earned', need: 64, desc: `累计获得 64 个${CURRENCY_LABEL}` },
        { id: 'craftsman', name: '工匠', prefix: '[工匠] ', color: 'dark_aqua', field: 'crafted_total', need: 100, desc: '累计工作台合成 100 件物品' },
        { id: 'fisher', name: '钓客', prefix: '[钓客] ', color: 'blue', field: 'fish_total', need: 20, desc: '累计钓鱼 20 条' },
        { id: 'trader', name: '商贾', prefix: '[商贾] ', color: 'dark_green', field: 'traded_total', need: 20, desc: '累计与村民交易 20 次' },
        { id: 'breeder', name: '牧场主', prefix: '[牧场主] ', color: 'green', field: 'bred_total', need: 10, desc: '累计繁殖动物 10 次' },
        { id: 'scavenger', name: '拾荒者', prefix: '[拾荒者] ', color: 'gray', field: 'pickedup_total', need: 500, desc: '累计拾取 500 件物品' },
        { id: 'collector', name: '收藏家', prefix: '[收藏家] ', color: 'dark_purple', field: 'achievements_count', need: 20, desc: '解锁 20 个成就' },
        { id: 'signin_star', name: '签到王', prefix: '[签到王] ', color: 'green', field: 'signin_total', need: 30, desc: '累计签到 30 天' },
        { id: 'quest_master', name: '任务家', prefix: '[任务家] ', color: 'gold', field: 'quests_completed_total', need: 50, desc: '累计完成 50 个任务' },
        { id: 'market_fan', name: '集市通', prefix: '[集市通] ', color: 'yellow', field: 'shop_buy_total_alltime', need: 20, desc: '在集市累计购买 20 次商品' },
        { id: 'bounty_hunter', name: '悬赏人', prefix: '[悬赏人] ', color: 'red', field: 'bounty_total_alltime', need: 10, desc: '累计完成 10 次每日委托' },
        { id: 'box_opener', name: '开箱师', prefix: '[开箱师] ', color: 'light_purple', field: 'blindbox_total_alltime', need: 10, desc: '累计开启 10 个盲盒' },
        { id: 'chest_lover', name: '宝箱迷', prefix: '[宝箱迷] ', color: 'gold', field: 'chest_total_alltime', need: 10, desc: '累计开启 10 个任务宝箱' },
        { id: 'explorer', name: '探险家', prefix: '[探险家] ', color: 'dark_aqua', field: 'distance_meters', need: 100000, desc: '累计移动 100 公里' },
        { id: 'legend', name: '传奇', prefix: '[传奇] ', color: 'dark_red', field: 'playtime_seconds', need: 360000, desc: '累计在线 100 小时' },
        { id: 'miner_king', name: '矿王', prefix: '[矿王] ', color: 'gold', field: 'mined_blocks', need: 10000, desc: '累计挖掘 10000 个方块' },
        { id: 'hunter_king', name: '猎人王', prefix: '[猎人王] ', color: 'dark_red', field: 'mob_kills', need: 2000, desc: '累计击杀 2000 只生物' },
        { id: 'millionaire', name: '大富翁', prefix: '[大富翁] ', color: 'yellow', field: 'emeralds_earned', need: 500, desc: `累计获得 500 个${CURRENCY_LABEL}` },
        { id: 'old_friend', name: '故友', prefix: '[故友] ', color: 'aqua', field: 'comebacks_total', need: 1, desc: '触发一次回归礼包' }
    ];

    const titleValue = (field, profile) => {
        if (field === 'achievements_count') return Array.isArray(profile && profile.achievements) ? profile.achievements.length : 0;
        return statNum(profile, field);
    };

    // ==================== 自定义称号（付费，不可与成就称号同名） ====================
    const CUSTOM_TITLE_ENABLED = cfg.customTitleEnabled !== false;

    const CUSTOM_TITLE_COST = Math.max(1, Math.min(999, Math.round(Number(cfg.customTitleCost) || 32)));

    // 文字宽度上限：中文/全角算 2，其它算 1（默认 20）
    const CUSTOM_TITLE_MAX_WIDTH = Math.max(4, Math.min(40, Math.round(Number(cfg.customTitleMaxWidth) || 20)));

    const CUSTOM_COLORS = [
        { id: 'white', label: '白色' },
        { id: 'gray', label: '灰色' },
        { id: 'dark_gray', label: '深灰' },
        { id: 'black', label: '黑色' },
        { id: 'red', label: '红色' },
        { id: 'dark_red', label: '深红' },
        { id: 'gold', label: '金色' },
        { id: 'yellow', label: '黄色' },
        { id: 'green', label: '绿色' },
        { id: 'dark_green', label: '深绿' },
        { id: 'aqua', label: '青色' },
        { id: 'dark_aqua', label: '深青' },
        { id: 'blue', label: '蓝色' },
        { id: 'dark_blue', label: '深蓝' },
        { id: 'light_purple', label: '粉紫' },
        { id: 'dark_purple', label: '深紫' }
    ];

    const isWideChar = (code) => (
        (code >= 0x1100 && code <= 0x115F)
        || code === 0x2329 || code === 0x232A
        || (code >= 0x2E80 && code <= 0xA4CF && code !== 0x303F)
        || (code >= 0xAC00 && code <= 0xD7A3)
        || (code >= 0xF900 && code <= 0xFAFF)
        || (code >= 0xFE10 && code <= 0xFE19)
        || (code >= 0xFE30 && code <= 0xFE6F)
        || (code >= 0xFF00 && code <= 0xFF60)
        || (code >= 0xFFE0 && code <= 0xFFE6)
        || (code >= 0x1F300 && code <= 0x1FAFF)
        || (code >= 0x20000 && code <= 0x3FFFD)
    );

    const displayWeight = (text) => {
        let w = 0;
        for (const ch of String(text || '')) {
            const code = ch.codePointAt(0) || 0;
            w += isWideChar(code) ? 2 : 1;
        }
        return w;
    };

    const colorLabelOf = (colorId) => {
        const hit = CUSTOM_COLORS.find(c => c.id === colorId);
        return hit ? hit.label : String(colorId || '未知');
    };

    const customTitleFromProfile = (profile) => {
        const raw = profile && profile.customTitle;
        if (!raw || typeof raw !== 'object') return null;
        const text = String(raw.text || '').trim();
        if (!text) return null;
        const color = CUSTOM_COLORS.some(c => c.id === raw.color) ? raw.color : 'aqua';
        return {
            id: 'custom',
            isCustom: true,
            name: text,
            prefix: `[${text}] `,
            color,
            desc: '自定义称号'
        };
    };

    const customTitleOf = (player) => customTitleFromProfile(getShared(player));

    const titleById = (raw, profile = null) => {
        const key = String(raw || '').trim().toLowerCase();
        if (!key) return null;
        if (key === 'custom') return customTitleFromProfile(profile);
        const hit = TITLES.find(t => t.id === key || t.name.toLowerCase() === key);
        if (hit) return hit;
        const custom = customTitleFromProfile(profile);
        if (custom && custom.name.toLowerCase() === key) return custom;
        return null;
    };

    let teamsReady = false;

    const ensureTeams = async (force = false) => {
        if (!ENABLE_PREFIX) return;
        if (!scroll.capabilities.has('teams.write')) return;
        if (!ctx.serverRunning()) return;
        if (teamsReady && !force) return;
        let allOk = true;
        for (const t of TITLES) {
            const team = teamName(t);
            try {
                await scroll.world.teams.create(team);
                await scroll.world.teams.setPrefix(team, { text: t.prefix, color: t.color });
                await scroll.world.teams.setColor(team, t.color);
            } catch (_) { allOk = false; }
        }
        teamsReady = allOk;
    };

    const unlockTitles = async (player, { notify = true, replyFn = null } = {}) => {
        if (!player || !scroll.playerData) return [];
        const profile = getShared(player);
        const ledgerEntry = typeof getLedgerEntry === 'function' ? getLedgerEntry(player) : { titles: [] };
        const sharedOwned = new Set(Array.isArray(profile.titles) ? profile.titles : []);
        if (typeof saveNotifyLedger === 'function') {
            let ledgerSeeded = false;
            for (const id of sharedOwned) {
                if (!ledgerEntry.titles.includes(id)) { ledgerEntry.titles.push(id); ledgerSeeded = true; }
            }
            if (ledgerSeeded) saveNotifyLedger();
        }
        const owned = new Set([...sharedOwned, ...(Array.isArray(ledgerEntry.titles) ? ledgerEntry.titles : [])]);
        const newly = [];
        for (const t of TITLES) {
            if (owned.has(t.id)) continue;
            if (titleValue(t.field, profile) >= t.need) { owned.add(t.id); newly.push(t); }
        }
        const merged = Array.from(owned);
        const sharedMissing = merged.some(id => !sharedOwned.has(id));
        if (newly.length || sharedMissing) {
            saveShared(player, { titles: merged });
        }
        if (newly.length) {
            if (typeof ledgerListAdd === 'function') ledgerListAdd(player, 'titles', newly.map(t => t.id));
            if (notify && NOTIFY_TITLE_UNLOCK) {
                for (const t of newly) {
                    await reply(player, `§a[称号] 解锁新称号：§b${t.name} §7（${t.desc}），输入 §f!title ${t.name} §7即可佩戴。`, replyFn);
                }
            }
        }
        return newly;
    };

    // 自定义称号的队伍名按玩家区分（队伍名上限 16 字符）
    const titleTeamFor = (player, title) => {
        if (!title || !title.isCustom) return teamName(title);
        const safe = String(player || '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 8) || 'p';
        let h = 0;
        for (const ch of String(player || '')) h = (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0;
        return `ptc_${safe}${h.toString(36).slice(0, 4)}`;
    };

    const applyTitle = async (player, title, { replyFn = null, silent = false } = {}) => {
        if (!player || !scroll.playerData) return;
        if (title) {
            if (ENABLE_PREFIX && scroll.capabilities.has('teams.write')) {
                try {
                    const team = titleTeamFor(player, title);
                    if (title.isCustom) {
                        await scroll.world.teams.create(team);
                        await scroll.world.teams.setPrefix(team, { text: title.prefix, color: title.color });
                        await scroll.world.teams.setColor(team, title.color);
                    } else {
                        await ensureTeams();
                    }
                    await scroll.world.teams.join(team, player);
                } catch (_) {}
            }
            saveShared(player, { activeTitle: title.id });
            if (!silent) await reply(player, `§a[称号] 已佩戴称号：§b${title.prefix}§a（${title.name}）`, replyFn);
        } else {
            if (ENABLE_PREFIX && scroll.capabilities.has('teams.write')) {
                try { await scroll.world.teams.leave(player); } catch (_) {}
            }
            saveShared(player, { activeTitle: '' });
            if (!silent) await reply(player, '§7[称号] 已卸下当前称号。', replyFn);
        }
    };

    const showTitles = async (player, replyFn) => {
        await flushStatsForQuests();
        await refreshPlayerKills(player);
        syncPlayerStats(player);
        const newly = await unlockTitles(player, { notify: false });
        const profile = getShared(player);
        const owned = new Set(Array.isArray(profile.titles) ? profile.titles : []);
        const active = String(profile.activeTitle || '');
        if (DIALOG_SUPPORTED) {
            const titleIcons = {
                adventurer: 'minecraft:compass', miner: 'minecraft:diamond_pickaxe', traveler: 'minecraft:map',
                hunter: 'minecraft:iron_sword', veteran: 'minecraft:clock', tycoon: 'minecraft:emerald_block',
                craftsman: 'minecraft:crafting_table', fisher: 'minecraft:fishing_rod', trader: 'minecraft:emerald',
                breeder: 'minecraft:wheat', scavenger: 'minecraft:hopper', collector: 'minecraft:chest',
                signin_star: 'minecraft:clock', quest_master: 'minecraft:book', market_fan: 'minecraft:emerald',
                bounty_hunter: 'minecraft:paper', box_opener: 'minecraft:chest', chest_lover: 'minecraft:ender_chest',
                explorer: 'minecraft:map', legend: 'minecraft:nether_star', miner_king: 'minecraft:diamond_pickaxe',
                hunter_king: 'minecraft:diamond_sword', millionaire: 'minecraft:emerald_block', old_friend: 'minecraft:compass'
            };
            const body = [plainLine(`§8我的称号 §8· §a已解锁 ${owned.size}/${TITLES.length}`, 340)];
            if (newly.length) body.push(plainLine(newly.map(t => `§a[新称号] §b${t.name} §7已解锁`).join('\n'), 340));
            TITLES.forEach((t) => {
                let desc;
                if (active === t.id) desc = `§a[已佩戴] §b${t.prefix}§f(${t.name}) §7${t.desc}`;
                else if (owned.has(t.id)) desc = `§e[已解锁] §b${t.name} §7${t.desc}\n§8点击下方按钮佩戴`;
                else {
                    const cur = titleValue(t.field, profile);
                    const pct = Math.min(100, Math.floor(cur / Math.max(1, t.need) * 100));
                    desc = `§8[未解锁] §7${t.name} §8${t.desc}\n§7进度 ${formatTitleStat(t.field, cur)}/${formatTitleStat(t.field, t.need)} §8| ${pct}%`;
                }
                body.push(itemRow(titleIcons[t.id] || 'minecraft:name_tag', desc, { showTooltip: false, descWidth: 300 }));
            });
            const custom = CUSTOM_TITLE_ENABLED ? customTitleOf(player) : null;
            if (CUSTOM_TITLE_ENABLED) {
                if (custom) {
                    body.push(itemRow('minecraft:name_tag',
                        `§d[自定义] §f${custom.prefix}§7（颜色 ${colorLabelOf(custom.color)}）\n§8花费 ${CUSTOM_TITLE_COST} 个${CURRENCY_LABEL} 可修改文字与颜色`,
                        { showTooltip: false, descWidth: 300 }));
                } else {
                    body.push(itemRow('minecraft:name_tag',
                        `§7自定义称号 §8未设置\n§8花费 ${CUSTOM_TITLE_COST} 个${CURRENCY_LABEL} 自定义文字与颜色`,
                        { showTooltip: false, descWidth: 300 }));
                }
            }
            body.push(plainLine('§8称号为纯外观，在聊天栏显示前缀；点击下方按钮佩戴或卸下', 340));
            const actions = [];
            TITLES.forEach((t, i) => {
                if (owned.has(t.id)) {
                    actions.push(dlgTrigger(active === t.id ? `已佩戴 ${t.name}` : `佩戴 ${t.name}`, 110 + i, `佩戴称号：${t.name}`, 155, active === t.id ? 'green' : 'yellow'));
                }
            });
            if (CUSTOM_TITLE_ENABLED) {
                if (custom) {
                    actions.push(dlgTrigger(active === 'custom' ? `已佩戴 ${custom.name}` : `佩戴 ${custom.name}`,
                        134, `佩戴自定义称号：${custom.name}`, 155, active === 'custom' ? 'green' : 'light_purple'));
                    actions.push(dlgTrigger('换自定义颜色', 135,
                        `花费 ${CUSTOM_TITLE_COST} 个${CURRENCY_LABEL} 只更换称号颜色（保留文字：${custom.name}）`, 155, 'yellow'));
                }
                actions.push(dlgButton('自定义称号…', '!title custom ',
                    `花费 ${CUSTOM_TITLE_COST} 个${CURRENCY_LABEL} 自定义文字与颜色（点击后输入称号文字）`, 155, 'light_purple'));
            }
            if (active) actions.push(dlgTrigger('卸下当前称号', 66, '取消称号前缀显示', 155, 'gray'));
            actions.push(dlgTrigger('成就徽章', 10, '查看成就收集进度', 155, 'yellow'));
            actions.push(dlgTrigger('成长中心', 1, '返回成长中心主菜单', 155, 'gold'));
            const opened = await sendDialog(player, makeDialog({ title: '我的称号', body, actions, columns: 2 }));
            if (opened) return;
        }
        const lines = [`§6==== §e我的称号 §6· §a${owned.size}/${TITLES.length} §6====`];
        for (const t of newly) lines.push(`§a[新称号] §b${t.name} §7- ${t.desc}`);
        for (const t of TITLES) {
            if (active === t.id) {
                lines.push(`§a[已佩戴] §b${t.prefix}§f(${t.name}) §7${t.desc}`);
            } else if (owned.has(t.id)) {
                lines.push(`§e[已解锁] §b${t.name} §7${t.desc} §8→ !title ${t.name}`);
            } else {
                const cur = titleValue(t.field, profile);
                const pct = Math.min(100, Math.floor(cur / Math.max(1, t.need) * 100));
                lines.push(`§8[未解锁] §7${t.name} §8- ${t.desc} §7(${formatTitleStat(t.field, cur)}/${formatTitleStat(t.field, t.need)} ${pct}%)`);
            }
        }
        if (CUSTOM_TITLE_ENABLED) lines.push(`§8自定义称号: §f!title custom §8（${CUSTOM_TITLE_COST} 个${CURRENCY_LABEL} 修改文字与颜色）`);
        lines.push('§8输入 !title <称号名> 佩戴，!title clear 卸下；称号为纯外观');
        await replyLines(player, lines, replyFn);
        await sendButtonRow(player, [
            { label: '成就', suggest: '!achievements', hover: '查看成就徽章' },
            { label: '成长总览', suggest: '!growth', hover: '返回成长中心' }
        ], '§8快捷: !achievements ｜ !growth', replyFn);
    };

    // ==================== 自定义称号（付费） ====================
    const customPending = new Map();
    const customBusy = new Set();
    const PENDING_TTL_MS = 5 * 60 * 1000;

    const sanitizeCustomText = (raw) => String(raw || '')
        .replace(/[\u00a7\u00a4]/g, '')
        .replace(/[[\]<>{}]/g, '')
        .replace(/[\r\n\t]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const validateCustomText = (raw) => {
        const text = sanitizeCustomText(raw);
        if (!text) return { error: '称号文字不能为空' };
        const width = displayWeight(text);
        if (width > CUSTOM_TITLE_MAX_WIDTH) {
            return { error: `称号文字过长：${width}/${CUSTOM_TITLE_MAX_WIDTH} 个字符宽度（中文算 2 个）` };
        }
        const lower = text.toLowerCase();
        const hit = TITLES.find(t => t.name.toLowerCase() === lower || t.id === lower);
        if (hit) return { error: `不能使用成就称号「${hit.name}」，请换一个文字` };
        if (/^(custom|自定义|diy)$/i.test(text)) return { error: '该文字为系统保留字，请换一个文字' };
        return { text };
    };

    const customColorButtons = () => CUSTOM_COLORS.map((c, i) => dlgTrigger(
        c.label, 160 + i, `把称号颜色设为「${c.label}」`, 110, c.id
    ));

    const showCustomColorPicker = async (player, text) => {
        const body = [
            plainLine(`§6自定义称号 §8· §f${text}`, 340),
            plainLine(`§7将显示为 §f[${text}] §7的消息前缀`, 340),
            plainLine(`§7确认颜色后扣除 §e${CUSTOM_TITLE_COST} 个${CURRENCY_LABEL}`, 340),
            plainLine('§8点击颜色立即生效；关闭界面不会扣费', 340)
        ];
        const opened = await sendDialog(player, makeDialog({
            title: '选择称号颜色',
            body,
            actions: customColorButtons(),
            columns: 4
        }));
        if (opened) return true;
        // 图形界面不可用时回退聊天：直接给出颜色列表与命令写法，避免重复提示
        await replyLines(player, [
            `§6[自定义称号] §f${text}`,
            `§7颜色可选（填英文 ID）：${CUSTOM_COLORS.map(c => `${c.label}=${c.id}`).join(' / ')}`,
            `§7用法: §f!title custom ${text} <颜色ID> §7（例如 §f!title custom ${text} gold§7）`
        ], null);
        return true;
    };

    const commitCustomTitle = async (player, colorId) => {
        const key = String(player || '').toLowerCase();
        const pending = customPending.get(key);
        if (!pending) {
            await reply(player, '§e[称号] 请先输入 §f!title custom <称号文字> §e选择文字后再选颜色。');
            return false;
        }
        if (Date.now() - pending.at > PENDING_TTL_MS) {
            customPending.delete(key);
            await reply(player, '§e[称号] 自定义称号已超时，请重新输入 §f!title custom <称号文字>§e。');
            return false;
        }
        if (!CUSTOM_COLORS.some(c => c.id === colorId)) {
            await reply(player, `§c[称号] 无效的颜色: §e${colorId}`);
            return false;
        }
        if (customBusy.has(key)) return false;
        customBusy.add(key);
        try {
            if (!scroll.capabilities.has('players.count_item') || !scroll.capabilities.has('players.remove_item')) {
                await reply(player, '§c[称号] 当前实例无法扣除背包物品，暂不能购买自定义称号。');
                return false;
            }
            const check = await checkShopCosts(player, [{ item: CURRENCY_ITEM, count: CUSTOM_TITLE_COST }]);
            if (check.error) {
                await reply(player, '§c[称号] 无法读取背包物品数量，请稍后重试。');
                return false;
            }
            if (!check.ok) {
                const lack = (check.missing || []).map(m => `需要 ${m.need} 个，现有 ${m.have} 个`).join('；');
                await reply(player, `§c[称号] ${CURRENCY_LABEL}不足（${lack}），共需 §e${CUSTOM_TITLE_COST} §c个。`);
                return false;
            }
            const paid = await consumeShopCosts(player, [{ item: CURRENCY_ITEM, count: CUSTOM_TITLE_COST }]);
            if (!paid) {
                await reply(player, `§c[称号] 扣除 ${CUSTOM_TITLE_COST} 个${CURRENCY_LABEL}失败（背包物品可能已变化），请重试。`);
                return false;
            }
            saveShared(player, {
                customTitle: { text: pending.text, color: colorId, boughtAt: Date.now() }
            });
            customPending.delete(key);
            const title = customTitleFromProfile(getShared(player));
            if (title) await applyTitle(player, title, { silent: true });
            await reply(player, `§a[称号] 已更新自定义称号：§f${title ? title.prefix : pending.text}§a（颜色 ${colorLabelOf(colorId)}），花费 §e${CUSTOM_TITLE_COST} §a个${CURRENCY_LABEL}。`);
            scroll.logger.info(`玩家 ${player} 购买/修改自定义称号「${pending.text}」（${colorId}）`);
            return await showTitles(player, null);
        } catch (err) {
            scroll.logger.warn(`自定义称号处理失败: ${err && err.message ? err.message : err}`);
            return false;
        } finally {
            customBusy.delete(key);
        }
    };

    const handleCustomTitle = async (player, args, replyFn) => {
        if (!CUSTOM_TITLE_ENABLED) {
            await reply(player, '§c[称号] 服务器已关闭自定义称号功能。', replyFn);
            return;
        }
        const parts = Array.isArray(args) ? args.map(x => String(x).trim()).filter(Boolean) : [];
        // 支持 !title custom <文字> <颜色>
        let colorArg = null;
        if (parts.length > 1) {
            const last = parts[parts.length - 1].toLowerCase();
            if (CUSTOM_COLORS.some(c => c.id === last)) {
                colorArg = last;
                parts.pop();
            }
        }
        const rawText = parts.join(' ').trim();
        if (!rawText) {
            const current = customTitleOf(player);
            const lines = [
                '§6==== §e自定义称号 §6====',
                current
                    ? `§7当前: §f${current.prefix}§7（颜色 ${colorLabelOf(current.color)}）`
                    : '§7当前: §8未设置',
                `§7价格: §e${CUSTOM_TITLE_COST} 个${CURRENCY_LABEL} §7/ 次（修改文字或颜色均计一次）`,
                `§7长度上限: §f${CUSTOM_TITLE_MAX_WIDTH} §7个字符宽度（中文算 2 个）`,
                '§7限制: 不能使用成就称号的名称',
                '§7用法: §f!title custom <文字> §7→ 弹出颜色选择',
                '§7或直接: §f!title custom <文字> <颜色>'
            ];
            await replyLines(player, lines, replyFn);
            await sendButtonRow(player, [
                { label: '输入称号文字', suggest: '!title custom ', hover: '光标会填入命令，补全文字后回车' },
                { label: '我的称号', suggest: '!titles', hover: '返回称号列表' }
            ], '§8快捷: !title custom <文字> ｜ !titles', replyFn);
            return;
        }
        const check = validateCustomText(rawText);
        if (check.error) {
            await reply(player, `§c[称号] ${check.error}`, replyFn);
            return;
        }
        if (colorArg) {
            customPending.set(String(player).toLowerCase(), { text: check.text, at: Date.now() });
            await commitCustomTitle(player, colorArg);
            return;
        }
        customPending.set(String(player).toLowerCase(), { text: check.text, at: Date.now() });
        await showCustomColorPicker(player, check.text);
    };

    const handleTitleSelect = async (player, args, replyFn) => {
        const arg = String((args || [])[0] || '').trim();
        if (!arg) {
            await reply(player, '§e[称号] 用法: §f!title <称号名> §7或 §f!title clear §7（自定义: §f!title custom <文字>§7）', replyFn);
            return;
        }
        if (/^(clear|none|remove|卸下|取消|无)$/i.test(arg)) {
            await applyTitle(player, null, { replyFn });
            return;
        }
        if (/^(custom|自定义|diy)$/i.test(arg)) {
            await handleCustomTitle(player, (args || []).slice(1), replyFn);
            return;
        }
        await unlockTitles(player, { notify: true, replyFn });
        const shared = getShared(player);
        const title = titleById(arg, shared);
        if (!title) { await reply(player, `§c[称号] 未找到称号: §e${arg}`, replyFn); return; }
        if (title.isCustom) {
            await applyTitle(player, title, { replyFn });
            return;
        }
        const owned = new Set(Array.isArray(shared.titles) ? shared.titles : []);
        if (!owned.has(title.id)) { await reply(player, `§c[称号] 尚未解锁 §e${title.name} §c（需要：${title.desc}）`, replyFn); return; }
        await applyTitle(player, title, { replyFn });
    };

    // 服务器停止时由 lib/main 调用，重置队伍初始化标记
    const resetTeamsReady = () => { teamsReady = false; };

    // ---- 导出到共享上下文 ----
    Object.assign(ctx, { LEADER_CATS, LEADER_ALIASES, LEADER_DIALOG_KEYS, LEADER_SHORT_LABELS,
        showTop, TITLES, titleById, ensureTeams, unlockTitles, applyTitle, showTitles,
        handleTitleSelect, resetTeamsReady,
        CUSTOM_TITLE_ENABLED, CUSTOM_TITLE_COST, CUSTOM_TITLE_MAX_WIDTH, CUSTOM_COLORS,
        displayWeight, colorLabelOf, customTitleFromProfile, customTitleOf,
        validateCustomText, showCustomColorPicker, commitCustomTitle, handleCustomTitle });
};
