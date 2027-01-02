# 4YPanel 更新日志

## [3.1.2] - 2027-01-02

- **版本更新：由 `3.1.1` 提升至 `3.1.2`（构建产物同步更新为 `4YPanel-312-linux-x64` / `4YPanel-312-linux-arm64`）**
- **修复服务器重启后兼容层 runtime 被替换导致卷轴能力丢失**：`closeInstanceBridge` 不再丢弃已加载卷轴绑定的 runtime 对象，下次服务器启动时在同一 runtime 上重新挂载 RCON / MSMP 并刷新能力缓存；同时增加桥接连接重试代次（`bridgeEpoch`）校验，避免重启时旧重试协程串到新连接。修复重启后 `scoreboard.read` 等依赖 RCON 回包的能力丢失，导致玩家成长中心 Dialog 菜单按钮点击无反应、世界 Boss 每日定时提示缺少 `world.entities.query / world.terrain.findSurface / scoreboard.read` 的问题；补充回归测试（共 169 项测试通过）；
- **给予物品界面方块 3D 化 + 去除 3D 面片交界黑线**：在线玩家「给予物品」弹窗的物品网格与当前选中物品预览中也对完整立方体方块启用 CSS 3D 渲染（悬浮旋转/放大），非方块保持 2D 图标；移除 `.inv-block-face` 的 inset 暗色 `box-shadow` 并清零 border/outline，消除背包与给予界面 3D 方块各面之间的黑线。

## [3.1.1] - 2026-12-30

- **版本更新：由 `3.1.0` 提升至 `3.1.1`（本版本汇总以下全部更新）**
  - 构建产物名同步更新为 `4YPanel-311-linux-x64` / `4YPanel-311-linux-arm64`。

- **卷轴兼容层（Bridge API）扩展：世界 Boss 所需接口**
  - 新增能力与卷轴 API：`world.entities.spawn` / `query`（支持 `includePos`） / `remove` / `mount`（`/ride mount` 骑乘组合） / `effect`（对实体施加药水效果）、`world.chunks.forceload`（`forceLoad` / `release` / `isForceLoaded`，解析 `forceload query`）、`world.terrain.findSurface`（`spreadplayers under` 地表搜索，支持 `requireSafe` 重试与 `attempts`、按维度限制搜索高度）、`world.bossbar`（`show` / `update` / `clear`）；
  - `world.entities.spawn` 支持名称文本组件（装备支持 26.x 附魔组件 `item[enchantments={sharpness:4,...}]`）、（26.x SNBT / 旧版 JSON 自动适配）、Tags、持久化/发光/无 AI、属性强化（`max_health`、`attack_damage`、`armor`、`movement_speed` 等）、当前血量 `data merge` 同步、装备槽位 `item replace entity`、药水效果、`clearDrops`（`DeathLootTable:"minecraft:empty"` + 手部/盔甲掉落概率 0）、指定维度执行；
  - 修复数据包采样器维度误判：原先 `execute in <dim> if entity @s` 恒真导致所有玩家 `scrollbridge_dim` 恒为末地；改用 26.x `location_check` 谓词（`type` 字段，随包下发单数/复数 `predicate(s)/dim_*.json`），正确区分主世界/下界/末地；`players.get()` 返回维度同步修复；
  - 修复末地/下界搜索高度越界：`findSurface` 自动把搜索高度钳制到末地 ≤254、下界 ≤126，避免标记实体生成在维度高度外被清除。

- **通用卷轴操作面板机制（面板不再硬编码具体卷轴）**
  - 卷轴可通过 `scroll.registerService('panel:' + scroll.id, { getPanel, invokePanelAction })` 向面板声明自己的操作界面（需要 `service` 权限，按卷轴 owner 查找，多卷轴不冲突）；
  - 通用 API：`GET /api/scrolls/:id/panel` 获取描述；`POST /api/scrolls/:id/panel/:action`（body: `{ values }`）执行动作并返回新面板；`GET /api/scrolls` 增加 `hasPanel` 标记；
  - 面板描述支持 `title / subtitle / icon / refreshMs / status[] / fields[] / actions[]`：状态项（label/value/tone/mono）、字段（select/boolean/text/number/options/default/disabled/help）、动作（id/label/icon/style/confirm/disabled/tooltip）；
  - `ScrollManager` 改为通用渲染：卷轴卡片操作区出现「操作面板」按钮（滑杆图标）时打开通用模态框，自动渲染状态、表单与动作，支持确认、刷新、自动刷新；已移除顶部硬编码世界 Boss 卡片与专用 `/api/scrolls/world-boss/*` 接口；
  - 卷轴开发文档（`docs/scrolls-guide`）新增「通用卷轴操作面板协议」章节及世界 Boss/扩展 API 说明；`types/scroll-api.d.ts` 同步新增接口类型。

- **玩家成长中心（player-growth 2.4.0）世界 Boss 完整功能**
  - **由面板管理员控制**：移除玩家聊天命令 `!boss / !世界boss / !worldboss`，只能在面板操作面板中开启/终止/补发奖励；支持指定目标在线玩家、强制开启（忽略次数/冷却且不计次数）、查看历史战果；
  - **14 种 Boss 模板池（10 种单体 + 4 种骑乘组合，全部带附魔装备）**：`abyss_lord` 深渊领主（沿用旧 `worldBoss*` 模板配置）、`frost_queen` 霜冻女王（流浪者远程）、`plague_priest` 瘟疫祭司（沼泽妖远程毒箭）、`bandit_king` 灾厄匪王（卫道士斧王）、`nether_warlord` 下界狂战（猪灵蛮兵重甲斧）、`drowned_general` 深海统领（溺尸三叉戟）、`lava_tyrant` 熔岩暴君（僵尸疣猪兽高血近战）、`husk_pharaoh` 荒漠法老（尸壳金甲）、`spider_queen` 蜘蛛女王（高速蛛后）、`skeleton_king` 骷髅王（骷髅弓手）、`zombie_lancer` 僵尸骑士·长枪统领（僵尸骑僵尸马，附魔三叉戟长枪）、`spider_jockey` 蜘蛛骑手·骷髅射手（骷髅骑蜘蛛，附魔弓）、`skeleton_cavalry` 骷髅骑兵·幽灵战马（骷髅骑骷髅马，附魔弓）、`wither_cavalry` 凋灵骑士·亡灵战马（凋灵骷髅骑骷髅马，附魔剑与钻甲）；骑乘组合采用“主骑手 Boss 血条/属性 + 独立血量坐骑”结构，通过 `world.entities.mount`（`/ride mount`）挂载，击杀主骑手或坐骑后按剩余单位继续/结束战斗，清理时同时移除骑手与坐骑标签；各模板的武器与盔甲按定位配置原版附魔组件（锋利、保护、力量、耐久、无限等）；面板可选指定模板或随机，每日定时从模板池随机；新增配置 `worldBossPresetPool` 可裁剪启用池；
  - **安全生成与展示**：在指定玩家附近 10~24 格寻找安全地表（空气/实体空间/非树叶流体岩浆仙人掌岩浆块细雪甜浆果丛/无火，最多 4 次重试），并限制与玩家垂直距离（`worldBossMaxVerticalDistance`，默认 32 格，防地下玩家生成在头顶远处）；生成后全服广播「在玩家 XXX 附近生成」与精确 `X/Y/Z` 坐标、维度、限时；强制施加 `minecraft:glowing` 药水效果（`max(3600秒, 限时+1800秒)`，默认 3600 秒）并保留发光 NBT；
  - **战斗与伤害归因**：新增 `worldBossMinDamagePercent`（默认 2%）有效伤害门槛；伤害按每秒玩家 `damage_dealt` 增量 + Boss 实际掉血（0.1 点血 = 1 原始分）+ 同维度/战斗半径（`worldBossCombatRadius`，默认 64 格）过滤 + `pendingLoss/pendingDamage` 缓冲按 Boss 掉血比例归因，防止远处刷怪/其他实体刷排名；同伤害并列同一名次（competition ranking）；
  - **奖励幂等与离线补发**：击杀后先写入 `worldBoss.pendingRewards`（按 `fightId:玩家` 去重）落盘，在线玩家立即发放，离线玩家重新上线/周期任务补发，失败保留重试；发放后更新 `world_boss_kills / world_boss_damage`；新增「补发待发奖励」面板动作；
  - **强度平衡与定位**：10 种模板按难度分级并给出建议人数与预计时长：`simple` 蜘蛛女王/骷髅王/荒漠法老（1~2 人，1~3 分钟）、`普通` 深渊领主/霜冻女王/瘟疫祭司/深海统领（2~4 人，2~4 分钟）、`困难` 灾厄匪王/下界狂战（2~4 人，2~5 分钟）、`极难` 熔岩暴君（3~5 人，3~6 分钟）；下调默认深渊领主血量/攻击/护甲并改为钻石甲+下界合金剑，避免高护甲叠加导致「打不动/没威胁」；面板模板下拉直接显示难度、建议人数、血量与预计时长；
  - **主世界限制与白天燃烧修复**：世界 Boss **只能生成在主世界**：目标玩家在下界/末地时直接拒绝并提示，未指定玩家时自动从主世界在线玩家中挑选；面板玩家下拉只列出主世界在线玩家；所有模板统一附加长时 `minecraft:glowing` 与 `minecraft:fire_resistance`，防止亡灵/僵尸类在白天、火焰或岩浆中掉血；猪灵蛮兵模板写入 `IsImmuneToZombification:1b`（`world.entities.spawn` 新增 `noZombification` 选项），避免主世界变成僵尸猪人；
  - **战利品设置与展示**：新增 `worldBossBonusLoot`（格式 `名次:物品ID:数量`，支持 `default`，默认 `1:minecraft:diamond:2,2:minecraft:diamond:1,3:minecraft:golden_apple:2,default:minecraft:golden_apple:1`），按伤害排名在货币奖励外额外发放物品；Boss 本体原版掉落仍始终清空（`DeathLootTable:"minecraft:empty"` + 0 掉落概率）；离线补发队列同时支持货币与物品两类条目；面板状态新增「货币奖励」「额外战利品」「生成限制」三项，明确展示完整战利品规则；
  - **修复远程伤害不计入导致 Boss 击杀无奖励**：原版 `minecraft.custom:minecraft.damage_dealt` 只记录近战攻击，弓箭/三叉戟/药水等远程伤害不计分，导致使用弓击杀 Boss 时 `totalDamage=0 / participants=[]` 被判定未达门槛；新增配套服务端 Fabric 扩展模组 **4YBossTracker**（`4YBossTracker-1.0.0+26.4.jar`）：监听 `pg_worldboss` 实际掉血（`ALLOW_DAMAGE` 记录扣血前血量 + `AFTER_DAMAGE/AFTER_DEATH` 计算实际伤害，支持近战、弓箭/弹射物、三叉戟等），按玩家写入 `pg_wbdmg` 计分板（0.1 点血为单位），启动时创建 `pg_wbtrack`/`#ready=1` 供卷轴自动识别；卷轴检测到扩展时自动改用 `dummy` 目标，未安装时回退旧版 `damage_dealt` 并在面板提示；面板新增「伤害统计」状态显示当前统计模式；
  - **为全部 14 种模板加入 Boss 技能（每个 2~3 个）**：技能覆盖玩家减益（缓慢/虚弱/中毒/凋零/失明/饥饿/疲劳/漂浮）、自身增益（抗性/再生/速度/力量）与召唤仆从（带 `pg_worldboss_minion` 标签并战斗结束统一清理）；按模板每 14~28 秒施放，首次延迟 4~12 秒，施放时全服播报「[世界Boss技能]…」；新增 Bridge 能力与 API `world.entities.effect`（对实体施加药水效果，支持 `seconds/amplifier/hideParticles/dimension`）；面板状态展示当前模板技能列表；
  - **修复重启后每周/赛季任务、成就、称号重复发奖与重复提示**：新增独立持久化的通知/发奖幂等账本 `notify_ledger_v1`（存于卷轴 `storage`，与共享玩家档案相互校验并自动恢复丢失字段），成就/称号/每周/赛季/每日任务在发奖与提示前同时查询账本，避免服务器或面板重启后再次触发“已获得/已解锁”提示与重复发放；
  - **重做全部 14 种 Boss 技能并修复仆从生成**：每个模板固定 3 个技能（范围重击/控制持续伤害/强化召唤），新增 `players.damage` Bridge 能力与 API（`/damage`）让技能造成真实魔法伤害，施放时对附近玩家显示标题预警与专属音效并全服播报；每个仆从使用唯一 tag 首位确保兼容层精确定位新实体，所有仆从都能正确获得武器/盔甲/属性；召唤位置改用 `world.terrain.findSurface(requireSafe)` 寻找安全地表，修复骷髅仆从卡在方块里、无武器的问题；Boss 与仆从写入 `followRange` 属性（默认 128/96 格，可配置 `worldBossFollowRange / worldBossMinionFollowRange`），大幅提高索敌距离防止远程无伤放风筝；
  - **清除 `player-growth` 全部风险扫描告警**：`lib/core.js` / `lib/stats.js` 改用 `scroll.files.readPackage / readInstance` 与受控缓存读取实例统计/配置，移除直接 `fs` 与 `process.cwd()`；`lib/boss.js` / `lib/main.js` 移除原生 `setTimeout`，统一改用 `scroll.schedule / scroll.scheduleOnce`；静态风险扫描结果为 0 告警；
  - **修复世界 Boss 仆从上限、误判击杀、清理残留与阳光行为（player-growth 2.5.2 + 4YBossTracker 1.1.0）**：新增 `worldBossMaxMinions`（默认 4）仆从总上限，达到上限时召唤技能直接跳过（不广播、不显示标题、不进入冷却），仆从减少后立即恢复；Boss 查询连续 3 次确认消失（或 2 次确认血量≤0）才判定击杀，避免玩家阵亡/区块卸载造成的瞬时查询失败误报“Boss 已被击败”并错发奖励；战斗期间持续强制加载 Boss 周围 3×3 区块并持久化记录所有自建强加载区块，Boss 移动时跟随加载、结算时先清理全部 Boss/坐骑/仆从（`pg_worldboss*` 标签）再统一释放全部自建区块；4YBossTracker 升级至 1.1.0，新增 Mixin 禁止带 `pg_worldboss` / `pg_worldboss_part` / `pg_worldboss_minion` 标签的实体在阳光下点燃或触发原版躲避阳光 AI（不再跑去水边/树荫）；同时所有亡灵类 Boss/仆从自动佩戴 `unbreakable={}` 不可破坏头盔（缺省铁头盔，已有头盔追加不可破坏组件），从原版机制上彻底防阳光灼烧与躲避阳光；
  - **玩家管理改为全部历史玩家列表（在线优先）+ 原版统计信息**：新增 `GET /api/server/players` 合并 `usercache.json`、`playerdata`、`stats` 目录（含外置/离线 UUID），按在线优先、最近活动时间倒序返回，支持搜索；在线玩家与离线玩家显示不同操作菜单（离线隐藏传送/给予/效果/经验/标题/私聊/清背包/击杀/重置出生点/踢出等，仅保留查看背包/查看统计/白名单/OP/封禁/封禁IP 等离线可用操作）；新增 `GET /api/server/player-stats/:name` 读取原版 `world/players/stats/<uuid>.json`，玩家管理新增统计弹窗（常规/挖掘/击杀/被击杀/合成/使用/拾取/丢弃/损坏分类、搜索、游戏时长/移动距离/挖掘/击杀/死亡/合成/伤害摘要，物品图标与中英文名称映射）；
  - **远程调试安全加固**：远程调试配置/令牌接口从 `panel.settings` 权限收紧为主管理员 `requireAdmin`（防止子账号借令牌绕过实例权限）；新增远程调试请求速率限制（读 300/分钟、写 60/分钟、令牌失败 20/5 分钟，返回 429 + Retry-After）；新增 `data/remote-debug-audit.log` 审计（令牌失败/限流/emit/chat/clear/配置变更，记录真实 socket IP、事件与消息预览，不记录令牌；文件权限 600）；限制模拟聊天消息 512 字符、emit payload 16KB 与截断各事件字符串；调试模拟聊天不能以离线 OP 名字执行 `adminOnly` 命令；远程调试响应 `Cache-Control: no-store`，返回状态前脱敏日志/控制台中的 IP 地址；`config.json` 启动与保存权限收紧为 600；
  - **修复控制台每 20 秒刷屏 `RPC Connection #1: Save everything...`**：根因是 `player-growth` 每 20 秒轮询调用 `flushStatsForQuests()` 触发 `scroll.server.save(false)`（MSMP `minecraft:server/save` 打印内部 RPC 存档日志）；现后台 20 秒轮询改为 `flushStatsForQuests({ save: false })` 仅刷新已落盘统计文件，玩家主动查看统计/任务时按 60 秒节流保存一次；同时在卷轴控制台输出过滤中隐藏 `RPC Connection #...: Save everything...` 内部 RPC 存档日志（原始日志文件与服务端事件不受影响）；`player-growth` 版本 2.5.3；
  - **缩小背包弹窗并适配移动端**：背包弹窗最大宽度从 800px 收窄为 540px、去掉多余 modal-lg 空白；桌面端网格最大 500px 居中；新增 ≤640px 移动端媒体查询（弹窗宽度自适应、内容可滚动、盔甲/模型/副手紧凑排列、右上信息区转为 2 列网格、物品图标与方块随格子缩小、悬浮提示限制视口宽度）；
  - **背包界面进一步 MC 化**：移除「装备/副手」文字标签，四个盔甲槽竖排在左、3D 玩家模型居中、副手槽移至模型右侧；右上角信息区显示生命值、饥饿值、上次退出/保存坐标（含维度）与上次活跃时间（在线通过 RCON `Pos/Health/foodLevel/Dimension` 实时读取，离线从 playerdata 解析）；背包/快捷栏网格限制最大宽度并放大物品图标、缩小格子间隙；
  - **背包界面布局调整**：参照 MC 生存背包布局，四个盔甲槽改为竖向排布（头盔/胸甲/护腿/靴子），副手槽紧邻盔甲列，3D 玩家模型位于其右侧，主背包 3×9 与快捷栏 1×9 保持下方排列；
  - **头像改为由真实皮肤裁剪生成**：`/api/avatar` 优先从已解析的真实皮肤裁剪头部正面（含帽子层/头饰层）生成头像，避免 LittleSkin/代理返回默认 Steve 头像；头像缓存版本升级 `v5`，完整皮肤不可用时才回退外部头像源；修正鼠标悬浮提示使用真实气泡尺寸定位；3D 模型改为行走+缓慢旋转；盾牌替换为本地原版图标；修复 64×32 旧皮肤贴图纵向拉伸；皮肤解析顺序调整为 官方接口（Mojang profile/textures）→ 官方接口代理节点（Crafthead/Minotar/MC-Heads/Crafatar）→ LittleSkin；通过 18 张原版默认皮肤的原始 RGBA 像素 SHA-256 识别并拒绝默认 Steve/Alex 皮肤，避免把 200 默认皮肤当作玩家皮肤；头像响应把 WebP 转 PNG 并升级 `v4` 缓存；64×32 旧版皮肤按 96px 纹理高度渲染修复比例错位；3D 玩家模型改为边缓慢旋转边行走；盾牌图标替换为用户提供的原版盾牌图片；物品悬浮提示按实际气泡尺寸定位在鼠标旁并自动翻转/贴边，不再固定按估算高度跳到远处；
  - **修复皮肤/3D 模型与物品渲染**：玩家皮肤解析加入 LittleSkin 传统皮肤 API（`/skin/<name>.png`，外置登录离线玩家优先）+ Minotar/Crafthead/MC-Heads/Crafatar 并行，并增加磁盘缓存与失败短缓存；头像缓存升级 `v4` 解决旧缓存导致的头像加载异常，皮肤 404 时用玩家头像覆盖默认皮肤头部正面兜底；3D 玩家模型由旋转改为固定 3/4 视角的行走动画（手臂/腿部交替摆动 + 身体起伏），不再在悬浮时突变朝向；方块 3D 渲染严格限定为 `building_blocks` 中的完整立方体，排除台阶/楼梯/栅栏/门/火把/铁砧/机械等非立方体（火把、活塞等恢复正常 2D 图标）；盾牌使用内联 SVG 盾牌图标修复副手白色方块显示；
  - **玩家背包查看 3D/悬浮提示增强（纯原版，无需模组）**：物品悬浮改为 MC 风格气泡框，显示物品名称/ID、附魔（中英文名称 + 罗马数字等级）、属性修饰符、药水与自定义效果、食物属性、耐久/不可破坏、Lore 与数量槽位；在线/离线解析均补充 `lore / attributes / potion / food / maxDamage / unbreakable / rarity / dyedColor` 等组件；背包弹窗新增 CSS 3D 玩家皮肤模型（`/api/player-skin/:name` 获取完整 64×64 皮肤，支持正版 UUID/外部皮肤源并带本地默认 Steve/Alex 皮肤兜底，无皮肤也能展示 3D 模型），方块类物品改为 CSS 3D 六面体渲染并带明暗面与悬浮旋转，非方块物品增加 3D 倾斜/悬浮动画；
  - **玩家背包查看改为在线实时 RCON 读取（纯原版，无需模组）**：`GET /api/server/player-inventory/:name` 优先对在线玩家通过 RCON 执行 `data get entity <玩家> Inventory`、`equipment`、`SelectedItemSlot`，解析 26.x SNBT（含 item components / 附魔 / 自定义名称）并实时返回背包、快捷栏、盔甲栏和副手；离线或 RCON 不可用时自动回退读取 `playerdata/*.dat` 存档；玩家管理界面恢复「查看背包」弹窗，显示在线/存档状态、主背包 27 格、快捷栏 9 格（高亮当前选中槽位）、盔甲 4 格与副手；新增 `player-inventory-live.js`（受控 RCON 连接 + SNBT 解析，长响应按 4096 字符分片重组并限制响应大小）；
  - **安全与稳定性**：默认禁止高破坏/高危险实体类型（wither/ender_dragon/warden/ravager/creeper/ghast/enderman 等，需显式开启 `worldBossAllowDangerousTypes`）；Boss 原版掉落清除（`clearDrops`）防止刷下界合金装备；`starting` 互斥锁防止并发双开；`stop` 在生成中拒绝；卷轴禁用/卸载与服务器停止时清理 Boss/BossBar；只释放本模块新开的 `forceload` 区块（`isForceLoaded` 保护既有预加载区块）；全部离线立即结束，战斗维度连续 60 秒无玩家自动结束；保留 600 秒默认限时并增加 60/10 秒倒计时预警；每日定时新增 `worldBossScheduleWindowMinutes`（默认 10 分钟宽限窗口）防卡顿/重启错过；
  - **付费自定义称号**：`!title custom <文字>` 弹出 16 色颜色选择界面（点击颜色才扣费，关闭不扣费）或 `!title custom <文字> <颜色ID>` 直接设置；默认 **32 个绿宝石**（`customTitleCost`）每次设置/修改计费；文字上限 **20 个字符宽度**（中文/全角/emoji 算 2，其它算 1，`customTitleMaxWidth`）；过滤 `§` 等控制字符与括号；禁止使用现有 24 个成就称号名称/ID（大小写不敏感）及保留字；称号列表新增「自定义称号…」「换自定义颜色」「佩戴自定义称号」；扣除复用集市并发锁与失败保护；自定义称号按玩家区分队伍名并持久化，离线重进自动恢复；新增 `customTitleEnabled / customTitleCost / customTitleMaxWidth` 配置；
  - 修复成长中心多处细节并补充 `worldBoss*` 共 28 项配置及 `service / players.count_item / players.remove_item / world.*` 等可选能力声明。

- **玩家互助传送卷轴（player-teleport 2.1.1）原生 Dialog 图形界面**
  - `!tp` 无参数打开玩家选择界面（在线玩家按钮、分页每页 7 人、刷新、收到的请求入口），点击玩家直接发送请求；
  - 收到请求自动弹出审核界面（显示请求者、剩余有效期，最多同屏 6 条，逐条同意/拒绝），仍保留 `!apply / !deny` 与无 Dialog 环境聊天回退；
  - 使用独立 `pt_ui` trigger 目标 + 1 秒轮询，点击后重置并重新 `enable` 防止同窗口后续点击失效；
  - 修复点击玩家后选择界面反复重开的问题（点击后仅关闭并聊天提示「请求已发送，等待对方同意」）；同意/拒绝后仅当还有剩余请求才重开审核界面；
  - 传送失败恢复未过期请求允许重试；`!deny` 清理过期请求；离线清理请求与界面状态；新增 `enableUi` 配置及 `ui.dialog / scoreboard.read / scoreboard.write` 可选能力。

- **其他官方卷轴巡检与修复**
  - `auto-saver`（2.0.2）：修复 `server.save()` 返回 `false`/失败/正在存档仍误报存档成功；通知失败不再误判存档失败；`!save` 失败解除冷却并返回原因；补充 `messages.sound / players.list` 可选能力；
  - `fast-sleep`（2.0.1）：修复上床事件能力误用（改为 `events.player.bed_events`）并补入 optional；修复 `enableChatCommand=false` 仍响应命令；修复「!sleep 加速」仅改展示变量未实际缩短倒计时；`instant` 模式跳过倒计时；缺少时间能力明确提示；卸载等待取消不空转；
  - `safe-world`（2.0.1）：修复 26.x `fire_spread_radius_around_player` 数值 `0` 未显示为禁止的问题；兼容新旧规则名与布尔/数字/字符串解析；补充 `events.server.start / messages.sound`；进服提示/命令消息异常隔离；
  - `health-guardian`（2.0.1）：在线同步清理离线残留会话；保留 5 分钟重连宽限并修复存储合并丢失；单个提醒失败不中断整轮；增强存储/异常健壮性；
  - `auto-announcer`（2.0.1）：轮播索引/间隔校验；非法 `broadcastMode` 回退 `both`；进服延迟退出不抛错；发送失败不中断轮播；`!rules`/进服提示安全化；
  - `auto-cleaner`（2.0.1）：预警/清理/通知分阶段异常隔离；服务器未就绪/卸载取消不再产生未处理异常；
  - `player-teleport`（2.0.1）：传送失败恢复未过期请求；`!deny` 清过期；过期清理定时器返回 Promise；
  - 复核 `death-coords 2.0.2` 与 `welcome-scroll 2.0.0` 无新的功能性问题。

- **测试与文档**
  - 新增/扩展测试：M4 采样器谓词与维度谓词文件断言；M15 世界接口（clearDrops / includePos / requireSafe / isForceLoaded / mount / players.damage 等，16 项）；M16 自定义称号与通知幂等账本（8 项）；M17 世界BOSS（面板服务、安全生成、发光、掉落清理、force、预加载区块保护、预设池、骑乘组合/附魔、技能与精准统计模式、仆从唯一标签/装备/安全落点/索敌/遮阳帽、仆从上限跳过、击杀确认、移动区块跟踪与释放、零风险扫描、主世界限制、并发锁、伤害归因/并列/离线补发，16 项）；M12 改为通过通用面板服务开启并校验广播/发光；
  - 全套卷轴测试共 **168 项全部通过**；
  - `docs/scrolls-guide` 新增通用卷轴操作面板协议与世界 Boss/扩展 API 文档章节；`types/scroll-api.d.ts` 同步更新。

## [3.1.0] - 2026-12-29

- **版本更新：由 `3.0.0` 提升至 `3.1.0`（小版本）**
  - 构建产物名同步更新为 `4YPanel-310-linux-x64` / `4YPanel-310-linux-arm64`。

- **卷轴内部逻辑可观测性与受控文件 API（DevTools 风格调试台升级）**：
  - 兼容层调试遥测新增 `timers / network / files / timeline / console` 详细数据流：`scroll.schedule / scheduleOnce / scheduleCron / sleep` 记录类型、周期/Cron、活跃/运行中状态、运行/错误次数、最近耗时/错误、创建/取消时间与调用栈；`scroll.http.*` 与文件传输记录 method/URL/状态码/耗时/请求与响应字节数/请求响应头（Authorization/Cookie 等自动脱敏）/内容预览/错误/调用栈，并实时展示 pending 请求；`scroll.files.*` 记录操作/根目录/路径/字节数/耗时/错误/调用栈；存储写入与卷轴日志同样进入时间线/卷轴日志面板；
  - 新增受控文件 API `scroll.files`（需 `files` 权限）：`read / write / append / delete / exists / stat / list / mkdir / readPackage / readInstance / download / upload`，所有路径沙盒限定在卷轴数据目录（禁止穿越），`readPackage` 只读卷轴包，`readInstance` 仅允许 `server.properties / usercache.json / 玩家统计 JSON`，`download / upload` 受 `allowedHosts` 限制并同时记录文件与网络遥测；
  - 新增静态风险扫描（不阻止加载）：检测直接使用 Node `fs / http / net / child_process / vm`、原生 `setTimeout / setInterval`、`eval / new Function`、全局 `fetch`、`process` 等绕过兼容层审计的用法，在调试台卷轴详情中以警告/危险级别展示，并展示 `permissions` 声明；
  - 调试台前端升级为可展开详情的 DevTools 风格：新增时间线/网络/定时器/文件/卷轴日志标签页，支持“仅选中卷轴”过滤，条目可展开查看完整 JSON 详情（请求/响应头与体、错误、调用栈、定时器创建栈等）；清空遥测会清空历史流与计数器但保留活跃定时器记录；
  - 新增 M14 内部逻辑可观测性测试（8 项），全套测试增至 **125** 项；文档与 `types/scroll-api.d.ts` 同步补充 `scroll.files`、`files` 权限与调试台遥测字段。

- **修复「隐藏卷轴指令输出」仍显示 RCON 指令反馈**：
  - 根因：`scrollEngine.sendCommand` 记录了 stdin 指令回显，但通过 Bridge RCON/扩展通道执行的指令未记入最近卷轴指令表；同时服务端 RCON 反馈行带 `[Rcon: ...]` 前缀，原有展示过滤规则无法匹配，导致开启隐藏后 `System chat: [Rcon: Gave ...]`、`[Rcon: Displayed dialog ...]`、`[Rcon: Teleported ...]` 等仍出现在面板终端/日志；
  - 修复：Bridge 运行时对所有执行/查询命令统一登记最近卷轴指令；展示过滤识别并整行过滤 `[Rcon: ...]` 反馈（面板 RCON 通道仅由卷轴兼容层使用），补充 Dialog/标题反馈规则；原始日志仍正常分发给卷轴事件解析，不影响玩法逻辑；
  - 新增 M8 过滤回归测试（stdin 回显、RCON 反馈、玩家聊天与死亡日志保留、关闭隐藏后恢复展示），全套测试增至 **127** 项。

- **修复阵亡坐标私信守护不显示坐标（death-coords 2.0.2）**：
  - 根因：玩家阵亡时面板本地在线玩家表可能滞后，`players.get()` 未按在线玩家查询采样器/RCON 坐标而返回 `pos: null`，卷轴因此只发送死因与 F3 提示；
  - 修复：`death-coords` 阵亡时先调用 `scroll.players.list()` 刷新在线表，未获取到坐标时 120ms 后重试一次，仍失败则写入警告日志；清单 `optional` 补充 `players.list`；`runtime.listPlayers()` 的 RCON 缓存分支同步在线玩家表；新增 M8 回归测试；
  - 同步重写卷轴开发文档（`docs/scrolls-guide` 中英文全 11 章）并审计补齐 63 个能力 ID、19 个事件、全部语义 API 与调试端点；README、官网首页与卷轴市场介绍更新为 Bridge API v1 / DevTools 调试台。

- **修复玩家成长中心任务不主动提示与移动距离恒为 0（player-growth 2.0.1 / 2.0.2）**：
  - 根因一：20 秒定时任务同步前没有刷新原版统计文件，挖掘/合成/拾取/交易/钓鱼/繁殖/睡觉/移动距离等任务只有在打开界面触发 `save-all` 后才读到新进度，导致完成提示和自动发奖延迟到打开界面时；
  - 根因二：每日移动距离基线取 `max(档案距离, 统计文件距离)`，但档案距离此前未随统计文件向上同步，导致基线高于档案距离，`距离 - 基线` 永远被钳为 0；
  - 修复：20 秒定时同步先调用带节流的 `flushStatsForQuests()` 刷盘统计文件再检查任务；`syncPlayerStats` 将统计文件中的距离同步回档案（取较大值）；`syncQuests` 距离进度改用档案与统计文件的较大值计算，并在旧基线异常偏高时自动修复；重新打包 `player-growth.zip` 与 `scrolls.json`；
  - 线上热更新验证：统计文件由定时任务刷新（mtime 更新），档案距离从 130330 同步至 139571，移动距离任务进度恢复；挑战任务完成自动发奖（绿宝石 52→56）并记录领取状态；
  - 进一步巡检修复（2.0.2）：盲盒确认/奖励 Dialog 描述中误用字面量 `\n` 导致换行失效；集市购买/收购/盲盒/每日委托在发奖失败时未退回已扣物品（现已退款并提示重试）；任务同步增加按玩家串行锁，避免定时器与打开界面并发导致重复判定/重复发奖；定时器回调返回 Promise 以启用引擎重叠保护，Dialog 动作码增加在途去重，防止慢查询下重复触发；任务宝箱查看/领取前补刷统计文件；`refreshOnlineAsync` 查询失败时保留在线集合；记分板目标/队伍初始化成功后才置 ready 标记以便失败重试。

## [3.0.0] - 2026-12-29

- **版本更新：由 `2.6.17` 提升至 `3.0.0`（大版本）**
  - 构建产物名同步更新为 `4YPanel-300-linux-x64` / `4YPanel-300-linux-arm64`。

- **卷轴兼容层（Scroll Bridge）上线（重大架构升级）**：
  - 新增 `bridge/` 兼容层目录并打包进发行版：官方 MSMP（Server Management Protocol，1.21.9+/26.x）→ RCON → 数据包采样器 → 扩展适配器（`4ypanel:*` 自定义命名空间、MSMP Enhanced / console:send 检测）→ 内部 Legacy 五层适配，自动降级；
  - 卷轴侧统一语义 API（`players / world / server / messages / events / capabilities / mc`），统一错误模型与版本能力矩阵；旧式直通接口（sendCommand/onLog/broadcast 等）不再对卷轴暴露；
  - 强制 manifest v2：`apiVersion: "1"` + `requires / optional` 能力声明，上传/市场/加载三入口校验并拒绝旧卷轴；
  - 自动注入/恢复本机 loopback 的 MSMP 与 RCON 配置（随机端口/密码，实例停止或关闭卷轴后恢复），管理端口不暴露公网；
  - 新增数据包采样器（按需部署 tick 函数采样位置/维度/血量/饱食度/经验/时间）、stats 文件读取、MSMP 管理接口（白名单/OP/封禁/IP 封禁/设置/gamerule）、记分板/队伍/对话框/物品计数等语义接口；
  - 卷轴引擎性能与稳定性优化：设置缓存、指令限流、stdin 守护、日志管线门控、定时器/休眠取消与重叠保护、异步防抖存储写、控制台日志批量刷出。

