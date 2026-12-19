"""研究：「操盤員」模擬——每天收盤後依大環境、技術、基本面、籌碼綜合判斷，彈性調整持股，而不是只用一招。

每天收盤後的流程（全部只用當天收盤前已知的資料，隔天開盤執行）：
 1. 看大環境（0～5 分）：加權 > 季線、加權 > 半年線、費半 > 50 日線、VIX < 25、市場廣度（站上季線的股票 > 50%）
      ≥4 分＝多頭：最多 10 檔、移動停利 20%、可以追突破
      2～3 分＝盤整：最多 6 檔、移動停利 15%、只追「營收＋籌碼都好」的突破
      ≤1 分＝空頭：最多 2 檔、移動停利 10%、只做「底部轉機」
    環境變差時持股超過上限 → 先賣最弱的（持有報酬最差的）減碼。
 2. 檢查手上每一檔（任何一項成立就賣）：
      - 從持有期間最高收盤回落超過「當下環境」的停利幅度
      - 虧損超過 12%（硬停損）
      - 基本面轉壞：最新月營收年增 < 0
      - 籌碼轉壞：外資＋投信近 10 天賣超 ≥ 成交量 5%，而且跌破月線
      - 底部轉機單：跌破季線
 3. 找新股票（有空位才買，依綜合分數排序）：
      突破型：收盤 > 季線 > 半年線、季線上彎、創 20 日新高、營收大增（最新月年增 ≥20%、3 月平均 ≥15%）、EPS 為正
      轉機型：營收年增由負轉正連 2 個月、5 天內剛站上半年線、離一年低點 ≤ 30%
      綜合分數＝近 60 日漲幅排名 + 營收年增排名 + 籌碼加分（外資＋投信 20 天買超 ≥ 成交量 5%）
另外跑「拿掉某一項判斷」的版本，看每個判斷到底有沒有幫助；並輸出操盤日誌（每筆的買進、賣出理由）。
用法：python scripts/research_trader.py
"""
import glob, json, os, sys
from multiprocessing import Pool

sys.path.insert(0, os.path.dirname(__file__))
import research_strategy as R  # noqa: E402
import research_chip_lead as base  # noqa: E402
from research_chip_rev import load_rev  # noqa: E402

DATES, DI, ND, DATA, ROOT = R.DATES, R.DI, R.ND, R.DATA, R.ROOT
BUY, SELL = R.BUY, R.SELL
G = {}


def init(inst):
    G['inst'] = inst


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
    cf = c[:]
    for i in range(1, ND):
        if cf[i] is None: cf[i] = cf[i - 1]
    m20, m60, m120 = R.sma(c, 20), R.sma(c, 60), R.sma(c, 120)
    inst = G['inst']
    fl = [0.0] * ND
    for i in range(ND):
        x = inst.get(i)
        if x and code in x: fl[i] = x[code][0] + x[code][1]
    # 籌碼比例：近 N 天（外資＋投信）買超 ÷ 成交量
    def ratio(N):
        out = [None] * ND
        for i in range(N, ND):
            vv = sum(v[i - N + 1:i + 1])
            out[i] = sum(fl[i - N + 1:i + 1]) / vv if vv > 0 else None
        return out
    ch10, ch20 = ratio(10), ratio(20)
    breakout = [False] * ND; turnpx = [False] * ND; ret60 = [None] * ND
    for i in range(250, ND):
        ci = c[i]
        if ci is None or m120[i] is None or m60[i - 5] is None: continue
        if cf[i - 60]: ret60[i] = ci / cf[i - 60] - 1
        prev20 = [x for x in c[i - 20:i] if x is not None]
        breakout[i] = ci > m60[i] > m120[i] and m60[i] > m60[i - 5] and bool(prev20) and ci > max(prev20)
        low = min(x for x in cf[i - 249:i + 1] if x is not None)
        turnpx[i] = ci > m120[i] and ci <= low * 1.3 and any(c[k] is not None and m120[k] is not None and c[k] <= m120[k] for k in range(i - 5, i))
    above60 = [c[i] is not None and m60[i] is not None and c[i] > m60[i] for i in range(ND)]
    return code, {'o': o, 'c': c, 'cf': cf, 'm20': m20, 'm60': m60, 'amt': amt, 'ch10': ch10, 'ch20': ch20,
                  'bo': breakout, 'tp': turnpx, 'r60': ret60, 'a60': above60}


