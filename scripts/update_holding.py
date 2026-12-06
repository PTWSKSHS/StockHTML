"""持股資料：外資持股比例（每天）、集保股權分散（每週）、董監持股（每月）。

用法：python scripts/update_holding.py     （update_all.py 會自動跑）
來源（都是官方免費資料，2026/12 實測可用）：
- 外資持股：證交所 MI_QFIIS、櫃買 insti/qfii（每個交易日一份，有歷史）
- 集保股權分散表：集保結算所 opendata id=1-5（只有「最新一週」，歷史要從現在開始每週累積）
- 董監持股：證交所 openapi t187ap11_L、櫃買 openapi mopsfin_t187ap11_O（只有最新一個月，之後每月累積）
產出：
- data/holding/foreign/YYYY-MM-DD.json   { date, d: { 代號: [發行股數, 外資持股數, 外資持股%] } }
- data/holding/tdcc/YYYY-MM-DD.json      { date, d: { 代號: [[人數, 股數] × 15 級（1～999 股 … 1,000,001 股以上）] } }
- data/holding/director/YYYY-MM.json     { ym, d: { 代號: 董監持股數（董事、監察人「本人」，不含法人代表人） } }
"""
import csv, io, os, sys

sys.path.insert(0, os.path.dirname(__file__))
from common import fetch_json, fetch_bytes, num, write_json, read_json, set_status, DATA  # noqa: E402

FOREIGN_DAYS = 120          # 外資持股保留幾天（和籌碼一樣）
TDCC_WEEKS = 60             # 集保保留幾週
DIRECTOR_MONTHS = 36


def log(*a):
    print(*a, flush=True)


def keep_latest(folder, n):
    p = os.path.join(DATA, 'holding', folder)
    fs = sorted(f for f in os.listdir(p) if f.endswith('.json'))
    for f in fs[:-n]:
        os.remove(os.path.join(p, f))


# ---------------------------------------------------------------- 外資持股
def foreign_day(date):
    d = {}
    ymd = date.replace('-', '')
    j = fetch_json(f'https://www.twse.com.tw/rwd/zh/fund/MI_QFIIS?date={ymd}&selectType=ALLBUT0999&response=json')
    if j.get('stat') == 'OK':
        f = j['fields']
        ci, ii, fi, pi = 0, f.index('發行股數'), f.index('全體外資及陸資持有股數'), f.index('全體外資及陸資持股比率')
        for r in j.get('data', []):
            d[r[ci].strip()] = [num(r[ii]), num(r[fi]), num(r[pi])]
    j = fetch_json(f'https://www.tpex.org.tw/www/zh-tw/insti/qfii?date={date.replace("-", "/")}&response=json')
    t = (j.get('tables') or [{}])[0]
    if t.get('data'):
        f = t['fields']
        find = lambda key: next(i for i, x in enumerate(f) if x.startswith(key))
        ci, ii, fi, pi = find('代號'), find('發行股數'), find('僑外資及陸資持有股數'), find('僑外資及陸資持股比率')
        for r in t['data']:
            d[str(r[ci]).strip()] = [num(r[ii]), num(r[fi]), num(str(r[pi]).replace('%', ''))]
    return d


def update_foreign():
    dates = (read_json('chips/dates.json') or {}).get('dates', [])[-FOREIGN_DAYS:]
    os.makedirs(os.path.join(DATA, 'holding', 'foreign'), exist_ok=True)
    have = {f[:-5] for f in os.listdir(os.path.join(DATA, 'holding', 'foreign'))}
    todo = [x for x in dates if x not in have]
    log(f'外資持股：要補 {len(todo)} 天')
    got = 0
    for i, date in enumerate(todo):
        try:
            d = foreign_day(date)
        except RuntimeError as e:
            log('  失敗', date, e); continue
        if len(d) < 500:
            log(f'  {date} 只有 {len(d)} 檔，先跳過（可能還沒公布）'); continue
        write_json(f'holding/foreign/{date}.json', {'date': date, 'd': d})
        got += 1
        if i % 10 == 0:
            log(f'  {date}：{len(d)} 檔（{i + 1}/{len(todo)}）')
    keep_latest('foreign', FOREIGN_DAYS)
    return got, (dates[-1] if dates else None)


# ---------------------------------------------------------------- 集保股權分散
def update_tdcc():
    raw = fetch_bytes('https://opendata.tdcc.com.tw/getOD.ashx?id=1-5', host_gap=1)
    rows = list(csv.reader(io.StringIO(raw.decode('utf-8-sig', 'replace'))))
    head, rows = rows[0], rows[1:]
    if len(head) < 6 or not rows:
        raise RuntimeError('集保 CSV 格式不符：' + ','.join(head))
    d = {}; date = None
    for r in rows:
        if len(r) < 6:
            continue
        date = r[0].strip(); code = r[1].strip(); lv = int(r[2])
        if not 1 <= lv <= 15:
            continue                                         # 16＝差異調整、17＝合計，不用
        d.setdefault(code, [[0, 0] for _ in range(15)])[lv - 1] = [int(num(r[3]) or 0), int(num(r[4]) or 0)]
    iso = f'{date[:4]}-{date[4:6]}-{date[6:]}'
    write_json(f'holding/tdcc/{iso}.json', {'date': iso, 'd': d})
    keep_latest('tdcc', TDCC_WEEKS)
    log(f'集保股權分散：{iso}，{len(d)} 檔')
    return iso


# ---------------------------------------------------------------- 董監持股
def update_director():
    d = {}; ym = None
    for url in ['https://openapi.twse.com.tw/v1/opendata/t187ap11_L', 'https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap11_O']:
        j = fetch_json(url, host_gap=1)
        for x in j:
            t = x.get('職稱', '')
            if '代表人' in t or not ('董事' in t or '監察人' in t):
                continue
            code = x['公司代號'].strip()
            d[code] = d.get(code, 0) + int(num(x.get('目前持股')) or 0)
            ym = ym or x.get('資料年月')
    if not ym:
        raise RuntimeError('董監持股沒有資料')
    iso = f'{int(ym[:-2]) + 1911}-{ym[-2:]}'                 # 民國 11510 → 2026-10
    write_json(f'holding/director/{iso}.json', {'ym': iso, 'd': d})
    keep_latest('director', DIRECTOR_MONTHS)
    log(f'董監持股：{iso}，{len(d)} 家公司')
    return iso


def main():
    msgs, ok = [], True
    for name, fn in [('外資持股', update_foreign), ('集保', update_tdcc), ('董監', update_director)]:
        try:
            r = fn()
            msgs.append(f'{name} OK（{r[1] if isinstance(r, tuple) else r}）')
        except Exception as e:                               # 單一項失敗不影響其他項
            ok = False; msgs.append(f'{name} 失敗：{e}'); log(name, '失敗', e)
    set_status('holding', ok, '；'.join(msgs))
    log('；'.join(msgs))
    if not ok:
        sys.exit(1)


if __name__ == '__main__':
    main()
