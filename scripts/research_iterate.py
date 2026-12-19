"""研究：反覆試「資金怎麼分配到各模式」。讀 research/curves.json（research_multi.py 產生的各模式資金曲線）。
挑選標準：前段（≤2024-06）的「年化 ÷ 最大回落」；後段只用來驗證，不拿來挑。
所有分配決定只用到當天收盤為止的資料；換手成本 0.2%（以換手金額計）。
用法：python scripts/research_iterate.py
"""
import json, math, os, sys

sys.path.insert(0, os.path.dirname(__file__))
import research_chip_lead as base  # noqa: E402

DATES = base.DATES; ND = base.ND; ROOT = base.ROOT
I0 = 250
d = json.load(open(os.path.join(ROOT, 'research', 'curves.json')))
CV, SM = d['cv'], d['sm']
KEYS = ['m1', 'm4', 'm7', 'e']
N = ND - I0
SPLIT = max(i for i, x in enumerate(DATES) if x <= '2024-06-30')
state_of = lambda i: 3 if SM[i] >= 4 else 2 if SM[i] >= 2 else 1   # 3 多頭 2 盤整 1 空頭


def ret(m, idx, n):
    return CV[m][idx] / CV[m][idx - n] - 1 if idx >= n else None


def vol(m, idx, n=60):
    if idx < n: return None
    r = [CV[m][k] / CV[m][k - 1] - 1 for k in range(idx - n + 1, idx + 1)]
    mu = sum(r) / n
    return math.sqrt(sum((x - mu) ** 2 for x in r) / n) or 1e-9


def run(wfn, every='month', dd_cut=None, trend_filter=None):
    """wfn(i, idx, ctx) → {模式: 比例}；dd_cut＝(回落門檻, 縮到幾成)；trend_filter＝自身淨值跌破 N 日均線就減半"""
    hold = {m: 0.0 for m in KEYS}; cash = 1.0; curve = [1.0]; peak = 1.0; last_key = None; ch = 0
    for idx in range(1, N):
        i = I0 + idx
        for m in KEYS: hold[m] *= CV[m][idx] / CV[m][idx - 1]
        tot = cash + sum(hold.values()); curve.append(tot); peak = max(peak, tot)
        w = wfn(i, idx)
        scale = 1.0
        if dd_cut and tot / peak - 1 < -dd_cut[0]: scale = dd_cut[1]
        if trend_filter and idx >= trend_filter:
            ma = sum(curve[-trend_filter:]) / trend_filter
            if tot < ma: scale *= 0.5
        key = (DATES[i][:7] if every == 'month' else None, tuple(sorted((k, round(v, 3)) for k, v in w.items())), scale)
        if key != last_key:
            target = {m: tot * w.get(m, 0) * scale for m in KEYS}
            turn = sum(abs(target[m] - hold[m]) for m in KEYS)
            tot -= turn * 0.002
            hold = {m: tot * w.get(m, 0) * scale for m in KEYS}; cash = tot - sum(hold.values())
            if turn > 0.02 * tot: ch += 1
            last_key = key
    return curve, ch


def stats(curve, a, b):
    c = curve[a - I0:b - I0 + 1]; yrs = (b - a) / 245
    pk, md = c[0], 0
    for x in c: pk = max(pk, x); md = min(md, x / pk - 1)
    cg = (c[-1] / c[0]) ** (1 / yrs) - 1
    return cg, md, cg / -md if md else 0


def fixed(w): return lambda i, idx: w


def by_state(table): return lambda i, idx: table[state_of(i)]


def inv_vol(keys):
    def f(i, idx):
        v = {m: vol(m, idx) for m in keys}
        if None in v.values(): return {m: 1 / len(keys) for m in keys}
        s = sum(1 / x for x in v.values()); return {m: (1 / v[m]) / s for m in keys}
    return f


