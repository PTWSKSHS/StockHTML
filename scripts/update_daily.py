"""每日收盤資料：抓「上市＋上櫃 全部個股」當日行情，存成每日快照，再產生網頁要用的檔案。

用法（在專案資料夾執行）：
  python scripts/update_daily.py                 # 平常：補齊最近 5 個交易日（已有的會跳過）
  python scripts/update_daily.py --days 1250     # 第一次：回補約 5 年（約 1.5 小時，中斷可重跑接續）
  python scripts/update_daily.py --build-only    # 不抓網路，只用現有快照重新產生網頁檔

資料來源（已實測可用）：
  上市：https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=YYYYMMDD&type=ALLBUT0999&response=json
  上櫃：https://www.tpex.org.tw/www/zh-tw/afterTrading/otc?date=YYYY/MM/DD&type=EW&response=json

產出：
  data/snapshot/daily/YYYY-MM-DD.json   每日快照（累積保存，是所有歷史的來源）
  data/stocks.json                      股票清單（代號、名稱、上市/上櫃、是否 ETF）
  data/quotes.json                      全部個股最新一天的報價（自選頁用）
  data/kline/{代號}.json                個股日 K（最多保留 MAX_BARS 根）
  data/market/taiex.json                加權指數收盤
  data/status.json                      執行結果（狀態頁用）
"""
import argparse, datetime as dt, glob, os, sys

sys.path.insert(0, os.path.dirname(__file__))
from common import fetch_json, num, write_json, read_json, set_status, datetime_tw, DATA, latest_snapshot  # noqa: E402

MAX_BARS = 1250         # 個股日 K 最多保留幾根（約 5 年）
SNAP_DIR = 'snapshot/daily'


# ---------------------------------------------------------------- 抓資料
def fetch_twse(d):
    """回傳 (rows, taiex) ；休市回傳 (None, None)"""
    j = fetch_json(f'https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date={d:%Y%m%d}&type=ALLBUT0999&response=json')
    if j.get('stat') != 'OK':
        return None, None
    tables = j.get('tables') or []
    stock = next((t for t in tables if t.get('data') and (t.get('fields') or [''])[0] == '證券代號'), None)
    if not stock:
        return None, None
    f = [x.strip() for x in stock['fields']]
    ix = {k: f.index(k) for k in ('證券代號', '證券名稱', '成交股數', '成交金額', '開盤價', '最高價', '最低價', '收盤價', '漲跌(+/-)', '漲跌價差')}
    rows = []
    for r in stock['data']:
        sign_cell = r[ix['漲跌(+/-)']]
        diff = num(r[ix['漲跌價差']])
        if 'X' in sign_cell:
            diff = None          # X＝不比價（價差欄是 0.00 但不是真的平盤，例如 2026-12-04 智邦實際跌 9%）→ 之後用前一天收盤補算
        elif diff is not None:
            if '-' in sign_cell:
                diff = -diff
            elif '+' not in sign_cell and diff != 0:
                diff = None
        rows.append([r[ix['證券代號']].strip(), r[ix['證券名稱']].strip(),
                     num(r[ix['開盤價']]), num(r[ix['最高價']]), num(r[ix['最低價']]), num(r[ix['收盤價']]),
                     diff, num(r[ix['成交股數']]) or 0, num(r[ix['成交金額']]) or 0])
    taiex = None
    idx_tbl = next((t for t in tables if t.get('data') and '價格指數(臺灣證券交易所)' in (t.get('title') or '')), None)
    if idx_tbl:
        for r in idx_tbl['data']:
            if r[0].strip() == '發行量加權股價指數':
                pts = num(r[3])
                if pts is not None and '-' in r[2]:
                    pts = -pts
                taiex = [num(r[1]), pts]
    return rows, taiex


def fetch_tpex(d):
    j = fetch_json(f'https://www.tpex.org.tw/www/zh-tw/afterTrading/otc?date={d:%Y/%m/%d}&type=EW&response=json')
    tables = [t for t in (j.get('tables') or []) if t.get('data')]
    if not tables:
        return None
    # 確認回來的日期就是要的那天（避免伺服器給別天的資料）
    got = str(j.get('date') or '').replace('/', '').replace('-', '')
    if got and got != f'{d:%Y%m%d}':
        raise RuntimeError(f'櫃買回傳日期 {got} 與要求的 {d:%Y%m%d} 不同')
    t = tables[0]
    f = [x.strip() for x in t['fields']]
    ix = {k: f.index(k) for k in ('代號', '名稱', '收盤', '漲跌', '開盤', '最高', '最低', '成交股數', '成交金額(元)')}
    rows = []
    for r in t['data']:
        rows.append([r[ix['代號']].strip(), r[ix['名稱']].strip(),
                     num(r[ix['開盤']]), num(r[ix['最高']]), num(r[ix['最低']]), num(r[ix['收盤']]),
                     num(r[ix['漲跌']]), num(r[ix['成交股數']]) or 0, num(r[ix['成交金額(元)']]) or 0])
    return rows


