import { ref, computed, watch, onMounted, onUnmounted, getCurrentInstance, nextTick } from '/js/vue.esm-browser.js';
import { api } from '../api.js';
import { store } from '../store.js';
import { showToast, openModal, sanitizePlayerName } from '../utils.js';
import Avatar from './Avatar.js';

const LEGACY_ITEMS = {
    'minecraft:stone_bricks': { id: 'minecraft:stonebrick', data: 0 },
    'minecraft:mossy_stone_bricks': { id: 'minecraft:stonebrick', data: 1 },
    'minecraft:cracked_stone_bricks': { id: 'minecraft:stonebrick', data: 2 },
    'minecraft:chiseled_stone_bricks': { id: 'minecraft:stonebrick', data: 3 },
    'minecraft:cobweb': { id: 'minecraft:web', data: 0 },
    'minecraft:red_bed': { id: 'minecraft:bed', data: 14 },
    'minecraft:oak_button': { id: 'minecraft:wooden_button', data: 0 },
    'minecraft:melon': { id: 'minecraft:melon_block', data: 0 },
    'minecraft:oak_pressure_plate': { id: 'minecraft:wooden_pressure_plate', data: 0 },
    'minecraft:skeleton_skull': { id: 'minecraft:skull', data: 0 },
    'minecraft:wither_skeleton_skull': { id: 'minecraft:skull', data: 1 },
    'minecraft:zombie_head': { id: 'minecraft:skull', data: 2 },
    'minecraft:player_head': { id: 'minecraft:skull', data: 3 },
    'minecraft:creeper_head': { id: 'minecraft:skull', data: 4 },
    'minecraft:dragon_head': { id: 'minecraft:skull', data: 5 },
    'minecraft:oak_door': { id: 'minecraft:wooden_door', data: 0 },
    'minecraft:oak_trapdoor': { id: 'minecraft:trapdoor', data: 0 },
    'minecraft:cod': { id: 'minecraft:fish', data: 0 },
    'minecraft:salmon': { id: 'minecraft:fish', data: 1 },
    'minecraft:pufferfish': { id: 'minecraft:fish', data: 2 },
    'minecraft:tropical_fish': { id: 'minecraft:fish', data: 3 },
    'minecraft:cooked_cod': { id: 'minecraft:cooked_fish', data: 0 },
    'minecraft:cooked_salmon': { id: 'minecraft:cooked_fish', data: 1 },
    'minecraft:ink_sac': { id: 'minecraft:dye', data: 0 },
    'minecraft:red_dye': { id: 'minecraft:dye', data: 1 },
    'minecraft:green_dye': { id: 'minecraft:dye', data: 2 },
    'minecraft:cocoa_beans': { id: 'minecraft:dye', data: 3 },
    'minecraft:lapis_lazuli': { id: 'minecraft:dye', data: 4 },
    'minecraft:purple_dye': { id: 'minecraft:dye', data: 5 },
    'minecraft:cyan_dye': { id: 'minecraft:dye', data: 6 },
    'minecraft:light_gray_dye': { id: 'minecraft:dye', data: 7 },
    'minecraft:gray_dye': { id: 'minecraft:dye', data: 8 },
    'minecraft:pink_dye': { id: 'minecraft:dye', data: 9 },
    'minecraft:lime_dye': { id: 'minecraft:dye', data: 10 },
    'minecraft:yellow_dye': { id: 'minecraft:dye', data: 11 },
    'minecraft:light_blue_dye': { id: 'minecraft:dye', data: 12 },
    'minecraft:magenta_dye': { id: 'minecraft:dye', data: 13 },
    'minecraft:orange_dye': { id: 'minecraft:dye', data: 14 },
    'minecraft:bone_meal': { id: 'minecraft:dye', data: 15 }
};

const UNGIVEABLE_IDS = new Set([
    'minecraft:air',
    'minecraft:cave_air',
    'minecraft:void_air',
    'minecraft:water',
    'minecraft:lava',
    'minecraft:nether_portal',
    'minecraft:portal',
    'minecraft:end_portal',
    'minecraft:end_gateway',
    'minecraft:fire',
    'minecraft:soul_fire',
    'minecraft:moving_piston',
    'minecraft:frosted_ice',
    'minecraft:bubble_column'
]);

const ENCHANTMENTS = [
    { id: 'minecraft:protection', namecn: "保护", nameen: "Protection", maxLvl: 4 },
    { id: 'minecraft:fire_protection', namecn: "火焰保护", nameen: "Fire Protection", maxLvl: 4 },
    { id: 'minecraft:feather_falling', namecn: "摔落缓冲", nameen: "Feather Falling", maxLvl: 4 },
    { id: 'minecraft:blast_protection', namecn: "爆炸保护", nameen: "Blast Protection", maxLvl: 4 },
    { id: 'minecraft:projectile_protection', namecn: "弹射物保护", nameen: "Projectile Protection", maxLvl: 4 },
    { id: 'minecraft:respiration', namecn: "水下呼吸", nameen: "Respiration", maxLvl: 3 },
    { id: 'minecraft:aqua_affinity', namecn: "水下速掘", nameen: "Aqua Affinity", maxLvl: 1 },
    { id: 'minecraft:thorns', namecn: "荆棘", nameen: "Thorns", maxLvl: 3 },
    { id: 'minecraft:depth_strider', namecn: "深海探索者", nameen: "Depth Strider", maxLvl: 3 },
    { id: 'minecraft:frost_walker', namecn: "冰霜行者", nameen: "Frost Walker", maxLvl: 2 },
    { id: 'minecraft:binding_curse', namecn: "绑定诅咒", nameen: "Curse of Binding", maxLvl: 1 },
    { id: 'minecraft:sharpness', namecn: "锋利", nameen: "Sharpness", maxLvl: 5 },
    { id: 'minecraft:smite', namecn: "亡灵杀手", nameen: "Smite", maxLvl: 5 },
    { id: 'minecraft:bane_of_arthropods', namecn: "节肢杀手", nameen: "Bane of Arthropods", maxLvl: 5 },
    { id: 'minecraft:knockback', namecn: "击退", nameen: "Knockback", maxLvl: 2 },
    { id: 'minecraft:fire_aspect', namecn: "火焰附加", nameen: "Fire Aspect", maxLvl: 2 },
    { id: 'minecraft:looting', namecn: "抢夺", nameen: "Looting", maxLvl: 3 },
    { id: 'minecraft:sweeping_edge', namecn: "横扫之刃", nameen: "Sweeping Edge", maxLvl: 3 },
    { id: 'minecraft:efficiency', namecn: "效率", nameen: "Efficiency", maxLvl: 5 },
    { id: 'minecraft:silk_touch', namecn: "精准采集", nameen: "Silk Touch", maxLvl: 1 },
    { id: 'minecraft:unbreaking', namecn: "耐久", nameen: "Unbreaking", maxLvl: 3 },
    { id: 'minecraft:fortune', namecn: "时运", nameen: "Fortune", maxLvl: 3 },
    { id: 'minecraft:power', namecn: "力量", nameen: "Power", maxLvl: 5 },
    { id: 'minecraft:punch', namecn: "冲击", nameen: "Punch", maxLvl: 2 },
    { id: 'minecraft:flame', namecn: "火矢", nameen: "Flame", maxLvl: 1 },
    { id: 'minecraft:infinity', namecn: "无限", nameen: "Infinity", maxLvl: 1 },
    { id: 'minecraft:luck_of_the_sea', namecn: "海之眷顾", nameen: "Luck of the Sea", maxLvl: 3 },
    { id: 'minecraft:lure', namecn: "饵钓", nameen: "Lure", maxLvl: 3 },
    { id: 'minecraft:mending', namecn: "经验修补", nameen: "Mending", maxLvl: 1 },
    { id: 'minecraft:vanishing_curse', namecn: "消失诅咒", nameen: "Curse of Vanishing", maxLvl: 1 },
    { id: 'minecraft:breach', namecn: "破甲", nameen: "Breach", maxLvl: 4 },
    { id: 'minecraft:channeling', namecn: "引雷", nameen: "Channeling", maxLvl: 1 },
    { id: 'minecraft:density', namecn: "致密", nameen: "Density", maxLvl: 5 },
    { id: 'minecraft:impaling', namecn: "穿刺", nameen: "Impaling", maxLvl: 5 },
    { id: 'minecraft:loyalty', namecn: "忠诚", nameen: "Loyalty", maxLvl: 3 },
    { id: 'minecraft:lunge', namecn: "突进", nameen: "Lunge", maxLvl: 3 },
    { id: 'minecraft:multishot', namecn: "多重射击", nameen: "Multishot", maxLvl: 1 },
    { id: 'minecraft:piercing', namecn: "穿透", nameen: "Piercing", maxLvl: 4 },
    { id: 'minecraft:quick_charge', namecn: "快速装填", nameen: "Quick Charge", maxLvl: 3 },
    { id: 'minecraft:riptide', namecn: "激流", nameen: "Riptide", maxLvl: 3 },
    { id: 'minecraft:soul_speed', namecn: "灵魂疾行", nameen: "Soul Speed", maxLvl: 3 },
    { id: 'minecraft:swift_sneak', namecn: "迅捷潜行", nameen: "Swift Sneak", maxLvl: 3 },
    { id: 'minecraft:wind_burst', namecn: "风爆", nameen: "Wind Burst", maxLvl: 3 }
];

const POTION_EFFECTS = [
    {
        id: 'healing',
        namecn: "瞬间治疗 (Instant Health)",
        nameen: "Instant Health",
        variants: [
            { id: 'minecraft:healing', namecn: "治疗药水 I", nameen: "Potion of Healing I" },
            { id: 'minecraft:strong_healing', namecn: "治疗药水 II", nameen: "Potion of Healing II" }
        ]
    },
    {
        id: 'harming',
        namecn: "瞬间伤害 (Instant Damage)",
        nameen: "Instant Damage",
        variants: [
            { id: 'minecraft:harming', namecn: "伤害药水 I", nameen: "Potion of Harming I" },
            { id: 'minecraft:strong_harming', namecn: "伤害药水 II", nameen: "Potion of Harming II" }
        ]
    },
    {
        id: 'swiftness',
        namecn: "迅捷 (Speed)",
        nameen: "Speed",
        variants: [
            { id: 'minecraft:swiftness', namecn: "迅捷药水 I (3:00)", nameen: "Potion of Swiftness I" },
            { id: 'minecraft:long_swiftness', namecn: "迅捷药水 (延长 - 8:00)", nameen: "Potion of Swiftness (Extended)" },
            { id: 'minecraft:strong_swiftness', namecn: "迅捷药水 II (1:30)", nameen: "Potion of Swiftness II" }
        ]
    },
    {
        id: 'slowness',
        namecn: "缓慢 (Slowness)",
        nameen: "Slowness",
        variants: [
            { id: 'minecraft:slowness', namecn: "迟缓药水 I (1:30)", nameen: "Potion of Slowness I" },
            { id: 'minecraft:long_slowness', namecn: "迟缓药水 (延长 - 4:00)", nameen: "Potion of Slowness (Extended)" },
            { id: 'minecraft:strong_slowness', namecn: "迟缓药水 IV (0:20)", nameen: "Potion of Slowness IV" }
        ]
    },
    {
        id: 'strength',
        namecn: "力量 (Strength)",
        nameen: "Strength",
        variants: [
            { id: 'minecraft:strength', namecn: "力量药水 I (3:00)", nameen: "Potion of Strength I" },
            { id: 'minecraft:long_strength', namecn: "力量药水 (延长 - 8:00)", nameen: "Potion of Strength (Extended)" },
            { id: 'minecraft:strong_strength', namecn: "力量药水 II (1:30)", nameen: "Potion of Strength II" }
        ]
    },
    {
        id: 'regeneration',
        namecn: "生命恢复 (Regeneration)",
        nameen: "Regeneration",
        variants: [
            { id: 'minecraft:regeneration', namecn: "再生药水 I (0:45)", nameen: "Potion of Regeneration I" },
            { id: 'minecraft:long_regeneration', namecn: "再生药水 (延长 - 1:30)", nameen: "Potion of Regeneration (Extended)" },
            { id: 'minecraft:strong_regeneration', namecn: "再生药水 II (0:22)", nameen: "Potion of Regeneration II" }
        ]
    },
    {
        id: 'poison',
        namecn: "中毒 (Poison)",
        nameen: "Poison",
        variants: [
            { id: 'minecraft:poison', namecn: "剧毒药水 I (0:45)", nameen: "Potion of Poison I" },
            { id: 'minecraft:long_poison', namecn: "剧毒药水 (延长 - 1:30)", nameen: "Potion of Poison (Extended)" },
            { id: 'minecraft:strong_poison', namecn: "剧毒药水 II (0:21)", nameen: "Potion of Poison II" }
        ]
    },
    {
        id: 'fire_resistance',
        namecn: "抗火 (Fire Resistance)",
        nameen: "Fire Resistance",
        variants: [
            { id: 'minecraft:fire_resistance', namecn: "抗火药水 (3:00)", nameen: "Potion of Fire Resistance" },
            { id: 'minecraft:long_fire_resistance', namecn: "抗火药水 (延长 - 8:00)", nameen: "Potion of Fire Resistance (Extended)" }
        ]
    },
    {
        id: 'night_vision',
        namecn: "夜视 (Night Vision)",
        nameen: "Night Vision",
        variants: [
            { id: 'minecraft:night_vision', namecn: "夜视药水 (3:00)", nameen: "Potion of Night Vision" },
            { id: 'minecraft:long_night_vision', namecn: "夜视药水 (延长 - 8:00)", nameen: "Potion of Night Vision (Extended)" }
        ]
    },
    {
        id: 'invisibility',
        namecn: "隐身 (Invisibility)",
        nameen: "Invisibility",
        variants: [
            { id: 'minecraft:invisibility', namecn: "隐身药水 (3:00)", nameen: "Potion of Invisibility" },
            { id: 'minecraft:long_invisibility', namecn: "隐身药水 (延长 - 8:00)", nameen: "Potion of Invisibility (Extended)" }
        ]
    },
    {
        id: 'water_breathing',
        namecn: "水下呼吸 (Water Breathing)",
        nameen: "Water Breathing",
        variants: [
            { id: 'minecraft:water_breathing', namecn: "水肺药水 (3:00)", nameen: "Potion of Water Breathing" },
            { id: 'minecraft:long_water_breathing', namecn: "水肺药水 (延长 - 8:00)", nameen: "Potion of Water Breathing (Extended)" }
        ]
    },
    {
        id: 'weakness',
        namecn: "虚弱 (Weakness)",
        nameen: "Weakness",
        variants: [
            { id: 'minecraft:weakness', namecn: "虚弱药水 (1:30)", nameen: "Potion of Weakness" },
            { id: 'minecraft:long_weakness', namecn: "虚弱药水 (延长 - 4:00)", nameen: "Potion of Weakness (Extended)" }
        ]
    },
    {
        id: 'slow_falling',
        namecn: "缓降 (Slow Falling)",
        nameen: "Slow Falling",
        variants: [
            { id: 'minecraft:slow_falling', namecn: "缓降药水 (1:30)", nameen: "Potion of Slow Falling" },
            { id: 'minecraft:long_slow_falling', namecn: "缓降药水 (延长 - 4:00)", nameen: "Potion of Slow Falling (Extended)" }
        ]
    },
    {
        id: 'leaping',
        namecn: "跳跃提升 (Jump Boost)",
        nameen: "Jump Boost",
        variants: [
            { id: 'minecraft:leaping', namecn: "跳跃药水 I (3:00)", nameen: "Potion of Leaping I" },
            { id: 'minecraft:long_leaping', namecn: "跳跃药水 (延长 - 8:00)", nameen: "Potion of Leaping (Extended)" },
            { id: 'minecraft:strong_leaping', namecn: "跳跃药水 II (1:30)", nameen: "Potion of Leaping II" }
        ]
    },
    {
        id: 'turtle_master',
        namecn: "神龟药水 (Turtle Master)",
        nameen: "Turtle Master",
        variants: [
            { id: 'minecraft:turtle_master', namecn: "神龟药水 I (0:20)", nameen: "Potion of the Turtle Master I" },
            { id: 'minecraft:long_turtle_master', namecn: "神龟药水 (延长 - 0:40)", nameen: "Potion of the Turtle Master (Extended)" },
            { id: 'minecraft:strong_turtle_master', namecn: "神龟药水 II (0:20)", nameen: "Potion of the Turtle Master II" }
        ]
    },
    {
        id: 'luck',
        namecn: "幸运 (Luck)",
        nameen: "Luck",
        variants: [
            { id: 'minecraft:luck', namecn: "幸运药水 (5:00)", nameen: "Potion of Luck" }
        ]
    },
    {
        id: 'freezing',
        namecn: "冰冻 (Freezing)",
        nameen: "Freezing",
        variants: [
            { id: 'minecraft:freezing', namecn: "冰冻药水 (0:45)", nameen: "Potion of Freezing" },
            { id: 'minecraft:long_freezing', namecn: "冰冻药水 (延长 - 1:30)", nameen: "Potion of Freezing (Extended)" }
        ]
    },
    {
        id: 'wind_charged',
        namecn: "蓄风 (Wind Charged)",
        nameen: "Wind Charged",
        variants: [
            { id: 'minecraft:wind_charged', namecn: "蓄风药水 (3:00)", nameen: "Potion of Wind Charging" }
        ]
    },
    {
        id: 'weaving',
        namecn: "盘丝 (Weaving)",
        nameen: "Weaving",
        variants: [
            { id: 'minecraft:weaving', namecn: "盘丝药水 (3:00)", nameen: "Potion of Weaving" }
        ]
    },
    {
        id: 'oozing',
        namecn: "渗浆 (Oozing)",
        nameen: "Oozing",
        variants: [
            { id: 'minecraft:oozing', namecn: "渗浆药水 (3:00)", nameen: "Potion of Oozing" }
        ]
    },
    {
        id: 'infested',
        namecn: "寄生 (Infested)",
        nameen: "Infested",
        variants: [
            { id: 'minecraft:infested', namecn: "虫蚀药水 (3:00)", nameen: "Potion of Infestation" }
        ]
    },
    {
        id: 'water',
        namecn: '基础/粗制 (Base)',
        nameen: 'Base Potions',
        variants: [
            { id: 'minecraft:water', namecn: "水瓶", nameen: "Water Bottle" },
            { id: 'minecraft:mundane', namecn: "平凡的药水", nameen: "Mundane Potion" },
            { id: 'minecraft:thick', namecn: "浓稠的药水", nameen: "Thick Potion" },
            { id: 'minecraft:awkward', namecn: "粗制的药水", nameen: "Awkward Potion" }
        ]
    }
];
const STATUS_EFFECTS = [
    { id: 'minecraft:absorption', namecn: "伤害吸收 (Absorption)", nameen: "Absorption" },
    { id: 'minecraft:bad_omen', namecn: "不祥之兆 (Bad Omen)", nameen: "Bad Omen" },
    { id: 'minecraft:blindness', namecn: "失明 (Blindness)", nameen: "Blindness" },
    { id: 'minecraft:breath_of_the_nautilus', namecn: "鹦鹉螺之息 (Breath of the Nautilus)", nameen: "Breath of the Nautilus" },
    { id: 'minecraft:conduit_power', namecn: "潮涌能量 (Conduit Power)", nameen: "Conduit Power" },
    { id: 'minecraft:darkness', namecn: "黑暗 (Darkness)", nameen: "Darkness" },
    { id: 'minecraft:dolphins_grace', namecn: "海豚的恩惠 (Dolphin's Grace)", nameen: "Dolphin's Grace" },
    { id: 'minecraft:fire_resistance', namecn: "抗火 (Fire Resistance)", nameen: "Fire Resistance" },
    { id: 'minecraft:freezing', namecn: "冰冻 (Freezing)", nameen: "Freezing" },
    { id: 'minecraft:glowing', namecn: "发光 (Glowing)", nameen: "Glowing" },
    { id: 'minecraft:haste', namecn: "急迫 (Haste)", nameen: "Haste" },
    { id: 'minecraft:health_boost', namecn: "生命提升 (Health Boost)", nameen: "Health Boost" },
    { id: 'minecraft:hero_of_the_village', namecn: "村庄英雄 (Hero of the Village)", nameen: "Hero of the Village" },
    { id: 'minecraft:hunger', namecn: "饥饿 (Hunger)", nameen: "Hunger" },
    { id: 'minecraft:infested', namecn: "寄生 (Infested)", nameen: "Infested" },
    { id: 'minecraft:instant_damage', namecn: "瞬间伤害 (Instant Damage)", nameen: "Instant Damage" },
    { id: 'minecraft:instant_health', namecn: "瞬间治疗 (Instant Health)", nameen: "Instant Health" },
    { id: 'minecraft:invisibility', namecn: "隐身 (Invisibility)", nameen: "Invisibility" },
    { id: 'minecraft:jump_boost', namecn: "跳跃提升 (Jump Boost)", nameen: "Jump Boost" },
    { id: 'minecraft:levitation', namecn: "飘浮 (Levitation)", nameen: "Levitation" },
    { id: 'minecraft:luck', namecn: "幸运 (Luck)", nameen: "Luck" },
    { id: 'minecraft:mining_fatigue', namecn: "挖掘疲劳 (Mining Fatigue)", nameen: "Mining Fatigue" },
    { id: 'minecraft:nausea', namecn: "反胃 (Nausea)", nameen: "Nausea" },
    { id: 'minecraft:night_vision', namecn: "夜视 (Night Vision)", nameen: "Night Vision" },
    { id: 'minecraft:oozing', namecn: "渗浆 (Oozing)", nameen: "Oozing" },
    { id: 'minecraft:poison', namecn: "中毒 (Poison)", nameen: "Poison" },
    { id: 'minecraft:raid_omen', namecn: "袭击之兆 (Raid Omen)", nameen: "Raid Omen" },
    { id: 'minecraft:regeneration', namecn: "生命恢复 (Regeneration)", nameen: "Regeneration" },
    { id: 'minecraft:resistance', namecn: "抗性提升 (Resistance)", nameen: "Resistance" },
    { id: 'minecraft:saturation', namecn: "饱和 (Saturation)", nameen: "Saturation" },
    { id: 'minecraft:slow_falling', namecn: "缓降 (Slow Falling)", nameen: "Slow Falling" },
    { id: 'minecraft:slowness', namecn: "缓慢 (Slowness)", nameen: "Slowness" },
    { id: 'minecraft:speed', namecn: "迅捷 (Speed)", nameen: "Speed" },
    { id: 'minecraft:strength', namecn: "力量 (Strength)", nameen: "Strength" },
    { id: 'minecraft:trial_omen', namecn: "试炼之兆 (Trial Omen)", nameen: "Trial Omen" },
    { id: 'minecraft:unluck', namecn: "霉运 (Bad Luck)", nameen: "Bad Luck" },
    { id: 'minecraft:water_breathing', namecn: "水下呼吸 (Water Breathing)", nameen: "Water Breathing" },
    { id: 'minecraft:weakness', namecn: "虚弱 (Weakness)", nameen: "Weakness" },
    { id: 'minecraft:weaving', namecn: "盘丝 (Weaving)", nameen: "Weaving" },
    { id: 'minecraft:wind_charged', namecn: "蓄风 (Wind Charged)", nameen: "Wind Charged" },
    { id: 'minecraft:wither', namecn: "凋零 (Wither)", nameen: "Wither" }
];

