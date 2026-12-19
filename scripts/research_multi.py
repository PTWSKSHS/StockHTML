"""研究：多模式彈性切換——同時準備好幾種交易模式，依「當下已知」的狀況決定資金怎麼分配。

子模式（各自完整模擬，資金曲線都不偷看未來）：
  m1 趨勢突破＋營收（＋加權、費半濾網，回落 20% 停利）
  m4 營收月換股（20 檔、站上季線、濾網）
  m7 底部轉機（濾網）
  e  0050 一直抱著
  現金
分配規則（在第 i 天收盤決定，第 i+1 天起生效；換股成本以「換手比例 × 0.4%」估算）：
  A 環境配置：看大環境分數（5 日平均）
        多頭(≥4)：m1 40%、m4 30%、0050 30%
        盤整(2～3)：m7 40%、0050 30%、現金 30%
        空頭(≤1)：m7 30%、現金 70%
     每月初、或環境等級改變時調整
  B 近期績效：每月初看各模式「過去 60 天」報酬，資金平分給報酬為正的前 2 名；都不賺就抱現金
  C 環境＋績效：A 和 B 的比例各半
  對照：四種平均分配（每月再平衡）、各子模式單獨
不偷看的檢查：營收從次月 11 日起才用、季 EPS 依法定公布期限、法人資料當天收盤後才用（隔天開盤才交易）、
             美股用前一晚收盤、所有分配決定只用到當天收盤為止的資料。
唯一無法避免的偏差：股票清單只有「現在仍上市櫃」的公司（倖存者偏差）。
用法：python scripts/research_multi.py
"""
import glob, json, os, sys
from multiprocessing import Pool

sys.path.insert(0, os.path.dirname(__file__))
import research_strategy as R  # noqa: E402
import research_strategy2 as Q  # noqa: E402
import research_trader as T  # noqa: E402
from research_chip_rev import load_rev  # noqa: E402

DATES, DI, ND, DATA, ROOT = R.DATES, R.DI, R.ND, R.DATA, R.ROOT
I0 = 250


def curves():
    reg, twc = R.macro_ok()
    rev_ok = R.load_rev_ok(); rev = load_rev()
    files = sorted(glob.glob(os.path.join(DATA, 'kline', '*.json')))
    with Pool(initializer=R.init, initargs=(rev_ok,)) as pool:
        rows = [r for r in pool.map(R.process, files, chunksize=8) if r]
    st1 = {c: s for c, s, _ in rows}; cand = {c: cd['TR'] for c, _, cd in rows}
    out = {}
    out['m1'], _ = R.simulate(st1, cand, 'T', 'trail15', None, reg['twii_sox'], I0, ND - 1, trail=0.20, K=10)
    del st1, cand, rows
    with Pool() as pool:
        st = dict(r for r in pool.map(Q.process, files, chunksize=8) if r)
    codes = list(st)
    def liquid_up(cd, i):
        s = st[cd]; c = s['c'][i]
        return c is not None and s['amt'][i] and s['amt'][i] >= R.MIN_AMT and s['m60'][i] is not None and c > s['m60'][i]
    reb = {i for i in range(1, ND) if DATES[i][8:] >= '11' and (DATES[i - 1][8:] < '11' or DATES[i][:7] != DATES[i - 1][:7])}
    def rb4(i):
        if i not in reb or not rev[i]: return None
        m0, m1, m2 = rev[i]; sc = []
        for cd in codes:
            y = (m0.get(cd), m1.get(cd), m2.get(cd))
            if None in y or min(y) <= 0 or not liquid_up(cd, i): continue
            sc.append((sorted(y)[1], cd))
        return [cd for _, cd in sorted(sc, reverse=True)[:20]]
    out['m4'], _ = Q.sim(st, I0, ND - 1, K=20, regime=reg['twii_sox'], rebalance=rb4)
    def ent7(i):
        if not rev[i]: return []
        m0, m1, m2 = rev[i]; o = []
        for cd in codes:
            y0, y1, y2 = m0.get(cd), m1.get(cd), m2.get(cd)
            if y0 is None or y1 is None or y2 is None or not (y0 > 0 and y1 > 0 and y2 < 0): continue
            s = st[cd]; c = s['c'][i]
            if c is None or not s['amt'][i] or s['amt'][i] < R.MIN_AMT or s['m120'][i] is None or s['low250'][i] is None: continue
            if not (c > s['m120'][i] and any(s['c'][k] is not None and s['m120'][k] is not None and s['c'][k] <= s['m120'][k] for k in range(i - 5, i))): continue
            if c > s['low250'][i] * 1.3: continue
            o.append((y0, cd))
        return [cd for _, cd in sorted(o, reverse=True)]
    def ex7(cd, i, p):
        s = st[cd]
        if s['m60'][i] is not None and s['c'][i] < s['m60'][i]: return True
        y = rev[i][0].get(cd) if rev[i] else None
        return y is not None and y < 0
    out['m7'], _ = Q.sim(st, I0, ND - 1, K=10, regime=reg['twii_sox'], entries=ent7, exit_fn=ex7)
    # 0050
    j = json.load(open(os.path.join(DATA, 'kline', '0050.json'), encoding='utf-8'))
    o = [None] * ND; c = [None] * ND; h = [None] * ND; l = [None] * ND
    for b in j['bars']:
        if b[0] in DI: i = DI[b[0]]; o[i], h[i], l[i], c[i] = b[1], b[2], b[3], b[4]
    R.adjust(o, h, l, c)
    for i in range(1, ND):
        if c[i] is None: c[i] = c[i - 1]
    out['e'] = [c[i] / c[I0] for i in range(I0, ND)]
    # 大環境分數（5 日平均）
    tw = [twc[i] for i in range(ND)]
    for s in st.values():
        s['a60'] = [s['c'][i] is not None and s['m60'][i] is not None and s['c'][i] > s['m60'][i] for i in range(ND)]
    regs, _ = T.regime_score(st, tw)
    sm = [round(sum(regs[i - k] for k in range(5)) / 5) if i >= 5 else regs[i] for i in range(ND)]
    return out, sm