def snap_path(d):
    return f'{SNAP_DIR}/{d:%Y-%m-%d}.json'


def ensure_days(n_days, log):
    """往回補齊最近 n_days 個交易日的快照。回傳新抓到的日期清單。"""
    nontrading = set(read_json('snapshot/nontrading.json', []))
    today = datetime_tw().date()
    d = today
    found, fetched, checked = 0, [], 0
    while found < n_days and checked < n_days * 2 + 30:
        checked += 1
        key = f'{d:%Y-%m-%d}'
        if d.weekday() >= 5 or key in nontrading:
            d -= dt.timedelta(days=1); continue
        if os.path.exists(os.path.join(DATA, snap_path(d))):
            found += 1; d -= dt.timedelta(days=1); continue
        twse, taiex = fetch_twse(d)
        if twse is None:
            if d < today:                      # 過去的平日沒資料＝休市；今天沒資料可能只是還沒收盤
                nontrading.add(key)
                write_json('snapshot/nontrading.json', sorted(nontrading))
                log(f'{key} 休市')
            else:
                log(f'{key} 今天的資料還沒出來（或今天休市）')
            d -= dt.timedelta(days=1); continue
        tpex = fetch_tpex(d)
        if tpex is None:
            raise RuntimeError(f'{key} 上市有資料但上櫃沒有，先不存，下次再試')
        write_json(snap_path(d), {'date': key, 'taiex': taiex, 'fields': ['code', 'name', 'o', 'h', 'l', 'c', 'chg', 'shares', 'amount'],
                                  'twse': twse, 'tpex': tpex})
        log(f'{key} 上市 {len(twse)} 筆、上櫃 {len(tpex)} 筆')
        fetched.append(key); found += 1
        d -= dt.timedelta(days=1)
    return fetched


# ---------------------------------------------------------------- 產生網頁用檔案
def build(log):
    files = sorted(glob.glob(os.path.join(DATA, SNAP_DIR, '*.json')))
    if not files:
        raise RuntimeError('沒有任何快照，請先抓資料')
    bars, meta, taiex = {}, {}, []
    for fp in files:
        s = read_json(os.path.relpath(fp, DATA))
        date = s['date']
        if s.get('taiex') and s['taiex'][0] is not None:
            taiex.append([date] + s['taiex'])
        for mkt in ('twse', 'tpex'):
            for code, name, o, h, l, c, chg, shares, amount in s[mkt]:
                meta[code] = (name, 'TWSE' if mkt == 'twse' else 'TPEx')
                if c is None or o is None:
                    continue                    # 當天沒成交
                bars.setdefault(code, []).append([date, o, h, l, c, round(shares / 1000)])
    latest = latest_snapshot()          # 漲跌已補算（證交所標 X＝不比價的）
    date = latest['date']

    stocks, quotes = [], {}
    for mkt in ('twse', 'tpex'):
        for code, name, o, h, l, c, chg, shares, amount in latest[mkt]:
            stocks.append({'code': code, 'name': name, 'market': 'TWSE' if mkt == 'twse' else 'TPEx', 'isEtf': code.startswith('00')})
            prev = (c - chg) if (c is not None and chg is not None) else None
            pct = round(chg / prev * 100, 2) if prev else None
            quotes[code] = [c, chg, pct, round(shares / 1000), o, h, l, round(amount / 1e8, 2)]

    n = 0
    for code, (name, mkt) in meta.items():
        if code not in quotes or code not in bars:
            continue
        write_json(f'kline/{code}.json', {'code': code, 'name': name, 'market': mkt,
                                          'fields': ['t', 'o', 'h', 'l', 'c', 'v'], 'bars': bars[code][-MAX_BARS:]})
        n += 1
    write_json('stocks.json', {'date': date, 'count': len(stocks), 'stocks': stocks})
    write_json('quotes.json', {'date': date, 'fields': ['c', 'chg', 'pct', 'v', 'o', 'h', 'l', 'amt'],
                               'units': {'v': '張', 'amt': '億元'}, 'q': quotes})
    write_json('market/taiex.json', {'date': date, 'fields': ['t', 'close', 'chg'], 'rows': taiex})
    log(f'產生完成：快照 {len(files)} 天（{files[0][-15:-5]} ～ {date}）、個股 K 線 {n} 檔')
    return date, len(files), n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--days', type=int, default=5, help='補齊最近幾個交易日（預設 5）')
    ap.add_argument('--build-only', action='store_true')
    a = ap.parse_args()
    logs = []
    def log(m):
        print(m, flush=True); logs.append(m)
    try:
        fetched = [] if a.build_only else ensure_days(a.days, log)
        date, ndays, nk = build(log)
        set_status('daily', True, f'新抓 {len(fetched)} 天；累積 {ndays} 個交易日；個股 {nk} 檔', data_date=date,
                   files=['stocks.json', 'quotes.json', 'kline/*.json', 'market/taiex.json'])
    except Exception as e:
        log(f'失敗：{e}')
        set_status('daily', False, str(e))
        sys.exit(1)


if __name__ == '__main__':
    main()
