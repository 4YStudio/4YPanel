# 卷轴系统原生对接（Bridge）设计 v3

> 状态：调研 + 设计稿（Phase 0 旧引擎优化首批已完成）
> 关联代码：`scroll-engine.js`、`server.js`（日志管线）、`mc-compat.js`、`docs/scrolls_shop/*`、`instances/*/scrolls/*
>
> **v5 修订（最终口径）**：兼容层是卷轴与 MC 实例之间的**唯一通道，无 raw 逃生舱**；旧卷轴（使用 sendCommand/onLog 等旧接口）**不允许安装/运行**，全部需按新契约重写；旧版 MC 仍通过兼容层内部适配器支持。

---

## 0. v2 修订说明（新增调研结论）

v1 曾把「数据包 + RCON 原版桥」作为核心方案。经补充调研，Minecraft Java 版自 **1.21.9** 起内置了官方的 **Minecraft Server Management Protocol（MSMP，服务端管理协议）**：
JSON-RPC 2.0 over WebSocket，带请求 ID、运行时 `rpc.discover` 能力发现和推送通知，原生支持 Vanilla，Paper 也在 `server.properties` 中支持对应配置项。本项目主要面向 26.x，因此它比数据包方案更原生、更稳定、几乎不需要版本硬编码。

**修订后的优先级：**

```
1. MSMP（官方管理协议）        ← 有就用：状态/玩家/事件/设置/系统消息
2. RCON（带请求 ID 的命令通道） ← 任意命令执行与回包关联
3. 数据包采样器（tick 函数）    ← 只补 MSMP 没有的高频聚合数据（位置/时间/睡眠等）
4. 可选扩展（自定义 RPC 方法）  ← 将来若要插件/模组，注册到同一协议命名空间
5. 内部旧版实现（命令+日志，仅作适配器内部实现，不暴露给卷轴）← 用于 1.21.9 之前及异常情况的兼容实现
```

数据包方案降级为「补充采样器」，不再是整个桥的主体。

---

## 1. 现状问题回顾

现有卷轴与 MC 的交互只有：

1. `scroll.sendCommand()` → `stdin` 写入命令；
2. `onLog` / `onChat` / `onDeath` / `onAdvancement` → 解析 `stdout` 文本。

**性能**：每条日志走全量管线（全量 normalize → 每行 × 所有 `onLog` → 中英死亡/聊天正则 → socket 广播 + 磁盘 append）；脚本高频轮询（`player-growth` 20 人 ≈ 8 条/秒，`fast-sleep` 每秒 5 条，500ms 对话轮询）；慢任务重叠；卸载后定时器/`sleep` 泄漏；`stdin` 无错误保护。
**兼容性**：日志文本即协议（语言/核心/插件改写/版本格式差异）；回包无请求 ID，只能靠玩家名 + 时间窗匹配；全局副作用（`gamerule sendCommandFeedback`、scoreboard 命名冲突、向世界写数据包、`/reload`）。

---

## 1.5 核心定位：稳定契约层 + 版本/能力感知（v3/v4）

**卷轴不需要关心版本差异的“写法”（语法/格式/命令/日志），但必须能知道当前环境的“能力”（有哪些功能可用）。**

```
卷轴（只面向 stable API + 能力表）
        │   统一输入输出（方法/字段/事件/错误码固定）
        │   环境信息：mcVersion / family / loader / capabilities
Scroll Bridge Layer（本兼容层）
        │   版本翻译层（Version Translation Layer） + 能力登记表（Capability Registry）
        ├── MC 26.x / 1.21.9+ 适配器   （MSMP + RCON + 数据包采样）
        ├── MC 1.20.x / 1.21.x 适配器  （RCON + 文件 + 数据包 + 日志事件）
        ├── MC 1.12 及更早适配器        （RCON/stdin + 日志，降级能力）
        └── 将来 MC 27.x 适配器         （随面板升级发布，旧卷轴不变）
