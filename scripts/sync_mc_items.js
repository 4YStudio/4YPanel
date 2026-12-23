/**
 * sync_mc_items.js
 *
 * 使用解包后的 Minecraft 原版 jar 资源目录 + 对应的 zh_cn.json 语言文件，
 * 同步生成面板创造模式给物品列表 public/js/items.json 及缺失物品图标 public/img/items/<no>.png。
 *
 * 用法：
 *   node scripts/sync_mc_items.js --jar <解包后的jar目录> --lang-zh <zh_cn.json路径>
 *
 * 说明：
 *  - 物品 ID 来源于 <jar>/assets/minecraft/items/*.json（原版物品注册表）；
 *  - 英文名来源于 <jar>/assets/minecraft/lang/en_us.json；
 *  - 中文名来源于 assetIndex 下载的 zh_cn.json；
 *  - 已存在物品保留原有编号（no）与图标，仅修正/去重、移除当前版本不存在的旧条目；
 *  - 新增物品按模型定义从材质中提取 16x16 图标（与面板原有图标规格一致）。
 */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT_DIR = path.resolve(__dirname, '..');
const OUTPUT_JSON_PATH = path.join(ROOT_DIR, 'public', 'js', 'items.json');
const IMG_DIR = path.join(ROOT_DIR, 'public', 'img', 'items');

function parseArgs(argv) {
    const out = {};
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--jar') out.jar = argv[++i];
        else if (a === '--lang-zh') out.langZh = argv[++i];
        else if (a === '--dry-run') out.dryRun = true;
    }
    if (!out.jar && process.env.MC_JAR_DIR) out.jar = process.env.MC_JAR_DIR;
    if (!out.langZh && process.env.MC_ZH_LANG) out.langZh = process.env.MC_ZH_LANG;
    return out;
}

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function tryReadJson(file) {
    try { return readJson(file); } catch (_) { return null; }
}

// 颜色（用于旗帜/床等无法直接从模型贴图获得图标的特殊物品）
const DYE_COLORS = {
    white: [249, 255, 254], orange: [249, 128, 29], magenta: [199, 78, 189], light_blue: [58, 179, 218],
    yellow: [254, 216, 61], lime: [128, 199, 31], pink: [243, 139, 170], gray: [71, 79, 82],
    light_gray: [157, 157, 151], cyan: [22, 156, 156], purple: [137, 50, 184], blue: [60, 68, 170],
    brown: [131, 84, 50], green: [94, 124, 22], red: [176, 46, 38], black: [29, 29, 33]
};
const COLOR_NAMES = Object.keys(DYE_COLORS);

const MODEL_TEXTURE_PRIORITY = [
    'layer0', 'layer1', 'texture', 'front', 'all', 'top', 'up', 'side', 'end', 'bottom',
    'north', 'east', 'south', 'west'
];

const FOOD_IDS = new Set([
    'apple', 'golden_apple', 'enchanted_golden_apple', 'bread', 'cookie', 'cake', 'pumpkin_pie',
    'melon_slice', 'sweet_berries', 'glow_berries', 'chorus_fruit', 'popped_chorus_fruit', 'carrot',
    'golden_carrot', 'potato', 'baked_potato', 'poisonous_potato', 'beetroot', 'beetroot_soup',
    'mushroom_stew', 'rabbit_stew', 'suspicious_stew', 'wheat', 'dried_kelp', 'honey_bottle',
    'milk_bucket', 'egg', 'rotten_flesh', 'beef', 'porkchop', 'mutton', 'chicken', 'rabbit',
    'cod', 'salmon', 'tropical_fish', 'pufferfish', 'cooked_beef', 'cooked_porkchop',
    'cooked_mutton', 'cooked_chicken', 'cooked_rabbit', 'cooked_cod', 'cooked_salmon',
    'brown_egg', 'blue_egg'
]);

