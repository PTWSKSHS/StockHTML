"""研究：再測 4 種交易模式（接續 research_strategy.py，共用資料、成本與漲跌停規則）

  4 營收動能月換股：每月 11 日後第一個交易日，挑營收年增（近 3 月中間值）最高、站上季線的 K 檔；下次換股不在名單就賣
  5 強勢股輪動    ：每月第一個交易日，挑「120 天前到 20 天前」漲幅最大、站上季線的 K 檔；每月換股（可加跌破季線就賣）
  6 大盤擇時 0050 ：加權 > 季線（可再加費半 > 50 日線）就全部買 0050，否則抱現金
  7 底部轉機      ：營收年增由負轉正連 2 個月 ＋ 股價 5 天內剛站上半年線 ＋ 離一年低點 ≤ 30%；跌破季線或營收年增轉負就賣
大環境濾網（4、5、7）：只限制新買進。
用法：python scripts/research_strategy2.py → 印出結果、存 research/strategy2.json
"""
import glob, json, os, sys
from multiprocessing import Pool

sys.path.insert(0, os.path.dirname(__file__))
import research_strategy as R  # noqa: E402
from research_chip_rev import load_rev  # noqa: E402

DATES, DI, ND, DATA, ROOT = R.DATES, R.DI, R.ND, R.DATA, R.ROOT
BUY, SELL = R.BUY, R.SELL


def process(fp):
    j = json.load(open(fp, encoding='utf-8'))
    code = j['code']
    if not (len(code) == 4 and code[0] in '123456789'):
        return None
    o = [None] * ND; h = [None] * ND; l = [None] * ND; c = [None] * ND; v = [0.0] * ND; n = 0
    for b in j['bars']:
        if b[0] in DI and all(x is not None for x in b[1:6]) and b[4] > 0 and b[1] > 0:
            i = DI[b[0]]; o[i], h[i], l[i], c[i], v[i] = b[1], b[2], b[3], b[4], b[5] * 1000.0; n += 1
    if n < 250:
        return None
    amt = [None] * ND; s = 0.0; raw = [(c[i] or 0) * v[i] for i in range(ND)]
    for i in range(ND):
        s += raw[i]
        if i >= 60: s -= raw[i - 60]
        if i >= 59: amt[i] = s / 60
    R.adjust(o, h, l, c)
    # 補前值（停牌日）方便算報酬
    cf = c[:]
    for i in range(1, ND):
        if cf[i] is None: cf[i] = cf[i - 1]
    low250 = [None] * ND
    for i in range(250, ND):
        w = [x for x in cf[i - 249:i + 1] if x is not None]
        low250[i] = min(w) if w else None
    return code, {'o': o, 'c': c, 'cf': cf, 'm60': R.sma(c, 60), 'm120': R.sma(c, 120), 'amt': amt, 'low250': low250}


def sim(stocks, i0, i1, K, regime, entries=None, exit_fn=None, rebalance=None):
    """通用投資組合模擬。
    entries(i) → 依優先順序的代號清單（事件型，有空位才買）
    rebalance(i) → None（今天不換股）或目標清單（不在清單的賣、清單中沒持有的買）
    exit_fn(code, i, p) → True 表示收盤觸發賣出"""
    cash, pos, trades, curve = 1.0, {}, [], []
    pbuy, psell = [], []
    for i in range(i0, i1 + 1):
        keep = []
        for code in dict.fromkeys(psell):
            if code not in pos: continue
            s = stocks[code]; px = s['o'][i]; pc = s['cf'][i - 1]
            if px is None or (pc and px <= pc * 0.905):
                keep.append(code); continue
            p = pos.pop(code); cash += p['sh'] * px * (1 - SELL)
            trades.append({'ret': px * (1 - SELL) / (p['px'] * (1 + BUY)) - 1, 'days': i - p['i'], 'in': DATES[p['i']], 'code': code})
        psell = keep
        if pbuy:
            eq = cash + sum(p['sh'] * stocks[cd]['cf'][i - 1] for cd, p in pos.items())
            for code in pbuy:
                s = stocks[code]; px = s['o'][i]; pc = s['cf'][i - 1]
                if code in pos or px is None or len(pos) >= K or (pc and px >= pc * 1.095):
                    continue
                amt = min(eq / K, cash)
                if amt < eq / K * 0.5: break
                cash -= amt; pos[code] = {'sh': amt / (px * (1 + BUY)), 'px': px, 'i': i, 'hi': px}
        pbuy = []
        val = sum(p['sh'] * stocks[cd]['cf'][i] for cd, p in pos.items())
        curve.append(cash + val)
        if i >= i1:
            break
        for code, p in pos.items():
            if exit_fn and stocks[code]['c'][i] is not None and exit_fn(code, i, p):
                psell.append(code)
        tgt = rebalance(i) if rebalance else None
        if tgt is not None:
            tset = set(tgt)
            psell += [cd for cd in pos if cd not in tset]
            if regime[i]:
                free = K - len(pos) + len(set(psell))
                pbuy = [cd for cd in tgt if cd not in pos][:max(free, 0)]
        elif entries and regime[i]:
            free = K - len(pos) + len(set(psell))
            if free > 0:
                pbuy = [cd for cd in entries(i) if cd not in pos][:free]
    for code, p in pos.items():
        trades.append({'ret': stocks[code]['cf'][i1] * (1 - SELL) / (p['px'] * (1 + BUY)) - 1, 'days': i1 - p['i'], 'in': DATES[p['i']], 'code': code, 'open': True})
    return curve, trades


