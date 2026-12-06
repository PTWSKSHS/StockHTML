"""選股用資料集：把全部個股最近 N 天的收高低量、最近 M 天的法人買賣超打包成一個檔，
讓網頁在瀏覽器裡計算各種選股條件（條件本身寫在 screener/*.js，可自由增減）。

用法：python scripts/build_screener.py      （不需要連網，只讀現有快照）
產出：data/screener/dataset.json
"""
import glob, os, sys

sys.path.insert(0, os.path.dirname(__file__))
from common import read_json, write_json, set_status, DATA, latest_snapshot  # noqa: E402

PRICE_DAYS = 70     # 技術條件用：60 日高低、季線、MACD 需要約 60～70 根
CHIP_DAYS = 20      # 籌碼條件用：連買連賣天數最多看 20 天


def last_snaps(sub, n):
    files = sorted(glob.glob(os.path.join(DATA, 'snapshot', sub, '*.json')))[-n:]
    return [read_json(os.path.relpath(f, DATA)) for f in files]


def build():
    days = last_snaps('daily', PRICE_DAYS)
    chips = last_snaps('chips', CHIP_DAYS)
    if not days:
        raise RuntimeError('沒有每日行情快照')
    latest = latest_snapshot()     # 漲跌已補算（證交所標 X 的）
    dates = [d['date'] for d in days]
    # code → {date_index: row}
    price = {}
    for i, d in enumerate(days):
        for mk in ('twse', 'tpex'):
            for code, name, o, h, l, c, chg, shares, amount in d[mk]:
                price.setdefault(code, {})[i] = (h, l, c, round(shares / 1000))
    inst = {}
    for i, s in enumerate(chips):
        for mk in ('TWSE', 'TPEx'):
            for code, name, f, t, dd in s['instStocks'][mk]:
                inst.setdefault(code, {})[i] = (round(f / 1000), round(t / 1000), round(dd / 1000))
    fin_today = {}
    if chips:
        for mk in ('TWSE', 'TPEx'):
            for code, name, fP, fT, fL, sP, sT in chips[-1]['marginStocks'][mk]:
                fin_today[code] = fT - fP

    stocks = []
    for mk, mcode in (('twse', 'T'), ('tpex', 'O')):
        for code, name, o, h, l, c, chg, shares, amount in latest[mk]:
            p = price.get(code, {})
            cols = [[], [], [], []]
            for i in range(len(days)):
                r = p.get(i)
                for k in range(4):
                    cols[k].append(r[k] if r else None)
            pct = round(chg / (c - chg) * 100, 2) if (c is not None and chg is not None and c != chg) else (0 if chg == 0 else None)
            ii = inst.get(code, {})
            fs = [ii[i][0] if i in ii else None for i in range(len(chips))]
            ts = [ii[i][1] if i in ii else None for i in range(len(chips))]
            ds = [ii[i][2] if i in ii else None for i in range(len(chips))]
            stocks.append([code, name, mcode, *cols, chg, pct, round(amount / 1e8, 2), fs, ts, ds, fin_today.get(code)])
    out = {
        'date': latest['date'], 'chipDate': chips[-1]['date'] if chips else None,
        'dates': dates, 'chipDates': [s['date'] for s in chips],
        'fields': ['code', 'name', 'mkt(T=上市,O=上櫃)', 'high[]', 'low[]', 'close[]', 'vol[](張)', 'chg', 'pct', 'amt(億)',
                   'foreign[](張)', 'trust[](張)', 'dealer[](張)', 'finChg(張)'],
        'stocks': stocks,
    }
    write_json('screener/dataset.json', out)
    size = os.path.getsize(os.path.join(DATA, 'screener/dataset.json')) / 1e6
    msg = f'選股資料：{len(stocks)} 檔，價格 {len(dates)} 天、籌碼 {len(chips)} 天（{size:.1f} MB）'
    print(msg)
    return out['date'], msg


if __name__ == '__main__':
    try:
        date, msg = build()
        set_status('screener', True, msg, data_date=date, files=['screener/dataset.json'])
    except Exception as e:
        print('失敗：', e)
        set_status('screener', False, str(e))
        sys.exit(1)