def meta(cv, sm, rule):
    keys = ['m1', 'm4', 'm7', 'e']
    n = ND - I0
    state_of = lambda i: '多頭' if sm[i] >= 4 else '盤整' if sm[i] >= 2 else '空頭'
    TABLE = {'多頭': {'m1': .4, 'm4': .3, 'e': .3}, '盤整': {'m7': .4, 'e': .3}, '空頭': {'m7': .3}}
    def w_env(i): return TABLE[state_of(i)]
    def w_perf(i):
        k = I0 + 0
        idx = i - I0
        if idx < 60: return {'e': 1.0}
        r = sorted(((cv[m][idx] / cv[m][idx - 60] - 1, m) for m in keys), reverse=True)
        top = [m for x, m in r[:2] if x > 0]
        return {m: 1 / len(top) for m in top} if top else {}
    def w_mix(i):
        a, b = w_env(i), w_perf(i)
        return {m: (a.get(m, 0) + b.get(m, 0)) / 2 for m in set(a) | set(b)}
    def w_eq(i): return {m: .25 for m in keys}
    fn = {'A': w_env, 'B': w_perf, 'C': w_mix, 'EQ': w_eq}[rule]
    hold = {m: 0.0 for m in keys}; cash = 1.0; curve = [1.0]; changes = 0; last_state = None
    for idx in range(1, n):
        i = I0 + idx
        # 今天的報酬（用昨天收盤決定的持有比例）
        for m in keys:
            hold[m] *= cv[m][idx] / cv[m][idx - 1]
        tot = cash + sum(hold.values())
        curve.append(tot)
        # 收盤決定明天的比例
        new_month = DATES[i][:7] != DATES[i - 1][:7]
        st_now = state_of(i)
        if new_month or (rule in ('A', 'C') and st_now != last_state) or idx == 1:
            w = fn(i)
            target = {m: tot * w.get(m, 0) for m in keys}
            turn = sum(abs(target[m] - hold[m]) for m in keys)
            cost = turn * 0.004 / 2
            tot -= cost
            hold = {m: tot * w.get(m, 0) for m in keys}; cash = tot - sum(hold.values())
            if turn > 0.01 * tot: changes += 1
            last_state = st_now
    return curve, changes


def load_or_build():
    fp = os.path.join(ROOT, 'research', 'curves.json')
    if os.path.exists(fp) and '--rebuild' not in sys.argv:
        d = json.load(open(fp)); return d['cv'], d['sm']
    cv, sm = curves(); json.dump({'cv': cv, 'sm': sm}, open(fp, 'w')); return cv, sm


def main():
    cv, sm = load_or_build()
    split = max(i for i, d in enumerate(DATES) if d <= R.TRAIN_END)
    def report(label, curve, extra=''):
        def seg(a, b):
            c = curve[a - I0:b - I0 + 1]; c = [x / c[0] for x in c]
            return R.stats(c, [], a, b)
        tr, va, al = seg(I0, split), seg(split, ND - 1), seg(I0, ND - 1)
        yrs = ' '.join(f"{y[2:]}:{v*100:+.0f}%" for y, v in R.yearly(curve, I0).items())
        print(f"{label:22s} | 前段 {tr['cagr']*100:6.1f}% {tr['mdd']*100:4.0f}% | 後段 {va['cagr']*100:6.1f}% {va['mdd']*100:4.0f}% | 全期 {al['cagr']*100:6.1f}% {al['mdd']*100:4.0f}% | {yrs} {extra}", flush=True)
        return {'label': label, 'train': tr, 'val': va, 'all': al}
    res = []
    for k, lab in [('m1', '子：趨勢突破＋營收'), ('m4', '子：營收月換股'), ('m7', '子：底部轉機'), ('e', '子：0050 一直抱')]:
        res.append(report(lab, cv[k]))
    for rule, lab in [('A', '切換A：看環境'), ('B', '切換B：看近期績效'), ('C', '切換C：環境＋績效'), ('EQ', '對照：四種平均分配')]:
        curve, ch = meta(cv, sm, rule)
        res.append(report(lab, curve, f'（調整 {ch} 次）'))
    json.dump(res, open(os.path.join(ROOT, 'research', 'multi.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
