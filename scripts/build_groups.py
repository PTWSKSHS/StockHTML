"""強勢族群：用官方「產業價值鏈」細分類，找出連續好幾天都強的族群，並看成分股的月線。

分類來源：產業價值鏈資訊平台 https://ic.tpex.org.tw/（證交所、櫃買中心）。分類很少變動，30 天才重抓一次，
存在 data/snapshot/meta/chain.json；抓不到就沿用上次的。
不含人工智慧、區塊鏈等「題材頁」（公司太雜，而且多半是紅了以後才歸類）。

算法（和 scripts/research_group.py 的回測相同）：
  可交易＝近 20 日平均成交額 3,000 萬以上；族群每天漲跌＝可交易成分股的等權平均；至少 5 檔才算。
  每天把所有族群依漲跌排名，排進前 1/4 記「強 1 天」；近 10 天有 5 天以上＝連強。
  勝平均＝族群每天漲跌減掉全部股票平均，再加總。股價用還原價（除權息、減資、分割）。
產出：data/groups/summary.json
用法：python scripts/build_groups.py [--refresh]（--refresh＝立刻重抓分類）
"""
import datetime as dt, glob, json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import paper_adjust as PA  # noqa: E402
from common import DATA, datetime_tw, fetch_bytes, read_json, set_status, write_json  # noqa: E402

SITE = 'https://ic.tpex.org.tw/'
META = 'snapshot/meta/chain.json'
THEME = {'5100', '5200', '5300', '5400', '5500', '5600', '5700', '5800', '4100'}
LIQ, MIN_N, DAYS = 3e7, 5, 150


# ---------------------------------------------------------------- 分類
def parse(t, file):
    """一個產業鏈頁面 → {族群代號: {page, name, codes, file}}"""
    m = re.search(r'>\s*([^<>]*?)產業鏈簡介', t); page = m.group(1).strip() if m else file
    clean = lambda s: re.sub(r'&nbsp;|\(\d+家\)|<[^>]+>|\s', '', s)
    sub = {k: clean(v) for k, v in re.findall(r'id="sc_link_(\w+)"[^>]*><span>&#9658;</span>(.*?)</div>', t)}
    top = dict(re.findall(r'id="companyList_(\w+)" title="([^"]*)"', t))
    marks = [(x.start(), x.group(2)) for x in re.finditer(r'id="(companyList|sc_company)_(\w+)"', t)] + [(len(t), None)]
    out = {}
    for (a, k), (b, _) in zip(marks, marks[1:]):
        cs = sorted(set(re.findall(r'stk_code=(\d{4})\b', t[a:b])))
        if cs: out[k] = {'page': page, 'name': clean(sub.get(k) or top.get(k) or k), 'codes': cs, 'file': file}
    return out


def load_chain(log, force=False):
    old = read_json(META); today = datetime_tw().date()
    if old and not force and (today - dt.date.fromisoformat(old['date'])).days < 30: return old, None
    try:
        get = lambda u: fetch_bytes(u, host_gap=1).decode('utf-8', 'replace')
        ids = list(dict.fromkeys(re.findall(r'introduce\.php\?ic=(\w+)', get(SITE)))); G = {}
        for k in ids: G.update(parse(get(f'{SITE}introduce.php?ic={k}'), k))
        if len(G) < 300: raise RuntimeError(f'只讀到 {len(G)} 個族群，網頁格式可能改了')
        new = {'date': today.isoformat(), 'groups': G}; write_json(META, new); log(f'分類更新：{len(ids)} 個產業鏈、{len(G)} 個細分類'); return new, None
    except Exception as e:
        if not old: raise
        log(f'分類抓取失敗，沿用 {old["date"]} 的：{e}'); return old, str(e)


# ---------------------------------------------------------------- 計算
def load_prices():
    base = os.path.join(DATA, 'kline'); dates = [b[0] for b in json.load(open(os.path.join(base, '0050.json'), encoding='utf-8'))['bars'] if b[4]][-DAYS:]
    st = {}
    for fp in glob.glob(os.path.join(base, '[1-9][0-9][0-9][0-9].json')):
        j = json.load(open(fp, encoding='utf-8')); b = {x[0]: x for x in j['bars'][-DAYS - 5:] if x[4] and x[0] >= dates[0]}
        if b: st[os.path.basename(fp)[:-5]] = {'name': j.get('name') or '', 'mk': 'O' if j.get('market') == 'TPEx' else 'T', 'bars': b}
    return dates, st


