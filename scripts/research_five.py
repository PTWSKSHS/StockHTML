"""研究：使用者提供的 5 套策略規格書回測（10 年，含下市股）。只用 2016-2020 判斷、2021-2026 驗證。
策略 2（集保大戶）缺 10 年集保／EPS 資料，跳過；策略 3、4 缺融資／市值／季報，用簡化版（見各段註解）。
用法：python scripts/research_five.py
"""
import glob, json, math, os, pickle, sys
from array import array
sys.path.insert(0, os.path.dirname(__file__))
import research_engine as E
from research_engine import isn, sma, stats, yearly, sim, etf_curve, NAN

RS = E.RS


def ema(a, n):
    out = array('d', [NAN]) * len(a); k = 2 / (n + 1); e = None
    for i, x in enumerate(a):
        if isn(x): out[i] = e if e is not None else NAN; continue
        e = x if e is None else e + k * (x - e); out[i] = e
    return out


def std(a, n):
    out = array('d', [NAN]) * len(a)
    for i in range(n - 1, len(a)):
        w = a[i - n + 1:i + 1]
        if any(isn(x) for x in w): continue
        m = sum(w) / n; out[i] = math.sqrt(sum((x - m) ** 2 for x in w) / n)
    return out


def rsi(c, n):
    out = array('d', [NAN]) * len(c); g = l = None; prev = None
    for i, x in enumerate(c):
        if isn(x): continue
        if prev is not None:
            d = x - prev; up, dn = max(d, 0), max(-d, 0)
            if g is None: g, l = up, dn
            else: g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n
            out[i] = 100 if l == 0 else 100 - 100 / (1 + g / l)
        prev = x
    return out


def atr(h, l, c, n=14):
    out = array('d', [NAN]) * len(c); a = None; pc = None
    for i in range(len(c)):
        if isn(c[i]): out[i] = a if a is not None else NAN; continue
        tr = h[i] - l[i] if pc is None else max(h[i] - l[i], abs(h[i] - pc), abs(l[i] - pc))
        a = tr if a is None else (a * (n - 1) + tr) / n; out[i] = a; pc = c[i]
    return out


def avg(a, n):
    out = array('d', [NAN]) * len(a); t = 0.0
    for i, x in enumerate(a):
        t += x
        if i >= n: t -= a[i - n]
        if i >= n - 1: out[i] = t / n
    return out


def load_inst(X):
    fp = os.path.join(RS, 'inst_cache.pkl')
    if os.path.exists(fp): return pickle.load(open(fp, 'rb'))
    di = {d: i for i, d in enumerate(X.dates)}; nd = X.nd
    tr = {cd: array('d', [0.0]) * nd for cd in X.st}; a3 = {cd: array('d', [0.0]) * nd for cd in X.st}
    for f in glob.glob(os.path.join(RS, 'inst', '*.json')):
        i = di.get(os.path.basename(f)[:10])
        if i is None: continue
        for cd, r in json.load(open(f)).items():
            if cd in tr:
                tr[cd][i] = r[1] or 0; a3[cd][i] = (r[0] or 0) + (r[1] or 0) + (r[2] or 0)
    pickle.dump((tr, a3), open(fp, 'wb'))
    return tr, a3


