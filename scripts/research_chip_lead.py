"""研究：「籌碼領先股價」（法人持續買、股價還沒漲）能不能抓到之後會漲的股票？

事件：第 t 天收盤時，過去 N 天
  1. 法人（外資／投信／外資＋投信）累計買超股數 ÷ 同期成交股數 ≥ X
  2. N 天裡有 ≥ 60% 的天數是買超（持續買，不是一天大買）
  3. 股價 N 天漲幅 ≤ Y（還沒反映），且 ≥ -15%（不是正在崩跌）
  4. 過去 60 天日均成交值 ≥ 2000 萬（流動性）
進場：t+1 開盤；看 H＝5／10／20／60 天後收盤的報酬。
比較：同一段時間「全部股票平均」的報酬 → 超額報酬。同一檔股票觸發後 20 天內不重複算。
另外比較兩組：法人買「而且已經漲」（N 天漲幅 > 10%）、以及 Granville OBV 背離（股價不漲但 OBV 上升）。
訓練期 ≤ 2024-06-30、驗證期之後。價格未還原權息；跳空 > ±40% 的股票整檔略過。

用法：python scripts/research_chip_lead.py  → 結果印出並存 research/chip_lead.json
"""
import glob, json, os, statistics as stt, sys
from multiprocessing import Pool

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data')
TRAIN_END = '2024-06-30'
HS = (5, 10, 20, 60)
COST = 0.001425 * 2 + 0.003
COOL = 20

DATES = json.load(open(os.path.join(DATA, 'backtest', 'pack.json'), encoding='utf-8'))['dates']
DI = {d: i for i, d in enumerate(DATES)}
ND = len(DATES)


def load_inst():
    """{日期索引: {代號: (外資, 投信)}}（股數）"""
    out = {}
    for fp in glob.glob(os.path.join(ROOT, 'research', 'inst', '*.json')):
        d = os.path.basename(fp)[:10]
        if d in DI:
            out[DI[d]] = {k: (v[0], v[1]) for k, v in json.load(open(fp, encoding='utf-8')).items()}
    for fp in glob.glob(os.path.join(DATA, 'snapshot', 'chips', '*.json')):
        d = os.path.basename(fp)[:10]
        if d in DI and DI[d] not in out:
            j = json.load(open(fp, encoding='utf-8'))
            m = {}
            for mk in ('TPEx', 'TWSE'):
                for r in (j.get('instStocks') or {}).get(mk, []):
                    m[r[0]] = (r[2], r[3])
            out[DI[d]] = m
    return out


def load_stock(fp):
    j = json.load(open(fp, encoding='utf-8'))
    code = j['code']
    if not (len(code) == 4 and code[0] in '123456789'):
        return None
    bars = [b for b in j['bars'] if all(x is not None for x in b[:6]) and b[4] > 0 and b[1] > 0 and b[0] in DI]
    if len(bars) < 200:
        return None
    for a, b in zip(bars, bars[1:]):
        if b[1] / a[4] > 1.4 or b[1] / a[4] < 0.6:
            return None
    o = [None] * ND; c = [None] * ND; v = [0.0] * ND
    for b in bars:
        i = DI[b[0]]; o[i] = b[1]; c[i] = b[4]; v[i] = b[5] * 1000.0
    return code, o, c, v


# 參數組合
VARIANTS = []
for who in ('foreign', 'trust', 'both'):
    for N in (5, 10, 20):
        for X in (0.05, 0.10, 0.20):
            for Y in (0.03, 0.0):
                VARIANTS.append((who, N, X, Y))


INST = None


def init(x):
    global INST
    INST = x


