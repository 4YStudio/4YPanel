/**
 * server.js - v6.0 (Advanced Backups Support)
 */
const axios = require('axios');
const cluster = require('cluster');
const https = require('https');
const http = require('http');
const { URL } = require('url');
const express = require('express');
const { Server } = require('socket.io');
const { spawn } = require('child_process');
const path = require('path');
const session = require('express-session');
const bodyParser = require('body-parser');
const { authenticator } = require('otplib');
const fs = require('fs-extra');
const multer = require('multer');
const crypto = require('crypto');
const zlib = require('zlib');
const QRCode = require('qrcode');
const os = require('os');
const si = require('systeminformation');
const PropertiesReader = require('properties-reader');
const archiver = require('archiver');
const AdmZip = require('adm-zip');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('stream');
const PluginLoader = require('./plugin-loader');
const { FileSessionStore } = require('./session-store');
const { adaptCommand, normalizeMinecraftLogLine, getServerVersion, getRequiredJavaVersion, parseJavaFeatureVersion } = require('./mc-compat.js');
const sharp = require('sharp');
const { readOnlineInventoryNbt } = require('./player-inventory-live.js');
// 限制 sharp 底层 libvips C++ 原生缓存与并发线程数，避免占用 50MB+ 原生内存常驻
try {
    sharp.cache({ memory: 5, files: 5, items: 10 });
    sharp.concurrency(1);
} catch (_) {}

const pkgInfo = (() => {
    try { return require('./package.json'); } catch (e) { return { version: '3.1.1' }; }
})();
const APP_VERSION = pkgInfo.version || '3.1.1';
const STARTUP_TIME = Date.now();
const APP_CODENAME = 'Universal Multi-Architecture Support';
const MODRINTH_UA = `CloudSpeak/4YPanel/${APP_VERSION} (henvei@cloudspeak.com)`;

// ==================== NBT Reader for Player Data ====================
class NBTReader {
    constructor(buffer) {
        this.buffer = buffer;
        this.offset = 0;
    }
    readTag() {
        if (this.offset >= this.buffer.length) return { type: 0, name: '', value: null };
        const type = this.buffer[this.offset++];
        if (type === 0) return { type, name: '', value: null };
        const nameLen = this.buffer.readUInt16BE(this.offset);
        this.offset += 2;
        const name = this.buffer.toString('utf8', this.offset, this.offset + nameLen);
        this.offset += nameLen;
        return { type, name, value: this.readValue(type) };
    }
    readValue(type) {
        switch (type) {
            case 1: return this.buffer.readInt8(this.offset++);
            case 2: { const s = this.buffer.readInt16BE(this.offset); this.offset += 2; return s; }
            case 3: { const i = this.buffer.readInt32BE(this.offset); this.offset += 4; return i; }
            case 4: { const l = this.buffer.readBigInt64BE(this.offset); this.offset += 8; return l; }
            case 5: { const f = this.buffer.readFloatBE(this.offset); this.offset += 4; return f; }
            case 6: { const d = this.buffer.readDoubleBE(this.offset); this.offset += 8; return d; }
            case 7: { const baLen = this.buffer.readInt32BE(this.offset); this.offset += 4; const ba = this.buffer.subarray(this.offset, this.offset + baLen); this.offset += baLen; return ba; }
            case 8: { const strLen = this.buffer.readUInt16BE(this.offset); this.offset += 2; const str = this.buffer.toString('utf8', this.offset, this.offset + strLen); this.offset += strLen; return str; }
            case 9: { const elemType = this.buffer[this.offset++]; const listLen = this.buffer.readInt32BE(this.offset); this.offset += 4; const list = []; for (let k = 0; k < listLen; k++) list.push(this.readValue(elemType)); return { type: elemType, value: list }; }
            case 10: { const comp = {}; while (true) { const tag = this.readTag(); if (tag.type === 0) break; comp[tag.name] = tag.value; } return comp; }
            case 11: { const iaLen = this.buffer.readInt32BE(this.offset); this.offset += 4; const ia = []; for (let k = 0; k < iaLen; k++) { ia.push(this.buffer.readInt32BE(this.offset)); this.offset += 4; } return ia; }
            case 12: { const laLen = this.buffer.readInt32BE(this.offset); this.offset += 4; const la = []; for (let k = 0; k < laLen; k++) { la.push(this.buffer.readBigInt64BE(this.offset)); this.offset += 8; } return la; }
            default: return null;
        }
    }
}

function toNumberSafe(value, fallback = 0) {
    if (typeof value === 'bigint') return Number(value);
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '' && !isNaN(Number(value))) return Number(value);
    return fallback;
}

function extractComponentText(value) {
    if (value === null || value === undefined) return null;
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if ((trimmed.startsWith('{') || trimmed.startsWith('[') || trimmed.startsWith('"')) && trimmed.length > 1) {
            try {
                const parsed = JSON.parse(trimmed);
                return extractComponentText(parsed) ?? value;
            } catch (_) { }
        }
        return value;
    }
    if (Array.isArray(value)) {
        return value.map(v => extractComponentText(v)).filter(v => v !== null && v !== undefined).join('') || null;
    }
    if (typeof value === 'object') {
        let out = '';
        if (typeof value.text === 'string') out += value.text;
        else if (typeof value.translate === 'string') out += value.translate;
        else if (typeof value.contents === 'string') out += value.contents;
        if (typeof value[''] === 'string') out += value[''];
        if (Array.isArray(value.extra)) {
            out += value.extra.map(v => extractComponentText(v) || '').join('');
        }
        return out || null;
    }
    return String(value);
}

function decodeMaybeJsonValue(value) {
    if (typeof value !== 'string') return value;
    const t = value.trim();
    if (!t || (t[0] !== '{' && t[0] !== '[')) return value;
    try { return JSON.parse(t); } catch (_) { return value; }
}

// NBTReader 将 TAG_List 解析为 { type, value: [] } 包装；统一解包为普通数组
function unwrapNbtList(value) {
    const v = decodeMaybeJsonValue(value);
    if (v && typeof v === 'object' && !Array.isArray(v) && Array.isArray(v.value)) return v.value;
    return v;
}

function collectEnchantmentsInto(raw, out) {
    if (!raw || typeof raw !== 'object') return;
    const rawUnwrapped = unwrapNbtList(raw);
    const source = rawUnwrapped && rawUnwrapped.levels !== undefined ? unwrapNbtList(rawUnwrapped.levels)
        : (rawUnwrapped && rawUnwrapped.enchantments !== undefined ? unwrapNbtList(rawUnwrapped.enchantments) : rawUnwrapped);
    if (Array.isArray(source)) {
        for (const e of source) {
            if (!e || typeof e !== 'object') continue;
            const id = e.id || e.enchantment || e['minecraft:enchantment'] || '';
            const lvl = toNumberSafe(e.lvl !== undefined ? e.lvl : (e.level !== undefined ? e.level : 0), 0);
            if (id) out.push({ id: String(id), lvl });
        }
        return;
    }
    if (source && typeof source === 'object') {
        for (const [k, v] of Object.entries(source)) {
            if (typeof v === 'number' || typeof v === 'bigint') out.push({ id: String(k), lvl: toNumberSafe(v, 0) });
        }
    }
}

function parseLoreComponentList(raw) {
    const value = unwrapNbtList(raw);
    const out = [];
    if (Array.isArray(value)) {
        for (const item of value) {
            const text = extractComponentText(decodeMaybeJsonValue(item));
            if (text) out.push(String(text));
        }
        return out;
    }
    const one = extractComponentText(value);
    if (one) {
        for (const line of String(one).split(/\r?\n/)) if (line) out.push(line);
    }
    return out;
}

function parseAttributeModifierList(raw) {
    const value = unwrapNbtList(raw);
    const out = [];
    if (!value || typeof value !== 'object') return out;
    const mods = Array.isArray(value) ? value : unwrapNbtList(value.modifiers);
    const list = Array.isArray(mods) ? mods : [];
    for (const mod of list) {
        if (!mod || typeof mod !== 'object') continue;
        let type = mod.type || mod.attribute || mod.id || mod.name || '';
        if (typeof type === 'object' && type) type = type.id || type.attribute || '';
        if (!type) continue;
        const amount = toNumberSafe(mod.amount !== undefined ? mod.amount : mod.value, 0);
        out.push({
            type: String(type),
            amount,
            operation: mod.operation ? String(mod.operation) : 'add_value',
            slot: mod.slot ? String(mod.slot) : (mod.slots ? String(mod.slots) : '')
        });
    }
    return out;
}

function parsePotionContents(raw) {
    const value = unwrapNbtList(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const out = { potion: null, customEffects: [] };
    if (typeof value.potion === 'string' && value.potion) out.potion = value.potion;
    const ce = unwrapNbtList(value.custom_effects);
    const ef = unwrapNbtList(value.effects);
    const list = Array.isArray(ce) ? ce : (Array.isArray(ef) ? ef : []);
    for (const e of list) {
        if (!e || typeof e !== 'object') continue;
        let id = e.id || e.effect || e.type || (e.effect && typeof e.effect === 'object' ? e.effect.id : '');
        if (typeof id === 'object' && id) id = id.id || '';
        if (!id) continue;
        out.customEffects.push({
            id: String(id),
            amplifier: toNumberSafe(e.amplifier, 0),
            duration: toNumberSafe(e.duration, 0)
        });
    }
    if (!out.potion && !out.customEffects.length) return null;
    return out;
}

function parseFoodComponent(raw) {
    const value = unwrapNbtList(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const nutrition = value.nutrition !== undefined ? toNumberSafe(value.nutrition, 0) : null;
    const saturation = value.saturation !== undefined ? toNumberSafe(value.saturation, 0) : null;
    if (nutrition === null && saturation === null) return null;
    return { nutrition: nutrition === null ? 0 : nutrition, saturation: saturation === null ? 0 : saturation };
}

function parseNbtItemStack(raw, fallbackSlot = 0) {
    if (!raw || typeof raw !== 'object') return null;
    // 兼容旧的 {type, value} 包装结构以及普通 compound
    let tag = raw;
    if (tag.value && typeof tag.value === 'object' && !Array.isArray(tag.value) && (tag.type !== undefined || tag.name !== undefined)) {
        tag = tag.value;
    }
    if (!tag || typeof tag !== 'object') return null;

    const id = tag.id || tag.Id || (tag.Item && (tag.Item.id || tag.Item.Id)) || (tag.item && tag.item.id);
    if (!id || typeof id !== 'string') return null;
    if (id === 'minecraft:air' || id === 'air') return null;

    const rawSlot = tag.Slot !== undefined ? tag.Slot : (tag.slot !== undefined ? tag.slot : fallbackSlot);
    const slot = toNumberSafe(rawSlot, fallbackSlot);
    const count = toNumberSafe(tag.Count !== undefined ? tag.Count : (tag.count !== undefined ? tag.count : 1), 1);

    // 1.20.5+ 使用 components（26.x 采用）；旧版本使用 tag
    const components = (tag.components && typeof tag.components === 'object')
        ? tag.components
        : ((tag.Components && typeof tag.Components === 'object')
            ? tag.Components
            : ((tag.tag && typeof tag.tag === 'object') ? tag.tag : {}));

    const damage = toNumberSafe(
        tag.Damage !== undefined ? tag.Damage :
            (components['minecraft:damage'] !== undefined ? components['minecraft:damage'] :
                (components.damage !== undefined ? components.damage : 0)),
        0
    );

    let displayName = null;
    if (components.display && components.display.Name !== undefined) {
        displayName = extractComponentText(components.display.Name);
    }
    const customName = components['minecraft:custom_name'] !== undefined ? components['minecraft:custom_name'] : components.custom_name;
    if (customName !== undefined) {
        displayName = extractComponentText(customName) || displayName;
    }
    if (!displayName) {
        const itemName = components['minecraft:item_name'] !== undefined ? components['minecraft:item_name'] : components.item_name;
        if (itemName !== undefined) displayName = extractComponentText(itemName);
    }

    const enchantments = [];
    collectEnchantmentsInto(components.Enchantments, enchantments);
    collectEnchantmentsInto(components['minecraft:enchantments'], enchantments);
    collectEnchantmentsInto(components.enchantments, enchantments);
    collectEnchantmentsInto(components['minecraft:stored_enchantments'], enchantments);
    collectEnchantmentsInto(components.stored_enchantments, enchantments);
    // 按附魔 id 去重（保留最高等级），避免 stored_enchantments 与 enchantments 同时出现
    const enchMap = new Map();
    for (const e of enchantments) {
        if (!e || !e.id) continue;
        const prev = enchMap.get(e.id);
        if (!prev || Number(e.lvl) > Number(prev.lvl)) enchMap.set(e.id, e);
    }
    const normalizedEnchantments = Array.from(enchMap.values());

    const loreRaw = components['minecraft:lore'] !== undefined ? components['minecraft:lore'] : components.Lore;
    const lore = parseLoreComponentList(loreRaw);
    const unbreakable = components['minecraft:unbreakable'] !== undefined || components.Unbreakable !== undefined;
    const maxDamageRaw = components['minecraft:max_damage'] !== undefined ? components['minecraft:max_damage'] : components.max_damage;
    const maxDamage = maxDamageRaw !== undefined ? toNumberSafe(maxDamageRaw, 0) : null;
    const attributes = parseAttributeModifierList(
        components['minecraft:attribute_modifiers'] !== undefined
            ? components['minecraft:attribute_modifiers']
            : components.attribute_modifiers
    );
    const potion = parsePotionContents(
        components['minecraft:potion_contents'] !== undefined
            ? components['minecraft:potion_contents']
            : components.potion_contents
    );
    const food = parseFoodComponent(
        components['minecraft:food'] !== undefined ? components['minecraft:food'] : components.food
    );
    const rarityRaw = components['minecraft:rarity'] !== undefined ? components['minecraft:rarity'] : components.rarity;
    const dyedRaw = components['minecraft:dyed_color'] !== undefined ? components['minecraft:dyed_color'] : components.dyed_color;
    let dyedColor = null;
    if (dyedRaw !== undefined && dyedRaw !== null) {
        const dv = decodeMaybeJsonValue(dyedRaw);
        const rgb = (typeof dv === 'object' && dv) ? (dv.rgb !== undefined ? dv.rgb : dv.color) : dv;
        if (Number.isFinite(Number(rgb))) dyedColor = Number(rgb);
    }

    return {
        id, count, slot, damage, displayName,
        enchantments: normalizedEnchantments,
        lore,
        unbreakable,
        maxDamage,
        attributes,
        potion,
        food,
        rarity: rarityRaw !== undefined ? String(rarityRaw) : null,
        dyedColor
    };
}

function extractInventoryItems(nbt) {
    try {
        if (!nbt || typeof nbt !== 'object') return null;
        // 1. 背包列表：兼容旧版 Inventory(Count/tag) 与 26.x Inventory(count/components)
        const inventory = nbt.Inventory;
        let items = [];
        if (Array.isArray(inventory)) items = inventory;
        else if (inventory && Array.isArray(inventory.value)) items = inventory.value;

        const result = [];
        const seenSlots = new Set();
        for (let i = 0; i < items.length; i++) {
            const item = parseNbtItemStack(items[i], i);
            if (!item) continue;
            // 同槽位只保留一条（部分版本装备同时出现在 Inventory 与 equipment）
            if (seenSlots.has(item.slot)) continue;
            seenSlots.add(item.slot);
            result.push(item);
        }

        // 2. 26.x 装备栏：根标签 equipment: { head/chest/legs/feet/offhand/... }
        // 对应面板历史约定的槽位：100 靴子、101 护腿、102 胸甲、103 头盔、-106 副手
        const equipment = nbt.equipment || nbt.Equipment;
        if (equipment && typeof equipment === 'object' && !Array.isArray(equipment)) {
            const equipmentSlotMap = {
                feet: 100, boots: 100,
                legs: 101, leggings: 101,
                chest: 102, chestplate: 102,
                head: 103, helmet: 103,
                offhand: -106,
                body: 105
            };
            for (const [key, value] of Object.entries(equipment)) {
                const slot = equipmentSlotMap[key] !== undefined ? equipmentSlotMap[key] : equipmentSlotMap[key.toLowerCase()];
                if (slot === undefined || seenSlots.has(slot)) continue;
                const item = parseNbtItemStack(value, slot);
                if (!item) continue;
                item.slot = slot;
                seenSlots.add(slot);
                result.push(item);
            }
        }

        result.sort((a, b) => a.slot - b.slot);
        return result;
    } catch (e) {
        console.error('[PlayerInventory] Parse error:', e.message, e.stack);
        return null;
    }
}

function nbtNumberValue(value) {
    const v = (value && typeof value === 'object' && value.value !== undefined) ? value.value : value;
    if (typeof v === 'bigint') return Number(v);
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    return null;
}

function extractPlayerSnapshot(nbt) {
    const out = { health: null, food: null, pos: null, dimension: null };
    if (!nbt || typeof nbt !== 'object') return out;
    const health = nbtNumberValue(nbt.Health);
    if (health !== null) out.health = Math.max(0, Math.round(health * 10) / 10);
    const food = nbtNumberValue(nbt.foodLevel);
    if (food !== null) out.food = Math.max(0, Math.min(20, Math.round(food)));
    try {
        const posRaw = unwrapNbtList(nbt.Pos);
        if (Array.isArray(posRaw) && posRaw.length >= 3) {
            const vals = posRaw.slice(0, 3).map(nbtNumberValue);
            if (vals.every(v => v !== null)) out.pos = { x: vals[0], y: vals[1], z: vals[2] };
        }
    } catch (_) {}
    try {
        const dim = nbt.Dimension;
        if (typeof dim === 'string') out.dimension = dim;
        else if (dim && typeof dim === 'object' && typeof dim.value === 'string') out.dimension = dim.value;
    } catch (_) {}
    return out;
}

function parsePlayerInventory(buffer) {
    try {
        const nbt = new NBTReader(buffer).readTag().value;
        if (!nbt || typeof nbt !== 'object') {
            console.log('[PlayerInventory] NBT root is null');
            return null;
        }
        return extractInventoryItems(nbt);
    } catch (e) {
        console.error('[PlayerInventory] Parse error:', e.message, e.stack);
        return null;
    }
}

// --- 配置区域 ---
// detect if running in compressed environment (pkg or caxa)
let BASE_DIR = process.cwd();
const isNode = path.basename(process.execPath).toLowerCase().startsWith('node');

// In modern caxa, process.execPath points to the EXTRACTED node binary inside /tmp/caxa/.
// argv also only contains extracted paths. The original wrapper path is lost.
// Strategy:
//   1. Detect caxa by checking if execPath contains '/caxa/applications/'
//   2. Prefer the wrapper path inherited from cluster master (env) or the parent process
//      executable (Linux /proc/<ppid>/exe) so renamed executables still work;
//   3. Otherwise extract the build-time executable name from the extraction path pattern
//      /tmp/caxa/applications/<executable-name>/<hash>/<version>/node
//      and resolve it against process.cwd() / argv dirs.
let APP_EXECUTABLE = null;

const _isDaemon = process.argv.includes('--daemon');
if (_isDaemon || !isNode) {
    console.log(`DEBUG PATHS:`);
    console.log(`  execPath: ${process.execPath}`);
    console.log(`  argv: ${JSON.stringify(process.argv)}`);
    console.log(`  cwd: ${process.cwd()}`);
}

// --- Method 1: Detect caxa environment from extraction path ---
const caxaMatch = process.execPath.match(/[\/\\]caxa[\/\\]applications[\/\\]([^\/\\]+)[\/\\]/);
if (caxaMatch) {
    const exeName = caxaMatch[1]; // build-time archive name, e.g. "4YPanel-265-linux-x64"
    console.log(`  Detected caxa environment (build name: ${exeName})`);

    // 1) Inherited from cluster master (workers inherit process.env)
    const inheritedExe = process.env._4YPANEL_EXECUTABLE;
    if (inheritedExe) {
        try {
            if (fs.existsSync(inheritedExe) && fs.statSync(inheritedExe).isFile()) {
                APP_EXECUTABLE = path.resolve(inheritedExe);
                console.log(`  Using inherited caxa wrapper path: ${APP_EXECUTABLE}`);
            }
        } catch (_) { }
    }

    // 2) Parent process executable (Linux /proc). Works even when the wrapper was renamed.
    //    Skip when parent is a node process (e.g. cluster worker whose parent is the master).
    if (!APP_EXECUTABLE && process.platform === 'linux' && process.ppid && process.ppid > 1) {
        try {
            let parentExe = fs.readlinkSync(`/proc/${process.ppid}/exe`);
            parentExe = parentExe.replace(/ \(deleted\)$/, '');
            const parentBase = path.basename(parentExe).toLowerCase();
            const parentIsNode = parentBase === 'node' || parentBase === 'nodejs' || parentBase.startsWith('node');
            const parentInCaxaTemp = /[\/\\]caxa[\/\\]/.test(parentExe);
            if (!parentIsNode && !parentInCaxaTemp && fs.existsSync(parentExe) && fs.statSync(parentExe).isFile()) {
                APP_EXECUTABLE = parentExe;
                console.log(`  Found caxa wrapper via parent process: ${APP_EXECUTABLE}`);
            }
        } catch (_) { }
    }

    // 3) Fallback: look for the build-time filename in cwd / argv dirs
    if (!APP_EXECUTABLE) {
        const candidateDirs = [
            process.cwd(),
            ...(process.argv[0] ? [path.dirname(path.resolve(process.argv[0]))] : []),
            ...(process.argv[1] ? [path.dirname(path.resolve(process.argv[1]))] : [])
        ];
        const uniqueDirs = [...new Set(candidateDirs)];
        for (const dir of uniqueDirs) {
            const candidate = path.join(dir, exeName);
            if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
                APP_EXECUTABLE = candidate;
                if (_isDaemon || !isNode) console.log(`  Found caxa wrapper: ${APP_EXECUTABLE}`);
                break;
            }
        }
    }

    // 4) If still not found, try scanning argv for any non-js, non-node file
    if (!APP_EXECUTABLE) {
        for (const arg of process.argv) {
            if (!arg) continue;
            const base = path.basename(arg).toLowerCase();
            const isJs = base.endsWith('.js') || base.endsWith('.cjs') || base.endsWith('.mjs');
            const isNodeBin = base.startsWith('node');
            if (!isNodeBin && !isJs) {
                try {
                    const fullPath = path.resolve(arg);
                    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
                        APP_EXECUTABLE = fullPath;
                        console.log(`  Found caxa wrapper via argv: ${fullPath}`);
                        break;
                    }
                } catch (e) { }
            }
        }
    }
}

// --- Method 2: Non-caxa standalone (e.g. pkg) ---
if (!APP_EXECUTABLE && !isNode) {
    APP_EXECUTABLE = process.execPath;
}

// --- Method 3: Scan argv as fallback ---
if (!APP_EXECUTABLE) {
    for (const arg of process.argv) {
        if (!arg) continue;
        const base = path.basename(arg).toLowerCase();
        const isJs = base.endsWith('.js') || base.endsWith('.cjs') || base.endsWith('.mjs');
        const isNodeBin = base.startsWith('node');
        if (!isNodeBin && !isJs) {
            try {
                const fullPath = path.resolve(arg);
                if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
                    APP_EXECUTABLE = fullPath;
                    console.log(`  Detected Standalone Executable via argv: ${fullPath}`);
                    break;
                }
            } catch (e) { }
        }
    }
}

// --- Method 4: Read from persisted path (fallback for post-restart scenarios) ---
if (!APP_EXECUTABLE) {
    try {
        // Try to find DATA_DIR by checking both cwd/data and possible parent paths
        const possibleDataDirs = [
            path.join(process.cwd(), 'data'),
            path.join(BASE_DIR, 'data')
        ];
        for (const dir of possibleDataDirs) {
            const savedPathFile = path.join(dir, 'executable_path.txt');
            if (fs.existsSync(savedPathFile)) {
                const savedPath = fs.readFileSync(savedPathFile, 'utf8').trim();
                if (savedPath && fs.existsSync(savedPath) && fs.statSync(savedPath).isFile()) {
                    APP_EXECUTABLE = savedPath;
                    console.log(`  Recovered APP_EXECUTABLE from saved path: ${APP_EXECUTABLE}`);
                    break;
                }
            }
        }
    } catch (e) { }
}

if (APP_EXECUTABLE) {
    BASE_DIR = path.dirname(APP_EXECUTABLE);
    // Share with cluster workers (forked after this point)
    try { process.env._4YPANEL_EXECUTABLE = APP_EXECUTABLE; } catch (_) { }
    // Persist for post-restart recovery
    try {
        const dataDir = path.join(BASE_DIR, 'data');
        fs.ensureDirSync(dataDir);
        fs.writeFileSync(path.join(dataDir, 'executable_path.txt'), APP_EXECUTABLE);
    } catch (e) { }
}

const DATA_DIR = path.join(BASE_DIR, 'data');
const INSTANCES_DIR = path.join(BASE_DIR, 'instances');
const GLOBAL_BACKUP_DIR = path.join(BASE_DIR, 'backups', 'global');
const INSTANCES_FILE = path.join(DATA_DIR, 'instances.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const LOG_FILE = path.join(DATA_DIR, 'panel.log');
const PLUGINS_DIR = path.join(BASE_DIR, 'plugins');

// 保证后台模式与异常退出时致命错误能落盘追踪
const logFatalError = (type, err) => {
    try {
        fs.ensureDirSync(DATA_DIR);
        const msg = `[${new Date().toISOString()}] [FATAL:${type}] ${err?.stack || err?.message || err}\n`;
        fs.appendFileSync(LOG_FILE, msg);
    } catch (_) { }
};
process.on('uncaughtException', (err) => {
    console.error('[FATAL uncaughtException]', err);
    logFatalError('uncaughtException', err);
    process.exit(1);
});
process.on('unhandledRejection', (reason) => {
    console.error('[Unhandled Rejection]', reason);
    logFatalError('unhandledRejection', reason);
});

const loadUsers = () => {
    try {
        if (fs.existsSync(USERS_FILE)) return fs.readJsonSync(USERS_FILE);
    } catch (e) { }
    return [];
};

const saveUsers = (users) => {
    fs.writeJsonSync(USERS_FILE, users, { spaces: 2 });
};

// --- 多实例迁移与初始化 ---
fs.ensureDirSync(DATA_DIR);
fs.ensureDirSync(INSTANCES_DIR);
fs.ensureDirSync(GLOBAL_BACKUP_DIR);
fs.ensureDirSync(path.join(DATA_DIR, 'tmp_uploads'));

const loadInstances = () => {
    try {
        if (fs.existsSync(INSTANCES_FILE)) return fs.readJsonSync(INSTANCES_FILE);
    } catch (e) { }
    return { instances: [], activeInstanceId: null };
};

const saveInstances = (data) => {
    fs.writeJsonSync(INSTANCES_FILE, data, { spaces: 2 });
};

// 默认配置
const DEFAULT_CONFIG = {
    username: '',
    passwordHash: '',
    passwordSalt: '',
    secret: '',
    isSetup: false,
    host: '0.0.0.0',
    port: 3000,
    defaultLang: 'zh',
    theme: 'auto',
    consoleInfoPosition: 'top',
    loaderType: 'fabric',
    jarName: 'fabric-server-launch.jar',
    javaArgs: ['-Xms1G', '-Xmx4G'],
    sessionTimeout: 7,
    maxLogHistory: 1000,
    monitorInterval: 2000,
    javaPath: 'java',
    githubProxy: '',
    sessionSecret: '',
    remoteDebugEnabled: false,
    remoteDebugToken: ''
};


// 密码哈希辅助函数
function hashPassword(password, salt) {
    if (!salt) salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.pbkdf2Sync(password, salt, 1000, 64, 'sha512').toString('hex');
    return { hash, salt };
}

// 登录防爆破与锁定逻辑
const failedAttempts = new Map(); // ip -> { count, lockUntil }

function checkBruteForce(ip) {
    const record = failedAttempts.get(ip);
    if (record && record.lockUntil && Date.now() < record.lockUntil) {
        return {
            locked: true,
            remaining: Math.ceil((record.lockUntil - Date.now()) / 1000)
        };
    }
    return { locked: false };
}

function recordFailedAttempt(ip) {
    let record = failedAttempts.get(ip);
    if (!record) {
        record = { count: 0, lockUntil: 0 };
    }
    record.count++;
    if (record.count >= 5) {
        record.lockUntil = Date.now() + 10 * 60 * 1000; // 锁定10分钟
    }
    failedAttempts.set(ip, record);
}

function resetFailedAttempts(ip) {
    failedAttempts.delete(ip);
}

// ==================== 滑动拼图验证码 (Slide Captcha) ====================
const captchaAnswers = new Map(); // captchaId -> { targetX, createdAt }
const verifiedCaptchaTokens = new Map(); // token -> { createdAt }

// 定期清理过期验证码与令牌 (5分钟验证码过期，2分钟令牌过期)
setInterval(() => {
    const now = Date.now();
    for (const [id, val] of captchaAnswers.entries()) {
        if (now - val.createdAt > 5 * 60 * 1000) captchaAnswers.delete(id);
    }
    for (const [tk, val] of verifiedCaptchaTokens.entries()) {
        if (now - val.createdAt > 2 * 60 * 1000) verifiedCaptchaTokens.delete(tk);
    }
}, 60 * 1000);

async function generateSlideCaptcha() {
    let originBgBuffer = null;

    // 1. 尝试从网络地址拉取高清壁纸
    try {
        const response = await axios.get('https://t.alcy.cc/pc', {
            responseType: 'arraybuffer',
            timeout: 3500,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
            }
        });
        if (response.data && response.data.length > 0) {
            originBgBuffer = Buffer.from(response.data);
        }
    } catch (apiErr) {
        // 网络超时或无外网连接时静默转入本地兜底
    }

    // 2. 本地图片降级 (优先检查 public/img/captcha_bg，次选 data/captcha_bg)
    if (!originBgBuffer) {
        const candidateDirs = [
            path.join(__dirname, 'public', 'img', 'captcha_bg'),
            path.join(__dirname, 'data', 'captcha_bg')
        ];
        for (const dir of candidateDirs) {
            if (fs.existsSync(dir)) {
                const files = fs.readdirSync(dir).filter(f => /\.(png|jpe?g|webp)$/i.test(f));
                if (files.length > 0) {
                    const chosen = files[Math.floor(Math.random() * files.length)];
                    try {
                        originBgBuffer = fs.readFileSync(path.join(dir, chosen));
                        break;
                    } catch (e) {}
                }
            }
        }
    }

    // 3. 极速 SVG 渐变背景保底（避免任何极端情况下无图）
    if (!originBgBuffer) {
        const fallbackSvg = `
            <svg width="380" height="240" xmlns="http://www.w3.org/2000/svg">
                <defs>
                    <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stop-color="#1e293b"/>
                        <stop offset="50%" stop-color="#334155"/>
                        <stop offset="100%" stop-color="#0f172a"/>
                    </linearGradient>
                </defs>
                <rect width="380" height="240" fill="url(#g)"/>
                <circle cx="80" cy="80" r="50" fill="#3b82f6" opacity="0.3"/>
                <circle cx="290" cy="150" r="60" fill="#8b5cf6" opacity="0.25"/>
                <rect x="150" y="100" width="80" height="80" rx="12" fill="#10b981" opacity="0.2"/>
            </svg>
        `;
        originBgBuffer = Buffer.from(fallbackSvg);
    }

    const bgWidth = 380;
    const bgHeight = 240;
    const pieceSize = 56;

    const maxTargetX = bgWidth - pieceSize - 12;
    const minTargetX = 80;
    const maxTargetY = bgHeight - pieceSize - 20;
    const minTargetY = 20;

    const targetX = Math.floor(Math.random() * (maxTargetX - minTargetX + 1)) + minTargetX;
    const targetY = Math.floor(Math.random() * (maxTargetY - minTargetY + 1)) + minTargetY;

    // 拼图凸凹遮罩 (56x56)
    const maskSvg = `
        <svg width="${pieceSize}" height="${pieceSize}" viewBox="0 0 45 45" xmlns="http://www.w3.org/2000/svg">
          <path d="M 10 10 
                   H 25 
                   C 25 5, 33 5, 33 10 
                   H 40 
                   V 25 
                   C 45 25, 45 33, 40 33 
                   V 40 
                   H 25 
                   C 25 35, 17 35, 17 40 
                   H 10 
                   V 25 
                   C 15 25, 15 17, 10 17 
                   Z" 
                fill="white" />
        </svg>
    `;

    // 真实缺口阴影 (深色阴影+白色描边边缘)
    const shadowSvg = `
        <svg width="${pieceSize}" height="${pieceSize}" viewBox="0 0 45 45" xmlns="http://www.w3.org/2000/svg">
          <path d="M 10 10 
                   H 25 
                   C 25 5, 33 5, 33 10 
                   H 40 
                   V 25 
                   C 45 25, 45 33, 40 33 
                   V 40 
                   H 25 
                   C 25 35, 17 35, 17 40 
                   H 10 
                   V 25 
                   C 15 25, 15 17, 10 17 
                   Z" 
                fill="black" 
                fill-opacity="0.65"
                stroke="rgba(255,255,255,0.7)"
                stroke-width="1.5" />
        </svg>
    `;

    // 干扰缺口阴影 (浅色阴影，迷惑机器人视觉边缘检测)
    const decoyShadowSvg = `
        <svg width="${pieceSize}" height="${pieceSize}" viewBox="0 0 45 45" xmlns="http://www.w3.org/2000/svg">
          <path d="M 10 10 
                   H 25 
                   C 25 5, 33 5, 33 10 
                   H 40 
                   V 25 
                   C 45 25, 45 33, 40 33 
                   V 40 
                   H 25 
                   C 25 35, 17 35, 17 40 
                   H 10 
                   V 25 
                   C 15 25, 15 17, 10 17 
                   Z" 
                fill="black" 
                fill-opacity="0.45"
                stroke="rgba(255,255,255,0.4)"
                stroke-width="1.2" />
        </svg>
    `;

    // 干扰缺口生成
    const minDecoySpacing = pieceSize + 16;
    const maxDecoyX = bgWidth - pieceSize - 16;
    const notchXs = [targetX];
    let attempts = 0;
    while (notchXs.length < 2 && attempts < 100) {
        attempts++;
        const px = Math.floor(Math.random() * (maxDecoyX - 60 + 1)) + 60;
        if (notchXs.every(p => Math.abs(p - px) >= minDecoySpacing)) {
            notchXs.push(px);
        }
    }

    // 1. 生成滑块小图
    const slideBuffer = await sharp(originBgBuffer)
        .resize(bgWidth, bgHeight)
        .extract({ left: targetX, top: targetY, width: pieceSize, height: pieceSize })
        .composite([{ input: Buffer.from(maskSvg), blend: 'dest-in' }])
        .png()
        .toBuffer();

    // 2. 生成背景图 (真实缺口 + 干扰缺口)
    const bgComposites = [{ input: Buffer.from(shadowSvg), left: targetX, top: targetY }];
    notchXs.slice(1).forEach(px => {
        bgComposites.push({ input: Buffer.from(decoyShadowSvg), left: px, top: targetY });
    });
    const bgBuffer = await sharp(originBgBuffer)
        .resize(bgWidth, bgHeight)
        .composite(bgComposites)
        .png()
        .toBuffer();

    const captchaId = 'captcha_' + Date.now() + '_' + crypto.randomBytes(6).toString('hex');
    captchaAnswers.set(captchaId, { targetX, createdAt: Date.now() });

    return {
        captchaId,
        y: targetY,
        bgWidth,
        bgHeight,
        pieceSize,
        bgImage: `data:image/png;base64,${bgBuffer.toString('base64')}`,
        slideImage: `data:image/png;base64,${slideBuffer.toString('base64')}`
    };
}

function verifySlideCaptcha(captchaId, dragX, track) {
    if (!captchaId || dragX === undefined) {
        return { success: false, error: '参数不完整' };
    }

    const item = captchaAnswers.get(captchaId);
    if (!item) {
        return { success: false, error: '验证码已失效，请刷新重试' };
    }
    // 立即销毁，确保一次性验证防重放
    captchaAnswers.delete(captchaId);

    if (Date.now() - item.createdAt > 5 * 60 * 1000) {
        return { success: false, error: '验证码已超时，请刷新' };
    }

    const targetX = item.targetX;
    const parsedDragX = parseFloat(dragX);
    const offsetDiff = Math.abs(parsedDragX - targetX);

    // 位置偏差容差：最大允许 6 像素误差
    if (offsetDiff > 6) {
        return { success: false, error: '拼图未对齐，请重新滑动' };
    }

    // 人机轨迹行为审计
    if (!track || !Array.isArray(track) || track.length < 4) {
        return { success: false, error: '检测到异常操作行为' };
    }

    let minY = Infinity;
    let maxY = -Infinity;
    let isConstantSpeed = true;
    let prevSpeed = null;

    for (let i = 0; i < track.length; i++) {
        const pt = track[i];
        if (!Array.isArray(pt) || pt.length < 3) continue;
        const [x, y, time] = pt;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;

        if (i > 0) {
            const prevPt = track[i - 1];
            const dist = Math.sqrt(Math.pow(x - prevPt[0], 2) + Math.pow(y - prevPt[1], 2));
            const timeDiff = time - prevPt[2];
            if (timeDiff > 0) {
                const speed = dist / timeDiff;
                if (prevSpeed !== null && Math.abs(speed - prevSpeed) > 0.001) {
                    isConstantSpeed = false;
                }
                prevSpeed = speed;
            }
        }
    }

    // 耗时审计
    const startTime = track[0][2] || 0;
    const endTime = track[track.length - 1][2] || 0;
    const duration = endTime - startTime;
    if (duration < 120 || duration > 15000) {
        return { success: false, error: '滑动超时或过快，请重试' };
    }

    // 恒速检测（超过8个轨迹点且速度完全一致）
    if (isConstantSpeed && track.length > 8) {
        return { success: false, error: '检测到非人类操作行为' };
    }

    // 颁发临时凭证，有效期2分钟
    const token = 'token_' + crypto.randomUUID().replace(/-/g, '');
    verifiedCaptchaTokens.set(token, { createdAt: Date.now() });
    return { success: true, token };
}

let appConfig = fs.existsSync(CONFIG_FILE) ? { ...DEFAULT_CONFIG, ...fs.readJsonSync(CONFIG_FILE) } : { ...DEFAULT_CONFIG };
if (!appConfig.host) {
    appConfig.host = '0.0.0.0';
}

// 生成 sessionSecret 和 cliSecret
if (!appConfig.sessionSecret) {
    appConfig.sessionSecret = authenticator.generateSecret() + '_' + Date.now();
}
if (!appConfig.cliSecret) {
    appConfig.cliSecret = crypto.randomBytes(32).toString('hex');
}
if (!appConfig.remoteDebugToken) {
    appConfig.remoteDebugToken = crypto.randomBytes(28).toString('hex');
}

// 立即保存配置文件
const fileConfig = fs.existsSync(CONFIG_FILE) ? fs.readJsonSync(CONFIG_FILE) : null;
if (!fileConfig || !appConfig.cliSecret || !fileConfig.host || !fileConfig.remoteDebugToken || fileConfig.remoteDebugEnabled === undefined) {
    fs.ensureDirSync(DATA_DIR);
    fs.writeJsonSync(CONFIG_FILE, appConfig, { spaces: 2, mode: 0o600 });
}
try { if (fs.existsSync(CONFIG_FILE)) fs.chmodSync(CONFIG_FILE, 0o600); } catch (_) {}

function isPathInside(target, base) {
    if (!target || !base) return false;
    const resolvedTarget = path.resolve(target);
    const resolvedBase = path.resolve(base);
    return resolvedTarget === resolvedBase || resolvedTarget.startsWith(resolvedBase + path.sep);
}

function nativeHttpGet(urlStr, options = {}) {
    const maxRedirects = options.maxRedirects !== undefined ? options.maxRedirects : 10;
    return new Promise((resolve, reject) => {
        const parsed = new URL(urlStr);
        const mod = parsed.protocol === 'https:' ? https : http;
        const reqOptions = {
            hostname: parsed.hostname,
            port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
            path: parsed.pathname + parsed.search,
            method: options.method || 'GET',
            headers: options.headers || {},
            timeout: options.connectTimeout || 15000,
        };
        const req = mod.request(reqOptions, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                const redirectUrl = new URL(res.headers.location, urlStr).href;
                if (maxRedirects > 0) {
                    nativeHttpGet(redirectUrl, { ...options, maxRedirects: maxRedirects - 1 })
                        .then(resolve).catch(reject);
                } else {
                    reject(new Error(`Too many redirects, last status: ${res.statusCode}`));
                }
                return;
            }
            if (res.statusCode >= 400) {
                res.resume();
                reject(new Error(`HTTP ${res.statusCode} from ${urlStr}`));
                return;
            }
            resolve(res);
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(); reject(new Error(`连接超时: ${urlStr}`)); });
        if (options.signal) {
            options.signal.addEventListener('abort', () => { req.destroy(); reject(new Error('Aborted')); });
        }
        req.end();
    });
}

// GitHub 代理加速
function applyGithubProxy(url) {
    if (!url || typeof url !== 'string') return url;
    if (!appConfig.githubProxy) return url;
    let proxy = appConfig.githubProxy.trim();
    if (!proxy) return url;
    if (!proxy.endsWith('/')) proxy += '/';

    // 防重复叠加检查
    if (url.startsWith(proxy)) return url;

    // 匹配 GitHub 相关域名与 Release 存储桶
    const isGithubHost = url.includes('github.com') ||
                         url.includes('githubusercontent.com') ||
                         url.includes('github-cloud.s3.amazonaws.com') ||
                         url.includes('github-production-release-asset');
    if (isGithubHost) {
        return proxy + url;
    }
    return url;
}

// ==================== 国内镜像加速 / 下载校验辅助 ====================
const BMCLAPI_DOWNLOAD_BASE = 'https://bmclapi2.bangbang93.com';
const ALIYUN_MAVEN_BASE = 'https://maven.aliyun.com/repository/public';

// 参考 Axolotl 的镜像路由策略，将官方资源地址映射到 BMCLAPI / 清华等国内可达镜像
function getMinecraftMirrorUrl(originalUrl) {
    if (!originalUrl || typeof originalUrl !== 'string') return null;
    try {
        const u = new URL(originalUrl);
        const host = u.hostname.toLowerCase();
        const pathAndQuery = u.pathname + u.search;
        switch (host) {
            case 'piston-meta.mojang.com':
            case 'launchermeta.mojang.com':
            case 'launcher.mojang.com':
            case 'piston-data.mojang.com':
                return `${BMCLAPI_DOWNLOAD_BASE}${pathAndQuery}`;
            case 'resources.download.minecraft.net':
                return `${BMCLAPI_DOWNLOAD_BASE}/assets${pathAndQuery}`;
            case 'libraries.minecraft.net':
                return `${BMCLAPI_DOWNLOAD_BASE}/maven${pathAndQuery}`;
            case 'maven.fabricmc.net':
                return `${BMCLAPI_DOWNLOAD_BASE}/maven${pathAndQuery}`;
            case 'meta.fabricmc.net':
                return `${BMCLAPI_DOWNLOAD_BASE}/fabric-meta${pathAndQuery}`;
            case 'maven.minecraftforge.net':
                return `${BMCLAPI_DOWNLOAD_BASE}/maven${pathAndQuery}`;
            case 'files.minecraftforge.net':
                return u.pathname.startsWith('/maven/') ? `${BMCLAPI_DOWNLOAD_BASE}${pathAndQuery}` : null;
            case 'maven.neoforged.net':
                if (u.pathname.startsWith('/releases/')) {
                    return `${BMCLAPI_DOWNLOAD_BASE}/maven/${u.pathname.slice('/releases/'.length)}${u.search}`;
                }
                return null;
            case 'repo.maven.apache.org':
            case 'repo1.maven.org':
                if (u.pathname.startsWith('/maven2/')) {
                    return `${ALIYUN_MAVEN_BASE}/${u.pathname.slice('/maven2/'.length)}${u.search}`;
                }
                return null;
            default:
                return null;
        }
    } catch (_) {
        return null;
    }
}

function getDownloadCandidateUrls(url, extraUrls = []) {
    const list = [];
    const add = (item) => {
        if (typeof item === 'string' && item && !list.includes(item)) list.push(item);
    };
    add(url);
    add(getMinecraftMirrorUrl(url));
    for (const u of extraUrls || []) add(u);
    return list;
}

function sha1File(filePath) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha1');
        const stream = fs.createReadStream(filePath);
        stream.on('data', chunk => hash.update(chunk));
        stream.on('error', reject);
        stream.on('end', () => resolve(hash.digest('hex')));
    });
}

async function isDownloadedFileValid(filePath, sha1 = null, size = null) {
    try {
        if (!fs.existsSync(filePath)) return false;
        const stat = await fs.promises.stat(filePath);
        if (!stat.isFile() || stat.size === 0) return false;
        if (typeof size === 'number' && size > 0 && stat.size !== size) return false;
        if (sha1) {
            const actual = await sha1File(filePath);
            return actual.toLowerCase() === String(sha1).toLowerCase();
        }
        return true;
    } catch (_) {
        return false;
    }
}

function mavenCoordinateToPath(coordinate) {
    if (typeof coordinate !== 'string') return null;
    const parts = coordinate.trim().split(':');
    if (parts.length < 3 || parts.length > 4) return null;
    let extension = 'jar';
    const lastIndex = parts.length - 1;
    const atIndex = parts[lastIndex].indexOf('@');
    if (atIndex >= 0) {
        extension = parts[lastIndex].slice(atIndex + 1) || 'jar';
        parts[lastIndex] = parts[lastIndex].slice(0, atIndex);
    }
    const [group, artifact, version, classifier] = parts;
    if (!group || !artifact || !version) return null;
    if ([group, artifact, version, classifier].some(v => v && (v.includes('/') || v.includes('\\') || v.includes('..')))) {
        return null;
    }
    const fileName = `${artifact}-${version}${classifier ? '-' + classifier : ''}.${extension}`;
    return `${group.split('.').join('/')}/${artifact}/${version}/${fileName}`;
}

function readJarMainClass(jarPath) {
    try {
        const zip = new AdmZip(jarPath);
        const entry = zip.getEntry('META-INF/MANIFEST.MF');
        if (!entry) return null;
        const text = zip.readAsText(entry).replace(/\r?\n\s+/g, '');
        const match = text.match(/^Main-Class:\s*(.+)$/mi);
        return match ? match[1].trim() : null;
    } catch (_) {
        return null;
    }
}

function foldManifestHeader(name, value) {
    const raw = `${name}: ${value}`;
    const bytes = Buffer.from(raw, 'utf8');
    const lines = [];
    let offset = 0;
    let first = true;
    while (offset < bytes.length) {
        const maxChunk = first ? 70 : 69;
        let end = Math.min(bytes.length, offset + maxChunk);
        while (end > offset && end < bytes.length && (bytes[end] & 0xC0) === 0x80) end--;
        const chunk = bytes.slice(offset, end).toString('utf8');
        lines.push((first ? '' : ' ') + chunk);
        offset = end;
        first = false;
    }
    return lines.join('\r\n');
}

function writeFabricLaunchJar(launchJarPath, loaderMainClass, launchMainClass, classPathEntries) {
    if (!loaderMainClass || /[\r\n]/.test(loaderMainClass)) throw new Error('无效的 Fabric 启动类名');
    if (!launchMainClass || /[\r\n]/.test(launchMainClass)) throw new Error('无效的 Fabric 服务端主类名');
    const classPath = classPathEntries.map(p => encodeURI(p).replace(/ /g, '%20')).join(' ');
    const manifest = [
        foldManifestHeader('Manifest-Version', '1.0'),
        foldManifestHeader('Main-Class', loaderMainClass),
        foldManifestHeader('Class-Path', classPath)
    ].join('\r\n') + '\r\n\r\n';
    fs.ensureDirSync(path.dirname(launchJarPath));
    const zip = new AdmZip();
    zip.addFile('META-INF/MANIFEST.MF', Buffer.from(manifest, 'utf8'));
    zip.addFile('fabric-server-launch.properties', Buffer.from(`launch.mainClass=${launchMainClass}\n`, 'utf8'));
    zip.writeZip(launchJarPath);
}

// 迁移逻辑: mc_server -> instances/default
const MC_DIR_LEGACY = path.join(BASE_DIR, 'mc_server');
if (fs.existsSync(MC_DIR_LEGACY) && fs.statSync(MC_DIR_LEGACY).isDirectory()) {
    const defaultInstanceDir = path.join(INSTANCES_DIR, 'default');
    if (!fs.existsSync(defaultInstanceDir)) {
        console.log('检测到旧版服务器目录，正在迁移至实例 "default"...');
        try {
            fs.moveSync(MC_DIR_LEGACY, defaultInstanceDir);
            let instData = loadInstances();
            if (!instData.instances.find(i => i.id === 'default')) {
                instData.instances.push({
                    id: 'default',
                    name: '默认服务器',
                    dir: 'instances/default',
                    loaderType: 'fabric',
                    jarName: appConfig.jarName,
                    javaArgs: appConfig.javaArgs,
                    javaPath: appConfig.javaPath,
                    createdAt: new Date().toISOString()
                });
                instData.activeInstanceId = 'default';
                saveInstances(instData);
            }
            console.log('✅ 迁移完成。');
        } catch (e) {
            console.error('❌ 迁移失败:', e.message);
        }
    }
}

// 确保至少有一个实例
let instanceConfig = loadInstances();
if (instanceConfig.instances.length === 0) {
    const defaultDir = path.join(INSTANCES_DIR, 'default');
    fs.ensureDirSync(defaultDir);
    instanceConfig.instances.push({
        id: 'default',
        name: '默认服务器',
        dir: 'instances/default',
        jarName: appConfig.jarName,
        javaArgs: appConfig.javaArgs,
        javaPath: appConfig.javaPath,
        createdAt: new Date().toISOString()
    });
    instanceConfig.activeInstanceId = 'default';
    saveInstances(instanceConfig);
}
// -----------------------
// PID 文件
const PID_FILE = path.join(DATA_DIR, 'panel.pid');

// Helper: 从 argv 中过滤出用户传入的命令（排除 node / .js / caxa 路径）
const getUserArgs = () => {
    return process.argv.filter(arg => {
        if (!arg) return false;
        const b = path.basename(arg).toLowerCase();
        if (b.startsWith('node')) return false;
        if (b.endsWith('.js') || b.endsWith('.cjs') || b.endsWith('.mjs')) return false;
        // Skip the executable itself
        if (APP_EXECUTABLE && path.resolve(arg) === APP_EXECUTABLE) return false;
        // Skip caxa temp paths
        if (arg.includes('/caxa/') || arg.includes('\\caxa\\')) return false;
        return true;
    });
};

// Helper: 从命令行参数中解析 --key 或 --key=value
const getCliOption = (name) => {
    for (let i = 0; i < process.argv.length; i++) {
        const arg = process.argv[i];
        if (arg === `--${name}` && i + 1 < process.argv.length) {
            return process.argv[i + 1];
        }
        if (arg.startsWith(`--${name}=`)) {
            return arg.slice(name.length + 3);
        }
    }
    return null;
};

// Helper: 获取本机活跃局域网 IPv4 地址
const getNetworkAddresses = () => {
    const interfaces = os.networkInterfaces();
    const addresses = [];
    try {
        for (const name of Object.keys(interfaces)) {
            for (const net of interfaces[name]) {
                if (net.family === 'IPv4' && !net.internal) {
                    addresses.push(net.address);
                }
            }
        }
    } catch (e) { }
    return addresses;
};

// Helper: 打印包含详细访问地址与修改指引的启动横幅
const printStartupBanner = ({ host, port, pid = null, isDaemon = false }) => {
    const lanIps = getNetworkAddresses();
    const appName = APP_EXECUTABLE ? path.basename(APP_EXECUTABLE) : '4ypanel';

    console.log('');
    if (isDaemon && pid) {
        console.log(`  ✅ 面板已在后台启动 (PID: ${pid})`);
    } else {
        console.log(`  ☘️  4YPanel v${APP_VERSION}`);
    }
    console.log('');
    console.log(`  ➜  本地访问:  http://localhost:${port}`);
    if (host === '127.0.0.1') {
        console.log(`  ➜  监听接口:  127.0.0.1:${port}`);
        console.log('');
        console.log('  ⚠️  [安全提示] 当前仅监听 127.0.0.1 本地回环地址，外部设备无法直接访问。');
        console.log('     如需允许局域网或远程访问，请将 host 修改为 0.0.0.0');
    } else {
        if (lanIps.length > 0) {
            for (const ip of lanIps) {
                console.log(`  ➜  网络访问:  http://${ip}:${port}`);
            }
        }
        console.log(`  ➜  监听接口:  ${host || '0.0.0.0'}:${port}`);
    }
    console.log('');
    console.log('  ⚙️  [配置指引] 如需修改监听地址或端口：');
    console.log(`  • 配置文件:   ${CONFIG_FILE} (修改 "host" 与 "port" 字段)`);
    console.log('  • Web 界面:   登录面板 -> [面板设置] -> [网络与服务配置]');
    console.log(`  • 快捷命令:   ./${appName} host <IP> [端口]  (例如: ./${appName} host 0.0.0.0 3000)`);
    if (APP_EXECUTABLE) {
        console.log(`  • 停止服务:   ./${appName} stop`);
    }
    console.log('');
};

// Helper: 检查 PID 是否存活
const isPidAlive = (pid) => {
    try { process.kill(pid, 0); return true; } catch (e) { return false; }
};

// Helper: 读取 PID
const readPid = () => {
    try {
        if (fs.existsSync(PID_FILE)) {
            const pid = parseInt(fs.readFileSync(PID_FILE, 'utf8').trim(), 10);
            if (pid && !isNaN(pid)) return pid;
        }
    } catch (e) { }
    return null;
};

// Helper: 写入 PID
const writePid = () => {
    fs.ensureDirSync(DATA_DIR);
    fs.writeFileSync(PID_FILE, String(process.pid));
};

// Helper: 清理 PID
const cleanPid = () => {
    try { if (fs.existsSync(PID_FILE)) fs.removeSync(PID_FILE); } catch (e) { }
};

// --- CLI 命令解析 ---
const userArgs = getUserArgs();
const command = (userArgs[0] || '').toLowerCase();

// 不需要启动面板的命令：host / port / reset / stop / restart / help
if (command === 'host' || command === 'port') {
    const arg1 = userArgs[1];
    const arg2 = userArgs[2];

    if (!arg1) {
        console.log('用法:');
        console.log('  ./4ypanel host <IP地址> [端口]    (例如: ./4ypanel host 0.0.0.0 3000)');
        console.log('  ./4ypanel host <端口>             (例如: ./4ypanel host 8080)');
        console.log('  ./4ypanel port <端口>             (例如: ./4ypanel port 8080)');
        process.exit(1);
    }

    fs.ensureDirSync(DATA_DIR);
    let config = fs.existsSync(CONFIG_FILE) ? fs.readJsonSync(CONFIG_FILE) : {};
    let updatedHost = null;
    let updatedPort = null;

    const isPortNumber = (val) => {
        const p = parseInt(val, 10);
        return !isNaN(p) && String(p) === String(val).trim() && p >= 1 && p <= 65535;
    };

    if (command === 'port') {
        if (!isPortNumber(arg1)) {
            console.log('❌ 错误: 端口号必须为 1 - 65535 之间的整数');
            process.exit(1);
        }
        updatedPort = parseInt(arg1, 10);
    } else {
        // command === 'host'
        if (isPortNumber(arg1) && !arg2) {
            updatedPort = parseInt(arg1, 10);
        } else {
            updatedHost = arg1.trim();
            if (arg2) {
                if (!isPortNumber(arg2)) {
                    console.log('❌ 错误: 第二个参数指定端口号必须为 1 - 65535 之间的整数');
                    process.exit(1);
                }
                updatedPort = parseInt(arg2, 10);
            }
        }
    }

    if (updatedHost) config.host = updatedHost;
    if (updatedPort) config.port = updatedPort;

    fs.writeJsonSync(CONFIG_FILE, config, { spaces: 2 });

    console.log('✅ 面板网络配置已更新:');
    if (updatedHost) console.log(`   监听地址 (Host): ${config.host}`);
    if (updatedPort) console.log(`   监听端口 (Port): ${config.port}`);
    console.log(`   配置文件路径:    ${CONFIG_FILE}`);
    console.log('提示：如果面板正在运行，请执行 restart 使其生效。');
    process.exit(0);
}

if (command === 'reset-password' || command === 'set-password' || command === 'passwd') {
    fs.ensureDirSync(DATA_DIR);
    let config = fs.existsSync(CONFIG_FILE) ? fs.readJsonSync(CONFIG_FILE) : {};
    let users = loadUsers();

    const adminUser = config.username || 'admin';
    const arg1 = userArgs[1];
    const arg2 = userArgs[2];

    const generateRandomPassword = (length = 12) => {
        const charset = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz#@$%&*';
        let pwd = '';
        const bytes = crypto.randomBytes(length);
        for (let i = 0; i < length; i++) {
            pwd += charset[bytes[i] % charset.length];
        }
        return pwd;
    };

    let targetUsername = adminUser;
    let newPassword = null;
    let isSubAccount = false;
    let targetUserObj = null;

    if (!arg1 && !arg2) {
        // 无参数：重置管理员，生成随机强密码
        targetUsername = adminUser;
        newPassword = generateRandomPassword();
    } else if (arg1 && !arg2) {
        // 单个参数：
        const matchedSub = users.find(u => (u.username || '').toLowerCase() === arg1.toLowerCase());
        if (matchedSub) {
            targetUsername = matchedSub.username;
            isSubAccount = true;
            targetUserObj = matchedSub;
            newPassword = generateRandomPassword();
        } else if (arg1.toLowerCase() === adminUser.toLowerCase()) {
            targetUsername = adminUser;
            newPassword = generateRandomPassword();
        } else {
            // 当作管理员的新密码
            targetUsername = adminUser;
            newPassword = arg1;
        }
    } else {
        // 两个参数：arg1 为用户名，arg2 为新密码
        const target = arg1;
        newPassword = arg2;

        if (target.toLowerCase() === adminUser.toLowerCase()) {
            targetUsername = adminUser;
            isSubAccount = false;
        } else {
            const matchedSub = users.find(u => (u.username || '').toLowerCase() === target.toLowerCase());
            if (matchedSub) {
                targetUsername = matchedSub.username;
                isSubAccount = true;
                targetUserObj = matchedSub;
            } else {
                console.log(`❌ 错误: 未找到用户 "${target}"。`);
                console.log(`   主管理员: ${adminUser}`);
                if (users.length > 0) {
                    console.log(`   现有子账号: ${users.map(u => u.username).join(', ')}`);
                }
                process.exit(1);
            }
        }
    }

    if (!newPassword || newPassword.length < 6) {
        console.log('❌ 错误: 密码长度必须大于等于 6 位。');
        process.exit(1);
    }

    const { hash, salt } = hashPassword(newPassword);

    if (isSubAccount && targetUserObj) {
        targetUserObj.passwordHash = hash;
        targetUserObj.passwordSalt = salt;
        saveUsers(users);
    } else {
        config.username = targetUsername;
        config.passwordHash = hash;
        config.passwordSalt = salt;
        config.isSetup = true;
        fs.writeJsonSync(CONFIG_FILE, config, { spaces: 2 });
    }

    console.log('==================================================');
    console.log('  ✅ 密码已成功重置！');
    console.log('--------------------------------------------------');
    console.log(`  账号身份:   ${isSubAccount ? '子账号 (Sub-account)' : '主管理员 (Admin)'}`);
    console.log(`  用户名:     ${targetUsername}`);
    console.log(`  新密码:     ${newPassword}`);
    console.log(`  配置文件:   ${isSubAccount ? USERS_FILE : CONFIG_FILE}`);
    console.log('==================================================');
    console.log('提示：若面板正在运行，新密码立即生效。请妥善保存新密码！');
    process.exit(0);
}

if (command === 'reset' || command === 'reset-2fa') {
    fs.ensureDirSync(DATA_DIR);
    let config = fs.existsSync(CONFIG_FILE) ? fs.readJsonSync(CONFIG_FILE) : {};
    const newSecret = authenticator.generateSecret();
    config.secret = newSecret;
    fs.writeJsonSync(CONFIG_FILE, config, { spaces: 2 });
    const adminUser = config.username || 'Admin';
    const otpauth = authenticator.keyuri(adminUser, '4YPanel', newSecret);
    console.log('==================================================');
    console.log('  ✅ 2FA (两步验证) 密钥已成功重置！');
    console.log('--------------------------------------------------');
    console.log(`  管理员账号:  ${adminUser}`);
    console.log(`  新 2FA 密钥: ${newSecret}`);
    console.log(`  OTPAuth URI: ${otpauth}`);
    console.log('==================================================');
    console.log('请使用 Google Authenticator 或其他 TOTP 应用扫描以上信息。');
    process.exit(0);
}

if (command === 'disable-2fa' || command === 'clear-2fa' || command === 'off-2fa') {
    fs.ensureDirSync(DATA_DIR);
    let config = fs.existsSync(CONFIG_FILE) ? fs.readJsonSync(CONFIG_FILE) : {};
    config.secret = '';
    fs.writeJsonSync(CONFIG_FILE, config, { spaces: 2 });
    console.log('==================================================');
    console.log('  ✅ 2FA (两步验证) 已彻底禁用/关闭！');
    console.log('--------------------------------------------------');
    console.log('提示：当前登录将不再需要 TOTP 验证码。如需重新启用，可在面板中重新绑定，或在终端执行 reset-2fa。');
    console.log('==================================================');
    process.exit(0);
}


if (command === 'stop') {
    const force = userArgs.includes('--force') || userArgs.includes('-f');
    const pid = readPid();
    if (!pid) {
        console.log('面板未在运行（未找到 PID 文件）。');
        process.exit(0);
    }
    if (!isPidAlive(pid)) {
        console.log(`PID ${pid} 已不存在，清理残留文件...`);
        cleanPid();
        process.exit(0);
    }
    if (force) {
        console.log(`正在强制停止面板 (PID: ${pid})...`);
        try { process.kill(pid, 'SIGKILL'); } catch (e) { }
        cleanPid();
        process.exit(0);
    }
    console.log(`正在停止面板 (PID: ${pid})...`);
    console.log(`提示：如果面板因存在运行中的实例而拒绝关闭，请先关闭实例，或使用 --force 强制关闭`);
    try {
        process.kill(pid, 'SIGTERM');
        let waited = 0;
        const check = () => {
            if (!isPidAlive(pid)) {
                cleanPid();
                console.log('✅ 面板已停止。');
                process.exit(0);
            }
            waited += 500;
            if (waited > 10000) {
                console.log('⚠️ 面板可能因存在运行中的实例而拒绝关闭。');
                console.log('   请先在面板中关闭所有运行中的实例，或使用 --force 强制关闭（可能导致数据丢失）');
                process.exit(1);
            }
            setTimeout(check, 500);
        };
        setTimeout(check, 500);
    } catch (e) {
        console.error('停止失败:', e.message);
        cleanPid();
        process.exit(1);
    }
    return;
} else if (command === 'restart') {
    const force = userArgs.includes('--force') || userArgs.includes('-f');
    const pid = readPid();
    if (pid && isPidAlive(pid)) {
        if (force) {
            console.log(`正在强制停止面板 (PID: ${pid})...`);
            try { process.kill(pid, 'SIGKILL'); } catch (e) { }
            cleanPid();
            console.log('旧进程已停止，正在启动...');
            doStart();
        } else {
            console.log(`正在停止面板 (PID: ${pid})...`);
            console.log(`提示：如果面板因存在运行中的实例而拒绝关闭，请先关闭实例，或使用 --force 强制关闭`);
            try { process.kill(pid, 'SIGTERM'); } catch (e) { }
            let waited = 0;
            const check = () => {
                if (!isPidAlive(pid)) {
                    cleanPid();
                    console.log('旧进程已停止，正在启动...');
                    doStart();
                } else {
                    waited += 500;
                    if (waited > 10000) {
                        console.log('⚠️ 面板可能因存在运行中的实例而拒绝关闭。');
                        console.log('   请先在面板中关闭所有运行中的实例，或使用 --force 强制重启（可能导致数据丢失）');
                        process.exit(1);
                    }
                    setTimeout(check, 500);
                }
            };
            setTimeout(check, 500);
        }
        return;
    } else {
        console.log('面板未在运行，直接启动...');
        doStart();
    }
} else if (command === 'help' || command === '--help' || command === '-h') {
    const name = APP_EXECUTABLE ? path.basename(APP_EXECUTABLE) : '4ypanel';
    console.log(`4YPanel v${APP_VERSION}`);
    console.log('');
    console.log('用法:');
    console.log(`  ./${name} [命令] [选项]`);
    console.log('');
    console.log('服务运维命令:');
    console.log('  start                                  启动面板（后台运行，默认）');
    console.log('  stop                                   停止面板');
    console.log('  restart                                重启面板');
    console.log('  host <地址> [端口]                      修改面板监听地址及端口 (例如: host 0.0.0.0 3000)');
    console.log('  port <端口>                             修改面板端口 (例如: port 3000)');
    console.log('');
    console.log('账号与安全管理命令:');
    console.log('  reset-password [用户名] [新密码]        重置管理员或子账号密码（留空密码自动生成随机高强度密码）');
    console.log('                                         - 自动生成密码: reset-password');
    console.log('                                         - 重置管理员:   reset-password <新密码>');
    console.log('                                         - 重置指定用户: reset-password <用户名> <新密码>');
    console.log('  reset-2fa (或 reset)                   重置并生成新的 2FA (两步验证) 密钥与二维码 URI');
    console.log('  disable-2fa                            彻底关闭/禁用 2FA 双重认证（应急恢复）');
    console.log('  help                                   显示帮助信息');
    console.log('');
    console.log('选项:');
    console.log('  --host <地址>                          指定监听地址 (优先级高于配置文件)');
    console.log('  --port <端口>                          指定监听端口 (优先级高于配置文件)');
    console.log('  --force, -f                            强制停止/重启（跳过运行中实例检查，可能导致数据丢失）');
    console.log('  --no-cluster                           以单进程轻量模式运行（适合低配 VPS，省去 Master 守护进程物理内存）');
    process.exit(0);
} else {
    // start 命令（默认行为）
    doStart();
}

function doStart() {
    if (_isDaemon) return;
    if (!APP_EXECUTABLE) {
        // 开发环境，直接前台运行
        console.log('开发环境，前台启动面板...');
        return; // 继续执行后续 cluster 逻辑
    }
    const existingPid = readPid();
    if (existingPid && isPidAlive(existingPid)) {
        console.log(`面板已在运行 (PID: ${existingPid})。如需重启请使用 restart 命令。`);
        process.exit(0);
    }
    if (existingPid) cleanPid(); // stale PID file
    // 以 daemon 模式后台启动
    let logFd = 'ignore';
    try {
        fs.ensureDirSync(DATA_DIR);
        logFd = fs.openSync(LOG_FILE, 'a');
    } catch (_) { }
    const spawnArgs = ['--daemon'];
    if (userArgs.includes('--no-cluster') || userArgs.includes('--single-process') || process.env.NO_CLUSTER === 'true') {
        spawnArgs.push('--no-cluster');
    }
    const child = spawn(APP_EXECUTABLE, spawnArgs, {
        detached: true,
        stdio: ['ignore', logFd, logFd],
        cwd: path.dirname(APP_EXECUTABLE)
    });
    child.on('error', (err) => {
        console.error('启动失败:', err.message);
        process.exit(1);
    });
    child.unref();
    const cfg = fs.existsSync(CONFIG_FILE) ? fs.readJsonSync(CONFIG_FILE) : {};
    const host = getCliOption('host') || process.env.HOST || process.env.PANEL_HOST || cfg.host || '0.0.0.0';
    const port = parseInt(getCliOption('port') || process.env.PORT || cfg.port || 3000, 10);
    printStartupBanner({ host, port, pid: child.pid, isDaemon: true });
    process.exit(0);
}



// 如果是 start 命令或无参数，决定是否后台启动
if (command === 'start' || command === '') {
    if (command === 'start' || (APP_EXECUTABLE && !userArgs.includes('--daemon'))) {
        // 非 daemon 模式 → 后台启动
        doStart();
        // doStart() 会 process.exit(0) 除非是开发环境
    }
    // --daemon 或开发环境 → 继续执行 cluster 逻辑
}

// --- 以下为面板实际运行逻辑 ---
const isSingleProcess = process.env.NO_CLUSTER === 'true' ||
                        process.env.PANEL_SINGLE_PROCESS === 'true' ||
                        userArgs.includes('--no-cluster') ||
                        userArgs.includes('--single-process');

if (!isSingleProcess && cluster.isPrimary) {
    writePid();
    console.log(`Master ${process.pid} is running`);

    let restartingMaster = false;

    const forkWorker = () => {
        const worker = cluster.fork();
        worker.on('exit', (code, signal) => {
            if (restartingMaster) return;
            if (code === 100) {
                console.log('Worker requested restart. Restarting...');
                forkWorker();
            } else {
                console.log(`Worker stopped with code ${code || signal}`);
                cleanPid();
                process.exit(code || 0);
            }
        });

        worker.on('message', (msg) => {
            if (msg.type === 'restart_master') {
                restartingMaster = true;
                const executableToRun = msg.newExecutable || APP_EXECUTABLE;
                console.log('Received restart_master signal. Restarting entire panel...');
                if (executableToRun) {
                    const { spawn } = require('child_process');
                    const spawnCwd = path.dirname(executableToRun);
                    const args = process.argv.slice(1).some(arg => arg === 'start') ? ['start'] : ['--daemon'];
                    console.log(`[Restart] Spawning new process: ${executableToRun} with args: ${JSON.stringify(args)}`);
                    console.log(`[Restart] CWD: ${spawnCwd}`);
                    cleanPid();
                    const child = spawn(executableToRun, args, {
                        detached: true,
                        stdio: 'ignore',
                        cwd: spawnCwd
                    });
                    if (child.pid) {
                        console.log(`[Restart] New process spawned with PID: ${child.pid}. Exiting current master...`);
                    }
                    child.on('error', (err) => {
                        console.error('[Restart] Failed to spawn new process:', err);
                    });
                    child.unref();
                    setTimeout(() => process.exit(0), 1000);
                } else {
                    console.log('[Restart] No executable path found, exiting...');
                    process.exit(0);
                }
            } else if (msg.type === 'shutdown_allowed') {
                forceShutdown();
            } else if (msg.type === 'shutdown_blocked') {
                console.log(`\n⚠️  拒绝关闭：存在正在运行的实例（${msg.names}），请先手动关闭所有运行中的实例后再关闭面板`);
                console.log(`   提示：再次按 Ctrl+C 可强制关闭（不推荐，可能导致数据丢失）`);
                shutdownRequested = false;
            }
        });
    };

    forkWorker();

    const cleanup = () => {
        for (const id in cluster.workers) {
            cluster.workers[id].send({ type: 'check_running_before_shutdown' });
        }
    };

    let shutdownRequested = false;
    process.on('SIGINT', () => {
        if (shutdownRequested) {
            for (const id in cluster.workers) cluster.workers[id].kill();
            cleanPid();
            process.exit();
            return;
        }
        shutdownRequested = true;
        cleanup();
    });
    process.on('SIGTERM', () => {
        if (shutdownRequested) {
            for (const id in cluster.workers) cluster.workers[id].kill();
            cleanPid();
            process.exit();
            return;
        }
        shutdownRequested = true;
        cleanup();
    });

    const forceShutdown = () => {
        for (const id in cluster.workers) {
            cluster.workers[id].kill();
        }
        cleanPid();
        process.exit();
    };

} else {
    // Worker Process Logic 或 Single-Process Logic
    // 上传临时目录使用面板数据目录（避免 /tmp 空间不足、跨文件系统 move 缓慢或权限问题）
    const UPLOAD_TEMP_DIR = path.join(DATA_DIR, 'tmp_uploads');
    fs.ensureDirSync(UPLOAD_TEMP_DIR);
    const upload = multer({ dest: UPLOAD_TEMP_DIR });

    if (isSingleProcess) {
        writePid();
        console.log(`Panel is running in single-process mode (PID: ${process.pid})`);

        let shutdownRequested = false;
        const handleShutdown = () => {
            const runningInstances = (instanceConfig?.instances || []).filter(inst => {
                const state = typeof getOrCreateInstanceState === 'function' ? getOrCreateInstanceState(inst.id) : null;
                return state && state.process !== null;
            });
            if (runningInstances.length > 0 && !shutdownRequested) {
                const names = runningInstances.map(i => i.name).join('、');
                console.log(`\n⚠️  拒绝关闭：存在正在运行的实例（${names}），请先手动关闭所有运行中的实例后再关闭面板`);
                console.log(`   提示：再次按 Ctrl+C 可强制关闭（不推荐，可能导致数据丢失）`);
                shutdownRequested = true;
                return;
            }
            cleanPid();
            process.exit(0);
        };
        process.on('SIGINT', handleShutdown);
        process.on('SIGTERM', handleShutdown);
    } else {
        process.on('message', (msg) => {
            if (msg.type === 'check_running_before_shutdown') {
                const runningInstances = instanceConfig.instances.filter(inst => {
                    const state = getOrCreateInstanceState(inst.id);
                    return state.process !== null;
                });
                if (runningInstances.length > 0) {
                    const names = runningInstances.map(i => i.name).join('、');
                    console.log(`\n⚠️  拒绝关闭：存在正在运行的实例（${names}），请先手动关闭所有运行中的实例后再关闭面板`);
                    console.log(`   提示：再次按 Ctrl+C 可强制关闭（不推荐，可能导致数据丢失）`);
                    process.send({ type: 'shutdown_blocked', names });
                } else {
                    process.send({ type: 'shutdown_allowed' });
                }
            }
        });
    }

    console.log(`Initializing Data Directories...`);
    console.log(`  INSTANCES_DIR: ${INSTANCES_DIR}`);
    console.log(`  DATA_DIR: ${DATA_DIR}`);
    fs.ensureDirSync(INSTANCES_DIR);
    fs.ensureDirSync(DATA_DIR);

    // (Moved to top level)
    const app = express();
    app.set('trust proxy', true);
    const server = http.createServer(app);
    // 大文件上传可能持续十几分钟甚至更久：关闭 Node 默认 5 分钟的整请求超时，
    // 仅保留 headersTimeout（60s）防止慢速请求头攻击，避免慢速上传到一半被强制断开（浏览器显示 ERR_CONNECTION_RESET）。
    server.requestTimeout = 0;
    server.timeout = 0;
    const io = new Server(server);



    const instancesState = new Map(); // Store runtime state for each instance

    const getOrCreateInstanceState = (instanceId) => {
        if (!instancesState.has(instanceId)) {
            const state = {
                process: null,
                onlinePlayers: new Set(),
                playerConnections: new Map(),
                lastKnownPings: new Map(),
                logHistory: [],
                detectedVersion: { mc: 'Unknown', loader: 'Unknown' },
                javaVersion: '',
                stopping: false,
                status: 'stopped'
            };
            const instDir = getInstanceDir(instanceId);
            const logPath = instDir ? path.join(instDir, 'panel.log') : null;
            if (logPath && fs.existsSync(logPath)) {
                try {
                    const data = fs.readFileSync(logPath, 'utf8');
                    const lines = data.slice(-50000).split('\n');
                    state.logHistory = lines.slice(-(appConfig.maxLogHistory || 1000));
                } catch (e) { }
            }
            instancesState.set(instanceId, state);
        }
        return instancesState.get(instanceId);
    };

    const getInstanceDir = (instanceId) => {
        const inst = instanceConfig.instances.find(i => i.id === instanceId);
        return inst ? path.join(BASE_DIR, inst.dir) : null;
    };

    const withInstance = (req, res, next) => {
        const instanceId = (req.query && req.query.instanceId) || (req.body && req.body.instanceId) || instanceConfig.activeInstanceId || 'default';
        const instDir = getInstanceDir(instanceId);
        if (!instDir) return res.status(404).json({ error: '实例不存在' });

        req.instanceId = instanceId;
        req.instDir = instDir;
        req.instState = getOrCreateInstanceState(instanceId);
        next();
    };

    // Initialize all existing instances state
    instanceConfig.instances.forEach(inst => getOrCreateInstanceState(inst.id));

    let MAX_LOG_HISTORY = appConfig.maxLogHistory || 1000;
    let globalJavaVersion = '';

    // Helper: Check if Port is In Use
    const isPortInUse = (port) => {
        return new Promise((resolve) => {
            const net = require('net');
            const tester = net.createServer()
                .once('error', (err) => {
                    if (err.code === 'EADDRINUSE') resolve(true);
                    else resolve(false);
                })
                .once('listening', () => {
                    tester.once('close', () => resolve(false)).close();
                })
                .listen(port);
        });
    };

    // Helper: Download File from URL
    const downloadFile = async (url, dest, instanceId) => {
        try {
            appendLog(instanceId, `[系统] 开始下载预设服务端核心: ${url} ...\n`);
            const writer = fs.createWriteStream(dest);
            const response = await axios({
                url,
                method: 'GET',
                responseType: 'stream',
                headers: { 'User-Agent': MODRINTH_UA }
            });
            
            let downloadedBytes = 0;
            const totalBytes = parseInt(response.headers['content-length'], 10) || 0;
            let lastReportedPercent = -10;
            
            response.data.on('data', (chunk) => {
                downloadedBytes += chunk.length;
                if (totalBytes > 0) {
                    const percent = Math.floor((downloadedBytes / totalBytes) * 100);
                    if (percent >= lastReportedPercent + 10) {
                        appendLog(instanceId, `[系统] 下载进度: ${percent}%\n`);
                        lastReportedPercent = percent - (percent % 10);
                    }
                }
            });
            
            response.data.pipe(writer);
            
            return new Promise((resolve, reject) => {
                writer.on('finish', () => {
                    appendLog(instanceId, `[系统] 服务端核心下载成功: ${path.basename(dest)} (大小: ${(downloadedBytes / 1024 / 1024).toFixed(2)} MB)\n`);
                    resolve();
                });
                writer.on('error', (err) => {
                    appendLog(instanceId, `[系统] 🔴 下载失败: ${err.message}\n`);
                    reject(err);
                });
            });
        } catch (e) {
            appendLog(instanceId, `[系统] 🔴 连接下载源失败: ${e.message}\n`);
            throw e;
        }
    };

    // Helper: 取得已安装 Java 的 entry（优先精确匹配，其次选择 >= 要求版本的最小兼容版本）
    const findBestJavaInstallation = (requiredVer) => {
        try {
            const data = readJavaInstalled();
            const installations = data.installations || [];
            const required = Number(requiredVer);
            if (!Number.isFinite(required)) return null;
            const candidates = [];
            for (const j of installations) {
                const feat = parseJavaFeatureVersion(j && (j.featureVersion !== undefined ? j.featureVersion : j.version));
                if (!Number.isFinite(feat)) continue;
                candidates.push({ entry: j, feature: feat });
            }
            const exact = candidates.find(c => c.feature === required);
            if (exact) return exact.entry;
            const newer = candidates.filter(c => c.feature > required).sort((a, b) => a.feature - b.feature);
            return newer.length ? newer[0].entry : null;
        } catch (e) {
            return null;
        }
    };

    // Helper: Select Best Installed Java Path matching version requirements
    const selectBestJava = (requiredVer) => {
        const match = findBestJavaInstallation(requiredVer);
        if (!match) return '';
        return match.path || (match.javaPath ? path.dirname(path.dirname(match.javaPath)) : '');
    };

    // Helper: Trigger registered Webhooks
    const triggerWebhook = async (event, payload) => {
        const urls = appConfig.webhooks || [];
        if (!urls.length) return;
        
        const timestamp = new Date().toISOString();
        const data = {
            event,
            timestamp,
            payload
        };
        
        for (const url of urls) {
            try {
                axios.post(url, data, { timeout: 5000 }).catch(err => {
                    console.error(`[Webhook] Failed to send to ${url}:`, err.message);
                });
            } catch (e) {
                console.error(`[Webhook] Error sending to ${url}:`, e.message);
            }
        }
    };

    // Helper: Resolve Java Binary Path (appends bin/java if needed)
    const resolveJavaPath = (inputPath) => {
        if (!inputPath) return '';
        try {
            if (fs.existsSync(inputPath) && fs.statSync(inputPath).isFile()) return inputPath;
            const binJava = path.join(inputPath, 'bin', 'java');
            if (fs.existsSync(binJava)) return binJava;
        } catch (e) { }
        return inputPath;
    };

    // Helper: Check Java Version
    const checkJavaVersion = async (rawPath) => {
        const javaPath = resolveJavaPath(rawPath);
        return new Promise((resolve) => {
            const process = spawn(javaPath, ['-version']);
            let output = '';
            process.stderr.on('data', (d) => output += d.toString());
            process.on('error', () => resolve('Not Installed'));
            process.on('close', () => {
                const match = output.match(/version "([^"]+)"/) || output.match(/version (\S+)/);
                resolve(match ? match[1] : 'Unknown');
            });
        });
    };

    // Periodic Java Version Check
    const updateJavaVersion = async () => {
        globalJavaVersion = await checkJavaVersion(appConfig.javaPath);
    };
    updateJavaVersion(); // Initial check
    setInterval(updateJavaVersion, 60000); // Check every minute

    if (fs.existsSync(LOG_FILE)) {
        try {
            const data = fs.readFileSync(LOG_FILE, 'utf8');
            const lines = data.slice(-50000).split('\n');
            logHistory = lines.slice(-MAX_LOG_HISTORY);
        } catch (e) { }
    }

    let scrollEngine = null;

    // 终端控制字符、ANSI 转义序列及 Minecraft/货币颜色字符清理
    const stripAnsiAndColors = (str) => {
        if (!str || typeof str !== 'string') return '';
        return str
            // 匹配 ANSI 转义序列 (包括 \x1b, \u001b, 以及被环境误转成的 ¤ 或 § 前缀)
            .replace(/(?:\x1b|\u001b|\u00a4|\u00a7)\[[0-9;]*[a-zA-Z]/g, '')
            // 匹配 Minecraft 原生颜色代码 §0-§f, §r 以及 ¤0-¤f, ¤r
            .replace(/(?:§|¤|\u00a7|\u00a4)[0-9a-fk-orA-FK-OR]/gi, '')
            // 去除其余非换行制表符的不可见控制字符
            .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
    };

    // 纯净 Minecraft 玩家名称提取与安全过滤
    const sanitizePlayerName = (name) => {
        if (!name || typeof name !== 'string') return '';
        let clean = stripAnsiAndColors(name).trim();
        // 剥离可能存在的称号或中括号包裹如 [VIP] Henvei, [管理员] Henvei
        const match = clean.match(/([a-zA-Z0-9_.*-]+)$/);
        if (match) clean = match[1];
        return clean.replace(/^[^\w.*-]+|[^\w.*-]+$/g, '').trim();
    };

    // 控制台日志批量刷出：短时间内的多条日志合并为一次 socket 广播与一次磁盘追加，
    // 避免卷轴高频指令回显时每个 stdout chunk 都触发 open/write/close 与全量广播。
    const pendingConsoleBatches = new Map();
    const CONSOLE_BATCH_DELAY_MS = 40;
    const CONSOLE_BATCH_MAX_CHARS = 16 * 1024;
    const flushConsoleBatch = (instanceId) => {
        const batch = pendingConsoleBatches.get(instanceId);
        if (!batch) return;
        pendingConsoleBatches.delete(instanceId);
        if (batch.timer) clearTimeout(batch.timer);
        if (!batch.text) return;
        const text = batch.text;
        try { io.emit(`console:${instanceId}`, text); } catch (_) {}
        // For backward compatibility with single-instance frontend (temp)
        if (instanceId === instanceConfig.activeInstanceId) {
            try { io.emit('console', text); } catch (_) {}
        }
        const instDir = getInstanceDir(instanceId);
        if (instDir) {
            fs.appendFile(path.join(instDir, 'panel.log'), text, () => { });
        }
    };
    const queueConsoleDisplay = (instanceId, text) => {
        let batch = pendingConsoleBatches.get(instanceId);
        if (!batch) {
            batch = { text: '', timer: null };
            pendingConsoleBatches.set(instanceId, batch);
        }
        batch.text += text;
        if (batch.text.length >= CONSOLE_BATCH_MAX_CHARS) {
            flushConsoleBatch(instanceId);
            return;
        }
        if (!batch.timer) {
            batch.timer = setTimeout(() => flushConsoleBatch(instanceId), CONSOLE_BATCH_DELAY_MS);
            if (typeof batch.timer.unref === 'function') batch.timer.unref();
        }
    };

    const appendLog = (instanceId, msg) => {
        // 卷轴系统开启「隐藏指令输出」时，过滤面板控制台/日志中的卷轴指令回显及其服务端响应；
        // 过滤仅作用于展示层，原始日志仍会继续分发给卷轴与插件事件处理器。
        let displayMsg = msg;
        if (scrollEngine && typeof scrollEngine.filterConsoleMessageForDisplay === 'function') {
            try {
                displayMsg = scrollEngine.filterConsoleMessageForDisplay(instanceId, msg);
            } catch (_) {
                displayMsg = msg;
            }
        }

        if (displayMsg) {
            const state = getOrCreateInstanceState(instanceId);
            state.logHistory.push(displayMsg);
            // 批量平滑裁剪（超过上限 100 行时一次性裁剪溢出头部），消除频繁 shift() 引发的高频元素重排与 GC 抖动
            if (state.logHistory.length > MAX_LOG_HISTORY + 100) {
                state.logHistory.splice(0, state.logHistory.length - MAX_LOG_HISTORY);
            }
            queueConsoleDisplay(instanceId, displayMsg);
        }

        // Notify plugin system's log handlers (正常化 26.x 的 System chat / 时间 / 规则输出，兼容旧正则)
        const normalizedLog = normalizeMinecraftLogLine(msg);
        if (pluginLoader.notifyLogHandlers) pluginLoader.notifyLogHandlers(instanceId, normalizedLog);
        // 面板自身生成的卷轴指令回显行不必再回灌给卷轴 onLog，避免自产自销的反馈循环
        const isScrollEcho = typeof msg === 'string' && msg.startsWith('> [卷轴]');
        if (scrollEngine && !isScrollEcho) scrollEngine.handleConsoleLog(instanceId, normalizedLog, true);
    };


    app.use(express.static(path.join(__dirname, 'public')));
    // 公开资源包下载（供 Minecraft 客户端 resource-pack URL 拉取，无需登录）
    const RESOURCEPACK_DIR = path.join(DATA_DIR, 'resourcepack');
    fs.ensureDirSync(RESOURCEPACK_DIR);
    app.get('/api/resourcepack/:file', (req, res) => {
        const name = path.basename(String(req.params.file || ''));
        if (!name || !/^[A-Za-z0-9._-]+$/.test(name)) return res.status(400).end();
        const fp = path.join(RESOURCEPACK_DIR, name);
        if (!fs.existsSync(fp)) return res.status(404).end();
        res.setHeader('Content-Type', 'application/zip');
        res.sendFile(fp);
    });
    app.use('/dev-guide', (req, res) => res.redirect('https://4ystudio.github.io/4YPanel/'));
    app.use('/scrolls-guide', (req, res) => res.redirect('https://4ystudio.github.io/4YPanel/scrolls-guide/'));
    app.use('/scrolls-market.html', (req, res) => res.redirect('https://4ystudio.github.io/4YPanel/scrolls-market.html'));
    app.use('/scrolls-market', (req, res) => res.redirect('https://4ystudio.github.io/4YPanel/scrolls-market.html'));
    app.use('/market.html', (req, res) => res.redirect('https://4ystudio.github.io/4YPanel/market.html'));
    app.use('/market', (req, res) => res.redirect('https://4ystudio.github.io/4YPanel/market.html'));
    app.use((req, res, next) => { req._panelStart = Date.now(); next(); });
    app.use(bodyParser.json());
    const sessionStore = new FileSessionStore({
        dir: path.join(DATA_DIR, 'sessions'),
        ttlMs: appConfig.sessionTimeout * 24 * 60 * 60 * 1000
    });
    app.use(session({
        store: sessionStore,
        secret: appConfig.sessionSecret,
        resave: false,
        saveUninitialized: true,
        cookie: { maxAge: appConfig.sessionTimeout * 24 * 60 * 60 * 1000 }
    }));

    // 鉴权失败时若请求体仍在传输（例如过期会话发起大文件上传），先排空再返回，
    // 避免 Node/反向代理因提前关闭连接发送 RST/502，让前端能拿到真正的 401 并引导重新登录。
    // 上限与 Node 默认 requestTimeout 对齐，慢速大文件上传期间不会在请求体传输中途提前回 401。
    const sendAuthError = (req, res, status, payload) => {
        const finish = () => {
            if (res.headersSent) return;
            res.status(status).json(payload);
        };
        const hasBody = !req.readableEnded && !req.complete &&
            (req.headers['transfer-encoding'] || Number(req.headers['content-length'] || 0) > 0);
        if (!hasBody) return finish();
        let done = false;
        let timer = null;
        const finishOnce = () => {
            if (done) return;
            done = true;
            if (timer) clearTimeout(timer);
            finish();
        };
        timer = setTimeout(finishOnce, 300000);
        req.once('end', finishOnce);
        req.once('error', finishOnce);
        req.once('aborted', finishOnce);
        req.once('close', () => {
            if (req.readableEnded) finishOnce();
        });
        req.resume();
    };

    const requireAuth = (req, res, next) => {
        if (req.session.authenticated) return next();
        const cliSecret = req.headers['x-cli-secret'];
        if (cliSecret && cliSecret === appConfig.cliSecret) {
            return next();
        }
        sendAuthError(req, res, 401, { error: '未授权' });
    };

    const requireAdmin = (req, res, next) => {
        const cliSecret = req.headers['x-cli-secret'];
        if (cliSecret && cliSecret === appConfig.cliSecret) {
            return next();
        }
        if (!req.session.authenticated) {
            return sendAuthError(req, res, 401, { error: '未授权' });
        }
        if (req.session.isSubAccount) {
            return sendAuthError(req, res, 403, { error: '仅限主管理员访问' });
        }
        next();
    };

    const requirePermission = (permission) => {
        return (req, res, next) => {
            const cliSecret = req.headers['x-cli-secret'];
            if (cliSecret && cliSecret === appConfig.cliSecret) {
                return next();
            }
            if (!req.session.authenticated) {
                return sendAuthError(req, res, 401, { error: '未授权' });
            }
            if (!req.session.isSubAccount) {
                return next();
            }
            const permissions = req.session.permissions || [];
            if (permissions.includes(permission)) {
                return next();
            }
            sendAuthError(req, res, 403, { error: '权限不足，无法进行此操作' });
        };
    };

    // --- Plugin System ---
    const pluginLoader = new PluginLoader(app, io, {
        instancesDir: INSTANCES_DIR,
        baseDir: BASE_DIR,
        dataDir: DATA_DIR,
        globalBackupDir: GLOBAL_BACKUP_DIR,
        getConfig: () => appConfig,
        instancesState,
        appendLog,
        pluginsDir: PLUGINS_DIR,
        stateFile: path.join(DATA_DIR, 'plugin-state.json'),
        instanceConfig,
        saveInstances
    });

    // --- Scroll Engine (卷轴系统) ---
    const ScrollEngine = require('./scroll-engine.js');
    scrollEngine = new ScrollEngine({
        projectRoot: BASE_DIR,
        instancesDir: INSTANCES_DIR,
        getInstanceDir,
        getInstances: () => instanceConfig.instances,
        instancesState,
        getActiveInstanceId: () => instanceConfig.activeInstanceId,
        appendLog,
        getLogs: (iid) => {
            try { const st = getOrCreateInstanceState(iid); return st && Array.isArray(st.logHistory) ? st.logHistory.slice(-150) : []; } catch (_) { return []; }
        },
        io
    });
    scrollEngine.init().catch(err => console.error('[ScrollEngine] 初始化异常:', err));
    scrollEngine.registerRoutes(app, requireAuth, withInstance, requirePermission);

    // --- 远程调试（供外部脚本/开发者实机测试卷轴；独立令牌鉴权，需在面板设置中启用） ---
    const getInstanceStateSafe = (iid) => {
        if (!instancesState) return null;
        return typeof instancesState.get === 'function' ? instancesState.get(iid) : instancesState[iid];
    };
    const REMOTE_DEBUG_AUDIT_FILE = path.join(DATA_DIR, 'remote-debug-audit.log');
    const _remoteDebugRate = new Map();
    const remoteDebugClientIp = (req) => {
        const raw = (req && req.socket && req.socket.remoteAddress) || (req && req.ip) || 'unknown';
        return String(raw).replace(/^::ffff:/, '');
    };
    const _remoteDebugRateHit = (ip, bucket, limit, windowMs) => {
        const now = Date.now();
        let rec = _remoteDebugRate.get(ip);
        if (!rec) { rec = {}; _remoteDebugRate.set(ip, rec); }
        let b = rec[bucket];
        if (!b || now - b.start >= windowMs) { b = { start: now, count: 0 }; rec[bucket] = b; }
        b.count += 1;
        if (_remoteDebugRate.size > 2000) {
            for (const [k, v] of _remoteDebugRate) {
                const newest = Math.max(...Object.values(v).map(x => (x && x.start) || 0));
                if (now - newest > 10 * 60 * 1000) _remoteDebugRate.delete(k);
            }
        }
        if (b.count > limit) return { ok: false, retryAfter: Math.max(1, Math.ceil((b.start + windowMs - now) / 1000)) };
        return { ok: true, retryAfter: 0 };
    };
    const remoteDebugAudit = (entry) => {
        try {
            fs.ensureDirSync(DATA_DIR);
            try {
                if (fs.existsSync(REMOTE_DEBUG_AUDIT_FILE) && fs.statSync(REMOTE_DEBUG_AUDIT_FILE).size > 5 * 1024 * 1024) {
                    try { fs.renameSync(REMOTE_DEBUG_AUDIT_FILE, REMOTE_DEBUG_AUDIT_FILE + '.1'); } catch (_) {}
                }
            } catch (_) {}
            const line = JSON.stringify(Object.assign({ at: new Date().toISOString() }, entry || {})) + '\n';
            fs.appendFileSync(REMOTE_DEBUG_AUDIT_FILE, line, { encoding: 'utf8', mode: 0o600 });
            try { fs.chmodSync(REMOTE_DEBUG_AUDIT_FILE, 0o600); } catch (_) {}
        } catch (_) {}
    };
    const maskDebugAddresses = (text) => String(text || '')
        .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '*.*.*.*')
        .replace(/\b(?:[0-9a-fA-F]{1,4}:){3,7}[0-9a-fA-F]{1,4}\b/g, '*:*:*');
    const sanitizeDebugStateForRemote = (state) => {
        if (!state || typeof state !== 'object') return state;
        const out = { ...state };
        if (Array.isArray(out.logs)) out.logs = out.logs.map(maskDebugAddresses);
        if (out.debug && typeof out.debug === 'object') {
            const dbg = { ...out.debug };
            if (Array.isArray(dbg.console)) dbg.console = dbg.console.map(item => {
                if (typeof item === 'string') return maskDebugAddresses(item);
                if (item && typeof item === 'object') return { ...item, message: maskDebugAddresses(item.message) };
                return item;
            });
            out.debug = dbg;
        }
        return out;
    };
    const requireRemoteDebugToken = (req, res, next) => {
        if (!appConfig.remoteDebugEnabled) {
            return res.status(403).json({ error: '远程调试未启用，请先在面板设置 → 远程调试中开启' });
        }
        res.set('Cache-Control', 'no-store');
        const ip = remoteDebugClientIp(req);
        const isWrite = req.method === 'POST';
        const rate = _remoteDebugRateHit(ip, isWrite ? 'write' : 'read', isWrite ? 60 : 300, 60000);
        if (!rate.ok) {
            remoteDebugAudit({ action: 'rate_limited', ip, method: req.method, path: req.originalUrl });
            res.set('Retry-After', String(rate.retryAfter));
            return res.status(429).json({ error: '远程调试请求过于频繁，请稍后再试', retryAfter: rate.retryAfter });
        }
        const token = String(req.headers['x-remote-debug-token'] || '');
        const expected = String(appConfig.remoteDebugToken || '');
        let ok = false;
        try {
            if (token && expected && token.length === expected.length) {
                ok = crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected));
            }
        } catch (_) { ok = false; }
        if (!ok) {
            const fail = _remoteDebugRateHit(ip, 'fail', 20, 300000);
            remoteDebugAudit({ action: 'auth_failed', ip, method: req.method, path: req.originalUrl, blocked: !fail.ok });
            if (!fail.ok) {
                res.set('Retry-After', String(fail.retryAfter));
                return res.status(429).json({ error: '远程调试令牌验证失败次数过多，请稍后再试', retryAfter: fail.retryAfter });
            }
            return res.status(401).json({ error: '远程调试令牌无效' });
        }
        req._remoteDebugIp = ip;
        next();
    };
    const remoteInstanceExists = (instanceId) => (instanceConfig.instances || []).some(i => i && i.id === instanceId);

    // 远程调试配置/令牌仅限主管理员（避免持有 panel.settings 的子账号借令牌绕过实例权限）
    app.get('/api/panel/remote-debug', requireAdmin, (req, res) => {
        res.set('Cache-Control', 'no-store');
        res.json({
            enabled: !!appConfig.remoteDebugEnabled,
            token: appConfig.remoteDebugToken || '',
            baseUrl: '/api/remote-debug'
        });
    });

    app.post('/api/panel/remote-debug', requireAdmin, async (req, res) => {
        res.set('Cache-Control', 'no-store');
        try {
            const body = req.body || {};
            let regenerated = false;
            if (body.enabled !== undefined) appConfig.remoteDebugEnabled = !!body.enabled;
            if (body.regenerateToken === true || !appConfig.remoteDebugToken) {
                appConfig.remoteDebugToken = crypto.randomBytes(28).toString('hex');
                regenerated = true;
            }
            await fs.writeJson(CONFIG_FILE, appConfig, { spaces: 2, mode: 0o600 });
            try { fs.chmodSync(CONFIG_FILE, 0o600); } catch (_) {}
            remoteDebugAudit({
                action: 'config', ip: remoteDebugClientIp(req),
                enabled: !!appConfig.remoteDebugEnabled, regenerated
            });
            res.json({ success: true, enabled: !!appConfig.remoteDebugEnabled, token: appConfig.remoteDebugToken || '', baseUrl: '/api/remote-debug' });
        } catch (err) {
            res.status(500).json({ error: '保存远程调试设置失败: ' + err.message });
        }
    });

    app.get('/api/remote-debug/info', requireRemoteDebugToken, (req, res) => {
        try {
            const instances = (instanceConfig.instances || []).map(inst => {
                const state = getInstanceStateSafe(inst.id) || {};
                let scrolls = [];
                try {
                    scrolls = scrollEngine.getAllScrolls(inst.id).map(sc => ({
                        id: sc.id, name: sc.name, version: sc.version, apiVersion: sc.apiVersion,
                        enabled: sc.enabled, active: sc.active, compatible: sc.compatible
                    }));
                } catch (_) {}
                return {
                    id: inst.id,
                    name: inst.name,
                    status: state.status || 'stopped',
                    isRunning: !!(state.process && !state.process.killed),
                    onlinePlayers: state.onlinePlayers ? state.onlinePlayers.size : 0,
                    scrolls
                };
            });
            res.json({
                success: true,
                panel: { name: '4YPanel', version: typeof APP_VERSION !== 'undefined' ? APP_VERSION : 'unknown' },
                time: Date.now(),
                instances
            });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    app.get('/api/remote-debug/instances/:instanceId/state', requireRemoteDebugToken, (req, res) => {
        const iid = req.params.instanceId;
        if (!remoteInstanceExists(iid)) return res.status(404).json({ error: '实例不存在' });
        try {
            res.json(sanitizeDebugStateForRemote(scrollEngine.getDebugState(iid)));
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    app.post('/api/remote-debug/instances/:instanceId/emit', requireRemoteDebugToken, (req, res) => {
        const iid = req.params.instanceId;
        if (!remoteInstanceExists(iid)) return res.status(404).json({ error: '实例不存在' });
        try {
            const body = req.body || {};
            const eventName = String(body.event || body.eventName || '').trim();
            if (!eventName) return res.status(400).json({ error: '缺少事件名 event' });
            const payload = body.payload && typeof body.payload === 'object' ? body.payload : {};
            if (JSON.stringify(payload).length > 16384) return res.status(413).json({ error: 'payload 过大（最多 16KB）' });
            const result = scrollEngine.emitDebugEvent(iid, eventName, payload);
            remoteDebugAudit({
                action: 'emit', ip: req._remoteDebugIp || remoteDebugClientIp(req), instanceId: iid,
                event: eventName,
                player: result && result.payload && result.payload.player ? result.payload.player.name : undefined,
                message: String(payload.message !== undefined ? payload.message : '').slice(0, 160)
            });
            res.json({ ...result, state: sanitizeDebugStateForRemote(scrollEngine.getDebugState(iid)) });
        } catch (err) {
            res.status(400).json({ success: false, error: err.message });
        }
    });

    app.post('/api/remote-debug/instances/:instanceId/chat', requireRemoteDebugToken, (req, res) => {
        const iid = req.params.instanceId;
        if (!remoteInstanceExists(iid)) return res.status(404).json({ error: '实例不存在' });
        try {
            const body = req.body || {};
            const message = String(body.message == null ? '' : body.message);
            if (message.length > 512) return res.status(400).json({ error: '模拟聊天消息过长（最多 512 字符）' });
            const result = scrollEngine.debugSimulateChat(iid, body.player, message);
            remoteDebugAudit({
                action: 'chat', ip: req._remoteDebugIp || remoteDebugClientIp(req), instanceId: iid,
                player: String(body.player || '').slice(0, 32), message: message.slice(0, 160)
            });
            res.json({ ...result, state: sanitizeDebugStateForRemote(scrollEngine.getDebugState(iid)) });
        } catch (err) {
            res.status(400).json({ success: false, error: err.message });
        }
    });

    app.post('/api/remote-debug/instances/:instanceId/clear', requireRemoteDebugToken, (req, res) => {
        const iid = req.params.instanceId;
        if (!remoteInstanceExists(iid)) return res.status(404).json({ error: '实例不存在' });
        try {
            const result = scrollEngine.clearDebugState(iid);
            remoteDebugAudit({ action: 'clear', ip: req._remoteDebugIp || remoteDebugClientIp(req), instanceId: iid });
            res.json({ ...result, state: sanitizeDebugStateForRemote(scrollEngine.getDebugState(iid)) });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    const getPluginPermission = (pluginId) => {
        if (pluginId.includes('backup')) {
            return 'instance.backups';
        }
        if (pluginId.includes('modrinth')) {
            return 'instance.mods';
        }
        return 'panel.plugins';
    };

    const pluginAuthMiddleware = (req, res, next) => {
        const pluginId = req.params.pluginId;
        const permission = getPluginPermission(pluginId);
        if (!req.session.authenticated) {
            return sendAuthError(req, res, 401, { error: '未授权' });
        }
        if (!req.session.isSubAccount) {
            return next();
        }
        const permissions = req.session.permissions || [];
        if (permissions.includes(permission)) {
            return next();
        }
        sendAuthError(req, res, 403, { error: '权限不足，无法进行此操作' });
    };

    pluginLoader.requireAuth = pluginAuthMiddleware;
    pluginLoader.registerMiddleware();

    // Initial discovery and load
    (async () => {
        await pluginLoader.discover();
        await pluginLoader.loadAll();
        console.log('[PluginLoader] All plugins initialized');
    })();

    io.on('connection', (socket) => {
        socket.on('req_history', (instanceId) => {
            const id = (typeof instanceId === 'string' && instanceId) ? instanceId : instanceConfig.activeInstanceId;
            const state = getOrCreateInstanceState(id);
            const channel = (typeof instanceId === 'string' && instanceId) ? `console_history:${instanceId}` : 'console_history';
            socket.emit(channel, state.logHistory);
            // 同步当前在线玩家列表
            const playersChannel = (typeof instanceId === 'string' && instanceId) ? `players_update:${instanceId}` : 'players_update';
            socket.emit(playersChannel, Array.from(state.onlinePlayers));
        });

        socket.on('req_players', (instanceId) => {
            const id = (typeof instanceId === 'string' && instanceId) ? instanceId : instanceConfig.activeInstanceId;
            const state = getOrCreateInstanceState(id);
            const channel = (typeof instanceId === 'string' && instanceId) ? `players_update:${instanceId}` : 'players_update';
            socket.emit(channel, Array.from(state.onlinePlayers));
        });
    });

    // --- 监控 ---
    let cachedDiskStats = null;
    let lastDiskCheck = 0;

    async function getDiskUsage() {
        const now = Date.now();
        if (cachedDiskStats && (now - lastDiskCheck < 10000)) {
            return cachedDiskStats;
        }
        try {
            const disks = await si.fsSize();
            if (Array.isArray(disks) && disks.length > 0) {
                const realDisks = disks.filter(d => d.size > 0 && d.type !== 'tmpfs' && d.type !== 'efivarfs' && d.type !== 'devtmpfs');
                const cwd = process.cwd();
                let matched = null;
                let maxLen = -1;
                for (const d of realDisks) {
                    if (d.mount && cwd.startsWith(d.mount) && d.mount.length > maxLen) {
                        matched = d;
                        maxLen = d.mount.length;
                    }
                }
                if (!matched && realDisks.length > 0) {
                    matched = realDisks.find(d => d.mount === '/' || d.mount.toLowerCase().startsWith('c:')) || realDisks[0];
                }
                if (!matched && disks.length > 0) {
                    matched = disks[0];
                }

                if (matched && matched.size > 0) {
                    const totalG = (matched.size / 1024 / 1024 / 1024).toFixed(1);
                    const usedG = (matched.used / 1024 / 1024 / 1024).toFixed(1);
                    const percent = matched.use !== undefined ? Number(matched.use).toFixed(1) : ((matched.used / matched.size) * 100).toFixed(1);
                    cachedDiskStats = {
                        total: totalG,
                        used: usedG,
                        percentage: percent,
                        mount: matched.mount || '/'
                    };
                    lastDiskCheck = now;
                    return cachedDiskStats;
                }
            }
        } catch (e) { }

        return cachedDiskStats || { total: '0.0', used: '0.0', percentage: '0.0', mount: '/' };
    }

    // --- 5. Setup & Installation Progress Tracking ---
    const setupProgressMap = new Map();

    const getSetupProgress = (instanceId) => {
        return setupProgressMap.get(instanceId) || {
            isInstalling: false,
            step: 'idle',
            stepText: '',
            fileName: '',
            processedSize: 0,
            totalSize: 0,
            speed: 0,
            percent: 0,
            error: null
        };
    };

    const updateSetupProgress = (instanceId, patch) => {
        const cur = getSetupProgress(instanceId);
        const updated = { ...cur, ...patch };
        setupProgressMap.set(instanceId, updated);
        try {
            io.emit(`setup_progress:${instanceId}`, updated);
            io.emit('setup_progress', { instanceId, ...updated });
        } catch (_) {}
        return updated;
    };

    const isInstanceSetup = (instanceId) => {
        const prog = setupProgressMap.get(instanceId);
        if (prog && prog.isInstalling) {
            return false;
        }
        const instDir = getInstanceDir(instanceId);
        if (!instDir || !fs.existsSync(instDir)) return false;

        const vFile = path.join(instDir, 'server-version.json');
        if (fs.existsSync(vFile)) return true;

        const instConf = (instanceConfig.instances || []).find(i => i.id === instanceId);
        const jarName = instConf?.jarName || appConfig.jarName || 'server.jar';
        const primaryJar = path.join(instDir, jarName);
        const fallbackJar = path.join(instDir, 'server.jar');

        const candidate = fs.existsSync(primaryJar) ? primaryJar : (fs.existsSync(fallbackJar) ? fallbackJar : null);
        if (candidate) {
            try {
                const stat = fs.statSync(candidate);
                if (stat.size > 1024 * 1024) return true;
            } catch (_) {}
        }
        return false;
    };

    setInterval(async () => {
        if (io.engine.clientsCount > 0) {
            try {
                const [load, mem, diskStats] = await Promise.all([
                    si.currentLoad(),
                    si.mem(),
                    getDiskUsage()
                ]);

                const swaptotal = mem.swaptotal || 0;
                const swapused = mem.swapused || 0;
                const systemStats = {
                    cpu: load.currentLoad.toFixed(1),
                    mem: {
                        total: (mem.total / 1024 / 1024 / 1024).toFixed(1),
                        used: (mem.active / 1024 / 1024 / 1024).toFixed(1),
                        percentage: ((mem.active / mem.total) * 100).toFixed(1)
                    },
                    swap: {
                        total: (swaptotal / 1024 / 1024 / 1024).toFixed(1),
                        used: (swapused / 1024 / 1024 / 1024).toFixed(1),
                        percentage: swaptotal > 0 ? ((swapused / swaptotal) * 100).toFixed(1) : '0.0'
                    },
                    disk: diskStats
                };

                const allInstancesStatus = [];

                for (const inst of instanceConfig.instances) {
                    const state = getOrCreateInstanceState(inst.id);
                    const instDir = getInstanceDir(inst.id);

                    const now = Date.now();
                    if (!state.metaCache || (now - state.metaCache.timestamp > 10000)) {
                        let versionInfo = { mc: 'Unknown', loader: 'Unknown' };
                        let serverInfo = { port: '25565', maxPlayers: '20', motd: 'Loading...' };
                        let hasBackupMod = false, hasEasyAuth = false, hasVoicechat = false;
                        let isSetup = false;
                        let hasIcon = false;

                        if (instDir && fs.existsSync(instDir)) {
                            isSetup = isInstanceSetup(inst.id);

                            // Version
                            try {
                                const vFile = path.join(instDir, 'server-version.json');
                                if (fs.existsSync(vFile)) {
                                    const vData = await fs.readJson(vFile);
                                    versionInfo = { mc: vData.gameVersion, loader: vData.loaderVersion };
                                    if (vData.loaderType) inst.loaderType = vData.loaderType;
                                } else if (state.detectedVersion.mc !== 'Unknown') {
                                    versionInfo = state.detectedVersion;
                                }
                            } catch (e) { }

                            // Properties
                            const propsFile = path.join(instDir, 'server.properties');
                            if (fs.existsSync(propsFile)) {
                                try {
                                    const props = PropertiesReader(propsFile);
                                    serverInfo.port = props.get('server-port') || '25565';
                                    serverInfo.maxPlayers = props.get('max-players') || '20';
                                    serverInfo.motd = props.get('motd') || 'Minecraft Server';
                                } catch (e) { }
                            }

                            // Mods & Plugins detection
                            const modsDir = path.join(instDir, 'mods');
                            if (fs.existsSync(modsDir)) {
                                try {
                                    const modFiles = fs.readdirSync(modsDir).map(f => f.toLowerCase());
                                    hasBackupMod = modFiles.some(f => f.includes('advancedbackups') || f.includes('advanced-backups') || f.includes('advanced_backups'));
                                    hasEasyAuth = modFiles.some(f => f.includes('easyauth') || f.includes('easy-auth') || f.includes('easy_auth'));
                                    hasVoicechat = modFiles.some(f => f.includes('voicechat') || f.includes('voice-chat') || f.includes('voice_chat'));
                                } catch (e) { }
                            }
                            const serverPluginsDir = path.join(instDir, 'plugins');
                            if (fs.existsSync(serverPluginsDir)) {
                                try {
                                    const pluginFiles = fs.readdirSync(serverPluginsDir).map(f => f.toLowerCase());
                                    if (!hasBackupMod) hasBackupMod = pluginFiles.some(f => f.includes('backup'));
                                    if (!hasEasyAuth) hasEasyAuth = pluginFiles.some(f => f.includes('easyauth') || f.includes('easy-auth') || f.includes('authme'));
                                    if (!hasVoicechat) hasVoicechat = pluginFiles.some(f => f.includes('voicechat') || f.includes('voice-chat') || f.includes('voice_chat'));
                                } catch (e) { }
                            }
                            // Fallback detection from existing config directories
                            if (!hasBackupMod) {
                                hasBackupMod = fs.existsSync(path.join(instDir, 'config', 'AdvancedBackups.properties')) ||
                                               fs.existsSync(path.join(instDir, 'config', 'advancedbackups.properties')) ||
                                               fs.existsSync(path.join(instDir, 'backups', 'world', 'manifest.json')) ||
                                               fs.existsSync(path.join(instDir, 'backups', 'world', 'differential'));
                            }
                            if (!hasVoicechat) {
                                hasVoicechat = fs.existsSync(path.join(instDir, 'config', 'voicechat')) ||
                                               fs.existsSync(path.join(instDir, 'plugins', 'voicechat')) ||
                                               fs.existsSync(path.join(instDir, 'config', 'voicechat.properties')) ||
                                               fs.existsSync(path.join(instDir, 'config', 'voicechat-server.properties'));
                            }
                            if (!hasEasyAuth) {
                                hasEasyAuth = fs.existsSync(path.join(instDir, 'EasyAuth')) ||
                                              fs.existsSync(path.join(instDir, 'easyauth')) ||
                                              fs.existsSync(path.join(instDir, 'config', 'EasyAuth')) ||
                                              fs.existsSync(path.join(instDir, 'config', 'easyauth'));
                            }
                            // Check for icon
                            const iconFile = path.join(instDir, 'server-icon.png');
                            hasIcon = fs.existsSync(iconFile);
                        }

                        state.metaCache = {
                            timestamp: now,
                            versionInfo,
                            serverInfo,
                            hasBackupMod,
                            hasEasyAuth,
                            hasVoicechat,
                            isSetup,
                            hasIcon
                        };
                    }

                    const { versionInfo, serverInfo, hasBackupMod, hasEasyAuth, hasVoicechat, isSetup, hasIcon } = state.metaCache;

                    if (!state.process) {
                        state.status = 'stopped';
                    } else if (!state.status) {
                        state.status = 'running';
                    }

                    const instStatus = {
                        id: inst.id,
                        name: inst.name,
                        status: state.status || (state.process ? 'running' : 'stopped'),
                        isRunning: !!state.process,
                        onlinePlayers: state.onlinePlayers.size,
                        onlinePlayerList: Array.from(state.onlinePlayers),
                        maxPlayers: serverInfo.maxPlayers,
                        port: serverInfo.port,
                        motd: serverInfo.motd,
                        version: versionInfo,
                        loaderType: inst.loaderType || 'fabric',
                        jarName: inst.jarName,
                        javaArgs: inst.javaArgs,
                        javaPath: inst.javaPath,
                        backupStrategy: inst.backupStrategy || (hasBackupMod ? 'mod' : 'panel'),
                        autoBackupEnabled: inst.autoBackupEnabled || false,
                        autoBackupMode: inst.autoBackupMode || 'interval',
                        autoBackupInterval: inst.autoBackupInterval || 12,
                        autoBackupIntervalHours: inst.autoBackupIntervalHours || 12,
                        autoBackupIntervalMinutes: inst.autoBackupIntervalMinutes || 0,
                        autoBackupScheduleTime: inst.autoBackupScheduleTime || "03:00",
                        autoBackupScheduleDays: inst.autoBackupScheduleDays || 1,
                        autoBackupOnlyIfPlayersOnline: inst.autoBackupOnlyIfPlayersOnline || false,
                        maxBackupCount: inst.maxBackupCount || 10,
                        hasBackupMod, hasEasyAuth, hasVoicechat,
                        isSetup: isInstanceSetup(inst.id),
                        hasIcon
                    };
                    allInstancesStatus.push(instStatus);

                    // Emit per-instance status
                    io.emit(`status:${inst.id}`, instStatus);
                }

                // Global update for instance manager
                io.emit('instances_update', allInstancesStatus);

                // Backward compatibility: emit system_stats based on active instance
                let activeId = instanceConfig.activeInstanceId || 'default';
                if (instanceConfig.instances.length > 0 && !instanceConfig.instances.find(i => i.id === activeId)) {
                    activeId = instanceConfig.instances[0].id;
                }
                const activeStatus = allInstancesStatus.find(s => s.id === activeId) || allInstancesStatus[0];
                if (!activeStatus) return;
                const activeInstState = getOrCreateInstanceState(activeId);
                const activeInst = instanceConfig.instances.find(i => i.id === activeId);

                if (!activeInstState.javaVersion && activeInst) {
                    const rawPath = activeInst.javaPath || appConfig.javaPath;
                    checkJavaVersion(rawPath).then(v => { if (v && v !== 'Not Installed') activeInstState.javaVersion = v; });
                }

                io.emit('system_stats', {
                    ...systemStats,
                    activeInstanceId: activeId,
                    mc: {
                        port: activeStatus.port,
                        maxPlayers: activeStatus.maxPlayers,
                        motd: activeStatus.motd,
                        online: activeStatus.onlinePlayers,
                        onlinePlayerList: Array.from(activeInstState.onlinePlayers)
                    },
                    version: activeStatus.version,
                    loaderType: activeInst ? (activeInst.loaderType || 'fabric') : 'fabric',
                    hasBackupMod: activeStatus.hasBackupMod,
                    hasEasyAuth: activeStatus.hasEasyAuth,
                    hasVoicechat: activeStatus.hasVoicechat,
                    isSetup: activeStatus.isSetup,
                    javaVersion: activeInstState.javaVersion || globalJavaVersion || 'Checking...',
                    isRunning: activeStatus.isRunning,
                    status: activeStatus.status
                });

            } catch (e) { console.error('Monitor loop error:', e); }
        }
    }, appConfig.monitorInterval);

    // --- 多实例管理 API ---
    app.get('/api/instances/list', requireAuth, (req, res) => {
        res.json({ instances: instanceConfig.instances, activeInstanceId: instanceConfig.activeInstanceId });
    });

    app.post('/api/instances/create', requireAdmin, async (req, res) => {
        const { name, jarName, javaArgs, javaPath, loaderType, preset } = req.body;
        if (!name) return res.status(400).json({ error: '实例名称不能为空' });

        const id = crypto.randomBytes(4).toString('hex');
        const dir = `instances/${id}`;
        const absDir = path.join(BASE_DIR, dir);

        let finalJarName = jarName;
        let finalLoaderType = loaderType || appConfig.loaderType || 'fabric';
        let finalJavaPath = javaPath;

        const PRESETS = {
            'vanilla-1.20.4': {
                url: 'https://piston-data.mojang.com/v1/objects/8dd1a28015f51b1803213892b50b7b4fc76e594d/server.jar',
                jarName: 'server.jar',
                loaderType: 'vanilla',
                javaVer: 17
            },
            'fabric-1.20.1': {
                url: 'https://meta.fabricmc.net/v2/versions/loader/1.20.1/0.15.11/1.0.1/server/jar',
                jarName: 'fabric-server-mc.1.20.1-loader.0.15.11-launcher.1.0.1.jar',
                loaderType: 'fabric',
                javaVer: 17
            },
            'paper-1.20.4': {
                url: 'https://fill.papermc.io/v3/projects/paper/versions/1.20.4/builds/498/download',
                jarName: 'paper-1.20.4-498.jar',
                loaderType: 'paper',
                javaVer: 17
            }
        };

        if (preset && PRESETS[preset]) {
            const p = PRESETS[preset];
            finalJarName = p.jarName;
            finalLoaderType = p.loaderType;
            const bestJava = selectBestJava(p.javaVer);
            if (bestJava) {
                finalJavaPath = bestJava;
            }
        }

        try {
            fs.ensureDirSync(absDir);

            // Automatically write eula.txt to accept EULA
            await fs.writeFile(path.join(absDir, 'eula.txt'), 'eula=true');

            // Pre-create server.properties if preset is used
            if (preset) {
                await fs.writeFile(path.join(absDir, 'server.properties'), `server-port=25565\nmotd=A Minecraft Server Created by Setup Wizard\n`);
            }

            instanceConfig.instances.push({
                id, name, dir,
                loaderType: finalLoaderType,
                jarName: finalJarName || appConfig.jarName,
                javaArgs: (javaArgs && javaArgs.length) ? javaArgs : appConfig.javaArgs,
                javaPath: finalJavaPath || appConfig.javaPath,
                backupStrategy: 'panel',
                autoBackupEnabled: false,
                autoBackupInterval: 12,
                maxBackupCount: 10,
                createdAt: new Date().toISOString()
            });
            saveInstances(instanceConfig);
            if (pluginLoader && pluginLoader.emitLifecycleEvent) {
                pluginLoader.emitLifecycleEvent('instanceCreated', {
                    instance: { id, name, dir, loaderType: finalLoaderType }
                });
            }
            const instState = getOrCreateInstanceState(id); // Initialize state
            if (scrollEngine) scrollEngine.loadInstanceScrolls(id).catch(() => {});

            // If preset, start download in background
            if (preset && PRESETS[preset]) {
                const p = PRESETS[preset];
                const dest = path.join(absDir, p.jarName);
                downloadFile(p.url, dest, id).catch(err => {
                    console.error(`Failed to download preset jar for ${id}`, err);
                });
            }

            res.json({ success: true, instance: { id, name } });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/instances/update', requirePermission('instance.properties'), (req, res) => {
        const { id, name, jarName, javaArgs, javaPath, loaderType, backupStrategy, autoBackupEnabled, autoBackupInterval, maxBackupCount,
            autoBackupMode, autoBackupIntervalHours, autoBackupIntervalMinutes, autoBackupScheduleTime, autoBackupScheduleDays, autoBackupOnlyIfPlayersOnline
        } = req.body;
        const inst = instanceConfig.instances.find(i => i.id === id);
        if (!inst) return res.status(404).json({ error: '实例不存在' });

        if (name) inst.name = name;
        if (jarName !== undefined) inst.jarName = jarName;
        if (javaArgs !== undefined) inst.javaArgs = javaArgs;
        if (javaPath !== undefined) inst.javaPath = javaPath;
        if (loaderType !== undefined) inst.loaderType = loaderType;
        if (backupStrategy) {
            inst.backupStrategy = backupStrategy;
            if (backupStrategy !== 'panel') inst.autoBackupEnabled = false;
        }
        if (autoBackupEnabled !== undefined) inst.autoBackupEnabled = autoBackupEnabled;
        if (autoBackupInterval !== undefined) inst.autoBackupInterval = autoBackupInterval;
        if (autoBackupMode !== undefined) inst.autoBackupMode = autoBackupMode;
        if (autoBackupIntervalHours !== undefined) inst.autoBackupIntervalHours = autoBackupIntervalHours;
        if (autoBackupIntervalMinutes !== undefined) inst.autoBackupIntervalMinutes = autoBackupIntervalMinutes;
        if (autoBackupScheduleTime !== undefined) inst.autoBackupScheduleTime = autoBackupScheduleTime;
        if (autoBackupScheduleDays !== undefined) inst.autoBackupScheduleDays = autoBackupScheduleDays;
        if (autoBackupOnlyIfPlayersOnline !== undefined) inst.autoBackupOnlyIfPlayersOnline = autoBackupOnlyIfPlayersOnline;
        if (maxBackupCount !== undefined) inst.maxBackupCount = maxBackupCount;

        saveInstances(instanceConfig);
        res.json({ success: true });
    });

    app.post('/api/instances/select', requireAuth, (req, res) => {
        const id = req.body?.id || req.body?.instanceId;
        if (!id || !instanceConfig.instances.find(i => i.id === id)) return res.status(404).json({ error: '实例不存在' });
        instanceConfig.activeInstanceId = id;
        saveInstances(instanceConfig);
        res.json({ success: true });
    });

    app.post('/api/instances/rename', requireAdmin, (req, res) => {
        const id = req.body?.id || req.body?.instanceId;
        const { name } = req.body || {};
        const inst = instanceConfig.instances.find(i => i.id === id);
        if (!inst) return res.status(404).json({ error: '实例不存在' });
        inst.name = name;
        saveInstances(instanceConfig);
        res.json({ success: true });
    });

    app.post('/api/instances/delete', requireAdmin, async (req, res) => {
        const id = req.body?.id || req.body?.instanceId;
        if (instanceConfig.instances.length <= 1) {
            return res.status(400).json({ error: '无法删除最后一个实例' });
        }

        const index = instanceConfig.instances.findIndex(i => i.id === id);
        if (index === -1) return res.status(404).json({ error: '实例不存在' });

        const state = instancesState.get(id);
        if (state && state.process) return res.status(400).json({ error: '服务器运行中，请先停止' });

        try {
            const inst = instanceConfig.instances[index];
            const absDir = path.join(BASE_DIR, inst.dir);
            await fs.remove(absDir);
            instanceConfig.instances.splice(index, 1);
            if (instanceConfig.activeInstanceId === id) {
                instanceConfig.activeInstanceId = instanceConfig.instances[0]?.id || null;
            }
            saveInstances(instanceConfig);
            instancesState.delete(id);
            if (scrollEngine) scrollEngine.unloadInstance(id);
            if (pluginLoader && pluginLoader.emitLifecycleEvent) {
                pluginLoader.emitLifecycleEvent('instanceDeleted', { instanceId: id });
            }
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // --- Java 版本管理 API ---
    const JAVA_DIR = path.join(DATA_DIR, 'java');
    const JAVA_INSTALLED_FILE = path.join(JAVA_DIR, 'installed.json');
    fs.ensureDirSync(JAVA_DIR);

    // Track active downloads for cancellation
    const activeDownloads = new Map(); // key: featureVersion or 'system_update', value: AbortController

    const readJavaInstalled = () => {
        try {
            const data = fs.readJsonSync(JAVA_INSTALLED_FILE);
            // 自动修正逻辑：修复之前可能被误识别为 Java 1 的 Java 8 (1.8) 等版本
            let changed = false;
            data.installations = data.installations.map(inst => {
                if (inst.featureVersion === 1 && inst.version.startsWith('1.')) {
                    const match = inst.version.match(/^1\.(\d+)/);
                    if (match) {
                        inst.featureVersion = parseInt(match[1]);
                        changed = true;
                    }
                }
                return inst;
            });
            if (changed) {
                console.log('[Java] Fixed legacy Java 1 entries to correct feature versions');
                writeJavaInstalled(data);
            }
            return data;
        } catch (e) { return { installations: [] }; }
    };
    const writeJavaInstalled = (data) => {
        fs.writeJsonSync(JAVA_INSTALLED_FILE, data, { spaces: 2 });
    };

    // Adoptium API base URLs for different mirrors
    const ADOPTIUM_SOURCES = {
        adoptium: 'https://api.adoptium.net/v3',
        tuna: 'https://mirrors.tuna.tsinghua.edu.cn/Adoptium',
        ghproxy: 'ghproxy' // 标记使用 GitHub 代理
    };

    /**
     * 将官方下载地址映射为国内加速或镜像源地址
     */
    const resolveJavaMirrorUrl = (originalUrl, source, featureVersion, arch, osType) => {
        if (!originalUrl || source === 'adoptium') return { url: originalUrl, mirrorUrl: null };

        if (source === 'ghproxy') {
            return { url: applyGithubProxy(originalUrl), mirrorUrl: null };
        }

        if (source === 'tuna' && ADOPTIUM_SOURCES.tuna) {
            try {
                const filename = path.basename(originalUrl);
                const imageType = originalUrl.includes('-jdk_') ? 'jdk' : 'jre';
                const mirrorBase = ADOPTIUM_SOURCES.tuna;
                const mirrorUrl = `${mirrorBase}/${featureVersion}/${imageType}/${arch}/${osType}/${filename}`;
                console.log(`[Java] Mirror URL for v${featureVersion} (${source}): ${mirrorUrl}`);
                return { url: mirrorUrl, mirrorUrl: null };
            } catch (e) {
                console.warn(`[Java] Failed to construct mirror URL: ${e.message}`);
            }
        }

        return { url: applyGithubProxy(originalUrl), mirrorUrl: null };
    };

    // GET /api/java/installed — 已安装的 Java 列表
    app.get('/api/java/installed', requireAuth, (req, res) => {
        const data = readJavaInstalled();
        res.json(data.installations);
    });

    // GET /api/java/available?source=adoptium — 可用 Java 版本
    app.get('/api/java/available', requireAuth, async (req, res) => {
        try {
            const source = req.query.source || 'adoptium';
            const baseUrl = ADOPTIUM_SOURCES[source] || ADOPTIUM_SOURCES.adoptium;
            const arch = os.arch() === 'x64' ? 'x64' : os.arch() === 'arm64' ? 'aarch64' : os.arch();
            const osType = 'linux';

            // Get available feature versions from Adoptium API
            let featureVersions = [8, 11, 17, 21, 25]; // Fallback
            let ltsVersions = [8, 11, 17, 21, 25];
            try {
                const infoUrl = `${ADOPTIUM_SOURCES.adoptium}/info/available_releases`;
                const infoResp = await axios.get(infoUrl, { timeout: 10000, headers: { 'User-Agent': MODRINTH_UA } });
                if (infoResp.data && infoResp.data.available_releases) {
                    featureVersions = infoResp.data.available_releases;
                }
                if (infoResp.data && infoResp.data.available_lts_releases) {
                    ltsVersions = infoResp.data.available_lts_releases;
                }
            } catch (e) {
                console.warn(`[Java] Failed to fetch available releases, using fallback: ${e.message}`);
            }

            // 并行拉取元数据，提高响应速度
            const results = [];
            const fetchVersionData = async (fv) => {
                const tryFetch = async (imageType) => {
                    const url = `${ADOPTIUM_SOURCES.adoptium}/assets/latest/${fv}/hotspot?architecture=${arch}&os=${osType}&image_type=${imageType}`;
                    return await axios.get(url, {
                        timeout: 30000,
                        headers: { 'User-Agent': MODRINTH_UA }
                    });
                };

                try {
                    // 优先尝试 JRE
                    let resp;
                    let typeUsed = 'jre';
                    try {
                        resp = await tryFetch('jre');
                    } catch (e) {
                        if (e.response?.status === 404) {
                            // JRE 不存在，尝试 JDK
                            resp = await tryFetch('jdk');
                            typeUsed = 'jdk';
                        } else {
                            throw e;
                        }
                    }

                    if (resp.data && resp.data.length > 0) {
                        const asset = resp.data[0];
                        const originalDownloadUrl = asset.binary?.package?.link;
                        const resolved = resolveJavaMirrorUrl(originalDownloadUrl, source, fv, arch, osType);

                        return {
                            featureVersion: fv,
                            version: asset.version?.openjdk_version || asset.version?.semver || `${fv}`,
                            releaseName: asset.release_name,
                            downloadUrl: resolved.url,
                            fallbackUrl: (source !== 'adoptium' && originalDownloadUrl !== resolved.url) ? applyGithubProxy(originalDownloadUrl) : null,
                            size: asset.binary?.package?.size || 0,
                            imageType: typeUsed,
                            vendor: asset.vendor || 'Adoptium',
                            checksum: asset.binary?.package?.checksum
                        };
                    }
                } catch (e) {
                    // Skip unavailable versions
                }
                return null;
            };

            const allResults = await Promise.all(featureVersions.map(fv => fetchVersionData(fv)));
            const finalResults = allResults.filter(r => r !== null);

            res.json({ source, results: finalResults, ltsVersions });
        } catch (e) {
            res.status(500).json({ error: '获取可用版本失败: ' + e.message });
        }
    });

    // POST /api/java/install — 下载并安装 Java
    app.post('/api/java/install', requireAdmin, async (req, res) => {
        const { featureVersion, downloadUrl, version, source, fallbackUrl } = req.body;
        if (!downloadUrl || !featureVersion) return res.status(400).json({ error: '参数不完整' });

        const id = `temurin-${featureVersion}-jre`;
        const installDir = path.join(JAVA_DIR, id);

        // Check if already installed
        const data = readJavaInstalled();
        if (data.installations.find(i => i.id === id)) {
            return res.status(400).json({ error: `Java ${featureVersion} 已安装` });
        }

        res.json({ success: true, message: '开始下载...' });

        const controller = new AbortController();
        activeDownloads.set(`java-${featureVersion}`, controller);

        const tryDownloadWithAxios = async (url, label) => {
            console.log(`[Java Install] [axios] Downloading from ${label}: ${url}`);
            io.emit('java_install_progress', { featureVersion, step: 'downloading', percent: 0, message: `正在从${label}下载...` });

            const response = await axios({
                method: 'get',
                url,
                responseType: 'stream',
                timeout: 600000,
                signal: controller.signal,
                headers: { 'User-Agent': MODRINTH_UA },
                validateStatus: (status) => status >= 200 && status < 400,
                maxRedirects: 10,
                httpAgent: new http.Agent({ timeout: 15000 }),
                httpsAgent: new https.Agent({ timeout: 15000 })
            });

            console.log(`[Java Install] [axios] Connected to ${label}, status: ${response.status}, size: ${response.headers['content-length'] || 'unknown'}`);
            return { stream: response.data, contentLength: parseInt(response.headers['content-length'] || '0', 10) };
        };

        const tryDownloadNative = async (url, label) => {
            console.log(`[Java Install] [native] Downloading from ${label}: ${url}`);
            io.emit('java_install_progress', { featureVersion, step: 'downloading', percent: 0, message: `正在从${label}下载(原生模式)...` });

            const res = await nativeHttpGet(url, {
                headers: { 'User-Agent': MODRINTH_UA },
                maxRedirects: 10,
                signal: controller.signal
            });

            console.log(`[Java Install] [native] Connected to ${label}, status: ${res.statusCode}, size: ${res.headers['content-length'] || 'unknown'}`);
            return { stream: res, contentLength: parseInt(res.headers['content-length'] || '0', 10) };
        };

        const tryDownload = async (url, label) => {
            try {
                return await tryDownloadWithAxios(url, label);
            } catch (axiosErr) {
                if (controller.signal.aborted) throw axiosErr;
                console.warn(`[Java Install] axios failed for ${label}: ${axiosErr.message}`);
                console.log(`[Java Install] Retrying with native HTTP...`);
                try {
                    return await tryDownloadNative(url, label);
                } catch (nativeErr) {
                    if (controller.signal.aborted) throw nativeErr;
                    throw new Error(`${label}下载失败(axios: ${axiosErr.message}, native: ${nativeErr.message})`);
                }
            }
        };

        // Download in background with progress
        try {
            fs.ensureDirSync(installDir);
            const tmpFile = path.join(JAVA_DIR, `${id}.tar.gz`);

            let dlResult;
            let usedUrl = downloadUrl;
            const sourceLabel = source === 'tuna' ? '清华镜像' : (source === 'ghproxy' ? 'GitHub代理' : '源站');

            let urlsToTry = [{ url: downloadUrl, label: sourceLabel }];

            if (fallbackUrl && fallbackUrl !== downloadUrl) {
                urlsToTry.push({ url: fallbackUrl, label: '备用源' });
            }

            if (downloadUrl.includes('github.com') && source !== 'tuna') {
                try {
                    const filename = path.basename(downloadUrl);
                    const imageType = downloadUrl.includes('-jdk_') ? 'jdk' : 'jre';
                    const arch = os.arch() === 'x64' ? 'x64' : os.arch() === 'arm64' ? 'aarch64' : os.arch();
                    const osType = 'linux';
                    const autoMirrorUrl = `${ADOPTIUM_SOURCES.tuna}/${featureVersion}/${imageType}/${arch}/${osType}/${filename}`;
                    if (!urlsToTry.some(u => u.url === autoMirrorUrl)) {
                        urlsToTry.push({ url: autoMirrorUrl, label: '清华镜像(自动)' });
                    }
                } catch (e) { }
            }

            if (appConfig.githubProxy && downloadUrl.includes('github.com')) {
                const proxyUrl = applyGithubProxy(downloadUrl);
                if (proxyUrl !== downloadUrl && !urlsToTry.some(u => u.url === proxyUrl)) {
                    urlsToTry.push({ url: proxyUrl, label: 'GitHub代理' });
                }
            }

            let lastError = null;
            for (let i = 0; i < urlsToTry.length; i++) {
                const { url, label } = urlsToTry[i];
                try {
                    if (i > 0) {
                        console.log(`[Java Install] Trying fallback ${i}/${urlsToTry.length - 1}: ${label}`);
                        io.emit('java_install_progress', { featureVersion, step: 'downloading', percent: 0, message: `正在尝试${label}...` });
                    }
                    dlResult = await tryDownload(url, label);
                    usedUrl = url;
                    lastError = null;
                    break;
                } catch (err) {
                    if (controller.signal.aborted) throw err;
                    lastError = err;
                    console.warn(`[Java Install] ${label} failed: ${err.message}`);
                }
            }

            if (!dlResult) {
                const failedSources = urlsToTry.map(u => `[${u.label}]`).join(', ');
                throw new Error(`所有下载源均失败(${failedSources}): ${lastError?.message || '未知错误'}`);
            }

            const totalBytes = dlResult.contentLength;
            let downloadedBytes = 0;

            const writer = fs.createWriteStream(tmpFile);
            let lastUpdateTime = Date.now();
            let lastDownloadedBytes = 0;

            dlResult.stream.on('data', (chunk) => {
                downloadedBytes += chunk.length;
                const now = Date.now();
                if (now - lastUpdateTime >= 1000) {
                    const speed = (downloadedBytes - lastDownloadedBytes) / ((now - lastUpdateTime) / 1000);
                    lastUpdateTime = now;
                    lastDownloadedBytes = downloadedBytes;

                    if (totalBytes > 0) {
                        const percent = Math.round((downloadedBytes / totalBytes) * 80); // 80% for download
                        io.emit('java_install_progress', {
                            featureVersion, step: 'downloading', percent,
                            message: `下载中... ${(downloadedBytes / 1024 / 1024).toFixed(1)}MB / ${(totalBytes / 1024 / 1024).toFixed(1)}MB`,
                            speed: speed
                        });
                    }
                }
            });
            await pipeline(
                dlResult.stream,
                writer,
                { signal: controller.signal }
            );

            io.emit('java_install_progress', { featureVersion, step: 'extracting', percent: 85, message: '正在解压...' });

            // Extract
            const { execSync } = require('child_process');
            execSync(`tar -xzf "${tmpFile}" -C "${installDir}" --strip-components=1`, { timeout: 120000 });

            // Clean up archive
            await fs.remove(tmpFile);

            // Detect java binary path
            const javaBin = path.join(installDir, 'bin', 'java');

            // Make executable
            try { execSync(`chmod +x "${javaBin}"`); } catch (e) { }

            // Verify
            const detectedVer = await checkJavaVersion(javaBin);

            // Save to installed.json
            data.installations.push({
                id,
                version: detectedVer !== 'Not Installed' ? detectedVer : (version || `${featureVersion}`),
                vendor: 'Eclipse Temurin',
                featureVersion,
                path: installDir,
                javaPath: javaBin,
                source: source || 'adoptium',
                installedAt: new Date().toISOString()
            });
            writeJavaInstalled(data);

            io.emit('java_install_progress', { featureVersion, step: 'done', percent: 100, message: `安装完成! (${detectedVer})` });

        } catch (e) {
            if (e.name === 'AbortError' || e.code === 'ERR_CANCELED' || (controller && controller.signal.aborted)) {
                console.log(`[Java Install] Cancelled: ${featureVersion}`);
                io.emit('java_install_progress', { featureVersion, step: 'error', percent: 0, message: '已取消更新' });
            } else {
                console.error('[Java Install Error]', e);
                io.emit('java_install_progress', { featureVersion, step: 'error', percent: 0, message: '安装失败: ' + e.message });
            }
            // Cleanup on failure or cancel
            try { await fs.remove(installDir); } catch (cleanErr) { }
            try { await fs.remove(path.join(JAVA_DIR, `${id}.tar.gz`)); } catch (cleanErr) { }
        } finally {
            activeDownloads.delete(`java-${featureVersion}`);
        }
    });

    // POST /api/java/install/cancel
    app.post('/api/java/install/cancel', requireAdmin, (req, res) => {
        const { featureVersion } = req.body;
        const key = `java-${featureVersion}`;
        if (activeDownloads.has(key)) {
            activeDownloads.get(key).abort();
            activeDownloads.delete(key);
            res.json({ success: true, message: '已取消' });
        } else {
            res.status(404).json({ error: '没有正在进行的任务' });
        }
    });

    // POST /api/java/remove — 删除已安装的 Java
    app.post('/api/java/remove', requireAdmin, async (req, res) => {
        const { id } = req.body;
        if (!id) return res.status(400).json({ error: '参数不完整' });

        const data = readJavaInstalled();
        const idx = data.installations.findIndex(i => i.id === id);
        if (idx === -1) return res.status(404).json({ error: '未找到该 Java 版本' });

        const installation = data.installations[idx];

        // Prevent removal if in use (check later for multi-instance)
        try {
            await fs.remove(installation.path);
        } catch (e) {
            return res.status(500).json({ error: '删除目录失败: ' + e.message });
        }

        data.installations.splice(idx, 1);
        writeJavaInstalled(data);
        res.json({ success: true });
    });

    // POST /api/java/add-local — 添加本地 Java 路径
    app.post('/api/java/add-local', requireAdmin, async (req, res) => {
        try {
            const { javaPath: localPath } = req.body || {};
            if (!localPath) return res.status(400).json({ error: '参数不完整' });

            const detectedVer = await checkJavaVersion(localPath);
            if (detectedVer === 'Not Installed') {
                return res.status(400).json({ error: '指定路径无法运行 Java: ' + localPath });
            }

            // Parse feature version from detected version (handles 1.8 -> 8, 11 -> 11)
            const fvMatch = detectedVer.match(/^(\d+)(?:\.(\d+))?/);
            let featureVersion = 0;
            if (fvMatch) {
                const major = parseInt(fvMatch[1]);
                const minor = fvMatch[2] ? parseInt(fvMatch[2]) : 0;
                featureVersion = (major === 1 && minor > 0) ? minor : major;
            }

            const id = `local-${Date.now()}`;
            const data = readJavaInstalled();

            // Prevent duplicate paths
            if (data.installations.find(i => i.javaPath === localPath)) {
                return res.status(400).json({ error: '该路径已添加' });
            }

            data.installations.push({
                id,
                version: detectedVer,
                vendor: 'Local',
                featureVersion,
                path: path.dirname(path.dirname(localPath)), // assume bin/java
                javaPath: localPath,
                source: 'local',
                installedAt: new Date().toISOString()
            });
            writeJavaInstalled(data);
            res.json({ success: true, version: detectedVer });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // GET /api/java/detect — 检测系统 Java
    app.get('/api/java/detect', requireAuth, async (req, res) => {
        const systemVer = await checkJavaVersion('java');
        const { execSync } = require('child_process');
        let systemPath = '';
        try {
            systemPath = execSync('which java 2>/dev/null', { encoding: 'utf8' }).trim().split('\n')[0];
        } catch (e) { }
        res.json({ version: systemVer, path: systemPath });
    });

    // GET /api/java/sources — 获取可用下载源列表
    app.post('/api/probe-url', requireAdmin, async (req, res) => {
        const { url } = req.body;
        if (!url) return res.status(400).json({ error: '缺少 URL' });
        try {
            const resp = await axios.head(url, {
                timeout: 10000,
                headers: { 'User-Agent': MODRINTH_UA },
                maxRedirects: 5
            });
            res.json({ accessible: resp.status >= 200 && resp.status < 400, status: resp.status, size: parseInt(resp.headers['content-length'] || '0', 10) });
        } catch (e) {
            res.json({ accessible: false, status: e.response?.status || 0, error: e.message });
        }
    });

    app.get('/api/java/sources', requireAuth, (req, res) => {
        res.json([
            { id: 'adoptium', name: 'Adoptium (Official)', url: ADOPTIUM_SOURCES.adoptium },
            { id: 'tuna', name: '清华大学镜像', url: ADOPTIUM_SOURCES.tuna },
            { id: 'ghproxy', name: 'GitHub 代理加速 (推荐)', url: appConfig.githubProxy || 'Mirror' }
        ]);
    });

    app.get('/api/java/diagnose', requireAuth, async (req, res) => {
        const results = {};
        const arch = os.arch() === 'x64' ? 'x64' : os.arch() === 'arm64' ? 'aarch64' : os.arch();
        const osType = 'linux';
        const fv = 17;

        results.system = { arch, os: osType, nodeVersion: process.version, platform: process.platform };
        results.paths = { BASE_DIR, DATA_DIR, JAVA_DIR: path.join(DATA_DIR, 'java') };

        const testUrl = async (label, url) => {
            const r = { url, axios: null, native: null };
            try {
                const resp = await axios.head(url, { timeout: 10000, headers: { 'User-Agent': MODRINTH_UA }, maxRedirects: 5 });
                r.axios = { ok: true, status: resp.status, size: parseInt(resp.headers['content-length'] || '0', 10) };
            } catch (e) {
                r.axios = { ok: false, status: e.response?.status || 0, error: e.message };
            }
            try {
                const resp = await nativeHttpGet(url, { method: 'HEAD', headers: { 'User-Agent': MODRINTH_UA }, connectTimeout: 10000, maxRedirects: 5 });
                r.native = { ok: true, status: resp.statusCode, size: parseInt(resp.headers['content-length'] || '0', 10) };
                resp.resume();
            } catch (e) {
                r.native = { ok: false, error: e.message };
            }
            return r;
        };

        try {
            results.adoptiumApi = await testUrl('Adoptium API', `${ADOPTIUM_SOURCES.adoptium}/info/available_releases`);
        } catch (e) { results.adoptiumApi = { error: e.message }; }

        try {
            const assetUrl = `${ADOPTIUM_SOURCES.adoptium}/assets/latest/${fv}/hotspot?architecture=${arch}&os=${osType}&image_type=jre`;
            const assetResp = await axios.get(assetUrl, { timeout: 15000, headers: { 'User-Agent': MODRINTH_UA } });
            if (assetResp.data && assetResp.data[0]) {
                const originalUrl = assetResp.data[0].binary?.package?.link;
                const filename = path.basename(originalUrl);
                const imageType = originalUrl.includes('-jdk_') ? 'jdk' : 'jre';
                const mirrorUrl = `${ADOPTIUM_SOURCES.tuna}/${fv}/${imageType}/${arch}/${osType}/${filename}`;

                results.originalUrl = originalUrl;
                results.mirrorUrl = mirrorUrl;
                results.tunaMirror = await testUrl('清华镜像', mirrorUrl);
                results.githubDirect = await testUrl('GitHub', originalUrl);

                if (appConfig.githubProxy) {
                    const proxyUrl = applyGithubProxy(originalUrl);
                    if (proxyUrl !== originalUrl) {
                        results.githubProxy = { proxy: appConfig.githubProxy, proxyUrl };
                        results.githubProxyTest = await testUrl('GitHub代理', proxyUrl);
                    }
                }
            }
        } catch (e) {
            results.assetFetchError = e.message;
        }

        res.json(results);
    });


    // 检查插件更新服务 (由插件开发者决定更新地址，非统一商店)
    app.get('/api/plugins/check-update', requirePermission('panel.plugins'), async (req, res) => {
        const { pluginId } = req.query;
        if (!pluginId) {
            return res.status(400).json({ error: '缺少插件 ID' });
        }

        const manifest = pluginLoader.getPluginManifest(pluginId);
        if (!manifest) {
            return res.status(404).json({ error: '未找到该插件' });
        }

        const updateUrl = manifest.updateUrl || manifest.updateCheckUrl;
        if (!updateUrl) {
            return res.status(400).json({ error: '该插件未配置更新查询地址 (updateUrl)' });
        }

        try {
            const response = await axios.get(updateUrl, { timeout: 5000 });
            const data = response.data;
            if (!data || !data.version) {
                return res.status(400).json({ error: '更新接口返回的格式不正确' });
            }

            res.json({
                currentVersion: manifest.version,
                latestVersion: data.version,
                downloadUrl: data.downloadUrl || data.url,
                changelog: data.changelog || data.description || ''
            });
        } catch (e) {
            res.status(500).json({ error: '获取更新失败: ' + e.message });
        }
    });

    // 远程执行插件更新/升级安装
    app.post('/api/plugins/update-remote', requirePermission('panel.plugins'), async (req, res) => {
        const { pluginId, downloadUrl } = req.body;
        if (!pluginId || !downloadUrl) {
            return res.status(400).json({ error: '缺少必要参数 (pluginId 或 downloadUrl)' });
        }

        const tempZipPath = path.join(PLUGINS_DIR, `_update_${pluginId}_${Date.now()}.zip`);
        try {
            // 下载 ZIP 文件到临时目录
            const response = await axios({
                method: 'get',
                url: downloadUrl,
                responseType: 'stream'
            });

            const writer = fs.createWriteStream(tempZipPath);
            response.data.pipe(writer);

            await new Promise((resolve, reject) => {
                writer.on('finish', resolve);
                writer.on('error', reject);
            });

            // 执行新版本热安装（install 内部会先卸载旧实例、备份并恢复 data/ 目录，再热加载）
            const manifest = await pluginLoader.install(tempZipPath);

            // 清理下载的 ZIP 压缩包
            await fs.remove(tempZipPath);

            res.json({ success: true, plugin: manifest });
        } catch (e) {
            if (fs.existsSync(tempZipPath)) {
                try { await fs.remove(tempZipPath); } catch (err) {}
            }
            console.error('Failed to update plugin remotely:', e);
            res.status(500).json({ error: '远程插件更新失败: ' + e.message });
        }
    });

    // --- Plugin System API ---
    app.get('/api/plugins/list', requirePermission('panel.plugins'), (req, res) => {
        const lang = req.query.lang || 'zh';
        const list = pluginLoader.getPluginList().map(p => ({
            ...p,
            name: PluginLoader.getLocalizedValue(p.name, lang),
            description: PluginLoader.getLocalizedValue(p.description, lang)
        }));
        res.json(list);
    });

    app.post('/api/plugins/enable', requirePermission('panel.plugins'), async (req, res) => {
        try {
            const { pluginId } = req.body;
            if (!pluginId) return res.status(400).json({ error: '缺少插件 ID' });
            await pluginLoader.enable(pluginId);
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/plugins/disable', requirePermission('panel.plugins'), async (req, res) => {
        try {
            const { pluginId } = req.body;
            if (!pluginId) return res.status(400).json({ error: '缺少插件 ID' });
            await pluginLoader.disable(pluginId);
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    const pluginUpload = multer({ dest: path.join(DATA_DIR, 'tmp_uploads') });
    app.post('/api/plugins/upload', requirePermission('panel.plugins'), pluginUpload.single('plugin'), async (req, res) => {
        try {
            if (!req.file) return res.status(400).json({ error: '未收到文件' });
            const analysis = await pluginLoader.analyzePlugin(req.file.path);

            // Cleanup the original upload file, we keep the tempDir from analysis if it exists
            try { await fs.remove(req.file.path); } catch (e) { }

            res.json({
                success: true,
                analysis: {
                    manifest: analysis.manifest,
                    existing: analysis.existing,
                    isUpdate: analysis.isUpdate,
                    tempDir: analysis.tempDir,
                    finalDir: analysis.finalDir
                }
            });
        } catch (e) {
            if (req.file) try { await fs.remove(req.file.path); } catch (e2) { }
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/plugins/install-confirm', requirePermission('panel.plugins'), async (req, res) => {
        try {
            const { tempDir, finalDir } = req.body;
            if (!tempDir || !finalDir) return res.status(400).json({ error: '缺少安装信息' });

            const normalizedPluginsDir = path.resolve(PLUGINS_DIR);
            const resolvedFinalDir = path.resolve(finalDir);
            const resolvedTempDir = path.resolve(tempDir);
            if (!isPathInside(resolvedFinalDir, normalizedPluginsDir) || resolvedFinalDir === normalizedPluginsDir) {
                return res.status(400).json({ error: '非法的安装路径' });
            }
            if (!isPathInside(resolvedTempDir, normalizedPluginsDir) || resolvedTempDir === normalizedPluginsDir) {
                return res.status(400).json({ error: '非法的临时路径' });
            }

            const manifest = await pluginLoader.install(finalDir);

            if (tempDir && fs.existsSync(tempDir)) {
                try { await fs.remove(tempDir); } catch (e) { }
            }

            res.json({ success: true, plugin: manifest });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/plugins/uninstall', requirePermission('panel.plugins'), async (req, res) => {
        try {
            const { pluginId } = req.body;
            if (!pluginId) return res.status(400).json({ error: '缺少插件 ID' });
            await pluginLoader.uninstall(pluginId);
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/plugins/export/:pluginId', requirePermission('panel.plugins'), async (req, res) => {
        const { pluginId } = req.params;
        const pluginPath = path.join(PLUGINS_DIR, pluginId);
        if (!fs.existsSync(pluginPath)) {
            return res.status(404).json({ error: '插件不存在' });
        }

        try {
            res.attachment(`${pluginId}.zip`);
            const archive = archiver('zip', { zlib: { level: 9 } });
            archive.on('error', (err) => {
                console.error('Archive error:', err);
                if (!res.headersSent) res.status(500).send(err.message);
            });
            archive.pipe(res);
            archive.directory(pluginPath, false);
            await archive.finalize();
        } catch (e) {
            console.error('Export error:', e);
            if (!res.headersSent) res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/plugins/:pluginId/manifest', requireAuth, (req, res) => {
        const manifest = pluginLoader.getPluginManifest(req.params.pluginId);
        if (!manifest) return res.status(404).json({ error: '插件不存在' });
        res.json(manifest);
    });

    app.get('/api/plugins/:pluginId/component/:componentName', requireAuth, (req, res) => {
        const components = pluginLoader.getComponents();
        const comp = components[req.params.componentName];
        if (!comp || comp.pluginId !== req.params.pluginId) {
            return res.status(404).json({ error: '组件不存在' });
        }
        res.setHeader('Content-Type', 'application/javascript');
        res.sendFile(comp.path);
    });

    app.get('/api/plugins/sidebar-items', requireAuth, (req, res) => {
        res.json(pluginLoader.getSidebarItems());
    });

    app.get('/api/plugins/components', requireAuth, (req, res) => {
        res.json(pluginLoader.getComponents());
    });

    app.get('/api/plugins/dashboard-cards', requireAuth, (req, res) => {
        res.json(pluginLoader.getDashboardCards());
    });
    
    app.get('/api/plugins/translations', requireAuth, (req, res) => {
        res.json(pluginLoader.getTranslations());
    });

    app.get('/api/plugins/permissions', requireAuth, (req, res) => {
        res.json(PluginLoader.getKnownPermissions());
    });

    app.get('/api/plugins/status', requireAuth, (req, res) => {
        const pluginId = req.query.pluginId;
        res.json(pluginLoader.getPluginStatus(pluginId));
    });

    app.get('/api/plugins/settings', requirePermission('panel.plugins'), (req, res) => {
        const pluginId = req.query.pluginId;
        res.json(pluginLoader.getPluginSettings(pluginId));
    });

    app.post('/api/plugins/settings', requirePermission('panel.plugins'), (req, res) => {
        try {
            const { pluginId, values } = req.body;
            if (!pluginId) return res.status(400).json({ error: '缺少插件 ID' });
            if (!values || typeof values !== 'object') return res.status(400).json({ error: '缺少设置值' });
            const result = pluginLoader.updatePluginSettings(pluginId, values);
            if (result === false) return res.status(404).json({ error: '插件设置未注册或插件不存在' });
            if (result && result.success === false) return res.status(400).json({ error: result.error || '设置值无效' });
            res.json({ success: true, values: result && result.values ? result.values : undefined });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/plugins/version', requireAuth, (req, res) => {
        res.json({ version: PluginLoader.API_VERSION || '2.1.0' });
    });



    // 5. Voicechat Config API (智能多路径嗅探与默认模板适配)
    const findVoicechatConfig = (instDir) => {
        const candidates = [
            path.join(instDir, 'config', 'voicechat', 'voicechat-server.properties'),
            path.join(instDir, 'config', 'voicechat', 'voicechat.properties'),
            path.join(instDir, 'config', 'voicechat.properties'),
            path.join(instDir, 'plugins', 'voicechat', 'voicechat-server.properties'),
            path.join(instDir, 'plugins', 'voicechat', 'voicechat.properties'),
            path.join(instDir, 'plugins', 'SimpleVoiceChat', 'voicechat-server.properties'),
            path.join(instDir, 'config', 'voicechat-server.properties')
        ];
        for (const p of candidates) {
            if (fs.existsSync(p)) {
                return { fullPath: p, relativePath: path.relative(instDir, p), exists: true };
            }
        }
        const defaultPath = path.join(instDir, 'config', 'voicechat', 'voicechat-server.properties');
        return { fullPath: defaultPath, relativePath: 'config/voicechat/voicechat-server.properties', exists: false };
    };

    const DEFAULT_VOICECHAT_PROPERTIES = `# Simple Voice Chat server config
port=24454
bind_address=
max_voice_distance=48.0
whisper_distance=24.0
codec=VOIP
mtu_size=1024
tcp_rate_limit=16
keep_alive=1000
enable_groups=true
voice_host=
allow_recording=true
spectator_interaction=false
spectator_player_possession=false
force_voice_chat=false
login_timeout=10000
broadcast_range=-1.0
allow_pings=true
use_natives=true
threaded_server_support=false
`;

    // 检查 Voicechat 是否真实存在于实例中
    const checkVoicechatInstalled = (instDir, loaderType) => {
        const isVanilla = loaderType === 'vanilla';
        const isPluginServer = ['paper', 'purpur', 'spigot', 'bukkit', 'bungeecord', 'velocity', 'folia'].includes(loaderType);
        const isModServer = ['fabric', 'forge', 'neoforge', 'quilt'].includes(loaderType);

        let hasJar = false;
        // 1. 检查 mods 目录
        const modsDir = path.join(instDir, 'mods');
        if (fs.existsSync(modsDir)) {
            try {
                const modFiles = fs.readdirSync(modsDir).map(f => f.toLowerCase());
                if (modFiles.some(f => f.includes('voicechat') || f.includes('voice-chat') || f.includes('voice_chat'))) {
                    hasJar = true;
                }
            } catch (_) {}
        }
        // 2. 检查 plugins 目录
        const pluginsDir = path.join(instDir, 'plugins');
        if (fs.existsSync(pluginsDir)) {
            try {
                const pluginFiles = fs.readdirSync(pluginsDir).map(f => f.toLowerCase());
                if (pluginFiles.some(f => f.includes('voicechat') || f.includes('voice-chat') || f.includes('voice_chat'))) {
                    hasJar = true;
                }
            } catch (_) {}
        }

        return { hasJar, isVanilla, isPluginServer, isModServer };
    };

    app.get('/api/voicechat/config', requireAuth, withInstance, async (req, res) => {
        try {
            const inst = (instanceConfig.instances || []).find(i => i.id === req.instanceId) || {};
            const loaderType = (inst.loaderType || '').toLowerCase();
            const { hasJar, isVanilla, isPluginServer, isModServer } = checkVoicechatInstalled(req.instDir, loaderType);
            const fileInfo = findVoicechatConfig(req.instDir);

            // 只要存在实际安装的 jar，或者存在实际配置文件，就判定为可用
            const hasVoicechat = hasJar || fileInfo.exists;

            let content = '';
            if (fileInfo.exists) {
                content = await fs.readFile(fileInfo.fullPath, 'utf8');
            } else {
                content = DEFAULT_VOICECHAT_PROPERTIES;
            }
            res.json({
                content,
                filePath: fileInfo.relativePath,
                exists: fileInfo.exists,
                hasVoicechat,
                isVanilla,
                isPluginServer,
                isModServer,
                loaderType
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/voicechat/save', requireAuth, withInstance, async (req, res) => {
        try {
            const { content, filePath } = req.body;
            let targetFile;
            if (filePath && typeof filePath === 'string' && !filePath.includes('..')) {
                targetFile = path.resolve(req.instDir, filePath);
                if (!targetFile.startsWith(req.instDir)) {
                    return res.status(403).json({ error: '非法文件路径' });
                }
            } else {
                targetFile = findVoicechatConfig(req.instDir).fullPath;
            }
            await fs.ensureDir(path.dirname(targetFile));
            await fs.writeFile(targetFile, content !== undefined ? content : '', 'utf8');
            res.json({
                success: true,
                filePath: path.relative(req.instDir, targetFile)
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // --- 面板设置 API (新增) ---

    // 1. 获取面板配置
    app.get('/api/panel/config', requireAuth, (req, res) => {
        try {
            // 返回配置,但脱敏处理 secret
            const config = { ...appConfig };
            config.host = config.host || '0.0.0.0';
            config.lanIps = getNetworkAddresses();
            if (config.secret) {
                config.secret = config.secret.substring(0, 4) + '****' + config.secret.substring(config.secret.length - 4);
            }
            // sessionSecret 不返回给前端，或者是脱敏返回
            if (config.sessionSecret) {
                config.sessionSecret = '***HIDDEN***';
            }
            // 远程调试令牌仅通过专用的 panel.settings 权限接口返回
            delete config.remoteDebugToken;
            delete config.remoteDebugEnabled;
            res.json(config);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // 2. 获取可用 JAR 文件列表
    app.get('/api/panel/jars', requireAuth, withInstance, (req, res) => {
        try {
            const files = fs.readdirSync(req.instDir);
            const jars = files.filter(f => f.toLowerCase().endsWith('.jar'));
            res.json(jars);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // --- 5. Setup & Installation Helper ---

    // 同时请求主地址与镜像地址（如 Mojang 官方 + BMCLAPI），采用最先返回的流并取消其余请求
    const requestFirstDownloadResponse = (urls, headers = {}) => new Promise((resolve, reject) => {
        if (!urls.length) {
            reject(new Error('没有可用的下载地址'));
            return;
        }
        const cancelSources = [];
        let remaining = urls.length;
        let settled = false;
        let lastError = null;
        const cancelOthers = (winnerIdx) => {
            cancelSources.forEach((source, idx) => {
                if (idx !== winnerIdx) {
                    try { source.cancel('mirror-race-loser'); } catch (_) {}
                }
            });
        };
        urls.forEach((candidateUrl, idx) => {
            const source = axios.CancelToken.source();
            cancelSources.push(source);
            axios({
                url: candidateUrl,
                method: 'GET',
                responseType: 'stream',
                headers: { ...headers, 'Accept-Encoding': 'identity' },
                timeout: 30000,
                cancelToken: source.token
            }).then(resp => {
                if (settled) {
                    try { resp.data.destroy(); } catch (_) {}
                    return;
                }
                settled = true;
                cancelOthers(idx);
                resolve({ response: resp, url: candidateUrl });
            }).catch(err => {
                lastError = err;
                remaining--;
                if (!settled && remaining === 0) {
                    settled = true;
                    reject(lastError);
                }
            });
        });
    });

    const downloadWithProgress = async (instanceId, url, targetPath, options = {}) => {
        const {
            stepText = '正在下载文件...',
            headers = {},
            weightPercent = [10, 90],
            fallbackUrls = [],
            sha1 = null,
            size = null,
            retries = 3
        } = options;
        const [startPercent, endPercent] = weightPercent;
        const fileName = path.basename(targetPath);
        const maxAttempts = Math.max(1, retries);
        const expectedSize = typeof size === 'number' && size > 0 ? size : null;
        const candidateUrls = getDownloadCandidateUrls(url, fallbackUrls);
        let lastError = null;

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            const attemptStepText = attempt === 1 ? stepText : `${stepText}（重试 ${attempt - 1}/${maxAttempts - 1}）`;
            updateSetupProgress(instanceId, {
                isInstalling: true,
                step: 'downloading',
                stepText: attemptStepText,
                fileName,
                processedSize: 0,
                totalSize: expectedSize || 0,
                speed: 0,
                percent: startPercent,
                error: null
            });

            try {
                const { response, url: usedUrl } = await requestFirstDownloadResponse(candidateUrls, headers);
                console.log(`[Download] ${fileName} via ${usedUrl}`);

                const headerSize = parseInt(response.headers['content-length'] || 0, 10);
                const totalSize = headerSize || expectedSize || 0;
                let processedSize = 0;
                let lastTime = Date.now();
                let lastBytes = 0;
                let currentSpeed = 0;
                const writer = fs.createWriteStream(targetPath);

                await new Promise((resolve, reject) => {
                    let settled = false;
                    const finish = (err) => {
                        if (settled) return;
                        settled = true;
                        if (err) reject(err);
                        else resolve();
                    };

                    response.data.on('data', chunk => {
                        processedSize += chunk.length;
                        const now = Date.now();
                        const elapsed = now - lastTime;
                        if (elapsed >= 300) {
                            const diffBytes = processedSize - lastBytes;
                            currentSpeed = Math.round((diffBytes / (elapsed / 1000)));
                            lastTime = now;
                            lastBytes = processedSize;

                            const downloadRatio = totalSize > 0 ? Math.min(1, processedSize / totalSize) : 0;
                            const percent = Math.min(endPercent, Math.round(startPercent + downloadRatio * (endPercent - startPercent)));

                            updateSetupProgress(instanceId, {
                                isInstalling: true,
                                step: 'downloading',
                                stepText: attemptStepText,
                                fileName,
                                processedSize,
                                totalSize,
                                speed: currentSpeed,
                                percent
                            });
                        }
                    });

                    response.data.on('error', err => {
                        try { writer.destroy(); } catch (_) {}
                        finish(err);
                    });

                    writer.on('error', err => {
                        try { response.data.destroy(); } catch (_) {}
                        finish(err);
                    });

                    writer.on('finish', () => {
                        updateSetupProgress(instanceId, {
                            isInstalling: true,
                            step: 'downloading',
                            stepText: '下载完成，正在校验文件...',
                            fileName,
                            processedSize: totalSize > 0 ? totalSize : processedSize,
                            totalSize: totalSize > 0 ? totalSize : processedSize,
                            speed: 0,
                            percent: endPercent
                        });
                        finish();
                    });

                    response.data.pipe(writer);
                });

                if (expectedSize && processedSize !== expectedSize) {
                    throw new Error(`文件大小校验失败（期望 ${expectedSize} 字节，实际 ${processedSize} 字节）`);
                }
                if (sha1) {
                    const actualSha1 = await sha1File(targetPath);
                    if (actualSha1.toLowerCase() !== String(sha1).toLowerCase()) {
                        throw new Error(`文件校验失败（SHA1 不匹配：${actualSha1}）`);
                    }
                }
                return;
            } catch (err) {
                lastError = err;
                try {
                    if (fs.existsSync(targetPath)) await fs.remove(targetPath);
                } catch (_) {}

                if (attempt < maxAttempts) {
                    console.warn(`[Download] ${fileName} 下载失败 (${attempt}/${maxAttempts}): ${err.message}，准备重试`);
                    updateSetupProgress(instanceId, {
                        isInstalling: true,
                        step: 'downloading',
                        stepText: `${stepText}（网络波动，即将重试 ${attempt}/${maxAttempts - 1}）`,
                        processedSize: 0,
                        totalSize: expectedSize || 0,
                        speed: 0,
                        percent: startPercent,
                        error: null
                    });
                    await new Promise(r => setTimeout(r, 700 * attempt));
                    continue;
                }
            }
        }

        updateSetupProgress(instanceId, {
            isInstalling: false,
            step: 'error',
            stepText: '下载失败: ' + (lastError ? lastError.message : '未知网络错误'),
            error: lastError ? lastError.message : '未知网络错误'
        });
        throw lastError || new Error('下载失败');
    };

    app.get('/api/setup/progress', requireAuth, withInstance, (req, res) => {
        res.json(getSetupProgress(req.instanceId));
    });

    app.get('/api/setup/status', requireAuth, withInstance, (req, res) => {
        const { instanceId } = req;
        try {
            const isSetup = isInstanceSetup(instanceId);
            res.json({ isSetup, progress: getSetupProgress(instanceId) });
        } catch (e) {
            res.json({ isSetup: false, progress: getSetupProgress(instanceId) });
        }
    });

    app.post('/api/setup/reinstall', requireAuth, withInstance, async (req, res) => {
        const { instDir, instState, instanceId } = req;
        try {
            if (instState.process) {
                instState.process.kill();
                instState.process = null;
                instState.status = 'stopped';
                io.emit(`status:${instanceId}`, { isRunning: false, status: 'stopped' });
            }

            setupProgressMap.delete(instanceId);

            const files = fs.readdirSync(instDir);
            for (const f of files) {
                await fs.remove(path.join(instDir, f));
            }

            // 3. 更新配置
            appConfig.isSetup = false;
            fs.writeJsonSync(CONFIG_FILE, appConfig, { spaces: 2 });

            io.emit('system_stats', { isSetup: false });
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // --- Fabric Meta 请求增强：超时、多源容灾、重试与缓存，避免外部接口波动导致 500 ---
    const FABRIC_META_HOSTS = [
        'https://meta.fabricmc.net',
        'https://bmclapi2.bangbang93.com/fabric-meta'
    ];
    let fabricMetaPreferredHost = 0;
    const fabricMetaCache = new Map();
    const fetchFabricMetaJson = async (endpointPath, cacheKey, ttlMs = 10 * 60 * 1000, validator = Array.isArray) => {
        const isValid = typeof validator === 'function' ? validator : Array.isArray;
        const now = Date.now();
        const cached = fabricMetaCache.get(cacheKey);
        if (cached && (now - cached.time) < ttlMs) return cached.data;

        let lastError = null;
        for (let round = 1; round <= 2; round++) {
            const orderedHosts = [
                ...FABRIC_META_HOSTS.slice(fabricMetaPreferredHost),
                ...FABRIC_META_HOSTS.slice(0, fabricMetaPreferredHost)
            ];
            for (const host of orderedHosts) {
                const url = `${host}${endpointPath}`;
                try {
                    const resp = await axios.get(url, {
                        timeout: 8000,
                        headers: {
                            'User-Agent': `Mozilla/5.0 (compatible; 4YPanel/${APP_VERSION}; +https://github.com/4YStudio/4YPanel)`,
                            'Accept': 'application/json'
                        }
                    });
                    if (!isValid(resp.data)) {
                        throw new Error('Fabric Meta 返回格式异常');
                    }
                    const hostIdx = FABRIC_META_HOSTS.indexOf(host);
                    if (hostIdx >= 0) fabricMetaPreferredHost = hostIdx;
                    fabricMetaCache.set(cacheKey, { time: Date.now(), data: resp.data });
                    return resp.data;
                } catch (e) {
                    lastError = e;
                    console.warn(`[FabricMeta] 请求失败 (第 ${round} 轮, ${host}): ${endpointPath} - ${e.message}`);
                }
            }
            if (round < 2) await new Promise(r => setTimeout(r, 400));
        }
        if (cached && isValid(cached.data)) {
            console.warn(`[FabricMeta] 使用过期缓存兜底: ${cacheKey}`);
            return cached.data;
        }
        throw lastError || new Error('Fabric Meta 请求失败');
    };
    const fetchFabricGameVersions = async () => {
        const data = await fetchFabricMetaJson('/v2/versions/game', 'fabric:game');
        return data.filter(v => v.stable).map(v => v.version);
    };
    const fetchFabricLoaderVersions = async (gameVersion) => {
        if (!gameVersion) return [];
        const encoded = encodeURIComponent(String(gameVersion));
        const data = await fetchFabricMetaJson(
            `/v2/versions/loader/${encoded}`,
            `fabric:loader:${gameVersion}`,
            5 * 60 * 1000
        );
        return [...new Set(data.map(v => v && v.loader && v.loader.version).filter(Boolean))];
    };
    const fetchFabricServerProfile = async (gameVersion, loaderVersion) => {
        if (!gameVersion || !loaderVersion) throw new Error('缺少 Fabric 版本信息');
        const encodedGame = encodeURIComponent(String(gameVersion));
        const encodedLoader = encodeURIComponent(String(loaderVersion));
        return fetchFabricMetaJson(
            `/v2/versions/loader/${encodedGame}/${encodedLoader}/server/json`,
            `fabric:server:${gameVersion}:${loaderVersion}`,
            30 * 60 * 1000,
            data => !!(data && typeof data === 'object' && Array.isArray(data.libraries) && typeof data.mainClass === 'string')
        );
    };

    app.get('/api/setup/versions/mc', requireAuth, async (req, res) => {
        const loaderType = req.query.loaderType || 'fabric';
        try {
            if (loaderType === 'forge') {
                const versions = await fetchForgeMcVersions();
                return res.json(versions);
            } else if (loaderType === 'neoforge') {
                const versions = await fetchNeoForgeMcVersions();
                return res.json(versions);
            } else if (loaderType === 'paper') {
                const versions = await fetchPaperMcVersions();
                return res.json(versions);
            } else if (loaderType === 'purpur') {
                const versions = await fetchPurpurMcVersions();
                return res.json(versions);
            } else if (loaderType === 'vanilla') {
                const versions = await fetchVanillaMcVersions();
                return res.json(versions);
            } else {
                return res.json(await fetchFabricGameVersions());
            }
        } catch (e) {
            console.error(`[Setup] 获取 ${loaderType} MC版本列表失败:`, e.message);
            res.status(500).json({ error: `Failed to fetch MC versions: ${e.message}` });
        }
    });

    app.get('/api/setup/versions/loader/:gameVersion', requireAuth, async (req, res) => {
        const loaderType = req.query.loaderType || 'fabric';
        const gameVersion = req.params.gameVersion;
        try {
            if (loaderType === 'forge') {
                const versions = await fetchForgeVersions(gameVersion);
                return res.json(versions);
            } else if (loaderType === 'neoforge') {
                const versions = await fetchNeoForgeVersions(gameVersion);
                return res.json(versions);
            } else if (loaderType === 'paper') {
                const builds = await fetchPaperBuilds(gameVersion);
                return res.json(builds);
            } else if (loaderType === 'purpur') {
                const builds = await fetchPurpurBuilds(gameVersion);
                return res.json(builds);
            } else if (loaderType === 'vanilla') {
                return res.json(['standard']);
            } else {
                return res.json(await fetchFabricLoaderVersions(gameVersion));
            }
        } catch (e) {
            console.error(`[Setup] 获取 ${loaderType} 加载器版本失败:`, e.message);
            res.status(500).json({ error: `Failed to fetch ${loaderType} versions: ${e.message}` });
        }
    });

    app.post('/api/setup/install', requireAuth, withInstance, async (req, res) => {
        const { instDir, instState, instanceId } = req;
        const { gameVersion, loaderVersion, loaderType } = req.body;
        const lt = loaderType || 'fabric';
        const finalLoaderVersion = (lt === 'vanilla') ? (loaderVersion || 'standard') : loaderVersion;

        if (!gameVersion || (!finalLoaderVersion && lt !== 'paper' && lt !== 'purpur')) {
            return res.status(400).json({ error: 'Missing version info' });
        }

        const instConf = instanceConfig.instances.find(i => i.id === instanceId);
        if (lt && instConf) {
            instConf.loaderType = lt;
            saveInstances(instanceConfig);
        }

        const loaderName = lt === 'neoforge' ? 'NeoForge' : lt.charAt(0).toUpperCase() + lt.slice(1);
        console.log(`Installing ${loaderName} Server: MC ${gameVersion}, Loader ${finalLoaderVersion || 'latest'}`);

        // 必须在返回响应前重置进度，避免客户端轮询读到上一次失败留下的 error 状态
        updateSetupProgress(instanceId, {
            isInstalling: true,
            step: 'preparing',
            stepText: '正在启动安装任务...',
            fileName: '',
            processedSize: 0,
            totalSize: 0,
            speed: 0,
            percent: 2,
            error: null
        });

        res.json({ success: true, message: 'Installation started' });

        try {
            await installLoaderCore(instanceId, instDir, instState, lt, gameVersion, finalLoaderVersion);
            const eulaFile = path.join(instDir, 'eula.txt');
            fs.writeFileSync(eulaFile, 'eula=true\n');
        } catch (e) {
            console.error(e);
            appendLog(instanceId, `[错误] ${loaderName} 安装失败: ${e.message}\n`);
        }
    });

    // --- Core Version Management API (Vanilla / Paper / Purpur / Fabric / Forge / NeoForge) ---
    const USER_AGENT_PANEL = `4YPanel/${APP_VERSION} (https://github.com/4YStudio/4YPanel)`;

    // --- 1. Mojang Official Vanilla Manifest ---
    let mojangManifestCache = null;
    let mojangManifestCacheTime = 0;
    const mojangVersionDetailCache = new Map();

    // 并发请求官方与国内镜像，优先采用最先成功返回的有效 JSON
    const fetchMojangJson = async (urls, validate) => {
        const errors = [];
        let pending = urls.length;
        if (pending === 0) throw new Error('没有可用的 Mojang 请求地址');
        return new Promise((resolve, reject) => {
            for (const url of urls) {
                axios.get(url, {
                    headers: { 'User-Agent': USER_AGENT_PANEL },
                    timeout: 10000
                }).then(resp => {
                    if (validate && !validate(resp.data)) {
                        throw new Error('响应格式异常');
                    }
                    resolve(resp.data);
                }).catch(err => {
                    errors.push(`${url}: ${err.message}`);
                    pending--;
                    if (pending === 0) {
                        reject(new Error(errors.join('; ')));
                    }
                });
            }
        });
    };

    const fetchMojangManifest = async () => {
        const now = Date.now();
        if (mojangManifestCache && (now - mojangManifestCacheTime < 10 * 60 * 1000)) {
            return mojangManifestCache;
        }
        const urls = getDownloadCandidateUrls('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json');
        let lastError = null;
        for (let attempt = 1; attempt <= 2; attempt++) {
            try {
                const data = await fetchMojangJson(urls, d => d && Array.isArray(d.versions));
                mojangManifestCache = data;
                mojangManifestCacheTime = Date.now();
                return data;
            } catch (e) {
                lastError = e;
                if (attempt < 2) await new Promise(r => setTimeout(r, 400));
            }
        }
        if (mojangManifestCache) {
            console.warn('[Mojang] 版本清单刷新失败，使用过期缓存兜底:', lastError?.message || lastError);
            return mojangManifestCache;
        }
        throw lastError || new Error('获取 Mojang 版本清单失败');
    };

    const fetchVanillaMcVersions = async () => {
        const manifest = await fetchMojangManifest();
        const releases = (manifest.versions || []).filter(v => v.type === 'release').map(v => v.id);
        return releases;
    };

    const fetchMojangVersionDetail = async (gameVersion, versionUrl) => {
        const now = Date.now();
        const cached = mojangVersionDetailCache.get(gameVersion);
        if (cached && (now - cached.time < 30 * 60 * 1000)) return cached.data;
        const urls = getDownloadCandidateUrls(versionUrl);
        let lastError = null;
        for (let attempt = 1; attempt <= 2; attempt++) {
            try {
                const data = await fetchMojangJson(urls, d => d && d.downloads && typeof d.downloads === 'object');
                mojangVersionDetailCache.set(gameVersion, { time: Date.now(), data });
                return data;
            } catch (e) {
                lastError = e;
                if (attempt < 2) await new Promise(r => setTimeout(r, 400));
            }
        }
        if (cached) {
            console.warn(`[Mojang] 版本 ${gameVersion} 详情刷新失败，使用过期缓存兜底:`, lastError?.message || lastError);
            return cached.data;
        }
        throw lastError || new Error(`获取 Minecraft ${gameVersion} 版本信息失败`);
    };

    const getVanillaServerDownloadInfo = async (gameVersion) => {
        const manifest = await fetchMojangManifest();
        const target = (manifest.versions || []).find(v => v.id === gameVersion);
        if (!target || !target.url) {
            throw new Error(`未在 Mojang 官方清单中找到版本 ${gameVersion}`);
        }
        const detail = await fetchMojangVersionDetail(gameVersion, target.url);
        const server = detail.downloads?.server;
        if (!server || !server.url) {
            throw new Error(`版本 ${gameVersion} 未提供官方 server.jar 下载直链`);
        }
        return {
            url: server.url,
            mirrorUrl: getMinecraftMirrorUrl(server.url),
            sha1: server.sha1 || null,
            size: typeof server.size === 'number' ? server.size : null
        };
    };

    const getVanillaServerJarUrl = async (gameVersion) => {
        const info = await getVanillaServerDownloadInfo(gameVersion);
        return info.url;
    };

    const fetchExternalJson = async (url, config = {}, retries = 3) => {
        let lastError = null;
        for (let attempt = 1; attempt <= retries; attempt++) {
            try {
                const resp = await axios.get(url, { timeout: 15000, ...config });
                return resp.data;
            } catch (e) {
                lastError = e;
                if (attempt < retries) await new Promise(r => setTimeout(r, 500 * attempt));
            }
        }
        throw lastError || new Error(`请求失败: ${url}`);
    };

    let fabricInstallerVersionCache = { version: '2.0.1', ts: 0 };
    const getFabricInstallerVersion = async () => {
        const now = Date.now();
        if (now - fabricInstallerVersionCache.ts < 60 * 60 * 1000) return fabricInstallerVersionCache.version;
        try {
            const list = await fetchExternalJson('https://meta.fabricmc.net/v2/versions/installer', {
                headers: { 'User-Agent': USER_AGENT_PANEL }
            }, 2);
            const stable = Array.isArray(list) ? list.find(x => x && x.stable) || list[0] : null;
            if (stable && stable.version) {
                fabricInstallerVersionCache = { version: String(stable.version), ts: now };
                return fabricInstallerVersionCache.version;
            }
        } catch (_) {}
        fabricInstallerVersionCache.ts = now;
        return fabricInstallerVersionCache.version;
    };

    // --- 2. PaperMC (Downloads API v3) ---
    const fetchPaperMcVersions = async () => {
        const respData = await fetchExternalJson('https://fill.papermc.io/v3/projects/paper', {
            headers: { 'User-Agent': USER_AGENT_PANEL }
        });
        const versionsObj = respData?.versions || {};
        const all = Object.values(versionsObj).flat();
        const stable = all.filter(v => !v.includes('-rc') && !v.includes('-pre'));
        return stable.sort((a, b) => {
            const pa = a.split('.').map(Number);
            const pb = b.split('.').map(Number);
            for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
                if ((pa[i] || 0) !== (pb[i] || 0)) return (pb[i] || 0) - (pa[i] || 0);
            }
            return 0;
        });
    };

    const fetchPaperBuilds = async (gameVersion) => {
        const data = await fetchExternalJson(`https://fill.papermc.io/v3/projects/paper/versions/${encodeURIComponent(gameVersion)}`, {
            headers: { 'User-Agent': USER_AGENT_PANEL }
        });
        const builds = data?.builds || [];
        return [...builds].sort((a, b) => b - a).map(String);
    };

    const getPaperServerJarUrl = async (gameVersion, build) => {
        const data = await fetchExternalJson(`https://fill.papermc.io/v3/projects/paper/versions/${encodeURIComponent(gameVersion)}/builds/${encodeURIComponent(build)}`, {
            headers: { 'User-Agent': USER_AGENT_PANEL }
        });
        const url = data?.downloads?.['server:default']?.url || data?.downloads?.['server:mojang']?.url;
        if (!url) {
            throw new Error(`Paper 构建 ${build} 未包含可用下载直链`);
        }
        return url;
    };

    // --- 3. Purpur (API v2) ---
    const fetchPurpurMcVersions = async () => {
        const data = await fetchExternalJson('https://api.purpurmc.org/v2/purpur', {
            headers: { 'User-Agent': USER_AGENT_PANEL }
        });
        const versions = data?.versions || [];
        return [...versions].reverse();
    };

    const fetchPurpurBuilds = async (gameVersion) => {
        const data = await fetchExternalJson(`https://api.purpurmc.org/v2/purpur/${encodeURIComponent(gameVersion)}`, {
            headers: { 'User-Agent': USER_AGENT_PANEL }
        });
        const allBuilds = data?.builds?.all || [];
        return [...allBuilds].reverse();
    };

    const getPurpurServerJarUrl = (gameVersion, build) => {
        return `https://api.purpurmc.org/v2/purpur/${gameVersion}/${build}/download`;
    };

    // --- 4. Forge & NeoForge ---
    const fetchForgeVersions = async (gameVersion) => {
        const data = await fetchExternalJson('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json');
        const promos = data?.promos || {};
        const versions = [];
        for (const [key, val] of Object.entries(promos)) {
            if (key.startsWith(gameVersion)) {
                versions.push({ version: val, mc: key.split('-')[0], label: key });
            }
        }
        return versions.filter(v => v.mc === gameVersion).map(v => v.version);
    };

    const fetchNeoForgeVersions = async (gameVersion) => {
        const data = await fetchExternalJson('https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge');
        const allVersions = data?.versions || [];
        const prefix = gameVersion.replace(/^1\./, '') + '.';
        return allVersions.filter(v => v.startsWith(prefix) && !v.includes('-beta'));
    };

    const fetchForgeMcVersions = async () => {
        const data = await fetchExternalJson('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json');
        const promos = data?.promos || {};
        const mcVersions = new Set();
        for (const key of Object.keys(promos)) {
            const mc = key.split('-')[0];
            if (mc) mcVersions.add(mc);
        }
        return [...mcVersions].sort((a, b) => {
            const pa = a.split('.').map(Number);
            const pb = b.split('.').map(Number);
            for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
                if ((pa[i] || 0) !== (pb[i] || 0)) return (pb[i] || 0) - (pa[i] || 0);
            }
            return 0;
        });
    };

    const fetchNeoForgeMcVersions = async () => {
        const data = await fetchExternalJson('https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge');
        const allVersions = data?.versions || [];
        const mcVersions = new Set();
        for (const v of allVersions) {
            if (v.includes('-beta')) continue;
            const parts = v.split('.');
            if (parts.length >= 2) {
                const major = parseInt(parts[0], 10);
                // 26.x 起 NeoForge 版本号直接为 <MC主版本>.<MC次版本>.<构建号>；旧版本仍为 1.<minor>.<patch>
                const mcVer = (Number.isFinite(major) && major >= 26)
                    ? `${parts[0]}.${parts[1]}`
                    : '1.' + parts[0] + '.' + parts[1];
                mcVersions.add(mcVer);
            }
        }
        return [...mcVersions].sort((a, b) => {
            const pa = a.split('.').map(Number);
            const pb = b.split('.').map(Number);
            for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
                if ((pa[i] || 0) !== (pb[i] || 0)) return (pb[i] || 0) - (pa[i] || 0);
            }
            return 0;
        });
    };

    const runForgeInstaller = async (instDir, installerPath, javaPath, instanceId, instState, mirrorUrl = null) => {
        return new Promise((resolve, reject) => {
            const args = ['-jar', installerPath];
            if (mirrorUrl) args.push('--mirror', mirrorUrl);
            args.push('--installServer');
            const proc = spawn(javaPath, args, { cwd: instDir });
            let lastLine = '';
            proc.stdout.on('data', (d) => { lastLine = d.toString().trim(); });
            proc.stderr.on('data', (d) => { lastLine = d.toString().trim(); });
            proc.on('close', (code) => {
                if (code === 0) resolve();
                else reject(new Error(`Forge installer exited with code ${code}: ${lastLine}`));
            });
            proc.on('error', reject);
        });
    };

    // 预下载 Fabric 服务端运行环境，避免外部启动器在运行期访问境外源导致启动超时
    // 结构参考 Axolotl：.fabric/server/<game>-server.jar + libraries/ + 内部启动 jar
    const prepareFabricServerRuntime = async (instanceId, instDir, gameVersion, loaderVersion, progressStart = 20, progressEnd = 92) => {
        const safePart = (v, label) => {
            const str = String(v || '');
            if (!str || str.includes('/') || str.includes('\\') || str.includes('..')) {
                throw new Error(`无效的 Fabric ${label}: ${v}`);
            }
            return str;
        };
        const safeGameVersion = safePart(gameVersion, '游戏版本');
        const safeLoaderVersion = safePart(loaderVersion, '加载器版本');
        const span = Math.max(1, progressEnd - progressStart);
        const fabricRuntimeDir = path.join(instDir, '.fabric', 'server');
        const librariesRoot = path.resolve(instDir, 'libraries');
        await fs.ensureDir(fabricRuntimeDir);
        await fs.ensureDir(librariesRoot);

        const gameJarPath = path.join(fabricRuntimeDir, `${safeGameVersion}-server.jar`);
        const launchJarPath = path.join(fabricRuntimeDir, `fabric-loader-server-${safeLoaderVersion}-minecraft-${safeGameVersion}.jar`);

        // 1. Minecraft 官方服务端核心（自动走 Mojang/BMC 镜像并发选择）
        const serverInfo = await getVanillaServerDownloadInfo(safeGameVersion);
        const gameStart = progressStart;
        const gameEnd = progressStart + Math.round(span * 0.4);
        appendLog(instanceId, `[系统] 正在下载 Minecraft ${safeGameVersion} 官方服务端核心（支持国内镜像加速）...\n`);
        await downloadWithProgress(instanceId, serverInfo.url, gameJarPath, {
            stepText: `正在下载 Minecraft ${safeGameVersion} 官方服务端核心...`,
            headers: { 'User-Agent': USER_AGENT_PANEL },
            weightPercent: [gameStart, gameEnd],
            retries: 4,
            sha1: serverInfo.sha1,
            size: serverInfo.size
        });

        // 2. Fabric 服务端依赖清单
        updateSetupProgress(instanceId, {
            isInstalling: true,
            step: 'preparing',
            stepText: '正在获取 Fabric 服务端依赖清单...',
            percent: gameEnd,
            error: null
        });
        const profile = await fetchFabricServerProfile(safeGameVersion, safeLoaderVersion);
        if (!Array.isArray(profile.libraries) || profile.libraries.length === 0) {
            throw new Error('Fabric 服务端依赖清单为空');
        }

        const libs = [];
        for (const library of profile.libraries) {
            if (!library || !library.name) continue;
            const relative = mavenCoordinateToPath(library.name);
            if (!relative) throw new Error(`无效的 Fabric 依赖坐标: ${library.name}`);
            const destPath = path.resolve(librariesRoot, relative);
            if (destPath !== librariesRoot && !destPath.startsWith(librariesRoot + path.sep)) {
                throw new Error(`非法的 Fabric 依赖路径: ${library.name}`);
            }
            const baseUrl = library.url || 'https://libraries.minecraft.net/';
            let downloadUrl;
            try {
                downloadUrl = new URL(relative, baseUrl).href;
            } catch (_) {
                throw new Error(`无效的 Fabric 依赖下载地址: ${library.name}`);
            }
            libs.push({
                name: library.name,
                relative,
                destPath,
                url: downloadUrl,
                sha1: library.sha1 || null,
                size: typeof library.size === 'number' ? library.size : null
            });
        }
        const loaderLib = libs.find(l => l.name.startsWith('net.fabricmc:fabric-loader:'));
        if (!loaderLib) throw new Error('Fabric 依赖清单中缺少 fabric-loader');

        // 3. 并发镜像下载所有依赖库（带 SHA1 校验与自动重试）
        const libStart = gameEnd;
        const libEnd = progressStart + Math.round(span * 0.9);
        const weights = libs.map(l => (l.size && l.size > 0) ? l.size : 1024 * 1024);
        const totalWeight = weights.reduce((sum, w) => sum + w, 0) || 1;
        let cumulative = 0;
        for (let i = 0; i < libs.length; i++) {
            const lib = libs[i];
            const ratioStart = cumulative / totalWeight;
            cumulative += weights[i];
            const ratioEnd = cumulative / totalWeight;
            const libStartPct = libStart + Math.round((libEnd - libStart) * ratioStart);
            const libEndPct = libStart + Math.round((libEnd - libStart) * ratioEnd);

            let alreadyValid = false;
            if (fs.existsSync(lib.destPath)) {
                try {
                    const stat = await fs.stat(lib.destPath);
                    let valid = !lib.size || stat.size === lib.size;
                    if (valid && lib.sha1) {
                        valid = (await sha1File(lib.destPath)).toLowerCase() === String(lib.sha1).toLowerCase();
                    }
                    alreadyValid = valid;
                } catch (_) {
                    alreadyValid = false;
                }
            }
            if (alreadyValid) {
                updateSetupProgress(instanceId, {
                    isInstalling: true,
                    step: 'preparing',
                    stepText: `Fabric 依赖已就绪 (${i + 1}/${libs.length}): ${lib.name}`,
                    percent: libEndPct
                });
                continue;
            }

            try {
                if (fs.existsSync(lib.destPath)) await fs.remove(lib.destPath);
            } catch (_) { }
            await fs.ensureDir(path.dirname(lib.destPath));
            appendLog(instanceId, `[系统] 下载 Fabric 依赖 (${i + 1}/${libs.length}): ${lib.name}\n`);
            await downloadWithProgress(instanceId, lib.url, lib.destPath, {
                stepText: `正在下载 Fabric 依赖 (${i + 1}/${libs.length}): ${lib.name}`,
                headers: { 'User-Agent': USER_AGENT_PANEL },
                weightPercent: [libStartPct, libEndPct],
                retries: 4,
                sha1: lib.sha1,
                size: lib.size
            });
        }

        // 4. 生成内部启动 jar（FabricServerLauncher + Class-Path + launch.mainClass）
        updateSetupProgress(instanceId, {
            isInstalling: true,
            step: 'preparing',
            stepText: '正在生成 Fabric 离线启动器...',
            percent: libEnd,
            error: null
        });
        const loaderMainClass = readJarMainClass(loaderLib.destPath);
        if (!loaderMainClass) {
            throw new Error('无法读取 fabric-loader 的 Main-Class，依赖文件可能损坏');
        }
        const classPathEntries = libs.map(l => `../../libraries/${l.relative}`);
        writeFabricLaunchJar(launchJarPath, loaderMainClass, profile.mainClass, classPathEntries);

        if (!fs.existsSync(gameJarPath) || !fs.existsSync(launchJarPath)) {
            throw new Error('Fabric 运行文件生成不完整');
        }
        appendLog(instanceId, `[系统] Fabric 离线运行环境准备完成（${libs.length} 个依赖库，启动时无需再访问外网下载）\n`);
        updateSetupProgress(instanceId, {
            isInstalling: false,
            step: 'preparing',
            stepText: 'Fabric 服务端运行环境准备完成',
            percent: progressEnd
        });
    };

    const isFabricRuntimeReady = (instDir, gameJarPath, launchJarPath) => {
        try {
            if (!fs.existsSync(gameJarPath) || fs.statSync(gameJarPath).size < 1024 * 1024) return false;
            if (!fs.existsSync(launchJarPath)) return false;
            const zip = new AdmZip(launchJarPath);
            const manifestEntry = zip.getEntry('META-INF/MANIFEST.MF');
            if (!manifestEntry) return false;
            const manifestText = zip.readAsText(manifestEntry).replace(/\r?\n\s+/g, '');
            const classPathMatch = manifestText.match(/^Class-Path:\s*(.+)$/mi);
            if (!classPathMatch) return false;
            const launchDir = path.dirname(launchJarPath);
            for (const entry of classPathMatch[1].trim().split(/\s+/)) {
                if (!entry) continue;
                let relativePath = entry;
                try { relativePath = decodeURIComponent(entry); } catch (_) {}
                const libPath = path.resolve(launchDir, relativePath);
                if (!fs.existsSync(libPath) || fs.statSync(libPath).size === 0) return false;
            }
            return true;
        } catch (_) {
            return false;
        }
    };

    // 启动旧版已安装的 Fabric 实例时自动补齐运行环境文件，避免运行期访问境外源
    const ensureFabricServerRuntime = async (instanceId, instDir, jarName) => {
        const outerJar = path.join(instDir, jarName || appConfig.jarName || 'fabric-server-launch.jar');
        if (!fs.existsSync(outerJar)) return;
        let gameVersion = '';
        let loaderVersion = '';
        try {
            const zip = new AdmZip(outerJar);
            const propsEntry = zip.getEntry('install.properties');
            if (!propsEntry) return;
            const propsText = zip.readAsText(propsEntry);
            for (const line of propsText.split(/\r?\n/)) {
                const idx = line.indexOf('=');
                if (idx < 0) continue;
                const key = line.slice(0, idx).trim();
                const value = line.slice(idx + 1).trim();
                if (key === 'game-version') gameVersion = value;
                if (key === 'fabric-loader-version') loaderVersion = value;
            }
        } catch (_) {
            return;
        }
        if (!gameVersion || !loaderVersion) return;
        const runtimeDir = path.join(instDir, '.fabric', 'server');
        const gameJarPath = path.join(runtimeDir, `${gameVersion}-server.jar`);
        const launchJarPath = path.join(runtimeDir, `fabric-loader-server-${loaderVersion}-minecraft-${gameVersion}.jar`);
        if (isFabricRuntimeReady(instDir, gameJarPath, launchJarPath)) return;

        appendLog(instanceId, `[系统] 检测到 Fabric 运行环境文件不完整，正在自动预下载（国内镜像加速）...\n`);
        await prepareFabricServerRuntime(instanceId, instDir, gameVersion, loaderVersion, 5, 92);
        if (!isFabricRuntimeReady(instDir, gameJarPath, launchJarPath)) {
            throw new Error('Fabric 运行环境文件校验未通过');
        }
    };

    const readZipJsonEntry = (zip, entryName) => {
        try {
            const normalized = String(entryName || '').replace(/^\/+/, '');
            const entry = zip.getEntry(normalized);
            if (!entry) return null;
            return JSON.parse(zip.readAsText(entry));
        } catch (_) {
            return null;
        }
    };

    const installerSupportsMirrorOption = (installerPath) => {
        try {
            const zip = new AdmZip(installerPath);
            return !!zip.getEntry('net/minecraftforge/installer/json/Mirror.class');
        } catch (_) {
            return false;
        }
    };

    // 解析 Forge/NeoForge 安装器内置清单，提前下载全部依赖库与 Minecraft 服务端核心
    const buildLoaderInstallerPrefetchTasks = async (instanceId, instDir, installerPath, gameVersion, loaderLabel) => {
        const tasks = new Map();
        let serverTask = null;
        const librariesRoot = path.resolve(instDir, 'libraries');
        let zip;
        try {
            zip = new AdmZip(installerPath);
        } catch (e) {
            appendLog(instanceId, `[系统] 无法解析 ${loaderLabel} 安装器，跳过依赖预下载: ${e.message}\n`);
            return [];
        }

        try {
            const profile = readZipJsonEntry(zip, 'install_profile.json') || {};
            const versionEntry = (typeof profile.json === 'string' && profile.json) ? profile.json : '/version.json';
            const version = readZipJsonEntry(zip, versionEntry) || readZipJsonEntry(zip, 'version.json') || {};
            const embeddedNames = new Set(zip.getEntries().map(e => e.entryName));

            // Minecraft 官方服务端核心（放到安装器期望的 libraries/net/minecraft/server/<版本>/ 路径）
            let serverRel = '';
            if (typeof profile.serverJarPath === 'string' && profile.serverJarPath) {
                serverRel = profile.serverJarPath
                    .replace(/\{LIBRARY_DIR\}/g, 'libraries')
                    .replace(/\{MINECRAFT_VERSION\}/g, String(gameVersion))
                    .replace(/\{ROOT\}/g, '')
                    .replace(/\\/g, '/')
                    .replace(/^\/+/, '');
            }
            let serverDest = null;
            if (serverRel) {
                const normalized = path.posix.normalize(serverRel);
                if (normalized.startsWith('libraries/') && !normalized.includes('..')) {
                    const abs = path.resolve(instDir, normalized);
                    if (abs.startsWith(librariesRoot + path.sep)) serverDest = abs;
                }
            }
            if (!serverDest) {
                serverDest = path.resolve(librariesRoot, 'net', 'minecraft', 'server', String(gameVersion), `server-${gameVersion}.jar`);
            }
            try {
                const serverInfo = await getVanillaServerDownloadInfo(gameVersion);
                serverTask = {
                    name: `Minecraft ${gameVersion} 官方服务端核心`,
                    destPath: serverDest,
                    url: serverInfo.url,
                    sha1: serverInfo.sha1,
                    size: serverInfo.size
                };
            } catch (e) {
                console.warn(`[${loaderLabel}] 获取 Minecraft ${gameVersion} 服务端信息失败: ${e.message}`);
                appendLog(instanceId, `[系统] 获取 Minecraft ${gameVersion} 服务端信息失败，将交由安装器处理: ${e.message}\n`);
            }

            const allLibraries = [
                ...(Array.isArray(profile.libraries) ? profile.libraries : []),
                ...(Array.isArray(version.libraries) ? version.libraries : [])
            ];
            for (const lib of allLibraries) {
                if (!lib) continue;
                const artifact = lib.downloads?.artifact;
                let rel = artifact?.path || (lib.name ? mavenCoordinateToPath(lib.name) : null);
                if (!rel) continue;
                rel = String(rel).replace(/\\/g, '/').replace(/^\/+/, '');
                const normalizedRel = path.posix.normalize(rel);
                if (!normalizedRel || normalizedRel.startsWith('..') || normalizedRel.includes('..')) continue;
                if (embeddedNames.has(`maven/${normalizedRel}`)) continue;
                const destPath = path.resolve(librariesRoot, normalizedRel);
                if (!destPath.startsWith(librariesRoot + path.sep)) continue;
                let url = artifact?.url;
                if (!url && lib.url) {
                    try { url = new URL(normalizedRel, lib.url).href; } catch (_) {}
                }
                if (!url || !/^https?:\/\//i.test(url)) continue;
                const sha1 = artifact?.sha1 || lib.sha1 || null;
                const size = typeof artifact?.size === 'number' ? artifact.size : (typeof lib.size === 'number' ? lib.size : null);
                if (!tasks.has(normalizedRel)) {
                    tasks.set(normalizedRel, {
                        name: lib.name || normalizedRel,
                        destPath,
                        url,
                        sha1,
                        size
                    });
                }
            }
        } catch (e) {
            console.warn(`[${loaderLabel}] 解析安装器依赖清单失败: ${e.message}`);
        }

        const list = [];
        if (serverTask) list.push(serverTask);
        for (const task of tasks.values()) list.push(task);
        return list;
    };

    const prefetchLoaderInstallerDependencies = async (instanceId, instDir, installerPath, gameVersion, loaderLabel, progressStart = 12, progressEnd = 55) => {
        const tasks = await buildLoaderInstallerPrefetchTasks(instanceId, instDir, installerPath, gameVersion, loaderLabel);
        if (!tasks.length) return;
        const span = Math.max(1, progressEnd - progressStart);
        const weights = tasks.map(t => (t.size && t.size > 0) ? t.size : 1024 * 1024);
        const totalWeight = weights.reduce((sum, w) => sum + w, 0) || 1;
        appendLog(instanceId, `[系统] 正在预下载 ${loaderLabel} 运行依赖（共 ${tasks.length} 项，支持国内镜像加速）...\n`);
        let cumulative = 0;
        for (let i = 0; i < tasks.length; i++) {
            const task = tasks[i];
            const ratioStart = cumulative / totalWeight;
            cumulative += weights[i];
            const ratioEnd = cumulative / totalWeight;
            const startPct = progressStart + Math.round(span * ratioStart);
            const endPct = progressStart + Math.round(span * ratioEnd);

            if (await isDownloadedFileValid(task.destPath, task.sha1, task.size)) {
                updateSetupProgress(instanceId, {
                    isInstalling: true,
                    step: 'preparing',
                    stepText: `${loaderLabel} 依赖已就绪 (${i + 1}/${tasks.length})`,
                    percent: endPct
                });
                continue;
            }
            try {
                if (fs.existsSync(task.destPath)) await fs.remove(task.destPath);
            } catch (_) { }
            await fs.ensureDir(path.dirname(task.destPath));
            await downloadWithProgress(instanceId, task.url, task.destPath, {
                stepText: `正在预下载 ${loaderLabel} 依赖 (${i + 1}/${tasks.length}): ${task.name}`,
                headers: { 'User-Agent': USER_AGENT_PANEL },
                weightPercent: [startPct, endPct],
                retries: 3,
                sha1: task.sha1,
                size: task.size
            });
        }
        appendLog(instanceId, `[系统] ${loaderLabel} 运行依赖预下载完成（${tasks.length} 项）\n`);
    };

    const installLoaderCore = async (instanceId, instDir, instState, loaderType, gameVersion, loaderVersion) => {
        const instConf = instanceConfig.instances.find(i => i.id === instanceId);
        const jarName = instConf.jarName || appConfig.jarName;
        const targetJar = path.join(instDir, jarName);
        const versionFile = path.join(instDir, 'server-version.json');
        const oldJarBackup = targetJar + '.bak';

        // 按目标 Minecraft 版本自动选择兼容的 Java（例如 MC 26.x 需要 Java 25+）
        const requiredJava = getRequiredJavaVersion(gameVersion);
        if (requiredJava && instConf) {
            const bestJava = selectBestJava(requiredJava);
            if (bestJava && instConf.javaPath !== bestJava) {
                instConf.javaPath = bestJava;
                saveInstances(instanceConfig);
                appendLog(instanceId, `[系统] 检测到 Minecraft ${gameVersion} 需要 Java ${requiredJava}+，已自动选择 Java: ${bestJava}\n`);
            } else if (!bestJava) {
                appendLog(instanceId, `[提示] Minecraft ${gameVersion} 需要 Java ${requiredJava}+，当前未检测到已安装的兼容 Java，请前往“Java 管理”安装 Java ${requiredJava}。\n`);
            }
        }

        instState.metaCache = null;
        updateSetupProgress(instanceId, {
            isInstalling: true,
            step: 'preparing',
            stepText: '正在准备安装环境...',
            percent: 5,
            error: null
        });

        if (fs.existsSync(targetJar)) {
            await fs.copy(targetJar, oldJarBackup);
        }

        try {
            updateSetupProgress(instanceId, {
                isInstalling: true,
                step: 'preparing',
                stepText: '正在准备安装环境...',
                percent: 5,
                error: null
            });

            let actualLoaderVersion = loaderVersion;
            if (loaderType === 'fabric') {
                const encodedGame = encodeURIComponent(String(gameVersion));
                const encodedLoader = encodeURIComponent(String(loaderVersion));
                const fabricInstallerVersion = await getFabricInstallerVersion();
                const installerUrl = `https://meta.fabricmc.net/v2/versions/loader/${encodedGame}/${encodedLoader}/${encodeURIComponent(fabricInstallerVersion)}/server/jar`;
                appendLog(instanceId, `[系统] 开始下载 Fabric 服务端启动器...\n`);
                await downloadWithProgress(instanceId, installerUrl, targetJar, {
                    stepText: '正在下载 Fabric 服务端启动器...',
                    headers: { 'User-Agent': USER_AGENT_PANEL },
                    weightPercent: [5, 15],
                    retries: 3
                });
                appendLog(instanceId, `[系统] 正在预下载 Minecraft 服务端核心与 Fabric 依赖（国内镜像加速）...\n`);
                await prepareFabricServerRuntime(instanceId, instDir, gameVersion, loaderVersion, 15, 92);
            } else if (loaderType === 'forge') {
                const installerUrl = `https://maven.minecraftforge.net/net/minecraftforge/forge/${gameVersion}-${loaderVersion}/forge-${gameVersion}-${loaderVersion}-installer.jar`;
                const installerPath = path.join(instDir, `forge-${gameVersion}-${loaderVersion}-installer.jar`);
                appendLog(instanceId, `[系统] 开始下载 Forge 安装程序...\n`);
                await downloadWithProgress(instanceId, installerUrl, installerPath, {
                    stepText: '正在下载 Forge 安装程序...',
                    headers: { 'User-Agent': USER_AGENT_PANEL },
                    weightPercent: [5, 12],
                    retries: 4
                });
                await prefetchLoaderInstallerDependencies(instanceId, instDir, installerPath, gameVersion, 'Forge', 12, 55);
                const rawJavaPath = instConf.javaPath || appConfig.javaPath;
                const javaPath = resolveJavaPath(rawJavaPath);
                appendLog(instanceId, `[系统] 正在运行 Forge 安装器，请稍候...\n`);
                updateSetupProgress(instanceId, {
                    step: 'installing',
                    stepText: '正在运行 Forge 安装程序处理服务端依赖 (耗时约 1~3 分钟)...',
                    percent: 55,
                    speed: 0
                });
                const forgeMirror = installerSupportsMirrorOption(installerPath) ? `${BMCLAPI_DOWNLOAD_BASE}/maven/` : null;
                await runForgeInstaller(instDir, installerPath, javaPath, instanceId, instState, forgeMirror);
                try { await fs.remove(installerPath); } catch (e) { }
                updateSetupProgress(instanceId, { percent: 90, stepText: 'Forge 安装完成，清理临时文件...' });
            } else if (loaderType === 'neoforge') {
                const installerUrl = `https://maven.neoforged.net/releases/net/neoforged/neoforge/${loaderVersion}/neoforge-${loaderVersion}-installer.jar`;
                const installerPath = path.join(instDir, `neoforge-${loaderVersion}-installer.jar`);
                appendLog(instanceId, `[系统] 开始下载 NeoForge 安装程序...\n`);
                await downloadWithProgress(instanceId, installerUrl, installerPath, {
                    stepText: '正在下载 NeoForge 安装程序...',
                    headers: { 'User-Agent': USER_AGENT_PANEL },
                    weightPercent: [5, 12],
                    retries: 4
                });
                await prefetchLoaderInstallerDependencies(instanceId, instDir, installerPath, gameVersion, 'NeoForge', 12, 55);
                const rawJavaPath = instConf.javaPath || appConfig.javaPath;
                const javaPath = resolveJavaPath(rawJavaPath);
                appendLog(instanceId, `[系统] 正在运行 NeoForge 安装器，请稍候...\n`);
                updateSetupProgress(instanceId, {
                    step: 'installing',
                    stepText: '正在运行 NeoForge 安装程序处理服务端依赖 (耗时约 1~3 分钟)...',
                    percent: 55,
                    speed: 0
                });
                const neoMirror = installerSupportsMirrorOption(installerPath) ? `${BMCLAPI_DOWNLOAD_BASE}/maven/` : null;
                await runForgeInstaller(instDir, installerPath, javaPath, instanceId, instState, neoMirror);
                try { await fs.remove(installerPath); } catch (e) { }
                updateSetupProgress(instanceId, { percent: 90, stepText: 'NeoForge 安装完成，清理临时文件...' });
            } else if (loaderType === 'vanilla') {
                appendLog(instanceId, `[系统] 正在获取 Mojang 官方原版核心 (${gameVersion}) 下载地址...\n`);
                updateSetupProgress(instanceId, {
                    step: 'preparing',
                    stepText: `正在获取 Mojang 官方原版核心 (${gameVersion}) 下载地址...`,
                    percent: 10
                });
                const serverInfo = await getVanillaServerDownloadInfo(gameVersion);
                appendLog(instanceId, `[系统] 开始下载官方原版核心 server.jar...\n`);
                await downloadWithProgress(instanceId, serverInfo.url, targetJar, {
                    stepText: `正在下载 Mojang 官方原版核心 (${gameVersion})...`,
                    headers: { 'User-Agent': USER_AGENT_PANEL },
                    weightPercent: [15, 90],
                    retries: 4,
                    sha1: serverInfo.sha1,
                    size: serverInfo.size
                });
                actualLoaderVersion = 'standard';
            } else if (loaderType === 'paper') {
                let build = loaderVersion;
                if (!build || build === 'latest') {
                    appendLog(instanceId, `[系统] 正在查询 Paper (${gameVersion}) 最新构建版本...\n`);
                    updateSetupProgress(instanceId, {
                        step: 'preparing',
                        stepText: `正在查询 Paper (${gameVersion}) 最新构建版本...`,
                        percent: 10
                    });
                    const builds = await fetchPaperBuilds(gameVersion);
                    if (!builds || builds.length === 0) {
                        throw new Error(`未找到 Paper 针对版本 ${gameVersion} 的可用构建`);
                    }
                    build = builds[0];
                }
                actualLoaderVersion = String(build);
                appendLog(instanceId, `[系统] 正在解析 Paper (${gameVersion} build #${actualLoaderVersion}) 下载直链...\n`);
                updateSetupProgress(instanceId, {
                    step: 'preparing',
                    stepText: `正在解析 Paper (${gameVersion} build #${actualLoaderVersion}) 下载直链...`,
                    percent: 12
                });
                const serverJarUrl = await getPaperServerJarUrl(gameVersion, actualLoaderVersion);
                appendLog(instanceId, `[系统] 开始下载 Paper 核心...\n`);
                await downloadWithProgress(instanceId, serverJarUrl, targetJar, {
                    stepText: `正在下载 Paper 核心 (${gameVersion} build #${actualLoaderVersion})...`,
                    headers: { 'User-Agent': USER_AGENT_PANEL },
                    weightPercent: [15, 90],
                    retries: 4
                });
            } else if (loaderType === 'purpur') {
                let build = loaderVersion;
                if (!build || build === 'latest') {
                    appendLog(instanceId, `[系统] 正在查询 Purpur (${gameVersion}) 最新构建版本...\n`);
                    updateSetupProgress(instanceId, {
                        step: 'preparing',
                        stepText: `正在查询 Purpur (${gameVersion}) 最新构建版本...`,
                        percent: 10
                    });
                    const builds = await fetchPurpurBuilds(gameVersion);
                    if (!builds || builds.length === 0) {
                        throw new Error(`未找到 Purpur 针对版本 ${gameVersion} 的可用构建`);
                    }
                    build = builds[0];
                }
                actualLoaderVersion = String(build);
                const serverJarUrl = getPurpurServerJarUrl(gameVersion, actualLoaderVersion);
                appendLog(instanceId, `[系统] 开始下载 Purpur (${gameVersion} build #${actualLoaderVersion}) 核心...\n`);
                await downloadWithProgress(instanceId, serverJarUrl, targetJar, {
                    stepText: `正在下载 Purpur 核心 (${gameVersion} build #${actualLoaderVersion})...`,
                    headers: { 'User-Agent': USER_AGENT_PANEL },
                    weightPercent: [15, 90],
                    retries: 4
                });
            } else {
                throw new Error(`不支持的加载器核心类型: ${loaderType}`);
            }

            updateSetupProgress(instanceId, {
                step: 'configuring',
                stepText: '正在写入 EULA 许可与服务配置...',
                percent: 95
            });

            fs.writeJsonSync(versionFile, { gameVersion, loaderVersion: actualLoaderVersion, loaderType, installDate: new Date() });
            const eulaFile = path.join(instDir, 'eula.txt');
            fs.writeFileSync(eulaFile, 'eula=true\n');
            if (fs.existsSync(oldJarBackup)) await fs.remove(oldJarBackup);
            instState.detectedVersion = { mc: gameVersion, loader: actualLoaderVersion };
            const loaderName = loaderType === 'neoforge' ? 'NeoForge' : loaderType.charAt(0).toUpperCase() + loaderType.slice(1);
            updateSetupProgress(instanceId, {
                isInstalling: false,
                step: 'complete',
                stepText: `${loaderName} 服务端核心已安装就绪！`,
                percent: 100
            });
            instState.metaCache = null;
            io.emit(`status:${instanceId}`, { isSetup: true, id: instanceId });
            io.emit('system_stats', { isSetup: true, activeInstanceId: instanceId });
        } catch (e) {
            updateSetupProgress(instanceId, {
                isInstalling: false,
                step: 'error',
                stepText: `核心安装失败: ${e.message}`,
                error: e.message
            });
            if (fs.existsSync(oldJarBackup)) {
                await fs.copy(oldJarBackup, targetJar);
                await fs.remove(oldJarBackup);
            } else if (fs.existsSync(targetJar)) {
                // 新建失败时清理半成品核心文件，避免被误判为已安装
                try { await fs.remove(targetJar); } catch (_) {}
            }
            throw e;
        }
    };

    app.get('/api/loader/current-version', requireAuth, withInstance, async (req, res) => {
        const { instDir, instState } = req;
        try {
            const vFile = path.join(instDir, 'server-version.json');
            if (fs.existsSync(vFile)) {
                const vData = await fs.readJson(vFile);
                return res.json({ mc: vData.gameVersion, loader: vData.loaderVersion, loaderType: vData.loaderType || 'fabric' });
            }
            if (instState.detectedVersion.mc !== 'Unknown') {
                const instConf = instanceConfig.instances.find(i => i.id === req.instanceId);
                return res.json({ ...instState.detectedVersion, loaderType: instConf.loaderType || 'fabric' });
            }
            res.json({ mc: 'Unknown', loader: 'Unknown', loaderType: 'fabric' });
        } catch (e) {
            res.json({ mc: 'Unknown', loader: 'Unknown', loaderType: 'fabric' });
        }
    });

    app.get('/api/fabric/current-version', requireAuth, withInstance, async (req, res) => {
        const { instDir, instState } = req;
        try {
            const vFile = path.join(instDir, 'server-version.json');
            if (fs.existsSync(vFile)) {
                const vData = await fs.readJson(vFile);
                return res.json({ mc: vData.gameVersion, loader: vData.loaderVersion });
            }
            if (instState.detectedVersion.mc !== 'Unknown') {
                return res.json(instState.detectedVersion);
            }
            res.json({ mc: 'Unknown', loader: 'Unknown' });
        } catch (e) {
            res.json({ mc: 'Unknown', loader: 'Unknown' });
        }
    });

    app.get('/api/loader/versions/mc', requireAuth, async (req, res) => {
        const loaderType = req.query.loaderType || 'fabric';
        try {
            if (loaderType === 'forge') {
                const versions = await fetchForgeMcVersions();
                return res.json(versions);
            } else if (loaderType === 'neoforge') {
                const versions = await fetchNeoForgeMcVersions();
                return res.json(versions);
            } else if (loaderType === 'paper') {
                const versions = await fetchPaperMcVersions();
                return res.json(versions);
            } else if (loaderType === 'purpur') {
                const versions = await fetchPurpurMcVersions();
                return res.json(versions);
            } else if (loaderType === 'vanilla') {
                const versions = await fetchVanillaMcVersions();
                return res.json(versions);
            } else {
                return res.json(await fetchFabricLoaderVersions(gameVersion));
            }
        } catch (e) {
            console.error(`[Loader] 获取 ${loaderType} MC版本列表失败:`, e.message);
            res.status(500).json({ error: `Failed to fetch MC versions: ${e.message}` });
        }
    });

    app.get('/api/fabric/versions/mc', requireAuth, async (req, res) => {
        try {
            res.json(await fetchFabricGameVersions());
        } catch (e) { res.status(500).json({ error: 'Failed to fetch MC versions' }); }
    });

    app.get('/api/loader/versions/loader/:gameVersion', requireAuth, async (req, res) => {
        const loaderType = req.query.loaderType || 'fabric';
        const gameVersion = req.params.gameVersion;
        try {
            if (loaderType === 'forge') {
                const versions = await fetchForgeVersions(gameVersion);
                return res.json(versions);
            } else if (loaderType === 'neoforge') {
                const versions = await fetchNeoForgeVersions(gameVersion);
                return res.json(versions);
            } else if (loaderType === 'paper') {
                const builds = await fetchPaperBuilds(gameVersion);
                return res.json(builds);
            } else if (loaderType === 'purpur') {
                const builds = await fetchPurpurBuilds(gameVersion);
                return res.json(builds);
            } else if (loaderType === 'vanilla') {
                return res.json(['standard']);
            } else {
                return res.json(await fetchFabricLoaderVersions(gameVersion));
            }
        } catch (e) {
            console.error(`[Loader] 获取 ${loaderType} 核心版本失败:`, e.message);
            res.status(500).json({ error: `Failed to fetch ${loaderType} loader versions: ${e.message}` });
        }
    });

    app.get('/api/fabric/versions/loader/:gameVersion', requireAuth, async (req, res) => {
        try {
            res.json(await fetchFabricLoaderVersions(req.params.gameVersion));
        } catch (e) { res.status(500).json({ error: 'Failed to fetch Fabric loader versions' }); }
    });

    app.post('/api/loader/change-version', requireAuth, withInstance, async (req, res) => {
        const { instDir, instState, instanceId } = req;
        const { gameVersion, loaderVersion, loaderType } = req.body;
        const instConf = instanceConfig.instances.find(i => i.id === instanceId);
        const lt = loaderType || (instConf ? instConf.loaderType : 'fabric') || 'fabric';
        const finalLoaderVersion = (lt === 'vanilla') ? (loaderVersion || 'standard') : loaderVersion;

        if (!gameVersion || (!finalLoaderVersion && lt !== 'paper' && lt !== 'purpur')) {
            return res.status(400).json({ error: 'Missing version info' });
        }

        if (instState.process) {
            return res.status(400).json({ error: 'Server is running. Please stop it before changing version.' });
        }

        if (instConf && loaderType && instConf.loaderType !== loaderType) {
            instConf.loaderType = loaderType;
            saveInstances(instanceConfig);
        }

        const loaderName = lt === 'neoforge' ? 'NeoForge' : lt.charAt(0).toUpperCase() + lt.slice(1);
        console.log(`Changing ${loaderName} Server version: MC ${gameVersion}, Loader ${finalLoaderVersion || 'latest'} for instance ${instanceId}`);
        res.json({ success: true, message: 'Version change started' });

        try {
            await installLoaderCore(instanceId, instDir, instState, lt, gameVersion, finalLoaderVersion);
        } catch (e) {
            console.error(e);
            appendLog(instanceId, `[错误] ${loaderName} 核心更换失败: ${e.message}\n`);
        }
    });

    app.post('/api/fabric/change-version', requireAuth, withInstance, async (req, res) => {
        const { instDir, instState, instanceId } = req;
        const { gameVersion, loaderVersion } = req.body;
        if (!gameVersion || !loaderVersion) return res.status(400).json({ error: 'Missing version info' });

        if (instState.process) {
            return res.status(400).json({ error: 'Server is running. Please stop it before changing version.' });
        }

        console.log(`Changing Fabric Server version: MC ${gameVersion}, Loader ${loaderVersion} for instance ${instanceId}`);
        res.json({ success: true, message: 'Version change started' });

        try {
            await installLoaderCore(instanceId, instDir, instState, 'fabric', gameVersion, loaderVersion);
        } catch (e) {
            console.error(e);
            appendLog(instanceId, `[错误] Fabric 核心更换失败: ${e.message}\n`);
        }
    });

    // Modrinth API / AI Translate
    const handleModrinthSearch = async (req, res, forceType) => {
        const { q, facets, offset, limit, index } = req.query;
        try {
            const params = { query: q, limit: limit || 20, offset: offset || 0 };
            let parsedFacets = [];
            if (facets) {
                try {
                    parsedFacets = typeof facets === 'string' ? JSON.parse(facets) : facets;
                } catch (_) {
                    parsedFacets = [];
                }
            }
            if (forceType === 'plugin') {
                const hasPluginLoader = parsedFacets.some(group => Array.isArray(group) && group.some(f => f.startsWith('categories:')));
                if (!hasPluginLoader) {
                    parsedFacets.push(['categories:paper', 'categories:spigot', 'categories:purpur', 'categories:bukkit', 'categories:folia']);
                }
            }
            if (parsedFacets.length > 0) {
                params.facets = JSON.stringify(parsedFacets);
            }
            if (index) params.index = index;

            const response = await axios.get('https://api.modrinth.com/v2/search', {
                params,
                headers: { 'User-Agent': MODRINTH_UA }
            });
            res.json(response.data);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    };

    app.get('/api/mods/modrinth/search', requirePermission('instance.mods'), (req, res) => {
        return handleModrinthSearch(req, res);
    });

    app.get('/api/plugins/modrinth/search', requirePermission('instance.mods'), (req, res) => {
        return handleModrinthSearch(req, res, 'plugin');
    });

    app.get('/api/mods/modrinth/versions', requirePermission('instance.mods'), async (req, res) => {
        try {
            const response = await axios.get('https://api.modrinth.com/v2/tag/game_version', {
                headers: { 'User-Agent': MODRINTH_UA }
            });
            res.json(response.data);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/plugins/modrinth/versions', requirePermission('instance.mods'), async (req, res) => {
        try {
            const response = await axios.get('https://api.modrinth.com/v2/tag/game_version', {
                headers: { 'User-Agent': MODRINTH_UA }
            });
            res.json(response.data);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/mods/modrinth/project/:id', requirePermission('instance.mods'), async (req, res) => {
        try {
            const [project, versions] = await Promise.all([
                axios.get(`https://api.modrinth.com/v2/project/${req.params.id}`, { headers: { 'User-Agent': MODRINTH_UA } }),
                axios.get(`https://api.modrinth.com/v2/project/${req.params.id}/version`, { headers: { 'User-Agent': MODRINTH_UA } })
            ]);
            res.json({ project: project.data, versions: versions.data });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/plugins/modrinth/project/:id', requirePermission('instance.mods'), async (req, res) => {
        try {
            const [project, versions] = await Promise.all([
                axios.get(`https://api.modrinth.com/v2/project/${req.params.id}`, { headers: { 'User-Agent': MODRINTH_UA } }),
                axios.get(`https://api.modrinth.com/v2/project/${req.params.id}/version`, { headers: { 'User-Agent': MODRINTH_UA } })
            ]);
            res.json({ project: project.data, versions: versions.data });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    const handleModrinthDownload = async (req, res, forceType) => {
        const { instDir, instanceId } = req;
        const { url, filename, targetDir, type } = req.body;
        if (!url || !filename) return res.status(400).json({ error: 'URL and filename required' });
        if (typeof filename !== 'string' || path.basename(filename) !== filename) {
            return res.status(400).json({ error: 'Invalid filename' });
        }

        const instConf = instanceConfig.instances.find(i => i.id === instanceId);
        const isPlugin = forceType === 'plugin' || type === 'plugin' || targetDir === 'plugins' ||
            (instConf && ['paper', 'purpur', 'spigot'].includes(instConf.loaderType) && type !== 'mod' && targetDir !== 'mods');

        const subDir = isPlugin ? 'plugins' : 'mods';
        const targetFolder = path.join(instDir, subDir);
        await fs.ensureDir(targetFolder);
        const dest = path.join(targetFolder, filename);
        if (!isPathInside(dest, targetFolder)) return res.status(403).json({ error: 'Access Denied' });

        const itemLabel = isPlugin ? '插件' : '模组';
        appendLog(instanceId, `正在安装${itemLabel}: ${filename}...`);

        try {
            const response = await axios.get(applyGithubProxy(url), { responseType: 'stream' });
            const writer = fs.createWriteStream(dest);
            response.data.pipe(writer);

            writer.on('finish', () => {
                appendLog(instanceId, `成功安装 ${filename} 到 ${subDir}/ 目录\n`);
                res.json({ success: true, targetDir: subDir });
            });

            writer.on('error', (err) => {
                console.error('Download failed', err);
                appendLog(instanceId, `安装失败: ${err.message}\n`);
                res.status(500).json({ error: err.message });
            });

        } catch (e) {
            console.error(e);
            appendLog(instanceId, `安装错误: ${e.message}\n`);
            res.status(500).json({ error: e.message });
        }
    };

    app.post('/api/mods/modrinth/download', requirePermission('instance.mods'), withInstance, (req, res) => {
        return handleModrinthDownload(req, res);
    });

    app.post('/api/plugins/modrinth/download', requirePermission('instance.mods'), withInstance, (req, res) => {
        return handleModrinthDownload(req, res, 'plugin');
    });

    app.post('/api/ai/translate', requireAuth, async (req, res) => {
        const { text, targetLang = 'Chinese' } = req.body;
        if (!text) return res.status(400).json({ error: 'Text is required' });
        if (!appConfig.aiKey || !appConfig.aiEndpoint) {
            return res.status(400).json({ error: 'AI_NOT_CONFIGURED', message: 'AI is not configured in Panel Settings' });
        }

        try {
            const endpoint = appConfig.aiEndpoint.endsWith('/') ? appConfig.aiEndpoint : appConfig.aiEndpoint + '/';
            const response = await axios.post(`${endpoint}chat/completions`, {
                model: appConfig.aiModel,
                messages: [
                    { role: 'system', content: `You are a professional translator specializing in Minecraft and software. Translate the following English text to ${targetLang}. Preserve Markdown if present. Only return the translated text.` },
                    { role: 'user', content: text }
                ],
                temperature: 0.3
            }, {
                headers: {
                    'Authorization': `Bearer ${appConfig.aiKey}`,
                    'Content-Type': 'application/json'
                }
            });

            const translated = response.data.choices[0]?.message?.content?.trim();
            res.json({ translated });
        } catch (e) {
            console.error('AI Translate error:', e.response?.data || e.message);
            res.status(500).json({
                error: 'AI_TRANSLATE_FAILED',
                message: e.response?.data?.error?.message || e.message
            });
        }
    });

    app.post('/api/panel/ai/test', requirePermission('panel.settings'), async (req, res) => {
        const { aiEndpoint, aiKey, aiModel } = req.body;
        if (!aiEndpoint || !aiModel) return res.status(400).json({ error: 'Endpoint and Model required' });

        try {
            const endpoint = aiEndpoint.endsWith('/') ? aiEndpoint : aiEndpoint + '/';
            const response = await axios.post(`${endpoint}chat/completions`, {
                model: aiModel,
                messages: [{ role: 'user', content: 'test' }],
                max_tokens: 5
            }, {
                headers: {
                    'Authorization': `Bearer ${aiKey}`,
                    'Content-Type': 'application/json'
                },
                timeout: 5000
            });
            if (response.data.choices) {
                res.json({ success: true });
            } else {
                res.status(500).json({ error: 'Invalid response from AI provider' });
            }
        } catch (e) {
            res.status(500).json({ error: e.response?.data?.error?.message || e.message });
        }
    });


    // --- 本地模组与插件增强 (轻量限容 LRU Map，防止大 Base64 图标与海量文件无限占用内存) ---
    class BoundedMap extends Map {
        constructor(maxSize = 200) {
            super();
            this.maxSize = maxSize;
        }
        set(key, value) {
            if (this.size >= this.maxSize && !this.has(key)) {
                const firstKey = this.keys().next().value;
                this.delete(firstKey);
            }
            return super.set(key, value);
        }
    }
    const modMetadataCache = new BoundedMap(120);
    const pluginMetadataCache = new BoundedMap(120);
    const fileHashCache = new BoundedMap(300); // prefix:filename:mtime:size -> hash

    const isPluginInstance = (instConf) => {
        return !!(instConf && ['paper', 'purpur', 'spigot'].includes(instConf.loaderType));
    };

    const getFileHash = (filePath) => {
        return new Promise((resolve, reject) => {
            const hash = crypto.createHash('sha1');
            const stream = fs.createReadStream(filePath);
            stream.on('data', (data) => hash.update(data));
            stream.on('end', () => resolve(hash.digest('hex')));
            stream.on('error', reject);
        });
    };

    /**
     * 轻量高效且健壮的简易 YAML 键值解析器 (专门解析 Bukkit/Paper 插件元数据)
     */
    function parseSimpleYaml(yamlStr) {
        const result = {};
        if (!yamlStr || typeof yamlStr !== 'string') return result;
        const lines = yamlStr.split(/\r?\n/);
        let currentKey = null;
        let isBlockScalar = false;
        let blockScalarIndent = 0;
        let blockLines = [];

        for (let i = 0; i < lines.length; i++) {
            const rawLine = lines[i];
            const trimmed = rawLine.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;

            if (isBlockScalar) {
                const indent = rawLine.search(/\S|$/);
                if (indent > blockScalarIndent) {
                    blockLines.push(rawLine.trim());
                    continue;
                } else {
                    result[currentKey] = blockLines.join(' ');
                    isBlockScalar = false;
                    blockLines = [];
                }
            }

            const match = rawLine.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
            if (match) {
                const key = match[1];
                let val = match[2].trim();
                if (val === '|' || val === '>') {
                    isBlockScalar = true;
                    currentKey = key;
                    blockScalarIndent = rawLine.search(/\S|$/);
                    blockLines = [];
                    continue;
                }
                if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                    val = val.slice(1, -1);
                } else if (val.startsWith('[') && val.endsWith(']')) {
                    val = val.slice(1, -1).split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
                }
                result[key] = val;
                currentKey = key;
            }
        }
        if (isBlockScalar && currentKey) {
            result[currentKey] = blockLines.join(' ');
        }
        return result;
    }

    /**
     * 深度解析本地 Minecraft 插件 JAR 包元数据
     * 支持 Bukkit (plugin.yml), Paper (paper-plugin.yml), Bungee (bungee.yml), MANIFEST.MF 及文件名兜底
     */
    function parseLocalPluginJar(filePath) {
        const filename = path.basename(filePath);
        try {
            const zip = new AdmZip(filePath);
            const entries = zip.getEntries();
            const entryMap = new Map();
            for (const entry of entries) {
                entryMap.set(entry.entryName.toLowerCase(), entry);
            }

            let name = null;
            let version = null;
            let description = '';
            let author = '';
            let apiVersion = '';
            let website = '';

            // 1. 尝试 Bukkit / Spigot 标准 plugin.yml 或 Paper 专属 paper-plugin.yml
            const pluginYmlEntry = entryMap.get('plugin.yml') || entryMap.get('paper-plugin.yml') || entryMap.get('bungee.yml');
            if (pluginYmlEntry) {
                try {
                    const rawYaml = pluginYmlEntry.getData().toString('utf8');
                    const meta = parseSimpleYaml(rawYaml);
                    name = meta.name;
                    version = meta.version;
                    description = meta.description || '';
                    apiVersion = meta['api-version'] || meta.apiVersion || '';
                    website = meta.website || meta.url || '';
                    if (Array.isArray(meta.authors)) {
                        author = meta.authors.join(', ');
                    } else if (meta.author) {
                        author = String(meta.author);
                    }
                } catch (_) {}
            }

            // 2. 辅助兜底：如果版本号依然为空，尝试从 MANIFEST.MF 补充
            if (!version) {
                const mfEntry = entryMap.get('meta-inf/manifest.mf');
                if (mfEntry) {
                    const mf = mfEntry.getData().toString('utf8');
                    const mVer = mf.match(/Implementation-Version:\s*([^\r\n]+)/i) ||
                                 mf.match(/Specification-Version:\s*([^\r\n]+)/i);
                    if (mVer) version = mVer[1].trim();
                    if (!name) {
                        const mName = mf.match(/Implementation-Title:\s*([^\r\n]+)/i) ||
                                      mf.match(/Specification-Title:\s*([^\r\n]+)/i);
                        if (mName) name = mName[1].trim();
                    }
                }
            }

            // 3. 辅助兜底：从文件名提取 Name 与 Version
            if (!name || !version) {
                const clean = filename.replace(/\.jar(\.disabled)?$/i, '');
                const m = clean.match(/^([A-Za-z0-9_\u4e00-\u9fa5]+?)[-+]([0-9]+(\.[0-9]+)+.*)$/);
                if (m) {
                    if (!name) name = m[1];
                    if (!version) version = m[2];
                } else {
                    if (!name) name = clean;
                }
            }

            // 4. 提取与转换 Logo 图片为 Base64 Data URL
            let icon_url = null;
            const findPluginIcon = () => {
                const genericIcons = ['icon.png', 'logo.png', 'plugin.png'];
                for (const g of genericIcons) {
                    if (entryMap.has(g)) return entryMap.get(g);
                }
                for (const [key, ent] of entryMap.entries()) {
                    if (key.endsWith('/icon.png') || key.endsWith('/logo.png')) {
                        return ent;
                    }
                }
                return null;
            };

            const imgEntry = findPluginIcon();
            if (imgEntry) {
                try {
                    const buf = imgEntry.getData();
                    if (buf && buf.length > 0 && buf.length <= 1024 * 1024) {
                        let mime = 'image/png';
                        const lowerName = imgEntry.entryName.toLowerCase();
                        if (lowerName.endsWith('.webp')) mime = 'image/webp';
                        else if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) mime = 'image/jpeg';
                        else if (lowerName.endsWith('.svg')) mime = 'image/svg+xml';
                        icon_url = 'data:' + mime + ';base64,' + buf.toString('base64');
                    }
                } catch (_) {}
            }

            return {
                title: name || filename,
                version: version || '未知版本',
                description: (description || '').slice(0, 500),
                author,
                api_version: apiVersion,
                website,
                icon_url,
                source: 'local'
            };
        } catch (e) {
            return {
                title: filename,
                version: '未知版本',
                description: '',
                author: '',
                api_version: '',
                website: '',
                icon_url: null,
                source: 'local'
            };
        }
    }

    const getLocalExtensionList = async (req, res, forceType) => {
        const { dir, type } = req.query;
        const instConf = instanceConfig.instances.find(i => i.id === req.instanceId);
        const isPlugin = forceType === 'plugin' || type === 'plugin' || dir === 'plugins' ||
            (isPluginInstance(instConf) && type !== 'mod' && dir !== 'mods');

        const targetFolder = isPlugin ? 'plugins' : 'mods';
        const fullDir = path.join(req.instDir, targetFolder);
        const cacheMap = isPlugin ? pluginMetadataCache : modMetadataCache;
        const cachePrefix = isPlugin ? 'plugin' : 'mod';

        try {
            if (!fs.existsSync(fullDir)) {
                return res.json([]);
            }

            const files = await fs.readdir(fullDir);
            const jarFiles = files.filter(f => f.endsWith('.jar') || f.endsWith('.jar.disabled'));

            const results = [];
            for (const file of jarFiles) {
                const filePath = path.join(fullDir, file);
                try {
                    const stats = await fs.stat(filePath);
                    const cacheKey = `${cachePrefix}:${file}:${stats.mtime.getTime()}:${stats.size}`;
                    const hash = fileHashCache.get(cacheKey);

                    results.push({
                        name: file,
                        size: stats.size,
                        mtime: stats.mtime,
                        isDisabled: file.endsWith('.disabled'),
                        hash: hash || null,
                        metadata: hash ? (cacheMap.get(hash) || null) : null,
                        extensionType: isPlugin ? 'plugin' : 'mod'
                    });
                } catch (err) {
                    console.error(`[Extensions] Error stat file ${file}:`, err.message);
                }
            }

            res.json(results);
        } catch (e) {
            console.error(`[Extensions] Local list error (${targetFolder}):`, e);
            res.status(500).json({ error: e.message });
        }
    };

    const getLocalExtensionMetadata = async (req, res, forceType) => {
        const { file, dir, type } = req.query;
        if (!file || typeof file !== 'string') return res.status(400).json({ error: 'File name required' });
        if (path.basename(file) !== file) return res.status(400).json({ error: 'Invalid file name' });

        const instConf = instanceConfig.instances.find(i => i.id === req.instanceId);
        const isPlugin = forceType === 'plugin' || type === 'plugin' || dir === 'plugins' ||
            (isPluginInstance(instConf) && type !== 'mod' && dir !== 'mods');

        const targetFolder = isPlugin ? 'plugins' : 'mods';
        const fullDir = path.join(req.instDir, targetFolder);
        const filePath = path.join(fullDir, file);
        if (!isPathInside(filePath, fullDir)) return res.status(403).json({ error: 'Access Denied' });

        const cacheMap = isPlugin ? pluginMetadataCache : modMetadataCache;
        const cachePrefix = isPlugin ? 'plugin' : 'mod';

        try {
            if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'File not found' });

            const stats = await fs.stat(filePath);
            const cacheKey = `${cachePrefix}:${file}:${stats.mtime.getTime()}:${stats.size}`;
            let hash = fileHashCache.get(cacheKey);

            if (!hash) {
                hash = await getFileHash(filePath);
                fileHashCache.set(cacheKey, hash);
            }

            let metadata = cacheMap.get(hash);

            if (!metadata) {
                // 1. 尝试从 Modrinth 远程接口查询
                try {
                    const response = await axios.post('https://api.modrinth.com/v2/version_files', {
                        hashes: [hash],
                        algorithm: 'sha1'
                    }, {
                        headers: { 'User-Agent': MODRINTH_UA },
                        timeout: 5000
                    });

                    const metaMap = response.data;
                    if (metaMap[hash]) {
                        const version = metaMap[hash];
                        const projectRes = await axios.get(`https://api.modrinth.com/v2/project/${version.project_id}`, {
                            headers: { 'User-Agent': MODRINTH_UA },
                            timeout: 3000
                        });
                        metadata = {
                            title: projectRes.data.title,
                            icon_url: projectRes.data.icon_url,
                            version: version.version_number,
                            project_id: version.project_id,
                            description: projectRes.data.description || '',
                            source: 'modrinth'
                        };
                        cacheMap.set(hash, metadata);
                    }
                } catch (e) {
                    // 查询失败平滑降级到本地解析
                }

                // 2. 本地 JAR 文件深度解析
                if (!metadata) {
                    try {
                        const localMeta = isPlugin ? parseLocalPluginJar(filePath) : parseLocalModJar(filePath);
                        if (localMeta) {
                            metadata = localMeta;
                            cacheMap.set(hash, metadata);
                        }
                    } catch (err) {
                        console.warn(`[Extensions] Local jar parse error for ${file}:`, err.message);
                    }
                }
            }

            res.json({ hash, metadata });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    };

    app.get('/api/mods/local/list', requirePermission('instance.mods'), withInstance, (req, res) => {
        return getLocalExtensionList(req, res);
    });

    app.get('/api/plugins/local/list', requirePermission('instance.mods'), withInstance, (req, res) => {
        return getLocalExtensionList(req, res, 'plugin');
    });

    app.get('/api/mods/local/metadata', requirePermission('instance.mods'), withInstance, (req, res) => {
        return getLocalExtensionMetadata(req, res);
    });

    app.get('/api/plugins/local/metadata', requirePermission('instance.mods'), withInstance, (req, res) => {
        return getLocalExtensionMetadata(req, res, 'plugin');
    });

    /**
     * 深度解析本地 Minecraft 模组 JAR 包元数据
     * 支持 Fabric (fabric.mod.json), Quilt (quilt.mod.json), Forge/NeoForge (mods.toml, neoforge.mods.toml, mcmod.info), MANIFEST.MF 及文件名兜底
     */
    function parseLocalModJar(filePath) {
        const filename = path.basename(filePath);
        try {
            const zip = new AdmZip(filePath);
            const entries = zip.getEntries();
            const entryMap = new Map();
            for (const entry of entries) {
                entryMap.set(entry.entryName.toLowerCase(), entry);
            }

            let name = null;
            let version = null;
            let description = '';
            let iconPath = null;
            let modId = '';

            // 1. 尝试 Fabric (fabric.mod.json)
            const fabricEntry = entryMap.get('fabric.mod.json');
            if (fabricEntry) {
                try {
                    const meta = JSON.parse(fabricEntry.getData().toString('utf8'));
                    name = meta.name || meta.id;
                    version = meta.version;
                    description = meta.description || '';
                    modId = meta.id || '';
                    if (typeof meta.icon === 'string') {
                        iconPath = meta.icon;
                    } else if (typeof meta.icon === 'object' && meta.icon) {
                        iconPath = meta.icon['512'] || meta.icon['128'] || meta.icon['64'] || Object.values(meta.icon)[0];
                    }
                } catch (_) {}
            }

            // 2. 尝试 Quilt (quilt.mod.json)
            if (!name) {
                const quiltEntry = entryMap.get('quilt.mod.json');
                if (quiltEntry) {
                    try {
                        const meta = JSON.parse(quiltEntry.getData().toString('utf8'));
                        const qmeta = meta.quilt_loader?.metadata || meta;
                        name = qmeta.name || qmeta.id;
                        version = meta.quilt_loader?.version || qmeta.version;
                        description = qmeta.description || '';
                        modId = qmeta.id || '';
                        if (typeof qmeta.icon === 'string') iconPath = qmeta.icon;
                    } catch (_) {}
                }
            }

            // 3. 尝试 Forge / NeoForge 现代版 (META-INF/neoforge.mods.toml 或 META-INF/mods.toml)
            if (!name) {
                const tomlEntry = entryMap.get('meta-inf/neoforge.mods.toml') || entryMap.get('meta-inf/mods.toml');
                if (tomlEntry) {
                    try {
                        const tomlStr = tomlEntry.getData().toString('utf8');
                        const getTomlVal = (key) => {
                            const reg = new RegExp('^\\s*' + key + '\\s*=\\s*["\']([^"\']+)["\']', 'm');
                            const m = tomlStr.match(reg);
                            return m ? m[1].trim() : null;
                        };
                        const getTomlMulti = (key) => {
                            const reg = new RegExp('^\\s*' + key + '\\s*=\\s*\'\'\'([\\s\\S]*?)\'\'\'', 'm');
                            const m = tomlStr.match(reg);
                            if (m) return m[1].trim();
                            return getTomlVal(key);
                        };

                        modId = getTomlVal('modId') || '';
                        name = getTomlVal('displayName') || modId;
                        version = getTomlVal('version');
                        description = getTomlMulti('description') || '';
                        iconPath = getTomlVal('logoFile');

                        if (version && (version.includes('${') || version === '${file.jarVersion}')) {
                            version = null;
                        }
                    } catch (_) {}
                }
            }

            // 4. 尝试 Forge 传统版 (mcmod.info)
            if (!name) {
                const infoEntry = entryMap.get('mcmod.info');
                if (infoEntry) {
                    try {
                        let raw = infoEntry.getData().toString('utf8').trim();
                        if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
                        const parsed = JSON.parse(raw);
                        const list = Array.isArray(parsed) ? parsed : (parsed.modList || []);
                        if (list.length > 0) {
                            const m = list[0];
                            name = m.name || m.modid;
                            version = m.version;
                            description = m.description || '';
                            modId = m.modid || '';
                            iconPath = m.logoFile;
                        }
                    } catch (_) {}
                }
            }

            // 5. 辅助兜底：如果版本号依然为空，尝试从 MANIFEST.MF 补充
            if (!version) {
                const mfEntry = entryMap.get('meta-inf/manifest.mf');
                if (mfEntry) {
                    const mf = mfEntry.getData().toString('utf8');
                    const mVer = mf.match(/Implementation-Version:\s*([^\r\n]+)/i) ||
                                 mf.match(/Specification-Version:\s*([^\r\n]+)/i);
                    if (mVer) version = mVer[1].trim();
                    if (!name) {
                        const mName = mf.match(/Implementation-Title:\s*([^\r\n]+)/i) ||
                                      mf.match(/Specification-Title:\s*([^\r\n]+)/i);
                        if (mName) name = mName[1].trim();
                    }
                }
            }

            // 6. 辅助兜底：从文件名提取 Name 与 Version
            if (!name || !version) {
                const clean = filename.replace(/\.jar$/i, '');
                const m = clean.match(/^([A-Za-z0-9_\u4e00-\u9fa5]+?)[-+]([0-9]+(\.[0-9]+)+.*)$/);
                if (m) {
                    if (!name) name = m[1];
                    if (!version) version = m[2];
                } else {
                    if (!name) name = clean;
                }
            }

            // 7. 提取与转换 Logo 图片为 Base64 Data URL
            let icon_url = null;
            const findImageEntry = () => {
                if (iconPath) {
                    const cleanIcon = iconPath.replace(/^\//, '').toLowerCase();
                    if (entryMap.has(cleanIcon)) return entryMap.get(cleanIcon);
                    if (modId) {
                        const candidate1 = 'assets/' + modId.toLowerCase() + '/' + cleanIcon;
                        if (entryMap.has(candidate1)) return entryMap.get(candidate1);
                        const candidate2 = 'assets/' + modId.toLowerCase() + '/textures/gui/title/' + cleanIcon;
                        if (entryMap.has(candidate2)) return entryMap.get(candidate2);
                    }
                    const baseIconName = path.basename(cleanIcon);
                    for (const [key, ent] of entryMap.entries()) {
                        if (key.endsWith('/' + baseIconName) || key === baseIconName) {
                            return ent;
                        }
                    }
                }
                const genericIcons = ['icon.png', 'pack.png', 'logo.png'];
                for (const g of genericIcons) {
                    if (entryMap.has(g)) return entryMap.get(g);
                }
                for (const [key, ent] of entryMap.entries()) {
                    if ((key.startsWith('assets/') && (key.endsWith('/icon.png') || key.endsWith('/logo.png'))) ||
                        key.endsWith('icon.png') || key.endsWith('logo.png')) {
                        return ent;
                    }
                }
                return null;
            };

            const imgEntry = findImageEntry();
            if (imgEntry) {
                try {
                    const buf = imgEntry.getData();
                    if (buf && buf.length > 0 && buf.length <= 1024 * 1024) {
                        let mime = 'image/png';
                        const lowerName = imgEntry.entryName.toLowerCase();
                        if (lowerName.endsWith('.webp')) mime = 'image/webp';
                        else if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) mime = 'image/jpeg';
                        else if (lowerName.endsWith('.svg')) mime = 'image/svg+xml';
                        icon_url = 'data:' + mime + ';base64,' + buf.toString('base64');
                    }
                } catch (_) {}
            }

            return {
                title: name || filename,
                version: version || '未知版本',
                description: (description || '').slice(0, 500),
                icon_url,
                source: 'local'
            };
        } catch (e) {
            return {
                title: filename,
                version: '未知版本',
                description: '',
                icon_url: null,
                source: 'local'
            };
        }
    }

    // 2. 保存面板配置
    app.post('/api/panel/config', requirePermission('panel.settings'), async (req, res) => {
        try {
            const { host, port, defaultLang, theme, consoleInfoPosition, loaderType, jarName, javaArgs, sessionTimeout, maxLogHistory, monitorInterval, javaPath, aiEndpoint, aiKey, aiModel, githubProxy, appearance, webhooks } = req.body;

            // 验证配置
            if (host !== undefined) {
                if (typeof host !== 'string' || !host.trim()) {
                    return res.status(400).json({ error: '无效的监听地址' });
                }
                if (host.trim().length > 255) {
                    return res.status(400).json({ error: '监听地址长度不能超过 255 个字符' });
                }
            }
            if (port && (port < 1024 || port > 65535)) {
                return res.status(400).json({ error: '端口必须在 1024-65535 之间' });
            }
            if (defaultLang && !['zh', 'en'].includes(defaultLang)) {
                return res.status(400).json({ error: '语言必须是 zh 或 en' });
            }
            if (theme && !['light', 'dark', 'auto'].includes(theme)) {
                return res.status(400).json({ error: '主题必须是 light, dark 或 auto' });
            }
            if (jarName && !jarName.endsWith('.jar')) {
                return res.status(400).json({ error: 'JAR文件名必须以 .jar 结尾' });
            }
            if (sessionTimeout && (sessionTimeout < 1 || sessionTimeout > 365)) {
                return res.status(400).json({ error: '会话超时必须在 1-365 天之间' });
            }
            if (maxLogHistory && (maxLogHistory < 100 || maxLogHistory > 10000)) {
                return res.status(400).json({ error: '日志历史条数必须在 100-10000 之间' });
            }
            if (monitorInterval && (monitorInterval < 1000 || monitorInterval > 10000)) {
                return res.status(400).json({ error: '监控刷新间隔必须在 1000-10000ms 之间' });
            }
            if (consoleInfoPosition && !['top', 'sidebar', 'hide'].includes(consoleInfoPosition)) {
                return res.status(400).json({ error: '无效的控制台信息展示位置' });
            }
            if (loaderType && !['fabric', 'forge', 'neoforge', 'paper', 'purpur', 'spigot', 'vanilla'].includes(loaderType)) {
                return res.status(400).json({ error: '无效的加载器类型' });
            }

            if (host !== undefined) appConfig.host = host.trim();
            if (port !== undefined) appConfig.port = port;
            if (defaultLang !== undefined) appConfig.defaultLang = defaultLang;
            if (theme !== undefined) appConfig.theme = theme;
            if (loaderType !== undefined) appConfig.loaderType = loaderType;
            if (jarName !== undefined) appConfig.jarName = jarName;
            if (javaArgs !== undefined) appConfig.javaArgs = javaArgs;
            if (webhooks !== undefined) appConfig.webhooks = webhooks;
            if (sessionTimeout !== undefined) appConfig.sessionTimeout = sessionTimeout;
            if (maxLogHistory !== undefined) appConfig.maxLogHistory = maxLogHistory;
            if (monitorInterval !== undefined) appConfig.monitorInterval = monitorInterval;
            if (javaPath !== undefined) appConfig.javaPath = javaPath;
            if (aiEndpoint !== undefined) appConfig.aiEndpoint = aiEndpoint;
            if (aiKey !== undefined) appConfig.aiKey = aiKey;
            if (aiModel !== undefined) appConfig.aiModel = aiModel;
            if (githubProxy !== undefined) appConfig.githubProxy = githubProxy;
            if (consoleInfoPosition !== undefined) appConfig.consoleInfoPosition = consoleInfoPosition;
            if (appearance !== undefined) {
                if (!appConfig.appearance) appConfig.appearance = {};
                if (appearance.logo !== undefined) appConfig.appearance.logo = appearance.logo;
                if (appearance.backgroundImage !== undefined) appConfig.appearance.backgroundImage = appearance.backgroundImage;
                if (appearance.sidebarOpacity !== undefined) appConfig.appearance.sidebarOpacity = Math.max(0, Math.min(1, Number(appearance.sidebarOpacity)));
                if (appearance.contentOpacity !== undefined) appConfig.appearance.contentOpacity = Math.max(0, Math.min(1, Number(appearance.contentOpacity)));
                if (appearance.cardOpacity !== undefined) appConfig.appearance.cardOpacity = Math.max(0, Math.min(1, Number(appearance.cardOpacity)));
                if (appearance.loginOpacity !== undefined) appConfig.appearance.loginOpacity = Math.max(0, Math.min(1, Number(appearance.loginOpacity)));
                if (appearance.instanceOpacity !== undefined) appConfig.appearance.instanceOpacity = Math.max(0, Math.min(1, Number(appearance.instanceOpacity)));
            }

            // 保存到文件
            await fs.writeJson(CONFIG_FILE, appConfig, { spaces: 2 });

            res.json({ success: true, message: '配置已保存,需要重启面板才能生效' });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // 3. 重置 2FA
    app.get('/api/panel/2fa/generate', requirePermission('panel.settings'), async (req, res) => {
        try {
            const secret = authenticator.generateSecret();
            const otpauth = authenticator.keyuri('Admin', '4YPanel', secret);
            QRCode.toDataURL(otpauth, (err, qr) => {
                if (err) throw err;
                res.json({ secret, qr });
            });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/panel/2fa/verify', requirePermission('panel.settings'), async (req, res) => {
        const { secret, token } = req.body;
        try {
            if (!authenticator.check(token, secret)) return res.status(400).json({ error: 'Invalid Code' });
            appConfig.secret = secret;
            await fs.writeJson(CONFIG_FILE, appConfig, { spaces: 2 });
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/panel/2fa/disable', requirePermission('panel.settings'), async (req, res) => {
        try {
            appConfig.secret = '';
            await fs.writeJson(CONFIG_FILE, appConfig, { spaces: 2 });
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/panel/account/update', requirePermission('panel.settings'), async (req, res) => {
        const { username, currentPassword, newPassword } = req.body;
        try {
            if (!username) {
                return res.status(400).json({ error: '用户名不能为空' });
            }

            // 1. 验证当前密码
            if (!currentPassword) {
                return res.status(400).json({ error: '必须输入当前密码进行安全校验' });
            }
            const { hash } = hashPassword(currentPassword, appConfig.passwordSalt);
            if (hash !== appConfig.passwordHash) {
                return res.status(400).json({ error: '当前密码验证错误' });
            }

            // 2. 更新用户名
            appConfig.username = username;

            // 3. 更新密码 (如果提供了新密码)
            if (newPassword) {
                if (newPassword.length < 6) {
                    return res.status(400).json({ error: '新密码长度不能少于 6 位' });
                }
                const { hash: newHash, salt: newSalt } = hashPassword(newPassword);
                appConfig.passwordHash = newHash;
                appConfig.passwordSalt = newSalt;
            }

            await fs.writeJson(CONFIG_FILE, appConfig, { spaces: 2 });
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // 4. 重启面板
    // 4. 重启面板
    app.post('/api/panel/restart', requirePermission('panel.settings'), (req, res) => {
        res.json({ success: true, message: '面板正在重启...' });
        setTimeout(() => {
            // Exit with 100 to signal master to restart this worker
            process.exit(100);
        }, 1000);
    });

    // ==================== 全局面板备份与回档原生集成 ====================
    const BACKUP_CHUNK_TEMP_DIR = path.join(DATA_DIR, 'backup_chunks');
    fs.ensureDirSync(BACKUP_CHUNK_TEMP_DIR);

    const isSafeBackupFile = (filename) => {
        if (!filename || typeof filename !== 'string') return false;
        const base = path.basename(filename);
        if (base !== filename || filename.includes('..') || filename.includes('/') || filename.includes('\\')) return false;
        if (!filename.toLowerCase().endsWith('.zip')) return false;
        const fullPath = path.resolve(path.join(GLOBAL_BACKUP_DIR, filename));
        return isPathInside(fullPath, GLOBAL_BACKUP_DIR);
    };

    // 读取备份 zip 的条目清单（不解压内容；优先使用系统 unzip -Z1，避免大文件读入内存）
    const listBackupEntries = async (zipPath) => {
        try {
            const { execFile } = require('child_process');
            const out = await new Promise((resolve, reject) => {
                execFile('unzip', ['-Z1', zipPath], { maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
                    if (err) reject(err); else resolve(String(stdout || ''));
                });
            });
            return out.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        } catch (_) {
            try {
                const zip = new AdmZip(zipPath);
                return zip.getEntries().map(e => e.entryName).filter(Boolean);
            } catch (_) {
                return [];
            }
        }
    };

    const buildBackupManifest = (entries) => {
        const dataSet = new Set();
        const javaSet = new Set();
        const instanceSet = new Set();
        for (const raw of (entries || [])) {
            const name = String(raw || '').replace(/^(\.\/)+/, '').replace(/^\/+/, '');
            if (!name || name.startsWith('__MACOSX/')) continue;
            const parts = name.split('/').filter(Boolean);
            if (!parts.length) continue;
            if (parts[0] === 'data') {
                if (parts[1] === 'java') {
                    if (parts[2]) javaSet.add(parts[2]);
                } else if (parts[1]) {
                    dataSet.add(parts[1]);
                }
            } else if (parts[0] === 'instances') {
                if (parts[1]) instanceSet.add(parts[1]);
            }
        }
        const sortNames = arr => [...arr].sort((a, b) => a.localeCompare(b));
        return {
            data: sortNames(dataSet),
            java: sortNames(javaSet),
            instances: sortNames(instanceSet)
        };
    };

    const summarizeBackupMetaOptions = (manifest) => ({
        configs: manifest.data.length > 0,
        java: manifest.java,
        instances: manifest.instances
    });

    const normalizeRestoreSelection = (selection) => {
        if (!selection || typeof selection !== 'object') return null;
        const cleanNames = (arr) => {
            if (!Array.isArray(arr)) return [];
            const out = [];
            const seen = new Set();
            for (const raw of arr) {
                if (typeof raw !== 'string') continue;
                const name = raw.trim();
                if (!name || name === '.' || name === '..') continue;
                if (name.includes('/') || name.includes('\\') || name.includes('\0')) continue;
                if (path.basename(name) !== name) continue;
                if (seen.has(name)) continue;
                seen.add(name);
                out.push(name);
            }
            return out;
        };
        const data = cleanNames(selection.data).filter(n => n !== 'java');
        const java = cleanNames(selection.java);
        const instances = cleanNames(selection.instances);
        if (!data.length && !java.length && !instances.length) return { data: [], java: [], instances: [], empty: true };
        return { data, java, instances, empty: false };
    };

    /**
     * 高可用、无损系统备份解压管道
     * 1. 优先调用系统原生 unzip，重置 UNZIP/ZIPINFO 环境变量，100% 还原 0755 权限与符号链接，且流式解压无需将数 GB 读入 V8 堆内存；
     * 2. 备用尝试系统原生 tar (Linux 原生支持 tar -xf)；
     * 3. 终极降级方案：使用 AdmZip 解压，并逐项恢复 entry.attr 记录的 POSIX 文件权限与软链接。
     */
    const extractBackupArchive = async (zipPath, targetDir) => {
        await fs.ensureDir(targetDir);

        // 方案 1: 系统原生 unzip
        try {
            const { execFileSync } = require('child_process');
            const cleanEnv = { ...process.env, UNZIP: '', ZIPINFO: '' };
            execFileSync('unzip', ['-qo', zipPath, '-d', targetDir], { env: cleanEnv, stdio: 'pipe' });
            return true;
        } catch (unzipErr) {
            console.warn('[ExtractArchive] 系统 unzip 执行失败，尝试降级方案:', unzipErr.message);
        }

        // 方案 2: 系统原生 tar
        try {
            const { execFileSync } = require('child_process');
            execFileSync('tar', ['-xf', zipPath, '-C', targetDir], { stdio: 'pipe' });
            return true;
        } catch (tarErr) {
            console.warn('[ExtractArchive] 系统 tar 执行失败，尝试 AdmZip 智能降级方案:', tarErr.message);
        }

        // 方案 3: AdmZip 智能降级（显式恢复文件模式与符号链接）
        const zip = new AdmZip(zipPath);
        const entries = zip.getEntries();
        for (const entry of entries) {
            const outPath = path.join(targetDir, entry.entryName);
            if (entry.isDirectory) {
                fs.ensureDirSync(outPath);
                continue;
            }

            fs.ensureDirSync(path.dirname(outPath));
            const mode = (entry.attr >>> 16) & 0o777;
            const isSymlink = ((entry.attr >>> 16) & 0o120000) === 0o120000;

            if (isSymlink) {
                const linkTarget = entry.getData().toString('utf8').trim();
                try {
                    if (fs.existsSync(outPath) || fs.lstatSync(outPath).isSymbolicLink()) {
                        fs.unlinkSync(outPath);
                    }
                } catch (_) {}
                try {
                    fs.symlinkSync(linkTarget, outPath);
                } catch (err) {
                    fs.writeFileSync(outPath, entry.getData());
                }
            } else {
                fs.writeFileSync(outPath, entry.getData());
                if (mode) {
                    try {
                        fs.chmodSync(outPath, mode);
                    } catch (_) {}
                }
            }
        }
        return true;
    };

    const requireBackupAccess = (req, res, next) => {
        if (appConfig && appConfig.isSetup) {
            if (!req.session || !req.session.authenticated) {
                // 支持登录界面/灾难恢复场景通过管理员密码验证授权
                const candidatePass = req.headers['x-admin-password'] || req.body?.adminPassword || req.query?.adminPassword;
                if (candidatePass && appConfig.passwordHash) {
                    const salt = appConfig.passwordSalt || '';
                    const hashed = hashPassword(candidatePass, salt).hash;
                    if (hashed === appConfig.passwordHash) {
                        return next();
                    } else {
                        return res.status(401).json({ error: '管理员密码错误，无法执行灾难恢复' });
                    }
                }
                return res.status(401).json({ error: '未授权：请先登录或提供管理员密码' });
            }
            if (req.session.isSubAccount) {
                const perms = req.session.permissions || [];
                if (!perms.includes('instance.backups') && !perms.includes('panel.settings')) {
                    return res.status(403).json({ error: '无权操作面板备份' });
                }
            }
        }
        next();
    };

    const createGlobalBackup = async (options = { configs: true, java: [], instances: [] }, note = '') => {
        await fs.ensureDir(GLOBAL_BACKUP_DIR);
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const filename = `global_backup_${timestamp}.zip`;
        const zipPath = path.join(GLOBAL_BACKUP_DIR, filename);

        const instConf = await fs.readJson(path.join(DATA_DIR, 'instances.json')).catch(() => ({ instances: [] }));
        instConf.instances.forEach(inst => appendLog(inst.id, `[系统] 全局备份开始: ${filename}...\n`));

        // 1. 安全刷盘：检查并通知运行中的 Minecraft 服务端保存世界数据
        const runningInstances = [];
        for (const [id, state] of instancesState) {
            if (state.process && state.process.stdin && !state.process.stdin.destroyed) {
                runningInstances.push(state);
                try {
                    state.process.stdin.write('save-off\n');
                    state.process.stdin.write('save-all flush\n');
                    appendLog(id, '[系统] 全局备份前安全刷盘 (save-all flush)...\n');
                } catch (_) {}
            }
        }
        if (runningInstances.length > 0) {
            // 等待 1.5 秒确保世界缓存数据完全落盘
            await new Promise(r => setTimeout(r, 1500));
        }

        const restoreRunningSaves = () => {
            for (const state of runningInstances) {
                try {
                    if (state.process && state.process.stdin && !state.process.stdin.destroyed) {
                        state.process.stdin.write('save-on\n');
                    }
                } catch (_) {}
            }
        };

        return new Promise((resolve, reject) => {
            const output = fs.createWriteStream(zipPath);
            const archive = archiver('zip', { zlib: { level: 5 } });

            output.on('close', async () => {
                restoreRunningSaves();
                const metaPath = zipPath + '.meta.json';
                await fs.writeJson(metaPath, { note, options, createdAt: new Date() }, { spaces: 2 });
                instConf.instances.forEach(inst => appendLog(inst.id, `[系统] 全局备份完成！大小: ${(archive.pointer() / 1024 / 1024).toFixed(1)} MB\n`));
                resolve({ filename, size: archive.pointer() });
            });

            archive.on('error', (err) => {
                restoreRunningSaves();
                instConf.instances.forEach(inst => appendLog(inst.id, `[错误] 全局备份失败: ${err.message}\n`));
                reject(err);
            });

            archive.pipe(output);

            // 2. 备份面板配置与子目录数据（包含 appearance, frp, scroll_storage，排除临时缓存）
            if (options.configs && fs.existsSync(DATA_DIR)) {
                const excludeDataItems = new Set(['java', 'backup_chunks', 'tmp_uploads', 'avatar_cache', 'map_cache', 'panel.pid', 'panel.log', 'global_backups']);
                const entries = fs.readdirSync(DATA_DIR);
                for (const entry of entries) {
                    if (excludeDataItems.has(entry)) continue;
                    const fullPath = path.join(DATA_DIR, entry);
                    const stat = fs.statSync(fullPath);
                    if (stat.isFile()) {
                        archive.file(fullPath, { name: `data/${entry}` });
                    } else if (stat.isDirectory()) {
                        archive.directory(fullPath, `data/${entry}`);
                    }
                }
            }

            // 3. 备份 Java 环境
            if (Array.isArray(options.java)) {
                for (const javaId of options.java) {
                    const javaPath = path.join(DATA_DIR, 'java', javaId);
                    if (fs.existsSync(javaPath)) {
                        archive.directory(javaPath, `data/java/${javaId}`);
                    }
                }
            } else if (options.java === true) {
                const javaDir = path.join(DATA_DIR, 'java');
                if (fs.existsSync(javaDir)) archive.directory(javaDir, 'data/java');
            }

            // 4. 备份 Minecraft 实例数据（排除内部嵌套 backups/ 与临时日志）
            const archiveInstance = (instId) => {
                const instPath = path.join(INSTANCES_DIR, instId);
                if (!fs.existsSync(instPath)) return;
                const entries = fs.readdirSync(instPath);
                for (const entry of entries) {
                    if (entry === 'backups' || entry === 'panel.log') continue;
                    const fullPath = path.join(instPath, entry);
                    const stat = fs.statSync(fullPath);
                    if (stat.isFile()) {
                        archive.file(fullPath, { name: `instances/${instId}/${entry}` });
                    } else if (stat.isDirectory()) {
                        archive.directory(fullPath, `instances/${instId}/${entry}`);
                    }
                }
            };

            if (Array.isArray(options.instances)) {
                for (const instId of options.instances) {
                    archiveInstance(instId);
                }
            } else if (options.instances === true) {
                if (fs.existsSync(INSTANCES_DIR)) {
                    const allInsts = fs.readdirSync(INSTANCES_DIR);
                    for (const id of allInsts) {
                        archiveInstance(id);
                    }
                }
            }

            archive.finalize();
        });
    };

    app.get('/api/panel/backups/list', requireBackupAccess, async (req, res) => {
        try {
            const backups = [];
            if (fs.existsSync(GLOBAL_BACKUP_DIR)) {
                const files = await fs.readdir(GLOBAL_BACKUP_DIR);
                for (const file of files) {
                    if (file.endsWith('.zip')) {
                        const filePath = path.join(GLOBAL_BACKUP_DIR, file);
                        const stat = await fs.stat(filePath);
                        const metaPath = filePath + '.meta.json';
                        let meta = { note: '', options: {} };
                        if (fs.existsSync(metaPath)) {
                            try { meta = await fs.readJson(metaPath); } catch (e) { }
                        }
                        backups.push({
                            name: file,
                            size: stat.size,
                            mtime: stat.mtime,
                            note: meta.note || '',
                            options: meta.options || {}
                        });
                    }
                }
            }
            backups.sort((a, b) => b.mtime - a.mtime);
            res.json(backups);
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/panel/backups/create', requireBackupAccess, async (req, res) => {
        const { options, note } = req.body;
        try {
            const result = await createGlobalBackup(options, note);
            res.json({ success: true, ...result });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/panel/backups/delete', requireBackupAccess, async (req, res) => {
        const { filename } = req.body;
        if (!isSafeBackupFile(filename)) {
            return res.status(400).json({ error: '非法的文件名' });
        }
        const zipPath = path.join(GLOBAL_BACKUP_DIR, filename);
        try {
            if (fs.existsSync(zipPath)) {
                await fs.remove(zipPath);
                const metaPath = zipPath + '.meta.json';
                if (fs.existsSync(metaPath)) await fs.remove(metaPath).catch(() => { });
                res.json({ success: true });
            } else {
                res.status(404).json({ error: '备份文件不存在' });
            }
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/panel/backups/download', requireBackupAccess, (req, res) => {
        const { filename } = req.query;
        if (!isSafeBackupFile(filename)) {
            return res.status(400).send('非法的文件名');
        }
        const zipPath = path.join(GLOBAL_BACKUP_DIR, filename);
        if (!fs.existsSync(zipPath)) return res.status(404).send('备份未找到');
        res.download(zipPath);
    });

    const handleBackupImport = async (req, res) => {
        if (!req.file) return res.status(400).json({ error: '未上传文件' });
        const safeName = path.basename(req.file.originalname).replace(/[\\/:*?"<>|]/g, '_');
        if (!isSafeBackupFile(safeName)) return res.status(400).json({ error: '非法的备份压缩包文件' });
        const targetPath = path.join(GLOBAL_BACKUP_DIR, safeName);
        if (!isPathInside(targetPath, GLOBAL_BACKUP_DIR)) return res.status(403).json({ error: 'Access Denied' });
        try {
            await fs.move(req.file.path, targetPath, { overwrite: true });
            const metaPath = targetPath + '.meta.json';
            const manifest = buildBackupManifest(await listBackupEntries(targetPath));
            await fs.writeJson(metaPath, { note: '导入的备份', createdAt: new Date(), options: summarizeBackupMetaOptions(manifest) }, { spaces: 2 });
            res.json({ success: true, filename: path.basename(targetPath) });
        } catch (e) { res.status(500).json({ error: e.message }); }
    };

    const handleChunkInit = async (req, res) => {
        const { fileName, fileSize, totalChunks } = req.body;
        const safeName = path.basename(fileName || '').replace(/[\\/:*?"<>|]/g, '_');
        if (!isSafeBackupFile(safeName)) return res.status(400).json({ error: '非法的备份压缩包文件名' });
        const uploadId = crypto.randomBytes(16).toString('hex');
        const chunkDir = path.join(BACKUP_CHUNK_TEMP_DIR, uploadId);
        await fs.ensureDir(chunkDir);
        await fs.writeJson(path.join(chunkDir, '.meta'), {
            fileName: safeName,
            fileSize,
            totalChunks,
            createdAt: Date.now()
        });
        res.json({ uploadId });
    };

    const handleChunkUpload = async (req, res) => {
        const { uploadId, chunkIndex } = req.body;
        if (!uploadId || chunkIndex === undefined) return res.status(400).json({ error: '缺少分片参数' });
        const chunkDir = path.join(BACKUP_CHUNK_TEMP_DIR, uploadId);
        const metaPath = path.join(chunkDir, '.meta');
        if (!fs.existsSync(metaPath)) return res.status(404).json({ error: '上传会话已失效' });

        try {
            const chunkFile = path.join(chunkDir, String(chunkIndex).padStart(6, '0'));
            await fs.move(req.file.path, chunkFile, { overwrite: true });
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    };

    const handleChunkComplete = async (req, res) => {
        const { uploadId } = req.body;
        if (!uploadId) return res.status(400).json({ error: '缺少 uploadId' });
        const chunkDir = path.join(BACKUP_CHUNK_TEMP_DIR, uploadId);
        const metaPath = path.join(chunkDir, '.meta');
        if (!fs.existsSync(metaPath)) return res.status(404).json({ error: '上传会话已失效' });

        try {
            const meta = await fs.readJson(metaPath);
            const { fileName, totalChunks } = meta;
            if (!isSafeBackupFile(fileName)) return res.status(400).json({ error: '非法的备份文件' });
            const finalPath = path.join(GLOBAL_BACKUP_DIR, fileName);
            if (!isPathInside(finalPath, GLOBAL_BACKUP_DIR)) return res.status(403).json({ error: 'Access Denied' });
            await fs.ensureDir(GLOBAL_BACKUP_DIR);

            // 使用 Node.js Stream Pipeline 流式拼接分片，杜绝内存堆积与背压截断
            const writeStream = fs.createWriteStream(finalPath);
            try {
                for (let i = 0; i < totalChunks; i++) {
                    const chunkFile = path.join(chunkDir, String(i).padStart(6, '0'));
                    if (!fs.existsSync(chunkFile)) {
                        writeStream.destroy();
                        await fs.remove(finalPath).catch(() => { });
                        return res.status(400).json({ error: `缺少分片 ${i}` });
                    }
                    const readStream = fs.createReadStream(chunkFile);
                    await pipeline(readStream, writeStream, { end: false });
                }
                await new Promise((resolve, reject) => {
                    writeStream.end(resolve);
                    writeStream.on('error', reject);
                });
            } catch (streamErr) {
                writeStream.destroy();
                await fs.remove(finalPath).catch(() => { });
                throw streamErr;
            }

            const metaJsonPath = finalPath + '.meta.json';
            const manifest = buildBackupManifest(await listBackupEntries(finalPath));
            await fs.writeJson(metaJsonPath, { note: '导入的备份', createdAt: new Date(), options: summarizeBackupMetaOptions(manifest) }, { spaces: 2 });
            await fs.remove(chunkDir);
            res.json({ success: true, filename: path.basename(finalPath) });
        } catch (e) {
            res.status(500).json({ error: e.message });
            try { await fs.remove(path.join(BACKUP_CHUNK_TEMP_DIR, uploadId)); } catch (_) { }
        }
    };

    const handleChunkCancel = async (req, res) => {
        const { uploadId } = req.body;
        if (!uploadId) return res.status(400).json({ error: '缺少 uploadId' });
        try {
            const chunkDir = path.join(BACKUP_CHUNK_TEMP_DIR, uploadId);
            if (fs.existsSync(chunkDir)) await fs.remove(chunkDir);
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    };

    app.get('/api/panel/backups/contents', requireBackupAccess, async (req, res) => {
        const filename = req.query.filename;
        if (!isSafeBackupFile(filename)) return res.status(400).json({ error: '非法的备份文件名' });
        const zipPath = path.join(GLOBAL_BACKUP_DIR, filename);
        if (!isPathInside(zipPath, GLOBAL_BACKUP_DIR)) return res.status(403).json({ error: 'Access Denied' });
        if (!fs.existsSync(zipPath)) return res.status(404).json({ error: '备份文件不存在' });
        try {
            const entries = await listBackupEntries(zipPath);
            const manifest = buildBackupManifest(entries);
            let meta = {};
            const metaPath = zipPath + '.meta.json';
            if (fs.existsSync(metaPath)) {
                try { meta = await fs.readJson(metaPath); } catch (_) {}
            }
            res.json({
                filename,
                note: meta.note || '',
                createdAt: meta.createdAt || null,
                options: meta.options || summarizeBackupMetaOptions(manifest),
                manifest
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    const handleBackupRestore = async (req, res) => {
        const { filename, selection } = req.body;
        if (!isSafeBackupFile(filename)) return res.status(400).json({ error: '非法的备份压缩包' });
        const zipPath = path.join(GLOBAL_BACKUP_DIR, filename);
        if (!isPathInside(zipPath, GLOBAL_BACKUP_DIR)) return res.status(403).json({ error: 'Access Denied' });
        if (!fs.existsSync(zipPath)) return res.status(404).json({ error: '备份文件不存在' });

        let restoreSelection = null;
        if (selection !== undefined && selection !== null) {
            restoreSelection = normalizeRestoreSelection(selection);
            if (!restoreSelection || restoreSelection.empty) {
                return res.status(400).json({ error: '请至少选择一项要恢复的内容' });
            }
            const manifest = buildBackupManifest(await listBackupEntries(zipPath));
            const missing = [];
            for (const n of restoreSelection.data) if (!manifest.data.includes(n)) missing.push('data/' + n);
            for (const n of restoreSelection.java) if (!manifest.java.includes(n)) missing.push('data/java/' + n);
            for (const n of restoreSelection.instances) if (!manifest.instances.includes(n)) missing.push('instances/' + n);
            if (missing.length) {
                return res.status(400).json({ error: '备份中不包含所选内容: ' + missing.join(', ') });
            }
        }

        // 先返回响应告知前端回档已开始
        res.json({ success: true, message: '回档流程已启动', selective: !!restoreSelection });

        // 异步执行完整的安全停机、解压与覆盖
        (async () => {
            const tempExtractDir = path.join(os.tmpdir(), `panel-restore-${Date.now()}`);
            try {
                // 1. 安全停机所有运行中的 Minecraft 服务器
                const runningServers = [];
                for (const [id, state] of instancesState) {
                    if (state.process) {
                        runningServers.push({ id, state });
                    }
                }

                if (runningServers.length > 0) {
                    io.emit('restore_progress', { percent: 10, message: '正在安全保存并停止所有运行中的实例...' });
                    for (const { id, state } of runningServers) {
                        try {
                            appendLog(id, '[系统] 全局备份回档中，正在保存世界并停止服务器...\n');
                            state.stopping = true;
                            if (state.process.stdin && !state.process.stdin.destroyed) {
                                state.process.stdin.write('stop\n');
                            }
                        } catch (e) { }
                    }

                    // 等待所有实例退出，最多等待 30 秒（为大型 Mod 整合包预留充足刷盘落盘时间）
                    const waitStartTime = Date.now();
                    while (Date.now() - waitStartTime < 30000) {
                        const stillRunning = runningServers.some(({ state }) => state.process !== null);
                        if (!stillRunning) break;
                        await new Promise(r => setTimeout(r, 500));
                    }

                    // 如果仍有实例未退出，强制终止
                    for (const { id, state } of runningServers) {
                        if (state.process) {
                            try {
                                appendLog(id, '[系统] 服务端未在预期时间内退出，强制终止以完成回档\n');
                                state.process.kill('SIGKILL');
                            } catch (e) { }
                        }
                    }
                }

                // 2. 解压备份到临时目录（使用 extractBackupArchive 原生无损解压，完整保留 0755 权限与符号链接）
                io.emit('restore_progress', { percent: 35, message: '正在解压备份文件...' });
                await extractBackupArchive(zipPath, tempExtractDir);

                if (!restoreSelection) {
                    // 旧行为：整包回档
                    // 3. 还原系统配置与运行时数据（整目录覆盖，保留 appearance, frp, scroll_storage 等）
                    io.emit('restore_progress', { percent: 65, message: '正在还原面板配置与运行时数据...' });
                    const dataRestoreDir = path.join(tempExtractDir, 'data');
                    if (fs.existsSync(dataRestoreDir)) {
                        await fs.copy(dataRestoreDir, DATA_DIR, { overwrite: true });
                    }

                    // 4. 还原实例数据
                    io.emit('restore_progress', { percent: 85, message: '正在还原 Minecraft 实例数据...' });
                    const instancesRestoreDir = path.join(tempExtractDir, 'instances');
                    if (fs.existsSync(instancesRestoreDir)) {
                        await fs.copy(instancesRestoreDir, INSTANCES_DIR, { overwrite: true });
                    }
                } else {
                    const replacePath = async (src, dest) => {
                        if (!fs.existsSync(src)) return false;
                        await fs.ensureDir(path.dirname(dest));
                        await fs.remove(dest).catch(() => {});
                        await fs.copy(src, dest, { overwrite: true });
                        return true;
                    };

                    // 3. 选择性还原面板配置与数据（顶层 data/* 项，逐项替换）
                    const totalSelected = restoreSelection.data.length + restoreSelection.java.length + restoreSelection.instances.length;
                    let doneCount = 0;
                    const progress = () => Math.min(95, 50 + Math.round((doneCount / Math.max(1, totalSelected)) * 35));

                    for (const item of restoreSelection.data) {
                        const src = path.join(tempExtractDir, 'data', item);
                        const dest = path.join(DATA_DIR, item);
                        if (await replacePath(src, dest)) doneCount++;
                        io.emit('restore_progress', { percent: progress(), message: `正在还原面板数据: ${item}...` });
                    }

                    // 4. 选择性还原 Java 环境
                    for (const javaId of restoreSelection.java) {
                        const src = path.join(tempExtractDir, 'data', 'java', javaId);
                        const dest = path.join(DATA_DIR, 'java', javaId);
                        await fs.ensureDir(path.dirname(dest));
                        if (await replacePath(src, dest)) doneCount++;
                        io.emit('restore_progress', { percent: progress(), message: `正在还原 Java 环境: ${javaId}...` });
                    }

                    // 5. 选择性还原 Minecraft 实例（干净替换该实例目录内容；但保留当前已有的 backups/ 与 panel.log）
                    for (const instId of restoreSelection.instances) {
                        const src = path.join(tempExtractDir, 'instances', instId);
                        const dest = path.join(INSTANCES_DIR, instId);
                        if (!fs.existsSync(src)) continue;
                        const preserveNames = new Set(['backups', 'panel.log']);
                        if (fs.existsSync(dest)) {
                            const existingEntries = await fs.readdir(dest);
                            for (const name of existingEntries) {
                                if (preserveNames.has(name)) continue;
                                await fs.remove(path.join(dest, name)).catch(() => {});
                            }
                        } else {
                            await fs.ensureDir(dest);
                        }
                        await fs.copy(src, dest, {
                            overwrite: true,
                            filter: (item) => {
                                const rel = path.relative(src, item);
                                if (!rel) return true;
                                return !preserveNames.has(rel.split(path.sep)[0]);
                            }
                        });
                        doneCount++;
                        io.emit('restore_progress', { percent: progress(), message: `正在还原实例数据: ${instId}...` });
                    }
                }

                // 5. 校验并修复 Java 与可执行脚本权限（额外安全兜底）
                try {
                    const { execSync } = require('child_process');
                    const javaDir = path.join(DATA_DIR, 'java');
                    if (fs.existsSync(javaDir)) {
                        execSync(`find "${javaDir}" -type f -name "java" -exec chmod 755 {} +`, { stdio: 'ignore' });
                    }
                } catch (_) {}

                // 6. 完成并准备重启
                await fs.remove(tempExtractDir).catch(() => { });
                io.emit('restore_progress', { percent: 100, message: '还原完成，面板即将重启...' });
                io.emit('restore_completed');

                setTimeout(() => {
                    process.exit(100);
                }, 1500);

            } catch (err) {
                console.error('[Restore Error]', err);
                await fs.remove(tempExtractDir).catch(() => { });
                io.emit('restore_error', err.message || '回档执行失败');
            }
        })();
    };

    // 面板内部主路由
    app.post('/api/panel/backups/import', requireBackupAccess, upload.single('backup'), handleBackupImport);
    app.post('/api/panel/backups/import-chunk/init', requireBackupAccess, handleChunkInit);
    app.post('/api/panel/backups/import-chunk/upload', requireBackupAccess, upload.single('chunk'), handleChunkUpload);
    app.post('/api/panel/backups/import-chunk/complete', requireBackupAccess, handleChunkComplete);
    app.post('/api/panel/backups/import-chunk/cancel', requireBackupAccess, handleChunkCancel);
    app.post('/api/panel/backups/restore', requireBackupAccess, handleBackupRestore);

    // 兼容历史与登录界面的 /api/backups/global/* 以及 /api/panel/backups/global/* 别名路由
    const backupGlobalAliases = ['/api/backups/global', '/api/panel/backups/global'];
    for (const prefix of backupGlobalAliases) {
        app.post(`${prefix}/import`, requireBackupAccess, upload.single('backup'), handleBackupImport);
        app.post(`${prefix}/import-chunk/init`, requireBackupAccess, handleChunkInit);
        app.post(`${prefix}/import-chunk/upload`, requireBackupAccess, upload.single('chunk'), handleChunkUpload);
        app.post(`${prefix}/import-chunk/complete`, requireBackupAccess, handleChunkComplete);
        app.post(`${prefix}/import-chunk/cancel`, requireBackupAccess, handleChunkCancel);
        app.post(`${prefix}/restore`, requireBackupAccess, handleBackupRestore);
    }

    const syncAuthConfigFromDisk = () => {
        try {
            if (fs.existsSync(CONFIG_FILE)) {
                const diskConfig = fs.readJsonSync(CONFIG_FILE);
                if (diskConfig.username !== undefined) appConfig.username = diskConfig.username;
                if (diskConfig.passwordHash !== undefined) appConfig.passwordHash = diskConfig.passwordHash;
                if (diskConfig.passwordSalt !== undefined) appConfig.passwordSalt = diskConfig.passwordSalt;
                if (diskConfig.secret !== undefined) appConfig.secret = diskConfig.secret;
                if (diskConfig.isSetup !== undefined) appConfig.isSetup = diskConfig.isSetup;
            }
        } catch (_) { }
    };

    app.get('/api/auth/check', (req, res) => {
        syncAuthConfigFromDisk();
        let isSetup = false;
        try {
            const instId = instanceConfig.activeInstanceId || 'default';
            isSetup = isInstanceSetup(instId);
        } catch (e) { }
        res.json({
            isSetup,
            initialized: !!appConfig.username && !!appConfig.passwordHash,
            authenticated: !!req.session.authenticated,
            has2FA: !!appConfig.secret,
            username: req.session.authenticated ? (req.session.username || '') : '',
            isSubAccount: req.session.authenticated ? (!!req.session.isSubAccount) : false,
            permissions: req.session.authenticated ? (req.session.permissions || []) : []
        });
    });

    app.get('/api/auth/captcha', async (req, res) => {
        try {
            const data = await generateSlideCaptcha();
            res.json({ success: true, ...data });
        } catch (e) {
            console.error('[Captcha] 生成滑块验证码失败:', e);
            res.status(500).json({ success: false, error: '生成滑块验证码失败' });
        }
    });

    app.post('/api/auth/captcha/verify', (req, res) => {
        try {
            const { captchaId, dragX, track } = req.body;
            const result = verifySlideCaptcha(captchaId, dragX, track);
            if (result.success) {
                req.session.captchaToken = result.token;
            }
            res.json(result);
        } catch (e) {
            console.error('[Captcha] 校验滑块验证码失败:', e);
            res.status(500).json({ success: false, error: '校验滑块验证码失败' });
        }
    });

    app.get('/api/auth/qr', (req, res) => {
        let secret = appConfig.secret;
        if (!secret) {
            if (!req.session.tempSecret) req.session.tempSecret = authenticator.generateSecret();
            secret = req.session.tempSecret;
        }
        QRCode.toDataURL(authenticator.keyuri('Admin', '4YPanel', secret), (err, url) => {
            res.json({ qr: url, secret: secret });
        });
    });

    app.post('/api/auth/setup', (req, res) => {
        const { username, password, enable2FA, token, tempSecret } = req.body;

        if (appConfig.username && appConfig.passwordHash) {
            return res.status(400).json({ error: '系统已经初始化过账户密码' });
        }

        if (!username || !password || password.length < 6) {
            return res.status(400).json({ error: '用户名不能为空，密码长度必须大于等于 6 位' });
        }

        if (enable2FA) {
            const secret = tempSecret || req.session.tempSecret;
            if (!secret) {
                return res.status(400).json({ error: '缺少 2FA 密钥，请重新扫描二维码' });
            }
            if (!token || !authenticator.check(token, secret)) {
                return res.status(400).json({ error: '2FA 验证码校验失败' });
            }
            appConfig.secret = secret;
        } else {
            appConfig.secret = '';
        }

        const { hash, salt } = hashPassword(password);
        appConfig.username = username;
        appConfig.passwordHash = hash;
        appConfig.passwordSalt = salt;
        appConfig.isSetup = true;

        fs.writeJsonSync(CONFIG_FILE, appConfig, { spaces: 2 });
        delete req.session.tempSecret;

        req.session.authenticated = true;
        resetFailedAttempts(req.ip);
        res.json({ success: true });
    });

    app.post('/api/auth/login', (req, res) => {
        syncAuthConfigFromDisk();
        const { username, password, captcha, token } = req.body;

        // 1. 防爆破检测
        const lock = checkBruteForce(req.ip);
        if (lock.locked) {
            return res.status(429).json({ error: `防爆破拦截: 尝试次数过多，请等待 ${lock.remaining} 秒后再试` });
        }

        // 情况 A: 2FA 令牌直登 (仅限主管理员，因为无用户名)
        if (token && !username) {
            let secret = appConfig.secret;
            if (!secret) {
                return res.status(400).json({ error: '系统未启用 2FA 双重认证' });
            }
            if (authenticator.check(token, secret)) {
                req.session.authenticated = true;
                req.session.username = appConfig.username;
                req.session.isSubAccount = false;
                req.session.permissions = [];
                resetFailedAttempts(req.ip);
                return res.json({ success: true });
            } else {
                recordFailedAttempt(req.ip);
                return res.status(400).json({ error: '2FA 验证码错误' });
            }
        }

        // 情况 B: 账号密码登录
        // 2. 滑块验证码凭证校验
        const verifyToken = captcha || req.body.captchaToken;
        const isTokenValid = (verifyToken && verifiedCaptchaTokens.has(verifyToken)) || (req.session.captchaToken && req.session.captchaToken === verifyToken);
        if (!isTokenValid) {
            recordFailedAttempt(req.ip);
            if (verifyToken) verifiedCaptchaTokens.delete(verifyToken);
            delete req.session.captchaToken;
            return res.status(400).json({ error: '安全验证未通过或已过期，请重新完成滑动验证' });
        }
        // 单次消费立即销毁凭证
        if (verifyToken) verifiedCaptchaTokens.delete(verifyToken);
        delete req.session.captchaToken;

        // 3. 账号密码校验
        if (!appConfig.username || !appConfig.passwordHash) {
            return res.status(400).json({ error: '系统尚未初始化' });
        }

        let isMatched = false;
        let matchedUser = null;

        if (username === appConfig.username) {
            const { hash } = hashPassword(password, appConfig.passwordSalt);
            if (hash === appConfig.passwordHash) {
                isMatched = true;
            }
        } else {
            const users = loadUsers();
            const user = users.find(u => u.username === username);
            if (user) {
                const { hash } = hashPassword(password, user.passwordSalt);
                if (hash === user.passwordHash) {
                    isMatched = true;
                    matchedUser = user;
                }
            }
        }

        if (!isMatched) {
            recordFailedAttempt(req.ip);
            return res.status(400).json({ error: '用户名或密码错误' });
        }

        // 4. 检查是否开启 2FA
        const userSecret = matchedUser ? matchedUser.secret : appConfig.secret;
        if (userSecret) {
            req.session.preAuth = {
                username,
                isSubAccount: !!matchedUser,
                permissions: matchedUser ? matchedUser.permissions : []
            };
            return res.json({ require2FA: true });
        }

        // 5. 登录成功
        req.session.authenticated = true;
        req.session.username = username;
        req.session.isSubAccount = !!matchedUser;
        req.session.permissions = matchedUser ? matchedUser.permissions : [];
        resetFailedAttempts(req.ip);
        res.json({ success: true });
    });

    app.post('/api/auth/verify-2fa', (req, res) => {
        const { token } = req.body;

        const lock = checkBruteForce(req.ip);
        if (lock.locked) {
            return res.status(429).json({ error: `防爆破拦截: 尝试次数过多，请等待 ${lock.remaining} 秒后再试` });
        }

        if (!req.session.preAuth) {
            return res.status(401).json({ error: '会话已过期，请重新登录' });
        }

        const { username, isSubAccount, permissions } = req.session.preAuth;
        let secret = '';
        if (isSubAccount) {
            const users = loadUsers();
            const user = users.find(u => u.username === username);
            secret = user ? user.secret : '';
        } else {
            secret = appConfig.secret;
        }

        if (!secret) {
            return res.status(400).json({ error: '未启用 2FA' });
        }

        if (token && authenticator.check(token, secret)) {
            req.session.authenticated = true;
            req.session.username = username;
            req.session.isSubAccount = isSubAccount;
            req.session.permissions = permissions;
            delete req.session.preAuth;
            resetFailedAttempts(req.ip);
            res.json({ success: true });
        } else {
            recordFailedAttempt(req.ip);
            res.status(400).json({ error: '2FA 验证码错误' });
        }
    });

    // 子账号管理 API (仅限主管理员)
    app.get('/api/users', requireAdmin, (req, res) => {
        const users = loadUsers();
        const safeUsers = users.map(u => ({
            username: u.username,
            permissions: u.permissions || [],
            has2FA: !!u.secret
        }));
        res.json({ users: safeUsers });
    });

    app.get('/api/users/qr', requireAdmin, (req, res) => {
        const { username, tempSecret } = req.query;
        const secret = tempSecret || authenticator.generateSecret();
        QRCode.toDataURL(authenticator.keyuri(username || 'SubAccount', '4YPanel', secret), (err, url) => {
            res.json({ qr: url, secret });
        });
    });

    app.post('/api/users', requireAdmin, (req, res) => {
        const { username, password, permissions, enable2FA, tempSecret } = req.body;

        if (!username || username.trim().length < 2) {
            return res.status(400).json({ error: '用户名长度不能少于 2 位' });
        }
        if (!password || password.length < 6) {
            return res.status(400).json({ error: '密码长度不能少于 6 位' });
        }
        if (username === appConfig.username) {
            return res.status(400).json({ error: '用户名与主管理员冲突' });
        }

        const users = loadUsers();
        if (users.some(u => u.username === username)) {
            return res.status(400).json({ error: '该用户名已存在' });
        }

        const { hash, salt } = hashPassword(password);
        const newUser = {
            username,
            passwordHash: hash,
            passwordSalt: salt,
            permissions: permissions || [],
            secret: enable2FA ? (tempSecret || '') : ''
        };

        users.push(newUser);
        saveUsers(users);
        res.json({ success: true });
    });

    app.put('/api/users/:username', requireAdmin, (req, res) => {
        const targetUsername = req.params.username;
        const { password, permissions, enable2FA, tempSecret } = req.body;

        const users = loadUsers();
        const userIdx = users.findIndex(u => u.username === targetUsername);
        if (userIdx === -1) {
            return res.status(404).json({ error: '未找到该子账号' });
        }

        const user = users[userIdx];

        if (password && password.length >= 6) {
            const { hash, salt } = hashPassword(password);
            user.passwordHash = hash;
            user.passwordSalt = salt;
        }

        if (permissions !== undefined) {
            user.permissions = permissions;
        }

        if (enable2FA !== undefined) {
            if (enable2FA) {
                if (tempSecret) {
                    user.secret = tempSecret;
                } else if (!user.secret) {
                    return res.status(400).json({ error: '启用 2FA 必须提供验证密钥' });
                }
            } else {
                user.secret = '';
            }
        }

        users[userIdx] = user;
        saveUsers(users);
        res.json({ success: true });
    });

    app.delete('/api/users/:username', requireAdmin, (req, res) => {
        const targetUsername = req.params.username;
        const users = loadUsers();
        const filtered = users.filter(u => u.username !== targetUsername);
        if (users.length === filtered.length) {
            return res.status(404).json({ error: '未找到该子账号' });
        }
        saveUsers(filtered);
        res.json({ success: true });
    });

    app.post('/api/auth/logout', (req, res) => { req.session.destroy(); res.json({ success: true }); });

    // 服务器控制
    app.get('/api/server/status', requireAuth, withInstance, (req, res) => res.json({
        running: !!req.instState.process,
        status: req.instState.status || (req.instState.process ? 'running' : 'stopped'),
        onlinePlayers: Array.from(req.instState.onlinePlayers)
    }));

    // ==================== 玩家目录 / 原版统计辅助 ====================
    const resolveServerLevelName = (instDir) => {
        let levelName = 'world';
        const propPath = path.join(instDir, 'server.properties');
        if (fs.existsSync(propPath)) {
            try {
                const content = fs.readFileSync(propPath, 'utf8');
                for (const line of content.split(/\r?\n/)) {
                    if (line.trim().startsWith('level-name=')) {
                        const v = (line.split('=')[1] || '').trim();
                        if (v && !v.includes('..') && !/[\\/]/.test(v)) { levelName = v; break; }
                    }
                }
            } catch (_) {}
        }
        return levelName;
    };
    const readJsonFileSafe = (file, fallback = null) => {
        try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
    };
    const offlineUuidForName = (name) => {
        try {
            const hash = crypto.createHash('md5').update(`OfflinePlayer:${name}`).digest();
            hash[6] = (hash[6] & 0x0f) | 0x30;
            hash[8] = (hash[8] & 0x3f) | 0x80;
            const hex = hash.toString('hex');
            return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
        } catch (_) { return null; }
    };
    const lookupUuidByName = (instDir, name) => {
        const lower = String(name || '').toLowerCase();
        if (!lower) return null;
        const uc = readJsonFileSafe(path.join(instDir, 'usercache.json'), []);
        if (Array.isArray(uc)) {
            const hit = uc.find(x => x && x.name && String(x.name).toLowerCase() === lower);
            if (hit && hit.uuid) return String(hit.uuid);
        }
        for (const fn of ['ops.json', 'whitelist.json', 'banned-players.json']) {
            const arr = readJsonFileSafe(path.join(instDir, fn), []);
            if (Array.isArray(arr)) {
                const hit = arr.find(x => x && x.name && String(x.name).toLowerCase() === lower);
                if (hit && hit.uuid) return String(hit.uuid);
            }
        }
        return null;
    };
    const resolvePlayerStatsFile = (instDir, uuid) => {
        if (!uuid) return null;
        const level = resolveServerLevelName(instDir);
        const candidates = [
            path.join(instDir, level, 'players', 'stats', `${uuid}.json`),
            path.join(instDir, 'world', 'players', 'stats', `${uuid}.json`),
            path.join(instDir, level, 'stats', `${uuid}.json`),
            path.join(instDir, 'world', 'stats', `${uuid}.json`)
        ];
        return candidates.find(p => fs.existsSync(p)) || null;
    };

    // Player Inventory API（在线优先通过原版 RCON data get 实时读取；离线回退 playerdata 文件）
    app.get('/api/server/player-inventory/:name', requirePermission('instance.players'), withInstance, async (req, res) => {
        try {
            const playerName = sanitizePlayerName(req.params.name);
            if (!playerName) return res.status(400).json({ error: '无效的玩家名' });
            const instDir = req.instDir;

            const resolveUuid = () => {
                const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(playerName) || /^[0-9a-f]{32}$/i.test(playerName);
                if (isUuid) return playerName;
                const userCachePath = path.join(instDir, 'usercache.json');
                if (fs.existsSync(userCachePath)) {
                    try {
                        const userCache = fs.readJsonSync(userCachePath);
                        if (Array.isArray(userCache)) {
                            const entry = userCache.find(u => u && sanitizePlayerName(u.name).toLowerCase() === playerName.toLowerCase());
                            if (entry) return entry.uuid;
                        }
                    } catch (e) {}
                }
                return null;
            };

            // 1) 在线玩家：RCON data get entity <player> Inventory / equipment 实时读取（无需等待存档）
            let onlineName = null;
            try {
                const online = req.instState && req.instState.onlinePlayers;
                if (online && typeof online[Symbol.iterator] === 'function') {
                    for (const n of online) {
                        if (String(n || '').toLowerCase() === playerName.toLowerCase()) { onlineName = String(n); break; }
                    }
                }
            } catch (_) {}
            if (onlineName) {
                try {
                    const live = await readOnlineInventoryNbt(instDir, onlineName);
                    const items = extractInventoryItems({ Inventory: live.inventory, equipment: live.equipment });
                    if (!items) throw new Error('实时背包解析失败');
                    return res.json({
                        player: onlineName,
                        uuid: resolveUuid(),
                        items,
                        selectedSlot: live.selectedSlot,
                        health: live.health,
                        food: live.food,
                        pos: live.pos,
                        dimension: live.dimension,
                        lastSeenAt: Date.now(),
                        online: true,
                        live: true,
                        source: 'rcon'
                    });
                } catch (liveErr) {
                    console.warn(`[PlayerInventory] 在线实时读取失败(${onlineName})，回退存档文件:`, liveErr && liveErr.message ? liveErr.message : liveErr);
                }
            }

            // 2) 离线玩家 / 实时读取失败：读取 playerdata .dat 存档
            // Get level-name from server.properties
            let levelName = 'world';
            const propPath = path.join(instDir, 'server.properties');
            if (fs.existsSync(propPath)) {
                try {
                    const propContent = fs.readFileSync(propPath, 'utf8');
                    for (const line of propContent.split('\n')) {
                        if (line.trim().startsWith('level-name=')) {
                            levelName = (line.split('=')[1] || '').trim() || 'world';
                            break;
                        }
                    }
                } catch (e) {}
            }

            const uuid = resolveUuid();
            if (!uuid) {
                return res.status(404).json({ error: 'Player not found in usercache' });
            }

            // Read player .dat file (支持 Vanilla, Bukkit, Paper 及 26.2+ 新版深层存储目录)
            const candidatePaths = [
                path.join(instDir, levelName, 'players', 'data', `${uuid}.dat`),
                path.join(instDir, 'world', 'players', 'data', `${uuid}.dat`),
                path.join(instDir, levelName, 'playerdata', `${uuid}.dat`),
                path.join(instDir, 'world', 'playerdata', `${uuid}.dat`)
            ];
            const playerDataPath = candidatePaths.find(p => fs.existsSync(p));
            if (!playerDataPath) {
                return res.status(404).json({ error: 'Player data file not found' });
            }

            const compressed = fs.readFileSync(playerDataPath);
            let decompressed;
            try {
                decompressed = zlib.gunzipSync(compressed);
            } catch (e) {
                try {
                    decompressed = zlib.inflateSync(compressed);
                } catch (_) {
                    decompressed = compressed;
                }
            }
            let inventory = null;
            let snapshot = { health: null, food: null, pos: null, dimension: null };
            try {
                const nbtRoot = new NBTReader(decompressed).readTag().value;
                inventory = extractInventoryItems(nbtRoot);
                snapshot = extractPlayerSnapshot(nbtRoot);
            } catch (_) {
                inventory = parsePlayerInventory(decompressed);
            }

            if (!inventory) {
                return res.status(500).json({ error: 'Failed to parse player inventory' });
            }

            let lastSeenAt = null;
            try { lastSeenAt = fs.statSync(playerDataPath).mtimeMs; } catch (_) {}
            const response = {
                player: playerName,
                uuid,
                items: inventory,
                selectedSlot: null,
                health: snapshot.health,
                food: snapshot.food,
                pos: snapshot.pos,
                dimension: snapshot.dimension,
                lastSeenAt,
                online: !!onlineName,
                live: false,
                source: 'file'
            };
            if (onlineName) response.warning = '实时读取失败，已回退上次存档文件';
            res.json(response);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // 全部进入过服务器的玩家（在线 + 离线）：在线优先，带最近活动时间
    app.get('/api/server/players', requirePermission('instance.players'), withInstance, async (req, res) => {
        try {
            const instDir = req.instDir;
            const level = resolveServerLevelName(instDir);
            const entries = new Map(); // uuid -> { uuid, name, online, lastSeenAt, hasStats, hasPlayerData }
            const nameToUuid = new Map();
            const uuidToName = new Map();
            const registerName = (uuid, name) => {
                if (!uuid || !name) return;
                const u = String(uuid).toLowerCase();
                uuidToName.set(u, String(name));
                nameToUuid.set(String(name).toLowerCase(), u);
            };
            const ensure = (uuid) => {
                const u = String(uuid || '').toLowerCase();
                if (!u) return null;
                if (!entries.has(u)) entries.set(u, {
                    uuid: u, name: uuidToName.get(u) || u.slice(0, 8), online: false,
                    lastSeenAt: null, hasStats: false, hasPlayerData: false
                });
                return entries.get(u);
            };
            // 1) usercache.json
            const uc = readJsonFileSafe(path.join(instDir, 'usercache.json'), []);
            if (Array.isArray(uc)) {
                for (const it of uc) {
                    if (!it || !it.uuid || !it.name) continue;
                    registerName(it.uuid, it.name);
                    ensure(it.uuid);
                }
            }
            // 管理员/白名单/封禁列表中的名称映射（仅补充名称，不主动加入“进入过服务器”列表）
            for (const fn of ['ops.json', 'whitelist.json', 'banned-players.json']) {
                const arr = readJsonFileSafe(path.join(instDir, fn), []);
                if (Array.isArray(arr)) {
                    for (const it of arr) if (it && it.uuid && it.name) registerName(it.uuid, it.name);
                }
            }
            // 2) online players（以实际在线名单为准，排在最前）
            const onlineNames = [];
            try {
                if (req.instState && req.instState.onlinePlayers) {
                    for (const n of req.instState.onlinePlayers) {
                        const nm = sanitizePlayerName(String(n || ''));
                        if (nm) onlineNames.push(nm);
                    }
                }
            } catch (_) {}
            for (const nm of onlineNames) {
                let uuid = lookupUuidByName(instDir, nm);
                if (!uuid) uuid = offlineUuidForName(nm);
                if (uuid) {
                    registerName(uuid, nm);
                    const e = ensure(uuid);
                    e.name = nm;
                    e.online = true;
                    e.lastSeenAt = Date.now();
                }
            }
            const knownList = () => Array.from(entries.values());
            // 3) playerdata 文件（进入过服务器的离线玩家）
            const dataDirs = [
                path.join(instDir, level, 'players', 'data'),
                path.join(instDir, level, 'playerdata'),
                path.join(instDir, 'world', 'players', 'data'),
                path.join(instDir, 'world', 'playerdata')
            ];
            for (const dir of dataDirs) {
                if (!fs.existsSync(dir)) continue;
                let files = [];
                try { files = fs.readdirSync(dir); } catch (_) { continue; }
                for (const file of files) {
                    if (!file.toLowerCase().endsWith('.dat')) continue;
                    const uuid = file.slice(0, -4);
                    if (!/^[0-9a-f-]{32,36}$/i.test(uuid)) continue;
                    const e = ensure(uuid);
                    if (!e) continue;
                    e.hasPlayerData = true;
                    try {
                        const mt = fs.statSync(path.join(dir, file)).mtimeMs;
                        if (!e.lastSeenAt || mt > e.lastSeenAt) e.lastSeenAt = mt;
                    } catch (_) {}
                }
            }
            // 4) stats 文件（也作为已知玩家来源）
            const statsDirs = [
                path.join(instDir, level, 'players', 'stats'),
                path.join(instDir, level, 'stats'),
                path.join(instDir, 'world', 'players', 'stats'),
                path.join(instDir, 'world', 'stats')
            ];
            for (const dir of statsDirs) {
                if (!fs.existsSync(dir)) continue;
                let files = [];
                try { files = fs.readdirSync(dir); } catch (_) { continue; }
                for (const file of files) {
                    if (!file.toLowerCase().endsWith('.json')) continue;
                    const uuid = file.slice(0, -5);
                    if (!/^[0-9a-f-]{32,36}$/i.test(uuid)) continue;
                    const e = ensure(uuid);
                    if (!e) continue;
                    e.hasStats = true;
                    try {
                        const mt = fs.statSync(path.join(dir, file)).mtimeMs;
                        if (!e.lastSeenAt || mt > e.lastSeenAt) e.lastSeenAt = mt;
                    } catch (_) {}
                }
            }
            const players = knownList().map(e => ({
                ...e,
                name: uuidToName.get(e.uuid) || e.name
            })).filter(e => e.name && !/^(?:pg_ui|pg_mob_kills|#ready)$/i.test(e.name));
            const onlineLower = new Set(onlineNames.map(n => n.toLowerCase()));
            for (const p of players) p.online = onlineLower.has(p.name.toLowerCase());
            players.sort((a, b) => {
                if (a.online !== b.online) return a.online ? -1 : 1;
                const ta = Number(a.lastSeenAt) || 0, tb = Number(b.lastSeenAt) || 0;
                if (ta !== tb) return tb - ta;
                return String(a.name).localeCompare(String(b.name), 'zh-CN');
            });
            res.json({ players, onlineCount: onlineNames.length, total: players.length });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // 原版统计信息（player stats JSON）
    app.get('/api/server/player-stats/:name', requirePermission('instance.players'), withInstance, async (req, res) => {
        try {
            const playerName = sanitizePlayerName(req.params.name);
            if (!playerName) return res.status(400).json({ error: '无效的玩家名' });
            const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(playerName) || /^[0-9a-f]{32}$/i.test(playerName);
            let uuid = isUuid ? playerName : lookupUuidByName(req.instDir, playerName);
            if (!uuid) {
                // 在线玩家可能尚未写入 usercache：尝试离线 UUID 与在线玩家对应
                uuid = offlineUuidForName(playerName);
            }
            const statsFile = resolvePlayerStatsFile(req.instDir, uuid);
            if (!statsFile) return res.status(404).json({ error: '暂无该玩家的原版统计文件（玩家可能尚未保存过统计数据）' });
            const parsed = readJsonFileSafe(statsFile, null);
            if (!parsed || typeof parsed !== 'object') return res.status(500).json({ error: '统计文件解析失败' });
            const stat = fs.statSync(statsFile);
            res.json({
                player: playerName,
                uuid,
                updatedAt: stat.mtimeMs,
                dataVersion: parsed.DataVersion || null,
                stats: (parsed.stats && typeof parsed.stats === 'object') ? parsed.stats : {}
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // Skin Proxy API - 解决前端 CORS 问题
    app.get('/api/skin-proxy', requireAuth, async (req, res) => {
        try {
            const url = req.query.url;
            if (!url) return res.status(400).json({ error: 'Missing url parameter' });
            // 只允许已知的皮肤域名
            const allowedHosts = [
                'crafatar.com',
                'crafthead.net',
                'mc-heads.net',
                'minotar.net',
                'littleskin.cn',
                'textures.minecraft.net',
                'playerdb.co'
            ];
            let parsedUrl;
            try { parsedUrl = new URL(url); } catch { return res.status(400).json({ error: 'Invalid url' }); }
            if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
                return res.status(400).json({ error: 'Invalid protocol' });
            }
            if (!allowedHosts.some(h => parsedUrl.hostname === h || parsedUrl.hostname.endsWith('.' + h))) {
                return res.status(403).json({ error: 'Domain not allowed' });
            }
            const axios = require('axios');
            const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 10000 });
            res.set('Content-Type', response.headers['content-type'] || 'image/png');
            res.set('Cache-Control', 'public, max-age=3600');
            res.send(response.data);
        } catch (e) {
            res.status(502).json({ error: 'Failed to fetch skin: ' + e.message });
        }
    });

    // 统一玩家头像 API（正版账号走 Mojang 官方 UUID + 正版皮肤源；第三方账号走 LittleSkin；磁盘缓存 + 并发去重）
    const _avatarCacheDir = path.join(__dirname, 'data', 'avatar_cache');
    const { resolveAvatarImage, detectImageMime, AVATAR_CACHE_VERSION, lookupMojangProfile } = require('./avatar-resolver.js');

    // 完整玩家皮肤（64x64 PNG）代理，用于面板内 3D 玩家模型；不依赖服务端模组
    // 官方接口 → 官方接口代理节点 → LittleSkin；拒绝把默认 Steve/Alex 皮肤当作玩家皮肤返回
    const DEFAULT_SKIN_RAW_HASHES = new Set([
        'a624fd2823a53aeef2f5be22795373e4ebc47767b873dd3f30c7ba708ffd5859',
        'd0a2be192a0c09584bca07cd871aabc82741204a146971f2c80d648e9c90295c',
        '2ae937d95d733832f54cafdbc678cc2a9164fdc6f459bc4cf9b8f71eaddf9d8e',
        '0cc7be4437d95b367858487d23fd52dcd95da4cfe9bbb19ee9f154d8dbbf06b0',
        '1a5c2a17187494b9fc3bae6f2fa239cc106d7792d95501830ca89a9d16d148d3',
        '7083ad50a9eeb7b3835ac2a37c69af14586aa9c8268e5b68ce7522e4adae597e',
        '6fc2ea5aa6c6ccc2de7177f61be91b2d454ca5d884c4bfce7ed23c4431f05d28',
        '09bfdaa149bd8819f91f56e96a6b5819a7e1ebfdb8396d5c90eecea37405bf4f',
        'bdc85d0f191c61273c03f8c79acdec34391608e5638aafe502a5f5b234635a08',
        '8c3152db9077a1bc087ff1d344a73e1f7d92c862b124d499aae5af0e44f2058d',
        '1b0130c81d9ecb8ac2c407cb563694e8e937a1b75effdd0ff744fa3149e44443',
        '4a8e842bf3c434f3d8bd6f3d0c88999691cbf1a1b20ed0b92c4270a6e9adc9bc',
        '9c29c65cb53ab2c0ebb1443723f2175c745b8eb21a70887278b388324b1433ed',
        'f838de11394b5f1b73e6f04f82c03b476adb750446008e5ef774c98773acc906',
        'a4040285f74165973a81228216ed739665ef5ef8dbad1a4b5b42091731f5a6d9',
        'c1c3474985ecd2c523ca53e9126a365348b39c7d6a3a03adf896041c8d1c3c69',
        '6824578e43651f2553dfe959aa3ce4e37786f94ccc5f44785ae5bfc4238cd40a',
        '2ce1ae8714ea32dfee169454c2973ad9c3f82b9abeb4ff19ec2e1bf491149efd'
    ]);
    const _playerSkinCache = new Map(); // name(lower) -> { buf, at }
    const _playerSkinInflight = new Map();
    const _skinCacheDir = path.join(DATA_DIR, 'skin_cache');
    function isValidSkinPng(buf) {
        if (!buf || buf.length < 120 || buf.length > 2 * 1024 * 1024) return false;
        if (!(buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47)) return false;
        try {
            const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
            return (w === 64 && (h === 64 || h === 32));
        } catch (_) { return false; }
    }
    async function isDefaultSkinBuffer(buf) {
        try {
            const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
            if (!info || info.width !== 64 || (info.height !== 64 && info.height !== 32)) return false;
            const hash = crypto.createHash('sha256').update(data).digest('hex');
            return DEFAULT_SKIN_RAW_HASHES.has(hash);
        } catch (_) { return false; }
    }
    async function fetchSkinBuffer(url, timeoutMs = 7000) {
        try {
            const resp = await axios.get(url, {
                responseType: 'arraybuffer',
                timeout: timeoutMs,
                maxContentLength: 2 * 1024 * 1024,
                headers: { 'User-Agent': `4YPanel/${APP_VERSION}`, 'Accept': 'image/png,image/*;q=0.8' },
                validateStatus: s => s >= 200 && s < 300
            });
            const buf = Buffer.from(resp.data || []);
            return isValidSkinPng(buf) ? buf : null;
        } catch (_) { return null; }
    }
    async function fetchValidNonDefaultSkin(url, timeoutMs = 7000) {
        const buf = await fetchSkinBuffer(url, timeoutMs);
        if (!buf) throw new Error('invalid skin');
        if (await isDefaultSkinBuffer(buf)) throw new Error('default skin rejected');
        return buf;
    }
    async function resolvePlayerSkinBuffer(playerName) {
        const key = String(playerName || '').toLowerCase();
        const cached = _playerSkinCache.get(key);
        if (cached) {
            const age = Date.now() - cached.at;
            if (cached.buf && age < 30 * 60 * 1000) return cached.buf;
            if (!cached.buf && age < 15000) return null;
        }
        // 磁盘缓存（成功皮肤保留 7 天），避免面板重启后再次等待外部皮肤源
        const cacheFile = path.join(_skinCacheDir, `${key.replace(/[^a-z0-9_-]/g, '_')}.png`);
        try {
            if (fs.existsSync(cacheFile)) {
                const st = fs.statSync(cacheFile);
                if (Date.now() - st.mtimeMs < 7 * 24 * 3600 * 1000) {
                    const buf = fs.readFileSync(cacheFile);
                    if (isValidSkinPng(buf) && !(await isDefaultSkinBuffer(buf))) {
                        _playerSkinCache.set(key, { buf, at: Date.now() });
                        return buf;
                    }
                }
            }
        } catch (_) {}
        if (_playerSkinInflight.has(key)) return _playerSkinInflight.get(key);
        const encName = encodeURIComponent(playerName);
        const task = (async () => {
            // 1) 官方接口 + 官方接口代理节点层（并行竞速，均做默认皮肤过滤）
            const profilePromise = lookupMojangProfile(playerName).catch(() => null);
            const layer1 = [
                (async () => {
                    const profile = await profilePromise;
                    if (!profile || profile.status !== 'found' || !profile.uuid) throw new Error('no mojang profile');
                    try {
                        const resp = await axios.get(`https://sessionserver.mojang.com/session/minecraft/profile/${encodeURIComponent(profile.uuid)}`, { timeout: 5000 });
                        const props = resp.data && Array.isArray(resp.data.properties) ? resp.data.properties : [];
                        const texProp = props.find(x => x && x.name === 'textures' && typeof x.value === 'string');
                        if (texProp) {
                            const tex = JSON.parse(Buffer.from(texProp.value, 'base64').toString('utf8'));
                            const skinUrl = tex && tex.textures && tex.textures.SKIN && tex.textures.SKIN.url;
                            if (typeof skinUrl === 'string' && /^https?:\/\//i.test(skinUrl)) {
                                return await fetchValidNonDefaultSkin(skinUrl, 6000);
                            }
                        }
                    } catch (_) {}
                    throw new Error('no official skin');
                })(),
                fetchValidNonDefaultSkin(`https://crafthead.net/skin/${encName}`, 12000),
                fetchValidNonDefaultSkin(`https://minotar.net/skin/${encName}`, 12000),
                fetchValidNonDefaultSkin(`https://mc-heads.net/skin/${encName}`, 12000),
                (async () => {
                    const profile = await profilePromise;
                    if (!profile || profile.status !== 'found' || !profile.uuid) throw new Error('no mojang profile');
                    const uuid = encodeURIComponent(profile.uuid);
                    return await Promise.any([
                        fetchValidNonDefaultSkin(`https://crafatar.com/skins/${uuid}`, 12000),
                        fetchValidNonDefaultSkin(`https://mc-heads.net/skin/${uuid}`, 12000),
                        fetchValidNonDefaultSkin(`https://minotar.net/skin/${uuid}`, 12000)
                    ]);
                })()
            ];
            let skin = null;
            try { skin = await Promise.any(layer1); } catch (_) { skin = null; }
            if (skin) return skin;
            // 2) LittleSkin / Blessing Skin 传统皮肤 API（仅当前两层都拿不到有效皮肤时使用）
            try {
                const ls = await fetchValidNonDefaultSkin(`https://littleskin.cn/skin/${encName}.png`, 5500);
                if (ls) return ls;
            } catch (_) {}
            return null;
        })().catch(() => null).finally(() => { _playerSkinInflight.delete(key); });
        _playerSkinInflight.set(key, task);
        const buf = await task;
        _playerSkinCache.set(key, { buf: buf || null, at: Date.now() });
        if (buf) {
            try { fs.mkdirSync(_skinCacheDir, { recursive: true }); fs.writeFileSync(cacheFile, buf); } catch (_) {}
        }
        return buf;
    }
    app.get('/api/player-skin/:name', requireAuth, async (req, res) => {
        try {
            const name = sanitizePlayerName(req.params.name);
            if (!name) return res.status(400).json({ error: '无效的玩家名' });
            const buf = await resolvePlayerSkinBuffer(name);
            if (!buf) return res.status(404).json({ error: 'Skin not found' });
            res.set('Content-Type', 'image/png');
            res.set('Cache-Control', 'public, max-age=3600');
            res.send(buf);
        } catch (e) {
            res.status(502).json({ error: 'Failed to fetch player skin: ' + e.message });
        }
    });

    async function cropAvatarFromSkinBuffer(skinBuf, size) {
        const { data, info } = await sharp(skinBuf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        if (!info || info.width !== 64 || (info.height !== 64 && info.height !== 32)) throw new Error('invalid skin size');
        const out = Buffer.alloc(8 * 8 * 4);
        const hasHat = info.height >= 64;
        for (let y = 0; y < 8; y++) {
            for (let x = 0; x < 8; x++) {
                const di = (y * 8 + x) * 4;
                const bi = ((8 + y) * 64 + (8 + x)) * 4;
                let r = data[bi], g = data[bi + 1], b = data[bi + 2], a = data[bi + 3] / 255;
                if (hasHat) {
                    const hi = ((8 + y) * 64 + (40 + x)) * 4;
                    const sa = data[hi + 3] / 255;
                    if (sa > 0) {
                        const da = a;
                        const oa = sa + da * (1 - sa);
                        if (oa > 0) {
                            r = Math.round((data[hi] * sa + r * da * (1 - sa)) / oa);
                            g = Math.round((data[hi + 1] * sa + g * da * (1 - sa)) / oa);
                            b = Math.round((data[hi + 2] * sa + b * da * (1 - sa)) / oa);
                            a = oa;
                        }
                    }
                }
                out[di] = r; out[di + 1] = g; out[di + 2] = b; out[di + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
            }
        }
        const target = Math.max(16, Math.min(256, Number(size) || 64));
        return await sharp(out, { raw: { width: 8, height: 8, channels: 4 } })
            .resize(target, target, { kernel: 'nearest' })
            .png()
            .toBuffer();
    }

    app.get('/api/avatar', async (req, res) => {
        try {
            const player = (req.query.player || '').trim();
            const size = Math.min(Math.max(parseInt(req.query.size) || 64, 16), 256);
            if (!player || player.length > 36 || !/^[a-zA-Z0-9_-]+$/.test(player)) {
                return res.status(400).send('Invalid player');
            }

            if (!fs.existsSync(_avatarCacheDir)) fs.mkdirSync(_avatarCacheDir, { recursive: true });
            const safeKey = player.toLowerCase();
            const cacheBase = path.join(_avatarCacheDir, `${safeKey}_${size}_${AVATAR_CACHE_VERSION}.img`);

            const normalizeAvatarImage = async (data, mime) => {
                let outMime = mime || detectImageMime(data) || 'image/png';
                let outData = data;
                if (outMime === 'image/webp') {
                    try {
                        outData = await sharp(data).png().toBuffer();
                        outMime = 'image/png';
                    } catch (_) {}
                }
                return { data: outData, mime: outMime };
            };

            const sendCached = async () => {
                try {
                    const raw = fs.readFileSync(cacheBase);
                    const normalized = await normalizeAvatarImage(raw, detectImageMime(raw) || 'image/png');
                    res.set('Content-Type', normalized.mime);
                    res.set('Cache-Control', 'public, max-age=3600');
                    res.send(normalized.data);
                    return true;
                } catch (_) { return false; }
            };

            const forceRefresh = req.query.refresh === '1' || req.query.force === '1';
            if (!forceRefresh && fs.existsSync(cacheBase)) {
                const stat = fs.statSync(cacheBase);
                if (Date.now() - stat.mtimeMs < 24 * 3600 * 1000 && await sendCached()) return;
            }

            // 优先根据完整玩家皮肤裁剪真实脸部头像（避免第三方默认 Steve 头像冒充真实皮肤）
            let skinSourceUsed = '';
            try {
                const skinBuf = await resolvePlayerSkinBuffer(player);
                if (skinBuf) {
                    const facePng = await cropAvatarFromSkinBuffer(skinBuf, size);
                    try { await fs.promises.writeFile(cacheBase, facePng); } catch (_) {}
                    res.set('Content-Type', 'image/png');
                    res.set('X-Avatar-Source', 'skin-crop');
                    res.set('Cache-Control', 'public, max-age=3600');
                    return res.send(facePng);
                }
            } catch (_) {}

            const result = await resolveAvatarImage(player, size);
            if (result) {
                const normalized = await normalizeAvatarImage(result.data, result.mime);
                try { await fs.promises.writeFile(cacheBase, normalized.data); } catch (_) {}
                res.set('Content-Type', normalized.mime);
                try { res.set('X-Avatar-Source', result.source || skinSourceUsed || ''); } catch (_) {}
                res.set('Cache-Control', 'public, max-age=3600');
                return res.send(normalized.data);
            }

            // 抓取失败时仅复用新版缓存，避免把历史缓存中的默认 Steve 误当真实头像
            if (!forceRefresh && fs.existsSync(cacheBase) && await sendCached()) return;
            res.set('Cache-Control', 'no-store');
            res.status(404).send('Avatar not found');
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/server/player-pings', requireAuth, withInstance, async (req, res) => {
        try {
            const instDir = req.instDir;
            const state = req.instState;
            if (!state.playerConnections) state.playerConnections = new Map();
            if (!state.lastKnownPings) state.lastKnownPings = new Map();
            const connections = new Map(state.playerConnections);
            const legacyPings = {};

            const latestLogPath = path.join(instDir, 'logs', 'latest.log');
            if (fs.existsSync(latestLogPath)) {
                try {
                    const stat = fs.statSync(latestLogPath);
                    const maxRead = 512 * 1024;
                    const startPos = Math.max(0, stat.size - maxRead);
                    const len = Math.min(maxRead, stat.size);
                    const fd = fs.openSync(latestLogPath, 'r');
                    const buf = Buffer.alloc(len);
                    fs.readSync(fd, buf, 0, len, startPos);
                    fs.closeSync(fd);
                    let tail = buf.toString('utf8');
                    if (startPos > 0) {
                        const nl = tail.indexOf('\n');
                        if (nl >= 0) tail = tail.slice(nl + 1);
                    }
                    for (const line of tail.split('\n')) {
                        const conn = line.match(/([A-Za-z0-9_]{1,16})\[\/(?:\[([^\]]+)\]|([^\s:\]]+)):(\d+)\]\s+logged in/i);
                        if (conn) {
                            connections.set(conn[1], { ip: conn[2] || conn[3], port: conn[4] });
                            state.playerConnections.set(conn[1], { ip: conn[2] || conn[3], port: conn[4] });
                        }
                        const left = line.match(/(?:^|\]:\s*)(?:\[[^\]]+\]\s*)*([A-Za-z0-9_]{1,16})\s+(?:left the game|lost connection)/i);
                        if (left) {
                            connections.delete(left[1]);
                            state.playerConnections.delete(left[1]);
                        }
                        const legacy = line.match(/\[Server thread\/INFO\]:\s+(?:\[[^\]]+\]\s*)*([A-Za-z0-9_]{1,16})\s.*?\((\d+)ms\)/);
                        if (legacy) legacyPings[legacy[1]] = parseInt(legacy[2], 10);
                    }
                } catch (_) {}
            }

            const ssEntries = [];
            try {
                const { execFile } = require('child_process');
                const out = await new Promise((resolve) => {
                    execFile('ss', ['-i', '-t', '-n', 'state', 'established'], { timeout: 2500, maxBuffer: 2 * 1024 * 1024 }, (err, stdout) => {
                        resolve(err ? '' : String(stdout || ''));
                    });
                });
                const lines = out.split('\n');
                for (let i = 0; i < lines.length; i++) {
                    const m = lines[i].match(/^\s*\d+\s+\d+\s+(\S+)\s+(\S+)/);
                    if (!m) continue;
                    let rtt = null;
                    const inline = lines[i].match(/rtt:([\d.]+)/);
                    if (inline) rtt = parseFloat(inline[1]);
                    else if (lines[i + 1]) {
                        const next = lines[i + 1].match(/rtt:([\d.]+)/);
                        if (next) rtt = parseFloat(next[1]);
                    }
                    if (rtt !== null && Number.isFinite(rtt)) {
                        ssEntries.push({ peer: m[2], rtt });
                    }
                }
            } catch (_) {}

            const normalizeIp = (ip) => String(ip || '').replace(/^::ffff:/i, '').replace(/^\[|\]$/g, '');
            const splitAddr = (addr) => {
                const str = String(addr || '');
                if (str.startsWith('[')) {
                    const idx = str.lastIndexOf(']:');
                    if (idx > 0) return { host: str.slice(1, idx), port: str.slice(idx + 2) };
                }
                const idx = str.lastIndexOf(':');
                if (idx > 0) return { host: str.slice(0, idx), port: str.slice(idx + 1) };
                return { host: str, port: '' };
            };
            const parsedEntries = ssEntries.map(e => ({ ...splitAddr(e.peer), rtt: e.rtt }));

            const result = {};
            const now = Date.now();
            for (const name of state.onlinePlayers) {
                const conn = connections.get(name);
                let ping = -1;
                if (conn) {
                    const cIp = normalizeIp(conn.ip);
                    const cPort = String(conn.port || '');
                    let hit = parsedEntries.find(e => normalizeIp(e.host) === cIp && String(e.port) === cPort);
                    if (!hit) hit = parsedEntries.find(e => normalizeIp(e.host) === cIp);
                    if (hit && Number.isFinite(hit.rtt)) ping = Math.round(hit.rtt * 10) / 10;
                }
                if (ping < 0 && legacyPings[name] !== undefined) ping = legacyPings[name];
                if (ping < 0) {
                    const last = state.lastKnownPings.get(name);
                    if (last && now - last.ts < 20000) ping = last.ping;
                }
                if (ping >= 0) {
                    state.lastKnownPings.set(name, { ping, ts: now });
                }
                result[name] = ping;
            }
            // 清理已离线玩家的记录
            for (const name of Array.from(state.lastKnownPings.keys())) {
                if (!state.onlinePlayers.has(name)) state.lastKnownPings.delete(name);
            }
            res.json(result);
        } catch (e) {
            res.json({});
        }
    });

    // Server Icon API
    app.get('/api/server/icon', withInstance, (req, res) => {
        const iconPath = path.join(req.instDir, 'server-icon.png');
        if (fs.existsSync(iconPath)) res.sendFile(iconPath);
        else res.status(404).send('No icon');
    });
    app.post('/api/server/icon', requirePermission('instance.properties'), upload.single('icon'), withInstance, async (req, res) => {
        try {
            if (!req.file) return res.status(400).json({ error: 'No file' });
            await fs.move(req.file.path, path.join(req.instDir, 'server-icon.png'), { overwrite: true });
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });
    app.delete('/api/server/icon', requirePermission('instance.properties'), withInstance, async (req, res) => {
        try {
            await fs.remove(path.join(req.instDir, 'server-icon.png'));
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    const APPEARANCE_DIR = path.join(DATA_DIR, 'appearance');
    fs.ensureDirSync(APPEARANCE_DIR);

    app.post('/api/appearance/upload', requireAuth, upload.single('file'), async (req, res) => {
        try {
            if (!req.file) return res.status(400).json({ error: 'No file' });
            const { type } = req.body;
            if (!['logo', 'background'].includes(type)) {
                await fs.remove(req.file.path);
                return res.status(400).json({ error: 'Invalid type' });
            }
            const ext = path.extname(req.file.originalname) || '.png';
            const filename = `${type}${ext}`;
            await fs.move(req.file.path, path.join(APPEARANCE_DIR, filename), { overwrite: true });
            res.json({ success: true, filename });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.delete('/api/appearance/upload', requireAuth, async (req, res) => {
        try {
            const { type } = req.body;
            if (!['logo', 'background'].includes(type)) return res.status(400).json({ error: 'Invalid type' });
            const files = await fs.readdir(APPEARANCE_DIR);
            for (const f of files) {
                if (f.startsWith(type + '.')) await fs.remove(path.join(APPEARANCE_DIR, f));
            }
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/appearance/config', (req, res) => {
        try {
            const appearance = appConfig.appearance || {};
            let hasLogo = false;
            let hasBackground = false;
            try {
                const files = fs.readdirSync(APPEARANCE_DIR);
                hasLogo = files.some(f => f.startsWith('logo.'));
                hasBackground = files.some(f => f.startsWith('background.'));
            } catch (_) { }
            res.json({ ...appearance, hasLogo, hasBackground });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/appearance/:type', (req, res) => {
        const { type } = req.params;
        if (!['logo', 'background'].includes(type)) return res.status(400).json({ error: 'Invalid type' });
        try {
            const files = fs.readdirSync(APPEARANCE_DIR);
            const match = files.find(f => f.startsWith(type + '.'));
            if (!match) return res.status(404).json({ error: 'Not found' });
            res.sendFile(path.join(APPEARANCE_DIR, match));
        } catch (e) { res.status(404).json({ error: 'Not found' }); }
    });

    app.post('/api/server/start', requirePermission('instance.control'), withInstance, async (req, res) => {
        const { instState, instDir, instanceId } = req;
        if (instState.process) return res.json({ message: '已运行' });
        instState.stopping = false;
        instState.status = 'starting';

        // Port conflict detection
        const propsFile = path.join(instDir, 'server.properties');
        let port = 25565;
        if (fs.existsSync(propsFile)) {
            try {
                const props = PropertiesReader(propsFile);
                port = parseInt(props.get('server-port')) || 25565;
            } catch (e) {}
        }
        if (await isPortInUse(port)) {
            instState.status = 'stopped';
            return res.json({ success: false, errorType: 'port_in_use', port: port, message: `端口 ${port} 已被占用` });
        }

        const instConf = instanceConfig.instances.find(i => i.id === instanceId);
        const rawJavaPath = instConf.javaPath || appConfig.javaPath;
        let javaPath = resolveJavaPath(rawJavaPath);
        const javaArgs = (instConf.javaArgs && instConf.javaArgs.length) ? instConf.javaArgs : appConfig.javaArgs;
        const loaderType = instConf.loaderType || 'fabric';
        let jarName = instConf.jarName || appConfig.jarName;

        if (loaderType === 'forge' || loaderType === 'neoforge') {
            const vFile = path.join(instDir, 'server-version.json');
            if (fs.existsSync(vFile)) {
                try {
                    const vData = fs.readJsonSync(vFile);
                    const mc = vData.gameVersion;
                    const lv = vData.loaderVersion;
                    if (loaderType === 'forge') {
                        const forgeJar = path.join(instDir, `forge-${mc}-${lv}.jar`);
                        const forgeUniversalJar = path.join(instDir, `forge-${mc}-${lv}-universal.jar`);
                        const mcServerJar = path.join(instDir, `minecraft_server.${mc}.jar`);
                        if (fs.existsSync(forgeJar)) jarName = `forge-${mc}-${lv}.jar`;
                        else if (fs.existsSync(forgeUniversalJar)) jarName = `forge-${mc}-${lv}-universal.jar`;
                        else if (fs.existsSync(mcServerJar)) jarName = `minecraft_server.${mc}.jar`;
                    } else {
                        const neoforgeJar = path.join(instDir, `neoforge-${lv}.jar`);
                        const neoforgeUniversalJar = path.join(instDir, `neoforge-${lv}-universal.jar`);
                        const mcServerJar = path.join(instDir, `minecraft_server.${mc}.jar`);
                        if (fs.existsSync(neoforgeJar)) jarName = `neoforge-${lv}.jar`;
                        else if (fs.existsSync(neoforgeUniversalJar)) jarName = `neoforge-${lv}-universal.jar`;
                        else if (fs.existsSync(mcServerJar)) jarName = `minecraft_server.${mc}.jar`;
                    }
                } catch (e) { }
            }
        }

        if (!fs.existsSync(path.join(instDir, jarName))) {
            const files = fs.readdirSync(instDir).filter(f => f.endsWith('.jar') && !f.includes('installer'));
            const coreMatch = files.find(f => f.startsWith('paper-') || f.startsWith('purpur-') || f.startsWith('spigot-') || f.startsWith('forge-') || f.startsWith('neoforge-') || f === 'server.jar');
            if (coreMatch) jarName = coreMatch;
            else if (files.length > 0) jarName = files[0];
        }

        if (loaderType === 'fabric') {
            try {
                await ensureFabricServerRuntime(instanceId, instDir, jarName);
            } catch (e) {
                instState.status = 'stopped';
                appendLog(instanceId, `[系统] Fabric 运行环境准备失败: ${e.message}\n`);
                return res.json({ success: false, errorType: 'fabric_prepare_failed', message: `Fabric 运行环境下载失败: ${e.message}` });
            }
        }

        let javaVer = await checkJavaVersion(javaPath);
        if (javaVer === 'Not Installed') {
            instState.status = 'stopped';
            appendLog(instanceId, `[错误] Java 未找到: ${javaPath}\n`);
            return res.json({ success: false, message: `Java 未安装或二进制文件未找到: ${javaPath}` });
        }
        instState.javaVersion = javaVer;

        // Java 版本预检：MC 26.x 需要 Java 25+，1.20.5+ 需要 Java 21+，1.17+ 需要 Java 17+
        const mcVersion = getServerVersion(instDir, instState);
        const requiredJava = getRequiredJavaVersion(mcVersion);
        const currentJavaFeature = parseJavaFeatureVersion(javaVer);
        if (requiredJava && currentJavaFeature && currentJavaFeature < requiredJava) {
            const bestJavaEntry = findBestJavaInstallation(requiredJava);
            if (bestJavaEntry) {
                const bestJavaPath = resolveJavaPath(bestJavaEntry.javaPath || bestJavaEntry.path || '');
                if (bestJavaPath && fs.existsSync(bestJavaPath)) {
                    const bestJavaVer = await checkJavaVersion(bestJavaPath);
                    appendLog(instanceId, `[系统] 当前 Java ${javaVer} 低于 Minecraft ${mcVersion} 需要的 Java ${requiredJava}，已自动切换为 Java ${bestJavaVer}\n`);
                    javaPath = bestJavaPath;
                    javaVer = bestJavaVer;
                    instState.javaVersion = javaVer;
                    if (instConf) {
                        instConf.javaPath = bestJavaEntry.path || bestJavaEntry.javaPath;
                        saveInstances(instanceConfig);
                    }
                }
            }
            if (!parseJavaFeatureVersion(javaVer) || parseJavaFeatureVersion(javaVer) < requiredJava) {
                const msg = `当前 Java ${javaVer} 低于 Minecraft ${mcVersion} 需要的 Java ${requiredJava}，请前往“Java 管理”安装 Java ${requiredJava} 或更高版本后再启动`;
                instState.status = 'stopped';
                appendLog(instanceId, `[错误] ${msg}\n`);
                return res.json({ success: false, errorType: 'java_version_incompatible', requiredJava, currentJava: javaVer, message: msg });
            }
        }

        const eulaPath = path.join(instDir, 'eula.txt');
        try { if (!await fs.pathExists(eulaPath) || !(await fs.readFile(eulaPath, 'utf8')).includes('eula=true')) await fs.writeFile(eulaPath, 'eula=true'); } catch (e) { }

        instState.onlinePlayers.clear();
        instState.playerConnections.clear();
        instState.lastKnownPings.clear();
        appendLog(instanceId, '[系统] --- 正在启动服务器 ---\n');
        appendLog(instanceId, `[系统] 使用 Java: ${javaPath} (版本: ${javaVer})\n`);

        // 兼容层：为启用了卷轴的实例注入原生通道配置（MSMP + RCON，仅 127.0.0.1）；
        // 若已无启用的兼容卷轴，则恢复此前注入的配置，避免遗留不必要的本机管理端口。
        try {
            const enabledCount = scrollEngine ? scrollEngine.countEnabledScrolls(instanceId) : 0;
            const bridgeConfig = require('./bridge/config.js');
            if (enabledCount > 0) {
                await bridgeConfig.ensureRconConfig(instDir);
                let smpOk = true;
                try {
                    const { supportsMsmpVersion } = require('./bridge/adapters/smp.js');
                    smpOk = supportsMsmpVersion(mcVersion);
                } catch (_) {}
                if (smpOk) {
                    await bridgeConfig.ensureManagementConfig(instDir);
                } else {
                    // 旧版本不支持 MSMP：若之前注入过则恢复配置
                    try { if (bridgeConfig.hasInjectedBridgeConfig(instDir)) bridgeConfig.restoreManagementConfig(instDir); } catch (_) {}
                }
            } else if (bridgeConfig.hasInjectedBridgeConfig(instDir)) {
                bridgeConfig.restoreAllBridgeConfig(instDir);
            }
        } catch (err) {
            appendLog(instanceId, `[卷轴桥] 原生通道配置注入失败（将使用降级模式）: ${err.message}\n`);
        }

        try {
            let spawnCmd, spawnArgs, spawnOpts = { cwd: instDir };
            // 让 Forge/NeoForge 的 run.sh / run.bat 也使用面板选择的 Java，而不是系统 PATH 中的默认 Java
            if (path.isAbsolute(javaPath)) {
                const javaBinDir = path.dirname(javaPath);
                const env = { ...process.env };
                env.PATH = javaBinDir + (env.PATH ? path.delimiter + env.PATH : '');
                env.JAVA_HOME = path.dirname(javaBinDir);
                spawnOpts.env = env;
            }

            const runSh = path.join(instDir, 'run.sh');
            const runBat = path.join(instDir, 'run.bat');
            const userJvmArgs = path.join(instDir, 'user_jvm_args.txt');
            const isWindows = process.platform === 'win32';
            const hasRunScript = (loaderType === 'forge' || loaderType === 'neoforge') && (isWindows ? (fs.existsSync(runBat) || fs.existsSync(runSh)) : fs.existsSync(runSh));

            if (hasRunScript) {
                const jvmArgsContent = javaArgs.map(a => a.trim()).filter(a => a).join('\n') + '\n';
                await fs.writeFile(userJvmArgs, jvmArgsContent);
                const scriptName = (isWindows && fs.existsSync(runBat)) ? 'run.bat' : 'run.sh';
                appendLog(instanceId, `[系统] 加载器: ${loaderType === 'neoforge' ? 'NeoForge' : 'Forge'} (${scriptName} 模式)\n`);
                appendLog(instanceId, `[系统] JVM 参数已写入 user_jvm_args.txt\n`);
                if (isWindows && scriptName === 'run.bat') {
                    spawnCmd = 'cmd.exe';
                    spawnArgs = ['/c', 'run.bat', 'nogui'];
                } else if (isWindows) {
                    spawnCmd = 'bash';
                    spawnArgs = [runSh, 'nogui'];
                } else {
                    spawnCmd = '/bin/bash';
                    spawnArgs = [runSh, 'nogui'];
                    try { await fs.chmod(runSh, 0o755); } catch (e) { }
                }
            } else {
                appendLog(instanceId, `[系统] 加载器: ${loaderType === 'neoforge' ? 'NeoForge' : loaderType.charAt(0).toUpperCase() + loaderType.slice(1)} (jar 模式)\n`);
                spawnCmd = javaPath;
                spawnArgs = [...javaArgs, '-jar', jarName, 'nogui'];
            }

            instState.process = spawn(spawnCmd, spawnArgs, spawnOpts);

            instState.process.stdout.on('data', (data) => {
                const line = data.toString();
                appendLog(instanceId, line);

                // Early version detection before lifecycle events / scroll hooks run
                if (instState.detectedVersion && instState.detectedVersion.mc === 'Unknown') {
                    const earlyVanilla = line.match(/Starting minecraft server version\s+(\S+)/i);
                    if (earlyVanilla) {
                        instState.detectedVersion.mc = earlyVanilla[1].replace(/[^0-9.].*$/, '');
                    } else {
                        const earlyLoader = line.match(/Loading Minecraft\s+(\S+)\s+with\s+(?:Fabric Loader|Forge|NeoForge)\s+(\S+)/i);
                        if (earlyLoader) {
                            instState.detectedVersion.mc = earlyLoader[1];
                            instState.detectedVersion.loader = earlyLoader[2];
                        } else {
                            // Paper/Purpur 26.x 及旧版启动横幅
                            const earlyBootstrap = line.match(/Loading\s+(Paper|Purpur|Spigot)\s+([^\s]+)\s+.*?for Minecraft\s+(\d+(?:\.\d+)*)/i);
                            if (earlyBootstrap) {
                                const token = earlyBootstrap[2];
                                const versionMatch = token.match(/^(\d+(?:\.\d+)*)-(\d+)/);
                                instState.detectedVersion.mc = earlyBootstrap[3] || versionMatch?.[1] || instState.detectedVersion.mc;
                                instState.detectedVersion.loader = versionMatch?.[2] || token;
                            } else {
                                const earlyPaper = line.match(/This server is running (Paper|Purpur) version (\S+?)(?:\s|$|\().*?(?:\(MC:\s*(\d+(?:\.\d+)*)\))?/i);
                                if (earlyPaper) {
                                    const token = earlyPaper[2];
                                    const versionMatch = token.match(/^(\d+(?:\.\d+)*)-(\d+)/);
                                    if (versionMatch) {
                                        instState.detectedVersion.mc = earlyPaper[3] || versionMatch[1];
                                        instState.detectedVersion.loader = versionMatch[2];
                                    } else if (earlyPaper[3]) {
                                        instState.detectedVersion.mc = earlyPaper[3];
                                        instState.detectedVersion.loader = token.replace(/^git-[A-Za-z]+-/, '');
                                    }
                                }
                            }
                        }
                    }
                }

                // Lifecycle state detection (Vanilla, Fabric, Forge, NeoForge, Paper, etc.)
                if (instState.status === 'starting' && /(?:Done \([0-9.]+s\)!|Done in [0-9.]+|Done! For help|Timings Reset)/i.test(line)) {
                    instState.status = 'running';
                    io.emit(`status:${instanceId}`, { isRunning: true, status: 'running' });
                    // 插件与卷轴的生命周期 serverStart 统一在服务端真正就绪 (Done) 后触发
                    if (pluginLoader && pluginLoader.emitLifecycleEvent) {
                        pluginLoader.emitLifecycleEvent('serverStart', { instanceId });
                    }
                    // 指令反馈是否静默交由卷轴引擎按实例策略决定（默认智能模式：无卷轴时不影响服务器）
                    if (scrollEngine) {
                        scrollEngine.handleServerStart(instanceId);
                        scrollEngine.connectInstanceBridge(instanceId).catch(() => {});
                    }
                } else if (instState.status !== 'stopped' && /(?:Stopping (?:the )?server|Saving worlds|Saving players|Closing Server)/i.test(line)) {
                    instState.status = 'stopping';
                    io.emit(`status:${instanceId}`, { isRunning: true, status: 'stopping' });
                    if (scrollEngine) {
                        scrollEngine.handleServerStop(instanceId);
                    }
                }

                const rawLines = line.split('\n');
                for (const rawLine of rawLines) {
                    if (!rawLine.trim()) continue;

                    // Strip log prefix (e.g. "[13:27:31] [Server thread/INFO]: ") and optional "[Not Secure] "
                    const rawClean = normalizeMinecraftLogLine(rawLine
                        .replace(/^(?:\[\d{2}:\d{2}:\d{2}\]\s*)?(?:\[(?:Server thread|Async Chat Thread|INFO|minecraft\/MinecraftServer|[^\]]+)\]\s*)*:\s*/i, ''))
                        .replace(/^\s*(?:\[Not Secure\]\s*)+/i, '')
                        .trim();
                    const cleanMsg = stripAnsiAndColors(rawClean).trim();

                    // 1. /list 指令响应解析（校准在线玩家）
                    // 兼容: "There are 1 of a max of 20 players online: Henvei", "There are 1/20 players online: Henvei", "共有 1 个在线玩家: Henvei"
                    // 必须出现 players online / 在线玩家，否则 "There are 2 objective(s): [pg_ui], [pg_mob_kills]" 会被误当成玩家列表
                    const listMatch = cleanMsg.match(/(?:There are|共有)\s*(\d+)[^:：]{0,40}?(?:players online|在线玩家)[^:：]*[:：]\s*(.*)$/i);
                    if (listMatch) {
                        const count = parseInt(listMatch[1], 10);
                        const rawNames = listMatch[2].trim();
                        const names = rawNames ? rawNames.split(',').map(n => sanitizePlayerName(n)).filter(Boolean) : [];
                        instState.onlinePlayers.clear();
                        for (const name of names) {
                            instState.onlinePlayers.add(name);
                        }
                        for (const name of Array.from(instState.playerConnections.keys())) {
                            if (!instState.onlinePlayers.has(name)) instState.playerConnections.delete(name);
                        }
                        io.emit(`players_update:${instanceId}`, Array.from(instState.onlinePlayers));
                        continue;
                    }

                    // 1.5 记录玩家登录连接地址/端口（用于准确查询 TCP RTT 延迟）
                    const connMatch = rawLine.match(/([A-Za-z0-9_]{1,16})\[\/(?:\[([^\]]+)\]|([^\s:\]]+)):(\d+)\]\s+logged in/i);
                    if (connMatch) {
                        const connName = connMatch[1];
                        const connIp = connMatch[2] || connMatch[3];
                        const connPort = connMatch[4];
                        if (connName && connIp && connPort) {
                            instState.playerConnections.set(connName, { ip: connIp, port: connPort });
                        }
                    }

                    // 2. 玩家加入游戏（支持英文、中文、Not Secure、带前缀/特殊符号用户名）
                    const join = cleanMsg.match(/^(?:\[[^\]]+\]\s*)*([a-zA-Z0-9_.* -]+?)\s+(?:joined the game|加入了游戏)/i);
                    if (join) {
                        const playerName = sanitizePlayerName(join[1]);
                        if (playerName) {
                            instState.onlinePlayers.add(playerName);
                            io.emit(`players_update:${instanceId}`, Array.from(instState.onlinePlayers));
                            triggerWebhook('player_change', { instanceId, type: 'join', player: playerName, onlinePlayers: Array.from(instState.onlinePlayers) });
                            if (pluginLoader && pluginLoader.emitLifecycleEvent) {
                                pluginLoader.emitLifecycleEvent('playerJoin', { instanceId, player: playerName, onlinePlayers: Array.from(instState.onlinePlayers) });
                            }
                            if (scrollEngine) {
                                scrollEngine.handlePlayerJoin(instanceId, playerName, rawClean);
                            }
                        }
                        continue;
                    }

                    // 3. 玩家离开游戏或掉线（支持 left the game, 离开了游戏, lost connection: Disconnected）
                    const leave = cleanMsg.match(/^(?:\[[^\]]+\]\s*)*([a-zA-Z0-9_.* -]+?)\s+(?:left the game|离开了游戏|lost connection)/i);
                    if (leave) {
                        const playerName = sanitizePlayerName(leave[1]);
                        if (playerName) {
                            instState.onlinePlayers.delete(playerName);
                            instState.playerConnections.delete(playerName);
                            instState.lastKnownPings.delete(playerName);
                            io.emit(`players_update:${instanceId}`, Array.from(instState.onlinePlayers));
                            triggerWebhook('player_change', { instanceId, type: 'leave', player: playerName, onlinePlayers: Array.from(instState.onlinePlayers) });
                            if (pluginLoader && pluginLoader.emitLifecycleEvent) {
                                pluginLoader.emitLifecycleEvent('playerQuit', { instanceId, player: playerName, onlinePlayers: Array.from(instState.onlinePlayers) });
                            }
                            if (scrollEngine) {
                                scrollEngine.handlePlayerQuit(instanceId, playerName, rawClean);
                            }
                        }
                        continue;
                    }
                }

                // Auto-detect Version（版本或加载器版本缺失时均继续识别，兼容旧版 Paper 日志顺序）
                if (instState.detectedVersion.mc === 'Unknown' || instState.detectedVersion.loader === 'Unknown') {
                    const vanillaMatch = line.match(/Starting minecraft server version (\S+)/);
                    if (vanillaMatch) instState.detectedVersion.mc = vanillaMatch[1];
                    const fabricMatch = line.match(/Loading Minecraft (\S+) with Fabric Loader (\S+)/);
                    if (fabricMatch) {
                        instState.detectedVersion.mc = fabricMatch[1];
                        instState.detectedVersion.loader = fabricMatch[2];
                    }
                    const forgeMatch = line.match(/Loading Minecraft (\S+) with Forge (\S+)/);
                    if (forgeMatch) {
                        instState.detectedVersion.mc = forgeMatch[1];
                        instState.detectedVersion.loader = forgeMatch[2];
                    }
                    const neoforgeMatch = line.match(/Loading Minecraft (\S+) with NeoForge (\S+)/);
                    if (neoforgeMatch) {
                        instState.detectedVersion.mc = neoforgeMatch[1];
                        instState.detectedVersion.loader = neoforgeMatch[2];
                    }
                    const forgeAltMatch = line.match(/Forge Mod Loader version (\S+)/);
                    if (forgeAltMatch && instState.detectedVersion.mc !== 'Unknown') {
                        instState.detectedVersion.loader = forgeAltMatch[1];
                    }
                    const neoforgeAltMatch = line.match(/NeoForge (\S+)/);
                    if (neoforgeAltMatch && instState.detectedVersion.mc !== 'Unknown') {
                        instState.detectedVersion.loader = neoforgeAltMatch[1];
                    }
                    const paperPurpurMatch = line.match(/This server is running (Paper|Purpur) version ([^\s(]+)(?:\s*\(MC:\s*([0-9.]+)\))?/i);
                    if (paperPurpurMatch) {
                        const token = paperPurpurMatch[2];
                        const modernToken = token.match(/^(\d+(?:\.\d+)*)-(\d+)/);
                        if (modernToken) {
                            instState.detectedVersion.mc = paperPurpurMatch[3] || modernToken[1];
                            instState.detectedVersion.loader = modernToken[2];
                        } else {
                            if (paperPurpurMatch[3]) instState.detectedVersion.mc = paperPurpurMatch[3];
                            instState.detectedVersion.loader = token.replace(/^git-[A-Za-z]+-/, '') || token;
                        }
                    } else {
                        const paperBootstrapMatch = line.match(/Loading\s+(Paper|Purpur|Spigot)\s+([^\s]+)\s+.*?for Minecraft\s+(\d+(?:\.\d+)*)/i);
                        if (paperBootstrapMatch) {
                            const token = paperBootstrapMatch[2];
                            const modernToken = token.match(/^(\d+(?:\.\d+)*)-(\d+)/);
                            instState.detectedVersion.mc = paperBootstrapMatch[3] || modernToken?.[1] || instState.detectedVersion.mc;
                            instState.detectedVersion.loader = modernToken?.[2] || token;
                        }
                    }
                }
            });

            instState.process.stderr.on('data', d => appendLog(instanceId, d.toString()));

            instState.process.on('error', (err) => {
                appendLog(instanceId, `[严重错误] 启动失败: ${err.message}\n`);
                if (scrollEngine) {
                    try { scrollEngine.closeInstanceBridge(instanceId); } catch (_) {}
                }
                instState.status = 'stopped';
                instState.process = null;
                instState.stopping = false;
                io.emit(`status:${instanceId}`, { isRunning: false, status: 'stopped' });
            });

            instState.process.on('close', async (code) => {
                appendLog(instanceId, `[系统] --- 服务器已停止 (Code ${code}) ---\n`);
                if (scrollEngine) {
                    try { scrollEngine.closeInstanceBridge(instanceId); } catch (_) {}
                }
                
                // 异常关闭且非主动作业时执行崩溃原因诊断
                if (code !== 0 && !instState.stopping) {
                    const logsToAnalyze = instState.logHistory.slice(-50).join('\n');
                    let diagnosed = false;

                    // 1. OOM (Java Heap Space) 内存溢出
                    if (/java\.lang\.OutOfMemoryError/i.test(logsToAnalyze) || 
                        /Could not reserve enough space for object heap/i.test(logsToAnalyze) ||
                        /Too small initial heap/i.test(logsToAnalyze) ||
                        /JVM heap/i.test(logsToAnalyze)) {
                        appendLog(instanceId, `[诊断] 🔴 服务器因内存溢出 (OOM) 崩溃！检测到 Java 堆内存耗尽，请前往“服务器设置”或实例配置适当调高最大分配内存 (如 -Xmx 参数)。\n`);
                        diagnosed = true;
                    }
                    
                    // 2. Linux 系统 OOM Killer 杀进程 (Exit Code 137 / SIGKILL)
                    if (!diagnosed && code === 137) {
                        appendLog(instanceId, `[诊断] 🔴 服务器进程被系统强制终止 (Code 137)！这通常是由于系统物理内存耗尽，触发了 Linux 系统的 OOM Killer。请检查物理主机可用内存，或适当调小本实例的最大内存限制 (-Xmx)。\n`);
                        diagnosed = true;
                    }

                    // 3. Java 版本不匹配
                    if (!diagnosed && (/UnsupportedClassVersionError/i.test(logsToAnalyze) || 
                                       /has been compiled by a more recent version/i.test(logsToAnalyze) || 
                                       /Java class version/i.test(logsToAnalyze) || 
                                       /Unsupported Java/i.test(logsToAnalyze))) {
                        appendLog(instanceId, `[诊断] 🔴 Java 版本不兼容！当前配置的 Java 路径版本不支持该版本的 Minecraft。请前往“Java 管理”安装或切换到更合适的 Java 版本 (例如：MC 1.20+ 建议使用 Java 17+，MC 26.x 需要 Java 25+)。\n`);
                        diagnosed = true;
                    }

                    // 4. 端口已被占用
                    if (!diagnosed && (/FAILED TO BIND TO PORT/i.test(logsToAnalyze) || 
                                       /Address already in use/i.test(logsToAnalyze) || 
                                       /port already in use/i.test(logsToAnalyze))) {
                        appendLog(instanceId, `[诊断] 🔴 网络端口绑定失败！服务器设定的通讯端口已被系统中的其他程序占用。请前往实例启动设置或 server.properties 中修改端口，或者关闭其他冲突的实例/服务。\n`);
                        diagnosed = true;
                    }

                    // 5. 未同意 EULA 协议
                    if (!diagnosed && (/agree to the EULA/i.test(logsToAnalyze) || /Failed to load eula\.txt/i.test(logsToAnalyze))) {
                        appendLog(instanceId, `[诊断] 🔴 服务器未同意 EULA 协议！请通过文件管理器编辑实例根目录下的 eula.txt 文件，将 eula=false 更改为 eula=true 以允许服务器正常启动。\n`);
                        diagnosed = true;
                    }

                    // 6. Mod / 插件前置依赖缺失或冲突
                    if (!diagnosed && (/DependencyResolutionException/i.test(logsToAnalyze) || 
                                       /Missing or unsupported mandatory dependencies/i.test(logsToAnalyze) || 
                                       /requires version/i.test(logsToAnalyze) || 
                                       /depends on/i.test(logsToAnalyze))) {
                        appendLog(instanceId, `[诊断] 🔴 检测到 Mod/插件依赖缺失或冲突！请仔细阅读上方的报错日志，确保下载了所有必需的前置 Mod，并删除版本冲突的插件。\n`);
                        diagnosed = true;
                    }

                    // 7. 扫描最新崩溃日志文件 (crash-reports)
                    if (!diagnosed) {
                        try {
                            const crashDir = path.join(instDir, 'crash-reports');
                            if (fs.existsSync(crashDir)) {
                                const files = await fs.readdir(crashDir);
                                if (files.length > 0) {
                                    const fileStats = await Promise.all(files.map(async f => {
                                        const s = await fs.stat(path.join(crashDir, f));
                                        return { name: f, mtime: s.mtimeMs };
                                    }));
                                    fileStats.sort((a, b) => b.mtime - a.mtime);
                                    const newest = fileStats[0];
                                    if (Date.now() - newest.mtime < 30000) {
                                        appendLog(instanceId, `[诊断] 🔴 服务器发生异常崩溃！崩溃报告已生成：crash-reports/${newest.name}。您可以在文件管理器中查看该文件以获取详细异常堆栈。\n`);
                                        diagnosed = true;
                                    }
                                }
                            }
                        } catch (e) {
                            console.error('Failed to scan crash-reports', e);
                        }
                    }

                    if (!diagnosed) {
                        appendLog(instanceId, `[诊断] ⚠️ 服务器异常退出 (Code ${code})，但未能匹配到特定崩溃特征。请仔细检查上方最新的报错日志信息进行排查。\n`);
                    }
                }

                // Webhook & Plugin event triggers on stop/crash
                if (code !== 0 && !instState.stopping) {
                    triggerWebhook('server_state_change', { instanceId, isRunning: false, state: 'crash', code });
                    if (pluginLoader && pluginLoader.emitLifecycleEvent) {
                        pluginLoader.emitLifecycleEvent('serverCrash', { instanceId, code });
                    }
                } else {
                    triggerWebhook('server_state_change', { instanceId, isRunning: false, state: 'stop', code });
                    if (pluginLoader && pluginLoader.emitLifecycleEvent) {
                        pluginLoader.emitLifecycleEvent('serverStop', { instanceId, code });
                    }
                    if (scrollEngine) {
                        scrollEngine.handleServerStop(instanceId);
                    }
                }

                instState.status = 'stopped';
                io.emit(`status:${instanceId}`, { isRunning: false, status: 'stopped' });
                instState.onlinePlayers.clear();
                instState.playerConnections.clear();
                instState.lastKnownPings.clear();
                io.emit(`players_update:${instanceId}`, []);
                instState.process = null;
                instState.stopping = false;
            });

            instState.status = 'starting';
            io.emit(`status:${instanceId}`, { isRunning: true, status: 'starting' });
            triggerWebhook('server_state_change', { instanceId, isRunning: true, state: 'start' });
            res.json({ success: true });
        } catch (e) {
            instState.status = 'stopped';
            appendLog(instanceId, `[错误] 启动异常: ${e.message}\n`);
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/server/reassign_port', requireAuth, withInstance, async (req, res) => {
        const { instDir, instanceId } = req;
        const propsFile = path.join(instDir, 'server.properties');
        if (!fs.existsSync(propsFile)) {
            return res.status(404).json({ error: 'server.properties 文件不存在' });
        }
        
        try {
            // Find a free port starting from 25565
            let port = 25565;
            while (await isPortInUse(port)) {
                port++;
            }
            
            // Read and update properties file
            const content = await fs.readFile(propsFile, 'utf-8');
            let result = content;
            const regex = new RegExp(`^(server-port\\s*=\\s*)(.*)$`, 'm');
            if (regex.test(result)) {
                result = result.replace(regex, `$1${port}`);
            } else {
                result += `\nserver-port=${port}`;
            }
            await fs.writeFile(propsFile, result);
            appendLog(instanceId, `[系统] 检测到端口冲突，已自动将端口重分配为: ${port}\n`);
            
            res.json({ success: true, port });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/server/stop', requirePermission('instance.control'), withInstance, (req, res) => {
        if (req.instState.process) {
            req.instState.stopping = true;
            req.instState.status = 'stopping';
            io.emit(`status:${req.instanceId}`, { isRunning: true, status: 'stopping' });
            req.instState.process.stdin.write('stop\n');
        }
        res.json({ success: true });
    });

    app.post('/api/server/force_stop', requirePermission('instance.control'), withInstance, (req, res) => {
        const proc = req.instState.process;
        if (proc) {
            try {
                req.instState.stopping = true;
                req.instState.status = 'stopping';
                io.emit(`status:${req.instanceId}`, { isRunning: true, status: 'stopping' });
                proc.kill('SIGKILL');
                appendLog(req.instanceId, '[系统] 服务器进程已被强制终止\n');
            } catch (e) {
                req.instState.stopping = false;
                return res.status(500).json({ error: '强制终止失败: ' + e.message });
            }
        }
        res.json({ success: true });
    });
    app.post('/api/server/command', requirePermission('instance.control'), withInstance, (req, res) => {
        if (req.instState.process) {
            let cmd = (req.body.command || '').trim();
            if (cmd.startsWith('/')) cmd = cmd.substring(1).trim();
            if (cmd) {
                const mcVersion = getServerVersion(req.instDir, req.instState);
                const adapted = adaptCommand(cmd, mcVersion);
                req.instState.process.stdin.write(adapted + '\n');
                appendLog(req.instanceId, `> ${adapted}\n`);
            }
        }
        res.json({ success: true });
    });

    // 文件管理
    app.get('/api/files/list', requirePermission('instance.files'), withInstance, async (req, res) => {
        const { instDir } = req;
        const targetPath = path.join(instDir, req.query.path || '');
        if (!isPathInside(targetPath, instDir)) return res.status(403).send('Denied');
        try {
            if (!fs.existsSync(targetPath)) return res.status(404).json({ error: 'Folder not found' });
            const files = await fs.readdir(targetPath);
            const fileStats = await Promise.all(files.map(async f => {
                try {
                    const stat = await fs.stat(path.join(targetPath, f));
                    return { name: f, isDir: stat.isDirectory(), size: stat.size, isDisabled: f.endsWith('.disabled'), mtime: stat.mtime };
                } catch (e) { return null; }
            }));
            res.json(fileStats.filter(f => f));
        } catch (e) { res.status(500).json({ error: e.message }); }
    });


    // Helper: Fix Multer filename encoding
    const fixFileName = (name) => {
        if (!name) return name;
        let hasHighUnicode = false;
        let hasLatin1Extended = false;
        for (let i = 0; i < name.length; i++) {
            const code = name.charCodeAt(i);
            if (code > 0xFF) { hasHighUnicode = true; break; }
            if (code >= 0x80) hasLatin1Extended = true;
        }
        if (hasHighUnicode || !hasLatin1Extended) return name;
        try {
            const decoded = Buffer.from(name, 'latin1').toString('utf8');
            if (/[\x00-\x1f\x7f-\x9f]/.test(decoded)) return name;
            return decoded;
        } catch (e) {
            return name;
        }
    };

    app.post('/api/files/upload', requirePermission('instance.files'), upload.array('files'), withInstance, async (req, res) => {
        const { instDir } = req;
        const targetDir = req.body.path ? path.join(instDir, req.body.path) : instDir;
        if (!isPathInside(targetDir, instDir)) return res.status(403).json({ error: 'Access Denied' });
        let fileNames = [];
        try { if (req.body.fileNames) fileNames = JSON.parse(req.body.fileNames); } catch (e) {}
        try {
            for (let i = 0; i < req.files.length; i++) {
                const file = req.files[i];
                const originalName = fixFileName(fileNames[i] || file.originalname);
                const destPath = path.join(targetDir, originalName);
                const destDir = path.dirname(destPath);
                if (!isPathInside(destDir, instDir) || !isPathInside(destPath, instDir)) continue;
                await fs.ensureDir(destDir);
                await fs.move(file.path, destPath, { overwrite: true });
            }
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    const CHUNK_TEMP_DIR = path.join(DATA_DIR, 'chunk_uploads');
    fs.ensureDirSync(CHUNK_TEMP_DIR);

    app.post('/api/files/chunk/init', requirePermission('instance.files'), withInstance, async (req, res) => {
        try {
            const { instDir } = req;
            const { fileName, fileSize, totalChunks, targetPath } = req.body || {};
            if (!fileName || !Number.isFinite(Number(totalChunks)) || Number(totalChunks) <= 0) {
                return res.status(400).json({ error: 'Missing or invalid upload parameters' });
            }
            const destDir = targetPath ? path.join(instDir, targetPath) : instDir;
            if (!isPathInside(destDir, instDir)) return res.status(403).json({ error: 'Access Denied' });

            const uploadId = crypto.randomBytes(16).toString('hex');
            const chunkDir = path.join(CHUNK_TEMP_DIR, uploadId);
            await fs.ensureDir(chunkDir);
            await fs.writeJson(path.join(chunkDir, '.meta'), {
                fileName: fixFileName(fileName),
                fileSize,
                totalChunks,
                destDir,
                createdAt: Date.now()
            });
            res.json({ uploadId });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/files/chunk/upload', requirePermission('instance.files'), upload.single('chunk'), withInstance, async (req, res) => {
        const { uploadId, chunkIndex } = req.body;
        if (!uploadId || chunkIndex === undefined) return res.status(400).json({ error: 'Missing params' });
        if (!req.file) return res.status(400).json({ error: 'Missing chunk file' });

        const chunkDir = path.join(CHUNK_TEMP_DIR, uploadId);
        const metaPath = path.join(chunkDir, '.meta');
        if (!fs.existsSync(metaPath)) return res.status(404).json({ error: 'Upload session not found' });

        try {
            const chunkFile = path.join(chunkDir, String(chunkIndex).padStart(6, '0'));
            await fs.move(req.file.path, chunkFile, { overwrite: true });
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/files/chunk/complete', requirePermission('instance.files'), withInstance, async (req, res) => {
        const { uploadId } = req.body;
        if (!uploadId) return res.status(400).json({ error: 'Missing uploadId' });

        const chunkDir = path.join(CHUNK_TEMP_DIR, uploadId);
        const metaPath = path.join(chunkDir, '.meta');
        if (!fs.existsSync(metaPath)) return res.status(404).json({ error: 'Upload session not found' });

        try {
            const meta = await fs.readJson(metaPath);
            const { fileName, totalChunks, destDir } = meta;
            if (!isPathInside(destDir, req.instDir)) return res.status(403).json({ error: 'Access Denied' });

            const finalPath = path.join(destDir, fileName);
            if (!isPathInside(finalPath, req.instDir)) return res.status(403).json({ error: 'Access Denied' });
            await fs.ensureDir(path.dirname(finalPath));

            const writeStream = fs.createWriteStream(finalPath);
            for (let i = 0; i < totalChunks; i++) {
                const chunkFile = path.join(chunkDir, String(i).padStart(6, '0'));
                if (!fs.existsSync(chunkFile)) {
                    writeStream.destroy();
                    await fs.remove(finalPath).catch(() => { });
                    return res.status(400).json({ error: `Chunk ${i} missing` });
                }
                // 逐一切片流式管道拼接并受背压严格控制，杜绝多切片全量载入内存导致 OOM
                const readStream = fs.createReadStream(chunkFile);
                await new Promise((resolve, reject) => {
                    readStream.pipe(writeStream, { end: false });
                    readStream.on('end', resolve);
                    readStream.on('error', reject);
                    writeStream.on('error', reject);
                });
            }
            await new Promise((resolve, reject) => {
                writeStream.end(resolve);
                writeStream.on('error', reject);
            });

            await fs.remove(chunkDir);
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
            try { await fs.remove(path.join(CHUNK_TEMP_DIR, uploadId)); } catch (_) { }
        }
    });

    app.post('/api/files/chunk/cancel', requirePermission('instance.files'), async (req, res) => {
        const { uploadId } = req.body;
        if (!uploadId) return res.status(400).json({ error: 'Missing uploadId' });
        try {
            const chunkDir = path.join(CHUNK_TEMP_DIR, uploadId);
            if (fs.existsSync(chunkDir)) await fs.remove(chunkDir);
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    setInterval(() => {
        try {
            if (!fs.existsSync(CHUNK_TEMP_DIR)) return;
            const now = Date.now();
            for (const d of fs.readdirSync(CHUNK_TEMP_DIR)) {
                const metaPath = path.join(CHUNK_TEMP_DIR, d, '.meta');
                if (fs.existsSync(metaPath)) {
                    const meta = fs.readJsonSync(metaPath);
                    if (now - meta.createdAt > 3600000) fs.removeSync(path.join(CHUNK_TEMP_DIR, d));
                }
            }
        } catch (e) { }
    }, 1800000);

    app.post('/api/files/operate', requirePermission('instance.files'), withInstance, async (req, res) => {
        const { instDir } = req;
        const { action, sources, destination, compressName } = req.body;
        const destPath = destination ? path.join(instDir, destination) : instDir;
        if (!isPathInside(destPath, instDir)) return res.status(403).json({ error: 'Access Denied' });

        try {
            if (action === 'delete') {
                for (const src of (sources || [])) {
                    const p = path.join(instDir, src);
                    if (!isPathInside(p, instDir) || path.resolve(p) === path.resolve(instDir)) {
                        throw new Error('Access Denied');
                    }
                    await fs.remove(p);
                }
            }
            else if (action === 'move' || action === 'copy') {
                for (const src of (sources || [])) {
                    const srcPath = path.join(instDir, src);
                    if (!isPathInside(srcPath, instDir) || path.resolve(srcPath) === path.resolve(instDir)) throw new Error('Access Denied');

                    const finalDest = path.join(destPath, path.basename(src));
                    if (!isPathInside(finalDest, instDir)) throw new Error('Access Denied');

                    if (action === 'move') await fs.move(srcPath, finalDest, { overwrite: true });
                    else await fs.copy(srcPath, finalDest, { overwrite: true });
                }
            }
            else if (action === 'compress') {
                const archiveFileName = compressName ? path.basename(compressName) : `archive_${Date.now()}.zip`;
                const zipPath = path.join(destPath, archiveFileName);
                if (!isPathInside(zipPath, instDir)) throw new Error('Access Denied');

                const archive = archiver('zip', { zlib: { level: 9 } });
                const output = fs.createWriteStream(zipPath);

                await new Promise(async (resolve, reject) => {
                    output.on('close', resolve);
                    output.on('error', reject);
                    archive.on('error', reject);
                    archive.pipe(output);

                    try {
                        for (const src of (sources || [])) {
                            const srcPath = path.join(instDir, src);
                            if (!isPathInside(srcPath, instDir)) continue;
                            const stat = await fs.stat(srcPath);
                            if (stat.isDirectory()) {
                                archive.directory(srcPath, path.basename(srcPath));
                            } else {
                                archive.file(srcPath, { name: path.basename(srcPath) });
                            }
                        }
                        await archive.finalize();
                    } catch (e) {
                        reject(e);
                    }
                });
            }
            else if (action === 'extract') {
                for (const src of (sources || [])) {
                    const srcPath = path.join(instDir, src);
                    if (!isPathInside(srcPath, instDir)) continue;
                    const ext = src.toLowerCase();
                    const zip = new AdmZip(srcPath);
                    let extractDir;
                    if (destination) {
                        extractDir = path.join(instDir, destination);
                    } else {
                        extractDir = ext.endsWith('.tar.gz') || ext.endsWith('.tgz')
                            ? srcPath.replace(/\.(tar\.gz|tgz)$/i, '')
                            : srcPath.replace(/\.(zip|tar|gz)$/i, '');
                    }
                    if (!isPathInside(extractDir, instDir)) continue;
                    await fs.ensureDir(extractDir);
                    const entries = zip.getEntries();
                    for (const entry of entries) {
                        let entryName = entry.entryName;
                        try {
                            const rawName = entry.rawEntryName;
                            const hasUtf8Flag = (entry.header.flags & 0x0800) !== 0;
                            if (!hasUtf8Flag && rawName) {
                                try {
                                    const gbkDecoded = new TextDecoder('gbk').decode(rawName);
                                    if (gbkDecoded && !/[\x00-\x08\x0e-\x1f]/.test(gbkDecoded)) {
                                        entryName = gbkDecoded;
                                    }
                                } catch (_) {}
                            }
                        } catch (_) {}
                        const outputPath = path.join(extractDir, entryName);
                        if (!isPathInside(outputPath, extractDir)) continue;
                        if (entry.isDirectory) {
                            await fs.ensureDir(outputPath);
                        } else {
                            await fs.ensureDir(path.dirname(outputPath));
                            await fs.writeFile(outputPath, entry.getData());
                        }
                    }
                }
            }
            else if (action === 'disable') {
                for (const src of (sources || [])) {
                    const p = path.join(instDir, src);
                    if (!isPathInside(p, instDir) || path.resolve(p) === path.resolve(instDir)) continue;
                    if (!src.endsWith('.disabled')) await fs.rename(p, p + '.disabled');
                }
            }
            else if (action === 'enable') {
                for (const src of (sources || [])) {
                    if (src.endsWith('.disabled')) {
                        const newPath = src.slice(0, -9);
                        const p = path.join(instDir, src);
                        const np = path.join(instDir, newPath);
                        if (!isPathInside(p, instDir) || !isPathInside(np, instDir) || path.resolve(p) === path.resolve(instDir)) continue;

                        await fs.rename(p, np);
                    }
                }
            }
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/files/rename', requirePermission('instance.files'), withInstance, async (req, res) => {
        const { instDir } = req;
        const { oldPath, newPath } = req.body;
        const op = path.join(instDir, oldPath);
        const np = path.join(instDir, newPath);
        if (!isPathInside(op, instDir) || !isPathInside(np, instDir) || path.resolve(op) === path.resolve(instDir)) return res.status(403).json({ error: 'Access Denied' });

        try {
            await fs.rename(op, np);
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/files/mkdir', requirePermission('instance.files'), withInstance, async (req, res) => {
        const { instDir } = req;
        const subPath = req.body?.path;
        if (!subPath || typeof subPath !== 'string') return res.status(400).json({ error: 'Path is required' });
        const targetPath = path.join(instDir, subPath);
        if (!isPathInside(targetPath, instDir)) return res.status(403).json({ error: 'Denied' });
        try { await fs.ensureDir(targetPath); res.json({ success: true }); }
        catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/files/create', requirePermission('instance.files'), withInstance, async (req, res) => {
        const { instDir } = req;
        const subPath = req.body?.path;
        if (!subPath || typeof subPath !== 'string') return res.status(400).json({ error: 'Path is required' });
        const targetPath = path.join(instDir, subPath);
        if (!isPathInside(targetPath, instDir)) return res.status(403).json({ error: 'Denied' });
        try {
            if (await fs.pathExists(targetPath)) return res.status(400).json({ error: 'File exists' });
            await fs.outputFile(targetPath, '');
            res.json({ success: true });
        }
        catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/files/download', requirePermission('instance.files'), withInstance, async (req, res) => {
        try {
            const { instDir } = req;
            const subPath = req.query?.path;
            if (!subPath || typeof subPath !== 'string') return res.status(400).send('Path is required');
            const filePath = path.join(instDir, subPath);
            if (!isPathInside(filePath, instDir)) return res.status(403).send('Denied');
            if (!fs.existsSync(filePath)) return res.status(404).send('Not Found');
            res.download(filePath, (err) => {
                if (err && !res.headersSent) res.status(500).send('Download failed');
            });
        } catch (e) {
            if (!res.headersSent) res.status(500).send('Download failed');
        }
    });
    app.get('/api/files/content', requirePermission('instance.files'), withInstance, async (req, res) => {
        const { instDir } = req;
        try {
            const subPath = req.query?.path;
            if (!subPath || typeof subPath !== 'string') return res.status(400).json({ error: 'Path is required' });
            const filepath = path.join(instDir, subPath);
            if (!isPathInside(filepath, instDir)) return res.status(403).send('Denied');
            if (!fs.existsSync(filepath)) return res.status(404).json({ error: 'File not found' });
            res.json({ content: await fs.readFile(filepath, 'utf8') });
        } catch (e) { res.status(500).send('Err'); }
    });

    app.get('/api/files/archive-list', requirePermission('instance.files'), withInstance, async (req, res) => {
        const { instDir } = req;
        try {
            const subPath = req.query?.path;
            if (!subPath || typeof subPath !== 'string') return res.status(400).json({ error: 'Path is required' });
            const filepath = path.join(instDir, subPath);
            if (!isPathInside(filepath, instDir)) return res.status(403).send('Denied');
            if (!fs.existsSync(filepath)) return res.status(404).json({ error: 'File not found' });
            const zip = new AdmZip(filepath);
            const entries = zip.getEntries().map(e => {
                let name = e.entryName;
                try {
                    const rawName = e.rawEntryName;
                    const hasUtf8Flag = (e.header.flags & 0x0800) !== 0;
                    if (!hasUtf8Flag && rawName) {
                        try {
                            const gbkDecoded = new TextDecoder('gbk').decode(rawName);
                            if (gbkDecoded && !/[\x00-\x08\x0e-\x1f]/.test(gbkDecoded)) {
                                name = gbkDecoded;
                            }
                        } catch (_) {}
                    }
                } catch (_) {}
                return {
                    name,
                    isDir: e.isDirectory,
                    size: e.header.size,
                    compressedSize: e.header.compressedSize,
                    date: e.header.time ? new Date(e.header.time * 1000).toISOString() : null
                };
            });
            res.json({ entries, total: entries.length });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/files/preview-image', requirePermission('instance.files'), withInstance, async (req, res) => {
        const { instDir } = req;
        try {
            const subPath = req.query?.path;
            if (!subPath || typeof subPath !== 'string') return res.status(400).send('Path is required');
            const filepath = path.join(instDir, subPath);
            if (!isPathInside(filepath, instDir)) return res.status(403).send('Denied');
            if (!fs.existsSync(filepath)) return res.status(404).json({ error: 'File not found' });
            const ext = path.extname(filepath).toLowerCase();
            const mimeMap = {
                '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
                '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp',
                '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
            };
            const mime = mimeMap[ext] || 'application/octet-stream';
            res.setHeader('Content-Type', mime);
            res.setHeader('Cache-Control', 'public, max-age=3600');
            fs.createReadStream(filepath).pipe(res);
        } catch (e) { res.status(500).json({ error: e.message }); }
    });
    app.post('/api/files/save', requirePermission('instance.files'), withInstance, async (req, res) => {
        const { instDir } = req;
        try {
            const subPath = req.body?.filepath;
            if (!subPath || typeof subPath !== 'string') return res.status(400).json({ error: 'Filepath is required' });
            const filepath = path.join(instDir, subPath);
            if (!isPathInside(filepath, instDir)) return res.status(403).send('Denied');
            await fs.writeFile(filepath, req.body.content || '');
            res.json({ success: true });
        } catch (e) { res.status(500).send('Err'); }
    });

    const SERVER_PROPS_SCHEMA = {
        'motd': { type: 'text' },
        'server-port': { type: 'number' },
        'max-players': { type: 'number' },
        'online-mode': { type: 'boolean' },
        'white-list': { type: 'boolean' },
        'enable-rcon': { type: 'boolean' },
        'rcon.password': { type: 'text' },
        'rcon.port': { type: 'number' },
        'gamemode': { type: 'select', options: ['survival', 'creative', 'adventure', 'spectator'] },
        'force-gamemode': { type: 'boolean' },
        'difficulty': { type: 'select', options: ['peaceful', 'easy', 'normal', 'hard'] },
        'hardcore': { type: 'boolean' },
        'pvp': { type: 'boolean' },
        'allow-flight': { type: 'boolean' },
        'level-seed': { type: 'text' },
        'level-type': { type: 'text' },
        'level-name': { type: 'text' },
        'generate-structures': { type: 'boolean' },
        'generator-settings': { type: 'text' },
        'allow-nether': { type: 'boolean' },
        'spawn-monsters': { type: 'boolean' },
        'spawn-animals': { type: 'boolean' },
        'spawn-npcs': { type: 'boolean' },
        'spawn-protection': { type: 'number' },
        'view-distance': { type: 'number' },
        'simulation-distance': { type: 'number' },
        'max-tick-time': { type: 'number' },
        'rate-limit': { type: 'number' },
        'enable-query': { type: 'boolean' },
        'query.port': { type: 'number' },
        'enable-status': { type: 'boolean' },
        'enable-legacy-status': { type: 'boolean' },
        'allowed-connection-ids': { type: 'text' },
        'status-contact-details': { type: 'text' },
        'key-rotation-period-seconds': { type: 'number' },
        'enforce-secure-profile': { type: 'boolean' },
        'enforce-whitelist': { type: 'boolean' },
        'entity-broadcast-range-percentage': { type: 'number' },
        'function-permission-level': { type: 'select', options: ['1', '2', '3', '4'] },
        'op-permission-level': { type: 'select', options: ['1', '2', '3', '4'] },
        'player-idle-timeout': { type: 'number' },
        'prevent-proxy-connections': { type: 'boolean' },
        'network-compression-threshold': { type: 'number' },
        'max-world-size': { type: 'number' },
        'sync-chunk-writes': { type: 'boolean' },
        'use-native-transport': { type: 'boolean' },
        'enable-jmx-monitoring': { type: 'boolean' },
        'broadcast-console-to-ops': { type: 'boolean' },
        'broadcast-rcon-to-ops': { type: 'boolean' },
        'require-resource-pack': { type: 'boolean' },
        'resource-pack': { type: 'text' },
        'resource-pack-sha1': { type: 'text' },
        'resource-pack-prompt': { type: 'text' },
        'resource-pack-id': { type: 'text' },
        'server-ip': { type: 'text' },
        'hide-online-players': { type: 'boolean' },
        'initial-enabled-packs': { type: 'text' },
        'initial-disabled-packs': { type: 'text' },
        'max-chained-neighbor-updates': { type: 'number' },
        'log-ips': { type: 'boolean' },
        'region-file-compression': { type: 'select', options: ['deflate', 'lz4', 'none'] },
        'pause-when-empty-seconds': { type: 'number' },
        'accepts-transfers': { type: 'boolean' },
        'enable-code-of-conduct': { type: 'boolean' },
        'bug-report-link': { type: 'text' },
        'text-filtering-config': { type: 'text' },
        'text-filtering-version': { type: 'number' },
        'management-server-enabled': { type: 'boolean' },
        'management-server-host': { type: 'text' },
        'management-server-port': { type: 'number' },
        'management-server-secret': { type: 'text' },
        'management-server-allowed-origins': { type: 'text' },
        'management-server-tls-enabled': { type: 'boolean' },
        'management-server-tls-keystore': { type: 'text' },
        'management-server-tls-keystore-password': { type: 'text' },
        'status-heartbeat-interval': { type: 'number' },
        'chat-spam-threshold-seconds': { type: 'number' },
        'command-spam-threshold-seconds': { type: 'number' },
        'debug': { type: 'boolean' },
        'enable-command-block': { type: 'boolean' }
    };

    const SERVER_PROPS_GROUPS = [
        { titleKey: 'properties.groups.general', keys: ['motd', 'server-port', 'max-players', 'online-mode', 'white-list', 'server-ip', 'enable-status', 'enable-legacy-status', 'status-contact-details', 'hide-online-players', 'log-ips'] },
        { titleKey: 'properties.groups.gameplay', keys: ['gamemode', 'force-gamemode', 'difficulty', 'hardcore', 'pvp', 'allow-flight', 'enforce-secure-profile', 'enforce-whitelist'] },
        { titleKey: 'properties.groups.world', keys: ['level-seed', 'level-type', 'level-name', 'generate-structures', 'generator-settings', 'allow-nether', 'initial-enabled-packs', 'initial-disabled-packs'] },
        { titleKey: 'properties.groups.spawning', keys: ['spawn-monsters', 'spawn-animals', 'spawn-npcs', 'spawn-protection', 'entity-broadcast-range-percentage'] },
        { titleKey: 'properties.groups.network', keys: ['view-distance', 'simulation-distance', 'max-tick-time', 'rate-limit', 'network-compression-threshold', 'max-world-size', 'sync-chunk-writes', 'use-native-transport', 'max-chained-neighbor-updates', 'pause-when-empty-seconds'] },
        { titleKey: 'properties.groups.security', keys: ['enable-rcon', 'rcon.password', 'rcon.port', 'enable-query', 'query.port', 'prevent-proxy-connections', 'allowed-connection-ids', 'enable-jmx-monitoring', 'broadcast-console-to-ops', 'broadcast-rcon-to-ops'] },
        { titleKey: 'properties.groups.resource_pack', keys: ['require-resource-pack', 'resource-pack', 'resource-pack-sha1', 'resource-pack-prompt', 'resource-pack-id'] },
        { titleKey: 'properties.groups.permissions', keys: ['function-permission-level', 'op-permission-level', 'player-idle-timeout'] },
        { titleKey: 'properties.groups.management', keys: ['management-server-enabled', 'management-server-host', 'management-server-port', 'management-server-secret', 'management-server-allowed-origins', 'management-server-tls-enabled', 'management-server-tls-keystore', 'management-server-tls-keystore-password', 'status-heartbeat-interval', 'key-rotation-period-seconds'] },
        { titleKey: 'properties.groups.other', keys: ['accepts-transfers', 'enable-code-of-conduct', 'bug-report-link', 'text-filtering-config', 'text-filtering-version', 'region-file-compression', 'chat-spam-threshold-seconds', 'command-spam-threshold-seconds', 'debug', 'enable-command-block'] }
    ];

    app.get('/api/server/properties', requirePermission('instance.properties'), withInstance, async (req, res) => {
        const { instDir } = req;
        try {
            const propsFile = path.join(instDir, 'server.properties');
            if (!fs.existsSync(propsFile)) return res.status(404).json({ error: 'File not found' });
            const content = await fs.readFile(propsFile, 'utf-8');
            const lines = content.split('\n');
            const properties = [];
            const groupedKeys = new Set(SERVER_PROPS_GROUPS.flatMap(g => g.keys));
            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed || trimmed.startsWith('#')) continue;
                const eqIdx = trimmed.indexOf('=');
                if (eqIdx === -1) continue;
                const key = trimmed.substring(0, eqIdx).trim();
                const value = trimmed.substring(eqIdx + 1).trim();
                const schema = SERVER_PROPS_SCHEMA[key] || { type: 'text' };
                let parsedValue = value;
                if (schema.type === 'boolean') parsedValue = value === 'true';
                else if (schema.type === 'number') parsedValue = Number(value) || 0;
                properties.push({
                    key,
                    value: parsedValue,
                    rawValue: value,
                    type: schema.type,
                    options: schema.options || undefined,
                    known: !!SERVER_PROPS_SCHEMA[key],
                    grouped: groupedKeys.has(key)
                });
            }
            res.json({ properties, groups: SERVER_PROPS_GROUPS, schema: SERVER_PROPS_SCHEMA });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/server/properties', requirePermission('instance.properties'), withInstance, async (req, res) => {
        const { instDir } = req;
        try {
            const propsFile = path.join(instDir, 'server.properties');
            if (!fs.existsSync(propsFile)) return res.status(404).json({ error: 'File not found' });
            const content = await fs.readFile(propsFile, 'utf-8');
            const updates = req.body.properties || {};
            let result = content;
            for (const [key, value] of Object.entries(updates)) {
                const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const regex = new RegExp(`^(${escapedKey}\\s*=\\s*)(.*)$`, 'm');
                if (regex.test(result)) {
                    result = result.replace(regex, `$1${value}`);
                } else {
                    result += `\n${key}=${value}`;
                }
            }
            await fs.writeFile(propsFile, result);
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    const ALLOWED_LIST_TYPES = ['ops', 'whitelist', 'banned-players', 'banned-ips'];

    app.get('/api/lists/:type', requirePermission('instance.players'), withInstance, async (req, res) => {
        const { instDir } = req;
        const type = req.params.type;
        if (!ALLOWED_LIST_TYPES.includes(type)) return res.status(400).json({ error: 'Invalid list type' });
        try { res.json(await fs.readJson(path.join(instDir, `${type}.json`))); } catch (e) { res.json([]); }
    });
    app.post('/api/lists/:type', requirePermission('instance.players'), withInstance, async (req, res) => {
        const { instDir } = req;
        const type = req.params.type;
        if (!ALLOWED_LIST_TYPES.includes(type)) return res.status(400).json({ error: 'Invalid list type' });
        try {
            const f = path.join(instDir, `${type}.json`);
            if (!isPathInside(f, instDir)) return res.status(403).json({ error: 'Denied' });
            await fs.writeJson(f, req.body, { spaces: 2 });
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // 规范化 SemVer 版本对比 (返回值 > 0 表示 v1 比 v2 新)
    const compareSemver = (v1, v2) => {
        const parse = (v) => {
            if (!v || typeof v !== 'string') return [0, 0, 0];
            const clean = v.trim().replace(/^[vV]/, '');
            return clean.split('.').map(part => {
                const num = parseInt(part.replace(/[^\d]/g, ''), 10);
                return isNaN(num) ? 0 : num;
            });
        };
        const p1 = parse(v1);
        const p2 = parse(v2);
        const maxLen = Math.max(p1.length, p2.length, 3);
        for (let i = 0; i < maxLen; i++) {
            const n1 = p1[i] || 0;
            const n2 = p2[i] || 0;
            if (n1 > n2) return 1;
            if (n1 < n2) return -1;
        }
        return 0;
    };

    app.get('/api/system/update_check', requireAuth, async (req, res) => {
        try {
            const currentVersion = APP_VERSION;
            const apiUrl = 'https://api.github.com/repos/4YStudio/4YPanel/releases/latest';
            const headers = {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
                'Accept': 'application/vnd.github.v3+json'
            };

            let gh;
            try {
                gh = await axios.get(apiUrl, { headers, timeout: 6000 });
            } catch (err) {
                if (appConfig.githubProxy) {
                    gh = await axios.get(applyGithubProxy(apiUrl), { headers, timeout: 8000 });
                } else {
                    throw err;
                }
            }

            const latestTag = gh.data.tag_name || '';
            const latestVersion = latestTag.trim().replace(/^[vV]/, '');
            const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;

            res.json({
                hasUpdate,
                latestVersion,
                currentVersion,
                url: gh.data.html_url,
                body: gh.data.body,
                publishedAt: gh.data.published_at
            });
        } catch (e) {
            console.error('Update check failed:', e.message);
            res.status(500).json({ error: 'Failed to check updates: ' + e.message });
        }
    });

    // 系统更新全局状态追踪（支持客户端断线重连、页面刷新状态恢复与安全重启轮询）
    let systemUpdateState = {
        isUpdating: false,
        step: 'idle', // 'idle' | 'downloading' | 'applying' | 'restarting' | 'error' | 'cancelled'
        message: '',
        fileName: '',
        progress: 0,
        speed: 0,
        processedSize: 0,
        totalSize: 0,
        error: null
    };

    async function runSystemUpdate() {
        const newExePath = APP_EXECUTABLE + '.new';
        const oldExePath = APP_EXECUTABLE + '.old';
        const controller = new AbortController();
        activeDownloads.set('system_update', controller);

        try {
            // 1. 获取最新版本信息
            const apiUrl = 'https://api.github.com/repos/4YStudio/4YPanel/releases/latest';
            const headers = {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
                'Accept': 'application/vnd.github.v3+json'
            };
            let gh;
            try {
                gh = await axios.get(apiUrl, { headers, timeout: 10000, signal: controller.signal });
            } catch (err) {
                if (controller.signal.aborted) throw err;
                if (appConfig.githubProxy) {
                    gh = await axios.get(applyGithubProxy(apiUrl), { headers, timeout: 12000, signal: controller.signal });
                } else {
                    throw err;
                }
            }

            const archStr = process.arch === 'arm64' ? 'arm64' : 'x64';
            const arch = `linux-${archStr}`;
            const version = (gh.data.tag_name || '').replace(/^[vV]/, '');
            const versionCompact = version.replace(/\./g, '');
            const primaryAssetName = `4YPanel-${versionCompact}-${arch}`;
            const assetName = primaryAssetName;
            
            // 1. 精确匹配
            let asset = gh.data.assets.find(a => a.name === assetName);
            
            // 2. 如果精确匹配失败，尝试模糊匹配（只匹配架构部分）
            if (!asset) {
                console.log(`[Update] Exact match for "${assetName}" not found, trying fuzzy match...`);
                asset = gh.data.assets.find(a => 
                    a.name.includes(arch) && 
                    a.name.startsWith('4YPanel-')
                );
            }
            
            // 3. 如果还失败，尝试更宽松的匹配（只匹配平台和架构关键词）
            if (!asset) {
                console.log(`[Update] Fuzzy match failed, trying keyword match...`);
                asset = gh.data.assets.find(a => 
                    (a.name.includes('linux') || a.name.includes(process.platform)) &&
                    (a.name.includes(archStr) || a.name.includes(process.arch)) &&
                    a.name.startsWith('4YPanel-')
                );
            }

            if (!asset) {
                const availableAssets = gh.data.assets.map(a => a.name).join(', ');
                const errMsg = `未找到对应架构 ( ${arch} ) 的发布文件，可用文件: ${availableAssets}`;
                console.error(`[Update] Asset "${assetName}" not found. Available: ${availableAssets}`);
                systemUpdateState = {
                    isUpdating: false,
                    step: 'error',
                    message: errMsg,
                    fileName: '',
                    progress: 0,
                    speed: 0,
                    processedSize: 0,
                    totalSize: 0,
                    error: errMsg
                };
                io.emit('update_status', { step: 'error', message: errMsg, fileName: '' });
                return;
            }
            
            console.log(`[Update] Found asset: ${asset.name}`);

            const downloadUrl = applyGithubProxy(asset.browser_download_url);

            console.log(`[Update] Downloading ${asset.name} from ${downloadUrl}...`);
            systemUpdateState.step = 'downloading';
            systemUpdateState.message = '正在下载新版本...';
            systemUpdateState.fileName = asset.name;
            io.emit('update_status', { step: 'downloading', message: '正在下载新版本...', fileName: asset.name });

            // 1MB 写入缓冲区，避免磁盘 IO 阻塞 TCP 套接字窗口
            const writer = fs.createWriteStream(newExePath, { highWaterMark: 1024 * 1024 });

            let currentUrl = downloadUrl;
            let response = null;
            let redirectsFollowed = 0;
            const maxRedirects = 10;

            const downloadHeaders = {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
                'Accept': '*/*',
                'Accept-Encoding': 'identity'
            };

            while (redirectsFollowed < maxRedirects) {
                console.log(`[Update] Requesting download chunk: ${currentUrl}`);
                response = await axios({
                    url: currentUrl,
                    method: 'GET',
                    responseType: 'stream',
                    signal: controller.signal,
                    maxRedirects: 0,
                    headers: downloadHeaders,
                    timeout: 600000, // 10分钟超时，避免大文件因慢速网络被截断
                    validateStatus: (status) => (status >= 200 && status < 400)
                });

                if (response.status >= 300 && response.status < 400 && response.headers.location) {
                    let nextUrl = new URL(response.headers.location, currentUrl).href;
                    currentUrl = applyGithubProxy(nextUrl);
                    redirectsFollowed++;
                    console.log(`[Update] Redirecting to: ${currentUrl}`);
                } else {
                    break;
                }
            }

            if (!response || response.status !== 200) {
                throw new Error(`Failed to download update, server returned status: ${response ? response.status : 'unknown'}`);
            }

            // 追踪进度 (使用 Transform 保持流式背压，防止 on('data') 破坏 pipeline 吞吐)
            const totalLength = parseInt(response.headers['content-length'], 10) || 0;
            let downloadedLength = 0;
            let lastUpdateTime = Date.now();
            let lastDownloadedLength = 0;

            const progressStream = new Transform({
                transform(chunk, encoding, callback) {
                    downloadedLength += chunk.length;
                    const now = Date.now();
                    if (now - lastUpdateTime >= 800) {
                        const speed = (downloadedLength - lastDownloadedLength) / ((now - lastUpdateTime) / 1000);
                        lastUpdateTime = now;
                        lastDownloadedLength = downloadedLength;

                        const progress = totalLength > 0 ? Math.round((downloadedLength / totalLength) * 100) : 0;
                        systemUpdateState.progress = progress;
                        systemUpdateState.speed = speed;
                        systemUpdateState.processedSize = downloadedLength;
                        systemUpdateState.totalSize = totalLength;

                        io.emit('update_progress', { 
                            progress, 
                            speed,
                            processedSize: downloadedLength,
                            totalSize: totalLength,
                            fileName: asset.name
                        });
                    }
                    callback(null, chunk);
                }
            });

            await pipeline(
                response.data,
                progressStream,
                writer,
                { signal: controller.signal }
            );

            console.log('[Update] Download complete. Applying update...');
            systemUpdateState.step = 'applying';
            systemUpdateState.message = '正在应用更新...';
            systemUpdateState.fileName = asset.name;
            systemUpdateState.progress = 100;
            io.emit('update_status', { step: 'applying', message: '正在应用更新...', fileName: asset.name });

            // 给予执行权限
            await fs.chmod(newExePath, '755');

            // 版本化文件名（4YPanel-265-linux-x64）随新版本同步改名；
            // 自定义文件名 / 一键安装的固定文件名 4YPanel 则保持不变，避免更新后启动命令失效
            const currentExeName = path.basename(APP_EXECUTABLE);
            const isVersionedName = /^4YPanel-\d+-linux-(x64|arm64)$/i.test(currentExeName);
            const finalExeName = isVersionedName ? asset.name : currentExeName;
            const finalExePath = path.join(path.dirname(APP_EXECUTABLE), finalExeName);

            // 备份旧版本
            if (await fs.pathExists(oldExePath)) await fs.remove(oldExePath);
            await fs.move(APP_EXECUTABLE, oldExePath);

            // 替换为新版本
            await fs.move(newExePath, finalExePath);

            // 更新 APP_EXECUTABLE 指向新路径
            APP_EXECUTABLE = finalExePath;

            // 更新持久化路径
            try {
                const dataDir = path.join(path.dirname(APP_EXECUTABLE), 'data');
                fs.ensureDirSync(dataDir);
                fs.writeFileSync(path.join(dataDir, 'executable_path.txt'), APP_EXECUTABLE);
            } catch (e) { }

            console.log(`[Update] Update applied. New executable: ${APP_EXECUTABLE}. Restarting...`);
            systemUpdateState.step = 'restarting';
            systemUpdateState.message = '更新成功，正在重启面板...';
            systemUpdateState.fileName = '';
            io.emit('update_status', { step: 'restarting', message: '更新成功，正在重启面板...', fileName: '' });

            setTimeout(() => {
                if (typeof process.send === 'function') {
                    process.send({ type: 'restart_master', newExecutable: APP_EXECUTABLE });
                    process.exit(100);
                } else {
                    const { spawn } = require('child_process');
                    const executableToRun = APP_EXECUTABLE || process.execPath;
                    const spawnCwd = path.dirname(executableToRun);
                    const spawnArgs = process.argv.slice(1).some(arg => arg === 'start') ? ['start'] : ['--daemon'];
                    if (isSingleProcess) {
                        spawnArgs.push('--no-cluster');
                    }
                    cleanPid();
                    const child = spawn(executableToRun, spawnArgs, {
                        detached: true,
                        stdio: 'ignore',
                        cwd: spawnCwd
                    });
                    child.unref();
                    process.exit(0);
                }
            }, 2000);

        } catch (err) {
            if (err.name === 'AbortError' || err.code === 'ERR_CANCELED' || controller.signal.aborted) {
                console.log('[Update] Update cancelled by user.');
                systemUpdateState = {
                    isUpdating: false,
                    step: 'cancelled',
                    message: '已取消更新',
                    fileName: '',
                    progress: 0,
                    speed: 0,
                    processedSize: 0,
                    totalSize: 0,
                    error: null
                };
                io.emit('update_status', { step: 'cancelled', message: '已取消更新', fileName: '' });
            } else {
                console.error('[Update] Error during update:', err);
                const errMsg = '更新失败: ' + err.message;
                systemUpdateState = {
                    isUpdating: false,
                    step: 'error',
                    message: errMsg,
                    fileName: '',
                    progress: 0,
                    speed: 0,
                    processedSize: 0,
                    totalSize: 0,
                    error: err.message
                };
                io.emit('update_status', { step: 'error', message: errMsg, fileName: '' });
            }

            // Cleanup temporary files
            try {
                if (await fs.pathExists(newExePath)) await fs.remove(newExePath);
            } catch (cleanupErr) {
                console.error('[Update] Failed to cleanup .new file:', cleanupErr);
            }

            // 尝试恢复
            if (await fs.pathExists(oldExePath) && !await fs.pathExists(APP_EXECUTABLE)) {
                try {
                    await fs.move(oldExePath, APP_EXECUTABLE);
                } catch (recoveryErr) {
                    console.error('[Update] Failed to restore old executable:', recoveryErr);
                }
            }
        } finally {
            activeDownloads.delete('system_update');
            if (systemUpdateState.step !== 'restarting') {
                systemUpdateState.isUpdating = false;
            }
        }
    }

    app.post('/api/system/update', requireAuth, async (req, res) => {
        try {
            if (!APP_EXECUTABLE) {
                return res.status(400).json({ error: '未检测到独立运行环境，无法自动更新' });
            }

            if (systemUpdateState.isUpdating) {
                return res.status(409).json({ error: '系统更新正在进行中，请勿重复操作' });
            }

            const runningInstances = instanceConfig.instances.filter(inst => {
                const state = getOrCreateInstanceState(inst.id);
                return state.process !== null;
            });
            if (runningInstances.length > 0) {
                const names = runningInstances.map(i => i.name).join('、');
                return res.status(409).json({ error: `存在正在运行的实例（${names}），请先手动关闭所有运行中的实例后再执行更新操作` });
            }

            // 初始化更新状态
            systemUpdateState = {
                isUpdating: true,
                step: 'downloading',
                message: '正在准备下载新版本...',
                fileName: '',
                progress: 0,
                speed: 0,
                processedSize: 0,
                totalSize: 0,
                error: null
            };

            // 立即响应，避免客户端 HTTP 长连接挂起与代理超时
            res.json({ success: true, message: '更新任务已启动' });

            // 异步执行更新流程
            runSystemUpdate().catch(err => {
                console.error('[Update] Async update process error:', err);
            });

        } catch (e) {
            res.status(500).json({ error: '启动更新失败: ' + e.message });
        }
    });

    // 查询系统更新状态（供前端断线重连、页面刷新恢复与状态同步）
    app.get('/api/system/update/status', requireAuth, (req, res) => {
        res.json(systemUpdateState);
    });

    // POST /api/system/update/cancel
    app.post('/api/system/update/cancel', requireAuth, (req, res) => {
        if (activeDownloads.has('system_update')) {
            const controller = activeDownloads.get('system_update');
            controller.abort();
            activeDownloads.delete('system_update');
            systemUpdateState = {
                isUpdating: false,
                step: 'cancelled',
                message: '已取消更新',
                fileName: '',
                progress: 0,
                speed: 0,
                processedSize: 0,
                totalSize: 0,
                error: null
            };
            io.emit('update_status', { step: 'cancelled', message: '已取消更新', fileName: '' });
            res.json({ success: true, message: '已取消更新' });
        } else {
            res.status(404).json({ error: '没有正在进行的更新' });
        }
    });

    app.get('/api/system/version', (req, res) => {
        res.json({ version: APP_VERSION, startupTime: STARTUP_TIME });
    });


    // 统一 HTTP / API 错误处理（Multer 上传错误、请求体过大、非法 multipart 等）
    // 避免 Express 默认返回 HTML 错误页或连接被提前重置，导致前置反向代理返回 502
    app.use((err, req, res, next) => {
        if (!err) return next();
        if (res.headersSent) return next(err);
        const code = err.code || '';
        let status = Number(err.status || err.statusCode) || 500;
        let message = err.message || '服务器内部错误';
        if (code === 'LIMIT_FILE_SIZE') {
            status = 413;
            message = '上传文件超过大小限制';
        } else if (code && code.startsWith('LIMIT_')) {
            status = 400;
            message = `上传请求不符合限制 (${code})`;
        } else if (err.type === 'entity.too.large') {
            status = 413;
            message = '请求体过大';
        } else if (err.type === 'entity.parse.failed') {
            status = 400;
            message = '请求体格式错误';
        }
        const _cl = req.headers['content-length'];
        const _elapsed = req._panelStart ? `${Date.now() - req._panelStart}ms` : '?';
        console.error('[HTTP Error]', req.method, req.originalUrl || req.url, status, message,
            `len=${_cl || 'chunked'}`, `elapsed=${_elapsed}`, `ua=${String(req.headers['user-agent'] || '').slice(0, 120)}`);
        const isApi = String(req.originalUrl || req.url || '').startsWith('/api/');
        if (isApi) {
            res.status(status).json({ error: message });
        } else {
            res.status(status).send(message);
        }
    });

    const listenHost = getCliOption('host') || process.env.HOST || process.env.PANEL_HOST || appConfig.host || '0.0.0.0';
    const listenPort = parseInt(getCliOption('port') || process.env.PORT || appConfig.port || 3000, 10);
    server.listen(listenPort, listenHost, () => {
        printStartupBanner({ host: listenHost, port: listenPort });
    });
}