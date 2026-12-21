/**
 * Minecraft 版本兼容层（26.x+ 命令语法 / 控制台日志差异）
 *
 * Minecraft 26.x 起部分命令与控制台输出发生变化：
 * - /gamerule 规则名统一为 snake_case，且部分规则被拆分/重命名/语义反转；
 * - /time query daytime 不再可用，改为 /time query minecraft:day；
 * - 控制台命令反馈统一带有 "System chat: " 通道前缀；
 * - /time query 输出改为 Timeline ...，gamerule 输出格式变更；
 * - 世界数据目录迁移为 world/players/data 与 world/dimensions/...。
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
        if (INVERTED_GAMERULES[key]) {
            const legacy = 'disable' + INVERTED_GAMERULES[key]
                .split('_').map(p => p.charAt(0).toUpperCase() + p.slice(1)).join('');
            const newValue = value !== undefined ? invertBooleanString(value) : undefined;
            return `${prefix}gamerule ${legacy}${newValue !== undefined ? ' ' + newValue : ''}`;
        }
        const modernToLegacy = {
            keep_inventory: 'keepInventory',
            mob_griefing: 'mobGriefing',
            send_command_feedback: 'sendCommandFeedback',
            players_sleeping_percentage: 'playersSleepingPercentage',
            command_block_output: 'commandBlockOutput',
            show_death_messages: 'showDeathMessages',
            show_advancement_messages: 'announceAdvancements',
            advance_time: 'doDaylightCycle',
            advance_weather: 'doWeatherCycle',
            spawn_mobs: 'doMobSpawning',
            spawn_patrols: 'doPatrolSpawning',
            spawn_wandering_traders: 'doTraderSpawning',
            spawn_wardens: 'doWardenSpawning',
            spawn_phantoms: 'doInsomnia',
            spread_vines: 'doVinesSpread',
            immediate_respawn: 'doImmediateRespawn',
            limited_crafting: 'doLimitedCrafting',
            entity_drops: 'doEntityDrops',
            block_drops: 'doTileDrops',
            mob_drops: 'doMobLoot',
            natural_health_regeneration: 'naturalRegeneration',
            respawn_radius: 'spawnRadius',
            random_tick_speed: 'randomTickSpeed',
            max_block_modifications: 'commandModificationBlockLimit',
            max_command_sequence_length: 'maxCommandChainLength',
            max_command_forks: 'maxCommandForkCount',
            max_entity_cramming: 'maxEntityCramming'
        };
        const legacy = modernToLegacy[key];
        if (legacy) {
            return `${prefix}gamerule ${legacy}${value !== undefined ? ' ' + value : ''}`;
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
        l = l.replace(/Timeline\s+minecraft:day\s+is\s+at\s+(\d+)\s+tick\(s\)/gi, 'The time is $1');
        l = l.replace(/The game time is\s+(\d+)\s+tick\(s\)/gi, 'The time is $1');

        // 新版游戏规则输出
        l = l.replace(/Game rule\s+([A-Za-z0-9_]+)\s+is now set to\s+(.+)$/i, 'Gamerule $1 is now set to: $2');
        l = l.replace(/Game rule\s+([A-Za-z0-9_]+)\s+is currently set to\s+(.+)$/i, 'Gamerule $1 is currently set to: $2');
        l = l.replace(/Game rule\s+([A-Za-z0-9_]+)\s+is already set to\s+(.+)$/i, 'Gamerule $1 is already set to: $2');

        // 新版 /execute if entity 输出带有 Count 后缀，兼容只匹配 Test passed 的旧脚本
        l = l.replace(/Test passed\.\s*Count:\s*\d+/gi, 'Test passed');

        return l;
    }).join('\n');
    return normalized;
}

module.exports = {
    extractMcVersion,
    isModernMcVersion,
    getServerVersion,
    adaptCommand,
    normalizeMinecraftLogLine,
    stripAnsiAndSectionCodes,
    camelToSnake
};
