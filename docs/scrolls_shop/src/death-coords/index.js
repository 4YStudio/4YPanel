/**
 * 阵亡坐标私信守护 (Death Coordinates) · Bridge API v1
 */
module.exports = async function(scroll) {
    const has = (cap) => scroll.capabilities.has(cap);
    const formatNum = (v) => {
        const n = Number(v);
        if (!Number.isFinite(n)) return '0';
        return String(Math.round(n * 10) / 10);
    };
    const DIM_LABEL = { overworld: '主世界', the_nether: '下界', the_end: '末地' };

    scroll.events.on('player.death', async (ev) => {
        const playerName = ev && ev.player && ev.player.name;
        if (!playerName) return;
        const cfg = scroll.config || {};
        const sendPrivateMsg = cfg.sendPrivateMsg !== false;
        const actionBarTip = cfg.actionBarTip !== false;
        if (!sendPrivateMsg && !actionBarTip) return;

        scroll.logger.info(`捕获玩家阵亡: ${playerName}, 死因: ${ev.message || ev.reasonCode || '未知'}`);

        const deathTime = new Date().toLocaleTimeString();
        const reason = ev.message || ev.reasonCode || '未知';
        let st = null;
        if (has('players.position')) {
            // 先刷新在线玩家表（兼容面板本地在线表短暂滞后的情况）
            if (has('players.list')) {
                try { await scroll.players.list(); } catch (_) {}
            }
            try { st = await scroll.players.get(playerName); } catch (_) { st = null; }
            // 阵亡瞬间可能遇到采样/查询瞬时失败：短暂等待后重试一次
            if (!st || !st.pos) {
                try {
                    await scroll.sleep(120);
                    const retry = await scroll.players.get(playerName);
                    if (retry && (retry.pos || !st)) st = retry;
                } catch (_) {}
            }
        }

        if (sendPrivateMsg) {
            await scroll.messages.send(playerName, `§4[💀 阵亡守护] §7您于 §e${deathTime} §7不幸阵亡！死因: §c${reason}§7。`);
            if (st && st.pos) {
                const dimText = st.dimension ? ` §7· §b${DIM_LABEL[st.dimension] || st.dimension}` : '';
                const coordLabel = st.posStale ? '最近记录坐标' : '阵亡坐标';
                await scroll.messages.send(playerName, `§4[💀 阵亡守护] §7${coordLabel}: §aX:${formatNum(st.pos.x)} Y:${formatNum(st.pos.y)} Z:${formatNum(st.pos.z)}${dimText}§7。请尽快前往遗址拾取掉落物！`);
            } else {
                scroll.logger.warn(`未获取到 ${playerName} 的阵亡坐标`);
                await scroll.messages.send(playerName, '§4[💀 阵亡守护] §7提示: 可按 F3 确认回程方向，请尽快前往遗址拾取掉落物！');
            }
        }
        if (actionBarTip && has('messages.actionbar')) {
            try {
                await scroll.messages.actionbar(playerName, `§c💀 阵亡记录已生成 (${deathTime})`);
            } catch (_) {}
        }
    });

    scroll.logger.info('阵亡坐标私信守护卷轴已就绪');
};
