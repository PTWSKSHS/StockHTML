"""研究用：補抓過去的三大法人「個股」買賣超（上市 T86＋上櫃 dailyTrade），給回測用。

用法：python scripts/backfill_inst.py [起始日 YYYY-MM-DD]
存到 research/inst/YYYY-MM-DD.json：{代號: [外資, 投信, 自營] 買賣超股數}
交易日清單用 data/backtest/pack.json；已經有的日期、或 data/snapshot/chips 已有的日期會跳過。
上市、上櫃兩個網站分開同時抓；同一個網站每次間隔 2.2 秒（證交所有頻率限制）。
research/ 不會上傳（.gitignore）。
"""
import json, os, sys, threading, datetime as dt

sys.path.insert(0, os.path.dirname(__file__))
from common import fetch_json, num, DATA  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'research', 'inst')
n0 = lambda x: num(x) or 0


def twse(d):
    j = fetch_json(f'https://www.twse.com.tw/rwd/zh/fund/T86?date={d:%Y%m%d}&selectType=ALLBUT0999&response=json')
    if j.get('stat') != 'OK' or not j.get('data'):
        return None
    f = j['fields']
    it = f.index('投信買賣超股數'); idl = f.index('自營商買賣超股數')
    if '外資買賣超股數' in f:                       # 2017 年以前的格式（外資只有一欄）
        i1 = f.index('外資買賣超股數')
        return {r[0].strip(): [n0(r[i1]), n0(r[it]), n0(r[idl])] for r in j['data']}
    i1 = f.index('外陸資買賣超股數(不含外資自營商)'); i2 = f.index('外資自營商買賣超股數')
    return {r[0].strip(): [n0(r[i1]) + n0(r[i2]), n0(r[it]), n0(r[idl])] for r in j['data']}


def tpex(d):
    j = fetch_json(f'https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?type=Daily&sect=EW&date={d:%Y/%m/%d}&response=json')
    t = [x for x in (j.get('tables') or []) if x.get('data')]
    if not t:
        return None
    got = str(j.get('date') or '').replace('/', '')
    if got and got != f'{d:%Y%m%d}':
        return None
    rows = t[0]['data']
    if rows and len(rows[0]) < 20:                  # 2017 年以前的格式：外資淨買、投信淨買、自營淨買
        return {r[0].strip(): [n0(r[4]), n0(r[7]), n0(r[8])] for r in rows}
    return {r[0].strip(): [n0(r[10]), n0(r[13]), n0(r[22])] for r in rows}


def main():
    os.makedirs(OUT, exist_ok=True)
    start = sys.argv[1] if len(sys.argv) > 1 else '2021-10-13'
    dates = json.load(open(os.path.join(DATA, 'backtest', 'pack.json'), encoding='utf-8'))['dates']
    have_snap = {f[:10] for f in os.listdir(os.path.join(DATA, 'snapshot', 'chips'))}
    todo = [d for d in dates if d >= start and d not in have_snap and not os.path.exists(os.path.join(OUT, d + '.json'))]
    print(f'要補 {len(todo)} 天', flush=True)
    res = {d: {} for d in todo}
    fail = {'TWSE': [], 'TPEx': []}

    def run(name, fn):
        for k, d in enumerate(todo):
            try:
                r = fn(dt.date.fromisoformat(d))
                if r is None: fail[name].append(d)
                else: res[d][name] = r
            except Exception as e:
                fail[name].append(d); print(name, d, '失敗', e, flush=True)
            if k % 50 == 0: print(name, k, '/', len(todo), d, flush=True)
            # 兩邊都抓到就存檔
            if 'TWSE' in res[d] and 'TPEx' in res[d]:
                merged = dict(res[d]['TPEx']); merged.update(res[d]['TWSE'])
                with open(os.path.join(OUT, d + '.json'), 'w', encoding='utf-8') as f:
                    json.dump(merged, f, separators=(',', ':'))
                res[d] = {}

    ts = [threading.Thread(target=run, args=a) for a in (('TWSE', twse), ('TPEx', tpex))]
    for t in ts: t.start()
    for t in ts: t.join()
    print('完成；抓不到的天數：上市', len(fail['TWSE']), fail['TWSE'][:10], '上櫃', len(fail['TPEx']), fail['TPEx'][:10])


if __name__ == '__main__':
    main()