def top_mom(keys, n, k):
    def f(i, idx):
        r = [(ret(m, idx, n), m) for m in keys]
        if any(x is None for x, _ in r): return {m: 1 / len(keys) for m in keys}
        top = [m for x, m in sorted(r, reverse=True)[:k] if x > 0]
        return {m: 1 / len(top) for m in top} if top else {}
    return f


def blend(*fs):
    def f(i, idx):
        out = {}
        for g in fs:
            for m, v in g(i, idx).items(): out[m] = out.get(m, 0) + v / len(fs)
        return out
    return f


CANDS = {
    '只用 m1 趨勢突破': (fixed({'m1': 1}), {}),
    '只抱 0050': (fixed({'e': 1}), {}),
    '四種平均': (fixed({m: .25 for m in KEYS}), {}),
    'm1 50 + 0050 50': (fixed({'m1': .5, 'e': .5}), {}),
    'm1 40 + 0050 40 + m7 20': (fixed({'m1': .4, 'e': .4, 'm7': .2}), {}),
    'm1 60 + 0050 40': (fixed({'m1': .6, 'e': .4}), {}),
    'm1 30 + m4 20 + m7 20 + 0050 30': (fixed({'m1': .3, 'm4': .2, 'm7': .2, 'e': .3}), {}),
    '波動度反比（四種）': (inv_vol(KEYS), {}),
    '波動度反比（m1、m7、0050）': (inv_vol(['m1', 'm7', 'e']), {}),
    '只在空頭防守：多/盤 m1 50+0050 50；空 m7 30+0050 30': (by_state({3: {'m1': .5, 'e': .5}, 2: {'m1': .5, 'e': .5}, 1: {'m7': .3, 'e': .3}}), {}),
    '環境三段：多 m1 60+e 40；盤 m1 30+e 40+m7 30；空 m7 30+e 20': (by_state({3: {'m1': .6, 'e': .4}, 2: {'m1': .3, 'e': .4, 'm7': .3}, 1: {'m7': .3, 'e': .2}}), {}),
    '績效輪動（120天前2名）': (top_mom(KEYS, 120, 2), {}),
    '四種平均 + 回落15%減半': (fixed({m: .25 for m in KEYS}), {'dd_cut': (0.15, 0.5)}),
    'm1 50 + 0050 50 + 回落15%減半': (fixed({'m1': .5, 'e': .5}), {'dd_cut': (0.15, 0.5)}),
    'm1 50 + 0050 50 + 淨值破60日線減半': (fixed({'m1': .5, 'e': .5}), {'trend_filter': 60}),
    '四種平均 + 淨值破60日線減半': (fixed({m: .25 for m in KEYS}), {'trend_filter': 60}),
    '平均 與 波動度反比 各半': (blend(fixed({m: .25 for m in KEYS}), inv_vol(KEYS)), {}),
}


def main():
    rows = []
    for name, (f, kw) in CANDS.items():
        curve, ch = run(f, **kw)
        tr, va, al = stats(curve, I0, SPLIT), stats(curve, SPLIT, ND - 1), stats(curve, I0, ND - 1)
        rows.append((tr[2], name, tr, va, al, ch))
    rows.sort(reverse=True)
    print(f"{'方法（依前段 報酬÷回落 排序）':48s} | 前段 年化 回落 比值 | 後段 年化 回落 比值 | 全期 年化 回落 | 調整次數")
    for _, name, tr, va, al, ch in rows:
        print(f"{name:48s} | {tr[0]*100:6.1f}% {tr[1]*100:4.0f}% {tr[2]:4.1f} | {va[0]*100:6.1f}% {va[1]*100:4.0f}% {va[2]:4.1f} | {al[0]*100:6.1f}% {al[1]*100:4.0f}% | {ch}")
    json.dump([{'name': r[1], 'train': r[2], 'val': r[3], 'all': r[4]} for r in rows], open(os.path.join(ROOT, 'research', 'iterate.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
