'use strict';

/**
 * 数据包采样器（DatapackSampler）：补齐 MSMP 不提供的高频只读数据。
 *
 * - 在服务端内通过 tick 函数按固定间隔采集：
 *   世界时间 → storage scrollbridge:snapshot time
 *   所有在线玩家坐标/维度 → scoreboard 目标（scrollbridge_x/y/z/dim）
 * - 面板通过 RCON 直接读取（请求 ID 关联，不经过日志/控制台）；
 * - 数据包按 MC 版本生成（单复数目录、26.x time 语法、pack_format），
 *   关闭/删除实例时可清理。
 */

const fs = require('fs');
const path = require('path');
const { compareVersions, parseVersion } = require('../capabilities');
const { createBridgeError, ERROR_CODES } = require('../errors');
const { isModernMcVersion } = require('../../mc-compat.js');

const DATAPACK_NAME = 'scrollbridge_sampler';
const NAMESPACE = 'scrollbridge';
const SAMPLER_CAPABILITIES = ['players.position', 'world.time.get', 'players.health', 'players.game_mode.read', 'players.food', 'players.xp'];
const PLAYER_SAMPLER_CAPABILITIES = ['players.position', 'players.health', 'players.game_mode.read', 'players.food', 'players.xp'];

function isSamplerVersionSupported(mcVersion) {
    const cmp = compareVersions(mcVersion, '1.16');
    return cmp !== null && cmp >= 0;
}

function getLevelNameFromProperties(instDir) {
    try {
        const file = path.join(instDir, 'server.properties');
        if (fs.existsSync(file)) {
            const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
            for (const line of lines) {
                if (line.trim().startsWith('level-name=')) {
                    const v = line.split('=').slice(1).join('=').trim();
                    if (v && !v.includes('..') && !path.isAbsolute(v)) return v;
                }
            }
        }
    } catch (_) {}
    return 'world';
}

function getDatapackDir(instDir, levelName) {
    return path.join(instDir, levelName || getLevelNameFromProperties(instDir), 'datapacks', DATAPACK_NAME);
}

function getPackFormat(mcVersion) {
    const v = mcVersion ? String(mcVersion).trim() : '';
    if (!v) return 15;
    const cmp = (target) => compareVersions(v, target);
    if (cmp('1.21.5') >= 0) return 71;
    if (cmp('1.21.4') >= 0) return 61;
    if (cmp('1.21.2') >= 0) return 57;
    if (cmp('1.21') >= 0) return 48;
    if (cmp('1.20.5') >= 0) return 41;
    if (cmp('1.20.4') >= 0) return 26;
    if (cmp('1.20.2') >= 0) return 18;
    if (cmp('1.20') >= 0) return 15;
    if (cmp('1.19.4') >= 0) return 12;
    if (cmp('1.19') >= 0) return 10;
    if (cmp('1.18') >= 0) return 8;
    if (cmp('1.17') >= 0) return 7;
    return 6;
}

function buildDimensionPredicates() {
    const mk = (dim) => JSON.stringify({
        // 26.x 的 predicate / loot condition 使用 type 字段（旧版写 condition 会报 No key type in MapLike）
        type: 'minecraft:location_check',
        predicate: { dimension: `minecraft:${dim}` }
    }, null, 2);
    return {
        dim_overworld: mk('overworld'),
        dim_the_nether: mk('the_nether'),
        dim_the_end: mk('the_end')
    };
}

function buildPackMeta(mcVersion) {
    const fmt = getPackFormat(mcVersion);
    return JSON.stringify({
        pack: {
            pack_format: fmt,
            supported_formats: { min_inclusive: 6, max_inclusive: 999 },
            min_format: 6,
            max_format: 999,
            description: '4YPanel scroll bridge sampler'
        }
    }, null, 2);
}