def load_eps_ok():
    """per[i] = 最新已公布季度「今年累計 EPS > 0」的代號集合"""
    pub = {'Q1': '-05-15', 'Q2': '-08-14', 'Q3': '-11-14'}
    av = []
    for fp in glob.glob(os.path.join(DATA, 'fund', 'income', '*.json')):
        j = json.load(open(fp, encoding='utf-8')); q = j['q']; y = int(q[:4])
        day = f'{y + 1}-03-31' if q[4:] == 'Q4' else f'{y}{pub[q[4:]]}'
        av.append((day, {cd for cd, r in j['d'].items() if r and r[6] is not None and r[6] > 0}))
    av.sort()
    out = [None] * ND; k = -1
    for i, d in enumerate(DATES):
        while k + 1 < len(av) and av[k + 1][0] <= d: k += 1
        out[i] = av[k][1] if k >= 0 else None
    return out


def regime_score(stocks, twc):
    vix = json.load(open(os.path.join(ROOT, 'research', 'macro', 'vix.json')))
    sox = json.load(open(os.path.join(ROOT, 'research', 'macro', 'sox.json')))
    def us_before(rows, n_ma):
        d = [r[0] for r in rows]; c = [r[1] for r in rows]; out = [None] * ND; k = -1
        for i, day in enumerate(DATES):
            while k + 1 < len(d) and d[k + 1] < day: k += 1
            if k >= n_ma - 1:
                out[i] = (c[k], sum(c[k - n_ma + 1:k + 1]) / n_ma)
        return out
    vx = us_before(vix, 1); sx = us_before(sox, 50)
    m60 = R.sma(twc, 60); m120 = R.sma(twc, 120)
    sc = [0] * ND; parts = [None] * ND
    for i in range(ND):
        liq = [s for s in stocks.values() if s['amt'][i] and s['amt'][i] >= R.MIN_AMT]
        br = sum(1 for s in liq if s['a60'][i]) / len(liq) if liq else 0
        p = {'加權>季線': bool(m60[i] and twc[i] > m60[i]), '加權>半年線': bool(m120[i] and twc[i] > m120[i]),
             '費半>50日線': bool(sx[i] and sx[i][0] > sx[i][1]), 'VIX<25': bool(vx[i] and vx[i][0] < 25), '廣度>50%': br > 0.5}
        sc[i] = sum(p.values()); parts[i] = p
    return sc, parts


