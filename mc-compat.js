/**
 * Minecraft 版本兼容层（26.x+ 命令语法 / 控制台日志差异）
 *
 * Minecraft 26.x 起部分命令与控制台输出发生变化：
 * - /gamerule 规则名统一为 snake_case，且部分规则被拆分/重命名/语义反转；
 * - /time query daytime 不再可用，改为 /time query minecraft:day；
 * - 控制台命令反馈统一带有 "System chat: " 通道前缀；
 * - /time query 输出改为 Timeline ...，gamerule 输出格式变更；
 * - 世界数据目录迁移为 world/players/data 与 world/dimensions/...；
 * - 1.21.5+ / 26.x 文本组件由 JSON 改为 SNBT，属性 ID 去掉 generic./player. 前缀，
 *   26.2 队伍颜色改为小写下划线格式。
 *
 * 该模块集中处理命令翻译与日志归一化，保证旧卷轴、插件与面板指令在
 * 26.x 与旧版本（1.20.x 等）上都能继续工作。
 */
const fs = require('fs');
const path = require('path');

const VERSION_FILE_CACHE = new Map();

// 旧版 camelCase gamerule -> 26.x snake_case / 新规则映射
// 未列出的 camelCase 名称会自动按 camelToSnake 规则转换。
const GAMERULE_MAP = {
    // 面板 / 卷轴常用规则
    keepinventory: 'keep_inventory',
    mobgriefing: 'mob_griefing',
    sendcommandfeedback: 'send_command_feedback',
    playerssleepingpercentage: 'players_sleeping_percentage',
    commandblockoutput: 'command_block_output',
    commandblocksenabled: 'command_blocks_work',
    spawnerblocksenabled: 'spawner_blocks_work',
    showdeathmessages: 'show_death_messages',
    announceadvancements: 'show_advancement_messages',
    naturalregeneration: 'natural_health_regeneration',
    doimmediaterespawn: 'immediate_respawn',
    doentitydrops: 'entity_drops',
    dotiledrops: 'block_drops',
    domobloot: 'mob_drops',
    dodatlightcycle: 'advance_time', // 兼容拼写错误
    dodaylightcycle: 'advance_time',
    doweathercycle: 'advance_weather',
    domobspawning: 'spawn_mobs',
    dopatrolspawning: 'spawn_patrols',
    dotraderspawning: 'spawn_wandering_traders',
    dowardenspawning: 'spawn_wardens',
    dovinespread: 'spread_vines',
    doinsomnia: 'spawn_phantoms',
    dolimitedcrafting: 'limited_crafting',
    blockexplosiondropdecay: 'block_explosion_drop_decay',
    mobexplosiondropdecay: 'mob_explosion_drop_decay',
    tntexplosiondropdecay: 'tnt_explosion_drop_decay',
    watersourceconversion: 'water_source_conversion',
    lavasourceconversion: 'lava_source_conversion',
    globalsoundevents: 'global_sound_events',
    maxentitycramming: 'max_entity_cramming',
    snowaccumulationheight: 'max_snow_accumulation_height',
    commandmodificationblocklimit: 'max_block_modifications',
    maxcommandchainlength: 'max_command_sequence_length',
    maxcommandforkcount: 'max_command_forks',
    spawnradius: 'respawn_radius',
    randomtickspeed: 'random_tick_speed',
    reduceddebuginfo: 'reduced_debug_info',
    logadmincommands: 'log_admin_commands',
    projectilescanbreakblocks: 'projectiles_can_break_blocks',
    enderpearlsvanishondeath: 'ender_pearls_vanish_on_death',
    forgivedeadplayers: 'forgive_dead_players',
    universalanger: 'universal_anger',
    tntexplodes: 'tnt_explodes',
    drowningdamage: 'drowning_damage',
    falldamage: 'fall_damage',
    firedamage: 'fire_damage',
    freezedamage: 'freeze_damage',
    allowenteringnetherusingportals: 'allow_entering_nether_using_portals',
    spectatorsgeneratechunks: 'spectators_generate_chunks',
    locatorbar: 'locator_bar',
    pvp: 'pvp'
};

// 语义反转的规则：旧版 disableXxx true 表示关闭检查，新版 xxx true 表示开启检查
const INVERTED_GAMERULES = {
    disableelytramovementcheck: 'elytra_movement_check',
    disableplayermovementcheck: 'player_movement_check',
    disableraids: 'raids'
};

