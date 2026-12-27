#!/usr/bin/env python3
"""Generate player-growth shop-catalog.json from Minecraft 26.4.1 unpacked data."""
import os, sys, json, glob, re, collections

DEFAULT_DATA = '/home/henvei/APP/MC/Axolotl/meta/versions/26.4.1/26.4.1/data/minecraft'
DEFAULT_OUT = '/tmp/player-growth/shop-catalog.json'
DEFAULT_ITEMS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'js', 'items.json')

PROFESSIONS = {
    'armorer': '盔甲匠', 'butcher': '屠夫', 'cartographer': '制图师', 'cleric': '牧师',
    'farmer': '农民', 'fisherman': '渔夫', 'fletcher': '制箭师', 'leatherworker': '皮匠',
    'librarian': '图书管理员', 'mason': '石匠', 'shepherd': '牧羊人', 'smith': '铁匠',
    'toolsmith': '工具匠', 'weaponsmith': '武器匠'
}

ENCHANT_DESC = {
    'protection': '减少大多数来源的伤害',
    'fire_protection': '减少火焰伤害并缩短着火时间',
    'feather_falling': '减少摔落伤害',
    'blast_protection': '减少爆炸伤害与爆炸击退',
    'projectile_protection': '减少弹射物造成的伤害',
    'respiration': '延长水下呼吸时间',
    'aqua_affinity': '水下挖掘速度不受影响',
    'thorns': '受到攻击时概率反弹伤害',
    'depth_strider': '增加水下移动速度',
    'frost_walker': '将走过的水面冻结成霜冰',
    'binding_curse': '穿戴后无法直接卸下',
    'soul_speed': '在灵魂沙和灵魂土上移动更快',
    'swift_sneak': '提高潜行状态下的移动速度',
    'sharpness': '增加近战攻击伤害',
    'smite': '增加对亡灵生物的伤害',
    'bane_of_arthropods': '增加对节肢生物的伤害',
    'knockback': '增加攻击造成的击退距离',
    'fire_aspect': '命中目标时使其着火',
    'looting': '增加生物掉落物数量',
    'sweeping_edge': '提高横扫攻击伤害',
    'efficiency': '提高挖掘方块的速度',
    'silk_touch': '挖掘时保留方块原样掉落',
    'unbreaking': '使用时有概率不消耗耐久',
    'fortune': '增加方块掉落物数量',
    'power': '增加弓箭伤害',
    'punch': '增加弓箭的击退距离',
    'flame': '射出的箭矢点燃目标',
    'infinity': '射箭时不消耗箭矢',
    'luck_of_the_sea': '提高钓鱼获得宝藏的概率',
    'lure': '缩短钓鱼等待时间',
    'loyalty': '投出的三叉戟会自动返回',
    'impaling': '增加对水生生物的伤害',
    'riptide': '在雨中或水中投掷三叉戟并向前突进',
    'channeling': '雷雨天三叉戟命中生物时召唤闪电',
    'multishot': '弩一次射出三支箭',
    'quick_charge': '提高弩的装填速度',
    'piercing': '弩箭可以穿透多个目标',
    'mending': '消耗经验修复物品耐久',
    'vanishing_curse': '死亡时物品会消失',
    'wind_burst': '攻击时产生风爆并推动自身',
    'density': '增加重锤的伤害',
    'breach': '降低目标护甲带来的减伤效果',
    'lunge': '提高长矛突进攻击的伤害'
}

def load_json(p, default=None):
    try:
        with open(p, encoding='utf-8') as f: return json.load(f)
    except Exception: return default

