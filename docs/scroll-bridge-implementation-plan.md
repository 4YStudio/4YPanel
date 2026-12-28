# 卷轴兼容层实施计划（Bridge Implementation Plan）

> 依据：`docs/scroll-native-bridge-plan.md`（v5 最终口径）
> 状态：已批准，待执行
> 目标：把「MSMP → RCON → 数据包采样 → 内部 Legacy 实现」的原生兼容层落地到 `scroll-engine.js`，对外提供**唯一**稳定语义 API；旧卷轴（旧接口）在市场/上传/加载三处全部拒绝，商店卷轴按新契约重写。

---

## 0. 已定口径（不可违背）

1. **兼容层是唯一通道**：卷轴不暴露/不允许 `sendCommand`、`onLog`、raw 等直通接口。
2. **旧卷轴禁止安装/运行**：manifest 必须含 `apiVersion`（当前为 `"1"`）与 `requires`/`optional`；缺失或使用旧接口 → 市场下载 / 后台上传 / 实例加载三处拒绝。
3. **旧版 MC 仍支持**：由兼容层**内部**适配器（命令 + RCON + 日志 + 数据包）实现同一套语义 API，对卷轴透明。
4. **卷轴可感知版本与能力**：`scroll.mc.*`、`scroll.capabilities.has/list/require`；能力 ID 由兼容层统一维护。
5. **适配责任**：语法/格式差异由兼容层翻译；`requires` 缺失引擎不启用该卷轴；`optional` 缺失由卷轴开发者用 `capabilities.has()` 自行降级。
6. **接入顺序**：MSMP（1.21.9+）> RCON > 数据包采样 > 文件 > 内部 Legacy；任何一步失败自动降级，不阻塞实例启动。

---

## 1. 模块拆分（新增 `bridge/` 目录）

```
bridge/
  index.js              ScrollBridge 门面：能力注册/路由/生命周期/事件总线
  capabilities.js       能力清单 + (mcVersion, loader, core) → 能力表 + 运行时探测合并
  manifest.js           manifest v2 校验（apiVersion/requires/optional/权限/互斥）
  context.js            生成卷轴沙盒 ctx（只暴露语义 API + 能力查询）
  errors.js             BridgeError（统一错误码）
  adapters/
    smp.js              MSMP JSON-RPC over WebSocket 客户端 + 能力映射
    rcon.js             RCON 协议客户端（纯 net，请求 ID 关联）
    sampler.js          数据包生成/部署/读取（tick 采样 → storage）
    legacy.js           内部旧版实现（命令 + 事件解析 + 文件），不对卷轴暴露
  translate/
    text.js             便携内容模型 → MSMP Message / tellraw JSON / SNBT
    commands.js         命令跨版本改写（扩展现有 mc-compat.js）
    events.js           日志/通知 → 规范化事件（含 death reasonCode）
  config.js             自动注入/回滚 server.properties（MSMP + RCON + 端口/secret）
  parity.js             跨版本契约测试辅助（golden fixtures）
```

**接入点**
- `scroll-engine.js`：`createContext()` 改由 `bridge/context.js` 生成；`loadScroll()` 前跑 `manifest.js` 校验；`handleConsoleLog/handlePlayerJoin/...` 改为把原始事件喂给 `bridge/adapters/legacy.js`，由它产出规范化事件再进 `holder.eventListeners` 的语义事件总线。
- `server.js`：实例启停处加载 `bridge/config.js`（注入/回滚配置与端口/secret 存储）；保留现有日志批处理与门控优化；`appendLog` 不再直接面向卷轴契约。
- `docs/scrolls_shop/*`、`docs/scrolls_shop/update.js`：上架校验 manifest v2；重写全部商店卷轴 zip；重新生成 `scrolls.json`。
- `types/scroll-api.d.ts`、`scripts/create-scroll.js`、`docs/scrolls-guide/*`：全部升级到新 API 契约与模板。
- `scroll-engine.js` 的 `getAllScrolls()` 返回增加 `apiVersion`、`requires/optional` 缺失项、`compatibility` 状态供面板展示。