- **新增「卷轴调试台」页面与调试 API**：
  - 实时查看实例兼容层五层状态（MSMP / RCON / 数据包采样器 / 扩展通道 / 能力清单与支持层）；
  - 查看每个卷轴的运行状态、语义监听、定时器、注册命令、存储键数量、能力满足情况、API 调用统计与错误记录；
  - 提供语义事件注入与模拟玩家聊天输入，实时观察事件流 / API 调用流 / 指令执行通道（extension/rcon/stdin）/ 错误流 / 实例日志，用于开发调试与优化卷轴及兼容层。

- **新增「面板设置 → 远程调试」**：
  - 面板设置新增「远程调试」标签页：可启用/停用远程调试、查看与复制令牌、重新生成令牌，并提供远程 Base URL 与 curl 示例；
  - 远程调试令牌持久化于 `data/config.json`（不会通过 `/api/panel/config` 下发），请求需携带 `X-Remote-Debug-Token` 并使用 `timingSafeEqual` 校验；
  - 新增 `/api/remote-debug/info`、`/api/remote-debug/instances/:instanceId/{state,emit,chat,clear}`：支持跨网段直连查看兼容层五层状态、能力清单/卷轴状态、注入语义事件与模拟聊天、清理调试遥测，方便卷轴开发者远程实机调试。

- **全部 10 个商店卷轴迁移至 Bridge API v1（2.0.0）**：
  - `welcome-scroll`、`auto-announcer`、`auto-cleaner`、`auto-saver`、`safe-world`、`health-guardian`、`player-teleport`、`death-coords`、`fast-sleep`、`player-growth` 全部重写并重新上架；
  - `player-growth` 移除全部命令拼接/日志解析：实时击杀与 Dialog 触发改走记分板语义接口，坐标距离走玩家状态查询，集市交易走物品查询/移除接口，称号队伍走队伍接口，Dialog 走 `messages.dialog`；无对应能力时自动降级为聊天菜单/统计文件。

- **修复卷轴 Dialog 按钮点击失效 / 界面无法打开（RCON 断线重连与长度限制）**：
  - 根因一：RCON 连接在服务端 `reload` 或异常断开后没有自动重连，能力表随之丢失 `scoreboard.read`，`player-growth` 停止轮询 `pg_ui`，表现为点击按钮后旧窗口关闭但新页面不打开；`RconClient` 现支持指数退避自动重连（主动 `close()` 不重连），重连后能力与状态自动恢复，状态接口不再残留旧错误；
  - 根因二：实测 Minecraft 服务端 RCON 单包上限约 **1460 字节**（1400 字节命令可通过，1450 字节服务端直接关闭连接），而成长中心主菜单/任务页/集市等 `dialog show` 命令约 1.6–7.4 KB；此前按 4096/4000 字节判断导致长 Dialog 命令仍走 RCON，被服务端断开且不执行，表现为 `!growth` 打不开或点击按钮无法跳转；现超过 **1200 字节** 的命令统一改走实例 stdin 控制台通道，RCON 客户端本地拒绝超长命令，短命令与需要回包的查询继续走 RCON；
  - 根因三：命令写入 RCON 后连接断开会被误判失败并回退 stdin 重复执行，导致 Dialog 重复弹窗；现区分「已写入 socket」与「排队中未发送」——已写入的命令标记 `requestSent` 并按已送达处理不再重试，排队未发送的命令仍可安全回退；
  - 测试：`M8` 增至 16 项、`M12` 的 RCON mock 按真实 1460 字节上限模拟断连并断言不会发送超长包；全套 **117** 项测试通过；线上实机验证 `!growth` 打开、按钮跳转、RCON 全程保持连接及断线自动恢复均正常。

- **修复阵亡坐标卷轴权限缺失（death-coords / auto-saver 2.0.1）**：
  - 根因：`death-coords` 迁移后 `manifest.permissions` 仅声明 `command / events`，但玩家阵亡时会调用 `players.get`（`players.position`）查询坐标，兼容层权限门禁拒绝并报「卷轴未声明权限 "players"」，导致阵亡坐标私信流程中断；审计还发现 `auto-saver` 离线检测使用 `players.list()` 也漏声明 `players`；
  - 修复：两个卷轴 `permissions` 补充 `"players"` 并升级为 `2.0.1`，重新打包 `death-coords.zip` / `auto-saver.zip` 与 `scrolls.json`；
  - 新增静态权限审计测试：扫描全部商店卷轴源码使用的权限分组，校验每个卷轴的 `manifest.permissions` 必须覆盖；`M5` 增至 10 项；
  - 线上 `default` 实例 `death-coords` 已热更新并验证：模拟 `player.death` 无权限错误，`players.get / messages.send / messages.actionbar` 均正常执行。


## [2.6.17] - 2026-12-28

- **版本更新：由 `2.6.16` 提升至 `2.6.17`**
  - 包含卷轴系统设置新增「隐藏卷轴指令输出」、任务 / 成就 / 称号判定一致性修复、周 / 赛季击杀与任务宝箱进度修复等近期更新；
  - 构建产物名同步更新为 `4YPanel-2617-linux-x64` / `4YPanel-2617-linux-arm64`。

## [2.6.16] - 2026-12-27

- **卷轴系统设置新增「隐藏卷轴指令输出」**：
  - 卷轴管理页右上角「系统设置」新增「控制台显示 → 隐藏卷轴指令输出」开关（按实例保存到 `scrolls/settings.json` 的 `hideCommandOutput`，默认关闭）；
  - 开启后，面板控制台与 `panel.log` 不再显示 `> [卷轴] ...` 指令回显，同时过滤服务端返回的卷轴指令输出（如 `data get` / `scoreboard players get` / `clear` / `give` / `team` / `tag` 等产生的 `System chat: ...` 回显）；玩家聊天、进服/退服、死亡、 Advancement 等系统消息仍正常保留；
  - 过滤仅作用于控制台展示层，原始日志仍会继续分发给卷轴与插件事件处理器，不影响任务、击杀、位置、成就等数据解析；
  - 保存后立即生效，无需重启 MC 服务器；卷轴系统设置接口 `POST /api/scrolls/settings` 增加布尔字段 `hideCommandOutput` 校验。

- **巡检并修复任务 / 成就 / 称号判定的一批不一致问题（不升版本号）**：
  - 集市出售获得的绿宝石未计入累计 `emeralds_earned`：`handleShopSell` 直接 `give` 绿宝石但未累加，导致「小有积蓄 / 腰缠万贯 / 小富翁 / 大富翁」等绿宝石成就与称号进度缺失；现在出售成功时按 `CURRENCY_ITEM` 同步累加；
  - 成就 / 称号查看不刷新原版统计：`!achievements`、`!titles`、`!stats`、`!milestones`、`!top` 之前只读统计文件，未先 `/save-all`，合成/钓鱼/交易/拾取/累计统计等可能滞后；现已统一先 `flushStatsForQuests()` 再同步；
  - 称号解锁时机滞后：称号原本只靠 60 秒定时器检查，进服/完成任务/购买后不会立刻解锁；现已在进服 afterJoin 与 20 秒循环中紧接成就检查执行 `unlockTitles`；
  - 周 / 赛季基线修正：除击杀基线外，周/赛季重置或旧基线异常时使用「当前累计 − 今日击杀」作为击杀基线，并把今日击杀计入新周期；`mined` 进度与基线改用 `max(档案挖掘, 统计文件挖掘)`，避免统计文件短暂滞后导致被少算或跨日基线偏移；
  - 任务宝箱：打开 / 领取前同步每日与每周任务状态，避免刚完成周任务时宝箱进度仍显示旧值；
  - 其它：`showStats` / `showProfile`（查自己时）补做成就检查；`showTop` 补做统计刷新。

- **修复每日击杀已更新但周/赛季击杀不增长（不升版本号）**：
  - 根因：旧版击杀锚点把历史击杀重复计入（`totalBase + score`），导致共享档案 `week_base_kills` 被写成虚高的 694；修复锚点后实时总击杀回落到 687，但周基线仍停留在 694，`max(0, 687 - 694) = 0`，所以每日任务正常显示 3 杀、周击杀却一直是 0；同时 `liveMobKills` 只增不减，导致修正后的总击杀无法向下同步，档案 `kills` 一直停在旧值 701；
  - 修复：`refreshPlayerKills` 以锚点计算结果为准（允许向下修正）；`syncPlayerStats` 同步 `profile.kills` 时支持向下修正到权威值；`ensurePeriodBaselines` 发现 `week_base_kills` / `season_base_kills` 大于当前累计击杀时，按「当前累计 − 今日已完成击杀」重建基线，使今日击杀计入本周/本赛季；后续新击杀周/赛季会正常累加；
  - 本地 mock 复现（基线 694、档案 701、实时 687、今日 3 杀）：周击杀恢复为 3、赛季击杀 104，+1 击杀后周 4 / 赛季 105，档案击杀落盘 687。

- **扩展成就与称号系统（不升版本号）**：
  - 成就由 12 个扩展为 **63 个**，按「探索 / 财富 / 任务与签到 / 生活技能 / 集市活动 / 成就收集」六类分组展示：新增矿工/击杀/阵亡/移动/在线时长阶梯、绿宝石积累、连续与累计签到、任务完成数、工作台合成、拾取、村民交易、钓鱼、繁殖、睡觉，以及集市购买、每日委托、盲盒、任务宝箱、回归礼包和成就收集数量等成就；
  - 称号由 6 个扩展为 **24 个**：保留原有 6 个，新增工匠、钓客、商贾、牧场主、拾荒者、收藏家、签到王、任务家、集市通、悬赏人、开箱师、宝箱迷、探险家、传奇、矿王、猎人王、大富翁、故友；称号解锁支持 `achievements_count` 等派生字段；
  - 新增累计统计字段写入共享档案：`crafted_total`、`pickedup_total`、`traded_total`、`fish_total`、`bred_total`、`slept_total`（由原版统计文件同步）以及 `shop_buy_total_alltime`、`shop_sell_total_alltime`、`blindbox_total_alltime`、`bounty_total_alltime`、`chest_total_alltime`（由对应操作累加）；此前存在但未用于成就的 `signin_total`、`comebacks_total` 也纳入成就/称号判定；
  - 成就页面改为分类总览 + 分类详情，避免 63 条成就一次性渲染超长 Dialog（总览约 5.6 KB，单分类最大约 8.4 KB）；称号按钮动作码扩展为 `110 + index` 并保留旧码 `60..65` 兼容；新增成就分类动作码 `140..145`；
  - 成就/称号进度展示新增各字段格式化；称号解锁与进度显示统一走 `titleValue`（支持成就数量派生字段）；补充相应物品图标。

- **修复每日委托按钮提交提示「委托不存在」（不升版本号）**：
  - 根因：`!bounty` 的 Dialog 按钮动作码由 `100 + item.slot` 生成（slot 1/2/3 → 101/102/103），但 `handleUiTrigger` 用 `n - 99` 还原序号，得到 2/3/4，整体错位 1；点击按钮 1 实际提交委托 2，点击按钮 2 会查询 slot 3（不存在）直接报「委托不存在」；
  - 修正为 `if (n >= 101 && n <= 103) handleBountySubmit(name, n - 100)`，与按钮码一一对应；聊天命令 `!bounty submit <序号>` 不受影响；

- **卷轴支持 `main` 入口 + `player-growth` 拆分为多模块（不升版本号）**：
  - 平台侧：`scroll.json` 的 `main` 字段正式生效（缺省仍为 `index.js`），`loadScroll` / `GET|POST /api/scrolls/:id/code` / `GET /api/scrolls` / 上传校验统一走 `resolveScrollEntryRel()`，只接受卷轴目录内的 `.js/.cjs/.mjs`，路径穿越、绝对路径、`..` 段一律安全回退到 `index.js`；上传阶段若清单声明的入口不在包内会直接报错，避免装上就跑不起来；
  - 本地模拟器 `scripts/scroll-simulator.js` 同步支持 `main`，并改为清理**整个卷轴目录**的 `require` 缓存（此前只清 `index.js`，`lib/` 子模块改动不会热加载）；
  - `player-growth` 由 4000 行单文件拆为 `index.js`（装配）+ `lib/` 八个模块：`core`（工具/Dialog 基元/配置/档案/成就）、`stats`（在线/记分板/击杀/位置采样/每日基线）、`shop`（集市/盲盒/委托）、`quests`（日周赛季任务/签到/宝箱）、`rank`（排行榜/称号）、`views`（聊天视图）、`dialog-views`（Dialog 与动作码）、`main`（事件/定时/命令注册/生命周期）；
  - 装配方式为工厂函数 + 共享 `ctx`：模块按固定顺序 `require`，前序模块通过 `Object.assign(ctx, {...})` 导出，后序模块在文件顶部用 `ctx.X` 解构；`dirty` / `teamsReady` 这类可变标记改由 `markDirty()` / `resetTeamsReady()` setter 驱动，避免跨模块直接赋值失效；
  - 拆分后行为完全等价：`!stats` / `!quests` / `!shop` / `!titles` / `!top` / Dialog 全部本地验证通过，`player-growth.zip` 96.2 KB（含 `lib/` 八个文件），`docs/scrolls_shop/scrolls.json` 已重新生成。

- **修复每日任务进度错判（击杀凭空完成 / 合成被交易熔炼刷满）（不升版本号）**：
  - 击杀任务一进服即完成：根因有三处叠加——① `kill_anchors` 初始化把 `scoreBase` 写成 0，`total = totalBase + (score - 0)` 把这之前的历史分数全部重复计入（线上实时值 607+94=701，而统计文件仅 684）；② 每日基线 `quest_base_kills` 在进服瞬间用**滞后的统计文件**建立（677），而进度用 `max(统计文件, 实时锚点)`（701），差值 24 直接超过目标 15；③ 统计文件只在玩家退出或 `save-all` 时写盘，差值会随 flush 突然跳变；
  - 现在锚点改用 `kill_anchors_v2` 键，`scoreBase` 以**当前分数**初始化，不再重复累加历史；新增 `quest_base_kill_score` 记分板基线，击杀进度直接用记分板增量（`lastKillScore`），统计文件差值仅作回退；进服基线改为 `refreshPlayerKills` 成功读取实时值后再建立（`liveKillsKnown` 守卫），未就绪时保留旧值等待重算；
  - 新增 `QUEST_BASE_VERSION = 2`：当天基线口径不一致时就地重建（击杀取统计口径、合成取白名单口径）并作废旧口径误判出的 `quest_claimed`（已发奖励不回收，重建后进度归零不会重复发奖）；
  - 合成任务被村民交易/熔炼刷满：26.4 中 `FurnaceResultSlot`（熔炼/烟熏/高炉/营火）与 `MerchantResultSlot`（村民交易）的 `onTake` 都会调用 `ItemStack.onCraftedBy`，`minecraft:crafted` 因此混入大量交易/冶炼产物（线上 `emerald=738`、`wheat=1044`、`arrow=1152`）；新增构建期脚本 `scripts/sync_craft_items.py` 生成 `craft-items.json`（674 项工作台合成白名单 = `crafting_*` 产物 − 熔炼/切石产物 − 村民出售物品），运行时只累计白名单内物品；任务改名为「工作台合成」，配置标题同步说明「不含熔炼/交易产物」；
  - 附带修复面板把 `scoreboard objectives list` 输出误判成 `/list`：`There are 2 objective(s): [pg_ui], [pg_mob_kills]` 命中旧正则后**清空真实在线列表**并写入伪玩家 `pg_ui` / `pg_mob_kills`（表现为地图玩家位置、在线列表、在线时长统计异常）；正则改为必须包含 `players online` / `在线玩家`，卷轴侧再加一层目标名过滤，并在初始化时清理已生成的伪玩家档案；
  - 本地 mock 全链路验证：旧脏数据（基线 677、ramp 锚点 `scoreBase=0`、伪档案）启动后基线迁移为 684/2、未击杀时不再完成、真实 +15 击杀后正常发放 1 绿宝石、伪档案被清除；已重新打包上传并在远程 26.4.1 安装生效（`player-growth.zip` 85.1 KB，含 `craft-items.json`）。

- **修复集市购买报「无法确认背包物品数量」（不升版本号）**：
  - 根因：`/clear <玩家> <物品> 0` 在玩家该物品数量为 0 时，26.4 返回的是 `No items were found on player <名字>`（对应语言键 `clear.failed.single`），而不是 `Found 0 matching item(s)`；旧解析只识别 `Found N matching item(s)` 与 `Removed N item(s)`，该回包被整条丢弃，等待 2.5 秒超时后统一报「无法确认背包物品数量」。今日集市「买3 林地府邸地图」需要 1×指南针，玩家没有指南针，因此每次点购买都必然失败（日志中 `Found 11 matching item(s)` 与 `No items were found` 成对出现即为此情况）；
  - 解析补齐：新增 `No items were found on player <名字>` 分支（按 0 件结算），并统一剥离 `System chat:` 前缀、折叠空白、兼容 `[称号] 玩家名`；`Removed` 兼容 `from player` 省略写法；
  - 回收逻辑重写：等待队列改为自增 id + 玩家名 + 类型匹配（默认只回收同类型条目，`No items were found` 才回落到最早一条），避免并发或迟到回包把另一个查询错误结算；超时从 2.5s 调到 3s，`checkShopCosts` 超时后自动重试一次，最坏 6s 内必有明确结果；
  - 扣款加固：`consumeShopCosts` 记录已扣物品，后续材料不足时把已扣部分 `give` 退回，避免半途失败导致物品丢失；`No player was found` 也会立即结束等待；未识别的含 `item` 回包写入 `[集市] 未识别的 clear 回包: ...` 日志便于排查；
  - 线上真实服务端验证（只发只读 `clear ... 0`，拦截 dialog/give）：`buy 3`（基岩 0 个 → 命中 `No items were found`）→ `物品不足：基岩 需要 1，现有 0`（1289ms，无超时告警）；`buy 1`（999999 绿宝石 → 命中 `Found N`）→ `物品不足：绿宝石 需要 999999，现有 22`（1285ms）；均已重新打包上传并在远程 26.4.1 生效（`player-growth.zip` 77.8 KB，index.js 230227 字节）。

- **修复玩家成长中心集市 / 盲盒 Dialog 按钮点击一次后失效（不升版本号）**：
  - 根因一：`/trigger` 是一次性目标，点击后原版会自动禁用；旧逻辑每次点击都执行 `tag remove pg_ui_open` + 分数清零却没有重新 `scoreboard players enable`，因此同一窗口内第二次点击（如「买1」→「确认购买」）会被服务端静默忽略，表现为按钮点了没反应；
  - 根因二：盲盒动作码映射错位——集市按钮发 `91/92`（普通/超级盲盒），旧分支只判断 `90/91` 且换算成 `n-89`（得到 1/2，错位），`92` 完全没有分支，点击「超级盲盒」直接落入空分支并被移除标记，随后所有按钮失效；确认页发 `81/82`，旧分支判断 `80/81` 并按 `n===80?normal:super` 取值，确认后同样错位；
  - 现在每次收到动作码后立即清零分数并重新 `enable`，同时保留 `pg_ui_open` 标记与 120 秒活动窗口（无操作自动清理），同一 Dialog 内可连续点击任意多个按钮；
  - 动作码修正为 `90+slot` → 打开盲盒确认页、`80+slot` → 真正扣款开箱（slot 从 1 开始），并扩展为 `90~95` / `80~85` 范围；购买/出售确认保持 `41~45` / `51~53` 与 `21~25` / `31~33`；
  - 盲盒拆分为独立「每日盲盒」弹窗（动作码 19），集市主界面压缩为 4 买 + 1 收商品卡片 + 盲盒/限购/成长中心按钮，避免内容过高把按钮挤出可视区域；购买/出售按钮补齐显式配色（此前传 `null` 生成无颜色 label）；
  - 未识别的动作码统一回退到集市主界面；新增 `收到 Dialog 动作码 N（玩家）` 与 `未识别的 UI 动作码` 日志便于排查；
  - 本地 mock 全链路验证通过：`!shop` → 41（购买确认）→ 21（扣款并发货）→ 51（出售确认）→ 31（收购）→ 19（盲盒面板）→ 92（超级盲盒确认）→ 82（开箱发奖）→ 未知码兜底；已重新打包上传并在远程 26.4.1 安装生效（`player-growth.zip` 77.2 KB，index.js 228704 字节）。

- **玩家成长中心 v1.2.0 新增签到日历 / 任务宝箱 / 每日委托（不升版本号）**：
  - 签到日历：记录最近 31 天签到日期，`!calendar` / 成长中心「签到日历」展示最近 7 天标记、连续天数、累计天数与月度全勤进度；本月累计签到达到 `signinMonthTargetDays`（默认 20）额外奖励 `signinMonthBonusAmount`（默认 5）个绿宝石，每 7 天连续奖励另附面包 ×8。
  - 任务宝箱：完成每日任务达 `questDailyChestNeed`（默认 3）开启每日宝箱 +3 绿宝石，每周任务达 `questWeeklyChestNeed`（默认 3）开启每周宝箱 +5 绿宝石；`!chest` 查看进度、`!chest claim` 或 Dialog「开启宝箱」领取。
  - 每日委托（悬赏板）：每日全服同款 `bountySlots`（默认 2）个收购委托，从腐肉/骨头/蛛丝/火药/蛛眼/黏液球/小麦/皮革/羽毛/煤炭/铜锭/铁锭/末影珍珠/烈焰棒中按日期种子抽取；`!bounty` 查看、`!bounty submit <序号>` 或 Dialog 按钮提交，真实扣除背包物品后发放绿宝石，每日提交上限 `bountyDailyLimit`（默认 2）次，同一委托每日限交 1 次。
  - 成长中心 Dialog / 聊天总览新增「签到日历」「任务宝箱」「每日委托」卡片与入口；新增 11 项配置（configSchema 共 85 项）。
- **玩家成长中心 v1.2.0 集市新增每日盲盒（不升版本号）**：
  - 普通盲盒：32 个绿宝石，奖励池包含铁锭×64、金锭×32、红石×48、青金石×32、钻石×8、熟牛排×32、金苹果×8、面包×32、随机附魔书；
  - 超级盲盒：64 个绿宝石，奖励池包含钻石×24、下界合金碎片×8、远古残骸×4、高级随机附魔书、随机附魔钻石装备、金苹果×16、附魔金苹果×2、不死图腾×1、下界之星×1、钻石块×4、金块×16；
  - 每日限购默认 1 个（普通/超级二选一，可配置 `blindBoxDailyLimit`），需真实扣除绿宝石后发放，奖励通过 26.4 组件语法发放附魔书/附魔装备；
  - 集市 Dialog 新增两个盲盒卡片与购买按钮，点击后进入确认窗口；`!shop blindbox normal|super` 可直接购买；盲盒开启结果以 Dialog 卡片展示；另新增 `blindBoxEnabled` 配置。
- **玩家成长中心每日任务统计刷新优化**：
  - 打开 `!quests` / `!growth` 或执行 `!quests claim` 时先触发一次带节流的 `/save-all` 并等待服务器保存完成，让原版统计文件（合成/拾取/交易/钓鱼/繁殖/睡觉等）立即写入后再计算进度，避免等待 5 分钟自动保存。
- **玩家成长中心 v1.2.0 每日任务内容扩展（不升版本号）**：
  - 每日任务池从 4 类扩展为 **10 类**：挖掘方块、击杀生物、在线时长、移动距离、合成物品、拾取物品、村民交易、钓鱼、繁殖动物、安稳入睡；按日期确定性抽取默认 3 个（可通过 `dailyQuestCount` 配置 1~5 个）；
  - 新增 **每日挑战**：每天额外抽取 1 个高难度挑战任务（默认普通目标的 2 倍、奖励 2 绿宝石，可配置 `dailyChallengeEnabled` / `dailyChallengeMultiplier` / `dailyChallengeReward`），优先避开当天普通任务类型，不包含睡觉类；
  - 新增统计读取：`minecraft:crafted`、`minecraft:picked_up`、`traded_with_villager`、`fish_caught`、`animals_bred`、`sleep_in_bed`（每日基线 `quest_base_extra` 自动记录并跨日重置）；
  - 每日任务面板（聊天与 26.4 Dialog）新增 合成台/漏斗/绿宝石/钓竿/小麦/红床/下界之星 图标卡片与挑战进度；成长中心总览与任务总览同步显示动态任务总数与挑战完成状态；
  - 新增 14 项配置：`questCraftTarget/Reward`、`questPickupTarget/Reward`、`questTradeTarget/Reward`、`questFishTarget/Reward`、`questBreedTarget/Reward`、`dailyQuestCount`、`dailyChallengeEnabled`、`dailyChallengeMultiplier`、`dailyChallengeReward`（configSchema 共 72 项）。
- **称号前缀兼容性巡检**：
  - 复查所有日志解析点：聊天消息、死亡/成就广播、玩家加入/离开、`/list`、商店 `/clear` 查询/扣除、scoreboard 反馈、实体数据查询、在线玩家/挂机延迟统计；
  - 修复 `server.js` `player-pings` 丢失连接与旧版延迟日志解析，兼容 `[称号] 玩家名` 前缀；`/list` 与 `sanitizePlayerName` 已确认可剥离前缀并保留真实玩家名；
  - `death-coords` 与 `player-growth` 的 `has the following entity data` 采用子串匹配可兼容前缀；商店 `/clear` 与 `scoreboard` 反馈已支持 `[前缀] 玩家名`；`fast-sleep` 聊天/睡觉/成就逻辑通过 `onChat`/日志子串匹配可兼容称号前缀；`player-teleport`、`health-guardian`、`auto-saver`、`auto-announcer`、`welcome-scroll` 均依赖已修复的进出服/聊天事件，无需额外改动。
- **修复称号前缀导致死亡坐标卷轴与进出服事件失效**：
  - 根因：佩戴称号后日志中的玩家显示名带前缀，例如 `[猎手] Henvei was speared by Zombie`、`[猎手] Henvei joined/left the game`；ScrollEngine 死亡/成就正则与 server.js 进出服正则都以玩家名开头匹配，前缀导致事件不触发，death-coords 无法响应阵亡；
  - 修复 `scroll-engine.js` 死亡/成就/中文死亡消息解析：匹配前剥离显示名前的 `[前缀] `；修复 `server.js` 玩家加入/离开日志解析同样支持 `[前缀] 玩家名`，恢复 onPlayerJoin / onPlayerQuit 事件（签到、回归礼包、称号重载等）；
  - 已重新构建并上传 `4YPanel-2616-linux-x64`，重启面板后生效。
- **新增可选深色界面背景资源包 & 资源包下载路由**：
  - 生成兼容 26.4 的资源包 `docs/resourcepacks/4YPanel-Dark-UI.zip`（pack format 104）：覆盖 `inworld_menu_background.png` / `menu_background.png` 为深色半透明纹理（黑色 alpha 64→深蓝黑 alpha 180），显著提高 Dialog/游戏内菜单文字可读性；
  - 面板新增公开下载路由 `GET /api/resourcepack/<文件名>`（从 `data/resourcepack/` 读取，无需登录），供 Minecraft 客户端拉取资源包；
  - 远程 `default` 实例 `server.properties` 已配置 `resource-pack`、`resource-pack-sha1`、`resource-pack-prompt`（`require-resource-pack=false` 为可选加载）；需重启面板（启用下载路由与称号前缀修复）并重启对应 MC 实例（重新读取 server.properties）后，玩家进服会提示加载资源包。
- **修复称号前缀导致聊天命令失效 & 兼容带前缀日志**：
  - 根因：队伍称号前缀会写入聊天日志 `<[猎手] Henvei> !help`，旧版 ScrollEngine 聊天正则只匹配 `<Henvei>`；修复 `scroll-engine.js` 支持尖括号内任意 `[前缀]` 组合，并重新构建上传 `4YPanel-2616-linux-x64`（旧二进制备份 `.bak`），重启面板后生效；
  - 在面板未重启前，`player-growth` 会自动检测运行中引擎的 `scroll-engine.js` 是否已支持前缀聊天；不支持时暂时停用称号队伍前缀并在玩家进服/卷轴加载时执行 `team leave`，避免重进服务器后再次导致 `!` 命令失效；面板重启更新后会自动恢复称号前缀功能；
  - 同时让卷轴内 `/clear` 查询/扣除与 scoreboard 反馈解析兼容 `[称号] 玩家名` 输出，避免佩戴称号后商店交易或击杀查询失效。
- **玩家成长中心 Dialog UI 交互与显示优化（不升版本号）**：
  - 商店重做为 **物品卡片列表 + 购买/出售确认弹窗**：使用原版 `minecraft:item` body 展示商品图标（附魔书/装备带附魔组件与悬浮提示）、名称、支付、限购/限卖剩余、附魔效果说明；点击商品按钮先进入 `minecraft:confirmation` 确认界面（Yes 确认购买/出售，No 返回集市），确认后才执行扣款与发放，避免误触；交易后自动刷新集市列表；
  - **成长中心主菜单重做**：使用 emerald / clock / book / chest 物品卡片展示累计绿宝石、签到、在线/移动/挖掘/击杀、任务进度、集市摘要；按钮按功能分色；保留所有快捷入口；
  - **任务面板重做**：任务列表使用 时钟/镐/剑/指南针 图标 + 进度条 + 奖励/状态卡片；全部概览使用书本卡片；补齐按钮分色与领取后自动刷新任务页；
  - **其它页面统一图形化**：`!stats`、`!milestones`、`!achievements`、`!titles`、`!top`、`!shop limit` 全部增加对应 Dialog 视图（图标卡片、进度条、称号佩戴/卸下按钮、榜单类别切换按钮、里程碑进度条等）；
  - 新增触发动作码：购买/出售确认（41~45 / 51~53）、确认购买/出售（21~25 / 31~33）、称号佩戴（60~65）/卸下（66）、排行榜类别（70~76）、里程碑（14）等；所有 Dialog 内联 SNBT 已在远程 26.4.1 服务端解析验证通过。
- **修复玩家成长中心 Dialog 按钮点击无反应 + 击杀实时统计修正**：
  - 根因：Dialog 内 `suggest_command` 在非聊天界面（DialogScreen）调用 `Screen.insertText()`，原版实现为空操作，因此按钮点击无任何反应；
  - 改为 **记分板 trigger 桥接**：Dialog 按钮使用 `run_command` 执行 `/trigger pg_ui set <动作码>`，卷轴每 500ms 轮询 `execute as @a[tag=pg_ui_open,scores={pg_ui=1..}] run scoreboard players get @s pg_ui`，读取动作码后直接调用对应卷轴逻辑（打开成长/集市/任务页、购买/出售、签到、排行、成就、称号、档案等）；显示 Dialog 时自动重置并 `scoreboard players enable`，点击后重置分数并重新启用，5 分钟无操作自动清理关闭标记；
  - 所有购买/出售仍走既有校验与 `/clear` 扣款逻辑，不绕过限购与物品检查；
  - 击杀实时统计修正：记分板 `minecraft.custom:minecraft.mob_kills` 分数是**目标创建后的击杀增量**而不是累计总数；改为在卷轴本地保存 `kill_anchors`（基线击杀 + 基线分数），实时击杀 = 统计文件基线 + 记分板增量，文件追上后自动重新对齐，避免重复计数或漏计；
  - 该修正同时恢复因原版统计文件延迟未同步的历史击杀进度（如 Henvei 文件 590 + 记分板增量 18 → 实时 608）。
- **修复玩家成长中心击杀统计延迟导致每日击杀任务不识别**：
  - 根因：每日/每周/赛季任务的击杀进度读取 `world/players/stats/*.json`，原版只在自动保存/下线时写盘，玩家击杀后最长要等数分钟进度才更新；
  - 新增实时击杀统计：卷轴启动/开服时创建只读记分板目标 `pg_mob_kills`（criterion `minecraft.custom:minecraft.mob_kills`），通过 `scoreboard players get <玩家> pg_mob_kills` 读取原版实时击杀总数；击杀后下一次 20 秒同步或执行 `!quests`/`!growth`/`!stats` 等命令时可立即识别，不再等待统计文件落盘；
  - 记分板暂未生成分数时自动回退读取统计文件；实时值与文件值取较大值，兼容旧存档与中途安装；每周/赛季任务、里程碑、成就同步使用同一实时击杀数据；
  - 卷轴仍为 v1.2.0，面板版本仍为 2.6.16。
- **玩家成长中心 v1.2.0 新增 26.4 原生 Dialog 图形界面原型（不升版本号）**：
  - 自动检测服务端版本（MC 1.21.6+ / 26.x），通过控制台执行 `/dialog show <玩家> <内联 SNBT Dialog>` 弹出原生图形界面；旧版本自动回退现有聊天文字交互；
  - **`!growth` / `!成长`**：弹出成长中心主菜单 Dialog，展示在线/移动/挖掘/击杀、签到、任务进度、称号、成就、在线奖励、集市摘要，并提供每日/每周/赛季任务、签到、集市、排行、成就、称号、冒险档案快捷按钮；
  - **`!shop` / `!集市`**：弹出今日村民集市 Dialog，每个购买/收购商品一个按钮，悬停显示附魔名称/等级/效果、支付材料、今日限购/限卖剩余次数；按钮通过 `suggest_command` 将 `!shop buy/sell <序号>` 填入聊天栏，按 Enter 执行；交易完成后自动刷新集市 Dialog 并在顶部显示结果提示；
  - **`!quests [daily|weekly|season|all]`**：弹出任务面板 Dialog，展示各任务进度条、奖励、领取状态，提供任务页签、领取奖励、成长中心快捷按钮；
  - 按钮点击生成的是命令建议（`suggest_command`），不直接绕过权限或绕过现有 `/clear` 校验逻辑；所有提示仍私聊；已在远程 26.4.1 服务端验证内联 SNBT Dialog 命令解析通过。
- **玩家成长中心 v1.2.0 逻辑巡检与交互优化（不升版本号）**：
  - **任务领取逻辑修复**：`questAutoClaim=false` 时每日/每周/赛季任务原先无法领取；新增 `!quests claim [daily|weekly|season|all]` 手动领取，并让每周/赛季任务也遵守自动领取配置；修复手动领取时奖励数量显示 `undefined`、领取后新成就未提示的问题；
  - **奖励发放可靠性**：签到、每日/每周/赛季任务、在线奖励、回归礼包改为先确认 `/give` 成功再写入领取/签到状态；失败时不再误记为已领取，可安全重试；在线奖励跨日时正确清零当日计数；
  - **每日任务基线修复**：首次进入时使用原版统计的历史移动距离作为 `quest_base_distance` 基线，避免把历史距离算入今日移动任务；统计文件缺失时使用本地档案兜底；
  - **周期任务隔离**：查看周常/赛季任务时只自动领取对应周期奖励，不会静默领取另一周期奖励；`!quests all` 与 `!quests claim` 统一按范围处理；
  - **集市交易加固**：`/clear` 扣款增加 `Removed N item(s) from player ...` 二次确认，避免假成功/连点扣款异常；补充玩家档案不可用时保护；`!shop info` 无参数时给出用法提示；商品悬停显示附魔效果与支付/限购信息；
  - **交互与显示优化**：墙面式分隔标题、任务/成就/里程碑/限购进度条、排行榜高亮自己并始终显示个人排名、称号与成就显示当前进度；`!growth` 增加今日集市摘要与 6 个快捷按钮，`!quests` / `!shop` / `!profile` 等页面增加可点击快捷按钮（`suggest_command` 填入命令，兼容旧引擎回退纯文本）；商店商品行鼠标悬停显示附魔效果与操作提示，点击可填入购买/出售命令或查看详情；所有回复仍仅私聊。