```

### 1.5.1 统一输入（卷轴 → MC）

卷轴调用的是**语义动作/查询**，而不是版本相关的命令文本：

```js
// 统一写法（任何 MC 版本都成立）
await scroll.world.time.get()                       // → number（统一为 0~23999 的 daytime tick）
await scroll.players.list()                         // → [{ id, name }] 统一字段
await scroll.players.get('Steve')                   // → { pos:{x,y,z}, dimension:'overworld', health, gameMode, ... }
await scroll.messages.send('@a', { text:'你好', color:'gold', overlay:false })
await scroll.players.give('Steve', 'minecraft:bread', 8)
await scroll.world.setTime(1000)
await scroll.world.setWeather('clear')
await scroll.server.save(true)
await scroll.players.teleport('Steve', { x:0, y:64, z:0 })
```

兼容层负责把这些语义翻译为该版本的实现：

| 语义能力 | 26.x 实现 | 1.21.9+ / 1.21.x 实现 | 1.20.x 实现 | 1.12 实现 |
|---|---|---|---|---|
| `world.time.get()` | 采样器/`time query minecraft:day` | 同左（保留旧语法分支） | `time query daytime` | 类似命令 |
| `messages.send()` | MSMP `system_message` / SNBT 文本组件 | JSON/SMP | JSON `tellraw` | JSON `tellraw` |
| `world.gamerules()` | MSMP `gamerules` | 1.21.9+ MSMP；更早命令 | 命令 + 本地缓存 | 命令 |
| `players.give()` | RCON `give` | RCON `give` | RCON `give` | RCON `give`（旧物品 ID 映射） |
| `players.get().pos` | 数据包采样 + RCON storage | 同左 | 同左 | 降级为逐玩家查询 |
| `player.bed_enter` 事件 | 数据包 advancement / SMP 扩展 | 同左（advancement） | 同左 | 日志/降级 |

**说明（v5 强化）**：卷轴**不再拥有** `sendCommand('...')`、`onLog(...)` 这类直通命令/原始日志的公开接口。旧卷轴里的命令拼接与日志解析**不能透过兼容层运行**：兼容层内部可以仍用命令/日志去实现旧版本语义（内部实现细节），但卷轴永远只调语义 API。

### 1.5.2 统一输出（MC → 卷轴）

事件与查询结果使用**规范化数据模型**，屏蔽本地化文本和格式差异：

- **事件名固定**：`player.join`、`player.quit`、`player.chat`、`player.death`、`player.advancement`、`player.bed_enter`、`player.bed_leave`、`server.start`、`server.stop`、`server.saved`、`world.time`、`world.weather` …
- **字段类型固定**：UUID 统一小写带连字符；坐标统一 `{x,y,z}` 数字；维度统一 `overworld / the_nether / the_end` 或 `custom:<id>`；时间统一 `0~23999`；布尔值是真布尔；数值是真数字，不是 SNBT 文本。
- **死亡/聊天不依赖本地化**：`player.death` 提供 `reasonCode`（如 `fall`、`lava`、`player`、`mob`、`unknown`）+ 原始 `message`，卷轴按 `reasonCode` 判断而非匹配中文/英文句子；聊天事件来自日志/扩展，字段固定为 `{ player:{id,name}, message, raw }`。
- **统一错误模型**：`{ ok:false, error:{ code:'CAPABILITY_UNAVAILABLE'|'SERVER_NOT_READY'|'TIMEOUT'|'RATE_LIMITED'|'INVALID_ARGUMENT'|'UNSUPPORTED_VERSION', message } }`，不再返回 `undefined`/真假混杂。
- **旧字段兼容**：现有 `onPlayerJoin`/`onDeath`/`onLog` 等回调结构保留，新增事件走 `scroll.events.on(...)`，旧回调内部由引擎适配成同一规范化模型。

示例（26.x 与 1.20.x 返回完全一致）：

```js
scroll.events.on('player.death', (e) => {
  // e = { player:{id,name}, reasonCode:'fall', message:'Steve fell from a high place', at:1710000000000 }
  // 旧版/新版/不同语言核心：reasonCode 相同
});

