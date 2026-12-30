/**
 * 健康防沉迷守护 (Health Guardian) · Bridge API v1
 */
module.exports = async function(scroll) {
    const has = (cap) => scroll.capabilities.has(cap);
    const sessions = new Map();
    const offlineSessions = new Map();
    const nowInit = Date.now();
    const GRACE_MS = 5 * 60 * 1000;

    const readStorageSessions = () => {
        try {
            const raw = scroll.storage.get('sessions', {});
            return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
        } catch (_) { return {}; }
    };

    const savedSessions = readStorageSessions();
    for (const [name, s] of Object.entries(savedSessions)) {
        if (!s || typeof s !== 'object') continue;
        const joinTime = Number(s.joinTime);
        const lastActive = Number(s.lastActive);
        if (!Number.isFinite(joinTime) || !Number.isFinite(lastActive)) continue;
        offlineSessions.set(name, {
            joinTime,
            lastRemindedMinute: Math.max(0, Number(s.lastRemindedMinute) || 0),
            lastActive
        });
    }

    const saveToStorage = () => {
        const curTime = Date.now();
        const data = {};
        for (const [p, s] of sessions.entries()) {
            data[p] = { joinTime: s.joinTime, lastRemindedMinute: s.lastRemindedMinute, lastActive: curTime };
        }
        for (const [p, s] of Array.from(offlineSessions.entries())) {
            if (curTime - s.lastActive > GRACE_MS) {
                offlineSessions.delete(p);
                continue;
            }
            if (!data[p]) data[p] = { joinTime: s.joinTime, lastRemindedMinute: s.lastRemindedMinute, lastActive: s.lastActive };
        }
        scroll.storage.set('sessions', data);
    };

    const resumeFor = (name, curTime) => {
        const saved = offlineSessions.get(name) || readStorageSessions()[name];
        if (saved && typeof saved === 'object') {
            const lastActive = Number(saved.lastActive);
            const joinTime = Number(saved.joinTime);
            if (Number.isFinite(joinTime) && Number.isFinite(lastActive) && curTime - lastActive < GRACE_MS) {
                return { joinTime, lastRemindedMinute: Math.max(0, Number(saved.lastRemindedMinute) || 0) };
            }
        }
        return { joinTime: curTime, lastRemindedMinute: 0 };
    };

    const syncCurrentOnline = async () => {
        let onlineList = [];
        let fetched = false;
        try {
            if (has('players.list')) {
                onlineList = await scroll.players.list();
                fetched = true;
            }
        } catch (_) { fetched = false; }
        const curTime = Date.now();
        const onlineNames = new Set();
        for (const p of onlineList || []) {
            const name = typeof p === 'string' ? p : p && p.name;
            if (!name) continue;
            onlineNames.add(name);
            if (!sessions.has(name)) {
                const resumed = resumeFor(name, curTime);
                sessions.set(name, resumed);
                offlineSessions.delete(name);
            }
        }
        // players.list 查询成功时，清理已不在线但未收到 quit 事件的残留会话
        if (fetched) {
            for (const name of Array.from(sessions.keys())) {
                if (!onlineNames.has(name)) sessions.delete(name);
            }
        }
    };

    await syncCurrentOnline();

    const sendReminder = async (player, onlineMinutes) => {
        const hours = (onlineMinutes / 60).toFixed(1).replace('.0', '');
        const template = scroll.config.remindMessage || '您已连续开荒 {minutes} 分钟啦，站起来活动一下，保护视力哦！';
        const content = template.replace(/\{minutes\}/g, onlineMinutes).replace(/\{hours\}/g, hours);
        const formatted = '§6[健康提醒] §e' + content;

        if (scroll.config.enableActionBar !== false && has('messages.actionbar')) {
            try { await scroll.messages.actionbar(player, formatted); } catch (_) {}
        }
        if (scroll.config.enableChatMessage !== false) {
            await scroll.messages.send(player, formatted);
        }
        if (scroll.config.enableSound !== false && has('messages.sound')) {
            try { await scroll.messages.sound(player, 'entity.experience_orb.pickup'); } catch (_) {}
        }
    };

    scroll.events.on('player.join', ({ player }) => {
        const name = player && player.name;
        if (!name) return;
        const curTime = Date.now();
        const resumed = resumeFor(name, curTime);
        sessions.set(name, resumed);
        offlineSessions.delete(name);
        saveToStorage();
    });

    scroll.events.on('player.quit', ({ player }) => {
        const name = player && player.name;
        if (!name) return;
        const s = sessions.get(name);
        if (s) {
            offlineSessions.set(name, {
                joinTime: s.joinTime,
                lastRemindedMinute: s.lastRemindedMinute || 0,
                lastActive: Date.now()
            });
            sessions.delete(name);
        }
        saveToStorage();
    });

    scroll.schedule(30 * 1000, async () => {
        await syncCurrentOnline();
        const intervalMin = Math.max(1, Number(scroll.config.remindIntervalMinutes) || 60);
        const curTime = Date.now();
        for (const [player, s] of Array.from(sessions.entries())) {
            const elapsedMinutes = Math.floor((curTime - s.joinTime) / 60000);
            if (elapsedMinutes >= intervalMin) {
                if (!s.lastRemindedMinute || (elapsedMinutes - s.lastRemindedMinute >= intervalMin)) {
                    s.lastRemindedMinute = elapsedMinutes;
                    try {
                        await sendReminder(player, elapsedMinutes);
                    } catch (err) {
                        scroll.logger.warn(`向 ${player} 发送健康提醒失败: ${err && err.message ? err.message : err}`);
                    }
                }
            }
        }
        saveToStorage();
    });

    scroll.commands.register({
        command: '!health',
        usage: '!health',
        aliases: ['!防沉迷', '!时长', '!online', '!time'],
        description: '查看自己当前连续在线时长与下次健康提醒倒计时',
        handler: async ({ player }) => {
            let s = sessions.get(player);
            const curTime = Date.now();
            if (!s) {
                s = resumeFor(player, curTime);
                sessions.set(player, s);
            }
            const elapsedMinutes = Math.floor((curTime - s.joinTime) / 60000);
            const hours = (elapsedMinutes / 60).toFixed(1).replace('.0', '');
            const intervalMin = Math.max(1, Number(scroll.config.remindIntervalMinutes) || 60);
            const lastReminded = Math.max(0, Number(s.lastRemindedMinute) || 0);
            const nextInMinutes = Math.max(1, intervalMin - Math.max(0, elapsedMinutes - lastReminded) % intervalMin);
            await scroll.messages.send(player, '§6[健康守护] §e您当前已连续在线 §a' + elapsedMinutes + ' 分钟§e（约 §b' + hours + ' 小时§e），距离下次休息提醒还有 §c' + nextInMinutes + ' 分钟§e。');
            if (has('messages.sound')) {
                try { await scroll.messages.sound(player, 'entity.experience_orb.pickup'); } catch (_) {}
            }
        }
    });

    scroll.logger.info('健康防沉迷守护已就绪');
};
