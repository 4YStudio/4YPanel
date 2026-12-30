'use strict';

/**
 * 卷轴兼容层能力目录 + 版本能力矩阵。
 *
 * - 能力 ID 为稳定语义标识（只增不删），卷轴通过 scroll.capabilities.has(id) 查询；
 * - 版本矩阵给出静态下限（since），运行时由适配器探测（MSMP rpc.discover / RCON 探活 /
 *   采样器部署 / 文件存在性 / 核心类型）进一步校正；
 * - 旧版本不支持的能力会被诚实标记为不可用，不会返回假数据。
 */

const { ERROR_CODES } = require('./errors');

const CAPABILITY_CATALOG = Object.freeze({
    // 玩家
    'players.list': { description: '获取在线玩家列表', since: null },
    'players.kick': { description: '踢出玩家', since: null },
    'players.position': { description: '读取玩家位置与维度', since: null },
    'players.stats': { description: '读取玩家原版统计（stats JSON）', since: '1.13' },
    'players.give': { description: '给予玩家物品', since: null },
    'players.teleport': { description: '传送玩家', since: null },
    'players.effect': { description: '给予玩家状态效果', since: null },
    'players.damage': { description: '对玩家造成指定类型伤害（Boss 技能等）', since: '1.19.4' },
    'players.game_mode': { description: '设置玩家游戏模式', since: null },
    'players.health': { description: '读取玩家生命值', since: null },
    'players.game_mode.read': { description: '读取玩家游戏模式', since: null },
    'players.clear_inventory': { description: '清空玩家背包', since: null },
    'players.count_item': { description: '查询玩家背包内物品数量（需要输出查询通道）', since: null },
    'players.remove_item': { description: '从玩家背包移除指定数量物品', since: null },
    'players.food': { description: '读取玩家饱食度', since: null },
    'players.xp': { description: '读取玩家经验等级', since: null },
    'players.xp.add': { description: '增加玩家经验等级', since: null },
    'players.clear_effects': { description: '清除玩家状态效果', since: null },
    'players.spawnpoint': { description: '设置玩家重生点', since: null },
    'teams.write': { description: '管理队伍与队伍前缀/颜色', since: null },
    // 世界
    'world.time.get': { description: '读取世界时间', since: null },
    'world.time.set': { description: '设置世界时间', since: null },
    'world.time.add': { description: '推进世界时间', since: null },
    'world.weather.get': { description: '读取世界天气', since: null },
    'world.weather.set': { description: '设置世界天气', since: null },
    'world.clear_items': { description: '清理地面掉落物实体', since: null },
    'world.entities.spawn': { description: '生成实体/Boss（支持名称、标签、属性强化）', since: null },
    'world.entities.query': { description: '查询实体是否存在、数量与血量（需要命令输出通道）', since: null },
    'world.entities.remove': { description: '移除/清理指定选择器实体', since: null },
    'world.entities.mount': { description: '让骑手实体骑乘载具实体（/ride mount）', since: '1.19.4' },
    'world.entities.effect': { description: '给指定实体施加药水效果（Boss 技能自增益/召唤等）', since: null },
    'world.chunks.forceload': { description: '强制加载/释放指定区块，保证无人在线时实体可操作', since: '1.14' },
    'world.terrain.findSurface': { description: '在指定中心与水平距离范围内寻找地表生成点（spreadplayers under）', since: '1.19.4' },
    'world.bossbar': { description: '自定义 BossBar 显示与更新', since: '1.13' },
    'world.gamerules.get': { description: '读取世界游戏规则', since: null },
    'scoreboard.read': { description: '读取记分板分数（需要 RCON 输出通道）', since: null },
    'scoreboard.write': { description: '写入记分板目标与分数', since: null },
    'world.gamerules.set': { description: '设置世界游戏规则', since: null },
    // 服务器
    'server.status': { description: '读取服务器状态与在线人数', since: null },
    'server.save': { description: '保存世界', since: null },
    'server.stop': { description: '关闭服务器', since: null },
    'server.settings': { description: '读写服务端运行设置', since: null },
    'server.allowlist': { description: '白名单列表与管理', since: null },
    'server.operators': { description: 'OP 列表与管理', since: null },
    'server.bans': { description: '封禁列表与管理', since: null },
    'server.ip_bans': { description: 'IP 封禁列表与管理', since: null },
    // 消息
    'messages.send': { description: '发送聊天消息', since: null },
    'messages.broadcast': { description: '向全服广播聊天消息（messages.send 便捷封装）', since: null },
    'messages.actionbar': { description: '发送 ActionBar 消息', since: '1.11' },
    'messages.title': { description: '发送全屏标题', since: '1.8' },
    'messages.sound': { description: '播放音效', since: null },
    // 事件
    'events.player.join': { description: '玩家加入事件', since: null },
    'events.player.quit': { description: '玩家离开事件', since: null },
    'events.player.chat': { description: '玩家聊天事件', since: null },
    'events.player.death': { description: '玩家死亡事件', since: null },
    'events.player.advancement': { description: '玩家进度达成事件', since: '1.12' },
    'events.player.bed_events': { description: '玩家上床/起床事件', since: null },
    'events.server.start': { description: '服务器启动完成事件', since: null },
    'events.server.stop': { description: '服务器停止事件', since: null },
    'events.server.saved': { description: '世界保存完成事件', since: null },
    'events.server.saving': { description: '世界开始保存事件', since: null },
    'events.server.status': { description: '服务器状态心跳事件（MSMP）', since: null },
    'events.server.activity': { description: '服务器网络活动就绪事件（MSMP）', since: null },
    'events.server.management': { description: '白名单/OP/封禁变更事件（MSMP）', since: null },
    'events.world.gamerules': { description: '游戏规则变更事件（MSMP）', since: null },
    'events.world.upgrade': { description: '世界升级进度事件（MSMP）', since: null },
    'events.world.time': { description: '世界时间变化事件', since: null },
    'events.world.weather': { description: '世界天气变化事件', since: null },
    'events.world.explosion': { description: '世界爆炸/高危实体日志事件', since: null },
    'commands.register': { description: '注册玩家聊天命令', since: null },
    // 示例：版本特性能力（用于卷轴条件适配）
    'entity.villager.trade': { description: '村民交易（1.14+ 交易机制）', since: '1.14' },
    'ui.dialog': { description: '原版对话框 UI（1.21.6+ / 26.x）', since: '1.21.6' }
});