const st = await scroll.players.get('Steve');
// st = { id:'8667...', name:'Steve', pos:{x:1.5,y:64,z:-3}, dimension:'overworld',
//        health:20, gameMode:'survival', online:true }
```

### 1.5.3 「不回退」保证（Durable Scroll Contract）

1. **API 语义版本化**：Bridge API 有 `apiVersion`（如 `1.x`），采用**加法式演进**（新增方法/字段只增不改不删）；破坏性变更只允许通过新大版本 + 长期兼容垫片（shim）完成。
2. **卷轴只需声明可选 `apiVersion`/`requires`**；未声明的老卷轴按最低保证集运行。
3. **能力降级语义**：某版本实现不了的能力，优先由下层方案 polyfill（数据包/RCON/文件）；实在做不到时返回 `CAPABILITY_UNAVAILABLE` 或触发 `unsupported` 回调，**绝不静默返回错误数据**。
4. **版本翻译集中管理**：25.x/26.x 的命令语法、SNBT/JSON 文本组件、gamerule 改名、维度/属性 ID、`data get` 输出格式、日志格式等差异全部集中在兼容层适配表（扩展现有 `mc-compat.js` 思路），并随面板更新发布。
5. **MC 新版本发布时的动作只发生在兼容层**：新增一个 adapter/版本表条目 + 契约测试，卷轴代码零改动；老卷轴继续跑在旧语义上。
6. **契约测试（Conformance Test）**：为 Bridge API 建立跨版本对照用例（同一卷轴脚本跑在 1.12 / 1.20.x / 1.21.x / 26.x，断言输入输出 schema 一致、事件 reasonCode 一致），作为每次发布验收门槛。
7. **可观测与遵从**：面板显示每个能力的实际实现来源（MSMP / RCON / 数据包 / 日志）与降级情况，让卷轴开发者知道「为什么这里降级了」。

---

## 1.6 版本与能力感知（v4 新增）：区分“语法差异”与“功能有无”

需要区分两类差异，兼容层对它们的处理方式不同：

| 差异类型 | 含义 | 处理方式 |
|---|---|---|
| **语法/实现差异** | 同一件事在新旧版本写法不同：`time query daytime` vs `minecraft:day`、JSON vs SNBT 文本组件、gamerule 改名、`data get` 输出格式、日志格式等 | 兼容层**完全吸收**，卷轴不必知道 |
| **能力有无差异** | 某个版本根本没有这个功能：早期版本无村民交易、无对话框 UI、无 `execute store`、无 `sleep` 事件触发器、某些方块/物品/实体不存在等 | 兼容层**明确告知不谎报**，卷轴据此降级/提示/禁用 |

### 1.6.1 卷轴可读的环境信息

```js
scroll.mc.version          // '1.20.4' | '26.3'（面板探测到的真实版本）
scroll.mc.loader          // 'vanilla' | 'paper' | 'purpur' | 'fabric' | 'forge' | 'neoforge' | 'hybrid'
scroll.mc.core            // 'vanilla' | 'paper' | 'spigot' | 'fabric' | 'forge' | 'neoforge' ...
scroll.mc.protocol        // 协议号（若有）
scroll.mc.atLeast('1.20.5')          // 版本比较辅助
scroll.capabilities.has('entity.villager.trade')   // 语义能力判断（推荐）
scroll.capabilities.list()                          // 当前实例全部可用能力 ID
scroll.capabilities.require(['entity.villager.trade']) // 不足则抛 UNSUPPORTED_CAPABILITY
```

### 1.6.2 能力 ID 由兼容层定义并维护（稳定、语义化，不是版本号判断）

- 样例：`entity.villager.trade`、`world.time_query`、`world.time_set`、`command.execute_store`、`command.data_get`、`text.snbt_components`、`player.bed_events`、`world.gamerule.<key>`、`ui.dialog`、`world.weather_set`、`entity.item_give`、`stats.file_read`…
- 能力表由兼容层内置并按 `(mcVersion, loader/core)` 生成，同时结合**运行时探测**（`rpc.discover`、命令探活、数据包/文件可用性、核心特征）校正，不单靠版本号猜。
- 新版本/新核心发布时只需在兼容层补表项与探测逻辑；卷轴的 `capabilities.has(...)` 调用与语义 API 写法不变。
- 能力 ID 永久稳定（只增不删）；旧 ID 若语义被取代，保留并映射到新实现。

### 1.6.3 三种缺失能力的处理级别

1. **Layer polyfill（卷轴无感）**：写法差异类，兼容层自动翻译成该版本可用命令/API。
  例：`messages.send()` 自动选 MSMP `system_message` / tellraw JSON / SNBT。
2. **Scroll 自适应（推荐）**：能力有/无但功能语义不同，卷轴检查能力后选择降级逻辑。
  例：村民交易卷轴：`if (!scroll.capabilities.has('entity.villager.trade')) { 提示服主版本不支持 / 关闭交易菜单入口 }`。
3. **Manifest 硬约束（启动前拦截）**：卷轴声明必需能力，引擎在实例上直接**不启用并展示原因**（比运行中报错友好）。
  例：`"requires": ["entity.villager.trade"]` → 在 1.12 实例上卷轴卡片显示“需要村民交易能力，当前版本不支持（已跳过）”。

### 1.6.4 卷轴 manifest 新增字段（草案）+ 适配责任划分

**原则：声明由开发者做，行为适配由开发者写；兼容层只提供准确的环境/能力信息与语法翻译。**

```json
{
  "apiVersion": "1",
  "requires": ["entity.villager.trade"],
  "optional": ["ui.dialog", "player.bed_events"],
  "minVersion": "1.14",
  "maxVersion": "*"
}
```

- `requires`（开发者标注的**必须能力**）：缺任意一项时引擎**不启用该卷轴**，面板显示缺失项与原因（“需要 entity.villager.trade，当前实例不支持”）。开发者只在“没有它卷轴完全无法有意义运行”时写入。
- `optional`（开发者标注的**可选能力**）：缺了仍加载，**适配逻辑由卷轴开发者自己实现**（用 `capabilities.has()` 分支：隐藏入口/跳过功能/给玩家提示），兼容层不替开发者做业务降级。
- 未在清单中声明的能力：视为“未声明/不保证”。卷轴运行时仍可 `capabilities.has()` 查询；调用不支持的能力返回 `CAPABILITY_UNAVAILABLE`，不会静默成功。
- `minVersion`/`maxVersion`：仅作为额外保险；优先用能力声明（版本数字容易因不同加载器/核心口径不一致）。
- 兼容层只自动处理 **polyfill 类**差异（语法/格式/文案/命令改写）；**能力有无导致的业务降级由开发者负责**，兼容层只负责诚实报告状态。
- 未声明 `apiVersion` 的旧卷轴：**不允许安装/加载/运行**（面板与市场均拒绝，并提示需按新 API 重写）。

### 1.6.5 运行中调用不支持能力的统一行为

- 语义 API 调用失败返回/抛出结构化错误：`{ ok:false, error:{ code:'CAPABILITY_UNAVAILABLE', capability:'entity.villager.trade' } }`。
- 事件订阅不存在的能力（如 `player.bed_enter` 在不支持的版本）：注册不报错，但记录 `eventUnavailable`，面板可提示；调用 `capabilities.has('player.bed_events')` 可先判断。
- 引擎把实例能力快照提供给面板与卷轴，面板「卷轴管理」可显示每个卷轴的“能力满足情况”。

### 1.6.6 强制经由兼容层：禁止旧接口与旧卷轴运行（v5 最终口径）

**兼容层是卷轴与 MC 实例之间的唯一通道，不允许绕过。**

- **没有 raw 逃生舱**：`scroll.sendCommand`、`scroll.onLog`、`scroll.onChat`（原始文本形态）、获取并解析控制台日志等直通/旧式接口**不对卷轴公开**；即使调用也不存在（或直接报错）。卷轴只能使用统一语义 API + 能力声明。
- **旧卷轴全部重写**：未声明 `apiVersion` / 使用旧接口的卷轴，在**市场下载、后台上传、实例加载**三个入口全部拒绝，并给出明确提示（“该卷轴为旧版接口，需按 Bridge API 重写，不能安装”）。不是警告，是**不允许安装/运行**。
- **旧版 MC 仍然支持**：旧 MC 版本（如 1.12 / 1.20.x）由兼容层**内部适配器**用命令/日志/RCON/数据包去实现统一语义 API（这些底层细节对卷轴完全透明），卷轴不需要也不应该知道底层用了什么。
- **开发者责任**：卷轴必须声明 `apiVersion`、`requires`、`optional`，并在代码中通过 `capabilities.has()` 处理可选能力分支；兼容层只做翻译与报告能力状态，不替开发者写业务降级。
- **面板/市场约束**：市场只接受新版契约的卷轴；实例侧发现旧卷轴文件（例如升级前已存在的）时标记为“不兼容，已跳过”，不加载、不执行。
- **迁移**：所有商店卷轴需要按新 API 重写（`player-growth`、`fast-sleep`、`death-coords` 等逐个迁移），同时升级卷轴开发文档/示例与审核规则。

一句话：**兼容层是强制中间层；卷轴只能面向它编程；旧卷轴不能用“老办法”绕过它运行。**

### 1.6.7 旧版 MC 与旧卷轴的区分（重要）

- **旧版 MC 客户端/服务端仍被支持**：兼容层内部（Legacy 实现）会用命令/日志/RCON/数据包去实现同一套语义 API，卷轴仍然是同一份代码。
- **旧卷轴不被支持**：针对旧 API（sendCommand/onLog 等）写的卷轴必须重写；未通过新契约校验的卷轴在安装/上传/加载环节一律拒绝。
- 也就是说：**卷轴跟 MC 版本解耦了，但必须绑定兼容层的 API 版本；不存在“绕开兼容层直接跟 MC 对话”的合法路径。**

---

## 2. 调研结论：三层原生能力

### 2.1 官方 Minecraft Server Management Protocol（MSMP）

- **版本**：Minecraft Java 1.21.9（25w35a）加入；1.21.11 → 1.1.0 / 2.0.0；26.2 → 3.0.0（管理服务器在游戏服启动前就绪，`rpc.discover` 和 `server/status` 提前可用）；26.3 → 3.1.0。
- **传输**：WebSocket（`ws://<host>:<port>`），JSON-RPC 2.0，请求带 `id`；服务端主动推送 `minecraft:notification/...` 通知（无 `id`）。
- **配置**（`server.properties`，共 8 个键，默认关闭）：
  - `management-server-enabled=false`
  - `management-server-host=localhost`
  - `management-server-port=0`（面板应分配固定 loopback 端口写入）
  - `management-server-secret=`（首次留空由服务端生成 40 字符随机值；面板启动后回读）
  - `management-server-tls-enabled`（25w37a 起默认开启，本地 loopback 可显式关闭或配置 keystore）
  - `management-server-tls-keystore` / `management-server-tls-keystore-password`
  - `management-server-allowed-origins`（面向浏览器直连）
