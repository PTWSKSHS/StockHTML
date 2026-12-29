"""GENIE 模擬交易：策略 4「月頻多因子」帳本（50 萬），paper_trade.py 之後執行。
網頁把它跟其他部位組合成：B＝策略4＋0050 一直抱、C＝策略4＋A 的個股部位（規則相同、同樣 50 萬）。

規則（10 年回測簡化版，不加大盤控管）：
  每月 11 日後第一個交易日換股（第一次執行時直接建倉）
  股票池：20 日平均成交額 ≥ 3000 萬、有最新月營收、排除 KY 股
  打分（百分位）：營收 YoY 35%＋60 日漲幅 35%＋低波動（60 日日報酬標準差越小越高）30%
  持有前 10 名、每檔約 1/10；跌出前 15 名才賣，空位補新的
  收盤算、隔天開盤成交；開盤漲停買不到、跌停賣不掉；含手續費、證交稅；零股計算；除權息股數調整
產出：data/paper/s4.json
用法：python scripts/paper_s4.py [測試用日期]
"""
import json, math, os, re, sys
sys.path.insert(0, os.path.dirname(__file__))
import paper_trade as P
import paper_adjust as PA
from common import DATA, write_json, datetime_tw  # noqa: E402

CAP = 500_000
K, KEEP = 10, 15
FILE = os.path.join(DATA, 'paper', 's4.json')


def ranks(st, dates, iD, rev):
    pool = []
    for cd, s in st.items():
        if cd == '0050' or 'KY' in s['name'].upper(): continue
        b = s['bars']; ds = [d for d in dates[-61:] if d in b]
        if len(ds) < 55 or dates[iD] not in b: continue
        a20 = [b[d][5] * 1000 * b[d][4] for d in dates[-20:] if d in b]
        if sum(a20) / 20 < 3e7: continue
        y = rev[0].get(cd)
        if y is None: continue
        cs = [s['adj'][d] for d in ds]   # 還原價
        rets = [cs[k] / cs[k - 1] - 1 for k in range(1, len(cs))]
        m = sum(rets) / len(rets); sd = math.sqrt(sum((r - m) ** 2 for r in rets) / len(rets))
        pool.append([cd, y, cs[-1] / cs[0] - 1, -sd, s['name'], cs[-1], sd])
    n = len(pool); sc = {p[0]: 0.0 for p in pool}
    for col, w in ((1, .35), (2, .35), (3, .30)):
        for r, p in enumerate(sorted(pool, key=lambda p: p[col])): sc[p[0]] += w * r / max(n - 1, 1) * 100
    info = {p[0]: p for p in pool}
    return [(cd, round(v, 1), info[cd]) for cd, v in sorted(sc.items(), key=lambda x: -x[1])]