---

## 2. Manifest v2 契约与校验

```json
{
  "id": "villager-trade",
  "apiVersion": "1",
  "requires": ["entity.villager.trade"],
  "optional": ["ui.dialog"],
  "minVersion": "1.14",
  ...其余既有字段
}
```

校验规则（`bridge/manifest.js`）
- `apiVersion` 必须存在且为受支持大版本（当前 `"1"`）；缺失/未知 → `LEGACY_SCROLL_UNSUPPORTED` / `UNSUPPORTED_API_VERSION`。
- `requires`、`optional` 必须为字符串数组，元素必须在能力清单中存在（未知能力视为拼写错误 → 拒绝），且两者不能有交集。
- `minVersion`/`maxVersion` 可选，按 MC 版本号做比较（非严格语义化，按 `major.minor.patch` 数值比较；`*` 表示不限）。
- 权限（`permissions`）沿用现有字段，引擎侧强制校验。
- **校验入口三处**：
  1. 面板上传/导入接口（`POST /api/scrolls/...`）→ 返回结构化校验错误，不落盘；
  2. 商店 zip 打包（`update.js`）与市场端校验；
  3. 引擎加载（`loadScroll`）→ 旧卷轴记录 `incompatible` 状态并跳过，不进入 `holder.scrolls` 激活态。
- 静态扫描（可选增强）：检测源码中出现 `sendCommand(`、`onLog(`、`raw.` 等禁止调用 → 拒绝/提示（lint 工具 `scripts/lint-scroll.js`）。

---

## 3. 卷轴侧 API v1（最终签名）

```js
// —— 环境 / 能力 ——
scroll.api.version                    // "1"
scroll.mc = { version, loader, core, protocol, atLeast(v) }
scroll.capabilities = { has(id), list(), missing(ids), require(ids) }

// —— 事件（规范化模型）——
scroll.events.on(name, handler) -> unsubscribe
// player.join/quit/chat/death/advancement/bed_enter/bed_leave
// server.start/stop/saved   world.time/world.weather
// 事件对象字段规范：
// player.join { player:{id,name}, at }
// player.death { player:{id,name}, reasonCode, message, at }
// player.chat  { player:{id,name}, message, at }

// —— 玩家 ——
scroll.players.list() -> [{id,name}]
scroll.players.get(player) -> { id, name, pos:{x,y,z}|null, dimension|null, health|null, gameMode|null, online }
scroll.players.stats(player) -> { playSeconds, distanceMeters, kills, deaths, mined, ... } | null
scroll.players.give(player, item, count=1)
scroll.players.teleport(player, {x,y,z,dimension?} | playerName)
scroll.players.kick(player, message?)
scroll.players.effect(player, effectId, {seconds, amplifier, hideParticles})
scroll.players.setGameMode(player, mode)

// —— 世界 / 服务器 ——
scroll.world.time.get() -> number(0..23999)
scroll.world.time.set(ticks) / .add(ticks)
scroll.world.weather.get() -> 'clear'|'rain'|'thunder'
scroll.world.weather.set(state)
scroll.world.gamerules() -> Record<string, boolean|number>
scroll.world.getGamerule(key) / .setGamerule(key, value)

scroll.server.status() -> { started, version:{name,protocol}, onlineCount }
scroll.server.save(flush=true)
scroll.server.stop()
scroll.server.settings() / .setSetting(key, value)

// —— 消息 ——
scroll.messages.send(target, content)      // content: string | {text,color?,bold?,italic?,click?,hover?}
scroll.messages.actionbar(target, content)
scroll.messages.title(target, {title, subtitle?, fadeIn?, stay?, fadeOut?})
scroll.messages.sound(target, soundId, {volume?, pitch?})

// —— 玩家聊天命令（语义化）——
scroll.commands.register({ command, aliases, description, usage, cooldown, adminOnly, handler(ctx) })

// —— 既有语义能力保留 ——
scroll.storage / sharedStorage / playerData
scroll.schedule / scheduleOnce / scheduleCron / sleep
scroll.services.*（registerService/getService/...）
scroll.http.*（保持 allowedHosts 白名单）
scroll.logger.*
```