const ATTRIBUTE_NAMES = {
    'minecraft:attack_damage': ['攻击伤害', 'Attack Damage'],
    'minecraft:armor': ['护甲值', 'Armor'],
    'minecraft:max_health': ['最大生命值', 'Max Health'],
    'minecraft:movement_speed': ['移动速度', 'Movement Speed'],
    'minecraft:attack_speed': ['攻击速度', 'Attack Speed'],
    'minecraft:armor_toughness': ['护甲韧性', 'Armor Toughness'],
    'minecraft:knockback_resistance': ['击退抗性', 'Knockback Resistance'],
    'minecraft:luck': ['幸运', 'Luck'],
    'minecraft:max_absorption': ['伤害吸收上限', 'Max Absorption'],
    'minecraft:mining_efficiency': ['挖掘效率', 'Mining Efficiency'],
    'minecraft:block_interaction_range': ['方块交互距离', 'Block Interaction Range'],
    'minecraft:entity_interaction_range': ['实体交互距离', 'Entity Interaction Range'],
    'minecraft:fall_damage_multiplier': ['摔落伤害倍率', 'Fall Damage Multiplier'],
    'minecraft:gravity': ['重力', 'Gravity'],
    'minecraft:jump_strength': ['跳跃力度', 'Jump Strength'],
    'minecraft:water_movement_efficiency': ['水中移动效率', 'Water Movement Efficiency'],
    'minecraft:oxygen_bonus': ['氧气加成', 'Oxygen Bonus'],
    'minecraft:block_break_speed': ['方块破坏速度', 'Block Break Speed'],
    'minecraft:sweeping_damage_ratio': ['横扫伤害比例', 'Sweeping Damage Ratio'],
    'minecraft:step_height': ['跨越高度', 'Step Height'],
    'minecraft:scale': ['体型缩放', 'Scale'],
    'minecraft:burning_time': ['燃烧时间', 'Burning Time']
};

const InventoryIcon = {
    props: {
        item: { type: Object, required: true },
        icon: { type: String, required: true },
        isBlock: { type: Boolean, default: false }
    },
    template: `
    <div class="inv-icon-wrap" :class="{ 'is-block': isBlock }">
        <div v-if="isBlock" class="inv-block-cube">
            <span v-for="f in ['front','back','left','right','top','bottom']" :key="f"
                  class="inv-block-face" :class="'face-' + f"
                  :style="{ backgroundImage: 'url(' + icon + ')' }"></span>
        </div>
        <div v-else class="inv-icon-3d">
            <img :src="icon" class="inventory-item-img" onerror="this.src='/img/items/0.png'">
        </div>
    </div>`
};

