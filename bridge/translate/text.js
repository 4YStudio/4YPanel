'use strict';

/**
 * 便携文本内容模型 → 版本对应的文本组件。
 * 卷轴只需传入 string 或 { text, color?, bold?, italic?, click?, hover? }；
 * 具体输出 JSON（≤1.21.4）还是 SNBT（1.21.5+ / 26.x）由兼容层决定。
 */

const { convertTextComponentTree, toSnbt, isModernMcVersion } = require('../../mc-compat.js');
const { compareVersions } = require('../capabilities');

const STYLE_KEYS = ['color', 'bold', 'italic', 'underlined', 'obfuscated', 'strikethrough'];

const LEGACY_COLOR_MAP = {
    '0': 'black', '1': 'dark_blue', '2': 'dark_green', '3': 'dark_aqua',
    '4': 'dark_red', '5': 'dark_purple', '6': 'gold', '7': 'gray',
    '8': 'dark_gray', '9': 'blue', 'a': 'green', 'b': 'aqua',
    'c': 'red', 'd': 'light_purple', 'e': 'yellow', 'f': 'white'
};
const LEGACY_STYLE_MAP = {
    'l': 'bold', 'o': 'italic', 'n': 'underlined', 'm': 'strikethrough', 'k': 'obfuscated'
};

/** 解析 § / ¤ 传统颜色代码为文本组件（展示层自动兼容旧配置中的彩色字符串） */
function parseLegacyColoredString(raw) {
    const text = String(raw);
    if (!/(?:§|¤)[0-9a-fk-or]/i.test(text)) return { text };
    const segments = [];
    let style = {};
    let buf = '';
    const flush = () => {
        if (!buf) return;
        const seg = { text: buf };
        Object.assign(seg, style);
        segments.push(seg);
        buf = '';
    };
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if ((ch === '§' || ch === '¤') && i + 1 < text.length) {
            const code = text[i + 1].toLowerCase();
            if (LEGACY_COLOR_MAP[code] || LEGACY_STYLE_MAP[code] || code === 'r') {
                flush();
                if (LEGACY_COLOR_MAP[code]) style = { color: LEGACY_COLOR_MAP[code] };
                else if (LEGACY_STYLE_MAP[code]) style = { ...style, [LEGACY_STYLE_MAP[code]]: true };
                else style = {};
                i++;
                continue;
            }
        }
        buf += ch;
    }
    flush();
    if (!segments.length) return { text: '' };
    if (segments.length === 1) return segments[0];
    return { text: '', extra: segments };
}

function normalizeContent(content) {
    if (content === null || content === undefined) return { text: '' };
    if (typeof content === 'string') return parseLegacyColoredString(content);
    if (typeof content === 'number' || typeof content === 'boolean') {
        return { text: String(content) };
    }
    if (Array.isArray(content)) {
        return content.map(normalizeContent);
    }
    if (typeof content !== 'object') return { text: String(content) };
    const out = {};
    if (content.text !== undefined) out.text = String(content.text);
    if (content.translate !== undefined) out.translate = String(content.translate);
    for (const key of STYLE_KEYS) {
        if (content[key] !== undefined) out[key] = content[key];
    }
    if (content.click !== undefined && content.click !== null) {
        if (typeof content.click === 'string') {
            out.clickEvent = { action: 'run_command', value: content.click };
        } else if (typeof content.click === 'object') {
            out.clickEvent = { ...content.click };
        }
    } else if (content.clickEvent && typeof content.clickEvent === 'object') {
        out.clickEvent = { ...content.clickEvent };
    }
    if (content.hover !== undefined && content.hover !== null) {
        if (typeof content.hover === 'string') {
            out.hoverEvent = { action: 'show_text', contents: content.hover };
        } else if (typeof content.hover === 'object') {
            out.hoverEvent = { ...content.hover };
        }
    } else if (content.hoverEvent && typeof content.hoverEvent === 'object') {
        out.hoverEvent = { ...content.hoverEvent };
    }
    if (content.extra !== undefined) out.extra = normalizeContent(content.extra);
    if (content.with !== undefined) out.with = content.with;
    for (const key of ['score', 'selector', 'keybind', 'nbt', 'font', 'insertion']) {
        if (content[key] !== undefined) out[key] = content[key];
    }
    if (out.text === undefined && out.translate === undefined && out.extra === undefined) out.text = '';
    return out;
}

function usesSnbtComponents(mcVersion) {
    if (!mcVersion) return false;
    if (isModernMcVersion(mcVersion)) return true;
    const cmp = compareVersions(mcVersion, '1.21.5');
    return cmp !== null && cmp >= 0;
}

/**
 * 序列化为命令里可直接使用的文本组件字符串。
 * @param {any} content 便携内容
 * @param {string|null} mcVersion
 * @returns {string}
 */
function serializeContent(content, mcVersion) {
    const normalized = normalizeContent(content);
    if (usesSnbtComponents(mcVersion)) {
        const converted = convertTextComponentTree(Array.isArray(normalized) ? normalized : normalized);
        return toSnbt(converted);
    }
    return JSON.stringify(normalized);
}

/** 是否可安全经 MSMP system_message 发送（纯文本，无颜色代码/样式/点击事件） */
function isPlainContent(content) {
    if (typeof content === 'string') return !/(?:§|¤)[0-9a-fk-or]/i.test(content);
    if (content && typeof content === 'object' && !Array.isArray(content)) {
        const allowed = ['text', 'literal', 'translatable', 'translatableParams'];
        if (Object.keys(content).some(k => !allowed.includes(k))) return false;
        const txt = typeof content.text === 'string' ? content.text : (typeof content.literal === 'string' ? content.literal : '');
        return !/(?:§|¤)[0-9a-fk-or]/i.test(txt);
    }
    return false;
}

module.exports = {
    normalizeContent,
    isPlainContent,
    usesSnbtComponents,
    serializeContent
};
