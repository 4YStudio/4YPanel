/**
 * Lightweight file-backed express-session store.
 * Keeps login sessions across panel restarts/updates (the default MemoryStore loses
 * every session on restart, leaving open browser tabs with stale cookies).
 */
const fs = require('fs');
const path = require('path');
const session = require('express-session');

class FileSessionStore extends session.Store {
    constructor(options = {}) {
        super();
        this.dir = options.dir;
        this.ttlMs = Math.max(60 * 1000, Number(options.ttlMs) || 7 * 24 * 60 * 60 * 1000);
        fs.mkdirSync(this.dir, { recursive: true });
        this._cleanup();
        this._timer = setInterval(() => this._cleanup(), 60 * 60 * 1000);
        if (this._timer.unref) this._timer.unref();
    }

    _file(sid) {
        if (!sid || typeof sid !== 'string') return null;
        return path.join(this.dir, encodeURIComponent(sid) + '.json');
    }

    _expiry(sess) {
        const raw = sess && sess.cookie && sess.cookie.expires;
        if (raw) {
            const t = new Date(raw).getTime();
            if (Number.isFinite(t)) return t;
        }
        const maxAge = sess && sess.cookie && Number(sess.cookie.originalMaxAge);
        if (Number.isFinite(maxAge) && maxAge > 0) return Date.now() + maxAge;
        return Date.now() + this.ttlMs;
    }

    _cleanup() {
        try {
            const now = Date.now();
            for (const name of fs.readdirSync(this.dir)) {
                if (!name.endsWith('.json')) continue;
                const file = path.join(this.dir, name);
                try {
                    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
                    if (!data || !data.__expires || data.__expires <= now) {
                        fs.unlinkSync(file);
                    }
                } catch (_) {
                    try { fs.unlinkSync(file); } catch (_) { }
                }
            }
        } catch (_) { }
    }

    get(sid, callback) {
        const file = this._file(sid);
        if (!file) return callback && callback(null, null);
        try {
            const data = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (!data || !data.__expires || data.__expires <= Date.now()) {
                try { fs.unlinkSync(file); } catch (_) { }
                return callback && callback(null, null);
            }
            delete data.__expires;
            callback && callback(null, data);
        } catch (err) {
            if (err && err.code === 'ENOENT') return callback && callback(null, null);
            // Covers malformed/partially written files: treat as missing.
            if (err instanceof SyntaxError) return callback && callback(null, null);
            callback && callback(err);
        }
    }

    set(sid, sess, callback) {
        const file = this._file(sid);
        if (!file) return callback && callback(new Error('Invalid session id'));
        try {
            const data = { ...sess, __expires: this._expiry(sess) };
            const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
            fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
            fs.renameSync(tmp, file);
            callback && callback(null);
        } catch (err) {
            callback && callback(err);
        }
    }

    touch(sid, sess, callback) {
        this.set(sid, sess, callback);
    }

    destroy(sid, callback) {
        const file = this._file(sid);
        if (!file) return callback && callback(null);
        try {
            fs.unlinkSync(file);
            callback && callback(null);
        } catch (err) {
            if (err && err.code === 'ENOENT') return callback && callback(null);
            callback && callback(err);
        }
    }

    length(callback) {
        try {
            const now = Date.now();
            let count = 0;
            for (const name of fs.readdirSync(this.dir)) {
                if (!name.endsWith('.json')) continue;
                try {
                    const data = JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8'));
                    if (data && data.__expires > now) count++;
                } catch (_) { }
            }
            callback && callback(null, count);
        } catch (err) {
            callback && callback(err);
        }
    }

    clear(callback) {
        try {
            for (const name of fs.readdirSync(this.dir)) {
                if (name.endsWith('.json')) {
                    try { fs.unlinkSync(path.join(this.dir, name)); } catch (_) { }
                }
            }
            callback && callback(null);
        } catch (err) {
            callback && callback(err);
        }
    }

    close(callback) {
        if (this._timer) clearInterval(this._timer);
        this._timer = null;
        callback && callback();
    }
}

module.exports = { FileSessionStore };