export default {
    components: { Avatar, InventoryIcon },
    template: `
    <div class="player-manager-view">
        <div class="page-header d-flex justify-content-between align-items-center">
            <h3 class="m-0 fw-bold"><i class="fa-solid fa-users me-2 text-primary"></i>{{ $t('players.title') }}</h3>
        </div>

        <div class="card mb-4 border-primary" :class="{'player-section-open': activeMenu}">
            <div class="card-header bg-primary-subtle fw-bold d-flex justify-content-between align-items-center">
                <span><i class="fa-solid fa-users me-2"></i>{{ store.lang === 'zh' ? '玩家列表（在线优先）' : 'Players (online first)' }}</span>
                <span class="badge bg-primary fs-6">{{ store.onlinePlayers.length }}<template v-if="allPlayerMeta.length > store.onlinePlayers.length"> / {{ allPlayerMeta.length }}</template></span>
            </div>
            <div class="card-body">
                <div class="mb-3">
                    <div class="input-group input-group-sm">
                        <span class="input-group-text bg-body-tertiary border-end-0"><i class="fa-solid fa-search text-muted"></i></span>
                        <input type="text" class="form-control border-start-0" :placeholder="$t('players.search_player')" v-model="onlineFilter">
                    </div>
                </div>
                <div v-if="filteredOnline.length === 0" class="text-center text-muted py-4">
                    <i class="fa-solid fa-user-slash fa-2x mb-2 opacity-25"></i>
                    <div>{{ store.lang === 'zh' ? '没有匹配的玩家' : 'No matching players' }}</div>
                </div>
                <div v-else class="row g-2">
                    <div v-for="p in filteredOnline" :key="p" class="col-12 col-sm-6 col-lg-4">
                        <div class="card player-card h-100" :class="{'menu-open': activeMenu === p, 'player-offline': !isPlayerOnline(p)}">
                            <div class="card-body p-2 d-flex align-items-center gap-2">
                                <avatar :player="p" :size="36"></avatar>
                                <div class="flex-grow-1 min-w-0">
                                    <div class="fw-bold text-truncate">{{ p }}</div>
                                    <div v-if="playerPings[p] !== undefined" class="small text-muted d-flex align-items-center gap-1">
                                        <i class="fa-solid fa-wifi" :class="pingClass(playerPings[p])" style="font-size:0.7rem"></i>
                                        <span>{{ playerPings[p] >= 0 ? playerPings[p] + 'ms' : '—' }}</span>
                                    </div>
                                    <div class="d-flex align-items-center gap-1 mt-1">
                                        <span class="badge" :class="isPlayerOnline(p) ? 'bg-success' : 'bg-secondary'" style="font-size:0.62rem;">{{ isPlayerOnline(p) ? (store.lang === 'zh' ? '在线' : 'Online') : (store.lang === 'zh' ? '离线' : 'Offline') }}</span>
                                        <span v-if="!isPlayerOnline(p) && playerLastSeen(p)" class="text-muted" style="font-size:0.64rem;">{{ formatPlayerLastSeen(playerLastSeen(p)) }}</span>
                                    </div>
                                </div>
                                <div class="dropdown">
                                    <button class="btn btn-sm btn-outline-secondary border-0 player-more-btn" @click.stop="toggleMenu(p, $event)" :title="$t('players.more_actions')">
                                        <i class="fa-solid fa-ellipsis-vertical"></i>
                                    </button>
                                    <Teleport to="body">
                                        <Transition name="scale">
                                            <ul v-if="activeMenu === p"
                                                class="dropdown-menu player-dropdown-menu shadow-lg p-1 show d-block"
                                                style="position: fixed; z-index: 2060; border-radius: 12px; min-width: 180px; max-height: calc(100vh - 40px); overflow-y: auto;"
                                                :style="{ top: menuPos.top + 'px', right: menuPos.right + 'px' }"
                                                @click="activeMenu = null">
                                                <li><a class="dropdown-item py-1.5 px-3 rounded-2 cursor-pointer" @click="openInventory(p)"><i class="fa-solid fa-box-open me-2 text-success"></i>{{ $t('players.inventory') }}</a></li>
                                                <li><a class="dropdown-item py-1.5 px-3 rounded-2 cursor-pointer" @click="openPlayerStats(p)"><i class="fa-solid fa-chart-column me-2 text-info"></i>{{ store.lang === 'zh' ? '查看统计' : 'View Stats' }}</a></li>
                                                <li v-if="isPlayerOnline(p)"><a class="dropdown-item py-1.5 px-3 rounded-2 cursor-pointer" @click="askTeleport(p)"><i class="fa-solid fa-location-dot me-2 text-primary"></i>{{ $t('players.teleport') }}</a></li>
                                                <li v-if="isPlayerOnline(p)"><a class="dropdown-item py-1.5 px-3 rounded-2 cursor-pointer" @click="askGamemode(p)"><i class="fa-solid fa-gamepad me-2 text-info"></i>{{ $t('players.gamemode') }}</a></li>
                                                <li v-if="isPlayerOnline(p)"><a class="dropdown-item py-1.5 px-3 rounded-2 cursor-pointer" @click="askGiveItem(p)"><i class="fa-solid fa-gift me-2 text-success"></i>{{ $t('players.give_item') }}</a></li>
                                                <li v-if="isPlayerOnline(p)"><a class="dropdown-item py-1.5 px-3 rounded-2 cursor-pointer" @click="askEffect(p)"><i class="fa-solid fa-flask me-2 text-purple"></i>{{ $t('players.effect') }}</a></li>
                                                <li v-if="isPlayerOnline(p)"><a class="dropdown-item py-1.5 px-3 rounded-2 cursor-pointer" @click="askExperience(p)"><i class="fa-solid fa-star me-2 text-warning"></i>{{ $t('players.experience') }}</a></li>
                                                <li v-if="isPlayerOnline(p)"><a class="dropdown-item py-1.5 px-3 rounded-2 cursor-pointer" @click="askTitle(p)"><i class="fa-solid fa-heading me-2 text-indigo"></i>{{ $t('players.title_action') }}</a></li>
                                                <li v-if="isPlayerOnline(p)"><a class="dropdown-item py-1.5 px-3 rounded-2 cursor-pointer" @click="askMessage(p)"><i class="fa-solid fa-envelope me-2 text-cyan"></i>{{ $t('players.message') }}</a></li>
                                                <li v-if="isPlayerOnline(p)"><hr class="dropdown-divider my-1 opacity-10"></li>
                                                <li v-if="isPlayerOnline(p)"><a class="dropdown-item py-1.5 px-3 rounded-2 cursor-pointer" @click="sendCmd('clear ' + p)"><i class="fa-solid fa-broom me-2 text-warning"></i>{{ $t('players.clear_inv') }}</a></li>
                                                <li v-if="isPlayerOnline(p)"><a class="dropdown-item py-1.5 px-3 rounded-2 cursor-pointer" @click="sendCmd('kill ' + p)"><i class="fa-solid fa-skull me-2 text-danger"></i>{{ $t('players.kill') }}</a></li>
                                                <li v-if="isPlayerOnline(p)"><a class="dropdown-item py-1.5 px-3 rounded-2 cursor-pointer" @click="sendCmd('spawnpoint ' + p)"><i class="fa-solid fa-house me-2 text-secondary"></i>{{ $t('players.spawnpoint') }}</a></li>
                                                <li><hr class="dropdown-divider my-1 opacity-10"></li>
                                                <li><a class="dropdown-item py-1.5 px-3 rounded-2 cursor-pointer" @click="askWhitelist(p, 'add')"><i class="fa-solid fa-shield-halved me-2 text-success"></i>{{ $t('players.whitelist_add') }}</a></li>
                                                <li><a class="dropdown-item py-1.5 px-3 rounded-2 cursor-pointer" @click="askOp(p)"><i class="fa-solid fa-crown me-2 text-warning"></i>{{ $t('players.op_give') }}</a></li>
                                                <li><a class="dropdown-item py-1.5 px-3 rounded-2 cursor-pointer" @click="askDeop(p)"><i class="fa-solid fa-crown me-2 text-secondary" style="opacity:0.5"></i>{{ $t('players.op_remove') }}</a></li>
                                                <li><hr class="dropdown-divider my-1 opacity-10"></li>
                                                <li v-if="isPlayerOnline(p)"><a class="dropdown-item py-1.5 px-3 rounded-2 text-warning cursor-pointer" @click="sendCmd('kick ' + p)"><i class="fa-solid fa-right-from-bracket me-2"></i>{{ $t('players.kick') }}</a></li>
                                                <li><a class="dropdown-item py-1.5 px-3 rounded-2 text-danger cursor-pointer" @click="askBan(p)"><i class="fa-solid fa-gavel me-2"></i>{{ $t('players.ban') }}</a></li>
                                                <li><a class="dropdown-item py-1.5 px-3 rounded-2 text-danger cursor-pointer" @click="askBanIp(p)"><i class="fa-solid fa-network-wired me-2"></i>{{ $t('players.ban_ip') }}</a></li>
                                            </ul>
                                        </Transition>
                                    </Teleport>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>

        <div class="card">
            <div class="card-header bg-body-tertiary py-2 px-3">
                <ul class="nav nav-tabs card-header-tabs flex-nowrap overflow-x-auto no-scrollbar pb-1" style="margin: -0.5rem -0.75rem; padding: 0.5rem 0.75rem; -webkit-overflow-scrolling: touch;">
                    <li class="nav-item flex-shrink-0">
                        <a class="nav-link text-nowrap d-flex align-items-center" :class="{active: listType==='whitelist'}" @click="listType='whitelist'; loadLists()">
                            <i class="fa-solid fa-shield-halved me-1.5"></i><span>{{ $t('players.whitelist') }}</span>
                            <span v-if="listType==='whitelist'" class="badge bg-secondary ms-1.5">{{ listData.length }}</span>
                        </a>
                    </li>
                    <li class="nav-item flex-shrink-0">
                        <a class="nav-link text-nowrap d-flex align-items-center" :class="{active: listType==='ops'}" @click="listType='ops'; loadLists()">
                            <i class="fa-solid fa-crown me-1.5"></i><span>{{ $t('players.ops') }}</span>
                            <span v-if="listType==='ops'" class="badge bg-secondary ms-1.5">{{ listData.length }}</span>
                        </a>
                    </li>
                    <li class="nav-item flex-shrink-0">
                        <a class="nav-link text-nowrap d-flex align-items-center" :class="{active: listType==='banned-players'}" @click="listType='banned-players'; loadLists()">
                            <i class="fa-solid fa-ban me-1.5"></i><span>{{ $t('players.bans') }}</span>
                            <span v-if="listType==='banned-players'" class="badge bg-secondary ms-1.5">{{ listData.length }}</span>
                        </a>
                    </li>
                </ul>
            </div>
            <div class="card-body">
                <div class="d-flex flex-column flex-md-row gap-2 mb-3">
                    <div class="input-group input-group-sm flex-grow-1">
                        <span class="input-group-text bg-body-tertiary border-end-0"><i class="fa-solid fa-search text-muted"></i></span>
                        <input type="text" class="form-control border-start-0" :placeholder="$t('players.search_player')" v-model="listFilter">
                    </div>
                    <div class="input-group input-group-sm flex-shrink-0" style="max-width: 100%; width: auto;">
                        <input type="text" class="form-control" v-model="newPlayerName" :placeholder="$t('common.player_name')" @keyup.enter="modifyList('add')">
                        <button class="btn btn-outline-success" @click="modifyList('add')"><i class="fa-solid fa-plus me-1"></i>{{ $t('common.add') }}</button>
                    </div>
                </div>
                <div v-if="filteredList.length === 0" class="text-center text-muted py-3">
                    <i class="fa-solid fa-inbox fa-2x mb-2 opacity-25"></i>
                    <div>{{ $t('players.empty') }}</div>
                </div>
                <div v-else class="row g-2">
                    <div v-for="p in filteredList" :key="p.name || p" class="col-12 col-sm-6 col-lg-4">
                        <div class="card player-card h-100">
                            <div class="card-body p-2 d-flex align-items-center gap-2">
                                <avatar :player="p.name || p" :size="32"></avatar>
                                <div class="flex-grow-1 min-w-0">
                                    <div class="fw-bold text-truncate">{{ p.name || p }}</div>
                                    <div v-if="listType==='banned-players'" class="small text-muted text-truncate">
                                        <span v-if="p.reason">{{ p.reason }}</span>
                                        <span v-else class="opacity-50">-</span>
                                        <span v-if="p.expires" class="ms-1">({{ p.expires === 'forever' ? $t('players.permanent') : p.expires }})</span>
                                    </div>
                                </div>
                                <button class="btn btn-sm btn-outline-danger border-0 flex-shrink-0" @click="removeListUser(p.name||p)" :title="$t('common.remove')">
                                    <i class="fa-solid fa-trash"></i>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>

        <!-- 移动端专属：玩家操作对话框/面板 (兼容二级弹窗) -->
        <Teleport to="body">
            <Transition name="fade">
                <div v-if="mobileActionPlayer" class="modal-backdrop fade show" style="z-index: 2050; background: rgba(0,0,0,0.6); backdrop-filter: blur(2px);"></div>
            </Transition>
            <Transition name="scale">
                <div v-if="mobileActionPlayer" class="modal show d-block" @click.self="mobileActionPlayer = null" style="z-index: 2060;">
                    <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable" style="max-width: 480px;">
                        <div class="modal-content shadow-lg border-0 rounded-4 overflow-hidden" style="background: var(--c-surface); color: var(--c-text-primary); border: 1px solid var(--c-border);">
                            <div class="modal-header border-bottom py-3 px-4 d-flex justify-content-between align-items-center bg-body-tertiary">
                                <div class="d-flex align-items-center gap-2.5 min-w-0">
                                    <avatar :player="mobileActionPlayer" :size="34"></avatar>
                                    <h5 class="modal-title fw-bold m-0 text-truncate">{{ mobileActionPlayer }}</h5>
                                </div>
                                <button type="button" class="btn-close" @click="mobileActionPlayer = null"></button>
                            </div>
                            <div class="modal-body p-3 overflow-auto custom-scrollbar" style="max-height: 70vh;">
                                <div class="text-uppercase text-muted fw-bold small mb-2" style="font-size: 0.7rem; letter-spacing: 0.05em;">{{ $t('players.mobile_general') }}</div>
                                <div class="row g-2 mb-3">
                                    <div class="col-6">
                                        <button class="btn btn-outline-secondary w-100 py-2 d-flex align-items-center justify-content-start gap-2 rounded-3 text-start small fw-semibold"
                                            @click="handleMobileAction(() => openInventory(mobileActionPlayer))">
                                            <i class="fa-solid fa-box-open text-success fa-lg"></i>
                                            <span class="text-truncate">{{ $t('players.inventory') }}</span>
                                        </button>
                                    </div>
                                    <div class="col-6">
                                        <button class="btn btn-outline-secondary w-100 py-2 d-flex align-items-center justify-content-start gap-2 rounded-3 text-start small fw-semibold"
                                            @click="handleMobileAction(() => openPlayerStats(mobileActionPlayer))">
                                            <i class="fa-solid fa-chart-column text-info fa-lg"></i>
                                            <span class="text-truncate">{{ store.lang === 'zh' ? '查看统计' : 'View Stats' }}</span>
                                        </button>
                                    </div>
                                    <template v-if="isPlayerOnline(mobileActionPlayer)">
                                        <div class="col-6">
                                            <button class="btn btn-outline-secondary w-100 py-2 d-flex align-items-center justify-content-start gap-2 rounded-3 text-start small fw-semibold"
                                                @click="handleMobileAction(() => askTeleport(mobileActionPlayer))">
                                                <i class="fa-solid fa-location-dot text-primary fa-lg"></i>
                                                <span class="text-truncate">{{ $t('players.teleport') }}</span>
                                            </button>
                                        </div>
                                        <div class="col-6">
                                            <button class="btn btn-outline-secondary w-100 py-2 d-flex align-items-center justify-content-start gap-2 rounded-3 text-start small fw-semibold"
                                                @click="handleMobileAction(() => askGamemode(mobileActionPlayer))">
                                                <i class="fa-solid fa-gamepad text-info fa-lg"></i>
                                                <span class="text-truncate">{{ $t('players.gamemode') }}</span>
                                            </button>
                                        </div>
                                        <div class="col-6">
                                            <button class="btn btn-outline-secondary w-100 py-2 d-flex align-items-center justify-content-start gap-2 rounded-3 text-start small fw-semibold"
                                                @click="handleMobileAction(() => askGiveItem(mobileActionPlayer))">
                                                <i class="fa-solid fa-gift text-success fa-lg"></i>
                                                <span class="text-truncate">{{ $t('players.give_item') }}</span>
                                            </button>
                                        </div>
                                        <div class="col-6">
                                            <button class="btn btn-outline-secondary w-100 py-2 d-flex align-items-center justify-content-start gap-2 rounded-3 text-start small fw-semibold"
                                                @click="handleMobileAction(() => askEffect(mobileActionPlayer))">
                                                <i class="fa-solid fa-flask fa-lg" style="color: #a855f7;"></i>
                                                <span class="text-truncate">{{ $t('players.effect') }}</span>
                                            </button>
                                        </div>
                                        <div class="col-6">
                                            <button class="btn btn-outline-secondary w-100 py-2 d-flex align-items-center justify-content-start gap-2 rounded-3 text-start small fw-semibold"
                                                @click="handleMobileAction(() => askExperience(mobileActionPlayer))">
                                                <i class="fa-solid fa-star text-warning fa-lg"></i>
                                                <span class="text-truncate">{{ $t('players.experience') }}</span>
                                            </button>
                                        </div>
                                        <div class="col-6">
                                            <button class="btn btn-outline-secondary w-100 py-2 d-flex align-items-center justify-content-start gap-2 rounded-3 text-start small fw-semibold"
                                                @click="handleMobileAction(() => askTitle(mobileActionPlayer))">
                                                <i class="fa-solid fa-heading text-primary fa-lg"></i>
                                                <span class="text-truncate">{{ $t('players.title_action') }}</span>
                                            </button>
                                        </div>
                                        <div class="col-6">
                                            <button class="btn btn-outline-secondary w-100 py-2 d-flex align-items-center justify-content-start gap-2 rounded-3 text-start small fw-semibold"
                                                @click="handleMobileAction(() => askMessage(mobileActionPlayer))">
                                                <i class="fa-solid fa-envelope text-info fa-lg"></i>
                                                <span class="text-truncate">{{ $t('players.message') }}</span>
                                            </button>
                                        </div>
                                    </template>
                                </div>

                                <div class="text-uppercase text-muted fw-bold small mb-2" style="font-size: 0.7rem; letter-spacing: 0.05em;">{{ $t('players.mobile_quick_commands') }}</div>
                                <div class="d-flex flex-wrap gap-2 mb-3">
                                    <button v-if="isPlayerOnline(mobileActionPlayer)" class="btn btn-sm btn-outline-secondary" @click="handleMobileAction(() => sendCmd('clear ' + mobileActionPlayer))">
                                        <i class="fa-solid fa-broom me-1 text-warning"></i>{{ $t('players.clear_inv') }}
                                    </button>
                                    <button v-if="isPlayerOnline(mobileActionPlayer)" class="btn btn-sm btn-outline-secondary" @click="handleMobileAction(() => sendCmd('kill ' + mobileActionPlayer))">
                                        <i class="fa-solid fa-skull me-1 text-danger"></i>{{ $t('players.kill') }}
                                    </button>
                                    <button v-if="isPlayerOnline(mobileActionPlayer)" class="btn btn-sm btn-outline-secondary" @click="handleMobileAction(() => sendCmd('spawnpoint ' + mobileActionPlayer))">
                                        <i class="fa-solid fa-house me-1 text-secondary"></i>{{ $t('players.spawnpoint') }}
                                    </button>
                                    <button class="btn btn-sm btn-outline-secondary" @click="handleMobileAction(() => askWhitelist(mobileActionPlayer, 'add'))">
                                        <i class="fa-solid fa-shield-halved me-1 text-success"></i>{{ $t('players.whitelist_add') }}
                                    </button>
                                    <button class="btn btn-sm btn-outline-secondary" @click="handleMobileAction(() => askOp(mobileActionPlayer))">
                                        <i class="fa-solid fa-crown me-1 text-warning"></i>{{ $t('players.op_give') }}
                                    </button>
                                    <button class="btn btn-sm btn-outline-secondary" @click="handleMobileAction(() => askDeop(mobileActionPlayer))">
                                        <i class="fa-solid fa-crown me-1 text-secondary" style="opacity: 0.5;"></i>{{ $t('players.op_remove') }}
                                    </button>
                                </div>

                                <div class="text-uppercase text-danger fw-bold small mb-2" style="font-size: 0.7rem; letter-spacing: 0.05em;">{{ $t('players.mobile_danger') }}</div>
                                <div class="d-flex flex-wrap gap-2">
                                    <button v-if="isPlayerOnline(mobileActionPlayer)" class="btn btn-sm btn-outline-warning" @click="handleMobileAction(() => sendCmd('kick ' + mobileActionPlayer))">
                                        <i class="fa-solid fa-right-from-bracket me-1"></i>{{ $t('players.kick') }}
                                    </button>
                                    <button class="btn btn-sm btn-outline-danger" @click="handleMobileAction(() => askBan(mobileActionPlayer))">
                                        <i class="fa-solid fa-gavel me-1"></i>{{ $t('players.ban') }}
                                    </button>
                                    <button class="btn btn-sm btn-outline-danger" @click="handleMobileAction(() => askBanIp(mobileActionPlayer))">
                                        <i class="fa-solid fa-network-wired me-1"></i>{{ $t('players.ban_ip') }}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </Transition>
        </Teleport>

        <!-- MC 创造模式物品给予弹窗 -->
        <Teleport to="body">
            <Transition name="modal-fade">
                <div class="modal fade show" v-if="showGiveModal" style="display: block; z-index: 1050;">
                    <div class="modal-backdrop fade show" @click="closeGiveModal" style="z-index: -1;"></div>
                    <div class="modal-dialog modal-dialog-centered modal-lg">
                        <div class="modal-content border-0 shadow-lg" style="border-radius: 16px; overflow: hidden;">
                            <div class="modal-header border-bottom pb-3 pt-3 px-4 d-flex justify-content-between align-items-center">
                                <h5 class="modal-title fw-bold text-body">
                                    <i class="fa-solid fa-gift me-2 text-primary"></i>
                                    <span>{{ $t('players.give_item') }}: {{ targetPlayer }}</span>
                                </h5>
                                <button type="button" class="btn-close" @click="closeGiveModal"></button>
                            </div>
                            <div class="modal-body px-4 py-3">
                                <!-- 搜索与分类页签 -->
                                <div class="mb-3">
                                    <div class="position-relative">
                                        <i class="fa-solid fa-magnifying-glass position-absolute text-muted" style="left: 14px; top: 50%; transform: translateY(-50%); z-index: 10;"></i>
                                        <input type="text" class="form-control ps-5 py-2 rounded-pill" :placeholder="$t('players.search_item_placeholder')" v-model="itemSearchQuery">
                                    </div>
                                </div>

                                <!-- 网格物品槽区域 -->
                                <div class="mc-slots-container mb-3">
                                    <div class="mc-slots-grid">
                                        <div v-for="item in filteredItems" :key="item.no" 
                                             class="mc-item-slot" 
                                             :class="{active: selectedItem && selectedItem.id === item.id}"
                                             @click="selectItem(item)">
                                            <inventory-icon :item="item" :icon="'/img/items/' + item.no + '.png'" :is-block="isBlockItem(item)"></inventory-icon>
                                            <div class="mc-item-tooltip">
                                                <div class="fw-bold">{{ store.lang === 'zh' ? item.namecn : item.nameen }}</div>
                                                <div class="small text-muted" style="font-size:0.7rem; margin-bottom: 2px;">{{ store.lang === 'zh' ? item.nameen : item.namecn }}</div>
                                                <small class="text-primary">{{ item.id }}</small>
                                            </div>
                                        </div>
                                        
                                        <!-- 空白网格填充 -->
                                        <div v-for="n in emptySlotsCount" :key="'empty-'+n" class="mc-item-slot empty"></div>
                                    </div>
                                </div>

                                <!-- 额外参数配置 (附魔书、药水、装备附魔、玩家头颅) -->
                                <div v-if="selectedItem && (selectedItem.id === 'minecraft:enchanted_book' || ['minecraft:potion', 'minecraft:splash_potion', 'minecraft:lingering_potion'].includes(selectedItem.id) || isEnchantable || selectedItem.id === 'minecraft:player_head')" 
                                     class="p-3 rounded-3 mb-3 border" style="background: rgba(var(--c-primary-rgb), 0.03); border-color: rgba(var(--c-primary-rgb), 0.15) !important;">
                                    
                                    <!-- 玩家头颅配置 -->
                                    <div v-if="selectedItem.id === 'minecraft:player_head'" class="row g-2 align-items-center">
                                        <div class="col-12">
                                            <label class="form-label small fw-bold text-muted mb-1">{{ $t('players.skin_owner_label') }}</label>
                                            <input type="text" class="form-control form-control-sm" :placeholder="$t('players.skin_owner_placeholder')" v-model="skullOwner">
                                        </div>
                                    </div>

                                    <!-- 普通装备附魔开关 -->
                                    <div v-if="isEnchantable && selectedItem.id !== 'minecraft:enchanted_book'" class="form-check form-switch mb-2">
                                        <input class="form-check-input" type="checkbox" role="switch" id="attachEnchantSwitch" v-model="attachEnchantment">
                                        <label class="form-check-label small fw-bold text-muted" for="attachEnchantSwitch">{{ $t('players.attach_enchant') }}</label>
                                    </div>

                                    <!-- 附魔配置 (附魔书，或装备启用了附加附魔) -->
                                    <div v-if="selectedItem.id === 'minecraft:enchanted_book' || (isEnchantable && attachEnchantment && selectedItem.id !== 'minecraft:enchanted_book')" class="row g-2 align-items-center">
                                        <div class="col-sm-6">
                                            <label class="form-label small fw-bold text-muted mb-1">{{ $t('players.select_enchant') }}</label>
                                            <select class="form-select form-select-sm" v-model="selectedEnchantment">
                                                <option v-for="ench in ENCHANTMENTS" :key="ench.id" :value="ench.id">
                                                    {{ store.lang === 'zh' ? ench.namecn : ench.nameen }} ({{ ench.id.split(':')[1] }})
                                                </option>
                                            </select>
                                        </div>
                                        <div class="col-sm-6">
                                            <label class="form-label small fw-bold text-muted mb-1">{{ $t('players.select_enchant_level') }}</label>
                                            <select class="form-select form-select-sm" v-model="enchantmentLevel">
                                                <option v-for="lvl in currentEnchantmentLevels" :key="lvl" :value="lvl">
                                                    {{ $t('players.level_option', { roman: romanize(lvl), level: lvl }) }}
                                                </option>
                                            </select>
                                        </div>
                                    </div>

                                    <!-- 药水配置 -->
                                    <div v-if="['minecraft:potion', 'minecraft:splash_potion', 'minecraft:lingering_potion'].includes(selectedItem.id)" class="row g-2 align-items-center">
                                        <div class="col-sm-6">
                                            <label class="form-label small fw-bold text-muted mb-1">{{ $t('players.select_potion_effect') }}</label>
                                            <select class="form-select form-select-sm" v-model="selectedPotionEffect">
                                                <option v-for="eff in POTION_EFFECTS" :key="eff.id" :value="eff.id">
                                                    {{ store.lang === 'zh' ? eff.namecn : eff.nameen }}
                                                </option>
                                            </select>
                                        </div>
                                        <div class="col-sm-6">
                                            <label class="form-label small fw-bold text-muted mb-1">{{ $t('players.select_potion_variant') }}</label>
                                            <select class="form-select form-select-sm" v-model="selectedPotionVariant">
                                                <option v-for="v in currentPotionVariants" :key="v.id" :value="v.id">
                                                    {{ store.lang === 'zh' ? v.namecn : v.nameen }}
                                                </option>
                                            </select>
                                        </div>
                                    </div>
                                </div>

                                <!-- 当前选中物品详细信息及自定义输入 -->
                                <div class="mc-selection-details p-3 rounded-3 mb-3 d-flex flex-column flex-sm-row align-items-center justify-content-between gap-3">
                                    <div class="d-flex align-items-center gap-3 min-w-0 w-100">
                                        <div class="mc-selected-icon-box">
                                            <inventory-icon v-if="selectedItem && selectedItem.no !== 'custom'" :item="selectedItem" :icon="'/img/items/' + selectedItem.no + '.png'" :is-block="isBlockItem(selectedItem)"></inventory-icon>
                                            <span v-else class="fs-3">❓</span>
                                        </div>
                                        <div class="min-w-0">
                                            <label class="form-label small fw-bold text-muted mb-1">{{ $t('players.selected_item') }}</label>
                                            <div class="fw-bold text-body text-truncate">{{ selectedItem ? (store.lang === 'zh' ? selectedItem.namecn : selectedItem.nameen) : $t('players.no_selection') }}</div>
                                            <div class="text-muted small text-truncate" style="font-family: monospace; font-size: 0.72rem;">{{ selectedItem ? selectedItem.id : 'None' }}</div>
                                        </div>
                                    </div>
                                    
                                    <div class="d-flex flex-column gap-1 w-100" style="max-width: 320px;">
                                        <label class="form-label small fw-bold text-muted mb-0">{{ $t('players.custom_item_id_label') }}</label>
                                        <input type="text" class="form-control form-control-sm" placeholder="e.g. minecraft:beacon" v-model="customItemId" @input="onCustomIdInput">
                                    </div>
                                </div>

                                <!-- 数量选择器 -->
                                <div class="row align-items-center g-3">
                                    <div class="col-sm-7">
                                        <div class="d-flex align-items-center gap-3">
                                            <label class="form-label small fw-bold text-muted mb-0" style="white-space: nowrap;">{{ $t('players.quantity_label') }}</label>
                                            <input type="range" class="form-range flex-grow-1" min="1" max="64" v-model.number="giveQuantity">
                                            <input type="number" class="form-control form-control-sm text-center fw-bold" style="width: 75px;" min="1" max="999" v-model.number="giveQuantity">
                                        </div>
                                    </div>
                                    <div class="col-sm-5">
                                        <div class="d-flex gap-1 justify-content-sm-end">
                                            <button class="btn btn-sm btn-outline-secondary" style="min-width: 56px;" @click="giveQuantity = 1">1 {{ $t('players.qty_unit') }}</button>
                                            <button class="btn btn-sm btn-outline-secondary" style="min-width: 56px;" @click="giveQuantity = 16">16 {{ $t('players.qty_unit') }}</button>
                                            <button class="btn btn-sm btn-outline-secondary" style="min-width: 56px;" @click="giveQuantity = 64">64 {{ $t('players.qty_unit') }}</button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                            <div class="modal-footer border-top pt-3 px-4 pb-4">
                                <button class="btn btn-outline-secondary rounded-pill px-4" @click="closeGiveModal">{{ $t('common.cancel') }}</button>
                                <button class="btn btn-primary rounded-pill px-4 fw-bold shadow" @click="confirmGiveItem" :disabled="!selectedItem || !giveQuantity">
                                    <i class="fa-solid fa-circle-check me-1"></i> {{ $t('players.give_item') }}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </Transition>
        </Teleport>

        <!-- 玩家原版统计信息弹窗 -->
        <Teleport to="body">
            <Transition name="modal-fade">
                <div class="modal fade show" v-if="showStatsModal" style="display: block; z-index: 1050;">
                    <div class="modal-backdrop fade show" @click="closePlayerStats" style="z-index: -1;"></div>
                    <div class="modal-dialog modal-dialog-centered modal-xl">
                        <div class="modal-content border-0 shadow-lg" style="border-radius: 16px; overflow: hidden;">
                            <div class="modal-header border-bottom pb-3 pt-3 px-4 d-flex justify-content-between align-items-center">
                                <h5 class="modal-title fw-bold text-body d-flex align-items-center flex-wrap gap-2">
                                    <span><i class="fa-solid fa-chart-column me-2 text-info"></i>{{ store.lang === 'zh' ? '玩家统计' : 'Player Statistics' }}: {{ statsTarget }}</span>
                                    <span class="badge" :class="isPlayerOnline(statsTarget) ? 'bg-success' : 'bg-secondary'">{{ isPlayerOnline(statsTarget) ? (store.lang === 'zh' ? '在线' : 'Online') : (store.lang === 'zh' ? '离线' : 'Offline') }}</span>
                                </h5>
                                <div class="d-flex align-items-center gap-2">
                                    <button class="btn btn-sm btn-outline-secondary" :title="store.lang === 'zh' ? '刷新' : 'Refresh'" @click="refreshPlayerStats" :disabled="statsLoading">
                                        <i class="fa-solid fa-rotate" :class="{ 'fa-spin': statsLoading }"></i>
                                    </button>
                                    <button type="button" class="btn-close" @click="closePlayerStats"></button>
                                </div>
                            </div>
                            <div class="modal-body px-4 py-3">
                                <div v-if="statsLoading" class="text-center py-5 text-muted">
                                    <i class="fa-solid fa-spinner fa-spin fa-2x mb-2"></i>
                                    <div>{{ store.lang === 'zh' ? '正在读取原版统计文件...' : 'Loading Minecraft statistics...' }}</div>
                                </div>
                                <div v-else-if="statsError" class="alert alert-warning mb-0">
                                    <i class="fa-solid fa-triangle-exclamation me-1"></i>{{ statsError }}
                                </div>
                                <template v-else>
                                    <div class="small text-muted mb-3 d-flex flex-wrap gap-3 align-items-center">
                                        <avatar :player="statsTarget" :size="30"></avatar>
                                        <span v-if="statsMeta.updatedAt">{{ store.lang === 'zh' ? '统计文件更新时间' : 'Stats file updated' }}: <b class="text-body">{{ formatPlayerLastSeen(statsMeta.updatedAt) }}</b></span>
                                        <span class="opacity-75">{{ store.lang === 'zh' ? '数据来自原版 world/players/stats，服务器保存时刷新' : 'From vanilla player stats JSON (refreshed on world save)' }}</span>
                                    </div>
                                    <div class="player-stats-summary">
                                        <div v-for="s in statsSummary" :key="s.label" class="player-stat-card">
                                            <div class="player-stat-icon"><i class="fa-solid" :class="s.icon"></i></div>
                                            <div class="min-w-0">
                                                <div class="player-stat-label">{{ s.label }}</div>
                                                <div class="player-stat-value">{{ s.value }}</div>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="player-stats-tabs">
                                        <button v-for="cat in statsCategories" :key="cat.key" class="player-stats-tab" :class="{ active: statsCategory === cat.key }" @click="statsCategory = cat.key">
                                            <i class="fa-solid" :class="cat.icon"></i>
                                            <span>{{ store.lang === 'zh' ? cat.zh : cat.en }}</span>
                                            <span class="badge bg-secondary-subtle text-secondary">{{ cat.count }}</span>
                                        </button>
                                    </div>
                                    <div class="mb-3">
                                        <div class="position-relative">
                                            <i class="fa-solid fa-magnifying-glass position-absolute text-muted" style="left: 12px; top: 50%; transform: translateY(-50%);"></i>
                                            <input type="text" class="form-control form-control-sm ps-5" :placeholder="store.lang === 'zh' ? '搜索统计项...' : 'Search statistics...'" v-model="statsSearch">
                                        </div>
                                    </div>
                                    <div v-if="currentStatsEntries.length === 0" class="text-center text-muted py-4 small">
                                        {{ store.lang === 'zh' ? '该分类暂无统计数据' : 'No statistics in this category' }}
                                    </div>
                                    <div v-else class="player-stats-list">
                                        <div v-for="entry in currentStatsEntries" :key="entry.id" class="player-stat-row">
                                            <div class="stat-icon-box">
                                                <img v-if="statsEntryIcon(entry.id)" :src="statsEntryIcon(entry.id)" onerror="this.style.display='none'">
                                                <i v-else class="fa-solid" :class="statsEntryFallbackIcon(statsCategory)"></i>
                                            </div>
                                            <div class="stat-name" :title="entry.id">{{ statsEntryName(statsCategory, entry.id) }}</div>
                                            <div class="stat-value">{{ formatStatValue(statsCategory, entry.id, entry.value) }}</div>
                                        </div>
                                    </div>
                                </template>
                            </div>
                        </div>
                    </div>
                </div>
            </Transition>
        </Teleport>

        <!-- 玩家背包查看弹窗（在线 RCON 实时读取 / 离线存档回退） -->
        <Teleport to="body">
            <Transition name="modal-fade">
                <div class="modal fade show" v-if="showInventoryModal" style="display: block; z-index: 1050;">
                    <div class="modal-backdrop fade show" @click="closeInventory" style="z-index: -1;"></div>
                    <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable inv-inventory-dialog">
                        <div class="modal-content border-0 shadow-lg inv-inventory-content">
                            <div class="modal-header border-bottom d-flex justify-content-between align-items-center inv-inventory-header">
                                <h5 class="modal-title fw-bold text-body d-flex align-items-center flex-wrap gap-2">
                                    <span><i class="fa-solid fa-box-open me-2 text-success"></i>{{ $t('players.inventory') }}: {{ inventoryTarget }}</span>
                                    <span v-if="inventoryMeta.live" class="badge bg-success">{{ store.lang === 'zh' ? '实时在线' : 'Live' }}</span>
                                    <span v-else-if="inventoryMeta.source === 'file' && !inventoryLoading" class="badge bg-secondary">{{ store.lang === 'zh' ? '上次存档' : 'Saved' }}</span>
                                </h5>
                                <div class="d-flex align-items-center gap-2">
                                    <button class="btn btn-sm btn-outline-secondary" :title="store.lang === 'zh' ? '刷新' : 'Refresh'" @click="refreshInventory" :disabled="inventoryLoading">
                                        <i class="fa-solid fa-rotate" :class="{ 'fa-spin': inventoryLoading }"></i>
                                    </button>
                                    <button type="button" class="btn-close" @click="closeInventory"></button>
                                </div>
                            </div>
                            <div class="modal-body inv-inventory-body">
                                <div v-if="inventoryLoading" class="text-center py-5 text-muted">
                                    <i class="fa-solid fa-spinner fa-spin fa-2x mb-2"></i>
                                    <div>{{ store.lang === 'zh' ? '正在读取玩家背包...' : 'Loading inventory...' }}</div>
                                </div>
                                <div v-else-if="inventoryError" class="alert alert-danger mb-0">
                                    <i class="fa-solid fa-triangle-exclamation me-1"></i>{{ inventoryError }}
                                </div>
                                <template v-else>
                                    <div v-if="inventoryMeta.warning" class="alert alert-warning py-2 small mb-3">
                                        <i class="fa-solid fa-circle-info me-1"></i>{{ inventoryMeta.warning }}
                                    </div>
                                    <div class="d-flex flex-wrap align-items-center gap-3 mb-2 inventory-summary-row">
                                        <avatar :player="inventoryTarget" :size="36"></avatar>
                                        <div class="small text-muted d-flex flex-wrap gap-3">
                                            <span>{{ $t('players.total_items') }}: <b class="text-body">{{ inventoryTotalCount }}</b></span>
                                            <span>{{ $t('players.unique_items') }}: <b class="text-body">{{ inventoryUniqueCount }}</b></span>
                                            <span v-if="inventoryMeta.selectedSlot !== null && inventoryMeta.selectedSlot !== undefined">{{ store.lang === 'zh' ? '当前快捷栏' : 'Selected slot' }}: <b class="text-body">{{ inventoryMeta.selectedSlot + 1 }}</b></span>
                                        </div>
                                    </div>
                                    <div class="inv-top-area mb-2">
                                        <div class="inv-equip-row">
                                            <div class="inv-armor-block">
                                                <div class="inv-armor-column">
                                                    <div v-for="s in inventoryArmorSlots" :key="s.slot" class="inventory-slot armor-slot" :class="{ 'has-item': !!s.item }" @mouseenter="showItemTooltip($event, s.item)" @mousemove="moveItemTooltip" @mouseleave="hideItemTooltip">
                                                        <div v-if="s.item" class="inventory-item">
                                                            <inventory-icon :item="s.item" :icon="inventoryIcon(s.item)" :is-block="isBlockItem(s.item)"></inventory-icon>
                                                            <span v-if="s.item.count > 1" class="inventory-item-count">{{ s.item.count }}</span>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                            <div class="inv-player-stage">
                                                <div class="inv-skin-rotor">
                                                    <div class="inv-skin-model" :class="{ 'is-legacy': skinIsLegacy }" :style="{ '--skin-url': 'url(' + inventorySkinUrl + ')' }">
                                                        <div v-for="part in skinParts" :key="part.name" class="inv-skin-box" :class="'part-' + part.name" :style="part.style">
                                                            <div v-for="f in part.faces" :key="f.face" class="inv-skin-face" :class="'face-' + f.face" :style="f.style"></div>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                            <div class="inv-offhand-block">
                                                <div class="inventory-slot armor-slot" :class="{ 'has-item': !!inventoryOffhandItem }" @mouseenter="showItemTooltip($event, inventoryOffhandItem)" @mousemove="moveItemTooltip" @mouseleave="hideItemTooltip">
                                                    <div v-if="inventoryOffhandItem" class="inventory-item">
                                                        <inventory-icon :item="inventoryOffhandItem" :icon="inventoryIcon(inventoryOffhandItem)" :is-block="isBlockItem(inventoryOffhandItem)"></inventory-icon>
                                                        <span v-if="inventoryOffhandItem.count > 1" class="inventory-item-count">{{ inventoryOffhandItem.count }}</span>
                                                    </div>
                                                </div>
                                            </div>
                                            <div class="inv-equip-info">
                                                <div class="inv-info-row">
                                                    <span class="inv-info-label"><i class="fa-solid fa-heart text-danger me-1"></i>{{ store.lang === 'zh' ? '生命' : 'Health' }}</span>
                                                    <span class="inv-info-value">{{ inventoryHealthText }}</span>
                                                </div>
                                                <div class="inv-info-row">
                                                    <span class="inv-info-label"><i class="fa-solid fa-drumstick-bite text-warning me-1"></i>{{ store.lang === 'zh' ? '饥饿' : 'Hunger' }}</span>
                                                    <span class="inv-info-value">{{ inventoryFoodText }}</span>
                                                </div>
                                                <div class="inv-info-row">
                                                    <span class="inv-info-label"><i class="fa-solid fa-location-dot text-info me-1"></i>{{ store.lang === 'zh' ? '坐标' : 'Coords' }}</span>
                                                    <span class="inv-info-value mono">{{ inventoryPositionText }}</span>
                                                </div>
                                                <div class="inv-info-row">
                                                    <span class="inv-info-label"><i class="fa-solid fa-clock text-secondary me-1"></i>{{ store.lang === 'zh' ? '上次活跃' : 'Last Seen' }}</span>
                                                    <span class="inv-info-value">{{ inventoryLastActiveText }}</span>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="small text-muted fw-bold mb-1 inv-grid-title">{{ store.lang === 'zh' ? '主背包' : 'Inventory' }}</div>
                                    <div class="inventory-grid mb-2">
                                        <div v-for="s in inventoryMainSlots" :key="s.slot" class="inventory-slot" :class="{ 'has-item': !!s.item }" @mouseenter="showItemTooltip($event, s.item)" @mousemove="moveItemTooltip" @mouseleave="hideItemTooltip">
                                            <div v-if="s.item" class="inventory-item">
                                                <inventory-icon :item="s.item" :icon="inventoryIcon(s.item)" :is-block="isBlockItem(s.item)"></inventory-icon>
                                                <span v-if="s.item.count > 1" class="inventory-item-count">{{ s.item.count }}</span>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="small text-muted fw-bold mb-1 inv-grid-title">{{ $t('players.hotbar') }}</div>
                                    <div class="inventory-grid hotbar-grid">
                                        <div v-for="s in inventoryHotbarSlots" :key="s.slot" class="inventory-slot" :class="{ 'has-item': !!s.item }" :style="inventoryMeta.selectedSlot === s.slot ? 'border-color: var(--c-primary); box-shadow: 0 0 0 2px rgba(var(--c-primary-rgb), 0.35);' : ''" @mouseenter="showItemTooltip($event, s.item)" @mousemove="moveItemTooltip" @mouseleave="hideItemTooltip">
                                            <div v-if="s.item" class="inventory-item">
                                                <inventory-icon :item="s.item" :icon="inventoryIcon(s.item)" :is-block="isBlockItem(s.item)"></inventory-icon>
                                                <span v-if="s.item.count > 1" class="inventory-item-count">{{ s.item.count }}</span>
                                            </div>
                                        </div>
                                    </div>
                                    <div v-if="inventoryTotalCount === 0" class="text-center text-muted small mt-3">{{ store.lang === 'zh' ? '背包为空' : 'Inventory is empty' }}</div>
                                </template>
                            </div>
                        </div>
                    </div>
                </div>
            </Transition>
        </Teleport>

        <!-- 物品悬浮气泡提示（MC 风格） -->
        <Teleport to="body">
            <div v-if="invTooltip.visible && invTooltip.item" ref="invTooltipEl" class="mc-inv-tooltip" :style="{ left: invTooltip.x + 'px', top: invTooltip.y + 'px' }">
                <div class="mc-tip-name" :class="{ 'is-enchanted': invTooltip.item.enchantments && invTooltip.item.enchantments.length }">{{ inventoryItemName(invTooltip.item) }}</div>
                <div class="mc-tip-id">{{ invTooltip.item.id }}</div>
                <div v-if="invTooltip.item.enchantments && invTooltip.item.enchantments.length" class="mc-tip-section">
                    <div v-for="e in invTooltip.item.enchantments" :key="e.id" class="mc-tip-ench">{{ enchantDisplayName(e.id) }} {{ romanize(Math.max(1, Number(e.lvl) || 1)) }}</div>
                </div>
                <div v-if="invTooltip.item.attributes && invTooltip.item.attributes.length" class="mc-tip-section">
                    <div v-for="(a, i) in invTooltip.item.attributes" :key="'attr' + i" class="mc-tip-attr">{{ attributeDisplay(a) }}</div>
                </div>
                <div v-if="invTooltip.item.potion" class="mc-tip-section">
                    <div v-if="invTooltip.item.potion.potion" class="mc-tip-effect">{{ potionDisplayName(invTooltip.item.potion.potion) }}</div>
                    <div v-for="(ef, i) in invTooltip.item.potion.customEffects" :key="'ef' + i" class="mc-tip-effect">{{ effectDisplayLine(ef) }}</div>
                </div>
                <div v-if="invTooltip.item.food" class="mc-tip-attr">{{ store.lang === 'zh' ? '食物' : 'Food' }}: +{{ invTooltip.item.food.nutrition }} / {{ invTooltip.item.food.saturation }}</div>
                <div v-if="invTooltip.item.unbreakable" class="mc-tip-unbreakable">{{ store.lang === 'zh' ? '不可破坏' : 'Unbreakable' }}</div>
                <div v-if="Number(invTooltip.item.damage) > 0" class="mc-tip-durability">{{ durabilityText(invTooltip.item) }}</div>
                <div v-for="(line, i) in (invTooltip.item.lore || [])" :key="'lore' + i" class="mc-tip-lore">{{ line }}</div>
                <div class="mc-tip-footer">{{ store.lang === 'zh' ? '数量' : 'Count' }} {{ invTooltip.item.count }} · {{ slotLabel(invTooltip.item.slot) }}</div>
            </div>
        </Teleport>

        <!-- MC 效果给予弹窗 -->
        <Teleport to="body">
            <Transition name="modal-fade">
                <div class="modal fade show" v-if="showEffectModal" style="display: block; z-index: 1050;">
                    <div class="modal-backdrop fade show" @click="closeEffectModal" style="z-index: -1;"></div>
                    <div class="modal-dialog modal-dialog-centered">
                        <div class="modal-content border-0 shadow-lg" style="border-radius: 16px; overflow: hidden;">
                            <div class="modal-header border-bottom pb-3 pt-3 px-4 d-flex justify-content-between align-items-center">
                                <h5 class="modal-title fw-bold text-body">
                                    <i class="fa-solid fa-flask me-2 text-purple"></i>
                                    <span>{{ $t('players.effect') }}: {{ effectTargetPlayer }}</span>
                                </h5>
                                <button type="button" class="btn-close" @click="closeEffectModal"></button>
                            </div>
                            <div class="modal-body px-4 py-3">
                                <!-- 效果选择 -->
                                <div class="mb-3">
                                    <label class="form-label fw-semibold text-muted small mb-1">{{ $t('players.effect_type') }}</label>
                                    <select class="form-select" v-model="selectedEffect">
                                        <option v-for="eff in STATUS_EFFECTS" :key="eff.id" :value="eff.id">
                                            {{ store.lang === 'zh' ? eff.namecn : eff.nameen }}
                                        </option>
                                    </select>
                                </div>
                                <div class="row g-3 mb-3">
                                    <!-- 持续时间 -->
                                    <div class="col-6">
                                        <label class="form-label fw-semibold text-muted small mb-1">{{ $t('players.effect_duration') }}</label>
                                        <div class="input-group input-group-sm">
                                            <input type="number" class="form-control" min="1" max="999999" v-model.number="effectDuration">
                                            <span class="input-group-text">{{ $t('players.seconds') }}</span>
                                        </div>
                                    </div>
                                    <!-- 效果等级 -->
                                    <div class="col-6">
                                        <label class="form-label fw-semibold text-muted small mb-1">{{ $t('players.effect_level') }}</label>
                                        <select class="form-select form-select-sm" v-model.number="effectLevel">
                                            <option v-for="l in 10" :key="l" :value="l">{{ l }} {{ $t('players.level_unit') }}</option>
                                            <option :value="255">255 {{ $t('players.level_unit') }} (Max)</option>
                                        </select>
                                    </div>
                                </div>
                                <!-- 快捷时间按钮 -->
                                <div class="d-flex gap-1 mb-3 flex-wrap">
                                    <button class="btn btn-xs btn-outline-secondary py-1 px-2 text-xs" @click="effectDuration = 30">30s</button>
                                    <button class="btn btn-xs btn-outline-secondary py-1 px-2 text-xs" @click="effectDuration = 60">1m</button>
                                    <button class="btn btn-xs btn-outline-secondary py-1 px-2 text-xs" @click="effectDuration = 300">5m</button>
                                    <button class="btn btn-xs btn-outline-secondary py-1 px-2 text-xs" @click="effectDuration = 1800">30m</button>
                                    <button class="btn btn-xs btn-outline-secondary py-1 px-2 text-xs" @click="effectDuration = 99999">{{ $t('players.infinite') }}</button>
                                </div>
                                <!-- 选项选项 -->
                                <div class="form-check form-switch mb-2">
                                    <input class="form-check-input" type="checkbox" id="hideParticlesCheck" v-model="hideParticles">
                                    <label class="form-check-label fw-semibold text-muted small" for="hideParticlesCheck">
                                        {{ $t('players.hide_particles') }}
                                    </label>
                                </div>
                            </div>
                            <div class="modal-footer border-top pt-3 px-4 pb-4 d-flex justify-content-between align-items-center">
                                <button class="btn btn-outline-danger rounded-pill px-3" @click="clearAllEffects">
                                    <i class="fa-solid fa-trash me-1"></i> {{ $t('players.clear_effects') }}
                                </button>
                                <div class="d-flex gap-2">
                                    <button class="btn btn-outline-secondary rounded-pill px-3" @click="closeEffectModal">{{ $t('common.cancel') }}</button>
                                    <button class="btn btn-primary rounded-pill px-3 fw-bold shadow" @click="confirmGiveEffect">
                                        <i class="fa-solid fa-circle-check me-1"></i> {{ $t('common.confirm') }}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </Transition>
        </Teleport>

    </div>
    `,
    setup() {
        const listType = ref('whitelist');
        const listData = ref([]);
        const newPlayerName = ref('');
        const onlineFilter = ref('');
        const listFilter = ref('');
        const activeMenu = ref(null);
        const menuPos = ref({ top: 0, right: 0 });
        const mobileActionPlayer = ref(null);
        const playerPings = ref({});
        const allPlayerMeta = ref([]);

        // 玩家原版统计弹窗状态
        const showStatsModal = ref(false);
        const statsTarget = ref('');
        const statsLoading = ref(false);
        const statsError = ref('');
        const statsData = ref({});
        const statsMeta = ref({});
        const statsCategory = ref('minecraft:custom');
        const statsSearch = ref('');
        const { proxy } = getCurrentInstance();
        const $t = proxy.$t;

        // 创造模式背包状态
        const showGiveModal = ref(false);
        const targetPlayer = ref('');
        const selectedItem = ref(null);
        const giveQuantity = ref(64);
        const itemSearchQuery = ref('');
        const customItemId = ref('');
        const creativeItems = ref([]);

        // 玩家背包查看状态
        const showInventoryModal = ref(false);
        const inventoryTarget = ref('');
        const inventoryItems = ref([]);
        const inventoryLoading = ref(false);
        const inventoryError = ref('');
        const inventoryMeta = ref({});
        const inventorySkinUrl = ref('');
        const skinIsLegacy = ref(false);
        const invTooltip = ref({ visible: false, x: 0, y: 0, cx: 0, cy: 0, item: null });
        const invTooltipEl = ref(null);
        let skinRequestSeq = 0;

        // 状态效果给予状态
        const showEffectModal = ref(false);
        const effectTargetPlayer = ref('');
        const selectedEffect = ref('minecraft:speed');
        const effectDuration = ref(600);
        const effectLevel = ref(1);
        const hideParticles = ref(false);

        // 物品 ID 到图片编号/本地化名称的映射（从 items.json 加载）
        const itemIconMap = ref(new Map());
        const itemNameMap = ref(new Map());

        const selectedEnchantment = ref('minecraft:protection');
        const enchantmentLevel = ref(1);
        const selectedPotionEffect = ref('healing');
        const selectedPotionVariant = ref('minecraft:healing');
        const skullOwner = ref('');
        const attachEnchantment = ref(false);

        const isEnchantable = computed(() => {
            if (!selectedItem.value) return false;
            const id = selectedItem.value.id;
            if (id === 'minecraft:enchanted_book') return true;
            const keywords = ['sword', 'pickaxe', 'axe', 'shovel', 'hoe', 'helmet', 'chestplate', 'leggings', 'boots', 'bow', 'crossbow', 'trident', 'spear', 'shield', 'elytra', 'fishing_rod', 'shears', 'flint_and_steel', 'brush', 'mace'];
            return keywords.some(k => id.includes(k));
        });

        const currentEnchantmentLevels = computed(() => {
            const ench = ENCHANTMENTS.find(e => e.id === selectedEnchantment.value);
            if (!ench) return [1];
            const lvls = [];
            for (let i = 1; i <= ench.maxLvl; i++) {
                lvls.push(i);
            }
            return lvls;
        });

        const currentPotionVariants = computed(() => {
            const effect = POTION_EFFECTS.find(e => e.id === selectedPotionEffect.value);
            return effect ? effect.variants : [];
        });

        const romanize = (num) => {
            const lookup = { X: 10, IX: 9, V: 5, IV: 4, I: 1 };
            let roman = '';
            for (let i in lookup) {
                while (num >= lookup[i]) {
                    roman += i;
                    num -= lookup[i];
                }
            }
            return roman;
        };

        watch(selectedEnchantment, (newEnch) => {
            const ench = ENCHANTMENTS.find(e => e.id === newEnch);
            if (ench && enchantmentLevel.value > ench.maxLvl) {
                enchantmentLevel.value = ench.maxLvl;
            }
        });

        watch(selectedPotionEffect, (newEffect) => {
            const effect = POTION_EFFECTS.find(e => e.id === newEffect);
            if (effect && effect.variants.length > 0) {
                selectedPotionVariant.value = effect.variants[0].id;
            }
        });

        const VALID_CATEGORIES = new Set([
            'building_blocks', 'decorations', 'redstone', 'transportation',
            'materials', 'food', 'tools', 'combat', 'brewing', 'misc'
        ]);

        const onlinePlayerSet = computed(() => new Set((store.onlinePlayers || []).map(p => String(p || '').toLowerCase())));
        const filteredOnline = computed(() => {
            const f = onlineFilter.value.toLowerCase().trim();
            const onlineSet = onlinePlayerSet.value;
            let list = [];
            if (allPlayerMeta.value.length) {
                list = allPlayerMeta.value.map(p => ({ ...p, online: onlineSet.has(String(p.name || '').toLowerCase()) || !!p.online }));
                for (const n of (store.onlinePlayers || [])) {
                    const nm = sanitizePlayerName(n);
                    if (nm && !list.some(p => String(p.name).toLowerCase() === nm.toLowerCase())) list.push({ name: nm, online: true, lastSeenAt: Date.now() });
                }
            } else {
                list = (store.onlinePlayers || []).map(n => ({ name: sanitizePlayerName(n), online: true })).filter(p => p.name);
            }
            list.sort((a, b) => {
                const oa = onlineSet.has(String(a.name || '').toLowerCase()) || (onlineSet.size === 0 && !!a.online);
                const ob = onlineSet.has(String(b.name || '').toLowerCase()) || (onlineSet.size === 0 && !!b.online);
                if (oa !== ob) return oa ? -1 : 1;
                if (!oa) {
                    const ta = Number(a.lastSeenAt) || 0, tb = Number(b.lastSeenAt) || 0;
                    if (ta !== tb) return tb - ta;
                }
                return String(a.name).localeCompare(String(b.name), 'zh-CN');
            });
            const dedup = [];
            const seen = new Set();
            for (const p of list) {
                const k = String(p.name || '').toLowerCase();
                if (!k || seen.has(k)) continue;
                seen.add(k);
                dedup.push(p);
            }
            const filtered = f ? dedup.filter(p => String(p.name).toLowerCase().includes(f)) : dedup;
            return filtered.map(p => p.name);
        });

        const isPlayerOnline = (name) => onlinePlayerSet.value.has(String(name || '').toLowerCase());
        const playerMetaOf = (name) => {
            const lower = String(name || '').toLowerCase();
            return allPlayerMeta.value.find(p => String(p.name || '').toLowerCase() === lower) || null;
        };
        const playerLastSeen = (name) => {
            const m = playerMetaOf(name);
            return m && m.lastSeenAt ? m.lastSeenAt : null;
        };
        const formatPlayerLastSeen = (ts) => {
            if (!ts) return '';
            try {
                const d = new Date(Number(ts));
                if (Number.isNaN(d.getTime())) return '';
                const now = new Date();
                const sameYear = d.getFullYear() === now.getFullYear();
                const date = `${sameYear ? '' : d.getFullYear() + '/'}${d.getMonth() + 1}/${d.getDate()}`;
                return `${date} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
            } catch (_) { return ''; }
        };

        const filteredList = computed(() => {
            const f = listFilter.value.toLowerCase().trim();
            if (!f) return listData.value;
            return listData.value.filter(p => (p.name || p).toLowerCase().includes(f));
        });

        // 动态加载 items.json
        let itemsLoaded = false;
        const loadCreativeItems = async () => {
            try {
                const response = await fetch('/js/items.json');
                const items = await response.json();
                creativeItems.value = items;
                // Build item ID to icon number mapping
                const map = new Map();
                const nameMap = new Map();
                for (const item of items) {
                    map.set(item.id, item.no);
                    nameMap.set(item.id, { cn: item.namecn, en: item.nameen, category: item.category, no: item.no });
                }
                itemIconMap.value = map;
                itemNameMap.value = nameMap;
                itemsLoaded = true;
            } catch (e) {
                console.error("Failed to load items.json:", e);
            }
        };

        // 创造模式过滤
        const filteredItems = computed(() => {
            const query = itemSearchQuery.value.toLowerCase().trim();
            let list = creativeItems.value;
            list = list.filter(item => !UNGIVEABLE_IDS.has(item.id));
            if (query) {
                return list.filter(item =>
                    item.namecn.toLowerCase().includes(query) ||
                    item.nameen.toLowerCase().includes(query) ||
                    item.id.toLowerCase().includes(query)
                );
            }
            return list;
        });

        // 空网格数量填充，使其呈现完美的 MC 方格布局
        const emptySlotsCount = computed(() => {
            const count = filteredItems.value.length;
            const minSlots = 27; // 保持最少三行
            if (count < minSlots) {
                return minSlots - count;
            }
            const remainder = count % 9;
            return remainder === 0 ? 0 : 9 - remainder;
        });

        const pingClass = (ping) => {
            if (ping < 0) return 'text-secondary';
            if (ping < 50) return 'text-success';
            if (ping < 150) return 'text-warning';
            return 'text-danger';
        };

        const toggleMenu = (player, e) => {
            if (window.innerWidth < 768) {
                mobileActionPlayer.value = player;
                activeMenu.value = null;
            } else {
                if (activeMenu.value === player) {
                    activeMenu.value = null;
                } else {
                    activeMenu.value = player;
                    if (e && e.currentTarget) {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const estimatedHeight = 490;
                        let top = rect.bottom + 4;
                        if (top + estimatedHeight > window.innerHeight && rect.top > estimatedHeight) {
                            top = Math.max(10, rect.top - estimatedHeight - 4);
                        } else if (top + estimatedHeight > window.innerHeight) {
                            top = Math.max(10, window.innerHeight - estimatedHeight - 16);
                        }
                        menuPos.value = {
                            top: Math.round(top),
                            right: Math.round(Math.max(10, window.innerWidth - rect.right))
                        };
                    }
                }
            }
        };

        const handleMobileAction = (fn) => {
            const player = mobileActionPlayer.value;
            if (!player) return;
            // 延迟到移动端菜单收起后再执行回调；但必须保留 mobileActionPlayer 直到回调执行，
            // 否则回调里的 () => openInventory(mobileActionPlayer) 会读到 null 导致无反应。
            setTimeout(() => {
                try {
                    if (typeof fn === 'function') fn();
                } finally {
                    if (mobileActionPlayer.value === player) mobileActionPlayer.value = null;
                }
            }, 120);
        };

        const closeMenu = (e) => {
            if (activeMenu.value) {
                if (e && (e.target.closest('.player-more-btn') || e.target.closest('.player-dropdown-menu'))) {
                    return;
                }
                activeMenu.value = null;
            }
        };

        const sendCmd = async (c) => {
            if (!store.isRunning) {
                showToast('common.server_offline', 'warning');
                return;
            }
            await api.post('/api/server/command', { command: c });
            showToast($t('common.success'));
            activeMenu.value = null;
        };

        const loadLists = async () => {
            try {
                const res = await api.get(`/api/lists/${listType.value}`);
                listData.value = res.data;
            } catch (e) { }
        };

        const modifyList = async (action) => {
            if (!newPlayerName.value) return;
            const n = newPlayerName.value;
            const cmd = listType.value === 'whitelist' ? `whitelist ${action} ${n}` :
                listType.value === 'ops' ? (action === 'add' ? `op ${n}` : `deop ${n}`) :
                    (action === 'add' ? `ban ${n}` : `pardon ${n}`);
            await sendCmd(cmd);
            newPlayerName.value = '';
            setTimeout(loadLists, 1000);
        };
        const removeListUser = (n) => { newPlayerName.value = n; modifyList('remove'); };

        const askTeleport = (player) => openModal({
            title: `${$t('players.teleport')} ${player}`, message: 'Coords (x y z) or Player:', mode: 'input', inputValue: '~ ~ ~',
            callback: (val) => sendCmd(`tp ${player} ${val}`)
        });
        const askGamemode = (player) => openModal({
            title: `${$t('players.gamemode')} ${player}`, message: 'Mode:', mode: 'select', inputValue: 'survival',
            options: [{ label: 'Survival', value: 'survival' }, { label: 'Creative', value: 'creative' }, { label: 'Adventure', value: 'adventure' }, { label: 'Spectator', value: 'spectator' }],
            callback: (val) => sendCmd(`gamemode ${val} ${player}`)
        });

        // 重构“给予物品”激活创造模式背包
        const askGiveItem = (player) => {
            targetPlayer.value = player;
            if (creativeItems.value.length > 0) {
                // 默认选择第一个建筑方块
                const firstBuilding = creativeItems.value.find(i => i.category === 'building_blocks') || creativeItems.value[0];
                selectedItem.value = firstBuilding;
                customItemId.value = firstBuilding.id;
            } else {
                selectedItem.value = null;
                customItemId.value = '';
            }
            giveQuantity.value = 64;
            itemSearchQuery.value = '';
            skullOwner.value = '';
            attachEnchantment.value = false;
            showGiveModal.value = true;
            activeMenu.value = null;
        };

        const closeGiveModal = () => {
            showGiveModal.value = false;
        };

        const selectItem = (item) => {
            selectedItem.value = item;
            customItemId.value = item.id;
        };

        const onCustomIdInput = () => {
            const val = customItemId.value.trim().toLowerCase();
            if (val) {
                const found = creativeItems.value.find(i => i.id === val);
                if (found) {
                    selectedItem.value = found;
                } else {
                    selectedItem.value = {
                        id: val,
                        namecn: '自定义物品',
                        nameen: 'Custom Item',
                        no: 'custom'
                    };
                }
            } else {
                selectedItem.value = null;
            }
        };

        const confirmGiveItem = async () => {
            if (!selectedItem.value || !giveQuantity.value) return;
            const itemId = selectedItem.value.id.trim();
            const qty = giveQuantity.value;
            
            // Detect version details
            let isLegacy = false;
            let isModernComponent = false; // 1.20.5+
            const versionStr = store.stats.version ? (store.stats.version.mc || store.stats.version) : '';
            if (versionStr) {
                if (typeof versionStr === 'string') {
                    const match = versionStr.match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
                    if (match) {
                        const major = parseInt(match[1]);
                        const minor = parseInt(match[2]);
                        const patch = match[3] ? parseInt(match[3]) : 0;
                        if (major < 1 || (major === 1 && minor < 13)) {
                            isLegacy = true;
                        }
                        if (major > 1 || (major === 1 && (minor > 20 || (minor === 20 && patch >= 5)))) {
                            isModernComponent = true;
                        }
                    }
                }
            }

            let giveCmd = '';
            
            if (itemId === 'minecraft:enchanted_book') {
                const ench = selectedEnchantment.value;
                const shortEnch = ench.replace('minecraft:', '');
                const lvl = enchantmentLevel.value;
                if (isModernComponent) {
                    // Use unnamespaced short ID directly as key under stored_enchantments (no levels wrapper)
                    giveCmd = `give ${targetPlayer.value} minecraft:enchanted_book[stored_enchantments={${shortEnch}:${lvl}}] ${qty}`;
                } else if (isLegacy) {
                    giveCmd = `give ${targetPlayer.value} minecraft:enchanted_book ${qty} 0 {StoredEnchantments:[{id:"${ench}",lvl:${lvl}s}]}`;
                } else {
                    giveCmd = `give ${targetPlayer.value} minecraft:enchanted_book{StoredEnchantments:[{id:"${ench}",lvl:${lvl}s}]} ${qty}`;
                }
            } else if (['minecraft:potion', 'minecraft:splash_potion', 'minecraft:lingering_potion'].includes(itemId)) {
                const pot = selectedPotionVariant.value;
                if (isModernComponent) {
                    giveCmd = `give ${targetPlayer.value} ${itemId}[potion_contents={potion:"${pot}"}] ${qty}`;
                } else if (isLegacy) {
                    giveCmd = `give ${targetPlayer.value} ${itemId} ${qty} 0 {Potion:"${pot}"}`;
                } else {
                    giveCmd = `give ${targetPlayer.value} ${itemId}{Potion:"${pot}"} ${qty}`;
                }
            } else if (itemId === 'minecraft:player_head') {
                const owner = skullOwner.value.trim();
                if (owner) {
                    if (isModernComponent) {
                        giveCmd = `give ${targetPlayer.value} minecraft:player_head[profile="${owner}"] ${qty}`;
                    } else if (isLegacy) {
                        giveCmd = `give ${targetPlayer.value} minecraft:skull ${qty} 3 {SkullOwner:"${owner}"}`;
                    } else {
                        giveCmd = `give ${targetPlayer.value} minecraft:player_head{SkullOwner:"${owner}"} ${qty}`;
                    }
                } else {
                    if (isLegacy) {
                        giveCmd = `give ${targetPlayer.value} minecraft:skull ${qty} 3`;
                    } else {
                        giveCmd = `give ${targetPlayer.value} minecraft:player_head ${qty}`;
                    }
                }
            } else if (attachEnchantment.value && isEnchantable.value) {
                const ench = selectedEnchantment.value;
                const shortEnch = ench.replace('minecraft:', '');
                const lvl = enchantmentLevel.value;
                if (isModernComponent) {
                    // Use unnamespaced short ID directly as key under enchantments (no levels wrapper)
                    giveCmd = `give ${targetPlayer.value} ${itemId}[enchantments={${shortEnch}:${lvl}}] ${qty}`;
                } else if (isLegacy) {
                    const mapped = LEGACY_ITEMS[itemId];
                    const legId = mapped ? mapped.id : itemId;
                    const legData = mapped ? mapped.data : 0;
                    giveCmd = `give ${targetPlayer.value} ${legId} ${qty} ${legData} {ench:[{id:"${ench}",lvl:${lvl}s}]}`;
                } else {
                    giveCmd = `give ${targetPlayer.value} ${itemId}{Enchantments:[{id:"${ench}",lvl:${lvl}s}]} ${qty}`;
                }
            } else {
                if (isLegacy) {
                    const mapped = LEGACY_ITEMS[itemId];
                    if (mapped) {
                        giveCmd = `give ${targetPlayer.value} ${mapped.id} ${qty} ${mapped.data}`;
                    } else {
                        giveCmd = `give ${targetPlayer.value} ${itemId} ${qty}`;
                    }
                } else {
                    giveCmd = `give ${targetPlayer.value} ${itemId} ${qty}`;
                }
            }

            await sendCmd(giveCmd);
            showGiveModal.value = false;
        };

        const askEffect = (player) => {
            effectTargetPlayer.value = player;
            selectedEffect.value = 'minecraft:speed';
            effectDuration.value = 600;
            effectLevel.value = 1;
            hideParticles.value = false;
            showEffectModal.value = true;
            activeMenu.value = null;
        };

        const closeEffectModal = () => {
            showEffectModal.value = false;
        };

        const confirmGiveEffect = async () => {
            if (!effectTargetPlayer.value || !selectedEffect.value) return;
            const target = effectTargetPlayer.value;
            const eff = selectedEffect.value;
            const duration = effectDuration.value || 600;
            const amp = Math.max(0, effectLevel.value - 1);
            const hide = hideParticles.value ? 'true' : 'false';
            await sendCmd(`effect give ${target} ${eff} ${duration} ${amp} ${hide}`);
            showEffectModal.value = false;
        };

        const clearAllEffects = async () => {
            if (!effectTargetPlayer.value) return;
            await sendCmd(`effect clear ${effectTargetPlayer.value}`);
            showEffectModal.value = false;
        };
        const askExperience = (player) => openModal({
            title: `${$t('players.experience')} ${player}`, message: $t('players.experience_prompt'), mode: 'input', inputValue: '100',
            callback: (val) => sendCmd(`experience add ${player} ${val}`)
        });
        const askTitle = (player) => openModal({
            title: `${$t('players.title_action')} ${player}`, message: $t('players.title_prompt'), mode: 'input', inputValue: 'Hello!',
            callback: (val) => sendCmd(`title ${player} title "${val.replace(/"/g, '\\"')}"`)
        });
        const askMessage = (player) => openModal({
            title: `${$t('players.message')} ${player}`, message: $t('players.message_prompt'), mode: 'input', inputValue: '',
            callback: (val) => sendCmd(`msg ${player} ${val}`)
        });
        // ==================== 原版统计信息 ====================
        const STAT_CATEGORY_DEFS = [
            { key: 'minecraft:custom', zh: '常规', en: 'General', icon: 'fa-chart-simple', fallbackIcon: 'fa-chart-simple' },
            { key: 'minecraft:mined', zh: '挖掘', en: 'Mined', icon: 'fa-cube', fallbackIcon: 'fa-cube' },
            { key: 'minecraft:killed', zh: '击杀', en: 'Killed', icon: 'fa-skull', fallbackIcon: 'fa-skull' },
            { key: 'minecraft:killed_by', zh: '被击杀', en: 'Killed By', icon: 'fa-skull-crossbones', fallbackIcon: 'fa-skull-crossbones' },
            { key: 'minecraft:crafted', zh: '合成', en: 'Crafted', icon: 'fa-hammer', fallbackIcon: 'fa-hammer' },
            { key: 'minecraft:used', zh: '使用', en: 'Used', icon: 'fa-hand', fallbackIcon: 'fa-hand' },
            { key: 'minecraft:picked_up', zh: '拾取', en: 'Picked Up', icon: 'fa-hand-holding', fallbackIcon: 'fa-hand-holding' },
            { key: 'minecraft:dropped', zh: '丢弃', en: 'Dropped', icon: 'fa-trash', fallbackIcon: 'fa-trash' },
            { key: 'minecraft:broken', zh: '损坏', en: 'Broken', icon: 'fa-unlink', fallbackIcon: 'fa-unlink' }
        ];
        const CUSTOM_STAT_NAMES = {
            'minecraft:play_time': ['游戏时长', 'Play Time'],
            'minecraft:total_world_time': ['世界游玩时间', 'Total World Time'],
            'minecraft:time_since_rest': ['距上次休息', 'Time Since Rest'],
            'minecraft:time_since_death': ['距上次死亡', 'Time Since Death'],
            'minecraft:walk_one_cm': ['行走距离', 'Walk Distance'],
            'minecraft:sprint_one_cm': ['疾跑距离', 'Sprint Distance'],
            'minecraft:crouch_one_cm': ['潜行距离', 'Crouch Distance'],
            'minecraft:swim_one_cm': ['游泳距离', 'Swim Distance'],
            'minecraft:fly_one_cm': ['飞行距离', 'Fly Distance'],
            'minecraft:walk_on_water_one_cm': ['水面行走', 'Walk on Water'],
            'minecraft:walk_under_water_one_cm': ['水下行走', 'Walk under Water'],
            'minecraft:climb_one_cm': ['攀爬距离', 'Climb Distance'],
            'minecraft:boat_one_cm': ['乘船距离', 'Boat Distance'],
            'minecraft:horse_one_cm': ['骑马距离', 'Horse Distance'],
            'minecraft:minecart_one_cm': ['矿车距离', 'Minecart Distance'],
            'minecraft:aviate_one_cm': ['鞘翅滑翔', 'Aviate Distance'],
            'minecraft:mob_kills': ['击杀生物', 'Mob Kills'],
            'minecraft:deaths': ['死亡次数', 'Deaths'],
            'minecraft:damage_dealt': ['造成伤害', 'Damage Dealt'],
            'minecraft:damage_taken': ['承受伤害', 'Damage Taken'],
            'minecraft:damage_absorbed': ['吸收伤害', 'Damage Absorbed'],
            'minecraft:damage_resisted': ['减免伤害', 'Damage Resisted'],
            'minecraft:jump': ['跳跃次数', 'Jumps'],
            'minecraft:sleep_in_bed': ['睡觉次数', 'Times Slept'],
            'minecraft:leave_game': ['退出游戏', 'Leave Game'],
            'minecraft:open_chest': ['打开箱子', 'Open Chests'],
            'minecraft:open_barrel': ['打开木桶', 'Open Barrels'],
            'minecraft:open_enderchest': ['打开末影箱', 'Open Ender Chests'],
            'minecraft:open_shulker_box': ['打开潜影盒', 'Open Shulker Boxes'],
            'minecraft:interact_with_crafting_table': ['使用工作台', 'Crafting Table'],
            'minecraft:interact_with_furnace': ['使用熔炉', 'Furnace'],
            'minecraft:interact_with_anvil': ['使用铁砧', 'Anvil'],
            'minecraft:interact_with_enchanting_table': ['使用附魔台', 'Enchanting Table'],
            'minecraft:talked_to_villager': ['与村民交谈', 'Talked to Villager'],
            'minecraft:traded_with_villager': ['与村民交易', 'Traded with Villager'],
            'minecraft:fish_caught': ['钓鱼次数', 'Fish Caught'],
            'minecraft:animals_bred': ['繁殖动物', 'Animals Bred'],
            'minecraft:enchant_item': ['附魔物品', 'Items Enchanted'],
            'minecraft:drop': ['丢弃物品', 'Items Dropped'],
            'minecraft:sneak_time': ['潜行时间', 'Sneak Time'],
            'minecraft:play_noteblock': ['弹奏音符盒', 'Play Noteblock'],
            'minecraft:tune_noteblock': ['调音音符盒', 'Tune Noteblock'],
            'minecraft:interact_with_beacon': ['使用信标', 'Beacon'],
            'minecraft:interact_with_hopper': ['使用漏斗', 'Hopper'],
            'minecraft:interact_with_dispenser': ['使用发射器', 'Dispenser'],
            'minecraft:interact_with_dropper': ['使用投掷器', 'Dropper'],
            'minecraft:interact_with_lectern': ['使用讲台', 'Lectern'],
            'minecraft:interact_with_campfire': ['使用营火', 'Campfire'],
            'minecraft:interact_with_cartography_table': ['使用制图台', 'Cartography Table'],
            'minecraft:interact_with_loom': ['使用织布机', 'Loom'],
            'minecraft:interact_with_stonecutter': ['使用切石机', 'Stonecutter'],
            'minecraft:interact_with_grindstone': ['使用砂轮', 'Grindstone'],
            'minecraft:interact_with_smithing_table': ['使用锻造台', 'Smithing Table'],
            'minecraft:clean_shulker_box': ['清洗潜影盒', 'Shulker Boxes Cleaned'],
            'minecraft:clean_banner': ['清洗旗帜', 'Banners Cleaned'],
            'minecraft:clean_armor': ['清洗盔甲', 'Armor Cleaned'],
            'minecraft:ring_bell': ['敲钟次数', 'Bell Rung']
        };

        const statNum = (obj, key) => {
            const n = Number(obj && obj[key]);
            return Number.isFinite(n) ? n : 0;
        };
        const sumCategory = (key) => {
            const obj = statsData.value && statsData.value[key];
            let total = 0;
            if (obj && typeof obj === 'object') for (const v of Object.values(obj)) if (Number.isFinite(Number(v))) total += Number(v);
            return total;
        };
        const formatIntNum = (n) => Math.round(Number(n) || 0).toLocaleString();
        const formatDurationSeconds = (sec) => {
            const s = Math.max(0, Math.round(Number(sec) || 0));
            const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
            if (h > 0) return `${h}h ${m}m`;
            if (m > 0) return `${m}m ${s % 60}s`;
            return `${s}s`;
        };
        const formatDistanceCm = (cm) => {
            const m = (Number(cm) || 0) / 100;
            if (m >= 1000) return `${(m / 1000).toFixed(2)} km`;
            return `${m.toFixed(1)} m`;
        };
        const statsCategories = computed(() => {
            const data = statsData.value || {};
            const list = [];
            for (const def of STAT_CATEGORY_DEFS) {
                const obj = data[def.key];
                const count = obj && typeof obj === 'object' ? Object.keys(obj).length : 0;
                if (count > 0) list.push({ ...def, count });
            }
            if (!list.length) {
                const def = STAT_CATEGORY_DEFS[0];
                list.push({ ...def, count: 0 });
            }
            return list;
        });
        const statsSummary = computed(() => {
            const custom = (statsData.value && statsData.value['minecraft:custom']) || {};
            const playTicks = statNum(custom, 'minecraft:play_time') || statNum(custom, 'minecraft:total_world_time');
            let distanceCm = 0;
            for (const [k, v] of Object.entries(custom)) {
                if (String(k).endsWith('_one_cm') && Number.isFinite(Number(v))) distanceCm += Number(v);
            }
            return [
                { label: store.lang === 'zh' ? '游戏时长' : 'Play Time', value: formatDurationSeconds(playTicks / 20), icon: 'fa-clock' },
                { label: store.lang === 'zh' ? '移动距离' : 'Distance', value: formatDistanceCm(distanceCm), icon: 'fa-person-walking' },
                { label: store.lang === 'zh' ? '挖掘方块' : 'Blocks Mined', value: formatIntNum(sumCategory('minecraft:mined')), icon: 'fa-cube' },
                { label: store.lang === 'zh' ? '击杀生物' : 'Mob Kills', value: formatIntNum(statNum(custom, 'minecraft:mob_kills')), icon: 'fa-skull' },
                { label: store.lang === 'zh' ? '死亡次数' : 'Deaths', value: formatIntNum(statNum(custom, 'minecraft:deaths')), icon: 'fa-heart-crack' },
                { label: store.lang === 'zh' ? '合成物品' : 'Items Crafted', value: formatIntNum(sumCategory('minecraft:crafted')), icon: 'fa-hammer' },
                { label: store.lang === 'zh' ? '造成伤害' : 'Damage Dealt', value: (statNum(custom, 'minecraft:damage_dealt') / 10).toFixed(1), icon: 'fa-burst' },
                { label: store.lang === 'zh' ? '承受伤害' : 'Damage Taken', value: (statNum(custom, 'minecraft:damage_taken') / 10).toFixed(1), icon: 'fa-shield-halved' }
            ];
        });
        const currentStatsEntries = computed(() => {
            const obj = (statsData.value && statsData.value[statsCategory.value]) || {};
            const q = statsSearch.value.trim().toLowerCase();
            let entries = Object.entries(obj).map(([id, value]) => ({ id, value: Number(value) || 0 }));
            if (q) {
                entries = entries.filter(e => {
                    const name = statsEntryName(statsCategory.value, e.id).toLowerCase();
                    return e.id.toLowerCase().includes(q) || name.includes(q);
                });
            }
            entries.sort((a, b) => (b.value - a.value) || a.id.localeCompare(b.id));
            return entries;
        });
        const statsCategoryDef = (key) => STAT_CATEGORY_DEFS.find(d => d.key === key) || null;
        const statsEntryIcon = (id) => {
            const no = itemIconMap.value.get(id);
            return no !== undefined ? `/img/items/${no}.png` : null;
        };
        const statsEntryFallbackIcon = (category) => {
            const def = statsCategoryDef(category);
            return (def && def.fallbackIcon) || 'fa-chart-simple';
        };
        const prettyMcId = (id) => String(id || '').replace(/^minecraft:/, '').replace(/_/g, ' ');
        const statsEntryName = (category, id) => {
            if (category === 'minecraft:custom') {
                const pair = CUSTOM_STAT_NAMES[id];
                if (pair) return store.lang === 'zh' ? pair[0] : pair[1];
                return prettyMcId(id);
            }
            const meta = itemNameMap.value.get(id);
            if (meta) return store.lang === 'zh' ? meta.cn : meta.en;
            return prettyMcId(id);
        };
        const formatStatValue = (category, id, value) => {
            const n = Number(value) || 0;
            if (category === 'minecraft:custom') {
                const key = String(id).replace(/^minecraft:/, '');
                if (key.endsWith('_one_cm')) return formatDistanceCm(n);
                if (key === 'play_time' || key === 'total_world_time' || key === 'time_since_rest' || key === 'time_since_death' || key === 'sneak_time') return formatDurationSeconds(n / 20);
                if (key === 'damage_dealt' || key === 'damage_taken' || key === 'damage_absorbed' || key === 'damage_resisted') return (n / 10).toFixed(1);
                return formatIntNum(n);
            }
            return formatIntNum(n);
        };
        const openPlayerStats = async (player) => {
            const name = typeof player === 'string' ? player : (player && player.name) || '';
            if (!name) return;
            activeMenu.value = null;
            mobileActionPlayer.value = null;
            statsTarget.value = name;
            statsLoading.value = true;
            statsError.value = '';
            statsData.value = {};
            statsMeta.value = {};
            statsCategory.value = 'minecraft:custom';
            statsSearch.value = '';
            showStatsModal.value = true;
            try {
                const res = await api.get(`/api/server/player-stats/${encodeURIComponent(name)}`);
                const data = res && res.data ? res.data : {};
                statsData.value = data.stats && typeof data.stats === 'object' ? data.stats : {};
                statsMeta.value = data;
                const available = statsCategories.value;
                if (available.length && !available.some(c => c.key === statsCategory.value)) statsCategory.value = available[0].key;
            } catch (e) {
                statsError.value = (e && e.response && e.response.data && e.response.data.error) || (e && e.message) || 'Failed to load player statistics';
            } finally {
                statsLoading.value = false;
            }
        };
        const closePlayerStats = () => { showStatsModal.value = false; };
        const refreshPlayerStats = () => { if (statsTarget.value && !statsLoading.value) return openPlayerStats(statsTarget.value); };

        // ==================== 背包查看：3D 模型 / 物品提示 / 3D 方块 ====================
        const enchantLookup = new Map(ENCHANTMENTS.map(e => [e.id, e]));
        const effectLookup = new Map(STATUS_EFFECTS.map(e => [e.id, e]));
        const potionLookup = new Map();
        for (const group of POTION_EFFECTS) {
            for (const v of group.variants || []) potionLookup.set(v.id, v);
        }
        const normalizeMcId = (raw) => {
            const s = String(raw || '').trim().toLowerCase();
            if (!s) return '';
            return s.includes(':') ? s : `minecraft:${s}`;
        };
        const enchantDisplayName = (raw) => {
            const id = normalizeMcId(raw);
            const hit = enchantLookup.get(id);
            if (hit) return store.lang === 'zh' ? hit.namecn : hit.nameen;
            return id.replace(/^minecraft:/, '').replace(/_/g, ' ');
        };
        const effectDisplayName = (raw) => {
            const id = normalizeMcId(raw);
            const hit = effectLookup.get(id);
            if (hit) return store.lang === 'zh' ? hit.namecn : hit.nameen;
            return id.replace(/^minecraft:/, '').replace(/_/g, ' ');
        };
        const potionDisplayName = (raw) => {
            const id = normalizeMcId(raw);
            const hit = potionLookup.get(id);
            if (hit) return store.lang === 'zh' ? hit.namecn : hit.nameen;
            return id.replace(/^minecraft:/, '').replace(/_/g, ' ');
        };
        const effectDisplayLine = (ef) => {
            if (!ef) return '';
            const parts = [effectDisplayName(ef.id)];
            if (Number(ef.amplifier) > 0) parts.push(romanize(Math.min(20, Number(ef.amplifier) + 1)));
            if (Number(ef.duration) > 0) parts.push(`${Math.ceil(Number(ef.duration) / 20)}s`);
            return parts.join(' ');
        };
        const slotLabelName = (slot) => {
            const key = String(slot || '').toLowerCase();
            const map = {
                any: ['任意', 'Any'], mainhand: ['主手', 'Main Hand'], offhand: ['副手', 'Off Hand'],
                hand: ['主手', 'Hand'], head: ['头盔', 'Head'], chest: ['胸甲', 'Chest'], legs: ['护腿', 'Legs'],
                feet: ['靴子', 'Feet'], body: ['身体', 'Body']
            };
            const pair = map[key];
            if (pair) return store.lang === 'zh' ? pair[0] : pair[1];
            return key;
        };
        const attributeDisplay = (a) => {
            if (!a) return '';
            const id = normalizeMcId(a.type || a.attribute || a.id);
            const pair = ATTRIBUTE_NAMES[id];
            const label = pair ? (store.lang === 'zh' ? pair[0] : pair[1]) : id.replace(/^minecraft:/, '').replace(/_/g, ' ');
            const val = Number(a.amount) || 0;
            const op = String(a.operation || 'add_value').toLowerCase();
            let valueText;
            if (op === 'add_multiplied_base' || op === 'multiply_base') valueText = `${val >= 0 ? '+' : ''}${Math.round(val * 1000) / 10}%`;
            else if (op === 'add_multiplied_total' || op === 'multiply_total') valueText = `${val >= 0 ? '+' : ''}${Math.round(val * 1000) / 10}% (总)`;
            else valueText = `${val >= 0 ? '+' : ''}${val}`;
            const slot = a.slot && a.slot !== 'any' ? ` [${slotLabelName(a.slot)}]` : '';
            return `${store.lang === 'zh' ? '属性' : 'Attr'}: ${label} ${valueText}${slot}`;
        };
        const durabilityText = (item) => {
            if (!item) return '';
            const damage = Math.max(0, Number(item.damage) || 0);
            const max = Number(item.maxDamage);
            if (Number.isFinite(max) && max > 0) return `${store.lang === 'zh' ? '耐久' : 'Durability'}: ${Math.max(0, max - damage)}/${max}`;
            return `${store.lang === 'zh' ? '耐久消耗' : 'Damage'}: ${damage}`;
        };
        const slotLabel = (slot) => {
            const n = Number(slot);
            if (n >= 0 && n <= 8) return `${store.lang === 'zh' ? '快捷栏' : 'Hotbar'} ${n + 1}`;
            if (n === -106) return store.lang === 'zh' ? '副手' : 'Off-hand';
            if (n === 103) return store.lang === 'zh' ? '头盔' : 'Helmet';
            if (n === 102) return store.lang === 'zh' ? '胸甲' : 'Chestplate';
            if (n === 101) return store.lang === 'zh' ? '护腿' : 'Leggings';
            if (n === 100) return store.lang === 'zh' ? '靴子' : 'Boots';
            if (n >= 9 && n <= 35) return `${store.lang === 'zh' ? '背包' : 'Slot'} ${n}`;
            return `${store.lang === 'zh' ? '槽位' : 'Slot'} ${n}`;
        };

        const NON_CUBE_BLOCK_RE = /(?:^|_)(?:slab|stairs|fence|fence_gate|wall|door|trapdoor|pane|bars|anvil|button|pressure_plate|sign|hanging_sign|banner|bed|rail|ladder|torch|candle|campfire|lectern|loom|stonecutter|grindstone|smithing_table|fletching_table|scaffolding|chain|lantern|sapling|flower|tulip|dandelion|poppy|orchid|allium|bluet|daisy|cornflower|lily_of_the_valley|wither_rose|sunflower|lilac|rose_bush|peony|mushroom|fungus|roots|vines|coral|kelp|seagrass|pickle|lily_pad|cactus|sugar_cane|bamboo|jack_o_lantern)(?:_|$)/;
        const isBlockItem = (item) => {
            if (!item) return false;
            const meta = itemNameMap.value.get(item.id);
            // 仅真正完整方块（building_blocks 分类且排除台阶/楼梯/栅栏/火把/铁砧等非立方体）
            if (!meta || meta.category !== 'building_blocks') return false;
            const id = String(item.id || '').replace(/^minecraft:/, '').toLowerCase();
            return !NON_CUBE_BLOCK_RE.test(id);
        };

        // 3D 玩家皮肤模型：64x64 皮肤贴图映射到 6 个身体部件的 6 个面
        const SKIN_U = 3;
        const skinPartDefs = [
            { name: 'head', x: 4, y: 0, w: 8, h: 8, d: 8, faces: { front: [8, 8], back: [24, 8], left: [0, 8], right: [16, 8], top: [8, 0], bottom: [16, 0] } },
            { name: 'body', x: 4, y: 8, w: 8, h: 12, d: 4, faces: { front: [20, 20], back: [32, 20], left: [16, 20], right: [28, 20], top: [20, 16], bottom: [28, 16] } },
            { name: 'armR', x: 0, y: 8, w: 4, h: 12, d: 4, faces: { front: [44, 20], back: [52, 20], left: [40, 20], right: [48, 20], top: [44, 16], bottom: [48, 16] } },
            { name: 'armL', x: 12, y: 8, w: 4, h: 12, d: 4, faces: { front: [36, 52], back: [44, 52], left: [32, 52], right: [40, 52], top: [36, 48], bottom: [40, 48] } },
            { name: 'legR', x: 4, y: 20, w: 4, h: 12, d: 4, faces: { front: [4, 20], back: [12, 20], left: [0, 20], right: [8, 20], top: [4, 16], bottom: [8, 16] } },
            { name: 'legL', x: 8, y: 20, w: 4, h: 12, d: 4, faces: { front: [20, 52], back: [28, 52], left: [16, 52], right: [24, 52], top: [20, 48], bottom: [24, 48] } }
        ];
        const buildSkinPart = (p) => {
            const faces = [];
            for (const [face, coords] of Object.entries(p.faces)) {
                faces.push({
                    face,
                    sx: coords[0],
                    sy: coords[1],
                    style: { backgroundPosition: `${-coords[0] * SKIN_U}px ${-coords[1] * SKIN_U}px` }
                });
            }
            return {
                name: p.name,
                style: {
                    left: `${p.x * SKIN_U}px`, top: `${p.y * SKIN_U}px`,
                    width: `${p.w * SKIN_U}px`, height: `${p.h * SKIN_U}px`,
                    '--w': `${p.w * SKIN_U}px`, '--h': `${p.h * SKIN_U}px`, '--d': `${p.d * SKIN_U}px`,
                    '--hw': `${(p.w * SKIN_U) / 2}px`, '--hh': `${(p.h * SKIN_U) / 2}px`, '--hd': `${(p.d * SKIN_U) / 2}px`
                },
                faces
            };
        };
        const skinParts = computed(() => skinPartDefs.map(p => {
            let def = p;
            if (skinIsLegacy.value) {
                if (p.name === 'armL') def = { ...p, faces: skinPartDefs.find(x => x.name === 'armR').faces };
                else if (p.name === 'legL') def = { ...p, faces: skinPartDefs.find(x => x.name === 'legR').faces };
            }
            return buildSkinPart(def);
        }));

        const defaultSkinCache = {};
        const drawDefaultSkin = (canvas, isAlex) => {
            canvas.width = 64; canvas.height = 64;
            const ctx = canvas.getContext('2d');
            ctx.clearRect(0, 0, 64, 64);
            const rect = (x, y, w, h, color) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); };
            const skin = isAlex ? '#dfaa78' : '#b47f63';
            const hair = isAlex ? '#b25324' : '#271e11';
            const shirt = isAlex ? '#357850' : '#2e9e9e';
            const pants = isAlex ? '#4a3c2f' : '#3d3d9e';
            const shoe = '#4a4a4a';
            // head
            rect(8, 0, 8, 8, hair); rect(16, 0, 8, 8, skin);
            rect(0, 8, 32, 8, skin);
            rect(8, 8, 8, 8, hair); rect(8, 10, 8, 6, skin);
            rect(9, 12, 1, 1, '#ffffff'); rect(10, 12, 1, 1, '#2a3b8f'); rect(13, 12, 1, 1, '#2a3b8f'); rect(14, 12, 1, 1, '#ffffff');
            rect(11, 14, 2, 1, '#95634c'); rect(10, 15, 4, 1, '#593922');
            // body
            rect(20, 16, 8, 4, shirt); rect(28, 16, 8, 4, shirt);
            rect(16, 20, 4, 12, shirt); rect(20, 20, 8, 12, shirt); rect(28, 20, 4, 12, shirt); rect(32, 20, 8, 12, shirt);
            // right arm
            rect(40, 16, 16, 16, skin);
            rect(40, 20, 16, 4, shirt); rect(44, 16, 8, 4, shirt);
            rect(40, 24, 16, 8, skin);
            // left arm
            rect(32, 48, 16, 16, skin);
            rect(32, 52, 16, 4, shirt); rect(36, 48, 8, 4, shirt);
            rect(32, 56, 16, 8, skin);
            // right leg
            rect(0, 16, 16, 16, pants); rect(0, 29, 16, 3, shoe); rect(4, 16, 8, 4, pants);
            // left leg
            rect(16, 48, 16, 16, pants); rect(16, 61, 16, 3, shoe); rect(20, 48, 8, 4, pants);
            return ctx;
        };
        const makeDefaultSkinDataUrl = (isAlex) => {
            const key = isAlex ? 'alex' : 'steve';
            if (defaultSkinCache[key]) return defaultSkinCache[key];
            const canvas = document.createElement('canvas');
            drawDefaultSkin(canvas, isAlex);
            const url = canvas.toDataURL('image/png');
            defaultSkinCache[key] = url;
            return url;
        };
        const makeAvatarFallbackSkin = (isAlex, avatarImg) => {
            try {
                const canvas = document.createElement('canvas');
                const ctx = drawDefaultSkin(canvas, isAlex);
                ctx.imageSmoothingEnabled = false;
                // 将头像正面覆盖到头部正面 8x8 区域（皮肤 UV 8,8）
                ctx.drawImage(avatarImg, 8, 8, 8, 8);
                return canvas.toDataURL('image/png');
            } catch (_) {
                return makeDefaultSkinDataUrl(isAlex);
            }
        };

        const prepareInventorySkin = (name) => {
            const seq = ++skinRequestSeq;
            const isAlex = ((String(name || '').charCodeAt(0) || 0) + String(name || '').length) % 2 === 1;
            skinIsLegacy.value = false;
            inventorySkinUrl.value = makeDefaultSkinDataUrl(isAlex);
            try {
                let fullSkinLoaded = false;
                // 立即并行加载头像作为兜底预览：完整皮肤较慢或 404 时也能先显示玩家脸部
                try {
                    const av = new Image();
                    av.onload = () => {
                        if (seq !== skinRequestSeq || fullSkinLoaded) return;
                        inventorySkinUrl.value = makeAvatarFallbackSkin(isAlex, av);
                    };
                    av.onerror = () => {};
                    av.src = `/api/avatar?player=${encodeURIComponent(name)}&size=64&v=5`;
                } catch (_) {}
                const img = new Image();
                img.onload = () => {
                    if (seq !== skinRequestSeq) return;
                    fullSkinLoaded = true;
                    skinIsLegacy.value = img.naturalHeight === 32;
                    inventorySkinUrl.value = img.src;
                };
                img.onerror = () => {};
                img.src = `/api/player-skin/${encodeURIComponent(name)}?t=${Date.now()}`;
            } catch (_) {}
        };

        const computeTooltipPos = (clientX, clientY) => {
            const el = invTooltipEl.value;
            const w = el ? Math.max(120, el.offsetWidth) : 280;
            const h = el ? Math.max(60, el.offsetHeight) : 180;
            const gap = 14;
            const pad = 8;
            let x = clientX + gap;
            let y = clientY + gap;
            if (x + w > window.innerWidth - pad) x = clientX - w - gap;
            if (y + h > window.innerHeight - pad) y = clientY - h - gap;
            x = Math.max(pad, Math.min(x, Math.max(pad, window.innerWidth - w - pad)));
            y = Math.max(pad, Math.min(y, Math.max(pad, window.innerHeight - h - pad)));
            return { x, y };
        };
        const showItemTooltip = (ev, item) => {
            if (!item) return;
            const clientX = Number(ev && ev.clientX) || 0;
            const clientY = Number(ev && ev.clientY) || 0;
            const pos = computeTooltipPos(clientX, clientY);
            invTooltip.value = { visible: true, x: pos.x, y: pos.y, cx: clientX, cy: clientY, item };
            nextTick(() => {
                if (!invTooltip.value.visible || invTooltip.value.item !== item) return;
                const fixed = computeTooltipPos(invTooltip.value.cx, invTooltip.value.cy);
                invTooltip.value.x = fixed.x;
                invTooltip.value.y = fixed.y;
            });
        };
        const moveItemTooltip = (ev) => {
            if (!invTooltip.value.visible) return;
            const clientX = Number(ev && ev.clientX) || 0;
            const clientY = Number(ev && ev.clientY) || 0;
            const pos = computeTooltipPos(clientX, clientY);
            invTooltip.value.x = pos.x;
            invTooltip.value.y = pos.y;
            invTooltip.value.cx = clientX;
            invTooltip.value.cy = clientY;
        };
        const hideItemTooltip = () => { invTooltip.value.visible = false; };

        const inventorySlotMap = computed(() => {
            const map = {};
            for (const item of inventoryItems.value || []) {
                if (item && Number.isFinite(Number(item.slot))) map[Number(item.slot)] = item;
            }
            return map;
        });
        const inventoryArmorSlots = computed(() => [103, 102, 101, 100].map(slot => ({ slot, item: inventorySlotMap.value[slot] || null })));
        const inventoryOffhandItem = computed(() => inventorySlotMap.value[-106] || null);
        const inventoryMainSlots = computed(() => Array.from({ length: 27 }, (_, i) => ({ slot: i + 9, item: inventorySlotMap.value[i + 9] || null })));
        const inventoryHotbarSlots = computed(() => Array.from({ length: 9 }, (_, i) => ({ slot: i, item: inventorySlotMap.value[i] || null })));
        const inventoryTotalCount = computed(() => (inventoryItems.value || []).reduce((sum, it) => sum + (Number(it && it.count) || 0), 0));
        const inventoryUniqueCount = computed(() => new Set((inventoryItems.value || []).map(it => it && it.id).filter(Boolean)).size);
        const inventoryHealthText = computed(() => {
            const h = Number(inventoryMeta.value && inventoryMeta.value.health);
            return Number.isFinite(h) && inventoryMeta.value.health !== null && inventoryMeta.value.health !== undefined ? `${Math.round(h * 10) / 10} / 20` : '—';
        });
        const inventoryFoodText = computed(() => {
            const f = Number(inventoryMeta.value && inventoryMeta.value.food);
            return Number.isFinite(f) && inventoryMeta.value.food !== null && inventoryMeta.value.food !== undefined ? `${Math.round(f)} / 20` : '—';
        });
        const inventoryPositionText = computed(() => {
            const p = inventoryMeta.value && inventoryMeta.value.pos;
            if (!p || ![p.x, p.y, p.z].every(v => Number.isFinite(Number(v)))) return '—';
            const dim = String((inventoryMeta.value && inventoryMeta.value.dimension) || '').toLowerCase();
            const dimLabel = dim.includes('nether') ? (store.lang === 'zh' ? '下界' : 'Nether')
                : (dim.includes('the_end') || dim.endsWith(':end')) ? (store.lang === 'zh' ? '末地' : 'The End')
                    : dim ? (store.lang === 'zh' ? '主世界' : 'Overworld') : '';
            const coords = `X ${Math.round(Number(p.x))} Y ${Math.round(Number(p.y))} Z ${Math.round(Number(p.z))}`;
            return dimLabel ? `${dimLabel} · ${coords}` : coords;
        });
        const inventoryLastActiveText = computed(() => {
            const ts = (inventoryMeta.value && inventoryMeta.value.lastSeenAt) || playerLastSeen(inventoryTarget.value);
            return ts ? formatPlayerLastSeen(ts) : '—';
        });

        const inventoryIcon = (item) => {
            if (!item) return '/img/items/0.png';
            const no = itemIconMap.value.get(item.id);
            return no !== undefined ? `/img/items/${no}.png` : '/img/items/0.png';
        };

        const inventoryItemName = (item) => {
            if (!item) return '';
            if (item.displayName) return item.displayName;
            const names = itemNameMap.value.get(item.id);
            if (names) return store.lang === 'zh' ? names.cn : names.en;
            return item.id || '';
        };

        const inventoryItemTip = (item) => {
            if (!item) return '';
            const lines = [inventoryItemName(item), item.id || ''];
            if (Number(item.count) > 1) lines.push(`x${item.count}`);
            if (Number(item.damage) > 0) lines.push(`${store.lang === 'zh' ? '耐久消耗' : 'Damage'}: ${item.damage}`);
            if (Array.isArray(item.enchantments) && item.enchantments.length) {
                const ench = item.enchantments.map(e => `${String(e.id || '').replace(/^minecraft:/, '')} ${e.lvl || e.level || 0}`).join(' / ');
                lines.push(`${$t('players.enchanted')}: ${ench}`);
            }
            return lines.filter(Boolean).join('\n');
        };

        const openInventory = async (player) => {
            const name = typeof player === 'string' ? player : (player && player.name) || '';
            if (!name) return;
            activeMenu.value = null;
            mobileActionPlayer.value = null;
            inventoryTarget.value = name;
            inventoryItems.value = [];
            inventoryMeta.value = {};
            inventoryError.value = '';
            hideItemTooltip();
            prepareInventorySkin(name);
            inventoryLoading.value = true;
            showInventoryModal.value = true;
            try {
                const res = await api.get(`/api/server/player-inventory/${encodeURIComponent(name)}`);
                const data = res && res.data ? res.data : {};
                inventoryItems.value = Array.isArray(data.items) ? data.items : [];
                inventoryMeta.value = data;
            } catch (e) {
                inventoryError.value = (e && e.response && e.response.data && e.response.data.error) || (e && e.message) || 'Failed to load player inventory';
            } finally {
                inventoryLoading.value = false;
            }
        };

        const closeInventory = () => {
            hideItemTooltip();
            showInventoryModal.value = false;
        };

        const refreshInventory = () => {
            if (inventoryTarget.value && !inventoryLoading.value) return openInventory(inventoryTarget.value);
        };

        const askWhitelist = (player, action) => {
            sendCmd(`whitelist ${action} ${player}`);
            setTimeout(loadLists, 1000);
        };
        const askOp = (player) => {
            sendCmd(`op ${player}`);
            setTimeout(loadLists, 1000);
        };
        const askDeop = (player) => {
            sendCmd(`deop ${player}`);
            setTimeout(loadLists, 1000);
        };
        const askBan = (player) => openModal({
            title: `${$t('players.ban')} ${player}`, message: $t('players.ban_reason_prompt'), mode: 'input', inputValue: '',
            placeholder: $t('players.ban_reason_placeholder'),
            callback: (val) => { sendCmd(`ban ${player}${val ? ' ' + val : ''}`); setTimeout(loadLists, 1000); }
        });
        const askBanIp = (player) => openModal({
            title: `${$t('players.ban_ip')} ${player}`, message: $t('players.ban_reason_prompt'), mode: 'input', inputValue: '',
            placeholder: $t('players.ban_reason_placeholder'),
            callback: (val) => { sendCmd(`ban-ip ${player}${val ? ' ' + val : ''}`); setTimeout(loadLists, 1000); }
        });

        const fetchPlayerPings = async () => {
            if (!store.isRunning || store.onlinePlayers.length === 0) return;
            try {
                const res = await api.get('/api/server/player-pings');
                if (res.data && typeof res.data === 'object') {
                    playerPings.value = res.data;
                }
            } catch (e) { }
        };

        const loadOnlinePlayers = async () => {
            try {
                const res = await api.get('/api/server/status');
                if (res.data && Array.isArray(res.data.onlinePlayers)) {
                    store.onlinePlayers = res.data.onlinePlayers;
                }
            } catch (e) { }
        };

        const loadPlayerDirectory = async () => {
            try {
                const res = await api.get('/api/server/players');
                if (res.data && Array.isArray(res.data.players)) {
                    allPlayerMeta.value = res.data.players;
                }
            } catch (e) { }
        };

        let pingInterval = null;

        onMounted(() => {
            loadOnlinePlayers();
            loadPlayerDirectory();
            sendCmd('list');
            loadLists();
            loadCreativeItems();
            document.addEventListener('click', closeMenu);
            window.addEventListener('scroll', closeMenu, { passive: true });
            window.addEventListener('resize', closeMenu, { passive: true });
            fetchPlayerPings();
            pingInterval = setInterval(() => {
                loadOnlinePlayers();
                loadPlayerDirectory();
                fetchPlayerPings();
            }, 5000);

            // 动态加入 Minecraft 创造模式风格 CSS
            if (!document.getElementById('mc-creative-inv-style')) {
                const style = document.createElement('style');
                style.id = 'mc-creative-inv-style';
                style.innerHTML = `
                    .mc-slots-container {
                        background: var(--c-bg-base) !important;
                        border: 1px solid var(--c-border) !important;
                        border-radius: 12px;
                        padding: 10px;
                        height: 290px;
                        overflow-y: auto;
                    }
                    .mc-slots-grid {
                        display: grid;
                        grid-template-columns: repeat(9, 1fr);
                        gap: 8px;
                    }
                    .mc-item-slot {
                        aspect-ratio: 1;
                        background: var(--c-surface);
                        border: 1px solid var(--c-border);
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        cursor: pointer;
                        position: relative;
                        transition: all 0.15s ease;
                        border-radius: 8px;
                        perspective: 220px;
                        overflow: visible;
                    }
                    .mc-item-slot .inv-icon-3d { width: 34px; height: 34px; }
                    .mc-item-slot .inventory-item-img { width: 32px; height: 32px; }
                    .mc-item-slot .inv-block-cube { --cube-half: 17px; width: 34px; height: 34px; }
                    .mc-item-slot:hover .inv-block-cube { transform: rotateX(-18deg) rotateY(-62deg) translateZ(3px) scale(1.08); }
                    .mc-item-slot:hover .inv-icon-3d { transform: rotateY(-22deg) rotateX(12deg) translateZ(2px) scale(1.08); }
                    .mc-selected-icon-box { perspective: 220px; overflow: visible; }
                    .mc-selected-icon-box .inv-icon-3d { width: 38px; height: 38px; }
                    .mc-selected-icon-box .inventory-item-img { width: 36px; height: 36px; }
                    .mc-selected-icon-box .inv-block-cube { --cube-half: 18px; width: 36px; height: 36px; }
                    .mc-item-slot:hover {
                        background: var(--c-bg-base);
                        border-color: var(--c-primary);
                        transform: translateY(-2px);
                    }
                    .mc-item-slot.active {
                        background: var(--c-primary-subtle) !important;
                        border-color: var(--c-primary) !important;
                        border-width: 2px !important;
                    }
                    .mc-item-slot.empty {
                        cursor: default;
                        background: transparent;
                        border: 1px dashed var(--c-border);
                        opacity: 0.25;
                    }
                    .mc-item-slot.empty:hover {
                        background: transparent;
                        transform: none;
                        border-color: var(--c-border);
                    }
                    .mc-item-img {
                        object-fit: contain;
                        image-rendering: pixelated;
                        image-rendering: crisp-edges;
                        user-select: none;
                    }
                    .mc-item-slot .mc-item-tooltip {
                        visibility: hidden;
                        background: var(--c-surface-elevated);
                        border: 1px solid var(--c-border);
                        color: var(--c-text-primary);
                        text-align: center;
                        border-radius: 8px;
                        padding: 8px 12px;
                        position: absolute;
                        z-index: 1100;
                        bottom: 125%;
                        left: 50%;
                        transform: translateX(-50%);
                        white-space: nowrap;
                        box-shadow: var(--card-shadow-hover);
                        font-size: 0.75rem;
                        line-height: 1.4;
                    }
                    .mc-item-slot:hover .mc-item-tooltip {
                        visibility: visible;
                    }
                    .mc-selection-details {
                        background: var(--c-bg-base) !important;
                        border: 1px solid var(--c-border) !important;
                        border-radius: 12px;
                    }
                    .mc-selected-icon-box {
                        width: 50px;
                        height: 50px;
                        background: var(--c-surface);
                        border: 1px solid var(--c-border);
                        border-radius: 8px;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                    }
                    @media (max-width: 768px) {
                        .mc-slots-grid {
                            grid-template-columns: repeat(6, 1fr);
                        }
                    }
                    @media (max-width: 480px) {
                        .mc-slots-grid {
                            grid-template-columns: repeat(4, 1fr);
                        }
                    }
                    /* 玩家背包查看样式 */
                    .inv-top-area {
                        background: var(--c-bg-base);
                        border: 1px solid var(--c-border);
                        border-radius: 8px;
                        padding: 12px;
                    }
                    .inv-equip-row { display: flex; align-items: flex-start; gap: 12px; flex-wrap: nowrap; }
                    .inv-armor-block { flex: 0 0 auto; }
                    .inv-armor-column { display: flex; flex-direction: column; gap: 5px; }
                    .inv-offhand-block { flex: 0 0 auto; align-self: center; }
                    .inv-armor-column .inventory-slot.armor-slot,
                    .inv-offhand-block .inventory-slot.armor-slot { width: 40px; height: 40px; }
                    .inv-equip-info { flex: 1 1 0; min-width: 0; max-width: none; margin-left: 0; align-self: stretch; padding: 7px 9px; border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface); display: flex; flex-direction: column; justify-content: center; gap: 5px; font-size: .74rem; }
                    .inv-info-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; white-space: nowrap; }
                    .inv-info-label { color: var(--c-text-secondary); flex: 0 0 auto; }
                    .inv-info-value { color: var(--c-text-primary); font-weight: 700; font-variant-numeric: tabular-nums; text-align: right; overflow: hidden; text-overflow: ellipsis; }
                    .inv-info-value.mono { font-family: ui-monospace, Consolas, monospace; font-size: .68rem; }
                    .inv-grid-title { max-width: 500px; margin-left: auto; margin-right: auto; }
                    .inventory-grid {
                        display: grid;
                        grid-template-columns: repeat(9, 1fr);
                        gap: 3px;
                        background: var(--c-bg-base);
                        padding: 6px;
                        border-radius: 8px;
                        border: 1px solid var(--c-border);
                        max-width: 500px;
                        margin-left: auto;
                        margin-right: auto;
                    }
                    .inventory-grid.hotbar-grid {
                        background: rgba(var(--c-primary-rgb), 0.05);
                    }
                    .inventory-slot {
                        aspect-ratio: 1;
                        background: var(--c-surface);
                        border: 1px solid var(--c-border);
                        border-radius: 4px;
                        position: relative;
                    }
                    .inventory-slot.armor-slot {
                        width: 40px;
                        height: 40px;
                        aspect-ratio: unset;
                    }
                    .inventory-slot.armor-slot .inventory-item-img { width: 32px; height: 32px; }
                    .inventory-slot.armor-slot .inv-icon-3d { width: 32px; height: 32px; }
                    .inventory-slot.armor-slot .inv-block-cube { --cube-half: 13px; width: 26px; height: 26px; }
                    .inventory-slot.has-item {
                        background: rgba(var(--c-primary-rgb), 0.05);
                    }
                    .inventory-item {
                        width: 100%;
                        height: 100%;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        position: relative;
                    }
                    .inventory-item-img {
                        width: 36px;
                        height: 36px;
                        object-fit: contain;
                        image-rendering: pixelated;
                        filter: drop-shadow(1px 2px 1px rgba(0,0,0,0.35));
                        transition: transform 0.15s ease, filter 0.15s ease;
                    }
                    .inventory-item:hover .inventory-item-img {
                        transform: scale(1.15) translateY(-1px);
                        filter: drop-shadow(2px 3px 2px rgba(0,0,0,0.45));
                    }
                    .inventory-item-text {
                        width: 30px;
                        height: 30px;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        font-size: 14px;
                        font-weight: bold;
                        color: #fff;
                        background: rgba(80,80,80,0.8);
                        border-radius: 3px;
                    }
                    .inventory-item-count {
                        position: absolute;
                        bottom: 1px;
                        right: 2px;
                        font-size: 10px;
                        font-weight: bold;
                        color: #fff;
                        text-shadow: 1px 1px 1px #000;
                    }
                    .inventory-item .inventory-item-tooltip {
                        visibility: hidden;
                        position: absolute;
                        background: var(--c-surface-elevated);
                        border: 1px solid var(--c-border);
                        padding: 8px 12px;
                        border-radius: 8px;
                        bottom: 100%;
                        left: 50%;
                        transform: translateX(-50%);
                        z-index: 1100;
                        white-space: nowrap;
                        box-shadow: var(--card-shadow-hover);
                        font-size: 0.75rem;
                    }
                    .inventory-item:hover .inventory-item-tooltip {
                        visibility: visible;
                    }
                    .inventory-slot { perspective: 220px; overflow: visible; }
                    .inventory-grid { overflow: visible; }
                    .inventory-item { perspective: 220px; }
                    .inv-icon-wrap { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; position: relative; transform-style: preserve-3d; pointer-events: none; }
                    .inv-icon-3d { width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; transform: rotateY(-12deg) rotateX(8deg); transition: transform .18s ease, filter .18s ease; filter: drop-shadow(1px 2px 1px rgba(0,0,0,.45)); transform-style: preserve-3d; }
                    .inventory-slot:hover .inv-icon-3d { transform: rotateY(-24deg) rotateX(14deg) translateZ(3px) scale(1.16); filter: drop-shadow(2px 4px 2px rgba(0,0,0,.5)); }
                    .inv-block-cube { --cube-half: 15px; width: 30px; height: 30px; position: relative; transform-style: preserve-3d; transform: rotateX(-22deg) rotateY(-38deg); transition: transform .2s ease; }
                    .inventory-slot:hover .inv-block-cube { transform: rotateX(-18deg) rotateY(-62deg) translateZ(3px) scale(1.14); }
                    .inv-block-face { position: absolute; inset: 0; background-size: 100% 100%; background-repeat: no-repeat; image-rendering: pixelated; backface-visibility: hidden; box-shadow: none; border: 0; outline: 0; }
                    .inv-block-face.face-front { transform: translateZ(var(--cube-half)); filter: brightness(1); }
                    .inv-block-face.face-back { transform: rotateY(180deg) translateZ(var(--cube-half)); filter: brightness(.55); }
                    .inv-block-face.face-right { transform: rotateY(90deg) translateZ(var(--cube-half)); filter: brightness(.72); }
                    .inv-block-face.face-left { transform: rotateY(-90deg) translateZ(var(--cube-half)); filter: brightness(.85); }
                    .inv-block-face.face-top { transform: rotateX(90deg) translateZ(var(--cube-half)); filter: brightness(1.16); }
                    .inv-block-face.face-bottom { transform: rotateX(-90deg) translateZ(var(--cube-half)); filter: brightness(.45); }
                    .inv-player-stage { width: 156px; height: 176px; flex: 0 0 auto; display: flex; align-items: center; justify-content: center; perspective: 620px; border-radius: 12px; background: radial-gradient(circle at 50% 38%, rgba(var(--c-primary-rgb), .18), rgba(0,0,0,.22) 68%); border: 1px solid var(--c-border); overflow: hidden; }
                    .inv-skin-rotor { width: 48px; height: 96px; position: relative; transform-style: preserve-3d; transform-origin: 50% 45%; animation: invSkinSpin 18s linear infinite; }
                    @keyframes invSkinSpin { 0% { transform: rotateX(-8deg) rotateY(-35deg); } 100% { transform: rotateX(-8deg) rotateY(325deg); } }
                    .inv-skin-model { --u: 3px; position: absolute; left: 0; top: 0; width: 48px; height: 96px; transform-style: preserve-3d; animation: invWalkBob 0.55s ease-in-out infinite alternate; }
                    .inv-skin-model.is-legacy .inv-skin-face { background-size: 192px 96px; }
                    @keyframes invWalkBob { from { transform: translateY(0); } to { transform: translateY(-1.5px); } }
                    .inv-skin-box { position: absolute; transform-style: preserve-3d; transform-origin: 50% 0%; }
                    .inv-skin-box.part-armR { animation: invWalkArmR 0.9s ease-in-out infinite; }
                    .inv-skin-box.part-armL { animation: invWalkArmL 0.9s ease-in-out infinite; }
                    .inv-skin-box.part-legR { animation: invWalkLegR 0.9s ease-in-out infinite; }
                    .inv-skin-box.part-legL { animation: invWalkLegL 0.9s ease-in-out infinite; }
                    @keyframes invWalkArmR { 0%, 100% { transform: rotateX(24deg); } 50% { transform: rotateX(-24deg); } }
                    @keyframes invWalkArmL { 0%, 100% { transform: rotateX(-24deg); } 50% { transform: rotateX(24deg); } }
                    @keyframes invWalkLegR { 0%, 100% { transform: rotateX(-26deg); } 50% { transform: rotateX(26deg); } }
                    @keyframes invWalkLegL { 0%, 100% { transform: rotateX(26deg); } 50% { transform: rotateX(-26deg); } }
                    .inv-skin-face { position: absolute; left: 50%; top: 50%; background-image: var(--skin-url); background-repeat: no-repeat; background-size: 192px 192px; image-rendering: pixelated; backface-visibility: hidden; }
                    .inv-skin-face.face-front { width: var(--w); height: var(--h); transform: translate(-50%, -50%) translateZ(var(--hd)); }
                    .inv-skin-face.face-back { width: var(--w); height: var(--h); transform: translate(-50%, -50%) rotateY(180deg) translateZ(var(--hd)); }
                    .inv-skin-face.face-right { width: var(--d); height: var(--h); transform: translate(-50%, -50%) rotateY(90deg) translateZ(var(--hw)); }
                    .inv-skin-face.face-left { width: var(--d); height: var(--h); transform: translate(-50%, -50%) rotateY(-90deg) translateZ(var(--hw)); }
                    .inv-skin-face.face-top { width: var(--w); height: var(--d); transform: translate(-50%, -50%) rotateX(90deg) translateZ(var(--hh)); }
                    .inv-skin-face.face-bottom { width: var(--w); height: var(--d); transform: translate(-50%, -50%) rotateX(-90deg) translateZ(var(--hh)); }
                    .mc-inv-tooltip { position: fixed; z-index: 4000; pointer-events: none; max-width: 380px; min-width: 160px; background: rgba(16, 0, 16, 0.94); border: 2px solid #2c0b4a; box-shadow: inset 0 0 0 1px rgba(160, 100, 220, .35), 0 8px 22px rgba(0, 0, 0, .55); border-radius: 3px; padding: 8px 10px; color: #dddddd; font-family: ui-monospace, Consolas, 'Minecraftia', monospace; font-size: 12px; line-height: 1.5; text-shadow: 1px 1px 0 #000; word-break: break-word; }
                    .mc-inv-tooltip .mc-tip-name { color: #fff; font-weight: 700; font-size: 13px; }
                    .mc-inv-tooltip .mc-tip-name.is-enchanted { color: #55ffff; }
                    .mc-inv-tooltip .mc-tip-id { color: #8b8b8b; font-size: 10px; margin-bottom: 4px; }
                    .mc-inv-tooltip .mc-tip-section { margin-top: 3px; }
                    .mc-inv-tooltip .mc-tip-ench { color: #a8a8ff; }
                    .mc-inv-tooltip .mc-tip-attr { color: #7ec850; }
                    .mc-inv-tooltip .mc-tip-effect { color: #ff77ff; }
                    .mc-inv-tooltip .mc-tip-unbreakable { color: #55ffff; }
                    .mc-inv-tooltip .mc-tip-durability { color: #aaaaaa; }
                    .mc-inv-tooltip .mc-tip-lore { color: #aaaaaa; font-style: italic; }
                    .mc-inv-tooltip .mc-tip-footer { color: #777; font-size: 10px; margin-top: 4px; border-top: 1px solid rgba(255, 255, 255, .1); padding-top: 3px; }
                    .player-card.player-offline { opacity: .82; }
                    .player-card.player-offline:hover { opacity: 1; }
                    .player-stats-summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(138px, 1fr)); gap: 8px; margin-bottom: 14px; }
                    .player-stat-card { display: flex; align-items: center; gap: 9px; padding: 8px 10px; border: 1px solid var(--c-border); border-radius: 10px; background: var(--c-bg-base); }
                    .player-stat-card .player-stat-icon { width: 30px; height: 30px; flex: 0 0 auto; border-radius: 8px; display: flex; align-items: center; justify-content: center; background: rgba(var(--c-primary-rgb), .12); color: var(--c-primary); }
                    .player-stat-card .player-stat-label { font-size: .68rem; color: var(--c-text-secondary); line-height: 1.2; }
                    .player-stat-card .player-stat-value { font-size: .95rem; font-weight: 700; color: var(--c-text-primary); line-height: 1.3; font-variant-numeric: tabular-nums; }
                    .player-stats-tabs { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 6px; margin-bottom: 10px; scrollbar-width: thin; }
                    .player-stats-tab { border: 1px solid var(--c-border); background: var(--c-surface); color: var(--c-text-secondary); border-radius: 999px; padding: 5px 12px; font-size: .78rem; white-space: nowrap; display: inline-flex; align-items: center; gap: 5px; cursor: pointer; transition: all .15s ease; }
                    .player-stats-tab:hover { border-color: rgba(var(--c-primary-rgb), .4); color: var(--c-primary); }
                    .player-stats-tab.active { background: rgba(var(--c-primary-rgb), .14); color: var(--c-primary); border-color: rgba(var(--c-primary-rgb), .45); font-weight: 700; }
                    .player-stats-tab .badge { font-size: .62rem; }
                    .player-stats-list { max-height: 46vh; overflow-y: auto; border: 1px solid var(--c-border); border-radius: 10px; background: var(--c-bg-base); }
                    .player-stat-row { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-bottom: 1px solid rgba(var(--c-primary-rgb), .06); font-size: .8rem; }
                    .player-stat-row:last-child { border-bottom: none; }
                    .player-stat-row .stat-icon-box { width: 24px; height: 24px; flex: 0 0 auto; display: flex; align-items: center; justify-content: center; color: var(--c-text-secondary); }
                    .player-stat-row .stat-icon-box img { width: 22px; height: 22px; object-fit: contain; image-rendering: pixelated; }
                    .player-stat-row .stat-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--c-text-secondary); }
                    .player-stat-row .stat-value { flex: 0 0 auto; font-weight: 700; color: var(--c-text-primary); font-variant-numeric: tabular-nums; }
                    .inv-inventory-dialog { max-width: 540px; width: calc(100% - 1rem); margin-left: auto; margin-right: auto; }
                    .inv-inventory-content { border-radius: 14px; overflow: hidden; }
                    .inv-inventory-header { padding: 10px 14px; }
                    .inv-inventory-header .modal-title { font-size: 1rem; }
                    .inv-inventory-body { padding: 10px 14px; overflow-y: auto; }
                    @media (max-width: 640px) {
                        .inv-inventory-dialog { max-width: calc(100vw - 12px); width: calc(100vw - 12px); margin: 6px auto; }
                        .inv-inventory-content { max-height: calc(100dvh - 12px); border-radius: 12px !important; }
                        .inv-inventory-header { padding: 8px 10px; }
                        .inv-inventory-header .modal-title { font-size: .92rem; }
                        .inv-inventory-body { padding: 8px 10px !important; }
                        .inv-inventory-body .inventory-summary-row { gap: 8px !important; margin-bottom: 8px !important; justify-content: center; text-align: center; }
                        .inv-inventory-body .inv-top-area { padding: 8px; }
                        .inv-equip-row { gap: 8px; align-items: center; flex-wrap: wrap; justify-content: center; }
                        .inv-armor-column { gap: 3px; }
                        .inv-armor-column .inventory-slot.armor-slot,
                        .inv-offhand-block .inventory-slot.armor-slot { width: 34px; height: 34px; }
                        .inventory-slot.armor-slot .inventory-item-img { width: 26px; height: 26px; }
                        .inventory-slot.armor-slot .inv-icon-3d { width: 26px; height: 26px; }
                        .inventory-slot.armor-slot .inv-block-cube { --cube-half: 9px; width: 18px; height: 18px; }
                        .inv-player-stage { width: 124px; height: 142px; }
                        .inv-equip-info { flex: 1 1 100%; width: 100%; max-width: none; min-width: 0; margin-left: 0; align-self: center; display: grid; grid-template-columns: 1fr 1fr; gap: 4px 10px; padding: 6px 8px; font-size: .72rem; }
                        .inv-info-row { justify-content: space-between; gap: 6px; }
                        .inv-info-value { overflow: visible; text-overflow: clip; }
                        .inv-info-value.mono { font-size: .66rem; }
                        .inv-inventory-body .inventory-grid { max-width: 100%; padding: 4px; gap: 2px; }
                        .inv-inventory-body .inv-grid-title { max-width: 100%; }
                        .inv-inventory-body .inventory-grid .inventory-item-img { width: 26px; height: 26px; }
                        .inv-inventory-body .inventory-grid .inv-icon-3d { width: 26px; height: 26px; }
                        .inv-inventory-body .inventory-grid .inv-block-cube { --cube-half: 11px; width: 22px; height: 22px; }
                        .mc-inv-tooltip { max-width: calc(100vw - 16px); font-size: 11px; }
                    }
                    /* 3D 皮肤查看器 canvas */
                    #inventory-skin-viewer {
                        image-rendering: pixelated;
                        border-radius: 8px;
                    }
                    /* 给予物品弹窗中的物品图标3D增强 */
                    .mc-item-slot .mc-item-img {
                        filter: drop-shadow(1px 2px 1px rgba(0,0,0,0.3));
                        transition: transform 0.15s ease, filter 0.15s ease;
                    }
                    .mc-item-slot:hover .mc-item-img {
                        transform: scale(1.12) translateY(-1px);
                        filter: drop-shadow(2px 3px 2px rgba(0,0,0,0.4));
                    }
                    .mc-selected-icon-box .mc-item-img {
                        filter: drop-shadow(1px 2px 1px rgba(0,0,0,0.3));
                    }
                `;
                document.head.appendChild(style);
            }
        });

        onUnmounted(() => {
            document.removeEventListener('click', closeMenu);
            window.removeEventListener('scroll', closeMenu);
            window.removeEventListener('resize', closeMenu);
            if (pingInterval) clearInterval(pingInterval);
            const style = document.getElementById('mc-creative-inv-style');
            if (style) style.remove();
        });

        return {
            store, listType, listData, newPlayerName, loadLists, modifyList, removeListUser,
            sendCmd, askTeleport, askGamemode, askGiveItem, askEffect, askExperience,
            askTitle, askMessage, askWhitelist, askOp, askDeop, askBan, askBanIp,
            onlineFilter, listFilter, filteredOnline, filteredList,
            allPlayerMeta, isPlayerOnline, playerLastSeen, formatPlayerLastSeen,
            activeMenu, toggleMenu, menuPos, playerPings, pingClass,
            mobileActionPlayer, handleMobileAction,
            
            // 创造背包相关返回
            showGiveModal, targetPlayer, selectedItem, giveQuantity, itemSearchQuery,
            customItemId, filteredItems, emptySlotsCount, closeGiveModal, selectItem,
            onCustomIdInput, confirmGiveItem,
            selectedEnchantment, enchantmentLevel, selectedPotionEffect, selectedPotionVariant, 
            ENCHANTMENTS, POTION_EFFECTS, currentEnchantmentLevels, currentPotionVariants, romanize,
            skullOwner, attachEnchantment, isEnchantable,

            // 状态效果相关返回
            STATUS_EFFECTS, showEffectModal, effectTargetPlayer, selectedEffect, effectDuration,
            effectLevel, hideParticles, closeEffectModal, confirmGiveEffect, clearAllEffects,

            // 背包查看相关返回
            showStatsModal, statsTarget, statsLoading, statsError, statsMeta, statsCategory, statsSearch,
            statsCategories, statsSummary, currentStatsEntries, statsEntryIcon, statsEntryFallbackIcon,
            statsEntryName, formatStatValue, openPlayerStats, closePlayerStats, refreshPlayerStats,
            showInventoryModal, inventoryTarget, inventoryItems, inventoryLoading, inventoryError, inventoryMeta,
            inventoryArmorSlots, inventoryOffhandItem, inventoryMainSlots, inventoryHotbarSlots,
            inventoryTotalCount, inventoryUniqueCount, inventoryHealthText, inventoryFoodText,
            inventoryPositionText, inventoryLastActiveText, inventoryIcon, inventoryItemName, inventoryItemTip,
            inventorySkinUrl, skinIsLegacy, skinParts, invTooltip, invTooltipEl, isBlockItem,
            enchantDisplayName, attributeDisplay, durabilityText, slotLabel,
            potionDisplayName, effectDisplayLine, showItemTooltip, moveItemTooltip, hideItemTooltip,
            openInventory, closeInventory, refreshInventory
        };
    }
};
