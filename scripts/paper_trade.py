"""GENIE 模擬交易（往前走、不偷看）：每天盤後跑一次，update_all.py 會自動執行。

策略（10 年回測挑出的「建議組合」，本金 100 萬，各一半）：
  個股 50 萬：最多 10 檔、每檔約 1/10
    進場（環境分 ≥ 4 才買）：收盤 > 60 日線 > 120 日線、60 日線上彎、收盤創 20 日新高、
          近 3 個月營收年增（最新月 ≥ 20%、3 個月平均 ≥ 15%）、60 日平均成交額 ≥ 5000 萬；依 60 日漲幅排序
    出場：從買進價跌 10%（停損）或從持有期間最高收盤回落 20%（移動停利）
  0050 50 萬：加權指數 > 60 日線 且 費半 > 50 日線 才持有，否則空手

流程：第 N 天收盤後算訊號 → 寫成「明天開盤的預定單」→ 第 N+1 天收盤後用當天開盤價成交。
  開盤就漲停（≥ 前收 ×1.095）買不到；開盤就跌停（≤ 前收 ×0.905）賣不掉，隔天再試。
  成本：買 0.1425%；賣 0.1425% ＋ 證交稅 0.3%（0050 0.1%）。用零股計算（整數股）。
  除權息：當天抓證交所／櫃買的參考價，持股股數 ×(前收/參考價)，成本、最高價同比例調整（等同股利再投入）。

產出：data/paper/state.json（狀態＋全部紀錄，網站「模擬交易」頁讀這份）
用法：python scripts/paper_trade.py            （同一天重跑會略過）
"""
import glob, json, math, os, re, sys

sys.path.insert(0, os.path.dirname(__file__))
from common import DATA, fetch_json, write_json, datetime_tw  # noqa: E402

CAP = 1_000_000
K = 10
BUY, SELL, TAX, TAX_ETF = 0.001425, 0.001425, 0.003, 0.001
MIN_AMT = 5e7
STOP, TRAIL = 0.10, 0.20
STATE = os.path.join(DATA, 'paper', 'state.json')


def sma(a, n, i):
    if i < n - 1: return None
    w = a[i - n + 1:i + 1]
    return None if any(x is None for x in w) else sum(w) / n


# ---------------------------------------------------------------- 資料
def load_klines():
    st = {}
    for fp in glob.glob(os.path.join(DATA, 'kline', '*.json')):
        code = os.path.basename(fp)[:-5]
        if not (re.match(r'^[1-9]\d{3}$', code) or code == '0050'): continue
        j = json.load(open(fp, encoding='utf-8'))
        st[code] = {'name': j.get('name') or '', 'bars': {b[0]: b for b in j['bars'] if b[4]}}
    return st


def series(st, code, dates):
    b = st[code]['bars']
    return [b[d][4] if d in b else None for d in dates]


def macro(dates):
    tw = json.load(open(os.path.join(DATA, 'market', 'taiex.json'), encoding='utf-8'))['rows']
    twc = {r[0]: r[1] for r in tw}
    cards = {c['id']: c for c in json.load(open(os.path.join(DATA, 'market', 'cards.json'), encoding='utf-8'))['cards']}
    def us(cid):
        h = cards[cid].get('hist') or []
        return [r[0] for r in h], [r[1] for r in h]
    return twc, us('sox'), us('vix')


def us_last(hd, hc, day, n):
    """美股：取 day 之前（不含當天）最後一筆，及 n 日平均"""
    k = max((i for i, d in enumerate(hd) if d < day), default=-1)
    if k < n - 1: return None, None
    return hc[k], sum(hc[k - n + 1:k + 1]) / n


def revenue_at(day):
    """day 當下已公布的最近 3 個月營收年增率（每月 11 日起可用上個月的）"""
    av = []
    for fp in glob.glob(os.path.join(DATA, 'fund', 'revenue', '*.json')):
        ym = os.path.basename(fp)[:7]; y, m = map(int, ym.split('-'))
        y2, m2 = (y + 1, 1) if m == 12 else (y, m + 1)
        if f'{y2}-{m2:02d}-11' <= day: av.append((ym, fp))
    av.sort()
    out = []
    for ym, fp in av[-3:][::-1]:
        j = json.load(open(fp, encoding='utf-8'))
        out.append({cd: r[0] / r[2] - 1 for cd, r in j['d'].items() if r and r[0] is not None and r[2]})
    return out if len(out) == 3 else None, (av[-1][0] if av else None)


