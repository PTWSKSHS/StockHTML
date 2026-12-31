"""研究：強勢族群（官方產業別）＋個股月線翻揚。
第 i 天收盤後判斷，第 i+1 天開盤買，持有 n 天後收盤算報酬；超額＝減掉同一天「所有可交易股票」的平均。
只用當時已知的價量。限制：產業別是現在的分類，已下市的股票沒有產業別，不在樣本內（基準也用同一批股票，比較仍公平）。
2017-2020 前段、2021 以後後段分開看。
分類：coarse＝證交所產業別（33 類）；fine＝官方「產業價值鏈」細分類（research/chain.json，一檔可屬於多個族群；
不含人工智慧、區塊鏈等題材頁，因為那是事後才歸類的）。
用法：python scripts/research_group.py [group|stock|port|s4|kind] [coarse|fine]（可分開同時跑）
"""
import json, os, sys
from bisect import bisect_left
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import research_engine as E
from research_engine import isn, NAN
from build_heatmap import INDUSTRY

H = (5, 10, 20, 60); LIQ = 3e7
THEME = {'5100', '5200', '5300', '5400', '5500', '5600', '5700', '5800', '4100'}   # 題材頁
SKIP = {'91', '20', '19'}   # 存託憑證、其他、綜合：不是真的族群