function extractMcVersion(input) {
    if (!input) return null;
    if (typeof input === 'object') {
        input = input.mc || input.gameVersion || input.version || input.mcVersion || input.game_version;
    }
    if (!input) return null;
    const s = String(input).trim();
    if (!s || /^unknown$/i.test(s)) return null;
    const m = s.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
    if (!m) return null;
    return m[0];
}

function isModernMcVersion(version) {
    const v = extractMcVersion(version);
    if (!v) return false;
    const major = parseInt(v.split('.')[0], 10);
    return Number.isFinite(major) && major >= 26;
}

// 26.x / 1.21+ 现代 snake_case 规则名 -> 旧版（1.20.x 等）camelCase 规则名（用于反向兼容翻译与日志归一化）
const MODERN_TO_LEGACY = {
    keep_inventory: 'keepInventory',
    mob_griefing: 'mobGriefing',
    send_command_feedback: 'sendCommandFeedback',
    players_sleeping_percentage: 'playersSleepingPercentage',
    command_block_output: 'commandBlockOutput',
    command_blocks_work: 'commandBlocksEnabled',
    spawner_blocks_work: 'spawnerBlocksEnabled',
    show_death_messages: 'showDeathMessages',
    show_advancement_messages: 'announceAdvancements',
    natural_health_regeneration: 'naturalRegeneration',
    immediate_respawn: 'doImmediateRespawn',
    entity_drops: 'doEntityDrops',
    block_drops: 'doTileDrops',
    mob_drops: 'doMobLoot',
    advance_time: 'doDaylightCycle',
    advance_weather: 'doWeatherCycle',
    spawn_mobs: 'doMobSpawning',
    spawn_patrols: 'doPatrolSpawning',
    spawn_wandering_traders: 'doTraderSpawning',
    spawn_wardens: 'doWardenSpawning',
    spread_vines: 'doVinesSpread',
    spawn_phantoms: 'doInsomnia',
    limited_crafting: 'doLimitedCrafting',
    block_explosion_drop_decay: 'blockExplosionDropDecay',
    mob_explosion_drop_decay: 'mobExplosionDropDecay',
    tnt_explosion_drop_decay: 'tntExplosionDropDecay',
    water_source_conversion: 'waterSourceConversion',
    lava_source_conversion: 'lavaSourceConversion',
    global_sound_events: 'globalSoundEvents',
    max_entity_cramming: 'maxEntityCramming',
    max_snow_accumulation_height: 'snowAccumulationHeight',
    max_block_modifications: 'commandModificationBlockLimit',
    max_command_sequence_length: 'maxCommandChainLength',
    max_command_forks: 'maxCommandForkCount',
    respawn_radius: 'spawnRadius',
    random_tick_speed: 'randomTickSpeed',
    reduced_debug_info: 'reducedDebugInfo',
    log_admin_commands: 'logAdminCommands',
    projectiles_can_break_blocks: 'projectilesCanBreakBlocks',
    ender_pearls_vanish_on_death: 'enderPearlsVanishOnDeath',
    forgive_dead_players: 'forgiveDeadPlayers',
    universal_anger: 'universalAnger',
    tnt_explodes: 'tntExplodes',
    drowning_damage: 'drowningDamage',
    fall_damage: 'fallDamage',
    fire_damage: 'fireDamage',
    freeze_damage: 'freezeDamage',
    allow_entering_nether_using_portals: 'allowEnteringNetherUsingPortals',
    spectators_generate_chunks: 'spectatorsGenerateChunks',
    locator_bar: 'locatorBar',
    spawn_chunk_radius: 'spawnChunkRadius',
    elytra_movement_check: 'disableElytraMovementCheck',
    player_movement_check: 'disablePlayerMovementCheck',
    raids: 'disableRaids',
    pvp: 'pvp'
};

function parseMcVersionParts(input) {
    const v = extractMcVersion(input);
    if (!v) return null;
    const parts = v.split('.').map(n => parseInt(n, 10));
    return {
        major: Number.isFinite(parts[0]) ? parts[0] : 0,
        minor: Number.isFinite(parts[1]) ? parts[1] : 0,
        patch: Number.isFinite(parts[2]) ? parts[2] : 0
    };
}

