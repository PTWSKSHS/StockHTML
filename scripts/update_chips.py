"""籌碼資料：三大法人買賣超、融資融券（上市＋上櫃），存成每日快照，再產生網頁用的檔案。

用法（在專案資料夾執行）：
  python scripts/update_chips.py                # 平常：補齊最近 5 個交易日
  python scripts/update_chips.py --days 250     # 第一次：回補約 1 年
  python scripts/update_chips.py --build-only   # 不連網，只重新產生網頁檔

公布時間：法人約下午 3～4 點、融資融券約晚上 9 點，所以建議晚上 9:30 以後執行。
某天只要有一項還沒公布，那天就先不存，下次執行會再補。

資料來源（已實測可用）：
  上市法人金額 https://www.twse.com.tw/rwd/zh/fund/BFI82U?type=day&dayDate=YYYYMMDD&response=json
  上市法人個股 https://www.twse.com.tw/rwd/zh/fund/T86?date=YYYYMMDD&selectType=ALLBUT0999&response=json
  上市融資融券 https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date=YYYYMMDD&selectType=ALL&response=json
  上櫃法人金額 https://www.tpex.org.tw/www/zh-tw/insti/summary?type=Daily&date=YYYY/MM/DD&response=json
  上櫃法人個股 https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?type=Daily&sect=EW&date=YYYY/MM/DD&response=json
  上櫃融資融券 https://www.tpex.org.tw/www/zh-tw/margin/balance?date=YYYY/MM/DD&response=json
  櫃買指數     https://www.tpex.org.tw/www/zh-tw/indexInfo/inx?date=YYYY/MM/01&response=json （一次一個月）

產出：
  data/snapshot/chips/YYYY-MM-DD.json   每日籌碼快照（累積保存）
  data/chips/summary.json               大盤法人＋融資歷史（摘要卡、歷史視窗用）
  data/chips/day/YYYY-MM-DD.json        某一天的個股法人／融資明細（排行表、自選「今日籌碼」用）
  data/chips/dates.json                 有資料的日期清單（查詢日期用）
"""
import argparse, datetime as dt, glob, os, sys

sys.path.insert(0, os.path.dirname(__file__))
from common import fetch_json, num, write_json, read_json, set_status, datetime_tw, DATA  # noqa: E402

SNAP_DIR = 'snapshot/chips'
HISTORY_DAYS = 250      # summary.json 保留幾天的大盤歷史
DAY_FILES = 120         # chips/day/ 保留幾天的個股明細（查詢日期可選的範圍）


def n0(x):
    return num(x) or 0


def check_date(j, d):
    got = str(j.get('date') or '').replace('/', '').replace('-', '')
    if got and len(got) == 8 and got != f'{d:%Y%m%d}':
        raise RuntimeError(f'回傳日期 {got} 與要求的 {d:%Y%m%d} 不同')


# ---------------------------------------------------------------- 上市
def twse_inst_amount(d):
    j = fetch_json(f'https://www.twse.com.tw/rwd/zh/fund/BFI82U?type=day&dayDate={d:%Y%m%d}&response=json')
    if j.get('stat') != 'OK' or not j.get('data'):
        return None
    rows = {r[0].strip(): [n0(r[1]), n0(r[2])] for r in j['data']}
    f1, f2 = rows.get('外資及陸資(不含外資自營商)', [0, 0]), rows.get('外資自營商', [0, 0])
    return {'foreign': [f1[0] + f2[0], f1[1] + f2[1]], 'trust': rows.get('投信', [0, 0]),
            'dealerSelf': rows.get('自營商(自行買賣)', [0, 0]), 'dealerHedge': rows.get('自營商(避險)', [0, 0])}


def twse_inst_stocks(d):
    j = fetch_json(f'https://www.twse.com.tw/rwd/zh/fund/T86?date={d:%Y%m%d}&selectType=ALLBUT0999&response=json')
    if j.get('stat') != 'OK' or not j.get('data'):
        return None
    f = j['fields']
    i_f1 = f.index('外陸資買賣超股數(不含外資自營商)'); i_f2 = f.index('外資自營商買賣超股數')
    i_t = f.index('投信買賣超股數'); i_d = f.index('自營商買賣超股數')
    return [[r[0].strip(), r[1].strip(), n0(r[i_f1]) + n0(r[i_f2]), n0(r[i_t]), n0(r[i_d])] for r in j['data']]