- **整合卷轴「玩家成长中心」升级至 v1.2.0（新增每日村民集市）**：
  - 从 Minecraft 26.4.1 解包数据 `data/minecraft/villager_trade`（含 `tags/enchantment` 与物品标签）生成静态商品目录 `shop-catalog.json`：共 291 条常规村民交易（14 个职业，排除流浪商人），包含 210 条购买与 81 条收购，并附完整中文物品名、附魔名与附魔效果说明；新增目录生成脚本 `scripts/sync_villager_shop.py`；
  - **每日全服同款 5 件商品**：默认 4 件购买 + 1 件收购，按日期种子确定性刷新，全服玩家看到完全相同的商品；等级刷新权重默认 `38,26,18,12,6`（1~5 级递减，按等级两段抽样），同职业每日最多 2 件、同输出物品不重复；
  - **附魔书/附魔装备展示与发放**：随机附魔书（图书管理员 `enchant_randomly`）与附魔装备（`enchant_with_levels`）在每日刷新时按附魔权重、可穿戴物品标签与等级上限固化为当天快照；`!shop` / `!shop info buy|sell <序号>` 展示附魔名称、等级与中文效果说明；购买时按 26.4 物品组件语法发放 `stored_enchantments`（附魔书）或 `enchantments`（装备），随机附魔书还需额外 1 本书并按附魔等级定价；
  - **真实背包扣款与交易校验**：通过 `/clear <玩家> <物品> 0` 回包 `Found X matching item(s) on player ...` 核对背包数量，足够时 `/clear ... <数量>` 扣款再 `/give` 发放；支持多物品组合支付（如附魔书 + 绿宝石/书）；每个玩家交易串行队列防连点；
  - **双向限购**：每人每日购买总上限 5 次（普通商品单品限购 2 次，4/5 级或高价商品 1 次）；每人每日出售总上限 2 次，单品限卖 1 次，每日出售获得绿宝石上限 6 个；每日 0 点自动重置；
  - **命令与私聊**：新增 `!shop`（别名 `!商店` / `!集市` / `!村民商店`）查看今日集市、`!shop buy <序号>` 购买、`!shop sell <序号>` 出售、`!shop info [buy|sell] <序号>` 查看详情与附魔效果、`!shop limit` 查看限购说明；所有回复仅私聊，`!help` 自动收录；新增 8 项配置（启用开关、购买/收购位数量、每日购买/出售次数、出售绿宝石上限、单品限卖次数、等级权重）；
  - 已重新打包 `docs/scrolls_shop/player-growth.zip`（50.6 KB，v1.2.0）并更新商店索引 `scrolls.json`（含 SHA-256、58 项 configSchema）；面板版本保持 `2.6.16` 不变；部署后需重启面板至 2.6.16 以启用共享档案/共享存储/统一命令路由。
- **整合卷轴「玩家成长中心」升级至 v1.1.0（单卷轴继续扩展）**：
  - **每周/赛季任务**：周任务（在线 3h / 挖掘 400 / 击杀 80 / 移动 5km，共 5 绿宝石）与赛季任务（在线 10h / 挖掘 1500 / 击杀 300 / 移动 20km，共 8 绿宝石），自动发放并私聊提示；每周一/每月 1 日重置；
  - **任务池轮换**：每日从挖掘/击杀/在线/移动 4 类任务中按日期固定轮换 3 个，每日总量仍为 3 个绿宝石；
  - **更多成就徽章**：新增 12 个成就（初次挖掘/击杀/阵亡、第一桶金、千里之行、坚持签到、任务达人、勤劳矿工、怪物克星、资深冒险家、小有积蓄、月度全勤），`!achievements` / `!成就` 私聊查看；
  - **在线奖励与回归礼包**：每在线 60 分钟发放 1 个绿宝石（每日最多 2 次，可配置）；离线满 7 天回归发放 2 个绿宝石 + 4 个面包（可配置）；
  - **玩家档案与总览**：`!growth` / `!成长` 查看成长总览；`!profile [玩家]` 查看公开档案（可配置关闭他人查询）；全部私聊；
  - **排行榜扩展**：`!top season` 新增赛季活跃榜，并支持 `season_mined` / `season_kills` / `season_distance` / `season_playtime` 赛季分项榜；所有命令响应仍仅私聊；
  - 累计旧数据继续自动迁移；奖励保持少量实物绿宝石，避免通胀。
- **整合卷轴「玩家成长中心」 v1.0.0（初始整合版本，奖励直接发放实物绿宝石，无积分机制）**：
  - 将原里程碑统计、每日签到、每日任务、排行榜、称号徽章整合为单一卷轴，统一由共享玩家档案与本地数据目录持久化；
  - **累计数据与里程碑**：在线时长、移动距离、挖掘、击杀、阵亡实时/统计同步，达到里程碑全服通知（可配标题/音效）；支持从旧 `player-milestones` 数据目录自动迁移累计档案；
  - **每日签到**：每日首次进服自动或 `!signin` / `!签到`，直接 `/give` 发放绿宝石（默认 1 个/天，连续每 7 天额外 +2 个，可配置）；
  - **每日任务**：挖掘 60 方块 / 击杀 15 生物 / 在线 30 分钟，各发放 1 个绿宝石（默认共 3 个/天，可配置），自动发放并私聊；
  - **排行榜**：`!top [emeralds|playtime|distance|mined|kills|deaths]` / `!排行`，`!emeralds` / `!绿宝石` 查询累计获得；全部私聊；
  - **称号徽章**：冒险家/矿工/旅行家/猎手/老兵/小富翁，基于在线/挖掘/移动/击杀/累计绿宝石解锁，纯外观，队伍前缀显示；所有命令交互与奖励提示均为私聊；
  - 商店移除原拆分卷轴 `daily-signin` / `daily-quests` / `player-leaderboard` / `player-titles` / `player-milestones`，统一使用 `player-growth.zip`；商店索引重建为 10 个卷轴。
- **卷轴平台扩展（统一命令、独立数据目录、共享档案、服务总线与开发者工具）**：
  - **每个卷轴独立数据文件夹**：`instances/<实例>/scrolls/.data/<scrollId>/`，通过 `scroll.dataDir`、`scroll.getDataDir()`、`scroll.dataPath(rel)` 访问；`scroll.storage` 迁移到该目录 `storage.json`（自动迁移旧 `.storage/<id>.json`），更新/重装卷轴不会丢失数据；
  - **统一聊天命令路由**：`scroll.registerCommand({ command, usage, aliases, description, handler, cooldown, adminOnly, hidden })` 支持参数解析、别名、按玩家冷却、OP 权限校验与隐藏命令；统一路由命中后自动跳过旧 `onChat`，未注册 handler 的旧卷轴仍兼容回退；
  - **共享玩家档案与排行榜**：`scroll.playerData.get/set/add/increment/remove/all/leaderboard`，实例级跨卷轴共享、优先按 UUID 保存（通过 `usercache.json` 解析），以及 `scroll.sharedStorage` 跨卷轴 KV；
  - **服务总线与自定义事件**：`scroll.registerService/getService/hasService/listServices`（卸载/热重载自动清理），`scroll.onEvent/emitEvent` 跨卷轴事件总线；
  - **更多内置工具**：`scroll.onAdvancement`、`scroll.getMcVersion()`、`isModernVersion()`、`adaptCommand()`、5 段 Cron `scroll.scheduleCron()`、带域名白名单的 `scroll.http`、`sendRichMessage/sendButton/sendPagedMessages`；
  - **权限声明与安全检查**：卷轴清单支持 `permissions`（声明后按能力门禁 API，未声明保持旧卷轴全量兼容）、`dependencies`（缺失依赖提示）、`allowedHosts`（HTTP 白名单）；上传/安装接口增加风险代码静态扫描（fs/child_process/net/eval 等）与 SHA-256 校验，卷轴商店索引 `scrolls.json` 增加 `sha256`、`permissions`、`dependencies` 字段并在远程安装时校验哈希；
  - **配置校验与运行状态**：保存卷轴配置时按 `configSchema` 校验类型/范围/可选项并返回明确错误；卷轴列表返回注册命令、最近错误、定时器/监听器数量与依赖警告，面板卷轴卡片展示已注册命令与最近错误；
  - **开发者工具**：新增 `types/scroll-api.d.ts` 类型声明、`scripts/create-scroll.js` 脚手架（`npm run create:scroll -- <id>`）、`scripts/scroll-simulator.js` 本地事件模拟器（`npm run sim:scroll -- <dir> --chat "Alice:!help"`），并在卷轴开发指南补充扩展 API 文档；
  - 更新 `player-teleport`、`player-milestones` 使用新命令 handler / 权限声明，商店索引重新生成（14 个卷轴，含各包 SHA-256）。
- **卷轴系统新增统一 `!help` 命令与命令注册 API**：
  - 新增 `scroll.registerCommand(command, description, options)` / `scroll.registerCommands([...])`，卷轴可声明自己提供的聊天指令、用法、别名与说明；
  - `scroll-engine.js` 统一拦截聊天栏的 `!help` / `!帮助`，自动汇总当前实例所有已启用卷轴注册的命令、别名与说明文字并私聊返回给玩家，同时列出 `!help` 自身；
  - 卷轴热重载/禁用/卸载后，已注册命令自动跟随清理；
  - 为官方卷轴补充命令声明：`player-milestones`（!stats / !milestones）、`health-guardian`（!health）、`safe-world`（!safe）、`fast-sleep`（!sleep / !nosleep）、`auto-saver`（!save）、`auto-announcer`（!rules），并更新对应商店包版本。
  - 修复卷轴上下文缺少 `scroll.getOnlinePlayers()` 的问题，卷轴可通过该接口读取当前实例在线玩家列表。
- **新增官方卷轴「玩家互助传送」（`player-teleport` v1.0.0）**：
  - 玩家输入 `!tp <玩家>`（别名 `!tpa` / `!传送`）向在线玩家发送传送请求；对方收到私聊与提示音；
  - 目标输入 `!apply`（别名 `!同意` / `!tpaccept`，可加 `!apply <请求者>` 指定）同意后，请求者直接传送到目标身边；
  - 支持 `!deny`（别名 `!拒绝` / `!tpdeny`）拒绝请求，请求默认 60 秒过期，支持发送冷却、每位玩家最大待处理请求数配置；
  - 玩家离线自动清理相关请求并通知对方，避免无效请求残留；
  - 已打包至 `docs/scrolls_shop/player-teleport.zip` 并更新卷轴商店索引（10 个官方卷轴）。
- **版本更新**：由 `2.6.15` 提升至 `2.6.16`。

## [2.6.15] - 2026-12-27

- **新增官方卷轴「玩家冒险里程碑」（`player-milestones` v1.0.0）**：
  - 持久化记录每位玩家的累计在线时长、移动距离、挖掘方块数、击杀生物数、阵亡次数与会话次数；
  - 在线时长实时累计并定期落盘；移动距离每 5 秒通过 `data get entity <player> Pos / Dimension` 采样累计（自动忽略维度切换与超远传送跳变）；
  - 挖掘/击杀/阵亡数据兼容原版统计文件：支持 26.x `world/players/stats/<uuid>.json` 与旧版 `world/stats/<uuid>.json`，首次读取作为历史基线静默同步，不会补发刷屏；
  - 默认里程碑：在线时长 1/3/5/10/20/50/100/200/500 小时，移动距离 1/3/5/10/25/50/100/250/500/1000 公里，挖掘 100/500/2千/5千/1万/2.5万/5万/10万 方块，击杀 50/200/500/1千/5千/1万 生物，阵亡 10/25/50/100/250 次；全部可在卷轴配置中自定义；
  - 达成里程碑时全服广播、可选的屏幕标题庆祝与升级音效；
  - 支持聊天指令 `!stats` / `!mydata` 查看个人冒险档案，`!milestones` / `!里程碑` 查看下一目标；
  - 已打包至 `docs/scrolls_shop/player-milestones.zip` 并更新卷轴商店索引 `scrolls.json`。
- **版本更新**：由 `2.6.14` 提升至 `2.6.15`。

## [2.6.14] - 2026-12-26

- **修复 26.x 阵亡坐标卷轴不显示死亡坐标的问题**：
  - 根因：26.x 控制台常把 `/data get entity` 的 `Pos` 与 `Dimension` 两条回包合并在同一个 stdout 数据块里；旧版 `scroll.onLog` 直接收到整个多行数据块，而阵亡坐标卷轴的正则只取最后一行（Dimension），导致 `Pos` 永远解析不到，只能退回「按 F3 确认」提示；
  - `scroll-engine.js` 的 `onLog` 改为**按行分发**，一个 stdout 数据块包含多行时逐行触发，第三方卷轴按单行正则解析不再漏行；
  - 重写阵亡坐标卷轴（v1.0.2）：逐行收集 `Pos` / `Dimension` 回包，支持 26.x 的 `System chat:` 前缀、带引号维度输出、`Pos` 与 `Dimension` 在同一数据块/分行/乱序到达；即使维度查询失败，超时后也会用已拿到的坐标发送；等待窗口由 900ms 提高到 1500ms；
  - 已重新打包 `docs/scrolls_shop/death-coords.zip`（v1.0.2）并更新卷轴商店索引。
- **其他新版兼容性补强（巡检结果）**：
  - `plugin-loader.js` 的插件 `api.onLog` 同样改为按行分发，避免第三方插件收到 26.x 合并多行 stdout 数据块时与阵亡坐标卷轴一样漏行；
  - 死亡消息识别补充 26.4 新版 `didn't want to live ...`（出界自杀）等变体；
  - `server.properties` 的 `region-file-compression` 下拉选项补入 `none`（26.x 支持 deflate/lz4/none），同步更新中文/英文说明；
  - 已用真实 26.4 服务端验证：`time query minecraft:day` / `time query time`、`time set day` / `time set 1000` / `time add`、`list`、`gamerule` snake_case 映射、`tellraw`/`title` SNBT 转换、`save-all flush`、`execute`/`data get` 输出归一化、26.x `world/players/data` 玩家背包解析、`fast-sleep` 数据包（pack.mcmeta 与 advancement/function 目录）均工作正常。
- **版本更新**：由 `2.6.13` 提升至 `2.6.14`。

## [2.6.13] - 2026-12-26

- **修复 Chrome 上传真实 `.jar` 文件时立即 `net::ERR_CONNECTION_RESET`（服务端 0~2ms `Request aborted`）**：
  - 实测定位：无痕/纯净 Chrome 也对「真实 ZIP/JAR 内容 + multipart 文件名 `.jar`」的 `/api/files/upload` 请求在发送请求体时主动中断（服务端刚一进入 multer 就收到 aborted，长度约 0.6MB 的 4YMusic jar 必然复现）；而同一 JAR 改为 `.bin` 文件名、或改名上传同一 `.jar` 内容均正常；
  - 文件管理、模组管理上传商品统一改为使用中性 multipart 文件名 `upload.bin`，真实文件名仍通过 `fileNames` 字段提交，由服务端按真实路径保存，规避 Chrome 对 `.jar` 上传的拦截；
  - 插件上传同步改为中性 multipart 文件名并附带 `fileName` 字段，避免同类浏览器上传拦截；
  - 同时保留 2.6.12 的长上传超时关闭（`requestTimeout=0`）、5MB 分片上传阈值、文件管理逐个上传等改动。
- **版本更新**：由 `2.6.12` 提升至 `2.6.13`。

## [2.6.12] - 2026-12-26

- **修复大文件/慢速上传中途出现 `net::ERR_CONNECTION_RESET`（浏览器上传被重置）**：
  - Node HTTP 服务默认 `requestTimeout = 300000`（5 分钟）会强制断开持续超过 5 分钟的整请求上传；现关闭 `requestTimeout`/`timeout`，仅保留 60 秒 `headersTimeout` 防护；
  - 前端分片阈值从 100MB 下调为 5MB、分片大小 5MB：5MB 以上文件自动走短连接分片上传，避免单个长连接大 POST 被网络、代理或浏览器中断，同时保留断点续传/取消/进度能力；
  - 文件管理批量上传改为**逐个文件上传**，不再把整个文件夹/多选小文件打包进一个超大 multipart 请求；每个文件独立进度，失败不拖累已上传文件；
  - 统一错误中间件日志补充 `content-length`、请求耗时与 UA，便于后续定位上传中断；
  - 版本号由 `2.6.11` 提升至 `2.6.12`。
- **此前 2.6.11**：文件型会话持久化（`session-store.js`）、401 排空逻辑、上传错误提示与外观 404 清理等。

## [2.6.11] - 2026-12-26

- **修复面板重启/更新后旧页面会话失效，导致上传出现 `ERR_CONNECTION_RESET`**：
  - 根因：登录会话默认保存在 `express-session` 内存 `MemoryStore` 中，面板每次重启/更新都会清空所有会话；已打开的旧标签页仍使用旧 cookie，上传请求在后端被判定未授权，连接在请求体传输过程中被关闭，浏览器只看到 `net::ERR_CONNECTION_RESET`（经代理时可能表现为 502）；
  - 新增 `session-store.js` 文件型会话存储：会话持久化到 `data/sessions/`（原子写入、过期自动清理、退出登录正常销毁），面板重启/更新后已登录浏览器无需重新登录，旧标签页刷新后也可继续使用；
  - 鉴权失败的请求体排空等待上限从 10 秒调整为与 Node `requestTimeout` 对齐的 300 秒，避免慢速大文件上传在传输中途提前回 401 触发连接重置；
  - `build.js` 打包清单加入 `session-store.js`。
  - 注意：升级到本版本后的第一次重启仍会丢失此前内存中的旧会话，刷新页面重新登录一次即可；之后面板重启/更新将保持登录状态。
- **版本更新**：面板版本由 `2.6.10` 提升至 `2.6.11`，同步更新 `package.json`、`package-lock.json`、`public/index.html`、`docs/index.html`、`docs/sw.js`、`avatar-resolver.js` 与 `server.js` 回退版本号。

## [2.6.10] - 2026-12-25

- **修复重启面板/会话失效后上传返回 502 与错误提示丢失**：
  - 面板重启后内存会话会失效，旧页面继续上传大文件时后端在未读取请求体的情况下提前返回 401，Node/反向代理关闭连接导致浏览器看到 502，且 `ModsManager.js` 的 catch 块误引用未定义变量 `e` 抛出 `ReferenceError`，掩盖了真实错误；
  - 服务端 `requireAuth` / `requirePermission` / `requireAdmin` / 插件鉴权中间件鉴权失败时先排空请求体（最长等待 10 秒）再返回 JSON 401/403，避免连接被重置为 502；
  - 前端 Axios 统一处理非登录接口的 401 响应：清除登录状态并回到登录页、提示「登录状态已失效，请重新登录」，避免停留在旧页面继续操作；
  - 修复 `ModsManager.js` catch 块 `e` 未定义的 `ReferenceError`，并统一文件管理/模组上传的错误提示，对 502/504 明确提示检查登录状态或反向代理上传限制；
  - 确认同文件名上传会覆盖已有模组/文件（服务端 `fs.move(..., { overwrite: true })` 已实测生效，并同步刷新列表）。
- **消除外观图片探测产生的 404 噪音**：`/api/appearance/config` 返回 `hasLogo` / `hasBackground` 状态，启动流程与面板设置改为依据该状态加载图片，不再对不存在的 `/api/appearance/logo`、`/api/appearance/background` 发起请求。

- **修复初始化向导渲染崩溃**：`SetupWizard.js` 的 `formatSizeText` 在 `setup()` 中误用模板全局 `$t` 导致 `ReferenceError: $t is not defined`，改为使用组件内 `createI18n(store)` 生成的 `t()` 函数。

- **修复资源下载依赖安装卡死与上传 502/失败问题**：
  - 资源下载插件 `/download` 改为可中止的流式下载：增加 15 秒连接超时、20 秒无数据空闲超时、客户端断开取消、流错误处理与临时文件 `.part` 清理，成功后原子替换目标文件，避免 Modrinth CDN 卡住导致后端请求永不返回；
  - 依赖安装弹窗不再锁死：安装过程中支持取消/关闭弹窗，取消会中止当前下载请求并解除界面禁用状态；单版本下载与依赖解析请求增加前端超时；上传/安装失败提示显示具体错误信息；
  - 面板上传临时目录从系统 `/tmp/mc-uploads` 改到 `data/tmp_uploads`（与实例同盘，避免 `/tmp` 空间不足/跨盘移动/权限导致上传失败）；
  - 上传路由将 multer 解析提前到 `withInstance` 之前，正确读取 FormData 中的 `instanceId/path/fileNames`，避免多实例上传定位错误或未读取请求体即返回错误（经反向代理时可能表现为 502）；
  - 新增统一 API 错误处理中间件：对 Multer 超限/非法 multipart/请求体过大等返回 JSON 状态码错误，而不是默认 HTML 或连接重置。

- **版本更新**：
  - 面板版本由 `2.6.9` 提升至 `2.6.10`，同步更新 `package.json`、`package-lock.json`、`public/index.html`、`docs/index.html`、`docs/sw.js`、`avatar-resolver.js` 与 `server.js` 回退版本号。

## [2.6.9] - 2026-12-23

- **实例控制台支持命令历史（类似 Linux 终端）**：
  - 在实例详情页底部控制台命令输入框支持 `↑` / `↓` 翻阅历史命令（同时兼容 `Ctrl+P` / `Ctrl+N`），到达末尾可回到当前输入草稿；
  - 命令历史按实例独立保存到浏览器 `localStorage`（每实例最多保留 200 条，连续重复命令自动去重），刷新页面或重启面板后仍可继续翻阅；
  - 通过输入框发送的命令、快捷指令和参数化指令助手执行的命令均会记录到历史。

- **其余插件 26.x / 新版兼容性巡检与补强**：
  - `plugin-loader.js` 在分发日志给插件 `onLog` 处理器前统一移除行尾换行符，避免其他插件未来使用 `...$` 正则解析 Minecraft 控制台输出时再次因 `\n` 失效；
  - 资源下载插件（mc-panel-plugin-modrinth）：默认游戏版本列表补入 `26.4.1`，并自动将当前实例的实际 Minecraft 版本（含未来新版本）插入版本筛选列表避免筛选项缺失；补充 Folia 核心类型识别；兼容扫描 `paper-plugin.yml` / `bungee.yml` 描述文件；数据包目标目录读取 `level-name` 时增加 `..` 路径校验；
  - 地图插件离线玩家档案补充小写 `dimension` 字段兼容；
  - 备份类插件（地图备份 / 高级备份 / 全局备份）确认采用整世界目录与 `level-name` 归档，26.x 嵌套维度目录可整体备份/还原；EasyAuth、语音聊天、FRP、系统状态、API 测试插件未依赖 MC 命令/日志格式，无同类兼容问题。

- **修复服务器地图玩家位置不自动更新（需手动刷新页面）**：
  - 根因：Minecraft 控制台输出 `data get entity` 实时位置回包时末尾带换行符，且可能多行合并在一个 stdout 数据块中；地图插件日志处理器使用 `... has the following entity data: ...$` 整块匹配，因末尾 `\n` 导致匹配失败，位置/血量/饥饿缓存从未刷新，页面刷新只是重新读取旧缓存/离线档案；
  - 地图插件日志回包解析改为逐行 `split(/\r?\n/)` 并 `trim()`，同时支持单个数据块内多行回包解析；
  - 当在线玩家集合为空（如面板刚重启而服务器已在运行）时，地图插件每 15 秒发送一次 `/list` 自动校准在线玩家，避免位置轮询因拿不到在线名单而停止；
  - `/players` 主接口与公开接口返回 `Cache-Control: no-store`，前端轮询增加 `_t` 时间戳防缓存，并改用接口返回的 `online` 字段判断在线标记、每次轮询同步在线玩家名单；
  - 使用真实 26.4.1 服务端回包格式（含 `System chat:` 前缀、`Pos/Health/Dimension/foodLevel` 类型、行尾换行与多行合并块）完成模拟验证，连续多轮位置坐标可自动更新。

- **面板全局备份支持选择性恢复**：
  - 新增 `GET /api/panel/backups/contents`：列出备份包中可恢复的面板数据项（`data/*`）、Java 环境（`data/java/<id>`）与 Minecraft 实例（`instances/<id>`）；
  - `POST /api/panel/backups/restore` 支持 `selection` 参数按项选择性恢复，并校验所选内容确实存在于备份中；未传 `selection` 时保持原有整包回档行为兼容旧客户端；
  - 回档弹窗改为内容勾选面板（默认全选，可取消任意项）；导入备份文件时会自动解析压缩包内容并生成内容清单元数据，导入后可直接打开选择性恢复面板；
  - 选择性恢复会逐项干净替换所选数据/Java 环境/实例目录（实例恢复保留当前已有的 `backups/` 与 `panel.log`），未选中的配置、Java 与实例保持现状；回档前仍安全停止所有运行中实例，完成后面板自动重启。

- **MC 26.x / 旧版实例兼容补全（进程与文件交互）**：
  - `mc-compat.js` 补充完整的 26.x 现代 gamerule ↔ 旧版 camelCase 双向映射（包括 `block_explosion_drop_decay`、`tnt_explodes`、`pvp` 等之前反向缺失的规则），并处理 `fire_spread_radius_around_player` ↔ 旧版 `doFireTick` 的数值/布尔语义转换以及 `disableElytraMovementCheck` 等反向语义规则；
  - 26.4 新版 `/time` 输出（`Clock ... is at N tick(s)`、`Set ... to N tick(s)`、`Set ... to time marker ...`）归一化为旧版 `The time is N` / `Set the time to N`，26.x gamerule 日志规则名也映射回旧版 camelCase，旧卷轴与插件正则可直接匹配；
  - 新增按 Minecraft 版本判断所需 Java（26.x→Java 25、1.20.5+→Java 21、1.17+→Java 17、更早→Java 8）：安装/切换核心时自动选择已安装的兼容 Java；启动前预检当前 Java，版本不足时自动切换或给出明确错误提示；Forge/NeoForge 的 `run.sh`/`run.bat` 启动时注入 `JAVA_HOME` 与 `PATH`，确保使用面板选择的 Java；实例列表 Java 标签支持 Java 25；
  - 地图插件兼容 26.x 新版 `region-file-compression=lz4` 与 `none` 区块压缩格式（内置纯 JS LZ4Block 解码器），修复 26.x 区块 NBT 小写 `status` 字段未被读取导致未生成区块被误渲染的问题，并修复表面高度查询缺少 `yPos` 时未按负数 section 计算 `minY=-64` 的高度偏移问题；
  - `server.properties` 配置管理补充 26.4.1 新增键：`enable-legacy-status`、`allowed-connection-ids`、`status-contact-details`、`key-rotation-period-seconds`。

- **创造模式给予物品列表同步 MC 26.4.1**：
  - 新增 `scripts/sync_mc_items.js`，可直接读取解包后的原版 jar（`assets/minecraft/items` + `en_us.json` + 对应 `zh_cn.json`）同步全部物品；
  - `public/js/items.json` 由 1047 条更新为 26.4.1 完整 1686 条物品：补齐缺失物品（铜制工具/武器、铜傀儡、鹦鹉螺铠、苍白橡木、硫磺/朱砂/方解石系列、床/箱子/头颅/旗帜等），移除 13 个旧版本残留的无效方块状态条目并去重，物品 ID 与中英文名称全部对齐 26.4.1；
  - 新增物品从 26.4.1 材质中自动提取 16x16 图标（含特殊渲染物品：旗帜、床、箱子、头颅、盾牌、装饰陶罐、铜傀儡像等），并补齐 `public/img/items/0.png` 默认兜底图；
  - 给予物品弹窗的附魔判定补充 `spear`（矛）系列可附魔识别；
  - 附魔列表同步 26.4.1 全部 43 个附魔（补全 `breach`/`channeling`/`density`/`impaling`/`loyalty`/`lunge`/`multishot`/`piercing`/`quick_charge`/`riptide`/`soul_speed`/`swift_sneak`/`wind_burst`，`sweeping` 更正为 `sweeping_edge`，等级上限取自原版附魔数据）；
  - 药水效果与状态效果列表同步 26.4.1 全部 41 个状态效果与 48 个药水 ID（补全跳跃、神龟、幸运、冰冻、蓄风、盘丝、渗浆、寄生等药水，以及 `breath_of_the_nautilus`/`freezing`/`infested`/`oozing`/`raid_omen`/`trial_omen`/`weaving`/`wind_charged` 等状态效果）。

- **玩家头像加载修复（玩家管理 / 服务器地图）**：
  - 修复正版玩家头像偶尔变成默认 Steve、第三方（LittleSkin）玩家头像始终加载不出来的问题；
  - 服务端 `/api/avatar` 改为先通过 Mojang 官方接口解析真实正版 UUID 再取头像，非正版账号改由 LittleSkin 头像接口获取（不存在明确返回 404，不再被 crafthead / minotar 的 200 默认头像截断短路）；
  - 前端 `Avatar` 组件与地图插件移除直连第三方默认头像源的误判链路，统一走 `/api/avatar`，并升级头像缓存版本清除旧缓存。

### 🗺️ 服务器地图性能优化与公开只读地图页面

- **地图渲染与加载性能优化（mc-panel-plugin-map v1.4.2）**：
  - **后端区域渲染优化**：
    - 缓存每个 section 的方块/群系调色板解析结果，避免对每个方块重复解析 26.x 字符串/对象调色板；
    - 仅草地类方块按需解析生物群系染色，跳过大量无关的 biome 解码；
    - 使用紧凑 `Uint8Array` 存储颜色缓冲并缓存方块颜色，减少 26 万级临时数组与 GC 压力；
    - 每处理 4 个区块主动让出事件循环，避免整张区域同步渲染阻塞面板与其他请求；
    - 增加 MCA 区域文件内存缓冲缓存（12 个文件）与维度路径短缓存，降低悬停查询群系/点击表面高度时重复读盘；
    - 玩家离线档案扫描增加 10 秒缓存，减少地图页面 4 秒轮询 `/players` 的磁盘 stat 压力。
  - **前端视口按需加载**：
    - 不再一次性加载所有 region 图片，仅加载当前视口及 25% 缓冲范围内的区域；
    - 图片加载限制并发 4 个，离开视口的图层自动移除以释放浏览器合成层，重新进入命中浏览器缓存；
    - 切换维度 / 高度切片 / 完整重建时按视口重新排队加载；
    - 「重置视图」改为自动 `fitBounds` 适配全部已生成区域，初始即可看到完整探索范围；
    - 渲染请求 URL 增加插件缓存版本参数，升级地图插件后旧图片缓存自动失效。

- **新增公开只读地图页面（需在插件设置中开启）**：
  - 地图插件设置新增开关：
    - **开启公开只读地图页面**（默认关闭）：开启后无需登录面板即可访问 `/map`（或 `/api/public/plugins/mc-panel-plugin-map/public/view`）查看服务器地图；
    - **公开可见实例**（留空=全部实例）：可填写允许公开的实例 ID 或名称（逗号分隔），公开页只展示白名单实例；留空则可在公开页下拉切换面板中的所有实例；
    - **公开页面显示在线玩家位置**（默认开启）：公开页面仅展示在线玩家名称/坐标/维度，不返回离线档案、背包或 UUID 等信息。
  - 公开页面为独立只读页面，仅支持浏览、缩放、维度切换、高度切片、查看在线玩家位置与全屏，**不提供传送、游戏模式、给予物品、踢人/封禁、清空背包、共享坐标、重建区块、控制台等任何写操作**。
  - 公开接口按允许实例解析目标实例，严格校验 region 文件名、维度与实例参数，过滤服务器绝对路径；关闭开关后页面与所有公开 API 立即返回 403；多实例定位追踪按 `instanceId::player` 隔离缓存，避免实例间玩家数据串扰。
  - 公开页面复用统一的按需加载与渲染优化，并适配移动端；`/map` 快捷入口由地图插件通过新增通用插件接口 `api.registerPublicAlias(aliasPath, targetPath)` 自行注册，面板不再硬编码插件专属路由；
  - 新增插件接口 `api.registerPublicAlias`（`http.public` 权限）：支持顶层短路径 302 跳转到 `/api/public/plugins/[插件ID][targetPath]` 并保留查询参数，插件卸载/禁用时自动清理，路径冲突时拒绝注册；
  - 地图插件清单补充 `http.public` 与 `settings` 权限声明，更新 `mc-panel-plugin-map.zip` 与插件商店索引。

- **移动端界面空间优化与服务器配置说明**：
  - **服务器设置（server.properties）**：
    - PC 端每条配置的 label 后新增圆形 `i` 信息图标，悬浮/聚焦时显示气泡，包含配置名称、原始 key、详细说明及「修改后需重启服务器生效」提示，覆盖全部已知配置项（中英文说明）；
    - 移动端表单项改为紧凑的标签/控件横向双列布局，压缩卡片内边距、分组间距与筛选栏，图标卡片及提示文案同步收紧；表单筛选栏与高级设置开关保持单行显示。
  - **模组管理移动端**：
    - 搜索框、冲突检测（图标+数量）与上传按钮（仅图标）压缩到同一行，不再让上传按钮独占一行；
    - 禁用/启用/删除等批量操作按钮仅在选中文件后显示为紧凑的第二行；
    - 移动端模组卡片列表增加左右/上下内边距，卡片不再紧贴父容器边缘。
  - **文件管理移动端**：
    - 移动端隐藏大号页面标题，目录面包屑与搜索按钮合并为单行，搜索框默认折叠为图标按钮，按需展开；
    - 操作工具栏在移动端隐藏并改为右下角可贴边悬浮球（带选中数量角标），点击后以 4 列图标气泡面板展开工具栏，点击遮罩/操作后自动收起；
    - 文件列表底部预留悬浮球空间，避免遮挡最后几行文件。
  - **通用移动端压缩**：降低移动端内容区边距、移动端顶部栏高度和页面标题内边距，释放更多数据展示空间。
- **插件开发文档更新**：
  - `PluginDevGuide` 新增 `api.sendCommand`、`api.getOnlinePlayers`、`api.onLog`、`api.registerSettings`、`api.registerPublicAlias` 说明（中英文），补充 `http.public` 与 `settings` 权限要求；
  - 明确记录 2.6.8 起插件接口行为变化：`api.sendCommand` 自动适配 26.x gamerule/time 命令、`api.onLog` 接收归一化后的日志（移除 System chat/ANSI、转换 Timeline/Gamerule/Test passed 输出）。
