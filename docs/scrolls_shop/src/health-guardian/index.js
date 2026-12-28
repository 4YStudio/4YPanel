/**
 * 健康防沉迷守护 (Health Guardian) · Bridge API v1
 */
module.exports = async function(scroll) {
    const has = (cap) => scroll.capabilities.has(cap);
    const sessions = new Map();
    const savedSessions = scroll.storage.get('sessions', {});
    const nowInit = Date.now();

    const syncCurrentOnline = async () => {
        let onlineList = [];
        try { onlineList = await scroll.players.list(); } catch (_) {}
        for (const p of onlineList || []) {
            const name = typeof p === 'string' ? p : p && p.name;
            if (!name) continue;
            if (!sessions.has(name)) {
                const saved = savedSessions[name];
                const joinTime = (saved && (nowInit - saved.lastActive < 5 * 60 * 1000)) ? saved.joinTime : nowInit;
                sessions.set(name, { joinTime, lastRemindedMinute: (saved && saved.lastRemindedMinute) || 0 });
            }
        }
    };

    await syncCurrentOnline();

    const saveToStorage = () => {
        const data = {};
        const curTime = Date.now();
        for (const [p, s] of sessions.entries()) {
            data[p] = { joinTime: s.joinTime, lastRemindedMinute: s.lastRemindedMinute, lastActive: curTime };
        }
        scroll.storage.set('sessions', data);
    };

    const sendReminder = async (player, onlineMinutes) => {
        const hours = (onlineMinutes / 60).toFixed(1).replace('.0', '');
        const template = scroll.config.remindMessage || '您已连续开荒 {minutes} 分钟啦，站起来活动一下，保护视力哦！';
        const content = template.replace(/\{minutes\}/g, onlineMinutes).replace(/\{hours\}/g, hours);
        const formatted = '§6[健康提醒] §e' + content;

        if (scroll.config.enableActionBar !== false && has('messages.actionbar')) {
            await scroll.messages.actionbar(player, formatted);
        }
        if (scroll.config.enableChatMessage !== false) {
            await scroll.messages.send(player, formatted);
        }
        if (scroll.config.enableSound !== false && has('messages.sound')) {
            await scroll.messages.sound(player, 'entity.experience_orb.pickup');
        }
    };

    scroll.events.on('player.join', ({ player }) => {
        const name = player && player.name;
        if (!name) return;
        const curTime = Date.now();
        const saved = scroll.storage.get('sessions', {})[name];
        const joinTime = (saved && (curTime - saved.lastActive < 5 * 60 * 1000)) ? saved.joinTime : curTime;
        sessions.set(name, { joinTime, lastRemindedMinute: (saved && saved.lastRemindedMinute) || 0 });
        saveToStorage();
    });

    scroll.events.on('player.quit', ({ player }) => {
        const name = player && player.name;
        if (!name) return;
        saveToStorage();
        sessions.delete(name);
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
                    await sendReminder(player, elapsedMinutes);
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
                s = { joinTime: curTime, lastRemindedMinute: 0 };
                sessions.set(player, s);
            }
            const elapsedMinutes = Math.floor((curTime - s.joinTime) / 60000);
            const hours = (elapsedMinutes / 60).toFixed(1).replace('.0', '');
            const intervalMin = Math.max(1, Number(scroll.config.remindIntervalMinutes) || 60);
            const nextInMinutes = Math.max(1, intervalMin - ((elapsedMinutes - (s.lastRemindedMinute || 0)) % intervalMin));
            await scroll.messages.send(player, '§6[健康守护] §e您当前已连续在线 §a' + elapsedMinutes + ' 分钟§e（约 §b' + hours + ' 小时§e），距离下次休息提醒还有 §c' + nextInMinutes + ' 分钟§e。');
            if (has('messages.sound')) await scroll.messages.sound(player, 'entity.experience_orb.pickup');
        }
    });

    scroll.logger.info('健康防沉迷守护已就绪');
};