function buildFunctions(tickInterval, mcVersion, options = {}) {
    const capturePlayers = options.capturePlayers !== false;
    const timeQuery = isModernMcVersion(mcVersion) ? 'time query minecraft:day' : 'time query daytime';
    const objectiveLines = ['scoreboard objectives add scrollbridge_timer dummy'];
    if (capturePlayers) {
        objectiveLines.unshift(
            'scoreboard objectives add scrollbridge_x dummy',
            'scoreboard objectives add scrollbridge_y dummy',
            'scoreboard objectives add scrollbridge_z dummy',
            'scoreboard objectives add scrollbridge_dim dummy',
            'scoreboard objectives add scrollbridge_health dummy',
            'scoreboard objectives add scrollbridge_gm dummy',
            'scoreboard objectives add scrollbridge_food dummy',
            'scoreboard objectives add scrollbridge_xp dummy'
        );
    }
    objectiveLines.push('scoreboard players set #timer scrollbridge_timer 0');
    const load = objectiveLines.join('\n') + '\n';
    const tick = [
        'scoreboard players add #timer scrollbridge_timer 1',
        `execute if score #timer scrollbridge_timer matches ${tickInterval}.. run function ${NAMESPACE}:sample`
    ].join('\n') + '\n';
    const sampleLines = [
        'scoreboard players set #timer scrollbridge_timer 0',
        `execute store result storage ${NAMESPACE}:snapshot time int 1 run ${timeQuery}`
    ];
    if (capturePlayers) sampleLines.push(`execute as @a run function ${NAMESPACE}:capture`);
    const sample = sampleLines.join('\n') + '\n';
    const capture = [
        'execute store result score @s scrollbridge_x run data get entity @s Pos[0] 100',
        'execute store result score @s scrollbridge_y run data get entity @s Pos[1] 100',
        'execute store result score @s scrollbridge_z run data get entity @s Pos[2] 100',
        'execute store result score @s scrollbridge_health run data get entity @s Health 100',
        'execute store result score @s scrollbridge_food run data get entity @s foodLevel',
        'execute store result score @s scrollbridge_xp run data get entity @s XpLevel',
        'scoreboard players set @s scrollbridge_dim -1',
        // 维度必须用 location_check 谓词判断：selectors 不受 execute in 维度上下文限制，
        // 直接用 execute in <dim> if entity @s 会让所有维度判断都命中，最终分数恒为最后一行。
        'execute as @s at @s if predicate scrollbridge:dim_overworld run scoreboard players set @s scrollbridge_dim 0',
        'execute as @s at @s if predicate scrollbridge:dim_the_nether run scoreboard players set @s scrollbridge_dim 1',
        'execute as @s at @s if predicate scrollbridge:dim_the_end run scoreboard players set @s scrollbridge_dim 2',
        'scoreboard players set @s scrollbridge_gm 0',
        'execute if entity @s[gamemode=creative] run scoreboard players set @s scrollbridge_gm 1',
        'execute if entity @s[gamemode=adventure] run scoreboard players set @s scrollbridge_gm 2',
        'execute if entity @s[gamemode=spectator] run scoreboard players set @s scrollbridge_gm 3'
    ].join('\n') + '\n';
    return { load, tick, sample, capture, capturePlayers };
}

/**
 * 生成并写入采样数据包。
 * @returns {{ deployed: boolean, dir: string, skipped?: string }}
 */
