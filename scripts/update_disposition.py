"""注意股／處置股：每天累積「公布注意」名單，計算近期被列注意的次數，估算「處置聽牌」；並整理現行處置股。

用法：
  python scripts/update_disposition.py              # 平常：補最近 12 個日曆天
  python scripts/update_disposition.py --days 70    # 第一次：回補（算 30 個營業日內次數需要）

資料來源（已實測可用，2026-12 測試）：
  上市注意  https://www.twse.com.tw/rwd/zh/announcement/notice?response=json&querytype=1&startDate=YYYYMMDD&endDate=YYYYMMDD
  上市處置  https://www.twse.com.tw/rwd/zh/announcement/punish?response=json&startDate=…&endDate=…
  上櫃注意  https://www.tpex.org.tw/www/zh-tw/bulletin/attention   （POST startDate=YYYY/MM/DD&endDate=…&response=json）
  上櫃處置  https://www.tpex.org.tw/www/zh-tw/bulletin/disposal    （同上）

產出：
  data/snapshot/disposition/notice.json   每天的注意名單 {日期: {T: [[代號,名稱,原因,收盤]], O: [...]}}
  data/disposition/summary.json           網頁用

「處置聽牌」是估算，不是官方資料。簡化的規則（證交所／櫃買中心處置標準的常見條件）：
  連續 3 個營業日被列注意、10 個營業日內 6 次、30 個營業日內 12 次 → 會被處置
  所以：連續 2 天、10 日內 5 次、30 日內 11 次 → 「再一次就可能處置」
  只計算原因含第一款～第八款的注意（第九款以後如當沖、週轉率另有規定）。
  實測（2026-12）：仍有少數股票連 3 天被列注意卻沒有處置（例如剛處置完的股票），所以只當參考，以官方公告為準。
"""
import argparse, datetime as dt, os, re, sys

sys.path.insert(0, os.path.dirname(__file__))
from common import DATA, read_json, write_json, set_status, datetime_tw, num, fetch_json  # noqa: E402

KEEP_DAYS = 60       # 注意名單保留幾個營業日


def roc_to_iso(s):
    """'115.12.03'、'115/12/03'、'1151203' → '2026-12-03'"""
    s = s.strip()
    m = re.match(r'^(\d{2,3})[./](\d{1,2})[./](\d{1,2})$', s) or re.match(r'^(\d{3})(\d{2})(\d{2})$', s)
    if not m:
        return None
    return f'{int(m.group(1)) + 1911:04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}'


def clean(s):
    s = re.sub(r'<br\s*/?>', '；', str(s or ''))
    s = re.sub(r'<[^>]+>', '', s)
    return re.sub(r'\s+', ' ', s).strip(' ；')


def strip_link(name):
    return re.sub(r'\(\.\./.*?\)$', '', name).strip()


def fetch_notice(start, end, store):
    j = fetch_json(f'https://www.twse.com.tw/rwd/zh/announcement/notice?response=json&querytype=1&startDate={start:%Y%m%d}&endDate={end:%Y%m%d}')
    if j.get('stat') == 'OK':
        F = j['fields']
        ic, iname, ireason, idate, iclose = (F.index(k) for k in ('證券代號', '證券名稱', '注意交易資訊', '日期', '收盤價'))
        for r in j.get('data', []):
            d = roc_to_iso(r[idate])
            if d:
                store.setdefault(d, {}).setdefault('T', {})[r[ic].strip()] = [r[ic].strip(), r[iname].strip(), clean(r[ireason]), num(r[iclose])]
    j = fetch_json('https://www.tpex.org.tw/www/zh-tw/bulletin/attention', post={'startDate': f'{start:%Y/%m/%d}', 'endDate': f'{end:%Y/%m/%d}', 'response': 'json'})
    for t in j.get('tables', []):
        F = t['fields']
        ic, iname, ireason, idate, iclose = (F.index(k) for k in ('證券代號', '證券名稱', '注意交易資訊', '公告日期', '收盤價'))
        for r in t.get('data', []):
            d = roc_to_iso(r[idate])
            if d:
                store.setdefault(d, {}).setdefault('O', {})[r[ic].strip()] = [r[ic].strip(), strip_link(r[iname]), clean(r[ireason]), num(r[iclose])]


