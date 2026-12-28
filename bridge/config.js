'use strict';

/**
 * 兼容层配置注入管理：自动写入/恢复实例的 server.properties（RCON / MSMP）。
 *
 * 原则：
 * - 只绑定 127.0.0.1；
 * - 端口由面板分配空闲端口、密码/secret 随机生成；
 * - 记录原始值到 instances/<id>/.scroll-bridge.json，关闭开关/移除实例时恢复；
 * - 所有注入都不阻断实例启动（失败只记录错误由上层降级）。
 */

const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');

const STATE_FILE = '.scroll-bridge.json';
const PROPERTY_KEYS = {
    rcon: ['enable-rcon', 'rcon.port', 'rcon.password'],
    management: [
        'management-server-enabled',
        'management-server-host',
        'management-server-port',
        'management-server-secret',
        'management-server-tls-enabled',
        'management-server-tls-keystore',
        'management-server-tls-keystore-password',
        'management-server-allowed-origins'
    ]
};

function getPropertiesFile(instanceDir) {
    return path.join(instanceDir, 'server.properties');
}

function getStateFile(instanceDir) {
    return path.join(instanceDir, STATE_FILE);
}

function readState(instanceDir) {
    try {
        const raw = fs.readFileSync(getStateFile(instanceDir), 'utf8');
        const obj = JSON.parse(raw);
        return obj && typeof obj === 'object' ? obj : {};
    } catch (_) {
        return {};
    }
}

function writeState(instanceDir, state) {
    try {
        fs.writeFileSync(getStateFile(instanceDir), JSON.stringify(state, null, 2), 'utf8');
        return true;
    } catch (_) {
        return false;
    }
}

/**
 * 解析 server.properties 为原始行，并提供按 key 覆盖写入（保留注释与顺序）。
 */