def twse_margin(d):
    j = fetch_json(f'https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date={d:%Y%m%d}&selectType=ALL&response=json')
    tables = j.get('tables') or []
    if j.get('stat') != 'OK' or len(tables) < 2 or not tables[1].get('data'):
        return None, None
    summ = {r[0].strip(): [n0(x) for x in r[1:6]] for r in tables[0]['data']}   # 買進、賣出、償還、前日餘額、今日餘額
    total = {'finLots': summ['融資(交易單位)'], 'shortLots': summ['融券(交易單位)'], 'finAmt': summ['融資金額(仟元)']}
    # 個股：代號 名稱 | 融資 買進 賣出 現金償還 前日餘額 今日餘額 限額 | 融券 買進 賣出 現券償還 前日餘額 今日餘額 限額 | 資券互抵
    stocks = [[r[0].strip(), r[1].strip(), n0(r[5]), n0(r[6]), n0(r[7]), n0(r[11]), n0(r[12])] for r in tables[1]['data']]
    return total, stocks


# ---------------------------------------------------------------- 上櫃
def tpex_inst_amount(d):
    j = fetch_json(f'https://www.tpex.org.tw/www/zh-tw/insti/summary?type=Daily&date={d:%Y/%m/%d}&response=json')
    t = [x for x in (j.get('tables') or []) if x.get('data')]
    if not t:
        return None
    check_date(j, d)
    rows = {r[0].replace('　', '').strip(): [n0(r[1]), n0(r[2])] for r in t[0]['data']}
    return {'foreign': rows.get('外資及陸資合計', [0, 0]), 'trust': rows.get('投信', [0, 0]),
            'dealerSelf': rows.get('自營商(自行買賣)', [0, 0]), 'dealerHedge': rows.get('自營商(避險)', [0, 0])}


def tpex_inst_stocks(d):
    j = fetch_json(f'https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?type=Daily&sect=EW&date={d:%Y/%m/%d}&response=json')
    t = [x for x in (j.get('tables') or []) if x.get('data')]
    if not t:
        return None
    check_date(j, d)
    # 欄位順序：外資(不含自營) 3 欄、外資自營 3 欄、外資合計 3 欄、投信 3 欄、自營(自行) 3 欄、自營(避險) 3 欄、自營合計 3 欄、三大法人合計
    return [[r[0].strip(), r[1].strip(), n0(r[10]), n0(r[13]), n0(r[22])] for r in t[0]['data']]


def tpex_margin(d):
    j = fetch_json(f'https://www.tpex.org.tw/www/zh-tw/margin/balance?date={d:%Y/%m/%d}&response=json')
    t = [x for x in (j.get('tables') or []) if x.get('data')]
    if not t:
        return None, None
    check_date(j, d)
    summ = {r[1].strip(): r for r in (t[0].get('summary') or [])}
    a, b = summ.get('合計(張)'), summ.get('融資金(仟元)')
    if not a or not b:
        raise RuntimeError('上櫃融資融券缺少合計列')
    # 換成跟上市一樣的順序：買進、賣出、償還、前日餘額、今日餘額
    total = {'finLots': [n0(a[3]), n0(a[4]), n0(a[5]), n0(a[2]), n0(a[6])],
             'shortLots': [n0(a[12]), n0(a[11]), n0(a[13]), n0(a[10]), n0(a[14])],   # 融券：買進＝券買（回補）、賣出＝券賣
             'finAmt': [n0(b[3]), n0(b[4]), n0(b[5]), n0(b[2]), n0(b[6])]}
    # 欄位：代號 名稱 前資餘額 資買 資賣 現償 資餘額 資屬證金 資使用率 資限額 前券餘額 券賣 券買 券償 券餘額 ...
    stocks = [[r[0].strip(), r[1].strip(), n0(r[2]), n0(r[6]), n0(r[9]), n0(r[10]), n0(r[14])] for r in t[0]['data']]
    return total, stocks


def tpex_index_month(y, m):
    """回傳 {YYYY-MM-DD: 收市指數}"""
    j = fetch_json(f'https://www.tpex.org.tw/www/zh-tw/indexInfo/inx?date={y}/{m:02d}/01&response=json')
    out = {}
    for t in (j.get('tables') or []):
        for r in (t.get('data') or []):
            p = str(r[0]).strip().split('/')
            if len(p) == 3:
                yy = int(p[0]) + 1911 if int(p[0]) < 1911 else int(p[0])
                out[f'{yy}-{int(p[1]):02d}-{int(p[2]):02d}'] = num(r[4])
    return out


