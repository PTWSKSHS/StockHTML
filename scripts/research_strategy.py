"""研究：自己擬定的交易模式，做「投資組合」層級的模擬交易（最多同時持有 K 檔、資金有限、含手續費稅）。

兩大類模式（假設先講清楚，再用資料驗證，參數只在前段調、後段驗證）：
  T 趨勢突破：長線多頭（收盤 > 季線 > 半年線、季線上彎）＋ 今天收盤創 20 日新高 ＋（可選）營收大增
             出場：跌破月線／跌破季線／從持有期間最高收盤回落 15%
  M 多頭拉回：長線多頭（收盤 > 半年線、季線 > 半年線）＋ 短線超跌 RSI(2) < 10 ＋（可選）營收大增
             出場：收盤站回 5 日線／RSI(2) > 70；最多抱 10 天；（可選）虧 10% 停損
大環境濾網（只限制「新買進」，已持有的照出場規則）：無／加權指數 > 季線／再加上費半 > 50 日線
共同：日均成交值 ≥ 5000 萬、一般股票（4 位數代號）；訊號在收盤算，隔天開盤成交；
     買 0.1425%、賣 0.1425%＋證交稅 0.3%；每筆投入「當時總資產 ÷ K」。
價格用還原分割／減資（開盤 ÷ 前收 < 0.6 或 > 1.6 的跳空），沒有還原除息（對多單偏保守）。
注意：股票清單是「現在還有上市櫃」的公司，下市的不在裡面（倖存者偏差，結果會偏樂觀）。

用法：python scripts/research_strategy.py  → 印出結果、存 research/strategy.json
"""
import glob, json, os, sys
from multiprocessing import Pool

sys.path.insert(0, os.path.dirname(__file__))
import research_chip_lead as base  # noqa: E402

DATES, DI, ND, ROOT, DATA = base.DATES, base.DI, base.ND, base.ROOT, base.DATA
TRAIN_END = '2024-06-30'
BUY, SELL = 0.001425, 0.001425 + 0.003
K = 10
MIN_AMT = 5e7


# ---------------------------------------------------------------- 外部資料
def load_rev_ok():
    """per[i] = {代號: True}：當天（只用已公布月份）營收大增：最新月年增 ≥20%、近 3 月平均 ≥15%"""
    from research_chip_rev import load_rev
    per = load_rev()
    out = [None] * ND
    cache = {}
    for i, p in enumerate(per):
        if not p:
            continue
        key = id(p[0])
        if key not in cache:
            ok = set()
            for code, y0 in p[0].items():
                y1, y2 = p[1].get(code), p[2].get(code)
                if y1 is not None and y2 is not None and y0 >= 0.20 and (y0 + y1 + y2) / 3 >= 0.15:
                    ok.add(code)
            cache[key] = ok
        out[i] = cache[key]
    return out


def macro_ok():
    """回傳 dict：'twii'、'twii_sox' → [bool]*ND（第 i 天收盤時已知的狀態）"""
    tw = {r[0]: r[1] for r in json.load(open(os.path.join(DATA, 'market', 'taiex.json'), encoding='utf-8'))['rows']}
    sox = json.load(open(os.path.join(ROOT, 'research', 'macro', 'sox.json')))
    twc = [tw.get(d) for d in DATES]
    for i in range(1, ND):
        if twc[i] is None:
            twc[i] = twc[i - 1]
    tw_ok = [False] * ND
    for i in range(60, ND):
        tw_ok[i] = twc[i] > sum(twc[i - 59:i + 1]) / 60
    # 費半：用「台股這天之前」的最後一個美股收盤（美股晚上才收）
    sd = [r[0] for r in sox]; sc = [r[1] for r in sox]
    sma = [None] * len(sc)
    for k in range(49, len(sc)):
        sma[k] = sum(sc[k - 49:k + 1]) / 50
    sox_ok = [False] * ND
    k = -1
    for i, d in enumerate(DATES):
        while k + 1 < len(sd) and sd[k + 1] < d:
            k += 1
        sox_ok[i] = k >= 0 and sma[k] is not None and sc[k] > sma[k]
    return {'none': [True] * ND, 'twii': tw_ok, 'twii_sox': [a and b for a, b in zip(tw_ok, sox_ok)]}, twc


