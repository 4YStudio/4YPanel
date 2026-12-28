#!/usr/bin/env node
/**
 * 卷轴脚手架：node scripts/create-scroll.js <id> [中文名] [输出目录]
 */
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const id = String(args[0] || '').trim();
const nameZh = String(args[1] || id || '新卷轴').trim();
const outRoot = path.resolve(args[2] || process.cwd());
if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
    console.error('用法: node scripts/create-scroll.js <卷轴id> [中文名] [输出目录]');
    console.error('卷轴 id 只能包含字母、数字、下划线和短横线。');
    process.exit(1);
}
const dir = path.join(outRoot, id);
if (fs.existsSync(dir)) {
    console.error('目录已存在: ' + dir);
    process.exit(1);
}
fs.mkdirSync(dir, { recursive: true });
const manifest = {
    id,
    apiVersion: '1',
    requires: [],
    optional: [],
    name: { zh: nameZh, en: nameZh },
    version: '1.0.0',
    author: '4YStudio',
    description: { zh: '卷轴描述', en: 'Scroll description' },
    icon: 'fa-scroll',
    color: '#8b5cf6',
    category: 'utility',
    main: 'index.js',
    defaultEnabled: true,
    permissions: ['command', 'events', 'storage', 'schedule'],
    configSchema: {
        greetText: { type: 'text', title: '欢迎文字', default: '欢迎来到服务器！' },
        enableJoinMessage: { type: 'boolean', title: '进服时发送欢迎消息', default: true }
    }
};
fs.writeFileSync(path.join(dir, 'scroll.json'), JSON.stringify(manifest, null, 4), 'utf8');
fs.writeFileSync(path.join(dir, 'index.js'), `/**
 * 卷轴：${nameZh}
 * 契约：Bridge API v1（只使用统一语义 API；禁止 sendCommand/onLog 等旧式直通接口）
 */
module.exports = async function(scroll) {
    // 每个卷轴的独立数据目录（更新卷轴不会丢失）
    const dataDir = scroll.dataDir;
    const dataFile = scroll.dataPath('custom.json');

    // 能力自检：缺失的能力由卷轴开发者自行降级（manifest.requires 中声明的必须能力会由引擎提前拦截）
    if (!scroll.capabilities.has('messages.send')) {
        scroll.logger.warn('当前环境不支持消息发送能力，已跳过进服欢迎');
    } else {
        scroll.events.on('player.join', ({ player }) => {
            if (scroll.config.enableJoinMessage === false) return;
            scroll.messages.send(player.name, { text: scroll.config.greetText || '欢迎来到服务器！', color: 'green' });
        });
    }

    scroll.commands.register({
        command: '!hello',
        aliases: [],
        usage: '!hello [玩家]',
        description: '示例命令：向玩家打招呼',
        cooldown: 2,
        handler: ({ player, args, reply }) => {
            const target = args[0] || player;
            reply('§e你好，' + target + '！');
            scroll.playerData.add(player, 'hello_count', 1);
        }
    });

    scroll.logger.info('卷轴已就绪，数据目录: ' + dataDir + ' / ' + dataFile);
    return {
        destroy: async () => {
            scroll.logger.info('卷轴已注销');
        }
    };
};
`, 'utf8');
console.log('已创建卷轴目录: ' + dir);
console.log('下一步: 编辑 index.js / scroll.json，然后压缩目录根部的 scroll.json 与 index.js 为 ' + id + '.zip');
