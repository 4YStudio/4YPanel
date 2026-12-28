/**
 * 自动安全存档守护 (Auto Saver & World Guard) · Bridge API v1
 */
module.exports = async function(scroll) {
    const has = (cap) => scroll.capabilities.has(cap);
    let lastSaveTime = scroll.storage.get('lastSaveTime', 0);
    let totalSaves = scroll.storage.get('totalSaves', 0);
    let isSaving = false;

    const notify = async (message) => {
        const mode = scroll.config.notifyMode || 'actionbar';
        if (mode === 'actionbar' && has('messages.actionbar')) {
            await scroll.messages.actionbar('@a', message);
        } else if (mode === 'chat') {
            await scroll.messages.send('@a', message);
        }
    };

    const performSave = async (reason = '定时保存') => {
        if (isSaving) return;
        isSaving = true;
        try {
            const flush = scroll.config.flushDisk !== false;
            await scroll.server.save(flush);
            lastSaveTime = Date.now();
            totalSaves++;
            scroll.storage.set('lastSaveTime', lastSaveTime);
            scroll.storage.set('totalSaves', totalSaves);

            const msg = scroll.config.notifyMessage || '§a[安全守护] §f服务器世界数据已安全保存并刷盘。';
            await notify(msg);
            scroll.logger.info(`[${reason}] 世界安全存档已执行，历史累计存档 ${totalSaves} 次`);
        } catch (err) {
            scroll.logger.warn(`[${reason}] 存档失败: ${err && err.message ? err.message : err}`);
        } finally {
            isSaving = false;
        }
    };

    const intervalMinutes = Math.max(1, Number(scroll.config.intervalMinutes) || 15);
    scroll.schedule(intervalMinutes * 60 * 1000, async () => {
        await performSave('定时保存');
    });

    if (scroll.config.saveOnStart !== false) {
        scroll.events.on('server.start', async () => {
            await scroll.sleep(15000);
            await performSave('服务器就绪初始化');
        });
    }

    if (scroll.config.saveOnEmpty !== false) {
        scroll.events.on('player.quit', async () => {
            await scroll.sleep(2000);
            try {
                const list = await scroll.players.list();
                if (list.length === 0) await performSave('全员离线安全落锁');
            } catch (_) {}
        });
    }

    let lastCommandTrigger = 0;
    scroll.commands.register({
        command: '!save',
        usage: '!save',
        aliases: ['保存', '!保存'],
        description: '手动执行世界数据保存刷盘（30 秒冷却）',
        handler: async ({ player }) => {
            if (scroll.config.enableChatCommand === false) {
                await scroll.messages.send(player, '§7[安全守护] 聊天指令已关闭。');
                return;
            }
            const now = Date.now();
            if (now - lastCommandTrigger < 30000) {
                const waitSec = Math.ceil((30000 - (now - lastCommandTrigger)) / 1000);
                await scroll.messages.send(player, `§e[安全守护] §f上次存档于不久前完成，请等待 §c${waitSec}秒 §f后再试。`);
                return;
            }
            lastCommandTrigger = now;
            await scroll.messages.send(player, '§e[安全守护] §f正在为您手动执行世界与玩家数据刷盘...');
            await performSave('玩家 ' + player + ' 触发');
            await scroll.messages.send(player, '§a[安全守护] §f存档成功！世界数据已安全刷入物理磁盘。');
            if (has('messages.sound')) {
                await scroll.messages.sound(player, 'entity.experience_orb.pickup');
            }
        }
    });

    scroll.logger.info('自动安全存档守护已启用，保存周期: 每 ' + intervalMinutes + ' 分钟，历史保存: ' + totalSaves + ' 次');
};
