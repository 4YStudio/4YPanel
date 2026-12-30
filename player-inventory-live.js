'use strict';

/**
 * 在线玩家背包实时读取（纯原版 RCON 方案，不依赖任何服务端模组/插件）。
 *
 * 26.x 玩家实体 NBT 根节点直接包含：
 *   - Inventory: [{Slot, id, count, components}, ...]
 *   - equipment: {head, chest, legs, feet, offhand, body}
 *   - SelectedItemSlot: number
 *
 * 通过 RCON 执行 `data get entity <player> <path>` 获取当前在线数据，
 * 返回 SNBT 文本后在这里解析为普通 JS 对象，由 server.js 转成面板现有背包格式。
 */

const fs = require('fs');
const path = require('path');
const bridgeConfig = require('./bridge/config.js');
const { createRconClient } = require('./bridge/adapters/rcon.js');

const MAX_RESPONSE_CHARS = 2 * 1024 * 1024;

function unwrapValueArray(value) {
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object' && Array.isArray(value.value)) return value.value;
    return null;
}

/** 解析 SNBT 文本（NBT 命令输出，非 JSON）。 */
function parseSnbt(input) {
    const s = String(input == null ? '' : input);
    let i = 0;

    const fail = (msg) => { throw new Error(`SNBT 解析失败 @${i}: ${msg}`); };
    const skipWs = () => { while (i < s.length && /\s/.test(s[i])) i++; };

    const parseQuoted = () => {
        const quote = s[i++];
        let out = '';
        while (i < s.length) {
            const c = s[i++];
            if (c === quote) return out;
            if (c === '\\') {
                if (i >= s.length) fail('转义序列不完整');
                const e = s[i++];
                switch (e) {
                    case 'n': out += '\n'; break;
                    case 't': out += '\t'; break;
                    case 'r': out += '\r'; break;
                    case 'b': out += '\b'; break;
                    case 'f': out += '\f'; break;
                    case 'u': {
                        const hex = s.slice(i, i + 4);
                        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
                            out += String.fromCharCode(parseInt(hex, 16));
                            i += 4;
                        } else out += 'u';
                        break;
                    }
                    default: out += e;
                }
            } else {
                out += c;
            }
        }
        fail('字符串未闭合');
    };

    const parseWord = () => {
        const start = i;
        while (i < s.length && !/[\s,\[\]{}:;]/.test(s[i])) i++;
        if (i === start) fail('空标识符');
        return s.slice(start, i);
    };

    const parseScalar = (token) => {
        if (token === 'true') return true;
        if (token === 'false') return false;
        const m = String(token).match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)([bBsSlLfFdD])?$/);
        if (m) {
            const n = Number(m[1]);
            if (Number.isFinite(n)) return n;
        }
        return token;
    };

    const parseCompound = () => {
        i++; // {
        const obj = {};
        skipWs();
        if (s[i] === '}') { i++; return obj; }
        while (i < s.length) {
            skipWs();
            if (s[i] === '}') { i++; return obj; }
            let key;
            if (s[i] === '"' || s[i] === "'") key = parseQuoted();
            else key = parseWord();
            skipWs();
            if (s[i] !== ':') fail('缺少冒号');
            i++;
            obj[key] = parseValue();
            skipWs();
            if (s[i] === ',') { i++; continue; }
            if (s[i] === '}') { i++; return obj; }
            fail('缺少逗号或右花括号');
        }
        fail('复合标签未闭合');
    };

    const parseList = () => {
        i++; // [
        skipWs();
        // 类型化数组：[B;1b,2b] / [I;1,2] / [L;1L,2L]
        if ((s[i] === 'B' || s[i] === 'I' || s[i] === 'L') && s[i + 1] === ';') {
            i += 2;
            const arr = [];
            skipWs();
            if (s[i] === ']') { i++; return arr; }
            while (i < s.length) {
                skipWs();
                if (s[i] === ']') { i++; return arr; }
                arr.push(parseValue());
                skipWs();
                if (s[i] === ',') { i++; continue; }
                if (s[i] === ']') { i++; return arr; }
                fail('缺少逗号或右方括号');
            }
            fail('类型化数组未闭合');
        }
        const arr = [];
        if (s[i] === ']') { i++; return arr; }
        while (i < s.length) {
            arr.push(parseValue());
            skipWs();
            if (s[i] === ',') { i++; continue; }
            if (s[i] === ']') { i++; return arr; }
            fail('缺少逗号或右方括号');
        }
        fail('列表未闭合');
    };

    const parseValue = () => {
        skipWs();
        if (i >= s.length) fail('意外结束');
        const ch = s[i];
        if (ch === '{') return parseCompound();
        if (ch === '[') return parseList();
        if (ch === '"' || ch === "'") return parseQuoted();
        return parseScalar(parseWord());
    };

    const value = parseValue();
    skipWs();
    if (i < s.length) fail('尾部存在多余字符');
    return value;
}