# ---------------------------------------------------------------- 每檔股票
def adjust(o, h, l, c):
    """分割／減資跳空：把之前的價格等比例縮放"""
    last = None
    for i in range(ND):
        if c[i] is None:
            continue
        if last is not None:
            r = o[i] / c[last]
            if r < 0.6 or r > 1.6:
                f = o[i] / c[last]
                for j in range(i):
                    if c[j] is not None:
                        o[j] *= f; h[j] *= f; l[j] *= f; c[j] *= f
        last = i


def sma(a, n):
    out = [None] * ND; s = 0.0; q = []
    for i, x in enumerate(a):
        if x is None:
            continue
        q.append(x); s += x
        if len(q) > n:
            s -= q.pop(0)
        if len(q) == n:
            out[i] = s / n
    return out


def rsi2(c):
    out = [None] * ND; au = ad = None; prev = None; a = 0.5
    for i, x in enumerate(c):
        if x is None:
            continue
        if prev is not None:
            u, d = max(x - prev, 0), max(prev - x, 0)
            au = u if au is None else au * (1 - a) + u * a
            ad = d if ad is None else ad * (1 - a) + d * a
            out[i] = 100.0 if ad == 0 else 100 - 100 / (1 + au / ad)
        prev = x
    return out


G = {}


def init(rev):
    G['rev'] = rev


def process(fp):
    j = json.load(open(fp, encoding='utf-8'))
    code = j['code']
    if not (len(code) == 4 and code[0] in '123456789'):
        return None
    o = [None] * ND; h = [None] * ND; l = [None] * ND; c = [None] * ND; v = [0.0] * ND
    n = 0
    for b in j['bars']:
        if b[0] in DI and all(x is not None for x in b[1:6]) and b[4] > 0 and b[1] > 0:
            i = DI[b[0]]; o[i], h[i], l[i], c[i], v[i] = b[1], b[2], b[3], b[4], b[5] * 1000.0; n += 1
    if n < 250:
        return None
    amt = [None] * ND; s = 0.0
    raw = [(c[i] or 0) * v[i] for i in range(ND)]
    for i in range(ND):
        s += raw[i]
        if i >= 60:
            s -= raw[i - 60]
        if i >= 59:
            amt[i] = s / 60
    adjust(o, h, l, c)
    m5, m20, m60, m120 = sma(c, 5), sma(c, 20), sma(c, 60), sma(c, 120)
    r2 = rsi2(c)
    rev = G['rev']
    cand = {'T': [], 'TR': [], 'M': [], 'MR': [], 'T60': [], 'TR60': []}
    for i in range(130, ND - 1):
        if c[i] is None or amt[i] is None or amt[i] < MIN_AMT or m120[i] is None or m60[i - 5] is None:
            continue
        rok = bool(rev[i]) and code in rev[i]
        # T：趨勢突破
        prev20 = [x for x in c[i - 20:i] if x is not None]
        if c[i] > m60[i] > m120[i] and m60[i] > m60[i - 5] and prev20 and c[i] > max(prev20):
            ci60 = next((c[k] for k in range(i - 60, i - 50) if c[k] is not None), None)
            score = c[i] / ci60 - 1 if ci60 else 0
            cand['T'].append((i, score))
            if rok:
                cand['TR'].append((i, score))
        prev60 = [x for x in c[i - 60:i] if x is not None]
        if c[i] > m60[i] > m120[i] and m60[i] > m60[i - 5] and prev60 and c[i] > max(prev60):
            ci60 = next((c[k] for k in range(i - 60, i - 50) if c[k] is not None), None)
            score = c[i] / ci60 - 1 if ci60 else 0
            cand['T60'].append((i, score))
            if rok:
                cand['TR60'].append((i, score))
        # M：多頭拉回
        if r2[i] is not None and r2[i] < 10 and c[i] > m120[i] and m60[i] > m120[i]:
            cand['M'].append((i, -r2[i]))
            if rok:
                cand['MR'].append((i, -r2[i]))
    return code, {'o': o, 'c': c, 'm5': m5, 'm20': m20, 'm60': m60, 'r2': r2}, cand


