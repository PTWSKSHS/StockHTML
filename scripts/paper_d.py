"""GENIE 模擬交易：D 帳戶的「策略 4 新版」帳本（50 萬），paper_trade.py 之後執行。網頁把它跟 0050 一直抱（50 萬）組成 D，用來跟 B（原版）比較。

跟原版（paper_s4.py）的差別（回測見 research_s4plus.py）：
  打分：營收 YoY 35%＋60 日漲幅 17.5%＋120 日漲幅 17.5%＋低波動 30%
  跌出前 30 名才賣（原版 15）；買進時收盤要在 60 日線上
  分 5 批，每批 10 萬、各自最多 10 檔；第 1 批在每月 11 日後第一個交易日換股，其餘依序晚 1～4 個交易日
  第一次執行時第 1 批先建倉，其餘接下來 4 個交易日依序建倉。各批的錢互相獨立，不互相調整。
其他（股票池、成交、成本、除權息還原）跟原版相同。
產出：data/paper/s4b.json（batches＝各批明細；pos／orders／cash＝加總，給網頁顯示）
用法：python scripts/paper_d.py [測試用日期]
"""
import json, math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import paper_trade as P
import paper_adjust as PA
from common import DATA, write_json, datetime_tw  # noqa: E402

CAP, N = 500_000, 5
K, KEEP = 10, 30
FILE = os.path.join(DATA, 'paper', 's4b.json')


def ranks(st, dates, rev):
    """[(代號, 總分, {name, y, m60, m120, sd, ok})]，總分高到低；ok＝站上 60 日線"""
    pool = {}
    for cd, s in st.items():
        if cd == '0050' or 'KY' in s['name'].upper(): continue
        b, adj = s['bars'], s['adj']; ds = [d for d in dates[-61:] if d in b]
        if len(ds) < 55 or dates[-1] not in b: continue
        if sum(b[d][5] * 1000 * b[d][4] for d in dates[-20:] if d in b) / 20 < 3e7: continue
        y = rev[0].get(cd)
        if y is None: continue
        cs = [adj[d] for d in ds]; r = [cs[k] / cs[k - 1] - 1 for k in range(1, len(cs))]; m = sum(r) / len(r)
        old = next((adj[d] for d in reversed(dates[:-120]) if d in adj), None); last60 = [adj[d] for d in dates if d in adj][-60:]
        pool[cd] = {'name': s['name'], 'y': y, 'm60': cs[-1] / cs[0] - 1, 'm120': cs[-1] / old - 1 if old else None, 'sd': math.sqrt(sum((x - m) ** 2 for x in r) / len(r)),
                    'ok': len(last60) == 60 and cs[-1] > sum(last60) / 60}
    n = max(len(pool) - 1, 1); sc = dict.fromkeys(pool, 0.0)
    for f, w in (('y', .35), ('m60', .175), ('m120', .175), ('sd', -.30)):
        v = sorted(pool, key=lambda c: (-9e9 if pool[c][f] is None else pool[c][f]) * (1 if w > 0 else -1))
        for k, cd in enumerate(v): sc[cd] += abs(w) * 100 * (.5 if pool[cd][f] is None else k / n)   # 上市未滿 120 天：該項給中間分
    return [(cd, round(v, 1), pool[cd]) for cd, v in sorted(sc.items(), key=lambda x: -x[1])]


