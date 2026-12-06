"""首頁行情卡：台股指數、台指期、國際指數／利率／原油／比特幣、美元匯率；上市上櫃漲跌家數；加權指數分時。

用法：python scripts/update_market.py   （要先跑 update_daily.py、update_chips.py、update_futures.py）

資料來源（全部已實測可用，2026-12 測試；只用官方或公家機關資料）：
  加權指數          data/market/taiex.json（證交所 MI_INDEX，由 update_daily.py 產生）
  加權指數分時      https://www.twse.com.tw/rwd/zh/TAIEX/MI_5MINS_INDEX?date=YYYYMMDD&response=json（證交所每 5 秒指數，取每分鐘）
  櫃買指數          data/snapshot/tpex_index.json（櫃買中心，由 update_chips.py 累積）
  台指期日盤／夜盤  data/snapshot/futures/quotes.json（期交所，由 update_futures.py 累積）
  美股、VIX、美債、原油、日經、比特幣
                    https://query1.finance.yahoo.com/v8/finance/chart/代號（Yahoo Finance，非官方介面、免金鑰）
                    原本用 FRED（聖路易聯準銀行），但 FRED 不回應 GitHub 雲端主機（2026-12-07 實測逾時），所以改用 Yahoo。
  美元／台幣        https://rate.bot.com.tw/xrt/flcsv/0/L3M/USD（臺灣銀行牌告，近 3 個月；取即期買賣中間價）
要加其他國際行情，只要在 WORLD 加一行（Yahoo 代號）。

產出：
  data/market/cards.json             行情卡（含近一年收盤，畫小走勢與歷史圖）
  data/market/intraday/taiex.json    加權指數最新一天分時（每分鐘）
"""
import csv, datetime as dt, io, json, math, os, re, sys, urllib.parse, urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from common import UA, read_json, write_json, set_status, datetime_tw, num, fetch_json, latest_snapshot  # noqa: E402

HIST = 260          # 每張卡保留幾筆歷史（約一年）
WORLD = [           # (卡片 id, Yahoo 代號, 名稱, 小數位, 單位, 說明)
    ('spx', '^GSPC', 'S&P 500', 2, '', None),
    ('ndx', '^IXIC', '那斯達克綜合', 2, '', None),
    ('dji', '^DJI', '道瓊工業', 2, '', None),
    ('sox', '^SOX', '費城半導體', 2, '', None),
    ('vix', '^VIX', 'VIX 恐慌指數', 2, '', None),
    ('us10y', '^TNX', '美債 10 年殖利率', 3, '%', None),
    ('wti', 'CL=F', 'WTI 原油（期貨近月）', 2, '美元', '期貨幾乎 24 小時交易，最後一筆可能是盤中價'),
    ('brent', 'BZ=F', '布蘭特原油（期貨近月）', 2, '美元', '期貨幾乎 24 小時交易，最後一筆可能是盤中價'),
    ('gold', 'GC=F', '黃金（期貨近月）', 1, '美元／盎司', '期貨幾乎 24 小時交易，最後一筆可能是盤中價'),
    ('n225', '^N225', '日經 225', 2, '', None),
    ('btc', 'BTC-USD', '比特幣', 0, '美元', '24 小時交易，日期以 UTC 切換；最後一筆是抓取當下的價格'),
]


def get_text(url, timeout=40):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode('utf-8-sig', 'replace')


def card(cid, name, group, src, rows, decimals=2, unit='', intraday=None, note=None, official=None):
    rows = [r for r in rows if r[1] is not None][-HIST:]
    if len(rows) < 2:
        return None
    (d, c), (_, p) = rows[-1], rows[-2]
    return {'id': cid, 'name': name, 'group': group, 'src': src, 'unit': unit, 'decimals': decimals, 'date': d,
            'close': c, 'chg': round(c - p, 4), 'pct': round((c - p) / p * 100, 2) if p else None,
            'intraday': intraday, 'note': note, 'hist': rows} if not official else {
        'id': cid, 'name': name, 'group': group, 'src': src, 'unit': unit, 'decimals': decimals, 'date': d, 'close': c,
        'chg': official[0], 'pct': official[1], 'intraday': intraday, 'note': note, 'hist': rows}


