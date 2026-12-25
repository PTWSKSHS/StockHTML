"""研究：Copilot 提出的 4 套策略（S1 營收品質、S2 強勢回檔、S3 低波動趨勢、S4 相對強弱）＋整合 S5，對照 S0（月頻多因子）與 0050。
單一帳戶逐日模擬；收盤算訊號、隔天開盤成交；含成本、漲跌停、停牌、下市。先跑原始參數，再一次只改一個參數看穩定度。
解讀：①S1 營益率＝比去年同季最多退步 2 個百分點 ②S5 只用整合表的比例 ③持股只要「分數排名」還在前 20 就留，不要求重新符合進場條件
     （因為規格另外列了基本面／趨勢出場）④盤勢變差時依比例減碼，變好時依比例加碼
用法：python scripts/research_copilot.py [base|sens]（可分開同時跑）
"""
import glob, json, math, os, pickle, sys
from array import array
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import research_engine as E
from research_engine import isn, sma, NAN, BUY, SELL, RS, ROOT

BULL, SIDE, BEAR = 0, 1, 2


def raw_close(X):
    fp = os.path.join(RS, 'raw_close.pkl')
    if os.path.exists(fp): return pickle.load(open(fp, 'rb'))
    out = {c: array('d', [NAN]) * X.nd for c in X.st}
    for i, d in enumerate(X.dates):
        for cd, r in json.load(open(os.path.join(RS, 'daily', d + '.json')))['s'].items():
            if cd in out and r[3]: out[cd][i] = r[3]
    pickle.dump(out, open(fp, 'wb')); return out


def ravg(a, n):
    out = array('d', [NAN]) * len(a); t = 0.0
    for i, x in enumerate(a):
        t += x
        if i >= n: t -= a[i - n]
        if i >= n - 1: out[i] = t / n
    return out


def prepare(X):
    raw = raw_close(X)
    for cd, s in X.st.items():
        c, cf = s['c'], s['cf']; nd = X.nd
        s['raw'] = raw[cd]; s['a20'] = ravg(s['amt'], 20); s['a5'] = ravg(s['amt'], 5)
        s['m10'] = sma(c, 10); s['m50'] = sma(c, 50); s['m100'] = sma(c, 100); s['m150'] = sma(c, 150)
        n = 0; cnt = array('i', [0]) * nd; ret = array('d', [0.0]) * nd
        for i in range(nd):
            if not isn(c[i]): n += 1
            cnt[i] = n
            if i and not isn(cf[i]) and not isn(cf[i - 1]) and cf[i - 1]: ret[i] = cf[i] / cf[i - 1] - 1
        s['cnt'] = cnt; s['ret'] = ret
        sd = array('d', [NAN]) * nd; a = b = 0.0
        for i in range(nd):
            a += ret[i]; b += ret[i] ** 2
            if i >= 60: a -= ret[i - 60]; b -= ret[i - 60] ** 2
            if i >= 60: sd[i] = math.sqrt(max(b / 60 - (a / 60) ** 2, 0)) * math.sqrt(252)
        s['sd'] = sd
    # 月營收原始金額
    R = {}
    for f in glob.glob(os.path.join(RS, 'revenue', '*.json')) + glob.glob(os.path.join(ROOT, 'data', 'fund', 'revenue', '*.json')):
        j = json.load(open(f, encoding='utf-8')); R[j['ym']] = {k: (v[0], v[2]) for k, v in j['d'].items() if v and v[0] is not None and v[2]}
    av = []
    for ym in R:
        y, m = map(int, ym.split('-')); y, m = (y + 1, 1) if m == 12 else (y, m + 1); av.append((f'{y}-{m:02d}-11', ym))
    av.sort(); X.rv = [None] * X.nd; k = -1
    for i, d in enumerate(X.dates):
        while k + 1 < len(av) and av[k + 1][0] <= d: k += 1
        if k >= 5: X.rv[i] = [R[av[k - j][1]] for j in range(6)]
    # 季報：單季營業利益、營益率
    Q = {}
    for f in glob.glob(os.path.join(ROOT, 'data', 'fund', 'income', '*.json')):
        j = json.load(open(f, encoding='utf-8')); Q[j['q']] = j['d']
    sq = {}
    for q, d in Q.items():
        y, n = int(q[:4]), int(q[5]); pv = Q.get(f'{y}Q{n - 1}') if n > 1 else None; o = {}
        for cd, v in d.items():
            if v[0] is None or v[2] is None: continue
            rev, op = v[0], v[2]
            if n > 1:
                p = pv.get(cd) if pv else None
                if not p or p[0] is None or p[2] is None: continue
                rev -= p[0]; op -= p[2]
            if rev > 0: o[cd] = (op, op / rev)
        sq[q] = o
    eff = sorted(((f'{int(q[:4]) + (q[5] == "4")}-' + {'1': '05-16', '2': '08-15', '3': '11-15', '4': '04-01'}[q[5]]), q) for q in sq)
    X.qt = [None] * X.nd; k = -1
    for i, d in enumerate(X.dates):
        while k + 1 < len(eff) and eff[k + 1][0] <= d: k += 1
        if k >= 0:
            q = eff[k][1]; ly = f'{int(q[:4]) - 1}{q[4:]}'
            if ly in sq: X.qt[i] = (sq[q], sq[ly])
    # 盤勢
    tw = X.tw; m60, m200 = sma(tw, 60), sma(tw, 200); X.state = [SIDE] * X.nd; cur = SIDE; cand = None; run = 0; crash = False; ok = 0
    for i in range(X.nd):
        if i < 200: continue
        liq = [s for cd, s in X.st.items() if cd != '0050' and s['a20'][i] >= 3e7 and not isn(s['c'][i])]
        b = sum(1 for s in liq if s['c'][i] > s['m50'][i]) / max(len(liq), 1); r = tw[i] / tw[i - 60] - 1
        t = BULL if tw[i] > m200[i] and m60[i] > m200[i] and r > .03 and b >= .55 else BEAR if tw[i] < m200[i] and r < -.05 and b < .4 else SIDE
        run = run + 1 if t == cand else 1; cand = t
        if tw[i] < m200[i] * .95: crash = True; ok = 0
        elif crash:
            ok += 1
            if ok >= 3: crash = False
        if not crash and run >= 3: cur = t
        elif crash: cur = BEAR
        X.state[i] = cur