def main():
    X = E.Ctx(); st, nd, dates = X.st, X.nd, X.dates
    print('計算指標…', flush=True)
    TR, A3 = load_inst(X)
    for cd, s in st.items():
        c, h, l = s['c'], s['h'], s['l']
        cf = s['cf']
        s['m10'] = sma(c, 10); s['sd20'] = std(c, 20); s['e20'] = ema(cf, 20)
        s['atr'] = atr(h, l, c); s['rsi6'] = rsi(c, 6)
        e12, e26 = ema(cf, 12), ema(cf, 26)
        dif = array('d', [a - b for a, b in zip(e12, e26)]); sig = ema(dif, 9)
        s['hist'] = array('d', [a - b for a, b in zip(dif, sig)])
        s['v5'] = avg(s['v'], 5); s['v20'] = avg(s['v'], 20); s['a20'] = avg(s['amt'], 20)
        s['tr'] = TR[cd]; s['a3'] = A3[cd]
    # 大盤
    tw = X.tw; t20, t60, t120 = sma(tw, 20), sma(tw, 60), sma(tw, 120); trsi = rsi(tw, 6)
    K = 10
    def cap_matrix(i):
        if isn(t60[i]): return 0
        if tw[i] > t20[i] > t60[i]: return K            # 強多 100%
        if tw[i] >= t60[i]: return K // 2                # 震盪 50%
        return 0                                         # 空頭停止開新倉
    allow = [True] * nd
    codes = X.codes

    # 營收：每天已公布的近 12 個月 YoY
    av = []
    for ym in X.months:
        y, m = map(int, ym.split('-')); y2, m2 = (y + 1, 1) if m == 12 else (y, m + 1)
        av.append((f'{y2}-{m2:02d}-11', ym))
    av.sort(); rev12 = [None] * nd; k = -1
    for i, d in enumerate(dates):
        while k + 1 < len(av) and av[k + 1][0] <= d: k += 1
        if k >= 11: rev12[i] = [X.months[av[k - j][1]] for j in range(12)]

    # ---------------- 策略 1：投信初買＋營收加速＋波動收斂突破（缺投信持股比例，該條件拿掉）
    def ent1(i):
        if not rev12[i] or i < 130: return []
        out = []
        for cd in codes:
            s = st[cd]; c = s['c'][i]
            if isn(c) or c < 20 or isn(s['v5'][i]) or s['v5'][i] < 1e6: continue
            if isn(s['m120'][i]) or not (c > s['m20'][i] and c > s['m60'][i] and c > s['m120'][i]): continue
            hs = [x for x in s['h'][i - 9:i + 1] if not isn(x)]; ls = [x for x in s['l'][i - 9:i + 1] if not isn(x)]
            if len(ls) < 10 or (max(hs) - min(ls)) / min(ls) >= 0.12: continue
            prev = [x for x in s['c'][i - 20:i] if not isn(x)]
            if not prev or c <= max(prev): continue
            if isn(s['v5'][i - 1]) or s['v'][i] <= 1.5 * s['v5'][i - 1]: continue
            ys = [m.get(cd) for m in rev12[i]]
            if ys[0] is None or ys[0] <= 0.2: continue
            y3 = [y for y in ys[:3] if y is not None]; y12 = [y for y in ys if y is not None]
            if len(y3) < 3 or len(y12) < 9 or sum(y3) / 3 <= sum(y12) / len(y12): continue
            t5 = sum(s['tr'][i - 4:i + 1]); v5 = sum(s['v'][i - 4:i + 1])
            if v5 <= 0 or t5 / v5 < 0.03: continue
            if sum(1 for x in s['tr'][i - 19:i + 1] if x > 0) < 3: continue
            out.append((t5 / v5, cd))
        return [cd for _, cd in sorted(out, reverse=True)]
    def ex1(cd, i, p):
        s = st[cd]; c = s['c'][i]; a = s['atr'][i]
        e0 = p['i'] - 1
        if c < p['px'] * 0.93 or c < p['px'] - 2 * s['atr'][e0]: return True
        t = s['tr']
        if t[i] < 0 and t[i - 1] < 0 and t[i - 2] < 0:
            pre = sum(x for x in t[e0 - 4:e0 + 1] if x > 0)
            if pre > 0 and -(t[i] + t[i - 1] + t[i - 2]) > 0.5 * pre: return True
        if p['hi'] > p['px'] * 1.15 and (c < s['m10'][i] or c < p['hi'] - 2.5 * a): return True
        return False

    # ---------------- 策略 3：超跌＋法人接刀（簡化：成交金額前 300 代替市值、拿掉融資與 EPS 條件）
    def ent3(i):
        if isn(t120[i]) or tw[i] <= t120[i] or isn(trsi[i]) or trsi[i] >= 35: return []
        top = sorted((st[cd]['a60'][i], cd) for cd in codes if not isn(st[cd]['a60'][i]) and not isn(st[cd]['c'][i]))[-300:]
        out = []
        for _, cd in top:
            s = st[cd]; c, o = s['c'][i], s['o'][i]
            if isn(s['m120'][i]) or c <= s['m120'][i]: continue
            if sum(s['fl'][i - 2:i + 1]) <= 0: continue
            low_bb = s['m20'][i] - 2 * s['sd20'][i] if not isn(s['sd20'][i]) else NAN
            if not (s['rsi6'][i] < 25 or (not isn(low_bb) and c < low_bb)): continue
            body = abs(c - o); shadow = min(c, o) - s['l'][i]
            if not (c > o or shadow > 1.5 * body): continue
            out.append((s['rsi6'][i], cd))
        return [cd for _, cd in sorted(out)]
    def ex3(cd, i, p):
        s = st[cd]; c = s['c'][i]
        return c >= s['m20'][i] or s['rsi6'][i] > 70 or c < p['px'] * 0.95 or i - p['i'] >= 9

    # ---------------- 策略 4：月頻多因子（簡化：沒有三率三升；等權不做反波動加權）
    reb = {i for i in range(1, nd) if dates[i][8:] >= '11' and (dates[i - 1][8:] < '11' or dates[i][:7] != dates[i - 1][:7])}
    def rb4(i):
        if i not in reb or not X.rev[i] or i < 70: return None
        pool = []
        for cd in codes:
            s = st[cd]
            if isn(s['a20'][i]) or s['a20'][i] < 3e7 or isn(s['c'][i]) or isn(s['cf'][i - 60]): continue
            y = X.rev[i][0].get(cd)
            if y is None: continue
            cs = [x for x in s['cf'][i - 60:i + 1]]
            rets = [cs[k] / cs[k - 1] - 1 for k in range(1, len(cs))]
            m = sum(rets) / len(rets); sd = math.sqrt(sum((r - m) ** 2 for r in rets) / len(rets))
            pool.append([cd, y, s['c'][i] / s['cf'][i - 60] - 1, -sd])
        if len(pool) < 30: return None
        n = len(pool); score = {p[0]: 0.0 for p in pool}
        for col, w in ((1, .35), (2, .35), (3, .30)):
            for r, p in enumerate(sorted(pool, key=lambda p: p[col])): score[p[0]] += w * r / (n - 1) * 100
        return [cd for cd, _ in sorted(score.items(), key=lambda x: -x[1])[:15]]

    # ---------------- 策略 5：布林＋肯特納壓縮突破
    def squeeze(s, i):
        if isn(s['sd20'][i]) or isn(s['atr'][i]) or isn(s['e20'][i]): return None
        bu, bl = s['m20'][i] + 2 * s['sd20'][i], s['m20'][i] - 2 * s['sd20'][i]
        ku, kl = s['e20'][i] + 1.5 * s['atr'][i], s['e20'][i] - 1.5 * s['atr'][i]
        return bu < ku and bl > kl, bu
    def ent5(i):
        out = []
        for cd in codes:
            s = st[cd]; c = s['c'][i]
            if isn(c) or isn(s['a20'][i]) or s['a20'][i] < 3e7: continue
            q = squeeze(s, i)
            if not q or q[0] or c <= q[1]: continue
            n = sum(1 for k in range(i - 5, i) if (squeeze(s, k) or (False,))[0])
            if n < 3: continue
            if not (s['hist'][i] > 0 and s['hist'][i] > s['hist'][i - 1]): continue
            if isn(s['v20'][i - 1]) or s['v'][i] <= 1.8 * s['v20'][i - 1]: continue
            if sum(s['a3'][i - 4:i + 1]) <= 0: continue
            out.append((s['v'][i] / s['v20'][i - 1], cd))
        return [cd for _, cd in sorted(out, reverse=True)]
    def ex5(cd, i, p):
        s = st[cd]; c = s['c'][i]; a0 = s['atr'][p['i'] - 1]
        if isn(a0): return c < p['px'] * 0.9
        if p['hi'] >= p['px'] + 2 * a0:
            if c < p['px'] or c < p['hi'] - 2 * s['atr'][i]: return True
        elif c < p['px'] - 1.5 * a0: return True
        if i - p['i'] <= 2:
            q = squeeze(s, i)
            if q and c < q[1]: return True
        return False

    i0, i1 = 130, nd - 1; sp = X.split - i0
    reg = X.macro; s4 = [x >= 4 for x in reg['score']]
    def hs(cd, i, p): return st[cd]['c'][i] < p['px'] * 0.9
    runs = [
        ('策略1 投信初買＋營收加速（水位矩陣）', dict(K=K, regime=allow, entries=ent1, exit_fn=ex1, cap=cap_matrix)),
        ('策略1（無大盤控管）', dict(K=K, regime=allow, entries=ent1, exit_fn=ex1)),
        ('策略3 超跌＋法人接刀（簡化）', dict(K=K, regime=allow, entries=ent3, exit_fn=ex3)),
        ('策略4 月頻多因子（水位矩陣，簡化）', dict(K=K, regime=allow, rebalance=rb4, cap=cap_matrix)),
        ('策略4（無大盤控管）', dict(K=K, regime=allow, rebalance=rb4)),
        ('策略5 雙通道壓縮突破（水位矩陣）', dict(K=K, regime=allow, entries=ent5, exit_fn=ex5, cap=cap_matrix)),
        ('策略5（無大盤控管）', dict(K=K, regime=allow, entries=ent5, exit_fn=ex5)),
        ('對照：目前 m1 環境分≥4＋停損10%', dict(K=K, regime=s4, entries=E.mode_defs(X)['ent1'], trail=0.20, exit_fn=hs)),
    ]
    cv = {}
    for label, kw in runs:
        c, tr = sim(X, i0, i1, **kw); cv[label] = c
        a, b, z = stats(c[:sp + 1]), stats(c[sp:]), stats(c, tr)
        avgd = sum(t['days'] for t in tr) / len(tr) if tr else 0
        print(f"{label}\n  前段 {a['cagr']*100:5.1f}% {a['mdd']*100:4.0f}% | 後段 {b['cagr']*100:5.1f}% {b['mdd']*100:4.0f}% | 全期 {z['cagr']*100:5.1f}% {z['mdd']*100:4.0f}%"
              + (f" | {z['n']}筆 勝{z['win']*100:.0f}% 盈虧比{z['pf']:.2f} 均持{avgd:.0f}天" if tr else ''), flush=True)
        print('  ' + ' '.join(f"{y[2:]}:{v*100:+.0f}%" for y, v in yearly(c, i0, dates).items()), flush=True)
    e = etf_curve(X, i0, i1); cv['0050'] = e
    a, b, z = stats(e[:sp + 1]), stats(e[sp:]), stats(e)
    print(f"0050 一直抱\n  前段 {a['cagr']*100:5.1f}% {a['mdd']*100:4.0f}% | 後段 {b['cagr']*100:5.1f}% {b['mdd']*100:4.0f}% | 全期 {z['cagr']*100:5.1f}% {z['mdd']*100:4.0f}%")
    # 策略3 是震盪盤用：跟 m1 組合看看
    dts = dates[i0:i1 + 1]
    M1, S4m, S4n = '對照：目前 m1 環境分≥4＋停損10%', '策略4 月頻多因子（水位矩陣，簡化）', '策略4（無大盤控管）'
    for a_, b_ in ((M1, '策略3 超跌＋法人接刀（簡化）'), (S4m, M1), (S4n, M1), (S4m, '0050'), (S4n, '0050')):
        m = E.mix(cv, {a_: .5, b_: .5}, dts, i0)
        a, b, z = stats(m[:sp + 1]), stats(m[sp:]), stats(m)
        print(f"組合 {a_[:6]}…＋{b_[:6]}… 各半\n  前段 {a['cagr']*100:5.1f}% {a['mdd']*100:4.0f}% | 後段 {b['cagr']*100:5.1f}% {b['mdd']*100:4.0f}% | 全期 {z['cagr']*100:5.1f}% {z['mdd']*100:4.0f}%")


if __name__ == '__main__':
    main()