def main():
    st = P.load_klines()
    dates = sorted({d for s in st.values() for d in s['bars']})
    if len(sys.argv) > 1: dates = [d for d in dates if d <= sys.argv[1]]
    dates = dates[-260:]; D, prev_d = dates[-1], dates[-2]
    S = json.load(open(FILE, encoding='utf-8')) if os.path.exists(FILE) else None
    if S and S['last'] >= D:
        print('今天已經跑過', D); return
    if S is None:
        S = {'start': D, 'cap': CAP, 'last': None, 'batches': [{'cash': CAP / N, 'pos': {}, 'orders': [], 'reb': None} for _ in range(N)], 'trades': [], 'equity': [], 'log': []}
    err = PA.apply(st, dates); notes = []
    if err: notes.append('除權息／減資參考價抓取失敗，今天先用舊資料')
    bar = lambda cd, d=D: st.get(cd, {}).get('bars', {}).get(d)
    prev_close = lambda cd: st.get(cd, {}).get('adj', {}).get(prev_d)
    def last_close(cd, p):
        return next((b[4] for b in (bar(cd, d) for d in reversed(dates)) if b), p.get('c', p['px']))
    rev, rev_ym = P.revenue_at(D); top = ranks(st, dates, rev) if rev else []
    rk = {cd: k + 1 for k, (cd, _, _) in enumerate(top)}
    in_month = [d for d in dates if d[:7] == D[:7] and d[8:] >= '11']; since_start = sum(1 for d in dates if d > S['start'])
    for bn, B in enumerate(S['batches'], 1):
        pos = B['pos']
        # 除權息／減資／分割
        if S['last']:
            for cd, p in pos.items():
                f = PA.since(st.get(cd, {}), S['last'], D)
                if abs(f - 1) >= 0.0005: p['sh'] /= f; p['px'] *= f; notes.append(f'第 {bn} 批 {cd} 除權息／減資／分割，股數 ×{1 / f:.4f}（股利視同再投入）')
        # 成交昨天的預定單（先賣後買）
        eq0 = B['cash'] + sum(p['sh'] * (prev_close(c) or last_close(c, p)) for c, p in pos.items()); keep = []
        for o in sorted(B['orders'], key=lambda o: o['side'] != 'sell'):
            cd = o['code']; b = bar(cd)
            if not b or not b[1]:
                if o['side'] == 'sell': keep.append(o)
                else: notes.append(f'第 {bn} 批 {cd} 沒有成交，取消買進')
                continue
            px = b[1]; pc = prev_close(cd) or px
            if o['side'] == 'sell':
                if px <= pc * .905: o['note'] = '開盤跌停賣不掉，明天再試'; keep.append(o); continue
                p = pos.pop(cd, None)
                if not p: continue
                got = p['sh'] * px * (1 - P.SELL - P.TAX); B['cash'] += got
                S['trades'].append({'code': cd, 'name': p['name'], 'in': p['in'], 'out': D, 'pin': p['px'], 'pout': px, 'sh': p['sh'], 'ret': got / (p['sh'] * p['px'] * (1 + P.BUY)) - 1, 'why': f'第 {bn} 批：' + o['why']})
            else:
                if px >= pc * 1.095: notes.append(f'第 {bn} 批 {cd} 開盤漲停買不到，取消'); continue
                if cd in pos or len(pos) >= K: continue
                amt = min(eq0 / K, B['cash']); sh = math.floor(amt / (px * (1 + P.BUY)))
                if sh <= 0 or amt < eq0 / K * .5: notes.append(f'第 {bn} 批 {cd} 錢不夠買，取消'); continue
                B['cash'] -= sh * px * (1 + P.BUY); pos[cd] = {'sh': sh, 'px': px, 'in': D, 'name': o['name']}
                S['trades'].append({'code': cd, 'name': o['name'], 'in': D, 'pin': px, 'sh': sh, 'buy': True, 'why': f'第 {bn} 批：' + o['why']})
        B['orders'] = keep
        for cd, p in pos.items(): p['c'] = last_close(cd, p)
        # 換股：第 b 批在 11 日後第 b 個交易日；某天沒跑到就隔天補；第一次依序建倉
        due = since_start >= bn - 1 if B['reb'] is None else (len(in_month) >= bn and B['reb'][:7] != D[:7])
        if not top or not due: continue
        pend = {o['code'] for o in keep}; sells = [cd for cd in pos if rk.get(cd, 999) > KEEP and cd not in pend]
        for cd in sells: B['orders'].append({'side': 'sell', 'code': cd, 'name': pos[cd]['name'], 'why': f'排名掉到第 {rk.get(cd, "—")} 名（跌出前 {KEEP}）'})
        buys = [x for x in top[:60] if x[0] not in pos and x[2]['ok']][:max(K - len(pos) + len(sells) + len(pend), 0)]
        for cd, v, x in buys:
            m = '—' if x['m120'] is None else f"{x['m120'] * 100:.0f}%"
            B['orders'].append({'side': 'buy', 'code': cd, 'name': x['name'], 'why': f"總分 {v}（第 {rk[cd]} 名）｜營收年增 {x['y'] * 100:.0f}%、60 日漲 {x['m60'] * 100:.0f}%、120 日漲 {m}、日波動 {x['sd'] * 100:.1f}%"})
        notes.append(f'第 {bn} 批{"建倉" if B["reb"] is None else "換股"}：營收用到 {rev_ym}，賣 {len(sells)} 檔、買 {len(buys)} 檔'); B['reb'] = D
    # 加總給網頁
    agg = {}
    for bn, B in enumerate(S['batches'], 1):
        for cd, p in B['pos'].items():
            a = agg.setdefault(cd, {'sh': 0, 'amt': 0, 'in': p['in'], 'name': p['name'], 'c': p['c'], 'b': []}); a['sh'] += p['sh']; a['amt'] += p['sh'] * p['px']; a['in'] = min(a['in'], p['in']); a['b'].append(bn)
    for a in agg.values(): a['px'] = a.pop('amt') / a['sh']
    S['pos'] = agg; S['cash'] = sum(B['cash'] for B in S['batches']); S['orders'] = [{**o, 'b': bn} for bn, B in enumerate(S['batches'], 1) for o in B['orders']]
    S['ranks'] = [[cd, v, x['name'], round(x['y'], 3), round(x['m60'], 3), round(x['sd'], 4), None if x['m120'] is None else round(x['m120'], 3), x['ok']] for cd, v, x in top[:20]]
    val = S['cash'] + sum(a['sh'] * a['c'] for a in agg.values()); S['equity'].append([D, round(val)]); S['revYm'] = rev_ym
    if notes: S['log'] = ([{'date': D, 'notes': notes}] + S['log'])[:60]
    S['last'] = D; S['built'] = datetime_tw().strftime('%Y-%m-%d %H:%M'); write_json('paper/s4b.json', S)
    print(f'{D} 策略4新版 市值 {val:,.0f}｜持股 {len(agg)}｜預定 {len(S["orders"])} 筆'); [print('  ', n) for n in notes]


if __name__ == '__main__':
    P.catch_up(main, FILE)