def common(s, i, price, amt):
    return not isn(s['c'][i]) and s['raw'][i] >= price and s['a20'][i] >= amt and s['cnt'][i] >= 250


def ranked(X, i, held, ok, score):
    """回傳（合格且依分數排序的名單, {持股: 名次}）"""
    q = []; hs = {}
    for cd in X.codes:
        s = X.st[cd]; good = ok(cd, s, i)
        if good or cd in held:
            v = score(cd, s, i)
            if v is None: continue
            if good: q.append((v, cd))
            if cd in held: hs[cd] = v
    q.sort(key=lambda x: (-x[0], x[1]))
    return [cd for _, cd in q], {cd: 1 + sum(1 for v, c in q if v > sc and c != cd) for cd, sc in hs.items()}


def generic_exit(stop, arm, back, ma, days, tmax=None):
    def f(X, cd, i, p):
        s = X.st[cd]; c = s['c'][i]
        if c <= p['px'] * (1 - stop): return '停損'
        if p['hi'] >= p['px'] * (1 + arm) and c <= p['hi'] * (1 - back): return '移動停利'
        if all(s['c'][k] < s[ma][k] for k in range(i - days + 1, i + 1)): return '趨勢'
        if tmax and i - p['i'] >= tmax: return '時間'
        if not tmax and i - p['i'] >= 120 and p.get('rank', 1) > 10: return '時間'
    return f


def monthly(X): return {i for i in range(1, X.nd) if X.dates[i][8:] >= '11' and (X.dates[i - 1][8:] < '11' or X.dates[i][:7] != X.dates[i - 1][:7])}