- **鉴权**：`Authorization: Bearer <secret>` 或 `Sec-WebSocket-Protocol: minecraft-v1,<secret>`。
- **能力发现**：`{"jsonrpc":"2.0","id":1,"method":"rpc.discover"}` 返回当前服务端支持的全部方法/通知 schema。
  协议从 1.21.9 到 26.3 已多次变更，**必须用 `rpc.discover` 而不是硬编码版本表**。
- **原生方法（按官方 wiki 汇总）**：
  - `minecraft:players`：在线玩家列表（UUID + 名称）；`minecraft:players/kick`
  - `minecraft:server/status`：`started`、在线玩家、服务端版本（name + protocol）
  - `minecraft:server/save`（`flush`）、`minecraft:server/stop`
  - `minecraft:server/system_message`：结构化 `Message`，`overlay` 控制聊天栏/actionbar，`receivingPlayers` 指定接收者（替代 tellraw / title actionbar，且由服务端处理文本组件版本差异）
  - `minecraft:serversettings/*`：难度、最大人数、MOTD、自动保存、视距、模拟距离、默认游戏模式、强制游戏模式、允许飞行、出生保护半径、空闲超时、白名单等——大多可读写
  - `minecraft:gamerules`（读取全部规则及值）、`minecraft:gamerules/update`（单条或批量）
  - `minecraft:allowlist/*`、`minecraft:bans/*`、`minecraft:ip_bans/*`、`minecraft:operators/*`
- **原生通知（推送）**：
  - `minecraft:notification/server/started | stopping | saving | saved | status | activity`
  - `minecraft:notification/players/joined | left`
  - `minecraft:notification/gamerules/updated`
  - `minecraft:notification/operators/added|removed`、`allowlist/*`、`bans/*`、`ip_bans/*`
  - `minecraft:notification/world/upgrade_started|progress|finished|failed`
- **明确不提供**（官方 25w35a 说明及后续版本保持）：
  - 不是通用控制台命令执行接口（没有 `/give`、`/tp`、`/data get` 这类任意命令入口）；
  - 不暴露玩家坐标/维度/血量/背包/统计等运行时数据；
  - 原生通知里**没有聊天、死亡、进度达成**（这些仍需日志或扩展）。