- **插件接口与卷轴接口稳定性/安全加固**：
  - **插件接口**：
    - 插件更新/覆盖安装时自动备份并恢复插件 `data/` 目录，避免设置（`api.registerSettings`）与持久化存储（`api.storage`）丢失；
    - 插件 ZIP 安装/分析前校验 ZIP 条目路径，阻止 Zip Slip 路径穿越；
    - `api.onLog` 异步回调异常统一捕获并记录到插件错误历史，不再产生 unhandled rejection；
    - 插件生命周期 `serverStart` 改为在 Minecraft 服务端真正输出 `Done` 就绪后触发，与卷轴引擎保持一致；
    - `api.instances.withInstance` 严格校验实例是否存在，不再为未知 `instanceId` 自动创建目录；
    - 新增通用插件接口 `api.registerPublicAlias(aliasPath, targetPath)`（插件 API 版本提升至 `2.1.0`），地图插件通过该接口自行注册 `/map`，面板不再硬编码插件专属路径。
  - **卷轴接口**：
    - 卷轴管理 API 改为校验 `instance.properties` 权限（主管理员/拥有该权限的子账号可访问），不再仅校验登录状态；
    - 全部卷轴 ID 增加合法性校验与路径边界检查，修复代码读写、配置、删除、导出及安装接口的路径穿越风险；
    - 卷轴上传/远程安装/确认安装增加 Zip Slip 校验、临时目录前缀校验与清单 ID 一致性校验，远程本地下载路径限制在 `docs/` 目录内；
    - 卷轴事件回调与 `scroll.schedule()` 定时任务统一捕获同步/异步异常并写入卷轴日志，不再产生 unhandled rejection；
    - 修复 `scroll.sleep()` 定时器句柄未释放导致的内存泄漏；
    - `scroll.sendTitle()` 改用 `JSON.stringify` 构造标题组件，修复标题包含引号/换行时 JSON 失效；
    - 卷轴 `onPlayerJoin` / `onPlayerQuit` 事件补充 `raw` 原始日志字段，与 `onChat`/`onDeath` 保持一致；
    - 插件开发文档补充插件更新保留 `data/` 说明，并同步更新官网开发文档静态内容。
- **插件/卷轴接口体验与扩展能力增强（P1/P2）**：
  - **插件设置增强**：
    - `api.registerSettings(schema)` 注册时校验字段定义（key 唯一、type 合法、select 必须有 options），并按类型校验/转换设置值（`boolean`/`number`/`select`/`text`/`textarea`/`secret`/`password`），数字支持 `min/max`，非法或未知设置项保存返回 `400`；
    - 设置弹窗支持 `secret` / `password` 字段类型（密码框显示）；
    - 设置句柄新增 `settings.onChange(handler)`，在面板保存、插件 `set()`、`reset()` 后触发，回调支持异步且异常会被隔离记录；
    - `settings.get()` 无参数返回副本，避免外部直接修改内部对象。
  - **插件 API 扩展**：
    - 新增 `api.getServerVersion(instanceId)`，统一返回实例 Minecraft 版本（未知返回 `null`）；
    - `api.registerPublicRoutes(..., { rateLimit: { windowMs, max } })` 支持公开路由按 IP 固定窗口限流，超限返回 `429` 与 `Retry-After`；
    - `registerTask()` 支持 `stopTimeoutMs`，`restart()` 在旧任务无法响应 AbortSignal 时超时强制重启，并在新任务启动后立即返回；新增运行序号防止旧任务完成状态覆盖新任务。
  - **卷轴 API 扩展**：
    - 新增 `scroll.scheduleOnce(delayMs, taskFn)` 一次性延迟任务（绑定卷轴生命周期，可取消，异步异常隔离）；
    - 新增 `scroll.onAdvancement(handler)` 成就/进度事件（支持 26.x 归一化日志与中英文进度广播）；
    - `scroll.storage` 写入改为临时文件 + rename 原子写入，并新增 `has()`、`keys()`、`getAll()`、`clear()`。
  - 同步更新 `types/plugin-api.d.ts` 与插件开发文档（设置校验/onChange/secret、公开路由限流、`getServerVersion` 等说明）。
- **卷轴系统 26.x 兼容与阵亡坐标卷轴修复**：
  - **修复卷轴未配置时默认值不生效导致事件静默**：`scroll-engine` 加载卷轴时自动将 `configSchema`（兼容对象/数组两种格式）中的默认值合并进 `manifest.config`，并兼容旧配置里布尔值/数字被存成字符串的情况；修复阵亡坐标、定时公告、欢迎卷轴、健康守护等卷轴在未手动打开设置保存时 `scroll.config.*` 为 undefined、导致 `onDeath`/`onJoin` 处理器静默跳过的问题；
  - **补全 26.x 阵亡事件识别**：扩展死亡讣告匹配，覆盖 `went up in flames`、`went off with a bang`、`died from dehydration`、`left the confines of this world`、`was squished too much`、`was speared by`、`was stung to death`、`was poked to death`、`fell out of the world` 及更多中英文死亡文本，避免 26.x 新死因无法触发 `scroll.onDeath`；
  - **阵亡坐标私信卷轴升级 v1.0.1**：死亡时立即通过 `data get entity <玩家> Pos/Dimension` 查询真实阵亡坐标与维度（带 900ms 兜底超时），私信内容改为包含精确坐标、维度、死因与回城指引；ActionBar 提示与私信统一使用 `scroll.sendMessage/sendActionBar`（自动适配 26.x SNBT 文本组件）；
  - **事件/命令兼容复查**：确认 `scroll.onChat`、`scroll.onAdvancement`、`scroll.sendTitle/sendMessage/broadcast/playSound` 在 26.x 下的日志归一化、SNBT 转换与 gamerule/time 命令适配均正常工作；重新打包 `docs/scrolls_shop/death-coords.zip` 并更新 `scrolls.json`。
- **Minecraft 26.x 新版本兼容补全（2026 年新版本格式与命令变更）**：
  - **文本组件命令适配（26.1+ / 1.21.5+）**：
    - 面板 `adaptCommand` 自动将旧版 `tellraw` / `title` / `bossbar` / `team` 中的 JSON 文本组件转换为新版本 SNBT 语法（如 `{"text":"Hi","color":"gold"}` → `{text:"Hi",color:"gold"}`），并迁移旧版 `clickEvent`/`hoverEvent` 字段为 `click_event`/`hover_event` 以及 `url`/`command`/`value` 新载荷字段；
    - 覆盖面板指令助手、玩家管理标题、卷轴 `sendTitle/sendMessage`、地图分享坐标、插件 `api.sendCommand` 等所有命令入口；旧版本实例仍发送原始 JSON 命令，不受影响。
  - **26.x 属性 / 队伍命令适配**：
    - `attribute` 命令自动将旧版 `generic.*` / `player.*` 属性 ID 转换为 26.x 的 `minecraft:*`；
    - 26.2 队伍颜色自动规范为小写+下划线（`darkpurple` → `dark_purple`、`lightgray` → `light_gray` 等）。
  - **服务端启动与版本识别**：
    - 适配 26.x Paper/Purpur 新启动日志格式 `Loading Paper 26.2-... for Minecraft 26.2` 与 `This server is running Paper version 26.2-133-...`，正确识别 26.x 服务端版本与核心构建号；
    - 修复旧版 Paper 日志顺序下核心加载器版本可能识别不到的问题（版本或 loader 任意缺失都会继续解析）；
    - 适配 NeoForge 26.x 版本号格式（`26.2.0.x` → MC `26.2`，不再错误拼成 `1.26.2`）；
    - Fabric 安装器版本由硬编码 `1.0.1` 改为从 Fabric Meta 动态获取最新稳定版本（默认回退 `2.0.1`，适配 26.x 启动器）。
  - **Java 25 与服务器配置**：
    - Java 管理/自动选择支持 Java 25（MC 26.x 最低要求），补充 Java 25 LTS 标记与可用版本兜底；Java 版本不兼容诊断提示补充 MC 26.x 需要 Java 25+；
    - 补齐 26.2 新增 `server.properties` 项：`chat-spam-threshold-seconds`、`command-spam-threshold-seconds`、`debug`，包含中文/英文标签、详细说明、类型校验与分组展示。
  - **资源下载与地图备份**：
    - 资源下载器游戏版本兜底列表加入 `26.1`–`26.4`（同时保留动态 Modrinth 版本标签同步），旧核心列表继续可用；
    - 数据包扫描/下载目标目录改为读取 `server.properties` 的 `level-name`（兼容 26.x 自定义世界名，同时回退 `world/datapacks`）；
    - 地图备份插件 v1.0.2 同样按 `level-name` 定位/还原/克隆世界目录，兼容 26.x `world/dimensions` 嵌套维度结构；
    - 地图插件重新打包 v1.5.0（含公开页面头像/血量/饥饿/可拖动折叠列表与 SNBT 文本兼容修复）。
- **玩家头像、玩家延迟及地图插件 v1.5.0 增强**：
  - **修复正版玩家头像显示为默认 Steve**：
    - 面板 `/api/avatar` 重写：优先读取各实例 `usercache.json` 解析正版 UUID（优先 version 4 UUID，避免离线 version 3 覆盖），缺失时通过 playerdb 解析；
    - UUID/用户名多源头像源并发竞速（crafthead / minotar / crafatar / ely.by / mc-heads 等），单个源超时自动切换，不再串行等待十几个超时；
    - 头像缓存升级为带版本与真实图片 MIME 探测的新文件键，避免历史缓存中的默认 Steve 被持续复用；
    - 前端 `Avatar.js`、地图插件玩家列表与地图标记统一增加 `v=2` 资源版本，避免浏览器缓存旧默认头像；
    - 实测正版玩家 `Henvei` 可正确返回并显示真实头像，首次解析约 0.8 秒，缓存命中约 3 毫秒。
  - **修复玩家管理延迟全部显示 -1**：
    - 服务端在 Minecraft 进程实时日志与 `latest.log` 中捕获玩家登录的 IP 与客户端端口（兼容 IPv4 / IPv6、无前缀或带 Forge/NeoForge 前缀日志）；
    - 使用 `ss -i -t -n state established` 按 `IP:端口` 精确匹配 TCP 连接并解析 `rtt`，兼容同 IP 多连接、多网卡与注释/本地回环连接，避免误匹配；
    - 保留旧版日志毫秒延迟解析作为回退，并记录最近一次有效延迟，SS 临时失败时不会立刻退回 -1；
    - 玩家管理界面延迟未知时显示 `—` 而不是 `-1ms`，并按延迟区间正常着色。
  - **服务器地图插件 v1.5.0 修复血量/饥饿值不稳定**：
    - 玩家位置轮询除 `Pos`、`Health`、`Dimension` 外新增 `foodLevel` 查询；
    - 数据回包解析改为「待解析查询队列 + 字段类型匹配」，支持 `20.0f` / `20.0` / `20`、数组、字符串等 26.x 格式，即使回复乱序或某条命令失败也不会把血量/饥饿值/维度错配；
    - 启动失败/服务停止时清理待解析队列，隐私模式与公开地图使用同一套实时血量、饥饿值数据；
    - 离线 NBT 兼容 `health` / `food_level` 等字段别名，并在实时值暂缺时回退到玩家存档中的最近数据；
    - 地图插件增加 `destroy()` 清理追踪定时器、日志监听与查询队列，插件禁用/更新后不再残留定时任务。
  - **公开只读地图页面信息与交互补全**：
    - 公开 `/players` 接口增加只读的当前血量与饥饿值（仍只返回在线玩家，不包含离线档案、背包、UUID 或管理操作）；
    - 玩家列表与地图标记显示玩家真实头像（失败自动回退首字母）、维度标签、坐标、血量条与饥饿条；
    - 玩家面板支持**标题栏拖动**与**折叠/展开**，适配桌面与移动端，并限制在视口范围内；页面隐藏时暂停玩家轮询以节省资源；
    - 首次打开地图或公开地图时立即发起一轮玩家位置/血量/饥饿查询，不再等待首个 4 秒周期；
    - 重新打包 `mc-panel-plugin-map.zip`（v1.5.0）并更新插件商店索引与插件简介。
- **移动端工具栏扩展与多语言/配置修复**：
  - **移动端悬浮球工具栏扩展到其他页面**：模组管理、卷轴工坊、服务器设置、地图备份（v1.0.1）、高级备份（v1.1.1）、资源下载（v2.0.1）、服务器地图（v1.4.3）页面在移动端隐藏顶部工具栏/标题行，操作统一收进右下角悬浮球面板；玩家管理移动端同时隐藏标题栏以释放空间；
  - **修复地图备份插件配置保存后重进丢失**：`status:<instanceId>` 事件同步补齐 `autoBackup*` / `maxBackupCount` 等字段，地图备份插件保存后立即回写 `store.stats` 与实例列表缓存，重新进入配置页不再恢复旧值；
  - **修复插件更新后侧边栏菜单重复及插件热更新状态问题**：
    - 插件卸载清理不再依赖 `loaded` 标记，且在 `destroy()` 异常/异步失败、插件加载失败后都会强制清理已注册的侧边栏项、组件、仪表盘卡片、路由、定时器、监听器与设置缓存；
    - `registerSidebarItem` / `registerDashboardCard` 按插件 ID 去重，侧边栏渲染按 ID 去重并对历史自定义排序去重；插件更新保留原有侧边栏位置；
    - `load()` 增加并发加载保护（同一插件同时多次加载只执行一次），加载异常时清理注册与 require 缓存；
    - 安装/更新插件时不再调用 `discover()` 清空所有插件状态，改为仅刷新当前插件条目，避免其他已启用插件被标记为未加载或依赖校验失败；
    - `discover()` 跳过 `_tmp_*` / `_update_*` 等内部临时目录，避免把分析/安装临时目录识别成重复插件；
    - 远程更新改为直接走 `install()`（保留插件 `data/` 数据与启用状态），并在更新后刷新前端插件侧边栏与组件缓存；
    - 修复示例：插件在 `destroy()` 抛错、加载失败后残留注册等情况下再次更新会出现两个相同侧边栏菜单的问题。
  - **代码审查补充修复**：
    - 卷轴卸载钩子支持异步异常捕获，加载失败时清理已注册定时器/监听，热重载清理卷轴目录 require 缓存，toggle/config 路由增加载入异常处理，在线安装先移除旧文件避免残留，修复卸载异步回调可能产生 unhandled rejection；
    - 实例选择接口兼容 `{ id }` 与 `{ instanceId }`，并修复部分 Java、文件分块上传/下载路由缺少异常处理的问题；
    - 监控循环在无实例或活跃实例失效时避免空对象访问报错并回退到首个实例。
  - **回退影响页面实时刷新的资源占用优化**：
    - 之前尝试的重型模块懒加载、磁盘统计 30 秒缓存、Java 检测降频、启动日志尾部读取以及 `instances_update` 仅在变化时广播等逻辑，会导致面板页面状态/监控数据刷新不及时，可能引发误判或重复点击；
    - 现已全部恢复为原有实时行为：`sharp`/`qrcode`/`archiver`/`systeminformation`/`adm-zip` 启动加载、磁盘统计 10 秒刷新、Java 版本每 60 秒检测、完整读取启动日志，以及监控循环每 2 秒无条件广播实例状态；同时保留后续修复的 26.x 兼容、卷轴与插件稳定性改动。
  - **修复实例列表快速启动/停止目标错乱**：请求拦截器不再用全局当前实例覆盖显式传入的 `instanceId`（请求体/查询参数/FormData）；实例卡片快速启动/停止先选择目标实例并同步前端当前实例，再显式携带 `instanceId` 调用启动、停止及端口更换接口，修复多实例时点击第一个实例却操作第二个实例的问题；
  - **补全面板多语言覆盖**：修复服务器设置右上角 GUI/文本模式切换按钮硬编码英文；补全面板设置页、资源下载（Modrinth）、玩家管理弹窗、初始化向导、插件更新弹窗、文件管理编辑器提示、进度弹窗、面板备份、卷轴卡片、资源下载、服务器地图侧边栏标题等界面及全局 `common.*` 缺失翻译项；
  - 重新打包 `mc-panel-plugin-backup-instance.zip`（1.0.1）、`mc-panel-plugin-backup-mod.zip`（1.1.1）、`mc-panel-plugin-modrinth.zip`（2.0.1）与 `mc-panel-plugin-map.zip`（1.4.3）并更新插件商店索引。
- **修复 GitHub Actions 检出失败**：
  - 从 Git 索引移除 `参考项目/Axolotl` 子模块条目并将 `参考项目/` 加入 `.gitignore`，解决仓库没有 `.gitmodules` 时 `actions/checkout` 执行子模块更新报 `fatal: No url found for submodule path '参考项目/Axolotl' in .gitmodules` 导致构建失败的问题；本地参考项目文件保持完整。
- **版本更新**：
  - 面板版本由 `2.6.8` 提升至 `2.6.9`，同步更新 `package.json`、`package-lock.json`、`public/index.html`、`docs/index.html`、`docs/sw.js` 与 `server.js` 回退版本号。

## [2.6.8] - 2026-12-21

### 🧩 Minecraft 26.4 / 26.x 全面兼容修复

- **新增 Minecraft 26.x 版本兼容层（`mc-compat.js`）**：
  - 自动识别实例版本（`server-version.json` 与启动日志），针对 26.x 命令语法变化统一做兼容转换；
  - **`/gamerule` 规则名映射**：将旧版 camelCase 自动映射为 26.x snake_case（如 `sendCommandFeedback` → `send_command_feedback`、`keepInventory` → `keep_inventory`、`playersSleepingPercentage` → `players_sleeping_percentage`），并覆盖新规则/拆分规则（`doDaylightCycle` → `advance_time`、`doWeatherCycle` → `advance_weather`、`doMobSpawning` → `spawn_mobs`、`doImmediateRespawn` → `immediate_respawn`、`doTileDrops` → `block_drops`、`doMobLoot` → `mob_drops`、`announceAdvancements` → `show_advancement_messages`、`disableElytraMovementCheck` 等反向布尔规则），`doFireTick false/true` 映射为 `fire_spread_radius_around_player 0/128`；
  - **`/time query daytime`** 自动转换为 26.x 的 `/time query minecraft:day`；
  - 旧版本实例仍保持原命令不变，并支持将新规则名反向映射回旧版 camelCase；
  - 面板控制台、卷轴引擎与插件 API 下发命令全部接入兼容层。

- **控制台日志格式兼容与事件恢复**：
  - 统一归一化 26.x 的 `System chat:` 通道前缀、ANSI 颜色码与 Minecraft 颜色字符；
  - 将 26.x 输出 `Timeline minecraft:day is at N tick(s)` 归一化为旧版 `The time is N`，`Game rule ...` 归一化为旧版 `Gamerule ...`，`Test passed. Count: N` 归一化为 `Test passed`；
  - 修复 26.x 下玩家加入/离开游戏日志因 `System chat:` 前缀导致在线玩家列表、进出服事件、Webhook、插件与卷轴事件失效的问题；
  - 修复卷轴引擎 `onDeath` 事件未传入 `deathReason` / `raw` 的问题，并扩展死亡消息匹配范围；
  - 卷轴引擎现在按行处理多行日志，聊天与死亡事件解析更准确，避免聊天内容误触发死亡事件。

- **玩家数据（26.x 新存储结构与物品 NBT）兼容**：
  - 玩家数据读取优先支持 `world/players/data/<uuid>.dat` 与 `world/players/data` 目录（兼容旧版 `world/playerdata`）；
  - 重写玩家背包解析：兼容 26.x 新版 `Inventory` 的 `count` / `components`（自定义名称、附魔、damage）字段，以及根标签 `equipment`（head/chest/legs/feet/offhand）装备栏；同时继续兼容旧版 `Count` / `tag` NBT 结构；
  - 修复 26.x 下玩家背包 API 与地图插件玩家列表数据读取。

- **地图插件（mc-panel-plugin-map v1.3.2）26.x 区块与目录适配**：
  - 适配 26.x 区块 NBT 的小写 `status` 字段；
  - 适配 26.x 方块调色板格式（字符串与 `{"": "..."}` / `{id, properties}` 对象），修复 26.x 地图渲染结果全透明的问题；
  - 支持自动发现 `world/dimensions/<namespace>/<dimension>/region` 嵌套维度目录；
  - 玩家数据目录优先读取 `players/data`；
  - 地图渲染缓存增加版本标识，升级后自动失效旧缓存并重新渲染；
  - 更新插件商店 `mc-panel-plugin-map.zip` 与 `plugins.json`。

- **卷轴 `fast-sleep` v2.5.1 适配 26.x 数据包规范**：
  - 自动同时部署单数目录（`advancement/`、`function/`，1.21+/26.x）与复数目录（`advancements/`、`functions/`，1.20.x 及更早）；
  - `pack.mcmeta` 增加 26.x 强制要求的 `min_format` / `max_format` 字段并对齐 `supported_formats` 范围，消除数据包元数据警告并确保入睡进度成功加载；
  - 日志解析兼容 `Timeline minecraft:day is at ...` 新时间查询输出；
  - 更新卷轴商店 `fast-sleep.zip` 与 `scrolls.json`，并同步本地已安装副本。

- **构建与版本**：
  - `build.js` 打包清单加入 `mc-compat.js`，保证 caxa 独立可执行文件包含兼容层；
  - 版本号由 `2.6.7` 提升至 `2.6.8`，同步更新 `package.json`、`package-lock.json`、`public/index.html`、`docs/index.html`、`docs/sw.js` 与 `server.js` 回退版本号。

## [2.6.7] - 2026-12-20

### 🌐 全服务端类型国内镜像下载适配与安装离线化

- **参考 Axolotl 启动器的镜像策略，新增 Minecraft 资源国内加速路由**：
  - Mojang：`piston-meta.mojang.com`、`piston-data.mojang.com`、`launchermeta.mojang.com`、`launcher.mojang.com` 映射到 BMCLAPI 同路径；
  - 游戏资源与依赖库：`resources.download.minecraft.net` → BMCLAPI `/assets`，`libraries.minecraft.net` / `maven.fabricmc.net` / `maven.minecraftforge.net` → BMCLAPI `/maven`；
  - Fabric 元数据：`meta.fabricmc.net` → BMCLAPI `/fabric-meta`；
  - NeoForge：`maven.neoforged.net/releases/...` → BMCLAPI `/maven/...`；
  - Maven Central（`repo.maven.apache.org` / `repo1.maven.org`）→ 阿里云 Maven 公共仓库；
  - `downloadWithProgress` 自动识别镜像地址，官方源与镜像源并发竞速，采用最先响应的线路并立即取消其余请求；失败自动重试，下载后校验文件大小与 SHA1，校验失败或中断会自动清理半成品并重试。

- **Mojang 元数据与版本信息容灾增强**：
  - 版本清单与版本详情 JSON 改为官方源与 BMCLAPI 并发竞速获取；
  - 增加超时（10 秒）、重试（2 轮）、10 分钟清单缓存、30 分钟版本详情缓存与过期缓存兜底；
  - 原版服务端核心下载附带官方 SHA1 与文件大小校验，所有调用方共享加速。

- **Fabric 服务端安装离线化与旧实例自愈**：
  - 安装时不再只下载外层 `fabric-server-launch.jar`，而是同步预下载：
    - `.fabric/server/<游戏版本>-server.jar`：Minecraft 官方服务端核心（经镜像加速并校验 SHA1）；
    - `libraries/...`：Fabric 服务端依赖清单中的全部 Maven 依赖库（逐项校验 SHA1）；
    - `.fabric/server/fabric-loader-server-<loader>-minecraft-<game>.jar`：本地生成的启动 jar（含正确折行的 `Class-Path` 与 `fabric-server-launch.properties` 的 `launch.mainClass`）；
  - Fabric 启动器检测到运行环境完整后，启动时不再访问外网下载 Minecraft 服务端或依赖库，直接完成加载并开服；
  - 启动已有 Fabric 实例时自动检查 `.fabric/server`、服务端核心与全部 Class-Path 依赖，缺失时自动通过国内镜像补齐后再启动，历史实例无需重新安装；
  - 补齐失败时返回明确错误，不再拖到运行期出现 `SocketTimeoutException` / `Failed to setup fabric server`。

- **Forge / NeoForge 安装器依赖预下载与镜像参数支持**：
  - 安装 Forge / NeoForge 前解析安装器内置 `install_profile.json` 与 `version.json`；
  - 自动预下载全部安装器/服务端运行依赖（Forge 约 74 项、NeoForge 约 88 项）及 Minecraft 官方服务端核心到 `libraries/` 对应 Maven 路径；
  - 预下载逐项校验 SHA1 与文件大小，已存在且校验通过的文件直接复用；
  - 调用安装器时自动追加 `--mirror https://bmclapi2.bangbang93.com/maven/`，覆盖安装器自身可能触发的 Maven 下载；
  - 安装器检测到预下载文件后显示 `Checksum validated / Checksum valid` 并跳过网络下载，显著降低国内网络下安装失败率。

- **Vanilla / Paper / Purpur 下载稳定性增强**：
  - Vanilla 版本清单、版本详情与服务端核心统一走镜像并发与 SHA1 校验；
  - Paper / Purpur 的版本列表、构建列表接口增加超时与 3 次自动重试；
  - Paper / Purpur 服务端核心下载重试次数提升至 4 次；因无对应 BMCLAPI 构建镜像，保留官方 CDN 作为最终来源。

- **版本与资源**：
  - 版本号由 `2.6.6` 提升至 `2.6.7`；
  - `public/index.html`、`docs/index.html` 静态资源缓存参数及官网角标同步更新为 `2.6.7`；
  - `docs/sw.js` Service Worker 缓存版本更新为 `4ypanel-landing-v2.6.7`。

## [2.6.6] - 2026-12-20

### ⚡ Linux 一键安装、caxa 重命名兼容修复与 Fabric 安装稳定性增强

- **新增 Linux 一键安装脚本（仅支持 Linux）**：
  - 新增 `scripts/install.sh`，并同步发布到官网 `docs/install.sh`；
  - 一键命令：
    ```bash
    curl -fsSL https://4ystudio.github.io/4YPanel/install.sh | bash
    ```
  - 自动在当前运行目录创建 `4YPanel` 文件夹；
  - 自动检测系统架构（`amd64` / `arm64`），分别匹配 `linux-x64` / `linux-arm64` 发布包；
  - 自动测试 GitHub 直连与多个 GitHub 代理线路（`ghfast.top`、`hk.gh-proxy.org`、`ghproxy.net`、`gh.ddlc.top`、`hub.gitmirror.com`、`mirror.ghproxy.com`），按实测延迟选择可用且最快的线路；
  - 自动获取最新正式版本：优先 GitHub Release API，失败时通过 `releases/latest` 重定向解析 tag 并拼接下载地址；
  - 下载后校验 Linux ELF 文件头，线路失败自动切换备用线路重试；
  - 使用当前运行用户执行 `chmod +x`，最后询问是否立即启动面板（输入 `y` 直接启动，否则退出）；
  - 支持重复运行更新可执行文件，并保留已有 `data/`、`instances/` 数据；
  - 在 `README.md` 中英文文档及官网 `docs/index.html` 快速开始区域新增一键安装入口与复制按钮，并同步更新官网版本角标与静态资源缓存参数。

- **修复 caxa 打包程序重命名后被误判为开发环境的问题**：
  - 旧版在 caxa 环境下只按构建时原始文件名查找 wrapper，安装脚本将可执行文件命名为 `4YPanel` 后会查找失败，继而显示「开发环境，前台启动面板」，导致无法正常后台启动以及 `stop` / `restart` 等命令异常；
  - 新增多级 wrapper 解析策略：优先继承 cluster master 传递的可执行文件路径；Linux 下通过 `/proc/<ppid>/exe` 获取父进程 wrapper 真实路径（支持任意重命名）；保留原始文件名扫描与新环境变量传递兜底；
  - 系统在线更新时，版本化文件名（如 `4YPanel-265-linux-x64`）继续同步为新版本文件名；固定名 `4YPanel` 或自定义文件名则保持不变，避免更新后启动命令失效；
  - 修复一键安装后的 `./4YPanel` 无法正常后台启动、`./4YPanel stop` 等命令不可用的问题。

- **修复实例初始化（Setup Wizard）中选择 Fabric 时版本列表偶发 500、下载进度界面自动跳回问题**：
  - **Fabric 版本列表稳定性**：
    - 新增 Fabric Meta 专用请求层，统一处理超时（8 秒）、重试（2 轮）与缓存（游戏版本 10 分钟、加载器版本 5 分钟）；
    - 增加官方源 `meta.fabricmc.net` 与国内镜像 `bmclapi2.bangbang93.com/fabric-meta` 双源容灾，自动记忆最近可用源；
    - 网络失败时回退到过期缓存兜底；对版本号进行 URL 编码；
    - 全部 Fabric 版本相关接口（`/api/setup/versions/*`、`/api/loader/versions/*`、`/api/fabric/versions/*`）统一接入该请求层。
  - **安装进度与错误展示**：
    - 服务端在返回 `/api/setup/install` 响应前先重置进度，避免客户端轮询读到上一次失败遗留的 `error` 状态；
    - 前端收到 `error` 进度后保持在进度卡片中展示错误原因与「重新尝试安装」按钮，不再直接跳回版本选择界面；
    - 修复安装启动请求本身失败时同样误跳回选择界面的问题；
    - 错误发生后自动停止轮询，Socket 进度监听改为始终注册；
    - 下载函数增加 3 次自动重试（45 秒超时），进度文案显示重试次数，重试前清理半成品文件；
    - 安装最终失败时清理新建的半成品核心文件，并在存在旧核心时恢复备份，避免残留无效核心被误判为已安装。

- **版本与资源**：
  - 版本号由 `2.6.5` 提升至 `2.6.6`；
  - `public/index.html`、`docs/index.html` 中静态资源缓存参数及官网角标同步更新为 `2.6.6`；
  - `docs/sw.js` Service Worker 缓存版本更新为 `4ypanel-landing-v2.6.6`。

## [2.6.5] - 2026-12-17

### 🎨 面板设置界面全面重构：全新全高工作台布局与移动端适配

- **推翻重写面板设置界面（仅面板设置，不改动实例设置）**：
  - 全新「顶部标题栏 + 左侧固定导航 + 右侧独立滚动内容区」工作台布局，页面高度完整贴合视口；
  - 修复旧版侧边栏高度不撑满、内容越出视口、整页滚动错位以及超宽屏下大量无效留白等问题；
  - 切换标签页时内容区自动回到顶部，滚动行为与状态保持稳定；
  - 保留全部原有配置项、接口调用与功能逻辑，未改动后端接口。

- **各设置模块重排与显示问题修复**：
  - **基础设置**：网络与服务、界面偏好、GitHub 代理重新分组；代理地址由下拉菜单改为可视化快捷预设标签，主机地址快捷按钮改为可高亮选中态；
  - **安全设置**：重做 2FA 状态卡，修复 `fa-shield-check` / `fa-shield-xmark` 等字体图标在当前图标库中不存在导致显示空白的问题，修复状态说明文案被截断的问题；
  - **账号管理**：管理员身份卡与密码修改卡重新排版，密码显示切换按钮、输入框图标与提示文案统一；
  - **集成与回调**：Webhook 与 AI 设置卡片化排布，输入区域、提示信息与测试按钮对齐统一；
  - **外观自定义**：上传区、透明度滑块与实时预览重排为左右两栏；修复「其他界面」预览因 DOM 标签嵌套错误导致的空白/错位；五个子标签共用同一套高质量预览结构；
  - **子账号管理**：移除桌面端悬停才显示操作的交互，改为常驻编辑/删除按钮；权限由逗号拼接截断改为权限标签展示；删除确认统一为全局确认弹窗；子账号弹窗重构并支持移动端滚动与单列权限选择。

- **保存与交互体验优化**：
  - 顶部保存按钮按标签页按需显示：基础、安全、集成、外观显示全局保存，账号与子账号页不再出现会误导用户的全局保存按钮；
  - 2FA 状态卡、按钮组、权限标签、输入预设、空状态等全部使用统一设计规范与 CSS 变量，完整适配亮色/暗色主题；
  - 滑块、输入框、自定义下拉框与弹窗控件样式统一，增强暗色主题下输入框与卡片的层级对比；
  - 顶部导航补充子账号数量角标。

- **移动端与平板响应式适配**：
  - 平板及以下宽度自动切换为顶部横向可滚动标签栏，并隐藏原生滚动条；
  - 表单栅格、外观双栏、子账号卡片在移动端自动折叠为单列；
  - 设置头部、卡片间距、按钮尺寸针对小屏重新调校，页面无横向溢出；
  - 子账号弹窗在移动端自适应视口高度，权限列表改为单列并支持内部滚动。

- **版本与资源**：
  - 版本号由 `2.6.4` 提升至 `2.6.5`；
  - `public/index.html` 中 `style.css` / `app.js` 缓存参数同步更新为 `?v=2.6.5`；
  - 涉及文件：`public/js/components/PanelSettings.js`、`public/css/style.css`、`public/index.html`。

## [2.6.4] - 2026-10-31

### 🛠️ 卷轴系统指令反馈策略修复：插件服 / 模组服不再被强制静默

- **问题修复：无卷轴时不再无条件禁用服务器指令反馈**：
  - 旧版本中，卷轴引擎在**每次服务器启动时都会无条件下发** `gamerule sendCommandFeedback false`，即使该实例**没有安装任何卷轴**；
  - 该行为会导致 Paper / Purpur / Spigot 等插件服与 Forge / NeoForge / Fabric 等模组服的部分插件、模组功能异常（指令输出丢失、命令方块与脚本回显异常等）；
  - 现该行为已改为**按实例策略执行**，并移除了 `server.js` 启动流程中的硬编码静默指令。

- **新增：卷轴管理界面「系统设置」按钮与设置对话框**：
  - 卷轴管理页右上角新增 ⚙️ **系统设置** 按钮，点击弹出设置对话框；
  - 对话框提供三种**指令反馈策略**（实例级独立保存）：
    - **智能模式（默认推荐）**：仅当本实例存在**已启用卷轴**时才静默指令反馈；未安装卷轴时完全保持服务器原版行为；
    - **始终静默**：无论是否安装卷轴都禁用反馈（旧版行为，供纯原版体验服使用）；
    - **交由服务器管理**：面板完全不修改该项 gamerule，适合已自行配置的实例；
  - 对话框内实时展示**已启用卷轴数 / 服务器状态 / 当前指令反馈状态**，并对插件或模组服务端在选择「始终静默」时给出风险提示；
  - 保存后若服务器正在运行将**立即热生效**，否则在下次启动时自动应用。

- **升级平滑性**：
  - 自动记录面板是否曾主动静默（`panelSilenced`），策略切换时仅回滚**面板自己造成**的改动，绝不覆盖管理员手动配置；
  - 针对旧版本已写入世界存档的 `sendCommandFeedback=false`，新增**一次性纠偏**：升级后首次启动若判定为无需静默，会自动恢复为 `true` 并落盘标记，之后不再干预。

- **实现与样式规范**：
  - 设置持久化于 `instances/<instanceId>/scrolls/settings.json`，与实例严格绑定；
  - 新增 REST 接口 `GET /api/scrolls/settings` 与 `POST /api/scrolls/settings`；
  - 对话框按钮、选项卡片与状态卡全部使用**全局主题变量**（`--c-surface` / `--c-border` / `--c-text-*`），完整支持亮色与暗色主题；
  - 入场动画（逐项上浮 + 弹性缓动、单选圆点缩放）与 `modal-fade` 过渡统一，并适配 `prefers-reduced-motion`；
  - 新增中英文双语词条（`scrolls.sys_*` / `scrolls.feedback_*` 系列）。

## [2.6.3] - 2026-10-16

### 🏷️ 项目正式更名：全面品牌升级为 4YPanel