const CAPABILITY_IDS = Object.freeze(Object.keys(CAPABILITY_CATALOG));

/** 五层适配器能力支持矩阵（用于验收全部开放接口均已挂载到对应层） */
const CAPABILITY_LAYERS = Object.freeze({
    'players.list': ['msmp', 'rcon', 'legacy', 'extension'],
    'players.kick': ['msmp', 'rcon', 'legacy', 'extension'],
    'players.position': ['sampler', 'rcon', 'extension'],
    'players.stats': ['files'],
    'players.give': ['rcon', 'legacy'],
    'players.teleport': ['rcon', 'legacy'],
    'players.effect': ['rcon', 'legacy'],
    'players.damage': ['rcon', 'legacy', 'extension'],
    'players.game_mode': ['rcon', 'legacy'],
    'players.health': ['sampler', 'rcon', 'extension'],
    'players.game_mode.read': ['sampler', 'rcon', 'extension'],
    'players.clear_inventory': ['rcon', 'legacy', 'extension'],
    'players.count_item': ['rcon', 'extension'],
    'players.remove_item': ['rcon', 'legacy', 'extension'],
    'players.food': ['sampler', 'rcon', 'extension'],
    'players.xp': ['sampler', 'rcon', 'extension'],
    'players.xp.add': ['rcon', 'legacy'],
    'players.clear_effects': ['rcon', 'legacy'],
    'players.spawnpoint': ['rcon', 'legacy'],
    'teams.write': ['rcon', 'legacy'],
    'world.time.get': ['sampler', 'rcon', 'extension'],
    'world.time.set': ['rcon', 'legacy'],
    'world.time.add': ['rcon', 'legacy'],
    'world.weather.get': ['extension'],
    'world.weather.set': ['rcon', 'legacy'],
    'world.clear_items': ['rcon', 'legacy'],
    'world.entities.spawn': ['rcon', 'extension', 'legacy'],
    'world.entities.query': ['rcon', 'extension'],
    'world.entities.remove': ['rcon', 'extension', 'legacy'],
    'world.entities.mount': ['rcon', 'extension', 'legacy'],
    'world.entities.effect': ['rcon', 'extension', 'legacy'],
    'world.chunks.forceload': ['rcon', 'extension', 'legacy'],
    'world.terrain.findSurface': ['rcon', 'extension'],
    'world.bossbar': ['rcon', 'extension', 'legacy'],
    'world.gamerules.get': ['msmp'],
    'scoreboard.read': ['rcon', 'extension'],
    'scoreboard.write': ['rcon', 'legacy', 'extension'],
    'world.gamerules.set': ['msmp', 'rcon', 'legacy', 'extension'],
    'server.status': ['msmp', 'legacy'],
    'server.save': ['msmp', 'rcon', 'legacy', 'extension'],
    'server.stop': ['msmp', 'rcon', 'legacy', 'extension'],
    'server.settings': ['msmp'],
    'server.allowlist': ['msmp', 'rcon', 'files', 'legacy', 'extension'],
    'server.operators': ['msmp', 'rcon', 'files', 'legacy', 'extension'],
    'server.bans': ['msmp', 'rcon', 'files', 'legacy', 'extension'],
    'server.ip_bans': ['msmp', 'rcon', 'files', 'legacy', 'extension'],
    'messages.send': ['msmp', 'rcon', 'legacy', 'extension'],
    'messages.broadcast': ['msmp', 'rcon', 'legacy', 'extension'],
    'messages.actionbar': ['msmp', 'rcon', 'legacy', 'extension'],
    'messages.title': ['rcon', 'legacy'],
    'messages.sound': ['rcon', 'legacy'],
    'events.player.join': ['msmp', 'legacy'],
    'events.player.quit': ['msmp', 'legacy'],
    'events.player.chat': ['legacy', 'extension'],
    'events.player.death': ['legacy', 'extension'],
    'events.player.advancement': ['legacy', 'extension'],
    'events.player.bed_events': ['extension'],
    'events.server.start': ['msmp', 'legacy'],
    'events.server.stop': ['msmp', 'legacy'],
    'events.server.saved': ['msmp', 'legacy'],
    'events.server.saving': ['msmp', 'legacy'],
    'events.server.status': ['msmp'],
    'events.server.activity': ['msmp'],
    'events.server.management': ['msmp'],
    'events.world.gamerules': ['msmp'],
    'events.world.upgrade': ['msmp'],
    'events.world.time': ['extension'],
    'events.world.weather': ['extension'],
    'events.world.explosion': ['legacy'],
    'commands.register': ['legacy'],
    'entity.villager.trade': ['native'],
    'ui.dialog': ['native', 'extension']
});