function deploySamplerDatapack(options = {}) {
    const instDir = options.instDir;
    if (!instDir) throw new Error('缺少实例目录');
    const levelName = options.levelName || getLevelNameFromProperties(instDir);
    const mcVersion = options.mcVersion || null;
    if (!isSamplerVersionSupported(mcVersion)) {
        return { deployed: false, dir: null, skipped: 'unsupported_version' };
    }
    const tickInterval = Math.max(20, Math.min(200, Number(options.tickInterval) || 40));
    const capturePlayers = options.capturePlayers !== false;
    const worldDir = path.join(instDir, levelName);
    if (!fs.existsSync(path.join(worldDir, 'level.dat'))) {
        return { deployed: false, dir: getDatapackDir(instDir, levelName), skipped: 'world_not_ready' };
    }
    const dir = getDatapackDir(instDir, levelName);
    const fn = buildFunctions(tickInterval, mcVersion, { capturePlayers });
    // 1.21+ 使用单数目录，旧版使用复数目录；两者同时写入以兼容版本
    const variants = [
        { fnDir: 'function', tagDir: 'function' },
        { fnDir: 'functions', tagDir: 'functions' }
    ];
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'pack.mcmeta'), buildPackMeta(mcVersion), 'utf8');
    const predicates = buildDimensionPredicates();
    for (const variant of variants) {
        const nsDir = path.join(dir, 'data', NAMESPACE, variant.fnDir);
        fs.mkdirSync(nsDir, { recursive: true });
        // 同时写入单数/复数 predicate 目录，兼容 1.21+ 与旧版数据包目录规则
        for (const predDirName of ['predicate', 'predicates']) {
            const predDir = path.join(dir, 'data', NAMESPACE, predDirName);
            fs.mkdirSync(predDir, { recursive: true });
            for (const [name, content] of Object.entries(predicates)) {
                fs.writeFileSync(path.join(predDir, `${name}.json`), content, 'utf8');
            }
        }
        fs.writeFileSync(path.join(nsDir, 'load.mcfunction'), fn.load, 'utf8');
        fs.writeFileSync(path.join(nsDir, 'tick.mcfunction'), fn.tick, 'utf8');
        fs.writeFileSync(path.join(nsDir, 'sample.mcfunction'), fn.sample, 'utf8');
        const capturePath = path.join(nsDir, 'capture.mcfunction');
        if (capturePlayers) fs.writeFileSync(capturePath, fn.capture, 'utf8');
        else { try { if (fs.existsSync(capturePath)) fs.unlinkSync(capturePath); } catch (_) {} }
        const tagsDir = path.join(dir, 'data', 'minecraft', 'tags', variant.tagDir);
        fs.mkdirSync(tagsDir, { recursive: true });
        fs.writeFileSync(path.join(tagsDir, 'load.json'), JSON.stringify({ values: [`${NAMESPACE}:load`] }), 'utf8');
        fs.writeFileSync(path.join(tagsDir, 'tick.json'), JSON.stringify({ values: [`${NAMESPACE}:tick`] }), 'utf8');
    }
    return { deployed: true, dir, tickInterval, capturePlayers };
}

function removeSamplerDatapack(options = {}) {
    const instDir = options.instDir;
    if (!instDir) return false;
    const levelName = options.levelName || getLevelNameFromProperties(instDir);
    const dir = getDatapackDir(instDir, levelName);
    try {
        if (fs.existsSync(dir)) {
            // 额外清理可能存在的世界回退目录（server.properties 的 level-name 与实际不符时）
            fs.rmSync(dir, { recursive: true, force: true });
        }
        // 清理 level-name 与实际世界目录不一致的情况
        const altLevels = ['world'];
        for (const alt of altLevels) {
            if (alt === levelName) continue;
            const altDir = getDatapackDir(instDir, alt);
            if (fs.existsSync(altDir)) fs.rmSync(altDir, { recursive: true, force: true });
        }
    } catch (_) {}
    return true;
}

function getNeededSamplerCapabilities(manifests = []) {
    const needed = new Set();
    for (const m of manifests) {
        if (!m || typeof m !== 'object') continue;
        const list = []
            .concat(Array.isArray(m.requires) ? m.requires : [])
            .concat(Array.isArray(m.optional) ? m.optional : []);
        for (const id of list) {
            if (SAMPLER_CAPABILITIES.includes(id)) needed.add(id);
        }
    }
    return needed;
}

function manifestsNeedSampler(manifests = []) {
    return getNeededSamplerCapabilities(manifests).size > 0;
}

function parseLastInt(text) {
    if (text === undefined || text === null) return null;
    const clean = String(text).replace(/\[[^\]]*\]/g, ' ');
    const matches = clean.match(/-?\d+/g);
    if (!matches || !matches.length) return null;
    return Number(matches[matches.length - 1]);
}

const DIMENSION_BY_ID = { 0: 'overworld', 1: 'the_nether', 2: 'the_end' };
const GAMEMODE_BY_ID = { 0: 'survival', 1: 'creative', 2: 'adventure', 3: 'spectator' };

/**
 * 采样器读取适配器：使用 RCON 直接读 storage / scoreboard。
 */
