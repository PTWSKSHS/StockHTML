"""研究引擎（10 年版）：用 research/daily（2016 起每天全市場行情，含已下市股票）重做模式模擬與資金分配。

資料處理（全部不偷看未來）：
  - 還原權息：用每天的「參考價＝收盤－漲跌」，若和前一天收盤不同（除權息、減資、分割），把之前的價格等比例調整。
    漲跌欄缺的日子（不比價）才退回用「開盤／前收 < 0.6 或 > 1.6」判斷分割。這只是讓價格可比較，不會用到未來的漲跌。
  - 月營收：次月 11 日起才使用；法人：當天收盤後才用、隔天開盤交易；美股：用前一晚收盤。
  - 股票池：4 位數一般股票，包含之後下市的（下市後的最後價格當成賣出價，偏保守）。
期間：前段 2016-2020（用來挑方法，含 2018 貿易戰、2020 疫情）、後段 2021-2026（只驗證，含 2022 空頭）。
用法：
  python scripts/research_engine.py build    建資料快取 research/engine_cache.pkl
  python scripts/research_engine.py modes    跑各模式，存資金曲線 research/engine_curves.json
  python scripts/research_engine.py alloc    試各種資金分配方法
"""
import glob, json, math, os, pickle, sys
from array import array

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RS = os.path.join(ROOT, 'research')
NAN = float('nan')
BUY, SELL, SELL_ETF = 0.001425, 0.001425 + 0.003, 0.001425 + 0.001
MIN_AMT = 5e7
TRAIN_END = '2020-12-31'
isn = math.isnan


# ================================================================ 資料
def build():
    files = sorted(f for f in glob.glob(os.path.join(RS, 'daily', '*.json')) if not os.path.basename(f).startswith('_'))
    dates = [os.path.basename(f)[:10] for f in files]; nd = len(dates)
    raw = {}; taiex = [NAN] * nd
    for i, f in enumerate(files):
        j = json.load(open(f))
        if j.get('taiex'): taiex[i] = j['taiex'][0] or NAN
        for code, r in j['s'].items():
            if not (len(code) == 4 and code[0] in '123456789') and code != '0050': continue
            raw.setdefault(code, {})[i] = r
        if i % 250 == 0: print('讀取', dates[i], flush=True)
    exr = json.load(open(os.path.join(RS, 'exright.json')))  # 除權息參考價/前收（backfill_exright.py）
    exi = {dates.index(k): v for k, v in exr.items() if k in dates}
    stocks = {}
    for code, d in raw.items():
        o = array('d', [NAN]) * nd; h = array('d', [NAN]) * nd; l = array('d', [NAN]) * nd; c = array('d', [NAN]) * nd
        v = array('d', [0.0]) * nd; amt = array('d', [0.0]) * nd
        last = None; factors = []
        for i in sorted(d):
            oo, hh, ll, cc, chg, sh, am, mk = d[i]
            if not cc or cc <= 0:
                continue
            if last is not None:
                pc = c[last]
                ef = exi.get(i, {}).get(code)
                if ef and abs(ef - 1) > 0.0005 and i == last + 1:
                    factors.append((i, ef))
                elif chg is not None:
                    ref = round(cc - chg, 4)
                    f = ref / pc if pc else 1
                    if abs(f - 1) > 0.002 and 0.01 < f < 100:
                        factors.append((i, f))
                # 沒有漲跌值：跳空太大＝分割；停牌後恢復且超過漲跌停幅度＝減資，用開盤當參考價
                elif oo and (oo / pc < 0.6 or oo / pc > 1.6 or (i - last > 1 and abs(oo / pc - 1) > 0.105)):
                    factors.append((i, oo / pc))
            o[i] = oo or cc; h[i] = hh or cc; l[i] = ll or cc; c[i] = cc; v[i] = sh or 0; amt[i] = am or 0
            last = i
        # 往回乘調整係數（只改變之前的價格水準，報酬率不變）
        cum = 1.0; fi = len(factors) - 1
        for i in range(nd - 1, -1, -1):
            while fi >= 0 and factors[fi][0] > i:
                cum *= factors[fi][1]; fi -= 1
            if cum != 1.0 and not isn(c[i]):
                o[i] *= cum; h[i] *= cum; l[i] *= cum; c[i] *= cum
        if sum(1 for x in c if not isn(x)) >= 120:
            stocks[code] = {'o': o, 'h': h, 'l': l, 'c': c, 'v': v, 'amt': amt}
    print('股票數', len(stocks), flush=True)
    # 法人（外資＋投信，股數）
    inst = {}
    for f in glob.glob(os.path.join(RS, 'inst', '*.json')):
        k = os.path.basename(f)[:10]
        if k in dates: inst[dates.index(k)] = json.load(open(f))
    for code, s in stocks.items():
        fl = array('d', [0.0]) * nd
        for i, m in inst.items():
            r = m.get(code)
            if r: fl[i] = (r[0] or 0) + (r[1] or 0)
        s['fl'] = fl
    # 月營收（研究補抓的＋網站的）
    months = {}
    for f in glob.glob(os.path.join(RS, 'revenue', '*.json')) + glob.glob(os.path.join(ROOT, 'data', 'fund', 'revenue', '*.json')):
        j = json.load(open(f, encoding='utf-8'))
        months[j['ym']] = {cd: (r[0] / r[2] - 1) for cd, r in j['d'].items() if r and r[0] is not None and r[2]}
    pickle.dump({'dates': dates, 'stocks': stocks, 'taiex': taiex, 'months': months}, open(os.path.join(RS, 'engine_cache.pkl'), 'wb'))
    print('完成', dates[0], '～', dates[-1], nd, '天；營收月數', len(months), flush=True)


