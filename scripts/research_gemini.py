"""研究：Gemini 提出的 4 套策略（G1 量縮回檔、G2 法人吸籌、G3 財報三率、G4 0050＋低波防禦）＋依大環境體溫計整合。
單一帳戶逐日模擬；收盤算訊號、隔天開盤成交；含成本、漲跌停、停牌、下市。
解讀：①緊急煞車解除後，仍要連續 2 天同一級才切換 ②市場廣度的流動性門檻用 3,000 萬 ③「每週五」＝該週最後一個交易日
     ④G4 只在情境改變或每月檢視日才調整部位 ⑤G3 單獨跑時盤勢變差就減到上限檔數；整合時個股不因降檔強制賣（規格這樣寫）
     ⑥整合時空頭立刻全部賣出（另測「等各自出場」）
用法：python scripts/research_gemini.py [base|mix|sens1|sens2|sens3|sens4|sensb4]（可分開同時跑）
"""
import glob, json, math, os, pickle, sys, datetime as dt
from array import array
from collections import Counter
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import research_engine as E
import research_copilot as RC
import research_five as F
from research_engine import isn, sma, RS, ROOT, NAN

A, B, C, BEAR = 0, 1, 2, 3   # 全面多頭、拉積多頭、盤整、空頭


def prepare(X, vix_stop=30, dd_stop=.12, split=.55):
    RC.prepare(X); nd = X.nd
    fp = os.path.join(RS, 'trust.pkl')
    if os.path.exists(fp): T = pickle.load(open(fp, 'rb'))
    else:
        T = {c: array('d', [0.0]) * nd for c in X.st}; ix = {d: i for i, d in enumerate(X.dates)}
        for f in glob.glob(os.path.join(RS, 'inst', '*.json')):
            i = ix.get(os.path.basename(f)[:10])
            if i is not None:
                for cd, r in json.load(open(f)).items():
                    if cd in T: T[cd][i] = r[1] or 0
        pickle.dump(T, open(fp, 'wb'))
    def cum(a):
        o = array('d', [0.0]) * (nd + 1)
        for i, x in enumerate(a): o[i + 1] = o[i] + x
        return o
    for cd, s in X.st.items(): s['r5'] = F.rsi(s['c'], 5); s['cv'] = cum(s['v']); s['ci'] = cum(s['fl']); s['ct'] = cum(T[cd])
    # 營收：單月、近 3 月、今年累計年增
    R = {}
    for f in glob.glob(os.path.join(RS, 'revenue', '*.json')) + glob.glob(os.path.join(ROOT, 'data', 'fund', 'revenue', '*.json')):
        j = json.load(open(f, encoding='utf-8')); R[j['ym']] = {k: (v[0], v[2]) for k, v in j['d'].items() if v and v[0] is not None and v[2]}
    def back(ym, n):
        y, m = map(int, ym.split('-')); t = y * 12 + m - 1 - n; return f'{t // 12}-{t % 12 + 1:02d}'
    Y = {}
    for ym in R:
        ms = [back(ym, k) for k in range(max(3, int(ym[5:])))]; o = {}
        for cd in R[ym]:
            v = [R.get(m, {}).get(cd) for m in ms]
            g = lambda q: None if None in q or sum(b for _, b in q) <= 0 else sum(a for a, _ in q) / sum(b for _, b in q) - 1
            o[cd] = (g(v[:1]), g(v[:3]), g(v[:int(ym[5:])]))
        Y[ym] = o
    av = sorted((back(ym, -1) + '-11', ym) for ym in Y); X.y = [{}] * nd; k = -1
    for i, d in enumerate(X.dates):
        while k + 1 < len(av) and av[k + 1][0] <= d: k += 1
        if k >= 0: X.y[i] = Y[av[k][1]]
    # 季報：單季（EPS, 毛利率, 營益率）；本季、去年同季、前一季
    Q = {}
    for f in glob.glob(os.path.join(ROOT, 'data', 'fund', 'income', '*.json')):
        j = json.load(open(f, encoding='utf-8')); Q[j['q']] = j['d']
    sq = {}
    for q, d in Q.items():
        n = int(q[5]); pv = Q.get(f'{q[:5]}{n - 1}', {}); o = {}
        for cd, v in d.items():
            a = [v[0], v[1], v[2], v[6]]
            if n > 1:
                p = pv.get(cd); p = p and [p[0], p[1], p[2], p[6]]
                if not p or None in p or None in a: continue
                a = [x - z for x, z in zip(a, p)]
            if None in a or a[0] <= 0 or not a[1] or not a[2]: continue
            o[cd] = (a[3], a[1] / a[0], a[2] / a[0])
        sq[q] = o
    ef = sorted((f'{int(q[:4]) + (q[5] == "4")}-' + {'1': '05-16', '2': '08-15', '3': '11-15', '4': '04-01'}[q[5]], q) for q in sq); X.fq = [None] * nd; k = -1
    for i, d in enumerate(X.dates):
        while k + 1 < len(ef) and ef[k + 1][0] <= d: k += 1
        if k >= 0:
            q = ef[k][1]; ly = f'{int(q[:4]) - 1}{q[4:]}'; pq = f'{q[:5]}{int(q[5]) - 1}' if q[5] != '1' else f'{int(q[:4]) - 1}Q4'
            if ly in sq and pq in sq: X.fq[i] = (sq[q], sq[ly], sq[pq])
    # 大環境體溫計
    us = {n: json.load(open(os.path.join(RS, 'macro', n + '.json'))) for n in ('sox', 'spx', 'vix')}; k = dict.fromkeys(us, -1)
    tw = X.tw; m20, m60 = sma(tw, 20), sma(tw, 60); X.sc = [0] * nd; X.lv = [C] * nd; X.brk = [False] * nd; cur = C; cand = None; run = 0
    for i, d in enumerate(X.dates):
        for n, r in us.items():
            while k[n] + 1 < len(r) and r[k[n] + 1][0] < d: k[n] += 1
        if i < 65: continue
        last = lambda n: us[n][k[n]][1]; ma = lambda n, w: sum(x[1] for x in us[n][k[n] - w + 1:k[n] + 1]) / w
        L = [s for cd, s in X.st.items() if cd != '0050' and s['a20'][i] >= 3e7 and not isn(s['c'][i])]
        br = sum(1 for s in L if s['c'][i] > s['m60'][i]) / max(len(L), 1); v = last('vix')
        z = (tw[i] > m60[i] >= m60[i - 5]) + (tw[i] > m20[i]) + (br >= .5) + (last('sox') > ma('sox', 60) and last('spx') > ma('spx', 60)) + (v < 22 and v < ma('vix', 20) * 1.15)
        X.sc[i] = z; t = A if z >= 4 else C if z >= 2 else BEAR; run = run + 1 if t == cand else 1; cand = t
        X.brk[i] = v >= vix_stop or tw[i] <= max(tw[i - 59:i + 1]) * (1 - dd_stop)
        if X.brk[i]: cur = BEAR
        elif run >= 2: cur = t
        X.lv[i] = cur if cur != A else A if br >= split else B
    D = X.dates; X.month = RC.monthly(X)
    X.qday = {i for i in range(1, nd) for m in ('04-01', '05-16', '08-15', '11-15') if D[i - 1] < D[i][:5] + m <= D[i]}
    wk = [dt.date.fromisoformat(d).isocalendar()[:2] for d in D]; X.week = {i for i in range(nd - 1) if wk[i] != wk[i + 1]}