function getSupportedLayers(id) {
    return CAPABILITY_LAYERS[id] ? CAPABILITY_LAYERS[id].slice() : [];
}

function getLayerCapabilities(layer) {
    return CAPABILITY_IDS.filter(id => (CAPABILITY_LAYERS[id] || []).includes(layer));
}

function parseVersion(version) {
    if (version === undefined || version === null) return null;
    const raw = String(version).trim().replace(/^[vV]/, '');
    if (!raw) return null;
    const m = raw.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
    if (!m) return null;
    return {
        major: parseInt(m[1], 10) || 0,
        minor: parseInt(m[2], 10) || 0,
        patch: parseInt(m[3], 10) || 0
    };
}

function compareVersions(a, b) {
    const va = typeof a === 'object' && a ? a : parseVersion(a);
    const vb = typeof b === 'object' && b ? b : parseVersion(b);
    if (!va || !vb) return null;
    if (va.major !== vb.major) return va.major > vb.major ? 1 : -1;
    if (va.minor !== vb.minor) return va.minor > vb.minor ? 1 : -1;
    if (va.patch !== vb.patch) return va.patch > vb.patch ? 1 : -1;
    return 0;
}

function isCapabilityKnown(id) {
    return typeof id === 'string' && Object.prototype.hasOwnProperty.call(CAPABILITY_CATALOG, id);
}

/**
 * 计算某个运行环境下的能力快照。
 * @param {{ mcVersion?: string|null, loader?: string|null, core?: string|null, probed?: Record<string, boolean>|Set<string> }} env
 * @returns {{ capabilities: Set<string>, version: string|null, loader: string|null, core: string|null }}
 */
function computeCapabilities(env = {}) {
    const version = env.mcVersion ? String(env.mcVersion).trim() : null;
    const parsed = parseVersion(version);
    const capabilities = new Set();

    let probed = null;
    if (env.probed instanceof Set) probed = env.probed;
    else if (env.probed && typeof env.probed === 'object') {
        probed = new Set(Object.keys(env.probed).filter(k => env.probed[k]));
    }

    for (const id of CAPABILITY_IDS) {
        const meta = CAPABILITY_CATALOG[id];
        let supported = true;
        if (meta.since) {
            if (!parsed) {
                // 版本未知时不做静态否定，交给运行时探测 / 后续真实检测
                supported = true;
            } else {
                const cmp = compareVersions(parsed, meta.since);
                supported = cmp !== null && cmp >= 0;
            }
        }
        if (probed) {
            if (probed.has(id)) supported = true;
            // 探测结果可显式否决（如 "!world.time.get" 或 probed.deny 形式另行处理）
        }
        if (supported) capabilities.add(id);
    }

    // 运行时否决（探测明确发现不可用）
    const denied = env.denied instanceof Set
        ? env.denied
        : (Array.isArray(env.denied) ? new Set(env.denied) : null);
    if (denied) {
        for (const id of denied) capabilities.delete(id);
    }

    return {
        capabilities,
        version,
        loader: env.loader || null,
        core: env.core || null
    };
}

function unknownCapabilities(ids) {
    if (!Array.isArray(ids)) return [];
    return ids.filter(id => !isCapabilityKnown(id));
}

function missingCapabilities(required = [], available = new Set()) {
    if (!Array.isArray(required)) return [];
    const capSet = available instanceof Set ? available : new Set(available || []);
    return required.filter(id => !capSet.has(id));
}

function getCatalog() {
    return CAPABILITY_CATALOG;
}

module.exports = {
    CAPABILITY_CATALOG,
    CAPABILITY_IDS,
    parseVersion,
    compareVersions,
    isCapabilityKnown,
    computeCapabilities,
    unknownCapabilities,
    missingCapabilities,
    getCatalog,
    CAPABILITY_LAYERS,
    getSupportedLayers,
    getLayerCapabilities,
    ERROR_CODES
};