**移除（不提供给卷轴）**：`sendCommand`、`onLog`、`onChat`、`onDeath`、`onAdvancement`、`onPlayerJoin/Quit`、`onServerStart/Stop`、`broadcast`、`sendMessage`、`sendActionBar`、`sendTitle`、`playSound`、`sendRichMessage`、`sendButton`、`sendPagedMessages`、`silenceCommandFeedback`、`getOnlinePlayers`（由 `players.list` 替代）、`isServerRunning`（由 `server.status().started` 替代）、`raw.*`。

错误模型：
```js
{ ok:false, error:{ code, message, capability?, details? } }
// code: CAPABILITY_UNAVAILABLE | UNSUPPORTED_VERSION | SERVER_NOT_READY | TIMEOUT
//       | RATE_LIMITED | INVALID_ARGUMENT | INTERNAL
```
语义 API 返回值规则：查询类失败抛 `BridgeError`（带 `code`）；动作类失败同样抛错，便于 `try/catch`。

---

## 4. 能力清单（v1 初始目录）

`bridge/capabilities.js` 维护：`id → { 语义, 各版本/加载器支持矩阵, 探测方式, polyfill }`

| 能力 ID | 1.21.9+/26.x | 1.20.x–1.21.8 | ≤1.12 | 说明 |
|---|---|---|---|---|
| `players.list` | MSMP `players` | RCON `list` 解析/在线表 | 同左 | 在线玩家 |
| `players.kick` | MSMP `players/kick` | RCON `kick` | RCON | |
| `players.position` | 采样器/RCON | 采样器/RCON | 采样器/RCON | 需 `sampler` 或 RCON |
| `players.stats` | stats 文件 | stats 文件 | 不支持（旧格式无 JSON） | 零命令 |
| `players.give` | RCON `give` | RCON `give` | RCON（旧物品 ID 映射） | |
| `players.teleport` | RCON `tp` | RCON `tp` | RCON `tp` | |
| `players.effect` | RCON `effect` | RCON | 不支持 | |
| `players.game_mode` | SMP settings+RCON | RCON | RCON | |
| `world.time.get/set/add` | 采样器/RCON + MSMP 无 | RCON `time` | RCON `time` | 输出解析按版本 |
| `world.weather` | RCON `weather` | RCON | RCON | |
| `world.gamerules` | MSMP `gamerules` | RCON/本地缓存 | RCON | 26.x 规则改名由 translate 处理 |
| `messages.send/actionbar` | MSMP `system_message` | RCON `tellraw`/`title` | RCON | 文本组件由 translate 处理 |
| `messages.title` | RCON `title` | RCON `title` | RCON | |
| `messages.sound` | RCON `playsound` | RCON | RCON（旧音效名映射） | |
| `server.status` | MSMP `server/status` | 面板状态 + RCON `list` | 同左 | |
| `server.save/stop` | MSMP | RCON/stdin | RCON/stdin | |
| `server.settings` | MSMP `serversettings` | 读写 server.properties（重启生效提示） | 不支持 | 能力标志说明是否热生效 |
| `events.player.join/quit` | MSMP 通知 | 日志解析 | 日志解析 | |
| `events.server.start/stop/saved` | MSMP 通知 | 日志解析 | 日志解析 | |
| `events.player.chat` | 日志（1.21.9+ MSMP 无聊天通知） | 日志 | 日志 | 后续扩展可替换 |
| `events.player.death` | 日志（reasonCode 规范化） | 日志 | 日志 | |
| `events.player.advancement` | 日志 | 日志 | 日志 | |
| `events.player.bed_enter/leave` | 数据包 advancement/采样 | 同左 | 日志 | 能力可选 |
| `ui.dialog` | 26.x `dialog` 命令 | 不支持 | 不支持 | 示例可选能力 |