def main():
    data_root = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_DATA
    out_path = sys.argv[2] if len(sys.argv) > 2 else DEFAULT_OUT
    items_path = sys.argv[3] if len(sys.argv) > 3 else DEFAULT_ITEMS

    # 物品中文名
    item_names = {}
    for it in load_json(items_path, []) or []:
        if isinstance(it, dict) and it.get('id'):
            item_names[it['id']] = it.get('namecn') or it.get('nameen') or it['id'].replace('minecraft:', '')

    # 标签解析（物品 / 附魔）
    def load_tags(kind):
        tags = {}
        base = os.path.join(data_root, 'tags', kind)
        if not os.path.isdir(base): return tags
        for f in glob.glob(base + '/**/*.json', recursive=True):
            rel = os.path.relpath(f, base)[:-5].replace(os.sep, '/')
            val = load_json(f, {}) or {}
            vals = val.get('values') or []
            tags['minecraft:' + rel] = vals
        return tags
    item_tags = load_tags('item')
    ench_tags = load_tags('enchantment')

    def resolve_tag(tag, table, seen=None):
        seen = seen or set()
        if not isinstance(tag, str): return []
        if tag.startswith('#'):
            key = tag[1:]
            if not key.startswith('minecraft:'): key = 'minecraft:' + key
            if key in seen: return []
            seen.add(key)
            out = []
            for v in table.get(key, []) or []:
                if isinstance(v, str):
                    out.extend(resolve_tag(v, table, seen) if v.startswith('#') else [v if ':' in v else 'minecraft:' + v])
                elif isinstance(v, dict) and v.get('id'):
                    out.append(v['id'])
            return list(dict.fromkeys(out))
        return [tag if ':' in tag else 'minecraft:' + tag]

    # 附魔定义
    enchants = {}
    for f in glob.glob(os.path.join(data_root, 'enchantment', '*.json')):
        name = os.path.basename(f)[:-5]
        d = load_json(f, {}) or {}
        eid = 'minecraft:' + name
        max_level = int(d.get('max_level') or 1)
        weight = int(d.get('weight') or 1)
        min_cost = d.get('min_cost') or {}
        desc_obj = d.get('description') or {}
        name_zh = name
        # 从英文/本地化键读取中文名：简单内置映射（可扩展）
        lang_name = {
            'protection':'保护','fire_protection':'火焰保护','feather_falling':'摔落缓冲','blast_protection':'爆炸保护',
            'projectile_protection':'弹射物保护','respiration':'水下呼吸','aqua_affinity':'水下速掘','thorns':'荆棘',
            'depth_strider':'深海探索者','frost_walker':'冰霜行者','binding_curse':'绑定诅咒','soul_speed':'灵魂疾行',
            'swift_sneak':'迅捷潜行','sharpness':'锋利','smite':'亡灵杀手','bane_of_arthropods':'节肢杀手','knockback':'击退',
            'fire_aspect':'火焰附加','looting':'抢夺','sweeping_edge':'横扫之刃','efficiency':'效率','silk_touch':'精准采集',
            'unbreaking':'耐久','fortune':'时运','power':'力量','punch':'冲击','flame':'火矢','infinity':'无限',
            'luck_of_the_sea':'海之眷顾','lure':'饵钓','loyalty':'忠诚','impaling':'穿刺','riptide':'激流','channeling':'引雷',
            'multishot':'多重射击','quick_charge':'快速装填','piercing':'穿透','mending':'经验修补','vanishing_curse':'消失诅咒',
            'wind_burst':'风爆','density':'致密','breach':'破甲','lunge':'突进'
        }.get(name, name)
        supported_tag = d.get('supported_items') or ''
        supported = set(resolve_tag(supported_tag, item_tags)) if supported_tag else set()
        enchants[eid] = {
            'name': lang_name,
            'desc': ENCHANT_DESC.get(name, lang_name),
            'maxLevel': max_level,
            'weight': weight,
            'minCostBase': int(min_cost.get('base') or 1),
            'minCostPerLevel': int(min_cost.get('per_level_above_first') or 0),
            'supportedItems': sorted(supported),
            'tradeable': eid in resolve_tag('#minecraft:tradeable', ench_tags),
            'onTradedEquipment': eid in resolve_tag('#minecraft:on_traded_equipment', ench_tags),
            'doublePrice': eid in resolve_tag('#minecraft:double_trade_price', ench_tags)
        }

    trades_base = os.path.join(data_root, 'villager_trade')
    trades = []
    skipped = []
    for prof in sorted(PROFESSIONS):
        pdir = os.path.join(trades_base, prof)
        if not os.path.isdir(pdir): continue
        for f in sorted(glob.glob(pdir + '/**/*.json', recursive=True)):
            rel = os.path.relpath(f, trades_base).replace(os.sep, '/')
            parts = rel.split('/')
            if len(parts) < 3: continue
            try: level = int(parts[1])
            except Exception: continue
            d = load_json(f, {}) or {}
            wants = d.get('wants') or {}
            add = d.get('additional_wants') or {}
            gives = d.get('gives') or {}
            g_id = gives.get('id')
            if not g_id: continue

            costs = []
            def add_cost(obj):
                if not isinstance(obj, dict) or not obj.get('id'): return
                cnt = obj.get('count')
                cnt = 1 if cnt is None else int(cnt)
                if cnt > 0:
                    costs.append({'item': obj['id'], 'count': cnt})
                return cnt
            ez = add_cost(wants)
            add_cost(add)
            gives_count = gives.get('count')
            gives_count = 1 if gives_count is None else int(gives_count)

            # 判断买卖方向
            if g_id == 'minecraft:emerald':
                kind = 'sell'
            elif any(c['item'] == 'minecraft:emerald' for c in costs) or (isinstance(wants, dict) and wants.get('id') == 'minecraft:emerald'):
                kind = 'buy'
            else:
                skipped.append((rel, 'no emerald direction'))
                continue

            # 解析 modifier
            modifiers = d.get('given_item_modifier')
            if isinstance(modifiers, dict): modifiers = [modifiers]
            if not isinstance(modifiers, list): modifiers = []
            mod_types = [m.get('type') for m in modifiers if isinstance(m, dict)]
            dynamic = None
            note = ''
            for m in modifiers:
                if not isinstance(m, dict): continue
                mt = m.get('type')
                if mt == 'minecraft:enchant_randomly':
                    pool = resolve_tag(m.get('options') or '#minecraft:tradeable', ench_tags)
                    pool = [x for x in pool if x in enchants and enchants[x]['tradeable']]
                    dynamic = {'type': 'random_book', 'enchant_pool': pool}
                    # 绿宝石 count 0 表示价格由附魔动态决定
                    costs = [c for c in costs if not (c['item'] == 'minecraft:emerald' and c['count'] <= 0)]
                elif mt == 'minecraft:enchant_with_levels':
                    opt = m.get('options') or '#minecraft:on_traded_equipment'
                    pool = resolve_tag(opt, ench_tags)
                    pool = [x for x in pool if x in enchants and enchants[x]['onTradedEquipment'] and (not enchants[x]['supportedItems'] or g_id in enchants[x]['supportedItems'])]
                    lv = m.get('levels') or {}
                    dynamic = {
                        'type': 'gear_levels', 'enchant_pool': pool,
                        'min_level': int(lv.get('min') or 1), 'max_level': int(lv.get('max') or 30)
                    }
                elif mt == 'minecraft:exploration_map':
                    note = '探索地图'
                elif mt == 'minecraft:set_random_dyes':
                    note = '随机染色'
                elif mt == 'minecraft:set_stew_effect':
                    note = '随机炖菜效果'
                elif mt in ('minecraft:set_random_potion', 'minecraft:set_potion'):
                    note = '随机药水效果'

            if kind == 'buy' and not costs and not dynamic:
                skipped.append((rel, 'no cost'))
                continue
            entry = {
                'id': rel[:-5],
                'profession': prof,
                'professionName': PROFESSIONS[prof],
                'level': level,
                'kind': kind,
                'costs': costs,
                'gives': {'item': g_id, 'count': max(1, gives_count)},
                'maxUses': d.get('max_uses'),
                'note': note
            }
            if dynamic and dynamic.get('enchant_pool'):
                entry['dynamic'] = dynamic
            trades.append(entry)

    catalog = {
        'source': 'Minecraft 26.4.1 villager_trade data',
        'professions': PROFESSIONS,
        'itemNames': item_names,
        'enchants': enchants,
        'trades': trades,
        'skipped': skipped
    }
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, 'w', encoding='utf-8') as f:
        json.dump(catalog, f, ensure_ascii=False, separators=(',', ':'))
    print(f'wrote {out_path}: {len(trades)} trades, {len(enchants)} enchants, skipped {len(skipped)}')
    for s in skipped[:10]: print(' skipped', s)

if __name__ == '__main__':
    main()
