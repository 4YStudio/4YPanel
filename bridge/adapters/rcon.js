'use strict';

/**
 * Source RCON 客户端（纯 Node net 实现，无第三方依赖）。
 *
 * 用途：兼容层内部命令执行通道（请求 ID 精确关联回包，替代控制台日志解析）。
 * 只允许连接本机 127.0.0.1；不向卷轴暴露 raw 接口。
 */

const net = require('net');
const { createBridgeError, ERROR_CODES } = require('../errors');

// Minecraft 服务端 RCON 单包上限约 1460 字节（实测 1400 字节命令可过、1450 字节连接被关闭）
// 这里保守限制命令体 <= 1200 字节，超长命令由运行时改走 stdin 控制台通道。
const MAX_COMMAND_BYTES = 1200;

const PACKET_TYPE = {
    RESPONSE: 0,
    COMMAND: 2,
    AUTH_RESPONSE: 2,
    AUTH: 3
};

function encodePacket(id, type, body) {
    const payload = Buffer.from(String(body == null ? '' : body), 'utf8');
    const length = 4 + 4 + payload.length + 2;
    const buf = Buffer.alloc(4 + length);
    buf.writeInt32LE(length, 0);
    buf.writeInt32LE(id | 0, 4);
    buf.writeInt32LE(type | 0, 8);
    payload.copy(buf, 12);
    buf.writeUInt16LE(0, 12 + payload.length);
    return buf;
}

function decodePackets(buffer) {
    const packets = [];
    let offset = 0;
    while (buffer.length - offset >= 4) {
        const length = buffer.readInt32LE(offset);
        if (length < 10 || length > 8 * 1024 * 1024) break;
        if (buffer.length - offset < 4 + length) break;
        const id = buffer.readInt32LE(offset + 4);
        const rawType = buffer.readInt32LE(offset + 8);
        const type = rawType === PACKET_TYPE.RESPONSE ? PACKET_TYPE.RESPONSE : rawType;
        const body = buffer.slice(offset + 12, offset + 4 + length - 2).toString('utf8');
        packets.push({ id, type, body });
        offset += 4 + length;
    }
    return { packets, rest: buffer.slice(offset) };
}

class RconClient {
    constructor(options = {}) {
        this.host = options.host || '127.0.0.1';
        this.port = Number(options.port) || 25575;
        this.password = String(options.password || '');
        this.connectTimeoutMs = Math.max(500, Number(options.connectTimeoutMs) || 5000);
        this.commandTimeoutMs = Math.max(500, Number(options.commandTimeoutMs) || 5000);
        // 长响应分片判定：Minecraft 服务端按 4096 字符切包；部分实现可能按更小阈值切包
        this.chunkThreshold = Math.max(64, Math.min(8192, Number(options.chunkThreshold) || 1024));
        this.chunkIdleMs = Math.max(20, Math.min(2000, Number(options.chunkIdleMs) || 80));
        this.socket = null;
        this.authenticated = false;
        this.connecting = null;
        this.closed = false;
        this.autoReconnect = options.autoReconnect !== false;
        this._manualClose = false;
        this._reconnectTimer = null;
        this._reconnectAttempt = 0;
        this._everConnected = false;
        this.lastError = null;
        this._buffer = Buffer.alloc(0);
        this._queue = [];
        this._inFlight = null;
        this._nextId = 1;
        this._onPacket = (packet) => this._handlePacket(packet);
    }

    get connected() {
        return !!(this.socket && !this.socket.destroyed && this.authenticated);
    }

