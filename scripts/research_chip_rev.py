"""研究：「法人持續買＋月營收成長」能不能抓到之後會漲的股票？（接續 research_chip_lead.py）

營收條件（只用「當時已公布」的營收：M 月營收從 M+1 月 11 日起才算知道）：
  grow  ：最近 3 個已公布月份，年增率都 > 0，且最新一個月年增 ≥ 10%
  strong：最新一個月年增 ≥ 20%，且最近 3 個月年增平均 ≥ 15%
法人條件：外資／投信／外資＋投信，N＝10／20 天，累計買超 ÷ 成交量 ≥ 5%／10%，且 ≥ 60% 天數買超；或「不看法人」
股價條件：flat＝N 天漲幅 ≤ 3% 且 ≥ -15%（還沒反映）；any＝不限
其他同上一支：t+1 開盤進場，看 10／20／60 天後超額報酬（減全部股票平均），同檔 20 天內不重複。
用法：python scripts/research_chip_rev.py
"""
import glob, json, os, statistics as stt, sys
from multiprocessing import Pool

sys.path.insert(0, os.path.dirname(__file__))
import research_chip_lead as base  # noqa: E402

DATES, DI, ND, ROOT, DATA = base.DATES, base.DI, base.ND, base.ROOT, base.DATA
HS, COOL, TRAIN_END = base.HS, base.COOL, base.TRAIN_END


def load_rev():
    """回傳 per_date[i] = 最近 3 個已公布月份的 {代號: 年增率} 清單（新→舊）"""
    months = {}
    for fp in sorted(glob.glob(os.path.join(DATA, 'fund', 'revenue', '*.json'))):
        j = json.load(open(fp, encoding='utf-8'))
        m = {}
        for code, r in j['d'].items():
            if r and r[0] is not None and r[2]:
                m[code] = r[0] / r[2] - 1
        months[j['ym']] = m
    avail = []   # (公布可用日, ym)
    for ym in months:
        y, mo = map(int, ym.split('-'))
        y2, m2 = (y + 1, 1) if mo == 12 else (y, mo + 1)
        avail.append((f'{y2}-{m2:02d}-11', ym))
    avail.sort()
    per = [None] * ND
    k = -1
    for i, d in enumerate(DATES):
        while k + 1 < len(avail) and avail[k + 1][0] <= d:
            k += 1
        if k >= 2:
            per[i] = [months[avail[k - j][1]] for j in range(3)]
    return per


REV = ('none', 'grow', 'strong')
INST = [('none', 0, 0)] + [(w, N, X) for w in ('foreign', 'trust', 'both') for N in (10, 20) for X in (0.05, 0.10)]
PRICE = ('flat', 'any')
VARIANTS = [(r, i, p) for r in REV for i in INST for p in PRICE if not (r == 'none' and i[0] == 'none')]

G = {}


def init(inst, rev):
    G['inst'] = inst; G['rev'] = rev


def rev_ok(kind, per, code):
    if kind == 'none':
        return True
    if not per:
        return False
    ys = [m.get(code) for m in per]
    if any(y is None for y in ys):
        return False
    if kind == 'grow':
        return all(y > 0 for y in ys) and ys[0] >= 0.10
    return ys[0] >= 0.20 and sum(ys) / 3 >= 0.15


