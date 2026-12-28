'use strict';

/**
 * 极简 RFC6455 WebSocket 客户端（纯 net/tls）。
 *
 * 为什么不用 Node 内置 WebSocket：官方 MSMP 对非浏览器客户端使用
 * Authorization: Bearer 鉴权（不受 management-server-allowed-origins 限制），
 * 需要自定义握手头；同时避免引入额外依赖。
 */

const net = require('net');
const tls = require('tls');
const crypto = require('crypto');
const EventEmitter = require('events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

class SimpleWebSocket extends EventEmitter {
    constructor(url, options = {}) {
        super();
        const parsed = new URL(url);
        this.url = parsed;
        this.host = parsed.hostname;
        this.port = Number(parsed.port) || (parsed.protocol === 'wss:' ? 443 : 80);
        this.secure = parsed.protocol === 'wss:';
        this.path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '/';
        this.headers = Object.assign({}, options.headers || {});
        this.connectTimeoutMs = options.connectTimeoutMs || 5000;
        this.socket = null;
        this.state = 'new';
        this._buffer = Buffer.alloc(0);
        this._fragments = [];
        this._fragmentsOpcode = 0;
        this._handshakeDone = false;
    }

    connect() {
        return new Promise((resolve, reject) => {
            let settled = false;
            const finish = (err) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                if (err) reject(err);
                else resolve(this);
            };
            const timer = setTimeout(() => {
                try { this.socket && this.socket.destroy(); } catch (_) {}
                finish(new Error('WebSocket 连接超时'));
            }, this.connectTimeoutMs);

            const key = crypto.randomBytes(16).toString('base64');
            this._expectedAccept = crypto.createHash('sha1').update(key + GUID).digest('base64');
            const socketOptions = { host: this.host, port: this.port };
            const socket = this.secure
                ? tls.connect(Object.assign(socketOptions, { servername: this.host }))
                : net.createConnection(socketOptions);
            this.socket = socket;
            socket.setNoDelay(true);

            const onConnected = () => {
                const lines = [
                    `GET ${this.path} HTTP/1.1`,
                    `Host: ${this.host}:${this.port}`,
                    'Upgrade: websocket',
                    'Connection: Upgrade',
                    `Sec-WebSocket-Key: ${key}`,
                    'Sec-WebSocket-Version: 13'
                ];
                for (const [k, v] of Object.entries(this.headers)) {
                    lines.push(`${k}: ${v}`);
                }
                socket.write(lines.join('\r\n') + '\r\n\r\n');
            };

            if (this.secure) socket.once('secureConnect', onConnected);
            else socket.once('connect', onConnected);

            socket.on('error', (err) => {
                if (!this._handshakeDone && !settled) finish(err);
                if (this.listenerCount('error') > 0) this.emit('error', err);
            });
            socket.on('close', () => {
                this.state = 'closed';
                if (!this._handshakeDone && !settled) finish(new Error('WebSocket 连接已关闭'));
                this.emit('close', this._closeCode || 1006, this._closeReason || '');
            });
            socket.on('data', (chunk) => {
                this._buffer = Buffer.concat([this._buffer, chunk]);
                if (!this._handshakeDone) {
                    const idx = this._buffer.indexOf('\r\n\r\n');
                    if (idx === -1) return;
                    const head = this._buffer.slice(0, idx).toString('utf8');
                    this._buffer = this._buffer.slice(idx + 4);
                    const firstLine = head.split('\r\n')[0] || '';
                    const statusMatch = firstLine.match(/^HTTP\/1\.1\s+(\d{3})/);
                    const status = statusMatch ? parseInt(statusMatch[1], 10) : 0;
                    if (status !== 101) {
                        const err = new Error(`WebSocket 握手失败: ${firstLine || 'unknown status'}`);
                        err.statusCode = status;
                        try { socket.destroy(); } catch (_) {}
                        if (!settled) finish(err);
                        return;
                    }
                    const acceptMatch = head.match(/^Sec-WebSocket-Accept:\s*(\S+)/im);
                    if (acceptMatch && acceptMatch[1].trim() !== this._expectedAccept) {
                        const err = new Error('WebSocket Sec-WebSocket-Accept 校验失败');
                        try { socket.destroy(); } catch (_) {}
                        if (!settled) finish(err);
                        return;
                    }
                    this._handshakeDone = true;
                    this.state = 'open';
                    finish();
                    this.emit('open');
                }
                this._parseFrames();
            });
        });
    }

    _parseFrames() {
        while (this._buffer.length >= 2) {
            const b0 = this._buffer[0];
            const b1 = this._buffer[1];
            const fin = (b0 & 0x80) !== 0;
            const opcode = b0 & 0x0f;
            const masked = (b1 & 0x80) !== 0;
            let len = b1 & 0x7f;
            let offset = 2;
            if (len === 126) {
                if (this._buffer.length < offset + 2) return;
                len = this._buffer.readUInt16BE(offset);
                offset += 2;
            } else if (len === 127) {
                if (this._buffer.length < offset + 8) return;
                const big = this._buffer.readBigUInt64BE(offset);
                if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
                    this.close(1009);
                    return;
                }
                len = Number(big);
                offset += 8;
            }
            let maskKey = null;
            if (masked) {
                if (this._buffer.length < offset + 4) return;
                maskKey = this._buffer.slice(offset, offset + 4);
                offset += 4;
            }
            if (this._buffer.length < offset + len) return;
            let payload = this._buffer.slice(offset, offset + len);
            if (maskKey) {
                const out = Buffer.allocUnsafe(payload.length);
                for (let i = 0; i < payload.length; i++) out[i] = payload[i] ^ maskKey[i % 4];
                payload = out;
            }
            this._buffer = this._buffer.slice(offset + len);
            this._handleFrame(fin, opcode, payload);
        }
    }

    _handleFrame(fin, opcode, payload) {
        if (opcode === 0x8) {
            // close
            let code = 1005;
            let reason = '';
            if (payload.length >= 2) {
                code = payload.readUInt16BE(0);
                reason = payload.slice(2).toString('utf8');
            }
            this._closeCode = code;
            this._closeReason = reason;
            try { this._sendFrame(0x8, payload.slice(0, 2)); } catch (_) {}
            try { this.socket.destroy(); } catch (_) {}
            return;
        }
        if (opcode === 0x9) {
            // ping -> pong
            try { this._sendFrame(0xA, payload); } catch (_) {}
            return;
        }
        if (opcode === 0xA) return;
        if (opcode === 0x1 || opcode === 0x2) {
            this._fragments = [payload];
            this._fragmentsOpcode = opcode;
            if (fin) {
                const full = Buffer.concat(this._fragments);
                this._fragments = [];
                if (opcode === 0x1) this.emit('message', full.toString('utf8'));
                else this.emit('binary', full);
            }
            return;
        }
        if (opcode === 0x0) {
            if (!this._fragments.length) return;
            this._fragments.push(payload);
            if (fin) {
                const full = Buffer.concat(this._fragments);
                const op = this._fragmentsOpcode;
                this._fragments = [];
                if (op === 0x1) this.emit('message', full.toString('utf8'));
                else this.emit('binary', full);
            }
        }
    }

    _sendFrame(opcode, payload) {
        if (!this.socket || this.socket.destroyed) throw new Error('WebSocket 未连接');
        const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
        const mask = crypto.randomBytes(4);
        const len = data.length;
        let header;
        if (len < 126) {
            header = Buffer.allocUnsafe(2);
            header[1] = 0x80 | len;
        } else if (len < 65536) {
            header = Buffer.allocUnsafe(4);
            header[1] = 0x80 | 126;
            header.writeUInt16BE(len, 2);
        } else {
            header = Buffer.allocUnsafe(10);
            header[1] = 0x80 | 127;
            header.writeBigUInt64BE(BigInt(len), 2);
        }
        header[0] = 0x80 | (opcode & 0x0f);
        const masked = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i++) masked[i] = data[i] ^ mask[i % 4];
        this.socket.write(Buffer.concat([header, mask, masked]));
    }

    send(text) {
        this._sendFrame(0x1, text);
    }

    close(code = 1000, reason = '') {
        if (this.state === 'closed' || !this.socket) return;
        const payload = Buffer.alloc(2 + Buffer.byteLength(reason));
        payload.writeUInt16BE(code, 0);
        payload.write(reason, 2, 'utf8');
        try { this._sendFrame(0x8, payload); } catch (_) {}
        setTimeout(() => { try { this.socket && this.socket.destroy(); } catch (_) {} }, 100);
        this.state = 'closing';
    }
}

module.exports = { SimpleWebSocket };