class G:
    def __init__(self, fine=False):
        self.X = X = E.Ctx(); st = X.st; nd = X.nd
        if fine:
            C = json.load(open(os.path.join(E.RS, 'chain.json'), encoding='utf-8')); self.ind = {}; seen = set(); self.name = {}
            for k, g in C.items():
                key = tuple(g['codes'])
                if g['file'] in THEME or g['name'] in ('其他', '其它') or not 5 <= len(key) <= 60 or key in seen: continue
                seen.add(key); self.name[k] = g['page'] + '／' + g['name']
                for c in key:
                    if c in st: self.ind.setdefault(c, []).append(k)
        else:
            meta = json.load(open(os.path.join(E.ROOT, 'data', 'snapshot', 'meta', 'industry.json'), encoding='utf-8')); self.name = INDUSTRY
            self.ind = {c: [meta[c][0]] for c in X.codes if c in meta and meta[c][0] in INDUSTRY and meta[c][0] not in SKIP}
        self.codes = [c for c in X.codes if c in self.ind]; self.groups = sorted({g for v in self.ind.values() for g in v}); X.codes = self.codes
        for c in self.codes:
            s = st[c]; q = 0.0; a = [NAN] * nd
            for i in range(nd):
                q += s['amt'][i] - (s['amt'][i - 20] if i >= 20 else 0)
                if i >= 19: a[i] = q / 20
            s['a20'] = a
        # 每天各族群：成分股（前一天就符合成交額門檻）等權平均漲跌、站上月線比例、月線上揚比例
        self.ret = {g: [0.0] * nd for g in self.groups}; self.n = {g: [0] * nd for g in self.groups}
        self.up = {g: [0.0] * nd for g in self.groups}; self.all = [0.0] * nd
        for i in range(61, nd):
            t = {g: [0, 0.0, 0] for g in self.groups}; tot = 0.0; m = 0
            for c in self.codes:
                s = st[c]
                if not s['a20'][i - 1] >= LIQ or isn(s['c'][i]): continue
                r = s['cf'][i] / s['cf'][i - 1] - 1; tot += r; m += 1; u = s['c'][i] > s['m20'][i] > s['m20'][i - 5]
                for g in self.ind[c]: z = t[g]; z[0] += 1; z[1] += r; z[2] += u
            self.all[i] = tot / max(m, 1)
            for g, (k, r, u) in t.items():
                self.n[g][i] = k
                if k: self.ret[g][i] = r / k; self.up[g][i] = u / k
        # 每日排名百分位（1＝當天最強）、近 n 日相對報酬
        self.rk = {g: [NAN] * nd for g in self.groups}; self.rel = {g: {n: [NAN] * nd for n in (1, 5, 10, 20, 60)} for g in self.groups}; self.rrk = {n: {g: [NAN] * nd for g in self.groups} for n in (5, 10, 20, 60)}
        cum = {g: [0.0] * nd for g in self.groups}
        for g in self.groups:
            for i in range(1, nd): cum[g][i] = cum[g][i - 1] + self.ret[g][i] - self.all[i]
        for i in range(130, nd):
            ok = self.ok(i); k = max(len(ok) - 1, 1)
            for j, g in enumerate(sorted(ok, key=lambda g: self.ret[g][i])): self.rk[g][i] = j / k
            for n in (5, 10, 20, 60):
                for j, g in enumerate(sorted(ok, key=lambda g: cum[g][i] - cum[g][i - n])): self.rrk[n][g][i] = j / k
        # 連強：近 10 日有幾天排在前 1/4
        self.hot = {g: [sum(1 for k in range(max(i - 9, 0), i + 1) if self.rk[g][k] >= .75) for i in range(nd)] for g in self.groups}
        self.hot5 = {g: [sum(1 for k in range(max(i - 4, 0), i + 1) if self.rk[g][k] >= .75) for i in range(nd)] for g in self.groups}
        self.fw = {}

    def mx(self, tb, c, i):
        """這檔股票所屬族群中最強的那個值（沒有合格族群回傳 -1）"""
        return max((tb[g][i] for g in self.ind[c] if not isn(self.rk[g][i])), default=-1)

    def ok(self, i): return [g for g in self.groups if self.n[g][i] >= 5]

    def fwd(self, i, n):
        """第 i 天可交易股票：隔天開盤買、第 i+n 天收盤的報酬，和全體平均"""
        k = (i, n)
        if k not in self.fw:
            st = self.X.st; o = {}
            for c in self.codes:
                s = st[c]
                if not s['a20'][i] >= LIQ or isn(s['c'][i]) or isn(s['o'][i + 1]) or s['o'][i + 1] >= s['cf'][i] * 1.095: continue
                o[c] = s['cf'][i + n] / s['o'][i + 1] - 1
            self.fw[k] = (o, sum(o.values()) / max(len(o), 1))
        return self.fw[k]

    # ---- 個股條件
    def turn(self, c, i, flat=.03, near=.08):
        """打底完成：20 天前到 5 天前月線走平（變化在 ±flat 內），最近 5 天轉為上揚，股價站上月線且不超過 near"""
        s = self.X.st[c]; m = s['m20']; x = s['c'][i]
        if isn(m[i - 25]) or isn(x): return False
        return abs(m[i - 5] / m[i - 25] - 1) <= flat and m[i] / m[i - 5] - 1 > .003 and 0 < x / m[i] - 1 <= near

    def rising(self, c, i):
        s = self.X.st[c]; m = s['m20']; return not isn(m[i - 5]) and s['c'][i] > m[i] > m[i - 5]

    def longbase(self, c, i, w=60, rng=.20):
        """近 60 日高低差在 20% 內＝整理夠久，再加月線翻揚"""
        s = self.X.st[c]
        v = [x for x in s['cf'][i - w:i] if not isn(x)]
        return len(v) == w and max(v) / min(v) - 1 <= rng and self.turn(c, i)


def tst(d):
    """每 20 天抽一次的平均與 t 值（避免重疊報酬灌水）→ 這裡傳入 [(i, 值)]"""
    v = [x for _, x in d]
    if len(v) < 5: return NAN, NAN
    m = sum(v) / len(v); sd = (sum((x - m) ** 2 for x in v) / (len(v) - 1)) ** .5; return m, m / (sd / len(v) ** .5) if sd else NAN