# ---------------------------------------------------------------- 抓取＋快照
def fetch_day(d):
    """回傳快照 dict；只要有一項還沒公布就回傳 None"""
    ti = twse_inst_amount(d)
    if ti is None:
        return None
    ts = twse_inst_stocks(d)
    tm, tms = twse_margin(d)
    if ts is None or tm is None:
        return None
    pi = tpex_inst_amount(d)
    ps = tpex_inst_stocks(d)
    pm, pms = tpex_margin(d)
    if pi is None or ps is None or pm is None:
        return None
    return {'date': f'{d:%Y-%m-%d}',
            'units': {'inst': '元（買, 賣）', 'instStocks': '股（外資, 投信, 自營 買賣超）', 'finAmt': '仟元', 'lots': '張'},
            'inst': {'TWSE': ti, 'TPEx': pi},
            'instStocks': {'TWSE': ts, 'TPEx': ps},
            'margin': {'TWSE': tm, 'TPEx': pm},
            'marginFields': ['code', 'name', 'finPrev', 'finToday', 'finLimit', 'shortPrev', 'shortToday'],
            'marginStocks': {'TWSE': tms, 'TPEx': pms}}


def trading_days_desc(limit):
    """從每日行情快照取得交易日（新到舊）；籌碼只抓有行情的交易日"""
    files = sorted(glob.glob(os.path.join(DATA, 'snapshot/daily/*.json')), reverse=True)
    return [os.path.basename(f)[:-5] for f in files[:limit]]


def ensure_days(n_days, log):
    today = f'{datetime_tw().date():%Y-%m-%d}'
    days = trading_days_desc(n_days)
    if not days:
        raise RuntimeError('沒有每日行情快照，請先執行 update_daily.py')
    fetched, waiting = [], []
    for key in days:
        if os.path.exists(os.path.join(DATA, SNAP_DIR, key + '.json')):
            continue
        d = dt.date.fromisoformat(key)
        snap = fetch_day(d)
        if snap is None:
            waiting.append(key)
            log(f'{key} 籌碼還沒全部公布（融資融券通常晚上 9 點後），下次再補')
            continue
        write_json(f'{SNAP_DIR}/{key}.json', snap)
        log(f'{key} 法人 上市{len(snap["instStocks"]["TWSE"])}/上櫃{len(snap["instStocks"]["TPEx"])} 檔、融資 上市{len(snap["marginStocks"]["TWSE"])}/上櫃{len(snap["marginStocks"]["TPEx"])} 檔')
        fetched.append(key)
    return fetched, waiting, today


