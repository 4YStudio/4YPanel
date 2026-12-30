/**
 * 世界 Boss 模块（整合进玩家成长中心，由面板管理员控制）
 *
 * - 管理员通过面板 API 开启/终止，不再向玩家暴露聊天命令
 * - 原版生物强化模板（属性 / 装备 / 药水效果 / 长时间发光 / 禁止原版掉落）
 * - 在指定玩家附近 10~24 格寻找安全地表生成，显示坐标与生成玩家
 * - 按 Boss 实际掉血归因统计伤害（非全局 damage_dealt 直接排名），按伤害排名发奖
 * - 参与门槛、同分并列、离线/失败待发奖队列（幂等发奖记录）
 * - 超时/无人在线自动结束，清理 Boss / BossBar / 只释放本模块强制加载的区块
 */
module.exports = (ctx) => {
    const { scroll, cfg, num, reply, dateKey, awardCurrency, CURRENCY_LABEL,
        serverRunning, refreshOnline, refreshOnlineAsync, isPlayerOnline, lastPosition, lastDimension,
        fmtDurationShort } = ctx;

    const BOSS_TAG = 'pg_worldboss';
    const BOSS_PART_TAG = 'pg_worldboss_part';
    const MINION_TAG = 'pg_worldboss_minion';
    const BOSS_BAR_ID = 'pg_worldboss';
    const BOSS_OBJECTIVE = 'pg_wbdmg';
    const DAMAGE_CRITERION = 'minecraft.custom:minecraft.damage_dealt';

    const log = (level, msg) => {
        try { scroll.logger[level](msg); } catch (_) {}
    };

    // ==================== 配置 ====================
    const WORLDBOSS_ENABLED = cfg.worldBossEnabled !== false;

    const txt = (v, fallback, max = 120) => {
        const s = String(v === undefined || v === null || v === '' ? fallback : v).trim();
        return s.slice(0, max);
    };

    const WORLDBOSS_TYPE = (() => {
        const raw = txt(cfg.worldBossType, 'minecraft:wither_skeleton', 80);
        return /^[a-z0-9_.:-]+$/i.test(raw) ? raw : 'minecraft:wither_skeleton';
    })();

    const WORLDBOSS_NAME = txt(cfg.worldBossName, '世界BOSS·深渊领主', 60) || '世界BOSS·深渊领主';

    const WORLDBOSS_MAX_HEALTH = num(cfg.worldBossMaxHealth, 380, 20, 100000);

    const WORLDBOSS_ATTACK = num(cfg.worldBossAttackDamage, 10, 0, 1000);

    const WORLDBOSS_ARMOR = num(cfg.worldBossArmor, 5, 0, 100);

    const WORLDBOSS_MOVEMENT_SPEED = (() => {
        const n = Number(cfg.worldBossMovementSpeed);
        if (!Number.isFinite(n)) return 0.28;
        return Math.max(0.05, Math.min(1, n));
    })();

    const WORLDBOSS_GLOWING = cfg.worldBossGlowing !== false;

    const normDimension = (d) => {
        const raw = String(d || 'overworld').trim().toLowerCase();
        if (!raw || raw === 'overworld' || raw === 'minecraft:overworld') return 'minecraft:overworld';
        if (raw === 'the_nether' || raw === 'nether' || raw === 'minecraft:the_nether') return 'minecraft:the_nether';
        if (raw === 'the_end' || raw === 'end' || raw === 'minecraft:the_end') return 'minecraft:the_end';
        return raw.includes(':') ? raw : `minecraft:${raw}`;
    };

    const dimensionLabel = (d) => {
        const dim = normDimension(d);
        if (dim === 'minecraft:overworld') return '主世界';
        if (dim === 'minecraft:the_nether') return '下界';
        if (dim === 'minecraft:the_end') return '末地';
        return dim;
    };

    const WORLDBOSS_MIN_SPAWN_DISTANCE = num(cfg.worldBossMinSpawnDistance, 10, 2, 64);

    const WORLDBOSS_MAX_SPAWN_DISTANCE = Math.max(
        num(cfg.worldBossMaxSpawnDistance, 24, 3, 128),
        WORLDBOSS_MIN_SPAWN_DISTANCE + 2
    );

    const WORLDBOSS_FOLLOW_RANGE = num(cfg.worldBossFollowRange, 128, 16, 512);

    const WORLDBOSS_MINION_FOLLOW_RANGE = num(cfg.worldBossMinionFollowRange, 96, 16, 512);

    const WORLDBOSS_MAX_MINIONS = num(cfg.worldBossMaxMinions, 4, 1, 12);

    const WORLDBOSS_MAX_VERTICAL = num(cfg.worldBossMaxVerticalDistance, 32, 8, 128);

    const WORLDBOSS_MIN_PLAYERS = num(cfg.worldBossMinPlayers, 1, 1, 20);

    const WORLDBOSS_TIMEOUT_SECONDS = num(cfg.worldBossTimeoutSeconds, 600, 30, 7200);

    const WORLDBOSS_TIMEOUT_MS = WORLDBOSS_TIMEOUT_SECONDS * 1000;

    const WORLDBOSS_GLOWING_SECONDS = Math.min(86400, Math.max(3600, WORLDBOSS_TIMEOUT_SECONDS + 1800));

    const WORLDBOSS_DAILY_LIMIT = num(cfg.worldBossDailyLimit, 1, 1, 20);

    const WORLDBOSS_COOLDOWN_MS = num(cfg.worldBossCooldownMinutes, 30, 0, 1440) * 60000;

    const WORLDBOSS_SCHEDULE_ENABLED = cfg.worldBossScheduleEnabled !== false;

    const WORLDBOSS_SCHEDULE_WINDOW_MINUTES = num(cfg.worldBossScheduleWindowMinutes, 10, 1, 60);

    const parseScheduleTimes = (raw) => {
        const out = new Set();
        for (const part of String(raw || '20:00').split(/[,，\s]+/)) {
            const m = part.trim().match(/^(\d{1,2}):(\d{2})$/);
            if (!m) continue;
            const hh = Number(m[1]), mm = Number(m[2]);
            if (hh < 0 || hh > 23 || mm < 0 || mm > 59) continue;
            out.add(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);
        }
        if (!out.size) out.add('20:00');
        return out;
    };
    const WORLDBOSS_SCHEDULE_TIMES = parseScheduleTimes(cfg.worldBossScheduleTimes || '20:00');

    const WORLDBOSS_BOSSBAR = cfg.worldBossBossBar !== false;

    const WORLDBOSS_BROADCAST = cfg.worldBossBroadcast !== false;

    const BAR_COLORS = ['pink', 'blue', 'red', 'green', 'yellow', 'purple', 'white'];
    const WORLDBOSS_BAR_COLOR = BAR_COLORS.includes(String(cfg.worldBossBarColor || '').trim().toLowerCase())
        ? String(cfg.worldBossBarColor).trim().toLowerCase() : 'red';

    const splitTopLevel = (raw, sepRegex) => {
        const parts = [];
        let buf = '';
        let depth = 0;
        let inQuote = false;
        const str = String(raw || '');
        for (let i = 0; i < str.length; i++) {
            const ch = str[i];
            if (ch === '"') inQuote = !inQuote;
            if (!inQuote) {
                if (ch === '[' || ch === '{') depth++;
                else if (ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
            }
            if (depth === 0 && !inQuote && sepRegex.test(ch)) {
                if (buf.trim()) parts.push(buf.trim());
                buf = '';
                continue;
            }
            buf += ch;
        }
        if (buf.trim()) parts.push(buf.trim());
        return parts;
    };

    const parseEquipment = (raw) => {
        const aliases = {
            mainhand: 'weapon.mainhand', weapon: 'weapon.mainhand', 'weapon.mainhand': 'weapon.mainhand',
            offhand: 'weapon.offhand', 'weapon.offhand': 'weapon.offhand',
            head: 'armor.head', helmet: 'armor.head', 'armor.head': 'armor.head',
            chest: 'armor.chest', chestplate: 'armor.chest', 'armor.chest': 'armor.chest',
            legs: 'armor.legs', leggings: 'armor.legs', 'armor.legs': 'armor.legs',
            feet: 'armor.feet', boots: 'armor.feet', 'armor.feet': 'armor.feet'
        };
        const out = [];
        for (const part of splitTopLevel(raw, /[,，;；]/)) {
            const item = part.trim();
            if (!item) continue;
            const idx = item.indexOf(':');
            if (idx <= 0) continue;
            const slotRaw = item.slice(0, idx).trim().toLowerCase();
            const itemRaw = item.slice(idx + 1).trim();
            const slot = aliases[slotRaw];
            if (!slot || !/^[a-z0-9_.:-]+(?:\[[^\]\r\n]+\])?$/i.test(itemRaw)) continue;
            out.push({ slot, item: itemRaw });
        }
        return out;
    };

    const ENCHANT_KEY_RE = /^[a-z0-9_]+$/i;
    const enchanted = (item, enchants) => {
        const keys = Object.keys(enchants || {});
        if (!keys.length) return item;
        const parts = keys
            .filter(k => ENCHANT_KEY_RE.test(k))
            .map(k => `${k}:${Math.max(1, Math.min(255, Math.round(Number(enchants[k]) || 1)))}`);
        if (!parts.length) return item;
        return `${item}[enchantments={${parts.join(',')}}]`;
    };
    const gear = (slot, item, enchants) => ({ slot, item: enchanted(item, enchants) });
    const SUN_HAT_ITEM = 'minecraft:iron_helmet[unbreakable={}]';
    const SUN_UNDEAD_TYPES = new Set([
        'minecraft:zombie', 'minecraft:zombie_villager', 'minecraft:husk', 'minecraft:drowned',
        'minecraft:skeleton', 'minecraft:stray', 'minecraft:wither_skeleton', 'minecraft:bogged',
        'minecraft:zombified_piglin', 'minecraft:zoglin', 'minecraft:zombie_horse', 'minecraft:skeleton_horse'
    ]);
    const isSunUndeadType = (type) => {
        const t = String(type || '').trim().toLowerCase();
        if (SUN_UNDEAD_TYPES.has(t)) return true;
        return /(?:zombie|skeleton|husk|drowned|stray|bogged|zoglin)/.test(t);
    };
    const withUnbreakable = (item) => {
        const raw = String(item || '').trim();
        if (!raw || /unbreakable\s*=/.test(raw)) return raw;
        if (raw.endsWith(']')) return `${raw.slice(0, -1)},unbreakable={}]`;
        return `${raw}[unbreakable={}]`;
    };
    // 原版亡灵会在阳光下点燃并触发躲避阳光 AI；给每个亡灵类 Boss/仆从发一顶不可破坏头盔即可从机制上避免
    const ensureSunHelmet = (equipment, type) => {
        const list = Array.isArray(equipment) ? equipment.map(e => (e && typeof e === 'object' ? { ...e } : e)).filter(Boolean) : [];
        if (!isSunUndeadType(type)) return list;
        const idx = list.findIndex(e => e && e.slot === 'armor.head');
        if (idx >= 0) list[idx].item = withUnbreakable(list[idx].item);
        else list.unshift({ slot: 'armor.head', item: SUN_HAT_ITEM });
        return list;
    };
    const WORLDBOSS_EQUIPMENT = parseEquipment(cfg.worldBossEquipment || 'mainhand:minecraft:netherite_sword[enchantments={sharpness:4}],head:minecraft:diamond_helmet[enchantments={protection:3}],chest:minecraft:diamond_chestplate[enchantments={protection:3}],legs:minecraft:diamond_leggings[enchantments={protection:3}],feet:minecraft:diamond_boots[enchantments={protection:3}]');

    const parseEffects = (raw) => {
        const out = [];
        for (const part of String(raw || '').split(/[,，;；]+/)) {
            const seg = part.trim();
            if (!seg) continue;
            const fields = seg.split(':').map(x => x.trim()).filter(Boolean);
            if (fields.length < 1) continue;
            const id = fields[0].toLowerCase().includes(':') ? fields[0] : `minecraft:${fields[0]}`;
            if (!/^[a-z0-9_.:-]+$/i.test(id)) continue;
            const amplifier = fields.length > 1 ? Math.max(0, Math.min(10, Math.floor(Number(fields[1]) || 0))) : 0;
            const seconds = fields.length > 2 ? Math.max(1, Math.min(86400, Math.floor(Number(fields[2]) || 600))) : 600;
            out.push({ id, amplifier, seconds, hideParticles: true });
        }
        return out;
    };
    const WORLDBOSS_EFFECTS = parseEffects(cfg.worldBossEffects || '');

    const finalizeEffects = (list) => {
        const map = new Map();
        for (const eff of Array.isArray(list) ? list : []) if (eff && eff.id) map.set(eff.id, eff);
        // 所有 Boss 统一长时间抗火：避免亡灵在白天/火焰/岩浆中燃烧掉血，也能防火焰附魔逃课
        const fireId = 'minecraft:fire_resistance';
        const curFire = map.get(fireId);
        map.set(fireId, {
            id: fireId,
            amplifier: 0,
            seconds: Math.max(WORLDBOSS_GLOWING_SECONDS, curFire ? curFire.seconds : 0),
            hideParticles: true
        });
        if (WORLDBOSS_GLOWING) {
            const id = 'minecraft:glowing';
            const cur = map.get(id);
            map.set(id, {
                id,
                amplifier: 0,
                seconds: Math.max(WORLDBOSS_GLOWING_SECONDS, cur ? cur.seconds : 0),
                hideParticles: true
            });
        }
        return Array.from(map.values());
    };

    const effectList = (items) => items.map(([id, amplifier, seconds]) => ({
        id: id.includes(':') ? id : `minecraft:${id}`,
        amplifier: Number(amplifier) || 0,
        seconds: Math.max(60, Number(seconds) || 3600),
        hideParticles: true
    }));

    const buildPresets = () => {
        const fireGlow = () => finalizeEffects([]);
        return [
            {
                id: 'abyss_lord', name: WORLDBOSS_NAME, type: WORLDBOSS_TYPE,
                maxHealth: WORLDBOSS_MAX_HEALTH, attackDamage: WORLDBOSS_ATTACK, armor: WORLDBOSS_ARMOR,
                movementSpeed: WORLDBOSS_MOVEMENT_SPEED, equipment: WORLDBOSS_EQUIPMENT,
                effects: finalizeEffects(WORLDBOSS_EFFECTS), desc: '默认深渊领主模板（沿用旧配置项）',
                difficulty: '普通', recommendedPlayers: '2~4 人', estimatedMinutes: '2~4 分钟'
            },
            {
                id: 'frost_queen', name: '霜冻女王·流浪者', type: 'minecraft:stray',
                maxHealth: 300, attackDamage: 8, armor: 2, movementSpeed: 0.28,
                equipment: [gear('weapon.mainhand', 'minecraft:bow', { power: 3, infinity: 1 }), gear('armor.head', 'minecraft:diamond_helmet', { protection: 2 })],
                effects: finalizeEffects([]),
                desc: '远程寒冰箭减速，血量较低', difficulty: '普通', recommendedPlayers: '1~3 人', estimatedMinutes: '2~3 分钟'
            },
            {
                id: 'plague_priest', name: '瘟疫祭司·沼泽妖', type: 'minecraft:bogged',
                maxHealth: 280, attackDamage: 7, armor: 2, movementSpeed: 0.26,
                equipment: [gear('weapon.mainhand', 'minecraft:bow', { power: 3, unbreaking: 2, infinity: 1 }), gear('armor.head', 'minecraft:iron_helmet', { protection: 2 })],
                effects: finalizeEffects([]),
                desc: '远程毒箭，脆皮远程', difficulty: '普通', recommendedPlayers: '1~3 人', estimatedMinutes: '2~3 分钟'
            },
            {
                id: 'bandit_king', name: '灾厄匪王', type: 'minecraft:vindicator',
                maxHealth: 360, attackDamage: 11, armor: 4, movementSpeed: 0.30,
                equipment: [gear('weapon.mainhand', 'minecraft:diamond_axe', { sharpness: 4 }), gear('armor.head', 'minecraft:iron_helmet', { protection: 2 }), gear('armor.chest', 'minecraft:iron_chestplate', { protection: 3 })],
                effects: finalizeEffects([]),
                desc: '高机动近战斧王', difficulty: '困难', recommendedPlayers: '2~4 人', estimatedMinutes: '2~4 分钟'
            },
            {
                id: 'nether_warlord', name: '下界狂战·猪灵统领', type: 'minecraft:piglin_brute',
                maxHealth: 420, attackDamage: 12, armor: 6, movementSpeed: 0.29,
                equipment: [gear('weapon.mainhand', 'minecraft:netherite_axe', { sharpness: 4 }), gear('armor.head', 'minecraft:iron_helmet', { protection: 3 })],
                effects: finalizeEffects([]), noZombification: true,
                desc: '重甲高攻近战（已免疫主世界僵尸化）', difficulty: '困难', recommendedPlayers: '2~4 人', estimatedMinutes: '3~5 分钟'
            },
            {
                id: 'drowned_general', name: '深海统领', type: 'minecraft:drowned',
                maxHealth: 340, attackDamage: 9, armor: 4, movementSpeed: 0.27,
                equipment: [gear('weapon.mainhand', 'minecraft:trident', { sharpness: 4 }), gear('armor.head', 'minecraft:iron_helmet', { protection: 2 }), gear('armor.chest', 'minecraft:iron_chestplate', { protection: 3 })],
                effects: finalizeEffects([]),
                desc: '三叉戟近战与投掷', difficulty: '普通', recommendedPlayers: '2~3 人', estimatedMinutes: '2~4 分钟'
            },
            {
                id: 'lava_tyrant', name: '熔岩暴君', type: 'minecraft:zoglin',
                maxHealth: 480, attackDamage: 13, armor: 6, movementSpeed: 0.25,
                equipment: [],
                effects: finalizeEffects([]),
                desc: '高血量重击巨兽，无装备', difficulty: '极难', recommendedPlayers: '3~5 人', estimatedMinutes: '3~6 分钟'
            },
            {
                id: 'husk_pharaoh', name: '荒漠法老', type: 'minecraft:husk',
                maxHealth: 260, attackDamage: 7, armor: 3, movementSpeed: 0.25,
                equipment: [gear('weapon.mainhand', 'minecraft:iron_sword', { sharpness: 3 }), gear('armor.head', 'minecraft:golden_helmet', { protection: 2 }), gear('armor.chest', 'minecraft:golden_chestplate', { protection: 2 })],
                effects: finalizeEffects([]),
                desc: '入门级沙漠亡灵，低威胁', difficulty: '简单', recommendedPlayers: '1~2 人', estimatedMinutes: '2~3 分钟'
            },
            {
                id: 'spider_queen', name: '蜘蛛女王', type: 'minecraft:spider',
                maxHealth: 220, attackDamage: 6, armor: 2, movementSpeed: 0.34,
                equipment: [],
                effects: finalizeEffects([]),
                desc: '高速但血量很低', difficulty: '简单', recommendedPlayers: '1~2 人', estimatedMinutes: '1~2 分钟'
            },
            {
                id: 'skeleton_king', name: '骷髅王', type: 'minecraft:skeleton',
                maxHealth: 250, attackDamage: 7, armor: 2, movementSpeed: 0.29,
                equipment: [gear('weapon.mainhand', 'minecraft:bow', { power: 3, infinity: 1 }), gear('armor.head', 'minecraft:iron_helmet', { protection: 2 })],
                effects: finalizeEffects([]),
                desc: '远程弓箭手，入门级', difficulty: '简单', recommendedPlayers: '1~2 人', estimatedMinutes: '2~3 分钟'
            },
            {
                id: 'zombie_lancer', name: '僵尸骑士·长枪统领', type: 'minecraft:zombie',
                maxHealth: 340, attackDamage: 10, armor: 4, movementSpeed: 0.27,
                equipment: [
                    gear('weapon.mainhand', 'minecraft:trident', { sharpness: 4 }),
                    gear('armor.head', 'minecraft:iron_helmet', { protection: 3 }),
                    gear('armor.chest', 'minecraft:iron_chestplate', { protection: 3 }),
                    gear('armor.legs', 'minecraft:iron_leggings', { protection: 2 }),
                    gear('armor.feet', 'minecraft:iron_boots', { protection: 3 })
                ],
                effects: finalizeEffects([]),
                mount: {
                    type: 'minecraft:zombie_horse', name: '僵尸战马', maxHealth: 80, attackDamage: 0,
                    armor: 2, movementSpeed: 0.32, equipment: [], effects: fireGlow()
                },
                desc: '僵尸骑僵尸马，持附魔三叉戟（长枪）', difficulty: '困难', recommendedPlayers: '2~4 人', estimatedMinutes: '3~4 分钟'
            },
            {
                id: 'spider_jockey', name: '蜘蛛骑手·骷髅射手', type: 'minecraft:skeleton',
                maxHealth: 280, attackDamage: 8, armor: 2, movementSpeed: 0.30,
                equipment: [gear('weapon.mainhand', 'minecraft:bow', { power: 4, unbreaking: 3, infinity: 1 }), gear('armor.head', 'minecraft:iron_helmet', { protection: 2 })],
                effects: finalizeEffects([]),
                mount: {
                    type: 'minecraft:spider', name: '剧毒蜘蛛', maxHealth: 70, attackDamage: 4,
                    armor: 2, movementSpeed: 0.35, equipment: [], effects: fireGlow()
                },
                desc: '骷髅骑蜘蛛，附魔弓远程', difficulty: '普通', recommendedPlayers: '2~3 人', estimatedMinutes: '2~4 分钟'
            },
            {
                id: 'skeleton_cavalry', name: '骷髅骑兵·幽灵战马', type: 'minecraft:skeleton',
                maxHealth: 300, attackDamage: 8, armor: 2, movementSpeed: 0.30,
                equipment: [gear('weapon.mainhand', 'minecraft:bow', { power: 4, unbreaking: 3, infinity: 1 }), gear('armor.head', 'minecraft:diamond_helmet', { protection: 2 })],
                effects: finalizeEffects([]),
                mount: {
                    type: 'minecraft:skeleton_horse', name: '骷髅战马', maxHealth: 90, attackDamage: 0,
                    armor: 2, movementSpeed: 0.34, equipment: [], effects: fireGlow()
                },
                desc: '骷髅骑骷髅马，高速骑射', difficulty: '普通', recommendedPlayers: '2~3 人', estimatedMinutes: '3~4 分钟'
            },
            {
                id: 'wither_cavalry', name: '凋灵骑士·亡灵战马', type: 'minecraft:wither_skeleton',
                maxHealth: 380, attackDamage: 11, armor: 5, movementSpeed: 0.28,
                equipment: [gear('weapon.mainhand', 'minecraft:netherite_sword', { sharpness: 4 }), gear('armor.head', 'minecraft:diamond_helmet', { protection: 3 }), gear('armor.chest', 'minecraft:diamond_chestplate', { protection: 3 })],
                effects: finalizeEffects([]),
                mount: {
                    type: 'minecraft:skeleton_horse', name: '亡灵战马', maxHealth: 100, attackDamage: 0,
                    armor: 2, movementSpeed: 0.33, equipment: [], effects: fireGlow()
                },
                desc: '凋灵骷髅骑骷髅马，附魔剑与钻甲', difficulty: '困难', recommendedPlayers: '3~4 人', estimatedMinutes: '3~5 分钟'
            }
        ];
    };

    const ALL_PRESETS = buildPresets();

    const effId = (id) => String(id || '').includes(':') ? String(id) : `minecraft:${String(id || '')}`;
    const pEff = (id, amplifier, seconds, radius = 16) => ({ type: 'playerEffect', effect: effId(id), amplifier, seconds, radius });
    const sEff = (id, amplifier, seconds) => ({ type: 'selfEffect', effect: effId(id), amplifier, seconds });
    const aoeDmg = (amount, radius = 14, damageType = 'minecraft:magic') => ({ type: 'aoeDamage', amount, radius, damageType });
    const summonAction = (spawnType, name, count, max, maxHealth, attackDamage, equipment = [], noZombification = false) => ({
        type: 'summon', spawnType, name, count, max, maxHealth, attackDamage, equipment, noZombification
    });
    const skill = (id, name, interval, actions, firstDelay = 5, opts = {}) => ({
        id, name, interval, firstDelay, actions,
        sound: opts.sound || 'entity.wither.shoot',
        warnRadius: opts.warnRadius || 22
    });

    // 每个模板 3 个技能：范围重击（真实伤害 + 强减益）、控制/持续伤害、强化/召唤；
    // 技能会向附近玩家发送标题预警 + 音效 + 全服播报，避免“放了和没放一样”。
    const PRESET_SKILLS = {
        abyss_lord: [
            skill('abyss_suppress', '深渊压制', 15, [
                aoeDmg(5, 14),
                pEff('slowness', 2, 8, 18),
                pEff('weakness', 2, 8, 18)
            ], 6, { sound: 'entity.wither.shoot' }),
            skill('abyss_guard', '暗影护盾', 22, [
                sEff('resistance', 2, 12),
                sEff('regeneration', 2, 10),
                sEff('strength', 2, 10)
            ], 9, { sound: 'entity.wither.spawn' }),
            skill('abyss_summon', '亡者召唤', 26, [
                summonAction('minecraft:wither_skeleton', '深渊仆从', 2, 4, 50, 7, [gear('weapon.mainhand', 'minecraft:stone_sword', { sharpness: 2 })])
            ], 12, { sound: 'entity.wither.spawn' })
        ],
        frost_queen: [
            skill('frost_nova', '冰霜新星', 14, [
                aoeDmg(6, 14),
                pEff('slowness', 3, 10, 18),
                pEff('mining_fatigue', 2, 10, 18)
            ], 4, { sound: 'entity.player.hurt_freeze' }),
            skill('blizzard', '暴风雪', 18, [
                aoeDmg(5, 18),
                pEff('blindness', 1, 8, 20),
                pEff('weakness', 2, 9, 20)
            ], 8, { sound: 'entity.blaze.shoot' }),
            skill('frost_shield', '寒冰护盾', 22, [
                sEff('resistance', 2, 12),
                sEff('regeneration', 2, 10),
                sEff('speed', 2, 10)
            ], 10, { sound: 'block.glass.break' })
        ],
        plague_priest: [
            skill('plague_spread', '瘟疫爆发', 15, [
                aoeDmg(6, 14),
                pEff('poison', 2, 10, 18),
                pEff('hunger', 3, 12, 18)
            ], 4, { sound: 'entity.bogged.ambient' }),
            skill('wither_fog', '凋零之雾', 18, [
                aoeDmg(5, 17),
                pEff('wither', 2, 8, 18),
                pEff('mining_fatigue', 2, 10, 18)
            ], 8, { sound: 'entity.wither.shoot' }),
            skill('corrupt_regen', '瘟疫侍从', 24, [
                sEff('regeneration', 2, 10),
                sEff('resistance', 1, 10),
                summonAction('minecraft:bogged', '瘟疫侍从', 2, 4, 40, 5, [gear('weapon.mainhand', 'minecraft:bow', { power: 1 })])
            ], 10, { sound: 'entity.bogged.hurt' })
        ],
        bandit_king: [
            skill('bandit_charge', '狂暴冲锋', 14, [
                sEff('speed', 3, 8),
                sEff('strength', 2, 9),
                aoeDmg(7, 12)
            ], 4, { sound: 'entity.ravager.roar' }),
            skill('intimidate', '震慑战吼', 18, [
                aoeDmg(4, 18),
                pEff('weakness', 2, 10, 20),
                pEff('slowness', 2, 10, 20),
                pEff('mining_fatigue', 2, 10, 20)
            ], 7, { sound: 'entity.ravager.roar' }),
            skill('bandit_call', '掠夺号令', 24, [
                sEff('speed', 2, 8),
                summonAction('minecraft:pillager', '掠夺弩手', 2, 4, 40, 6, [gear('weapon.mainhand', 'minecraft:crossbow', { quick_charge: 2 })])
            ], 10, { sound: 'event.raid.horn' })
        ],
        nether_warlord: [
            skill('lava_shock', '熔岩震击', 14, [
                aoeDmg(8, 13),
                pEff('slowness', 3, 8, 18),
                pEff('weakness', 2, 8, 18)
            ], 4, { sound: 'entity.blaze.shoot' }),
            skill('nether_fury', '烈焰狂怒', 18, [
                sEff('strength', 3, 10),
                sEff('speed', 2, 10),
                sEff('resistance', 1, 10)
            ], 7, { sound: 'entity.blaze.burn' }),
            skill('nether_legion', '猪灵战团', 24, [
                summonAction('minecraft:zombified_piglin', '猪灵战团', 2, 4, 45, 7, [gear('weapon.mainhand', 'minecraft:iron_sword', { sharpness: 2 })], true)
            ], 10, { sound: 'entity.piglin_brute.angry' })
        ],
        drowned_general: [
            skill('tidal_bind', '潮汐冲击', 14, [
                aoeDmg(7, 13),
                pEff('slowness', 3, 9, 18),
                pEff('mining_fatigue', 2, 9, 18)
            ], 4, { sound: 'entity.drowned.ambient_water' }),
            skill('deep_vortex', '深海漩涡', 18, [
                aoeDmg(4, 16),
                pEff('levitation', 1, 3, 16),
                pEff('weakness', 2, 8, 18)
            ], 7, { sound: 'entity.drowned.shoot' }),
            skill('deep_guard', '深海守护', 24, [
                sEff('resistance', 2, 12),
                sEff('regeneration', 2, 10),
                summonAction('minecraft:drowned', '深海守卫', 2, 4, 45, 7, [gear('weapon.mainhand', 'minecraft:trident', { sharpness: 2 })], true)
            ], 10, { sound: 'entity.drowned.ambient' })
        ],
        lava_tyrant: [
            skill('lava_burst', '熔岩爆裂', 14, [
                aoeDmg(9, 13),
                pEff('slowness', 3, 8, 18),
                pEff('weakness', 1, 8, 18)
            ], 4, { sound: 'entity.blaze.shoot' }),
            skill('lava_body', '熔岩之躯', 20, [
                sEff('resistance', 3, 10),
                sEff('regeneration', 2, 10),
                sEff('strength', 2, 10)
            ], 7, { sound: 'entity.blaze.burn' }),
            skill('ember_minions', '余烬仆从', 24, [
                aoeDmg(4, 14),
                summonAction('minecraft:zombified_piglin', '余烬仆从', 2, 4, 45, 7, [gear('weapon.mainhand', 'minecraft:iron_sword', { sharpness: 2 })], true)
            ], 10, { sound: 'entity.magma_cube.squish' })
        ],
        husk_pharaoh: [
            skill('sandstorm', '沙暴领域', 14, [
                aoeDmg(6, 15),
                pEff('blindness', 1, 9, 20),
                pEff('slowness', 3, 9, 20)
            ], 4, { sound: 'block.sand.wind' }),
            skill('pharaoh_curse', '法老诅咒', 18, [
                aoeDmg(4, 16),
                pEff('wither', 2, 8, 18),
                pEff('hunger', 3, 10, 18),
                pEff('weakness', 1, 8, 18)
            ], 7, { sound: 'entity.wither.shoot' }),
            skill('mummy_regen', '木乃伊重生', 24, [
                sEff('regeneration', 2, 10),
                sEff('resistance', 2, 10),
                summonAction('minecraft:husk', '木乃伊守卫', 2, 4, 45, 6, [gear('weapon.mainhand', 'minecraft:golden_sword', { sharpness: 2 })], true)
            ], 10, { sound: 'block.soul_sand.break' })
        ],
        spider_queen: [
            skill('web_bind', '蛛网压倒', 13, [
                aoeDmg(6, 13),
                pEff('slowness', 3, 9, 18),
                pEff('weakness', 2, 8, 18)
            ], 4, { sound: 'entity.spider.ambient' }),
            skill('venom_bite', '剧毒爆发', 16, [
                aoeDmg(5, 15),
                pEff('poison', 2, 10, 18)
            ], 7, { sound: 'entity.spider.attack' }),
            skill('spiderlings', '召唤幼蛛', 20, [
                sEff('speed', 2, 10),
                summonAction('minecraft:cave_spider', '幼蛛', 3, 5, 26, 5)
            ], 9, { sound: 'entity.spider.hurt' })
        ],
        skeleton_king: [
            skill('arrow_rain', '箭雨覆盖', 14, [
                aoeDmg(7, 15),
                pEff('slowness', 3, 8, 20),
                pEff('weakness', 1, 8, 20)
            ], 4, { sound: 'entity.arrow.shoot' }),
            skill('bone_armor', '白骨护甲', 18, [
                sEff('resistance', 2, 10),
                sEff('regeneration', 1, 8),
                sEff('speed', 2, 10)
            ], 7, { sound: 'entity.skeleton.ambient' }),
            skill('skeleton_guards', '召唤骷髅兵', 22, [
                summonAction('minecraft:skeleton', '骷髅弓手', 2, 4, 40, 6, [gear('weapon.mainhand', 'minecraft:bow', { power: 2 })])
            ], 10, { sound: 'entity.skeleton.ambient' })
        ],
        zombie_lancer: [
            skill('undead_charge', '亡灵冲锋', 14, [
                sEff('speed', 3, 8),
                sEff('strength', 2, 9),
                aoeDmg(7, 12)
            ], 4, { sound: 'entity.zombie_horse.angry' }),
            skill('lance_thrust', '长枪突刺', 17, [
                aoeDmg(8, 13),
                pEff('slowness', 3, 9, 18),
                pEff('weakness', 2, 9, 18)
            ], 7, { sound: 'item.trident.throw' }),
            skill('lancer_guards', '亡灵骑卫', 24, [
                sEff('resistance', 1, 10),
                summonAction('minecraft:zombie', '亡灵骑卫', 2, 3, 45, 7, [gear('weapon.mainhand', 'minecraft:trident', { sharpness: 2 })], true)
            ], 10, { sound: 'entity.zombie.ambient' })
        ],
        spider_jockey: [
            skill('venom_web', '蛛网封锁', 13, [
                aoeDmg(5, 15),
                pEff('slowness', 3, 9, 18),
                pEff('weakness', 2, 9, 18)
            ], 4, { sound: 'entity.spider.ambient' }),
            skill('jockey_suppress', '剧毒箭雨', 16, [
                aoeDmg(6, 16),
                pEff('poison', 2, 9, 18),
                pEff('mining_fatigue', 2, 9, 18)
            ], 7, { sound: 'entity.arrow.shoot' }),
            skill('jockey_call', '游骑召唤', 22, [
                sEff('speed', 2, 10),
                summonAction('minecraft:cave_spider', '游骑幼蛛', 2, 4, 28, 5)
            ], 10, { sound: 'entity.spider.hurt' })
        ],
        skeleton_cavalry: [
            skill('ghost_gallop', '幽灵疾驰', 14, [
                sEff('speed', 3, 10),
                sEff('resistance', 1, 10),
                sEff('strength', 1, 10),
                aoeDmg(7, 14)
            ], 4, { sound: 'entity.skeleton_horse.ambient' }),
            skill('cavalry_arrow_rain', '箭雨压制', 18, [
                aoeDmg(5, 18),
                pEff('blindness', 1, 8, 20),
                pEff('weakness', 2, 8, 20)
            ], 7, { sound: 'entity.arrow.shoot' }),
            skill('cavalry_call', '骑射风暴', 22, [
                aoeDmg(6, 16),
                pEff('slowness', 2, 8, 18)
            ], 10, { sound: 'entity.arrow.shoot' })
        ],
        wither_cavalry: [
            skill('wither_charge', '凋零冲锋', 14, [
                sEff('speed', 3, 8),
                sEff('strength', 2, 9),
                aoeDmg(8, 13)
            ], 4, { sound: 'entity.wither_skeleton.ambient' }),
            skill('wither_field', '凋零领域', 17, [
                aoeDmg(6, 18),
                pEff('wither', 2, 9, 20),
                pEff('slowness', 2, 9, 20)
            ], 7, { sound: 'entity.wither.shoot' }),
            skill('undead_reinforce', '亡灵援军', 24, [
                summonAction('minecraft:wither_skeleton', '亡灵援军', 2, 4, 50, 7, [gear('weapon.mainhand', 'minecraft:netherite_sword', { sharpness: 2 })])
            ], 10, { sound: 'entity.wither.spawn' })
        ]
    };
    for (const p of ALL_PRESETS) {
        p.skills = PRESET_SKILLS[p.id] || [];
        p.equipment = ensureSunHelmet(p.equipment, p.type);
    }

    const PRESET_MAP = new Map(ALL_PRESETS.map(p => [p.id, p]));

    const parsePresetPool = (raw) => {
        const set = new Set();
        for (const part of String(raw || '').split(/[,，\s]+/)) {
            const id = part.trim().toLowerCase();
            if (id && PRESET_MAP.has(id)) set.add(id);
        }
        if (!set.size) return ALL_PRESETS.map(p => p.id);
        return ALL_PRESETS.map(p => p.id).filter(id => set.has(id));
    };
    const ENABLED_PRESET_IDS = parsePresetPool(cfg.worldBossPresetPool || '');

    const pickPreset = (requestedId) => {
        const id = String(requestedId || '').trim().toLowerCase();
        if (id) {
            if (!PRESET_MAP.has(id)) return { error: `未知的世界BOSS模板: ${requestedId}` };
            if (!ENABLED_PRESET_IDS.includes(id)) return { error: `世界BOSS模板 ${id} 未在 worldBossPresetPool 中启用` };
            return { preset: PRESET_MAP.get(id) };
        }
        const pool = ENABLED_PRESET_IDS.length ? ENABLED_PRESET_IDS : ALL_PRESETS.map(p => p.id);
        const chosen = pool[Math.floor(Math.random() * pool.length)] || ALL_PRESETS[0].id;
        return { preset: PRESET_MAP.get(chosen) };
    };

    const parseRankRewards = (raw) => {
        const map = {};
        let fallback = 0;
        for (const part of String(raw || '').split(/[,，]/)) {
            const seg = part.trim();
            if (!seg) continue;
            const m = seg.match(/^(\d+|default)\s*:\s*(\d+)$/i);
            if (!m) continue;
            const count = Number(m[2]) || 0;
            if (m[1].toLowerCase() === 'default') fallback = count;
            else map[Number(m[1])] = count;
        }
        if (!Object.keys(map).length && fallback === 0) {
            map[1] = 20; map[2] = 12; map[3] = 8; fallback = 2;
        }
        return { map, fallback };
    };
    const RANK_REWARDS = parseRankRewards(cfg.worldBossRankRewards || '1:20,2:12,3:8,default:2');

    const rewardForRank = (rank) => {
        if (Object.prototype.hasOwnProperty.call(RANK_REWARDS.map, rank)) return RANK_REWARDS.map[rank];
        return RANK_REWARDS.fallback;
    };

    const ITEM_LABELS = {
        'minecraft:diamond': '钻石', 'minecraft:netherite_scrap': '下界合金碎片',
        'minecraft:golden_apple': '金苹果', 'minecraft:enchanted_golden_apple': '附魔金苹果',
        'minecraft:iron_ingot': '铁锭', 'minecraft:gold_ingot': '金锭',
        'minecraft:emerald': '绿宝石', 'minecraft:diamond_block': '钻石块',
        'minecraft:netherite_ingot': '下界合金锭'
    };
    const itemLabelOf = (id) => {
        const key = String(id || '').toLowerCase().includes(':') ? String(id).toLowerCase() : `minecraft:${String(id || '').toLowerCase()}`;
        return ITEM_LABELS[key] || key;
    };

    const parseBonusLoot = (raw) => {
        const map = new Map();
        let fallback = [];
        const source = String(raw === undefined || raw === null ? '' : raw).trim();
        if (!source) return { map, fallback };
        for (const seg of source.split(/[,，;；]+/)) {
            const part = seg.trim();
            if (!part) continue;
            const pieces = part.split(':').map(x => x.trim()).filter(Boolean);
            if (pieces.length < 3) continue;
            const rankRaw = pieces[0].toLowerCase();
            const count = Math.max(1, Math.min(64, Math.round(Number(pieces[pieces.length - 1]) || 1)));
            let item = pieces.slice(1, -1).join(':').toLowerCase();
            if (!item.includes(':')) item = `minecraft:${item}`;
            if (!/^[a-z0-9_.:-]+$/i.test(item)) continue;
            const entry = { item, count };
            if (rankRaw === 'default') fallback.push(entry);
            else {
                const rank = Number(rankRaw);
                if (!Number.isInteger(rank) || rank < 1) continue;
                if (!map.has(rank)) map.set(rank, []);
                map.get(rank).push(entry);
            }
        }
        return { map, fallback };
    };
    const BONUS_LOOT = parseBonusLoot(cfg.worldBossBonusLoot === undefined
        ? '1:minecraft:diamond:2,2:minecraft:diamond:1,3:minecraft:golden_apple:2,default:minecraft:golden_apple:1'
        : cfg.worldBossBonusLoot);
    const bonusLootForRank = (rank) => {
        if (BONUS_LOOT.map.has(rank)) return BONUS_LOOT.map.get(rank).slice();
        return BONUS_LOOT.fallback.slice();
    };
    const formatRewardSummary = () => {
        const parts = Object.keys(RANK_REWARDS.map).sort((a, b) => Number(a) - Number(b))
            .map(r => `#${r} ${RANK_REWARDS.map[r]}`);
        if (RANK_REWARDS.fallback > 0) parts.push(`其余 ${RANK_REWARDS.fallback}`);
        return parts.join(' / ') + ` ${CURRENCY_LABEL}`;
    };
    const formatBonusLootSummary = () => {
        const parts = Array.from(BONUS_LOOT.map.entries()).sort((a, b) => a[0] - b[0])
            .map(([r, list]) => `#${r} ${list.map(x => `${itemLabelOf(x.item)}×${x.count}`).join('+')}`);
        if (BONUS_LOOT.fallback.length) parts.push(`其余 ${BONUS_LOOT.fallback.map(x => `${itemLabelOf(x.item)}×${x.count}`).join('+')}`);
        return (parts.length ? parts.join(' / ') : '无额外物品') + '（Boss 原版掉落已清空）';
    };

    const WORLDBOSS_MIN_DAMAGE_PERCENT = num(cfg.worldBossMinDamagePercent, 2, 0, 50);

    // 玩家伤害统计（damage_dealt）单位为 0.1 点血，因此门槛按 Boss 最大血量换算成同样的原始分
    const minDamageRawFor = (maxHealth) => WORLDBOSS_MIN_DAMAGE_PERCENT <= 0
        ? 1
        : Math.max(1, Math.round(Number(maxHealth) * 10 * WORLDBOSS_MIN_DAMAGE_PERCENT / 100));

    const WORLDBOSS_COMBAT_RADIUS = num(cfg.worldBossCombatRadius, 64, 8, 128);

    const WORLDBOSS_ALLOW_DANGEROUS_TYPES = cfg.worldBossAllowDangerousTypes === true;

    const DANGEROUS_TYPES = new Set([
        'minecraft:wither', 'minecraft:ender_dragon', 'minecraft:warden', 'minecraft:ravager',
        'minecraft:creeper', 'minecraft:ghast', 'minecraft:enderman', 'minecraft:silverfish',
        'minecraft:endermite', 'minecraft:wither_skull', 'minecraft:dragon_fireball'
    ]);

    const normalizeTypeId = (type) => {
        const t = String(type || '').trim().toLowerCase();
        return t.includes(':') ? t : `minecraft:${t}`;
    };

    const isDangerousType = (type) => DANGEROUS_TYPES.has(normalizeTypeId(type));

    // ==================== 持久化 ====================
    let bossStore = scroll.storage.get('worldBoss', {});
    if (!bossStore || typeof bossStore !== 'object' || Array.isArray(bossStore)) bossStore = {};
    if (!Number.isFinite(Number(bossStore.lastEndAt))) bossStore.lastEndAt = 0;
    if (!Array.isArray(bossStore.pendingRewards)) bossStore.pendingRewards = [];
    if (bossStore.lastResult && typeof bossStore.lastResult !== 'object') delete bossStore.lastResult;
    const saveStore = () => {
        try { scroll.storage.set('worldBoss', bossStore); } catch (_) {}
    };
    const ensureDay = () => {
        const today = dateKey();
        if (bossStore.day !== today) {
            bossStore.day = today;
            bossStore.count = 0;
            saveStore();
        }
    };
    ensureDay();

    // ==================== 运行状态 ====================
    let fight = null;
    let starting = false;
    let pollBusy = false;
    let scheduleBusy = false;
    let deliverBusy = false;
    let pollErrorCount = 0;
    let pollErrors = 0;
    let lastTrackerMode = 'unknown';

    const detectTrackerMode = async () => {
        try {
            if (!scroll.capabilities.has('scoreboard.read')) return 'vanilla';
            const score = await scroll.world.scoreboard.getScore('pg_wbtrack', '#ready');
            if (Number(score) >= 1) return 'mod';
        } catch (_) {}
        return 'vanilla';
    };
    let scheduleDay = '';
    const scheduledAttempted = new Set();

    const sleep = (ms) => {
        if (typeof scroll.sleep === 'function') {
            try {
                const p = scroll.sleep(ms);
                if (p && typeof p.then === 'function') return p.catch(() => {});
                return Promise.resolve(p);
            } catch (_) {}
        }
        return Promise.resolve();
    };

    const hasCaps = () => {
        try {
            return scroll.capabilities.has('world.entities.spawn')
                && scroll.capabilities.has('world.entities.query')
                && scroll.capabilities.has('world.entities.remove')
                && scroll.capabilities.has('world.terrain.findSurface')
                && scroll.capabilities.has('scoreboard.write')
                && scroll.capabilities.has('scoreboard.read')
                && scroll.capabilities.has('players.give')
                && scroll.capabilities.has('players.list');
        } catch (_) { return false; }
    };

    const missingCaps = () => {
        const required = ['world.entities.spawn', 'world.entities.query', 'world.entities.remove', 'world.terrain.findSurface', 'scoreboard.write', 'scoreboard.read', 'players.give', 'players.list'];
        const out = [];
        try { for (const id of required) if (!scroll.capabilities.has(id)) out.push(id); } catch (_) {}
        return out;
    };

    const surfaceMaxHeight = (dimension, playerY) => {
        const dim = String(dimension || '');
        if (dim.includes('nether')) {
            const y = Number.isFinite(Number(playerY)) ? Number(playerY) : 64;
            return Math.max(-60, Math.min(126, Math.round(y + 16)));
        }
        if (dim.includes('the_end') || dim.endsWith(':end')) return 254;
        return 320;
    };

    const announce = async (msg) => {
        if (!WORLDBOSS_BROADCAST) return;
        try { await scroll.messages.send('@a', msg); } catch (_) {}
    };

    const say = async (player, msg, replyFn) => {
        try {
            if (typeof replyFn === 'function') return await replyFn(msg);
            if (player) return await reply(player, msg);
        } catch (_) {}
    };

    const normalizeDimCache = (d) => {
        const raw = String(d || '').trim().toLowerCase();
        if (!raw) return '';
        if (raw === 'overworld' || raw === 'minecraft:overworld') return 'minecraft:overworld';
        if (raw === 'the_nether' || raw === 'nether' || raw === 'minecraft:the_nether') return 'minecraft:the_nether';
        if (raw === 'the_end' || raw === 'end' || raw === 'minecraft:the_end') return 'minecraft:the_end';
        return raw.includes(':') ? raw : `minecraft:${raw}`;
    };

    // ==================== 待发奖队列（离线/失败补发，幂等） ====================
    const pendingRewards = () => (Array.isArray(bossStore.pendingRewards) ? bossStore.pendingRewards : []);

    const enqueueRewards = (entries) => {
        if (!entries.length) return;
        const list = pendingRewards();
        const existing = new Set(list.map(e => e && e.id).filter(Boolean));
        for (const e of entries) {
            if (!e || !e.id || existing.has(e.id)) continue;
            list.push(e);
            existing.add(e.id);
        }
        bossStore.pendingRewards = list;
        saveStore();
    };

    const deliverPendingRewards = async (onlyPlayer = null) => {
        if (deliverBusy) return 0;
        const list = pendingRewards();
        if (!list.length) return 0;
        deliverBusy = true;
        let delivered = 0;
        try {
            const attempted = new Set();
            let guard = 0;
            while (guard++ < 200) {
                const current = pendingRewards();
                let idx = -1;
                for (let i = 0; i < current.length; i++) {
                    const e = current[i];
                    if (!e || !e.id || !e.player) { idx = i; break; }
                    if (onlyPlayer && e.player.toLowerCase() !== String(onlyPlayer).toLowerCase()) continue;
                    if (attempted.has(e.id)) continue;
                    if (!isPlayerOnline(e.player)) continue;
                    idx = i;
                    break;
                }
                if (idx < 0) break;
                const entry = current[idx];
                if (!entry || !entry.id || !entry.player) {
                    current.splice(idx, 1);
                    saveStore();
                    continue;
                }
                attempted.add(entry.id);
                if (!isPlayerOnline(entry.player)) continue;
                let ok = false;
                if (entry.kind === 'item') {
                    try {
                        const res = await scroll.players.give(entry.player, entry.item, Math.max(1, Math.round(Number(entry.count) || 1)));
                        ok = res !== false;
                    } catch (_) { ok = false; }
                } else {
                    try { ok = await awardCurrency(entry.player, Math.max(1, Math.round(Number(entry.amount) || 0))); } catch (_) { ok = false; }
                }
                if (!ok) {
                    entry.failCount = (Number(entry.failCount) || 0) + 1;
                    entry.lastTry = Date.now();
                    saveStore();
                    continue;
                }
                const arr = pendingRewards();
                const pos = arr.findIndex(e => e && e.id === entry.id);
                if (pos >= 0) arr.splice(pos, 1);
                saveStore();
                delivered++;
                if (entry.kind === 'item') {
                    await say(entry.player, `§6[世界BOSS] §e战利品发放：§b${itemLabelOf(entry.item)} ×${entry.count} §7（排名 #${entry.rank}）`);
                } else {
                    try {
                        if (scroll.playerData) {
                            scroll.playerData.add(entry.player, 'world_boss_kills', 1);
                            scroll.playerData.add(entry.player, 'world_boss_damage', Math.round(Number(entry.damage) || 0));
                        }
                    } catch (_) {}
                    await say(entry.player, `§6[世界BOSS] §e你在战斗中造成 §c${Math.round(Number(entry.damage) || 0)} §e点伤害，排名 §b#${entry.rank}§e，奖励 §a${entry.amount} 个${CURRENCY_LABEL} §e已发放！`);
                }
            }
        } finally {
            deliverBusy = false;
        }
        return delivered;
    };

    // ==================== 区块加载跟踪 ====================
    // Boss 追击玩家会离开初始强加载区块；不持续跟踪会让区块卸载导致查询误判“已死亡”、
    // 以及 kill 指令无法清理未加载区块内的 Boss/仆从。
    const chunkCoordKey = (blockX, blockZ, dimension) => {
        const dim = normDimension(dimension || 'overworld');
        return `${dim}:${Math.floor(Number(blockX) / 16)},${Math.floor(Number(blockZ) / 16)}`;
    };

    const ensureLoadedChunk = async (tracker, blockX, blockZ, dimension) => {
        if (!tracker || !Number.isFinite(Number(blockX)) || !Number.isFinite(Number(blockZ))) return false;
        const dim = normDimension(dimension || 'overworld');
        const cx = Math.floor(Number(blockX) / 16);
        const cz = Math.floor(Number(blockZ) / 16);
        const key = `${dim}:${cx},${cz}`;
        if (tracker.has(key)) return false;
        const pos = { x: cx * 16, z: cz * 16 };
        let owned = true;
        if (scroll.capabilities.has('world.chunks.forceload')) {
            try {
                const already = await scroll.world.chunks.isForceLoaded(pos, { dimension: dim });
                owned = already !== true;
            } catch (_) { owned = true; }
            if (owned) {
                try { await scroll.world.chunks.forceLoad(pos, { dimension: dim }); }
                catch (_) { owned = false; }
            }
        }
        tracker.set(key, { x: pos.x, z: pos.z, dimension: dim, owned });
        return true;
    };

    const ensureChunksAroundPos = async (tracker, pos, dimension, radius = 1) => {
        if (!tracker || !pos) return false;
        const cx = Math.floor(Number(pos.x) / 16);
        const cz = Math.floor(Number(pos.z) / 16);
        if (!Number.isFinite(cx) || !Number.isFinite(cz)) return false;
        let changed = false;
        for (let dx = -radius; dx <= radius; dx++) {
            for (let dz = -radius; dz <= radius; dz++) {
                if (await ensureLoadedChunk(tracker, (cx + dx) * 16, (cz + dz) * 16, dimension)) changed = true;
            }
        }
        return changed;
    };

    const ownedChunksList = (tracker) => {
        if (!tracker) return [];
        const out = [];
        const vals = tracker instanceof Map ? tracker.values() : (Array.isArray(tracker) ? tracker : []);
        for (const ch of vals) {
            if (ch && ch.owned !== false && Number.isFinite(Number(ch.x)) && Number.isFinite(Number(ch.z))) {
                out.push({ x: Math.floor(Number(ch.x)), z: Math.floor(Number(ch.z)), dimension: normDimension(ch.dimension || 'overworld') });
            }
        }
        return out;
    };

    const releaseChunkTracker = async (f) => {
        if (!f || !scroll.capabilities.has('world.chunks.forceload')) return;
        const list = [];
        if (f.loadedChunks instanceof Map || Array.isArray(f.loadedChunks)) {
            list.push(...ownedChunksList(f.loadedChunks));
        } else if (f.chunk && f.chunkOwned) {
            list.push({ x: f.chunk.x, z: f.chunk.z, dimension: normDimension(f.dimension || 'overworld') });
        }
        const seen = new Set();
        for (const ch of list) {
            const key = `${ch.dimension}:${ch.x},${ch.z}`;
            if (seen.has(key)) continue;
            seen.add(key);
            try { await scroll.world.chunks.release({ x: ch.x, z: ch.z }, { dimension: ch.dimension }); } catch (_) {}
        }
        if (f.loadedChunks instanceof Map) f.loadedChunks.clear();
    };

    const syncActiveChunks = (f) => {
        try {
            if (!bossStore.active || !f || bossStore.active.fightId !== f.id) return;
            bossStore.active.chunks = ownedChunksList(f.loadedChunks);
            bossStore.active.chunk = f.chunk;
            bossStore.active.chunkOwned = f.chunkOwned;
            saveStore();
        } catch (_) {}
    };

    // ==================== 世界清理 ====================
    const cleanupWorld = async (f, { keepBoss = false } = {}) => {
        if (!f) return;
        if (!keepBoss && scroll.capabilities.has('world.entities.remove')) {
            const dims = new Set([
                normDimension(f.dimension || 'overworld'),
                'minecraft:overworld', 'minecraft:the_nether', 'minecraft:the_end'
            ]);
            for (const dim of dims) {
                for (const tag of [BOSS_TAG, BOSS_PART_TAG, MINION_TAG]) {
                    try { await scroll.world.entities.remove(`@e[tag=${tag}]`, { dimension: dim }); } catch (_) {}
                }
            }
        }
        if (scroll.capabilities.has('world.bossbar')) {
            try { await scroll.world.bossbar.clear(BOSS_BAR_ID); } catch (_) {}
        }
        // 只释放本模块开启的强制加载区块；管理员/其他系统原本已 force-load 的区块不能误删
        await releaseChunkTracker(f);
    };

    const cleanupStaleBoss = async () => {
        try {
            if (scroll.capabilities.has('world.entities.remove')) {
                const dims = new Set(['minecraft:overworld', 'minecraft:the_nether', 'minecraft:the_end']);
                if (bossStore.lastDimension) dims.add(normDimension(bossStore.lastDimension));
                if (bossStore.active && bossStore.active.dimension) dims.add(normDimension(bossStore.active.dimension));
                for (const dim of dims) {
                    for (const tag of [BOSS_TAG, BOSS_PART_TAG, MINION_TAG]) {
                        try { await scroll.world.entities.remove(`@e[tag=${tag}]`, { dimension: dim }); } catch (_) {}
                    }
                }
            }
            if (scroll.capabilities.has('world.bossbar')) {
                try { await scroll.world.bossbar.clear(BOSS_BAR_ID); } catch (_) {}
            }
            if (bossStore.active) {
                const active = bossStore.active;
                await releaseChunkTracker({
                    dimension: active.dimension,
                    chunk: active.chunk,
                    chunkOwned: active.chunkOwned,
                    loadedChunks: Array.isArray(active.chunks) ? active.chunks.map(c => ({ ...c, owned: true })) : null
                });
                delete bossStore.active;
                saveStore();
            }
        } catch (err) {
            log('warn', `世界BOSS残留清理失败: ${err && err.message ? err.message : err}`);
        }
    };

    // ==================== 生成点 ====================
    const resolveSpawn = async (requestedPlayer) => {
        await refreshOnlineAsync().catch(() => {});
        const online = refreshOnline();
        if (!online.length) return { error: '没有在线玩家，世界BOSS只能生成在主世界，当前无法确定生成位置' };
        const resolveOne = async (name) => {
            let pos = null;
            let dim = null;
            if (scroll.capabilities.has('players.position')) {
                try {
                    const st = await scroll.players.get(name);
                    if (st && st.pos) {
                        const arr = [Number(st.pos.x), Number(st.pos.y), Number(st.pos.z)];
                        if (arr.every(Number.isFinite)) pos = arr;
                    }
                    if (st && st.dimension) dim = st.dimension;
                } catch (_) {}
            }
            if (!pos && lastPosition.has(name)) {
                const cached = lastPosition.get(name);
                if (Array.isArray(cached) && cached.length >= 3 && cached.slice(0, 3).every(Number.isFinite)) pos = cached.slice(0, 3);
            }
            if (!dim && lastDimension.has(name)) dim = lastDimension.get(name);
            const normalized = normDimension(dim || 'minecraft:overworld');
            if (normalized !== 'minecraft:overworld') {
                return { error: `玩家 ${name} 当前位于${dimensionLabel(normalized)}，世界BOSS只能生成在主世界` };
            }
            if (!pos) return { error: `无法获取主世界玩家 ${name} 的位置（缺少 players.position 能力）` };
            return {
                center: { x: Number(pos[0]), z: Number(pos[2]) },
                playerY: Number(pos[1]),
                dimension: 'minecraft:overworld',
                targetName: name
            };
        };
        if (requestedPlayer) {
            const hit = online.find(p => p.toLowerCase() === String(requestedPlayer).toLowerCase());
            if (!hit) return { error: `指定的玩家 ${requestedPlayer} 当前不在线` };
            return await resolveOne(hit);
        }
        let lastError = '';
        for (const name of online) {
            const r = await resolveOne(name);
            if (!r.error) return r;
            if (!lastError) lastError = r.error;
        }
        return { error: lastError || '当前没有在主世界的在线玩家，世界BOSS只能生成在主世界' };
    };

    const findSurfaceNear = async (center, dimension, playerY) => {
        const maxHeight = surfaceMaxHeight(dimension, playerY);
        for (let attempt = 0; attempt < 2; attempt++) {
            let cand = null;
            try {
                cand = await scroll.world.terrain.findSurface(center, {
                    minDistance: WORLDBOSS_MIN_SPAWN_DISTANCE,
                    maxDistance: WORLDBOSS_MAX_SPAWN_DISTANCE,
                    maxHeight,
                    dimension,
                    requireSafe: true,
                    attempts: 4
                });
            } catch (err) {
                log('warn', `世界BOSS地表搜索失败(${attempt + 1}/2): ${err && err.message ? err.message : err}`);
                continue;
            }
            if (!cand) continue;
            const x = Number(cand.x), y = Number(cand.y), z = Number(cand.z);
            if (![x, y, z].every(Number.isFinite)) continue;
            if (y <= -63 || y >= 320) continue;
            const dist = Math.hypot(x - Number(center.x), z - Number(center.z));
            if (dist < WORLDBOSS_MIN_SPAWN_DISTANCE - 1.5) continue;
            if (dist > WORLDBOSS_MAX_SPAWN_DISTANCE + 1.5) continue;
            if (Math.abs(y - Number(playerY)) > WORLDBOSS_MAX_VERTICAL) continue;
            return { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, z: Math.round(z * 100) / 100 };
        }
        return null;
    };

    // ==================== 状态面板 ====================
    const worldBossStatus = () => {
        ensureDay();
        const now = Date.now();
        const remainingCd = Math.max(0, WORLDBOSS_COOLDOWN_MS - (now - (Number(bossStore.lastEndAt) || 0)));
        const pending = pendingRewards();
        const f = fight;
        const activePreset = f ? PRESET_MAP.get(f.presetId) : null;
        const fallbackPreset = PRESET_MAP.get(ENABLED_PRESET_IDS[0]) || ALL_PRESETS[0];
        const shownPreset = activePreset || fallbackPreset;
        return {
            enabled: WORLDBOSS_ENABLED,
            name: shownPreset.name,
            bossType: shownPreset.type,
            active: !!f,
            starting,
            fightId: f ? f.id : null,
            presetId: f ? f.presetId : null,
            presetName: activePreset ? activePreset.name : null,
            presets: ENABLED_PRESET_IDS.map(id => {
                const p = PRESET_MAP.get(id);
                return {
                    id: p.id, name: p.name, type: p.type, maxHealth: p.maxHealth,
                    attackDamage: p.attackDamage, armor: p.armor, movementSpeed: p.movementSpeed,
                    difficulty: p.difficulty, recommendedPlayers: p.recommendedPlayers,
                    estimatedMinutes: p.estimatedMinutes, desc: p.desc,
                    mounted: !!p.mount, mountType: p.mount ? p.mount.type : null,
                    skills: (p.skills || []).map(sk => sk.name)
                };
            }),
            rewardSummary: formatRewardSummary(),
            bonusLootSummary: formatBonusLootSummary(),
            skills: (shownPreset.skills || []).map(sk => sk.name),
            trackerMode: f ? (f.trackerMode || lastTrackerMode) : lastTrackerMode,
            remainingSeconds: f ? Math.max(0, Math.ceil((f.deadline - now) / 1000)) : 0,
            health: f ? f.lastHealth : null,
            maxHealth: f ? f.maxHealth : shownPreset.maxHealth,
            dimension: f ? f.dimension : null,
            dimensionLabel: f ? dimensionLabel(f.dimension) : '',
            pos: f ? { x: f.pos.x, y: f.pos.y, z: f.pos.z } : null,
            nearPlayer: f ? f.targetName : '',
            triggeredBy: f ? f.triggeredBy : '',
            force: f ? f.force === true : false,
            dailyCount: Math.max(0, Number(bossStore.count) || 0),
            dailyLimit: WORLDBOSS_DAILY_LIMIT,
            cooldownRemainingSeconds: remainingCd > 0 ? Math.ceil(remainingCd / 1000) : 0,
            scheduleEnabled: WORLDBOSS_SCHEDULE_ENABLED,
            scheduleTimes: Array.from(WORLDBOSS_SCHEDULE_TIMES),
            scheduleWindowMinutes: WORLDBOSS_SCHEDULE_WINDOW_MINUTES,
            minPlayers: WORLDBOSS_MIN_PLAYERS,
            minSpawnDistance: WORLDBOSS_MIN_SPAWN_DISTANCE,
            maxSpawnDistance: WORLDBOSS_MAX_SPAWN_DISTANCE,
            maxVerticalDistance: WORLDBOSS_MAX_VERTICAL,
            followRange: WORLDBOSS_FOLLOW_RANGE,
            minionFollowRange: WORLDBOSS_MINION_FOLLOW_RANGE,
            maxMinions: WORLDBOSS_MAX_MINIONS,
            minDamagePercent: WORLDBOSS_MIN_DAMAGE_PERCENT,
            combatRadius: WORLDBOSS_COMBAT_RADIUS,
            timeoutSeconds: WORLDBOSS_TIMEOUT_SECONDS,
            glowingSeconds: WORLDBOSS_GLOWING_SECONDS,
            capabilitiesReady: hasCaps(),
            missingCapabilities: missingCaps(),
            onlinePlayers: refreshOnline(),
            pendingRewardCount: pending.length,
            lastResult: bossStore.lastResult || null
        };
    };

    const formatStatusText = () => {
        const st = worldBossStatus();
        const lines = [`§6[世界BOSS] §f${st.name}`];
        if (st.active) {
            lines.push(`§e状态: §a战斗进行中 §7（剩余 ${fmtDurationShort(st.remainingSeconds)}，血量 ${st.health === null ? '未知' : Math.max(0, Math.ceil(Number(st.health)))}/${st.maxHealth}）`);
            lines.push(`§7位置: §f${st.dimensionLabel} X ${Math.round(st.pos.x)} Y ${Math.round(st.pos.y)} Z ${Math.round(st.pos.z)} §7| 玩家 §b${st.nearPlayer} §7附近`);
            lines.push(`§7技能: §f${st.skills.join(' / ') || '无'}`);
        } else {
            lines.push(st.starting ? '§e状态: §7正在生成世界BOSS...' : '§e状态: §7当前没有进行中的战斗');
        }
        lines.push(`§7今日开启: §f${st.dailyCount}/${st.dailyLimit} §7| 冷却: §f${st.cooldownRemainingSeconds ? fmtDurationShort(st.cooldownRemainingSeconds) : '无'}`);
        lines.push(`§7每日时间: §f${st.scheduleEnabled ? st.scheduleTimes.join(', ') : '已关闭'} §7（宽限 ${st.scheduleWindowMinutes} 分钟）`);
        lines.push(`§7生成: §f玩家附近 §e${st.minSpawnDistance}~${st.maxSpawnDistance} 格 §7安全地表 §8| §7限时 §f${st.timeoutSeconds} 秒`);
        lines.push(`§7伤害门槛: §f${st.minDamagePercent}% §8| §7发光: §f${st.glowingSeconds} 秒`);
        return lines.join('\n');
    };

    // ==================== 伤害归因 ====================
    const displayDamage = (raw) => Math.max(0, Math.round(Number(raw) / 10));

    const addDamage = (f, key, name, amount) => {
        if (!(amount > 0)) return;
        let entry = f.damage.get(key);
        if (!entry) {
            entry = { name, damage: 0 };
            f.damage.set(key, entry);
        }
        entry.damage += amount;
    };

    const isNearBoss = (f, playerName) => {
        const p = String(playerName || '');
        const dim = lastDimension.get(p);
        if (dim && normalizeDimCache(dim) !== normDimension(f.dimension)) return false;
        const pos = lastPosition.get(p);
        if (Array.isArray(pos) && pos.length >= 3 && pos.slice(0, 3).every(Number.isFinite) && f.lastPos) {
            const dx = Number(pos[0]) - Number(f.lastPos.x);
            const dy = Number(pos[1]) - Number(f.lastPos.y);
            const dz = Number(pos[2]) - Number(f.lastPos.z);
            const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (dist > WORLDBOSS_COMBAT_RADIUS) return false;
        }
        return true;
    };

    const readPlayerDeltas = async (f) => {
        const online = refreshOnline();
        for (const p of online) {
            let score = null;
            try { score = await scroll.world.scoreboard.getScore(BOSS_OBJECTIVE, p); } catch (_) { score = null; }
            if (!Number.isFinite(Number(score))) continue;
            const cur = Math.max(0, Math.floor(Number(score)));
            const key = p.toLowerCase();
            const prev = f.lastScores.has(key) ? f.lastScores.get(key) : 0;
            f.lastScores.set(key, cur);
            const delta = cur - prev;
            if (!(delta > 0)) continue;
            if (!isNearBoss(f, p)) continue;
            let pending = f.pendingDamage.get(key);
            if (!pending) {
                pending = { name: p, amount: 0 };
                f.pendingDamage.set(key, pending);
            }
            pending.name = p;
            pending.amount += delta;
        }
    };

    const reconcilePendingDamage = (f) => {
        let total = 0;
        for (const entry of f.pendingDamage.values()) total += entry.amount;
        if (!(total > 0) || !(f.pendingLoss > 0)) return;
        const use = Math.min(total, f.pendingLoss);
        const ratio = use / total;
        for (const [key, entry] of Array.from(f.pendingDamage.entries())) {
            const share = entry.amount * ratio;
            if (share > 0) addDamage(f, key, entry.name, share);
            entry.amount -= share;
            if (entry.amount <= 1e-6) f.pendingDamage.delete(key);
        }
        f.pendingLoss = Math.max(0, f.pendingLoss - use);
    };

    // ==================== 开战 / 结算 ====================
    const startFight = async (options = {}) => {
        const opts = options && typeof options === 'object' ? options : {};
        const triggeredBy = opts.triggeredBy || null;
        const replyFn = typeof opts.replyFn === 'function' ? opts.replyFn : null;
        const fromSchedule = opts.fromSchedule === true;
        const fromPanel = opts.fromPanel === true;
        const force = opts.force === true;
        const requestedPreset = opts.preset || null;
        const notify = async (msg) => {
            if (replyFn) await say(triggeredBy, msg, replyFn);
            else if (triggeredBy && !fromPanel) await say(triggeredBy, msg);
        };
        const fail = async (error) => {
            if (fromPanel || fromSchedule) log('warn', `[世界BOSS] ${error}`);
            await notify(`§c[世界BOSS] ${error}`);
            return { ok: false, error };
        };
        if (starting) return fail('世界BOSS正在生成中，请稍后再试');
        if (fight) return fail(`当前已有世界BOSS战斗进行中（${fight.presetName || WORLDBOSS_NAME}）`);
        if (!WORLDBOSS_ENABLED) return fail('世界BOSS功能已在配置中关闭');
        if (!serverRunning()) return fail('服务器尚未就绪');
        if (!hasCaps()) return fail(`当前实例缺少必要能力：${missingCaps().join(', ')}`);
        const selected = pickPreset(requestedPreset);
        if (selected.error) return fail(selected.error);
        const preset = selected.preset;
        if (isDangerousType(preset.type) && !WORLDBOSS_ALLOW_DANGEROUS_TYPES) {
            return fail(`生物类型 ${preset.type} 可能破坏建筑/地形，已在安全策略中禁用（如确需使用请开启 worldBossAllowDangerousTypes）`);
        }
        if (preset.mount && !scroll.capabilities.has('world.entities.mount')) {
            return fail('当前实例缺少 world.entities.mount 能力，无法生成骑乘组合 Boss');
        }
        ensureDay();
        if (!force) {
            if ((Number(bossStore.count) || 0) >= WORLDBOSS_DAILY_LIMIT) {
                return fail(`今日开启次数已达上限（${WORLDBOSS_DAILY_LIMIT}/${WORLDBOSS_DAILY_LIMIT}）`);
            }
            const remainingCd = WORLDBOSS_COOLDOWN_MS - (Date.now() - (Number(bossStore.lastEndAt) || 0));
            if (remainingCd > 0) return fail(`冷却中，还需等待 ${fmtDurationShort(Math.ceil(remainingCd / 1000))}`);
        }
        starting = true;
        try {
            await refreshOnlineAsync().catch(() => {});
            const online = refreshOnline();
            if (!online.length) return fail('没有在线玩家，无法确定世界BOSS的生成位置');
            if (!force && online.length < WORLDBOSS_MIN_PLAYERS) {
                return fail(`在线玩家不足（${online.length}/${WORLDBOSS_MIN_PLAYERS}），无法开启`);
            }
            const spawnInfo = await resolveSpawn(opts.player || triggeredBy || null);
            if (spawnInfo.error) return fail(spawnInfo.error);
            const dim = spawnInfo.dimension;
            const surface = await findSurfaceNear(spawnInfo.center, dim, spawnInfo.playerY);
            if (!surface) {
                return fail(`未能在玩家 ${spawnInfo.targetName} 附近 ${WORLDBOSS_MIN_SPAWN_DISTANCE}~${WORLDBOSS_MAX_SPAWN_DISTANCE} 格找到安全地表（可能在地下/高空，或周围没有可站立地面，请到开阔地表重试）`);
            }
            const spawnPos = { x: surface.x, y: surface.y, z: surface.z };
            const chunk = { x: Math.floor(spawnPos.x), z: Math.floor(spawnPos.z) };
            const loadedChunks = new Map();
            await ensureLoadedChunk(loadedChunks, spawnPos.x, spawnPos.z, dim);
            const chunkOwned = ownedChunksList(loadedChunks).length > 0;

            const trackerMode = await detectTrackerMode();
            lastTrackerMode = trackerMode;
            try { await scroll.world.scoreboard.removeObjective(BOSS_OBJECTIVE); } catch (_) {}
            try {
                await scroll.world.scoreboard.addObjective(BOSS_OBJECTIVE, trackerMode === 'mod' ? 'dummy' : DAMAGE_CRITERION);
            } catch (err) {
                if (chunkOwned && scroll.capabilities.has('world.chunks.forceload')) {
                    try { await scroll.world.chunks.release(chunk, { dimension: dim }); } catch (_) {}
                }
                return fail(`伤害统计目标创建失败：${err && err.message ? err.message : err}`);
            }

            let spawned = false;
            try {
                spawned = await scroll.world.entities.spawn(preset.type, spawnPos, {
                    tags: [BOSS_TAG],
                    name: { text: preset.name, color: 'red', bold: true },
                    persistent: true,
                    noAI: false,
                    noGravity: false,
                    glowing: WORLDBOSS_GLOWING,
                    maxHealth: preset.maxHealth,
                    health: preset.maxHealth,
                    attackDamage: preset.attackDamage,
                    armor: preset.armor,
                    movementSpeed: preset.movementSpeed,
                    followRange: WORLDBOSS_FOLLOW_RANGE,
                    dimension: dim,
                    equipment: preset.equipment,
                    effects: preset.effects,
                    noZombification: preset.noZombification === true,
                    clearDrops: true
                });
            } catch (err) {
                log('warn', `世界BOSS生成异常: ${err && err.message ? err.message : err}`);
                spawned = false;
            }
            if (!spawned) {
                await cleanupWorld({ dimension: dim, chunk, chunkOwned, loadedChunks });
                return fail('生成失败：服务器未就绪或指令发送失败');
            }

            let mountSpawned = false;
            if (preset.mount) {
                try {
                    const mp = preset.mount;
                    mountSpawned = await scroll.world.entities.spawn(mp.type, spawnPos, {
                        tags: [BOSS_PART_TAG],
                        name: { text: mp.name || `${preset.name}·坐骑`, color: 'yellow', bold: true },
                        persistent: true,
                        noAI: false,
                        noGravity: false,
                        glowing: WORLDBOSS_GLOWING,
                        maxHealth: mp.maxHealth || 60,
                        health: mp.maxHealth || 60,
                        attackDamage: mp.attackDamage || 0,
                        armor: mp.armor || 0,
                        movementSpeed: mp.movementSpeed || 0.3,
                        followRange: WORLDBOSS_FOLLOW_RANGE,
                        dimension: dim,
                        equipment: mp.equipment || [],
                        effects: mp.effects || finalizeEffects([]),
                        noZombification: mp.noZombification === true,
                        clearDrops: true
                    });
                } catch (err) {
                    log('warn', `世界BOSS坐骑生成异常: ${err && err.message ? err.message : err}`);
                    mountSpawned = false;
                }
                if (!mountSpawned) {
                    await cleanupWorld({ dimension: dim, chunk, chunkOwned, loadedChunks });
                    return fail(`生成失败：坐骑 ${preset.mount.type} 生成失败`);
                }
            }

            let info = null;
            try {
                info = await scroll.world.entities.query(`@e[tag=${BOSS_TAG},limit=1]`, { dimension: dim, includePos: true });
                if (!info || !info.exists) {
                    await sleep(350);
                    info = await scroll.world.entities.query(`@e[tag=${BOSS_TAG},limit=1]`, { dimension: dim, includePos: true });
                }
            } catch (err) {
                log('warn', `世界BOSS生成校验失败: ${err && err.message ? err.message : err}`);
            }
            if (!info || !info.exists) {
                await cleanupWorld({ dimension: dim, chunk, chunkOwned, loadedChunks });
                return fail('生成失败：未能查询到 Boss 实体（请检查区块加载或兼容层 RCON/扩展通道）');
            }
            if (preset.mount) {
                let mountInfo = null;
                try {
                    mountInfo = await scroll.world.entities.query(`@e[tag=${BOSS_PART_TAG},limit=1]`, { dimension: dim });
                    if (!mountInfo || !mountInfo.exists) {
                        await sleep(250);
                        mountInfo = await scroll.world.entities.query(`@e[tag=${BOSS_PART_TAG},limit=1]`, { dimension: dim });
                    }
                } catch (err) {
                    log('warn', `世界BOSS坐骑校验失败: ${err && err.message ? err.message : err}`);
                }
                if (!mountInfo || !mountInfo.exists) {
                    await cleanupWorld({ dimension: dim, chunk, chunkOwned, loadedChunks });
                    return fail('生成失败：未能查询到坐骑实体');
                }
                try {
                    const mounted = await scroll.world.entities.mount(
                        `@e[tag=${BOSS_TAG},limit=1]`,
                        `@e[tag=${BOSS_PART_TAG},limit=1]`,
                        { dimension: dim }
                    );
                    if (!mounted) throw new Error('ride mount 指令发送失败');
                } catch (err) {
                    await cleanupWorld({ dimension: dim, chunk, chunkOwned, loadedChunks });
                    return fail(`生成失败：骑乘组合挂载失败（${err && err.message ? err.message : err}）`);
                }
            }

            const now = Date.now();
            const fightId = `wb_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
            const initialHealth = Number.isFinite(Number(info.health)) && Number(info.health) > 0
                ? Math.min(preset.maxHealth, Number(info.health)) : preset.maxHealth;
            fight = {
                id: fightId,
                presetId: preset.id,
                presetName: preset.name,
                bossType: preset.type,
                mountType: preset.mount ? preset.mount.type : null,
                minRaw: minDamageRawFor(preset.maxHealth),
                trackerMode,
                skillNext: new Map(),
                startedAt: now,
                deadline: now + WORLDBOSS_TIMEOUT_MS,
                dimension: dim,
                chunk,
                chunkOwned,
                loadedChunks,
                missingPolls: 0,
                zeroHealthPolls: 0,
                pos: spawnPos,
                lastPos: info && info.pos ? info.pos : spawnPos,
                maxHealth: preset.maxHealth,
                lastHealth: initialHealth,
                lastBarHealth: initialHealth,
                lastScores: new Map(),
                pendingDamage: new Map(),
                pendingLoss: 0,
                damage: new Map(),
                force,
                targetName: spawnInfo.targetName,
                triggeredBy: triggeredBy || '',
                emptySince: 0,
                warned60: false,
                warned10: false
            };
            if (!force) {
                bossStore.count = (Number(bossStore.count) || 0) + 1;
            }
            bossStore.lastDimension = dim;
            bossStore.active = {
                fightId,
                dimension: dim,
                chunk,
                chunkOwned,
                chunks: ownedChunksList(loadedChunks),
                startedAt: now,
                force
            };
            saveStore();
            await ensureChunksAroundPos(loadedChunks, fight.lastPos || spawnPos, dim, 1);
            syncActiveChunks(fight);

            if (WORLDBOSS_BOSSBAR && scroll.capabilities.has('world.bossbar')) {
                try {
                    await scroll.world.bossbar.show(BOSS_BAR_ID, { text: preset.name, color: 'red', bold: true }, {
                        color: WORLDBOSS_BAR_COLOR,
                        max: preset.maxHealth,
                        value: Math.max(0, Math.min(preset.maxHealth, Math.ceil(initialHealth))),
                        players: '@a',
                        visible: true
                    });
                } catch (_) {}
            }

            const x = Math.round(spawnPos.x), y = Math.round(spawnPos.y), z = Math.round(spawnPos.z);
            await announce(`§c[世界BOSS] §e${preset.name} §c已在玩家 §b${spawnInfo.targetName} §c附近生成！`);
            await announce(`§7坐标: §fX ${x} Y ${y} Z ${z} §7| 维度: §f${dimensionLabel(dim)} §7| 限时 ${WORLDBOSS_TIMEOUT_SECONDS} 秒`);
            if (preset.mount) {
                await announce(`§7该 Boss 为骑乘组合：骑手 §f${preset.type.replace('minecraft:', '')} §7+ 坐骑 §f${preset.mount.type.replace('minecraft:', '')} §7，坐骑独立血量。`);
            }
            if (WORLDBOSS_GLOWING) {
                await announce(`§7Boss 已获得 §e${WORLDBOSS_GLOWING_SECONDS} 秒 §7发光效果，可跟随发光轮廓前往！`);
            }
            if (typeof scroll.messages.sound === 'function' && scroll.capabilities.has('messages.sound')) {
                try { await scroll.messages.sound('@a', 'entity.wither.spawn'); } catch (_) {}
            }
            await notify(`§a[世界BOSS] 已在玩家 ${spawnInfo.targetName} 附近生成：${preset.name} @ ${dimensionLabel(dim)} (X ${x} Y ${y} Z ${z})`);
            log('info', `世界BOSS已生成 id=${fightId} 模板=${preset.id} 玩家=${spawnInfo.targetName} 坐标=${x},${y},${z} 维度=${dim} force=${force}`);
            return { ok: true, fightId, pos: spawnPos, dimension: dim, nearPlayer: spawnInfo.targetName, presetId: preset.id, presetName: preset.name };
        } catch (err) {
            log('warn', `世界BOSS开启异常: ${err && err.stack ? err.stack : err}`);
            if (fight) {
                const f = fight;
                fight = null;
                await cleanupWorld(f);
                delete bossStore.active;
                saveStore();
            }
            return fail(`开启失败：${err && err.message ? err.message : err}`);
        } finally {
            starting = false;
        }
    };

    const finishFight = async (outcome, { actor = null } = {}) => {
        if (!fight) return false;
        const f = fight;
        fight = null;
        try {
            await cleanupWorld(f);
            if (!f.force) bossStore.lastEndAt = Date.now();
            delete bossStore.active;
            saveStore();

            const bossName = f.presetName || '世界BOSS';
            const baseResult = {
                fightId: f.id,
                outcome,
                at: Date.now(),
                presetId: f.presetId || null,
                presetName: bossName,
                bossType: f.bossType || null,
                mountType: f.mountType || null,
                name: bossName,
                nearPlayer: f.targetName,
                pos: { x: f.pos.x, y: f.pos.y, z: f.pos.z },
                dimension: f.dimension,
                dimensionLabel: dimensionLabel(f.dimension),
                force: f.force === true,
                totalDamage: 0,
                participants: []
            };

            if (outcome === 'killed') {
                const minRaw = Number.isFinite(Number(f.minRaw)) ? Number(f.minRaw) : minDamageRawFor(f.maxHealth);
                const list = Array.from(f.damage.entries())
                    .map(([key, e]) => ({ key, name: e.name, raw: e.damage }))
                    .filter(x => x.raw >= minRaw)
                    .sort((a, b) => b.raw - a.raw || a.name.localeCompare(b.name));
                if (!list.length) {
                    baseResult.totalDamage = 0;
                    bossStore.lastResult = baseResult;
                    saveStore();
                    await announce(`§e[世界BOSS] §f${bossName} §e已被击败，但没有玩家达到有效伤害门槛（${WORLDBOSS_MIN_DAMAGE_PERCENT}%），本次无奖励。`);
                    return true;
                }
                const entries = [];
                let lastRaw = -1;
                let lastRank = 0;
                let totalRaw = 0;
                for (let i = 0; i < list.length; i++) {
                    const p = list[i];
                    const rawRounded = Math.round(p.raw);
                    const rank = rawRounded === lastRaw ? lastRank : i + 1;
                    lastRaw = rawRounded;
                    lastRank = rank;
                    const reward = rewardForRank(rank);
                    const dmg = displayDamage(p.raw);
                    totalRaw += p.raw;
                    const bonus = bonusLootForRank(rank);
                    const rec = {
                        id: `${f.id}:${p.key}:currency`,
                        kind: 'currency',
                        fightId: f.id,
                        player: p.name,
                        amount: reward,
                        rank,
                        damage: dmg,
                        at: Date.now()
                    };
                    baseResult.participants.push({ name: p.name, rank, damage: dmg, reward, bonusLoot: bonus.map(b => ({ item: b.item, count: b.count })) });
                    if (reward > 0) entries.push(rec);
                    bonus.forEach((b, bi) => {
                        entries.push({
                            id: `${f.id}:${p.key}:item:${bi}:${b.item}`,
                            kind: 'item',
                            fightId: f.id,
                            player: p.name,
                            item: b.item,
                            count: b.count,
                            rank,
                            damage: dmg,
                            at: Date.now()
                        });
                    });
                }
                baseResult.totalDamage = displayDamage(totalRaw);
                bossStore.lastResult = baseResult;
                enqueueRewards(entries);
                saveStore();
                await deliverPendingRewards();
                await announce(`§6[世界BOSS] §a${bossName} 已被击败！共 ${list.length} 名有效参与者，伤害门槛 ${WORLDBOSS_MIN_DAMAGE_PERCENT}%。`);
                const top = baseResult.participants.slice(0, 5);
                for (const p of top) {
                    const bonusText = p.bonusLoot && p.bonusLoot.length
                        ? ' + ' + p.bonusLoot.map(b => `${itemLabelOf(b.item)}×${b.count}`).join('+') : '';
                    await announce(`§7  §b#${p.rank} §f${p.name} §7- §c${p.damage} 伤害 §7→ §a${p.reward} 个${CURRENCY_LABEL}${bonusText}`);
                }
                for (const p of list) {
                    if (!isPlayerOnline(p.name)) continue;
                    try { if (typeof ctx.checkAchievements === 'function') await ctx.checkAchievements(p.name, { notify: true }); } catch (_) {}
                }
            } else if (outcome === 'timeout') {
                bossStore.lastResult = baseResult;
                saveStore();
                await announce(`§e[世界BOSS] §f${bossName} §e已撤离战场（超时未击杀），本次无奖励。`);
            } else if (outcome === 'cancel') {
                bossStore.lastResult = baseResult;
                saveStore();
                await announce(`§e[世界BOSS] 管理员${actor ? ` ${actor} ` : ''}终止了本次世界BOSS战斗，本次无奖励。`);
            } else if (outcome === 'abandon') {
                bossStore.lastResult = baseResult;
                saveStore();
                log('info', `世界BOSS因无玩家在战斗维度/全部离线而自动结束 id=${f.id}`);
            }
            return true;
        } catch (err) {
            log('warn', `世界BOSS结算异常: ${err && err.message ? err.message : err}`);
            return false;
        }
    };

    const isWithinBoss = (f, playerName, radius) => {
        const dim = lastDimension.get(playerName);
        if (dim && normalizeDimCache(dim) !== normDimension(f.dimension)) return false;
        const pos = lastPosition.get(playerName);
        if (Array.isArray(pos) && pos.length >= 3 && pos.slice(0, 3).every(Number.isFinite) && f.lastPos) {
            const dx = Number(pos[0]) - Number(f.lastPos.x);
            const dy = Number(pos[1]) - Number(f.lastPos.y);
            const dz = Number(pos[2]) - Number(f.lastPos.z);
            if (Math.sqrt(dx * dx + dy * dy + dz * dz) > radius) return false;
        }
        return true;
    };

    const nearbyPlayers = async (f, radius) => {
        const out = [];
        const base = f.lastPos || f.pos;
        const maxDist = Math.max(2, Math.min(64, Number(radius) || 16));
        for (const p of refreshOnline()) {
            let pos = null;
            let dim = null;
            if (scroll.capabilities.has('players.position')) {
                try {
                    const st = await scroll.players.get(p);
                    if (st && st.pos && [st.pos.x, st.pos.y, st.pos.z].every(v => Number.isFinite(Number(v)))) {
                        pos = { x: Number(st.pos.x), y: Number(st.pos.y), z: Number(st.pos.z) };
                        dim = st.dimension || null;
                    }
                } catch (_) {}
            }
            if (!pos) {
                const lp = lastPosition.get(p);
                if (Array.isArray(lp) && lp.length >= 3 && lp.slice(0, 3).every(v => Number.isFinite(Number(v)))) {
                    pos = { x: Number(lp[0]), y: Number(lp[1]), z: Number(lp[2]) };
                }
            }
            if (!dim) dim = lastDimension.get(p) || f.dimension;
            const sameDim = !dim || normDimension(dim) === normDimension(f.dimension);
            if (pos) {
                lastPosition.set(p, [pos.x, pos.y, pos.z]);
                lastDimension.set(p, normDimension(dim || f.dimension));
                if (!sameDim) continue;
                const dx = pos.x - Number(base.x);
                const dy = pos.y - Number(base.y);
                const dz = pos.z - Number(base.z);
                if (Math.sqrt(dx * dx + dy * dy + dz * dz) > maxDist) continue;
            } else if (!sameDim) {
                continue;
            }
            out.push(p);
        }
        return out;
    };

    const findMinionSpawnPos = async (f, base) => {
        if (scroll.capabilities.has('world.terrain.findSurface')) {
            try {
                const maxH = Math.min(surfaceMaxHeight(f.dimension, base.y), Math.ceil(Number(base.y) || 64) + 6);
                const spot = await scroll.world.terrain.findSurface(
                    { x: Number(base.x), z: Number(base.z) },
                    { minDistance: 2, maxDistance: 6, maxHeight: maxH, dimension: f.dimension, requireSafe: true, attempts: 3 }
                );
                if (spot && [spot.x, spot.y, spot.z].every(v => Number.isFinite(Number(v)))) {
                    return {
                        x: Math.round(Number(spot.x) * 100) / 100,
                        y: Math.round(Number(spot.y) * 100) / 100,
                        z: Math.round(Number(spot.z) * 100) / 100
                    };
                }
            } catch (_) {}
        }
        // 兜底：Boss 所在位置本身就是安全地表，避免相对偏移把仆从生成在方块内部
        return {
            x: Math.round(Number(base.x) * 100) / 100,
            y: Math.round(Number(base.y) * 100) / 100,
            z: Math.round(Number(base.z) * 100) / 100
        };
    };

    const countMinions = async (f) => {
        if (!f || !scroll.capabilities.has('world.entities.query')) return null;
        try {
            const q = await scroll.world.entities.query(`@e[tag=${MINION_TAG}]`, { dimension: f.dimension });
            if (!q) return 0;
            if (!q.exists) return 0;
            const n = Number(q.count);
            return Number.isFinite(n) ? Math.max(0, n) : 1;
        } catch (_) {
            return null;
        }
    };

    const summonSkillCap = (sk) => {
        let cap = 0;
        for (const action of (sk && sk.actions) || []) {
            if (action && action.type === 'summon') {
                const lim = Math.min(WORLDBOSS_MAX_MINIONS, Math.max(1, Number(action.max) || 4));
                if (lim > cap) cap = lim;
            }
        }
        return cap;
    };

    const executeSkill = async (f, sk) => {
        const actions = Array.isArray(sk && sk.actions) ? sk.actions : [];
        if (!actions.length) return;
        await announce(`§c[世界Boss技能] §e${f.presetName} §c施放 §b${sk.name}§c！`);
        const warnTargets = await nearbyPlayers(f, sk.warnRadius || 22);
        for (const p of warnTargets) {
            try {
                if (scroll.capabilities.has('messages.title') && typeof scroll.messages.title === 'function') {
                    await scroll.messages.title(p, {
                        title: { text: `⚠ ${sk.name}`, color: 'red', bold: true },
                        subtitle: { text: f.presetName, color: 'yellow' },
                        fadeIn: 5, stay: 30, fadeOut: 10
                    });
                }
            } catch (_) {}
            try {
                if (scroll.capabilities.has('messages.sound') && typeof scroll.messages.sound === 'function') {
                    await scroll.messages.sound(p, sk.sound || 'entity.wither.shoot', { volume: 1.5, pitch: 1 });
                }
            } catch (_) {}
        }
        for (const action of actions) {
            if (!action) continue;
            if (action.type === 'selfEffect') {
                if (!scroll.capabilities.has('world.entities.effect')) continue;
                try {
                    await scroll.world.entities.effect(`@e[tag=${BOSS_TAG},limit=1]`, action.effect, {
                        seconds: Math.max(1, Math.min(30, Number(action.seconds) || 8)),
                        amplifier: Math.max(0, Math.min(5, Number(action.amplifier) || 0)),
                        hideParticles: false,
                        dimension: f.dimension
                    });
                } catch (_) {}
            } else if (action.type === 'playerEffect') {
                if (!scroll.capabilities.has('players.effect')) continue;
                const radius = Math.max(4, Math.min(32, Number(action.radius) || 16));
                const targets = await nearbyPlayers(f, radius);
                for (const p of targets) {
                    try {
                        await scroll.players.effect(p, action.effect, {
                            seconds: Math.max(1, Math.min(20, Number(action.seconds) || 6)),
                            amplifier: Math.max(0, Math.min(4, Number(action.amplifier) || 0)),
                            hideParticles: false
                        });
                    } catch (_) {}
                }
            } else if (action.type === 'aoeDamage') {
                if (!scroll.capabilities.has('players.damage')) continue;
                const radius = Math.max(4, Math.min(32, Number(action.radius) || 14));
                const amount = Math.max(1, Math.min(40, Number(action.amount) || 5));
                const targets = await nearbyPlayers(f, radius);
                for (const p of targets) {
                    try {
                        await scroll.players.damage(p, amount, { type: action.damageType || 'minecraft:magic' });
                    } catch (_) {}
                }
            } else if (action.type === 'summon') {
                const existing = await countMinions(f);
                if (existing === null) continue;
                const max = Math.min(WORLDBOSS_MAX_MINIONS, Math.max(1, Number(action.max) || 4));
                const count = Math.min(Math.max(1, Number(action.count) || 1), Math.max(0, max - existing));
                if (count <= 0) continue;
                const base = f.lastPos || f.pos;
                for (let i = 0; i < count; i++) {
                    const pos = await findMinionSpawnPos(f, base);
                    const uniqueTag = `pg_wbmin_${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 8)}`;
                    try {
                        await scroll.world.entities.spawn(action.spawnType, pos, {
                            // 唯一 tag 放在首位：兼容层按 tags[0] 精确定位新实体，
                            // 避免多个仆从共用同一 tag 时只给第一个穿装备/加血量；
                            // MINION_TAG 保留用于查询与战斗结束统一清理。
                            tags: [uniqueTag, MINION_TAG],
                            name: { text: action.name || `${f.presetName}仆从`, color: 'gray' },
                            persistent: true,
                            maxHealth: Math.max(10, Number(action.maxHealth) || 40),
                            health: Math.max(10, Number(action.maxHealth) || 40),
                            attackDamage: Math.max(0, Number(action.attackDamage) || 5),
                            armor: 2,
                            movementSpeed: 0.30,
                            followRange: WORLDBOSS_MINION_FOLLOW_RANGE,
                            dimension: f.dimension,
                            equipment: ensureSunHelmet(action.equipment || [], action.spawnType),
                            effects: [{ id: 'minecraft:fire_resistance', amplifier: 0, seconds: WORLDBOSS_GLOWING_SECONDS, hideParticles: true }],
                            noZombification: action.noZombification === true,
                            clearDrops: true
                        });
                    } catch (_) {}
                }
            }
        }
    };

    const runBossSkills = async (f) => {
        const preset = PRESET_MAP.get(f.presetId);
        const skills = preset && Array.isArray(preset.skills) ? preset.skills : [];
        if (!skills.length) return;
        const now = Date.now();
        for (const sk of skills) {
            let nextAt = f.skillNext.get(sk.id);
            if (nextAt === undefined) {
                nextAt = f.startedAt + Math.max(1, Number(sk.firstDelay) || 5) * 1000;
                f.skillNext.set(sk.id, nextAt);
            }
            if (now < nextAt) continue;
            const summonCap = summonSkillCap(sk);
            if (summonCap > 0) {
                const existing = await countMinions(f);
                // 达到仆从上限时不要“空放”召唤技能：不广播、不显示标题、不进入冷却，等仆从数量下降后立刻恢复施放
                if (existing === null || existing >= summonCap) continue;
            }
            f.skillNext.set(sk.id, now + Math.max(5, Number(sk.interval) || 15) * 1000);
            try { await executeSkill(f, sk); }
            catch (err) { log('warn', `世界BOSS技能 ${sk.id} 执行失败: ${err && err.message ? err.message : err}`); }
        }
    };

    // ==================== 战斗轮询（1 秒） ====================
    scroll.schedule(1000, async () => {
        if (!fight || pollBusy) return;
        if (!serverRunning()) return;
        pollBusy = true;
        try {
            const f = fight;
            if (!f) return;
            if (Date.now() >= f.deadline) {
                await finishFight('timeout');
                return;
            }
            const online = refreshOnline();
            if (!online.length) {
                await finishFight('abandon');
                return;
            }
            // 先读玩家伤害增量，再读 Boss 血量；用 pending 缓冲对齐两次查询的时间差
            await readPlayerDeltas(f);
            let info;
            try {
                info = await scroll.world.entities.query(`@e[tag=${BOSS_TAG},limit=1]`, { dimension: f.dimension, includePos: true });
                pollErrors = 0;
                pollErrorCount = 0;
            } catch (err) {
                pollErrors++;
                pollErrorCount++;
                if (pollErrorCount >= 5) log('warn', `世界BOSS血量查询连续失败: ${err && err.message ? err.message : err}`);
                return;
            }
            if (!info || !info.exists) {
                // 单次查询失败/实体所在区块瞬时未加载不能直接判死；连续 3 次确认消失才结算击杀
                f.missingPolls = (Number(f.missingPolls) || 0) + 1;
                if (f.missingPolls < 3) return;
                f.pendingLoss += Math.max(0, f.lastHealth * 10);
                f.lastHealth = 0;
                reconcilePendingDamage(f);
                await finishFight('killed');
                return;
            }
            f.missingPolls = 0;
            if (info.pos) {
                f.lastPos = info.pos;
                if (await ensureChunksAroundPos(f.loadedChunks, f.lastPos, f.dimension, 1)) syncActiveChunks(f);
            }
            if (info.health !== null && Number.isFinite(Number(info.health))) {
                const hp = Math.max(0, Number(info.health));
                if (hp <= 0) {
                    f.zeroHealthPolls = (Number(f.zeroHealthPolls) || 0) + 1;
                    if (f.zeroHealthPolls < 2) return;
                    f.pendingLoss += Math.max(0, f.lastHealth * 10);
                    f.lastHealth = 0;
                    reconcilePendingDamage(f);
                    await finishFight('killed');
                    return;
                }
                f.zeroHealthPolls = 0;
                const lossRaw = Math.max(0, (f.lastHealth - hp) * 10);
                if (lossRaw > 0) {
                    f.pendingLoss += lossRaw;
                    f.lastHealth = hp;
                    reconcilePendingDamage(f);
                }
                if (hp !== f.lastBarHealth) {
                    f.lastBarHealth = hp;
                    if (WORLDBOSS_BOSSBAR && scroll.capabilities.has('world.bossbar')) {
                        try {
                            await scroll.world.bossbar.update(BOSS_BAR_ID, {
                                max: f.maxHealth,
                                value: Math.max(0, Math.min(f.maxHealth, Math.ceil(hp)))
                            });
                        } catch (_) {}
                    }
                }
            }
            await runBossSkills(f);
            const remainingMs = f.deadline - Date.now();
            if (!f.warned60 && remainingMs <= 60000) {
                f.warned60 = true;
                await announce(`§e[世界BOSS] §f${f.presetName || WORLDBOSS_NAME} §e剩余时间不足 §c60 秒§e，请尽快击杀！`);
            }
            if (!f.warned10 && remainingMs <= 10000) {
                f.warned10 = true;
                await announce(`§c[世界BOSS] §e最后 §c10 秒§e！超时将自动结束且不发奖励！`);
            }
            // 战斗维度长时间没有玩家（≥60 秒）自动结束，避免强制加载区块长期占用、Boss 被卡住
            const anyInDim = online.some(p => {
                const d = lastDimension.get(p);
                return !d || normalizeDimCache(d) === normDimension(f.dimension);
            });
            if (!anyInDim) {
                if (!f.emptySince) f.emptySince = Date.now();
                if (Date.now() - f.emptySince >= 60000) {
                    await finishFight('abandon');
                    return;
                }
            } else {
                f.emptySince = 0;
            }
        } catch (err) {
            log('warn', `世界BOSS轮询异常: ${err && err.message ? err.message : err}`);
        } finally {
            pollBusy = false;
        }
    });

    // ==================== 每日定时触发（带宽限窗口，防止卡顿/重启错过） ====================
    if (WORLDBOSS_ENABLED && WORLDBOSS_SCHEDULE_ENABLED) {
        scroll.schedule(20000, async () => {
            if (!serverRunning() || fight || starting || scheduleBusy) return;
            if (!WORLDBOSS_ENABLED || !WORLDBOSS_SCHEDULE_ENABLED) return;
            const now = new Date();
            const day = dateKey(now);
            if (scheduleDay !== day) {
                scheduleDay = day;
                scheduledAttempted.clear();
            }
            const minutesNow = now.getHours() * 60 + now.getMinutes();
            ensureDay();
            for (const time of WORLDBOSS_SCHEDULE_TIMES) {
                const m = time.match(/^(\d{2}):(\d{2})$/);
                if (!m) continue;
                const target = Number(m[1]) * 60 + Number(m[2]);
                if (minutesNow < target || minutesNow > target + WORLDBOSS_SCHEDULE_WINDOW_MINUTES) continue;
                const key = `${day} ${time}`;
                if (scheduledAttempted.has(key)) continue;
                if ((Number(bossStore.count) || 0) >= WORLDBOSS_DAILY_LIMIT) {
                    scheduledAttempted.add(key);
                    continue;
                }
                const remainingCd = WORLDBOSS_COOLDOWN_MS - (Date.now() - (Number(bossStore.lastEndAt) || 0));
                if (remainingCd > 0) continue; // 冷却结束前仍在宽限窗口内会继续等待
                await refreshOnlineAsync().catch(() => {});
                if (refreshOnline().length < WORLDBOSS_MIN_PLAYERS) return; // 等玩家上线，窗口内继续重试
                scheduledAttempted.add(key);
                scheduleBusy = true;
                try {
                    const res = await startFight({ fromSchedule: true });
                    if (!res.ok) log('warn', `世界BOSS每日定时触发失败: ${res.error || '未知原因'}`);
                } catch (err) {
                    log('warn', `世界BOSS每日定时触发异常: ${err && err.message ? err.message : err}`);
                } finally {
                    scheduleBusy = false;
                }
                return;
            }
        });
    }

    // ==================== 待发奖补发（进服 / 周期） ====================
    scroll.events.on('player.join', (ev) => {
        const name = ev && ev.player && ev.player.name;
        if (!name) return;
        if (typeof scroll.scheduleOnce === 'function') {
            scroll.scheduleOnce(3000, () => { deliverPendingRewards(name).catch(() => {}); });
        } else {
            deliverPendingRewards(name).catch(() => {});
        }
    });
    scroll.schedule(30000, () => { if (serverRunning()) deliverPendingRewards().catch(() => {}); });

    // ==================== 面板控制接口（服务注册） ====================
    const stopBossFromPanel = async (opts = {}) => {
        if (starting) return { ok: false, error: '世界BOSS正在生成中，请稍后再试', status: worldBossStatus() };
        if (!fight) return { ok: false, error: '当前没有进行中的世界BOSS战斗', status: worldBossStatus() };
        await finishFight('cancel', { actor: (opts && opts.actor) || '面板管理员' });
        return { ok: true, status: worldBossStatus() };
    };

    const panelNow = async () => {
        await refreshOnlineAsync().catch(() => {});
        lastTrackerMode = await detectTrackerMode();
        return buildWorldBossPanel();
    };

    const buildWorldBossPanel = () => {
        const st = worldBossStatus();
        const fmtSec = (sec) => {
            const s = Math.max(0, Math.floor(Number(sec) || 0));
            const m = Math.floor(s / 60);
            const r = s % 60;
            return m > 0 ? `${m} 分 ${r} 秒` : `${r} 秒`;
        };
        const outcomeText = (o) => ({
            killed: '已被击败', timeout: '超时撤离', cancel: '管理员终止', abandon: '无人在线自动结束'
        }[o] || o || '-');
        const status = [
            { label: '状态', value: st.starting ? '生成中' : (st.active ? '战斗中' : '未开启'), tone: st.active ? 'danger' : (st.starting ? 'warning' : 'secondary') },
            { label: 'Boss', value: `${st.name}（${st.bossType}）` },
            { label: 'Boss 模板池', value: `${st.presets.length} 种：${st.presets.map(p => p.name).join('、')}`, title: '可在卷轴配置 worldBossPresetPool 中裁剪' },
            { label: '生成玩家', value: st.active ? (st.nearPlayer || '未知') : '-' },
            { label: '坐标', value: st.active && st.pos ? `X ${Math.round(st.pos.x)} / Y ${Math.round(st.pos.y)} / Z ${Math.round(st.pos.z)}` : '-', mono: true },
            { label: '维度', value: st.active ? st.dimensionLabel : '-' },
            { label: '血量', value: st.active && st.health !== null ? `${Math.max(0, Math.ceil(Number(st.health) || 0))} / ${st.maxHealth}` : '-' },
            { label: '剩余时间', value: st.active ? fmtSec(st.remainingSeconds) : '-' },
            { label: '今日次数', value: `${st.dailyCount} / ${st.dailyLimit}` },
            { label: '冷却', value: st.cooldownRemainingSeconds > 0 ? fmtSec(st.cooldownRemainingSeconds) : '无' },
            { label: '每日定时', value: st.scheduleEnabled ? `${st.scheduleTimes.join('、')}（宽限 ${st.scheduleWindowMinutes} 分钟）` : '已关闭' },
            { label: '生成距离', value: `玩家附近 ${st.minSpawnDistance}~${st.maxSpawnDistance} 格（安全地表，垂直 ≤${st.maxVerticalDistance} 格）` },
            { label: '有效伤害门槛', value: `${st.minDamagePercent}%（统计半径 ${st.combatRadius} 格）` },
            { label: '发光时长', value: `${st.glowingSeconds} 秒` },
            { label: '货币奖励', value: formatRewardSummary() },
            { label: '额外战利品', value: formatBonusLootSummary() },
            { label: '生成限制', value: '仅主世界 · 安全地表 · 玩家附近', mono: false },
            { label: 'Boss 索敌', value: `${WORLDBOSS_FOLLOW_RANGE} 格（仆从 ${WORLDBOSS_MINION_FOLLOW_RANGE} 格）· 仆从上限 ${WORLDBOSS_MAX_MINIONS}`, mono: false },
            { label: 'Boss 技能', value: (st.skills && st.skills.length ? st.skills.join(' / ') : '无') },
            { label: '伤害统计', value: st.trackerMode === 'mod' ? '外部精准统计（含远程/技能伤害）' : '原版 damage_dealt（仅近战；建议安装 4YBossTracker 服务端扩展）', tone: st.trackerMode === 'mod' ? 'success' : 'warning' },
            { label: '待补发奖励', value: `${st.pendingRewardCount} 条` }
        ];
        if (st.lastResult) {
            const lr = st.lastResult;
            const parts = Array.isArray(lr.participants) && lr.participants.length ? `，${lr.participants.length} 人参与` : '';
            status.push({ label: '上次结果', value: `${outcomeText(lr.outcome)} · ${new Date(lr.at).toLocaleString()}${parts}` });
        }
        if (!st.capabilitiesReady) status.push({ label: '缺失能力', value: (st.missingCapabilities || []).join(', '), tone: 'danger' });
        const fields = [
            {
                key: 'preset', type: 'select', label: 'Boss 模板',
                options: [{ value: '', label: '随机选择（从启用模板池中）' }].concat((st.presets || []).map(p => ({
                    value: p.id, label: `${p.name}（${p.difficulty || '普通'} · 建议${p.recommendedPlayers || '?'} · ${p.maxHealth} 血 · ${p.estimatedMinutes || '?'}${p.mounted ? ' · 骑乘' : ''}）`
                }))),
                default: '', disabled: st.active || st.starting,
                help: '共 ' + (st.presets || []).length + ' 种可用模板；可用配置 worldBossPresetPool 裁剪模板池'
            },
            {
                key: 'player', type: 'select', label: '生成目标玩家（仅主世界）',
                options: [{ value: '', label: '自动选择首位主世界在线玩家' }].concat(
                    (st.onlinePlayers || [])
                        .filter(p => {
                            const d = lastDimension.get(p);
                            return !d || normalizeDimCache(d) === 'minecraft:overworld';
                        })
                        .map(p => ({ value: p, label: p }))
                ),
                default: '', disabled: st.active || st.starting,
                help: '世界BOSS只能生成在主世界：Boss 会在该主世界玩家附近的安全地表生成，并广播所在玩家与坐标'
            },
            {
                key: 'force', type: 'boolean', label: '强制开启（忽略每日次数/冷却，不计次数）',
                default: false, disabled: st.active || st.starting
            }
        ];
        const actions = [
            {
                id: 'start', label: st.active ? '世界BOSS进行中' : '开启世界BOSS', icon: 'fa-play', style: 'danger',
                fields: ['preset', 'player', 'force'],
                disabled: st.active || st.starting || !st.enabled || !st.capabilitiesReady,
                tooltip: !st.enabled ? '世界BOSS已在配置中关闭' : (!st.capabilitiesReady ? '缺少必要能力' : '')
            },
            {
                id: 'stop', label: '终止并清理', icon: 'fa-stop', style: 'warning',
                confirm: '确定终止当前世界BOSS战斗并清理吗？本次不会发放奖励。',
                disabled: !st.active || st.starting
            },
            {
                id: 'deliverPending', label: '补发待发奖励', icon: 'fa-gift', style: 'secondary',
                disabled: st.pendingRewardCount <= 0
            }
        ];
        return {
            title: '世界BOSS 控制',
            subtitle: '由本卷轴自行声明并提供，面板只负责渲染通用操作界面',
            refreshMs: 4000,
            status,
            fields,
            actions
        };
    };

    const worldBossService = {
        status: () => worldBossStatus(),
        getPanel: async () => panelNow(),
        invokePanelAction: async (action, values = {}) => {
            const act = String(action || '').trim();
            const vals = values && typeof values === 'object' ? values : {};
            if (act === 'start') {
                const force = vals.force === true || vals.force === 'true' || vals.force === 1 || vals.force === '1';
                const res = await startFight({
                    fromPanel: true,
                    player: vals.player ? String(vals.player) : null,
                    preset: vals.preset ? String(vals.preset) : null,
                    force
                });
                return {
                    ok: res.ok !== false,
                    message: res.ok ? `世界BOSS「${res.presetName || ''}」已在玩家 ${res.nearPlayer || ''} 附近生成` : '',
                    error: res.ok ? '' : (res.error || '开启失败'),
                    panel: await panelNow()
                };
            }
            if (act === 'stop') {
                const res = await stopBossFromPanel({ actor: '面板管理员' });
                return {
                    ok: res.ok !== false,
                    message: res.ok ? '世界BOSS已终止并清理' : '',
                    error: res.ok ? '' : (res.error || '终止失败'),
                    panel: await panelNow()
                };
            }
            if (act === 'deliverPending') {
                const res = await deliverPendingRewards();
                return {
                    ok: true,
                    message: `已补发 ${res} 条待发奖励`,
                    panel: await panelNow()
                };
            }
            return { ok: false, error: `未知操作: ${act}`, panel: await panelNow() };
        },
        start: async (opts = {}) => {
            const options = opts && typeof opts === 'object' ? opts : {};
            const res = await startFight({
                fromPanel: true,
                player: options.player || null,
                preset: options.preset || null,
                force: options.force === true
            });
            return { ...res, status: worldBossStatus() };
        },
        stop: async (opts = {}) => stopBossFromPanel(opts),
        deliverPending: async () => {
            const delivered = await deliverPendingRewards();
            return { ok: true, delivered, status: worldBossStatus() };
        }
    };

    if (typeof scroll.registerService === 'function') {
        try {
            // 每个卷轴用独立服务名，避免多个卷轴都声明操作面板时互相覆盖；
            // 面板通过 getScrollPanelService(instanceId, scrollId) 按 owner 查找。
            const svcName = 'panel:' + (scroll.id || 'scroll');
            scroll.registerService(svcName, worldBossService);
        } catch (err) {
            log('warn', `注册卷轴操作面板服务失败: ${err && err.message ? err.message : err}`);
        }
    }

    const onServerStart = async () => {
        fight = null;
        starting = false;
        pollErrorCount = 0;
        await cleanupStaleBoss();
        await deliverPendingRewards().catch(() => {});
        await refreshOnlineAsync().catch(() => {});
        lastTrackerMode = await detectTrackerMode();
    };

    const onServerStop = async () => {
        try {
            if (fight || bossStore.active) {
                const f = fight || {
                    dimension: bossStore.active && bossStore.active.dimension,
                    chunk: bossStore.active && bossStore.active.chunk,
                    chunkOwned: bossStore.active && bossStore.active.chunkOwned,
                    loadedChunks: bossStore.active && Array.isArray(bossStore.active.chunks)
                        ? bossStore.active.chunks.map(c => ({ ...c, owned: true })) : null
                };
                await cleanupWorld(f);
                delete bossStore.active;
                try { saveStore(); } catch (_) {}
            }
        } catch (_) {}
        fight = null;
        pollBusy = false;
        scheduleBusy = false;
    };

    const onDestroy = async () => {
        starting = false;
        if (fight) {
            const f = fight;
            fight = null;
            await cleanupWorld(f);
        } else if (bossStore.active) {
            const active = bossStore.active;
            await cleanupWorld({
                dimension: active.dimension,
                chunk: active.chunk,
                chunkOwned: active.chunkOwned,
                loadedChunks: Array.isArray(active.chunks) ? active.chunks.map(c => ({ ...c, owned: true })) : null
            });
        }
        if (bossStore.active) {
            delete bossStore.active;
            saveStore();
        }
        pollBusy = false;
        scheduleBusy = false;
    };

    if (typeof scroll.scheduleOnce === 'function') {
        scroll.scheduleOnce(3000, () => {
            if (!serverRunning()) return;
            return cleanupStaleBoss();
        });
    }

    Object.assign(ctx, {
        worldBossService,
        stopWorldBoss: (actor, replyFn) => stopBossFromPanel({ actor }).then(r => {
            if (replyFn) return say(actor, r.ok ? '§a[世界BOSS] 已终止当前战斗并清理 Boss，本次不发放奖励' : `§e[世界BOSS] ${r.error || '当前没有进行中的战斗'}`, replyFn).then(() => r);
            return r;
        }),
        startWorldBoss: (opts = {}) => startFight(opts),
        worldBossStatus,
        formatStatusText,
        worldBossSummaryLines: () => {
            if (!WORLDBOSS_ENABLED) return [];
            const st = worldBossStatus();
            if (st.active) {
                return [`§6世界BOSS：§c${st.name} §7（剩余 ${fmtDurationShort(st.remainingSeconds)}，血量 ${st.health === null ? '?' : Math.max(0, Math.ceil(st.health))}/${st.maxHealth}，位置 ${st.dimensionLabel} X ${Math.round(st.pos.x)} Y ${Math.round(st.pos.y)} Z ${Math.round(st.pos.z)}）`];
            }
            const next = st.scheduleEnabled && st.scheduleTimes.length ? `每日 ${st.scheduleTimes.join(', ')}` : '仅面板开启';
            return [`§6世界BOSS：§7今日 ${st.dailyCount}/${st.dailyLimit} §8| §7${next} §8| §7由管理员在面板控制`];
        },
        worldBossOnServerStart: onServerStart,
        worldBossOnServerStop: onServerStop,
        worldBossOnDestroy: onDestroy,
        WORLDBOSS_ENABLED
    });
};
