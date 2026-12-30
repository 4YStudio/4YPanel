/**
 * 自动安全存档守护 (Auto Saver & World Guard) · Bridge API v1
 */
module.exports = async function(scroll) {
    const has = (cap) => scroll.capabilities.has(cap);
    let lastSaveTime = Number(scroll.storage.get('lastSaveTime', 0)) || 0;
    let totalSaves = Math.max(0, Math.floor(Number(scroll.storage.get('totalSaves', 0)) || 0));
    let isSaving = false;

    const sendSafe = async (target, message) => {
        if (!has('messages.send')) return;
        try { await scroll.messages.send(target, message); } catch (_) {}
    };
    const soundSafe = async (target, soundId) => {
        if (!has('messages.sound')) return;
        try { await scroll.messages.sound(target, soundId); } catch (_) {}
    };
    const notify = async (message) => {
        const mode = scroll.config.notifyMode || 'actionbar';
        try {
            if (mode === 'actionbar' && has('messages.actionbar')) {
                await scroll.messages.actionbar('@a', message);
            } else if (mode === 'chat') {
                await sendSafe('@a', message);
            }
        } catch (_) {}
    };

    const performSave = async (reason = '定时保存') => {
        if (isSaving) return { ok: false, skipped: true, error: '已有存档正在进行中' };
        isSaving = true;
        let ok = false;
        let error = '';
        try {
            const flush = scroll.config.flushDisk !== false;
            const res = await scroll.server.save(flush);
            if (res === false) throw new Error('服务器未就绪或保存命令发送失败');
            lastSaveTime = Date.now();
            totalSaves++;
            scroll.storage.set('lastSaveTime', lastSaveTime);
            scroll.storage.set('totalSaves', totalSaves);
            ok = true;
            const msg = scroll.config.notifyMessage || '§a[安全守护] §f服务器世界数据已安全保存并刷盘。';
            // 通知属于保存后的附属动作，通知失败不应把已成功的存档误报为失败
            await notify(msg);
            scroll.logger.info(`[${reason}] 世界安全存档已执行，历史累计存档 ${totalSaves} 次`);
        } catch (err) {
            error = err && err.message ? err.message : String(err);
            scroll.logger.warn(`[${reason}] 存档失败: ${error}`);
        } finally {
            isSaving = false;
        }
        return { ok, skipped: false, error };
    };

    const intervalMinutes = Math.max(1, Math.min(240, Number(scroll.config.intervalMinutes) || 15));
    scroll.schedule(intervalMinutes * 60 * 1000, async () => {
        await performSave('定时保存');
    });

    if (scroll.config.saveOnStart !== false) {
        scroll.events.on('server.start', async () => {
            try { await scroll.sleep(15000); } catch (_) { return; }
            await performSave('服务器就绪初始化');
        });
    }

    if (scroll.config.saveOnEmpty !== false) {
        scroll.events.on('player.quit', async () => {
            try { await scroll.sleep(2000); } catch (_) { return; }
            if (!has('players.list')) return;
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
                await sendSafe(player, '§7[安全守护] 聊天指令已关闭。');
                return;
            }
            if (isSaving) {
                await sendSafe(player, '§e[安全守护] §f当前已有存档正在进行，请稍候再试。');
                return;
            }
            const now = Date.now();
            if (now - lastCommandTrigger < 30000) {
                const waitSec = Math.ceil((30000 - (now - lastCommandTrigger)) / 1000);
                await sendSafe(player, `§e[安全守护] §f上次存档于不久前完成，请等待 §c${waitSec}秒 §f后再试。`);
                return;
            }
            lastCommandTrigger = now;
            await sendSafe(player, '§e[安全守护] §f正在为您手动执行世界与玩家数据刷盘...');
            const result = await performSave('玩家 ' + player + ' 触发');
            if (!result.ok) {
                lastCommandTrigger = 0;
                await sendSafe(player, `§c[安全守护] §f存档失败：${result.error || '保存命令发送失败'}，请稍后重试。`);
                return;
            }
            await sendSafe(player, '§a[安全守护] §f存档成功！世界数据已安全刷入物理磁盘。');
            await soundSafe(player, 'entity.experience_orb.pickup');
        }
    });

    scroll.logger.info('自动安全存档守护已启用，保存周期: 每 ' + intervalMinutes + ' 分钟，历史保存: ' + totalSaves + ' 次');
};
