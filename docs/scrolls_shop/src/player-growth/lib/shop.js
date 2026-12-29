/**
 * 玩家成长中心 · 每日村民集市 / 盲盒 / 每日委托
 * 由 index.js 按顺序装配；所有状态都在工厂函数内创建，支持多实例互不干扰。
 */

module.exports = (ctx) => {
    // ---- 跨模块引用（ctx 由 index.js 注入） ----
    const BLIND_BOXES = ctx.BLIND_BOXES;
    const BLIND_BOX_DAILY_LIMIT = ctx.BLIND_BOX_DAILY_LIMIT;
    const BLIND_BOX_ENABLED = ctx.BLIND_BOX_ENABLED;
    const BLIND_BOX_LOOT = ctx.BLIND_BOX_LOOT;
    const BOUNTY_DAILY_LIMIT = ctx.BOUNTY_DAILY_LIMIT;
    const BOUNTY_ENABLED = ctx.BOUNTY_ENABLED;
    const BOUNTY_POOL = ctx.BOUNTY_POOL;
    const BOUNTY_SLOTS = ctx.BOUNTY_SLOTS;
    const CURRENCY_ITEM = ctx.CURRENCY_ITEM;
    const CURRENCY_LABEL = ctx.CURRENCY_LABEL;
    const DIALOG_SUPPORTED = ctx.DIALOG_SUPPORTED;
    const SHOP_BUY_SLOTS = ctx.SHOP_BUY_SLOTS;
    const SHOP_CATALOG = ctx.SHOP_CATALOG;
    const SHOP_DAILY_BUY_LIMIT = ctx.SHOP_DAILY_BUY_LIMIT;
    const SHOP_DAILY_SELL_EMERALD_CAP = ctx.SHOP_DAILY_SELL_EMERALD_CAP;
    const SHOP_DAILY_SELL_LIMIT = ctx.SHOP_DAILY_SELL_LIMIT;
    const SHOP_ENABLED = ctx.SHOP_ENABLED;
    const SHOP_LEVEL_WEIGHTS = ctx.SHOP_LEVEL_WEIGHTS;
    const SHOP_SELL_PER_TRADE = ctx.SHOP_SELL_PER_TRADE;
    const SHOP_SELL_SLOTS = ctx.SHOP_SELL_SLOTS;
    const awardCurrency = ctx.awardCurrency;
    const checkAchievements = ctx.checkAchievements;
    const dateKey = ctx.dateKey;
    const dlgTrigger = ctx.dlgTrigger;
    const getShared = ctx.getShared;
    const itemRow = ctx.itemRow;
    const makeBar = ctx.makeBar;
    const makeDailyRng = ctx.makeDailyRng;
    const makeDialog = ctx.makeDialog;
    const plainLine = ctx.plainLine;
    const reply = ctx.reply;
    const replyLines = ctx.replyLines;
    const romanNum = ctx.romanNum;
    const saveShared = ctx.saveShared;
    const { scroll } = ctx;
    const sendButtonRow = ctx.sendButtonRow;
    const sendDialog = ctx.sendDialog;
    const sendRichComponent = ctx.sendRichComponent;
    const tryOpenShopConfirmDialog = (...args) => ctx.tryOpenShopConfirmDialog(...args);
    const tryOpenShopDialog = (...args) => ctx.tryOpenShopDialog(...args);

    // ==================== 每日村民集市 ====================
    const replyShopLines = async (player, lines, replyFn) => {
        for (const line of lines) {
            if (line) await reply(player, line, replyFn);
        }
    };

    const hashShopSeed = (str) => {
        let h = 2166136261;
        for (let i = 0; i < str.length; i++) {
            h ^= str.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return h >>> 0;
    };

    const makeShopRng = (seed) => {
        let a = seed >>> 0;
        return () => {
            a = (a + 0x6D2B79F5) >>> 0;
            let t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    };

    const weightedPickIndex = (weights, rng) => {
        const total = weights.reduce((a, b) => a + Math.max(0, Number(b) || 0), 0);
        if (total <= 0) return Math.floor(rng() * weights.length);
        let roll = rng() * total;
        for (let i = 0; i < weights.length; i++) {
            roll -= Math.max(0, Number(weights[i]) || 0);
            if (roll < 0) return i;
        }
        return weights.length - 1;
    };

    const shopItemLabel = (id) => {
        const names = SHOP_CATALOG.itemNames || {};
        return names[id] || String(id || '').replace(/^minecraft:/, '');
    };

    const normalizeShopCosts = (costs) => {
        const map = new Map();
        for (const c of Array.isArray(costs) ? costs : []) {
            if (!c || !c.item) continue;
            const count = Math.max(1, Math.round(Number(c.count) || 1));
            map.set(c.item, (map.get(c.item) || 0) + count);
        }
        return Array.from(map.entries()).map(([item, count]) => ({ item, count }));
    };

    const shopCostsText = (costs) => normalizeShopCosts(costs)
        .map(c => `${c.count}×${shopItemLabel(c.item)}`).join(' + ');

    const shopEnchantsText = (enchants) => (Array.isArray(enchants) ? enchants : [])
        .map(e => `${e.name || e.id}${e.level > 1 ? ' ' + romanNum(e.level) : ''}`).join('、');

    const weightedPickFrom = (list, rng) => {
        const total = list.reduce((sum, x) => sum + Math.max(1, Number(x.weight) || 1), 0);
        let roll = rng() * total;
        for (const x of list) {
            roll -= Math.max(1, Number(x.weight) || 1);
            if (roll < 0) return x;
        }
        return list[list.length - 1];
    };

    const materializeBlindBoxLoot = (drop, rng) => {
        const enchants = SHOP_CATALOG.enchants || {};
        if (drop.kind === 'random_book') {
            const tier = drop.tier || 'normal';
            const pool = (tier === 'super'
                ? Object.keys(enchants).filter(id => {
                    const e = enchants[id];
                    if (!e) return false;
                    return e.tradeable || /mending|fortune|silk_touch|efficiency|sharpness|unbreaking|looting|protection/.test(id);
                  })
                : Object.keys(enchants).filter(id => enchants[id] && enchants[id].tradeable)
            ).filter(id => enchants[id] && enchants[id].name);
            if (pool.length) {
                const id = weightedPickFrom(pool.map(k => ({ k, weight: Math.max(1, Number(enchants[k].weight) || 1) })), rng).k;
                const e = enchants[id];
                const maxLevel = Math.max(1, Number(e.maxLevel) || 1);
                const level = Math.max(1, Math.min(maxLevel, 1 + Math.floor(rng() * maxLevel)));
                return {
                    item: 'minecraft:enchanted_book', count: 1,
                    enchants: [{ id, name: e.name, level, desc: e.desc || '' }],
                    label: `附魔书（${e.name}${level > 1 ? ' ' + romanNum(level) : ''}）`
                };
            }
        }
        if (drop.kind === 'random_gear') {
            const tier = drop.tier || 'super';
            const gearPool = [
                { item: 'minecraft:diamond_sword', pool: ['sharpness', 'smite', 'looting', 'unbreaking', 'fire_aspect'] },
                { item: 'minecraft:diamond_pickaxe', pool: ['efficiency', 'fortune', 'unbreaking', 'silk_touch'] },
                { item: 'minecraft:diamond_chestplate', pool: ['protection', 'unbreaking', 'thorns'] },
                { item: 'minecraft:diamond_helmet', pool: ['protection', 'respiration', 'aqua_affinity', 'unbreaking'] },
                { item: 'minecraft:diamond_leggings', pool: ['protection', 'unbreaking'] },
                { item: 'minecraft:diamond_boots', pool: ['protection', 'feather_falling', 'depth_strider', 'unbreaking'] }
            ];
            const pick = gearPool[Math.floor(rng() * gearPool.length)];
            const eKeys = pick.pool.filter(k => enchants['minecraft:' + k]);
            const rollCount = Math.min(eKeys.length, 1 + Math.floor(rng() * 2));
            const picked = [];
            const used = new Set();
            for (let i = 0; i < rollCount; i++) {
                const avail = eKeys.filter(k => !used.has(k));
                if (!avail.length) break;
                const key = avail[Math.floor(rng() * avail.length)];
                used.add(key);
                const e = enchants['minecraft:' + key];
                const level = Math.max(1, 1 + Math.floor(rng() * Math.max(1, Number(e.maxLevel) || 1)));
                picked.push({ id: 'minecraft:' + key, name: e.name, level, desc: e.desc || '' });
            }
            const enchText = picked.map(e => `${e.name}${e.level > 1 ? ' ' + romanNum(e.level) : ''}`).join('、');
            return {
                item: pick.item, count: 1, enchants: picked,
                label: `${shopItemLabel(pick.item)}${tier === 'super' ? '' : ''}${enchText ? `（${enchText}）` : ''}`
            };
        }
        const count = Math.max(1, Math.round(Number(drop.count) || 1));
        const label = `${shopItemLabel(drop.item)} ×${count}`;
        return { item: drop.item, count, enchants: [], label };
    };

    const rollBlindBox = (box, playerKey) => {
        const pool = BLIND_BOX_LOOT[box.tier] || [];
        const rng = makeShopRng(hashShopSeed(`blind-box:${box.id}:${playerKey}:${Date.now()}:${Math.random()}`));
        const drop = weightedPickFrom(pool, rng);
        return materializeBlindBoxLoot(drop, rng);
    };

    const giveBlindBoxLoot = async (player, loot) => {
        let spec = loot.item;
        const ench = Array.isArray(loot.enchants) ? loot.enchants : [];
        if (ench.length) {
            const component = loot.item === 'minecraft:enchanted_book' ? 'stored_enchantments' : 'enchantments';
            const map = ench.map(e => `${String(e.id || '').replace(/^minecraft:/, '')}:${Math.max(1, Number(e.level) || 1)}`).join(',');
            if (map) spec = `${loot.item}[${component}={${map}}]`;
        }
        try { return await scroll.players.give(player, spec, Math.max(1, loot.count || 1)); } catch (_) { return false; }
    };

    const resolveShopOfferDynamic = (entry, rng) => {
        const enchants = SHOP_CATALOG.enchants || {};
        const costs = normalizeShopCosts(entry.costs);
        let resolvedEnchants = [];
        let finalCosts = costs;
        if (entry.dynamic && Array.isArray(entry.dynamic.enchant_pool) && entry.dynamic.enchant_pool.length) {
            const pool = entry.dynamic.enchant_pool.map((id) => ({ id, ...(enchants[id] || {}) }))
                .filter(e => e.id && e.name);
            if (pool.length) {
                if (entry.dynamic.type === 'random_book') {
                    const e = pool[weightedPickIndex(pool.map(x => Math.max(1, Number(x.weight) || 1)), rng)];
                    const level = Math.max(1, 1 + Math.floor(rng() * Math.max(1, Number(e.maxLevel) || 1)));
                    resolvedEnchants = [{ id: e.id, name: e.name, level, desc: e.desc || '', weight: e.weight, maxLevel: e.maxLevel }];
                    let price = 5 + level * 2;
                    if (e.doublePrice) price *= 2;
                    finalCosts = normalizeShopCosts([{ item: 'minecraft:emerald', count: price }, ...costs.filter(c => c.item !== 'minecraft:emerald')]);
                } else if (entry.dynamic.type === 'gear_levels') {
                    const picks = [];
                    const used = new Set();
                    const wantCount = pool.length > 1 && rng() < 0.35 ? 2 : 1;
                    for (let i = 0; i < wantCount; i++) {
                        const avail = pool.filter(x => !used.has(x.id));
                        if (!avail.length) break;
                        const e = avail[weightedPickIndex(avail.map(x => Math.max(1, Number(x.weight) || 1)), rng)];
                        used.add(e.id);
                        const level = Math.max(1, 1 + Math.floor(rng() * Math.max(1, Number(e.maxLevel) || 1)));
                        picks.push({ id: e.id, name: e.name, level, desc: e.desc || '', weight: e.weight, maxLevel: e.maxLevel });
                    }
                    resolvedEnchants = picks;
                    const emeraldCost = costs.find(c => c.item === 'minecraft:emerald');
                    const base = emeraldCost ? emeraldCost.count : 1;
                    const surcharge = picks.reduce((sum, e) => sum + e.level, 0);
                    finalCosts = normalizeShopCosts([
                        { item: 'minecraft:emerald', count: base + surcharge },
                        ...costs.filter(c => c.item !== 'minecraft:emerald')
                    ]);
                }
            }
        }
        const price = finalCosts.filter(c => c.item === 'minecraft:emerald').reduce((s, c) => s + c.count, 0);
        return {
            id: entry.id,
            profession: entry.profession,
            professionName: entry.professionName,
            level: entry.level,
            kind: entry.kind,
            costs: finalCosts,
            gives: { item: entry.gives.item, count: Math.max(1, Number(entry.gives.count) || 1) },
            enchants: resolvedEnchants,
            emeraldPrice: price,
            limit: entry.kind === 'buy'
                ? ((entry.level >= 4 || price >= 10) ? 1 : 2)
                : SHOP_SELL_PER_TRADE,
            note: entry.note || ''
        };
    };

    const generateShopSnapshot = (dateStr) => {
        const rng = makeShopRng(hashShopSeed(`player-growth-shop:${dateStr}`));
        const buyPool = (SHOP_CATALOG.trades || []).filter(t => t && t.kind === 'buy');
        const sellPool = (SHOP_CATALOG.trades || []).filter(t => t && t.kind === 'sell');
        const chosenIds = new Set();
        const chosenItems = new Set();
        const professionCount = {};
        const pickOffer = (pool) => {
            const filterBase = pool.filter(t => t && !chosenIds.has(t.id) && !chosenItems.has(t.gives.item));
            let candidates = filterBase.filter(t => (professionCount[t.profession] || 0) < 2);
            if (!candidates.length) candidates = filterBase;
            if (!candidates.length) candidates = pool.filter(t => t && !chosenIds.has(t.id));
            if (!candidates.length) return null;
            const levelSet = Array.from(new Set(candidates.map(t => Math.max(1, Math.min(5, Number(t.level) || 1))))).sort((a, b) => a - b);
            const levelWeights = levelSet.map(lv => SHOP_LEVEL_WEIGHTS[lv - 1] || 1);
            const pickLevel = levelSet[weightedPickIndex(levelWeights, rng)];
            const levelCandidates = candidates.filter(t => Math.max(1, Math.min(5, Number(t.level) || 1)) === pickLevel);
            const entry = levelCandidates[Math.floor(rng() * levelCandidates.length)];
            const offer = resolveShopOfferDynamic(entry, rng);
            chosenIds.add(entry.id);
            chosenItems.add(offer.gives.item);
            professionCount[entry.profession] = (professionCount[entry.profession] || 0) + 1;
            return offer;
        };
        const buy = [];
        for (let i = 0; i < SHOP_BUY_SLOTS; i++) {
            const o = pickOffer(buyPool);
            if (!o) break;
            buy.push(o);
        }
        const sell = [];
        for (let i = 0; i < SHOP_SELL_SLOTS; i++) {
            const o = pickOffer(sellPool);
            if (!o) break;
            sell.push(o);
        }
        buy.forEach((o, i) => { o.slot = i + 1; });
        sell.forEach((o, i) => { o.slot = i + 1; });
        const blindBoxes = BLIND_BOX_ENABLED ? BLIND_BOXES.map((box, i) => ({
            id: box.id, tier: box.tier, name: box.name, cost: box.cost,
            icon: box.icon, color: box.color, summary: box.summary, slot: i + 1
        })) : [];
        return { date: dateStr, buy, sell, blindBoxes, generatedAt: Date.now() };
    };

    const getShopSnapshot = () => {
        const today = dateKey();
        let cached = null;
        try { cached = scroll.sharedStorage ? scroll.sharedStorage.get('shop_snapshot', null) : null; } catch (_) {}
        if (cached && cached.date === today && Array.isArray(cached.buy) && Array.isArray(cached.sell)) {
            if (!Array.isArray(cached.blindBoxes)) {
                cached.blindBoxes = BLIND_BOX_ENABLED ? BLIND_BOXES.map((box, i) => ({
                    id: box.id, tier: box.tier, name: box.name, cost: box.cost,
                    icon: box.icon, color: box.color, summary: box.summary, slot: i + 1
                })) : [];
            }
            return cached;
        }
        const snapshot = generateShopSnapshot(today);
        try { if (scroll.sharedStorage) scroll.sharedStorage.set('shop_snapshot', snapshot); } catch (_) {}
        return snapshot;
    };

    const ensureShopDay = (player) => {
        if (!player || !scroll.playerData) return {};
        const shared = getShared(player) || {};
        const today = dateKey();
        if (shared.shop_date !== today) {
            const patch = {
                shop_date: today,
                shop_bought: {},
                shop_sold: {},
                shop_buy_total: 0,
                shop_sell_total: 0,
                shop_sell_emeralds: 0,
                blind_box_bought: {},
                blind_box_total: 0
            };
            saveShared(player, patch);
            return { ...shared, ...patch };
        }
        return shared;
    };

    // 通过兼容层物品查询/移除接口与背包交互（需要输出查询通道：RCON / 扩展 / MSMP 扩展）
    const waitForClearCount = async (player, item) => {
        if (!scroll.capabilities.has('players.count_item')) return null;
        try { return await scroll.players.countItem(player, item); } catch (_) { return null; }
    };

    const checkShopCosts = async (player, costs) => {
        const normalized = normalizeShopCosts(costs);
        const missing = [];
        for (const cost of normalized) {
            let have = await waitForClearCount(player, cost.item);
            if (have === null) have = await waitForClearCount(player, cost.item);
            if (have === null) return { error: 'check_failed', missing: [] };
            if (have < cost.count) missing.push({ item: cost.item, need: cost.count, have });
        }
        return { ok: missing.length === 0, missing };
    };

    const refundShopCosts = async (player, taken) => {
        for (const cost of taken) {
            if (!cost || !cost.count) continue;
            try { await scroll.players.give(player, cost.item, cost.count); } catch (_) {}
        }
    };

    const consumeShopCosts = async (player, costs) => {
        if (!scroll.capabilities.has('players.remove_item')) return false;
        const taken = [];
        for (const cost of normalizeShopCosts(costs)) {
            const have = await waitForClearCount(player, cost.item);
            if (have !== null && have < cost.count) {
                await refundShopCosts(player, taken);
                return false;
            }
            try {
                const removed = await scroll.players.removeItem(player, cost.item, cost.count);
                if (removed === false) {
                    await refundShopCosts(player, taken);
                    return false;
                }
            } catch (_) {
                await refundShopCosts(player, taken);
                return false;
            }
            taken.push({ item: cost.item, count: cost.count });
        }
        return true;
    };

    const redeemBountyItem = async (player, item, count) => {
        return await consumeShopCosts(player, [{ item, count }]);
    };

    const giveShopOffer = async (player, offer) => {
        const item = offer.gives.item;
        const count = Math.max(1, Number(offer.gives.count) || 1);
        let spec = item;
        const ench = Array.isArray(offer.enchants) ? offer.enchants : [];
        if (ench.length) {
            const component = item === 'minecraft:enchanted_book' ? 'stored_enchantments' : 'enchantments';
            const map = ench.map(e => `${String(e.id || '').replace(/^minecraft:/, '')}:${Math.max(1, Number(e.level) || 1)}`).join(',');
            if (map) spec = `${item}[${component}={${map}}]`;
        }
        try { return await scroll.players.give(player, spec, count); } catch (_) { return false; }
    };

    const shopOfferLine = (offer, shared, kind) => {
        const enchList = Array.isArray(offer.enchants) ? offer.enchants : [];
        const enchNames = enchList.map(e => `${e.name}${e.level > 1 ? ' ' + romanNum(e.level) : ''}`).join('、');
        const enchTag = enchNames ? ` §d[附魔: ${enchNames}]` : '';
        const giveLabel = `${shopItemLabel(offer.gives.item)}${offer.gives.count > 1 ? ` ×${offer.gives.count}` : ''}`;
        if (kind === 'buy') {
            const used = Number(shared.shop_bought?.[offer.id]) || 0;
            const state = used >= offer.limit ? '§c已达限购' : `§8限购 ${offer.limit}，已购 ${used}`;
            return `§7[${offer.slot}] §b${offer.professionName} §fLv.${offer.level} §f${giveLabel}${enchTag} §7← §e${shopCostsText(offer.costs)} ${state}`;
        }
        const used = Number(shared.shop_sold?.[offer.id]) || 0;
        const state = used >= offer.limit ? '§c已达限卖' : `§8限卖 ${offer.limit}，已卖 ${used}`;
        return `§7[${offer.slot}] §b${offer.professionName} §fLv.${offer.level} §f${shopCostsText(offer.costs)} §7→ §a${giveLabel} ${state}`;
    };

    const shopOfferHover = (offer, kind) => {
        const parts = [`${offer.professionName} Lv.${offer.level}`];
        if (kind === 'buy') {
            parts.push(`商品: ${shopItemLabel(offer.gives.item)}${offer.gives.count > 1 ? ` ×${offer.gives.count}` : ''}`);
            parts.push(`支付: ${shopCostsText(offer.costs)}`);
        } else {
            parts.push(`你需要给出: ${shopCostsText(offer.costs)}`);
            parts.push(`获得: ${shopItemLabel(offer.gives.item)} ×${offer.gives.count}`);
        }
        if (Array.isArray(offer.enchants) && offer.enchants.length) {
            for (const e of offer.enchants) parts.push(`附魔: ${e.name} ${romanNum(e.level)} - ${e.desc || '无说明'}`);
        }
        if (offer.note) parts.push(`备注: ${offer.note}`);
        parts.push(`点击填入命令，按 Enter 执行`);
        return parts.join('\n');
    };

    const sendShopOffer = async (player, offer, shared, kind, replyFn) => {
        const plain = shopOfferLine(offer, shared, kind);
        if (!scroll.messages || typeof scroll.messages.send !== 'function') {
            return reply(player, `${plain} §8[详情: !shop info ${kind} ${offer.slot}]`, replyFn);
        }
        const suggest = `!shop ${kind} ${offer.slot}`;
        const component = {
            text: '',
            extra: [
                {
                    text: plain,
                    clickEvent: { action: 'suggest_command', value: suggest },
                    hoverEvent: { action: 'show_text', value: shopOfferHover(offer, kind) }
                },
                { text: ' §8[详情]', clickEvent: { action: 'suggest_command', value: `!shop info ${kind} ${offer.slot}` }, hoverEvent: { action: 'show_text', value: `点击填入 !shop info ${kind} ${offer.slot}` } }
            ]
        };
        await sendRichComponent(player, component, plain, replyFn);
    };

    const showShop = async (player, replyFn) => {
        if (!SHOP_ENABLED) return reply(player, '§c[集市] 村民集市当前未启用（缺少商品目录）。', replyFn);
        if (DIALOG_SUPPORTED) {
            const opened = await tryOpenShopDialog(player);
            if (opened) return;
        }
        const snapshot = getShopSnapshot();
        const shared = ensureShopDay(player);
        const buyTotal = Number(shared.shop_buy_total) || 0;
        const sellTotal = Number(shared.shop_sell_total) || 0;
        const sellEmeralds = Number(shared.shop_sell_emeralds) || 0;
        await replyLines(player, [
            `§6==== §e今日村民集市 §6(${snapshot.date}) §e====`,
            '§8全服同款商品，每日 0 点刷新；点击商品可填入购买/出售命令',
            '§e【购买】§7用绿宝石向村民购买今日商品'
        ], replyFn);
        if (!snapshot.buy.length) await reply(player, '§7今日暂无商品', replyFn);
        for (const o of snapshot.buy) await sendShopOffer(player, o, shared, 'buy', replyFn);
        await reply(player, '§e【收购】§7把物品卖给村民换取绿宝石', replyFn);
        if (!snapshot.sell.length) await reply(player, '§7今日暂无收购', replyFn);
        for (const o of snapshot.sell) await sendShopOffer(player, o, shared, 'sell', replyFn);
        if (BLIND_BOX_ENABLED && Array.isArray(snapshot.blindBoxes) && snapshot.blindBoxes.length) {
            await reply(player, '§e【盲盒】§7每日各限购 1 个，随机获得奖励', replyFn);
            for (const box of snapshot.blindBoxes) {
                const used = Number((shared.blind_box_bought || {})[box.id]) || 0;
                await reply(player, `§7[盲盒] §d${box.name} §7← §e${box.cost} 个绿宝石 §8(${used >= 1 ? '今日已购' : '每日限购 1'}) §8!shop blindbox ${box.tier}`, replyFn);
            }
        }
        await reply(player, `§7今日购买: §e${buyTotal}§7/${SHOP_DAILY_BUY_LIMIT} ${makeBar(buyTotal, SHOP_DAILY_BUY_LIMIT, 8)}`, replyFn);
        await reply(player, `§7今日收购: §e${sellTotal}§7/${SHOP_DAILY_SELL_LIMIT} ${makeBar(sellTotal, SHOP_DAILY_SELL_LIMIT, 8)} §7卖得: §a${sellEmeralds}§7/${SHOP_DAILY_SELL_EMERALD_CAP}`, replyFn);
        await sendButtonRow(player, [
            { label: '商品详情', suggest: '!shop info buy 1', hover: '查看商品与附魔效果' },
            { label: '限购说明', suggest: '!shop limit', hover: '查看每日限购/限卖规则' },
            { label: '成长中心', suggest: '!growth', hover: '返回玩家成长中心总览' }
        ], '§8快捷: !shop info buy 1 ｜ !shop limit ｜ !growth', replyFn);
    };

    const showShopInfo = async (player, args, replyFn) => {
        if (!SHOP_ENABLED) return reply(player, '§c[集市] 村民集市当前未启用。', replyFn);
        if (!Array.isArray(args) || !args.length) {
            await reply(player, '§e用法: §f!shop info buy|sell <序号> §7（例如 !shop info buy 1）', replyFn);
            return;
        }
        const snapshot = getShopSnapshot();
        const shared = ensureShopDay(player);
        const first = String(args[0] || '').toLowerCase();
        let kind = first;
        let idx = parseInt(args[1], 10);
        if (kind === '购买') kind = 'buy';
        if (kind === '收购' || kind === '出售') kind = 'sell';
        if (kind !== 'buy' && kind !== 'sell') {
            idx = parseInt(args[0], 10);
            kind = snapshot.buy.some(o => o.slot === idx) ? 'buy' : 'sell';
        }
        const pool = kind === 'buy' ? snapshot.buy : snapshot.sell;
        const offer = pool.find(o => o.slot === idx);
        if (!offer) return reply(player, '§c[集市] 找不到该商品，请使用 !shop 查看今日商品序号。', replyFn);
        if (DIALOG_SUPPORTED) {
            const opened = await tryOpenShopConfirmDialog(player, kind, idx);
            if (opened) return;
        }
        const usedKey = kind === 'buy' ? shared.shop_bought : shared.shop_sold;
        const used = Number(usedKey?.[offer.id]) || 0;
        const remaining = Math.max(0, offer.limit - used);
        const lines = [];
        lines.push(`§6==== §e商品详情 §6====`);
        lines.push(`§7商人: §b${offer.professionName} §fLv.${offer.level} §8(${kind === 'buy' ? '购买' : '收购'})`);
        lines.push(`§7商品: §f${shopItemLabel(offer.gives.item)}${offer.gives.count > 1 ? ` ×${offer.gives.count}` : ''}`);
        if (Array.isArray(offer.enchants) && offer.enchants.length) {
            for (const e of offer.enchants) {
                lines.push(`§d附魔: §f${e.name} ${romanNum(e.level)} §7- ${e.desc || '无说明'}`);
            }
        }
        if (offer.note) lines.push(`§7备注: §f${offer.note}`);
        lines.push(`§7${kind === 'buy' ? '支付' : '你需要给出'}: §e${shopCostsText(offer.costs)}`);
        lines.push(`§7今日${kind === 'buy' ? '限购' : '限卖'}: §a${used}/${offer.limit} §7剩余: §e${remaining} 次${remaining <= 0 ? ' §c（今日已达上限）' : ''}`);
        lines.push(`§8使用 !shop ${kind} ${offer.slot} 进行交易`);
        await replyLines(player, lines, replyFn);
        await sendButtonRow(player, [
            { label: kind === 'buy' ? '购买' : '出售', suggest: `!shop ${kind} ${offer.slot}`, hover: `执行 ${kind === 'buy' ? '购买' : '出售'} 命令`, color: remaining > 0 ? 'green' : 'gray' },
            { label: '返回集市', suggest: '!shop', hover: '查看今日全部商品' }
        ], `§8操作: !shop ${kind} ${offer.slot} ｜ !shop`, replyFn);
    };

    const showShopLimit = async (player, replyFn) => {
        const shared = ensureShopDay(player);
        if (DIALOG_SUPPORTED) {
            const body = [
                itemRow('minecraft:emerald',
                    `§7购买 §8: §a每日最多 ${SHOP_DAILY_BUY_LIMIT} 次§7（今日已购 §e${Number(shared.shop_buy_total) || 0}§7 次）\n§8· 普通商品单品限购 2 次，4/5 级或高价商品限购 1 次`,
                    { showTooltip: false, descWidth: 300 }
                ),
                itemRow('minecraft:chest',
                    `§7收购 §8: §a每日最多 ${SHOP_DAILY_SELL_LIMIT} 次§7（今日已售 §e${Number(shared.shop_sell_total) || 0}§7 次）\n§8· 每件收购单品限卖 ${SHOP_SELL_PER_TRADE} 次，每日出售最多获得 ${SHOP_DAILY_SELL_EMERALD_CAP} 个绿宝石（今日已得 ${Number(shared.shop_sell_emeralds) || 0} 个）`,
                    { showTooltip: false, descWidth: 300 }
                ),
                itemRow('minecraft:chest', `§7盲盒 §8: §7普通盲盒 §e32 §7绿宝石、超级盲盒 §e64 §7绿宝石\n§8· 每日限购 ${BLIND_BOX_DAILY_LIMIT} 个（普通/超级二选一）`, { showTooltip: false, descWidth: 300 }),
                plainLine(`§8每日 0 点刷新全服同款 ${SHOP_BUY_SLOTS + SHOP_SELL_SLOTS} 件商品（${SHOP_BUY_SLOTS} 买 + ${SHOP_SELL_SLOTS} 收）`, 340)
            ];
            const actions = [
                dlgTrigger('返回集市', 2, '查看今日商品', 155, 'gold'),
                dlgTrigger('成长中心', 1, '返回成长中心主菜单', 155, 'aqua')
            ];
            const opened = await sendDialog(player, makeDialog({ title: '集市限购说明', body, actions, columns: 2 }));
            if (opened) return;
        }
        const lines = [
            '§6==== §e集市限购说明 §6====',
            `§7购买: 每日最多 §a${SHOP_DAILY_BUY_LIMIT}§7 次（今日已购 §e${Number(shared.shop_buy_total) || 0}§7 次）`,
            `§8  · 普通商品单品限购 2 次，4/5 级或高价商品限购 1 次`,
            `§7收购: 每日最多 §a${SHOP_DAILY_SELL_LIMIT}§7 次（今日已售 §e${Number(shared.shop_sell_total) || 0}§7 次）`,
            `§8  · 每件收购单品限卖 ${SHOP_SELL_PER_TRADE} 次，每日出售最多获得 ${SHOP_DAILY_SELL_EMERALD_CAP} 个绿宝石（今日已得 ${Number(shared.shop_sell_emeralds) || 0} 个）`,
            `§8  · 每日 0 点刷新全服同款 ${SHOP_BUY_SLOTS + SHOP_SELL_SLOTS} 件商品（${SHOP_BUY_SLOTS} 买 + ${SHOP_SELL_SLOTS} 收）`,
            '§8以上规则仅自己可见；点击下方按钮返回集市'
        ];
        await replyLines(player, lines, replyFn);
        await sendButtonRow(player, [
            { label: '返回集市', suggest: '!shop', hover: '查看今日商品' },
            { label: '成长中心', suggest: '!growth', hover: '查看成长总览' }
        ], '§8!shop ｜ !growth', replyFn);
    };

    const shopReply = async (player, message, replyFn) => {
        if (DIALOG_SUPPORTED && SHOP_ENABLED) {
            const opened = await tryOpenShopDialog(player, message);
            if (opened) return true;
        }
        await reply(player, message, replyFn);
        return false;
    };

    const shopQueues = new Map();

    const runShopQueue = (player, task) => {
        const key = String(player || '').toLowerCase();
        const prev = shopQueues.get(key) || Promise.resolve();
        const next = prev.catch(() => {}).then(task).catch((err) => {
            try { scroll.logger.warn(`集市交易异常: ${err && err.message ? err.message : err}`); } catch (_) {}
        }).finally(() => {
            if (shopQueues.get(key) === next) shopQueues.delete(key);
        });
        shopQueues.set(key, next);
        return next;
    };

    const handleShopBuy = async (player, args, replyFn) => {
        if (!SHOP_ENABLED) return shopReply(player, '§c[集市] 村民集市当前未启用。', replyFn);
        if (!scroll.playerData) return shopReply(player, '§c[集市] 玩家档案模块不可用，无法记录限购。', replyFn);
        const idx = parseInt(args[0], 10);
        if (!Number.isFinite(idx)) return shopReply(player, '§c用法: !shop buy <序号>', replyFn);
        const snapshot = getShopSnapshot();
        const offer = snapshot.buy.find(o => o.slot === idx);
        if (!offer) return shopReply(player, '§c[集市] 无效的购买序号，请使用 !shop 查看今日商品。', replyFn);
        const shared = ensureShopDay(player);
        const buyTotal = Number(shared.shop_buy_total) || 0;
        if (buyTotal >= SHOP_DAILY_BUY_LIMIT) return shopReply(player, `§c[集市] 今日购买次数已达上限（${SHOP_DAILY_BUY_LIMIT} 次），明天再来吧。`, replyFn);
        const bought = Number(shared.shop_bought?.[offer.id]) || 0;
        if (bought >= offer.limit) return shopReply(player, `§c[集市] 今日该商品已限购（${offer.limit} 次）。`, replyFn);
        const check = await checkShopCosts(player, offer.costs);
        if (check.error) return shopReply(player, '§c[集市] 无法确认背包物品数量，请稍后再试。', replyFn);
        if (!check.ok) {
            const missing = check.missing.map(m => `${shopItemLabel(m.item)} 需要 ${m.need}，现有 ${m.have}`).join('；');
            return shopReply(player, `§c[集市] 物品不足：${missing}`, replyFn);
        }
        if (!(await consumeShopCosts(player, offer.costs))) return shopReply(player, '§c[集市] 扣除物品失败（背包物品可能已变化），请稍后重试。', replyFn);
        if (!(await giveShopOffer(player, offer))) {
            await refundShopCosts(player, offer.costs);
            return shopReply(player, '§c[集市] 发放商品失败，已退回支付物品，请稍后重试。', replyFn);
        }
        const patch = {
            shop_bought: { ...(shared.shop_bought || {}), [offer.id]: bought + 1 },
            shop_buy_total: buyTotal + 1,
            shop_buy_total_alltime: (Number(shared.shop_buy_total_alltime) || 0) + 1
        };
        saveShared(player, patch);
        checkAchievements(player, { notify: true }).catch(() => {});
        const ench = shopEnchantsText(offer.enchants);
        const itemText = `${shopItemLabel(offer.gives.item)}${offer.gives.count > 1 ? ` ×${offer.gives.count}` : ''}${ench ? `（${ench}）` : ''}`;
        const remain = offer.limit - (bought + 1);
        const opened = await shopReply(player, `§a[集市] 购买成功：§f${itemText}§a，花费 §e${shopCostsText(offer.costs)}§a。今日购买 ${buyTotal + 1}/${SHOP_DAILY_BUY_LIMIT} 次，该商品剩余 ${remain} 次。`, replyFn);
        if (!opened && remain > 0) await sendButtonRow(player, [
            { label: '再买一次', suggest: `!shop buy ${offer.slot}`, hover: '再次购买同一商品（需背包材料足够）', color: 'green' },
            { label: '查看集市', suggest: '!shop', hover: '返回今日集市' }
        ], `§8!shop buy ${offer.slot} ｜ !shop`, replyFn);
    };

    const handleShopSell = async (player, args, replyFn) => {
        if (!SHOP_ENABLED) return shopReply(player, '§c[集市] 村民集市当前未启用。', replyFn);
        if (!scroll.playerData) return shopReply(player, '§c[集市] 玩家档案模块不可用，无法记录限卖。', replyFn);
        const idx = parseInt(args[0], 10);
        if (!Number.isFinite(idx)) return shopReply(player, '§c用法: !shop sell <序号>', replyFn);
        const snapshot = getShopSnapshot();
        const offer = snapshot.sell.find(o => o.slot === idx);
        if (!offer) return shopReply(player, '§c[集市] 无效的收购序号，请使用 !shop 查看今日收购。', replyFn);
        const shared = ensureShopDay(player);
        const sellTotal = Number(shared.shop_sell_total) || 0;
        if (sellTotal >= SHOP_DAILY_SELL_LIMIT) return shopReply(player, `§c[集市] 今日出售次数已达上限（${SHOP_DAILY_SELL_LIMIT} 次）。`, replyFn);
        const sold = Number(shared.shop_sold?.[offer.id]) || 0;
        if (sold >= offer.limit) return shopReply(player, `§c[集市] 今日该收购已限卖（${offer.limit} 次）。`, replyFn);
        const payout = Math.max(1, Number(offer.gives.count) || 1);
        const earned = Number(shared.shop_sell_emeralds) || 0;
        if (earned + payout > SHOP_DAILY_SELL_EMERALD_CAP) return shopReply(player, `§c[集市] 今日出售获得绿宝石已达上限（${SHOP_DAILY_SELL_EMERALD_CAP} 个）。`, replyFn);
        const check = await checkShopCosts(player, offer.costs);
        if (check.error) return shopReply(player, '§c[集市] 无法确认背包物品数量，请稍后再试。', replyFn);
        if (!check.ok) {
            const missing = check.missing.map(m => `${shopItemLabel(m.item)} 需要 ${m.need}，现有 ${m.have}`).join('；');
            return shopReply(player, `§c[集市] 物品不足：${missing}`, replyFn);
        }
        if (!(await consumeShopCosts(player, offer.costs))) return shopReply(player, '§c[集市] 扣除物品失败（背包物品可能已变化），请稍后重试。', replyFn);
        let gave = false;
        try { gave = await scroll.players.give(player, offer.gives.item, payout); } catch (_) { gave = false; }
        if (!gave) {
            await refundShopCosts(player, offer.costs);
            return shopReply(player, '§c[集市] 发放绿宝石失败，已退回物品，请稍后重试。', replyFn);
        }
        if (offer.gives.item === CURRENCY_ITEM && scroll.playerData && typeof scroll.playerData.add === 'function') {
            scroll.playerData.add(player, 'emeralds_earned', payout);
        }
        const patch = {
            shop_sold: { ...(shared.shop_sold || {}), [offer.id]: sold + 1 },
            shop_sell_total: sellTotal + 1,
            shop_sell_emeralds: earned + payout,
            shop_sell_total_alltime: (Number(shared.shop_sell_total_alltime) || 0) + 1
        };
        saveShared(player, patch);
        checkAchievements(player, { notify: true }).catch(() => {});
        await shopReply(player, `§a[集市] 收购成功：给出 §f${shopCostsText(offer.costs)}§a，获得 §e${payout}×${shopItemLabel(offer.gives.item)}§a。今日出售 ${sellTotal + 1}/${SHOP_DAILY_SELL_LIMIT} 次，获得 ${earned + payout}/${SHOP_DAILY_SELL_EMERALD_CAP} 绿宝石。`, replyFn);
    };

    const handleBlindBoxBuy = async (player, args, replyFn) => {
        if (!SHOP_ENABLED || !BLIND_BOX_ENABLED) return shopReply(player, '§c[集市] 盲盒当前未启用。', replyFn);
        if (!scroll.playerData) return shopReply(player, '§c[集市] 玩家档案模块不可用，无法记录盲盒购买。', replyFn);
        const keyArg = String((args && args[0]) || '').trim().toLowerCase();
        const box = BLIND_BOXES.find(b => b.id === keyArg || b.tier === keyArg || (b.tier === 'normal' && /普通|normal/.test(keyArg)) || (b.tier === 'super' && /超级|高级|super/.test(keyArg)));
        if (!box) return shopReply(player, '§c[集市] 用法: !shop blindbox normal|super', replyFn);
        const shared = ensureShopDay(player);
        const totalBought = Number(shared.blind_box_total) || 0;
        if (totalBought >= BLIND_BOX_DAILY_LIMIT) return shopReply(player, `§c[集市] 今日盲盒购买次数已达上限（${BLIND_BOX_DAILY_LIMIT} 次），明天再来吧。`, replyFn);
        const boxBought = Number((shared.blind_box_bought || {})[box.id]) || 0;
        if (boxBought >= 1) return shopReply(player, `§c[集市] 今日「${box.name}」已购买过（每日限购 1 次）。`, replyFn);
        const costs = [{ item: 'minecraft:emerald', count: box.cost }];
        const check = await checkShopCosts(player, costs);
        if (check.error) return shopReply(player, '§c[集市] 无法确认背包物品数量，请稍后再试。', replyFn);
        if (!check.ok) {
            const missing = check.missing.map(m => `${shopItemLabel(m.item)} 需要 ${m.need}，现有 ${m.have}`).join('；');
            return shopReply(player, `§c[集市] 物品不足：${missing}`, replyFn);
        }
        if (!(await consumeShopCosts(player, costs))) return shopReply(player, '§c[集市] 扣除物品失败，请稍后重试。', replyFn);
        const loot = rollBlindBox(box, String(player).toLowerCase());
        if (!(await giveBlindBoxLoot(player, loot))) {
            await refundShopCosts(player, costs);
            return shopReply(player, '§c[集市] 发放盲盒奖励失败，已退回绿宝石，请稍后重试。', replyFn);
        }
        const patch = {
            blind_box_bought: { ...(shared.blind_box_bought || {}), [box.id]: boxBought + 1 },
            blind_box_total: totalBought + 1,
            blindbox_total_alltime: (Number(shared.blindbox_total_alltime) || 0) + 1
        };
        saveShared(player, patch);
        checkAchievements(player, { notify: true }).catch(() => {});
        const msg = `§a[集市] 开启「${box.name}」成功：§f${loot.label}§a（花费 ${box.cost} 个绿宝石）。今日盲盒已购 ${totalBought + 1}/${BLIND_BOX_DAILY_LIMIT} 次。`;
        if (DIALOG_SUPPORTED) {
            const body = [
                itemRow(loot.item, `§a盲盒开启成功！\n${box.name} 获得：§f${loot.label}`, {
                    count: loot.count,
                    components: loot.enchants && loot.enchants.length ? (loot.item === 'minecraft:enchanted_book' ? { 'minecraft:stored_enchantments': Object.fromEntries(loot.enchants.map(e => [e.id, e.level])) } : { 'minecraft:enchantments': Object.fromEntries(loot.enchants.map(e => [e.id, e.level])) }) : null
                }),
                plainLine(`§7今日盲盒已购 §a${totalBought + 1}§7/${BLIND_BOX_DAILY_LIMIT} 次 §8| §7每日限购 1 个（普通/超级二选一）`, 340)
            ];
            const actions = [
                dlgTrigger('返回集市', 2, '查看今日集市', 155, 'gold'),
                dlgTrigger('成长中心', 1, '返回成长中心主菜单', 155, 'aqua')
            ];
            const opened = await sendDialog(player, makeDialog({ title: `盲盒奖励 · ${box.name}`, body, actions, columns: 2 }));
            if (opened) return;
        }
        await reply(player, msg, replyFn);
    };

    const handleShopCommand = async (player, args, replyFn) => {
        const sub = String(args[0] || '').toLowerCase();
        if (!sub || sub === 'help' || sub === '帮助') return showShop(player, replyFn);
        if (sub === 'buy' || sub === '购买') return runShopQueue(player, () => handleShopBuy(player, args.slice(1), replyFn));
        if (sub === 'sell' || sub === '出售' || sub === '收购') return runShopQueue(player, () => handleShopSell(player, args.slice(1), replyFn));
        if (sub === 'info' || sub === '详情') return showShopInfo(player, args.slice(1), replyFn);
        if (sub === 'limit' || sub === '限购') return showShopLimit(player, replyFn);
        if (sub === 'blindbox' || sub === 'blind' || sub === '盲盒') return runShopQueue(player, () => handleBlindBoxBuy(player, args.slice(1), replyFn));
        return reply(player, '§c用法: !shop ｜ !shop buy <序号> ｜ !shop sell <序号> ｜ !shop info buy|sell <序号> ｜ !shop limit', replyFn);
    };

    // ==================== 每日委托（悬赏板） ====================
    const generateBountySnapshot = (dateStr) => {
        const rng = makeDailyRng(`player-growth-bounty:${dateStr}`);
        const arr = BOUNTY_POOL.slice();
        for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        const items = arr.slice(0, Math.min(BOUNTY_SLOTS, arr.length)).map((x, i) => ({ ...x, slot: i + 1 }));
        return { date: dateStr, items, generatedAt: Date.now() };
    };

    const getBountySnapshot = () => {
        const today = dateKey();
        let cached = null;
        try { cached = scroll.sharedStorage ? scroll.sharedStorage.get('bounty_snapshot', null) : null; } catch (_) { cached = null; }
        if (cached && cached.date === today && Array.isArray(cached.items) && cached.items.length) return cached;
        const snap = generateBountySnapshot(today);
        try { if (scroll.sharedStorage) scroll.sharedStorage.set('bounty_snapshot', snap); } catch (_) {}
        return snap;
    };

    const ensureBountyDay = (player) => {
        const shared = getShared(player) || {};
        const today = dateKey();
        if (shared.bounty_date !== today) {
            const patch = { bounty_date: today, bounty_done: {}, bounty_total: 0 };
            saveShared(player, patch);
            return { ...shared, ...patch };
        }
        return shared;
    };

    const handleBountySubmit = async (player, slot, replyFn) => {
        if (!BOUNTY_ENABLED) return reply(player, '§7[委托] 每日委托当前未启用。', replyFn);
        if (!scroll.playerData) return reply(player, '§c[委托] 玩家档案模块不可用。', replyFn);
        const snapshot = getBountySnapshot();
        const shared = ensureBountyDay(player);
        const item = (snapshot.items || []).find(x => Number(x.slot) === Number(slot));
        if (!item) return reply(player, '§c[委托] 委托不存在，请重新打开悬赏板。', replyFn);
        const done = { ...(shared.bounty_done || {}) };
        if (done[item.id]) return reply(player, `§e[委托] 「${item.name}」今日已提交过啦。`, replyFn);
        if ((Number(shared.bounty_total) || 0) >= BOUNTY_DAILY_LIMIT) return reply(player, `§e[委托] 今日提交次数已达上限（${BOUNTY_DAILY_LIMIT} 次）。`, replyFn);
        const costs = [{ item: item.item, count: item.count }];
        const check = await checkShopCosts(player, costs);
        if (check.error) return reply(player, '§c[委托] 无法确认背包物品数量，请稍后再试。', replyFn);
        if (!check.ok) {
            const miss = check.missing.map(m => `${shopItemLabel(m.item)} 需要 ${m.need}，现有 ${m.have}`).join('；');
            return reply(player, `§c[委托] 物品不足：${miss}`, replyFn);
        }
        if (!(await consumeShopCosts(player, costs))) return reply(player, '§c[委托] 扣除物品失败，请稍后再试。', replyFn);
        if (!(await awardCurrency(player, item.reward))) {
            await refundShopCosts(player, costs);
            return reply(player, '§c[委托] 发放奖励失败，已退回提交物品，请稍后再试。', replyFn);
        }
        done[item.id] = true;
        saveShared(player, { bounty_done: done, bounty_total: (Number(shared.bounty_total) || 0) + 1, bounty_total_alltime: (Number(shared.bounty_total_alltime) || 0) + 1 });
        await checkAchievements(player, { notify: true });
        const name = shopItemLabel(item.item);
        if (DIALOG_SUPPORTED) {
            const body = [
                itemRow('minecraft:emerald', `§a委托完成！\n§7已上交 §f${item.count}×${name}\n§7获得 §e${item.reward} §7个${CURRENCY_LABEL}`, { showTooltip: false, descWidth: 300 }),
                plainLine(`§7今日委托已提交 §a${(Number(shared.bounty_total) || 0) + 1}§7/${BOUNTY_DAILY_LIMIT} 次`, 340)
            ];
            const actions = [
                dlgTrigger('悬赏板', 17, '返回每日委托', 155, 'gold'),
                dlgTrigger('成长中心', 1, '返回成长中心', 155, 'aqua')
            ];
            const opened = await sendDialog(player, makeDialog({ title: '委托完成', body, actions, columns: 2 }));
            if (opened) return;
        }
        await reply(player, `§a[委托] §7完成「§b${item.name}§7」上交 §f${item.count}×${name}§7，获得 §e${item.reward} §7个${CURRENCY_LABEL}。`, replyFn);
    };

    const showBounties = async (player, args, replyFn) => {
        if (!BOUNTY_ENABLED) {
            await reply(player, '§7[委托] 每日委托当前未启用。', replyFn);
            return;
        }
        const mode = String((args && args[0]) || '').trim().toLowerCase();
        const slotArg = parseInt(args && args[0], 10);
        if (Number.isFinite(slotArg)) return runShopQueue(player, () => handleBountySubmit(player, slotArg, replyFn));
        if (/^(submit|提交|交|上交)$/.test(mode)) {
            const slot = parseInt(args && args[1], 10);
            if (!Number.isFinite(slot)) return reply(player, '§e[委托] 用法: §f!bounty submit <序号>', replyFn);
            return runShopQueue(player, () => handleBountySubmit(player, slot, replyFn));
        }
        const snapshot = getBountySnapshot();
        const shared = ensureBountyDay(player);
        const done = shared.bounty_done || {};
        if (DIALOG_SUPPORTED) {
            const body = [plainLine(`§8📜 今日委托 §f${snapshot.date} §8| §7已提交 §a${Number(shared.bounty_total) || 0}§7/${BOUNTY_DAILY_LIMIT} 次`, 340)];
            for (const item of snapshot.items) {
                const name = shopItemLabel(item.item);
                const finished = !!done[item.id];
                body.push(itemRow(item.item,
                    `§b${item.name}\n§7需求: §f${item.count}×${name}\n§7报酬: §e${item.reward} §7个${CURRENCY_LABEL} §8| ${finished ? '§a已提交' : '§e可提交'}`,
                    { showTooltip: false, descWidth: 300 }
                ));
            }
            const actions = [];
            for (const item of snapshot.items) {
                const finished = !!done[item.id];
                actions.push(dlgTrigger(`提交委托 ${item.slot}`, 100 + item.slot, `${item.count}×${shopItemLabel(item.item)} → ${item.reward} 个${CURRENCY_LABEL}`, 155, finished ? 'gray' : 'green'));
            }
            actions.push(dlgTrigger('任务宝箱', 16, '查看任务宝箱', 155, 'gold'));
            actions.push(dlgTrigger('成长中心', 1, '返回成长中心', 155, 'aqua'));
            const opened = await sendDialog(player, makeDialog({ title: '每日委托', body, actions, columns: 2 }));
            if (opened) return;
        }
        const lines = [`§6==== §e每日委托 §6· §7已提交 ${Number(shared.bounty_total) || 0}/${BOUNTY_DAILY_LIMIT} §6====`];
        for (const item of snapshot.items) {
            const name = shopItemLabel(item.item);
            const finished = !!done[item.id];
            lines.push(`§7${item.slot}. §b${item.name} §f${item.count}×${name} §7→ §e${item.reward} 个${CURRENCY_LABEL} ${finished ? '§a[已提交]' : '§e[可提交]'}`);
            lines.push(`§8   !bounty submit ${item.slot}`);
        }
        lines.push('§8每日 0 点刷新，全服同款委托；提交会真实扣除背包物品');
        await replyLines(player, lines, replyFn);
    };

    // ---- 导出到共享上下文 ----
    Object.assign(ctx, { replyShopLines, hashShopSeed, makeShopRng, weightedPickIndex, shopItemLabel,
        normalizeShopCosts, shopCostsText, shopEnchantsText, weightedPickFrom,
        materializeBlindBoxLoot, rollBlindBox, giveBlindBoxLoot, resolveShopOfferDynamic,
        generateShopSnapshot, getShopSnapshot, ensureShopDay,
        waitForClearCount, checkShopCosts, refundShopCosts,
        consumeShopCosts, giveShopOffer, shopOfferLine, shopOfferHover, sendShopOffer, showShop,
        showShopInfo, showShopLimit, shopReply, shopQueues, runShopQueue, handleShopBuy,
        handleShopSell, handleBlindBoxBuy, handleShopCommand, generateBountySnapshot,
        getBountySnapshot, ensureBountyDay, handleBountySubmit, showBounties });
};
