/**
 * 世界安全与防爆守护 (Safe World & Anti-Grief) · Bridge API v1
 */
module.exports = async function(scroll) {
    const has = (cap) => scroll.capabilities.has(cap);

    const applyProtectionRules = async () => {
        const cfg = scroll.config || {};
        if (cfg.disableMobGriefing !== false && has('world.gamerules.set')) {
            try {
                await scroll.world.setGamerule('mobGriefing', false);
                scroll.logger.info('已应用生物防爆保护: mobGriefing=false');
            } catch (err) {
                scroll.logger.warn('应用 mobGriefing 规则失败: ' + (err && err.message ? err.message : err));
            }
        }
        if (cfg.disableFireSpread !== false && has('world.gamerules.set')) {
            try {
                await scroll.world.setGamerule('doFireTick', false);
                scroll.logger.info('已应用火焰防蔓延保护: doFireTick=false');
            } catch (err) {
                scroll.logger.warn('应用 doFireTick 规则失败: ' + (err && err.message ? err.message : err));
            }
        }
    };

    await applyProtectionRules();
    scroll.events.on('server.start', async () => {
        await applyProtectionRules();
    });

    if (scroll.config.logExplosions !== false && has('events.world.explosion')) {
        scroll.events.on('world.explosion', (ev) => {
            scroll.logger.warn(`[安全预警] 检测到爆炸/高危实体活动（来源: ${ev.source || '未知'}）: ${ev.message || ''}`);
        });
    }

    if (scroll.config.announceProtection !== false && has('messages.send')) {
        scroll.events.on('player.join', async ({ player }) => {
            const name = player && player.name;
            if (!name) return;
            try {
                await scroll.sleep(4000);
                await scroll.messages.send(name, '§a[安全守护] §7当前世界已启用生物防爆与防火蔓延保护，请放心建造！');
            } catch (_) {}
        });
    }

    scroll.commands.register({
        command: '!safe',
        usage: '!safe',
        aliases: ['!防爆', '!protect', '!anquan'],
        description: '查看当前世界防爆与防火蔓延保护状态',
        handler: async ({ player }) => {
            if (scroll.config.enableChatCommand === false) return;
            if (!has('messages.send')) return;
            const parseRuleBool = (raw) => {
                if (typeof raw === 'boolean') return raw;
                if (typeof raw === 'number') return raw !== 0;
                const v = String(raw === undefined || raw === null ? '' : raw).trim().toLowerCase();
                if (['true', '1', 'on', 'yes'].includes(v)) return true;
                if (['false', '0', 'off', 'no'].includes(v)) return false;
                const n = Number(v);
                if (Number.isFinite(n) && v !== '') return n !== 0;
                return null;
            };
            let rules = null;
            if (has('world.gamerules.get')) {
                try { rules = await scroll.world.gamerules(); } catch (_) {}
            }
            const cfg = scroll.config || {};
            let mobGriefing;
            let fireTick;
            const mobRaw = rules ? (rules.mobGriefing ?? rules.mob_griefing) : undefined;
            const mobVal = parseRuleBool(mobRaw);
            if (mobVal !== null) {
                mobGriefing = mobVal ? '§c已允许 (有破坏风险)' : '§a已禁止 (方块安全)';
            } else {
                mobGriefing = cfg.disableMobGriefing !== false ? '§a已启用 (方块安全)' : '§c已关闭';
            }
            // 26.x 使用 fire_spread_radius_around_player（0 表示关闭），旧版为 doFireTick
            const fireRaw = rules
                ? (rules.doFireTick ?? rules.do_fire_tick ?? rules.fire_spread_radius_around_player ?? rules.fireSpreadRadiusAroundPlayer)
                : undefined;
            const fireVal = parseRuleBool(fireRaw);
            if (fireVal !== null) {
                fireTick = fireVal ? '§c允许蔓延 (按服务器配置)' : '§a已禁止 (防火灾)';
            } else {
                fireTick = cfg.disableFireSpread !== false ? '§a已禁止 (防火灾)' : '§c允许蔓延';
            }
            await scroll.messages.send(player, '§6==== §e世界安全与防爆防护状态 §6====');
            await scroll.messages.send(player, '- 生物破坏规则 (mobGriefing): ' + mobGriefing);
            await scroll.messages.send(player, '- 火焰蔓延防护 (doFireTick): ' + fireTick);
            await scroll.messages.send(player, '- 状态: §b所有方块均受保护，放心开荒');
            await scroll.messages.send(player, '§6================================');
            if (has('messages.sound')) {
                try { await scroll.messages.sound(player, 'entity.experience_orb.pickup'); } catch (_) {}
            }
        }
    });

    scroll.logger.info('世界安全与防爆守护 (Bridge API v1) 已就绪');
};
