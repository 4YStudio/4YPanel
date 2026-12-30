<div align="center">

# 🎮 4YPanel

**（原 MC Web Panel / Formerly MC Web Panel）**

[![GitHub stars](https://img.shields.io/github/stars/4YStudio/4YPanel?style=social)](https://github.com/4YStudio/4YPanel/stargazers)
[![GitHub forks](https://img.shields.io/github/forks/4YStudio/4YPanel?style=social)](https://github.com/4YStudio/4YPanel/network/members)
[![GitHub license](https://img.shields.io/github/license/4YStudio/4YPanel)](https://github.com/4YStudio/4YPanel/blob/main/LICENSE)
[![GitHub release](https://img.shields.io/github/v/release/4YStudio/4YPanel)](https://github.com/4YStudio/4YPanel/releases)
[![GitHub issues](https://img.shields.io/github/issues/4YStudio/4YPanel)](https://github.com/4YStudio/4YPanel/issues)

一个轻量级、现代化且高性能的 Minecraft 服务器管理面板  
A lightweight, modern, and high-performance Minecraft server web management panel

[English](#english) | [中文](#chinese)

</div>

---

<a name="chinese"></a>
## 🇨🇳 中文

### ✨ 项目简介

> [!NOTE]
> **更名通知**：本项目已正式更名为 **4YPanel**（曾用名 **MC Web Panel** / `mc-web-panel`）。

**4YPanel** 是一个基于 **Node.js** 和 **Vue 3** 构建的现代化、极致轻量且高性能的 Minecraft 服务器管理面板。它提供了美观的 Web 界面，原生全架构支持各类主流 Minecraft 服务端——无论是**官方原版 (Vanilla)**、**现代插件服 (Paper / Purpur / Spigot)**，还是**主流模组服 (Fabric / Forge / NeoForge)**，都能轻松搞定实例生命周期、扩展生态、玩家管理、文件运维与自动化脚本。

无论是个人服务器还是小型社区，**4YPanel** 都能为您提供专业的管理体验！

### 📸 截图展示

| 实例列表 | 实例详情 |
|---------|---------|
| ![实例列表](./img/2.png) | ![实例详情](./img/1.png) |

### 🚀 核心特性

| 特性 | 描述 |
|-----|-----|
| 🧱 **全架构原生支持** | 完整覆盖**官方原版 (Vanilla)**、**现代插件服 (Paper / Purpur / Spigot)** 与 **模组服 (Fabric / Forge / NeoForge)**，向导式一键安装与多架构智能自适应 |
| 🧩 **扩展与生态管理** | 智能识别当前架构：插件服对应 `plugins/` 目录，模组服对应 `mods/` 目录；内置 `plugin.yml` 元数据解析与无损 `.jar.disabled` 启禁用 |
| 🎮 **Modrinth 市场集成** | 全架构生态打通：模组服智能搜索安装 Mod，插件服智能搜索安装 Paper/Purpur/Spigot/Bukkit 插件，一键直装与自动分流目录 |
| 📜 **卷轴系统 (自动化脚本)** | 3.1.1 全新 Scroll Bridge 五层兼容层：语义 API + 能力感知 + 强制契约，全核心通用、零客户端模组、免崩服（进服迎宾、扫地姬、成长中心、阵亡坐标等 10 个官方卷轴） |
| 📊 **实时监控** | 实时查看服务器状态、CPU/内存使用率和控制台输出 |
| 📁 **文件管理** | 支持在线上传、下载、编辑和解压文件，内置代码编辑器与高精度折行搜索 |
| 🔧 **侧边栏自定义** | 拖拽排序和显示/隐藏侧边栏项目，且随选中的实例架构自适应展示管理项 |
| 🌐 **内网穿透** | 内置 FRP 管理，轻松实现公网访问 |
| 👥 **玩家与子账号管理** | 管理白名单、OP、封禁，支持多级子账号精细化权限分配与独立 2FA |
| 👤 **智能头像系统** | 2D 纯正面头像，多源智能容灾降级与 100% 本地矢量像素兜底，彻底解决头像加载失效 |
| 🎨 **外观自定义** | 个性化主题设置，支持自定义背景图、模糊度及透明度 |
| 📱 **响应式设计** | 针对移动端和桌面端深度优化的 UI/UX 体验 |
| 💾 **备份管理** | 强大的备份还原系统（支持快照和增量备份） |
| 🔒 **安全** | 支持 2FA (Google 身份验证器) 双重验证 |
| 🐧 **系统支持** | 官方开箱仅支持 **Linux** (x64 / ARM64)；如需在其他系统（如 Windows / macOS）使用，需克隆仓库稍作适配后自行打包 |
| 🔌 **插件扩展体系** | 模块化架构，支持开发者轻松扩展后端逻辑与前端 UI |

### 🎯 为什么选择 4YPanel？

1. **全架构通用** - 原版、插件、模组三大主流生态全部开箱即用
2. **极致轻量高效** - 闲置物理内存占用仅 ~70MB，启动神速，极简无冗余依赖，低配 VPS 绝佳之选
3. **简单易用** - 直观自适应的玻璃拟态界面设计，移动端/桌面端流畅自如，新手服主也能轻松上手
4. **功能全面** - 涵盖扩展管理、多维度地图展示、文件运维、玩家控制与控制台免侵入自动化脚本
5. **持续更新** - 活跃的开发社区与全生命周期自愈机制，功能不断迭代
6. **开源免费** - 完全开源，自由使用和修改

### 📜 卷轴系统 (Scroll Automation)

面板独创的 **「卷轴 (Scroll)」** 自动化脚本系统，3.1.1 版本升级为 **Scroll Bridge 兼容层架构**：无需在服务端常驻任何 Mod 或插件，玩家使用官方原版客户端即可体验，纯净服、模组服、插件服全架构通用。

- **🧩 Scroll Bridge 强制兼容层**：卷轴与 MC 实例之间的唯一通道，提供 **语义 API**（玩家 / 世界 / 服务器 / 消息 / 事件 / 存储），不再暴露 `sendCommand`、`onLog` 等直通接口；自动按 **MSMP → RCON → 数据包采样器 → 扩展适配器 → 内部 Legacy** 五层降级适配
- **🧠 能力感知与版本解耦**：卷轴通过 `scroll.mc` 感知 MC 版本/加载器，通过 `scroll.capabilities` 查询真实可用能力并自行降级；`requires / optional` 声明在加载时强校验，缺失必需能力会拒绝启用并展示原因
- **📦 强制清单 v2**：`scroll.json` 必须声明 `apiVersion: "1"`；旧版直通接口卷轴在市场下载、后台上传、实例加载三个入口全部拒绝
- **🛠 DevTools 风格卷轴调试台 + 远程调试**：不仅查看五层通道状态、能力清单与事件/API 遥测，还能展开查看每次网络请求（头/体/状态码/耗时，敏感头脱敏）、定时器（周期/运行次数/错误/调用栈）、文件操作、存储写入、卷轴日志与内部时间线；内置静态风险扫描提示 permissions 与绕过兼容层的直接 fs/http/定时器使用；面板设置 → 远程调试可跨网段直连 `state / emit / chat` 做远程实机调试
- **📁 受控内部逻辑 API**：新增 `scroll.files` 文件读写/列表/上传/下载（沙盒限定数据目录，受 `files` 权限与 `allowedHosts` 约束，全部进入文件/网络遥测），定时器与 HTTP 请求统一纳入调试台监控
- **🌟 官方商店 10 个卷轴**：新手迎宾 (`welcome-scroll`)、智能扫地姬 (`auto-cleaner`)、自动安全存档 (`auto-saver`)、世界安全防护 (`safe-world`)、健康防沉迷 (`health-guardian`)、玩家互助传送 (`player-teleport`)、阵亡坐标私信 (`death-coords`)、自助跳夜 (`fast-sleep`)、定时公告 (`auto-announcer`)、玩家成长中心 (`player-growth`)
- **🧪 在线工坊 & 开发手册**：可视化配置表单、在线代码编辑器、`scroll.json` 表单校验、TypeScript 类型定义 (`types/scroll-api.d.ts`) 与完整中英文开发文档

### 📦 支持的模组与扩展集成

本面板为以下功能与第三方生态提供了专属的图形化管理界面：

- **4YBossTracker 服务端扩展** - 玩家成长中心（`player-growth`）世界 Boss 的精准伤害追踪（含弓箭/三叉戟/弹射物）与 Boss/仆从阳光免疫 Mixin（[源码与 README](./docs/server-mods/4YBossTracker/README.md) · [预编译 JAR](./docs/server-mods/4YBossTracker-1.1.0+26.4.jar)）
- **Paper / Purpur / Spigot 插件管理** - 本地插件解析、版本识别、无损启禁用与 Modrinth 插件生态
- **Fabric / Forge / NeoForge 模组管理** - 模组元数据展示、状态切换与 Modrinth 模组生态
- **FRP 内网穿透** - 内置的内网穿透管理器
- **Easy Auth (简单认证)** - 管理已注册用户、修改密码和注销用户
- **Advanced Backup (高级备份)** - 创建和还原备份（支持快照和增量备份）
- **Simple Voice Chat (简单语音聊天)** - 直接在面板中配置语音聊天设置

### 🛠️ 快速开始

> [!NOTE]
> **系统支持说明**：目前项目官方预编译发布与测试环境仅支持 **Linux** (x64 / ARM64)。若需要在其他操作系统（如 Windows、macOS）运行，需自行克隆仓库后根据目标系统稍作修改并自行打包（或直接从源码启动）。

#### 方式一：Linux 一键安装（推荐，仅支持 Linux）

将下面这行命令复制到 Linux 终端中运行（仅支持 Linux，自动识别 `amd64` / `arm64`）：

```bash
curl -fsSL https://4ystudio.github.io/4YPanel/install.sh | bash
```

脚本会自动完成以下流程：

1. 在当前运行目录下创建 `4YPanel` 文件夹；
2. 获取当前系统架构（`amd64` / `arm64`）；
3. 测试 GitHub 直连与多个 GitHub 代理线路，自动选择可用且最快的线路；
4. 下载最新正式版面板程序到 `./4YPanel/4YPanel`；
5. 以当前运行用户执行 `chmod +x` 赋予可执行权限；
6. 询问是否立即启动面板：输入 `y` 直接启动，输入其他内容或回车则退出脚本。

> 安装完成后，可在 `4YPanel` 目录下执行 `./4YPanel start` 随时启动面板；脚本支持重复运行更新可执行文件，并会保留已有的 `data/`、`instances/` 等数据。

#### 方式二：手动下载预编译可执行文件（Linux）

1. 从 [Releases](https://github.com/4YStudio/4YPanel/releases) 页面下载适用于您 Linux 架构的可执行文件（如 `4YPanel-310-linux-x64` 或 `4YPanel-310-linux-arm64`）
2. 将其放置在一个空目录中（推荐）
3. 赋予执行权限并启动：
   ```bash
   chmod +x 4YPanel-310-linux-x64
   ./4YPanel-310-linux-x64 start
   ```
4. 打开浏览器访问 `http://localhost:3000`
5. 跟随设置向导安装新的 Minecraft 服务器，或指定现有的服务端 JAR 文件

#### 方式三：从源码运行与跨平台自行打包（其他操作系统）

如果您需要在 Windows、macOS 等其他操作系统使用，或希望直接从源码运行面板：

```bash
# 1. 克隆仓库
git clone https://github.com/4YStudio/4YPanel.git
cd 4YPanel

# 2. 安装依赖 (需要 Node.js 18+)
npm install

# 3. 从源码直接启动面板
npm run start

# 4. (可选) 自行适配并打包为可执行文件
# 目前项目的打包脚本 build.js 默认面向 Linux (x64 / ARM64)。
# 如需打包到其他操作系统平台，可在 build.js 中稍作修改后执行：
npm run build
```

### 💻 命令行管理

| 命令 | 说明 |
|---|---|
| `start` | 启动面板（后台运行，默认行为） |
| `stop` | 停止面板（支持 `--force` 强制停止） |
| `restart` | 重启面板（支持 `--force` 强制重启） |
| `host <地址> [端口]` | 修改面板监听地址及端口（如 `host 0.0.0.0 3000` 或 `host 8080`） |
| `port <端口>` | 修改面板端口（如 `port 8080`） |
| `reset-password [用户] [密码]` | 重置主管理员或子账号密码（留空密码自动生成随机高强度密码） |
| `reset-2fa` (或 `reset`) | 重置并生成新的 2FA (两步验证) 密钥与二维码 URI |
| `disable-2fa` | 彻底关闭 / 禁用 2FA 双重认证（应急恢复） |
| `help` | 显示命令行帮助信息 |

**使用示例：**

```bash
./4YPanel-310-linux-x64 start                      # 后台启动面板
./4YPanel-310-linux-x64 stop                       # 停止面板
./4YPanel-310-linux-x64 restart                    # 重启面板
./4YPanel-310-linux-x64 host 0.0.0.0 8080          # 同时修改监听地址与端口
./4YPanel-310-linux-x64 port 8080                  # 将端口改为 8080
./4YPanel-310-linux-x64 reset-password             # 自动生成随机密码重置管理员
./4YPanel-310-linux-x64 reset-password 12345678    # 将管理员密码重置为 12345678
./4YPanel-310-linux-x64 reset-2fa                  # 重置 2FA 密钥并输出二维码
./4YPanel-310-linux-x64 disable-2fa                # 应急彻底关闭 2FA
```

### 🤝 贡献指南

我们欢迎任何形式的贡献！包括但不限于：

- 提交 Bug 报告
- 提出新功能建议
- 提交代码改进
- 完善文档

请先阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)（如果有）了解详细的贡献流程。

### 📄 许可证

本项目采用 [MIT License](./LICENSE) 许可证。

---

<a name="english"></a>
## 🇺🇸 English

### ✨ Introduction

> [!NOTE]
> **Rename Notice**: This project has been officially renamed to **4YPanel** (formerly known as **MC Web Panel** / `mc-web-panel`).

**4YPanel** is a lightweight, modern, and high-performance Minecraft server management panel built with **Node.js** and **Vue 3**. It delivers native, multi-architecture support for all major Minecraft servers—including **Official Vanilla**, **Modern Plugin Servers (Paper / Purpur / Spigot)**, and **Modded Servers (Fabric / Forge / NeoForge)**—empowering server owners to effortlessly manage server lifecycles, extensions, players, files, and automation scripts.

Whether it's a personal server or a small community, **4YPanel** provides you with a professional management experience!

### 📸 Screenshots

| Instance List | Instance Details |
|---------------|------------------|
| ![Instance List](./img/2.png) | ![Instance Details](./img/1.png) |

### 🚀 Key Features

| Feature | Description |
|---------|-------------|
| 🧱 **Universal Multi-Architecture** | Native support for **Vanilla**, **Paper / Purpur / Spigot**, and **Fabric / Forge / NeoForge** with one-click setup wizards and auto-adaptation |
| 🧩 **Extension & Ecosystem Manager** | Architecture-aware isolation: `plugins/` for plugin servers and `mods/` for modded servers; built-in `plugin.yml` metadata parsing and non-destructive `.jar.disabled` toggle |
| 🎮 **Modrinth Marketplace Integration** | Seamless dual ecosystem: search & install Mods for modded servers and Bukkit/Spigot/Paper plugins for plugin servers with automated target directory routing |
| 📜 **Scroll System (Automation)** | New 3.1.1 Scroll Bridge: five-layer auto fallback, semantic API + honest capabilities, mandatory manifest v1 contract, zero client mods, 10 official scrolls (welcome, growth center, death coords, etc.) |
| 📊 **Dashboard** | Real-time server status, CPU/RAM usage, and console output |
| 📁 **File Manager** | Web-based file management with upload, download, edit, and unzip capabilities, featuring an advanced code editor and wrap-aware text search |
| 🔧 **Customizable Sidebar** | Drag-and-drop to reorder sidebar items, toggle visibility, and auto-adapt items based on the active server's architecture |
| 🌐 **Intranet Penetration** | Built-in FRP management for easy public access |
| 👥 **Players & Sub-Accounts** | Manage whitelist, OPs, bans, plus granular sub-account permissions and independent 2FA |
| 👤 **Smart Avatar System** | High-performance 2D player avatars with multi-source auto-fallback and 100% local vector rendering |
| 🎨 **Appearance Customization** | Personalized themes with custom background images, blur, and transparency settings |
| 📱 **Responsive Design** | Optimized UI/UX for both desktop and mobile devices |
| 💾 **Backup Management** | Powerful backup and restore system (supports snapshots and incremental backups) |
| 🔒 **Security** | 2FA (Google Authenticator) support |
| 🐧 **System Support** | Officially supports **Linux** (x64 / ARM64) only. For other OS (e.g., Windows / macOS), users need to clone the repository, adapt slightly, and build/run manually |
| 🔌 **Plugin Extension Architecture** | Modular architecture allowing developers to extend backend logic and frontend UI easily |

### 🎯 Why Choose 4YPanel?

1. **Universal Multi-Architecture** - Vanilla, Paper, Purpur, Spigot, Fabric, Forge, and NeoForge all supported out of the box
2. **Lightweight & High Efficiency** - ~70MB idle RAM usage, lightning-fast boot time, minimal dependencies, perfect for low-spec VPS
3. **Easy to Use** - Beautiful, responsive glassmorphism UI/UX designed for both desktop and mobile
4. **Comprehensive Features** - Extension management, multi-dimension world viewers, file operations, player controls, and non-intrusive automation scripts
5. **Continuous Updates** - Active development community with self-healing lifecycle mechanisms
6. **Open Source & Free** - Completely open source, free to use and modify

### 📜 Scroll Automation System

The exclusive **Scroll (卷轴)** automation script system has been rebuilt around the **Scroll Bridge** architecture in 3.1.1: no persistent server mod or plugin is required, players can stay on a vanilla client, and it works across Vanilla, Fabric, Forge, NeoForge, Paper, and Purpur.

- **🧩 Mandatory Scroll Bridge**: the only channel between scrolls and the MC instance, exposing a **semantic API** (players / world / server / messages / events / storage) with no raw passthrough APIs (`sendCommand`, `onLog`, etc.); automatically falls back through **MSMP → RCON → datapack sampler → extension adapter → internal Legacy**
- **🧠 Honest capability awareness**: `scroll.mc` reports MC version/loader and `scroll.capabilities` exposes truly available capabilities; missing capabilities are degraded by the scroll itself. `requires / optional` declarations are validated at load; missing required capabilities prevent enabling and show the reason
- **📦 Mandatory manifest v2**: `scroll.json` must declare `apiVersion: "1"`; legacy passthrough scrolls are rejected at market download, upload, and instance load
- **🛠 DevTools-style Scroll Debugger & Remote Debug**: inspect five-layer bridge status, capability matrix and event/API telemetry, plus expandable details for every HTTP request (headers/body/status/duration with sensitive headers redacted), timer (interval/run counts/errors/stack), file operation, storage write, scroll console log and internal timeline; built-in static risk scan flags permissions and direct fs/http/native-timer usage bypassing the bridge; Panel Settings → Remote Debug exposes remote `state / emit / chat` endpoints
- **📁 Controlled internal-logic APIs**: new `scroll.files` read/write/list/upload/download sandboxed to the scroll data dir with `files` permission and `allowedHosts` enforcement, all traced in the file/network panels; timers and HTTP requests are fully monitored
- **🌟 10 official shop scrolls**: Welcome (`welcome-scroll`), Auto Cleaner (`auto-cleaner`), Auto Saver (`auto-saver`), Safe World (`safe-world`), Health Guardian (`health-guardian`), Player Teleport (`player-teleport`), Death Coordinates (`death-coords`), Fast Sleep (`fast-sleep`), Auto Announcer (`auto-announcer`), Player Growth Center (`player-growth`)
- **🧪 Workshop & Dev Guide**: visual schema config, online editor, TypeScript definitions (`types/scroll-api.d.ts`) and full bilingual developer documentation

### 📦 Supported Integrations & Ecosystems

This panel features dedicated GUI integrations for:

- **4YBossTracker Server Extension** - precise World Boss damage tracking (melee, arrows, tridents, projectiles) and sunlight-immunity Mixins for bosses/minions in Player Growth (`player-growth`) ([source & README](./docs/server-mods/4YBossTracker/README.md) · [prebuilt JAR](./docs/server-mods/4YBossTracker-1.1.0+26.4.jar))
- **Paper / Purpur / Spigot Plugins** - Local jar parsing, version detection, non-destructive toggling, and Modrinth plugin store
- **Fabric / Forge / NeoForge Mods** - Mod metadata display, state toggle, and Modrinth mod ecosystem
- **FRP**: Built-in intranet penetration manager
- **Easy Auth**: Manage registered users, change passwords, and unregister users
- **Advanced Backup**: Create and restore backups (snapshots/differential)
- **Simple Voice Chat**: Configure voice chat settings directly from the panel

### 🛠️ Quick Start

> [!NOTE]
> **Operating System Notice**: Pre-compiled releases and official testing currently only target **Linux** (x64 / ARM64). If you need to use this panel on other operating systems (e.g. Windows, macOS), please clone the repository, make minor adjustments for your target platform, and build or run directly from source.

#### Method 1: One-Click Install (Linux Only, Recommended)

Copy and paste the following command into a Linux terminal (Linux only; automatically detects `amd64` / `arm64`):

```bash
curl -fsSL https://4ystudio.github.io/4YPanel/install.sh | bash
```

The script will automatically:

1. Create a `4YPanel` folder in the current working directory;
2. Detect your system architecture (`amd64` / `arm64`);
3. Test direct GitHub access and multiple GitHub proxy routes, then pick a working and fast route;
4. Download the latest stable panel executable to `./4YPanel/4YPanel`;
5. Run `chmod +x` as the current user to make it executable;
6. Ask whether to start the panel immediately: enter `y` to launch it, or press Enter / enter anything else to exit the script.

> After installation, run `./4YPanel start` inside the `4YPanel` folder to start the panel anytime. Re-running the install command updates only the executable and preserves existing `data/`, `instances/`, and other files.

#### Method 2: Manually Download Pre-built Executable (Linux)

1. Download the executable for your Linux architecture from the [Releases](https://github.com/4YStudio/4YPanel/releases) page (e.g. `4YPanel-310-linux-x64` or `4YPanel-310-linux-arm64`)
2. Place it in an empty directory (recommended)
3. Grant execution permissions and run:
   ```bash
   chmod +x 4YPanel-310-linux-x64
   ./4YPanel-310-linux-x64 start
   ```
4. Open your browser and visit `http://localhost:3000`
5. Follow the setup wizard to install a Minecraft server or point it to your existing server jar

#### Method 3: Run from Source & Self-Packaging (Other Operating Systems)

If you wish to run from source code or adapt for other operating systems (requires Node.js 18+):

```bash
# 1. Clone the repository
git clone https://github.com/4YStudio/4YPanel.git
cd 4YPanel

# 2. Install dependencies
npm install

# 3. Start the server (source mode)
npm run start

# 4. (Optional) Custom build / packaging
# The built-in build.js currently targets Linux (x64 / ARM64).
# To package for other operating systems, adjust build.js to target your OS platform and run:
npm run build
```

### 💻 CLI Commands

| Command | Description |
|---|---|
| `start` | Start the panel (runs in background, default) |
| `stop` | Stop the panel (supports `--force` for SIGKILL) |
| `restart` | Restart the panel (supports `--force`) |
| `host <ip> [port]` | Change the panel listening address and/or port (e.g., `host 0.0.0.0 3000` or `host 8080`) |
| `port <port>` | Change the panel port (e.g., `port 8080`) |
| `reset-password [user] [pass]` | Reset password for admin or sub-account (generates random secure password if blank) |
| `reset-2fa` (or `reset`) | Reset and regenerate 2FA secret and QR URI |
| `disable-2fa` | Completely disable 2FA (emergency recovery) |
| `help` | Show CLI help information |

**Examples:**

```bash
./4YPanel-310-linux-x64 start                      # Start panel in background
./4YPanel-310-linux-x64 stop                       # Stop panel
./4YPanel-310-linux-x64 restart                    # Restart panel
./4YPanel-310-linux-x64 host 0.0.0.0 8080          # Change both listening address and port
./4YPanel-310-linux-x64 port 8080                  # Change port to 8080
./4YPanel-310-linux-x64 reset-password             # Reset admin password with a random secure password
./4YPanel-310-linux-x64 reset-password 12345678    # Reset admin password to 12345678
./4YPanel-310-linux-x64 reset-2fa                  # Reset 2FA key and print QR URI
./4YPanel-310-linux-x64 disable-2fa                # Emergency disable 2FA
```

### 🤝 Contributing

We welcome any form of contribution! Including but not limited to:

- Submitting bug reports
- Proposing new features
- Submitting code improvements
- Improving documentation

Please read [CONTRIBUTING.md](./CONTRIBUTING.md) (if available) for detailed contribution guidelines.

### 📄 License

This project is licensed under the [MIT License](./LICENSE).

---

<div align="center">

Made with ❤️ by [4YStudio](https://github.com/4YStudio)

</div>