function patchProperties(file, updates) {
    let content = '';
    try { content = fs.readFileSync(file, 'utf8'); } catch (_) { content = ''; }
    const eol = content.includes('\r\n') ? '\r\n' : '\n';
    const lines = content.split(/\r?\n/);
    const pending = new Map(Object.entries(updates || {}).map(([k, v]) => [String(k), v == null ? null : String(v)]));
    const seen = new Set();
    const out = [];
    for (const line of lines) {
        const m = line.match(/^(\s*)([^#!\s][^=]*?)\s*=(.*)$/);
        if (m && pending.has(m[2].trim())) {
            const key = m[2].trim();
            const val = pending.get(key);
            seen.add(key);
            if (val === null) continue; // 恢复为“原本不存在”时删除该行
            out.push(`${key}=${val}`);
        } else {
            out.push(line);
        }
    }
    for (const [key, val] of pending) {
        // 仅追加原本完全不存在的键；已出现的重复键已在上面全部覆盖
        if (val === null || seen.has(key)) continue;
        out.push(`${key}=${val}`);
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, out.join(eol), 'utf8');
    return true;
}

function readPropertiesMap(file) {
    const map = {};
    try {
        const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
        for (const line of lines) {
            const m = line.match(/^(\s*)([^#!\s][^=]*?)\s*=(.*)$/);
            if (m) map[m[2].trim()] = m[3];
        }
    } catch (_) {}
    return map;
}

function allocateFreePort(host = '127.0.0.1') {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.unref();
        server.on('error', reject);
        server.listen(0, host, () => {
            const port = server.address().port;
            server.close(() => resolve(port));
        });
    });
}

function randomSecret(length = 40) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const bytes = crypto.randomBytes(length);
    let out = '';
    for (let i = 0; i < length; i++) out += alphabet[bytes[i] % alphabet.length];
    return out;
}

function recordOriginals(state, group, currentValues) {
    state.originals = state.originals || {};
    state.originals[group] = state.originals[group] || {};
    for (const key of PROPERTY_KEYS[group]) {
        if (!Object.prototype.hasOwnProperty.call(state.originals[group], key)) {
            state.originals[group][key] = Object.prototype.hasOwnProperty.call(currentValues, key) ? currentValues[key] : null;
        }
    }
}

/** 注入 RCON 配置；返回连接信息 */
async function ensureRconConfig(instanceDir, options = {}) {
    const file = getPropertiesFile(instanceDir);
    const state = readState(instanceDir);
    state.rcon = state.rcon || {};
    if (!state.rcon.port) state.rcon.port = await allocateFreePort();
    if (!state.rcon.password) state.rcon.password = randomSecret(32);
    const current = readPropertiesMap(file);
    recordOriginals(state, 'rcon', current);
    const updates = {
        'enable-rcon': 'true',
        'rcon.port': String(state.rcon.port),
        'rcon.password': state.rcon.password
    };
    patchProperties(file, updates);
    writeState(instanceDir, state);
    return {
        host: '127.0.0.1',
        port: state.rcon.port,
        password: state.rcon.password,
        injected: options.injected !== false
    };
}

function restoreRconConfig(instanceDir) {
    const state = readState(instanceDir);
    if (!state.originals || !state.originals.rcon) {
        if (state.rcon) { delete state.rcon; writeState(instanceDir, state); }
        return false; // 从未注入过，不能动用户原有配置
    }
    const file = getPropertiesFile(instanceDir);
    const originals = state.originals.rcon || {};
    const updates = {};
    for (const key of PROPERTY_KEYS.rcon) {
        updates[key] = Object.prototype.hasOwnProperty.call(originals, key) ? originals[key] : null;
    }
    patchProperties(file, updates);
    delete state.originals.rcon;
    delete state.rcon;
    if (state.originals && !Object.keys(state.originals).length) delete state.originals;
    writeState(instanceDir, state);
    return true;
}

/**
 * 注入 MSMP（官方管理协议）配置。
 * secret 首次留空由服务端生成 40 字符值（随后通过 readManagementSecret 回读）。
 */
async function ensureManagementConfig(instanceDir, options = {}) {
    const file = getPropertiesFile(instanceDir);
    const state = readState(instanceDir);
    state.management = state.management || {};
    if (!state.management.port) state.management.port = await allocateFreePort();
    const current = readPropertiesMap(file);
    recordOriginals(state, 'management', current);
    const hasSecret = current['management-server-secret'] && String(current['management-server-secret']).trim().length > 0;
    const updates = {
        'management-server-enabled': 'true',
        'management-server-host': '127.0.0.1',
        'management-server-port': String(state.management.port),
        // 本地 loopback 场景显式关闭 TLS（25w37a 起默认开启，会导致本地 ws:// 连接失败）
        'management-server-tls-enabled': 'false'
    };
    if (!hasSecret) updates['management-server-secret'] = '';
    patchProperties(file, updates);
    writeState(instanceDir, state);
    if (options.host && options.host !== '127.0.0.1') {
        // 安全限制：只允许本机回环
        throw new Error('management-server-host 只允许 127.0.0.1');
    }
    return {
        host: '127.0.0.1',
        port: state.management.port,
        secret: readManagementSecret(instanceDir)
    };
}

function readManagementSecret(instanceDir) {
    const map = readPropertiesMap(getPropertiesFile(instanceDir));
    const secret = map['management-server-secret'];
    return secret && String(secret).trim() ? String(secret).trim() : '';
}

function restoreManagementConfig(instanceDir) {
    const state = readState(instanceDir);
    if (!state.originals || !state.originals.management) {
        if (state.management) { delete state.management; writeState(instanceDir, state); }
        return false;
    }
    const file = getPropertiesFile(instanceDir);
    const originals = state.originals.management || {};
    const updates = {};
    for (const key of PROPERTY_KEYS.management) {
        updates[key] = Object.prototype.hasOwnProperty.call(originals, key) ? originals[key] : null;
    }
    patchProperties(file, updates);
    delete state.originals.management;
    delete state.management;
    if (state.originals && !Object.keys(state.originals).length) delete state.originals;
    writeState(instanceDir, state);
    return true;
}

/** 关闭/清理实例桥配置（恢复 server.properties） */
function restoreAllBridgeConfig(instanceDir) {
    let changed = false;
    try { if (restoreRconConfig(instanceDir)) changed = true; } catch (_) {}
    try { if (restoreManagementConfig(instanceDir)) changed = true; } catch (_) {}
    return changed;
}

function hasInjectedBridgeConfig(instanceDir) {
    const state = readState(instanceDir);
    return !!(state.rcon || state.management);
}

module.exports = {
    STATE_FILE,
    getPropertiesFile,
    getStateFile,
    readState,
    writeState,
    patchProperties,
    readPropertiesMap,
    allocateFreePort,
    randomSecret,
    ensureRconConfig,
    restoreRconConfig,
    ensureManagementConfig,
    readManagementSecret,
    restoreManagementConfig,
    restoreAllBridgeConfig,
    hasInjectedBridgeConfig
};
