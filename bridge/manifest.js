'use strict';

/**
 * 卷轴清单 v2 校验 + 旧接口静态扫描。
 *
 * 兼容层是卷轴与 MC 实例之间的唯一通道：
 * - manifest 必须声明 apiVersion（当前支持 "1"）；
 * - requires / optional 必须是能力目录中的已知能力 ID，且不能交叉；
 * - 源码中禁止出现旧式直通接口（sendCommand / onLog / onChat / raw 等）。
 */

const fs = require('fs');
const path = require('path');
const { BRIDGE_API_VERSION, ERROR_CODES } = require('./errors');
const { isCapabilityKnown } = require('./capabilities');

const SUPPORTED_API_VERSIONS = [BRIDGE_API_VERSION];

/** 卷轴侧禁止使用的旧式直通/原始接口（兼容层不向卷轴暴露） */
const FORBIDDEN_SCROLL_APIS = Object.freeze([
    'sendCommand',
    'onLog',
    'onChat',
    'onDeath',
    'onAdvancement',
    'onPlayerJoin',
    'onPlayerQuit',
    'onServerStart',
    'onServerStop',
    'onEvent',
    'emitEvent',
    'broadcast',
    'sendMessage',
    'sendActionBar',
    'sendTitle',
    'playSound',
    'sendRichMessage',
    'sendButton',
    'sendPagedMessages',
    'silenceCommandFeedback',
    'getOnlinePlayers',
    'isServerRunning',
    'registerCommand',
    'registerCommands'
]);

const SOURCE_EXT_RE = /\.(?:js|cjs|mjs)$/i;
const DEFAULT_SCROLL_ENTRY = 'index.js';

function issue(code, message, extra = {}) {
    return { code, message, ...extra };
}

function normalizeVersionRequirement(value, field, errors) {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string') {
        errors.push(issue(ERROR_CODES.INVALID_MANIFEST, `${field} 必须是版本字符串（如 1.20.4 / 26.3）或 *`, { field }));
        return null;
    }
    const raw = value.trim();
    if (raw === '*') return '*';
    if (!/^\d+(?:\.\d+){0,2}$/.test(raw)) {
        errors.push(issue(ERROR_CODES.INVALID_MANIFEST, `${field} 版本格式无效: ${value}`, { field }));
        return null;
    }
    return raw;
}

function normalizeCapabilityField(value, field, errors) {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) {
        errors.push(issue(ERROR_CODES.INVALID_MANIFEST, `${field} 必须是能力 ID 数组`, { field }));
        return [];
    }
    const out = [];
    const seen = new Set();
    for (const item of value) {
        if (typeof item !== 'string' || !item.trim()) {
            errors.push(issue(ERROR_CODES.INVALID_MANIFEST, `${field} 中包含非字符串能力 ID`, { field }));
            continue;
        }
        const id = item.trim();
        if (!isCapabilityKnown(id)) {
            errors.push(issue(ERROR_CODES.UNKNOWN_CAPABILITY, `${field} 声明了未知能力: ${id}`, { field, capability: id }));
            continue;
        }
        if (seen.has(id)) continue;
        seen.add(id);
        out.push(id);
    }
    return out;
}

/**
 * 校验 manifest v2。
 * @param {object} manifest
 * @returns {{ ok: boolean, errors: Array<{code:string,message:string,field?:string,capability?:string}>, normalized: object|null }}
 */