- **项目全面更名与独立品牌确立**：
  - 项目正式由 `MC Web Panel`（`mc-web-panel`）全面更名为 **4YPanel**；
  - 官方 GitHub 仓库及主页全面迁移至：[https://github.com/4YStudio/4YPanel](https://github.com/4YStudio/4YPanel)；
  - 服务端控制台启动横幅（Startup Banner）、版本标识（`4YPanel v2.6.3`）、系统在线更新检查接口及 User-Agent 统一规范为 `4YPanel`；
  - 二进制单文件打包分发脚本（`build.js`）产物前缀规范更新为 `4YPanel-...`；
  - Web 前端界面标题、侧边栏品牌字样、中英文双语语言包（`i18n.js`）及外部文档直链全面同步更新；
  - 2FA 两步验证（TOTP）签发机构标识由 `MC-Panel` 更新为 `4YPanel`；
  - `README.md` 全面更新，并在中英文双语介绍顶部明确标注曾用名（原名 `MC Web Panel` / `mc-web-panel`），保障老用户平滑过渡。

### 🔑 账号与安全管理增强：控制台密码重置与 2FA 应急恢复

- **服务端命令行账号运维套件全面落地**：
  - 新增 `reset-password [用户名] [新密码]`（别名 `set-password` / `passwd`）：
    - 支持一键重置主管理员或指定子账号密码；
    - 未指定密码时，系统自动生成 12 位高强度安全随机密码并友好输出；
    - 严格密码长度校验（$\ge 6$ 位），若输入了不存在的用户则友好列出系统内已有账号辅助排查；
  - 完善 `reset-2fa`（别名 `reset`）：重新生成两步验证（2FA）密钥与标准 OTPAuth 扫码 URI；
  - 新增 `disable-2fa`（别名 `clear-2fa` / `off-2fa`）：在手机验证器丢失等突发情况下，支持在服务器控制台彻底关闭 2FA 直登应急；
  - 引入磁盘动态同步机制（`syncAuthConfigFromDisk`），在面板运行期间重置密码或 2FA 无需重启服务，新凭据在 Web 端即刻生效。

- **Web 登录界面重置引导指引**：
  - 登录卡片（账号密码与 2FA 视图）新增 **“忘记密码或丢失 2FA？”** 引导入口；
  - 提供卡片式终端重置操作指引，清晰展示服务器控制台命令并提供**一键复制**功能。

## [2.6.1] - 2026-10-15

### 🛠️ 插件服（Paper / Purpur / Spigot）深度兼容性修复与地图插件三维度多文件夹重构

- **日志与玩家名称 ANSI 转义序列 / 货币符号编码污染彻底修复**：
  - **高保真 ANSI 终端渲染与全链路编码兼容（保留现代彩色特性，不砍功能）**：
    - **拒绝剥离功能，全面增强解析兼容性**：保留现代 Paper / Purpur / Spigot 服务端原生高保真 ANSI 彩色控制台（JLine3 / Log4j2 原生支持）；
    - **前端 `formatLog` 全功能 ANSI 解析引擎**：
      - 完整支持 16 标准色、256 扩展色、24-bit RGB 真彩色模式；
      - 完整支持粗体（bold）、斜体（italic）、下划线（underline）、删除线（strikethrough）及暗淡等样式；
      - 自动识别并归一化环境误编码的 `¤[...m` / `§[...m` 为标准 ANSI 格式，无损高保真还原彩色列印；
      - 严格管理 active span 与安全闭合，消除残余乱码并保留关键标签（`[INFO]`、`[WARN]`、`[ERROR]`、`[系统]`、`[诊断]`）高亮。
  - **后端管道层纯净玩家名提取与容错清洗**：
    - 针对 `/list`、`joined the game`、`left the game` 等生命周期提取逻辑，实现 `stripAnsiAndColors` 与 `sanitizePlayerName`；
    - 从源头上剥离 ANSI、伪转义符及称号中括号，杜绝乱码污染 `onlinePlayers` 集合；
    - 确保前端与后端的玩家管理操作（OP、踢出、封禁、传送、白名单、卷轴绑定等）下发的指令参数均为 100% 干净合法的玩家名，恢复所有玩家功能。
  - **控制台前导斜杠 `/` 自动兼容**：
    - 针对在面板控制台输入带 `/` 的指令（如 `/tp`、`/op`），后端执行时自动剔除前导 `/`，彻底解决 Paper 插件服控制台误报 `Unknown command. Type "/help" for help.` 的问题。
  - **玩家背包查询深度容错**：
  - **服务端进程启动调度修复与核心 Jar 自愈探测**：
    - 修复在启动服务端时由于 `hasRunScript` 变量缺失引起的 `ReferenceError: hasRunScript is not defined` 异常；
    - 补齐跨平台（Windows / Linux）对 `run.bat` 与 `run.sh` 的正确环境调度；
    - 提升对 Paper / Purpur / Spigot 等核心 Jar 名称的自愈探测兜底能力，杜绝文件名微小差异导致的启动失败。

- **服务器地图插件（`mc-panel-plugin-map`）v1.3.1：多世界独立三文件夹与新版嵌套目录全面支持**：
  - **独立三文件夹架构自适应探测**：
    - 原生兼容 Bukkit / Paper / Spigot 插件服将三个维度拆分成三个独立顶层文件夹的架构：
      - 主世界（Overworld）：`<levelName>` 或 `world`（支持 `region/` 及 `dimensions/minecraft/overworld/region`）；
      - 下界（Nether）：支持 `<levelName>_nether`、`world_nether`（包含 `DIM-1/region` 或根 `region/`），以及单目录嵌套 `DIM-1/region`；
      - 末地（The End）：支持 `<levelName>_the_end`、`<levelName>_end`、`world_the_end`、`world_end`（包含 `DIM1/region` 或根 `region/`），以及单目录嵌套 `DIM1/region`。
    - 引入动态目录模糊扫描备选机制，任何不规则命名的多世界目录均能自适应命中，彻底解决地图插件在插件服直接报废或无法读取下界/末地的问题。
  - **玩家数据深层目录兼容**：
    - 兼容读取 `world/playerdata`、`world/players/data`、`<levelName>/playerdata` 及 `<levelName>/players/data` 等深层路径，确保离线玩家位置与背包数据不丢失。
  - **玩家所在维度双向归一化**：
    - 增加 `normalizeDimension` 模块，自动将 Bukkit 插件服输出的裸维度名（如 `world`、`world_nether`、`world_the_end` 或整数 `-1, 0, 1`）统一映射为标准命名空间，确保玩家雷达在各维度无缝追踪与准确呈现。
  - **多世界插件与自定义维度动态发现与前端异步装载**：
    - 新增 `/dimensions` 路由，动态枚举实例目录下所有世界（包括 Multiverse-Core 等多世界插件创建的独立世界）并计算已生成区块计数；
    - 地图前端组件 `MainView.js` 改造为响应式动态维度切换，支持各维度区块徽标展示、专属图标及切片高度自适应；
  - **插件市场与分发包同步更新**：
    - 重新编译打包发布 `docs/plugins_shop/mc-panel-plugin-map.zip` 至 `v1.3.1`，并同步更新 `docs/plugins_shop/plugins.json`。

## [2.6.0] - 2026-10-12

### 🚀 全架构原生支持：官方原版（Vanilla）与现代插件服（Paper / Purpur / Spigot）深度适配与生态重构

- **全架构官方原版（Vanilla）与现代插件服（Paper / Purpur / Spigot）安装与引导支持**：
  - **Mojang 官方 Version Manifest v2 API 接入**：直连 Mojang 官方清单，自动拉取 Release / Snapshot 版本并解析独立单 Jar 原版服务端下载通道，安装流程一键到位，无需任何第三方启动器或外部加载器。
  - **PaperMC v3 API 与 Purpur v2 API 深度适配**：内置 PaperMC 与 Purpur 官方构建 API 解析引擎，支持实时动态获取最新稳定构建版本（Latest Build）并流式下载安装。
  - **自定义核心与 Spigot 架构支持**：支持本地选择或上传自定义预编译的 Spigot 及其他插件服务端 Jar，智能识别核心类型并建立标准运行环境。
  - **安装向导与实例创建器全面升级**：设置向导（Setup Wizard）与实例管理（Instance Manager）第一步核心架构选择升级为三维矩阵：**模组服（Fabric / Forge / NeoForge）**、**插件服（Paper / Purpur / Spigot）** 与 **官方原版服（Vanilla）**。
  - **自动化初始化与 EULA 协议守护**：针对插件服与原版服，安装及初始化流程自动写入 `eula=true`，彻底规避首次启动被 Minecraft 进程主动终止的体验痛点。

- **本地插件 Jar 解析引擎与物理目录动态隔离**：
  - **轻量级零依赖 `plugin.yml` 流式解包与 YAML 解析器**：在后端实现基于 `adm-zip` 的轻量流式解包与纯原生 Safe YAML 解析引擎，毫秒级提取本地插件 Jar 的核心元数据（名称、版本、描述、作者、主类、API 版本及依赖列表）。
  - **插件与模组文件目录智能隔离**：
    - **官方原版服 (Vanilla)**：不支持第三方扩展代码，后端 API 与前端界面智能屏蔽扩展管理入口；
    - **现代插件服 (Paper / Purpur / Spigot)**：自动指向实例根目录下的 `plugins/` 目录，管理 `.jar` 插件扩展；
    - **模组服 (Fabric / Forge / NeoForge)**：严格保持原有 `mods/` 目录逻辑，杜绝文件目录混淆与误写入。
  - **原子级启用/禁用机制**：插件状态切换支持无损原子重命名（`.jar` 与 `.jar.disabled`），并同步支持物理删除、批量启禁用与即时重载。

- **Modrinth 浏览器扩展：模组与 Bukkit/Spigot/Paper 插件双生态打通**：
  - **多架构生态自适应识别**：对接 Modrinth API 时，若当前实例为插件服，查询自动切换为 `project_type:plugin`，分面过滤器自动限定 `facets=[["project_type:plugin"],["categories:paper","categories:purpur","categories:spigot","categories:bukkit"]]`；若为模组服则保持 `project_type:mod` 与加载器匹配；原版服则友好呈现提示并自动禁用下载操作。
  - **一键下载目标目录动态分流**：根据当前实例架构类型，下载任务自动写入正确的 `plugins/` 或 `mods/` 目录，彻底杜绝插件误入模组目录或模组误入插件目录的致命错误。

- **前端 UI/UX 全链路多架构智能自适应**：
  - **侧边栏（Sidebar）动态响应**：根据当前选中的实例核心类型，动态将“模组管理”与“Modrinth 市场”自适应切换为“插件管理”与“Modrinth 插件市场”；原版服则自动精简隐藏，保持干净清爽的界面。
  - **Server.properties 可视化配置增强**：自动适配各核心专属字段，原版服与插件服新增专属配置建议与字段提示。
  - **国际化（i18n）全面扩容**：中英双语下全面补齐插件管理、原版服、Paper/Purpur、Spigot 核心状态及相关操作反馈文本。

- **模组服（Fabric/Forge/NeoForge）100% 零破坏向下兼容**：
  - 现存所有 Fabric、Forge、NeoForge 模组服实例无需任何数据迁移或配置重写，启动即自动映射原有架构；
  - 卷轴系统（Scrolls）、控制台 WebSocket、备份系统、玩家管理、FRP 穿透等核心模块在原版服与插件服上实现零侵入无缝协同。

### 📦 资源下载插件（Modrinth）全面重构：多生态覆盖、必要前置递归解析与联动自动安装

- **从“模组下载”到“资源下载”：全面拓展四大资源生态与架构智能路由**：
  - **四大资源分类全面覆盖**：插件更名为“资源下载”，打破单一模组限制，全面覆盖**插件 (Plugins)**、**模组 (Mods)**、**数据包 (Datapacks)** 与 **资源包 (Resource Packs)** 四大生态。
  - **核心架构智能自动预选**：进入插件时，根据当前实例核心类型（Paper/Purpur/Spigot 插件服、Fabric/Forge 模组服）自动预选并匹配对应生态；若为官方原版服（Vanilla）则居中显示友好提示，说明原版服不加载第三方插件与模组，并提供前往服务器设置一键切换架构及只读预览入口。
  - **底层类型推导算法重构（修复所有资源全显示“模组”的问题）**：
    - **根因剖析**：Modrinth API 底层大部分资源的 `project_type` 原始字段均为 `mod`，此前直接读取该字段导致在插件、数据包分类下卡片仍然全部错误展示为“模组”；
    - **修复实现**：基于当前选中的分类模式、资源分类标签库（如 `paper`, `spigot`, `folia`, `fabric`, `datapack`, `resourcepack` 等关键词）重构类型推导算法（`resolveResourceType`），确保卡片与弹窗中插件、模组、数据包、资源包标签 100% 精准对应。

- **必要前置模组/插件递归解析与防死循环机制**：
  - **严格过滤必要依赖（Required Dependencies）**：下载模组/插件版本时，深度解析版本依赖关系，严格仅筛选 `dependency_type === 'required'` 的必要前置，自动忽略可选（`optional`）或冲突（`incompatible`）项。
  - **深层嵌套前置依赖（前置的前置）递归解析**：支持多层依赖递归追踪（例如 A 依赖 B，B 依赖 C），按拓扑排序自动构建正确的依赖安装顺序（先装底层依赖 C，再装依赖 B，最后安装目标 A）。
  - **双重缓存与深度阈值防死循环防护**：
    - 维护 `visitedProjects` 与 `visitedVersions` 双重 Set 缓存，在递归遍历前提前记录，彻底拦截 A ⇋ B 环形依赖或重复依赖项；
    - 设立最大递归深度上限（`depth > 8`）作为绝对安全网，杜绝极端情况下的无限递归与死锁；
  - **插件生态（Plugin）同步全面支持**：Modrinth 上的插件同样完全适配此依赖解析引擎，解析出的插件依赖将自动部署至服务端的 `plugins/` 目录。

- **实例已安装资源智能检测与选择性安装**：
  - **已安装资源多维度检测扫描 (`/installed`)**：服务端自动结合当前实例的 `.mc-panel/installed-resources.json` 记录，以及 `mods/`、`plugins/`、`world/datapacks/`、`resourcepacks/` 等目录下的物理文件（解析 `fabric.mod.json`、`plugin.yml`、`quilt.mod.json` 及文件名规范），建立当前实例的 Project ID、Slug、Mod/Plugin ID 与文件名索引库。
  - **智能跳过已存在的前置依赖**：解析出必要前置后，若检测到当前实例已经安装了该模组/插件，系统自动将其标记为跳过项（`skippedDependencies`），绝不重复下载；仅将尚未安装的缺失依赖加入安装队列。

- **现代化【前置依赖联动安装】弹窗与批量部署交互**：
  - **状态感知的一键安装流**：点击“一键安装此版本”时，按钮即时切换为加载状态并提示“正在分析前置依赖...”；
  - **无依赖极速直装**：若无未安装的必要前置，无需弹窗打扰，秒级直接下载部署；
  - **依赖联动安装弹窗**：若检测到未安装的必要前置，自动唤起现代化弹窗：
    - 顶部直观提示已自动检测并跳过的已安装前置依赖；
    - 清单清晰展示每个待安装依赖与目标版本的文件名、文件大小及实时下载状态（`等待安装` ➔ `正在下载部署...` ➔ `安装完成`）；
    - 支持一键依序批量下载安装，部署完成后即时同步已安装缓存并弹出操作回执。

- **列表卡片已安装状态提示（已安装绿色徽章）**：
  - 资源列表卡片在右上角为当前实例已安装的资源自动打上醒目、高质感的绿色徽章：  
    `<span class="badge bg-success text-white"><i class="fa-solid fa-circle-check me-1"></i>已安装</span>`；
  - 无论是模组、插件、数据包还是资源包，服主浏览列表即可直观获知安装状态；通过面板一键下载完成后，徽章状态即时响应联动更新。

- **资源下载移动端体验深度重构与黑暗模式背景修复**：
  - **横向平滑滚动分类胶囊条**：移动端分类标签采用无滚动条平滑横向滚动胶囊组，告别挤压换行；
  - **现代底部抽屉筛选器（Bottom Sheet Drawer）**：移动端点击“筛选”自动滑出具有触控手柄的现代化底部抽屉面板，集成平台、游戏版本、分类等高级筛选控件；
  - **修复黑暗模式抽屉背景全透明穿透 Bug**：根除 `[data-bs-theme="dark"] .bg-body { background: transparent !important; }` 导致的抽屉背景全透明问题，显式声明实心主题背景；
  - **移动端分段式详情弹窗**：详情弹窗在手机端提供“可用版本”与“说明文档”分段标签切换，默认直接呈现版本下载列表，大幅缩短移动端安装链路。

### 🎙️ 简单语音聊天（Voicechat）插件移动端重构与原版/未安装拦截引导

- **官方原版服与未安装插件服友好拦截提示**：
  - 当当前所选实例为官方原版服（Vanilla）或未安装对应语音聊天模组/插件的插件服时，屏蔽配置界面，呈现类似“高级备份”的友好未安装拦截提示页面，指导服主一键前往资源下载或服务器设置切换架构，避免误导。
- **移动端头部响应式重构**：
  - 解决移动端头部状态卡片在窄屏下标题与核心架构信息截断与叠放错乱的问题，采用流式弹性排版自适应各种屏宽。

### 🛠️ 实例安装初始化闪烁修复与向导界面移动端重构

- **实例创建完成后闪烁回退 Bug 根治**：
  - **根因剖析**：安装向导点击完成时，`store.stats` 状态以及 `store.instanceList` 异步更新时序存在短暂抖动，导致路由和向导状态判定一度回退至未配置状态；
  - **修复实现**：严格规范化安装完成状态推进、实例选中与视图跳转时序，彻底解决短暂进入控制台后又闪回初始化界面的缺陷。
- **实例初始化向导（SetupWizard）移动端深度重构**：
  - 彻底重构移动端下沿用 PC 宽屏排版导致的指标数据、文字与卡片挤压重叠问题；
  - 升级为自适应 2+1 网格布局、单列选择卡片与全宽一键安装按钮，触控操作体验大幅提升。

### 🌐 国际化（i18n）全面扩容与异常字符修复

- **乱码与硬编码异常字符修复**：彻底清理部分界面中遗留的未翻译字段、多语言重复键值与硬编码异常字符；
- **资源下载与依赖解析多语言全覆盖**：中英双语下全面补齐资源下载四大分类、前置依赖联动安装、已安装标签、跳过提示及状态回执等各项国际化文案。

### ⚡ 运行时内存与物理资源占用深度优化（RAM / RSS / Heap 极致压减）

- **Sharp 原生 C++ (libvips) 缓存严格收敛**：
  - 将 Sharp 默认 50MB 原生内存缓存与多核工作池配置重构为 `sharp.cache({ memory: 5, files: 5, items: 10 })` 与 `sharp.concurrency(1)`，直接将 libvips 物理驻留内存（RSS）削减 90%，立省 35~45MB 系统物理内存。
- **大文件分片合并流式背压控制（彻底根治大文件上传 OOM 崩溃）**：
  - 将原分片上传合并中通过循环执行同步 `readFileSync` 连续累积写入的方式，重构为基于 `fs.createReadStream` + `readStream.pipe(writeStream, { end: false })` 的流式管道，受 Node.js 背压（Backpressure）严格控制；
  - 无论合并 1GB 还是 10GB 的超大地形与备份归档，内存峰值始终锁死在单切片大小（< 10MB），彻底终结高并发或大文件合并引发的 V8 堆内存溢出宕机。
- **全局 Map 限容与 LRU 淘汰机制（BoundedMap）**：
  - 抽象实现轻量高效的 `BoundedMap`（继承自 Map，利用插入顺序在超出容量上限时 O(1) 淘汰最早键值）；
  - 对 `modMetadataCache`（限 120 项，含 Base64 图标）、`pluginMetadataCache`（限 120 项）与 `fileHashCache`（限 300 项）进行容量封顶，杜绝长期运行堆内存无限泄漏与大 Base64 图标挤占垃圾回收。
- **日志缓冲区（`logHistory`）批量平滑裁剪**：
  - 将原先每行 push 均触发 `shift()` 导致的频繁万级数组元素复制与内存平移，优化为批量缓冲溢出机制（每溢出 100 行才执行单次批量 `splice(0, length - MAX_LOG_HISTORY)`），降低 99% 的数组重排开销与 V8 Minor GC 抖动。
- **AdmZip 物理扫描缓存与零解压优化**：
  - 在 `mc-panel-plugin-modrinth` 资源扫描中引入 `jarMetaCache = new BoundedMap(500)`（键为 `fullPath:mtimeMs:size`）；
  - 仅在文件物理属性发生变更时才调用 `new AdmZip` 解析元数据，未改动 Jar 包直接秒级复用缓存，杜绝遍历上百个模组时重复解构 Central Directory 造成的瞬时数百兆堆内存申请与 CPU 飙高。
- **轻量单进程模式支持（`--no-cluster` / `NO_CLUSTER=true`）**：
  - 增加 `--no-cluster` 启动参数及 `NO_CLUSTER` / `PANEL_SINGLE_PROCESS` 环境变量支持；
  - 针对 512MB / 1GB 内存的低配云服务器，可直接省去 Master 守护进程占用的约 45MB 底噪内存，并提供单进程专属安全退出守护与平滑重启保障。

## [2.5.5] - 2026-09-30

### 📝 高级文本编辑器界面呼吸感、弹性布局防挤压与搜索居中精准定位优化

- **顶部字号调节器（Font Size Control）视觉呼吸感与规整优化**：
  - **根因剖析**：此前使用了未定义的 Bootstrap 工具类（如 `px-1.5`、`py-0.5`），导致外层内边距实际为 0，图标、数字与单位紧贴圆角边框；且原生数字输入框在部分浏览器下渲染了挤压空间的上下箭头，视觉局促；
  - **修复实现**：定制专属 `.editor-font-size-control` 样式，统一高度至 31px（与相邻操作按钮一致），配置 8px 左右充足呼吸内边距与 6px 元素间距；隐藏原生 spin button 挤压，增加 hover 与 focus-within 主题色平滑高亮。
- **长文本排版下底部工具栏弹性挤压（Flex-shrink）彻底根治**：
  - **根因剖析**：当文件包含大量行数与字符时，容器缺乏严格的 `min-height: 0` 约束，且底部快捷符号键盘条（`.editor-mobile-symbols`）与状态栏（`.editor-status-bar`）未声明 `flex-shrink: 0`；Flexbox 算法在内容溢出时强行压缩底部栏，导致移动端符号键盘条只露出一小半被剪切截断；
  - **修复实现**：在 `.editor-toolbar`、`.editor-search-panel`、`.editor-mobile-symbols` 与 `.editor-status-bar` 上全链路追加 `flex-shrink: 0 !important;` 约束；为 `.editor-body` 配置 `flex: 1 1 0; min-height: 0 !important;` 并移除内联固定高度。无论文件多达数十万字，编辑区自适应弹性滚动，底部栏与顶部栏纹丝不动完整展示。
- **搜索跳转与行跳转精准垂直居中（基于 Mirror Div 镜像折行算法）**：
  - **根因剖析**：此前滚动位置依据粗暴的物理换行符 `split('\n').length - 5` 计算。在开启“自动换行”（Word Wrap）模式下，长行折行产生的视觉渲染行远多于物理行，导致计算出来的滚动高度大幅偏小；用户点击下一个匹配项后，高亮区域实际落在可视区域下方之外，必须手动“往下滑”才能看到；
  - **修复实现**：引入现代富文本编辑器标准的 **Mirror Div 镜像测量算法**（`scrollTextareaToCharIndex`）。完全克隆包含可用排版宽度（排除垂直滚动条）、字体、行高与折行规则（`pre-wrap` / `break-all`）的镜像容器，100% 精确获取字符绝对渲染像素高度（`marker.offsetTop`），并将目标匹配行**平滑对齐至编辑视口垂直正正中心**；行号栏滚动双向加固，搜索与行跳转一览无余。

### 📜 「单人快速跳过夜晚」官方卷轴 (fast-sleep v2.5.0) 核心交互与状态机修复

- **白昼自然降临实时侦测与倒计时自动终止**：
  - **根因剖析**：当倒计时设置为 10s 或 20s，单人或多名玩家同时在床入睡达到 100 刻（5 秒）时，Minecraft 原生机制已让天亮（`time < 12000`）。原逻辑无视世界真实时间依然盲目倒计时到底，并在倒计时结束时强行执行时间快进，导致逻辑混乱与体验割裂；
  - **修复实现**：倒计时循环中每秒通过 `time query daytime` 智能采样，一旦检测到白昼已自然降临（`ticks < 12000` 或 `>= 23900`），立刻提前退出倒计时、清理 ActionBar，并自动跳过快进阶段，直接平滑触发清晨祝福结算。
  - **配置参数扩容**：将 `scroll.json` 和 `index.js` 中的 `countdownSec` 上限由 10 秒提升至 60 秒，满足服主设置 10s、20s 等较长投票缓冲时间的需求。
- **床铺状态精准追踪与空床即时取消倒计时 (SleepTimer 机制与防抖守护)**：
  - **根因剖析**：
    1. Minecraft Java 版玩家实体 NBT 中并无 `Sleeping:1b` 标签（该标签仅存在于村民等生物上），玩家入睡状态由 short 类型的 `SleepTimer` 记录（0s 代表不在床，1s~100s 代表入睡中）。原先检测 `execute if entity @a[nbt={Sleeping:1b}]` 永远返回 `Test failed`，导致刚躺上床第 0 秒即被误判为“已离开床铺”而秒取消；
    2. 控制台日志回显包含自身发送的 `tellraw` 提示文本中含有 `!sleep`，旧正则宽松匹配误将其判定为控制台发起入睡，导致倒计时被莫名减扣；
    3. 控制台默认以世界出生点坐标执行 `playsound`，当玩家离出生点较远时产生 `The sound is too far away to be heard` 且玩家听不到声音。
  - **修复实现**：
    1. **原生 `fs_sleeptimer` 记分寄存器**：通过 `execute as @a store result score @s fs_sleeptimer run data get entity @s SleepTimer` 结合 `@a[scores={fs_sleeptimer=1..}]` 精准检测是否有玩家在床；
    2. **安全缓冲与防抖状态机**：入睡启动倒计时的第 0 秒设立安全豁免保护，第 1 秒起开始检测；必须连续 2 次（持续 2 秒无人躺床）且世界仍为黑夜时才判定为起身取消，彻底杜绝秒取消与误取消；
    3. **控制台指令防误触过滤**：严格剔除所有命令回显、tellraw 文本及广播标识，避免自发自收导致倒计时被扣减；
    4. **全服玩家精准定位音效**：将所有 `playsound` 重构为 `execute as @a at @s run playsound ... master @s ~ ~ ~`，确保无论玩家在何处均能在耳边清晰听到钟声与破晓音效。
- **聊天栏富文本点击交互重构（原版 /trigger 协议适配）**：
  - **根因剖析**：原聊天栏按钮使用 `{ action: 'run_command', value: '!sleep' }`，但 Minecraft 1.19+ 原版客户端会严格限制 `run_command` 必须以 `/` 开头，且普通非 OP 玩家无权执行未注册的自定义命令，导致在聊天栏点击 `[✔ 我也入睡]` 或 `[✖ 我要熬夜]` 完全无反应；
  - **修复实现**：采用 Minecraft 官方专为无 OP 权限玩家交互设计的 `trigger` 机制：
    - 启动时自动注册 `scoreboard objectives add fs_sleep trigger` 和 `scoreboard objectives add fs_nosleep trigger`；
    - 在玩家入场及每次入睡广播时，通过 `scoreboard players enable @a fs_sleep` 为所有玩家激活触发权限；
    - 聊天栏按钮指令改为 `/trigger fs_sleep` 与 `/trigger fs_nosleep`；
    - 在 `onLog` 中精准捕获原版服务端返回的 `Triggered [fs_sleep]` 与 `Triggered [fs_nosleep]` 回执，无缝执行入睡与熬夜否决；
    - 同时保持对后台控制台及聊天栏直接输入 `!sleep` / `!nosleep` 的向下兼容。
- **官方市场同步分发**：
  - 同步更新 `default` 模板与运行实例的配置；
  - 重新压制官方分发包 `docs/scrolls_shop/fast-sleep.zip` 并刷新 `docs/scrolls_shop/scrolls.json`。

### 🐛 全局任务进度弹窗状态生命周期与文件显示 Bug 修复

- **全局任务状态生命周期统一重置与数据隔离 (`resetTask`)**：
  - **修复历史残留文件名污染新任务的 Bug**：
    - 根因分析：`store.task` 是全局单例，此前模组或普通文件上传完成后未彻底重置全部字段，`fileName` 仍保留在内存中。当启动“系统更新”或“版本切换”等无文件名/其他文件任务时，弹窗错误渲染了上一轮操作遗留的模组文件名（如 `4YMusic-1.0.1.jar`）；
    - 在 [`store.js`](file:///home/henvei/文档/云语软件中心相关开发/mc-web-panel/public/js/store.js) 规范化 `store.task` 默认结构，并导出 `resetTask()` 全局重置函数；
    - 在 [`ProgressModal.js`](file:///home/henvei/文档/云语软件中心相关开发/mc-web-panel/public/js/components/ProgressModal.js) 的 `<Transition>` 上监听 `@after-leave` 事件，弹窗动画彻底退场后自动执行 `resetTask()`，杜绝任何状态跨任务泄露。
- **文件与模组上传即时设置处理文件名**：
  - **修复上传初期与快速传输时不显示正在操作文件名的缺陷**：
    - 在 [`ModsManager.js`](file:///home/henvei/文档/云语软件中心相关开发/mc-web-panel/public/js/components/ModsManager.js) 与 [`FileManager.js`](file:///home/henvei/文档/云语软件中心相关开发/mc-web-panel/public/js/components/FileManager.js) 中，从第 0 秒初始化及每个文件/切片发起请求前，立即同步设置 `store.task.fileName`，消除等待 `onUploadProgress` 回调前的文件名空白期。
- **面板备份上传进度与文件名统一呈现**：
  - 在 [`PanelBackup.js`](file:///home/henvei/文档/云语软件中心相关开发/mc-web-panel/public/js/components/PanelBackup.js) 中修正文件名赋值至 `store.task.fileName`；大文件分片与普通上传均接入全局进度弹窗，直观呈现传输文件名与进度百分比。
- **系统更新下载资产文件名全链路贯通**：
  - 后端在匹配到发布资产时将真实文件名（如 `mc-web-panel-linux-x64-v2.5.5`）存入 `systemUpdateState.fileName`，并通过 Socket 事件广播；前端实时展示当前正在下载更新的面板二进制包名。

## [2.5.3] - 2026-09-25

### ✨ 高级文件编辑器重构扩展、移动端深度适配与本地模组元数据深度解析

- **模组管理器（ModsManager）本地模组元数据深度解析与官方图标展示**：
  - **模组 jar 文件深度原生解析引擎 (`parseLocalModJar`)**：
    - 针对 Modrinth 搜不到或未收录的模组（不再显示默认黑块图标与无名状态），后端直接开箱解包流式读取 jar 文件内置的官方清单元数据；
    - **全架构全加载器覆盖**：全面兼容 Fabric (`fabric.mod.json`)、Quilt (`quilt.mod.json`)、现代 Forge / NeoForge (`META-INF/mods.toml`、`META-INF/neoforge.mods.toml`)、经典 Forge (`mcmod.info`) 以及 `META-INF/MANIFEST.MF`；
    - **Logo 原生提取与内联呈现**：自动解析模组图标文件路径（支持根目录或 `assets/<modid>/` 等各路径层级），直接提取并编码为 Base64 Data URL 图标，开箱即览；
    - **版本号智能提取与占位符穿透**：针对 Forge / NeoForge 中的 `${file.jarVersion}` 占位符，自动穿透检索 `MANIFEST.MF` 的 `Implementation-Version` 或文件名智能正则推导版本；
    - **多级内存缓存加速**：解析结果加入内存极速缓存，杜绝重复 I/O 解包损耗。
  - **模组详情模态框升级**：
    - 当模组未匹配到 Modrinth 详情时，优先展示本地解析出的真实官方 Logo、模组名称、版本号徽章、详细描述信息以及 Mod ID、加载器类型与文件大小；
    - 顶部标注“本地解析”徽章，解决以往第三方/自制/闭源模组在面板上完全没有信息和图标的尴尬。
- **文件管理器（FileManager）高级文本/代码编辑器全方位扩展**：
  - **查找与替换套件（Search & Replace Panel）**：
    - 支持快捷键 `Ctrl+F` 唤起搜索、`Ctrl+H` 唤起替换、`Esc` 快捷关闭；
    - **输入焦点守护**：搜索框输入文字时绝不强制夺取焦点，保障流畅连续打字；
    - 支持大小写敏感匹配（`Aa`）、全词匹配（`\b`）、匹配项总数与当前序号动态指示（如 `2 / 14`）；
    - 支持上一个（`Shift+Enter`）、下一个（`Enter`）、替换当前及全部替换（Replace All）；
    - 匹配定位时光标精准高亮选中，并自动平滑滚动视口到匹配文本所在行。
  - **代码与多配置格式化与智能美化（Format）**：
    - **JSON/JSON5 容错排版**：支持去除单行/多行注释、移除尾随逗号后规范化 2 空格缩进排版；
    - **Properties/INI 键值规整**：保留 `#` 注释，自动规范化等号两端排版与多余空白行；
    - **YAML/通用文本清理**：批量清理行尾空格与多余空行，当内容已是最佳规范时给出友好反馈。
  - **行号栏（Line Gutter）与视口平滑双向同步**：
    - 精确按行拆分与自适应渲染行号栏，行号不可选定（`user-select: none`）；
    - 滚动事件严格像素级平滑联动；
    - 支持点击任意行号瞬间跳转光标到该行。
  - **跳转指定行（Go to Line）与全局模态框统一**：
    - 彻底移除浏览器原生 `prompt()` 和 `confirm()`，统一采用面板专业模态框（`openModal`）输入行号与确认未保存关闭。
  - **视口自适应折行开关（Word Wrap）**：
    - 支持一键在“自动换行（pre-wrap）”与“保持原行宽（pre）”之间无缝切换。
  - **字体大小自定义自由调节（Font Size Input）**：
    - 采用紧凑数字输入器，支持用户直接键盘输入任意字号（10px ~ 40px）或上下微调，即时平滑响应。
  - **沉浸式全屏编辑模式（Fullscreen）**：
    - 一键展开全屏沉浸式代码编辑，覆盖整个视口，提升大段配置文件修改舒适度。
  - **底部专业状态栏（Status Bar）**：
    - 实时指示当前光标位置（`Ln X, Col Y`）、总行数、字符总数、换行符格式（`LF` / `CRLF`）与文件保存状态。
  - **移动端深度人体工学适配**：
    - **移动端专属快捷编程符号条（Mobile Symbols Bar）**：
      - 在手机/平板上编辑代码时频繁切换符号键盘极为不便；编辑器底部配备横向滑动快捷符号键盘条（`Tab` `{` `}` `[` `]` `(` `)` `"` `'` `:` `;` `=` `,` `.` `/` `\` `_` `-` `#` `<` `>` 等）；
      - 点击符号直接在当前光标处无缝插入，并智能保持 textarea 焦点与光标顺延；
      - `Tab` 键智能插入 2 个空格缩进。
    - **响应式紧凑布局**：
      - 工具栏在移动端自动弹性折叠排布，避免小屏幕溢出或挤压；
      - 软键盘弹出时自适应高度，防止文字输入区域被软键盘遮挡。
- **系统更新（System Update）后台异步化、网络断线恢复与安全重启防抖重构**：
  - **修复更新下载中偶发断线导致异常刷回实例列表的致命 Bug**：
    - 根因分析：原前端在 `socket.on('disconnect')` 时若更新弹窗处于激活状态，会盲目启动重启轮询并 `fetch('/')`；由于后台 Node.js 进程正在全速下载且进程完好，探针直接返回 200，触发前端强刷 `location.reload()`，页面重新初始化并重置回实例列表视图；
    - 状态机隔离守护：引入严格的状态守卫标志位 `isSystemUpdateRestarting`，只有在收到服务端明确推送的 `step === 'restarting'` 后才允许进入重启轮询，下载或解压阶段任何网络波动、Socket 断开重连均绝不误触发轮询与页面刷新；
  - **更新接口全面异步后台任务化**：
    - 将 `/api/system/update` 从长达数分钟的同步阻塞长连接改为即时响应式异步任务，彻底杜绝 Nginx 反向代理 60 秒超时、504 Gateway Timeout 以及前端 Axios 请求超时导致的弹窗中断；
    - 后端流式下载网络超时由 60 秒大幅放宽至 10 分钟（600000ms），保障低速网络环境下平稳完成大版本包下载；
  - **断线重连与页面刷新全自动状态恢复**：
    - 后端维护常驻更新状态机 `systemUpdateState`，并开放 `GET /api/system/update/status` 状态查询接口；
    - 前端在页面重新载入（`onMounted` / `postLogin`）以及 Socket 重连（`connect`）时主动同步更新任务，若检测到后台正在下载或准备重启，自动重新唤起任务进度弹窗，恢复进度条、下载速率、数据量展示及取消更新操作；
- **模组冲突解决弹窗（Conflict Modal）PC 端布局挤压变形修复与响应式样式补全**：
  - **修复由于缺少响应式断点类导致按钮在 PC 端通栏全宽并挤压变形的 Bug**：
    - 修复此前为了适配移动端在按钮上添加 `w-100 w-sm-auto`，而 Bootstrap 5 原生未包含 `w-sm-auto`，导致在 PC 桌面端被回退至 `w-100`（全宽 100%）并霸占整个卡片横向空间、将左侧模组文件名挤出可视区域、元数据逐字断行的缺陷；
    - 全局补充 `.w-sm-auto`、`.w-md-auto`、`.w-lg-auto` 响应式宽度实用类；
    - 重构卡片布局为 `.conflict-version-card` 与 `.conflict-keep-btn`：在 PC 端（`>= 576px`）按钮自适应文本宽度（`width: auto !important`，`white-space: nowrap`）并靠右垂直居中展示；左侧区域自适应伸展并清晰展示完整文件名；文件大小、修改时间与版本号等元数据横向规范排列（`column-gap-3` 与 `text-nowrap`），彻底消除逐字换行；在移动端（`< 576px`）则保持全宽通栏卡片底部按钮，兼顾大拇指触控。

## [2.5.2] - 2026-09-20

### 🐧 代码库 Linux 纯粹化与历史遗留 Windows 代码彻底清理

- **面向官方支持系统（Linux）的代码纯粹化**：
  - **路径与系统调用精简**：
    - `isPathInside`：移除 `win32` 平台不区分大小写的冗余分支，收敛为严格可靠的标准 Linux 路径安全判定；
    - `resolveJavaPath`：移除 `os.platform() === 'win32' ? 'java.exe' : 'java'`，统一收敛为标准 POSIX `bin/java`；
    - `Java 自动下载解压引擎`：移除多余的 Windows tar 解压判断、`java.exe` 路径拼接与 `chmod` 保护开关，直接使用统一高效的 `tar -xzf` 解压与赋权通道；
    - `系统 Java 探针`：移除 Windows `where java` 探针回退，统一使用精简标准的 `which java`；
    - `备份解压与还原权限修复`：移除 `process.platform !== 'win32'` 判定，统一对文件与脚本直接安全赋权；
    - `Forge / NeoForge 启动管道`：彻底清理 Windows 下的 `run.bat` 与 `cmd.exe /c run.bat` 调度分支，统一直接由 `/bin/bash` 调度执行 `run.sh nogui` 并写入 JVM 启动参数与赋予执行权限；
    - `版本自更新平台探测`：移除冗余跨平台三元表达式，收敛为统一的 `linux-${archStr}` 平台匹配与更新下载逻辑；
    - `Adoptium 镜像与环境诊断`：将平台类型识别统一收敛为 `'linux'`。
- **系统更新机制与 GitHub 代理极速下载重构**：
  - **版本号单一真相源（Single Source of Truth）**：彻底解决 `package.json` 与 `server.js` 双重版本硬编码脱节的痛点，`server.js` 启动时直接从 `package.json` 动态挂载 `APP_VERSION`，修改版本只需改动一处即可全系统生效；
  - **健壮语义化版本比较算法 (`compareSemver`)**：内置标准多段 SemVer 比较引擎，智能容错大写 `V`、小写 `v` 前缀及预发布后缀，杜绝版本号判定失真；
  - **GitHub 代理极速下载引擎优化（100KB/s $\to$ MB/s+ 质的飞跃）**：
    - **规避 CDN 脚本限速**：注入真实浏览器 `User-Agent` 与 `Accept-Encoding: identity`，彻底规避代理节点与 Cloudflare 对未知爬虫/默认 `axios` 的 100KB/s 强制 QoS 限速；
    - **流式背压保护**：采用专业 `Transform` 进度流替换原 `on('data')` 监听，保护 Node.js stream pipeline 不受干扰；
    - **1MB 磁盘高速缓冲**：为写入流配置 1MB `highWaterMark`，消除磁盘 I/O 对网络套接字窗口的背压卡顿；
    - **覆盖 S3 重定向代理**：升级 `applyGithubProxy` 自动识别 `s3.amazonaws.com` 与 Release 存储桶重定向，彻底根除 302 丢失代理问题；
    - **前端代理快捷列表更新**：在面板设置中新增香港节点 `https://hk.gh-proxy.org` 快捷选项。
- **打包构建系统 (`build.js`) 现代化精简与体积暴瘦（114MB $\to$ 63MB，立省 45%）**：
  - **消除双份 Node.js 运行时**：修复 caxa 默认打包宿主机 node 的缺陷，传递 `--no-include-node`，彻底消除安装包内双重 Node.js 的冗余，单项直接释放约 47MB 压缩体积；
  - **原生依赖多平台死代码裁剪**：在构建时自动清理 `bare-*` 等依赖包内部包含的 Android, iOS, macOS, Windows 等非 Linux 预编译二进制；
  - **高清验证码背景图高保真压缩**：将原本 4K~8K 超大壁纸优化为匹配面板比例的 760×480 Retina 规格，画质细腻的同时将图片总体积从 6.0MB 锐减至 856KB；
  - **移除 Windows 废弃构建逻辑**：移除 `isWin`、Windows `.zip` 压缩包处理、`node.exe` 提取与 `unzip` 命令分支，统一使用 Node.js 官方 `.tar.xz`；
  - 移除 stubMap 中多余的 `win-x64`、`win-arm64`、`macos-x64`、`macos-arm64` 预设，仅保留官方支持的 `linux-x64` 与 `linux-arm64` 目标；
  - 打包调用参数统一为 `{{caxa}}/node`；
  - 清理 `package.json` 中已废弃的 Windows PE 资源修改与图标转换依赖（`rcedit`、`resedit-cli`、`png-to-ico`）。
- **卷轴管理系统（ScrollEngine）更新与版本对比体验修复**：
  - **修复更新解析旧版本号丢失与空白缺陷**：修复卷轴上传解析接口（`/api/scrolls/upload`）中将内部 `record` 误当作清单对象读取 `existing.version` 导致版本号为 `undefined` 的缺陷；改由优先从内存 `record.manifest` 及物理磁盘 `readManifest` 提取完整元数据，确保已安装卷轴准确读取旧版本号与详情；
  - **前端版本渲染健壮化与容错**：新增 `formatVersion` 格式化工具函数，杜绝版本号丢失时仅显示单个 `v` 的尴尬排版，自动规范化大小写 `v` 前缀及未定义状态（如优雅保底）；
  - **版本降级与市场更新智能判定**：新增 `compareVersions` 语义化版本算法，更新模态框中自动检测并提示版本降级警告（`downgrade_warning`），同时规范卷轴市场中的版本比对逻辑。
- **面板设置界面（PanelSettings）卡片下拉菜单截断修复**：
  - **根除卡片容器溢出裁剪**：彻底移除 `.settings-card` 上的 `overflow: hidden` 属性，并将圆角规则精确应用至 `.settings-card-header` 与 `.settings-card-footer`，彻底解决 GitHub 代理预设“快速选择”等下拉菜单因超出卡片下边缘而被腰斩截断的严重视觉 Bug；
  - **视口自适应与安全滚动**：为“快速选择”按钮注入 `data-bs-boundary="viewport"`，下拉菜单配备固定安全最大高度（`max-height: 290px`）与优雅滚动条，并在卡片上配置相对定位与安全层叠层级（`z-index: 5`），确保在任何屏幕与缩放比例下均能完整舒展、绝不遮挡。
- **文档规范同步 (`README.md`)**：
  - 明确更新系统支持说明：官方开箱预编译发布仅支持 Linux (x64 / ARM64)，如需在其他操作系统运行，用户可克隆仓库稍作修改后自行从源码启动或打包。

## [2.5.1] - 2026-09-20

### ⚡ 控制台指令助手图形化配置 100% 全覆盖与移动端 UI 紧凑精致化重构

- **指令库扩充与指令模式全面打通**：
  - 指令库从 73 条扩充至 82 条，补齐常用指令及别名：`/tp`, `/xp`, `/tell`, `/w`, `/me`, `/perf`, `/jfr`, `/publish`, `/return`；
  - 打通 `tp` $\leftrightarrow$ `teleport`、`xp` $\leftrightarrow$ `experience`、`tell`/`w` $\leftrightarrow$ `msg` 的别名映射，彻底解决历史遗留的别名无法唤起配置弹窗的问题；
  - 在中英文双语字典中补齐所有新指令的描述与语法说明。
- **图形化参数配置弹窗（Schema）100% 全覆盖**：
  - 新增 37 个 Minecraft 指令图形化参数配置 Schema，涵盖：
    - **区域与方块操作**：`fill`（区域方块填充/空心/替换）、`clone`（区域建筑克隆/剪切）、`place`（生成原版自然结构/村庄/神殿）、`fillbiome`（区域生物群系批量修改）；
    - **实体、战利品与玩法**：`particle`（粒子特效）、`bossbar`（顶部血条/公告）、`item`（实体/装备槽位修改）、`loot`（战利品表生成/宝箱掉落）、`spectate`（附身旁观）、`ride`（实体骑乘与脱离）、`rotate`（实体朝向旋转）、`random`（随机数/掷骰）；
    - **服务器运维与调度**：`forceload`（区块常载保持）、`save-all`（存档保存与深度刷盘）、`save-off`/`save-on`（自动保存开关）、`stop`（安全关服）、`seed`（世界种子）、`list`（在线玩家列表及 UUID）、`help`（指令帮助手册）、`debug`（性能分析）、`perf`（专用性能采样）、`jfr`（Java 飞行记录仪）、`publish`（局域网联机）；
    - **红石、数据包与计分板系统**：`scoreboard`（排行榜/侧边栏计分板/玩家分数增减）、`data`（实体与方块 NBT 读写修改）、`tellraw`（彩色富文本公告）、`schedule`（延时定时任务）、`function`（执行 mcfunction 脚本）、`trigger`（自定义扳机）、`execute`（复合条件链式执行）、`return`（返回值控制）、`reload`（重载数据包与脚本）；
  - 所有 82 个指令均拥有量身定制的图形化对话框（表单输入、单选/多选下拉、智能预填、参数校验、指令实时拼装与执行），图形化参数配置覆盖率达到 100%。
- **移动端指令助手操作区域精致紧凑化重构**：
  - **杜绝按钮挤压折行与畸变**：右侧操作区强制 `flex-shrink-0`，左侧标题区自适应弹性收缩并限制最大宽度，防止长指令名挤占按钮；
  - **精致固定高度按钮**：“配置 / 填入”按钮统一定制高度 `24px`、内边距 `0 8px`、字体 `0.68rem`，并添加 `text-nowrap`，杜绝文字竖排（如“配”和“置”纵向折行）；
  - **黄色闪电快捷执行按钮正圆化**：闪电图标按钮定制为 `24px × 24px` 正圆（`rounded-circle p-0 d-inline-flex align-items-center justify-content-center`），彻底消除被拉伸为巨大椭圆的视觉瑕疵；
- **移动端指令助手关闭收起平滑动画与手势下扫支持**：
  - **修复无离开动画的根因**：移除原外部包裹层阻断动画的 `v-if`，将 `<Transition name="cmd-fade">` 与 `<Transition name="cmd-sheet">` 直接置于 Teleport 顶层，彻底恢复 Vue 3 Leave 离开动画触发；
  - **原生级平滑下落退出动效 (Native Bottom Sheet)**：
    - 展开时：从屏幕底端 `translateY(100%)` 平滑升起；
    - 关闭时：抽屉面板通过硬件加速（GPU will-change）向下滑出屏幕底端（0.26s cubic-bezier(0.32, 0, 0.67, 0)），黑色毛玻璃遮罩同步淡出（0.25s ease），彻底告别此前关闭时瞬间消失的生硬痛点；
  - **手柄与头部触摸手势下扫收起 (Swipe Down)**：在抽屉顶部抓手条与 Header 区域支持触摸下滑手势检测，手指在顶部轻轻向下轻扫（>25px）即可自然顺畅地收起指令助手。

## [2.5.0] - 2026-09-20

### 📱 移动端控制台统计卡片指示条分离与等高布局优化

- **指示条内外空间解耦与重构**：
  - **卡片内部**：将左右翻页的指示点条（Carousel Dots）移入各卡片内部底端，居中显示当前页状态（支持点击切换），与卡片内容融为一体；
  - **卡片外部**：卡片外侧下方仅保留独立的上下滑动收起手势滑块（Swipe Pill `━`），彻底解决二者上下重叠贴合、拥挤混淆的问题，操作感知清晰明确。
- **两张卡片绝对等高与空白彻底消除**：
  - 清理 CSS 样式覆盖冲突，修复“系统资源”卡片在移动端缩水变矮的根因；
  - 新增 `syncCardHeights` 响应式高度动态同步引擎，确保移动端两张卡片无论何时切换高度完全一致；
  - 系统资源卡片内的 4 个资源仪表（CPU/RAM/SWAP/DISK）自适应纵向弹性撑满（`flex-grow: 1`），彻底消除卡片 2 底部大面积多余空白。
- **精简收起状态迷你条**：
  - 彻底移除收起状态迷你条右侧多余的 `[ ∨ 展开 ]` 按钮，单行信息更充盈易读，用户轻触迷你条任意位置即可直接平滑展开。
- **前端静态资源版本号递增防缓存**：
  - 同步递增 `style.css?v=2.4.7`、`app.js?v=1.5.6` 与 `Dashboard.js?v=2.4.5`，确保客户端自动获取最新界面逻辑。

## [2.4.9] - 2026-09-20

### 📱 移动端控制台统计卡片手势折叠与等高对齐重构

- **精简顶部冗余按钮**：
  - 彻底删除移动端控制台统计卡片顶部的“服务器信息 / 系统资源”切换按钮以及“收起/展开”按钮，释放宝贵的移动端纵向视口高度，让控制台界面更加紧凑整洁。
- **手势驱动平滑折叠与展开交互**：
  - **向上滑动收起**：在卡片下半区域或底部手势滑块向上滑动（Swipe Up）超过阈值时，自动触发高度缩小平滑折叠为迷你条状态（Mini Bar）；
  - **点击迷你条展开**：卡片处于收起状态时，轻触迷你状态卡片任意区域，即可平滑撑开恢复为完整统计卡片；
  - **底部手势把手与轮播指示器**：在卡片底部集成优雅的手势滑块把手（Handle Pill）与分页指示圆点，既支持直观的手势抓手感知，又支持点击指示点/把手快捷切换与收起。
- **两张卡片像素级等高对齐**：
  - 解决移动端水平轮播时“服务器信息”卡片比“系统资源”卡片更高、高度不一致产生落差感的痛点；
  - 通过 CSS flexbox `align-items: stretch`、`.stat-card { height: 100% !important; flex: 1; }` 以及两张卡片内部 2x2 网格弹性伸展（`flex-grow-1`），实现无论横向如何滑动，两张卡片高度严格齐平且内容自适应充盈。

## [2.4.8] - 2026-09-20

### 🚀 控制台指令助手“小白向”搜索引擎智能化重构

- **高频小白操作意图与口语化中文别名词库 (`COMMAND_ALIASES`)**：
  - 建立覆盖 67 类 Minecraft 常用指令的庞大中文别名与意图词库，彻底解决以往必须熟记英文指令名（如 `time`）才能搜出的痛点；
  - 小白腐竹输入任意常用中文词汇均可精准直达：
    - **时间/白昼**：`时间`、`修改时间`、`调时间`、`白天`、`黑夜`、`晚上`、`正午`、`午夜` $\rightarrow$ 自动匹配 `/time`；
    - **天气调控**：`天气`、`改天气`、`晴天`、`下雨`、`雨天`、`暴雨`、`停雨`、`雷雨`、`雷暴` $\rightarrow$ 自动匹配 `/weather`；
    - **游戏模式**：`模式`、`改模式`、`创造`、`生存`、`冒险`、`旁观模式`、`无敌`、`飞行` $\rightarrow$ 自动匹配 `/gamemode`；
    - **游戏规则**：`规则`、`修改规则`、`死亡不掉落`、`防爆`、`防苦力怕`、`生物破坏`、`时间流动`、`立即复活` $\rightarrow$ 自动匹配 `/gamerule`；
    - **玩家与背包管理**：`清背包`、`清空背包`、`经验`、`等级`、`xp`、`传送`、`tp`、`拉人`、`回家`、`坐标`、`踢人`、`封禁`、`解封`、`管理员`、`白名单`；
    - **常用服务器操作**：`给物品`、`发钻石`、`刷怪`、`召唤`、`杀死`、`自杀`、`伤害`、`药水`、`夜视`、`加速`、`附魔`、`锋利`、`保存`、`存档`、`关服`、`找村庄`、`定位`、`世界边界`、`毒圈`、`随机传送`、`rtp`。
- **中文汉字子序列容错匹配 (`isSubsequence`)**：
  - 突破传统连续子串匹配的局限，支持汉字相对次序智能容错：例如功能标题为“修改游戏时间”，搜索“修改时间”自动容错命中；输入“清背包”自动命中“清空玩家背包物品”。
- **多维动态相关度加权评分引擎 (Relevance Scoring)**：
  - 按指令名完全匹配 (10000) > 别名完全匹配 (4000) > 功能标题匹配 (3500) > 别名包含 (2000) > 详细描述匹配 (1800) > 预设选项命中 (1500) > 选中分类置顶 (+1000) > 语法模板 (300) 多层级加权打分，确保最匹配的指令永远排在第 1 位；
  - 容错支持带有斜杠前缀的输入（如 `/time`、`/tp`）以及空格多关键词联合检索（如 `时间 白天`、`gamerule 死亡`）；
  - 分类与搜索智能融合：在特定分类下搜索时自动全局匹配并优先置顶当前分类，杜绝“选错分类导致搜不到”的困扰。
- **参数预设智能联动 (Smart Option Pre-selection)**：
  - 在点击打开指令配置表单时，系统根据用户搜索关键词自动识别并预填目标选项，无需在长下拉菜单中反复翻找：
    - 搜索“白天”点击 `/time` $\rightarrow$ 时间值自动预设为 `白天 (day)`；
    - 搜索“死亡不掉落”点击 `/gamerule` $\rightarrow$ 规则项自动预设为 `死亡不掉落 (keepInventory)`；
    - 搜索“创造”点击 `/gamemode` $\rightarrow$ 模式项自动预设为 `创造模式 (creative)`；
    - 搜索“下雨”点击 `/weather` $\rightarrow$ 天气项自动预设为 `雨天 (rain)`；
    - 搜索“和平”点击 `/difficulty` $\rightarrow$ 难度项自动预设为 `和平 (peaceful)`；
    - 搜索“锋利”点击 `/enchant` $\rightarrow$ 附魔项自动预设为 `锋利 (sharpness)`；
    - 搜索“自杀”点击 `/kill` $\rightarrow$ 目标自动预设为 `自己 (@s)`。

### 🎨 控制台指令助手双端界面与交互精简

- **指令卡片中文主标题与动态匹配徽章**：
  - PC 端浮层与移动端抽屉列表均升级为显示直观易懂的中文功能主标题（如 `/time` 显示为 **修改游戏时间**）；
  - 命中间接别名或预设选项时，动态展示醒目的高亮徽章（如 `[别名: 白天]`、`[预设: 死亡不掉落]`），清晰解释命中原因。
- **精简“快捷发送”区域并扩充指令可视区域**：
  - 移除 PC 浮层底部的快捷发送栏（`cmd-pc-footer`）以及移动端快捷胶囊条，彻底消除冗余占用；
  - PC 端指令列表容器最大高度扩充至 `350px`，直接呈现更多指令卡片，大幅减少滚动频次。
- **移动端底部抽屉与触控体验**：
  - 移动端采用全屏半透明遮罩与底部平滑升起的 Action Sheet 抽屉形态（`cmd-mobile-wrapper`），支持单行分类水平轻扫与顶部触摸抓手。

### ✨ 单人快速跳过夜晚 (Fast Sleep v2.4.0) 原生事件驱动与交互升级

- **零轮询原版微型数据包架构 (Zero-Polling Datapack)**：
  - 彻底摒弃以往外部高频定时器 reset 计分板方案，根治控制台 `Reset [Sleep Tracker]` 频繁刷屏与客户端入睡镜头晃动抽搐的问题；
  - 卷轴自动部署原生数据包侦测器，基于原版 `minecraft:slept_in_bed` 触发器，在玩家上床瞬间 0 延迟毫秒级精准捕获。
- **全服聊天栏双向富文本互动**：
  - 玩家入睡瞬间向全服推送可点击交互的富文本消息：附带 `[✔ 我也入睡 (赞成)]` 与 `[✖ 我要熬夜 (否决)]`；
  - 支持其他玩家一键加速破晓或一键行使“熬夜否决权（Veto）”保留黑夜以继续刷怪。
- **沉浸式黎明盛典**：
  - ActionBar 动态时间倒计时、群星流转日出延时动画、自动清除暴雨雷电、清晨全服速度与活力 Buff。

### 🗺️ 服务器地图插件 (mc-panel-plugin-map) 移动端全方位适配与缺陷修复

- **图层层叠上下文彻底修复**：
  - 重构地图 DOM 渲染层级，将维度选择栏、坐标 HUD 与交互按钮的 `z-index` 提升至 800+，彻底解决维度切换组件被地图切片瓦片（ImageOverlay 400）遮挡无法点击的问题；
  - 增加手势穿透隔离，防止在手机屏幕上横划维度标签时误带动底层地图拖拽。
- **移动端专属：底部动作抽屉面板 (Bottom Action Sheet)**：
  - 玩家管理菜单与地图点击操作在移动端自适应切换为底部抽屉面板，彻底解决此前在手机小视口下菜单向右溢出屏幕以及向下截断“清背包/击杀/封禁”按钮的严重缺陷。
- **桌面端 4 向智能边界钳位**：
  - 引入 X 轴贴边防溢出与 Y 轴向上翻转算法，搭配滚动条保护，确保在任何屏幕分辨率下菜单始终 100% 完整可见。

## [2.4.6] - 2026-09-16

### 🚀 新特性与网络优化

- **面板监听地址 (Host) 全面支持自定义配置与多网卡绑定**：
  - **配置文件持久化存储**：主配置文件 `data/config.json` 正式引入 `"host"` 配置字段（默认值 `"0.0.0.0"`），允许面板绑定所有可用网卡（解决以往用户误以为面板只能监听 127.0.0.1、外部设备无法访问的问题）；
  - **多级生效优先级体系**：
    1. 命令行参数（最高优先级）：`--host <IP>`（例如启动时 `./mc-web-panel --host 127.0.0.1`）；
    2. 环境变量：`HOST` 或 `PANEL_HOST`，深度适配 Docker/Kubernetes 容器化部署；
    3. 配置文件：`data/config.json` 中的 `"host"` 键值；
    4. 兜底默认值：`"0.0.0.0"`；
  - **自动版本迁移兼容**：旧版本无 `"host"` 字段的配置文件在面板启动或保存时自动补充 `"host": "0.0.0.0"`，无缝平滑升级；
- **智能终端启动横幅与修改指引系统**：
  - 前后台（Foreground / Daemon）启动时自动调用 `os.networkInterfaces()` 扫描本机活跃网络接口，清晰展示：
    - **本地访问地址**：`http://localhost:<port>`；
    - **网络访问地址**：`http://<局域网IP>:<port>`；
    - **监听接口**：`<host>:<port>`；
    - **配置修改指引**：在控制台明确提示配置文件路径 `data/config.json`、Web 界面位置及 CLI 修改方式；
    - **安全防护提示**：当绑定为 `127.0.0.1` 时，主动输出“当前仅限本机访问，外部设备无法直连”及如何修改为 `0.0.0.0` 的指引；
- **CLI 命令行工具交互升级 (`host` / `port`)**：
  - 彻底解决以往 `host` 命令只能修改端口的混淆缺陷，升级为智能解析：
    - `./mc-web-panel host <IP>`：自动识别并更新监听地址；
    - `./mc-web-panel host <端口>`：兼容旧语法，自动更新端口；
    - `./mc-web-panel host <IP> <端口>`：一条命令同时更新监听地址与端口；
    - `./mc-web-panel port <端口>`：新增直观独立的端口修改指令；
  - `help` 帮助输出同步更新，新增 `--host` 与 `--port` 选项说明；
- **Web 控制台设置界面 (`PanelSettings.js`) 与 API 支持**：
  - 「面板设置」->「网络与服务配置」卡片中新增「监听地址 (Host)」表单项；
  - 提供 `0.0.0.0 (所有接口/允许远程)` 与 `127.0.0.1 (仅本机访问)` 快捷一键填充按钮；
  - 实时展示检测到的局域网访问地址徽标；
  - `GET /api/panel/config` 与 `POST /api/panel/config` 完备支持 `host` 校验与持久化存储；
- **命令行管理客户端 (`bin/cli.js`) 兼容增强**：
  - 自动感知 `config.host`，当设置为 `0.0.0.0` 时自动回退至 `127.0.0.1` 连接，保证 CLI 管理命令时刻可用。

## [2.4.5] - 2026-09-15

### 🛠️ 优化与修复

- **高级备份插件 (`mc-panel-plugin-backup-mod` v1.1.0) 架构重构与 Advanced Backups 模组全链路深度兼容**：
  - **独立完整专属后端架构**：为高级备份插件实现独立的后端控制路由与 Express 路由器，彻底剥离原先对“地图备份 (`backup-instance`)”的不合理耦合与路径混淆，提供 `/list`、`/status`、`/config`、`/save-config`、`/create`、`/reset-chain`、`/restore`、`/delete`、`/download` 全套标准化 RESTful API；
  - **模组多层级与多模式备份目录全量兼容**：
    - 针对 `AdvancedBackups` 模组将备份归档于 `<backup_path>/<world_name>/{differential,incremental,zips,snapshots}/*.zip` 的结构，实现智能动态探测；
    - 动态解析 `AdvancedBackups.properties` 中的自定义存储路径 `config.advancedbackups.path`（支持绝对路径与相对路径），并从 `server.properties` 提取主世界名 `level-name`；
    - 全面兼容扫描与识别四大备份模式：差量备份 (`differential` 全量基准 / 增量链部分)、增量备份 (`incremental` 全量基准 / 按序部分)、完整压缩包 (`zip`) 以及模组快照 (`snapshot`)，彻底解决旧版本备份列表恒为空的问题；
  - **智能链式安全回档 (Chain Deduction Restoration)**：
    - 严格遵循模组恢复规范：针对差量部分备份（`differential partial`），自动回溯推导并先提取最近的 `full` 全量基准，再叠加解压目标部分；
    - 针对增量部分备份（`incremental partial`），先提取基准 `full`，再按时间正序依次提取其间所有 partial 备份链，完美恢复世界状态；
    - **跨平台路径与安全性加固**：解压时自动将 ZIP 内的 Windows 反斜杠规范化为 POSIX 正斜杠，彻底根除 Linux 下解压成扁平反斜杠乱码文件的严重缺陷；增加严格的 Zip Slip 路径穿越防御，保障宿主机文件系统绝对安全；
    - **安全停机与自动当前存档保护**：回档时自动检测并安全关闭运行中的服务器，并将现有存档重命名备份为 `world_bak_<timestamp>`，回档全程通过 Socket.IO 实时推送解压步进与百分比；
  - **模组配置项 100% 完整支持与无缝热重载**：
    - 前端 GUI 扩展为六大标准配置组（基础设置、计划与频率、备份链管理、清理策略、日志与通知、存储与高级），全面支持 `chains.length`, `chains.compress`, `chains.smart`, `chains.maxpercent`, `purge.incrementals`, `frequency.shutdown`, `frequency.startup`, `logging.*` 等全量模组参数；
    - 支持 GUI 模式与原始文本代码模式无损双向切换，保留所有注释与排版；
    - 保存配置时若服务器正在运行，自动通过控制台发送 `backup reload-config`，无需重启即可立即生效；
  - **状态判定与快捷指令增强**：
    - `server.js` 补充检测 `config/AdvancedBackups.properties` 与 `backups/world/`，确保模组安装状态准时识别；
    - 前端提供“重置备份链 (`backup reset-chain`)”、“创建快照 (`backup snapshot`)”、“手动备份 (`backup start`)”等全套快捷操作；
  - **地图备份插件 (`mc-panel-plugin-backup-instance`) 路由规范化**：
    - 补齐直接路由与 `/panel/...` 别名映射，彻底理清“面板内置地图备份”与“模组高级备份”的职责边界，互不干扰；
  - **发布包构建与商店清单更新**：
    - 重新打包构建 `docs/plugins_shop/mc-panel-plugin-backup-mod.zip` (v1.1.0)，更新 `plugins.json`。

## [2.4.4] - 2026-09-13

### 🛠️ 优化与修复

- **单人快速跳过夜晚卷轴 (`fast-sleep` v1.3.0) 核心机制重构与全链路客户端静默**：
  - **调试日志管道接入与实时呈现**：修复 `scroll-engine.js`，将卷轴的 `logger.info/warn/error` 实时推送到面板控制台 `appendLog` 管道及日志文件中，彻底解决卷轴在面板控制台静默、无调试输出的问题；
  - **单次就绪生效机制（彻底消除无意义轮询与进服重复下发）**：
    - 因 Minecraft `/gamerule` 会直接写入世界持久化数据（`level.dat`）永久生效，彻底移除了原每 30 秒重复执行的 `schedule(30000)` 轮询定时器与玩家进服重设规则逻辑；
    - 新增 `ruleApplied` 状态守卫：仅在服务器已在运行中（`scroll.isServerRunning()`）或开服就绪完成（`scroll.onServerStart`）时执行一次；
  - **全链路自动静默客户端指令回显**：
    - 彻底根治 Minecraft 原版 `sendCommandFeedback true` 导致的客户端聊天栏频繁弹出 `[Server: 已将游戏规则playersSleepingPercentage设为1]`、`[Server: 已将xxx传送至...]` 等系统回显刷屏问题；
    - 服务端就绪进入 `running` 状态时，`server.js` 自动向进程写入 `gamerule sendCommandFeedback false\n`；
    - 卷轴引擎在 `handleServerStart` 中自动下发静默指令，并在上下文沙盒注入 `scroll.isServerRunning()` 与 `scroll.silenceCommandFeedback()` 辅助函数；
    - `fast-sleep` 与 `safe-world` 在执行原生规则或切换白昼天气（`time set day` / `weather clear`）前自动确保客户端回显关闭；
    - 玩家在游戏内的聊天栏恢复整洁清爽，面板网页控制台和日志文件不受任何影响，完整记录所有操作；
  - **全版本交互与成就监听**：健全玩家聊天快捷指令（`!sleep`、`!day`、`/sleep`、`睡觉`、`晚安`、`跳过夜晚` 等）与原版 `[Sweet Dreams]` / `[甜蜜的梦]` 进度及入睡日志捕获；卷轴卸载时自动恢复 `/gamerule playersSleepingPercentage 100`。

- **第三方皮肤账号（LittleSkin / Ely.by 等离线/外置登录）头像全链路兼容与智能优先级降级**：
  - **根因修复**：解决 `mc-heads.net` 接收到第三方账号时返回 HTTP 200 默认 Steve 头像导致后续 LittleSkin、Ely.by 等国内/国际主流第三方皮肤源被提前短路截断的问题；
  - **后端 `/api/avatar` 优先级链路重构**：
    - 重构最优请求顺序：`crafthead.net`（官方正版极速，不存在返回 404） → `littleskin.cn`（国内最大第三方皮肤站） → `skinsystem.ely.by`（国际主流第三方皮肤站） → `minotar.net`（正版备用源） → `mc-heads.net`（兜底源）；
    - 支持 `?refresh=1` / `?force=1` 强制绕过本地磁盘缓存重新拉取最新皮肤；
    - 自动清理 `data/avatar_cache/` 中被旧逻辑污染的默认 Steve 缓存图片；
  - **前端与地图联动降级**：前端 `Avatar.js` 及地图图钉 Marker 的 `onerror` 降级链路同步按该最优顺序排列，确保第三方账号玩家的个性化头像能 100% 正确呈现。

- **服务器地图插件 (mc-panel-plugin-map) 多维度支持、下界 Y 轴切片高度透视与跨维度传送修复 (v1.3.0)**：
  - **多维度地图获取与玩家维度显示**：
    - 修复后台玩家实体维度查询缺失问题，在定时器中补充 `data get entity <player> Dimension` 查询；
    - 修复维度 NBT 正则匹配：支持带双引号及命名空间（如 `"minecraft:the_nether"`、`"minecraft:the_end"`、模组自定义维度等）；
    - 增强 `getRegionPath`：兼容各类服务端核心（Vanilla/Fabric 的 `DIM-1`/`DIM1` 与 Paper/Spigot 的 `world_nether`/`world_the_end` 等）；
    - 彻底修复前端切换维度时 `resetView()` 误用 `panToPlayer` 将维度反向重置为主世界的恶性 Bug；
    - 新增当前维度暂无已生成区块的友好提示；
  - **下界地形透视：自定义 Y 轴切片高度选择器**：
    - 针对下界 Y=100~127 全为致密实心下界岩与基岩顶盖导致俯视图呈现一片红色岩壁的问题，在 `renderRegionToPNG` 中引入 `maxY` 切片高度；
    - 下界默认切片高度设定为 **`Y=76`**（直接穿透顶盖致密层，切入下界要塞、猪灵堡垒、主要活动层与岩浆海）；
    - `/render` 路由将瓦片缓存与并发锁按 `${instanceId}_${dim}_y${maxY}_${region}.png` 严格隔离，切换高度秒级换图且互不干扰；
    - `/safe-surface-y` 接口同步适配 `maxY`，在指定切片高度下方寻找可站立的实体表面；
    - 前端顶部维度工具栏新增 Y 轴切片高度下拉选择器，提供下界、主世界与末地的丰富预设（如岩浆海平面、深层板岩层等）；
  - **跨维度传送指令彻底修复**：
    - 修复因控制台默认上下文为主世界导致在下界/末地点击传送玩家误落回主世界的 Bug；
    - 传送执行函数全量改用标准跨维度语法 `/execute in <dimension> run tp <player> <X> <Y> <Z>`（随机传送同步改用 `/execute in <dimension> run spreadplayers ...`）；
    - 传送弹窗与确认框明确标识目标维度与安全坐标。

- **世界安全与防爆守护卷轴 (`safe-world` v1.1.0)**：
  - 增加 `ruleApplied` 守卫与单次就绪生效机制，避免重复执行；
  - 下发规则前执行 `gamerule sendCommandFeedback false`，保持客户端完全静默；
  - 重新打包发布至商店并更新索引。

- **官方插件与卷轴商店索引发布包同步构建**：
  - 重新打包发布 `docs/plugins_shop/mc-panel-plugin-map.zip` (v1.3.0) 并更新 `plugins.json`；
  - 重新打包发布 `docs/scrolls_shop/fast-sleep.zip` (v1.3.0)、`safe-world.zip` (v1.1.0) 并更新 `scrolls.json`。

## [2.4.3] - 2026-09-12

### 🛠️ 优化与修复

- **面板全局备份与系统还原全链路重构与加固 (彻底解决丢配置、丢文件、还原损坏)**：
  - **原生流式解压与权限软链无损还原**：重构 `extractBackupArchive`，优先调用系统原生 `unzip -qo`（自动重置 `UNZIP=''` 环境变量），原生保留所有 POSIX 0755/0644 权限与符号链接，避免将大文件读入 V8 堆内存造成 OOM；第二级智能降级至原生 `tar -xf`；第三级降级至 AdmZip 并从 entry.attr 恢复文件权限与符号链接，并在 Linux 环境下自动校验并修复 `data/java/**/bin/java` 的可执行权限；
  - **关键配置子目录全量打包**：彻底解决原备份仅打包 `data/*.json` 顶层文件导致 `appearance/`（外观主题）、`frp/`（内网穿透）、`scroll_storage/`（卷轴持久化存储）丢失的缺陷，全面打包所有子目录并排除临时缓存；
  - **世界安全刷盘与嵌套备份递归排除**：备份前向运行中的服务端发送 `save-off` 与 `save-all flush` 确保世界区块完整落盘；打包实例时严格过滤 `backups/` 目录与 `panel.log`，防止压缩包无限递归膨胀；
  - **Stream Pipeline 分片装配**：分片合并改写为基于 Node.js 流式管道 (`stream/promises pipeline`) 拼接，彻底解决大文件背压截断与末尾损坏；
  - **登录界面灾难恢复模式与多重别名路由**：
    - 修复登录界面因调用 `/api/backups/global/...` 导致 404 错误的问题，注册全套别名路由；
    - 改造 `requireBackupAccess` 鉴权中间件，支持携带 `x-admin-password` 在未登录状态下验证管理员密码执行灾难恢复；
    - 登录界面新增「灾难恢复 / 从备份还原」模式，支持查看待回档文件名与文件大小、动态上传进度展示与一键回档。

- **卷轴工坊：单人快速跳过夜晚 (`fast-sleep` v1.1.0) 与健康防沉迷守护 (`health-guardian` v1.1.0) 重构**：
  - **`fast-sleep` v1.1.0**：启动自动下发 Minecraft 1.17+ 原生规则 `/gamerule playersSleepingPercentage 1`（卸载自动恢复 100）；支持聊天输入 `!sleep`、`!day`、`睡觉`、`晚安` 快捷跳夜；支持原版 `[Sweet Dreams]` / `[甜蜜的梦]` 进度与中英文入睡日志；支持全屏大标题与破晓音效；
  - **`health-guardian` v1.1.0**：启动即刻通过 `scroll.getOnlinePlayers()` 同步当前所有在服玩家；使用 `scroll.storage` 持久化 `sessions`，离线重连连续累计时长；ActionBar + tellraw 私聊 + 拾取音效三重提醒；支持聊天栏输入 `!health`、`!防沉迷` 随时查询在线时长与下次提醒倒计时；
  - **卷轴引擎与生命周期增强**：`scroll-engine.js` 扩展 `sendMessage` 与 `playSound` 快捷接口；日志分发统一提供 `line` 与 `raw` 字段；在服务端状态切为 `running` 时触发 `onServerStart`，在 `stopping` 和进程退出时触发 `onServerStop`；
  - 重新打包发布 `docs/scrolls_shop/fast-sleep.zip` 与 `health-guardian.zip`，更新 `docs/scrolls_shop/scrolls.json`。

- **语音聊天插件 (Simple Voice Chat) 全方位配置适配与升级 (v1.1.0)**：
  - **状态判定与加载时序修复**：修复前端检查 `store.stats.hasVoicechat` 导致始终误判为“未安装模组”且拦截配置加载的严重问题，实现 `store.hasVoicechat` 与 `store.stats.hasVoicechat` 双向无缝同步；支持即使模组尚未启动也可一键强制打开配置；
  - **智能多路径嗅探与零 404 兜底**：
    - 后端增加多环境、多加载器配置文件自动探测（覆盖 `config/voicechat/voicechat-server.properties`、`config/voicechat.properties`、`plugins/voicechat/` 等路径）；
    - 若服务器尚未首次启动生成该文件，自动提供官方标准的默认配置模板（标明 `exists: false`），彻底消除 404 报错与 `# Error reading config` 页面覆盖异常；
    - 保存配置时自动创建对应父级目录，支持向后写入真实探测路径。
  - **全属性 GUI 配置模型重构**：
    - 废除原界面中与 Simple Voice Chat 不符的废弃字段；
    - 完整覆盖官方所有核心配置属性（网络连接、语音距离、耳语距离、广播范围、Opus 编码器、MTU 包大小、TCP 速率限制、群组开关、录音权限、旁观者通话、强制模组校验、原生动态库加速、多线程 Folia 支持等）；
    - 智能兼容 `max_voice_distance` 与旧版 `voice_distance` 别名映射；
  - **高保真双向转换引擎**：GUI 模式与文本模式切换或保存时，精确替换目标项并无损保留配置文件中的原版注释说明与结构；
  - **全量多语言国际化**：在宿主 `i18n.js` 中补齐所有语音配置项的中英文双语翻译。

- **认证管理插件 (EasyAuth) 数据库读取、Schema 适配与密码维护修复 (v1.2.0)**：
  - **解除前端挂载与刷新阻断**：修复前端因检查未初始化的 `store.stats.hasEasyAuth` 导致组件挂载时不调用 `loadUsers()`、界面锁定为“未安装模组”的缺陷；
  - **Linux 大小写与动态路径兼容查找**：
    - 优先解析 `config/EasyAuth/storage.conf`，读取自定义的 `sqlite-path` 与 `sqlite-table`；
    - 候选扫描全面兼顾 Linux 大小写敏感特性（同时支持 `EasyAuth/` 与 `easyauth/` 目录）；
    - 增加备用目录 `.db` 文件自动兜底探测。
  - **EasyAuth 真实表结构与 `data` JSON 列适配**：
    - 针对 EasyAuth 表中无独立 `password` 列、密码与鉴权数据存于 `data` JSON 列的真实结构进行重构；
    - 查询玩家列表时自动解析 `data` JSON，提取真实注册状态、最近登录 IP、最近活跃时间及注册时间；
    - 彻底修复修改密码时因执行 `UPDATE easyauth SET password = ?` 抛出 `SQLITE_ERROR: no such column: password` 导致的 500 异常，实现对 `data` JSON 列的反序列化、BCrypt 哈希注入与无损回写；
    - 注销/删除玩家增加 `username` 与 `username_lower` 大小写双重匹配。
  - **SQLite 执行高可用双引擎降级**：
    - 默认优先使用 Node 原生 `sqlite3` 模块；
    - 若遇环境或 ABI 限制，自动降级启用系统原生 `sqlite3` CLI，确保任何环境下均能百分之百稳定读取数据库。
  - **UI 呈现升级**：新增当前数据库路径状态徽章、玩家最后登录 IP / 注册时间展示，并在无数据时给出明确的注册指引提示。

- **服务器地图插件 (mc-panel-plugin-map) 玩家雷达头像加载与动态校准修复 (v1.1.1)**：
  - **地图雷达头像源对齐**：彻底修复地图内标记硬编码请求 `minotar.net` 导致的非正版/离线皮肤无法加载、退化为默认 Steve 面孔的问题；全面对齐宿主面板内置的 `/api/avatar` 接口（具备本地磁盘缓存与多源极速容灾机制）；
  - **多源优雅容灾回退链路**：地图标记增加 `onerror` 级联回退机制（依次尝试 `/api/avatar` → Crafthead → LittleSkin → MC-Heads → 首字母圆标），确保任何网络环境下均能平滑展现；
  - **玩家雷达标记动态同步增强**：在轮询更新玩家坐标时，实时同步更新高度 Y 坐标徽章、在线状态脉冲光圈、头像边框颜色与头像资源地址，并支持点击后定位最新动态位置。

- **官方插件商店索引更新与发布包构建**：
  - 同步更新 `mc-panel-plugin-voicechat` 至 `v1.1.0`，重新压缩打包 `mc-panel-plugin-voicechat.zip`；
  - 同步更新 `mc-panel-plugin-easyauth` 至 `v1.2.0`，重新压缩打包 `mc-panel-plugin-easyauth.zip`；
  - 同步更新 `mc-panel-plugin-map` 至 `v1.1.1`，重新压缩打包 `mc-panel-plugin-map.zip`；
  - 同步更新 `docs/plugins_shop/plugins.json` 索引信息并同步至 `runner/` 与 `dist/temp/` 目录。

---
## [2.4.2] - 2026-09-11

### ✨ 新功能

- **实例全生命周期「四状态」精细化管理体系 (Four-State Lifecycle Management)**：
  - **由「两态」升级为「四态」过渡管理**：彻底告别以往单纯的「运行中 / 已停止」粗粒度状态，细分为 `启动中 (starting)`、`运行中 (running)`、`停止中 (stopping)` 与 `已停止 (stopped)` 四个全生命周期状态，直观反映服务端底层进程与游戏循环的真实推进阶段。
  - **深度兼容各大主流核心与模组加载器**：
    - **纯净版 (Vanilla) & 插件服 (Paper / Purpur / Spigot)**：精准捕获 `Done (XXs)! For help, type "help"` 及 Timings 等就绪特征信号；
    - **Fabric 模组服**：深度适配 Fabric Loader 初始化与服务准备日志链路；
    - **Forge & NeoForge 模组服**：适配模组加载阶段与专用就绪日志标记（如 `Minecraft has finished loading`、`Server level "world" is being initialized` 等）。
  - **进程互锁与防并发误操作**：
    - 在实例处于「启动中」或「停止中」的过渡阶段时，界面启动/停止/重启按钮智能锁定并展示加载等待状态，彻底消除重复点击导致的进程冲突或指令竞态异常；
    - 实例处于「停止中」时智能拦截控制台指令输入并给予友好提示，防止无效指令透传。
  - **全链路 UI 动态感知与呼吸灯动效**：
    - 仪表盘 (Dashboard)、实例列表 (Instances)、实例详情控制台 (InstanceManager) 及侧边栏 (Sidebar) 状态灯与徽章全面联动；
    - 新增橙黄色脉冲呼吸灯动效，直观传达过渡期状态；
    - 完整覆盖中英文语言包 (`starting` / `stopping` / `running` / `stopped`)。

- **FRP 内网穿透插件重大升级与体验进化 (v1.1.0)**：
  - **INI 与 TOML 双格式深度支持与自由切换**：
    - 创建与编辑穿透配置时支持自由选择保存为标准 `TOML` 格式或经典 `INI` 格式，完美兼容老版本 FRP 核心与各类第三方穿透平台；
    - 配置卡片网格新增高质感格式胶囊徽章（`TOML` / `INI`），清晰辨识当前配置所用语法规范；
    - 后端存储架构重构升级，在切换格式时自动更新对应扩展名并无缝清理历史异构残留文件。
  - **高兼容性的一键文件导入与剪切板导入（100% 原始数据无损保留）**：
    - 针对 SakuraFrp、ME Frp、OpenFrp、StarryFrp 等各类主流穿透平台服主的使用习惯，支持一键上传导入本地 `.ini`、`.toml`、`.conf`、`.txt` 等配置文件；
    - 支持一键从剪切板读取并导入配置，并在浏览器剪切板权限受限时自动唤起手动粘贴兜底模态框；
    - 内置智能格式嗅探器（自动识别 `[common]`、`[[proxies]]`、`server_addr` 等特征），导入后默认锁定高保真文本编辑模式，杜绝传统表单序列化时对非标字段的丢弃；
    - 升级双向互转引擎，全面收集并回写 `user`、`transport.tls.*`、`use_encryption`、`use_compression` 等穿透平台专有参数及注释，表单与文本自由切换零数据损毁。
  - **运行日志独立模态框弹窗展示与全生命周期持久化**：
    - 彻底重构运行日志展示架构，移除原页面底部固定的内嵌日志面板，改为在各配置卡片与编辑窗口内点击“运行日志”按钮后以居中独立模态框（Modal Dialog）形式弹出；
    - 独立日志对话框支持实时 Socket 流式推送、自动滚屏跟随、一键复制到剪切板、清空日志以及多配置独立隔离；
    - 后端重构日志生命周期，引入独立日志历史字典 `frpLogsHistory`，进程停止或退出后日志依然完整留存，方便随时排查故障。
  - **三层立体加固的多语言国际化体系 (i18n)**：
    - 彻底根除 FRP 客户端下载与版本管理弹窗中显示的未翻译原始键名（如 `frp.use_github_proxy`、`frp.proxy_tips` 等）；
    - 建立「插件独立语言包 (`locales/`) + 宿主全局字典扩充 + 组件内嵌双语字典降级」三层防护机制，即使在极端旧版缓存或脱机场景下也绝不展示未翻译裸键；
    - 全面覆盖中英文语言包，支持所有新增导入、格式转换、剪切板以及日志管理交互提示。
  - **官方商店同步上架与版本升级**：
    - 插件版本号正式递增为 `1.1.0`，同步更新 `docs/plugins_shop/plugins.json` 索引并重新构建打包发行包（`mc-panel-plugin-frp.zip`），便于用户一键检测更新。

### 🛠️ 优化与修复

- **在线玩家全生命周期多组件数据同步与显示修复**：
  - **全周期主动拉取与实时同步**：修复前端在页面加载、实例切换或刷新后未拉取在线玩家名单，导致实例详情主界面显示有在线人数（如 1 人），但在「玩家列表」和「服务器地图」中却显示 0 人的缺陷；
  - **新增 `/list` 控制台响应实时解析**：在后端控制台日志监听中增加对 `/list` 响应（支持 `There are X of a max of Y players online: ...` 及中文服格式）的精准捕获与在线玩家集合自动校准，并实时广播更新；
  - **扩充进出服与掉线特征兼容**：兼容 `[Not Secure]` 消息签名、中文语言包（`加入了游戏` / `离开了游戏`）、超时/断开掉线（`lost connection: Disconnected`）以及基岩版/特殊符号玩家名；
  - **服务器地图插件 (mc-panel-plugin-map) 修复**：修复地图前端组件错误引用 `store.activeInstanceId` 导致向后端请求错误实例 ID 的问题，并在 `store` 中增加代理兼容；同步更新官方商店地图发布包。

- **FRP 运行日志展示与持久化修复**：
  - 修复原点击“运行日志”按钮无响应或在页面底部错误渲染嵌入卡片的问题；
  - 修复原后端在 FRP 进程退出时直接销毁日志导致停止后查询日志为空（“暂无数据”）的缺陷。

- **FRP 插件版本管理对话框深色模式视觉体验修复**：
  - 彻底修复深色主题（Dark Mode）下 FRP 版本下载弹窗中代理设置区域出现的高反差浅灰大底色、白色图标框以及文字对比度不足等显示异常；
  - 采用基于系统 CSS 变量（`--c-surface-elevated`、`--c-border` 等）的现代内嵌微质感卡片设计，输入框与预设徽章完美融入暗色与浅色主题；
  - 为版本列表表格增加圆角封边外框（`rounded-3 overflow-hidden`），全面提升界面的精致度与一致性。

- **插件路由出口精确定位与全局插件独立渲染修复**：
  - 修复全局型插件（如 FRP 穿透管理等声明为 `location: 'global'` 的插件）因原模板条件误判 `!store.currentInstanceId`，导致在存在活跃实例时错误落入「实例详情界面」路由出口并被错误挂载实例侧边栏的异常；
  - 严格区分 `isGlobalPluginView` 与 `isInstancePluginView`，保障全局插件在顶级独立容器（`container-xxl`）中完整舒展渲染，实例插件安全驻留实例控制台内；
  - FRP 管理页返回按钮智能记忆前序视图来源（`store.prevView`），平滑退回原操作页面。

- **卷轴工坊 (Scroll Workshop) 市场与安装流程重构**：
  - **双阶段安装与授权协议确认**：对齐插件市场的安全安装规范，卷轴安装新增协议同意与预览确认流程，防止误操作或安装风险脚本；
  - **交互体验修复**：修复卷轴安装成功后安装弹窗未自动关闭的偶发逻辑缺陷；
  - **线上导航优化**：修复插件列表与卷轴列表右上角“开发文档”错误跳转至本地 `localhost` 的问题，统一重定向至 GitHub Pages 官方在线文档；新增“官方商店”直达入口；
  - **国际化 (i18n) 查漏补缺**：全面清理前端界面中遗留的未翻译文本与无用预设，确保多语言体验纯净完整。

---
## [2.4.1] - 2026-09-11

### ✨ 新功能

- **全新免侵入自动化脚本体系——「卷轴 (Scroll)」与「📜 卷轴工坊」**：
  - **全核心通用与免侵入设计**：无需在 Minecraft 服务端中安装任何 Mod 或 Plugin，纯净服（Vanilla）、模组服（Fabric / Forge / NeoForge）、插件服（Paper / Purpur）乃至基岩版全版本兼容。直接通过面板控制台事件感知与安全指令透传，彻底根除内核版本冲突与服务器崩溃风险。
  - **沙盒运行与独立生命周期**：运行在面板独立的 Node.js 事件循环沙盒中，具备完善的热加载（Hot-load）、热停用、热重载（Hot-reload）及深度销毁机制，在禁用或重载时自动清理所有关联定时器，防止幽灵任务驻留。
  - **全面丰富的控制台事件分发**：
    - `onPlayerJoin(player)`：监听玩家加入服务器事件；
    - `onPlayerQuit(player)`：监听玩家离开服务器事件；
    - `onChat(player, message)`：捕获玩家聊天内容（可快速实现聊天自定义指令如 `!spawn`、`!help` 等）；
    - `onDeath(player, deathReason)`：捕获玩家阵亡事件与死因；
    - `onLog(rawLog)`：捕获控制台每一行原生日志，支持自定义关键词触发；
    - `schedule(intervalMs, callback)`：安全的生命周期绑定定时调度任务。
  - **开发者友好型 DSL 上下文 API**：
    - `scroll.sendCommand(cmd)`：安全控制台指令注入；
    - `scroll.sendTitle(player, { title, subtitle, color })`：便捷全屏大标题展示；
    - `scroll.sendActionBar(player, text)`：快捷栏轻量通知；
    - `scroll.broadcast(text)`：全服聊天框彩色广播；
    - `scroll.storage`：内置键值对持久化存取；
    - `scroll.config`：动态获取服主在前端界面配置的自定义参数；
    - `scroll.logger` 与 `scroll.sleep(ms)`：标准化日志与异步等待工具。
  - **三款官方开箱即用预置卷轴 (`scrolls/`)**：
    - 🌟 **新手迎宾大标题 (`welcome-scroll`)**：玩家进服时在屏幕中央显示金色 Title 大标题与 Subtitle 副标题，并在聊天框向全服发送欢迎广播，支持在前端面板自定义欢迎词与颜色。
    - 🧹 **智能扫地姬 (`auto-cleaner`)**：周期性自动清理地面掉落物（默认 30 分钟），清理前 60 秒与 10 秒向全服发送倒计时广播预警，防止误删贵重物品。
    - 🛡 **健康防沉迷守护 (`health-guardian`)**：自动记录每位玩家的连续在线时长，到达预设阈值（如 1 小时、2 小时）后，自动通过屏幕下方 ActionBar 柔性提醒防沉迷与护眼。
  - **现代化前端「卷轴工坊 (Scroll Workshop)」管理面板**：
    - **卷轴库**：卡片式浏览已安装卷轴，一键启停、状态诊断，支持根据 `configSchema` 动态生成可视化表单，服主无需代码基础即可修改各项运行参数；
    - **在线工坊**：支持在浏览器中直接查看、编辑卷轴的 `index.js` 代码与 `scroll.json` 清单，提供一键载入标准事件模板与热保存即时生效功能；
    - **开发指南**：内置详尽的中文《卷轴开发手册》、生命周期规范、事件监听器与 API 示例代码，引导用户轻松编写专属脚本。
  - **导航与多语言集成**：在主侧边栏增加「📜 卷轴工坊」入口，全面适配中英文国际化（i18n）。

### 🛠️ 优化与修复

- **玩家头像系统全面重构与多源智能容灾**：
  - **解决外网头像源 500 与加载失败异常**：彻底重构前端 `Avatar.js` 组件，构建多源智能降级流水线（`Crafatar` -> `Minotar` -> `MC-Heads` -> `Mojang Session Server`），单个源不可达或响应异常时毫秒级自动切换至备用源。
  - **2D 纯正面头像展示优化**：默认统一采用 2D 纯正面高精度渲染，避免 3D 等距视角下的偏移失真。
  - **100% 本地矢量像素兜底**：若所有外部源均不可达或处于离线环境，系统自动根据玩家用户名/UUID 确定性生成经典的 Steve / Alex 纯矢量像素 SVG 头像，实现零网络依赖的 100% 渲染成功率。
  - **前端内存级缓存**：新增 UUID 映射缓存与最优有效源缓存，大幅减少向第三方头像 API 的重复冗余网络请求。

- **服务器地图稳定性加固与高斯模糊优化**：
  - **修复 Vue 异步更新与 DOM Patch 冲突**：根治地图在玩家列表高频轮询时偶发的 `TypeError: Cannot set properties of null (setting '__vnode')` 与 `Cannot read properties of null (reading 'parent')` 异常。
  - **视觉体验提升**：适度调降了地图界面的高斯模糊强度，保留背景氛围感的同时大幅提升地图纹理与细节的清晰通透度。

- **扩展支持与开发体验**：
  - 增加官方 `types/plugin-api.d.ts` 类型定义，为插件与扩展模块开发提供更加完备的 TypeScript 类型补全与智能感知支持。

---
## [2.4.0] - 2026-07-31

### 🚀 性能优化与稳定性提升

- **服务器地图插件 (mc-panel-plugin-map) 彻底重构与性能深度调优**：
  - **Node.js 事件循环非阻塞异步化**：重构了 Region 区域 MCA 与区块 NBT 读取管线，全量使用 Promise 异步非阻塞 I/O 及异步解压（`zlib.gunzip` / `zlib.inflate`），并在渲染高密度 1024 个区块时引入微任务分片调度（`setImmediate`），彻底根除因主线程同步密集运算导致的面板卡死与请求超时问题。
  - **全局并发渲染队列与防重去重机制**：新增了针对 `/render` 的并发控制槽与正在进行的 Promise 复用机制，避免前端多个区域并发请求时瞬间吃满单核 CPU。
  - **多级智能内存缓存**：
    - **玩家数据缓存**：引入针对 `playerdata/*.dat` 文件的 `mtime` 内存缓存与 `usercache.json` 缓存，仅在文件修改时重新解压解析，将原本高频全量磁盘 I/O 降低 99%。
    - **生物群系缓存**：对 Biome 查询引入区块级 LRU 内存缓存，极大减轻鼠标悬停滑动时的计算开销。
  - **控制台日志过滤优化**：在 `onLog` 日志监听中加入毫秒级快速前缀过滤，避免对全量控制台输出进行无谓的复杂正则回溯。
  - **前端 Leaflet 图层管理与轮询优化**：
    - 移除原本 15 秒全图强制重新请求的激进轮询定时器，改用按需加载与精准 `mtime` 探测。
    - 优化图层切换时的 Layer 复用与内存释放，防止老图层驻留导致的浏览器内存泄漏。
    - 增加 Biome 查询的区块级去重防抖，显著提升地图浏览流畅度。

### ✨ 新功能

- **多级精细化子账号管理与权限控制系统 (Sub-accounts & Detailed Permission Management)**：
  - **子账号数据持久化与安全散列存储**：新增 `/data/users.json` 以存储子账号列表。使用基于 PBKDF2 的随机盐哈希与密文分离存储方案，保障所有子账号凭据达到与主账号相同的企业级防拖库安全标准。
  - **基于会话的权限检查中间件 (requirePermission)**：编写了针对后端 API 的 `requirePermission(permission)` 拦截中间件。非管理员会话会自动对其所拥有的 `permissions` 列表进行严格检查，阻止越权访问。
  - **独立 2FA 双重身份验证支持**：为子账号引入了独立的 2FA 校验逻辑，子账号可以单独配置并绑定各自的 Google Authenticator 等动态口令密钥，登录支持密码 + 2FA 二次分步核验流程。
  - **全线 API 接口精细拦截**：将原有所有暴露的 Builtin 和插件 API 统一进行了权限收紧拦截：
    - 实例操作：`instance.control`（启动、关闭、指令透传）
    - 实例配置：`instance.properties`（修改属性配置、上传图标）
    - 文件管理：`instance.files`（浏览、重命名、读写、打包、解包文件）
    - Mod 管理：`instance.mods`（搜索、下载、启用或禁用 Mods）
    - 玩家管理：`instance.players`（白名单、Ban、OP 列表以及玩家背包查看）
    - 备份管理：`instance.backups`（创建、回档及删除备份）
    - 面板设置：`panel.settings`（修改系统配置、重启面板、更新主管理员 2FA 及密码）
    - 插件管理：`panel.plugins`（管理扩展插件的启用、禁用、安装及卸载）
  - **第三方插件动态权限映射拦截器**：重构了 `pluginLoader.requireAuth` 拦截机制，根据请求的 `pluginId` 动态判定匹配所需的精细化权限（例如：备份插件关联到 `instance.backups`，Modrinth 关联到 `instance.mods`，其他管理插件关联到 `panel.plugins`），实现零修改侵入式的第三方插件安全保护。
  - **侧边栏导航动态权限过滤与看门狗重定向 (Sidebar Permissions Filter & Router Watchdog)**：
    - 前端侧边栏按当前子账号所拥有的权限，动态渲染和隐藏有权/无权访问的 Builtin 和插件侧边栏菜单。
    - 结合 App 路由层对 `store.view` 进行权限 watch 监视，任何试图通过越权跳转或直接篡改状态的操作都会被立即阻断并重定向至 `dashboard` 主页。
  - **子账号 CRUD 交互界面与卡片悬浮翻转动效 (Sub-account CRUD UI & Card Hover-Swap)**：
    - 在面板设置中动态追加“子账号管理”选项卡（仅主管理员可见）。
    - 重新定制了优雅的 Hover-Swap 反转动效卡片用于列举子账号信息：正面直观显示子账号名、2FA 绑定徽章；鼠标悬停翻转至背面，淡入展示拥有的精细化权限列表及编辑、删除操作键，极具现代交互感。
    - 引入了创建子账号、编辑密码与权限、配置并绑定 2FA 的完整弹窗表单交互。

---
## [2.3.1] - 2026-07-30

### ✨ 新功能与修复

- **全新面板设置界面侧边栏选项卡化重构 (Sidebar-Tabs Settings Layout)**：
  - 弃用了原本垂直堆叠且略显杂乱的多卡片网格布局，将面板设置界面完全重构为现代、扁平、高质感的**侧边栏 + 内容选项卡 (Sidebar + Tab Panels)** 结构。
  - 划分为基本设置 (Basic)、安全与认证 (Security)、账户管理 (Account)、集成与回调 (Integrations - Webhook & AI Settings) 以及个性化外观 (Appearance) 五大板块，大幅缩短信息视距，避免滚动疲劳。
  
- **插件管理卡片 Hover-Swap 交互适配 (Plugin Cards Hover-Swap)**：
  - 将实例卡片上广受好评的鼠标悬停交互（Hover-Swap）无缝扩展应用到了插件管理页面中的插件卡片上。
  - 常态下，插件卡片底部只显示优雅简洁的插件状态标志与类型信息（例如：本地插件 / 网页绑定），净化卡片底部排版；鼠标悬停卡片时，该信息会自动淡出并滑升，瞬间显现出整套操作按钮组（检测更新、独立配置、启用/禁用开关、导出、删除），既保证了界面的极简纯净，又保障了高效的操作体验。

- **侧边栏导航高亮指示条重构 (Sidebar Nav Active Bar Redesign)**：
  - 移除了容易被部分浏览器因容器圆角而产生 `overflow: hidden` 裁剪的绝对定位 `::before` 伪元素。
  - 改用原生 `border-left` 边框结合“单侧直角”设计，在激活状态下使按钮左侧保持硬朗纯正的指示线段，而右侧仍然保留圆角，从根本上解决指示条截断或位置错位的问题。

- **面板设置深色模式左侧栏美化 (Panel Settings Dark Sidebar Visual Polish)**：
  - 移除了写死的浅色及硬编码行内背景样式，完全提炼并重构为 `.settings-sidebar` 专有样式。
  - 深色模式下采用精美的半透明暗色叠层 `rgba(0, 0, 0, 0.16)`，完美烘托出暗色调的层次感。
  - 为选项卡按钮重新定制了 `.settings-tab-btn` 样式，在悬停和激活态提供更通透的微光背景与投影效果。

- **按钮悬停裁剪修复与缓存规避 (Overflow Clipping & CSS Cache Busting)**：
  - 限制了滑动容器 `.card-hover-swap-container` 内按钮的 hover 浮动和阴影扩展，规避边界截断。
  - 为全局样式表链接添加了版本后缀（`style.css?v=2.3.2`），强制客户端浏览器立即拉取最新布局。

---
## [2.3.0] - 2026-07-30

### ✨ 新功能

- **全新全局浅色模式配色重构 (Premium Light Theme Refactoring)**：
  - 彻底移除了原有淡绿色基调的浅色配色，重构为业界主流的高端浅蓝灰（Slate / Light-Blue Gray）底色与灰色边框体系。
  - 将浅色模式下的 Primary 品牌色统一调整为与深色模式高度一致的高端科技蓝，并调整了全局卡片投影、微光渐变与毛玻璃（Glassmorphism）容器阴影，大幅提升了白天的视觉美感与现代设计感。

- **实例卡片悬停滑升交互与规格详情徽章 (Hover Swap Cards Interaction)**：
  - 移除了原先右上角的椭圆形快速操作按钮层，净化卡片主区。
  - 默认状态下隐藏操作按钮组，转而通过一组非常轻量美观的微透气泡徽章（Badges）直观显示当前服务器的加载器类别（Vanilla / Fabric / Forge / NeoForge）、匹配的 Java 运行环境（如 Java 17/8）以及绑定监听的本地端口。
  - 鼠标悬停时，徽章面板优雅地淡出并滑升，同时底部的操作按钮组滑上升起，带来极为流畅的微动效反馈。

- **去中心化插件自主更新系统 (Decentralized Plugin Updates)**：
  - **解耦商店机制**：清空并移除了内置的集中式插件市场和 `market.json` 注册列表，赋予用户与开发者完全自由的分发生态。
  - **Manifest 配置扩展**：在 `plugin.json` 清单中支持声明 `updateUrl` 属性，将查询及更新的主动权交由各独立插件开发者掌控。
  - **非 CORS 限制安全代理**：由于浏览器访问第三方域存在跨域安全限制，在后端增加了代理接口 `/api/plugins/check-update` 与 `/api/plugins/update-remote`，由 Node 后端统一代理更新拉取、临时 ZIP 下载、自动静默卸载、热重载以及版本替换。
  - **专属前端更新弹窗**：在前端插件卡片中直观地加入了“检查更新”触发器；结合 Teleport 模态框实现新旧版本号直观比对、changelog 更新日志自动渲染以及一键热升级。

- **全局事件 Webhook 订阅回调机制**：
  - **多通道通知**：在“面板设置”中引入了全新的 **Webhook 订阅卡片**，允许服主按行配置多条外部订阅 URL。
  - **核心事件异步派发**：每当系统发生启动、关闭、服务器崩溃、备份成功、玩家加入或玩家离开等关键事件时，面板后台会自动异步向所有配置的 URL 发起包含详细上下文 JSON 数据的 POST Webhook 回调，便于与外部聊天机器人等工具联动。

- **本地命令行管理工具 CLI Helper (`bin/cli.js`)**：
  - **无缝本地直管**：在项目 `bin/` 目录下引入了本地 CLI 脚本工具，服主可以在宿主机终端直接运行 `node bin/cli.js` 对面板进行管理。
  - **多命令操控**：支持实例列表列举 (`list` / `ls`)、状态查询 (`status`)、启动 (`start`)、优雅停止 (`stop`)、强制结束 (`force-stop`) 及指令透传发送 (`cmd`)。
  - **安全性保证**：在面板启动时随机生成 `cliSecret` 密钥，CLI 与面板通信时通过专有 Request Header 进行密钥对校验，确保本地调用的极致安全性。

- **端口冲突智能检测与引导一键修复**：
  - **启动预警**：当 MC 实例因配置的主机端口被其他进程占用而发生启动冲突时，后台自动捕获该异常状态。
  - **一键重分配引导**：前端会在管理实例页面中弹出冲突引导窗口，支持服主一键随机重新分配可用端口并瞬间写入 `server.properties` 且重新唤醒实例。

- **小白引导式一键实例创建**：
  - 在创建实例向导中添加了一键推荐预设（Vanilla 原生、Spigot、Paper 等），自动根据选择一键拉取默认常规参数配置，无需服主逐项翻阅配置项。

- **敏感确认弹窗的“不再提示”持久化**：
  - 在删除文件、停止实例、文件重置等高频且敏感的操作确认弹窗中，全面引入了“不再提示”复选框。一旦勾选，选项将自动在客户端 `localStorage` 中持久化保存，免去重复点击。

- **白名单与 OP 列表的 3D 玩家头像徽章 (3D Skin Badge)**：
  - 重构了全局玩家头像组件 `<avatar>`，能够对输入的非 Mojang ID 离线昵称进行 PlayerDB 异步代理查询，自动拉取其对应正版 Minecraft 账号的 Mojang UUID。
  - 调用 Crafatar 动态生成带有深度感的 **3D 玩家头部模型模型**并以精美微光徽章形式嵌入白名单与 OP 表格，为面板界面增添独特的个性化游戏代入感。

- **后台性能图表 CSS Grid 自适应布局与视觉优化**：
  - 全面使用 CSS Grid 对 Dashboard CPU/Memory/Storage/JVM 性能看板进行了等高自适应重构，即使在各种超宽屏或小屏移动设备上均拥有绝佳的排版显示。
  - 引入了运行状态呼吸灯、卡片悬浮时的平滑微移微调与迷你操控栏浮现动效，并彻底清除了 template 中的 CSS side-effect 编译报错警告。

- **插件开发指南同步升级**：
  - 同步修改了面向开发者提供的面板内置 `docs/dev-guide` 插件开发说明文档。在中英文 `plugin.json 清单参考` 表格中，均补充编写了 `updateUrl` 选项的使用方法、代理工作模式以及期待的 JSON 响应格式规范。

---
## [2.2.6] - 2026-07-26

### ✨ 新功能

- **多通道认证共存与无缝切换**：
  - **账号密码登录**：新增标准的管理员账号密码登录渠道，支持在初始化引导时安全设定，且 2FA 绑定变为可选。
  - **2FA 令牌直登**：保持原版极简的 2FA 令牌直接登录体验。
  - **切换与首选记忆**：登录框底部动态展示切换入口，允许服主根据偏好在两者间进行无缝切换。系统使用 `localStorage` 自动记录并默认展示最近一次所使用的登录模式。

- **高阻抗防暴力破解机制 (Anti-Brute-Force)**：
  - **内存失败限制**：后台建立 IP 级的登录失败监测，当同一 IP 发生密码、验证码或 2FA 令牌累计 5 次失败尝试时，系统将对该 IP 临时锁死 10 分钟。
  - **动态时间回显**：登录界面在锁死期间会对受限的请求进行拦截，并提示直观的剩余等待解锁秒数。

- **零依赖 SVG 图形验证码**：
  - 在账号密码登录页面中引入图形验证码，防御自动化爆破软件。
  - 采用纯 JS 手绘 SVG 动态图像方案，内部添加干扰曲线、多角度字符旋转与尺寸渐变，具有良好的 OCR 抵抗力，同时完美避免了由于安装 `node-canvas` 原生库所导致的环境编译失败风险。

- **精细化视觉对齐与排版抛光**：
  - **输入框规范化对齐**：统一设定登录页面输入框与验证码图片容器的展示高度为 `50px`。
  - **无缝边框圆角过渡**：重构了验证码拼接处的圆角策略（输入框输入区右侧直角，验证码容器左侧直角，两侧最外沿保留 rounded 圆角），并在 CSS 中优化了 SVG 填满容器的显示表现，使其与上方的输入框外观完全对称和谐。
  - **精炼占位符**：将图形验证码 Placeholder 精简为“验证码 / Captcha”，保证在此类大间距等宽输入框中完美居中，不出现截断及溢出。

- **设置中心安全账号管理**：
  - **更新管理员账户**：在“安全设置”页面新增“账号管理”选项卡，允许服主直接更新管理员用户名，或在检验“当前密码”的前提下，重置/更新管理员密码。
  - **2FA 灵活开闭**：支持服主随时在设置页一键禁用 2FA（恢复纯账号密码登录），或开启 2FA 生成新绑定二维码。

- **服务器图标上传智能自适应转换**：
  - **客户端无损转换**：在“服务器设置 (server.properties)”上传图标时，采用 HTML5 Canvas 机制，自动对用户选取的任意尺寸/格式的图片进行中心正方形裁剪，缩放至精准的 `64x64` 分辨率并导出为标准 PNG Blob 进行上传。
  - **零外部依赖编译**：完全通过浏览器内置多媒体硬件渲染接口完成转换，避免了在服务端引入复杂的 C++ 图片底层库或外部 binary，免去平台编译问题。
  - **多语言通知反馈**：更新上传提示文字，说明支持任意图片文件，并在成功上传后提示“图片已自动裁剪并转换为 64x64 PNG 格式”。

## [2.2.5] - 2026-07-25

### ✨ 新功能

- **模组多版本冲突智能检测与双栏独立解耦对话框**：
  - 新增模组多版本冲突自动扫描，通过 Modrinth 项目 ID 或名称 Slug 智能识别并按模组去重计数。
  - **动态角标预警按钮**：移除顶部常驻横幅，在“上传模组”按钮旁动态显示“冲突模组”预警按钮，带版本冲突组数量角标。
  - **双栏冲突解决对话框**：左栏显示冲突模组（支持独立滚动及高亮切换），右栏显示所选模组所有冲突版本的详细信息与保留动作。
  - **免二次确认删除**：底部新增“选择版本后不要弹出确认提示框”复选框，选项自动持久化至 `localStorage`。

- **多语言支持 (i18n) 兼容**：
  - 将模组冲突处理、模组及文件管理器上传确认弹窗中的全部硬编码中文字符串，完整提取并合并到了中/英文国际化配置文件中，完美兼容多语言切换。

- **系统更新下载体验深度优化**：
  - **下载进度条信息细化**：在系统更新进度条弹窗中，新增实时显示“已下载大小 / 总文件大小”的数据追踪，避免信息过少。
  - **代理重定向穿透**：重构后端下载逻辑，在 Axios 自动跟踪重定向时，手动拦截 3xx 重定向并对目标 URL 重复应用配置的 GitHub 代理加速，完美解决因跳转到 GitHub Codeload 造成代理失效而下载极慢的痛点。

- **模组上传与不合规拦截对话框（主题/光照模式兼容）**：
  - 对“模组更改”页面的双栏上传确认对话框进行了样式优化。移除了硬编码的暗色背景及白色文字类，改用系统标准的 css 主题属性变量 (`var(--c-surface)`, `var(--c-border)`, `var(--c-text-primary)`)。
  - 完美适配**浅色/白昼模式**下的文字对比度，彻底解决了浅色模式下文字不可见的问题。

- **文件管理器上传二次确认**：
  - 在“文件管理”页面中，无论是点击上传还是拖拽上传，在开始传输前均增加了统一的**上传确认对话框**。
  - 支持在列表中勾选/取消勾选个别待上传文件，同样 100% 适配深浅色模式。

- **全局进度条组件主题兼容与细节优化**：
  - 对毛玻璃进度弹窗进行了规范化样式重构，使用 `var(--c-primary)` 适配全局主题强调色（浅色模式下呈现护眼绿，暗色模式下呈现深空蓝），移除了非标准的紫色渐变。
  - 全面采用系统变量渲染标题、处理进度和传输速度，提升浅色模式下的视觉表现。

---
## [2.2.3] - 2026-07-16

### ✨ 新功能

- **服务器拓扑地图与玩家雷达插件**：
  - 新增 `mc-panel-plugin-map` 插件，在左侧菜单集成“服务器地图”入口。
  - **3D 地势拓扑渲染（Hillshading）**：后端采用高性能轻量级 MCA（Region）二进制区块解压扫描算法，读取各区块中的高度图矩阵，根据高度差计算坡度，动态运用明暗光照进行拓扑渲染，形成极具 MC 原生质感的 2D 地形地图。
  - **高度图与水域智能着色**：根据高度分段渲染深海/浅水/草地/山林/雪山地貌。
  - **免依赖 BMP 编码与文件缓存**：手写了零依赖的 BMP 文件结构组装器，直接输出为浏览器可直接渲染的 BMP 图像流，并根据 MCA 修改时间（`mtime`）支持智能高速缓存，避免重复渲染损耗 CPU。
  - **多维度玩家位置追踪**：解析玩家 `playerdata/*.dat` 档案与 `usercache.json` 用户映射，获取其三维坐标和维度信息（主世界/下界/末地），并在前端以 pulsing 粒子雷达定位标示出位置。
  - **玩家点击追踪联动**：在侧栏玩家雷达列表中，点击任意玩家，地图将自动切至该玩家所在的维度、跳转至所属的区块图幅，并直接以玩家为中心聚焦展示。

- **控制台指令助手图形化配置大版本扩充**：
  - 将控制台图形化参数助手支持的原版命令数量从 12 个大幅扩展至 **36 个**，基本覆盖原版 Minecraft 服务器管理的全部常规操作（包含 `/give` 给予物品、`/effect` 效果控制、`/enchant` 附魔、`/recipe` 配方、`/damage` 伤害、`/tick` 刻速率、`/playsound` / `/stopsound` 声音管理、`/worldborder` 边界控制等）。
  - 各类复杂指令支持按键联动过滤，参数自动展开，极大地降低了小白服主运维门槛。

---
## [2.2.2] - 2026-07-16

### ✨ 新功能

- **玩家管理（状态效果）图形化重构**：
  - 将原本需要用户手动敲入指令附加状态效果的 `askEffect` 功能，完全重构为精美的图形化配置面板。
  - 支持状态效果下拉选择（包含速度、缓慢、急迫、力量、隐形、夜视等 30 种 Minecraft 主流状态效果），自动随面板中英文语言自适应切换展示。
  - 支持一键清除目标玩家身上的所有状态效果，支持快捷设定持续时间（30s、1m、5m、30m、永久）与等级（I 级到 X 级或最大级 255），并可勾选“隐藏粒子效果”参数。
  - 动态国际化语言支持：修复了原本使用非存属性 `store.language` 导致语言无法动态切换的缺陷，改用全局 `store.lang === 'zh'` 进行汉化/英文互译。
  - 给予物品弹窗国际化适配：在英文环境下，给予物品列表和选中卡片名称能自动切换为英文（主英文、次中文），更加国际化。

- **给玩家物品弹窗重构（创造模式背包风格）**：
  - 将原本简陋的单行文本框指令给予方式，重构为了类似 Minecraft 原版创造模式背包风格的图形化分发面板。
  - 分类页签与全局检索：增加了“建筑”、“战斗”、“工具”、“食品”、“材料”、“特殊”六大物品页签，并支持通过中英文或 ID 模糊检索上千种游戏方块与物品。
  - 动态参数属性配置卡片：选中特定物品时，会自动展开对应的扩展配置。
    - Potion/药水：支持联动过滤效果与快速选择药水类型/时长（普通、喷溅、滞留等，且支持中英文适配）。
    - Enchanted Book/附魔书：支持下拉选择附魔类型与等级（中文等级名与罗马数字双向对照）。
    - Player Head/玩家头颅：可自定义输入皮肤拥有者游戏名。
    - Enchantable Gear/可附魔装备：可一键勾选“附加附魔属性”，并在下拉菜单中为其绑定对应的附魔属性与等级。
  - 支持手动输入自定义物品 ID（如模组/Mod 中的物品 ID），具备优秀的兼容性与扩展性。
  - 界面样式升级：完全融入全局主题（支持深浅色模式），摆脱了粗糙的 MC 原生灰色箱子框质感，过渡动画与视觉效果更加柔和高级。

- **控制台指令助手图形化参数配置面板**：
  - 重构了控制台底部的“指令助手”点击交互逻辑。当用户点击需要参数的常用指令（如 `gamemode`、`difficulty`、`time`、`weather`、`gamerule`、`clear`、`teleport`、`experience`、`kick`、`ban`、`summon`、`say` 等）时，不再直接填充指令框架，而是弹出一个专属的指令参数配置对话框。
  - 对话框内置多种交互控件：
    - `player_select`：支持一键下拉选择当前在线玩家或常用快捷选择器（@s、@a、@p、@r）。
    - `select`：常规参数的极简下拉选择（如游戏模式、天气类型、游戏规则）。
    - `select_input`：可下拉选择推荐预设值，同时也支持手动自由输入的复合输入框（如游戏时间数值、召唤实体类型）。
  - 新增“实时指令预览”展示：对话框底端配有实时渲染的完整 Minecraft 命令串，帮助用户直观了解参数如何映射拼装为命令。
  - 双重应用方式：支持“填入控制台”（方便进一步调整或追加指令）和“发送指令”（直接向服务器投递执行）两种选择，极大地提升了新手及小白玩家的操作便捷度。

- **文件管理器多选与混合上传增强**：
  - 将原本“上传文件夹”的 input 选择器增加了 `multiple` 参数，支持同时上传多个不同的文件夹，增强了兼容性。
  - 完整优化了多文件、多文件夹混合拖拽上传（Drag & Drop）逻辑，可同时批量上传并递归建立对应的目录结构。
  - 修复了玩家管理界面显示的玩家网络延迟一直为-1的问题

### 🐛 Bug 修复

- **Minecraft 1.20.5+ / 1.21+ 附魔指令报错修复**：
  - 修复了 Mojang NBT / SNBT 解析器在正式版下废弃 `levels` 包装器所导致的解析崩溃问题，命令格式扁平化为 `stored_enchantments={protection:1}` 且舍弃了有冒号冲突的 `minecraft:` 前缀及双引号，100% 避开了指令分发报错的问题。

- **分片上传路径丢失与合并报错修复**：
  - 修复了分片合并阶段（大文件 >100MB）由于缺少层级结构导致文件夹内的超大文件全部丢失相对路径的 Bug。
  - 修复了后端在分片合并完成创建写入流时，因没有提前建立对应子目录结构导致直接报错 `ENOENT` 异常的问题，变更为递归建立目标合并大文件所需的父目录。

## [2.2.1] - 2026-07-15

### ✨ 新功能

- **内置地图备份解耦与插件化**：
  - 将原本内置于实例详情界面的“地图备份”功能完全剥离并拆分为外部扩展插件 `mc-panel-plugin-backup-instance`
  - 删除了“服务器设置”页面下方的“备份策略”配置卡片，简化底层核心功能逻辑
  - 将面板系统的备份功能拆分为外部扩展插件 `mc-panel-plugin-backup`
  - 更新了前端侧边栏（Sidebar）和国际化配置，隐藏内置地图备份入口，统一由系统插件体系接管

- **官网纯前端“插件市场”上线**：
  - 官网文档目录下推出独立的纯前端“插件市场”页面 `docs/market.html`
  - 提供了直观的“系统工具”、“备份管理”、“网络穿透”、“安全管理”四大插件分类过滤，并支持快速搜索和排序
  - 市场界面增加插件的系统接口权限（Permissions）展示，明确指示各插件请求的特殊权限及安全风险

- **插件 ZIP 动态解析与部署**：
  - 移除了所有在 JS 文件中硬编码的静态列表数据，改由在页面初始化时动态 fetch 读取 `docs/plugins_shop/plugins.json` 索引文件
  - 新增编译索引工具 `docs/plugins_shop/update.js`，可在打包或更新包时自动解压 `docs/plugins_shop/*.zip` 的 `plugin.json` 并抓取真实文件大小，全自动化重构索引
  - 在 `package.json` 中新增 `npm run build:market` 一键生成索引命令，支持增删插件后市场数据自动同步
  - 探查 ZIP 压缩包实际物理大小显示在前端，并在卡片和弹窗内均提供了 ZIP 的直接下载链接与手动解包安装步骤

- **面板增加插件市场跳转入口**：
  - 面板内置“插件管理”界面右上角添加了“插件商店”的直达跳转链接按钮
  - 在 `public/js/i18n.js` 中新增了 `market_button` 翻译，支持随面板中英文自适应语言切换

### 🐛 Bug 修复

- **配置重启自动刷新失败修复**：
  - 修复了打包编译版本（caxa）下保存系统配置时，因旧进程释放端口过慢导致前端盲等超时重载失败白屏的问题
  - 后端 `/api/system/version` 返回进程唯一启动时间戳 `startupTime`
  - 前端 `waitForPanel` 轮询探测时自动比对新老启动时间戳，只有在确定新进程成功绑定端口且获取到不同时间戳后才拉起页面重载，实现了更可靠的配置保存热重启体验

---
## [2.2.0] - 2026-06-02

### ✨ 新功能

- **多加载器支持（Fabric / Forge / NeoForge）**：面板从仅支持 Fabric 扩展为同时支持 Forge 和 NeoForge
  - 设置向导新增"选择加载器类型"步骤，安装时可选择 Fabric / Forge / NeoForge
  - 服务器设置页面版本卡片从"Fabric 核心版本"泛化为"加载器核心版本"，显示加载器类型
  - 版本更换弹窗新增加载器类型选择，支持切换不同加载器
  - 实例创建/编辑界面新增加载器类型选择（编辑时不可更改）
  - Modrinth 浏览器默认 loader 过滤根据当前实例的加载器类型自动联动
  - Dashboard 信息栏新增加载器类型显示

### 🔧 后端变更

- 新增 `loaderType` 字段到实例配置、默认配置和 `server-version.json`
- 新增 `/api/loader/current-version`、`/api/loader/versions/mc`、`/api/loader/versions/loader/:gameVersion`、`/api/loader/change-version` API
- 保留旧 `/api/fabric/*` API 向后兼容
- 设置向导 API `/api/setup/versions/mc` 和 `/api/setup/versions/loader/:gameVersion` 支持 `loaderType` 查询参数
- Forge/NeoForge 安装流程：下载 installer jar → 运行 `--installServer` → 清理临时文件
- 服务器启动时根据 `loaderType` 自动检测正确的启动 jar 文件
- 版本自动检测正则新增 Forge 和 NeoForge 日志匹配模式
- 实例状态推送新增 `loaderType` 字段

### 🌐 国际化

- 新增翻译键：`loader_version`、`loader_type`、`select_loader_type`
- 更新翻译：`change_version_confirm`、`version_changing`、`version_change_success` 从"Fabric 核心"改为"加载器核心"

---
## [2.1.8] - 2026-05-19

### ✨ 新功能

- **面板安全关闭保护**：关闭面板或执行更新时，自动检测是否有正在运行的 MC 实例
  - 更新面板时，如果存在运行中的实例，返回 409 错误并提示用户先关闭实例
  - 命令行 `stop`/`restart` 命令执行时，如果存在运行中的实例，面板拒绝关闭并在终端提示
  - 再次按 Ctrl+C 或使用 `--force`/`-f` 参数可强制关闭（不推荐，可能导致数据丢失）
  - 帮助信息新增 `--force` 选项说明

- **备份策略联动**：关闭"启用面板备份"后自动隐藏侧边栏"地图备份"入口并禁用定时备份
  - 侧边栏根据 `backupStrategy` 动态显示/隐藏"地图备份"项
  - 后端切换备份策略为非 `panel` 时自动关闭 `autoBackupEnabled`
  - 前端保存备份策略后同步更新 store 状态，若当前在"地图备份"页面则自动跳转

### 🐛 Bug 修复

- **"移除OP"图标乱码**：修复了玩家操作菜单中"移除OP"按钮图标显示为方格乱码的问题，`fa-regular fa-crown` 改为 `fa-solid fa-crown`（Font Awesome 免费版无 crown 的 Regular 变体）
- **玩家卡片下拉菜单被遮挡**：修复了在线玩家卡片下拉菜单被下方白名单卡片覆盖的问题，菜单打开时给父卡片和玩家卡片同时提升 z-index
- **控制台日志重复显示**：修复了实例详情页控制台每条日志显示两次的问题。全局 `console`/`console_history` 监听器与实例级 `console:${instanceId}` 监听器同时工作导致日志被 push 两次，现改为当已选择实例时仅使用实例级监听器
- **控制台日志丢失**：修复了离开面板后重新进入时历史日志丢失的问题
  - `getOrCreateInstanceState` 初始化时从实例目录的 `panel.log` 文件恢复历史日志
  - 修复前端 `req_history` 传参错误：将 `{ instanceId: newId }` 对象改为直接传字符串 `newId`
  - 后端 `req_history` 增加参数类型检查，确保正确识别实例 ID
  - 修复前端缺少 `console_history:${instanceId}` 监听器，导致后端返回的历史日志无人接收
  - 修复 `enterInstance` 中重复调用 `socket.emit('req_history')` 导致日志重复加载
  - 前端初始化时自动恢复 `currentInstanceId`（从后端 `activeInstanceId`），确保刷新页面后能正确加载实例历史日志
  - `/api/instances/list` 返回格式新增 `activeInstanceId` 字段，前端兼容新旧格式

---

## [2.1.7] - 2026-05-18

### ✨ 新功能

- **在线玩家界面重构**：将在线玩家从表格布局改为响应式卡片网格布局
  - 大屏一行显示 3 个玩家，中屏 2 个，小屏 1 个，自适应视口宽度
  - 每个玩家卡片显示头像、名称、网络延迟
  - 操作按钮收进三点菜单（⋮），点击展开下拉菜单选择操作，减少界面杂乱
  - 白名单列表同步改为响应式网格布局

- **玩家网络延迟显示**：新增玩家网络延迟（Ping）显示功能
  - 后端新增 `GET /api/server/player-pings` API，解析服务器日志和实时命令获取玩家延迟
  - 延迟数值带颜色指示：绿色（<50ms）、黄色（50-150ms）、橙色（150-300ms）、红色（>300ms）
  - WiFi 图标随延迟等级变色

- **扩展玩家管理操作**：在线玩家操作从 6 个扩展到 16 个
  - 新增操作：给予物品、给予效果、给予经验、发送标题、私聊消息、重置出生点、添加白名单、给予OP、移除OP、封禁IP
  - 所有操作均通过三点菜单的下拉菜单访问
  - 需要输入参数的操作自动弹出输入框提示

- **控制台指令助手**：在控制台发送指令区域新增指令文档和快捷发送功能
  - 新增指令助手按钮（终端图标），点击展开/收起指令面板
  - 指令面板包含 80+ 条 Minecraft 服务器指令，按 5 大分类整理：玩家、服务器、世界、管理、高级
  - 支持按分类筛选和关键词搜索
  - 每条指令显示语法和中文说明
  - 常用指令提供快捷发送按钮，一键填入或发送
  - 指令数据来源于 MC 服务器 `help` 命令输出

- **i18n 翻译完善**：新增 80+ 条中英文翻译
  - 新增玩家管理相关翻译：更多操作、给予物品、给予效果、给予经验、发送标题、私聊消息、重置出生点、添加白名单、给予OP、移除OP、封禁IP 等
  - 新增指令助手相关翻译：指令助手、分类名称、搜索提示、快捷指令、80+ 条指令描述（中英文）

### 🔧 优化

- **玩家卡片样式**：新增 `.player-card` 自定义 CSS，优化下拉菜单在卡片内的显示效果
- **指令面板样式**：新增 `.cmd-panel`、`.cmd-list`、`.cmd-item` 样式，指令面板最大高度 350px 可滚动
- **新增 CSS 工具类**：`.min-w-0`、`.text-purple`、`.text-indigo`、`.text-cyan` 用于布局和分类着色

---

## [2.1.6] - 2026-05-18

### ✨ 新功能

- **server.properties 动态编辑器**：重写了服务器设置界面的图形化编辑器，支持所有版本的 Minecraft 服务器配置
  - 移除了硬编码的属性列表，改为从实际 `server.properties` 文件动态解析所有属性
  - 后端新增 `GET /api/server/properties` API，解析文件并返回结构化属性列表（含类型推断）
  - 后端新增 `POST /api/server/properties` API，仅提交修改的属性，保留注释和格式
  - 新增属性类型推断：已知属性自动识别为 boolean/select/number 类型，未知属性默认为 text
  - 新增 10 个分组：基础设置、游戏规则、世界生成、生成控制、性能与网络、安全与远程、资源包、权限控制、管理服务、其他设置
  - 新增搜索/筛选功能，可按属性名或值过滤
  - 未知属性（不在 schema 中的）自动归入"其他设置"分组，确保新版本属性也能编辑
  - Schema 覆盖 60+ 个属性，包含 1.20.x 至 26.x 版本的所有已知属性
  - i18n 翻译键从下划线格式（`max_players`）改为横线格式（`max-players`），与实际属性名一致
  - 新增 5 个分组翻译键和 35+ 个属性标签翻译键（中英文）

- **玩家管理界面重构**：重新设计了玩家管理界面，解决人多时难以使用的问题
  - 在线玩家从卡片式布局改为紧凑表格布局，每行一个玩家，信息密度更高
  - 操作按钮从下拉菜单改为行内图标按钮组，传送/游戏模式/清背包/击杀/踢出/封禁一目了然
  - 新增在线玩家搜索/筛选功能
  - 白名单/OP/黑名单列表也改为表格布局，并新增搜索筛选
  - 黑名单列表新增封禁原因和到期时间列
  - Tab 标签新增图标和数量徽章
  - 添加玩家输入框支持回车键快捷添加
  - 移除了有内存泄漏风险的全局 dropdown 点击监听器

### 🐛 Bug 修复

- **服务器设置卡片布局**：修复了服务器设置界面分组卡片独占一行的问题，改为大屏 2 列响应式布局
- **卡片边框被覆盖**：移除了备份策略和 Fabric 版本卡片的 `overflow-hidden` 和自定义 border-radius，修复了边框被覆盖的问题
- **玩家管理 Tab 显示异常**：修复了玩家管理界面 Tab 标签的布局显示异常问题
- **多语言翻译**：改进了 `query.port`、`rcon.password`、`rcon.port` 等含点号属性的翻译逻辑，新增 `getLabel` 函数支持手动翻译表
- **更新功能架构检测**：修复了更新功能中硬编码 `linux-x64`/`linux-arm64` 的问题，改为自动检测平台（`win`/`linux`/`macos`）和架构组合
- **更新功能 Asset 查找**：改进了更新功能中 Asset 文件查找逻辑，支持精确匹配 → 模糊匹配 → 关键词匹配三级回退机制
- **caxa 可执行文件检测**：改进了 caxa 打包环境下可执行文件路径检测逻辑，支持从多个可能位置查找（当前工作目录、`process.argv[0]` 目录、`process.argv[1]` 目录），并添加 argv 扫描兜底机制

---

## [2.1.5] - 2026-05-17

### 🐛 Bug 修复

- **状态指示器脉冲动画被截断**：修复了实例列表界面中服务器状态为"运行中"时，状态小绿点的脉冲圆环动画左侧被 `overflow` 截断的问题
  - 移除了实例卡片名称容器的 `overflow-hidden` 类
  - 状态显示区域设置 `overflow: visible`
  - 给 `.status-indicator` 增加 `padding: 3px` 和 `box-sizing: content-box`，为动画预留空间

---

## [2.1.4] - 2026-05-15

### 🐛 Bug 修复

- **实例设置对话框布局**：修复了实例详情页右上角设置按钮弹出的对话框中，"服务器启动文件"下拉框和"刷新"按钮换行显示的问题，改为同一行并排显示
  - 将 `input-group` 布局改为 `d-flex gap-2 align-items-center` 布局
  - `CustomSelect` 组件包裹在 `flex:1; min-width:0` 的 div 中自动填充剩余空间
  - 刷新按钮添加 `flex-shrink-0` 防止被压缩
- **JVM 参数修改不生效**：修复了在实例设置对话框中修改 JVM 参数后对服务器运行没有影响的问题
  - **后端**：`/api/instances/update` 中 `javaArgs`/`jarName`/`javaPath` 的更新条件从 truthy 检查改为 `!== undefined`，确保空数组/空字符串也能正确保存
  - **后端**：`/api/server/start` 和新建实例逻辑中，`javaArgs` 回退条件从 `instConf.javaArgs || appConfig.javaArgs` 改为 `(instConf.javaArgs && instConf.javaArgs.length) ? ... : ...`，确保空数组时能正确回退到全局默认值
  - **前端**：Dashboard 的 `saveStartupSettings` 中，移除了 `if (payload.javaArgs)` 判断，改为始终将字符串按行分割并过滤为空数组，确保后端始终接收到数组而非字符串
- **Java 版本显示 "Not Installed"**：修复了当实例使用非系统包管理器安装的 Java（如 Java 管理器下载的 Java）时，实例详情页控制台卡片中 Java 版本始终显示 "Not Installed" 的问题
  - 根本原因：`system_stats` 事件中的 `javaVersion` 只检测全局默认 Java 路径（`appConfig.javaPath`，默认为 `'java'`），未考虑实例可能使用了自定义 Java 路径
  - 在实例状态中新增 `javaVersion` 缓存字段，服务器启动时自动检测并缓存
  - `system_stats` 事件优先使用当前实例缓存的 Java 版本，未缓存时异步检测并回退到全局版本
  - 后端 `/api/system/update_check` 新增返回 `publishedAt`（发布时间）字段

### ✨ 新功能

- **更新日志显示**：检查更新发现新版本时，现在可以查看更新日志和发布时间
  - 新增"发布时间"显示，格式化为本地化日期时间
  - 新增"查看更新日志"按钮，点击展开/收起 Markdown 格式的更新日志
  - 使用 marked.js 渲染 GitHub Release 的 Markdown 正文
  - 更新日志区域限制最大高度 400px，超出自动滚动
  - 新增 i18n 翻译键：`released_at`、`show_changelog`、`hide_changelog`（中英文）
- **服务器强制关闭**：新增强制关闭服务器功能，当 MC 服务器无法被正常 `stop` 命令关闭时可使用
  - 实例详情页右上角新增骷髅图标按钮（仅在服务器运行时显示），点击后弹出确认对话框
  - 确认后发送 `SIGKILL` 信号立即终止服务器进程
  - 后端新增 `/api/server/force_stop` API
  - 控制台日志记录强制终止操作
  - 新增 i18n 翻译键：`force_stop`、`force_stop_confirm_title`、`force_stop_confirm_msg`、`force_stop_sent`（中英文）

---

## [2.1.3] - 2026-05-15

### 🐛 Bug 修复

- **FRP 管理器下载 404 错误**：修复了在中国网络环境下 FRP 插件下载失败返回 404 的问题
  - 新增 `nativeHttpGet` 函数，使用 Node.js 原生 `https`/`http` 模块作为 axios 的备选下载方式，解决打包后 axios 兼容性问题
  - 修复 `applyGithubProxy` 代理 URL 拼接逻辑：旧实现用 `url.replace()` 替换域名，改为正确的代理 URL 拼接方式（`proxy + url`）
  - 重写下载逻辑，添加多源回退机制：依次尝试 GitHub 源站 → 用户配置的 GitHub 代理 → 内置镜像源（ghfast.top、mirror.ghproxy.com、gh-proxy.com），每个源先尝试 axios，失败后用 native HTTP 重试
  - 改进 `/releases` 端点：GitHub API 不可达时自动尝试代理获取版本列表
  - 添加连接超时控制（15 秒），快速失败并回退到下一个源
  - 简化前端下载逻辑，移除冗余的 URL 探测代码（后端已自动处理回退）
- **中文文件名上传乱码**：修复了 `fixFileName` 函数对已经是正确 UTF-8 的文件名进行双重编码的 bug
  - 根本原因：新版浏览器（Chrome/Firefox）发送 `filename*=UTF-8''...`（RFC 5987），busboy 会正确解码为 UTF-8，但 `fixFileName` 仍然对它做 latin1→utf8 转换，导致双重编码
  - 新增字符码点检测逻辑：如果字符串包含码点 > 0xFF 的字符（如中文字符），说明已经是正确的 UTF-8，不需要修复；如果只包含 0x80-0xFF 范围的 latin1 扩展字符，才尝试 latin1→utf8 修复
- **删除遗留前端文件**：移除了 `public/js/components/FrpManager.js`，该文件使用错误的 API 路径 `/api/frp/*`（正确路径为 `/api/plugins/mc-panel-plugin-frp/*`），实际使用的是插件自带的 `frontend/FrpManager.js`

### 🔧 优化

- **FRP 下载日志增强**：每次下载尝试都有详细日志记录（源、方式、状态码、文件大小），方便排查网络问题
- **FRP 下载进度提示**：显示当前正在使用的下载源名称（如"正在从GitHub代理下载..."），用户可感知回退过程

---

## [2.1.2] - 2026-05-14

### 🐛 Bug 修复

- **剪切/复制按钮消息显示变量名**：修复了点击工具栏剪切按钮时，Toast 提示显示原始翻译键而非实际文字的问题，补充了缺失的 `clipboard_msg` 国际化翻译键
- **拖拽上传仅上传单个文件**：修复了从资源管理器多选文件拖入面板时只上传了一个文件的问题，改进了 `handleDrop` 和 `collectFilesFromEntry` 的逻辑，确保多文件和混合文件/文件夹拖拽均能正确处理
- **大目录读取不完整**：修复了 `webkitGetAsEntry` 的 `readEntries` API 一次最多返回 100 条目时，大目录内文件丢失的问题，改为循环读取直到无更多条目
- **中文文件名上传后乱码**：修复了上传含中文文件名的文件后，在面板上显示为乱码的问题。前端在 FormData 中额外传递正确编码的 `fileNames` JSON 数组，后端优先使用该数组而非 multer 解析的 `originalname`
- **ZIP 压缩包中文文件名乱码**：修复了解压含中文文件名的 ZIP 压缩包时文件名乱码的问题。解压时检查 ZIP 条目的 UTF-8 标志位（flag bit 11），未设置时尝试用 GBK 解码文件名（兼容 Windows 中文 ZIP）
- **下载和图片预览缺少 instanceId**：修复了 `downloadFile` 和图片预览 URL 缺少 `instanceId` 参数，导致多实例环境下请求失败的问题

### ✨ 新功能

- **解压对话框交互**：解压文件时现在会弹出对话框，用户可选择解压目标目录，默认为去掉扩展名的同名文件夹（之前是直接解压到同名目录，无交互）
- **压缩/解压进度显示**：压缩和解压操作现在会显示进度条（不确定进度模式），包含操作标题和文件名信息
- **图片预览**：点击图片文件名（PNG/JPG/GIF/WebP/BMP/SVG/ICO）可进入图片预览视图，支持缩放和自适应显示
- **压缩包预览**：点击压缩包文件名可进入压缩包内容列表预览，显示文件名、大小、压缩大小，支持直接点击"解压"按钮
- **新增后端 API**：
  - `GET /api/files/archive-list` — 列出压缩包内的文件列表（支持 GBK 文件名解码）
  - `GET /api/files/preview-image` — 图片流式预览（支持 MIME 类型识别和缓存头）
- **解压支持指定目标目录**：后端 `/api/files/operate` 的 `extract` 操作现在支持 `destination` 参数，允许指定解压目标路径

### 🔧 优化

- **文件图标增强**：图片文件（PNG/JPG/GIF 等）现在显示专属的图片图标（`fa-file-image`），而非通用文件图标
- **fixFileName 更健壮**：改进了文件名编码修复函数，添加安全检查，只在解码结果有效时才替换，避免破坏已正确编码的文件名
- **ZIP 解压路径安全**：解压时对每个条目的输出路径进行路径遍历检查（`startsWith` 验证），防止恶意 ZIP 文件的路径穿越攻击

---

## [2.1.0] - 2026-05-12

### ✨ 新功能

- **插件权限系统**：插件现在需要在 `plugin.json` 中声明所需的权限，运行时进行权限检查
- **插件设置系统**：支持插件自定义设置界面，用户可在面板中配置插件参数
- **插件存储系统**：插件拥有独立的键值对存储空间，支持持久化数据
- **插件事件系统**：插件可监听和触发自定义事件，实现插件间通信
- **插件状态监控**：支持查询插件的运行状态和生命周期
- **插件依赖管理**：插件可声明对其他插件的依赖关系
- **插件 API 版本控制**：引入 API 版本号，确保向后兼容性
- **新增后端 API**：
  - `GET /api/plugins/:id/permissions` — 查询插件权限
  - `GET /api/plugins/:id/settings` — 获取插件设置
  - `POST /api/plugins/:id/settings` — 保存插件设置
  - `GET /api/plugins/:id/storage` — 读取插件存储
  - `POST /api/plugins/:id/storage` — 写入插件存储
  - `DELETE /api/plugins/:id/storage/:key` — 删除插件存储项
  - `GET /api/plugins/:id/status` — 查询插件状态
  - `POST /api/plugins/:id/emit` — 触发插件事件