class SamplerAdapter {
    constructor(options = {}) {
        this.runtime = options.runtime || null;
        this.instanceId = options.instanceId || 'default';
        this.deployed = !!options.deployed;
        this.dir = options.dir || null;
        this.tickInterval = options.tickInterval || 40;
        this.capturePlayers = options.capturePlayers !== false;
        this._timeCache = null;
        this._playerCache = new Map();
    }

    _rcon() {
        const rcon = this.runtime && this.runtime.rconClient;
        if (!rcon || !rcon.connected) {
            throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '采样器读取需要 RCON 通道', { capability: 'players.position' });
        }
        return rcon;
    }

    async _query(command, capability) {
        if (this.runtime && typeof this.runtime.executeCommandWithOutput === 'function' && this.runtime.rconClient && this.runtime.rconClient.connected) {
            const res = await this.runtime.executeCommandWithOutput(command, { capability, timeoutMs: 2000 });
            return res.output;
        }
        return this._rcon().execute(command, { timeoutMs: 2000 });
    }

    async readTime() {
        if (!this.deployed) throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '数据包采样器未部署', { capability: 'world.time.get' });
        const now = Date.now();
        if (this._timeCache && now - this._timeCache.at < 500) return this._timeCache.value;
        const out = await this._query(`data get storage ${NAMESPACE}:snapshot time`, 'world.time.get');
        const num = parseLastInt(out);
        if (num === null) {
            throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '尚未获取到采样的服务器时间（下一采样周期后可用）', { capability: 'world.time.get' });
        }
        const value = ((num % 24000) + 24000) % 24000;
        this._timeCache = { at: now, value };
        return value;
    }

    async readPlayerState(player) {
        if (!this.deployed) throw createBridgeError(ERROR_CODES.CAPABILITY_UNAVAILABLE, '数据包采样器未部署', { capability: 'players.position' });
        const name = typeof player === 'string' ? player.trim() : (player && player.name ? String(player.name).trim() : '');
        if (!name) throw createBridgeError(ERROR_CODES.INVALID_ARGUMENT, '缺少玩家名');
        const now = Date.now();
        const cached = this._playerCache.get(name.toLowerCase());
        if (cached && now - cached.at < 750) return cached.value;
        const getScore = async (objective) => {
            try {
                const out = await this._query(`scoreboard players get ${name} ${objective}`, 'players.position');
                return parseLastInt(out);
            } catch (_) { return null; }
        };
        const [x100, y100, z100, dim, hp100, gm, food, xp] = await Promise.all([
            getScore('scrollbridge_x'),
            getScore('scrollbridge_y'),
            getScore('scrollbridge_z'),
            getScore('scrollbridge_dim'),
            getScore('scrollbridge_health'),
            getScore('scrollbridge_gm'),
            getScore('scrollbridge_food'),
            getScore('scrollbridge_xp')
        ]);
        const hasPos = x100 !== null && y100 !== null && z100 !== null;
        const value = {
            pos: hasPos ? { x: x100 / 100, y: y100 / 100, z: z100 / 100 } : null,
            dimension: dim !== null && DIMENSION_BY_ID[dim] ? DIMENSION_BY_ID[dim] : null,
            health: hp100 !== null ? hp100 / 100 : null,
            gameMode: gm !== null ? (GAMEMODE_BY_ID[gm] || null) : null,
            food: food !== null ? food : null,
            level: xp !== null ? xp : null
        };
        this._playerCache.set(name.toLowerCase(), { at: now, value });
        return value;
    }
}

function createSamplerAdapter(options) {
    return new SamplerAdapter(options);
}

module.exports = {
    DATAPACK_NAME,
    NAMESPACE,
    SAMPLER_CAPABILITIES,
    PLAYER_SAMPLER_CAPABILITIES,
    getNeededSamplerCapabilities,
    getPackFormat,
    isSamplerVersionSupported,
    getLevelNameFromProperties,
    getDatapackDir,
    buildPackMeta,
    buildFunctions,
    buildDimensionPredicates,
    deploySamplerDatapack,
    removeSamplerDatapack,
    manifestsNeedSampler,
    parseLastInt,
    SamplerAdapter,
    createSamplerAdapter
};