def scan(X, f):
    out = [[] for _ in range(X.nd)]
    for cd in X.codes:
        s = X.st[cd]
        for i in range(249, X.nd):
            if s['a20'][i] >= 3e7 and s['cnt'][i] >= 120 and not isn(s['c'][i]) and s['raw'][i] >= 15:
                k = f(cd, s, i)
                if k is not None: out[i].append((k, cd))
    return [[cd for _, cd in sorted(x)] for x in out]


def G1(X, rsi=35, stop=.07, hot=(75, .06), days=25):
    tw = X.tw
    def f(cd, s, i):
        c = s['c'][i]; m = s['m20'][i]; r = s['r5'][i]
        if not (r <= rsi and m * .97 <= c <= m * 1.02 and c > s['m60'][i] > s['m120'][i] and s['m60'][i] > s['m60'][i - 10] and s['a20'][i] >= 5e7): return None
        if X.lv[i] == C and r > rsi - 5: return None
        rs = c / s['cf'][i - 60] - tw[i] / tw[i - 60]
        if not rs > .05 or s['v'][i] > .85 * (s['cv'][i + 1] - s['cv'][i - 19]) / 20 or c < s['o'][i] or s['ci'][i + 1] - s['ci'][i - 4] < 0: return None
        y = X.y[i].get(cd)
        return -rs if y and ((y[0] is not None and y[0] >= 0) or (y[2] is not None and y[2] >= 0)) else None
    def ex(cd, s, i, p, bear):
        c = s['c'][i]; g = c / p['px'] - 1
        if g < -(min(stop, .05) if bear else stop): return '停損'
        if c < s['m60'][i] * .98: return '破季線'
        if s['r5'][i] >= hot[0] and g >= hot[1]: return '過熱停利'
        if p['hi'] >= p['px'] * 1.12 and c <= p['hi'] * .92: return '移動停利'
        if i - p['i'] >= days and g < .03: return '時間'
    return dict(n='1', K=[6, 6, 3, 0], cand=scan(X, f), ex=ex)


