"""研究：ChatGPT 提出的 4 套策略（A 獲利品質、B 趨勢回檔、C 均值回歸、D 跌深反轉）＋依盤勢整合。
單一帳戶逐日模擬；收盤算訊號、隔天開盤成交；ATR 風險部位（每檔風險 0.5% 總資產）；含成本、漲跌停、停牌、下市。
解讀：①A 出場後同一季不再買回 ②B「重新站回」＝昨天收盤 ≤ MA20、今天 > MA20 ③A 沒寫初始停損，部位用移動停利的 3ATR 算
     ④水位超過上限 1.1 倍才減碼，從帳面最差的賣起；B、D 單獨測時空頭只停止新買（規格寫依出場規則退出）
用法：python scripts/research_chatgpt.py [base|sensA|sensB|sensC|sensD|stress]（可分開同時跑）
"""
import json, os, sys
from collections import Counter
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import research_engine as E
import research_copilot as RC
import research_five as F
from research_engine import isn, sma, RS, ROOT

BULL, SIDE, BEAR = 0, 1, 2


def prepare(X):
    RC.prepare(X); nd = X.nd
    for s in X.st.values():
        c = s['c']; s['atr'] = F.atr(s['h'], s['l'], c); s['r2'] = F.rsi(c, 2); s['r14'] = F.rsi(c, 14); s['sd20'] = F.std(c, 20)
    tw = X.tw; m60, m120 = sma(tw, 60), sma(tw, 120)
    def us(n):
        r = json.load(open(os.path.join(RS, 'macro', n + '.json'))); return [x[0] for x in r], [x[1] for x in r]
    ser = {n: us(n) for n in ('sox', 'spx', 'vix')}; k = dict.fromkeys(ser, -1); X.mk = [SIDE] * nd; X.al = [False] * nd
    for i, d in enumerate(X.dates):
        for n, (ds, _) in ser.items():
            while k[n] + 1 < len(ds) and ds[k[n] + 1] < d: k[n] += 1
        low = lambda n: ser[n][1][k[n]] < sum(ser[n][1][k[n] - 49:k[n] + 1]) / 50
        X.al[i] = ser['vix'][1][k['vix']] > 30 or (low('spx') and low('sox'))
        if isn(m120[i]): continue
        L = [s for cd, s in X.st.items() if cd != '0050' and s['a20'][i] >= 1e7 and not isn(s['c'][i])]
        b = sum(1 for s in L if s['c'][i] > s['m60'][i]) / max(len(L), 1)
        X.mk[i] = BEAR if (tw[i] < m120[i] and m60[i] < m120[i]) or b < .35 else BULL if tw[i] > m120[i] and m60[i] > m120[i] and b >= .55 else SIDE
    # 季報：每天可用的（單季 EPS, 營業利益, 營益率, 毛利率）與去年同季
    Q = {f[:6]: json.load(open(os.path.join(ROOT, 'data', 'fund', 'income', f), encoding='utf-8'))['d'] for f in os.listdir(os.path.join(ROOT, 'data', 'fund', 'income'))}
    sq = {}
    for q, d in Q.items():
        y, n = int(q[:4]), int(q[5]); pv = Q.get(f'{y}Q{n - 1}', {}); o = {}
        for cd, v in d.items():
            a = [v[0], v[1], v[2], v[6]]
            if n > 1:
                p = pv.get(cd)
                if not p: continue
                p = [p[0], p[1], p[2], p[6]]
                if None in a or None in p: continue
                a = [x - z for x, z in zip(a, p)]
            if None in a or a[0] <= 0: continue
            o[cd] = (a[3], a[2], a[2] / a[0], a[1] / a[0])
        sq[q] = o
    ef = sorted((f'{int(q[:4]) + (q[5] == "4")}-' + {'1': '05-16', '2': '08-15', '3': '11-15', '4': '04-01'}[q[5]], q) for q in sq)
    X.fq = [None] * nd; j = -1
    for i, d in enumerate(X.dates):
        while j + 1 < len(ef) and ef[j + 1][0] <= d: j += 1
        if j >= 0:
            q = ef[j][1]; ly = f'{int(q[:4]) - 1}{q[4:]}'
            if ly in sq: X.fq[i] = (q, sq[q], sq[ly])


