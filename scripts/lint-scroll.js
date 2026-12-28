#!/usr/bin/env node
'use strict';

/**
 * 卷轴兼容层契约检查工具（M1）
 * 用法:
 *   node scripts/lint-scroll.js <scrollDir|scroll.zip> [...]
 *   npm run lint:scroll -- <path>
 *
 * 校验项：
 * 1. manifest v2：必须声明 apiVersion（"1"），requires/optional 必须是已知能力且不交叉；
 * 2. 源码静态扫描：禁止旧式直通接口（sendCommand/onLog/onChat/raw 等）；
 * 3. 入口文件存在、版本号格式合法。
 */

const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { validateScrollDirectory, validateScrollPackage, describeErrors } = require('../bridge');

function lintZip(zipPath) {
    const zip = new AdmZip(zipPath);
    const manifestEntry = zip.getEntry('scroll.json');
    if (!manifestEntry) {
        return { ok: false, errors: [{ code: 'INVALID_MANIFEST', message: 'ZIP 内缺少 scroll.json 清单文件' }] };
    }
    let manifest;
    try {
        manifest = JSON.parse(manifestEntry.getData().toString('utf8'));
    } catch (err) {
        return { ok: false, errors: [{ code: 'INVALID_MANIFEST', message: 'scroll.json 解析失败: ' + err.message }] };
    }
    const sources = [];
    for (const entry of zip.getEntries()) {
        if (!entry || entry.isDirectory || !/\.(?:js|cjs|mjs)$/i.test(entry.entryName || '')) continue;
        try { sources.push({ name: entry.entryName, code: entry.getData().toString('utf8') }); } catch (_) {}
    }
    const check = validateScrollPackage(manifest, sources);
    const entryRel = (manifest && typeof manifest.main === 'string' && manifest.main.trim()) || 'index.js';
    if (check.ok && !zip.getEntry(entryRel)) {
        check.ok = false;
        check.errors.push({ code: 'INVALID_MANIFEST', message: `缺少入口文件: ${entryRel}`, field: 'main' });
    }
    return check;
}

function lintTarget(target) {
    const resolved = path.resolve(target);
    if (!fs.existsSync(resolved)) {
        return { ok: false, errors: [{ code: 'INVALID_ARGUMENT', message: `路径不存在: ${target}` }] };
    }
    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) return validateScrollDirectory(resolved);
    if (/\.zip$/i.test(resolved)) return lintZip(resolved);
    return { ok: false, errors: [{ code: 'INVALID_ARGUMENT', message: `不支持的检查目标（需为目录或 .zip）: ${target}` }] };
}

function main() {
    const targets = process.argv.slice(2);
    if (!targets.length) {
        console.error('用法: node scripts/lint-scroll.js <scrollDir|scroll.zip> [...]');
        process.exit(1);
    }
    let failed = 0;
    for (const target of targets) {
        const result = lintTarget(target);
        if (result.ok) {
            console.log(`[OK]   ${target} (apiVersion=${result.manifest?.apiVersion || '?'}, requires=${(result.manifest?.requires || []).join(',') || '无'})`);
        } else {
            failed++;
            console.log(`[FAIL] ${target}`);
            for (const err of result.errors) {
                console.log(`       - [${err.code}] ${err.message}`);
            }
        }
    }
    if (failed) {
        console.error(`\n共 ${failed}/${targets.length} 个目标未通过兼容层契约检查`);
        process.exit(1);
    }
    console.log(`\n全部 ${targets.length} 个目标通过兼容层契约检查`);
}

if (require.main === module) main();

module.exports = { lintTarget };