def load():
    return pickle.load(open(os.path.join(RS, 'engine_cache.pkl'), 'rb'))


# ================================================================ 指標
def sma(a, n):
    out = array('d', [NAN]) * len(a); q = []; s = 0.0
    for i, x in enumerate(a):
        if isn(x): continue
        q.append(x); s += x
        if len(q) > n: s -= q.pop(0)
        if len(q) == n: out[i] = s / n
    return out


def ffill(a):
    out = array('d', a); last = NAN
    for i, x in enumerate(out):
        if isn(x): out[i] = last
        else: last = x
    return out


class Ctx:
    def __init__(self):
        D = load()
        self.dates, self.st, self.months = D['dates'], D['stocks'], D['months']
        self.nd = len(self.dates)
        nd = self.nd
        self.tw = ffill(array('d', D['taiex']))
        for code, s in self.st.items():
            c = s['c']
            s['cf'] = ffill(c); s['m20'] = sma(c, 20); s['m60'] = sma(c, 60); s['m120'] = sma(c, 120)
            a60 = array('d', [NAN]) * nd; tot = 0.0; q = []
            for i in range(nd):
                q.append(s['amt'][i]); tot += s['amt'][i]
                if len(q) > 60: tot -= q.pop(0)
                if len(q) == 60: a60[i] = tot / 60
            s['a60'] = a60
        self.codes = [c for c in self.st if c != '0050']
        self.rev = self._rev()
        self.macro = self._macro()
        self.split = max(i for i, d in enumerate(self.dates) if d <= TRAIN_END)

    def _rev(self):
        av = []
        for ym in self.months:
            y, m = map(int, ym.split('-')); y2, m2 = (y + 1, 1) if m == 12 else (y, m + 1)
            av.append((f'{y2}-{m2:02d}-11', ym))
        av.sort(); per = [None] * self.nd; k = -1
        for i, d in enumerate(self.dates):
            while k + 1 < len(av) and av[k + 1][0] <= d: k += 1
            if k >= 2: per[i] = [self.months[av[k - j][1]] for j in range(3)]
        return per

    def _macro(self):
        nd = self.nd; tw = self.tw
        m60, m120 = sma(tw, 60), sma(tw, 120)
        def us(name, n):
            rows = json.load(open(os.path.join(RS, 'macro', name + '.json')))
            d = [r[0] for r in rows]; c = [r[1] for r in rows]; out = [None] * nd; k = -1
            for i, day in enumerate(self.dates):
                while k + 1 < len(d) and d[k + 1] < day: k += 1
                if k >= n - 1: out[i] = (c[k], sum(c[k - n + 1:k + 1]) / n)
            return out
        sox, vix = us('sox', 50), us('vix', 1)
        twok = [not isn(m60[i]) and tw[i] > m60[i] for i in range(nd)]
        soxok = [bool(sox[i] and sox[i][0] > sox[i][1]) for i in range(nd)]
        score = []
        for i in range(nd):
            liq = [s for c, s in self.st.items() if s['a60'][i] >= MIN_AMT]
            br = sum(1 for s in liq if not isn(s['m60'][i]) and s['c'][i] > s['m60'][i]) / len(liq) if liq else 0
            score.append(twok[i] + (not isn(m120[i]) and tw[i] > m120[i]) + soxok[i] + bool(vix[i] and vix[i][0] < 25) + (br > 0.5))
        sm = [round(sum(score[max(0, i - 4):i + 1]) / min(5, i + 1)) for i in range(nd)]
        return {'none': [True] * nd, 'twii': twok, 'twii_sox': [a and b for a, b in zip(twok, soxok)], 'score': sm}