const BREWING_IDS = new Set([
    'potion', 'splash_potion', 'lingering_potion', 'glass_bottle', 'brewing_stand', 'nether_wart',
    'blaze_powder', 'blaze_rod', 'fermented_spider_eye', 'glistering_melon_slice', 'ghast_tear',
    'magma_cream', 'rabbit_foot', 'spider_eye', 'dragon_breath', 'glowstone_dust', 'sugar',
    'red_mushroom', 'brown_mushroom', 'cauldron', 'ominous_bottle', 'phantom_membrane',
    'slime_ball', 'glow_ink_sac', 'ink_sac'
]);

const TOOL_EXACT = new Set([
    'shears', 'flint_and_steel', 'fishing_rod', 'compass', 'clock', 'spyglass', 'lead',
    'name_tag', 'map', 'filled_map', 'carrot_on_a_stick', 'warped_fungus_on_a_stick',
    'brush', 'bucket', 'water_bucket', 'lava_bucket', 'powder_snow_bucket', 'axolotl_bucket',
    'cod_bucket', 'salmon_bucket', 'tropical_fish_bucket', 'pufferfish_bucket', 'tadpole_bucket',
    'sulfur_cube_bucket', 'bundle', 'enchanted_book', 'writable_book', 'written_book', 'book'
]);

const COMBAT_EXACT = new Set([
    'bow', 'crossbow', 'arrow', 'spectral_arrow', 'trident', 'mace', 'shield', 'totem_of_undying',
    'fire_charge', 'wind_charge', 'snowball', 'end_crystal', 'lightning_rod'
]);

const REDSTONE_EXACT = new Set([
    'redstone', 'redstone_torch', 'redstone_lamp', 'redstone_block', 'redstone_ore',
    'deepslate_redstone_ore', 'repeater', 'comparator', 'piston', 'sticky_piston',
    'dispenser', 'dropper', 'hopper', 'observer', 'daylight_detector', 'target',
    'tripwire_hook', 'tripwire', 'lever', 'note_block', 'lectern', 'calibrated_sculk_sensor',
    'sculk_sensor', 'crafter', 'tnt', 'copper_bulb', 'exposed_copper_bulb', 'weathered_copper_bulb',
    'oxidized_copper_bulb', 'waxed_copper_bulb', 'waxed_exposed_copper_bulb',
    'waxed_weathered_copper_bulb', 'waxed_oxidized_copper_bulb', 'lightning_rod',
    'oxidized_lightning_rod', 'exposed_lightning_rod', 'weathered_lightning_rod'
]);

const TRANSPORT_EXACT = new Set(['saddle', 'elytra', 'minecart', 'chest_minecart', 'furnace_minecart', 'tnt_minecart', 'hopper_minecart']);