def G2(X, buy=.08, gap=.07, flip=.06, stop=.09):
    def f(cd, s, i):
        c = s['c'][i]; m = s['m20'][i]
        if not (m <= c <= m * (1 + gap) and c > s['m60'][i] and 0 <= c / s['cf'][i - 20] - 1 <= .15): return None
        ci, cv = s['ci'], s['cv']; r = (ci[i + 1] - ci[i - 9]) / max(cv[i + 1] - cv[i - 9], 1)
        if r < buy or s['ct'][i + 1] < s['ct'][i - 9] or sum(1 for k in range(i - 9, i + 1) if s['fl'][k] > 0) < 7: return None
        y = X.y[i].get(cd); return -r if y and None not in y[::2] and y[2] >= .05 and y[0] >= 0 else None
    def ex(cd, s, i, p, bear):
        c = s['c'][i]; g = c / p['px'] - 1
        if g < -stop: return '停損'
        if (s['ci'][i + 1] - s['ci'][i - 4]) <= -flip * (s['cv'][i + 1] - s['cv'][i - 4]) and c < s['m10'][i]: return '籌碼鬆動'
        if p['hi'] > p['px'] * 1.15 and (c < s['m20'][i] or c <= p['hi'] * .9): return '移動停利'
        if i - p['i'] >= 35 and g < .05: return '時間'
    return dict(n='2', K=[6, 6, 4, 0], cand=scan(X, f), ex=ex)


def G3(X, opm=.01, mon=.05, K=8, keep=14, back=.15, lax=False):
    def info(cd, i):
        q, l, p = (z.get(cd) for z in X.fq[i]); y = X.y[i].get(cd); return (q, l, p, y) if q and l and p and y and y[0] is not None else None
    def check(i, held):
        if not X.fq[i]: return [], {}
        rows = []
        for cd in X.codes:
            s = X.st[cd]; z = info(cd, i)
            if not z or isn(s['c'][i]): continue
            q, l, p, y = z; c = s['c'][i]
            ok = (s['a20'][i] >= 3e7 and s['cnt'][i] >= 120 and s['raw'][i] >= 15 and q[1] > l[1] and q[1] >= p[1] - .005 and q[2] > l[2] + opm and q[2] > p[2]
                  and q[0] > 0 and (q[0] / l[0] - 1 >= .2 if l[0] > 0 else q[0] >= .5) and y[1] is not None and y[1] >= .1 and y[0] >= mon and s['m60'][i] < c <= s['m60'][i] * 1.25)
            if ok or (lax and cd in held and y[0] >= -.05 and q[2] >= l[2]): rows.append((cd, ok, q[2] - l[2], y[0]))
        sc = Counter()
        for col in (2, 3):
            for k, r in enumerate(sorted(rows, key=lambda r: r[col])): sc[r[0]] += k
        q = sorted((r[0] for r in rows), key=lambda c: (-sc[c], c)); good = {r[0] for r in rows if r[1]}
        rk = {cd: k + 1 for k, cd in enumerate(q)}
        if lax: rk = {cd: min(r, keep) for cd, r in rk.items()}
        return [c for c in q if c in good], rk
    def ex(cd, s, i, p, bear):
        c = s['c'][i]
        if c < p['px'] * .88: return '停損'
        if c < p['hi'] * (1 - back): return '高點回落'
    return dict(n='3', K=[K, K, round(K * .625), 0], days=X.month | X.qday, check=check, keep=keep, ex=ex, trim=True)