def trader(stocks, rev, eps, reg, i0, i1, cfg, journal=None):
    names = cfg.get('names', {})
    cash, pos, trades, curve = 1.0, {}, [], []
    pbuy, psell = [], {}
    codes = list(stocks)
    for i in range(i0, i1 + 1):
        # ---- 開盤執行 ----
        keep = {}
        for code, why in psell.items():
            if code not in pos: continue
            s = stocks[code]; px = s['o'][i]; pc = s['cf'][i - 1]
            if px is None or (pc and px <= pc * 0.905):
                keep[code] = why; continue
            p = pos.pop(code); cash += p['sh'] * px * (1 - SELL)
            t = {'ret': px * (1 - SELL) / (p['px'] * (1 + BUY)) - 1, 'days': i - p['i'], 'in': DATES[p['i']], 'out': DATES[i],
                 'code': code, 'type': p['type'], 'why_in': p['why'], 'why_out': why}
            trades.append(t)
        psell = keep
        if pbuy:
            eq = cash + sum(p['sh'] * stocks[cd]['cf'][i - 1] for cd, p in pos.items())
            for code, typ, why in pbuy:
                s = stocks[code]; px = s['o'][i]; pc = s['cf'][i - 1]
                if code in pos or px is None or (pc and px >= pc * 1.095): continue
                amt = min(eq / 10, cash)
                if amt < eq / 20: break
                cash -= amt; pos[code] = {'sh': amt / (px * (1 + BUY)), 'px': px, 'i': i, 'hi': px, 'type': typ, 'why': why}
        pbuy = []
        curve.append(cash + sum(p['sh'] * stocks[cd]['cf'][i] for cd, p in pos.items()))
        if i >= i1: break
        # ---- 收盤判斷 ----
        sm = cfg.get('smooth', 1)
        sc = (round(sum(reg[i - k] for k in range(sm)) / sm) if sm > 1 else reg[i]) if cfg.get('adapt', True) else 5
        if cfg.get('fixed_filter'):
            sc = 5 if cfg['fixed_filter'][i] else 0
        state = '多頭' if sc >= 4 else '盤整' if sc >= 2 else '空頭'
        cap = {'多頭': 10, '盤整': 6, '空頭': 2}[state] if cfg.get('adapt', True) else (10 if sc >= 4 else 0)
        trail = {'多頭': 0.20, '盤整': 0.15, '空頭': 0.10}[state] if cfg.get('adapt_trail', True) else 0.20
        r0 = rev[i][0] if rev[i] else {}
        for code, p in pos.items():
            s = stocks[code]; cc = s['c'][i]
            if cc is None: continue
            p['hi'] = max(p['hi'], cc)
            why = None
            if cc < p['hi'] * (1 - trail): why = f'從高點回落 {int(trail*100)}%（{state}）'
            elif cfg.get('hard_stop', True) and cc < p['px'] * 0.88: why = '虧損 12% 停損'
            elif cfg.get('rev_exit', True) and r0.get(code) is not None and r0[code] < 0: why = '營收年增轉負'
            elif cfg.get('chip_exit', True) and s['ch10'][i] is not None and s['ch10'][i] <= -0.05 and s['m20'][i] and cc < s['m20'][i]: why = '法人大賣＋破月線'
            elif p['type'] == '轉機' and s['m60'][i] and cc < s['m60'][i]: why = '轉機單跌破季線'
            if why: psell[code] = why
        # 環境變差：減碼到上限
        left = [cd for cd in pos if cd not in psell]
        if len(left) > cap and cfg.get('adapt', True) and state in cfg.get('reduce_in', ('盤整', '空頭')):
            left.sort(key=lambda cd: stocks[cd]['cf'][i] / pos[cd]['px'])
            for cd in left[:len(left) - cap]: psell[cd] = f'環境轉{state}，減碼最弱的'
        free = cap - (len(pos) - len(psell))
        if free <= 0 or not rev[i]: continue
        m0, m1, m2 = rev[i]
        cand = []
        for cd in codes:
            s = stocks[cd]
            if cd in pos or s['c'][i] is None or not s['amt'][i] or s['amt'][i] < R.MIN_AMT: continue
            y0, y1, y2 = m0.get(cd), m1.get(cd), m2.get(cd)
            if y0 is None or y1 is None or y2 is None: continue
            chip = s['ch20'][i] is not None and s['ch20'][i] >= 0.05
            if s['bo'][i] and state != '空頭' and y0 >= 0.2 and (y0 + y1 + y2) / 3 >= 0.15 and (not cfg.get('eps', True) or (eps[i] and cd in eps[i])):
                if state == '盤整' and cfg.get('adapt', True) and not chip: continue
                cand.append(('突破', cd, s['r60'][i] or 0, sorted((y0, y1, y2))[1], chip))
            elif cfg.get('turn', True) and s['tp'][i] and y0 > 0 and y1 > 0 and y2 < 0:
                cand.append(('轉機', cd, s['r60'][i] or 0, y0, chip))
        if not cand: continue
        def rank(vals):
            o = sorted(range(len(vals)), key=lambda k: vals[k]); r = [0.0] * len(vals)
            for pos_, k in enumerate(o): r[k] = pos_ / max(len(vals) - 1, 1)
            return r
        rs, rv = rank([x[2] for x in cand]), rank([x[3] for x in cand])
        scored = sorted(((rs[k] + rv[k] + (0.5 if cand[k][4] and cfg.get('chip_bonus', True) else 0), cand[k]) for k in range(len(cand))), reverse=True)
        for score, (typ, cd, r60, y, chip) in scored[:free]:
            why = f"{typ}｜{state}({sc}分)｜60日{r60*100:+.0f}%｜營收年增{y*100:.0f}%" + ('｜法人買' if chip else '')
            pbuy.append((cd, typ, why))
    for code, p in pos.items():
        trades.append({'ret': stocks[code]['cf'][i1] * (1 - SELL) / (p['px'] * (1 + BUY)) - 1, 'days': i1 - p['i'], 'in': DATES[p['i']], 'out': '持有中',
                       'code': code, 'type': p['type'], 'why_in': p['why'], 'why_out': '', 'open': True})
    return curve, trades