function categorize(id) {
    // 刷怪蛋与各类模板/碎片
    if (id.endsWith('_spawn_egg')) return 'misc';
    if (id.endsWith('_banner_pattern') || id.endsWith('_pottery_sherd') ||
        id.endsWith('_armor_trim_smithing_template') || id.startsWith('music_disc_') ||
        id.startsWith('disc_fragment') || id.startsWith('smithing_template')) return 'misc';

    // 食物
    if (FOOD_IDS.has(id) || id.endsWith('_stew') || id.endsWith('_soup') || id.startsWith('cooked_')) return 'food';

    // 酿造
    if (BREWING_IDS.has(id)) return 'brewing';
    if (id.endsWith('_potion') || id.endsWith('_arrow')) return 'brewing';

    // 战斗 / 装备
    if (COMBAT_EXACT.has(id)) return 'combat';
    if (/(_sword|_spear|_helmet|_chestplate|_leggings|_boots|_horse_armor|_nautilus_armor|wolf_armor)$/.test(id)) return 'combat';
    if (id.endsWith('_arrow')) return 'combat';

    // 工具
    if (TOOL_EXACT.has(id)) return id === 'book' || id === 'enchanted_book' ? 'tools' : 'tools';
    if (/(pickaxe|shovel|hoe|_axe)$/.test(id) || id.endsWith('_bundle')) return 'tools';

    // 运输
    if (TRANSPORT_EXACT.has(id)) return 'transportation';
    if (/(_boat|_chest_boat|_raft|_chest_raft|_minecart|_rail|_harness)$/.test(id)) return 'transportation';

    // 红石
    if (REDSTONE_EXACT.has(id)) return 'redstone';

    // 旗帜、床、地毯、蜡烛、装饰植物等
    if (id.endsWith('_banner') || id.endsWith('_bed') || id.endsWith('_carpet') || id.endsWith('_cushion')) return 'decorations';
    if (id.endsWith('_candle') || id === 'candle' || /(^|_)(lantern|torch|chain|bars)$/.test(id)) return 'decorations';
    if (/(sapling|_leaves|_tulip|_flower|flower|petal|petals|rose|poppy|dandelion|orchid|daisy|allium|lily|vine|fern|grass|moss|lichen|mushroom|coral|shroomlight|glow_berries|spore_blossom|sea_pickle|azalea|bush|sprout|bud|cluster|amethyst_bud|amethyst_cluster|chorus_flower|pitcher_plant|pitcher_pod|torchflower|eyeblossom|wildflowers|leaf_litter|pink_petals|hanging_sign|_sign|_shelf|flower_pot|decorated_pot|item_frame|glow_item_frame|painting|armor_stand|firework|banner_pattern|spawner|beacon|conduit|end_rod|sea_lantern|glowstone|lily_pad|turtle_egg|sniffer_egg|dragon_egg|frogspawn)$/.test(id)) return 'decorations';

    // 建材
    if (/(_planks|_log|_wood|_hyphae|_stem|_slab|_stairs|_wall|_fence|_fence_gate|_door|_trapdoor|_button|_pressure_plate|_bricks|_brick_slab|_brick_stairs|_brick_wall|_pillar|_glass|_glass_pane|_wool|_concrete|_concrete_powder|_terracotta|_glazed_terracotta|_shulker_box|_mosaic|_tiles|_grate|_bars|_pillar|_block|_log|_stem|_nylium|_shelf|_cushion|_bed|_banner)$/.test(id)) return 'building_blocks';
    if (/(stone|cobblestone|deepslate|andesite|diorite|granite|calcite|tuff|basalt|blackstone|prismarine|sandstone|quartz|purpur|netherrack|soul_soil|soul_sand|magma|obsidian|crying_obsidian|bedrock|dirt|grass|podzol|mycelium|mud|clay|gravel|sand|snow|ice|packed_ice|blue_ice|sculk|amethyst|copper|iron|gold|diamond|emerald|lapis|redstone|coal|netherite|resin|sulfur|cinnabar|brittle_ice)$/.test(id)) {
        // 矿石/原材料交给 materials
        if (/(_ore|ingot|nugget|raw_|gem|shard|crystal|dust|rod|stick|bone|string|feather|leather|hide|scute|shell|pearl|eye|heart|star|breeze|blaze|clay_ball|brick|nether_brick|nether_wart|paper|book|dye|slime_ball|magma_cream|ghast_tear|phantom_membrane|echo_shard|resin_clump|honeycomb|gunpowder|charcoal|coal|diamond|emerald|quartz|amethyst_shard|lapis_lazuli|redstone|glowstone_dust|sugar|flint|clay_ball)$/.test(id)) return 'materials';
        return 'building_blocks';
    }

    // 材料
    if (/(_ore|_ingot|_nugget|raw_|_dye|_shard|_crystal|_dust|_rod|_template)$/.test(id)) return 'materials';
    if (['stick', 'string', 'feather', 'leather', 'flint', 'coal', 'charcoal', 'diamond', 'emerald', 'quartz',
        'amethyst_shard', 'lapis_lazuli', 'redstone', 'glowstone_dust', 'sugar', 'clay_ball', 'brick', 'nether_brick',
        'paper', 'book', 'firework_star', 'gunpowder', 'honeycomb', 'echo_shard', 'breeze_rod', 'heavy_core',
        'nautilus_shell', 'heart_of_the_sea', 'nether_star', 'ender_pearl', 'ender_eye', 'gunpowder',
        'blaze_rod', 'blaze_powder', 'ghast_tear', 'dragon_breath', 'phantom_membrane', 'turtle_scute',
        'armadillo_scute', 'rabbit_hide', 'rabbit_foot', 'spider_eye', 'fermented_spider_eye', 'slime_ball',
        'magma_cream', 'glistering_melon_slice', 'pufferfish', 'prismarine_shard', 'prismarine_crystals',
        'resin_clump', 'resin_brick', 'copper_ingot', 'copper_nugget', 'netherite_ingot', 'netherite_scrap',
        'potent_sulfur', 'sulfur', 'sulfur_cube_bucket', 'cinnabar', 'ice_ball', 'ice_crystal', 'icicle'].includes(id)) return 'materials';

    return 'misc';
}