def S0(X):
    z = RC.S0(X); return dict(n='0', K=[10, 10, 10, 10], days=z['days'], check=z['check'], keep=15, ex=lambda *a: None)


def G4(X, low=.25):
    def defs(i):
        P = [(s['sd'][i], cd) for cd, s in ((c, X.st[c]) for c in X.codes) if s['a20'][i] >= 3e7 and s['cnt'][i] >= 240 and not isn(s['c'][i]) and s['raw'][i] >= 15]
        P.sort(); out = []
        for sd, cd in P[:int(len(P) * low)]:
            s = X.st[cd]; c = s['c'][i]; y = X.y[i].get(cd)
            if not c > s['m120'][i] or not y or y[1] is None or y[1] < 0 or s['ci'][i + 1] - s['ci'][i - 19] < 0: continue
            pk = 0; dd = 0
            for x in s['cf'][i - 59:i + 1]: pk = max(pk, x); dd = min(dd, x / pk - 1)
            if dd >= -.10: out.append((-(c / s['cf'][i - 60] - 1) / max(sd, .02), cd))
        return [cd for _, cd in sorted(out)]
    def ex(cd, s, i, p, bear):
        if cd == '0050': return None
        if s['c'][i] < p['px'] * .92: return '停損'
        if s['c'][i] < s['m120'][i] * .97: return '破半年線'
    return dict(n='4', K=[6, 1, 6, 0], defs=defs, ex=ex, etf=[.5, 1, 0, 0], nd=[5, 0, 6, 0], share=[.1, 0, 1 / 6, 0])


W1 = {'1': [1, 1, .5, 0], '2': [1, 1, 2 / 3, 0], '3': [1, 1, .625, 0], '4': [1, .8, .6, 0], '0': [1] * 4}
FREE = {k: [1] * 4 for k in '1230'}
MX = {'1': [.25, .10, .10, 0], '2': [.25, .15, .15, 0], '3': [.25, .20, .15, 0], '4': [.25, .55, .20, 0]}
MX3 = {k: [a + b / 3 for a, b in zip(MX[k], MX['3'])] for k in '124'}