- **生态参考**：
  - 旧版本兼容插件 `spacechunks/minecraft-server-management-protocol-legacy-support`：为 1.8.8–1.21.9 的 Bukkit / Spigot / Paper / BungeeCord / Velocity / Waterfall 提供同形状的 MSMP 端点。
  - Fabric 扩展模组 `MSMP Enhanced`（`msmpenhanced:command/run`、`command/suggest`、Unix socket，可把命令输出作为结构化 Text Components 返回）与 `MSMPlus`（80+ 事件 + RPC 方法）说明官方协议支持**自定义命名空间扩展**；`msmp-console-mod` 提供 `console:send` 命令执行方法。
  - Node 客户端参考：`aternosorg/mc-server-management`、类型定义 `@minecraft-server/management-protocol`。

### 2.2 RCON（原版自带）

- 全版本可用（含 1.21.9 之前），配置 `enable-rcon=true`、`rcon.port`、`rcon.password`（仅绑定本机）。
- 协议层带请求 ID → 回包可关联；输出仍是文本，但不走控制台日志、不污染控制台、不需要 `gamerule sendCommandFeedback`。
- 唯一全版本通用的「任意命令执行 + 回包」原生通道。

### 2.3 数据包 + tick 函数（补充采样器）

- 数据包是原版特性，跨所有核心/加载器；1.13+ 可用。
- 适合做 MSMP/RCON 都不擅长的**高频聚合只读数据**：每个 tick/每 N tick 在服务端内一次性采集所有玩家位置/维度/血量/时间/天气，写入 `storage` 或 scoreboard。
- 面板每周期用**一条** RCON 命令（`data get storage 4yp:bus snapshot`）取回全部玩家的快照，替代 `O(在线人数)` 的逐玩家 `data get`。
- 1.20.2+ 函数宏可参数化调用；1.20.3+ `/return`；注意 `rpc.discover` 同款思路：数据包桥也要按 MC 版本生成/选择语法。
- 不能读聊天（数据包拿不到聊天事件）。

### 2.4 其它可选/不推荐

- **文件数据源（零侵入）**：`world/players/stats/<uuid>.json`、`playerdata/*.dat`(NBT)、`world/data/scoreboard.dat`、`usecache.json`、`server.properties`；配合 `fs.watch` 和 MSMP `saving/saved` 通知做事件触发读取。对历史累计类数据（击杀/时长/距离/挖掘/死亡）足够，实时性差。
- **Server List Ping / GameSpy4 Query**：结构化获取状态/在线人数/玩家列表，全版本可用；字段有限，适合面板状态兜底。
- **网络层代理**：能读数据包事件，但需玩家改连代理端口，且是另一套协议版本矩阵，不推荐。
- **Vanilla Java Agent / 全量插件模组矩阵**：不推荐（映射/版本维护成本过高）。

---

## 3. 修订后的架构设计

### 3.1 总体分层

```
卷轴脚本 (scroll.* API 保持兼容 + 新增结构化 API)
        │
   ScrollEngine（能力协商 / 适配器路由 / 限流 / 生命周期）
        ├── SmpAdapter          官方 MSMP：状态/玩家/事件/设置/系统消息（1.21.9+，优先）
        ├── RconAdapter         任意命令 + 请求ID（全版本，自动配置）
        ├── DatapackSampler     数据包采样器：位置/时间等聚合快照（1.13+）
        ├── ExtensionAdapter    可选扩展（自定义 RPC 命名空间 / 已知社区扩展）
        └── LegacyLogAdapter    仅层内部实现：旧版 MC / 无原生协议时提供语义能力（不对卷轴暴露）
```

每个 adapter 暴露统一能力接口，引擎按「能力优先级」路由；某能力无 adapter 支持时自动回退 Legacy（或返回明确能力错误）。

### 3.2 卷轴侧统一 Bridge API（稳定契约，内部走 adapter）

现有 `scroll.*` 保持兼容（作为 legacy 面），新的稳定契约面建议如下（命名可再定稿）：

```js
// 事件（统一规范模型，与版本/语言无关）
scroll.events.on('player.join' | 'player.quit' | 'player.chat' | 'player.death' |
                 'player.advancement' | 'player.bed_enter' | 'player.bed_leave' |
                 'server.start' | 'server.stop' | 'server.saved' |
                 'world.time' | 'world.weather', handler)

// 玩家
scroll.players.list() / scroll.players.get(nameOrUuid) / scroll.players.online()
scroll.players.give(player, item, count)
scroll.players.teleport(player, posOrPlayer)
scroll.players.kick(player, message?)
scroll.players.effect(player, effect, opts)
scroll.players.setGameMode(player, mode)
scroll.players.stats(player)        // 读 stats/<uuid>.json（零命令）

// 世界 / 服务器
scroll.world.time.get() / .set(ticks) / .add(ticks)
scroll.world.weather.get() / .set('clear'|'rain'|'thunder')
scroll.world.gamerules() / .get(key) / .set(key, value)
scroll.server.status()              // { started, version:{name,protocol}, onlineCount, tps? }
scroll.server.save(flush?) / .stop()
scroll.server.settings() / .set(key, value)

// 消息
scroll.messages.send(target, content)        // content: string | { text, color, bold, click?, hover? }
scroll.messages.actionbar(target, content)
scroll.messages.title(target, { title, subtitle, fadeIn, stay, fadeOut })
scroll.messages.sound(target, soundId, opts)

// 注意：不提供 raw.command / raw.onLog / 旧版 sendCommand 等直通入口
```

兼容层负责把上面每个调用映射到对应的 adapter 能力；同一份调用在 26.x / 1.21.x / 1.20.x / 1.12 上的**参数与返回结构相同**。