def scan(X, i0, f):
    """逐檔算訊號 → 每天的候選名單（排序好）"""
    out = [[] for _ in range(X.nd)]
    for cd in X.codes:
        s = X.st[cd]
        for i in range(i0, X.nd):
            if s['a20'][i] >= LIQ and s['cnt'][i] >= 120 and not isn(s['c'][i]):
                k = f(cd, s, i)
                if k is not None: out[i].append((k, cd))
    return [[cd for _, cd in sorted(x)] for x in out]


LIQ = 5e7


def A(X, i0, eps=.20, op=.15, opm=.01, tr=3, ma=False, once=True):
    def good(cd, i):
        if not X.fq[i]: return None
        q, a, b = X.fq[i]; a, b = a.get(cd), b.get(cd)
        if not a or not b or b[0] <= 0 or b[1] <= 0 or a[0] <= 0 or a[1] <= 0: return None
        if a[0] / b[0] - 1 < eps or a[1] / b[1] - 1 < op or a[2] - b[2] < opm or a[3] - b[3] < -.015: return None
        return (-(a[2] - b[2]), -(a[0] / b[0]))
    def f(cd, s, i):
        g = good(cd, i)
        return None if g is None or (ma and not s['c'][i] > s['m120'][i]) else g + (-s['a20'][i],)
    def ex(cd, s, i, p):
        c = s['c'][i]
        if X.fq[i] and X.fq[i][0] != p['q'] and good(cd, i) is None: return '季報轉弱'
        if all(s['c'][k] < s['m120'][k] for k in range(i - 2, i + 1)): return '跌破均線'
        if c < p['hi'] - tr * s['atr'][i]: return '移動停利'
        if i - p['i'] >= 126 and i - p['hd'] >= 60 and c < p['px']: return '時間'
    return dict(n='A', K=10, cap=.10, m=3, cand=scan(X, i0, f), ex=ex, once=once)


def B(X, i0, m=('m20', 'm60', 'm120'), win=5, lo=40, hi=65, stop=2.5):
    a, b, l = m
    def f(cd, s, i):
        c = s['c'][i]; x = s[a][i]
        if not (x > s[b][i] > s[l][i] and s[b][i] > s[b][i - 20] and c > s[b][i] and x < c <= x * 1.03 and s['c'][i - 1] <= s[a][i - 1]): return None
        if not (lo <= s['r14'][i] <= hi and c / s['cf'][i - 20] - 1 <= .15 and any(s['c'][k] < s[a][k] for k in range(i - win, i))): return None
        return (c / x, -s[b][i] / s[b][i - 20], -s['a20'][i])
    def ex(cd, s, i, p):
        c = s['c'][i]; t = s['atr'][i]
        if c < p['px'] - stop * p['a']: return '停損'
        if c < p['hi'] - 3 * t: return '移動停利'
        if c < s[b][i] and s['c'][i - 1] < s[b][i - 1]: return '趨勢破壞'
        if i - p['i'] >= 40 and i - p['hd'] >= 20 and c < p['px'] * 1.02: return '時間'
    return dict(n='B', K=8, cap=.10, m=stop, cand=scan(X, i0, f), ex=ex)


def C(X, i0, r=5, bb=2, drop=.05, days=8, stop=1.8):
    def f(cd, s, i):
        c = s['c'][i]
        if X.mk[i] != SIDE or not (s['m60'][i] > s['m120'][i] and c > s['m120'][i] and s['r2'][i] <= r and c <= s['m20'][i] - bb * s['sd20'][i]): return None
        if not (c / s['cf'][i - 5] - 1 <= -drop and s['atr'][i] / c <= .065): return None
        return (s['r2'][i], s['atr'][i] / c, -s['a20'][i])
    def ex(cd, s, i, p):
        c = s['c'][i]
        if c < p['px'] - stop * p['a']: return '停損'
        if c > s['m10'][i] or s['r2'][i] >= 60: return '回歸'
        if i - p['i'] >= days - 1: return '時間'
        if X.mk[i] == BEAR: return '市場轉空'
    return dict(n='C', K=6, cap=.05, m=stop, cand=scan(X, i0, f), ex=ex)


