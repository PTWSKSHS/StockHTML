"""期貨資料：三大法人台指期（大台／小台／微台）、台指期行情（日盤／夜盤）、選擇權 P/C Ratio、散戶小台多空比。

用法：
  python scripts/update_futures.py              # 平常：補最近 15 天
  python scripts/update_futures.py --days 400   # 第一次：回補（期交所可一次查一段日期，很快）

資料來源（已實測可用）：
  三大法人期貨（依日期區間）https://www.taifex.com.tw/cht/3/futContractsDateDown?queryStartDate=YYYY/MM/DD&queryEndDate=YYYY/MM/DD&commodityId=TXF|MXF|TMF
  期貨每日行情（依日期區間）https://www.taifex.com.tw/cht/3/futDataDown?down_type=1&commodity_id=TX|MTX&queryStartDate=…&queryEndDate=…
  P/C Ratio（最近約一個月）  https://openapi.taifex.com.tw/v1/PutCallRatio
  （pcRatioDown 下載網址實測回傳網頁而不是資料，所以改用 OpenAPI，每天累積）

產出：
  data/snapshot/futures/*.json   累積的原始資料（以日期為鍵）
  data/futures/summary.json      網頁用
"""
import argparse, csv, datetime as dt, io, json, os, sys, time, urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from common import UA, DATA, read_json, write_json, set_status, datetime_tw, num, fetch_json  # noqa: E402

PRODUCTS = {'TXF': 'TX', 'MXF': 'MTX', 'TMF': 'TMF'}     # 法人資料代號 → 簡稱
ROLES = {'外資及陸資': 'foreign', '投信': 'trust', '自營商': 'dealer'}
HISTORY_DAYS = 250


def get_csv(url):
    """期交所 CSV。偶爾會回傳錯誤網頁（實測同一段日期重試就會成功，推測是短時間查太多次），所以等一下再試。"""
    req = urllib.request.Request(url, headers=UA)
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=40) as r:
                b = r.read()
            txt = None
            for enc in ('utf-8-sig', 'cp950'):
                try:
                    txt = b.decode(enc); break
                except UnicodeDecodeError:
                    continue
            if txt is None or txt.lstrip().startswith('<'):
                raise RuntimeError(f'期交所回傳網頁而不是資料：{url}')
            time.sleep(2)
            return list(csv.reader(io.StringIO(txt)))
        except Exception:
            if attempt == 3:
                raise
            time.sleep(10 * (attempt + 1))


def ymd(s):
    return s.strip().replace('/', '-')


def fetch_inst(start, end, store):
    """store[date][TX|MTX|TMF][foreign|trust|dealer] = [多方交易, 空方交易, 交易淨額, 多方未平倉, 空方未平倉, 未平倉淨額]"""
    for cid, short in PRODUCTS.items():
        rows = get_csv(f'https://www.taifex.com.tw/cht/3/futContractsDateDown?queryStartDate={start:%Y/%m/%d}&queryEndDate={end:%Y/%m/%d}&commodityId={cid}')
        for r in rows[1:]:
            if len(r) < 14 or r[2].strip() not in ROLES:
                continue
            v = [int(num(r[i]) or 0) for i in (3, 5, 7, 9, 11, 13)]
            store.setdefault(ymd(r[0]), {}).setdefault(short, {})[ROLES[r[2].strip()]] = v


def fetch_quotes(start, end, store):
    """store[date] = {'day': [...], 'night': [...], 'mtxOI': 小台全部未平倉}；[...]＝[月份, 開, 高, 低, 收, 漲跌, 漲跌%, 量, 結算, 未平倉]"""
    rows = get_csv(f'https://www.taifex.com.tw/cht/3/futDataDown?down_type=1&commodity_id=TX&queryStartDate={start:%Y/%m/%d}&queryEndDate={end:%Y/%m/%d}')
    by = {}
    for r in rows[1:]:
        if len(r) < 18:
            continue
        month = r[2].strip()
        if '/' in month or 'W' in month or num(r[6]) is None:
            continue                      # 跳過價差單、週契約、沒成交
        sess = 'day' if r[17].strip() == '一般' else 'night'
        rec = [month, num(r[3]), num(r[4]), num(r[5]), num(r[6]), num(r[7]), r[8].strip(), num(r[9]), num(r[10]), num(r[11])]
        by.setdefault((ymd(r[0]), sess), []).append(rec)
    for (d, sess), recs in by.items():
        recs.sort(key=lambda x: x[0])        # 最近月＝月份最小
        store.setdefault(d, {})[sess] = recs[0]
    rows = get_csv(f'https://www.taifex.com.tw/cht/3/futDataDown?down_type=1&commodity_id=MTX&queryStartDate={start:%Y/%m/%d}&queryEndDate={end:%Y/%m/%d}')
    oi = {}
    for r in rows[1:]:
        if len(r) < 18 or '/' in r[2] or r[17].strip() != '一般':
            continue
        oi[ymd(r[0])] = oi.get(ymd(r[0]), 0) + int(num(r[11]) or 0)
    for d, v in oi.items():
        store.setdefault(d, {})['mtxOI'] = v