> 能力探测：静态表初值 + 运行时探测校正（MSMP `rpc.discover`、RCON `list` 探活、采样器部署状态、stats 文件存在、核心识别）。未知/不满足能力的调用抛 `CAPABILITY_UNAVAILABLE`。

---

## 5. 适配器实现要点

### 5.1 `adapters/smp.js`（MSMP）
- 配置注入（`bridge/config.js`）：`management-server-enabled=true`、`management-server-host=127.0.0.1`、`management-server-port=<分配空闲端口>`、`management-server-tls-enabled=false`（loopback）；`management-server-secret` 为空时启动后回读服务端生成的 40 字符值；记录原值以便关闭开关/卸载时恢复。
- 连接：Node 24 内置 WebSocket（或显式加 `ws` 依赖，二选一，优先内置）；请求超时、`id` 匹配、断线指数退避重连。
- 握手：连接后 `rpc.discover`，缓存方法/通知 schema；**按 schema 生成位置参数（`params` 数组）**；协议版本记录到实例 bridge 状态。
- 通知：`notification/players/joined|left`、`server/started|stopping|saving|saved|status` → bridge 事件总线；`server/status` 心跳通知用于健康检查。
- 映射方法：`players`、`players/kick`、`server/status`、`server/save`、`server/stop`、`server/system_message`、`gamerules`、`serversettings/*`。
- 启动时序：26.2+ 管理服务器早于游戏服启动，允许提前 `rpc.discover` / `server/status`；`started:false` 期间查询返回 `SERVER_NOT_READY` 或按能力降级。

### 5.2 `adapters/rcon.js`
- 纯 `net` 实现 Source RCON 协议（包类型 3 鉴权 / 2 命令 / 0 响应），请求自增 `id`，单连接串行队列 + 超时（默认 3s）+ 重连；只绑定本机端口。
- 配置注入：`enable-rcon=true`、`rcon.port=<空闲端口>`、`rcon.password=<随机>`；回滚记录同 MSMP。
- 暴露内部方法 `execute(command, {timeout}) -> { ok, output }`（仅 bridge 内部使用，不对卷轴暴露）。
- 能力实现：动作类直接执行命令；查询类按“版本感知的输出解析器”解析指定命令的回包（如 `time query`、`data get entity <p> Pos`），不再泛化解析控制台日志。
- 保留 `mc-compat.adaptCommand` 并扩展（26.x/1.21.x/1.20.x/旧版）。

### 5.3 `adapters/sampler.js`（数据包采样器）
- 按实例部署 `instances/<id>/<level-name>/datapacks/4ypanel_bridge/`：
  - `pack.mcmeta`（按版本设置 `pack_format` / `supported_formats`）
  - `data/4ypanel_bridge/function(s)/`（单复数目录兼容）
  - `tick.json` 挂 `tick` 函数：每 N tick 采样一次玩家位置/维度/血量/时间/天气写入 `storage 4ypanel:snapshot`
  - 1.20.2+ 用函数宏；旧版用固定函数
- 面板每 N 秒用**一条** RCON：`data get storage 4ypanel:snapshot players` 取回缓存快照，供 `players.position` / `world.time.get` 等使用（快照过期 -> `SERVER_NOT_READY` 或降级到单次 RCON 查询）。
- 关闭/卸载：移除数据包目录（备份原状无；不影响其他数据包）。
- 开销控制：N tick 可配置（默认 20 tick = 1s 或 40 tick），仅在启用相关能力卷轴时部署。