def main():
    reg, twc = R.macro_ok()
    rev = load_rev()                       # rev[i] = [最新月 {code: yoy}, 前一月, 前二月]
    files = sorted(glob.glob(os.path.join(DATA, 'kline', '*.json')))
    with Pool() as pool:
        rows = [r for r in pool.map(process, files, chunksize=8) if r]
    stocks = dict(rows)
    codes = list(stocks)
    print('股票數', len(stocks), flush=True)
    split = max(i for i, d in enumerate(DATES) if d <= R.TRAIN_END)
    periods = {'train': (130, split), 'val': (split, ND - 1), 'all': (130, ND - 1)}  # 跟 research_strategy 同起點

    def liquid_up(code, i, ma='m60'):
        s = stocks[code]; c = s['c'][i]
        return c is not None and s['amt'][i] and s['amt'][i] >= R.MIN_AMT and s[ma][i] is not None and c > s[ma][i]

    # ---- 換股日 ----
    reb_rev = set(); reb_mom = set()
    for i in range(1, ND):
        if DATES[i][:7] != DATES[i - 1][:7]:
            reb_mom.add(i)
        if DATES[i][8:] >= '11' and (DATES[i - 1][8:] < '11' or DATES[i][:7] != DATES[i - 1][:7]):
            reb_rev.add(i)

    def mode4(K, ma):
        def rb(i):
            if i not in reb_rev or not rev[i]: return None
            m0, m1, m2 = rev[i]; sc = []
            for cd in codes:
                y = (m0.get(cd), m1.get(cd), m2.get(cd))
                if None in y or min(y) <= 0 or not liquid_up(cd, i, ma): continue
                sc.append((sorted(y)[1], cd))
            return [cd for _, cd in sorted(sc, reverse=True)[:K]]
        return rb

    def mode5(K):
        def rb(i):
            if i not in reb_mom or i < 130: return None
            sc = []
            for cd in codes:
                s = stocks[cd]
                if not liquid_up(cd, i): continue
                a, b = s['cf'][i - 120], s['cf'][i - 20]
                if a and b: sc.append((b / a - 1, cd))
            return [cd for _, cd in sorted(sc, reverse=True)[:K]]
        return rb

    def below(ma):
        return lambda cd, i, p: stocks[cd]['c'][i] < (stocks[cd][ma][i] or 0)

    def mode7_entries(i):
        if not rev[i]: return []
        m0, m1, m2 = rev[i]; out = []
        for cd in codes:
            y0, y1, y2 = m0.get(cd), m1.get(cd), m2.get(cd)
            if y0 is None or y1 is None or y2 is None or not (y0 > 0 and y1 > 0 and y2 < 0): continue
            s = stocks[cd]; c = s['c'][i]
            if c is None or not s['amt'][i] or s['amt'][i] < R.MIN_AMT or s['m120'][i] is None or s['low250'][i] is None: continue
            if not (c > s['m120'][i] and any(s['c'][k] is not None and s['m120'][k] is not None and s['c'][k] <= s['m120'][k] for k in range(i - 5, i))): continue
            if c > s['low250'][i] * 1.3: continue
            out.append((y0, cd))
        return [cd for _, cd in sorted(out, reverse=True)]

    def mode7_exit(cd, i, p):
        s = stocks[cd]
        if s['m60'][i] is not None and s['c'][i] < s['m60'][i]: return True
        y = rev[i][0].get(cd) if rev[i] else None
        return y is not None and y < 0

    out = []
    def run(label, **kw):
        rec = {'label': label}
        for per, (i0, i1) in periods.items():
            curve, trades = sim(stocks, i0, i1, **kw)
            rec[per] = R.stats(curve, trades, i0, i1)
            if per == 'all':
                rec['yearly'] = R.yearly(curve, i0)
                rs = sorted((t['ret'] for t in trades), reverse=True); tot = sum(rs)
                rec['top10share'] = sum(rs[:10]) / tot if tot > 0 else None
                rec['median'] = rs[len(rs) // 2] if rs else None
        out.append(rec); show(rec)

    for rg in ('none', 'twii_sox'):
        for ma in ('m60', 'm120'):
            run(f'4 營收月換股 {ma} {rg}', K=10, regime=reg[rg], rebalance=mode4(10, ma))
        run(f'5 強勢輪動 {rg}', K=10, regime=reg[rg], rebalance=mode5(10))
        run(f'5 強勢輪動+破季線賣 {rg}', K=10, regime=reg[rg], rebalance=mode5(10), exit_fn=below('m60'))
        run(f'7 底部轉機 {rg}', K=10, regime=reg[rg], entries=mode7_entries, exit_fn=mode7_exit)
    for K in (5, 20):
        run(f'4 營收月換股 m60 twii_sox K{K}', K=K, regime=reg['twii_sox'], rebalance=mode4(K, 'm60'))
        run(f'5 強勢輪動 twii_sox K{K}', K=K, regime=reg['twii_sox'], rebalance=mode5(K))

    # ---- 6 大盤擇時 0050（ETF 證交稅 0.1%）----
    j = json.load(open(os.path.join(DATA, 'kline', '0050.json'), encoding='utf-8'))
    o = [None] * ND; c = [None] * ND; h = [None] * ND; l = [None] * ND
    for b in j['bars']:
        if b[0] in DI: i = DI[b[0]]; o[i], h[i], l[i], c[i] = b[1], b[2], b[3], b[4]
    R.adjust(o, h, l, c)
    for i in range(1, ND):
        if c[i] is None: c[i] = c[i - 1]; o[i] = c[i]
    es = 0.001425 + 0.001
    for rg in ('hold', 'twii', 'twii_sox'):
        rec = {'label': f'6 大盤擇時 0050 {rg}'}
        for per, (i0, i1) in periods.items():
            x, inpos, curve, trades, ent, ei = 1.0, False, [], [], None, None
            for i in range(i0, i1 + 1):
                if i > i0:
                    want = True if rg == 'hold' else reg[rg][i - 1]
                    if want and not inpos:
                        x *= (1 - BUY); inpos = True; ent, ei = o[i], i
                        x *= c[i] / o[i]
                    elif not want and inpos:
                        x *= o[i] / c[i - 1] * (1 - es); inpos = False
                        trades.append({'ret': o[i] * (1 - es) / (ent * (1 + BUY)) - 1, 'days': i - ei, 'in': DATES[ei]})
                    elif inpos:
                        x *= c[i] / c[i - 1]
                curve.append(x)
            if inpos: trades.append({'ret': c[i1] / (ent * (1 + BUY)) - 1, 'days': i1 - ei, 'in': DATES[ei], 'open': True})
            rec[per] = R.stats(curve, trades, i0, i1)
            if per == 'all': rec['yearly'] = R.yearly(curve, i0); rec['top10share'] = None; rec['median'] = None
        out.append(rec); show(rec)
    json.dump(out, open(os.path.join(ROOT, 'research', 'strategy2.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


def show(r):
    cell = lambda s: f"{s['cagr']*100:6.1f}% {s['mdd']*100:4.0f}% 勝{s['win']*100:3.0f}% 盈虧比{s['pf']:4.2f} n{s['n']:4d}"
    yrs = ' '.join(f"{y[2:]}:{v*100:+.0f}%" for y, v in r['yearly'].items())
    extra = f" 前10筆佔{r['top10share']*100:.0f}% 中位{r['median']*100:+.1f}%" if r.get('top10share') else ''
    print(f"{r['label']:28s} | {cell(r['train'])} | {cell(r['val'])} | 全期 {r['all']['cagr']*100:5.1f}% {r['all']['mdd']*100:4.0f}% | {yrs}{extra}", flush=True)


if __name__ == '__main__':
    main()