def S1(X, full=True, y3=.12, stop=.12, ma='m120'):
    def yoy(cd, i, n):
        if not X.rv[i]: return None
        v = [m.get(cd) for m in X.rv[i][:n]]
        return None if None in v else sum(a for a, _ in v) / sum(b for _, b in v) - 1
    def op(cd, i):
        if not X.qt[i]: return None
        a, b = X.qt[i][0].get(cd), X.qt[i][1].get(cd); return (a[0], a[1], b[1]) if a and b else None
    def ok(cd, s, i):
        if not common(s, i, 15, 3e7) or s['cnt'][i] - s['cnt'][i - 20] < 19: return False
        if not (s['c'][i] > s[ma][i] and s['m60'][i] > s[ma][i] and s['c'][i] > s['cf'][i - 60]): return False
        a, b, c = yoy(cd, i, 1), yoy(cd, i, 3), yoy(cd, i, 6)
        if None in (a, b, c) or a < .15 or b < y3 or c < .10: return False
        if full:
            o = op(cd, i)
            if not o or o[0] <= 0 or o[1] < .05 or o[1] < o[2] - .02: return False
        return True
    def check(i, held):
        rows = []
        for cd in X.codes:
            s = X.st[cd]; g = ok(cd, s, i)
            if g or cd in held:
                b, c, o = yoy(cd, i, 3), yoy(cd, i, 6), op(cd, i) if full else (0, 0, 0)
                if None in (b, c, o) or isn(s['cf'][i - 120]): continue
                rows.append((cd, g, b, c, o[1], s['cf'][i] / s['cf'][i - 120] - 1))
        n = max(len(rows) - 1, 1); sc = {r[0]: 0.0 for r in rows}
        for col, w in ((2, .35), (3, .25), (4, .20 if full else 0), (5, .20)):
            for k, r in enumerate(sorted(rows, key=lambda r: r[col])): sc[r[0]] += w * k / n
        q = sorted((r[0] for r in rows if r[1]), key=lambda cd: (-sc[cd], cd))
        rk = {cd: 1 + sum(1 for x in q if x != cd and sc[x] > sc[cd]) for cd in held if cd in sc}
        for cd in held:
            y = yoy(cd, i, 3)
            if y is not None and y < 0: rk[cd] = 999
        return q, rk
    return dict(K=10, days=monthly(X), check=check, exit=generic_exit(stop, .20, .15, ma, 5), resize=True)


def S2(X, lo=.08, hi=.18, stop=.08, tmax=40):
    def ok(cd, s, i):
        if not common(s, i, 20, 5e7): return False
        c = s['c'][i]
        if not (s['m60'][i] > s['m120'][i] and c > s['m120'][i] and c > s['m10'][i] and s['c'][i - 1] <= s['m10'][i - 1]): return False
        if not c / s['cf'][i - 120] - 1 >= .15 or not s['a5'][i] >= .8 * s['a20'][i]: return False
        a = min(s['cf'][i - 19:i + 1]); b = max(s['cf'][i - 79:i - 19])
        return lo <= 1 - a / b <= hi
    def check(i, held):
        q = [cd for cd in X.codes if cd not in held and ok(cd, X.st[cd], i)]
        q.sort(key=lambda cd: (-(X.st[cd]['c'][i] / X.st[cd]['cf'][i - 120]), X.st[cd]['sd'][i], cd)); return q, None
    return dict(K=8, days=None, check=check, exit=generic_exit(stop, .12, .10, 'm60', 3, tmax), cool=10)


def every(i0, n): return set(range(i0, 99999, n))


def S3(X, i0, vol=.45, ma='m120', step=20):
    def ok(cd, s, i):
        return (common(s, i, 15, 3e7) and s['c'][i] > s[ma][i] and s['m60'][i] > s[ma][i] and .05 <= s['cf'][i] / s['cf'][i - 120] - 1 <= .60
                and s['sd'][i] <= vol and max(s['ret'][i - 19:i + 1]) < .09)
    def sc(cd, s, i): return (s['cf'][i] / s['cf'][i - 120] - 1) / max(s['sd'][i], .10)
    return dict(K=10, days=every(i0, step), check=lambda i, h: ranked(X, i, h, ok, sc), exit=generic_exit(.12, .15, .12, ma, 5))


def S4(X, i0, rs=.10, stop=.10, step=20):
    def r(s, i, n): return s['cf'][i] / s['cf'][i - n] - X.tw[i] / X.tw[i - n]
    def ok(cd, s, i):
        return (common(s, i, 20, 5e7) and s['c'][i] > s['m120'][i] and s['m60'][i] > s['m120'][i] and r(s, i, 120) >= rs and r(s, i, 60) >= .03
                and r(s, i, 20) >= -.05 and s['cf'][i] / s['cf'][i - 20] - 1 < .35)
    def sc(cd, s, i): return .5 * r(s, i, 120) + .3 * r(s, i, 60) + .2 * r(s, i, 20)
    g = generic_exit(stop, .20, .15, 'm120', 5)
    def ex(X, cd, i, p): return g(X, cd, i, p) or ('相對轉弱' if r(X.st[cd], i, 60) < -.05 else None)
    return dict(K=8, days=every(i0, step), check=lambda i, h: ranked(X, i, h, ok, sc), exit=ex)