function validateManifest(manifest) {
    const errors = [];
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
        errors.push(issue(ERROR_CODES.INVALID_MANIFEST, 'scroll.json 清单位置必须是一个 JSON 对象'));
        return { ok: false, errors, normalized: null };
    }
    if (!manifest.id || typeof manifest.id !== 'string') {
        errors.push(issue(ERROR_CODES.INVALID_MANIFEST, 'scroll.json 缺少有效的 id', { field: 'id' }));
    }

    const rawApi = manifest.apiVersion;
    if (rawApi === undefined || rawApi === null || rawApi === '') {
        errors.push(issue(
            ERROR_CODES.LEGACY_SCROLL_UNSUPPORTED,
            '卷轴未声明 apiVersion，属于旧版接口卷轴；兼容层只接受按 Bridge API 重写的卷轴',
            { field: 'apiVersion' }
        ));
    } else {
        const api = String(rawApi).trim();
        if (!SUPPORTED_API_VERSIONS.includes(api)) {
            errors.push(issue(
                ERROR_CODES.UNSUPPORTED_API_VERSION,
                `不支持的 apiVersion: ${rawApi}（当前支持: ${SUPPORTED_API_VERSIONS.join(', ')}）`,
                { field: 'apiVersion' }
            ));
        }
    }

    const requires = normalizeCapabilityField(manifest.requires, 'requires', errors);
    const optional = normalizeCapabilityField(manifest.optional, 'optional', errors);
    const overlap = requires.filter(id => optional.includes(id));
    if (overlap.length) {
        errors.push(issue(
            ERROR_CODES.INVALID_MANIFEST,
            `requires 与 optional 不能包含同一能力: ${overlap.join(', ')}`,
            { field: 'requires/optional' }
        ));
    }

    const minVersion = normalizeVersionRequirement(manifest.minVersion, 'minVersion', errors);
    const maxVersion = normalizeVersionRequirement(manifest.maxVersion, 'maxVersion', errors);

    const normalized = {
        ...manifest,
        apiVersion: rawApi === undefined || rawApi === null ? undefined : String(rawApi).trim(),
        requires,
        optional,
        ...(minVersion !== null ? { minVersion } : {}),
        ...(maxVersion !== null ? { maxVersion } : {})
    };

    return { ok: errors.length === 0, errors, normalized };
}

function stripSourceComments(code) {
    if (!code) return '';
    return String(code)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:\\])\/\/[^\n\r]*/g, '$1');
}