# ---------------------------------------------------------------- 投資組合模擬
def simulate(stocks, cands, kind, exit_rule, stop, regime_ok, i0, i1, trail=0.15, K=K):
    """kind: 'T'/'M'；exit_rule: ma20/ma60/trail15（T）、ma5/rsi70（M）；stop: None 或 0.10"""
    by_day = {}
    for code, lst in cands.items():
        for i, sc in lst:
            if i0 <= i < i1:
                by_day.setdefault(i, []).append((sc, code))
    cash, pos, trades, curve = 1.0, {}, [], []
    pending_buy, pending_sell = [], []
    for i in range(i0, i1 + 1):
        # 1) 開盤：執行昨天收盤決定的賣出、買進
        keep = []
        for code in pending_sell:
            s0 = stocks[code]; px = s0['o'][i]; pc = s0['c'][i - 1]
            if px is None or (pc and px <= pc * 0.905):      # 沒開盤或開盤跌停：賣不掉，明天再賣
                keep.append(code); continue
            p = pos.pop(code)
            cash += p['sh'] * px * (1 - SELL)
            trades.append({'ret': px * (1 - SELL) / (p['px'] * (1 + BUY)) - 1, 'days': i - p['i'], 'in': DATES[p['i']], 'code': code})
        pending_sell = keep
        if pending_buy:
            eq = cash + sum(p['sh'] * (stocks[cd]['c'][i - 1] or p['last']) for cd, p in pos.items())
            for code in pending_buy:
                px = stocks[code]['o'][i]; pc = stocks[code]['c'][i - 1]
                if px is None or len(pos) >= K or (pc and px >= pc * 1.095):   # 開盤漲停：買不到
                    continue
                amt = min(eq / K, cash)
                if amt < eq / K * 0.5:
                    break
                sh = amt / (px * (1 + BUY)); cash -= amt
                pos[code] = {'sh': sh, 'px': px, 'i': i, 'hi': px, 'last': px}
        pending_buy = []
        # 2) 收盤：更新持股、決定明天的動作
        val = 0.0
        for code, p in pos.items():
            s = stocks[code]; cc = s['c'][i]
            if cc is None:
                val += p['sh'] * p['last']; continue
            p['last'] = cc; p['hi'] = max(p['hi'], cc); val += p['sh'] * cc
            if i >= i1 or code in pending_sell:
                continue
            out = False
            if stop and cc < p['px'] * (1 - stop):
                out = True
            elif exit_rule == 'ma20':
                out = s['m20'][i] is not None and cc < s['m20'][i]
            elif exit_rule == 'ma60':
                out = s['m60'][i] is not None and cc < s['m60'][i]
            elif exit_rule == 'trail15':
                out = cc < p['hi'] * (1 - trail)
            elif exit_rule == 'ma5':
                out = s['m5'][i] is not None and cc > s['m5'][i]
            elif exit_rule == 'rsi70':
                out = s['r2'][i] is not None and s['r2'][i] > 70
            if kind == 'M' and i - p['i'] >= 9:
                out = True
            if out:
                pending_sell.append(code)
        curve.append(cash + val)
        if pending_sell and i < i1:
            pending_sell = list(dict.fromkeys(pending_sell))
        if i < i1 and regime_ok[i]:
            free = K - len(pos) + len(pending_sell)
            if free > 0 and i in by_day:
                for sc, code in sorted(by_day[i], reverse=True):
                    if code not in pos and len(pending_buy) < free:
                        pending_buy.append(code)
    # 期末平倉（算交易統計用；淨值已含市值）
    for code, p in pos.items():
        trades.append({'ret': p['last'] * (1 - SELL) / (p['px'] * (1 + BUY)) - 1, 'days': i1 - p['i'], 'in': DATES[p['i']], 'code': code, 'open': True})
    return curve, trades