def S0(X):
    def check(i, held):
        pool = []
        for cd in X.codes:
            s = X.st[cd]
            if isn(s['a20'][i]) or s['a20'][i] < 3e7 or isn(s['c'][i]) or isn(s['cf'][i - 60]) or not X.rev[i]: continue
            y = X.rev[i][0].get(cd)
            if y is not None: pool.append((cd, y, s['c'][i] / s['cf'][i - 60], -s['sd'][i]))
        n = max(len(pool) - 1, 1); sc = {p[0]: 0.0 for p in pool}
        for col, w in ((1, .35), (2, .35), (3, .30)):
            for k, p in enumerate(sorted(pool, key=lambda p: p[col])): sc[p[0]] += w * k / n
        q = sorted(sc, key=lambda c: -sc[c]); return q, {cd: k + 1 for k, cd in enumerate(q)}
    return dict(K=10, days=monthly(X), check=check, exit=None, keep=15)


def sim(X, i0, i1, sl, W):
    """sl＝策略清單；W[盤勢]＝各策略占總資產比例。單一帳戶、共用現金。"""
    st = X.st; cash = 1.0; pos = {}; sells = {}; buys = []; tops = []; curve = []; trades = []; sold = {}; expo = []; turn = 0.0; last = None
    def dead(s, i): return all(isn(s['c'][k]) for k in range(i, min(i + 60, X.nd)))
    for i in range(i0, i1 + 1):
        left = {}
        for key, (fr, why) in sells.items():
            if key not in pos: continue
            s = st[key[1]]; px = s['o'][i]; pc = s['cf'][i - 1]; p = pos[key]
            if isn(px):
                if dead(s, i): px = pc; fr = 1.0; why = '下市'
                else: left[key] = (fr, why); continue
            elif px <= pc * .905: left[key] = (fr, why); continue
            v = p['sh'] * fr * px * (1 - SELL); cash += v; p['got'] += v; turn += v / curve[-1]
            if fr >= .999:
                del pos[key]; sold[key] = i
                trades.append(dict(ret=p['got'] / p['cost'] - 1, days=i - p['i'], code=key[1], d=X.dates[p['i']], why=why, k=key[0]))
            else: p['sh'] *= 1 - fr
        sells = left
        eq0 = curve[-1] if curve else 1.0
        def buy(key, amt, full):
            nonlocal cash, turn
            s = st[key[1]]; px = s['o'][i]; pc = s['cf'][i - 1]
            if isn(px) or px >= pc * 1.095: return
            a = min(amt, cash)
            if a < full * .5 or a <= 1e-6: return
            cash -= a; sh = a / (px * (1 + BUY)); turn += a / eq0
            if key in pos:
                p = pos[key]; p['px'] = (p['px'] * p['sh'] + px * sh) / (p['sh'] + sh); p['sh'] += sh; p['cost'] += a
            else: pos[key] = dict(sh=sh, px=px, hi=px, i=i, cost=a, got=0.0)
        for key, amt in tops:
            if key in pos and key not in sells: buy(key, amt, 0)
        for k, cd in buys:
            if (k, cd) in pos or sum(1 for q in pos if q[0] == k) >= sl[k]['K'] or sum(1 for q in pos if q[1] == cd) >= 2: continue
            t = eq0 * w[k] / sl[k]['K']; have = sum(p['sh'] * st[cd]['cf'][i - 1] for q, p in pos.items() if q[1] == cd)
            if len(sl) > 1: t = min(t, max(eq0 * .12 - have, 0))
            buy((k, cd), t, t)
        val = sum(p['sh'] * st[q[1]]['cf'][i] for q, p in pos.items()); eq = cash + val; curve.append(eq); expo.append(val / eq)
        w = W[X.state[i]]; buys = []; tops = []
        if i >= i1: break
        for k, S in enumerate(sl):
            mine = [q for q in pos if q[0] == k]
            for q in mine:
                p = pos[q]; c = st[q[1]]['c'][i]
                if isn(c):
                    if dead(st[q[1]], i): sells[q] = (1.0, '下市')
                    continue
                p['hi'] = max(p['hi'], c); why = S['exit'] and S['exit'](X, q[1], i, p)
                if why: sells[q] = (1.0, why)
            if last and w[k] < last[k]:
                for q in mine:
                    if q not in sells or sells[q][0] < 1: sells[q] = (1 - w[k] / last[k], '盤勢減碼')
            elif last and last[k] and w[k] > last[k]:
                tops += [(q, pos[q]['sh'] * st[q[1]]['cf'][i] * (w[k] / last[k] - 1)) for q in mine if q not in sells]
            chk = S['days'] is None or i in S['days']
            if not chk: continue
            held = {q[1] for q in mine}
            nfree = S['K'] - sum(1 for q in mine if not (q in sells and sells[q][0] >= .999))
            if S['days'] is None and (nfree <= 0 or not w[k]): continue
            q_, rk = S['check'](i, held)
            if rk is not None:
                for q in mine:
                    r = rk.get(q[1], 999); pos[q]['rank'] = r
                    if r > S.get('keep', 20) and not (q in sells and sells[q][0] >= .999): sells[q] = (1.0, '換股'); nfree += 1
            if S.get('resize') and w[k]:
                t = eq * w[k] / S['K']
                for q in mine:
                    if q in sells: continue
                    v = pos[q]['sh'] * st[q[1]]['cf'][i]
                    if v > t * 1.2: sells[q] = (1 - t / v, '月調整')
                    elif v < t * .8: tops.append((q, t - v))
            if w[k]:
                buys += [(k, cd) for cd in q_ if cd not in held and i - sold.get((k, cd), -999) >= S.get('cool', 0)][:max(nfree, 0)]
        last = w
    for q, p in pos.items():
        trades.append(dict(ret=(p['got'] + p['sh'] * st[q[1]]['cf'][i1] * (1 - SELL)) / p['cost'] - 1, days=i1 - p['i'], code=q[1], d=X.dates[p['i']], why='持有中', k=q[0]))
    return curve, trades, sum(expo) / len(expo), turn / (len(curve) / 245)