function loadLang(jarDir, langZhPath) {
    const enPath = path.join(jarDir, 'assets', 'minecraft', 'lang', 'en_us.json');
    const en = readJson(enPath);
    let zh = {};
    if (langZhPath && fs.existsSync(langZhPath)) {
        zh = readJson(langZhPath);
    } else {
        console.warn('[warn] 未找到中文语言文件，将使用英文名或名称占位');
    }
    return { en, zh };
}

function getTranslated(lang, id) {
    return lang[`item.minecraft.${id}`] || lang[`block.minecraft.${id}`] || '';
}

function defToModelRef(defn) {
    if (!defn || typeof defn !== 'object') return null;
    const t = defn.type;
    if (t === 'minecraft:model') return defn.model || null;
    if (t === 'minecraft:select') {
        const prop = String(defn.property || '');
        const cases = Array.isArray(defn.cases) ? defn.cases : [];
        if (prop === 'minecraft:display_context') {
            for (const c of cases) {
                const ref = defToModelRef(c.model);
                if (ref) return ref;
            }
        }
        if (defn.fallback) {
            const ref = defToModelRef(defn.fallback);
            if (ref) return ref;
        }
        for (const c of cases) {
            const ref = defToModelRef(c.model);
            if (ref) return ref;
        }
        return null;
    }
    if (t === 'minecraft:condition') {
        for (const k of ['on_false', 'on_true']) {
            const ref = defToModelRef(defn[k]);
            if (ref) return ref;
        }
        return null;
    }
    if (t === 'minecraft:range_dispatch') {
        const entries = Array.isArray(defn.entries) ? defn.entries : [];
        for (const e of entries) {
            const ref = defToModelRef(e.model);
            if (ref) return ref;
        }
        return defToModelRef(defn.fallback);
    }
    if (t === 'minecraft:composite') {
        for (const m of (defn.models || [])) {
            const ref = defToModelRef(m);
            if (ref) return ref;
        }
        return null;
    }
    if (t === 'minecraft:special') return defn.base || null;
    return null;
}

function getModelTextures(jarDir, modelRef, depth = 0, seen = new Set()) {
    if (!modelRef || typeof modelRef !== 'string' || depth > 20) return {};
    const [ns, rest] = modelRef.includes(':') ? modelRef.split(':', 2) : ['minecraft', modelRef];
    const key = `${ns}:${rest}`;
    if (seen.has(key)) return {};
    seen.add(key);
    const modelFile = path.join(jarDir, 'assets', ns, 'models', `${rest}.json`);
    const model = tryReadJson(modelFile);
    if (!model) return {};
    let tex = {};
    if (model.parent) tex = { ...tex, ...getModelTextures(jarDir, model.parent, depth + 1, seen) };
    if (model.textures && typeof model.textures === 'object') {
        for (const [k, v] of Object.entries(model.textures)) tex[k] = v;
    }
    return tex;
}

function resolveTextureValue(textures, key, seen = new Set()) {
    if (!key || seen.has(key)) return null;
    seen.add(key);
    let val = textures[key];
    if (typeof val !== 'string') return null;
    if (val.startsWith('#')) return resolveTextureValue(textures, val.slice(1), seen);
    return val;
}

function textureRefToFile(jarDir, ref) {
    if (!ref || typeof ref !== 'string') return null;
    const [ns, rest] = ref.includes(':') ? ref.split(':', 2) : ['minecraft', ref];
    const file = path.join(jarDir, 'assets', ns, 'textures', `${rest}.png`);
    return fs.existsSync(file) ? file : null;
}