def minutes(text):
    """從處置內容找出撮合間隔（分鐘）：'約每二十分鐘'、'約每5分鐘'"""
    m = re.search(r'約每([0-9一二三四五六七八九十]+)分鐘', text or '')
    if not m:
        return None
    s = m.group(1)
    if s.isdigit():
        return int(s)
    d = {'一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9}
    if s == '十':
        return 10
    if '十' in s:
        a, b = s.split('十')
        return (d.get(a, 1)) * 10 + d.get(b, 0)
    return d.get(s)


def fetch_punish(start, end):
    out = []
    j = fetch_json(f'https://www.twse.com.tw/rwd/zh/announcement/punish?response=json&startDate={start:%Y%m%d}&endDate={end:%Y%m%d}')
    if j.get('stat') == 'OK':
        F = j['fields']
        g = lambda r, k: r[F.index(k)]
        for r in j.get('data', []):
            p = re.split(r'[～~]', g(r, '處置起迄時間'))
            out.append({'mk': 'T', 'code': g(r, '證券代號').strip(), 'name': g(r, '證券名稱').strip(), 'pub': roc_to_iso(g(r, '公布日期')),
                        'start': roc_to_iso(p[0]), 'end': roc_to_iso(p[-1]), 'reason': g(r, '處置條件'), 'measure': g(r, '處置措施'),
                        'min': minutes(g(r, '處置內容'))})
    j = fetch_json('https://www.tpex.org.tw/www/zh-tw/bulletin/disposal', post={'startDate': f'{start:%Y/%m/%d}', 'endDate': f'{end:%Y/%m/%d}', 'response': 'json'})
    for t in j.get('tables', []):
        F = t['fields']
        g = lambda r, k: r[F.index(k)]
        for r in t.get('data', []):
            p = re.split(r'[～~]', g(r, '處置起訖時間'))
            out.append({'mk': 'O', 'code': g(r, '證券代號').strip(), 'name': strip_link(g(r, '證券名稱')), 'pub': roc_to_iso(g(r, '公布日期')),
                        'start': roc_to_iso(p[0]), 'end': roc_to_iso(p[-1]), 'reason': g(r, '處置原因'), 'measure': g(r, '處置措施'),
                        'min': minutes(g(r, '處置內容'))})
    return out


CN = {'一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9}


def clauses(reason):
    """注意原因裡的款次：'…﹝第一款﹞…（第十三款)' → {1, 13}"""
    out = set()
    for s in re.findall(r'第([一二三四五六七八九十]+)款', reason or ''):
        if s == '十':
            out.add(10)
        elif '十' in s:
            a, b = s.split('十')
            out.add(CN.get(a, 1) * 10 + CN.get(b, 0))
        else:
            out.add(CN[s])
    return out


def counts(reason):
    """是否算進「連續／10 日／30 日」次數：處置標準看的是第一款至第八款"""
    c = clauses(reason)
    return any(1 <= x <= 8 for x in c)


def is_stock(code):
    """一般股票與 ETF（4 碼、00 開頭 5～6 碼）；權證（6 碼）、可轉債（5 碼）、其他排除"""
    return bool(re.match(r'^(\d{4}|00\d{3}[A-Z]?|00\d{4})$', code))


def build(store, punish, log):
    tdays = sorted(f[:-5] for f in os.listdir(os.path.join(DATA, 'snapshot/daily')) if f.endswith('.json'))
    last = max(store) if store else None
    # 注意名單的日期之後才收盤的交易日（今天注意已公布、行情也已更新）都算進來
    days = [d for d in tdays if d <= last][-30:]
    if last not in days:
        days.append(last)

    stats = {}   # (mk, code) → 統計
    for i, d in enumerate(reversed(days)):        # i=0 是最新一天
        for mk, rows in store.get(d, {}).items():
            for code, r in rows.items():
                s = stats.setdefault((mk, code), {'mk': mk, 'code': code, 'name': r[1], 'hits': [], 'all': 0, 'reason': r[2], 'close': r[3], 'last': d, 'hist': []})
                s['all'] += 1
                ok = counts(r[2])
                if ok:
                    s['hits'].append(i)
                s['hist'].append([d, 1 if ok else 0, r[2], r[3]])     # 歷史：日期、是否計入、原因、收盤
    active, lastEnd = {}, {}
    for p in punish:
        k = (p['mk'], p['code'])
        if p['end'] and p['end'] < last and p['end'] > lastEnd.get(k, ''):
            lastEnd[k] = p['end']
    for p in punish:
        if p['end'] and p['end'] >= last:
            k = (p['mk'], p['code'])
            if k not in active or p['start'] > active[k]['start']:
                active[k] = p
    near = []
    for k, s in stats.items():
        h = s['hits']
        streak = 0
        while streak in h:
            streak += 1
        c10 = sum(1 for i in h if i < 10)
        c30 = len(h)
        flags = []
        if streak == 2: flags.append('連 2 天，再 1 天可能處置')
        if c10 == 5: flags.append('10 日 5 次，再 1 次可能處置')
        if c30 == 11: flags.append('30 日 11 次，再 1 次可能處置')
        risk = (3 if flags else 0) + streak + c10 / 10
        s.update(streak=streak, c10=c10, c30=c30, flags=flags, risk=round(risk, 2), inDisp=k in active, prevEnd=lastEnd.get(k))
        del s['hits']
        if c10 >= 2 and not s['inDisp'] and streak > 0 or flags and not s['inDisp']:
            near.append(s)
    near.sort(key=lambda s: (-s['risk'], -s['c10'], s['code']))
    latest = sorted((s for s in stats.values() if s['last'] == last), key=lambda s: (-s['c10'], s['code']))
    cur = sorted(active.values(), key=lambda p: (p['mk'], p['start'], p['code']))
    out = {
        'date': last,
        'days': days,
        'note': '處置聽牌是依公開的注意名單估算（只算第一～八款；連 3 天、10 日 6 次、30 日 12 次會處置），實際條件較複雜，以證交所／櫃買中心公告為準。',
        'near': near, 'latest': latest, 'current': cur,
    }
    for lst in (near, latest, cur):
        for s in lst:
            s['stock'] = is_stock(s['code'])
    write_json('disposition/summary.json', out)
    log(f'產生完成：{last}｜聽牌 {len(near)}、最新注意 {len(latest)}、現行處置 {len(cur)}')
    return last


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--days', type=int, default=12, help='往回抓幾個日曆天（預設 12）')
    a = ap.parse_args()
    log = lambda m: print(m, flush=True)
    try:
        store = read_json('snapshot/disposition/notice.json', {}) or {}
        # store 讀進來是 {日期: {T: [列...]}}，轉成以代號為鍵方便覆蓋
        store = {d: {mk: {r[0]: r for r in rows} for mk, rows in v.items()} for d, v in store.items()}
        end = datetime_tw().date()
        s = end - dt.timedelta(days=a.days)
        while s <= end:
            e = min(s + dt.timedelta(days=30), end)
            fetch_notice(s, e, store)
            log(f'注意名單 {s} ～ {e} 已抓取')
            s = e + dt.timedelta(days=1)
        if not store:
            raise RuntimeError('沒有抓到任何注意名單')
        keep = sorted(store)[-KEEP_DAYS:]
        store = {d: store[d] for d in keep}
        write_json('snapshot/disposition/notice.json', {d: {mk: sorted(rows.values()) for mk, rows in v.items()} for d, v in store.items()})
        punish = fetch_punish(end - dt.timedelta(days=40), end)
        log(f'處置公告 {len(punish)} 筆')
        last = build(store, punish, log)
        set_status('disposition', True, f'注意名單累積 {len(store)} 天', data_date=last, files=['disposition/summary.json'])
    except Exception as e:
        log(f'失敗：{e}')
        set_status('disposition', False, str(e))
        sys.exit(1)


if __name__ == '__main__':
    main()