    async connect() {
        if (this.connected) return this;
        if (this.connecting) return this.connecting;
        this.closed = false;
        this._manualClose = false;
        if (this._reconnectTimer) { clearTimeout(this._reconnectTimer); this._reconnectTimer = null; }
        if (this.socket) {
            try { this.socket.destroy(); } catch (_) {}
            this.socket = null;
        }
        this.connecting = new Promise((resolve, reject) => {
            let settled = false;
            const finish = (err) => {
                if (settled) return;
                settled = true;
                clearTimeout(connectTimer);
                this.connecting = null;
                if (err) reject(err);
                else resolve(this);
            };
            const connectTimer = setTimeout(() => {
                try { socket.destroy(); } catch (_) {}
                finish(createBridgeError(ERROR_CODES.TIMEOUT, `RCON 连接超时 (${this.host}:${this.port})`));
            }, this.connectTimeoutMs);

            const socket = net.createConnection({ host: this.host, port: this.port });
            this.socket = socket;
            this._buffer = Buffer.alloc(0);
            this.authenticated = false;
            socket.setNoDelay(true);
            socket.once('connect', () => {
                const authId = 1;
                this._pendingAuth = { resolve: () => finish(), reject: (err) => finish(err) };
                socket.write(encodePacket(authId, PACKET_TYPE.AUTH, this.password));
            });
            socket.on('data', (chunk) => {
                if (this.socket !== socket) return;
                this._onData(chunk);
            });
            socket.on('error', (err) => {
                if (this.socket !== socket) return;
                this.lastError = err && err.message ? err.message : String(err);
                const bridgeErr = createBridgeError(ERROR_CODES.SERVER_NOT_READY, `RCON 连接错误: ${err.message}`);
                if (this._pendingAuth) {
                    const p = this._pendingAuth; this._pendingAuth = null;
                    p.reject(bridgeErr);
                }
                this._failAll(bridgeErr);
                finish(bridgeErr);
            });
            socket.on('close', () => {
                if (this.socket !== socket) return;
                const wasAuthenticated = this.authenticated;
                this.socket = null;
                this.authenticated = false;
                if (!this._manualClose && wasAuthenticated) this.lastError = 'RCON 连接已断开';
                const err = createBridgeError(ERROR_CODES.SERVER_NOT_READY, 'RCON 连接已关闭');
                if (this._pendingAuth) { const p = this._pendingAuth; this._pendingAuth = null; p.reject(err); }
                this._failAll(err);
                finish(err);
                if (!this._manualClose && this.autoReconnect && wasAuthenticated) {
                    this._scheduleReconnect();
                }
            });
        });
        return this.connecting;
    }

    _scheduleReconnect() {
        if (this._manualClose || this._reconnectTimer) return;
        const attempt = ++this._reconnectAttempt;
        const delay = Math.min(15000, 800 * Math.pow(2, Math.min(attempt - 1, 5)));
        this._reconnectTimer = setTimeout(async () => {
            this._reconnectTimer = null;
            if (this._manualClose) return;
            try {
                await this.connect();
            } catch (err) {
                this.lastError = err && err.message ? err.message : String(err);
                this._scheduleReconnect();
            }
        }, delay);
        if (this._reconnectTimer.unref) this._reconnectTimer.unref();
    }

    _onData(chunk) {
        this._buffer = Buffer.concat([this._buffer, chunk]);
        const { packets, rest } = decodePackets(this._buffer);
        this._buffer = rest;
        for (const packet of packets) this._onPacket(packet);
    }

    _handlePacket(packet) {
        if (this._pendingAuth) {
            // 某些实现会先发一个空的 RESPONSE_VALUE(0) 包；仅以 AUTH_RESPONSE(2) 判定鉴权结果
            if (packet.type !== PACKET_TYPE.AUTH_RESPONSE) return;
            const pending = this._pendingAuth;
            this._pendingAuth = null;
            if (packet.id === -1 || packet.id !== 1) {
                pending.reject(createBridgeError(ERROR_CODES.INVALID_ARGUMENT, 'RCON 鉴权失败（密码错误）'));
                try { this.socket && this.socket.destroy(); } catch (_) {}
                return;
            }
            this.authenticated = true;
            this._everConnected = true;
            this._reconnectAttempt = 0;
            this.lastError = null;
            pending.resolve();
            return;
        }
        const current = this._inFlight;
        if (!current || packet.id !== current.id) return;
        if (packet.type === PACKET_TYPE.RESPONSE || packet.type === PACKET_TYPE.AUTH_RESPONSE) {
            current.chunks.push(packet.body);
            // 单包响应立即返回；较长响应按分片处理，等待后续分片（短暂空闲后收尾）
            if (packet.body.length >= this.chunkThreshold) {
                if (current.idleTimer) clearTimeout(current.idleTimer);
                current.idleTimer = setTimeout(() => this._finalizeInFlight(current), this.chunkIdleMs);
            } else {
                this._finalizeInFlight(current);
            }
        }
    }

    _finalizeInFlight(current) {
        if (!current || this._inFlight !== current) return;
        clearTimeout(current.timer);
        if (current.idleTimer) clearTimeout(current.idleTimer);
        this._inFlight = null;
        current.resolve(current.chunks.join(''));
        this._drainQueue();
    }

