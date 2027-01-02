/**
 * avatar-resolver.js
 *
 * 统一玩家头像解析器：
 *  - 正版（Mojang）账号：通过 Mojang 官方接口按玩家名解析真实 UUID，再用 UUID 获取头像；
 *  - 第三方（LittleSkin）账号：通过 LittleSkin 头像接口按玩家名获取（不存在时返回 404）；
 *  - 避免直接按玩家名请求 crafthead / minotar 等源（它们在玩家不存在时会返回 HTTP 200 的默认 Steve 头像，
 *    导致第三方账号被误判为“成功”从而展示错误头像并被缓存）。
 */
const axios = require('axios');

const AVATAR_CACHE_VERSION = 'v5';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) 4YPanel-Avatar/3.1.2';

const _profileCache = new Map();   // name(lower) -> { status, uuid, ts }
const _inFlight = new Map();       // `${name}_${size}` -> Promise<{data,mime,source}|null>

const PROFILE_TTL_FOUND = 30 * 60 * 1000;
const PROFILE_TTL_NOTFOUND = 5 * 60 * 1000;
const PROFILE_TTL_ERROR = 30 * 1000;

function detectImageMime(buf) {
    if (!buf || buf.length < 12) return '';
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'image/png';
    if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
    if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
    if (buf.slice(0, 6).toString('ascii') === 'GIF87a' || buf.slice(0, 6).toString('ascii') === 'GIF89a') return 'image/gif';
    return '';
}

function extractUuid(data) {
    const raw = String(data?.id || data?.uuid || '').replace(/-/g, '').trim().toLowerCase();
    return /^[a-f0-9]{32}$/.test(raw) ? raw : '';
}

/**
 * 通过 Mojang 官方接口按玩家名解析正版 UUID。
 * 返回：{ status: 'found' | 'notfound' | 'error', uuid? }
 *  - found   ：确认是正版账号，uuid 为真实 Mojang UUID
 *  - notfound：确认不是正版账号（官方接口明确返回 404/204/400）
 *  - error   ：所有官方接口都不可用（网络/超时），无法确定
 */
async function lookupMojangProfile(name) {
    const key = name.toLowerCase();
    const cached = _profileCache.get(key);
    if (cached) {
        const ttl = cached.status === 'found' ? PROFILE_TTL_FOUND
            : cached.status === 'notfound' ? PROFILE_TTL_NOTFOUND
                : PROFILE_TTL_ERROR;
        if (Date.now() - cached.ts < ttl) return cached;
    }

    const enc = encodeURIComponent(name);
    const endpoints = [
        `https://api.minecraftservices.com/minecraft/profile/lookup/name/${enc}`,
        `https://api.mojang.com/users/profiles/minecraft/${enc}`
    ];

    const controllers = [];
    const tasks = endpoints.map((url) => (async () => {
        const controller = new AbortController();
        controllers.push(controller);
        const timer = setTimeout(() => { try { controller.abort(); } catch (_) {} }, 3000);
        try {
            const resp = await axios.get(url, {
                timeout: 3000,
                signal: controller.signal,
                headers: { 'User-Agent': USER_AGENT, 'Accept': 'application/json' },
                validateStatus: (s) => s === 200 || s === 204 || s === 400 || s === 404
            });
            if (resp.status === 200) {
                const uuid = extractUuid(resp.data);
                if (uuid) return { status: 'found', uuid };
            }
            // 200 但解析不出 UUID 视为异常，继续等待另一个接口
            if (resp.status === 200) throw new Error('unexpected payload');
            return { status: 'notfound' };
        } finally {
            clearTimeout(timer);
        }
    })());

    let result;
    try {
        result = await Promise.any(tasks);
    } catch (_) {
        result = { status: 'error' };
    } finally {
        for (const c of controllers) { try { c.abort(); } catch (_) {} }
    }

    result.ts = Date.now();
    if (result.status === 'found') result.uuid = result.uuid.toLowerCase();
    _profileCache.set(key, result);
    return result;
}

