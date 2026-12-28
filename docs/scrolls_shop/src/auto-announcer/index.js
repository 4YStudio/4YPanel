/**
 * 定时智能公告姬 (Auto Announcer) · Bridge API v1
 */
module.exports = async function(scroll) {
    let currentIndex = scroll.storage.get('currentIndex', 0);
    const has = (cap) => scroll.capabilities.has(cap);

    const getMessages = () => {
        const raw = scroll.config.messages || '';
        const lines = raw.split('\n').map(l => l.trim()).filter(Boolean);
        if (lines.length === 0) {
            return ['§6[服务器公告] §f欢迎来到服务器，祝您游戏愉快！'];
        }
        return lines;
    };

    const broadcastCurrent = async () => {
        const msgs = getMessages();
        if (!msgs.length) return;
        if (currentIndex >= msgs.length) currentIndex = 0;
        const msg = msgs[currentIndex];
        currentIndex = (currentIndex + 1) % msgs.length;
        scroll.storage.set('currentIndex', currentIndex);

        const mode = scroll.config.broadcastMode || 'both';
        if (mode === 'chat' || mode === 'both') {
            await scroll.messages.send('@a', msg);
        }
        if ((mode === 'actionbar' || mode === 'both') && has('messages.actionbar')) {
            await scroll.messages.actionbar('@a', msg);
        }
        if (scroll.config.enableSound !== false && has('messages.sound')) {
            await scroll.messages.sound('@a', 'entity.experience_orb.pickup');
        }
        scroll.logger.info('已轮播公告: ' + msg);
    };

    const intervalMinutes = Math.max(1, Number(scroll.config.intervalMinutes) || 5);
    scroll.schedule(intervalMinutes * 60 * 1000, async () => {
        await broadcastCurrent();
    });

    if (scroll.config.showOnJoin !== false) {
        scroll.events.on('player.join', async ({ player }) => {
            const name = player && player.name;
            if (!name) return;
            await scroll.sleep(3000);
            const msgs = getMessages();
            if (!msgs.length) return;
            await scroll.messages.send(name, '§6[公告姬] §f欢迎上线！最新公告：');
            await scroll.messages.send(name, msgs[0]);
            if (scroll.config.enableSound !== false && has('messages.sound')) {
                await scroll.messages.sound(name, 'entity.experience_orb.pickup');
            }
        });
    }

    scroll.commands.register({
        command: '!rules',
        usage: '!rules',
        aliases: ['!公告', '!gg', '!rule'],
        description: '查看服务器公告与指引',
        handler: async ({ player }) => {
            if (scroll.config.enableChatCommand === false) return;
            const msgs = getMessages();
            await scroll.messages.send(player, '§6==== §e服务器主要公告与指引 §6====');
            for (const line of msgs) {
                await scroll.messages.send(player, line);
            }
            await scroll.messages.send(player, '§6================================');
            if (scroll.config.enableSound !== false && has('messages.sound')) {
                await scroll.messages.sound(player, 'entity.experience_orb.pickup');
            }
        }
    });

    scroll.logger.info('定时智能公告姬已就绪，当前共配置 ' + getMessages().length + ' 条公告');
};