**v5 决定**：v2 里的 `scroll.sendMessage/broadcast/sendActionBar/sendCommand`、`onLog/onChat/onDeath/onAdvancement` 等旧式回调**不再作为旧卷轴兼容面保留**（即便内部复用同名底层实现，也要求卷轴按新契约重写并声明 `apiVersion`）；旧卷轴不得安装/运行，避免绕过兼容层。

- 状态 / 事件
  - `scroll.players.list()`：在线玩家（SMP `minecraft:players`，降级：面板在线表）
  - `scroll.server.status()`：`{ started, version, protocol, onlineCount }`（SMP `server/status`）
  - `scroll.players.kick(player, message?)`（SMP）
  - 事件：`onPlayerJoin/Quit`（优先 SMP 通知，降级日志）、`onServerStart/Stop`（SMP `server/started/stopping`，降级日志）、`onWorldSaved`（SMP `server/saved`，可用于触发 stats 文件重读）
- 世界 / 设置
  - `scroll.world.getGamerules()` / `setGamerule(key, value)`（SMP `gamerules`，替代 `gamerule` 命令解析）
  - `scroll.server.getSettings()/setSetting(...)`（SMP `serversettings`，替代改文件/命令）
  - `scroll.world.getTime()/setTime()/setWeather()/getWeather()`：优先数据包采样器/RCON
  - `scroll.world.save(flush?)` / `scroll.server.stop()`（SMP）
- 玩家数据
  - `scroll.players.getState(player)`：`{ pos, dimension, health, ... }`（数据包采样器 → 单条 RCON 读 storage；或 RCON 单查）
  - `scroll.data.getPlayerStats(player)`：直接读 `stats/<uuid>.json`（零命令）
- 消息 / 命令
  - `scroll.sendMessage/broadcast/sendActionBar`：优先 SMP `server/system_message`（结构化 `Message` + `overlay` + `receivingPlayers`）；`sendTitle`/`playSound` 等走 RCON 命令
  - `scroll.sendCommand(cmd)`：RCON 带 ID 执行（不再走日志回显），回包按 `id` 关联；无 RCON 时退回 `stdin`
  - `scroll.commands.execute(cmd)` 返回结构化 `{ ok, messages }`（RCON 文本 / 扩展 RPC 的结构化 Text Components）
- 查询 / 数据包
  - `scroll.query(selector, ...)` 仍可用，但内部优先 RCON 请求-响应。

### 3.3 MSMP 接入流程（面板侧）

1. **配置注入**（实例启动前，如用户未禁用原生桥）：
   - 写入 `management-server-enabled=true`、`management-server-host=127.0.0.1`、`management-server-port=<面板分配的本机空闲端口>`
   - `management-server-secret`：不存在时留空让服务端生成，首次启动后回读；或面板写入符合要求的随机值（以服务端接受为准）
   - 本地 loopback 场景显式设置 `management-server-tls-enabled=false`（或启用并配置 keystore）
   - 备份原值，可在卸载/关闭开关时恢复
2. **连接**：使用 `ws` 库（或 Node 22 内置 WebSocket）连接 `ws://127.0.0.1:<port>`，带 `Authorization: Bearer <secret>`；断线指数退避重连。
3. **握手**：连接后立即 `rpc.discover`，缓存方法/通知能力表（记录协议版本）。
4. **订阅/同步**：服务端主动推送通知；维护本地在线玩家表与服务器状态快照；`server/status` 心跳通知可用 `serversettings/status_heartbeat_interval` 调节到较长间隔（如 10~30s），彻底替代轮询。
5. **事件分发**：
   - `notification/players/joined|left` → 更新在线表 + `handlePlayerJoin/Quit`（不再依赖日志正则）
   - `notification/server/started|stopping` → `handleServerStart/Stop`
   - `notification/server/saved` → 触发 stats 文件刷新/只读数据重读
   - 其它通知映射为卷轴 `onEvent` 自定义事件
6. **能力缺失/异常**：`rpc.discover` 无对应方法、端口无法连接、TLS 不接受、服务端不支持 → 自动降级，不阻塞启动；状态展示在面板「卷轴系统设置」里（原生加速：已启用/已降级）。

### 3.4 RCON 接入流程

- 面板启动实例前写入：`enable-rcon=true`、`rcon.port=<本机空闲端口>`、`rcon.password=<随机>`（记录原值、可恢复）。
- `scroll.sendCommand(cmd)` 走 RCON 请求，返回 `{ ok, output }`；通过 `id` 与响应一一对应，解决并发/卡顿覆盖问题。
- 聊天/死亡/进度事件（MSMP 不提供）暂时仍由日志管线提供——但引擎已按监听门控，开销已降低；将来若接入扩展 RPC（`4ypanel:events/*`）再替换。

### 3.5 数据包采样器（仅补缺口）

- 面板按实例部署 `4yp:api` 数据包（版本化生成，按 `pack_format`/语法适配 1.13+；卸载/关闭开关时清理；不写进玩家的 `/reload` 之外的额外副作用）。
- 例：
  - `tick` 函数每 N tick：`execute as @a store result storage 4yp:bus snapshot.<playerName>.pos ...` 或 scoreboard 写入；时间/天气/睡觉人数一并采集。
  - 面板每 2~5 秒用**一条** RCON：`data get storage 4yp:bus snapshot`，解析后写入缓存，供 `scroll.players.getState()` 等读取。