async function fetchImage(url, timeoutMs = 3000) {
    const controller = new AbortController();
    const timer = setTimeout(() => { try { controller.abort(); } catch (_) {} }, timeoutMs);
    try {
        const resp = await axios.get(url, {
            responseType: 'arraybuffer',
            timeout: timeoutMs,
            signal: controller.signal,
            maxContentLength: 3 * 1024 * 1024,
            headers: { 'User-Agent': USER_AGENT, 'Accept': 'image/*,*/*;q=0.8' },
            validateStatus: (s) => s >= 200 && s < 300
        });
        const data = Buffer.from(resp.data || []);
        const mime = detectImageMime(data) || String(resp.headers['content-type'] || '').split(';')[0].trim();
        if (!mime.startsWith('image/') || data.length < 80) return null;
        return { data, mime: detectImageMime(data) || mime };
    } catch (_) {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

async function raceImages(urls, timeoutMs = 3000, source = '') {
    if (!urls || !urls.length) return null;
    const controllers = [];
    const tasks = urls.map(async (url) => {
        const controller = new AbortController();
        controllers.push(controller);
        const timer = setTimeout(() => { try { controller.abort(); } catch (_) {} }, timeoutMs);
        try {
            const resp = await axios.get(url, {
                responseType: 'arraybuffer',
                timeout: timeoutMs,
                signal: controller.signal,
                maxContentLength: 3 * 1024 * 1024,
                headers: { 'User-Agent': USER_AGENT, 'Accept': 'image/*,*/*;q=0.8' },
                validateStatus: (s) => s >= 200 && s < 300
            });
            const data = Buffer.from(resp.data || []);
            const mime = detectImageMime(data) || String(resp.headers['content-type'] || '').split(';')[0].trim();
            if (!mime.startsWith('image/') || data.length < 80) throw new Error('invalid image');
            return { data, mime: detectImageMime(data) || mime, source };
        } finally {
            clearTimeout(timer);
        }
    });
    try {
        return await Promise.any(tasks);
    } catch (_) {
        return null;
    } finally {
        for (const c of controllers) { try { c.abort(); } catch (_) {} }
    }
}

function officialUrlsByUuid(uuid, size) {
    const encUuid = encodeURIComponent(uuid);
    return [
        `https://crafthead.net/avatar/${encUuid}/${size}`,
        `https://minotar.net/helm/${encUuid}/${size}`,
        `https://mc-heads.net/avatar/${encUuid}/${size}`
    ];
}

// 仅用于 Mojang 官方接口不可用时的兜底：按玩家名向正版皮肤源请求
function officialUrlsByName(name, size) {
    const encName = encodeURIComponent(name);
    return [
        `https://crafthead.net/avatar/${encName}/${size}`,
        `https://minotar.net/helm/${encName}/${size}`
    ];
}

// LittleSkin 头像接口：玩家存在返回 200 图片，不存在返回 404（不会用默认头像冒充成功）
async function fetchLittleSkinAvatar(name, size) {
    const url = `https://littleskin.cn/avatar/player/${encodeURIComponent(name)}?size=${size}`;
    const img = await fetchImage(url, 3500);
    if (img) img.source = 'littleskin';
    return img;
}

/**
 * 解析玩家头像。
 * @param {string} player 玩家名
 * @param {number} size 头像像素尺寸
 * @returns {Promise<{data: Buffer, mime: string, source: string}|null>}
 */
async function resolveAvatarImage(player, size) {
    const name = String(player || '').trim();
    if (!name) return null;
    const key = `${name.toLowerCase()}_${size}`;
    if (_inFlight.has(key)) return _inFlight.get(key);

    const task = (async () => {
        // Mojang 官方解析与 LittleSkin 并行请求：即使官方接口在部分网络下不可达，也能尽快拿到 LittleSkin 头像；
        // 若确认是正版账号，仍以正版头像为最高优先级（且不再等待 LittleSkin 请求）。
        const profilePromise = lookupMojangProfile(name);
        const lsPromise = fetchLittleSkinAvatar(name, size).catch(() => null);
        lsPromise.catch(() => {});
        const profile = await profilePromise;

        if (profile.status === 'found' && profile.uuid) {
            // 正版账号：先用真实 Mojang UUID 请求头像，失败后再用玩家名兜底
            let img = await raceImages(officialUrlsByUuid(profile.uuid, size), 3000, 'mojang');
            if (!img) img = await raceImages(officialUrlsByName(name, size), 2500, 'mojang-name');
            if (img) return img;
            // 正版账号官方代理节点全部失败时，按顺序回退到 LittleSkin
            const lsFallback = await lsPromise;
            if (lsFallback) return lsFallback;
            return null;
        }

        // 第三方账号（或官方接口不可用）：使用 LittleSkin 头像
        const lsAvatar = await lsPromise;
        if (lsAvatar) return lsAvatar;

        // Mojang 官方接口网络异常时，最后尝试按名字的正版皮肤源
        if (profile.status === 'error') {
            const fallback = await raceImages(officialUrlsByName(name, size), 2500, 'mojang-name');
            if (fallback) return fallback;
        }
        return null;
    })().catch(() => null).finally(() => { _inFlight.delete(key); });

    _inFlight.set(key, task);
    return task;
}

module.exports = {
    AVATAR_CACHE_VERSION,
    detectImageMime,
    lookupMojangProfile,
    resolveAvatarImage
};