/**
 * 解析 Java 版本号对应的 feature version：
 *  - "1.8.0_452" -> 8
 *  - "17.0.15" / "21.0.8" / "25.0.5.1" -> 17 / 21 / 25
 */
function parseJavaFeatureVersion(version) {
    if (version === null || version === undefined) return null;
    if (typeof version === 'number' && Number.isFinite(version)) return version;
    const s = String(version).trim();
    if (!s || /^unknown$/i.test(s) || /^not installed$/i.test(s)) return null;
    const m = s.match(/^(\d+)(?:\.(\d+))?/);
    if (!m) return null;
    const major = parseInt(m[1], 10);
    if (!Number.isFinite(major)) return null;
    if (major === 1 && m[2]) return parseInt(m[2], 10);
    return major;
}

/**
 * 不同 Minecraft 版本所需的 Java feature version：
 *  - 26.x+        -> 25
 *  - 1.20.5+      -> 21
 *  - 1.17 ~ 1.20.4 -> 17
 *  - 1.16 及更早   -> 8
 */
function getRequiredJavaVersion(mcVersion) {
    const parts = parseMcVersionParts(mcVersion);
    if (!parts) return null;
    if (parts.major >= 26) return 25;
    if (parts.major === 1) {
        if (parts.minor > 20 || (parts.minor === 20 && parts.patch >= 5)) return 21;
        if (parts.minor >= 17) return 17;
        return 8;
    }
    return null;
}

function getCachedVersionFile(instDir) {
    if (!instDir) return null;
    const versionFile = path.resolve(instDir, 'server-version.json');
    try {
        const stat = fs.statSync(versionFile);
        const cached = VERSION_FILE_CACHE.get(versionFile);
        if (cached && cached.mtimeMs === stat.mtimeMs) return cached.version;
        const data = JSON.parse(fs.readFileSync(versionFile, 'utf8'));
        const version = extractMcVersion(data.gameVersion || data.mc || data.version);
        VERSION_FILE_CACHE.set(versionFile, { mtimeMs: stat.mtimeMs, version });
        return version;
    } catch (_) {
        const cached = VERSION_FILE_CACHE.get(versionFile);
        if (cached) return cached.version;
        return null;
    }
}

/**
 * 解析实例的 Minecraft 版本。
 * 优先使用运行时检测到的版本，其次读取 server-version.json。
 */
function getServerVersion(instDir, state) {
    const live = state && (state.detectedVersion || state.versionInfo);
    if (live) {
        const version = extractMcVersion(live.mc || live.gameVersion || live.version);
        if (version) return version;
    }
    if (instDir) {
        const fileVersion = getCachedVersionFile(instDir);
        if (fileVersion) return fileVersion;
    }
    return null;
}

function camelToSnake(name) {
    if (!name) return name;
    return String(name)
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .replace(/-/g, '_')
        .toLowerCase();
}

function invertBooleanString(value) {
    const s = String(value == null ? '' : value).trim().toLowerCase();
    if (s === 'true' || s === '1' || s === 'on' || s === 'yes') return 'false';
    if (s === 'false' || s === '0' || s === 'off' || s === 'no') return 'true';
    return value;
}