function resolveModelTextureFile(jarDir, id) {
    const itemJson = tryReadJson(path.join(jarDir, 'assets', 'minecraft', 'items', `${id}.json`));
    const modelRef = defToModelRef(itemJson && itemJson.model);
    const textures = getModelTextures(jarDir, modelRef);

    const candidates = [];
    for (const k of MODEL_TEXTURE_PRIORITY) {
        const val = resolveTextureValue(textures, k);
        if (val) candidates.push(val);
    }
    // 其它贴图：优先匹配与物品 id 同名的贴图，避免取到 particle 占位贴图
    for (const k of Object.keys(textures)) {
        const val = resolveTextureValue(textures, k);
        if (val) candidates.push(val);
    }
    // 去重并优先选择文件名包含物品 id 的贴图
    const unique = [...new Set(candidates)];
    const exact = unique.find(ref => ref.toLowerCase().endsWith(`/${id}`) || ref.toLowerCase().endsWith(`/${id}.png`) || ref.toLowerCase().split('/').pop() === id);
    if (exact) {
        const f = textureRefToFile(jarDir, exact);
        if (f) return f;
    }
    for (const ref of unique) {
        const f = textureRefToFile(jarDir, ref);
        if (f) return f;
    }
    // 直接查找 textures/item 或 textures/block 下与 id 同名的贴图
    for (const sub of ['item', 'block']) {
        const f = path.join(jarDir, 'assets', 'minecraft', 'textures', sub, `${id}.png`);
        if (fs.existsSync(f)) return f;
    }
    return null;
}

function colorVariantOf(id, suffix) {
    for (const c of COLOR_NAMES) {
        if (id === `${c}_${suffix}`) return c;
    }
    return null;
}

// 对特殊渲染的物品给出明确的贴图裁剪来源（模型本身只提供 particle 占位贴图）
function resolveSpecialIcon(id, jarDir) {
    const tex = (rel) => path.join(jarDir, 'assets', 'minecraft', 'textures', rel);

    // 各种颜色的床（使用床头顶面贴图）
    if (id.endsWith('_bed')) {
        const color = id.slice(0, -4);
        const f = tex(`block/${color}_bed_head_up.png`);
        if (fs.existsSync(f)) return { file: f };
    }
    // 各种颜色的旗帜
    if (id.endsWith('_banner')) {
        const color = id.slice(0, -7);
        const f = tex('entity/banner/banner_base.png');
        if (fs.existsSync(f)) return { file: f, crop: [0, 0, 42, 42], tint: DYE_COLORS[color] || null };
    }
    // 盾牌
    if (id === 'shield') {
        const f = tex('entity/shield/base.png');
        if (fs.existsSync(f)) return { file: f, crop: [2, 2, 10, 20] };
    }
    // 装饰陶罐
    if (id === 'decorated_pot') {
        const f = tex('entity/decorated_pot/decorated_pot_base.png');
        if (fs.existsSync(f)) return { file: f, crop: [0, 0, 24, 24] };
    }
    // 头颅
    const headMap = {
        player_head: 'entity/player/wide/steve.png',
        zombie_head: 'entity/zombie/zombie.png',
        creeper_head: 'entity/creeper/creeper.png',
        piglin_head: 'entity/piglin/piglin.png',
        skeleton_skull: 'entity/skeleton/skeleton.png',
        wither_skeleton_skull: 'entity/skeleton/wither_skeleton.png'
    };
    if (headMap[id]) {
        const f = tex(headMap[id]);
        if (fs.existsSync(f)) return { file: f, crop: [8, 8, 8, 8] };
    }
    if (id === 'dragon_head') {
        const f = tex('entity/enderdragon/dragon.png');
        if (fs.existsSync(f)) return { file: f, crop: [112, 32, 32, 32] };
    }
    // 箱子类
    if (id === 'chest') {
        const f = tex('entity/chest/normal.png');
        if (fs.existsSync(f)) return { file: f, crop: [14, 14, 14, 14] };
    }
    if (id === 'trapped_chest') {
        const f = tex('entity/chest/trapped.png');
        if (fs.existsSync(f)) return { file: f, crop: [14, 14, 14, 14] };
    }
    if (id === 'ender_chest') {
        const f = tex('entity/chest/ender.png');
        if (fs.existsSync(f)) return { file: f, crop: [14, 14, 14, 14] };
    }
    if (id.includes('copper_chest')) {
        let variant = 'copper';
        if (id.includes('oxidized')) variant = 'copper_oxidized';
        else if (id.includes('weathered')) variant = 'copper_weathered';
        else if (id.includes('exposed')) variant = 'copper_exposed';
        const f = tex(`entity/chest/${variant}.png`);
        if (fs.existsSync(f)) return { file: f, crop: [14, 14, 14, 14] };
    }
    // 铜傀儡雕像
    if (id.includes('copper_golem_statue')) {
        let variant = 'copper_golem';
        if (id.includes('oxidized')) variant = 'copper_golem_oxidized';
        else if (id.includes('weathered')) variant = 'copper_golem_weathered';
        else if (id.includes('exposed')) variant = 'copper_golem_exposed';
        const f = tex(`entity/copper_golem/${variant}.png`);
        if (fs.existsSync(f)) return { file: f, crop: [8, 8, 8, 8] };
    }
    return null;
}

