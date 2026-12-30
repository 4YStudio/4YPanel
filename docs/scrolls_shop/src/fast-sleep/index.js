/**
 * 单人快速跳过夜晚 (Fast Sleep) · Bridge API v1
 *
 * 通过玩家聊天命令 / 可选的上床事件触发起跳，倒计时后切换白天并结算增益。
 * 不依赖命令拼接与日志文本解析；能力缺失时自动降级。
 */
module.exports = async function(scroll) {
    const cfg = () => scroll.config || {};
    const has = (cap) => scroll.capabilities.has(cap);
    let isSkipping = false;
    let vetoed = false;
    let vetoPlayer = null;
    let cancelled = false;
    let supporters = new Set();
    let currentCountdown = 0;
    let countdownEnd = 0;
    let lastSkipTime = 0;

    if (has('world.gamerules.set')) {
        try { await scroll.world.setGamerule('playersSleepingPercentage', 100); } catch (_) {}
    }

    const safe = async (fn) => { try { return await fn(); } catch (_) { return undefined; } };

    const broadcast = async (msg) => {
        if (has('messages.send')) await safe(() => scroll.messages.send('@a', msg));
    };
    const actionbar = async (msg) => {
        if (has('messages.actionbar')) await safe(() => scroll.messages.actionbar('@a', msg));
    };
    const sound = async (id, opts) => {
        if (has('messages.sound')) await safe(() => scroll.messages.sound('@a', id, opts || {}));
    };

    const resetState = () => {
        isSkipping = false;
        vetoed = false;
        vetoPlayer = null;
        cancelled = false;
        supporters = new Set();
        currentCountdown = 0;
        countdownEnd = 0;
    };

    const applyMorningBuffs = async () => {
        if (cfg().morningBuff === false || !has('players.effect')) return;
        for (const name of supporters) {
            await safe(() => scroll.players.effect(name, 'minecraft:speed', { seconds: 30, amplifier: 0, hideParticles: true }));
            await safe(() => scroll.players.effect(name, 'minecraft:saturation', { seconds: 10, amplifier: 0, hideParticles: true }));
        }
    };

    const triggerSkip = async (source, triggerPlayer) => {
        const now = Date.now();
        if (isSkipping) return;
        if (!has('world.time.set') && !has('world.time.add')) {
            if (source === 'chat' && triggerPlayer && triggerPlayer !== 'Console') {
                await safe(() => scroll.messages.send(triggerPlayer, '§c[晨曦微光] 当前实例缺少修改世界时间的能力，无法跳夜。'));
            }
            scroll.logger.warn('跳夜触发失败：缺少 world.time.set / world.time.add 能力');
            return;
        }
        if (now - lastSkipTime < 6000) {
            if (source === 'chat' && triggerPlayer) {
                await safe(() => scroll.messages.send(triggerPlayer, '§e[晨曦微光] 刚刚迎来清晨，请稍事休息后再发起跳夜。'));
            }
            return;
        }
        isSkipping = true;
        vetoed = false;
        vetoPlayer = null;
        cancelled = false;
        supporters = new Set();
        if (triggerPlayer && triggerPlayer !== 'Console') supporters.add(triggerPlayer);

        const c = cfg();
        const sleepMode = ['timelapse', 'countdown', 'instant'].includes(c.sleepMode) ? c.sleepMode : 'timelapse';
        const configuredSec = Math.max(0, Math.min(60, Number(c.countdownSec ?? 3)));
        const totalCountdown = sleepMode === 'instant' ? 0 : configuredSec;
        const who = triggerPlayer ? `§b${triggerPlayer}§e` : '有玩家';

        scroll.logger.info(`触发跳夜仪式 (来源: ${source}, 玩家: ${triggerPlayer || '未知'}, 倒计时: ${totalCountdown}s, 模式: ${sleepMode})`);
        await broadcast(`§6[晨曦微光] §e${who} 发起了迎接黎明的请求${totalCountdown > 0 ? `，将于 §c${totalCountdown}秒 §e后破晓（输入 §a!sleep §e加速 / §c!nosleep §e否决）` : ''}。`);

        currentCountdown = totalCountdown;
        countdownEnd = Date.now() + totalCountdown * 1000;
        let waitAborted = false;
        while (!vetoed && !cancelled) {
            const remainingMs = countdownEnd - Date.now();
            if (remainingMs <= 0) break;
            const sec = Math.max(1, Math.ceil(remainingMs / 1000));
            currentCountdown = sec;
            const bars = 10;
            const totalForBar = Math.max(1, totalCountdown);
            const elapsedSec = Math.max(0, totalForBar - Math.min(totalForBar, remainingMs / 1000));
            const filled = Math.max(0, Math.min(bars, Math.round((elapsedSec / totalForBar) * bars)));
            await actionbar(`§6🌅 黎明破晓中: ${sec}秒... [${'█'.repeat(filled)}${'░'.repeat(bars - filled)}]`);
            await sound('block.note_block.chime', { pitch: 1.4, volume: 0.8 });
            try {
                await scroll.sleep(Math.min(1000, Math.max(50, remainingMs)));
            } catch (_) {
                waitAborted = true;
                break;
            }
            if (remainingMs <= 0) break;
        }
        if (waitAborted) {
            resetState();
            return;
        }

        if (vetoed) {
            scroll.logger.info(`跳夜流程被否决 (否决者: ${vetoPlayer || '未知'})`);
            await broadcast(`§c[🌙 晨曦微光] 玩家 §b${vetoPlayer || '某位冒险者'}§c 请求熬夜，跳过夜晚已取消！`);
            await sound('block.note_block.bass', { pitch: 0.8 });
            await actionbar(`§c🌙 玩家 ${vetoPlayer || ''} 否决了跳夜，漫漫长夜仍在继续...`);
            lastSkipTime = Date.now();
            resetState();
            return;
        }
        if (cancelled) {
            scroll.logger.info('跳夜倒计时因发起者离线/离开而取消');
            await broadcast('§e[🌙 晨曦微光] 跳夜发起者已离开，跳过夜晚已取消。');
            resetState();
            return;
        }

        // 应用清晨
        let setOk = false;
        if (sleepMode === 'timelapse' && has('world.time.add')) {
            for (let i = 0; i < 4; i++) {
                await safe(() => scroll.world.time.add(3000));
                await actionbar(`§6☀ 旭日初升... ${(i + 1) * 25}%`);
                try { await scroll.sleep(350); } catch (_) { waitAborted = true; break; }
            }
        }
        if (waitAborted) {
            resetState();
            return;
        }
        if (has('world.time.set')) {
            const res = await safe(() => scroll.world.time.set(1000));
            setOk = res === true;
        }
        if (!setOk && has('world.time.add')) {
            await safe(() => scroll.world.time.add(1200));
        }
        if (cfg().clearWeather !== false && has('world.weather.set')) {
            await safe(() => scroll.world.weather.set('clear'));
        }
        await broadcast('§6☀ §e旭日初升，新的一天开始了，愿各位冒险平安！');
        if (cfg().announceTitle !== false && has('messages.title')) {
            await safe(() => scroll.messages.title('@a', {
                title: '☀ 旭日初升 ☀',
                subtitle: '新的一天开始了，愿你冒险平安！',
                color: 'gold', fadeIn: 10, stay: 40, fadeOut: 10
            }));
        }
        await sound('entity.player.levelup');
        await actionbar('§a🌞 清晨已至，祝冒险愉快！');
        await applyMorningBuffs();
        lastSkipTime = Date.now();
        resetState();
    };

    const handleVeto = async (player) => {
        if (isSkipping) {
            vetoed = true;
            vetoPlayer = player;
            scroll.logger.info(`玩家 ${player} 否决了跳夜`);
            return;
        }
        if (Date.now() - lastSkipTime < 10000) {
            if (has('world.time.set')) await safe(() => scroll.world.time.set(14000));
            await broadcast(`§c[🌙 晨曦微光] 玩家 §b${player}§c 开启了熬夜模式，已将时间拉回黑夜！`);
            await sound('block.note_block.bass', { pitch: 0.8 });
        } else if (player && player !== 'Console') {
            await safe(() => scroll.messages.send(player, '§7[晨曦微光] 当前没有正在进行的跳夜流程。'));
        }
    };

    if (cfg().enableChatCommand !== false) {
        scroll.commands.register({
            command: '!sleep',
            usage: '!sleep',
            aliases: ['!day', '!skip', '睡觉', '我要睡觉', '晚安', '早安', '跳过夜晚', '天亮', '白天', 'skipnight'],
            description: '发起或赞成跳过夜晚（黎明破晓）',
            handler: async ({ player }) => {
                if (isSkipping) {
                    if (!supporters.has(player)) {
                        supporters.add(player);
                        // 新响应者加入后实际缩短倒计时（而非仅修改展示变量）
                        countdownEnd = Math.max(Date.now() + 500, countdownEnd - 2000);
                        currentCountdown = Math.max(1, Math.ceil((countdownEnd - Date.now()) / 1000));
                        await broadcast(`§a[晨曦微光] 玩家 §b${player}§a 也响应了入睡，黎明加速！`);
                    } else {
                        await safe(() => scroll.messages.send(player, '§e[晨曦微光] 你已在响应列表中，黎明即将来临...'));
                    }
                    return;
                }
                await triggerSkip('chat', player);
            }
        });

        scroll.commands.register({
            command: '!nosleep',
            usage: '!nosleep',
            aliases: ['!night', '!cancel', '熬夜', '别睡', '取消', '我要刷怪', '不睡', '不要睡', '不想睡', '我要熬夜'],
            description: '否决正在进行的跳夜，或在刚跳夜后拉回黑夜',
            handler: async ({ player }) => {
                await handleVeto(player);
            }
        });
    }

    scroll.events.on('player.quit', ({ player }) => {
        const name = player && player.name;
        if (!name) return;
        supporters.delete(name);
        if (isSkipping && supporters.size === 0) cancelled = true;
    });

    if (has('events.player.bed_events')) {
        scroll.events.on('player.bed_enter', ({ player }) => {
            const name = player && player.name;
            if (name) triggerSkip('bed', name).catch(() => {});
        });
    } else {
        scroll.logger.info('当前环境未启用上床事件，跳夜仅通过聊天命令触发（!sleep / !nosleep）');
    }

    scroll.logger.info('快速跳夜卷轴 (Bridge API v1) 已就绪');
};