function translateGameruleCommand(line, modern) {
    const m = line.match(/^(\s*\/?\s*)gamerule\s+([A-Za-z0-9_]+)(?:\s+(.*))?$/i);
    if (!m) return line;
    const prefix = m[1] || '';
    const rule = m[2];
    const value = m[3] !== undefined ? m[3].trim() : undefined;
    const key = rule.toLowerCase();

    if (!modern) {
        // 26.x 规则名在旧版服务端上反向映射为旧版 camelCase（忽略已是旧名的情况）
        const invertedModernNames = Object.values(INVERTED_GAMERULES);
        if (invertedModernNames.includes(key)) {
            const legacy = MODERN_TO_LEGACY[key];
            const newValue = value !== undefined ? invertBooleanString(value) : undefined;
            return `${prefix}gamerule ${legacy}${newValue !== undefined ? ' ' + newValue : ''}`;
        }
        // 26.x 拟用 fire_spread_radius_around_player 取代旧版 doFireTick（数值半径 <-> 布尔）
        if (key === 'fire_spread_radius_around_player') {
            if (value === undefined) return `${prefix}gamerule doFireTick`;
            const v = String(value).trim().toLowerCase();
            let legacyVal = 'false';
            if (v === '0' || v === 'false' || v === 'off') legacyVal = 'false';
            else if (v === 'true' || v === 'on') legacyVal = 'true';
            else if (Number.isFinite(Number(v))) legacyVal = Number(v) > 0 ? 'true' : 'false';
            return `${prefix}gamerule doFireTick ${legacyVal}`;
        }
        const legacy = MODERN_TO_LEGACY[key];
        if (legacy && legacy !== key) {
            return `${prefix}gamerule ${legacy}${value !== undefined ? ' ' + value : ''}`;
        }
        // 现代 snake_case 未收录时尝试反向映射为 camelCase（保留旧脚本常见的 camelCase 调用习惯）
        if (rule.includes('_')) {
            const legacyCamel = rule.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
            // 仅当旧脚本确实使用 camelCase 且存在可逆的驼峰形态时才转换
            if (legacyCamel !== rule) {
                return `${prefix}gamerule ${legacyCamel}${value !== undefined ? ' ' + value : ''}`;
            }
        }
        return line;
    }

    // 26.x 特殊：旧版 doFireTick 被 fire_spread_radius_around_player / fire_damage 取代
    if (key === 'dofiretick') {
        if (value === undefined) {
            return `${prefix}gamerule fire_spread_radius_around_player`;
        }
        const v = value.toLowerCase();
        let radius = value;
        if (v === 'false' || v === '0' || v === 'off') radius = '0';
        else if (v === 'true' || v === '1' || v === 'on') radius = '128';
        return `${prefix}gamerule fire_spread_radius_around_player ${radius}`;
    }

    // 26.x 特殊：没有直接同名规则的旧名称优先查表
    if (INVERTED_GAMERULES[key]) {
        const modernName = INVERTED_GAMERULES[key];
        const newValue = value !== undefined ? invertBooleanString(value) : undefined;
        return `${prefix}gamerule ${modernName}${newValue !== undefined ? ' ' + newValue : ''}`;
    }
    if (GAMERULE_MAP[key]) {
        return `${prefix}gamerule ${GAMERULE_MAP[key]}${value !== undefined ? ' ' + value : ''}`;
    }

    // 未知但仍是 camelCase 的名称：按 snake_case 规则转换
    let modernName = rule;
    if (/[A-Z]/.test(rule)) {
        modernName = camelToSnake(rule);
        // 常见修正
        if (modernName === 'snow_accumulation_height') modernName = 'max_snow_accumulation_height';
        if (modernName === 'command_modification_block_limit') modernName = 'max_block_modifications';
        if (modernName === 'max_command_chain_length') modernName = 'max_command_sequence_length';
        if (modernName === 'max_command_fork_count') modernName = 'max_command_forks';
    }
    return `${prefix}gamerule ${modernName}${value !== undefined ? ' ' + value : ''}`;
}

/**
 * 将 1.21.5+ / 26.x 之前的 JSON 文本组件转换为 SNBT 文本组件格式。
 * 例如旧版 tellraw/title/bossbar 命令中的 {"text":"Hi","color":"gold"}
 * 在新版需要写成 {text:"Hi",color:"gold"}；同时在转换时迁移 clickEvent/hoverEvent 字段名。
 */
function convertTextComponentTree(value) {
    if (Array.isArray(value)) return value.map(convertTextComponentTree);
    if (!value || typeof value !== 'object') return value;
    const out = {};
    for (const [rawKey, rawVal] of Object.entries(value)) {
        let key = rawKey;
        let val = rawVal;
        if (key === 'clickEvent') key = 'click_event';
        if (key === 'hoverEvent') key = 'hover_event';
        if ((key === 'click_event' || key === 'hover_event') && val && typeof val === 'object' && !Array.isArray(val)) {
            const ev = { ...val };
            if (ev.action === 'show_text' && ev.contents !== undefined && ev.value === undefined) {
                ev.value = ev.contents;
                delete ev.contents;
            }
            if (key === 'click_event') {
                if ((ev.action === 'open_url') && ev.value !== undefined && ev.url === undefined) {
                    ev.url = ev.value;
                    delete ev.value;
                } else if ((ev.action === 'run_command' || ev.action === 'suggest_command') && ev.value !== undefined && ev.command === undefined) {
                    ev.command = ev.value;
                    delete ev.value;
                }
            }
            val = convertTextComponentTree(ev);
        } else {
            val = convertTextComponentTree(val);
        }
        out[key] = val;
    }
    return out;
}

