'use strict';

/**
 * 卷轴兼容层（Scroll Bridge）入口。
 *
 * M1 范围：错误模型、能力目录、manifest v2 校验与旧接口扫描。
 * 后续里程碑将在此接入 adapters（MSMP / RCON / 数据包采样器 / 内部 Legacy）与语义 API context。
 */

const errors = require('./errors');
const capabilities = require('./capabilities');
const manifest = require('./manifest');

module.exports = {
    ...errors,
    ...capabilities,
    ...manifest
};