- 相比现状：20 人 2 条命令/5 秒 → 1 条命令/周期，且无逐玩家回包洪泛。
- 数据包不负责事件（MSMP 已覆盖 join/leave/start/stop/save），只做聚合只读快照。

### 3.6 可选扩展（同一协议命名空间）

如果将来需要真正的 JVM 内存态/完整事件（聊天、死亡、进度、背包、精确位置、TPS 等），按官方「可扩展自定义命名空间」的设计，让薄插件/模组把方法注册到同一 MSMP WebSocket 上，例如：

- `4ypanel:command/run` → 返回结构化 Text Components（参考 `msmpenhanced:command/run`）
- `4ypanel:players/state` → 直接返回所有在线玩家状态
- `4ypanel:events/subscribe` 或 `notification/4ypanel/players/death` 等

这样面板只需维护**一个** WebSocket 客户端 + 一个协议；无扩展时这些方法通过 `rpc.discover` 检测不到，自动回退 RCON/数据包/日志。也可检测并兼容社区已有扩展（`msmpenhanced:command/run`、`console:send` 等）。

旧版本文案：若希望旧 Paper/Spigot 也统一走 MSMP，可选装 `minecraft-server-management-protocol-legacy-support`（1.8.8–1.21.9，Bukkit/Spigot/Paper/Velocity），但**不强制、不作为默认依赖**。

---

## 4. 兼容矩阵与降级策略

| 能力 | Vanilla 1.21.9+ / 26.x | Paper/Purpur 1.21.9+ / 26.x | Fabric/Forge/NeoForge 1.21.9+ | 1.13–1.21.8 | 1.12 及更早 |
|---|---|---|---|---|---|
| MSMP（状态/玩家/事件/设置/系统消息） | 原生 | 原生（server.properties 支持） | 理论上继承 Vanilla，需实测 | 可选 legacy 插件（Bukkit 系）/ 无 | 无 |
| RCON 命令通道 | 支持（自动配置） | 支持 | 支持 | 支持 | 支持 |
| 数据包采样器 | 支持 | 支持 | 支持 | 支持（1.13+） | 降级 |
| stats/NBT 文件读取 | 支持 | 支持 | 支持 | 支持 | 支持（格式适配） |
| 聊天/死亡/进度事件 | 日志管线（门控后） | 日志管线 | 日志管线 | 日志管线 | 日志管线 |

**探测优先级**：连接 MSMP → `rpc.discover` → 建能力表 → 连 RCON → 检查数据包可用 → 其余 Legacy。任何一步失败：降级 + 面板状态提示 + 不阻断实例启动。

**安全**
- 所有新增端口（MSMP / RCON）只绑定 `127.0.0.1`，随机强密码/secret 写入仅面板与实例可读的配置文件；不开放公网。
- 卷轴 manifest `permissions` 在引擎侧强制校验；Manager 级连通性检查与命令限流保留。
- MSMP 的 `management-server-allowed-origins` 仅按需配置，默认不允许浏览器跨源直连。

---

## 5. 实施阶段（修订版）

### Phase 0：旧版引擎优化（进行中）
- 已完成首批引擎/日志管线优化（细节见第 6 节）。
- 待办：运行时指标（每卷轴定时器数/命令速率/日志耗时/限流次数）、`scripts/scroll-simulator.js` 压测、商店卷轴激进轮询收敛、卷轴原生 `setTimeout` 改为受追踪定时器。

### Phase 1：MSMP + RCON 原生层（核心，预计 2~3 周）
- [ ] `server.properties` 自动注入/回滚（MSMP + RCON），分配本机空闲端口与 secret 管理。
- [ ] Node WebSocket JSON-RPC 客户端（`ws` 或内置 WebSocket）：`rpc.discover`、请求 ID、超时、断线重连、通知分发。
- [ ] `SmpAdapter`：status/players/join/leave/start/stop/save、gamerules、serversettings、system_message、kick。
- [ ] `RconAdapter`：命令执行 + 回包关联；替换 `sendCommand` 的默认通道（保留 stdin 回退）。
- [ ] 事件/玩家列表改由 SMP 驱动（日志 join/leave 解析仅作降级）；`onWorldSaved` 事件。
- [ ] **强制契约校验**：manifest 要求 `apiVersion` + `requires/optional`；市场下载、后台上传、实例加载三入口拒绝旧版卷轴/旧式 API 调用（不提供 sendCommand/onLog 等直通接口）。
- [ ] 卷轴开发文档/示例升级到统一语义 API（含能力声明与条件编译片段）。
- [ ] 面板展示桥状态（原生/降级、协议版本、能力列表）与卷轴不兼容提示。
- [ ] 验收：20 人在线时卷轴命令数/日志行数/CPU 对比基线明显下降；删除/停用卷轴无残留。

### Phase 2：数据源与采样器（1~2 周）
- [ ] 文件数据源：`stats/*.json`（+ 可选 NBT 解析 `playerdata/*.dat`、`scoreboard.dat`），由 `server/saved` 通知/退出事件触发刷新。
- [ ] `DatapackSampler`：按版本生成/部署 `4yp:api` 数据包，tick 函数聚合玩家位置/维度/血量/时间/天气到 `storage`，单条 RCON 读取。
- [ ] 迁移 `player-growth`（去掉 5 秒/玩家 `data get` 与 500ms 轮询）、`fast-sleep`（睡眠检测优先 MSMP/数据包/advancement，倒计时用 SMP 系统消息或批量采样）、`death-coords`（死亡仍需日志或扩展；优先 RCON 查询并受追踪）。
- [ ] stats 文件与 `usercache.json` 读取加缓存与容错（部分写入重试）。

