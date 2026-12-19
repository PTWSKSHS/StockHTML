"""研究用：補抓 2015～2020 年的月營收（公開資訊觀測站），存到 research/revenue/YYYY-MM.json，格式同 data/fund/revenue。
用法：python scripts/backfill_revenue.py"""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import update_fundamental as UF  # noqa: E402
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'research', 'revenue')
os.makedirs(OUT, exist_ok=True)
for y in range(2015, 2021):
    for m in range(1, 13):
        fp = os.path.join(OUT, f'{y}-{m:02d}.json')
        if os.path.exists(fp): continue
        try:
            d = UF.revenue_month(y, m)
            json.dump({'ym': f'{y}-{m:02d}', 'd': d}, open(fp, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
            print(y, m, len(d), flush=True)
        except Exception as e:
            print(y, m, '失敗', e, flush=True)
