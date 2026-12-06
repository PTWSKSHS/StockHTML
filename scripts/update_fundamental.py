"""基本面：每月營收、每季損益（近 5 年）。

用法：python scripts/update_fundamental.py     （update_all.py 會自動跑）
第一次會補 2021 年起的歷史（約 300 次查詢，要 10～15 分鐘）；之後每天只抓缺的和最近幾期。
來源：公開資訊觀測站（mopsov.twse.com.tw）
- 月營收：/nas/t21/{sii|otc}/t21sc03_{民國年}_{月}_{0|1}.html（0＝國內公司、1＝KY 公司）
- 損益表：/mops/web/ajax_t163sb04（POST，依上市／上櫃、年、季，一次全部公司；數字是「今年累計」）
產出：
- data/fund/revenue/YYYY-MM.json   { ym, d: { 代號: [當月營收, 上月, 去年同月, 今年累計, 去年累計, 備註] } }（千元）
- data/fund/income/YYYYQn.json     { q, d: { 代號: [營收, 毛利, 營業利益, 稅前淨利, 稅後淨利, 歸屬母公司淨利, EPS] } }（千元；今年累計）
"""
import datetime as dt, html, os, re, sys

sys.path.insert(0, os.path.dirname(__file__))
from common import fetch_bytes, num, write_json, read_json, set_status, datetime_tw, DATA  # noqa: E402

START_YEAR = 2021
MOPS = 'https://mopsov.twse.com.tw'


def log(*a):
    print(*a, flush=True)


def cells(row):
    return [html.unescape(re.sub(r'<[^>]+>', '', c)).strip() for c in re.findall(r'<t[dh][^>]*>(.*?)</t[dh]>', row, re.S | re.I)]


# ---------------------------------------------------------------- 月營收
def revenue_month(y, m):
    d = {}
    for mk in ('sii', 'otc'):
        for kind in (0, 1):
            raw = fetch_bytes(f'{MOPS}/nas/t21/{mk}/t21sc03_{y - 1911}_{m}_{kind}.html')
            t = raw.decode('big5', 'replace')
            for row in re.findall(r'<tr align=right>(.*?)</tr>', t, re.S | re.I):
                c = cells(row)
                if len(c) < 10 or not re.match(r'^\w{4,6}$', c[0]):
                    continue
                d[c[0]] = [num(c[2]), num(c[3]), num(c[4]), num(c[7]), num(c[8]), (c[10] if len(c) > 10 and c[10] not in ('-', '') else None)]
    return d


def update_revenue():
    os.makedirs(os.path.join(DATA, 'fund', 'revenue'), exist_ok=True)
    have = {f[:-5] for f in os.listdir(os.path.join(DATA, 'fund', 'revenue'))}
    today = datetime_tw().date()
    months = []
    y, m = START_YEAR, 1
    while (y, m) < (today.year, today.month):
        months.append((y, m)); m += 1
        if m > 12: y, m = y + 1, 1
    recent = {f'{a}-{b:02d}' for a, b in months[-2:]}          # 最近兩個月每次都重抓（有公司晚交）
    todo = [(a, b) for a, b in months if f'{a}-{b:02d}' not in have or f'{a}-{b:02d}' in recent]
    log(f'月營收：要抓 {len(todo)} 個月')
    latest = None
    for a, b in todo:
        ym = f'{a}-{b:02d}'
        d = revenue_month(a, b)
        if len(d) < 50:
            log(f'  {ym}：只有 {len(d)} 家，還沒公布，跳過'); continue
        write_json(f'fund/revenue/{ym}.json', {'ym': ym, 'd': d})
        latest = ym
        log(f'  {ym}：{len(d)} 家')
    return latest or (sorted(have)[-1] if have else None)


# ---------------------------------------------------------------- 損益表
COLS = {   # 不同產業的報表欄位名稱不一樣，依序找第一個有的
    'rev': ['營業收入', '淨收益', '收益', '收入'],
    'gross': ['營業毛利（毛損）淨額', '營業毛利（毛損）'],
    'op': ['營業利益（損失）', '營業利益'],
    'pre': ['稅前淨利（淨損）', '繼續營業單位稅前淨利（淨損）', '繼續營業單位稅前損益', '繼續營業單位稅前純益（純損）'],
    'net': ['本期淨利（淨損）', '本期稅後淨利（淨損）'],
    'parent': ['淨利（淨損）歸屬於母公司業主', '淨利（損）歸屬於母公司業主'],
    'eps': ['基本每股盈餘（元）', '基本每股盈餘'],
}
KEYS = ['rev', 'gross', 'op', 'pre', 'net', 'parent', 'eps']


def income_quarter(y, q):
    d = {}
    for mk in ('sii', 'otc'):
        raw = fetch_bytes(f'{MOPS}/mops/web/ajax_t163sb04', post={'encodeURIComponent': 1, 'step': 1, 'firstin': 1, 'off': 1, 'isQuery': 'Y', 'TYPEK': mk, 'year': str(y - 1911), 'season': f'{q:02d}'})
        t = raw.decode('utf-8', 'replace')
        for tb in t.split('<table')[1:]:
            ths = [re.sub(r'\s', '', html.unescape(re.sub(r'<[^>]+>', '', x))) for x in re.findall(r'<th[^>]*>(.*?)</th>', tb, re.S)]
            if '公司代號' not in ths:
                continue
            idx = {k: next((ths.index(n) for n in names if n in ths), None) for k, names in COLS.items()}
            for row in re.findall(r"<tr class='(?:even|odd)'>(.*?)</tr>", tb, re.S):
                c = cells(row)
                if len(c) < len(ths):
                    continue
                d[c[0]] = [num(c[idx[k]]) if idx[k] is not None else None for k in KEYS]
    return d


def update_income():
    os.makedirs(os.path.join(DATA, 'fund', 'income'), exist_ok=True)
    have = {f[:-5] for f in os.listdir(os.path.join(DATA, 'fund', 'income'))}
    today = datetime_tw().date()
    qs = [(y, q) for y in range(START_YEAR, today.year + 1) for q in range(1, 5) if dt.date(y, q * 3, 1) < today]
    done = sorted(x for x in have)
    recent = set(done[-2:])
    todo = [(y, q) for y, q in qs if f'{y}Q{q}' not in have or f'{y}Q{q}' in recent]
    # 還沒抓過、而且是最新一季之後的季，也要試（可能剛公布）
    log(f'損益表：要抓 {len(todo)} 季')
    latest = None
    for y, q in todo:
        key = f'{y}Q{q}'
        d = income_quarter(y, q)
        if len(d) < 50:
            log(f'  {key}：只有 {len(d)} 家，還沒公布，跳過'); continue
        write_json(f'fund/income/{key}.json', {'q': key, 'd': d})
        latest = key
        log(f'  {key}：{len(d)} 家')
    return latest or (done[-1] if done else None)


def main():
    msgs, ok = [], True
    for name, fn in [('月營收', update_revenue), ('損益表', update_income)]:
        try:
            msgs.append(f'{name} OK（最新 {fn()}）')
        except Exception as e:
            ok = False; msgs.append(f'{name} 失敗：{e}'); log(name, '失敗', e)
    set_status('fundamental', ok, '；'.join(msgs))
    log('；'.join(msgs))
    if not ok:
        sys.exit(1)


if __name__ == '__main__':
    main()
