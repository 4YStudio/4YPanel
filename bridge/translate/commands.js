'use strict';

/**
 * 语义 API → 版本化控制台命令构造器。
 * 卷轴不接触命令语法；此处集中处理 1.12 / 1.20.x / 1.21.x / 26.x 的差异，
 * 最终仍经 mc-compat.adaptCommand 做语法迁移。
 */

const { adaptCommand, isModernMcVersion } = require('../../mc-compat.js');
const { parseVersion, compareVersions } = require('../capabilities');
const { serializeContent } = require('./text');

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
    saveCommand,
    stopCommand,
    translate,
    isModernMcVersion
};