### 5.4 `adapters/legacy.js`（内部旧版实现）
- 仅当 MSMP/RCON/采样器不可用或旧版本时作为语义能力的实现来源。
- 事件来源：现有 `server.js` 日志解析 + `scroll-engine.js` 聊天/死亡/成就匹配逻辑下沉到这里，产出**规范化事件模型**（含 `death.reasonCode` 映射表）。
- 命令来源：stdin 或 RCON，统一经 `translate/commands.js`。
- 仍是 bridge 内部实现，**不暴露 raw 接口**；能力缺失则返回 `CAPABILITY_UNAVAILABLE`。

### 5.5 `translate/text.js`
- 输入便携内容 `string | { text, color?, bold?, italic?, click?, hover? }`。
- 版本输出：
  - 1.21.5+/26.x → SNBT 文本组件
  - ≤1.21.4 → JSON 文本组件
  - MSMP `system_message` 可用时 → 直接构造 Message 对象
- 统一生成 `tellraw`/`title`/`actionbar`/`bossbar` 等命令文本。

### 5.6 `translate/events.js`
- 死亡 `reasonCode` 规范化：`fall/lava/drown/explosion/player/mob/fire/cactus/void/starvation/freeze/suffocation/magic/falling_block/thorns/unknown`（覆盖中英文核心文案，按版本/语言表映射）。
- 聊天消息/join/quit/advancement 规范化对象，字段固定。

---

## 6. 面板端改动

- `ScrollManager.js`：卷轴卡片展示 `apiVersion`、兼容状态（能力满足/缺失项/不支持原因）；操作按钮对不兼容卷轴禁用“启用/配置”或隐藏；不提供旧接口开关。
- 上传/安装接口与管理接口：接入 `manifest.js` 校验（拒绝旧卷轴并返回具体缺失项）。
- 卷轴系统设置页：显示实例 bridge 状态（MSMP/RCON/采样器/内部 Legacy）、协议版本、能力清单与来源；可关闭原生桥（自动回退，但不解除旧卷轴限制）。
- `server.js`：实例启动前调用 `bridge/config.js` 注入配置；停止/删除实例/关闭开关时清理注入（恢复原值）与数据包。

---

## 7. 商店卷轴重写清单（全部必须重写）

| 卷轴 | 迁移要点 | 涉及能力 |
|---|---|---|
| `fast-sleep` | 躺床用 `events.player.bed_enter/leave`；倒计时用 `world.time.get/set` + `messages.actionbar`；移除 datapack 自写逻辑 | `player.bed_events`, `world.time`, `messages.actionbar`, `messages.send`, `player.quit` |
| `welcome-scroll` | 进服用 `events.player.join` + `messages.send` | `messages.send`, `events.player.join` |
| `auto-announcer` | 用 `schedule` + `messages.send/actionbar/sound` | `messages.*` |
| `auto-cleaner` | 用 `world`/`players.list` 与否按需；命令改为语义 `server`/`entities`?（无对应语义则用 bridge 内部能力，不暴露 raw） | `schedule`, `messages.send` |
| `auto-saver` | `server.save(flush)`、`server.start/stop` 事件 | `server.save`, `events.server.*` |
| `death-coords` | `events.player.death` + `players.get` | `events.player.death`, `players.position` |
| `health-guardian` | `events.player.join/quit` + `players.list` | `events.player.join/quit` |
| `player-growth` | `players.stats`（stats 文件）+ `players.get`（采样器）替代 `data get`；对话改 `commands.register`/事件；去掉 5s/500ms 轮询 | `players.stats`, `players.position`, `commands.register` |
| `player-teleport` | `players.teleport` + 能力检测 | `players.teleport` |
| `safe-world` | `world.gamerules()` / `setGamerule()` 替代命令拼接 | `world.gamerules` |

每个重写卷轴需：
- manifest 加 `apiVersion: "1"`、`requires`/`optional`
- 删除所有 `sendCommand/onLog/onChat/onDeath/...` 旧接口
- 增加 `capabilities.has()` 分支与错误处理
- 本地用 mock/真实实例（26.x Paper + 1.20.4 + 1.12 至少各一）跑通