def build(chain, dates, st):
    n = len(dates); last = n - 1
    P = {}
    for c, s in st.items():
        px, prev = [], None
        for d in dates: prev = s['adj'].get(d, prev); px.append(prev)
        P[c] = (px, [s['bars'][d][4] * (s['bars'][d][5] or 0) * 1000 if d in s['bars'] else 0 for d in dates])   # 成交量單位是張
    G, seen = {}, set()
    for k, g in chain.items():
        key = tuple(g['codes'])
        if g['file'] in THEME or g['name'] in ('其他', '其它') or not MIN_N <= len(key) <= 60 or key in seen: continue
        seen.add(key); G[k] = [c for c in key if c in P]
    codes = sorted({c for v in G.values() for c in v})
    liq = {c: [i >= 19 and sum(P[c][1][i - 19:i + 1]) / 20 >= LIQ for i in range(n)] for c in codes}
    ma = lambda c, i, w: sum(P[c][0][i - w + 1:i + 1]) / w if i - w + 1 >= 0 and P[c][0][i - w + 1] is not None else None
    rank = {g: [] for g in G}; ex = {g: [] for g in G}; day = {}; avg = []
    for i in range(last - 69, last + 1):
        r = {c: P[c][0][i] / P[c][0][i - 1] - 1 for c in codes if liq[c][i - 1] and dates[i] in st[c]['bars'] and P[c][0][i - 1]}
        m = sum(r.values()) / max(len(r), 1); avg.append(m); d = {}
        for g, v in G.items():
            x = [r[c] for c in v if c in r]
            if len(x) >= MIN_N: d[g] = sum(x) / len(x)
        o = sorted(d, key=d.get); pos = {g: j / max(len(o) - 1, 1) for j, g in enumerate(o)}
        for g in G: rank[g].append(pos.get(g)); ex[g].append(d[g] - m if g in d else 0.0)
        day = d
    chg = lambda c, w: P[c][0][last] / P[c][0][last - w] - 1 if P[c][0][last - w] else None
    allr = [x for x in (chg(c, 20) for c in codes if liq[c][last]) if x is not None]; mean20 = sum(allr) / len(allr)
    stocks, out = {}, []
    for c in codes:
        if dates[last] not in st[c]['bars']: continue
        px = P[c][0]; b = st[c]['bars'][dates[last]]; m20, m5, m60 = ma(c, last, 20), ma(c, last - 5, 20), ma(c, last, 60); p = lambda x: None if x is None else round(x * 100, 2)
        state = None if not m20 or not m5 else 2 if px[last] > m20 > m5 else 1 if px[last] > m20 else 0      # 2＝月線上揚且站上、1＝只站上、0＝在月線下
        stocks[c] = [st[c]['name'], st[c]['mk'], b[4], p(px[last] / px[last - 1] - 1) if px[last - 1] else None, p(chg(c, 20)), p(chg(c, 60)), state, p(px[last] / m20 - 1) if m20 else None,
                     None if not m60 else int(px[last] > m60), round(sum(P[c][1][-20:]) / 20 / 1e8, 2), int(liq[c][last])]
    for g, v in G.items():
        L = [c for c in v if c in stocks and stocks[c][10]]
        if len(L) < MIN_N or rank[g][-1] is None: continue
        strip = [None if x is None else round(x * 100) for x in rank[g][-10:]]; hot = sum(1 for x in rank[g][-10:] if x is not None and x >= .75)
        x20 = [chg(c, 20) - mean20 for c in L if chg(c, 20) is not None]; r20 = sum(ex[g][-20:]); beat = sum(x > 0 for x in x20) / max(len(x20), 1); up = sum(stocks[c][6] == 2 for c in L) / len(L)
        kind = None if hot < 5 else 'back' if r20 <= 0 else 'few' if beat < .5 else 'all' if up >= .6 else 'part'
        out.append({'id': g, 'page': chain[g]['page'], 'name': chain[g]['name'], 'n': len(L), 'hot': hot, 'strip': strip, 'd1': round(day[g] * 100, 2), 'r5': round(sum(ex[g][-5:]) * 100, 1), 'r20': round(r20 * 100, 1),
                    'r60': round(sum(ex[g][-60:]) * 100, 1), 'up': round(up * 100), 'beat': round(beat * 100), 'kind': kind, 'm': sorted((c for c in v if c in stocks), key=lambda c: (-stocks[c][10], -(stocks[c][4] if stocks[c][4] is not None else -999)))})
    out.sort(key=lambda x: (-(x['hot'] >= 5), -x['r20']))
    # 成分股幾乎一樣的族群（可交易成分股重疊 60% 以上）合併顯示，只留排在前面的
    keep = []; act = lambda x: {c for c in x['m'] if stocks[c][10]}
    for x in out:
        a = act(x)
        for y in keep:
            b = act(y)
            if len(a & b) / len(a | b) >= .6: y.setdefault('like', []).append(x['page'] + '／' + x['name']); break
        else: keep.append(x)
    used = {c for x in keep for c in x['m']}
    return {'date': dates[last], 'days': dates[-10:], 'avg': round(avg[-1] * 100, 2), 'avg20': round(mean20 * 100, 1), 'groups': keep, 'stocks': {c: s for c, s in stocks.items() if c in used}}


def main():
    log = lambda m: print(m, flush=True)
    try:
        t0 = time.time(); chain, w1 = load_chain(log, '--refresh' in sys.argv); dates, st = load_prices(); w2 = PA.apply(st, dates)
        R = build(chain['groups'], dates, st); R['chain'] = chain['date']; R['warn'] = '除權息參考價沒抓齊，遇到除權息的股票可能失真' if w2 else None
        write_json('groups/summary.json', R); k = sum(1 for g in R['groups'] if g['hot'] >= 5)
        log(f'產生完成：{R["date"]}｜{len(R["groups"])} 個族群、連強 {k} 個（{time.time() - t0:.0f} 秒）')
        set_status('groups', True, f'{len(R["groups"])} 個族群，連強 {k} 個' + ('（分類沿用舊資料）' if w1 else '') + ('（除權息參考價不完整）' if w2 else ''), data_date=R['date'], files=['groups/summary.json'])
    except Exception as e:
        log(f'失敗：{e}'); set_status('groups', False, str(e)); sys.exit(1)


if __name__ == '__main__':
    main()
