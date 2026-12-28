'use strict';

/**
 * MC → 卷轴的规范化事件模型。
 * 事件名固定、字段固定；死亡原因用 reasonCode 表达，不依赖本地化文本。
 */

const EVENT_NAMES = Object.freeze([
    'player.join',
    'player.quit',
    'player.chat',
    'player.death',
    'player.advancement',
    'player.bed_enter',
    'player.bed_leave',
    'server.start',
    'server.stop',
    'server.saved',
    'server.saving',
    'server.status',
    'server.activity',
    'server.management',
    'world.gamerules.updated',
    'world.upgrade',
    'world.time',
    'world.weather',
    'world.explosion'
]);

const EVENT_CAPABILITY = Object.freeze({
    'player.join': 'events.player.join',
    'player.quit': 'events.player.quit',
    'player.chat': 'events.player.chat',
    'player.death': 'events.player.death',
    'player.advancement': 'events.player.advancement',
    'player.bed_enter': 'events.player.bed_events',
    'player.bed_leave': 'events.player.bed_events',
    'server.start': 'events.server.start',
    'server.stop': 'events.server.stop',
    'server.saved': 'events.server.saved',
    'server.saving': 'events.server.saving',
    'server.status': 'events.server.status',
    'server.activity': 'events.server.activity',
    'server.management': 'events.server.management',
    'world.gamerules.updated': 'events.world.gamerules',
    'world.upgrade': 'events.world.upgrade',
    'world.time': 'events.world.time',
    'world.weather': 'events.world.weather',
    'world.explosion': 'events.world.explosion'
});

const DEATH_RULES = [
    { code: 'void', re: /void|虚空|掉出了这个世界|fell out of the world/i },
    { code: 'fall', re: /fell|从高处摔落|摔死|hit the ground|落地过猛|discovered the floor/i },
    { code: 'lava', re: /lava|熔岩|tried to swim in lava/i },
    { code: 'fire', re: /burned|went up in flames|烧死|烧焦|烤死|on fire/i },
    { code: 'drown', re: /drown|溺死|drowned/i },
    { code: 'explosion', re: /blew up|explosion|被炸|爆炸|tnt/i },
    { code: 'cactus', re: /cactus|仙人掌/i },
    { code: 'freeze', re: /freeze|froze|冻死|冻结/i },
    { code: 'starvation', re: /starved|饿死/i },
    { code: 'suffocation', re: /suffocated|窒息|在墙里/i },
    { code: 'magic', re: /magic|potions?|巫术|药水/i },
    { code: 'thorns', re: /thorns|荆棘/i },
    { code: 'falling_block', re: /falling block|falling anvil|砸死/i },
    { code: 'lightning', re: /lightning|雷击/i },
    { code: 'sonic_boom', re: /sonic boom|音波/i },
    { code: 'dragon', re: /dragon|末影龙/i }
];

const MOB_DEATH_RE = /zombie|zombified|skeleton|wither skeleton|creeper|spider|cave spider|enderman|witch|wither|blaze|ghast|slime|magma cube|phantom|pillager|vindicator|ravager|drowned|husk|stray|shulker|guardian|elder guardian|hoglin|piglin|piglin brute|wolf|fox|iron golem|polar bear|panda|bee|llama|warden|breeze|bogged|creaking|僵尸|尸壳|骷髅|流浪者|苦力怕|爬行者|蜘蛛|末影人|女巫|凋灵|烈焰人|恶魂|史莱姆|岩浆怪|幻翼|掠夺者|卫道士|劫掠兽|溺尸|潜影贝|守卫者|远古守卫者|疣猪兽|猪灵|狼|狐狸|铁傀儡|北极熊|熊猫|蜜蜂|羊驼|监守者|旋风人|沼骸/i;
const PLAYER_KILL_RE = /slain by|shot by|killed by|pummeled by|被[^，。]*?(?:击杀|杀死|射杀|杀掉)|被玩家/i;

function normalizeDeathReason(reasonText) {
    const text = String(reasonText || '');
    if (!text.trim()) return 'unknown';
    const isKillPhrase = /slain by|shot by|killed by|pummeled by|blown up by|被.*(?:击杀|杀死|射杀|炸死|杀掉)|was killed/i.test(text);
    if (isKillPhrase) {
        if (MOB_DEATH_RE.test(text)) return 'mob';
        if (PLAYER_KILL_RE.test(text)) return 'player';
    }
    for (const rule of DEATH_RULES) {
        if (rule.re.test(text)) {
            // “was blown up by Creeper”之类的击杀短语已在上方按 mob/player 判断过
            if (rule.code === 'explosion' && MOB_DEATH_RE.test(text) && / by |被/i.test(text)) continue;
            return rule.code;
        }
    }
    if (MOB_DEATH_RE.test(text)) return 'mob';
    if (PLAYER_KILL_RE.test(text)) return 'player';
    return 'unknown';
}

function normalizePlayerRef(name, uuid = null) {
    const cleanName = String(name || '').trim();
    return {
        id: uuid ? String(uuid).toLowerCase() : null,
        name: cleanName
    };
}

module.exports = {
    EVENT_NAMES,
    EVENT_CAPABILITY,
    normalizeDeathReason,
    normalizePlayerRef
};