/** 判断 data get 失败输出 */
function isDataGetFailure(output) {
    const out = String(output || '');
    return /(?:\bNo entity was found\b|\bFound no\b|\bThat entity (?:cannot be found|is not an entity)\b|\bNo player was found\b|\bPlayer not found\b|\bUnknown or incomplete command\b|\bIncorrect argument\b|\bUnable to (?:get|modify)\b)/i.test(out)
        || /未找到.*实体|没有.*实体|找不到.*玩家|未知或不完整的命令|参数错误/.test(out);
}

/** 从 data get 输出中提取 SNBT 值；兼容英文/中文前缀 */
function parseDataGetOutput(output) {
    const out = String(output == null ? '' : output).trim();
    if (!out) return { ok: false, error: 'empty response' };
    if (isDataGetFailure(out)) return { ok: false, error: out };
    // 前缀形如 "Steve has the following entity data: ..." / "Steve 拥有以下实体数据：..."
    const colon = out.search(/[:：]/);
    const payload = colon >= 0 ? out.slice(colon + 1).trim() : out;
    if (!payload) return { ok: false, error: 'empty payload' };
    try {
        return { ok: true, value: parseSnbt(payload) };
    } catch (err) {
        return { ok: false, error: err && err.message ? err.message : String(err) };
    }
}