# ================================================================ 投資組合模擬（通用）
def sim(X, i0, i1, K, regime, entries=None, exit_fn=None, rebalance=None, trail=None, cap=None):
    """cap(i)＝第 i 天收盤後允許的最多持股檔數（大盤水位控管）；不給就是 K"""
    st = X.st; dates = X.dates
    cash, pos, trades, curve = 1.0, {}, [], []
    pbuy, psell = [], []
    for i in range(i0, i1 + 1):
        keep = []
        for code in dict.fromkeys(psell):
            if code not in pos: continue
            s = st[code]; px = s['o'][i]; pc = s['cf'][i - 1]
            if isn(px):
                # 停牌或下市：下市（之後都沒價格）就用最後價格賣
                if all(isn(s['c'][k]) for k in range(i, min(i + 60, X.nd))): px = pc
                else: keep.append(code); continue
            elif px <= pc * 0.905:
                keep.append(code); continue
            p = pos.pop(code); cash += p['sh'] * px * (1 - SELL)
            trades.append({'ret': px * (1 - SELL) / (p['px'] * (1 + BUY)) - 1, 'days': i - p['i'], 'in': dates[p['i']], 'code': code})
        psell = keep
        if pbuy:
            eq = cash + sum(p['sh'] * st[cd]['cf'][i - 1] for cd, p in pos.items())
            for code in pbuy:
                s = st[code]; px = s['o'][i]; pc = s['cf'][i - 1]
                if code in pos or isn(px) or len(pos) >= K or px >= pc * 1.095: continue
                amt = min(eq / K, cash)
                if amt < eq / K * 0.5: break
                cash -= amt; pos[code] = {'sh': amt / (px * (1 + BUY)), 'px': px, 'i': i, 'hi': px}
        pbuy = []
        curve.append(cash + sum(p['sh'] * st[cd]['cf'][i] for cd, p in pos.items()))
        if i >= i1: break
        for code, p in pos.items():
            s = st[code]; cc = s['c'][i]
            if isn(cc):
                if all(isn(s['c'][k]) for k in range(i, min(i + 60, X.nd))): psell.append(code)   # 已下市
                continue
            p['hi'] = max(p['hi'], cc)
            if trail and cc < p['hi'] * (1 - trail): psell.append(code)
            elif exit_fn and exit_fn(code, i, p): psell.append(code)
        tgt = rebalance(i) if rebalance else None
        if tgt is not None:
            ts = set(tgt); psell += [cd for cd in pos if cd not in ts]
            if regime[i]:
                free = (cap(i) if cap else K) - len(pos) + len(set(psell)); pbuy = [cd for cd in tgt if cd not in pos][:max(free, 0)]
        elif entries and regime[i]:
            free = (cap(i) if cap else K) - len(pos) + len(set(psell))
            if free > 0: pbuy = [cd for cd in entries(i) if cd not in pos][:free]
    for code, p in pos.items():
        trades.append({'ret': st[code]['cf'][i1] * (1 - SELL) / (p['px'] * (1 + BUY)) - 1, 'days': i1 - p['i'], 'in': dates[p['i']], 'code': code, 'open': True})
    return curve, trades


