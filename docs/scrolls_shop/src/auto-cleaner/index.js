/**
 * 智能扫地姬 (Auto Cleaner) · Bridge API v1
 * 定时广播倒计时预警并清理掉落物
 */
module.exports = async function(scroll) {
    const minutes = Math.max(1, Math.min(240, Number(scroll.config.intervalMinutes) || 30));
    const intervalMs = minutes * 60 * 1000;

    scroll.schedule(intervalMs, async () => {
        const warnSec = Math.max(5, Number(scroll.config.warningSeconds) || 60);
        try {
            const warnText = (scroll.config.warningMessage || '§c[扫地姬] 地面掉落物将在 {sec} 秒后清理！')
                .replace(/\{sec\}/g, warnSec);
            try { await scroll.messages.send('@a', warnText); } catch (_) {}

            if (warnSec > 15) {
                await scroll.sleep((warnSec - 10) * 1000);
                try { await scroll.messages.send('@a', '§e[扫地姬] 10 秒后即将清除地面掉落物...'); } catch (_) {}
                await scroll.sleep(10 * 1000);
            } else {
                await scroll.sleep(warnSec * 1000);
            }

            await scroll.world.clearItems();

            const doneText = scroll.config.doneMessage || '§a[扫地姬] 地面垃圾与掉落物已全部清理完毕，服务器重回丝滑！';
            try { await scroll.messages.send('@a', doneText); } catch (_) {}
            scroll.logger.info('扫地姬执行完毕');
        } catch (err) {
            if (err && err.__scrollCancelled) return;
            scroll.logger.warn('扫地姬执行失败: ' + (err && err.message ? err.message : err));
        }
    });

    scroll.logger.info(`扫地姬已就绪，清理周期: 每 ${minutes} 分钟`);
};