# ---------------------------------------------------------------- 產生網頁用檔案
def build(log):
    files = sorted(glob.glob(os.path.join(DATA, SNAP_DIR, '*.json')))
    if not files:
        raise RuntimeError('沒有籌碼快照')
    files = files[-max(HISTORY_DAYS, DAY_FILES):]
    dates = [os.path.basename(f)[:-5] for f in files]

    # 指數：加權從每日行情快照；櫃買指數按月抓一次並快取
    taiex = {r[0]: r[1] for r in (read_json('market/taiex.json', {}) or {}).get('rows', [])}
    otc = read_json('snapshot/tpex_index.json', {}) or {}
    months = sorted({d[:7] for d in dates[-HISTORY_DAYS:]})
    for ym in months:
        need = [d for d in dates if d.startswith(ym) and d not in otc]
        if need:
            try:
                otc.update(tpex_index_month(int(ym[:4]), int(ym[5:])))
            except Exception as e:
                log(f'櫃買指數 {ym} 抓取失敗：{e}')
    write_json('snapshot/tpex_index.json', otc)

    hist = {'TWSE': [], 'TPEx': []}
    mhist = {'TWSE': [], 'TPEx': []}
    for fp, date in zip(files[-HISTORY_DAYS:], dates[-HISTORY_DAYS:]):
        s = read_json(os.path.relpath(fp, DATA))
        daily = read_json(f'snapshot/daily/{date}.json', {}) or {}
        for mk, key in (('TWSE', 'twse'), ('TPEx', 'tpex')):
            idx = taiex.get(date) if mk == 'TWSE' else otc.get(date)
            ins = s['inst'][mk]
            row = {'date': date, 'index': idx}
            bs = {}
            tb = ts_ = 0
            for k in ('foreign', 'trust', 'dealerSelf', 'dealerHedge'):
                b, se = ins[k]
                row[k] = round((b - se) / 1e8, 2); bs[k] = [round(b / 1e8, 2), round(se / 1e8, 2)]
                tb += b; ts_ += se
            row['total'] = round((tb - ts_) / 1e8, 2); bs['total'] = [round(tb / 1e8, 2), round(ts_ / 1e8, 2)]
            turnover = sum(r[8] for r in daily.get(key, [])) / 1e8      # 當日成交金額（不含權證）
            row['bs'] = bs; row['turnover'] = round(turnover, 1)
            row['ratio'] = round((tb + ts_) / 2 / 1e8 / turnover * 100, 2) if turnover else None
            hist[mk].append(row)

            m = s['margin'][mk]
            fa, fl, sl = m['finAmt'], m['finLots'], m['shortLots']
            mhist[mk].append({'date': date, 'index': idx,
                              'finAmt': round(fa[4] / 1e5, 2), 'finAmtChg': round((fa[4] - fa[3]) / 1e5, 2), 'finAmtPrev': round(fa[3] / 1e5, 2),
                              'finBuyAmt': round(fa[0] / 1e5, 2), 'finSellAmt': round(fa[1] / 1e5, 2), 'finRepayAmt': round(fa[2] / 1e5, 2),
                              'finLots': fl[4], 'finLotsChg': fl[4] - fl[3], 'finRepayLots': fl[2],
                              'shortLots': sl[4], 'shortLotsChg': sl[4] - sl[3]})
    labels = {'TWSE': ('上市', '加權'), 'TPEx': ('上櫃', '櫃買')}
    write_json('chips/summary.json', {
        'date': dates[-1], 'unit': '億',
        'note': '法人：買賣超金額（億元），外資含外資自營商；ratio＝(買＋賣)/2 ÷ 當日成交金額（不含權證）。融資：金額（億元）、張數。',
        'inst': {mk: {'label': labels[mk][0], 'indexName': labels[mk][1], 'history': hist[mk]} for mk in hist},
        'margin': {mk: {'label': labels[mk][0], 'indexName': labels[mk][1], 'history': mhist[mk]} for mk in mhist},
    })

    # 每天的個股明細
    keep = dates[-DAY_FILES:]
    for fp, date in zip(files[-DAY_FILES:], keep):
        out_path = os.path.join(DATA, 'chips/day', date + '.json')
        if os.path.exists(out_path) and date != dates[-1] and os.path.getmtime(out_path) > os.path.getmtime(fp):
            continue                    # 已經產生過、快照也沒變，就跳過
        s = read_json(os.path.relpath(fp, DATA))
        day = {'date': date,
               'instFields': ['code', 'name', 'foreign', 'trust', 'dealer'], 'instUnit': '張',
               'marginFields': ['code', 'name', 'finChg', 'finToday', 'finUse', 'shortChg', 'shortToday'], 'marginUnit': '張；finUse＝融資餘額÷融資限額(%)',
               'inst': {}, 'margin': {}}
        for mk in ('TWSE', 'TPEx'):
            day['inst'][mk] = [[c, nm, round(f / 1000), round(t / 1000), round(dd / 1000)] for c, nm, f, t, dd in s['instStocks'][mk]]
            day['margin'][mk] = [[c, nm, fT - fP, fT, round(fT / fL * 100, 2) if fL else None, sT - sP, sT]
                                 for c, nm, fP, fT, fL, sP, sT in s['marginStocks'][mk]]
        write_json(f'chips/day/{date}.json', day)
    for old in glob.glob(os.path.join(DATA, 'chips/day/*.json')):
        if os.path.basename(old)[:-5] not in keep:
            os.remove(old)
    write_json('chips/dates.json', {'latest': dates[-1], 'dates': keep})
    log(f'產生完成：籌碼快照 {len(files)} 天（{dates[0]} ～ {dates[-1]}），可查詢個股明細 {len(keep)} 天')
    return dates[-1], len(files)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--days', type=int, default=5, help='補齊最近幾個交易日（預設 5）')
    ap.add_argument('--build-only', action='store_true')
    a = ap.parse_args()

    def log(m):
        print(m, flush=True)
    try:
        fetched, waiting = ([], []) if a.build_only else ensure_days(a.days, log)[:2]
        date, n = build(log)
        msg = f'新抓 {len(fetched)} 天；累積 {n} 個交易日'
        if waiting:
            msg += f'；尚未公布：{"、".join(waiting)}'
        set_status('chips', True, msg, data_date=date,
                   files=['chips/summary.json', 'chips/day/*.json', 'chips/dates.json'])
    except Exception as e:
        log(f'失敗：{e}')
        set_status('chips', False, str(e))
        sys.exit(1)


if __name__ == '__main__':
    main()
