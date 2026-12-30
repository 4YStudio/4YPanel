'use strict';

/**
 * 语义 API → 版本化控制台命令构造器。
 * 卷轴不接触命令语法；此处集中处理 1.12 / 1.20.x / 1.21.x / 26.x 的差异，
 * 最终仍经 mc-compat.adaptCommand 做语法迁移。
 */

const { adaptCommand, isModernMcVersion, toSnbt } = require('../../mc-compat.js');
const { parseVersion, compareVersions } = require('../capabilities');
const { serializeContent, normalizeContent, usesSnbtComponents } = require('./text');

const SELECTOR_RE = /^@[aprsen](?:\[[^\]\r\n]*\])?$/i;
const PLAYER_TOKEN_RE = /^[A-Za-z0-9_.*-]{1,32}$/;
const TOKEN_RE = /^[A-Za-z0-9_.:/-]+$/;

function sanitizeArg(value, name = '参数') {
    const s = String(value === null || value === undefined ? '' : value);
    if (/[\r\n\0]/.test(s)) throw new Error(`${name} 不能包含换行或控制字符`);
    return s.trim();
}

function sanitizeToken(value, name = '参数') {
    const t = sanitizeArg(value, name);
    if (!t || !TOKEN_RE.test(t)) throw new Error(`${name} 含有非法字符: ${t}`);
    return t;
}

function targetToString(target) {
    let t;
    if (typeof target === 'string') t = sanitizeArg(target, 'target');
    else if (target && typeof target === 'object') {
        t = target.name || target.id;
        if (!t) throw new Error('target 需要包含 name 或 id');
        t = sanitizeArg(t, 'target');
    } else {
        throw new Error('无效的 target');
    }
    if (!t) throw new Error('target 不能为空');
    if (t.startsWith('@')) {
        if (!SELECTOR_RE.test(t)) throw new Error(`无效的选择器: ${t}`);
        return t;
    }
    if (!PLAYER_TOKEN_RE.test(t)) throw new Error(`无效的玩家名/标识: ${t}`);
    return t;
}

const ITEM_SPEC_RE = /^[A-Za-z0-9_.:/-]+(?:\[[^\]\r\n\0]*\])?$/;

function normalizeItemId(item) {
    const raw = sanitizeArg(item, 'item');
    if (!raw) throw new Error('item 不能为空');
    if (!ITEM_SPEC_RE.test(raw)) throw new Error(`item 含有非法字符: ${raw}`);
    return raw;
}

function giveCommand(player, item, count = 1) {
    const n = Number.isFinite(Number(count)) ? Math.max(1, Math.floor(Number(count))) : 1;
    return `give ${targetToString(player)} ${normalizeItemId(item)} ${n}`;
}

function teleportCommand(player, destination) {
    const p = targetToString(player);
    if (typeof destination === 'string') {
        return `tp ${p} ${targetToString(destination)}`;
    }
    if (destination && typeof destination === 'object') {
        const x = Number(destination.x);
        const y = Number(destination.y);
        const z = Number(destination.z);
        if (![x, y, z].every(Number.isFinite)) throw new Error('teleport 坐标必须是数字');
        return `tp ${p} ${x} ${y} ${z}`;
    }
    throw new Error('无效的传送目标');
}

function kickCommand(player, message) {
    const p = targetToString(player);
    const msg = message !== undefined && message !== null && String(message).trim()
        ? sanitizeArg(message, 'message')
        : '';
    return msg ? `kick ${p} ${msg}` : `kick ${p}`;
}

function effectCommand(player, effectId, options = {}, mcVersion) {
    const p = targetToString(player);
    const effect = sanitizeToken(effectId, 'effectId');
    if (!effect) throw new Error('effectId 不能为空');
    const seconds = Number.isFinite(Number(options.seconds)) ? Math.max(1, Math.floor(Number(options.seconds))) : 30;
    const amplifier = Number.isFinite(Number(options.amplifier)) ? Math.max(0, Math.floor(Number(options.amplifier))) : 0;
    const hide = options.hideParticles === true;
    const parsed = parseVersion(mcVersion);
    if (parsed && parsed.major === 1 && parsed.minor !== undefined && compareVersions(parsed, '1.13') < 0) {
        return `effect ${p} ${effect} ${seconds} ${amplifier}`;
    }
    return `effect give ${p} ${effect} ${seconds} ${amplifier} ${hide ? 'true' : 'false'}`;
}

