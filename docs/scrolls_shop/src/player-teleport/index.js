/**
 * 玩家互助传送 (Player Teleport Requests) · Bridge API v1
 *
 * 玩家 A 输入 !tp <玩家> 向在线玩家发起传送请求；
 * 目标输入 !apply 同意后，A 传送到目标身边；!deny 可拒绝。
 */
module.exports = async function(scroll) {
    const cfg = scroll.config || {};
    const has = (cap) => scroll.capabilities.has(cap);
    const toInt = (v, fallback, min, max) => {
        const n = Number(v);
        if (!Number.isFinite(n)) return fallback;
        return Math.max(min, Math.min(max, Math.round(n)));
    };
    const TTL_MS = toInt(cfg.requestTimeoutSeconds, 60, 10, 600) * 1000;
    const COOLDOWN_MS = toInt(cfg.cooldownSeconds, 5, 0, 300) * 1000;
    const MAX_PENDING = toInt(cfg.maxPendingPerTarget, 5, 1, 30);
    const ENABLE_SOUND = cfg.enableSound !== false && has('messages.sound');

    const pendingByTarget = new Map();
    const lastRequestAt = new Map();

    const sanitizeName = (raw) => {
        const name = String(raw || '').trim();
        if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) return '';
        return name;
    };
    const onlinePlayers = async () => {
        try {
            const list = await scroll.players.list();
            return (list || []).map(p => (typeof p === 'string' ? p : p && p.name)).filter(Boolean);
        } catch (_) { return []; }
    };
    const findOnlineName = async (name) => {
        const key = String(name || '').toLowerCase();
        return (await onlinePlayers()).find(p => p.toLowerCase() === key) || '';
    };
    const send = (target, msg) => {
        scroll.messages.send(target, msg).catch(() => {});
    };
    const sound = (target, soundName) => {
        if (!ENABLE_SOUND) return;
        scroll.messages.sound(target, soundName).catch(() => {});
    };
    const pruneExpired = async (now = Date.now()) => {
        for (const [targetKey, list] of Array.from(pendingByTarget.entries())) {
            const keep = [];
            for (const req of list) {
                if (req.expiresAt <= now) {
                    send(req.fromName, `§7[传送] §e你发给 §b${req.targetName} §e的传送请求已过期。`);
                } else {
                    keep.push(req);
                }
            }
            if (keep.length) pendingByTarget.set(targetKey, keep);
            else pendingByTarget.delete(targetKey);
        }
    };

    const removeRequest = (targetKey, fromName) => {
        const list = pendingByTarget.get(targetKey);
        if (!list) return null;
        const idx = list.findIndex(r => r.fromName.toLowerCase() === String(fromName).toLowerCase());
        if (idx < 0) return null;
        const [req] = list.splice(idx, 1);
        if (!list.length) pendingByTarget.delete(targetKey);
        else pendingByTarget.set(targetKey, list);
        return req;
    };

    const handleTp = async (player, rawTarget) => {
        const targetArg = sanitizeName(rawTarget);
        if (!targetArg) {
            send(player, '§e[传送] 用法: §f!tp <玩家名> §7（例如 !tp Henvei）');
            return;
        }
        if (targetArg.toLowerCase() === String(player).toLowerCase()) {
            send(player, '§c[传送] 你不能向自己发送传送请求。');
            return;
        }
        const target = await findOnlineName(targetArg);
        if (!target) {
            send(player, `§c[传送] 玩家 §e${targetArg} §c当前不在线。`);
            return;
        }
        const now = Date.now();
        const fromKey = String(player).toLowerCase();
        const last = lastRequestAt.get(fromKey) || 0;
        if (COOLDOWN_MS > 0 && now - last < COOLDOWN_MS) {
            const wait = Math.ceil((COOLDOWN_MS - (now - last)) / 1000);
            send(player, `§c[传送] 请求发送太快了，请 §e${wait} §c秒后再试。`);
            return;
        }
        await pruneExpired(now);
        const targetKey = target.toLowerCase();
        const list = (pendingByTarget.get(targetKey) || []).filter(r => r.expiresAt > now);
        const existing = list.find(r => r.fromName.toLowerCase() === fromKey);
        if (existing) {
            existing.expiresAt = now + TTL_MS;
            existing.fromName = player;
            pendingByTarget.set(targetKey, list);
        } else {
            if (list.length >= MAX_PENDING) {
                send(player, `§c[传送] 玩家 §e${target} §c暂时收到了太多传送请求，请稍后再试。`);
                return;
            }
            list.push({ from: fromKey, fromName: player, targetName: target, expiresAt: now + TTL_MS, createdAt: now });
            pendingByTarget.set(targetKey, list);
        }
        lastRequestAt.set(fromKey, now);
        send(player, `§a[传送] 已向 §b${target} §a发送传送请求，等待对方输入 §e!apply §a同意（§7${Math.round(TTL_MS / 1000)} 秒内有效§a）。`);
        send(target, `§e[传送请求] §b${player} §e请求传送到你身边！输入 §a!apply §e同意，输入 §c!deny §e拒绝（§7${Math.round(TTL_MS / 1000)} 秒内有效§e）。`);
        sound(target, 'entity.experience_orb.pickup');
    };

    const handleApply = async (player, argName) => {
        const now = Date.now();
        await pruneExpired(now);
        const targetKey = String(player).toLowerCase();
        const targetName = await findOnlineName(player) || player;
        const list = pendingByTarget.get(targetKey) || [];
        if (!list.length) {
            send(player, '§c[传送] 当前没有待你确认的传送请求。');
            return;
        }
        let req = null;
        if (argName) {
            req = list.find(r => r.fromName.toLowerCase() === argName.toLowerCase()) || null;
            if (!req) {
                send(player, `§c[传送] 没有来自玩家 §e${argName} §c的传送请求。`);
                return;
            }
        } else {
            req = list[list.length - 1];
        }
        removeRequest(targetKey, req.fromName);
        const requester = await findOnlineName(req.fromName);
        if (!requester) {
            send(player, `§c[传送] 请求者 §e${req.fromName} §c已经离线，请求已取消。`);
            return;
        }
        try {
            await scroll.players.teleport(requester, targetName);
        } catch (err) {
            send(player, '§c[传送] 传送执行失败: ' + (err && err.message ? err.message : err));
            return;
        }
        send(player, `§a[传送] 已同意 §b${requester} §a的传送请求，对方已传送到你身边。`);
        send(requester, `§a[传送] §b${targetName} §a同意了你的传送请求，已传送到对方身边！`);
        sound(targetName, 'entity.player.levelup');
        sound(requester, 'entity.player.levelup');
    };

    const handleDeny = async (player, argName) => {
        const targetKey = String(player).toLowerCase();
        const list = pendingByTarget.get(targetKey) || [];
        if (!list.length) {
            send(player, '§c[传送] 当前没有待你处理的传送请求。');
            return;
        }
        let req = null;
        if (argName) {
            req = list.find(r => r.fromName.toLowerCase() === argName.toLowerCase()) || null;
            if (!req) {
                send(player, `§c[传送] 没有来自玩家 §e${argName} §c的传送请求。`);
                return;
            }
        } else {
            req = list[list.length - 1];
        }
        removeRequest(targetKey, req.fromName);
        send(player, `§7[传送] 已拒绝 §b${req.fromName} §7的传送请求。`);
        send(req.fromName, `§c[传送] §b${player} §c拒绝了你的传送请求。`);
        sound(req.fromName, 'entity.villager.no');
    };

    scroll.commands.register({
        command: '!tp',
        usage: '!tp <玩家>',
        aliases: ['!tpa', '!传送'],
        description: '向指定在线玩家发送传送请求',
        handler: async ({ player, args }) => {
            await handleTp(player, (args && args[0]) || '');
        }
    });
    scroll.commands.register({
        command: '!apply',
        usage: '!apply [玩家]',
        aliases: ['!同意', '!tpaccept'],
        description: '同意收到的一条传送请求（默认最近一条，可指定请求者）',
        handler: async ({ player, args }) => {
            await handleApply(player, (args && args[0]) || '');
        }
    });
    scroll.commands.register({
        command: '!deny',
        usage: '!deny [玩家]',
        aliases: ['!拒绝', '!tpdeny'],
        description: '拒绝收到的一条传送请求',
        handler: async ({ player, args }) => {
            await handleDeny(player, (args && args[0]) || '');
        }
    });

    scroll.events.on('player.quit', ({ player }) => {
        const name = player && player.name;
        if (!name) return;
        const key = String(name).toLowerCase();
        const incoming = pendingByTarget.get(key);
        if (incoming && incoming.length) {
            pendingByTarget.delete(key);
            for (const req of incoming) {
                send(req.fromName, `§c[传送] §b${name} §c已离线，你发送的传送请求已取消。`);
            }
        }
        for (const [targetKey, list] of Array.from(pendingByTarget.entries())) {
            const keep = [];
            for (const req of list) {
                if (req.fromName.toLowerCase() === key) {
                    send(req.targetName, `§7[传送] §b${name} §7已离线，该传送请求已失效。`);
                } else {
                    keep.push(req);
                }
            }
            if (keep.length) pendingByTarget.set(targetKey, keep);
            else pendingByTarget.delete(targetKey);
        }
        lastRequestAt.delete(key);
    });

    scroll.schedule(5000, () => { pruneExpired(); });

    scroll.logger.info('玩家互助传送卷轴已就绪');
};