def tw_cards(log):
    out = []
    tx = read_json('market/taiex.json', {}) or {}
    out.append(card('taiex', '加權指數', 'tw', '證交所', [[r[0], r[1]] for r in tx.get('rows', [])], intraday='market/intraday/taiex.json'))
    tp = read_json('snapshot/tpex_index.json', {}) or {}
    out.append(card('tpex', '櫃買指數', 'tw', '櫃買中心', sorted([d, v] for d, v in tp.items())))
    q = read_json('snapshot/futures/quotes.json', {}) or {}
    days = sorted(q)
    off = lambda s: next(([q[d][s][5], num(str(q[d][s][6]).replace('%', ''))] for d in reversed(days) if q[d].get(s)), None)   # 期交所公布的漲跌（相對結算價）
    out.append(card('txday', '台指期 日盤（近月）', 'tw', '期交所', [[d, q[d]['day'][4]] for d in days if q[d].get('day')], decimals=0, official=off('day')))
    out.append(card('txnight', '台指期 夜盤（近月）', 'tw', '期交所', [[d, q[d]['night'][4]] for d in days if q[d].get('night')], decimals=0,
                    note='期交所把前一天 15:00～當天 05:00 的夜盤算在當天；漲跌是期交所公布的（相對前一個結算價）', official=off('night')))
    return [c for c in out if c]


def world_cards(log, errors):
    """國際行情：Yahoo Finance 的日線（非官方介面，免金鑰）。每次重抓近 2 年整段，日期用交易所當地時間。"""
    out = []
    for cid, sym, name, dec, unit, note in WORLD:
        cache = f'snapshot/market/{cid}.json'
        old = read_json(cache, {}) or {}
        try:
            j = json.loads(get_text(f'https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(sym)}?range=2y&interval=1d', timeout=20))
            r = j['chart']['result'][0]
            off = r['meta'].get('gmtoffset', 0)
            new = {}
            for t, c in zip(r.get('timestamp') or [], r['indicators']['quote'][0].get('close') or []):
                if c is not None:
                    new[dt.datetime.fromtimestamp(t + off, dt.timezone.utc).strftime('%Y-%m-%d')] = round(c, 4)
            if len(new) < 2:
                raise RuntimeError('沒有回傳資料')
            old = new
            write_json(cache, old)
        except Exception as e:
            errors.append(f'{name}：{e}')
            log(f'{name} 抓取失敗，用上次的資料：{e}')
        c = card(cid, name, 'world', 'Yahoo Finance', sorted([d, v] for d, v in old.items()), decimals=dec, unit=unit,
                 note=note or '交易所當地時間的收盤（台灣晚上更新時，美股是前一個交易日）')
        if c:
            out.append(c)
    return out


def usd_card(log, errors):
    cache = 'snapshot/market/usdtwd.json'
    old = read_json(cache, {}) or {}
    try:
        for r in list(csv.reader(io.StringIO(get_text('https://rate.bot.com.tw/xrt/flcsv/0/L3M/USD'))))[1:]:
            if len(r) > 15 and r[1] == 'USD':
                buy, sell = num(r[4]), num(r[14])
                if buy and sell:
                    old[f'{r[0][:4]}-{r[0][4:6]}-{r[0][6:8]}'] = round((buy + sell) / 2, 4)
        write_json(cache, old)
    except Exception as e:
        errors.append(f'美元匯率：{e}')
        log(f'美元匯率抓取失敗，用上次的資料：{e}')
    return card('usdtwd', '美元／台幣', 'world', '臺灣銀行（即期中價）', sorted([d, v] for d, v in old.items()), decimals=3)