def process(fp):
    st = base.load_stock(fp)
    if not st:
        return None
    code, o, c, v = st
    inst, rev = G['inst'], G['rev']
    flow = {'foreign': [0.0] * ND, 'trust': [0.0] * ND}
    for i in range(ND):
        x = inst.get(i)
        if x and code in x:
            flow['foreign'][i], flow['trust'][i] = x[code]
    flow['both'] = [a + b for a, b in zip(flow['foreign'], flow['trust'])]
    fwd = {H: [None] * ND for H in HS}
    for i in range(ND - 1):
        if c[i] is None or o[i + 1] is None:
            continue
        for H in HS:
            j = i + H
            if j < ND and c[j] is not None:
                fwd[H][i] = c[j] / o[i + 1] - 1
    ev = {k: [] for k in VARIANTS}; ev['base'] = []
    last = {k: -999 for k in ev}
    for i in range(60, ND - 1):
        if c[i] is None or fwd[5][i] is None:
            continue
        amt = sum((c[k] or 0) * v[k] for k in range(i - 59, i + 1)) / 60
        if amt < 2e7:
            continue
        if i - last['base'] >= COOL:
            ev['base'].append(i); last['base'] = i
        rv = {r: rev_ok(r, rev[i], code) for r in REV}
        for key in VARIANTS:
            r, (who, N, X), p = key
            if not rv[r] or i - last[key] < COOL:
                continue
            NN = N or 10
            if c[i - NN] is None:
                continue
            if who != 'none':
                fl = flow[who][i - N + 1:i + 1]; vol = sum(v[i - N + 1:i + 1])
                if vol <= 0 or sum(fl) / vol < X or sum(1 for f in fl if f > 0) < 0.6 * N:
                    continue
            ret = c[i] / c[i - NN] - 1
            if p == 'flat' and not (-0.15 <= ret <= 0.03):
                continue
            ev[key].append(i); last[key] = i
    return code, fwd, ev


def name(key):
    if key == 'base':
        return '隨便挑（基準）'
    r, (who, N, X), p = key
    rn = {'none': '不看營收', 'grow': '營收連3月成長', 'strong': '營收大增'}[r]
    wn = {'none': '不看法人', 'foreign': f'外資{N}天{int(X*100)}%', 'trust': f'投信{N}天{int(X*100)}%', 'both': f'外+投{N}天{int(X*100)}%'}[who]
    return f"{rn}+{wn}+{'股價沒漲' if p == 'flat' else '股價不限'}"


def main():
    inst = base.load_inst(); rev = load_rev()
    print('法人天數', len(inst), '營收可用起日', DATES[next(i for i, x in enumerate(rev) if x)], flush=True)
    files = sorted(glob.glob(os.path.join(DATA, 'kline', '*.json')))
    with Pool(initializer=init, initargs=(inst, rev)) as pool:
        rows = [r for r in pool.map(process, files, chunksize=8) if r]
    print('股票數', len(rows), flush=True)
    mkt = {}
    for H in HS:
        s = [0.0] * ND; n = [0] * ND
        for _, fwd, _ in rows:
            for i, x in enumerate(fwd[H]):
                if x is not None:
                    s[i] += x; n[i] += 1
        mkt[H] = [s[i] / n[i] if n[i] else None for i in range(ND)]
    report = []
    for key in ['base'] + VARIANTS:
        rec = {'key': name(key)}
        for per in ('train', 'val'):
            for H in HS:
                xs = [fwd[H][i] - mkt[H][i] for _, fwd, ev in rows for i in ev[key]
                      if (DATES[i] <= TRAIN_END) == (per == 'train') and fwd[H][i] is not None and mkt[H][i] is not None]
                if len(xs) >= 2:
                    sd = stt.pstdev(xs)
                    rec[f'{per}{H}'] = {'n': len(xs), 'mean': stt.mean(xs), 'med': stt.median(xs), 'hit': sum(1 for x in xs if x > 0) / len(xs),
                                        't': stt.mean(xs) / (sd / len(xs) ** 0.5) if sd else 0}
        report.append(rec)
    json.dump({'stocks': len(rows), 'report': report}, open(os.path.join(ROOT, 'research', 'chip_rev.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('超額報酬 平均/中位數（勝過大盤比例, 事件數）  訓練 20/60 天 | 驗證 20/60 天')
    def cell(r):
        return f"{r['mean']*100:+6.2f}/{r['med']*100:+6.2f}%({r['hit']*100:3.0f}%,n{r['n']:5d})" if r else ' ' * 30
    for rec in sorted(report, key=lambda r: -min((r.get('train60') or {'mean': -9})['mean'], (r.get('val60') or {'mean': -9})['mean'])):
        print(f"{rec['key']:34s}", cell(rec.get('train20')), cell(rec.get('train60')), '|', cell(rec.get('val20')), cell(rec.get('val60')))


if __name__ == '__main__':
    main()