def main():
    inst = base.load_inst()
    files = sorted(glob.glob(os.path.join(DATA, 'kline', '*.json')))
    with Pool(initializer=init, initargs=(inst,)) as pool:
        rows = [r for r in pool.map(process, files, chunksize=8) if r]
    del inst
    stocks = dict(rows)
    names = {}
    for f in files:
        j = json.load(open(f, encoding='utf-8')); names[j['code']] = j.get('name', '')
    rev = load_rev(); eps = load_eps_ok()
    tw = {r[0]: r[1] for r in json.load(open(os.path.join(DATA, 'market', 'taiex.json'), encoding='utf-8'))['rows']}
    twc = [tw.get(d) for d in DATES]
    for i in range(1, ND):
        if twc[i] is None: twc[i] = twc[i - 1]
    reg, parts = regime_score(stocks, twc)
    macro, _ = R.macro_ok()
    print('股票數', len(stocks), '｜環境天數：多頭', sum(1 for x in reg[250:] if x >= 4), '盤整', sum(1 for x in reg[250:] if 2 <= x < 4), '空頭', sum(1 for x in reg[250:] if x < 2), flush=True)
    split = max(i for i, d in enumerate(DATES) if d <= R.TRAIN_END)
    periods = {'train': (250, split), 'val': (split, ND - 1), 'all': (250, ND - 1)}
    variants = [
        ('操盤員（全部判斷）', {}),
        ('拿掉：環境分級（固定10檔、停利20%）', {'adapt': False, 'adapt_trail': False}),
        ('拿掉：停利隨環境調整', {'adapt_trail': False}),
        ('拿掉：硬停損 12%', {'hard_stop': False}),
        ('拿掉：營收轉負就賣', {'rev_exit': False}),
        ('拿掉：法人大賣就賣', {'chip_exit': False}),
        ('拿掉：籌碼加分', {'chip_bonus': False}),
        ('拿掉：轉機股', {'turn': False}),
        ('拿掉：EPS 為正', {'eps': False}),
        ('修正版A：拿掉法人賣＋固定停利', {'chip_exit': False, 'adapt_trail': False}),
        ('修正版B：A＋只在空頭強制減碼', dict({'chip_exit': False, 'adapt_trail': False}, reduce_in=('空頭',))),
        ('修正版C：B＋環境分數取5日平均', dict(journal=True, **{'chip_exit': False, 'adapt_trail': False}, reduce_in=('空頭',), smooth=5)),
        ('修正版D：C＋拿掉EPS', dict({'chip_exit': False, 'adapt_trail': False}, reduce_in=('空頭',), smooth=5, eps=False)),
        ('對照：第1種（固定濾網）', {'adapt': False, 'adapt_trail': False, 'hard_stop': False, 'rev_exit': False, 'chip_exit': False, 'turn': False, 'eps': False, 'chip_bonus': False, 'fixed_filter': macro['twii_sox']}),
    ]
    out = []
    for label, cfg in variants:
        rec = {'label': label}
        for per, (i0, i1) in periods.items():
            curve, trades = trader(stocks, rev, eps, reg, i0, i1, cfg)
            rec[per] = R.stats(curve, trades, i0, i1)
            if per == 'all':
                rec['yearly'] = R.yearly(curve, i0)
                rs = sorted((t['ret'] for t in trades), reverse=True); tot = sum(rs)
                rec['top10'] = sum(rs[:10]) / tot if tot > 0 else None; rec['median'] = rs[len(rs) // 2]
                if cfg.get('journal'):
                    rec['journal'] = [dict(t, name=names.get(t['code'], '')) for t in sorted(trades, key=lambda t: t['in'])]
                    from collections import Counter
                    rec['exits'] = Counter(t['why_out'].split('（')[0] if t['why_out'] else '持有中' for t in trades)
                    rec['exit_ret'] = {}
                    for t in trades:
                        k = t['why_out'].split('（')[0] if t['why_out'] else '持有中'
                        rec['exit_ret'].setdefault(k, []).append(t['ret'])
                    rec['exit_ret'] = {k: sum(v) / len(v) for k, v in rec['exit_ret'].items()}
        out.append(rec)
        cell = lambda s: f"{s['cagr']*100:6.1f}% {s['mdd']*100:4.0f}% 勝{s['win']*100:3.0f}% 盈虧比{s['pf']:4.2f} n{s['n']:4d}"
        yrs = ' '.join(f"{y[2:]}:{v*100:+.0f}%" for y, v in rec['yearly'].items())
        print(f"{label:24s} | {cell(rec['train'])} | {cell(rec['val'])} | 全期 {rec['all']['cagr']*100:5.1f}% {rec['all']['mdd']*100:4.0f}% | {yrs} | 前10筆佔{(rec['top10'] or 0)*100:.0f}% 中位{rec['median']*100:+.1f}%", flush=True)
    full = next(r for r in out if 'journal' in r)
    print('出場理由：', dict(full['exits']), '\n各理由平均報酬：', {k: f'{v*100:+.1f}%' for k, v in full['exit_ret'].items()})
    print('\n最近的操盤日誌：')
    for t in full['journal'][-14:]:
        print(f"{t['in']} 買 {t['code']} {t['name']}【{t['why_in']}】→ {t['out']} {t['why_out'] or ''} {t['ret']*100:+.1f}%")
    json.dump({'variants': out, 'regime_now': {'date': DATES[-1], 'score': reg[-1], 'parts': parts[-1]}},
              open(os.path.join(ROOT, 'research', 'trader.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1, default=str)


if __name__ == '__main__':
    main()