def sim(X, i0, i1, S, W, flat=False, extra=0.0, lv=None):
    """flat＝空頭時立刻全部賣出"""
    st = X.st; lv = lv or X.lv; cash = 1.0; pos = {}; out = {}; orders = []; curve = []; T = []; expo = []; turn = 0.0; sc4 = BEAR; many = len(S) > 1
    by = {x['n']: x for x in S}; dead = lambda s, i: all(isn(s['c'][k]) for k in range(i, min(i + 60, X.nd)))
    for i in range(i0, i1 + 1):
        left = {}
        for q, (fr, why) in out.items():
            if q not in pos: continue
            s = st[q[1]]; px = s['o'][i]; pc = s['cf'][i - 1]; p = pos[q]
            if isn(px):
                if dead(s, i): px = pc; fr = 1.0; why = '下市'
                else: left[q] = (fr, why); continue
            elif px <= pc * .905: left[q] = (fr, why); continue
            v = p['sh'] * fr * px * (1 - (E.SELL_ETF if q[1] == '0050' else E.SELL) - extra); cash += v; p['got'] += v; turn += v / curve[-1]
            if fr > .999: T.append(dict(ret=p['got'] / p['cost'] - 1, days=i - p['i'], code=q[1], d=X.dates[p['i']], why=why, n=q[0], lv=p['lv'])); del pos[q]
            else: p['sh'] *= 1 - fr; p['cost'] *= 1 - fr; T.append(dict(ret=v / (p['cost'] / (1 - fr) * fr) - 1, days=i - p['i'], code=q[1], d=X.dates[p['i']], why=why, n=q[0], lv=p['lv'])); p['got'] = 0.0
        out = left; eq = curve[-1] if curve else 1.0
        for q, amt in orders:
            s = st[q[1]]; px = s['o'][i]
            if isn(px) or px >= s['cf'][i - 1] * 1.095: continue
            a = min(amt, cash)
            if a < amt * .5 or a <= 1e-9: continue
            cash -= a; turn += a / eq; sh = a / (px * (1 + E.BUY + extra))
            if q in pos: p = pos[q]; p['px'] = (p['px'] * p['sh'] + px * sh) / (p['sh'] + sh); p['sh'] += sh; p['cost'] += a
            else: pos[q] = dict(sh=sh, px=px, hi=px, i=i, cost=a, got=0.0, lv=lv[i - 1])
        val = {q: p['sh'] * st[q[1]]['cf'][i] for q, p in pos.items()}; eq = cash + sum(val.values()); curve.append(eq); expo.append(1 - cash / eq); orders = []
        if i >= i1: break
        L = lv[i]
        for q, p in pos.items():
            s = st[q[1]]; c = s['c'][i]
            if isn(c):
                if dead(s, i): out[q] = (1.0, '下市')
                continue
            p['hi'] = max(p['hi'], c); why = by[q[0]]['ex'](q[1], s, i, p, L == BEAR)
            if not why and L == BEAR and q[0] != '0' and (flat or q[0] == '4' or (by[q[0]].get('trim') and not many)) and W[q[0]][BEAR] == 0: why = '空頭清倉'
            if why: out[q] = (1.0, why)
        gone = lambda q: q in out and out[q][0] > .999
        def order(n, cd, t):
            have = sum(v for q, v in val.items() if q[1] == cd and not gone(q)) + sum(a for q, a in orders if q[1] == cd)
            if many and cd != '0050': t = min(t, .2 * eq - have)
            if t > 1e-6: orders.append(((n, cd), t))
        for x in S:
            n = x['n']; w = W[n][L]; mine = [q for q in pos if q[0] == n]
            if n == '4':
                new = L if L == BEAR or i in X.week else sc4
                if new == BEAR: sc4 = new; continue
                if new == sc4 and i not in X.month: continue
                w = W[n][new]; ds = x['defs'](i); top = set(ds[:12]); D_ = [q for q in mine if q[1] != '0050' and not gone(q)]
                for q in list(D_):
                    if i in X.month and q[1] not in top: out[q] = (1.0, '換股'); D_.remove(q)
                D_.sort(key=lambda q: ds.index(q[1]) if q[1] in ds else 999)
                for q in D_[x['nd'][new]:]: out[q] = (1.0, '情境切換')
                D_ = D_[:x['nd'][new]]
                for cd in [c for c in ds if (n, c) not in pos][:x['nd'][new] - len(D_)]: order(n, cd, w * x['share'][new] * eq)
                if new != sc4:
                    t = w * x['etf'][new] * eq; h = val.get((n, '0050'), 0)
                    if t < h * .98: out[(n, '0050')] = (1 - t / h, '情境切換')
                    elif t > h * 1.02: order(n, '0050', t - h)
                sc4 = new; continue
            K = x['K'][L] if W[n][BEAR] == 0 else x['K'][0]; live = [q for q in mine if not gone(q)]
            if 'check' in x:
                if i in x['days']:
                    lst, rk = x['check'](i, {q[1] for q in mine})
                    for q in live:
                        pos[q]['rank'] = rk.get(q[1], 999)
                        if pos[q]['rank'] > x['keep']: out[q] = (1.0, '換股')
                    live = [q for q in live if not gone(q)]
                else: lst = []
                if x.get('trim') and not many and len(live) > K:
                    live.sort(key=lambda q: pos[q].get('rank', 0))
                    for q in live[K:]: out[q] = (1.0, '盤勢減碼')
                    live = live[:K]
            else: lst = x['cand'][i]
            if not w or not K or len(live) >= K: continue
            room = w * eq - sum(val[q] for q in live); t = w * eq / K
            for cd in lst:
                if len(live) >= K or room < t * .5: break
                if (n, cd) in pos: continue
                a = min(t, room); order(n, cd, a); live.append((n, cd)); room -= a
    for q, p in pos.items(): T.append(dict(ret=(p['got'] + p['sh'] * st[q[1]]['cf'][i1] * (1 - E.SELL)) / p['cost'] - 1, days=i1 - p['i'], code=q[1], d=X.dates[p['i']], why='持有中', n=q[0], lv=p['lv']))
    return curve, T, sum(expo) / len(expo), turn / (len(curve) / 245)


