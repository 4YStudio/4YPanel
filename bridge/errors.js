'use strict';

/**
 * 卷轴兼容层统一错误模型。
 * 所有面向卷轴的失败都应以 BridgeError 形式抛出/返回，不再使用 undefined / 真假值混淆。
 */

const BRIDGE_API_VERSION = '1';

const ERROR_CODES = Object.freeze({
    CAPABILITY_UNAVAILABLE: 'CAPABILITY_UNAVAILABLE',
    UNSUPPORTED_VERSION: 'UNSUPPORTED_VERSION',
    SERVER_NOT_READY: 'SERVER_NOT_READY',
    TIMEOUT: 'TIMEOUT',
    RATE_LIMITED: 'RATE_LIMITED',
    INVALID_ARGUMENT: 'INVALID_ARGUMENT',
    INTERNAL: 'INTERNAL',
    // 清单/加载校验类
    LEGACY_SCROLL_UNSUPPORTED: 'LEGACY_SCROLL_UNSUPPORTED',
    UNSUPPORTED_API_VERSION: 'UNSUPPORTED_API_VERSION',
    INVALID_MANIFEST: 'INVALID_MANIFEST',
    UNKNOWN_CAPABILITY: 'UNKNOWN_CAPABILITY',
    FORBIDDEN_API: 'FORBIDDEN_API'
});

class BridgeError extends Error {
    constructor(code, message, details = {}) {
        const finalCode = Object.prototype.hasOwnProperty.call(ERROR_CODES, code) ? code : ERROR_CODES.INTERNAL;
        super(message || finalCode);
        this.name = 'BridgeError';
        this.code = finalCode;
        if (details && typeof details === 'object') {
            if (details.capability) this.capability = details.capability;
            if (details.details) this.details = details.details;
            for (const key of Object.keys(details)) {
                if (!['capability', 'details', 'code', 'message'].includes(key)) this[key] = details[key];
            }
        }
    }

    toJSON() {
        const error = { code: this.code, message: this.message };
        if (this.capability) error.capability = this.capability;
        if (this.details !== undefined) error.details = this.details;
        return { ok: false, error };
    }
}

function createBridgeError(code, message, details) {
    return new BridgeError(code, message, details);
}

function isBridgeError(err) {
    return !!(err && err.name === 'BridgeError' && typeof err.code === 'string');
}

module.exports = {
    BRIDGE_API_VERSION,
    ERROR_CODES,
    BridgeError,
    createBridgeError,
    isBridgeError
};
