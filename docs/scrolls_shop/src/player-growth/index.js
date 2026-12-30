/**
 * 卷轴：玩家成长中心 (Player Growth Center) v2.1.0
 * 整合：累计数据与里程碑、每日/每周/赛季任务、每日签到、在线/回归奖励、
 * 成就徽章、排行榜、称号、每日村民集市、盲盒、任务宝箱、每日委托。
 * 奖励直接发放实物货币（默认绿宝石）；命令响应均私聊玩家，仅里程碑全服通知（可配置）。
 *
 * 本文件只做装配：按顺序调用 lib/ 下的模块工厂，共享状态通过 ctx 传递。
 * 顺序不可随意调整——后面的模块可以直接引用前面模块导出的函数与常量。
 */
const MODULES = [
    './lib/core',         // 工具函数 / Dialog 基元 / 配置 / 档案 / 成就
    './lib/stats',        // 在线玩家 / 记分板 / 击杀 / 位置采样 / 每日基线
    './lib/boss',         // 世界 Boss（生成 / 伤害排名 / 奖励 / 每日定时）
    './lib/shop',         // 每日村民集市 / 盲盒 / 每日委托
    './lib/quests',       // 每日/每周/赛季任务 / 签到 / 任务宝箱
    './lib/rank',         // 排行榜 / 称号
    './lib/views',        // 聊天视图与个人数据命令
    './lib/dialog-views', // Dialog 图形界面与按钮动作
    './lib/main'          // 事件 / 定时任务 / 命令注册 / 生命周期
];

module.exports = async function (scroll) {
    const ctx = { scroll };
    let lifecycle = null;
    for (const rel of MODULES) {
        const factory = require(rel);
        if (typeof factory !== 'function') throw new Error(`卷轴模块加载失败: ${rel}`);
        const ret = factory(ctx);
        if (ret) lifecycle = ret;
    }
    return lifecycle || { destroy: async () => {} };
};