function damagePlayerCommand(target, amount, options = {}) {
    const t = targetToString(target);
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) throw new Error('伤害数值必须是正数');
    let type = String((options && options.type) || 'minecraft:magic').trim().toLowerCase();
    if (!/^[a-z0-9_.:-]+$/i.test(type)) throw new Error(`无效的伤害类型: ${type}`);
    if (!type.includes(':')) type = `minecraft:${type}`;
    return `damage ${t} ${Math.round(n * 100) / 100} ${type}`;
}

function gameModeCommand(player, mode) {
    const allowed = ['survival', 'creative', 'adventure', 'spectator'];
    const m = String(mode || '').trim().toLowerCase();
    if (!allowed.includes(m)) throw new Error(`无效的游戏模式: ${mode}`);
    return `gamemode ${m} ${targetToString(player)}`;
}

function timeSetCommand(ticks) {
    const n = Number(ticks);
    if (!Number.isFinite(n)) throw new Error('时间必须是数字');
    return `time set ${Math.max(0, Math.floor(n))}`;
}

function timeAddCommand(ticks) {
    const n = Number(ticks);
    if (!Number.isFinite(n)) throw new Error('时间增量必须是数字');
    return `time add ${Math.floor(n)}`;
}

function weatherCommand(state) {
    const s = String(state || '').trim().toLowerCase();
    if (!['clear', 'rain', 'thunder'].includes(s)) throw new Error(`无效的天气: ${state}`);
    return `weather ${s}`;
}

function gameruleSetCommand(key, value) {
    const k = sanitizeArg(key, 'gamerule');
    if (!k || !/^[A-Za-z0-9_.:-]+$/.test(k)) throw new Error('无效的 gamerule 名称');
    let v;
    if (typeof value === 'boolean') v = value ? 'true' : 'false';
    else if (typeof value === 'number' && Number.isFinite(value)) v = String(Math.floor(value));
    else v = sanitizeToken(value, 'value');
    return `gamerule ${k} ${v}`;
}

function sayTargetMessageCommand(kind, target, content, mcVersion) {
    const t = targetToString(target);
    const serialized = serializeContent(content, mcVersion);
    if (kind === 'tellraw') return `tellraw ${t} ${serialized}`;
    if (kind === 'actionbar') return `title ${t} actionbar ${serialized}`;
    return '';
}

function titleCommand(target, options = {}, mcVersion) {
    const t = targetToString(target);
    const fadeIn = Number.isFinite(Number(options.fadeIn)) ? Math.floor(Number(options.fadeIn)) : 10;
    const stay = Number.isFinite(Number(options.stay)) ? Math.floor(Number(options.stay)) : 60;
    const fadeOut = Number.isFinite(Number(options.fadeOut)) ? Math.floor(Number(options.fadeOut)) : 20;
    const cmds = [`title ${t} times ${fadeIn} ${stay} ${fadeOut}`];
    if (options.subtitle !== undefined && options.subtitle !== null && options.subtitle !== '') {
        cmds.push(`title ${t} subtitle ${serializeContent(options.subtitle, mcVersion)}`);
    }
    if (options.title !== undefined && options.title !== null && options.title !== '') {
        cmds.push(`title ${t} title ${serializeContent(options.title, mcVersion)}`);
    }
    return cmds;
}

function soundCommand(target, soundId, options = {}) {
    const t = targetToString(target);
    const sound = sanitizeToken(soundId, 'soundId');
    if (!sound) throw new Error('soundId 不能为空');
    const volume = Number.isFinite(Number(options.volume)) ? Number(options.volume) : 1;
    const pitch = Number.isFinite(Number(options.pitch)) ? Number(options.pitch) : 1;
    return `playsound ${sound} master ${t} ${volume} ${pitch}`;
}