def process(fp):
    inst = INST
    st = load_stock(fp)
    if not st:
        return None
    code, o, c, v = st
    flow = {'foreign': [0.0] * ND, 'trust': [0.0] * ND}
    for i in range(ND):
        x = inst.get(i)
        if x and code in x:
            flow['foreign'][i], flow['trust'][i] = x[code]
    flow['both'] = [a + b for a, b in zip(flow['foreign'], flow['trust'])]
    # 前向報酬（t+1 開盤 → t+H 收盤）
    fwd = {H: [None] * ND for H in HS}
    for i in range(ND - 1):
        if c[i] is None or o[i + 1] is None:
            continue
        for H in HS:
            j = i + H
            if j < ND and c[j] is not None:
                fwd[H][i] = c[j] / o[i + 1] - 1
    # 流動性（前 60 天日均成交值）與 OBV
    ev = {k: [] for k in VARIANTS}; ev['bought_up'] = []; ev['obv_div'] = []; ev['base'] = []
    obv = [0.0] * ND
    for i in range(1, ND):
        if c[i] is not None and c[i - 1] is not None:
            obv[i] = obv[i - 1] + (v[i] if c[i] > c[i - 1] else -v[i] if c[i] < c[i - 1] else 0)
        else:
            obv[i] = obv[i - 1]
    last = {k: -999 for k in ev}
    for i in range(60, ND - 1):
        if c[i] is None or c[i - 20] is None or fwd[5][i] is None:
            continue
        amt = sum((c[k] or 0) * v[k] for k in range(i - 59, i + 1)) / 60
        if amt < 2e7:
            continue
        if i - last['base'] >= COOL:          # 基準：每檔股票每 20 天抽一次（隨便選的結果）
            ev['base'].append(i); last['base'] = i
        for key in VARIANTS:
            who, N, X, Y = key
            if c[i - N] is None or i - last[key] < COOL:
                continue
            fl = flow[who][i - N + 1:i + 1]; vol = sum(v[i - N + 1:i + 1])
            if vol <= 0:
                continue
            ret = c[i] / c[i - N] - 1
            if sum(fl) / vol >= X and sum(1 for f in fl if f > 0) >= 0.6 * N and -0.15 <= ret <= Y:
                ev[key].append(i); last[key] = i
        # 對照組 1：投信＋外資 10 天買超 ≥ 10% 但已經漲 > 10%
        fl = flow['both'][i - 9:i + 1]; vol = sum(v[i - 9:i + 1])
        if vol > 0 and i - last['bought_up'] >= COOL and c[i - 10] and sum(fl) / vol >= 0.10 and sum(1 for f in fl if f > 0) >= 6 and c[i] / c[i - 10] - 1 > 0.10:
            ev['bought_up'].append(i); last['bought_up'] = i
        # 對照組 2：OBV 背離：20 天股價沒漲（≤0），OBV 20 天增加 ≥ 20 天成交量的 30%
        vol20 = sum(v[i - 19:i + 1])
        if vol20 > 0 and i - last['obv_div'] >= COOL and c[i] / c[i - 20] - 1 <= 0 and (obv[i] - obv[i - 20]) / vol20 >= 0.30:
            ev['obv_div'].append(i); last['obv_div'] = i
    elig = [i for i in range(60, ND - 1) if c[i] is not None and fwd[5][i] is not None]
    return code, {H: fwd[H] for H in HS}, ev, elig


def main():
    inst = load_inst()
    print('法人資料天數', len(inst), '（', DATES[min(inst)], '～', DATES[max(inst)], '）', flush=True)
    files = sorted(glob.glob(os.path.join(DATA, 'kline', '*.json')))
    with Pool(initializer=init, initargs=(inst,)) as pool:
        rows = [r for r in pool.map(process, files, chunksize=8) if r]
    print('股票數', len(rows), flush=True)
    # 每天的「全部股票平均」前向報酬
    mkt = {}
    for H in HS:
        s = [0.0] * ND; n = [0] * ND
        for _, fwd, _, _ in rows:
            for i, x in enumerate(fwd[H]):
                if x is not None:
                    s[i] += x; n[i] += 1
        mkt[H] = [s[i] / n[i] if n[i] else None for i in range(ND)]
    keys = ['base'] + list(VARIANTS) + ['bought_up', 'obv_div']
    report = []
    for key in keys:
        rec = {'key': key if isinstance(key, str) else '|'.join(map(str, key))}
        for per in ('train', 'val'):
            for H in HS:
                xs = []
                for _, fwd, ev, _ in rows:
                    for i in ev[key]:
                        if (DATES[i] <= TRAIN_END) != (per == 'train'):
                            continue
                        f, m = fwd[H][i], mkt[H][i]
                        if f is not None and m is not None:
                            xs.append(f - m)
                if len(xs) >= 2:
                    sd = stt.pstdev(xs)
                    rec[f'{per}{H}'] = {'n': len(xs), 'mean': stt.mean(xs), 'med': stt.median(xs), 'hit': sum(1 for x in xs if x > 0) / len(xs),
                                        't': stt.mean(xs) / (sd / len(xs) ** 0.5) if sd else 0}
        report.append(rec)
    os.makedirs(os.path.join(ROOT, 'research'), exist_ok=True)
    json.dump({'stocks': len(rows), 'inst_days': len(inst), 'report': report}, open(os.path.join(ROOT, 'research', 'chip_lead.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

    def line(rec):
        out = [f"{rec['key']:22s}"]
        for per in ('train', 'val'):
            for H in (10, 20, 60):
                r = rec.get(f'{per}{H}')
                out.append(f"{r['mean']*100:+6.2f}/{r['med']*100:+6.2f}%({r['hit']*100:3.0f}%,n{r['n']:5d})" if r else ' ' * 30)
        return ' '.join(out)
    print('超額報酬 平均/中位數（勝過大盤平均的比例, 事件數）   訓練 10/20/60 天 | 驗證 10/20/60 天')
    for rec in sorted(report, key=lambda r: -(r.get('train20') or {'mean': -9})['mean']):
        print(line(rec))


if __name__ == '__main__':
    main()