function escapeRegExp(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 静态扫描卷轴源码中的旧式/直通接口调用。
 * @param {string} code
 * @param {string} [filename]
 * @returns {Array<{code:string,message:string,file?:string,api?:string}>}
 */
function scanSourceCode(code, filename = '') {
    const found = [];
    if (typeof code !== 'string' || !code) return found;
    const cleaned = stripSourceComments(code);
    const seen = new Set();

    for (const api of FORBIDDEN_SCROLL_APIS) {
        const name = escapeRegExp(api);
        const patterns = [
            new RegExp(`\\bscroll\\s*\\.\\s*${name}\\s*\\(`),
            new RegExp(`\\bscroll\\s*\\[\\s*['"\`]${name}['"\`]\\s*\\]`),
            new RegExp(`\\{[^}\\n]*\\b${name}\\b[^}\\n]*\\}\\s*=\\s*scroll\\b`)
        ];
        if (patterns.some(re => re.test(cleaned))) {
            const key = `${filename}:${api}`;
            if (seen.has(key)) continue;
            seen.add(key);
            found.push(issue(
                ERROR_CODES.FORBIDDEN_API,
                `${filename || 'scroll source'} 使用了禁止的旧式接口 scroll.${api}（兼容层不暴露直通命令/原始日志接口）`,
                { file: filename || null, api }
            ));
        }
    }
    if (/\bscroll\s*\.\s*raw\b/.test(cleaned)) {
        found.push(issue(
            ERROR_CODES.FORBIDDEN_API,
            `${filename || 'scroll source'} 使用了禁止的 raw 直通接口（兼容层无 raw 逃生舱）`,
            { file: filename || null, api: 'raw' }
        ));
    }
    return found;
}

/**
 * 静态风险扫描（仅警告，不拒绝加载）：提示卷轴使用了未纳入调试台监控的底层能力。
 * 与 FORBIDDEN_SCROLL_APIS 不同，这些行为仍允许运行（用于旧卷轴兼容与风险展示）。
 */
const RISK_RULES = [
    { code: 'DIRECT_FS', severity: 'warn', re: /\brequire\s*\(\s*['"](?:node:)?fs(?:\/promises)?['"]\s*\)/g, message: '直接使用 Node 文件系统模块 fs，文件读写未纳入调试台文件审计；建议改用 scroll.files' },
    { code: 'DIRECT_NET', severity: 'warn', re: /\brequire\s*\(\s*['"](?:node:)?(?:http|https|net|tls|dgram|dns)['"]\s*\)/g, message: '直接使用 Node 网络模块，网络请求未纳入调试台网络面板；建议改用 scroll.http / scroll.files' },
    { code: 'DIRECT_PROCESS', severity: 'danger', re: /\brequire\s*\(\s*['"](?:node:)?(?:child_process|worker_threads|vm)['"]\s*\)/g, message: '高风险：直接使用进程/线程/VM 相关 Node 模块，可绕过卷轴沙盒与审计' },
    { code: 'NATIVE_TIMER', severity: 'warn', re: /\b(?:setInterval|setTimeout)\s*\(/g, message: '直接使用原生 setInterval/setTimeout，未纳入调试台定时器管理；建议改用 scroll.schedule / scroll.scheduleOnce' },
    { code: 'DYNAMIC_CODE', severity: 'danger', re: /\beval\s*\(|\bnew\s+Function\s*\(/g, message: '高风险：使用 eval / new Function 动态执行代码，难以审计' },
    { code: 'GLOBAL_FETCH', severity: 'warn', re: /(^|[^\w.$])fetch\s*\(/g, message: '直接使用全局 fetch，网络请求未纳入调试台网络面板；建议改用 scroll.http / scroll.files' },
    { code: 'PROCESS_ACCESS', severity: 'warn', re: /\bprocess\.(?:env|cwd|exit|kill)\b/g, message: '直接访问 process 环境/工作目录/退出接口，可能影响面板进程' }
];

function lineOfIndex(code, index) {
    let line = 1;
    for (let i = 0; i < index && i < code.length; i++) if (code.charCodeAt(i) === 10) line++;
    return line;
}

function scanRiskWarnings(code, filename = '') {
    const warnings = [];
    if (typeof code !== 'string' || !code) return warnings;
    const cleaned = stripSourceComments(code);
    const seen = new Set();
    for (const rule of RISK_RULES) {
        rule.re.lastIndex = 0;
        let m;
        while ((m = rule.re.exec(cleaned)) !== null) {
            const idx = m.index + (m[1] ? m[1].length : 0);
            const line = lineOfIndex(cleaned, idx);
            const key = `${filename}:${rule.code}:${line}`;
            if (seen.has(key)) continue;
            seen.add(key);
            warnings.push({
                code: rule.code,
                severity: rule.severity,
                message: rule.message,
                file: filename || null,
                line
            });
            if (warnings.length >= 60) return warnings;
        }
    }
    return warnings;
}

function scanRiskDirectory(dir) {
    const warnings = [];
    const root = path.resolve(dir);
    const visit = (current) => {
        let entries = [];
        try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch (_) { return; }
        for (const entry of entries) {
            if (entry.name.startsWith('.')) continue;
            if (entry.name === 'node_modules') continue;
            const full = path.join(current, entry.name);
            if (entry.isDirectory()) { visit(full); continue; }
            if (!entry.isFile() || !SOURCE_EXT_RE.test(entry.name)) continue;
            try {
                const stat = fs.statSync(full);
                if (stat.size > 1024 * 1024) continue;
                const code = fs.readFileSync(full, 'utf8');
                const rel = path.relative(root, full).replace(/\\/g, '/');
                warnings.push(...scanRiskWarnings(code, rel));
            } catch (_) {}
        }
    };
    visit(root);
    return warnings;
}

/**
 * 扫描一个卷轴目录中的源码文件。
 * @param {string} dir
 * @returns {Array} issues
 */
function scanScrollDirectory(dir) {
    const issues = [];
    const root = path.resolve(dir);
    const visit = (current) => {
        let entries = [];
        try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch (_) { return; }
        for (const entry of entries) {
            if (entry.name.startsWith('.')) continue; // .data / .storage 等内部目录
            if (entry.name === 'node_modules') continue;
            const full = path.join(current, entry.name);
            if (entry.isDirectory()) {
                visit(full);
                continue;
            }
            if (!entry.isFile() || !SOURCE_EXT_RE.test(entry.name)) continue;
            try {
                const stat = fs.statSync(full);
                if (stat.size > 1024 * 1024) continue;
                const code = fs.readFileSync(full, 'utf8');
                const rel = path.relative(root, full).replace(/\\/g, '/');
                issues.push(...scanSourceCode(code, rel));
            } catch (_) {}
        }
    };
    visit(root);
    return issues;
}

function resolveEntryRel(manifest) {
    const raw = manifest && typeof manifest.main === 'string' ? manifest.main.trim() : '';
    if (!raw) return DEFAULT_SCROLL_ENTRY;
    const normalized = raw.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
    if (!normalized || !SOURCE_EXT_RE.test(normalized)) return DEFAULT_SCROLL_ENTRY;
    if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return DEFAULT_SCROLL_ENTRY;
    if (normalized.split('/').some(seg => !seg || seg === '.' || seg === '..')) return DEFAULT_SCROLL_ENTRY;
    return normalized;
}

/**
 * 校验卷轴目录（manifest + 源码静态扫描）。
 * @param {string} dir
 * @returns {{ ok: boolean, errors: Array, manifest: object|null, entryRel: string|null }}
 */
function validateScrollDirectory(dir) {
    const root = path.resolve(dir);
    const manifestPath = path.join(root, 'scroll.json');
    let manifest;
    try {
        manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (err) {
        return {
            ok: false,
            errors: [issue(ERROR_CODES.INVALID_MANIFEST, `无法读取或解析 scroll.json: ${err.message}`)],
            manifest: null,
            entryRel: null
        };
    }
    const manifestCheck = validateManifest(manifest);
    const issues = manifestCheck.errors.slice();
    if (manifestCheck.ok) {
        const entryRel = resolveEntryRel(manifest);
        if (!fs.existsSync(path.join(root, entryRel))) {
            issues.push(issue(ERROR_CODES.INVALID_MANIFEST, `缺少入口文件: ${entryRel}`, { field: 'main' }));
        }
    }
    issues.push(...scanScrollDirectory(root));
    return {
        ok: issues.length === 0,
        errors: issues,
        manifest: manifestCheck.normalized,
        entryRel: manifestCheck.ok ? resolveEntryRel(manifest) : null
    };
}

/**
 * 校验一组内存中的卷轴文件（ZIP 内容等）。
 * @param {object} manifest
 * @param {Array<{name:string,code:string}>} sources
 */
function validateScrollPackage(manifest, sources = []) {
    const manifestCheck = validateManifest(manifest);
    const issues = manifestCheck.errors.slice();
    for (const src of sources) {
        if (!src || typeof src.code !== 'string') continue;
        if (!SOURCE_EXT_RE.test(src.name || '')) continue;
        issues.push(...scanSourceCode(src.code, src.name || ''));
    }
    return {
        ok: issues.length === 0,
        errors: issues,
        manifest: manifestCheck.normalized
    };
}

function describeErrors(errors = []) {
    if (!Array.isArray(errors) || !errors.length) return '未知错误';
    return errors.map(e => e && e.message ? e.message : String(e)).join('；');
}

module.exports = {
    SUPPORTED_API_VERSIONS,
    FORBIDDEN_SCROLL_APIS,
    validateManifest,
    validateScrollDirectory,
    validateScrollPackage,
    scanSourceCode,
    scanScrollDirectory,
    scanRiskWarnings,
    scanRiskDirectory,
    RISK_RULES,
    describeErrors,
    normalizeCapabilityField,
    normalizeVersionRequirement,
    resolveEntryRel
};