function clearInventoryCommand(player) {
    return `clear ${targetToString(player)}`;
}

function xpAddLevelsCommand(player, levels) {
    const n = Number(levels);
    if (!Number.isInteger(n)) throw new Error('levels 必须是整数');
    return `xp add ${targetToString(player)} ${n} levels`;
}

function scoreboardSetScoreCommand(objective, entry, value) {
    const obj = sanitizeToken(objective, 'objective');
    const target = sanitizeArg(entry, 'entry');
    if (!/^[A-Za-z0-9_.#:-]{1,40}$/.test(target)) throw new Error('无效的记分板条目');
    const n = Number(value);
    if (!Number.isFinite(n)) throw new Error('分数必须是数字');
    return `scoreboard players set ${target} ${obj} ${Math.floor(n)}`;
}

function scoreboardGetScoreCommand(objective, entry) {
    const obj = sanitizeToken(objective, 'objective');
    const target = sanitizeArg(entry, 'entry');
    if (!/^[A-Za-z0-9_.#:-]{1,40}$/.test(target)) throw new Error('无效的记分板条目');
    return `scoreboard players get ${target} ${obj}`;
}

function scoreboardAddObjectiveCommand(objective, criterion = 'dummy') {
    const obj = sanitizeToken(objective, 'objective');
    const crit = sanitizeToken(criterion, 'criterion');
    return `scoreboard objectives add ${obj} ${crit}`;
}

function scoreboardRemoveObjectiveCommand(objective) {
    return `scoreboard objectives remove ${sanitizeToken(objective, 'objective')}`;
}

function scoreboardEnableTriggerCommand(objective, entry) {
    const obj = sanitizeToken(objective, 'objective');
    const target = sanitizeArg(entry, 'entry');
    if (!/^[A-Za-z0-9_.#:-]{1,40}$/.test(target)) throw new Error('无效的记分板条目');
    return `scoreboard players enable ${target} ${obj}`;
}

function clearItemCommand(player, item, count) {
    const p = targetToString(player);
    const spec = normalizeItemId(item);
    const n = Number(count);
    if (!Number.isInteger(n) || n < 0) throw new Error('clear count 必须是非负整数');
    return `clear ${p} ${spec} ${n}`;
}

function dialogShowCommand(player, dialogSpec) {
    const p = targetToString(player);
    if (!dialogSpec || typeof dialogSpec !== 'object') throw new Error('dialog 需要是一个 JSON 对象');
    let payload;
    try { payload = JSON.stringify(dialogSpec); } catch (err) { throw new Error('dialog 序列化失败: ' + err.message); }
    if (payload.includes('\n') || payload.includes('\r')) payload = payload.replace(/\s+/g, ' ');
    return `dialog show ${p} ${payload}`;
}

function clearEffectsCommand(player) {
    return `effect clear ${targetToString(player)}`;
}

function spawnpointCommand(player, pos) {
    const p = targetToString(player);
    if (pos === undefined || pos === null) return `spawnpoint ${p}`;
    const x = Number(pos.x), y = Number(pos.y), z = Number(pos.z);
    if (![x, y, z].every(Number.isFinite)) throw new Error('spawnpoint 坐标必须是数字');
    return `spawnpoint ${p} ${x} ${y} ${z}`;
}

function scoreboardResetScoreCommand(objective, entry) {
    const obj = sanitizeToken(objective, 'objective');
    const target = sanitizeArg(entry, 'entry');
    if (!/^[A-Za-z0-9_.#:-]{1,40}$/.test(target)) throw new Error('无效的记分板条目');
    return `scoreboard players reset ${target} ${obj}`;
}

function teamNameArg(name) {
    const t = sanitizeArg(name, 'team');
    if (!/^[A-Za-z0-9_.-]{1,32}$/.test(t)) throw new Error('无效的队伍名');
    return t;
}

function teamCreateCommand(name) {
    return `team add ${teamNameArg(name)}`;
}
function teamRemoveCommand(name) {
    return `team remove ${teamNameArg(name)}`;
}
function teamSetPrefixCommand(name, content, mcVersion) {
    return `team modify ${teamNameArg(name)} prefix ${serializeContent(content, mcVersion)}`;
}
function teamSetSuffixCommand(name, content, mcVersion) {
    return `team modify ${teamNameArg(name)} suffix ${serializeContent(content, mcVersion)}`;
}
function teamSetColorCommand(name, color) {
    const c = sanitizeToken(color, 'color').toLowerCase();
    const allowed = ['black','dark_blue','dark_green','dark_aqua','dark_red','dark_purple','gold','gray','dark_gray','blue','green','aqua','red','light_purple','yellow','white','darkblue','darkgreen','darkaqua','darkred','darkpurple','darkgray','lightpurple','lightgray','lightgrey'];
    if (!allowed.includes(c)) throw new Error(`无效的队伍颜色: ${color}`);
    return `team modify ${teamNameArg(name)} color ${c}`;
}
function teamJoinCommand(team, player) {
    return `team join ${teamNameArg(team)} ${targetToString(player)}`;
}
function teamLeaveCommand(player) {
    return `team leave ${targetToString(player)}`;
}

const ENTITY_SELECTOR_RE = /^@e\[[^\]\r\n]*\]$/;
const ENTITY_TAG_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const BOSSBAR_ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const BOSSBAR_COLORS = ['pink', 'blue', 'red', 'green', 'yellow', 'purple', 'white'];
const BOSSBAR_STYLES = ['progress', 'notched_6', 'notched_10', 'notched_12', 'notched_20'];

function sanitizeEntitySelector(selector) {
    const s = sanitizeArg(selector, 'selector');
    if (!ENTITY_SELECTOR_RE.test(s)) throw new Error(`无效的实体选择器: ${s}`);
    return s;
}

function normalizeDimensionName(dim) {
    const raw = String(dim == null ? '' : dim).trim().toLowerCase();
    if (!raw) return 'minecraft:overworld';
    if (raw === 'overworld') return 'minecraft:overworld';
    if (raw === 'the_nether' || raw === 'nether') return 'minecraft:the_nether';
    if (raw === 'the_end' || raw === 'end') return 'minecraft:the_end';
    const t = sanitizeToken(raw.replace(/^minecraft:/, ''), 'dimension');
    return `minecraft:${t}`;
}

function withDimensionCommand(dimension, command) {
    if (!dimension) return command;
    return `execute in ${normalizeDimensionName(dimension)} run ${command}`;
}

function summonEntityCommand(type, pos, options = {}, mcVersion) {
    const entityType = sanitizeToken(type, 'entityType');
    if (!/^[a-zA-Z0-9_.:-]+$/.test(entityType)) throw new Error('无效的实体类型');
    const x = Number(pos && pos.x), y = Number(pos && pos.y), z = Number(pos && pos.z);
    if (![x, y, z].every(Number.isFinite)) throw new Error('实体生成坐标必须是数字');
    const tags = [];
    const rawTags = Array.isArray(options.tags) ? options.tags : (options.tag ? [options.tag] : []);
    for (const raw of rawTags) {
        const t = sanitizeArg(raw, 'tag');
        if (!ENTITY_TAG_RE.test(t)) throw new Error(`无效的实体 tag: ${t}`);
        if (!tags.includes(t)) tags.push(t);
    }
    if (!tags.length) throw new Error('spawn 至少需要一个 tag 以定位实体');
    const nbt = [`Tags:[${tags.map(t => toSnbt(t)).join(',')}]`];
    if (options.name !== undefined && options.name !== null && options.name !== '') {
        const nameNbt = usesSnbtComponents(mcVersion)
            ? serializeContent(options.name, mcVersion)
            : toSnbt(JSON.stringify(normalizeContent(options.name)));
        nbt.push(`CustomName:${nameNbt}`);
        nbt.push('CustomNameVisible:1b');
    }
    if (options.persistent !== false) nbt.push('PersistenceRequired:1b');
    if (options.noZombification === true) nbt.push('IsImmuneToZombification:1b');
    if (options.noAI === true) nbt.push('NoAI:1b');
    if (options.noGravity === true) nbt.push('NoGravity:1b');
    if (options.glowing === true) nbt.push('Glowing:1b');
    if (options.invulnerable === true) nbt.push('Invulnerable:1b');
    return `summon ${entityType} ${x} ${y} ${z} {${nbt.join(',')}}`;
}

const ENTITY_EQUIP_SLOTS = ['weapon.mainhand', 'weapon.offhand', 'armor.head', 'armor.chest', 'armor.legs', 'armor.feet'];

function itemReplaceEntityCommand(selector, slot, itemId) {
    const sel = sanitizeEntitySelector(selector);
    const s = String(slot || '').trim().toLowerCase();
    if (!ENTITY_EQUIP_SLOTS.includes(s)) throw new Error(`无效的装备槽位: ${slot}`);
    const item = normalizeItemId(itemId);
    return `item replace entity ${sel} ${s} with ${item}`;
}

function rideMountCommand(rider, vehicle) {
    const r = targetToString(rider);
    const v = targetToString(vehicle);
    if (!r.startsWith('@') || !v.startsWith('@')) throw new Error('ride mount 需要实体选择器');
    return `ride ${r} mount ${v}`;
}

function forceloadQueryCommand(x, z) {
    const bx = Number(x), bz = Number(z);
    if (!Number.isFinite(bx) || !Number.isFinite(bz)) throw new Error('forceload query 坐标必须是数字');
    return `forceload query ${Math.floor(bx)} ${Math.floor(bz)}`;
}

function spreadPlayersCommand(center, minDistance, maxDistance, maxHeight, target) {
    const cx = Number(center && center.x), cz = Number(center && center.z);
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) throw new Error('spreadplayers 中心坐标必须是数字');
    const minD = Number(minDistance), maxD = Number(maxDistance), maxH = Number(maxHeight);
    if (![minD, maxD, maxH].every(Number.isFinite)) throw new Error('spreadplayers 距离/高度必须是数字');
    if (minD < 0) throw new Error('spreadplayers 最小距离不能为负');
    if (maxD <= minD) throw new Error('spreadplayers 最大距离必须大于最小距离');
    if (maxH < -64 || maxH > 320) throw new Error('spreadplayers 高度超出范围');
    const t = targetToString(target);
    const r = (n) => Math.round(n * 1000) / 1000;
    return `spreadplayers ${r(cx)} ${r(cz)} ${r(minD)} ${r(maxD)} under ${r(maxH)} false ${t}`;
}

function entityAttributeCommand(selector, attribute, value, mcVersion) {
    const sel = sanitizeEntitySelector(selector);
    const attr = sanitizeToken(attribute, 'attribute').replace(/^minecraft:/i, '').replace(/^(?:generic|player)\./i, '');
    if (!/^[a-z0-9_]+$/i.test(attr)) throw new Error(`无效的属性名: ${attribute}`);
    const n = Number(value);
    if (!Number.isFinite(n)) throw new Error('属性值必须是数字');
    const parsed = parseVersion(mcVersion);
    const modern = isModernMcVersion(mcVersion) || (parsed && compareVersions(parsed, '1.21.2') >= 0);
    const attrId = modern ? `minecraft:${attr}` : `generic.${attr}`;
    return `attribute ${sel} ${attrId} base set ${n}`;
}

function entityDataMergeCommand(selector, snbt) {
    const sel = sanitizeEntitySelector(selector);
    const data = sanitizeArg(snbt, 'snbt');
    if (!data.startsWith('{') || !data.endsWith('}')) throw new Error('实体数据必须是 SNBT 对象');
    return `data merge entity ${sel} ${data}`;
}

function entityDataGetCommand(selector, path = 'Health') {
    const sel = sanitizeEntitySelector(selector);
    const p = sanitizeToken(path, 'path');
    return `data get entity ${sel} ${p}`;
}

function entityExistsCommand(selector) {
    const sel = sanitizeEntitySelector(selector);
    return `execute if entity ${sel}`;
}

function entityKillCommand(selector) {
    const sel = sanitizeEntitySelector(selector);
    return `kill ${sel}`;
}

function normalizeBossbarId(id) {
    const raw = sanitizeArg(id, 'bossbarId');
    if (!BOSSBAR_ID_RE.test(raw)) throw new Error(`无效的 BossBar ID: ${raw}`);
    return raw;
}

function bossbarAddCommand(id, title, mcVersion) {
    const bid = normalizeBossbarId(id);
    return `bossbar add ${bid} ${serializeContent(title, mcVersion)}`;
}

function bossbarSetCommand(id, field, value) {
    const bid = normalizeBossbarId(id);
    const f = String(field || '').trim().toLowerCase();
    if (f === 'color') {
        const color = String(value || '').trim().toLowerCase();
        if (!BOSSBAR_COLORS.includes(color)) throw new Error(`无效的 BossBar 颜色: ${value}`);
        return `bossbar set ${bid} color ${color}`;
    }
    if (f === 'style') {
        const style = String(value || '').trim().toLowerCase();
        if (!BOSSBAR_STYLES.includes(style)) throw new Error(`无效的 BossBar 样式: ${value}`);
        return `bossbar set ${bid} style ${style}`;
    }
    if (f === 'max' || f === 'value') {
        const n = Number(value);
        if (!Number.isFinite(n) || n < 0) throw new Error('BossBar 数值必须是非负数字');
        return `bossbar set ${bid} ${f} ${Math.floor(n)}`;
    }
    if (f === 'players') {
        const target = targetToString(value);
        return `bossbar set ${bid} players ${target}`;
    }
    if (f === 'visible') {
        return `bossbar set ${bid} visible ${value === false ? 'false' : 'true'}`;
    }
    throw new Error(`无效的 BossBar 设置字段: ${field}`);
}

function bossbarRemoveCommand(id) {
    return `bossbar remove ${normalizeBossbarId(id)}`;
}

function clearItemsCommand(mcVersion) {
    const parsed = parseVersion(mcVersion);
    const legacy = parsed && parsed.major === 1 && parsed.minor !== undefined && compareVersions(parsed, '1.13') < 0;
    return legacy ? 'kill @e[type=item]' : 'kill @e[type=minecraft:item]';
}

function saveCommand(flush = true) {
    return flush ? 'save-all flush' : 'save-all';
}

function stopCommand() {
    return 'stop';
}

/**
 * 统一入口：先构造，再按版本做命令语法迁移。
 */
function translate(command, mcVersion) {
    return adaptCommand(command, mcVersion);
}

module.exports = {
    sanitizeArg,
    targetToString,
    giveCommand,
    teleportCommand,
    kickCommand,
    effectCommand,
    damagePlayerCommand,
    gameModeCommand,
    timeSetCommand,
    timeAddCommand,
    weatherCommand,
    gameruleSetCommand,
    sayTargetMessageCommand,
    titleCommand,
    soundCommand,
    clearInventoryCommand,
    clearItemCommand,
    scoreboardEnableTriggerCommand,
    dialogShowCommand,
    xpAddLevelsCommand,
    scoreboardSetScoreCommand,
    scoreboardGetScoreCommand,
    scoreboardAddObjectiveCommand,
    scoreboardRemoveObjectiveCommand,
    clearEffectsCommand,
    spawnpointCommand,
    scoreboardResetScoreCommand,
    teamCreateCommand,
    teamRemoveCommand,
    teamSetPrefixCommand,
    teamSetSuffixCommand,
    teamSetColorCommand,
    teamJoinCommand,
    teamLeaveCommand,
    clearItemsCommand,
    summonEntityCommand,
    itemReplaceEntityCommand,
    spreadPlayersCommand,
    rideMountCommand,
    forceloadQueryCommand,
    entityAttributeCommand,
    entityDataMergeCommand,
    entityDataGetCommand,
    entityExistsCommand,
    entityKillCommand,
    bossbarAddCommand,
    bossbarSetCommand,
    bossbarRemoveCommand,
    normalizeDimensionName,
    withDimensionCommand,
    saveCommand,
    stopCommand,
    translate,
    isModernMcVersion
};
