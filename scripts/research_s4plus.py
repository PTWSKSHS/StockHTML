"""研究：策略 4（月頻多因子）改良。每個改法一次只改一處，用 5 種換股日（11 日後第 0/3/6/9/12 個交易日）各跑一次取平均。
只用 2017-2020 挑，2021-2026 驗證。原版＝單月營收年增 35%＋60 日漲幅 35%＋低波動 30%，10 檔等權、名次 15 內續抱。
用法：python scripts/research_s4plus.py [factor|port|risk|quarter|combo|near|check]（可分開同時跑）
"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import research_engine as E
import research_gemini as G
from research_engine import isn

OFF = (0, 3, 6, 9, 12)
BASE = dict(w=dict(y1=.35, m60=.35, lv=.30), K=10, keep=15, wt='eq', stop=None, trail=None, filt=None, liq=3e7, resize=False)


class Lab:
    def __init__(self):
        self.X = X = E.Ctx(); G.prepare(X); self.mem = {}; self.rk = {}
        self.jq = next(i for i in range(X.nd) if X.fq[i]); m0 = sorted(X.month)
        self.days = {o: {i + o for i in m0 if i + o < X.nd} for o in OFF}

    def feats(self, i):
        """第 i 天收盤時已知的特徵"""
        if i in self.mem: return self.mem[i]
        X = self.X; out = {}
        for cd in X.codes:
            s = X.st[cd]; c = s['c'][i]
            if isn(s['a20'][i]) or s['a20'][i] < 3e7 or isn(c) or isn(s['cf'][i - 60]) or not X.rev[i]: continue
            y1 = X.rev[i][0].get(cd)
            if y1 is None: continue
            y = X.y[i].get(cd) or (None, None, None); cf = s['cf']; f = dict(y1=y1, m60=c / cf[i - 60] - 1, lv=-s['sd'][i], a20=s['a20'][i])
            f['y3'] = y[1]; f['ytd'] = y[2]; f['acc'] = None if y[1] is None else y1 - y[1]
            f['m120'] = None if isn(cf[i - 120]) else c / cf[i - 120] - 1
            f['m120s'] = None if isn(cf[i - 120]) else cf[i - 20] / cf[i - 120] - 1
            f['sh'] = f['m60'] / max(s['sd'][i], .1); w = [x for x in cf[i - 249:i + 1] if not isn(x)]; f['hi'] = c / max(w) - 1
            f['inst'] = (s['ci'][i + 1] - s['ci'][i - 19]) / max(s['cv'][i + 1] - s['cv'][i - 19], 1); f['m20'] = c / cf[i - 20] - 1
            f['t60'] = not isn(s['m60'][i]) and c > s['m60'][i]; f['t120'] = not isn(s['m120'][i]) and c > s['m120'][i]
            if X.fq[i]:
                q, l, p = (z.get(cd) for z in X.fq[i])
                if q and l: f['opm'] = q[2]; f['dop'] = q[2] - l[2]; f['dgm'] = q[1] - l[1]; f['eps'] = q[0]; f['epsg'] = q[0] - l[0]; f['dq'] = q[2] - p[2] if p else None
            out[cd] = f
        self.mem[i] = out; return out

    def rank(self, i, w, liq):
        k = (i, tuple(sorted(w.items())), liq)
        if k in self.rk: return self.rk[k]
        F = {c: f for c, f in self.feats(i).items() if f['a20'] >= liq}; n = max(len(F) - 1, 1); sc = dict.fromkeys(F, 0.0)
        for col, a in w.items():
            v = sorted(F, key=lambda c: (F[c].get(col) if F[c].get(col) is not None else -9e9))
            for j, c in enumerate(v): sc[c] += a * (j / n if F[c].get(col) is not None else .5)
        self.rk[k] = sorted(sc, key=lambda c: -sc[c]); return self.rk[k]

    def run(self, i0, i1, o, extra=0.0, **kw):
        c = {**BASE, **kw}; X = self.X; st = X.st; K = c['K']; cash = 1.0; pos = {}; out = {}; buys = []; curve = []; T = []; turn = 0.0
        dead = lambda s, i: all(isn(s['c'][k]) for k in range(i, min(i + 60, X.nd)))
        for i in range(i0, i1 + 1):
            left = {}
            for cd, fr in out.items():
                if cd not in pos: continue
                s = st[cd]; px = s['o'][i]; pc = s['cf'][i - 1]; p = pos[cd]
                if isn(px):
                    if dead(s, i): px = pc; fr = 1.0
                    else: left[cd] = fr; continue
                elif px <= pc * .905: left[cd] = fr; continue
                v = p['sh'] * fr * px * (1 - E.SELL - extra); cash += v; p['got'] += v; turn += v / curve[-1]
                if fr > .999: T.append((p['got'] / p['cost'] - 1, i - p['i'], cd, X.dates[p['i']])); del pos[cd]
                else: p['sh'] *= 1 - fr
            out = left
            for cd, amt in buys:
                s = st[cd]; px = s['o'][i]
                if isn(px) or px >= s['cf'][i - 1] * 1.095: continue
                a = min(amt, cash)
                if a < amt * .5 or a <= 0: continue
                cash -= a; turn += a / curve[-1]; sh = a / (px * (1 + E.BUY + extra))
                if cd in pos: pos[cd]['sh'] += sh; pos[cd]['cost'] += a
                else: pos[cd] = dict(sh=sh, px=px, hi=px, i=i, cost=a, got=0.0)
            buys = []; eq = cash + sum(p['sh'] * st[cd]['cf'][i] for cd, p in pos.items()); curve.append(eq)
            if i >= i1: break
            for cd, p in pos.items():
                s = st[cd]; x = s['c'][i]
                if isn(x):
                    if dead(s, i): out[cd] = 1.0
                    continue
                p['hi'] = max(p['hi'], x)
                if (c['stop'] and x < p['px'] * (1 - c['stop'])) or (c['trail'] and x < p['hi'] * (1 - c['trail'])): out[cd] = 1.0
            if i not in self.days[o]: continue
            q = self.rank(i, c['w'], c['liq']); F = self.feats(i); top = set(q[:c['keep']])
            for cd in pos:
                if cd not in top: out[cd] = 1.0
            hold = [cd for cd in pos if out.get(cd, 0) < .999]; ok = c['filt'] or (lambda f: True)
            new = [cd for cd in q[:max(60, K * 3)] if cd not in pos and ok(F[cd])][:max(K - len(hold), 0)]
            if c['wt'] == 'iv':
                z = {cd: 1 / max(st[cd]['sd'][i], .15) for cd in hold + new}; t = sum(z.values()); z = {cd: min(v / t, 2 / K) for cd, v in z.items()}
                k = len(z) / K; z = {cd: v * k for cd, v in z.items()}
            else: z = dict.fromkeys(hold + new, 1 / K)
            if c['resize']:
                for cd in hold:
                    v = pos[cd]['sh'] * st[cd]['cf'][i]; t = z[cd] * eq
                    if v > t * 1.25: out[cd] = 1 - t / v
                    elif v < t * .75: buys.append((cd, t - v))
            buys += [(cd, z[cd] * eq) for cd in new]
        T += [(( p['got'] + p['sh'] * st[cd]['cf'][i1] * (1 - E.SELL)) / p['cost'] - 1, i1 - p['i'], cd, X.dates[p['i']]) for cd, p in pos.items()]
        return curve, T, turn / (len(curve) / 245)


def main(part):
    L = Lab(); X = L.X; D = X.dates; i1 = X.nd - 1; cut = max(i for i, d in enumerate(D) if d <= '2020-12-31'); q = part == 'quarter'; i0 = L.jq if q else 250
    if q: cut = max(i for i, d in enumerate(D) if d <= '2024-06-30')
    print(part, D[i0], '切分', D[cut], '｜前段 | 後段 | 全期（5 種換股日平均的年化/最大跌幅）｜勝過原版的換股日數 前/後', flush=True); ref = []
    def show(nm, extra=0.0, **kw):
        R = [L.run(i0, i1, o, extra, **kw) for o in OFF]; S = [[E.stats(c[a - i0:b - i0 + 1]) for a, b in ((i0, cut), (cut, i1), (i0, i1))] for c, _, _ in R]
        if not ref: ref.extend(S)
        av = lambda j, k: sum(s[j][k] for s in S) / len(S); T = [t for r in R for t in r[1]]; won = [sum(s[j]['cagr'] > r[j]['cagr'] for s, r in zip(S, ref)) for j in (0, 1)]
        dl = [av(j, 'cagr') - sum(r[j]['cagr'] for r in ref) / len(ref) for j in (0, 1)]
        print(f"{nm:24s} " + ' | '.join(f"{av(j,'cagr')*100:5.1f}%/{av(j,'mdd')*100:4.0f}%" for j in range(3)) + f" | 差 {dl[0]*100:+.1f} {dl[1]*100:+.1f} 勝{won[0]}/{won[1]} | 全期範圍 {min(s[2]['cagr'] for s in S)*100:.0f}～{max(s[2]['cagr'] for s in S)*100:.0f}% 最差跌幅{min(s[2]['mdd'] for s in S)*100:.0f}% | 勝率{sum(t[0]>0 for t in T)/len(T):.0%} 持{sum(t[1] for t in T)/len(T):.0f}天 換手{sum(r[2] for r in R)/5:.1f}", flush=True)
        return [r[0] for r in R]
    z = E.etf_curve(X, i0, i1); print('0050', ' | '.join(G.RC.cm(z[a - i0:b - i0 + 1]) for a, b in ((i0, cut), (cut, i1), (i0, i1)))); show('原版')
    W = lambda **k: dict(w=k)
    if part == 'factor':
        for nm, w in (('只看營收', dict(y1=1)), ('只看漲幅', dict(m60=1)), ('只看低波動', dict(lv=1)), ('營收改近3月', dict(y3=.35, m60=.35, lv=.3)), ('營收單月+3月', dict(y1=.175, y3=.175, m60=.35, lv=.3)), ('營收今年累計', dict(ytd=.35, m60=.35, lv=.3)),
                      ('漲幅改120日', dict(y1=.35, m120=.35, lv=.3)), ('漲幅60+120日', dict(y1=.35, m60=.175, m120=.175, lv=.3)), ('120日跳過近月', dict(y1=.35, m120s=.35, lv=.3)), ('漲幅改近一年高', dict(y1=.35, hi=.35, lv=.3)), ('漲幅+近高', dict(y1=.35, m60=.175, hi=.175, lv=.3)),
                      ('加營收加速', dict(y1=.25, acc=.15, m60=.35, lv=.25)), ('加法人買超', dict(y1=.3, m60=.3, lv=.25, inst=.15)), ('加短期反轉', dict(y1=.3, m60=.3, lv=.3, m20=-.1)),
                      ('權重 三等分', dict(y1=1/3, m60=1/3, lv=1/3)), ('營收重 50/25/25', dict(y1=.5, m60=.25, lv=.25)), ('漲幅重 25/50/25', dict(y1=.25, m60=.5, lv=.25)), ('低波重 25/25/50', dict(y1=.25, m60=.25, lv=.5)), ('低波輕 40/40/20', dict(y1=.4, m60=.4, lv=.2))): show(nm, w=w)
    elif part == 'port':
        for K, k in ((5, 8), (8, 12), (12, 18), (15, 22), (20, 30)): show(f'{K}檔 續抱{k}名', K=K, keep=k)
        for k in (10, 20, 25, 30, 40): show(f'續抱前{k}名', keep=k)
        show('依波動分配', wt='iv'); show('每月調回等權', resize=True); show('依波動+每月調整', wt='iv', resize=True)
        for l in (5e7, 1e8, 2e8): show(f'成交額>{l/1e8:.1f}億', liq=l)
    elif part == 'risk':
        for s in (.08, .10, .12, .15, .20): show(f'停損{s:.0%}', stop=s)
        for s in (.12, .15, .20, .25): show(f'高點回落{s:.0%}', trail=s)
        for nm, f in (('須在60日線上', lambda f: f['t60']), ('須在120日線上', lambda f: f['t120']), ('營收須正成長', lambda f: f['y1'] > 0), ('近月漲幅<30%', lambda f: f['m20'] < .3), ('近月漲幅<20%', lambda f: f['m20'] < .2), ('法人20日買超', lambda f: f['inst'] > 0), ('營收年增<200%', lambda f: f['y1'] < 2)): show(nm, filt=f)
        show('原版 每邊成本+0.10%', .001)
    elif q:
        g = lambda k, t: (lambda f: f.get(k) is not None and f[k] > t)
        for nm, f in (('EPS>0', g('eps', 0)), ('營益率>0', g('opm', 0)), ('營益率>5%', g('opm', .05)), ('營益率年增', g('dop', 0)), ('毛利率年增', g('dgm', 0)), ('EPS年增', g('epsg', 0)), ('三率概念(毛利+營益+EPS年增)', lambda f: g('dop', 0)(f) and g('dgm', 0)(f) and g('epsg', 0)(f)), ('營益率年增且季增', lambda f: g('dop', 0)(f) and g('dq', 0)(f))): show(nm, filt=f)
        for nm, w in (('加營益率年增15%', dict(y1=.3, m60=.3, lv=.25, dop=.15)), ('加營益率高低15%', dict(y1=.3, m60=.3, lv=.25, opm=.15)), ('加營益率年增25%', dict(y1=.25, m60=.25, lv=.25, dop=.25))): show(nm, w=w)
    M = lambda a=.175, b=.175: dict(y1=.35, m60=a, m120=b, lv=.3); t60 = lambda f: f['t60']; NEW = dict(w=M(), keep=30, filt=t60)
    if part == 'combo':
        for nm, k in (('A 漲幅60+120', dict(w=M())), ('B A+續抱20', dict(w=M(), keep=20)), ('C A+續抱30', dict(w=M(), keep=30)), ('D A+續抱40', dict(w=M(), keep=40)), ('E A+60日線', dict(w=M(), filt=t60)), ('F A+續抱30+60日線', NEW), ('G A+續抱40+60日線', {**NEW, 'keep': 40}),
                      ('H F+每月調回等權', {**NEW, 'resize': True}), ('I F+依波動分配', {**NEW, 'wt': 'iv'})): show(nm, **k)
    elif part == 'near':
        show('F 新版', **NEW); show('F 成本+0.10%', .001, **NEW)
        for a, b in ((.25, .10), (.10, .25)): show(f'F 60/120 權重{a}/{b}', **{**NEW, 'w': M(a, b)})
        for nm, w in (('F 營收30', dict(y1=.30, m60=.2, m120=.2, lv=.3)), ('F 營收40', dict(y1=.40, m60=.15, m120=.15, lv=.3)), ('F 低波25', dict(y1=.35, m60=.2, m120=.2, lv=.25)), ('F 低波35', dict(y1=.35, m60=.15, m120=.15, lv=.35))): show(nm, **{**NEW, 'w': w})
        for K in (8, 12, 15): show(f'F {K}檔', **{**NEW, 'K': K, 'keep': K * 3})
        for l in (5e7, 1e8): show(f'F 成交額>{l/1e8:.1f}億', **{**NEW, 'liq': l})
    elif part == 'check':
        dts = D[i0:]; seg = lambda c: ' | '.join(G.RC.cm(c[a - i0:b - i0 + 1]) for a, b in ((i0, cut), (cut, i1), (i0, i1))); yr = lambda c: ' '.join(f'{y[2:]}:{v*100:+.0f}' for y, v in E.yearly(c, i0, D).items())
        print('逐年 0050      ', yr(z)); cv = {}
        for nm, k in (('原版', {}), ('新版', NEW)):
            C = {}
            for o in range(0, 16): L.days[o] = {i + o for i in X.month if i + o < X.nd}; C[o] = L.run(i0, i1, o, **k)[0]; print(nm, '延後', o, '天', seg(C[o]), flush=True)
            for g in ((0, 5, 10), (0, 3, 6, 9, 12), (0, 1, 2, 3, 4)):
                c = E.mix(C, {o: 1 / len(g) for o in g}, dts, i0); print(nm, '分批', g, seg(c), '逐年', yr(c)); cv[nm, g] = c
        for nm in ('原版', '新版'): c = E.mix({'a': cv[nm, (0, 5, 10)], 'b': z}, {'a': .5, 'b': .5}, dts, i0); print(nm, '分 3 批＋0050 各半', seg(c))


if __name__ == '__main__':
    main(sys.argv[1])