def main():
    st = P.load_klines()
    dates = sorted({d for s in st.values() for d in s['bars']})
    if len(sys.argv) > 1: dates = [d for d in dates if d <= sys.argv[1]]
    dates = dates[-260:]; D = dates[-1]; iD = len(dates) - 1; prev_d = dates[-2]
    S = json.load(open(FILE, encoding='utf-8')) if os.path.exists(FILE) else None
    if S and S['last'] >= D:
        print('今天已經跑過', D); return
    if S is None:
        S = {'start': D, 'cap': CAP, 'last': None, 'cash': CAP, 'pos': {}, 'orders': [], 'trades': [], 'equity': [], 'log': [], 'rebalanced': None}
    err = PA.apply(st, dates)
    bar = lambda cd, d=D: st.get(cd, {}).get('bars', {}).get(d)
    notes = []
    # 除權息／減資／分割：持股跟著調整
    if err: notes.append('除權息／減資參考價抓取失敗，今天先用舊資料')
    if S['last']:
        for cd, p in S['pos'].items():
            f = PA.since(st.get(cd, {}), S['last'], D)
            if abs(f - 1) >= 0.0005:
                p['sh'] /= f; p['px'] *= f; notes.append(f'{cd} 除權息／減資／分割，股數 ×{1 / f:.4f}（股利視同再投入）')
    prev_close = lambda cd: st.get(cd, {}).get('adj', {}).get(prev_d)   # 換算成今天參考價基準的前收
    # 成交（先賣後買）
    keep = []
    for o in sorted(S['orders'], key=lambda o: o['side'] != 'sell'):
        b = bar(o['code'])
        if not b or not b[1]: keep.append(o); continue
        px = b[1]; pc = prev_close(o['code']) or px
        if o['side'] == 'sell':
            if px <= pc * 0.905: o['note'] = '開盤跌停賣不掉，明天再試'; keep.append(o); continue
            p = S['pos'].pop(o['code'], None)
            if not p: continue
            got = p['sh'] * px * (1 - P.SELL - P.TAX); S['cash'] += got
            S['trades'].append({'code': o['code'], 'name': p['name'], 'in': p['in'], 'out': D, 'pin': p['px'], 'pout': px, 'sh': p['sh'],
                                'ret': got / (p['sh'] * p['px'] * (1 + P.BUY)) - 1, 'why': o['why']})
        else:
            if px >= pc * 1.095: notes.append(f"{o['code']} 開盤漲停買不到，取消"); continue
            if o['code'] in S['pos'] or len(S['pos']) >= K: continue
            eq = S['cash'] + sum(q['sh'] * (prev_close(c) or (bar(c) or [0, 0, 0, 0, q['px']])[4]) for c, q in S['pos'].items())
            amt = min(eq / K, S['cash'])
            sh = math.floor(amt / (px * (1 + P.BUY)))
            if sh <= 0 or amt < eq / K * 0.5: notes.append(f"{o['code']} 現金不足沒買"); continue
            S['cash'] -= sh * px * (1 + P.BUY)
            S['pos'][o['code']] = {'sh': sh, 'px': px, 'in': D, 'name': o['name'], 'why': o['why']}
            S['trades'].append({'code': o['code'], 'name': o['name'], 'in': D, 'pin': px, 'sh': sh, 'buy': True, 'why': o['why']})
    S['orders'] = keep
    # 市值
    def last_close(cd):
        for d in reversed(dates):
            b = bar(cd, d)
            if b: return b[4]
    for cd, p in S['pos'].items(): p['c'] = last_close(cd)
    val = S['cash'] + sum(p['sh'] * p['c'] for p in S['pos'].values())
    # 換股日？（每月 11 日後第一個交易日；第一次執行直接建倉）
    is_reb = D[8:] >= '11' and (prev_d[8:] < '11' or prev_d[:7] != D[:7])
    rev, rev_ym = P.revenue_at(D)
    top = ranks(st, dates, iD, rev) if rev else []
    S['ranks'] = [[cd, v, x[4], round(x[1], 3), round(x[2], 3), round(x[6], 4)] for cd, v, x in top[:20]]
    if rev and (is_reb or S['rebalanced'] is None):
        pend = {o['code'] for o in keep}
        top15 = [cd for cd, _, _ in top[:KEEP]]; rk = {cd: k + 1 for k, (cd, _, _) in enumerate(top)}
        sells = [cd for cd in S['pos'] if cd not in top15 and cd not in pend]
        for cd in sells:
            S['orders'].append({'side': 'sell', 'code': cd, 'name': S['pos'][cd]['name'], 'why': f'月換股：排名掉到第 {rk.get(cd, "—")} 名（跌出前 15）'})
        free = K - len(S['pos']) + len(sells)
        for cd, v, x in top:
            if free <= 0: break
            if cd in S['pos'] or cd in pend: continue
            S['orders'].append({'side': 'buy', 'code': cd, 'name': x[4],
                                'why': f'月換股：總分 {v}（第 {rk[cd]} 名）｜營收年增 {x[1] * 100:.0f}%、60 日漲 {x[2] * 100:.0f}%、日波動 {x[6] * 100:.1f}%'})
            free -= 1
        S['rebalanced'] = D
        notes.append(f'換股日：營收用到 {rev_ym}，賣 {len(sells)} 檔、買 {sum(1 for o in S["orders"] if o["side"] == "buy")} 檔')
    S['equity'].append([D, round(val)])
    S['revYm'] = rev_ym
    if notes: S['log'] = ([{'date': D, 'notes': notes}] + S['log'])[:60]
    S['last'] = D; S['built'] = datetime_tw().strftime('%Y-%m-%d %H:%M')
    write_json('paper/s4.json', S)
    print(f'{D} 策略4 市值 {val:,.0f}｜持股 {len(S["pos"])}｜預定 {len(S["orders"])} 筆')
    for o in S['orders']: print(' ', o['side'], o['code'], o['name'], o['why'])


if __name__ == '__main__':
    P.catch_up(main, FILE)