function toSnbt(value) {
    if (value === null || value === undefined) return '""';
    if (Array.isArray(value)) return '[' + value.map(toSnbt).join(',') + ']';
    if (typeof value === 'object') {
        const entries = Object.entries(value).map(([k, v]) => {
            const key = /^[A-Za-z0-9_]+$/.test(k) ? k : JSON.stringify(k);
            return `${key}:${toSnbt(v)}`;
        });
        return '{' + entries.join(',') + '}';
    }
    if (typeof value === 'string') return JSON.stringify(value);
    if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '0';
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    return JSON.stringify(String(value));
}

function adaptLegacyTextComponentCommand(line) {
    const m = line.match(/^(\s*\/?\s*)(tellraw|title|bossbar|team)\s+(.*)$/i);
    if (!m) return line;
    const prefix = m[1];
    const cmd = m[2];
    const rest = m[3];
    let start = -1;
    for (let i = 0; i < rest.length; i++) {
        if (rest[i] === '{' || rest[i] === '[') { start = i; break; }
    }
    if (start < 0) {
        // 兼容旧版命令中仅用 JSON 字符串作为文本组件的情况，如 title @s title "Hello"
        const strMatch = rest.match(/^(.*?)(\s+)("(?:[^"\\]|\\.)*")\s*$/);
        if (!strMatch) return line;
        try {
            const strVal = JSON.parse(strMatch[3]);
            if (typeof strVal === 'string') {
                return `${prefix}${cmd} ${strMatch[1]}${strMatch[2]}${toSnbt({ text: strVal })}`;
            }
        } catch (_) {}
        return line;
    }
    const payload = rest.slice(start).trim();
    let parsed;
    try { parsed = JSON.parse(payload); } catch (_) { return line; }
    if (!parsed || typeof parsed !== 'object') return line;
    const snbt = toSnbt(convertTextComponentTree(parsed));
    return `${prefix}${cmd} ${rest.slice(0, start)}${snbt}`;
}

const TEAM_COLOR_FIXES = {
    darkblue: 'dark_blue',
    darkgreen: 'dark_green',
    darkaqua: 'dark_aqua',
    darkred: 'dark_red',
    darkpurple: 'dark_purple',
    darkgray: 'dark_gray',
    darkgrey: 'dark_gray',
    lightpurple: 'light_purple',
    lightgray: 'light_gray',
    lightgrey: 'light_gray'
};

/**
 * 翻译一条或多条控制台命令。返回的字符串可直接写入服务端 stdin（可含多行）。
 */
function adaptCommand(command, version) {
    if (!command) return command;
    const modern = isModernMcVersion(version);
    return String(command).split('\n').map(rawLine => {
        let line = rawLine;
        if (modern) {
            // 26.x /time query 语法迁移
            line = line.replace(/\btime\s+query\s+daytime\b/gi, 'time query minecraft:day');
            line = translateGameruleCommand(line, true);
            // 1.21.2+ 属性 ID 去掉 generic./player. 前缀；26.x 使用 minecraft: 命名空间
            if (/^\s*\/?\s*attribute\s+/i.test(line)) {
                line = line.replace(/\b(?:generic|player)\.([a-z0-9_]+)\b/gi, 'minecraft:$1');
            }
            // 26.2 队伍颜色改为小写+下划线
            if (/^\s*\/?\s*team\s+modify\s+/i.test(line)) {
                line = line.replace(/\b(darkblue|darkgreen|darkaqua|darkred|darkpurple|darkgray|darkgrey|lightpurple|lightgray|lightgrey)\b/gi,
                    (match) => TEAM_COLOR_FIXES[match.toLowerCase()] || match.toLowerCase());
            }
            // 1.21.5+ / 26.x 文本组件从 JSON 语法迁移为 SNBT（tellraw/title/bossbar/team 等）
            line = adaptLegacyTextComponentCommand(line);
        } else if (extractMcVersion(version)) {
            line = translateGameruleCommand(line, false);
        }
        return line;
    }).join('\n');
}

