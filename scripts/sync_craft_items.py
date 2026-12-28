#!/usr/bin/env python3
"""
生成 player-growth 的 craft-items.json（工作台合成白名单）。

背景：26.4 的 minecraft:crafted 统计不只在工作台累加——
  - FurnaceResultSlot（熔炼/烟熏/高炉）
  - MerchantResultSlot（村民交易）
都会调用 ItemStack.onCraftedBy，导致「合成物品」任务被交易/熔炼刷满。

做法：只统计「只能通过工作台/合成器获得」的物品：
  1. 出现在 crafting_* 类配方结果中；
  2. 不是熔炼/烟熏/高炉/营火/切石机的产物；
  3. 不是村民出售的物品（买到也会 +crafted）。

用法：python3 scripts/sync_craft_items.py [mc数据目录] [输出json] [shop-catalog.json]
"""
import os, sys, json, glob, zipfile

DEFAULT_JAR = '/home/henvei/APP/MC/Axolotl/meta/versions/26.4.1/26.4.1.jar'
DEFAULT_OUT = '/tmp/pg-src/craft-items.json'
DEFAULT_CATALOG = '/tmp/pg-src/shop-catalog.json'

CRAFT_TYPES = {
    'minecraft:crafting_shaped',
    'minecraft:crafting_shapeless',
    'minecraft:crafting_transmute',
    'minecraft:crafting_dye',
    'minecraft:crafting_imbue',
    'minecraft:crafting_decorated_pot',
    'minecraft:crafting_special_bannerduplicate',
    'minecraft:crafting_special_bookcloning',
    'minecraft:crafting_special_firework_rocket',
    'minecraft:crafting_special_firework_star',
    'minecraft:crafting_special_firework_star_fade',
    'minecraft:crafting_special_mapextending',
    'minecraft:crafting_special_repairitem',
    'minecraft:crafting_special_shielddecoration',
}
NON_CRAFT_TYPES = {
    'minecraft:smelting',
    'minecraft:blasting',
    'minecraft:smoking',
    'minecraft:campfire_cooking',
    'minecraft:stonecutting',
}


def iter_recipes(jar_path):
    with zipfile.ZipFile(jar_path) as z:
        for name in z.namelist():
            if not (name.startswith('data/minecraft/recipe/') and name.endswith('.json')):
                continue
            try:
                yield json.loads(z.read(name).decode('utf-8'))
            except Exception:
                continue


def main():
    jar_path = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_JAR
    out_path = sys.argv[2] if len(sys.argv) > 2 else DEFAULT_OUT
    catalog_path = sys.argv[3] if len(sys.argv) > 3 else DEFAULT_CATALOG

    crafted, smelted = set(), set()
    for d in iter_recipes(jar_path):
        rtype = d.get('type', '')
        result = d.get('result') or {}
        rid = result.get('id') if isinstance(result, dict) else None
        if not rid:
            continue
        if rtype in CRAFT_TYPES:
            crafted.add(rid)
        elif rtype in NON_CRAFT_TYPES:
            smelted.add(rid)

    sold = set()
    if os.path.exists(catalog_path):
        try:
            with open(catalog_path, encoding='utf-8') as f:
                catalog = json.load(f)
            for trade in catalog.get('trades') or []:
                gives = trade.get('gives') or {}
                if gives.get('item'):
                    sold.add(gives['item'])
        except Exception as e:
            print('warn: 读取 shop-catalog 失败:', e, file=sys.stderr)

    whitelist = sorted(i for i in crafted if i not in smelted and i not in sold)
    os.makedirs(os.path.dirname(out_path) or '.', exist_ok=True)
    with open(out_path, 'w', encoding='utf-8') as f:
        json.dump(whitelist, f, ensure_ascii=False, separators=(',', ':'))
    print(json.dumps({
        'crafted': len(crafted),
        'smelted': len(smelted),
        'sold': len(sold),
        'whitelist': len(whitelist),
        'bytes': os.path.getsize(out_path),
        'out': out_path,
    }, ensure_ascii=False))


if __name__ == '__main__':
    main()