function parseServerProperties(file) {
    const map = {};
    try {
        const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
        for (const line of lines) {
            if (!line || /^\s*[#!]/.test(line)) continue;
            const idx = line.indexOf('=');
            if (idx <= 0) continue;
            map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
        }
    } catch (_) {}
    return map;
}

/** 解析实例 RCON 连接信息：优先面板注入状态，其次 server.properties 中已有 RCON 配置 */
function resolveRconConfig(instanceDir) {
    const state = bridgeConfig.readState(instanceDir);
    if (state && state.rcon && state.rcon.port && state.rcon.password) {
        return {
            host: '127.0.0.1',
            port: Number(state.rcon.port),
            password: String(state.rcon.password)
        };
    }
    const props = parseServerProperties(path.join(instanceDir, 'server.properties'));
    if (String(props['enable-rcon'] || '').toLowerCase() !== 'true') return null;
    const port = Number(props['rcon.port']);
    const password = String(props['rcon.password'] || '');
    if (!Number.isFinite(port) || port <= 0 || port > 65535 || !password) return null;
    return { host: '127.0.0.1', port, password };
}

function sanitizePlayerForCommand(name) {
    const raw = String(name || '').trim();
    // Minecraft Java 玩家名：1~16 位字母数字下划线；禁止命令注入字符
    if (!/^[A-Za-z0-9_]{1,16}$/.test(raw)) throw new Error('非法玩家名');
    return raw;
}

/**
 * 通过 RCON 读取在线玩家背包/装备 NBT。
 * @returns {Promise<{inventory:any[], equipment:object, selectedSlot:number|null}>}
 */
async function readOnlineInventoryNbt(instanceDir, playerName, options = {}) {
    const safeName = sanitizePlayerForCommand(playerName);
    const creds = resolveRconConfig(instanceDir);
    if (!creds) {
        const err = new Error('实例未启用 RCON，无法实时读取在线背包');
        err.code = 'RCON_UNAVAILABLE';
        throw err;
    }
    const client = createRconClient({
        host: creds.host,
        port: creds.port,
        password: creds.password,
        autoReconnect: false,
        connectTimeoutMs: Math.max(500, Number(options.connectTimeoutMs) || 1500),
        commandTimeoutMs: Math.max(1500, Number(options.commandTimeoutMs) || 12000),
        // 原版 RCON 长响应按 4096 字符切包；单包不足 4096 时直接视为完整
        chunkThreshold: 4096,
        chunkIdleMs: 180
    });
    try {
        await client.connect();
        const run = async (command) => {
            const out = await client.execute(command, { timeoutMs: Math.max(2000, Number(options.commandTimeoutMs) || 12000) });
            const str = String(out == null ? '' : out);
            if (str.length > MAX_RESPONSE_CHARS) throw new Error(`RCON 响应过大 (${str.length} chars)`);
            return str;
        };
        const [invOut, equipOut, slotOut, posOut, healthOut, foodOut, dimOut] = await Promise.all([
            run(`data get entity ${safeName} Inventory`),
            run(`data get entity ${safeName} equipment`),
            run(`data get entity ${safeName} SelectedItemSlot`).catch(() => ''),
            run(`data get entity ${safeName} Pos`).catch(() => ''),
            run(`data get entity ${safeName} Health`).catch(() => ''),
            run(`data get entity ${safeName} foodLevel`).catch(() => ''),
            run(`data get entity ${safeName} Dimension`).catch(() => '')
        ]);
        const inv = parseDataGetOutput(invOut);
        if (!inv.ok) throw new Error(`读取 Inventory 失败: ${inv.error}`);
        const eq = parseDataGetOutput(equipOut);
        if (!eq.ok) throw new Error(`读取 equipment 失败: ${eq.error}`);
        let selectedSlot = null;
        if (slotOut) {
            const slot = parseDataGetOutput(slotOut);
            if (slot.ok && Number.isFinite(Number(slot.value))) selectedSlot = Math.round(Number(slot.value));
        }
        let pos = null;
        if (posOut) {
            const p = parseDataGetOutput(posOut);
            if (p.ok) {
                const arr = unwrapValueArray(p.value);
                if (arr && arr.length >= 3) {
                    const nums = arr.slice(0, 3).map(v => Number(v));
                    if (nums.every(Number.isFinite)) pos = { x: nums[0], y: nums[1], z: nums[2] };
                }
            }
            if (!pos) {
                const clean = String(posOut).replace(/^.*?(?:data:|数据[:：])\s*/i, '');
                const nums = clean.match(/-?\d+(?:\.\d+)?(?:[dDfF](?![A-Za-z]))?/g);
                if (nums && nums.length >= 3) {
                    const vals = nums.slice(0, 3).map(x => Number(String(x).replace(/[dDfF]$/, '')));
                    if (vals.every(Number.isFinite)) pos = { x: vals[0], y: vals[1], z: vals[2] };
                }
            }
        }
        let health = null;
        if (healthOut) {
            const h = parseDataGetOutput(healthOut);
            if (h.ok && Number.isFinite(Number(h.value))) health = Math.max(0, Number(h.value));
        }
        let food = null;
        if (foodOut) {
            const f = parseDataGetOutput(foodOut);
            if (f.ok && Number.isFinite(Number(f.value))) food = Math.max(0, Math.round(Number(f.value)));
        }
        let dimension = null;
        if (dimOut) {
            const d = parseDataGetOutput(dimOut);
            if (d.ok) {
                if (typeof d.value === 'string') dimension = d.value;
                else if (d.value && typeof d.value === 'object' && typeof d.value.value === 'string') dimension = d.value.value;
            }
        }
        return {
            inventory: Array.isArray(inv.value) ? inv.value : [],
            equipment: (eq.value && typeof eq.value === 'object' && !Array.isArray(eq.value)) ? eq.value : {},
            selectedSlot,
            pos,
            health,
            food,
            dimension
        };
    } finally {
        try { client.close(); } catch (_) {}
    }
}

module.exports = {
    parseSnbt,
    parseDataGetOutput,
    isDataGetFailure,
    resolveRconConfig,
    readOnlineInventoryNbt
};
