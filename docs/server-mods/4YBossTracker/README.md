# 4YBossTracker

**4YPanel 玩家成长中心（`player-growth`）世界 Boss 配套服务端扩展模组**

- 游戏版本：Minecraft **26.4**
- 加载器：Fabric Loader **>= 0.20.1**
- 依赖：Fabric API `0.169.4+26.4`（或兼容 26.4 的版本）
- Java：**25**
- 运行环境：**仅服务端**（放入服务端 `mods/`，客户端无需安装）
- 许可证：MIT
- 当前版本：**1.1.0**

预编译文件位于上一级目录：

```text
docs/server-mods/4YBossTracker-1.1.0+26.4.jar
```

---

## 功能简介

4YBossTracker 是 `player-growth` 卷轴世界 Boss 系统的可选服务端扩展，负责两件事：

1. **精准伤害统计**：统计玩家对世界 Boss 造成的全部真实掉血伤害（包括近战、弓箭、三叉戟、弹射物等），写入计分板 `pg_wbdmg`；
2. **Boss/仆从阳光免疫**：通过 Mixin 让带世界 Boss 标签的实体不会被阳光点燃，也不会触发原版“躲避阳光 / 逃向阴凉或水域”AI。

> 不安装本模组时，卷轴仍可正常运行世界 Boss，但伤害统计会回退为原版 `minecraft.custom:minecraft.damage_dealt`（仅记录近战），远程击杀可能出现有效伤害为 0、无人达到奖励门槛的问题。

---

## 核心逻辑

### 1. 伤害追踪（`BossTrackerMod`）

监听 Fabric 的 `ServerLivingEntityEvents`：

| 事件 | 作用 |
|---|---|
| `ALLOW_DAMAGE` | 伤害结算前记录目标实体受击前血量，并从攻击源解析玩家（直接攻击者、直接实体、弹射物 owner 等） |
| `AFTER_DAMAGE` | 普通伤害结算后，用 `受击前血量 - 结算后血量` 计算真实掉血 |
| `AFTER_DEATH` | 致命伤害导致实体死亡时补算最后一次伤害 |

仅处理带有 `pg_worldboss` 标签的实体。实际伤害按 `round(掉血 × 10)` 换算为与原版统计一致的 `0.1 点血 = 1 分` 原始分，并执行：

```text
scoreboard players add <玩家名> pg_wbdmg <raw>
```

模块在服务器启动完成（`SERVER_STARTED`）时创建：

```text
scoreboard objectives add pg_wbtrack dummy
scoreboard players set #ready pg_wbtrack 1
```

`player-growth` 卷轴会检查 `pg_wbtrack` 的 `#ready` 分数来自动识别扩展是否已安装。检测到后卷轴会使用 `dummy` 类型的 `pg_wbdmg` 计分板接收本模组的精准伤害数据。

> 注意：非玩家来源（环境伤害、其他生物等）的伤害不会写入 `pg_wbdmg`。

### 2. 阳光免疫 Mixin

带以下任一标签的实体会被禁止触发阳光灼烧和躲避阳光 AI：

- `pg_worldboss`：世界 Boss 本体
- `pg_worldboss_part`：骑乘 Boss 的坐骑/部件
- `pg_worldboss_minion`：Boss 召唤的仆从

对应 Mixin：

| Mixin | 目标 | 效果 |
|---|---|---|
| `MobSunlightMixin` | `Mob#isSunBurnTick` | 返回 `false`，不进入亡灵日光燃烧判定 |
| `RestrictSunGoalMixin` | `RestrictSunGoal#canUse` | 返回 `false`，不触发躲避阳光的寻路目标 |
| `FleeSunGoalMixin` | `FleeSunGoal#canUse` | 返回 `false`，不主动逃向树荫/水域 |

> `player-growth` 2.5.2+ 同时会给亡灵 Boss/仆从发放 `unbreakable={}` 的不可破坏头盔作为纯卷轴兜底；本模组的 Mixin 是第二层保险，也可覆盖骑乘坐骑。

---

## 安装方法

1. 确保服务端为 **Fabric 26.4**，并已安装 **Fabric API**；
2. 将 `4YBossTracker-1.1.0+26.4.jar` 放入实例服务端目录的 `mods/` 文件夹；
3. 重启服务器；
4. 查看服务端日志，看到以下内容表明已加载：

```text
[4YBossTracker] 已启用：世界Boss伤害精准统计（含远程/药水伤害）
```

5. 可选验证：

```text
/scoreboard players get #ready pg_wbtrack
```

应返回 `#ready has 1 [pg_wbtrack]`。

如果服务端未加载 Fabric API，或使用非 Fabric 服务端（Vanilla / Paper / Forge / NeoForge），本模组不适用；卷轴会按未检测到扩展处理，自动回退原版近战统计。

---

## 从源码构建

要求：

- JDK 25
- 可访问 Fabric Maven 与 Maven Central（或已具备 Gradle 离线缓存）

```bash
cd docs/server-mods/4YBossTracker
./gradlew build
```

使用本地离线缓存构建（如本机已有依赖）：

```bash
JAVA_HOME=/path/to/jdk-25 ./gradlew build --offline
```

构建产物：

```text
build/libs/4YBossTracker-1.1.0+26.4.jar
```

---

## 源码结构

```text
4YBossTracker/
├── build.gradle                         # Fabric Loom 1.20.2 构建配置
├── gradle.properties                    # Minecraft / Loader / Fabric API / Java 版本
├── settings.gradle
├── gradlew / gradle/                    # Gradle Wrapper
├── src/main/java/com/fourystudio/bosstracker/
│   ├── BossTrackerMod.java              # 伤害追踪、计分板写入、启动初始化
│   └── mixin/
│       ├── MobSunlightMixin.java        # 禁用日光燃烧（Mob#isSunBurnTick）
│       ├── RestrictSunGoalMixin.java    # 禁用 RestrictSunGoal
│       └── FleeSunGoalMixin.java        # 禁用 FleeSunGoal
└── src/main/resources/
    ├── fabric.mod.json                  # Fabric 模组元数据（server entrypoint + mixins）
    ├── foury_bosstracker.mixins.json    # Mixin 配置
    └── ...
```

---

## 版本历史

### 1.1.0

- 新增 `MobSunlightMixin` / `RestrictSunGoalMixin` / `FleeSunGoalMixin`；
- 阳光免疫覆盖 `pg_worldboss`、`pg_worldboss_part`、`pg_worldboss_minion` 三类标签；
- 与 `player-growth` 2.5.2 的不可破坏头盔兜底配合使用。

### 1.0.0

- 初版：监听实体实际掉血，精准统计玩家对世界 Boss 的伤害（含远程/弹射物）；
- 写入 `pg_wbdmg`（0.1 点血 = 1 分）；
- 启动时创建 `pg_wbtrack` 与 `#ready=1` 供卷轴识别。

---

## 与 4YPanel 卷轴系统的关系

- 世界 Boss 的核心逻辑（生成、模板、技能、仆从上限、区块加载、击杀判定、排名与奖励、操作面板）都在 **`player-growth` 卷轴**中；
- 4YBossTracker **只负责**伤害采集与阳光免疫两个可选增强点；
- 卷轴使用 `pg_wbtrack`/`#ready` 自动探测，无需配置任何端口或网络通信。

## License

MIT License. Copyright (c) 2026 4YStudio.