工具链更新：
- `scripts/create-scroll.js` 模板改为新 API + manifest v2
- `types/scroll-api.d.ts` 更新为新 API
- `docs/scrolls-guide/*` 更新（新教程、能力表、迁移指南）
- `docs/scrolls_shop/update.js` 增加 manifest 校验与 `scrolls.json` 兼容字段

---

## 8. 测试与验收

- **契约/单元测试**（`scripts/scroll-bridge-tests/`）：
  - 使用 mock MSMP WebSocket 服务器（`ws`）、mock RCON 服务器（`net`）、mock 日志/数据包回包，验证 adapter 解析与能力路由
  - 跨版本 golden fixtures：`1.12.2`、`1.20.4`、`1.21.4`、`1.21.9`、`26.3` 的能力表与事件模型一致性（`parity.js`）
  - manifest 校验单测（缺失 apiVersion/未知能力/requires 与 optional 交集/旧接口静态扫描）
- **lint**：`node scripts/lint-scroll.js <dir>` 检测禁用 API/旧回调/缺声明
- **集成**（人工/脚本）：真实 Paper 26.x 与 Paper 1.20.4 启动实例，验证 MSMP/RCON 注入、事件推送、命令回包、降级、卸载清理
- **验收指标**：
  - 20 人在线：卷轴侧命令数下降 ≥ 80%（对比 Phase 0 基线）
  - 日志管线耗时下降 ≥ 50%，事件循环无 >50ms 抖动
  - 移除卷轴无残留定时器/挂起 Promise/未关闭 socket；实例重启自动重连
  - 旧卷轴三入口被拒，错误信息明确
  - 旧 MC 版本通过内部 Legacy 实现保持语义 API 可用（除能力表不支持项）

---

## 9. 里程碑与排期（单人估算）

| 里程碑 | 内容 | 预计 |
|---|---|---|
| M1 | `bridge/` 骨架 + 错误模型 + `capabilities.js` 目录 + manifest v2 校验 + 三入口拒绝旧卷轴 + `lint-scroll` | 3~4 天 |
| M2 | `rcon.js` + `config.js` 注入/回滚 + `translate/commands.js` 扩展 + `legacy.js` 事件规范化（join/quit/chat/death/advancement）+ context 新 API 骨架（先只含 storage/schedule/events/players.list 等） | 4~5 天 |
| M3 | `smp.js`（WebSocket/JSON-RPC/rpc.discover/通知）+ 配置注入整合 + 能力映射 + 面板桥状态展示 | 5~6 天 |
| M4 | `sampler.js` + stats 文件数据源 + `translate/text.js` + `world/players.get` 等能力落地 | 3~4 天 |
| M5 | 重写 10 个商店卷轴 + 更新脚手架/类型/指南/商店校验 + 重新生成 `scrolls.json` | 4~6 天 |
| M6 | 契约测试/回归与跨版本实测 + 面板 UI 完善 + 文档收尾 | 2~3 天 |

**执行顺序**：M1 → M2 → M3 → M4 → M5 → M6。
当前从 M1 开始；M1 完成后可先把 `player-growth`/`fast-sleep` 的最小重写版在 M2/M3 中途接入验证。

---

## 10. 风险控制

- **改造期现存卷轴失效**：按设计旧卷轴一律拒绝，改造前先备份 `instances/*/scrolls`；开发期仅用重写后的卷轴验证；面板保留“不兼容已跳过”的可见状态避免困惑。
- **MSMP 跨版本差异**：以 `rpc.discover` 为唯一依据，方法缺失自动降级；记录每实例协议版本到日志/面板。
- **RCON 未启用/被占用**：端口从系统分配（listen 0 取端口），写配置失败则降级 stdin/日志，不阻断实例启动。
- **采样器开销/兼容**：仅在有卷轴声明相关能力时部署；tick 频率可配置；卸载清理；能力缺失时返回明确错误。
- **旧版本（≤1.12）格式**：`mc-compat` 适配表集中维护；能力表诚实标不支持，不返回假数据。