def stats(curve, trades=None):
    yrs = len(curve) / 245; pk, md = curve[0], 0
    for x in curve: pk = max(pk, x); md = min(md, x / pk - 1)
    cg = (curve[-1] / curve[0]) ** (1 / yrs) - 1
    out = {'cagr': cg, 'mdd': md, 'ratio': cg / -md if md else 0}
    if trades:
        w = [t['ret'] for t in trades if t['ret'] > 0]; ls = [t['ret'] for t in trades if t['ret'] <= 0]
        out.update(n=len(trades), win=len(w) / len(trades), pf=(sum(w) / -sum(ls)) if ls and sum(ls) else 0,
                   med=sorted(t['ret'] for t in trades)[len(trades) // 2])
        rs = sorted((t['ret'] for t in trades), reverse=True); tot = sum(rs)
        out['top10'] = sum(rs[:10]) / tot if tot > 0 else None
    return out


def yearly(curve, i0, dates):
    out, start, yr = {}, curve[0], dates[i0][:4]
    for k, x in enumerate(curve):
        d = dates[i0 + k][:4]
        if d != yr: out[yr] = curve[k - 1] / start - 1; start = curve[k - 1]; yr = d
    out[yr] = curve[-1] / start - 1
    return out


# ================================================================ 各模式
def mode_defs(X):
    st, rev, codes = X.st, X.rev, X.codes
    def liq(s, i): return s['a60'][i] >= MIN_AMT and not isn(s['c'][i])
    def surge(cd, i):
        if not rev[i]: return None
        y = [m.get(cd) for m in rev[i]]
        if None in y or y[0] < 0.2 or sum(y) / 3 < 0.15: return None
        return sorted(y)[1]
    # m1 趨勢突破＋營收
    def ent1(i):
        out = []
        for cd in codes:
            s = st[cd]; c = s['c'][i]
            if not liq(s, i) or isn(s['m120'][i]) or i < 65 or isn(s['m60'][i - 5]): continue
            if not (c > s['m60'][i] > s['m120'][i] and s['m60'][i] > s['m60'][i - 5]): continue
            prev = [x for x in s['c'][i - 20:i] if not isn(x)]
            if not prev or c <= max(prev): continue
            y = surge(cd, i)
            if y is None: continue
            r60 = c / s['cf'][i - 60] - 1 if not isn(s['cf'][i - 60]) else 0
            out.append((r60, cd))
        return [cd for _, cd in sorted(out, reverse=True)]
    # m1b 純技術突破（不看營收）
    def ent1b(i):
        out = []
        for cd in codes:
            s = st[cd]; c = s['c'][i]
            if not liq(s, i) or isn(s['m120'][i]) or i < 65 or isn(s['m60'][i - 5]): continue
            if not (c > s['m60'][i] > s['m120'][i] and s['m60'][i] > s['m60'][i - 5]): continue
            prev = [x for x in s['c'][i - 20:i] if not isn(x)]
            if not prev or c <= max(prev): continue
            out.append((c / s['cf'][i - 60] - 1 if not isn(s['cf'][i - 60]) else 0, cd))
        return [cd for _, cd in sorted(out, reverse=True)]
    # m4 營收月換股
    reb = {i for i in range(1, X.nd) if X.dates[i][8:] >= '11' and (X.dates[i - 1][8:] < '11' or X.dates[i][:7] != X.dates[i - 1][:7])}
    def rb4(i):
        if i not in reb or not rev[i]: return None
        sc = []
        for cd in codes:
            s = st[cd]
            if not liq(s, i) or isn(s['m60'][i]) or s['c'][i] <= s['m60'][i]: continue
            y = [m.get(cd) for m in rev[i]]
            if None in y or min(y) <= 0: continue
            sc.append((sorted(y)[1], cd))
        return [cd for _, cd in sorted(sc, reverse=True)[:20]]
    # m7 底部轉機
    def ent7(i):
        if not rev[i] or i < 250: return []
        out = []
        for cd in codes:
            y = [m.get(cd) for m in rev[i]]
            if None in y or not (y[0] > 0 and y[1] > 0 and y[2] < 0): continue
            s = st[cd]; c = s['c'][i]
            if not liq(s, i) or isn(s['m120'][i]) or c <= s['m120'][i]: continue
            if not any(not isn(s['c'][k]) and not isn(s['m120'][k]) and s['c'][k] <= s['m120'][k] for k in range(i - 5, i)): continue
            low = min(x for x in s['cf'][i - 249:i + 1] if not isn(x))
            if c > low * 1.3: continue
            out.append((y[0], cd))
        return [cd for _, cd in sorted(out, reverse=True)]
    def ex7(cd, i, p):
        s = st[cd]
        if not isn(s['m60'][i]) and s['c'][i] < s['m60'][i]: return True
        y = rev[i][0].get(cd) if rev[i] else None
        return y is not None and y < 0
    return {'ent1': ent1, 'ent1b': ent1b, 'rb4': rb4, 'ent7': ent7, 'ex7': ex7}


def etf_curve(X, i0, i1, regime=None):
    s = X.st['0050']; c, o = s['cf'], s['o']
    x, inpos, curve = 1.0, regime is None, [1.0]
    for i in range(i0 + 1, i1 + 1):
        want = True if regime is None else regime[i - 1]
        oo = o[i] if not isn(o[i]) else c[i - 1]
        if want and not inpos: x *= (1 - BUY) * c[i] / oo; inpos = True
        elif not want and inpos: x *= oo / c[i - 1] * (1 - SELL_ETF); inpos = False
        elif inpos: x *= c[i] / c[i - 1]
        curve.append(x)
    return curve


def run_modes():
    X = Ctx(); M = mode_defs(X); reg = X.macro
    i0 = 130; i1 = X.nd - 1
    print('期間', X.dates[i0], '～', X.dates[i1], '｜切分', X.dates[X.split], flush=True)
    configs = [
        ('m1 趨勢突破＋營收（濾網）', dict(K=10, regime=reg['twii_sox'], entries=M['ent1'], trail=0.20)),
        ('m1 趨勢突破＋營收（無濾網）', dict(K=10, regime=reg['none'], entries=M['ent1'], trail=0.20)),
        ('m1 回落15%', dict(K=10, regime=reg['twii_sox'], entries=M['ent1'], trail=0.15)),
        ('m1 回落25%', dict(K=10, regime=reg['twii_sox'], entries=M['ent1'], trail=0.25)),
        ('m1b 純技術突破（濾網）', dict(K=10, regime=reg['twii_sox'], entries=M['ent1b'], trail=0.20)),
        ('m4 營收月換股（濾網）', dict(K=20, regime=reg['twii_sox'], rebalance=M['rb4'])),
        ('m7 底部轉機（濾網）', dict(K=10, regime=reg['twii_sox'], entries=M['ent7'], exit_fn=M['ex7'])),
        ('m7 底部轉機（無濾網）', dict(K=10, regime=reg['none'], entries=M['ent7'], exit_fn=M['ex7'])),
    ]
    curves = {}
    for label, kw in configs:
        cv, tr = sim(X, i0, i1, **kw)
        curves[label] = cv
        show(X, label, cv, tr, i0)
    for label, rg in (('e 0050 一直抱', None), ('e 0050 擇時（濾網）', reg['twii_sox'])):
        cv = etf_curve(X, i0, i1, rg); curves[label] = cv; show(X, label, cv, None, i0)
    json.dump({'i0': i0, 'dates': X.dates, 'curves': curves, 'score': reg['score']}, open(os.path.join(RS, 'engine_curves.json'), 'w'))


def show(X, label, cv, tr, i0):
    sp = X.split - i0
    a, b, c = stats(cv[:sp + 1]), stats(cv[sp:]), stats(cv, tr)
    yrs = ' '.join(f"{y[2:]}:{v*100:+.0f}%" for y, v in yearly(cv, i0, X.dates).items())
    extra = f" 勝{c['win']*100:.0f}% 盈虧比{c['pf']:.2f} n{c['n']} 中位{c['med']*100:+.1f}% 前10筆{(c['top10'] or 0)*100:.0f}%" if tr else ''
    print(f"{label:26s} | 前段 {a['cagr']*100:6.1f}% {a['mdd']*100:4.0f}% | 後段 {b['cagr']*100:6.1f}% {b['mdd']*100:4.0f}% | 全期 {c['cagr']*100:6.1f}% {c['mdd']*100:4.0f}%{extra}\n    {yrs}", flush=True)




# ================================================================ 迭代：操盤員式調整＋資金配置（只用前段 2016-2020 挑，後段驗證）
def mix(curves, w, dates, i0):
    """每月初把資金依權重重新分配到各子策略曲線"""
    x, val, out = 1.0, None, [1.0]
    hold = {k: x * wt for k, wt in w.items()}
    for t in range(1, len(dates)):
        for k in hold: hold[k] *= curves[k][t] / curves[k][t - 1]
        tot = sum(hold.values()); out.append(tot)
        if dates[t][:7] != dates[t - 1][:7]: hold = {k: tot * wt for k, wt in w.items()}
    return out


def iterate():
    X = Ctx(); M = mode_defs(X); reg = X.macro; sc = reg['score']
    i0, i1 = 130, X.nd - 1; dts = X.dates[i0:i1 + 1]; sp = X.split - i0
    def hs(lim, base=None):
        def f(cd, i, p):
            if X.st[cd]['c'][i] < p['px'] * (1 - lim): return True
            return base(cd, i, p) if base else False
        return f
    s3 = [x >= 3 for x in sc]; s4 = [x >= 4 for x in sc]
    st = {}
    runs = {
        'm1': dict(K=10, regime=reg['twii_sox'], entries=M['ent1'], trail=0.20),
        'm1 停損10%': dict(K=10, regime=reg['twii_sox'], entries=M['ent1'], trail=0.20, exit_fn=hs(0.10)),
        'm1 環境分≥3': dict(K=10, regime=s3, entries=M['ent1'], trail=0.20),
        'm1 環境分≥4': dict(K=10, regime=s4, entries=M['ent1'], trail=0.20),
        'm1 ≥4＋停損10%': dict(K=10, regime=s4, entries=M['ent1'], trail=0.20, exit_fn=hs(0.10)),
        'm1 ≥4＋停損8%回落15%': dict(K=10, regime=s4, entries=M['ent1'], trail=0.15, exit_fn=hs(0.08)),
        'm4': dict(K=20, regime=reg['twii_sox'], rebalance=M['rb4']),
        'm4 環境分≥4': dict(K=20, regime=s4, rebalance=M['rb4']),
        'm4 停損12%': dict(K=20, regime=reg['twii_sox'], rebalance=M['rb4'], exit_fn=hs(0.12)),
    }
    cv = {}
    for k, kw in runs.items():
        c, tr = sim(X, i0, i1, **kw); cv[k] = c
    cv['0050'] = etf_curve(X, i0, i1); cv['0050擇時'] = etf_curve(X, i0, i1, reg['twii_sox'])
    cv['0050≥3'] = etf_curve(X, i0, i1, s3)
    def row(k, c):
        a, b, z = stats(c[:sp + 1]), stats(c[sp:]), stats(c)
        st[k] = (a['ratio'], f"{k:28s} 前段 {a['cagr']*100:5.1f}% {a['mdd']*100:4.0f}% 比{a['ratio']:.2f} | 後段 {b['cagr']*100:5.1f}% {b['mdd']*100:4.0f}% 比{b['ratio']:.2f} | 全期 {z['cagr']*100:5.1f}% {z['mdd']*100:4.0f}%")
    for k, c in cv.items(): row(k, c)
    stocks = [k for k in cv if not k.startswith('0050')]
    for sk in stocks:
        for ek in ('0050', '0050擇時', '0050≥3'):
            for w in (0.3, 0.5):
                row(f'{sk} {int(w*100)}+{ek} {int(100-w*100)}', mix(cv, {sk: w, ek: 1 - w}, dts, i0))
    for a, b in (('m1 ≥4＋停損10%', 'm4 環境分≥4'), ('m1', 'm4')):
        row(f'{a} 35+{b} 35+0050 30', mix(cv, {a: .35, b: .35, '0050': .3}, dts, i0))
    print('=== 單一策略 ===')
    for k in cv: print(st[k][1])
    print('=== 依前段（2016-2020）報酬/回撤比 排名前 15 ===')
    for r, line in sorted(st.values(), reverse=True)[:15]: print(line)
    json.dump({'i0': i0, 'dates': X.dates, 'curves': cv}, open(os.path.join(RS, 'engine_curves.json'), 'w'))


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'modes'
    {'build': build, 'modes': run_modes, 'iterate': iterate}[cmd]()