def main(part='base'):
    X = E.Ctx(); kw = {}
    prepare(X, **kw); i0, i1 = 250, X.nd - 1; D = X.dates; cut = lambda d: max(i for i, x in enumerate(D) if x <= d); jq = next(i for i in range(X.nd) if X.fq[i])
    def show(nm, r, s=i0, detail=True):
        c, t, ex, tn = r; e = [s, cut('2020-12-31'), cut('2023-12-31'), i1] if s == i0 else [s, cut('2023-12-31'), cut('2024-12-31'), i1]; a = E.stats(c)
        L = f"{nm:24s} " + ' | '.join(RC.cm(c[x - s:y - s + 1]) for x, y in zip(e, e[1:])) + f" | 全 {RC.cm(c)} 風報比{a['cagr']/-a['mdd'] if a['mdd'] else 0:.2f}"
        if t:
            w = [x['ret'] for x in t if x['ret'] > 0]; z = [x['ret'] for x in t if x['ret'] <= 0]; aw, al = sum(w) / max(len(w), 1), sum(z) / max(len(z), 1)
            L += f" | {len(t)}筆 勝{len(w)/len(t):.0%} 賺{aw:+.1%} 賠{al:+.1%} 賺賠比{aw/-al if al else 0:.2f} 每筆{(sum(w)+sum(z))/len(t):+.2%} 持{sum(x['days'] for x in t)/len(t):.0f}天 曝險{ex:.0%} 換手{tn:.1f}"
            if detail: L += f" 前5筆占{sum(sorted(w)[-5:])/(sum(w)+sum(z)) if sum(w)+sum(z)>0 else float('nan'):.0%}\n      " + ' '.join(f'{k}{v}' for k, v in Counter(x['why'] for x in t).most_common())
        print(L, flush=True)
    def bylv(t):
        for k in sorted({x['n'] for x in t}): print('      ', 'G' + k, ' '.join(f"{nm}{len(z)}筆{sum(z)/len(z):+.1%}" for l, nm in ((A, '全多'), (B, '拉積'), (C, '盤整'), (BEAR, '空')) for z in [[x['ret'] for x in t if x['n'] == k and x['lv'] == l]] if z))
    solo = lambda x, s=i0, W=W1, **k: sim(X, s, i1, [x], W, **k)
    half = lambda a, b, s=i0: (E.mix({'a': a, 'b': b}, {'a': .5, 'b': .5}, D[s:], s), None, 0, 0)
    cv = json.load(open(os.path.join(RS, 'copilot.json'))); assert cv['dates'] == D[i0:]; s0 = cv['curves']['S0 月頻多因子']
    if part in ('base', 'mix'):
        n = Counter(X.lv[i0:]); print('天數 全多/拉積/盤整/空', [n[k] for k in range(4)], '其中煞車', sum(X.brk[i0:]), '切換', sum((X.lv[i] in (A, B), X.lv[i] == BEAR) != (X.lv[i - 1] in (A, B), X.lv[i - 1] == BEAR) for i in range(i0 + 1, X.nd)), '次｜季報起始', D[jq])
        print('2017-20 | 2021-23 | 2024-26 | 全期'); show('0050', (cv['curves']['0050'], None, 1, 0)); show('策略4', (s0, None, 1, 0)); mine = sim(X, i0, i1, [S0(X)], W1); show('  策略4 用本程式重算', mine, detail=False)
    if part == 'base':
        for nm, x in (('G1 量縮回檔', G1(X)), ('G2 法人吸籌', G2(X)), ('G4 0050+低波防禦', G4(X))):
            r = solo(x); show(nm, r); bylv(r[1]); t = sorted(r[1], key=lambda x: x['ret']); print('       最賠', [(z['code'], z['d'], round(z['ret'], 2), z['why']) for z in t[:3]], '最賺', [(z['code'], z['d'], round(z['ret'], 2), z['days']) for z in t[-3:]])
            show('  策略4+各半', half(s0, r[0]))
            if x['n'] != '4': show('  不管盤勢', solo(x, W=FREE), detail=False); print('       訊號數', sum(map(len, x['cand'][i0:])))
            for e in (.0005, .001): show(f'  每邊成本+{e:.2%}', solo(x, extra=e), detail=False)
        r0 = sim(X, jq, i1, [S0(X)], W1)[0]
        print('--- G3（2022-05 起）：2022-23 | 2024 | 2025-26 | 全期'); show('0050 同期', (E.etf_curve(X, jq, i1), None, 1, 0), jq); show('策略4 同期', (r0, None, 1, 0), jq)
        for nm, x in (('G3 財報三率', G3(X)), ('G3 寬鬆續抱', G3(X, lax=True))):
            r = solo(x, jq); show(nm, r, jq); bylv(r[1]); show('  不管盤勢', solo(x, jq, FREE), jq, False); show('  策略4+各半', half(r0, r[0], jq), jq); show('  策略4+不管盤勢各半', half(r0, solo(x, jq, FREE)[0], jq), jq)
    elif part == 'mix':
        a, b, d, z = G1(X), G2(X), G4(X), S0(X); c = G3(X); mz = {**MX, '0': MX['3']}
        for nm, S, W in (('整合 1+2+4', [a, b, d], MX3), ('整合 1+2+4+策略4代3', [a, b, z, d], mz)):
            r = sim(X, i0, i1, S, W, True); show(nm + ' 空頭清倉', r); bylv(r[1]); show('  等各自出場', sim(X, i0, i1, S, W), detail=False); show('  策略4+各半', half(s0, r[0])); show('  每邊成本+0.10%', sim(X, i0, i1, S, W, True, .001), detail=False)
        print('--- 2022-05 起：2022-23 | 2024 | 2025-26 | 全期'); show('0050 同期', (E.etf_curve(X, jq, i1), None, 1, 0), jq); show('策略4 同期', (sim(X, jq, i1, [z], W1)[0], None, 1, 0), jq)
        for nm, S, W in (('整合 1+2+3+4', [a, b, c, d], MX), ('整合 1+2+4', [a, b, d], MX3)):
            r = sim(X, jq, i1, S, W, True); show(nm + ' 空頭清倉', r, jq); show('  等各自出場', sim(X, jq, i1, S, W), jq, False)
    else:
        k = part[-1]; s = jq if k == '3' else i0
        if k == '4':
            if part == 'sens4':
                for v in (.2, .3): show(f'G4 低波{v}', solo(G4(X, v)), detail=False)
            for v in (dict(split=.45), dict(split=.5), dict(vix_stop=28)) if part == 'sens4' else (dict(vix_stop=35), dict(dd_stop=.10), dict(dd_stop=.15)): prepare(X, **v); show(f'G4 {v}', solo(G4(X)), detail=False)
            return
        f, V = {'1': (G1, [dict(rsi=25), dict(rsi=30), dict(stop=.06), dict(stop=.08), dict(hot=(70, .05)), dict(hot=(80, .08)), dict(days=20), dict(days=30)]),
                '2': (G2, [dict(buy=.06), dict(buy=.10), dict(gap=.05), dict(gap=.10), dict(flip=.05), dict(flip=.08), dict(stop=.08), dict(stop=.10)]),
                '3': (G3, [dict(opm=.005), dict(opm=.02), dict(mon=0), dict(mon=.10), dict(K=6, keep=10), dict(K=10, keep=16), dict(back=.12), dict(back=.18)])}[k]
        for v in V: show(f'G{k} {v}', solo(f(X, **v), s), s, False)


if __name__ == '__main__':
    main(*sys.argv[1:2])
