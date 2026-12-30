/**
 * 玩家互助传送 (Player Teleport Requests) · Bridge API v1
 *
 * 玩家 A 输入 !tp <玩家> 向在线玩家发起传送请求；输入 !tp 打开图形界面挑选玩家。
 * 目标输入 !apply 同意后，A 传送到目标身边；!deny 可拒绝。
 * MC 1.21.6+ / 26.x 支持原生 Dialog：列表直接点击玩家发起请求，收到请求的玩家自动弹出审核界面。
 */
module.exports = async function (scroll) {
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
    const ENABLE_UI = cfg.enableUi !== false;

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
        if (!has('messages.send') || !target) return;
        scroll.messages.send(target, msg).catch(() => {});
    };
    const sound = (target, soundName) => {
        if (!ENABLE_SOUND || !target) return;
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

    // ==================== 原生 Dialog 图形界面 ====================
    const UI_OBJECTIVE = 'pt_ui';
    const DIALOG_SUPPORTED = scroll.mc && scroll.mc.version ? scroll.mc.atLeast('1.21.6') : true;
    const PAGE_SIZE = 7;
    const MAX_REQUEST_BUTTONS = 6;
    let uiObjectiveReady = false;
    const dialogActiveUntil = new Map();
    const uiView = new Map();
    const uiInFlight = new Set();

    const uiReady = () => ENABLE_UI && DIALOG_SUPPORTED
        && has('ui.dialog') && has('scoreboard.write') && has('scoreboard.read');

    const ensureUiObjective = async (force = false) => {
        if (uiObjectiveReady && !force) return true;
        if (!has('scoreboard.write')) return false;
        try {
            await scroll.world.scoreboard.addObjective(UI_OBJECTIVE, 'trigger');
            uiObjectiveReady = true;
            return true;
        } catch (_) {
            uiObjectiveReady = false;
            return false;
        }
    };

    const plain = (text, width = 340) => ({ type: 'minecraft:plain_message', contents: String(text), width });
    const actionButton = (label, code, color = 'aqua', width = 150) => ({
        label: { text: String(label), color },
        width,
        action: { type: 'run_command', command: `/trigger ${UI_OBJECTIVE} set ${Number(code)}` }
    });
    const exitButton = (label = '关闭') => ({ label: { text: label, color: 'gray' }, width: 100 });

    const sendDialog = async (player, dialog) => {
        if (!player || !dialog) return false;
        if (!uiReady()) return false;
        const name = String(player).trim();
        if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) return false;
        try {
            if (!(await ensureUiObjective())) return false;
            await scroll.world.scoreboard.setScore(UI_OBJECTIVE, name, 0);
            if (typeof scroll.world.scoreboard.enableTrigger === 'function') {
                await scroll.world.scoreboard.enableTrigger(UI_OBJECTIVE, name);
            }
            const ok = await scroll.messages.dialog(name, dialog);
            if (ok === false) return false;
            dialogActiveUntil.set(name.toLowerCase(), { name, until: Date.now() + 120 * 1000 });
            return true;
        } catch (_) {
            return false;
        }
    };

    const activeIncoming = (playerName) => {
        const key = String(playerName || '').toLowerCase();
        return (pendingByTarget.get(key) || []).filter(r => r.expiresAt > Date.now());
    };

    const openMainUi = async (player, page = 0) => {
        const key = String(player).toLowerCase();
        const all = await onlinePlayers();
        const online = all.filter(n => n.toLowerCase() !== key);
        const incoming = activeIncoming(player);
        const pages = Math.max(1, Math.ceil(online.length / PAGE_SIZE));
        const p = Math.max(0, Math.min(pages - 1, Math.trunc(Number(page) || 0)));
        const slice = online.slice(p * PAGE_SIZE, p * PAGE_SIZE + PAGE_SIZE);
        uiView.set(key, { type: 'players', page: p, names: slice });

        const actions = [];
        slice.forEach((n, i) => actions.push(actionButton(n, 11 + i, 'aqua', 150)));
        if (p > 0) actions.push(actionButton('上一页', 41, 'gray', 75));
        if (p < pages - 1) actions.push(actionButton('下一页', 42, 'gray', 75));
        actions.push(actionButton('刷新', 43, 'yellow', 75));
        if (incoming.length) actions.push(actionButton(`收到的请求 (${incoming.length})`, 50, 'green', 200));

        const body = [
            plain('§6选择要传送到谁身边：'),
            plain(`§7在线玩家 §f${all.length} §7人${pages > 1 ? ` §8（第 ${p + 1}/${pages} 页）` : ''}`),
            incoming.length ? plain(`§a待你审核的传送请求 §f${incoming.length} §a条`) : plain('§8暂无待审核的传送请求'),
            plain('§8也可以直接用命令：§f!tp <玩家>')
        ];
        return sendDialog(player, {
            type: 'minecraft:multi_action',
            title: { text: '玩家传送', color: 'gold', bold: true },
            body,
            actions: actions.length ? actions : [actionButton('关闭', 99, 'gray', 150)],
            columns: 2,
            exit_action: exitButton(),
            can_close_with_escape: true,
            pause: false
        });
    };

    const openIncomingUi = async (player) => {
        const key = String(player).toLowerCase();
        const incoming = activeIncoming(player);
        if (!incoming.length) {
            uiView.delete(key);
            return sendDialog(player, {
                type: 'minecraft:multi_action',
                title: { text: '传送请求', color: 'gold', bold: true },
                body: [plain('§7当前没有待你处理的传送请求。')],
                actions: [actionButton('返回', 1, 'gray', 150)],
                columns: 1,
                exit_action: exitButton(),
                can_close_with_escape: true,
                pause: false
            });
        }
        const show = incoming.slice(0, MAX_REQUEST_BUTTONS);
        uiView.set(key, { type: 'incoming', names: show.map(r => r.fromName) });
        const actions = [];
        show.forEach((r, i) => {
            actions.push(actionButton(`同意 ${r.fromName}`, 21 + i, 'green', 200));
            actions.push(actionButton(`拒绝 ${r.fromName}`, 31 + i, 'red', 200));
        });
        actions.push(actionButton('返回', 1, 'gray', 150));
        const body = [plain(`§e共 §b${incoming.length} §e条待审核请求：`)];
        show.forEach(r => {
            const left = Math.max(0, Math.ceil((r.expiresAt - Date.now()) / 1000));
            body.push(plain(`§b${r.fromName} §7→ 你 §8（剩余 ${left} 秒）`));
        });
        if (incoming.length > show.length) body.push(plain(`§8另有 ${incoming.length - show.length} 条，请处理后再查看`));
        return sendDialog(player, {
            type: 'minecraft:multi_action',
            title: { text: '传送请求审核', color: 'gold', bold: true },
            body,
            actions,
            columns: 2,
            exit_action: exitButton('稍后处理'),
            can_close_with_escape: true,
            pause: false
        });
    };

    const showRequestPopup = async (target, fromName) => {
        const key = String(target).toLowerCase();
        const list = activeIncoming(target);
        if (!list.length) return false;
        const names = list.slice(0, MAX_REQUEST_BUTTONS).map(r => r.fromName);
        uiView.set(key, { type: 'incoming', names });
        const idx = names.findIndex(n => n.toLowerCase() === String(fromName).toLowerCase());
        const known = idx >= 0;
        const req = known ? list[idx] : list[list.length - 1];
        const left = Math.max(0, Math.ceil((req.expiresAt - Date.now()) / 1000));
        return sendDialog(target, {
            type: 'minecraft:multi_action',
            title: { text: '传送请求', color: 'gold', bold: true },
            body: [
                plain(`§b${fromName} §e请求传送到你身边。`),
                plain(`§7有效期剩余 §f${left} §7秒`),
                plain('§8同意后对方会立即传送到你身边')
            ],
            actions: known
                ? [
                    actionButton('同意', 21 + idx, 'green', 150),
                    actionButton('拒绝', 31 + idx, 'red', 150)
                ]
                : [
                    actionButton('查看请求', 50, 'yellow', 150),
                    actionButton('全部忽略', 99, 'gray', 150)
                ],
            columns: 2,
            exit_action: exitButton('稍后处理'),
            can_close_with_escape: true,
            pause: false
        });
    };

    // ==================== 请求处理 ====================
    const handleTp = async (player, rawTarget) => {
        const targetArg = sanitizeName(rawTarget);
        if (!targetArg) {
            send(player, '§e[传送] 用法: §f!tp <玩家名> §7（例如 !tp Henvei）');
            return false;
        }
        if (targetArg.toLowerCase() === String(player).toLowerCase()) {
            send(player, '§c[传送] 你不能向自己发送传送请求。');
            return false;
        }
        const target = await findOnlineName(targetArg);
        if (!target) {
            send(player, `§c[传送] 玩家 §e${targetArg} §c当前不在线。`);
            return false;
        }
        const now = Date.now();
        const fromKey = String(player).toLowerCase();
        const last = lastRequestAt.get(fromKey) || 0;
        if (COOLDOWN_MS > 0 && now - last < COOLDOWN_MS) {
            const wait = Math.ceil((COOLDOWN_MS - (now - last)) / 1000);
            send(player, `§c[传送] 请求发送太快了，请 §e${wait} §c秒后再试。`);
            return false;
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
                return false;
            }
            list.push({ from: fromKey, fromName: player, targetName: target, expiresAt: now + TTL_MS, createdAt: now });
            pendingByTarget.set(targetKey, list);
        }
        lastRequestAt.set(fromKey, now);
        send(player, `§a[传送] 已向 §b${target} §a发送传送请求，等待对方同意（§7${Math.round(TTL_MS / 1000)} 秒内有效§a）。§8可再次输入 §7!tp §8打开界面。`);
        const popped = await showRequestPopup(target, player);
        if (!popped) {
            send(target, `§e[传送请求] §b${player} §e请求传送到你身边！输入 §a!apply §e同意，输入 §c!deny §e拒绝（§7${Math.round(TTL_MS / 1000)} 秒内有效§e）。`);
        }
        sound(target, 'entity.experience_orb.pickup');
        return true;
    };

    const handleApply = async (player, argName) => {
        const now = Date.now();
        await pruneExpired(now);
        const targetKey = String(player).toLowerCase();
        const targetName = await findOnlineName(player) || player;
        const list = pendingByTarget.get(targetKey) || [];
        if (!list.length) {
            send(player, '§c[传送] 当前没有待你确认的传送请求。');
            return false;
        }
        let req = null;
        if (argName) {
            req = list.find(r => r.fromName.toLowerCase() === String(argName).toLowerCase()) || null;
            if (!req) {
                send(player, `§c[传送] 没有来自玩家 §e${argName} §c的传送请求。`);
                return false;
            }
        } else {
            req = list[list.length - 1];
        }
        removeRequest(targetKey, req.fromName);
        const requester = await findOnlineName(req.fromName);
        if (!requester) {
            send(player, `§c[传送] 请求者 §e${req.fromName} §c已经离线，请求已取消。`);
            return false;
        }
        try {
            const ok = await scroll.players.teleport(requester, targetName);
            if (ok === false) throw new Error('服务器未就绪或传送命令发送失败');
        } catch (err) {
            // 传送失败时保留未过期请求，允许对方稍后重试
            if (req.expiresAt > Date.now()) {
                const arr = pendingByTarget.get(targetKey) || [];
                if (!arr.some(r => r.fromName.toLowerCase() === req.fromName.toLowerCase())) arr.push(req);
                pendingByTarget.set(targetKey, arr);
            }
            send(player, '§c[传送] 传送执行失败: ' + (err && err.message ? err.message : err));
            return false;
        }
        send(player, `§a[传送] 已同意 §b${requester} §a的传送请求，对方已传送到你身边。`);
        send(requester, `§a[传送] §b${targetName} §a同意了你的传送请求，已传送到对方身边！`);
        sound(targetName, 'entity.player.levelup');
        sound(requester, 'entity.player.levelup');
        return true;
    };

    const handleDeny = async (player, argName) => {
        await pruneExpired();
        const targetKey = String(player).toLowerCase();
        const list = pendingByTarget.get(targetKey) || [];
        if (!list.length) {
            send(player, '§c[传送] 当前没有待你处理的传送请求。');
            return false;
        }
        let req = null;
        if (argName) {
            req = list.find(r => r.fromName.toLowerCase() === String(argName).toLowerCase()) || null;
            if (!req) {
                send(player, `§c[传送] 没有来自玩家 §e${argName} §c的传送请求。`);
                return false;
            }
        } else {
            req = list[list.length - 1];
        }
        removeRequest(targetKey, req.fromName);
        send(player, `§7[传送] 已拒绝 §b${req.fromName} §7的传送请求。`);
        send(req.fromName, `§c[传送] §b${player} §c拒绝了你的传送请求。`);
        sound(req.fromName, 'entity.villager.no');
        return true;
    };

    const handleUiTrigger = async (playerName, code) => {
        const name = String(playerName || '').trim();
        if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) return;
        const key = name.toLowerCase();
        const n = Math.round(Number(code));
        if (!Number.isFinite(n) || n <= 0) return;
        // /trigger 是一次性的：点击后必须清零并重新 enable，否则同一窗口后续点击全部失效
        dialogActiveUntil.set(key, { name, until: Date.now() + 120 * 1000 });
        try {
            await scroll.world.scoreboard.setScore(UI_OBJECTIVE, name, 0);
            if (DIALOG_SUPPORTED) await scroll.world.scoreboard.enableTrigger(UI_OBJECTIVE, name);
        } catch (_) {}
        const view = uiView.get(key);
        if (n === 1) return openMainUi(name, 0);
        if (n === 41 || n === 42) {
            const page = ((view && view.type === 'players' && view.page) || 0) + (n === 42 ? 1 : -1);
            return openMainUi(name, page);
        }
        if (n === 43) return openMainUi(name, (view && view.page) || 0);
        if (n === 50) return openIncomingUi(name);
        if (n === 99) return;
        if (n >= 11 && n < 11 + PAGE_SIZE) {
            const target = view && view.type === 'players' ? view.names[n - 11] : '';
            if (!target) return openMainUi(name, (view && view.page) || 0);
            // 点击玩家后不再重开界面：Dialog 会随按钮点击自动关闭，
            // 用聊天提示告知「请求已发送，等待对方同意」，避免界面反复弹出打断操作。
            await handleTp(name, target);
            return;
        }
        if (n >= 21 && n < 21 + MAX_REQUEST_BUTTONS) {
            const from = view && view.type === 'incoming' ? view.names[n - 21] : '';
            if (!from) return openIncomingUi(name);
            const handled = await handleApply(name, from);
            // 处理完一条后：仅当仍有其他待审核请求时才重开界面，否则让 Dialog 关闭，避免反复弹窗
            if (handled && activeIncoming(name).length) return openIncomingUi(name);
            return;
        }
        if (n >= 31 && n < 31 + MAX_REQUEST_BUTTONS) {
            const from = view && view.type === 'incoming' ? view.names[n - 31] : '';
            if (!from) return openIncomingUi(name);
            const handled = await handleDeny(name, from);
            if (handled && activeIncoming(name).length) return openIncomingUi(name);
            return;
        }
    };

    let uiPollBusy = false;
    const pollUiTriggers = async () => {
        if (uiPollBusy || !uiReady()) return;
        const now = Date.now();
        for (const [key, info] of Array.from(dialogActiveUntil.entries())) {
            if (!info || info.until <= now) dialogActiveUntil.delete(key);
        }
        if (!dialogActiveUntil.size) return;
        uiPollBusy = true;
        try {
            for (const [key, info] of Array.from(dialogActiveUntil.entries())) {
                const nm = info && info.name ? info.name : key;
                let score = null;
                try { score = await scroll.world.scoreboard.getScore(UI_OBJECTIVE, nm); } catch (_) { score = null; }
                if (!score || Number(score) <= 0) continue;
                if (uiInFlight.has(key)) continue;
                uiInFlight.add(key);
                Promise.resolve(handleUiTrigger(nm, score))
                    .catch(() => {})
                    .finally(() => uiInFlight.delete(key));
            }
        } finally {
            uiPollBusy = false;
        }
    };

    // ==================== 命令注册 ====================
    scroll.commands.register({
        command: '!tp',
        usage: '!tp [玩家]',
        aliases: ['!tpa', '!传送'],
        description: '打开传送界面挑选在线玩家，或直接向指定玩家发送传送请求',
        handler: async ({ player, args }) => {
            const arg = (args && args[0]) || '';
            if (!arg) {
                if (uiReady()) {
                    const ok = await openMainUi(player, 0);
                    if (ok) return;
                }
                send(player, '§e[传送] 用法: §f!tp <玩家名> §7（例如 !tp Henvei）');
                return;
            }
            await handleTp(player, arg);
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
        uiView.delete(key);
        dialogActiveUntil.delete(key);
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

    scroll.schedule(5000, () => pruneExpired());
    if (typeof scroll.schedule === 'function') scroll.schedule(1000, () => pollUiTriggers());

    scroll.logger.info(`玩家互助传送卷轴已就绪${uiReady() ? '（图形界面已启用）' : '（图形界面不可用，回退聊天命令）'}`);
};