def taiex_intraday(date, prev_close, log):
    j = fetch_json(f'https://www.twse.com.tw/rwd/zh/TAIEX/MI_5MINS_INDEX?date={date.replace("-", "")}&response=json')
    if j.get('stat') != 'OK':
        raise RuntimeError('證交所沒有回傳分時資料')
    y, m, d = map(int, date.split('-'))
    pts = []
    for r in j['data']:
        hh, mm, ss = map(int, r[0].split(':'))
        if ss != 0 and r is not j['data'][-1]:
            continue                                  # 每分鐘取一筆（最後一筆收盤也留著）
        v = num(r[1])
        if v is None:
            continue
        t = int(dt.datetime(y, m, d, hh, mm, ss, tzinfo=dt.timezone.utc).timestamp())   # 圖表用「台北時鐘」當 UTC
        if pts and pts[-1][0] == t:
            continue
        pts.append([t, v])
    write_json('market/intraday/taiex.json', {'date': date, 'prevClose': prev_close, 'points': pts})
    log(f'加權指數分時 {date}：{len(pts)} 點')


def tick(p):
    return 0.01 if p < 10 else 0.05 if p < 50 else 0.1 if p < 100 else 0.5 if p < 500 else 1 if p < 1000 else 5


def limit_price(prev, up):
    raw = prev * (1.1 if up else 0.9)
    t = tick(raw)
    v = math.floor(raw / t + 1e-9) * t if up else math.ceil(raw / t - 1e-9) * t
    return round(v, 2)


def breadth(snap):
    """一般股票（代號 4 碼、1～9 開頭）的漲跌家數、漲停跌停家數"""
    out = {}
    for mk, key in (('T', 'twse'), ('O', 'tpex')):
        up = down = flat = lu = ld = 0
        for r in snap.get(key, []):
            code, c, chg = r[0], r[5], r[6]
            if not re.match(r'^[1-9]\d{3}$', code) or c is None or chg is None:
                continue
            prev = c - chg
            if chg > 0:
                up += 1
                if prev > 0 and c >= limit_price(prev, True) - 1e-6: lu += 1
            elif chg < 0:
                down += 1
                if prev > 0 and c <= limit_price(prev, False) + 1e-6: ld += 1
            else:
                flat += 1
        out[mk] = {'up': up, 'down': down, 'flat': flat, 'limitUp': lu, 'limitDown': ld}
    return out


def main():
    log = lambda m: print(m, flush=True)
    errors = []
    try:
        cards = tw_cards(log)
        cards += world_cards(log, errors)
        u = usd_card(log, errors)
        if u:
            cards.append(u)
        snap = latest_snapshot()
        b = breadth(snap) if snap else {}
        tx = next((c for c in cards if c['id'] == 'taiex'), None)
        if tx:
            try:
                taiex_intraday(tx['date'], tx['hist'][-2][1], log)
            except Exception as e:
                errors.append(f'加權分時：{e}')
                log(f'加權分時抓取失敗：{e}')
        write_json('market/cards.json', {'date': snap['date'] if snap else None, 'breadth': b, 'errors': errors, 'cards': cards})
        log(f'產生完成：行情卡 {len(cards)} 張；上市 漲 {b["T"]["up"]}（漲停 {b["T"]["limitUp"]}）跌 {b["T"]["down"]}（跌停 {b["T"]["limitDown"]}）')
        set_status('market', len(errors) < 5, f'行情卡 {len(cards)} 張' + ('｜部分失敗：' + '；'.join(errors) if errors else ''),
                   data_date=snap['date'] if snap else None, files=['market/cards.json', 'market/intraday/taiex.json'])
    except Exception as e:
        log(f'失敗：{e}')
        set_status('market', False, str(e))
        sys.exit(1)


if __name__ == '__main__':
    main()