def stats(curve, trades, i0, i1):
    yrs = (i1 - i0) / 245
    peak, mdd = curve[0], 0
    for x in curve:
        peak = max(peak, x); mdd = min(mdd, x / peak - 1)
    w = [t['ret'] for t in trades if t['ret'] > 0]; ls = [t['ret'] for t in trades if t['ret'] <= 0]
    return {'cagr': curve[-1] ** (1 / yrs) - 1, 'mdd': mdd, 'n': len(trades),
            'win': len(w) / len(trades) if trades else 0,
            'avgw': sum(w) / len(w) if w else 0, 'avgl': sum(ls) / len(ls) if ls else 0,
            'pf': sum(w) / -sum(ls) if ls and sum(ls) else 0,
            'days': sum(t['days'] for t in trades) / len(trades) if trades else 0}


def main():
    rev = load_rev_ok()
    reg, twc = macro_ok()
    files = sorted(glob.glob(os.path.join(DATA, 'kline', '*.json')))
    with Pool(initializer=init, initargs=(rev,)) as pool:
        rows = [r for r in pool.map(process, files, chunksize=8) if r]
    stocks = {code: s for code, s, _ in rows}
    print('股票數', len(stocks), flush=True)
    split = max(i for i, d in enumerate(DATES) if d <= TRAIN_END)
    periods = {'train': (130, split), 'val': (split, ND - 1)}
    # 基準：加權指數（價格指數，不含股息）、等權重全部股票
    bench = {}
    for per, (i0, i1) in periods.items():
        yrs = (i1 - i0) / 245
        tw = [twc[i] for i in range(i0, i1 + 1)]
        pk, md = tw[0], 0
        for x in tw:
            pk = max(pk, x); md = min(md, x / pk - 1)
        bench[per] = {'twii_cagr': (tw[-1] / tw[0]) ** (1 / yrs) - 1, 'twii_mdd': md}
    configs = []
    for rv in ('', 'R'):
        for ex in ('ma20', 'ma60', 'trail15'):
            for rg in ('none', 'twii', 'twii_sox'):
                configs.append(('T' + rv, 'T', ex, None, rg))
        for ex in ('ma5', 'rsi70'):
            for st in (None, 0.10):
                for rg in ('none', 'twii', 'twii_sox'):
                    configs.append(('M' + rv, 'M', ex, st, rg))
    out = []
    for name, kind, ex, st, rg in configs:
        cands = {code: cd[name] for code, _, cd in rows}
        rec = {'name': name, 'exit': ex, 'stop': st, 'regime': rg}
        for per, (i0, i1) in periods.items():
            curve, trades = simulate(stocks, cands, kind, ex, st, reg[rg], i0, i1)
            rec[per] = stats(curve, trades, i0, i1)
            if per == 'val':
                rec['val_trades'] = sorted(trades, key=lambda t: t['in'])[-15:]
        out.append(rec)
        print(name, ex, st, rg, 'done', flush=True)
    json.dump({'bench': bench, 'configs': out}, open(os.path.join(ROOT, 'research', 'strategy.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('\n基準 加權指數（不含股息）：', {p: f"年化 {b['twii_cagr']*100:.1f}% 最大回落 {b['twii_mdd']*100:.0f}%" for p, b in bench.items()})
    print(f"{'模式':4s} {'出場':7s} {'停損':4s} {'大盤':8s} | 前段：年化 回落 勝率 均賺 均賠 盈虧比 筆數 天數 | 後段：同")
    for r in out:
        cells = []
        for per in ('train', 'val'):
            s = r[per]
            cells.append(f"{s['cagr']*100:6.1f}% {s['mdd']*100:5.0f}% {s['win']*100:4.0f}% {s['avgw']*100:5.1f}% {s['avgl']*100:5.1f}% {s['pf']:4.2f} {s['n']:4d} {s['days']:4.0f}")
        print(f"{r['name']:4s} {r['exit']:7s} {str(r['stop'] or '-'):4s} {r['regime']:8s} | {cells[0]} | {cells[1]}")


def yearly(curve, i0):
    out, start, yr = {}, curve[0], DATES[i0][:4]
    for k, x in enumerate(curve):
        d = DATES[i0 + k][:4]
        if d != yr:
            out[yr] = curve[k - 1] / start - 1; start = curve[k - 1]; yr = d
    out[yr] = curve[-1] / start - 1
    return out


def robust():
    """第二階段：趨勢突破的參數穩健度、每年報酬、等權重基準（含漲跌停限制）"""
    rev = load_rev_ok()
    reg, twc = macro_ok()
    files = sorted(glob.glob(os.path.join(DATA, 'kline', '*.json')))
    with Pool(initializer=init, initargs=(rev,)) as pool:
        rows = [r for r in pool.map(process, files, chunksize=8) if r]
    stocks = {code: s for code, s, _ in rows}
    split = max(i for i, d in enumerate(DATES) if d <= TRAIN_END)
    periods = {'train': (130, split), 'val': (split, ND - 1), 'all': (130, ND - 1)}
    # 等權重基準：每天所有「成交值夠大」股票的平均報酬
    ew = {}
    for per, (i0, i1) in periods.items():
        x, curve = 1.0, [1.0]
        for i in range(i0 + 1, i1 + 1):
            rs = [s['c'][i] / s['c'][i - 1] - 1 for s in stocks.values() if s['c'][i] and s['c'][i - 1]]
            x *= 1 + sum(rs) / len(rs); curve.append(x)
        st = stats(curve, [], i0, i1)
        tw = twc[i1] / twc[i0]
        ew[per] = {'ew_cagr': st['cagr'], 'ew_mdd': st['mdd'], 'twii_cagr': tw ** (245 / (i1 - i0)) - 1}
    print('基準：', json.dumps(ew, ensure_ascii=False))
    res = []
    def run(name, kind, ex, rg, trail=0.15, k=K, stop=None):
        cands = {code: cd[name] for code, _, cd in rows}
        rec = {'name': name, 'exit': ex, 'regime': rg, 'trail': trail, 'K': k}
        for per, (i0, i1) in periods.items():
            curve, trades = simulate(stocks, cands, kind, ex, stop, reg[rg], i0, i1, trail=trail, K=k)
            rec[per] = stats(curve, trades, i0, i1)
            if per == 'all':
                rec['yearly'] = yearly(curve, i0)
        res.append(rec)
        line = ' | '.join(f"{rec[p]['cagr']*100:6.1f}% {rec[p]['mdd']*100:4.0f}% 勝{rec[p]['win']*100:3.0f}% 盈虧比{rec[p]['pf']:4.2f} n{rec[p]['n']:4d}" for p in ('train', 'val'))
        yrs = ' '.join(f"{y[2:]}:{v*100:+.0f}%" for y, v in rec['yearly'].items())
        print(f"{name:5s} {ex:7s} {rg:8s} 回落{int(trail*100):2d}% K{k:2d} | {line} | {yrs}", flush=True)
    for name in ('T', 'TR', 'T60', 'TR60'):
        for rg in ('none', 'twii', 'twii_sox'):
            for tr in (0.10, 0.15, 0.20, 0.25):
                run(name, 'T', 'trail15', rg, trail=tr)
    for name in ('T', 'TR'):
        for k in (5, 20):
            run(name, 'T', 'trail15', 'twii_sox', k=k)
    # 對照：高勝率的拉回模式
    run('M', 'M', 'rsi70', 'twii_sox'); run('MR', 'M', 'rsi70', 'twii_sox')
    json.dump({'bench': ew, 'configs': res}, open(os.path.join(ROOT, 'research', 'strategy_robust.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


if __name__ == '__main__':
    robust() if 'robust' in sys.argv else main()
