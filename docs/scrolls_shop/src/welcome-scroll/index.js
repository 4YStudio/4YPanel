/**
 * 新手迎宾卷轴 (Welcome Scroll) · Bridge API v1
 * 监听玩家加入事件，展示全屏大标题与聊天公告
 */
module.exports = async function(scroll) {
    scroll.events.on('player.join', async ({ player }) => {
        const name = player && player.name ? player.name : '';
        if (!name) return;
        const cfg = scroll.config || {};
        const title = cfg.title || '欢迎来到服务器！';
        const subtitle = cfg.subtitle || '';
        const color = cfg.color || 'gold';

        // 1. 屏幕中央大标题
        if (scroll.capabilities.has('messages.title')) {
            await scroll.messages.title(name, {
                title,
                subtitle,
                color,
                fadeIn: 10,
                stay: 60,
                fadeOut: 20
            });
        }

        // 2. 聊天栏全服广播
        if (cfg.showBroadcast !== false) {
            const rawMsg = cfg.broadcastMessage || '[系统] 欢迎冒险家 {player} 踏入这片大陆！';
            const msg = rawMsg.replace(/\{player\}/g, name);
            await scroll.messages.send('@a', msg);
        }

        scroll.logger.info(`已为玩家 ${name} 释放迎宾卷轴`);
    });
};