def fetch_pc(store):
    j = fetch_json('https://openapi.taifex.com.tw/v1/PutCallRatio', host_gap=1)
    for r in j:
        d = r['Date']; d = f'{d[:4]}-{d[4:6]}-{d[6:]}'
        store[d] = [num(r['PutCallOIRatio%']), num(r['PutCallVolumeRatio%']), num(r['PutOI']), num(r['CallOI'])]


def build(inst, quotes, pc, log):
    taiex = {r[0]: r[1] for r in (read_json('market/taiex.json', {}) or {}).get('rows', [])}
    dates = sorted(d for d in inst if 'TX' in inst[d])[-HISTORY_DAYS:]
    hist = []
    for d in dates:
        tx = inst[d]['TX']; mtx = inst[d].get('MTX', {})
        row = {'date': d, 'index': taiex.get(d)}
        for role in ROLES.values():
            v = tx.get(role)
            if v:
                row[role + 'Day'] = v[2]; row[role + 'OI'] = v[5]
                row[role + 'OILong'] = v[3]; row[role + 'OIShort'] = v[4]
                row[role + 'DayLong'] = v[0]; row[role + 'DayShort'] = v[1]
        q = quotes.get(d, {})
        if 'mtxOI' in q and mtx:
            inst_net = sum(v[5] for v in mtx.values())
            row['retailNet'] = -inst_net
            row['mtxOI'] = q['mtxOI']
            row['retailRatio'] = round(-inst_net / q['mtxOI'] * 100, 2) if q['mtxOI'] else None
        if d in pc:
            row['pcOI'], row['pcVol'] = pc[d][0], pc[d][1]
        if q.get('day'):
            row['txClose'] = q['day'][4]
        hist.append(row)
    last = dates[-1]

    def table(d, k):     # k: 2＝當日交易淨額、5＝未平倉淨額
        out = {}
        for role in ROLES.values():
            vals = {p: (inst[d].get(p, {}).get(role) or [0] * 6)[k] for p in ('TX', 'MTX', 'TMF')}
            vals['combo'] = round(vals['TX'] + vals['MTX'] / 4 + vals['TMF'] / 20, 1)
            out[role] = vals
        out['total'] = {p: sum(out[r][p] for r in ROLES.values()) for p in ('TX', 'MTX', 'TMF', 'combo')}
        out['total']['combo'] = round(out['total']['combo'], 1)
        return out

    qd = sorted(d for d in quotes if quotes[d].get('day'))
    qn = sorted(d for d in quotes if quotes[d].get('night'))
    fmt = lambda d, r: dict(zip(['date', 'month', 'o', 'h', 'l', 'c', 'chg', 'pct', 'vol', 'settle', 'oi'], [d] + r)) if r else None
    out = {
        'date': last,
        'unit': '口',
        'note': '外資＝外資及陸資；未平倉／當日交易皆為多空淨額。折合大台＝大台＋小台÷4＋微台÷20。散戶小台多空比＝−(三大法人小台未平倉淨額) ÷ 小台全市場未平倉。',
        'history': hist,
        'table': {'day': table(last, 2), 'oi': table(last, 5)},
        'tx': {'day': fmt(qd[-1], quotes[qd[-1]]['day']) if qd else None,
               'night': fmt(qn[-1], quotes[qn[-1]]['night']) if qn else None},
    }
    write_json('futures/summary.json', out)
    log(f'產生完成：期貨法人 {len(dates)} 天（{dates[0]} ～ {last}）')
    return last, len(dates)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--days', type=int, default=15, help='往回抓幾個日曆天（預設 15）')
    a = ap.parse_args()
    log = lambda m: print(m, flush=True)
    try:
        inst = read_json('snapshot/futures/inst.json', {}) or {}
        quotes = read_json('snapshot/futures/quotes.json', {}) or {}
        pc = read_json('snapshot/futures/pc.json', {}) or {}
        # 結束日用「最近一個有行情的交易日」：實測結束日是假日（或今天還沒收盤）時期交所會拒絕
        snaps = sorted(f[:-5] for f in os.listdir(os.path.join(DATA, 'snapshot/daily')) if f.endswith('.json'))
        end = dt.date.fromisoformat(snaps[-1]) if snaps else datetime_tw().date()
        start = end - dt.timedelta(days=a.days)
        s = start
        # 期交所規則（實測）：結束日不能超過「開始日＋1 個月」（例如 02/27 最多查到 03/27），二月時只有 28 天，所以每次查 27 天
        while s <= end:
            e = min(s + dt.timedelta(days=27), end)
            fetch_inst(s, e, inst); fetch_quotes(s, e, quotes)
            log(f'{s} ～ {e} 已抓取')
            s = e + dt.timedelta(days=1)
        try:
            fetch_pc(pc)
        except Exception as e:
            log(f'P/C Ratio 抓取失敗（其他資料照常）：{e}')
        write_json('snapshot/futures/inst.json', inst)
        write_json('snapshot/futures/quotes.json', quotes)
        write_json('snapshot/futures/pc.json', pc)
        last, n = build(inst, quotes, pc, log)
        set_status('futures', True, f'期貨法人累積 {n} 天', data_date=last, files=['futures/summary.json'])
    except Exception as e:
        log(f'失敗：{e}')
        set_status('futures', False, str(e))
        sys.exit(1)


if __name__ == '__main__':
    main()