def cm(c):
    a = E.stats(c); return f"{a['cagr']*100:5.1f}%/{a['mdd']*100:4.0f}%"


def sensitivity(X, i0, i1, one, show):
    print('--- 參數敏感度（一次只改一個）')
    for nm, mk, w, vs in (
        ('S1-Lite', lambda **k: S1(X, False, **k), .6, [dict(y3=.08), dict(y3=.16), dict(stop=.10), dict(stop=.15), dict(ma='m100'), dict(ma='m150')]),
        ('S2', lambda **k: S2(X, **k), .25, [dict(lo=.06, hi=.12), dict(lo=.10, hi=.20), dict(stop=.06), dict(stop=.10), dict(tmax=30), dict(tmax=60)]),
        ('S3', lambda **k: S3(X, i0, **k), .8, [dict(vol=.35), dict(vol=.55), dict(ma='m100'), dict(ma='m150'), dict(step=30), dict(step=40)]),
        ('S4', lambda **k: S4(X, i0, **k), .5, [dict(rs=.05), dict(rs=.15), dict(stop=.08), dict(stop=.12), dict(step=30), dict(step=40)])):
        for v in vs: show(f'{nm} {v}', sim(X, i0, i1, [mk(**v)], one(1, w)), detail=False)


def main(part='all'):
    X = E.Ctx(); prepare(X); i0, i1 = 250, X.nd - 1; D = X.dates
    cut = lambda d: max(i for i, x in enumerate(D) if x <= d) - i0
    a, b = cut('2020-12-31'), cut('2023-12-31')
    from collections import Counter
    n = Counter(X.state[i0:]); print('期間', D[i0], D[i1], '盤勢天數 多/盤/空', n[0], n[1], n[2], flush=True)
    for y in range(2017, 2027):
        z = Counter(X.state[i] for i in range(i0, X.nd) if D[i][:4] == str(y)); print(y, [z[k] for k in range(3)], end='；')
    print()
    out = {}
    def show(name, r, off=0, detail=True):
        c, t, ex, tn = r; out[name] = c
        seg = f"{cm(c[:a+1])} | {cm(c[a:b+1])} | {cm(c[b:])}" if not off else ' '.join(['(部分期間)'])
        line = f"{name:22s} {seg} | 全 {cm(c)}"
        if detail and t:
            W = [x['ret'] for x in t if x['ret'] > 0]; L = [x['ret'] for x in t if x['ret'] <= 0]; tot = sum(W) + sum(L); top = sum(sorted(W)[-5:])
            line += f" | {len(t)}筆 勝{len(W)/len(t):.0%} 賺{sum(W)/max(len(W),1):+.1%} 賠{sum(L)/max(len(L),1):+.1%} PF{sum(W)/max(-sum(L),1e-9):.2f} 持{sum(x['days'] for x in t)/len(t):.0f}天 曝險{ex:.0%} 換手{tn:.1f} 前5筆占{top/tot if tot>0 else float('nan'):.0%}"
            line += '\n      ' + ' '.join(f'{k}{v}' for k, v in Counter(x['why'] for x in t).most_common())
        print(line, flush=True)
    one = lambda x, y, z=0: {BULL: [x], SIDE: [y], BEAR: [z]}
    sens = part in ('all', 'sens')
    if part == 'sens': return sensitivity(X, i0, i1, one, show)
    print('欄位：2017-20 | 2021-23 | 2024-26 | 全期（年化/最大跌幅）')
    e = E.etf_curve(X, i0, i1); show('0050', (e, None, 1, 0))
    show('S0 月頻多因子', sim(X, i0, i1, [S0(X)], one(1, 1, 1)))
    show('S1-Lite(無季報)', sim(X, i0, i1, [S1(X, False)], one(1, .6)))
    show('S2 強勢回檔', sim(X, i0, i1, [S2(X)], one(1, .25)))
    show('S3 低波動趨勢', sim(X, i0, i1, [S3(X, i0)], one(1, .8)))
    show('S4 相對強弱', sim(X, i0, i1, [S4(X, i0)], one(1, .5)))
    W5 = {BULL: [.30, .25, .20, .25], SIDE: [.15, .05, .20, .10], BEAR: [0, 0, 0, 0]}
    show('S5 整合(S1用Lite)', sim(X, i0, i1, [S1(X, False), S2(X), S3(X, i0), S4(X, i0)], W5))
    show('S5 空頭留20%S3', sim(X, i0, i1, [S1(X, False), S2(X), S3(X, i0), S4(X, i0)], {**W5, BEAR: [0, 0, .2, 0]}))
    print('--- 不做盤勢控管（永遠 100%）')
    for nm, S in (('S1-Lite', S1(X, False)), ('S2', S2(X)), ('S3', S3(X, i0)), ('S4', S4(X, i0))): show(nm + ' 無控管', sim(X, i0, i1, [S], one(1, 1, 1)), detail=False)
    print('--- S0 搭配各半（每月調整）')
    dts = D[i0:i1 + 1]
    for nm in ('0050', 'S1-Lite(無季報)', 'S2 強勢回檔', 'S3 低波動趨勢', 'S4 相對強弱', 'S5 整合(S1用Lite)', 'S1-Lite 無控管', 'S2 無控管', 'S3 無控管', 'S4 無控管'):
        show('S0+' + nm, (E.mix(out, {'S0 月頻多因子': .5, nm: .5}, dts, i0), None, 0, 0))
    print('--- 月報酬相關係數（對 S0 / 0050）')
    me = [k for k in range(1, len(dts)) if k == len(dts) - 1 or dts[k][:7] != dts[k + 1][:7]]
    def mr(c): return [c[me[k]] / c[me[k - 1]] - 1 for k in range(1, len(me))]
    def corr(x, y):
        mx, my = sum(x) / len(x), sum(y) / len(y); return sum((p - mx) * (q - my) for p, q in zip(x, y)) / math.sqrt(sum((p - mx) ** 2 for p in x) * sum((q - my) ** 2 for q in y))
    for nm in ('S1-Lite 無控管', 'S2 無控管', 'S3 無控管', 'S4 無控管', 'S2 強勢回檔'): print(nm, f"{corr(mr(out[nm]), mr(out['S0 月頻多因子'])):.2f} / {corr(mr(out[nm]), mr(e)):.2f}")
    print('--- S1 完整版（含季報，從第一個可用日起）與同期間對照')
    j0 = next(i for i in range(X.nd) if X.qt[i]); print('起始', D[j0])
    r = sim(X, j0, i1, [S1(X, True)], one(1, .6)); show('S1 完整', r, 1); show('S1 完整 無控管', sim(X, j0, i1, [S1(X, True)], one(1, 1, 1)), 1, False)
    show('S1-Lite 同期', sim(X, j0, i1, [S1(X, False)], one(1, .6)), 1, False); show('S0 同期', sim(X, j0, i1, [S0(X)], one(1, 1, 1)), 1, False); show('0050 同期', (E.etf_curve(X, j0, i1), None, 1, 0), 1)
    if sens: sensitivity(X, i0, i1, one, show)
    json.dump({'dates': dts, 'curves': {k: v for k, v in out.items() if len(v) == len(dts)}}, open(os.path.join(RS, 'copilot.json'), 'w'))


if __name__ == '__main__':
    main(*sys.argv[1:2])