    _failAll(err) {
        const pending = [];
        if (this._inFlight) { pending.push(this._inFlight); this._inFlight = null; }
        while (this._queue.length) pending.push(this._queue.shift());
        for (const item of pending) {
            if (item.timer) clearTimeout(item.timer);
            if (item.idleTimer) clearTimeout(item.idleTimer);
            let itemErr = err;
            // 只有已经写入 socket 的命令才标记 requestSent；排队中尚未发送的命令不能被视为已送达
            if (err && item.sent) {
                itemErr = createBridgeError(err.code || ERROR_CODES.SERVER_NOT_READY, err.message || 'RCON 连接已关闭');
                if (err.capability) itemErr.capability = err.capability;
                if (err.details !== undefined) itemErr.details = err.details;
                itemErr.requestSent = true;
            }
            item.reject(itemErr);
        }
    }

    _drainQueue() {
        if (!this.connected || this._inFlight) return;
        const next = this._queue.shift();
        if (!next) return;
        const id = this._nextId++;
        if (this._nextId > 1000000) this._nextId = 1;
        const entry = {
            id,
            command: next.command,
            resolve: next.resolve,
            reject: next.reject,
            chunks: [],
            timer: null,
            idleTimer: null,
            sent: false
        };
        const timeoutMs = Number(next.timeoutMs) >= 200 ? Number(next.timeoutMs) : this.commandTimeoutMs;
        entry.timer = setTimeout(() => {
            if (this._inFlight === entry) {
                this._inFlight = null;
                if (entry.idleTimer) clearTimeout(entry.idleTimer);
                entry.reject(createBridgeError(ERROR_CODES.TIMEOUT, `RCON 命令超时 (${entry.command.slice(0, 64)})`));
                this._drainQueue();
            }
        }, timeoutMs);
        this._inFlight = entry;
        try {
            this.socket.write(encodePacket(id, PACKET_TYPE.COMMAND, next.command));
            entry.sent = true;
        } catch (err) {
            clearTimeout(entry.timer);
            this._inFlight = null;
            entry.reject(createBridgeError(ERROR_CODES.SERVER_NOT_READY, `RCON 写入失败: ${err.message}`));
            this._drainQueue();
        }
    }

    /**
     * 执行一条控制台命令，返回文本回包。
     * @param {string} command
     * @param {{ timeoutMs?: number }} [options]
     * @returns {Promise<string>}
     */
    execute(command, options = {}) {
        if (!command || typeof command !== 'string') {
            return Promise.reject(createBridgeError(ERROR_CODES.INVALID_ARGUMENT, 'RCON 命令必须是非空字符串'));
        }
        if (Buffer.byteLength(command, 'utf8') > MAX_COMMAND_BYTES) {
            return Promise.reject(createBridgeError(ERROR_CODES.INVALID_ARGUMENT, `RCON 单条命令超过 ${MAX_COMMAND_BYTES} 字节上限，已拒绝发送`));
        }
        return new Promise((resolve, reject) => {
            const item = { command, resolve, reject, timeoutMs: options.timeoutMs };
            this._queue.push(item);
            if (!this.connected) {
                this.connect().then(() => this._drainQueue()).catch((err) => {
                    // 连接失败时把自己从队列移除，避免后续连接成功后意外补发旧命令
                    const idx = this._queue.indexOf(item);
                    if (idx >= 0) this._queue.splice(idx, 1);
                    reject(err);
                });
            } else {
                this._drainQueue();
            }
        });
    }

    close() {
        this.closed = true;
        this._manualClose = true;
        this.authenticated = false;
        if (this._reconnectTimer) { clearTimeout(this._reconnectTimer); this._reconnectTimer = null; }
        const err = createBridgeError(ERROR_CODES.SERVER_NOT_READY, 'RCON 连接已主动关闭');
        if (this._pendingAuth) {
            const p = this._pendingAuth; this._pendingAuth = null;
            try { p.reject(err); } catch (_) {}
        }
        this._failAll(err);
        const sock = this.socket;
        this.socket = null;
        if (sock) {
            try { sock.destroy(); } catch (_) {}
        }
    }
}

function createRconClient(options) {
    return new RconClient(options);
}

module.exports = {
    RconClient,
    createRconClient,
    encodePacket,
    decodePackets,
    MAX_COMMAND_BYTES
};