def Dd(X, i0, dd=.20, m='m60', stop=3, days=60, formula=True):
    def f(cd, s, i):
        c = s['c'][i]
        if not (s['m20'][i] > s[m][i] and s['m20'][i - 1] <= s[m][i - 1] and c > s[m][i] and c > s['m120'][i] and s[m][i] >= s[m][i - 20] * .995 and c / s['cf'][i - 20] - 1 <= .15): return None
        h = max(s['cf'][i - 119:i + 1])
        if (h / c - 1 if formula else 1 - c / h) < dd: return None
        return (-(s['m20'][i] - s[m][i]) / s['atr'][i], -s[m][i] / s[m][i - 20], -s['a20'][i])
    def ex(cd, s, i, p):
        c = s['c'][i]
        if c < p['px'] - stop * p['a']: return '停損'
        if c < p['hi'] - 3 * s['atr'][i]: return '移動停利'
        if s['m20'][i] < s[m][i] and s['m20'][i - 1] < s[m][i - 1]: return '反轉失敗'
        if i - p['i'] >= days and c <= p['px']: return '時間'
    return dict(n='D', K=6, cap=.08, m=stop, cand=scan(X, i0, f), ex=ex)


def sim(X, i0, i1, S, W, total=None, alarm=False, extra=0.0, maxn=20):
    """S 依同股優先順序排列；W[策略][盤勢]＝該策略資金上限；total[盤勢]＝整體上限（超過就減碼）"""
    st = X.st; buy, sell = E.BUY + extra, E.SELL + extra; cash = 1.0; pos = {}; out = {}; orders = []; curve = []; T = []; expo = []; turn = 0.0; gone = {}
    dead = lambda s, i: all(isn(s['c'][k]) for k in range(i, min(i + 60, X.nd)))
    for i in range(i0, i1 + 1):
        left = {}
        for cd, (fr, why) in out.items():
            if cd not in pos: continue
            s = st[cd]; px = s['o'][i]; pc = s['cf'][i - 1]; p = pos[cd]
            if isn(px):
                if dead(s, i): px = pc; fr = 1.0; why = '下市'
                else: left[cd] = (fr, why); continue
            elif px <= pc * .905: left[cd] = (fr, why); continue
            v = p['sh'] * fr * px * (1 - sell); cash += v; p['got'] += v; turn += v / curve[-1]
            if fr > .999:
                T.append(dict(ret=p['got'] / p['cost'] - 1, days=i - p['i'], code=cd, d=X.dates[p['i']], why=why, n=p['n'], mk=p['mk'])); gone[(p['n'], cd)] = p['q']; del pos[cd]
            else: p['sh'] *= 1 - fr
        out = left; eq = curve[-1] if curve else 1.0
        for n, cd, amt, mk in orders:
            s = st[cd]; px = s['o'][i]
            if cd in pos or isn(px) or px >= s['cf'][i - 1] * 1.095: continue
            a = min(amt, cash)
            if a < amt * .5 or a <= 1e-9: continue
            cash -= a; turn += a / eq; pos[cd] = dict(n=n, sh=a / (px * (1 + buy)), px=px, hi=px, hd=i, i=i, cost=a, got=0.0, a=s['atr'][i - 1], q=X.fq[i - 1] and X.fq[i - 1][0], mk=mk)
        val = {cd: p['sh'] * st[cd]['cf'][i] for cd, p in pos.items()}; eq = cash + sum(val.values()); curve.append(eq); expo.append(1 - cash / eq); orders = []
        if i >= i1: break
        mk = X.mk[i]
        for cd, p in pos.items():
            s = st[cd]; c = s['c'][i]
            if isn(c):
                if dead(s, i): out[cd] = (1.0, '下市')
                continue
            if c > p['hi']: p['hi'] = c; p['hd'] = i
            why = next(x for x in S if x['n'] == p['n'])['ex'](cd, s, i, p)
            if why: out[cd] = (1.0, why)
            elif p['n'] == 'A' and X.fq[i]: p['q'] = X.fq[i][0]
        al = alarm and X.al[i]; tcap = total[mk] if total else 1.0
        if al: tcap = min(tcap, .25)
        keep = {cd: v for cd, v in val.items() if not (cd in out and out[cd][0] > .999)}; tot = sum(keep.values())
        if tot > tcap * eq * 1.1:
            for cd in sorted(keep, key=lambda c: ('CDBA'.index(pos[c]['n']), st[c]['cf'][i] / pos[c]['px'])):
                over = tot - tcap * eq
                if over <= 0: break
                v = keep[cd]; fr = min(1.0, over / v); fr = 1.0 if fr > .8 else fr
                out[cd] = (fr, '水位減碼'); tot -= v * fr; keep[cd] = v * (1 - fr)
        cnt = Counter(pos[c]['n'] for c in keep if keep[c] > 0); used = Counter()
        for c, v in keep.items(): used[pos[c]['n']] += v
        taken = set(pos); nn = sum(cnt.values())
        for x in S:
            n = x['n']
            if al and n in 'CD': continue
            room = min(W[n][mk] * eq - used[n], tcap * eq - tot)
            for cd in x['cand'][i]:
                if cnt[n] >= x['K'] or nn >= maxn or room <= .005 * eq: break
                if cd in taken or (x.get('once') and gone.get((n, cd)) == (X.fq[i] and X.fq[i][0])): continue
                s = st[cd]; a = min(eq * x['cap'], eq * .005 / (s['atr'][i] * x['m']) * s['c'][i], room)
                orders.append((n, cd, a, mk)); taken.add(cd); cnt[n] += 1; nn += 1; room -= a; tot += a
    for cd, p in pos.items(): T.append(dict(ret=(p['got'] + p['sh'] * st[cd]['cf'][i1] * (1 - sell)) / p['cost'] - 1, days=i1 - p['i'], code=cd, d=X.dates[p['i']], why='持有中', n=p['n'], mk=p['mk']))
    return curve, T, sum(expo) / len(expo), turn / (len(curve) / 245)