def exright(day):
    """當天除權息：{代號: 參考價/前收}；抓不到回傳 None"""
    y, m, d = day.split('-'); out = {}
    try:
        j = fetch_json(f'https://www.twse.com.tw/rwd/zh/exRight/TWT49U?startDate={y}{m}{d}&endDate={y}{m}{d}&response=json')
        for r in j.get('data') or []:
            p, ref = num(r[3]), num(r[4])
            if p and ref: out[r[1]] = ref / p
        j = fetch_json(f'https://www.tpex.org.tw/www/zh-tw/bulletin/exDailyQ?startDate={y}/{m}/{d}&endDate={y}/{m}/{d}&response=json')
        for t in j.get('tables') or []:
            for r in t.get('data') or []:
                p, ref = num(r[3]), num(r[4])
                if p and ref: out[r[1]] = ref / p
        return out
    except Exception as e:
        print('除權息抓取失敗：', e)
        return None


def num(x):
    try: return float(str(x).replace(',', ''))
    except Exception: return None


# ---------------------------------------------------------------- 主程式
def main():
    st = load_klines()
    dates = sorted({d for s in st.values() for d in s['bars']})
    if len(sys.argv) > 1: dates = [d for d in dates if d <= sys.argv[1]]   # 測試用：指定「當天」
    dates = dates[-260:]
    D = dates[-1]; iD = len(dates) - 1
    S = json.load(open(STATE, encoding='utf-8')) if os.path.exists(STATE) else None
    if S and S['last'] >= D:
        print('今天已經跑過', D); return
    twc, (sxd, sxc), (vxd, vxc) = macro(dates)
    if S is None:
        p0 = st['0050']['bars'][D][4]
        S = {'start': D, 'cap': CAP, 'last': None,
             'stock': {'cash': CAP / 2, 'pos': {}},
             'etf': {'cash': CAP / 2, 'sh': 0, 'cost': 0, 'since': None},
             'bench': {'sh': CAP * (1 - BUY) / p0, 'px': p0},
             'orders': [], 'trades': [], 'equity': [], 'log': []}
    bar = lambda cd, d=D: st.get(cd, {}).get('bars', {}).get(d)
    prev_d = dates[-2]
    notes = []

    # 1) 除權息調整（今天是除權息日的持股；基準「0050 一直抱」也一樣）
    if S['last']:
        ex = exright(D)
        if ex is None: notes.append('除權息資料抓取失敗，今天沒有調整')
        ex = ex or {}
        for cd in list(S['stock']['pos']) + ['0050']:
            f = ex.get(cd)
            if not f or abs(f - 1) < 0.0005: continue
            if cd == '0050':
                S['bench']['sh'] /= f
                if S['etf']['sh']: S['etf']['sh'] /= f; S['etf']['cost'] *= f
                notes.append(f'0050 除息，持股股數 ×{1 / f:.4f}（股利視同再投入）')
            else:
                p = S['stock']['pos'][cd]; p['sh'] /= f; p['px'] *= f; p['hi'] *= f
                notes.append(f'{cd} 除權息，股數 ×{1 / f:.4f}（股利視同再投入）')

    # 2) 成交昨天的預定單（用今天開盤價）
    keep = []
    for o in S['orders']:
        b, pb = bar(o['code']), bar(o['code'], prev_d)
        if not b or not b[1]:
            keep.append(o); continue
        px, pc = b[1], (pb[4] if pb else b[1])
        if o['side'] == 'sell':
            if px <= pc * 0.905:
                o['note'] = '開盤跌停賣不掉，明天再試'; keep.append(o); continue
            if o['code'] == '0050':
                E = S['etf']; got = E['sh'] * px * (1 - SELL - TAX_ETF)
                S['trades'].append({'sleeve': 'etf', 'code': '0050', 'name': '元大台灣50', 'in': E['since'], 'out': D, 'pin': E['cost'], 'pout': px,
                                    'sh': E['sh'], 'ret': got / (E['sh'] * E['cost'] * (1 + BUY)) - 1, 'why': o['why']})
                E['cash'] += got; E['sh'] = 0; E['since'] = None
            else:
                p = S['stock']['pos'].pop(o['code'], None)
                if not p: continue
                got = p['sh'] * px * (1 - SELL - TAX)
                S['stock']['cash'] += got
                S['trades'].append({'sleeve': 'stock', 'code': o['code'], 'name': p['name'], 'in': p['in'], 'out': D, 'pin': p['px'], 'pout': px,
                                    'sh': p['sh'], 'ret': got / (p['sh'] * p['px'] * (1 + BUY)) - 1, 'why': o['why'], 'whyIn': p['why']})
        else:
            if px >= pc * 1.095:
                notes.append(f"{o['code']} 開盤漲停買不到，取消"); continue
            if o['code'] == '0050':
                E = S['etf']; sh = math.floor(E['cash'] / (px * (1 + BUY)))
                if sh <= 0: continue
                E['cash'] -= sh * px * (1 + BUY); E['sh'] = sh; E['cost'] = px; E['since'] = D
                S['trades'].append({'sleeve': 'etf', 'code': '0050', 'name': '元大台灣50', 'in': D, 'pin': px, 'sh': sh, 'buy': True, 'why': o['why']})
            else:
                P = S['stock']; pos = P['pos']
                if o['code'] in pos or len(pos) >= K: continue
                eq = P['cash'] + sum(q['sh'] * (bar(c, prev_d) or bar(c) or [0, 0, 0, 0, q['px']])[4] for c, q in pos.items())
                amt = min(eq / K, P['cash'])
                if amt < eq / K * 0.5: continue
                sh = math.floor(amt / (px * (1 + BUY)))
                if sh <= 0: continue
                P['cash'] -= sh * px * (1 + BUY)
                pos[o['code']] = {'sh': sh, 'px': px, 'hi': px, 'in': D, 'name': o['name'], 'why': o['why']}
                S['trades'].append({'sleeve': 'stock', 'code': o['code'], 'name': o['name'], 'in': D, 'pin': px, 'sh': sh, 'buy': True, 'why': o['why']})
    S['orders'] = keep

    # 3) 今天收盤市值
    P, E = S['stock'], S['etf']
    def last_close(cd):
        for d in reversed(dates):
            b = bar(cd, d)
            if b: return b[4]
        return None
    for cd, p in P['pos'].items():
        c = last_close(cd); p['c'] = c; p['hi'] = max(p['hi'], c)
    sv = P['cash'] + sum(p['sh'] * p['c'] for p in P['pos'].values())
    E['c'] = last_close('0050')
    ev = E['cash'] + E['sh'] * (E['c'] or 0)
    bv = S['bench']['sh'] * (last_close('0050') or 0)

    # 4) 環境分數（近 5 天平均，四捨五入）
    closes = {cd: series(st, cd, dates) for cd in st}
    amts = {cd: [(st[cd]['bars'][d][5] * 1000 * st[cd]['bars'][d][4]) if d in st[cd]['bars'] else 0 for d in dates] for cd in st}
    def a60(cd, i):
        w = amts[cd][i - 59:i + 1]; return sum(w) / 60 if i >= 59 else 0
    twl = [twc.get(d) for d in dates]
    def score(i):
        d = dates[i]; t = twl[i]; m60, m120 = sma(twl, 60, i), sma(twl, 120, i)
        sx, sxm = us_last(sxd, sxc, d, 50); vx, _ = us_last(vxd, vxc, d, 1)
        liq = [cd for cd in st if cd != '0050' and a60(cd, i) >= MIN_AMT and closes[cd][i]]
        up = sum(1 for cd in liq if (sma(closes[cd], 60, i) or 1e18) < closes[cd][i])
        parts = {'加權>60日線': bool(t and m60 and t > m60), '加權>120日線': bool(t and m120 and t > m120),
                 '費半>50日線': bool(sx and sx > sxm), 'VIX<25': bool(vx and vx < 25), '過半股票>60日線': bool(liq and up / len(liq) > 0.5)}
        return sum(parts.values()), parts, (up / len(liq) if liq else 0), vx
    sc = [score(i) for i in range(iD - 4, iD + 1)]
    sm = round(sum(x[0] for x in sc) / 5)
    today_sc, parts, breadth, vix = sc[-1]
    state_name = '多頭' if sm >= 4 else ('盤整' if sm >= 2 else '空頭')

    # 5) 出場訊號
    orders = list(S['orders'])
    pend = {o['code'] for o in orders}
    for cd, p in P['pos'].items():
        if cd in pend: continue
        c = p['c']
        if c < p['px'] * (1 - STOP):
            orders.append({'side': 'sell', 'code': cd, 'name': p['name'], 'why': f"停損：收盤 {c:g} 比買進價 {p['px']:.2f} 跌超過 10%"})
        elif c < p['hi'] * (1 - TRAIL):
            orders.append({'side': 'sell', 'code': cd, 'name': p['name'], 'why': f"移動停利：收盤 {c:g} 比持有期間最高 {p['hi']:.2f} 回落超過 20%"})
    # 0050 擇時
    t, m60 = twl[iD], sma(twl, 60, iD); sx, sxm = us_last(sxd, sxc, D, 50)
    want = bool(t and m60 and t > m60 and sx and sx > sxm)
    etf_why = f"加權 {t:,.0f} {'>' if t > m60 else '<'} 60日線 {m60:,.0f}；費半 {sx:,.0f} {'>' if sx > sxm else '<'} 50日線 {sxm:,.0f}"
    if '0050' not in pend:
        if want and not E['sh']: orders.append({'side': 'buy', 'code': '0050', 'name': '元大台灣50', 'why': '擇時轉為持有：' + etf_why})
        elif not want and E['sh']: orders.append({'side': 'sell', 'code': '0050', 'name': '元大台灣50', 'why': '擇時轉為空手：' + etf_why})

    # 6) 進場訊號
    rev, rev_ym = revenue_at(D)
    cands = []
    if rev:
        for cd in st:
            if cd == '0050' or cd in P['pos']: continue
            cl = closes[cd]; c = cl[iD]
            if not c or a60(cd, iD) < MIN_AMT: continue
            m60, m120, m60p = sma(cl, 60, iD), sma(cl, 120, iD), sma(cl, 60, iD - 5)
            if not (m60 and m120 and m60p and c > m60 > m120 and m60 > m60p): continue
            prev = [x for x in cl[iD - 20:iD] if x]
            if not prev or c <= max(prev): continue
            y = [m.get(cd) for m in rev]
            if None in y or y[0] < 0.2 or sum(y) / 3 < 0.15: continue
            r60 = c / cl[iD - 60] - 1 if cl[iD - 60] else 0
            cands.append({'code': cd, 'name': st[cd]['name'], 'c': c, 'r60': r60, 'yoy': y, 'amt': a60(cd, iD)})
    cands.sort(key=lambda x: -x['r60'])
    sells = sum(1 for o in orders if o['side'] == 'sell' and o['code'] != '0050')
    free = K - len(P['pos']) + sells - sum(1 for o in orders if o['side'] == 'buy' and o['code'] != '0050')
    if sm >= 4:
        for x in cands[:max(free, 0)]:
            orders.append({'side': 'buy', 'code': x['code'], 'name': x['name'],
                           'why': f"突破 20 日新高、站上 60/120 日線；60 日漲 {x['r60'] * 100:.0f}%；營收年增 " + '／'.join(f'{v * 100:.0f}%' for v in x['yoy'])})
    elif cands:
        notes.append(f'有 {len(cands)} 檔符合買進條件，但環境分 {sm} < 4，今天不買')

    S['orders'] = orders
    S['equity'].append([D, round(sv + ev), round(sv), round(ev), round(bv)])
    S['env'] = {'date': D, 'score': sm, 'today': today_sc, 'state': state_name, 'parts': parts, 'breadth': round(breadth, 3), 'vix': vix,
                'etf': etf_why, 'etfWant': want, 'revYm': rev_ym}
    S['cands'] = cands[:15]
    S['log'] = ([{'date': D, 'notes': notes}] + S['log'])[:60] if notes else S['log']
    S['last'] = D; S['built'] = datetime_tw().strftime('%Y-%m-%d %H:%M')
    write_json('paper/state.json', S)
    print(f'{D} 環境分 {sm}（{state_name}）｜總資產 {sv + ev:,.0f}（個股 {sv:,.0f}、0050 {ev:,.0f}）｜0050 一直抱 {bv:,.0f}｜持股 {len(P["pos"])} 檔｜明天預定 {len(orders)} 筆｜候選 {len(cands)}')
    for o in orders: print(' ', o['side'], o['code'], o['name'], o['why'])
    for n in notes: print(' 註：', n)


if __name__ == '__main__':
    main()