def table(L, rows, step=5):
    X = L.X; cut = X.split
    print(f"{'條件':28s} " + ' '.join(f'{f"前{n}天":>8s}{f"後{n}天":>8s}{"t":>5s}' for n in H) + '  每次平均檔數/贏平均的比例(20天)')
    for nm, f in rows:
        out = []; cnt = []; win = [0, 0]
        for n in H:
            d = []
            for i in range(250, X.nd - n - 1, step):
                o, b = L.fwd(i, n); P = [c for c in f(i) if c in o]
                if not P: continue
                d.append((i, sum(o[c] for c in P) / len(P) - b))
                if n == 20: cnt.append(len(P)); win[0] += sum(o[c] > b for c in P); win[1] += len(P)
            a = tst([x for x in d if x[0] <= cut])[0]; z = tst([x for x in d if x[0] > cut])[0]; k = max(1, -(-n // step)); t = tst(d[::k])[1]
            out.append(f'{a*100:+8.2f}{z*100:+8.2f}{t:5.1f}')
        print(f'{nm:28s} ' + ' '.join(out) + f'  {sum(cnt)/max(len(cnt),1):6.1f} {win[0]/max(win[1],1):.0%} ({len(cnt)}次)', flush=True)


def part_group(L):
    def pick(cond):
        def f(i):
            gs = {g for g in L.ok(i) if cond(g, i)}; return [c for c in L.codes if any(g in gs for g in L.ind[c])]
        return f
    top = lambda n, a=.85: (lambda g, i: L.rrk[n][g][i] >= a)
    table(L, [('當天最強前15%', pick(lambda g, i: L.rk[g][i] >= .85)), ('近5天有3天以上強', pick(lambda g, i: L.hot5[g][i] >= 3)), ('近10天有5天以上強', pick(lambda g, i: L.hot[g][i] >= 5)), ('近10天有6天以上強', pick(lambda g, i: L.hot[g][i] >= 6)),
              ('近5天漲幅前15%', pick(top(5))), ('近10天漲幅前15%', pick(top(10))), ('近20天漲幅前15%', pick(top(20))), ('近60天漲幅前15%', pick(top(60))),
              ('剛轉強:10天強 60天不強', pick(lambda g, i: L.rrk[10][g][i] >= .85 and L.rrk[60][g][i] < .6)), ('老強勢:10天強 60天也強', pick(lambda g, i: L.rrk[10][g][i] >= .8 and L.rrk[60][g][i] >= .8)),
              ('連強5天+六成月線上揚', pick(lambda g, i: L.hot[g][i] >= 5 and L.up[g][i] >= .6)), ('連強5天+不到六成上揚', pick(lambda g, i: L.hot[g][i] >= 5 and L.up[g][i] < .6)),
              ('對照:20天漲幅最弱15%', pick(lambda g, i: L.rrk[20][g][i] <= .15))])


def part_stock(L):
    hot = lambda c, i: L.mx(L.hot, c, i) >= 5
    s20 = lambda c, i: L.mx(L.rrk[20], c, i) >= .8
    s60 = lambda c, i: L.mx(L.rrk[60], c, i) >= .8
    F = lambda *fs: (lambda i: [c for c in L.codes if L.mx(L.rk, c, i) >= 0 and all(f(c, i) for f in fs)])
    no = lambda f: (lambda c, i: not f(c, i))
    lead = lambda c, i: L.X.st[c]['cf'][i] / L.X.st[c]['cf'][i - 60] - 1 > .15
    table(L, [('只看:月線走平後翻揚', F(L.turn)), ('只看:月線上揚且站上', F(L.rising)), ('只看:整理60天後翻揚', F(L.longbase)),
              ('連強+月線翻揚(你的想法)', F(hot, L.turn)), ('不強+月線翻揚', F(no(hot), L.turn)), ('連強+整理60天翻揚', F(hot, L.longbase)), ('連強+月線上揚', F(hot, L.rising)), ('連強+月線沒上揚', F(hot, no(L.rising))),
              ('20天強族群+月線翻揚', F(s20, L.turn)), ('20天強族群+月線上揚', F(s20, L.rising)), ('60天強族群+月線翻揚', F(s60, L.turn)), ('60天強族群+月線上揚', F(s60, L.rising)), ('60天強族群+個股60天漲>15%', F(s60, lead)), ('不看族群:個股60天漲>15%', F(lead))])


def part_port(L):
    X = L.X; st = X.st; i0 = 250; i1 = X.nd - 1; cut = X.split
    cm = lambda c: (lambda s: f"{s['cagr']*100:6.1f}%/{s['mdd']*100:4.0f}%")(E.stats(c))
    seg = lambda c: ' | '.join(cm(c[a - i0:b - i0 + 1]) for a, b in ((i0, cut), (cut, i1), (i0, i1)))
    print('年化/最大跌幅：前段(2017-2020) | 後段(2021-) | 全期'); print('0050                         ', seg(E.etf_curve(X, i0, i1)))
    al = [1.0]
    for i in range(i0 + 1, i1 + 1): al.append(al[-1] * (1 + L.all[i]))
    print('同一批股票等權（無成本）     ', seg(al), flush=True)
    hot = lambda c, i: L.mx(L.hot, c, i) >= 5
    s60 = lambda c, i: L.mx(L.rrk[60], c, i) >= .8
    s20 = lambda c, i: L.mx(L.rrk[20], c, i) >= .8
    m60 = lambda c, i: st[c]['cf'][i] / st[c]['cf'][i - 60] - 1
    def ent(*fs, key=lambda c, i: L.mx(L.rrk[20], c, i) + min(st[c]['a20'][i] / 1e12, .001)):
        def f(i):
            P = [c for c in L.codes if st[c]['a20'][i] >= LIQ and not isn(st[c]['c'][i]) and L.mx(L.rk, c, i) >= 0 and all(z(c, i) for z in fs)]
            return sorted(P, key=lambda c: -key(c, i))
        return f
    b20 = lambda c, i, p: st[c]['c'][i] < st[c]['m20'][i]
    b60 = lambda c, i, p: st[c]['c'][i] < st[c]['m60'][i]
    d20 = lambda c, i, p: i - p['i'] >= 20
    d60 = lambda c, i, p: i - p['i'] >= 60 or st[c]['c'][i] < p['px'] * .9
    weak = lambda c, i, p: L.mx(L.rrk[20], c, i) < .5 or b20(c, i, p)
    for nm, e in (('連強+月線翻揚', ent(hot, L.turn)), ('20天強+月線翻揚', ent(s20, L.turn)), ('60天強+月線翻揚', ent(s60, L.turn)), ('只有月線翻揚', ent(L.turn, key=lambda c, i: st[c]['a20'][i]))):
        for en, x in (('跌破月線賣', b20), ('族群轉弱或破月線賣', weak), ('抱20天', d20), ('跌破季線賣', b60), ('抱60天/停損10%', d60)):
            for rg in ('none', 'twii'):
                if rg == 'twii' and en not in ('跌破季線賣', '抱60天/停損10%'): continue
                cv, tr = E.sim(X, i0, i1, 10, X.macro[rg], entries=e, exit_fn=x); s = E.stats(cv, tr)
                print(f"{nm+'｜'+en+('｜大盤在季線上才買' if rg=='twii' else ''):34s} {seg(cv)} | {s['n']}筆 勝率{s['win']:.0%} 賺賠比{s['pf']:.2f}", flush=True)
    # 族群輪動：每 20 天選最強 3 個族群、每族群買 60 日漲幅最大且月線上揚的 3 檔
    for n in (20, 60):
        for ng, ns in ((3, 3), (5, 2)):
            for o in (0, 10):
                def reb(i):
                    if (i - i0 - o) % 20: return None
                    out = []
                    for g in sorted(L.ok(i), key=lambda g: -L.rrk[n][g][i])[:ng]:
                        P = [c for c in L.codes if g in L.ind[c] and st[c]['a20'][i] >= LIQ and L.rising(c, i)]; out += sorted(P, key=lambda c: -m60(c, i))[:ns]
                    return list(dict.fromkeys(out))
                cv, tr = E.sim(X, i0, i1, ng * ns, X.macro['none'], rebalance=reb); s = E.stats(cv, tr)
                print(f"每20天換:近{n}天最強{ng}族群各{ns}檔 起點{o:2d}   {seg(cv)} | {s['n']}筆 勝率{s['win']:.0%} 賺賠比{s['pf']:.2f}", flush=True)


def part_kind(L):
    """頁面用的分類：連強再分成 整群（過半贏平均＋六成月線上揚）／月線未齊／少數幾檔拉動／只是反彈"""
    mem = {}; st = L.X.st; by = {g: [c for c in L.codes if g in L.ind[c]] for g in L.groups}; avg = {}
    def kind(g, i):
        if (g, i) in mem: return mem[g, i]
        r20 = sum(L.ret[g][k] - L.all[k] for k in range(i - 19, i + 1)); ch = lambda c: st[c]['cf'][i] / st[c]['cf'][i - 20] - 1
        if i not in avg: v = [x for x in (ch(c) for c in L.codes if st[c]['a20'][i] >= LIQ) if not isn(x)]; avg[i] = sum(v) / len(v)
        v = [x for x in (ch(c) for c in by[g] if st[c]['a20'][i] >= LIQ) if not isn(x)]; beat = sum(x > avg[i] for x in v) / max(len(v), 1)
        mem[g, i] = 'back' if r20 <= 0 else 'few' if beat < .5 else 'all' if L.up[g][i] >= .6 else 'part'; return mem[g, i]
    def pick(k):
        def f(i):
            gs = {g for g in L.ok(i) if L.hot[g][i] >= 5 and kind(g, i) == k}; return [c for c in L.codes if any(g in gs for g in L.ind[c])]
        return f
    def ris(k): f = pick(k); return lambda i: [c for c in f(i) if L.rising(c, i)]
    table(L, [('整群連強', pick('all')), ('連強 月線未齊', pick('part')), ('少數幾檔拉動', pick('few')), ('只是反彈', pick('back')), ('整群連強+個股月線上揚', ris('all')), ('少數拉動+個股月線上揚', ris('few'))])


def part_s4(L):
    """族群強度能不能幫策略 4 新版（A/B 對照：同樣 5 種換股日平均）"""
    import research_s4plus as S
    Z = S.Lab(); X = Z.X; i0, i1 = 250, X.nd - 1; cut = X.split; old = Z.feats
    def feats(i):
        F = old(i)
        for c, f in F.items():
            if 'g60' not in f:
                for n in (20, 60): v = L.mx(L.rrk[n], c, i) if c in L.ind else -1; f[f'g{n}'] = v if v >= 0 else None
                f['hot'] = L.mx(L.hot, c, i) if c in L.ind else -1
        return F
    Z.feats = feats; B = dict(y1=.35, m60=.175, m120=.175, lv=.3); t60 = lambda f: f['t60']; ref = []
    def show(nm, **k):
        R = [[E.stats(c[a - i0:b - i0 + 1]) for a, b in ((i0, cut), (cut, i1), (i0, i1))] for c in (Z.run(i0, i1, o, keep=30, **k)[0] for o in S.OFF)]
        if not ref: ref.extend(R)
        print(f'{nm:30s} ' + ' | '.join(f"{sum(r[j]['cagr'] for r in R)/5*100:5.1f}%/{sum(r[j]['mdd'] for r in R)/5*100:4.0f}%" for j in range(3)) + f"  全期贏新版 {sum(r[2]['cagr'] > q[2]['cagr'] for r, q in zip(R, ref))}/5", flush=True)
    show('新版', w=B, filt=t60)
    for n in (20, 60):
        for a in (.1, .2): show(f'加{n}天族群強度{a:.0%}', w={**{k: v * (1 - a) for k, v in B.items()}, f'g{n}': a}, filt=t60)
        show(f'只買{n}天前40%族群', w=B, filt=lambda f: f['t60'] and (f[f'g{n}'] or 0) >= .6)
        show(f'不買{n}天後40%族群', w=B, filt=lambda f: f['t60'] and (f[f'g{n}'] is None or f[f'g{n}'] >= .4))
    show('只買連強族群', w=B, filt=lambda f: f['t60'] and f['hot'] >= 5)


if __name__ == '__main__':
    p = sys.argv[1] if len(sys.argv) > 1 else 'group'; L = G(sys.argv[2:] == ['fine'])
    print(p, sys.argv[2:], L.X.dates[250], '～', L.X.dates[-1], '族群', len(L.groups), '股票', len(L.codes), flush=True)
    {'group': part_group, 'stock': part_stock, 'port': part_port, 's4': part_s4, 'kind': part_kind}[p](L)