function stripAnsiAndSectionCodes(str) {
    return String(str)
        .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
        .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
        .replace(/(?:§|¤)[0-9a-fk-or]/gi, '');
}

/**
 * 将 26.x 控制台日志归一化为旧版脚本熟悉的文本，同时保留可读内容：
 * - 去除 ANSI/颜色代码；
 * - 去除 "System chat: " 通道前缀；
 * - 时间查询输出 Timeline minecraft:day is at N tick(s) -> The time is N；
 * - 新版 gamerule 输出 -> 旧版 Gamerule ... 输出。
 */
function normalizeMinecraftLogLine(msg) {
    if (!msg) return msg;
    const normalized = String(msg).split('\n').map(line => {
        let l = stripAnsiAndSectionCodes(line);

        // [timestamp] [Server thread/INFO]: System chat: xxx
        l = l.replace(/\]:\s*System chat:\s*/i, ']: ');
        l = l.replace(/^(\s*)System chat:\s*/i, '$1');
        // 某些核心可能省略方括号前缀：": System chat:"
        l = l.replace(/:\s*System chat:\s*/i, ': ');

        // 新版时间查询结果
        l = l.replace(/Timeline\s+\S+\s+is\s+at\s+(\d+)\s+tick\(s\)/gi, 'The time is $1');
        l = l.replace(/Clock\s+\S+\s+is\s+at\s+(\d+)\s+tick\(s\)/gi, 'The time is $1');
        l = l.replace(/The game time is\s+(\d+)\s+tick\(s\)/gi, 'The time is $1');
        // 新版 /time set / time add 输出：Set minecraft:overworld to N tick(s) / Set ... to time marker minecraft:day
        l = l.replace(/Set\s+\S+\s+to\s+(\d+)\s+tick\(s\)/gi, 'Set the time to $1');
        l = l.replace(/Set\s+\S+\s+to\s+time marker\s+\S+/gi, (m) => {
            const markerMatch = m.match(/time marker\s+(?:minecraft:)?([a-z_]+)/i);
            const marker = markerMatch ? markerMatch[1].toLowerCase() : '';
            const markerTicks = { day: 1000, noon: 6000, night: 13000, midnight: 18000 };
            return markerTicks[marker] !== undefined ? `Set the time to ${markerTicks[marker]}` : 'Set the time to 0';
        });

        // 新版游戏规则输出（同时将现代 snake_case 规则名映射回旧版 camelCase，兼容旧脚本正则）
        const mapRuleName = (name) => {
            if (!name) return name;
            const clean = String(name).replace(/^minecraft[.:]/i, '').toLowerCase();
            return MODERN_TO_LEGACY[clean] || name;
        };
        l = l.replace(/Game rule\s+([A-Za-z0-9_.:-]+)\s+is now set to:?\s+(.+)$/i, (m, n) => `Gamerule ${mapRuleName(n)} is now set to: ` + m.replace(/^.*?(?:set to:?\s*)/i, ''));
        l = l.replace(/Game rule\s+([A-Za-z0-9_.:-]+)\s+is currently set to:?\s+(.+)$/i, (m, n) => `Gamerule ${mapRuleName(n)} is currently set to: ` + m.replace(/^.*?(?:set to:?\s*)/i, ''));
        l = l.replace(/Game rule\s+([A-Za-z0-9_.:-]+)\s+is already set to:?\s+(.+)$/i, (m, n) => `Gamerule ${mapRuleName(n)} is already set to: ` + m.replace(/^.*?(?:set to:?\s*)/i, ''));

        // 新版 /execute if entity 输出带有 Count 后缀，兼容只匹配 Test passed 的旧脚本
        l = l.replace(/Test passed\.\s*Count:\s*\d+/gi, 'Test passed');

        return l;
    }).join('\n');
    return normalized;
}

module.exports = {
    extractMcVersion,
    isModernMcVersion,
    parseMcVersionParts,
    parseJavaFeatureVersion,
    getRequiredJavaVersion,
    getServerVersion,
    adaptCommand,
    normalizeMinecraftLogLine,
    stripAnsiAndSectionCodes,
    camelToSnake,
    toSnbt,
    convertTextComponentTree,
    MODERN_TO_LEGACY
};