SOLO = {'A': [.80, .40, .05], 'B': [.80, .35, 0], 'C': [0, .30, 0], 'D': [.50, .25, 0]}
MIX = {'A': [.30, .15, .05], 'B': [.35, .10, 0], 'C': [0, .15, 0], 'D': [.20, .05, 0]}
FULL = {k: [1, 1, 1] for k in 'ABCD'}


def main(part='base'):
    global LIQ
    X = E.Ctx(); prepare(X); i0, i1 = 250, X.nd - 1; D = X.dates; cut = lambda d: max(i for i, x in enumerate(D) if x <= d)
    jA = next(i for i in range(X.nd) if X.fq[i]); mkA = lambda **k: A(X, jA, **k)
    def show(nm, r, s=i0, detail=True):
        c, t, ex, tn = r; segs = [(s, cut('2020-12-31')), (cut('2020-12-31'), cut('2023-12-31')), (cut('2023-12-31'), i1)] if s == i0 else [(s, cut('2023-12-31')), (cut('2023-12-31'), cut('2024-12-31')), (cut('2024-12-31'), i1)]
        L = f"{nm:26s} " + ' | '.join(RC.cm(c[a - s:b - s + 1]) for a, b in segs) + f" | 全 {RC.cm(c)}"
        if t:
            W = [x['ret'] for x in t if x['ret'] > 0]; Z = [x['ret'] for x in t if x['ret'] <= 0]; tot = sum(W) + sum(Z)
            L += f" | {len(t)}筆 勝{len(W)/len(t):.0%} 賺{sum(W)/max(len(W),1):+.1%} 賠{sum(Z)/max(len(Z),1):+.1%} PF{sum(W)/max(-sum(Z),1e-9):.2f} 持{sum(x['days'] for x in t)/len(t):.0f}天 曝險{ex:.0%} 換手{tn:.1f}"
            if detail: L += f" 前5筆占{sum(sorted(W)[-5:])/tot if tot>0 else float('nan'):.0%}\n      " + ' '.join(f'{k}{v}' for k, v in Counter(x['why'] for x in t).most_common())
        print(L, flush=True)
    solo = lambda x, s=i0, W=SOLO, **k: sim(X, s, i1, [x], W, total=SOLO['A'] if x['n'] == 'A' and W is SOLO else None, **k)
    if part == 'base':
        n = Counter(X.mk[i0:]); print('盤勢天數 多/盤/空', n[0], n[1], n[2], '警報', sum(X.al[i0:]), '｜切換次數', sum(1 for i in range(i0 + 1, X.nd) if X.mk[i] != X.mk[i - 1]), '｜A 起始', D[jA])
        R = json.load(open(os.path.join(RS, 'copilot.json'))); cv = R['curves']; assert R['dates'] == D[i0:]
        print('欄位：2017-20 | 2021-23 | 2024-26 | 全期'); s0 = cv['S0 月頻多因子']
        show('0050', (cv['0050'], None, 1, 0)); show('策略4', (s0, None, 1, 0))
        a, b, c, d = mkA(), B(X, i0), C(X, i0), Dd(X, i0); d2 = Dd(X, i0, formula=False); a2 = mkA(ma=True)
        out = {}
        for nm, x in (('B 趨勢回檔', b), ('C 均值回歸', c), ('D 反轉(照公式)', d), ('D 反轉(照文字)', d2)): out[nm] = solo(x); show(nm, out[nm]); print('      訊號數', sum(map(len, x['cand'])))
        for nm, x in (('B 不管盤勢', b), ('D 不管盤勢', d)): out[nm] = solo(x, W=FULL); show(nm, out[nm], detail=False)
        for nm, S in (('整合 A+B+C+D', [a, d, b, c]), ('整合 A+B+D', [a, d, b])):
            out[nm] = sim(X, i0, i1, S, MIX, [.85, .45, .05], True); show(nm, out[nm])
        t = out['整合 A+B+C+D'][1]
        for k in 'ABCD':
            z = [x['ret'] for x in t if x['n'] == k]; print('      ', k, len(z), '筆 平均', f"{sum(z)/max(len(z),1):+.2%}", end=' ')
        print(); show('整合(不設美股警報)', sim(X, i0, i1, [a, d, b, c], MIX, [.85, .45, .05]), detail=False)
        print('策略4 搭配各半'); 
        for nm in ('B 趨勢回檔', 'D 反轉(照公式)', '整合 A+B+C+D'): show('策略4+' + nm, (E.mix({'a': s0, 'b': out[nm][0]}, {'a': .5, 'b': .5}, D[i0:], i0), None, 0, 0))
        print('--- A（2022-05 起）：2022-23 | 2024 | 2025-26 | 全期')
        r0 = RC.sim(X, jA, i1, [RC.S0(X)], {k: [1] for k in range(3)}); z = E.etf_curve(X, jA, i1)
        show('0050 同期', (z, None, 1, 0), jA); show('策略4 同期', (r0[0], None, 1, 0), jA)
        for nm, x in (('A 獲利品質', a), ('A＋買進須站上120日線', a2)):
            r = solo(x, jA); show(nm, r, jA); show('  不管盤勢', solo(x, jA, FULL), jA, False); show('  策略4+各半', (E.mix({'a': r0[0], 'b': r[0]}, {'a': .5, 'b': .5}, D[jA:], jA), None, 0, 0), jA)
        show('整合 同期', sim(X, jA, i1, [a, d, b, c], MIX, [.85, .45, .05], True), jA, False)
        for k in 'BCD':
            t = {'B': out['B 趨勢回檔'], 'C': out['C 均值回歸'], 'D': out['D 反轉(照公式)']}[k][1]; t.sort(key=lambda x: x['ret'])
            print(k, '最賠', [(x['code'], x['d'], round(x['ret'], 2), x['why']) for x in t[:3]], '最賺', [(x['code'], x['d'], round(x['ret'], 2), x['days']) for x in t[-3:]])
    elif part == 'stress':
        for e in (.0005, .001):
            for nm, x in (('B', B(X, i0)), ('C', C(X, i0)), ('D', Dd(X, i0))): show(f'{nm} 每邊成本+{e:.2%}', solo(x, extra=e), detail=False)
            show(f'A 每邊成本+{e:.2%}', solo(mkA(), jA, extra=e), jA, False)
        for q in (3e7, 8e7):
            LIQ = q
            for nm, x in (('B', B(X, i0)), ('C', C(X, i0)), ('D', Dd(X, i0))): show(f'{nm} 流動性{q/1e4:.0f}萬', solo(x), detail=False)
            show(f'A 流動性{q/1e4:.0f}萬', solo(mkA(), jA), jA, False)
    else:
        V = {'A': (mkA, [dict(eps=.15), dict(eps=.25), dict(op=.10), dict(op=.20), dict(opm=.005), dict(opm=.015), dict(tr=2.5), dict(tr=3.5), dict(once=False), dict(once=False, ma=True)]),
             'B': (lambda **k: B(X, i0, **k), [dict(m=('m20', 'm50', 'm100')), dict(win=3), dict(win=8), dict(lo=35, hi=60), dict(lo=45, hi=70), dict(stop=2), dict(stop=3)]),
             'C': (lambda **k: C(X, i0, **k), [dict(r=3), dict(r=8), dict(bb=1.8), dict(bb=2.2), dict(drop=.04), dict(drop=.07), dict(days=5), dict(days=10), dict(stop=1.5), dict(stop=2)]),
             'D': (lambda **k: Dd(X, i0, **k), [dict(dd=.15), dict(dd=.25), dict(m='m50'), dict(stop=2.5), dict(stop=3.5), dict(days=40), dict(days=80)])}[part[-1]]
        for v in V[1]: show(f'{part[-1]} {v}', solo(V[0](**v), jA if part[-1] == 'A' else i0), jA if part[-1] == 'A' else i0, False)


if __name__ == '__main__':
    main(*sys.argv[1:2])