### Phase 3：可选扩展与旧版本统一（按需）
- [ ] 统一扩展命名空间 `4ypanel:*`（Paper 插件 / Fabric 模组薄层，注册到官方 MSMP）——提供命令结构化输出、完整事件、玩家状态。
- [ ] 兼容检测社区扩展（`msmpenhanced:command/run`、`console:send`）。
- [ ] 评估对 1.8.8–1.21.8 Bukkit/Paper 自动推荐 legacy-support 插件（可选安装，不强制）。
- [ ] 不实现 Vanilla Java Agent。

---

## 6. Phase 0 已完成项（保留记录）

**`scroll-engine.js`**
- [x] `getInstanceSettings` 3 秒 TTL 校验，消除每条日志的同步 `statSync`。
- [x] `sendCommand`：`stdin.destroyed/writable` 校验、一次性 `error` 监听、实例级令牌桶限流（容量 120 / 40 条每秒）。
- [x] `filterConsoleMessageForDisplay` 快路径；`handleConsoleLog` 复用已归一化日志、无监听快速返回、按事件类型门控。
- [x] `sleep()` 可取消（卸载时以取消错误 reject）；上下文命令方法与 `schedule/scheduleOnce/scheduleCron` 销毁守卫；`schedule/scheduleCron` 异步重叠保护。
- [x] `storage/sharedStorage/playerData` 防抖异步原子写，卸载时立即刷盘。

**`server.js`**
- [x] `appendLog` 控制台广播 + `panel.log` 写入批量刷出（40ms / 16KB）。
- [x] 面板生成的 `> [卷轴]` 回显不回流卷轴 `onLog`；向 `handleConsoleLog` 传 `alreadyNormalized=true`。

---

## 7. 验收指标

- 20 人在线、典型卷轴组合：
  - 卷轴侧命令数下降 ≥ 80%（Phase 1 后，SMP 事件 + RCON 关联 + 聚合采样）
  - 日志管线处理耗时下降 ≥ 50%，面板事件循环 p99 无 > 50ms 抖动
- 稳定性：卸载卷轴无残留定时器/挂起 Promise；面板无未捕获异常；实例重启/桥断线自动重连与降级
- 兼容性：MSMP 缺失时自动降级，旧版（1.21.8 及更早）Legacy 模式不回归；`rpc.discover` 驱动，不硬编码版本方法表
- 可观测性：面板可见桥状态（原生/降级/协议版本/能力）、每卷轴命令速率与日志耗时

---

## 8. 风险与对策

| 风险 | 对策 |
|---|---|
| MSMP 协议跨版本变动（1.0.0 → 3.1.0） | 一律 `rpc.discover` 运行时探测；只调用已确认存在的方法；客户端版本兼容层 |
| Fabric/Forge/NeoForge 是否继承 MSMP 未实测 | 启动探活 + 自动降级；必要时用 RCON + 数据包兜底 |
| MSMP 不提供命令执行/位置等运行时数据 | RCON 负责任意命令；数据包采样器负责聚合快照；stats 文件负责历史数据 |
| TLS 默认开启导致连不上 | 本地 loopback 显式配置以及/或按需生成 keystore；连接失败自动降级 |
| 端口/secret 注入修改用户配置 | 备份原值、可恢复、每个实例独立随机 secret/端口、只绑 127.0.0.1 |
| 旧版 Bukkit 无 MSMP | 可选 legacy-support 插件；否则 LegacyLogAdapter |
| 第三方/恶意卷轴滥用 | `permissions` 强校验、引擎限流、Bridge 只监听本机、不暴露到公网 |
| 数据包采样器 tick 开销 | 默认仅必要时启用、每 N tick 一次、只写 storage/scoreboard，压测验收 |

---

## 9. 参考来源

- Minecraft Server Management Protocol — Minecraft Wiki: https://minecraft.wiki/w/Minecraft_Server_Management_Protocol
- Minecraft Java Edition 1.21.9 更新日志（首次引入管理协议）: https://www.minecraft.net/en-us/article/minecraft-java-edition-1-21-9
- Minecraft Snapshot 25w35a（协议初版方法/通知）: https://www.minecraft.net/en-us/article/minecraft-snapshot-25w35a
- Minecraft 26.2 / 26.3 更新记录（协议 3.0.0 / 3.1.0、管理服务器提前启动）
- RCON — Minecraft Wiki: https://minecraft.wiki/w/RCON
- Function (Java Edition) / `/function`（宏、`/return` 与 storage 用法）: https://minecraft.wiki/w/Function_(Java_Edition)
- Node 客户端参考：https://github.com/aternosorg/mc-server-management 、`@minecraft-server/management-protocol`
- 旧版本 MSMP 兼容插件：https://github.com/spacechunks/minecraft-server-management-protocol-legacy-support
- Fabric 扩展：`MSMP Enhanced`（`msmpenhanced:command/run`、Unix socket）: https://github.com/Tert0/msmp-enhanced ；`MSMPlus`；`msmp-console-mod`（`console:send`）
- Paper server.properties 文档（含 `management-server-*` 配置项）: https://docs.papermc.io/paper/reference/server-properties/