async function writeIcon(sourceFile, destFile, opts = {}) {
    const img = sharp(sourceFile).ensureAlpha();
    const meta = await img.metadata();
    const width = meta.width || 0;
    const height = meta.height || 0;
    if (!width || !height) throw new Error('invalid texture ' + sourceFile);

    let extract = null;
    if (Array.isArray(opts.crop) && opts.crop.length === 4) {
        extract = { left: opts.crop[0], top: opts.crop[1], width: opts.crop[2], height: opts.crop[3] };
    } else {
        // 动画贴图取第一帧（按 min 边裁剪正方形）
        const s = Math.min(width, height);
        extract = { left: 0, top: 0, width: s, height: s };
    }
    // 防止越界
    extract.width = Math.max(1, Math.min(extract.width, width - extract.left));
    extract.height = Math.max(1, Math.min(extract.height, height - extract.top));

    let pipeline = sharp(sourceFile).ensureAlpha().extract(extract);
    if (extract.width !== 16 || extract.height !== 16) {
        pipeline = pipeline.resize(16, 16, { kernel: 'nearest' });
    }
    if (opts.tint) {
        const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });
        const [tr, tg, tb] = opts.tint;
        for (let i = 0; i < data.length; i += info.channels) {
            data[i] = Math.round(data[i] * tr / 255);
            data[i + 1] = Math.round(data[i + 1] * tg / 255);
            data[i + 2] = Math.round(data[i + 2] * tb / 255);
        }
        await sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } }).png().toFile(destFile);
    } else {
        await pipeline.png().toFile(destFile);
    }
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    if (!args.jar || !fs.existsSync(args.jar)) {
        console.error('Usage: node scripts/sync_mc_items.js --jar <extracted-jar-dir> [--lang-zh <zh_cn.json>] [--dry-run]');
        process.exit(1);
    }
    const jarDir = path.resolve(args.jar);

    let langZhPath = args.langZh ? path.resolve(args.langZh) : null;
    if (!langZhPath) {
        // 尝试通过同级 version json 的 assetIndex 自动定位 zh_cn.json（Axolotl/Minecraft 启动器目录结构）
        try {
            const parent = path.dirname(jarDir);
            const versionName = path.basename(jarDir);
            const versionJson = tryReadJson(path.join(parent, `${versionName}.json`));
            const indexId = versionJson && versionJson.assetIndex && versionJson.assetIndex.id;
            if (indexId) {
                const metaAssets = path.join(parent, '..', '..', 'assets');
                const indexFile = path.join(metaAssets, 'indexes', `${indexId}.json`);
                const idx = tryReadJson(indexFile);
                const obj = idx && idx.objects && idx.objects['minecraft/lang/zh_cn.json'];
                if (obj && obj.hash) {
                    const f = path.join(metaAssets, 'objects', obj.hash.slice(0, 2), obj.hash);
                    if (fs.existsSync(f)) langZhPath = f;
                }
            }
        } catch (_) {}
    }

    const itemDir = path.join(jarDir, 'assets', 'minecraft', 'items');
    if (!fs.existsSync(itemDir)) {
        console.error('未找到 assets/minecraft/items 目录：' + itemDir);
        process.exit(1);
    }
    const ids = fs.readdirSync(itemDir).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).sort();
    const { en, zh } = loadLang(jarDir, langZhPath);

    // 读取已有数据（保留原编号与分类）
    const existingList = tryReadJson(OUTPUT_JSON_PATH) || [];
    const existingById = new Map();
    let maxNo = 100000;
    for (const item of existingList) {
        if (!item || !item.id) continue;
        const rawId = String(item.id).replace(/^minecraft:/, '');
        const no = Number(item.no) || 0;
        if (no > maxNo) maxNo = no;
        if (!existingById.has(rawId)) existingById.set(rawId, item);
    }

    const idSet = new Set(ids);
    const removed = [...existingById.keys()].filter(id => !idSet.has(id));
    const missing = ids.filter(id => !existingById.has(id));
    const kept = ids.filter(id => existingById.has(id));
    console.log(`原版物品总数: ${ids.length}，已有: ${kept.length}，新增: ${missing.length}，移除旧条目: ${removed.length}`);

    const result = [];
    let nextNo = maxNo + 1;
    const iconFailures = [];

    // 保留原顺序（按 no 升序），并同步最新名称
    const keptItems = kept.map(id => existingById.get(id)).sort((a, b) => (Number(a.no) || 0) - (Number(b.no) || 0));
    for (const item of keptItems) {
        const id = String(item.id).replace(/^minecraft:/, '');
        result.push({
            no: item.no,
            id: 'minecraft:' + id,
            namecn: getTranslated(zh, id) || item.namecn || getTranslated(en, id) || id,
            nameen: getTranslated(en, id) || item.nameen || id,
            category: item.category || categorize(id),
            attribute: item.attribute || '无'
        });
    }

    for (const id of missing) {
        const no = nextNo++;
        const nameen = getTranslated(en, id) || id;
        const namecn = getTranslated(zh, id) || nameen;
        const entry = {
            no,
            id: 'minecraft:' + id,
            namecn,
            nameen,
            category: categorize(id),
            attribute: id.endsWith('_spawn_egg')
                ? `${namecn}(${nameen.replace(/\s+Spawn Egg$/i, '')})`
                : '无'
        };

        // 处理图标
        let iconWritten = false;
        if (!args.dryRun) {
            const dest = path.join(IMG_DIR, `${no}.png`);
            const special = resolveSpecialIcon(id, jarDir);
            const sourceFile = special && special.file ? special.file : resolveModelTextureFile(jarDir, id);
            if (sourceFile && fs.existsSync(sourceFile)) {
                try {
                    await writeIcon(sourceFile, dest, special || {});
                    iconWritten = true;
                } catch (e) {
                    iconFailures.push(`${id}: ${e.message}`);
                }
            } else {
                iconFailures.push(`${id}: texture not found`);
            }
            if (!iconWritten) {
                // 兜底使用默认图
                const fallback = path.join(IMG_DIR, '0.png');
                if (fs.existsSync(fallback)) fs.copyFileSync(fallback, dest);
            }
        }
        result.push(entry);
    }

    if (!args.dryRun) {
        fs.mkdirSync(IMG_DIR, { recursive: true });
        fs.writeFileSync(OUTPUT_JSON_PATH, JSON.stringify(result, null, 4));
    }

    console.log(`完成：写入 ${result.length} 个物品条目`);
    if (removed.length) console.log('已移除旧条目:', removed.join(', '));
    if (iconFailures.length) {
        console.log(`有 ${iconFailures.length} 个图标未能从模型贴图生成（已使用默认图兜底）：`);
        iconFailures.slice(0, 30).forEach(x => console.log('  - ' + x));
    }
}

main().catch(e => {
    console.error(e);
    process.exit(1);
});
