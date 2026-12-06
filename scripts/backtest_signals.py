"""買賣訊號回測：用 data/kline/ 全部上市櫃普通股約 5 年日 K，算各訊號的勝率、平均報酬。

用法：python scripts/backtest_signals.py        （不連網，約 1～3 分鐘）
產出：data/backtest/signals.json（網頁 README／設定說明引用）＋ 螢幕印出表格

規則（和 indicators/ 底下的網頁指標完全一樣）：
- 訊號是「當天收盤後」才看得到 → 隔天開盤價買、出場訊號隔天開盤價賣
- 成本：買賣手續費各 0.1425%、證交稅 0.3%（不打折），共約 0.585%；扣完成本 > 0 才算「賺」
- 只算一般股票（代號 4 碼、1～9 開頭），進場那天 20 日均量 ≥ 500 張、股價 ≥ 10 元
- 價格沒有還原權息（除權息那天會被當成下跌），對長抱的策略略為不利
對照組「隨便買」：每一個符合條件的交易日都買，持有固定天數，看看策略有沒有比亂買好。
※ 過去的勝率不代表未來；這只是讓你知道每個訊號「以前」大概的表現。
"""
import glob, json, math, os, re, sys

sys.path.insert(0, os.path.dirname(__file__))
from common import DATA, write_json, datetime_tw  # noqa: E402

COST_BUY = 0.001425
COST_SELL = 0.001425 + 0.003
MIN_VOL, MIN_PX = 500, 10


# ---------------------------------------------------------------- TA（和 js/core/ta.js 相同）
def sma(a, n):
    out = [None] * len(a); s = 0.0; cnt = 0
    for i, v in enumerate(a):
        if v is not None: s += v; cnt += 1
        if i >= n and a[i - n] is not None: s -= a[i - n]; cnt -= 1
        if cnt == n: out[i] = s / n
    return out


def rma(a, n):
    out = [None] * len(a); prev = None; seed = []
    for i, v in enumerate(a):
        if v is None: continue
        if prev is None:
            seed.append(v)
            if len(seed) == n: prev = sum(seed) / n; out[i] = prev
            continue
        prev = (prev * (n - 1) + v) / n; out[i] = prev
    return out


def cn_sma(a, n, m, init):
    out = [None] * len(a); prev = init
    for i, v in enumerate(a):
        if v is None: continue
        prev = v if prev is None else (m * v + (n - m) * prev) / n; out[i] = prev
    return out


def window(a, n, fn):
    out = [None] * len(a)
    for i in range(n - 1, len(a)):
        w = a[i - n + 1:i + 1]
        if any(x is None for x in w): continue
        out[i] = fn(w)
    return out


def ref(a, n):
    return [a[i - n] if i - n >= 0 else None for i in range(len(a))]


def cross_over(a, b):
    return [i > 0 and None not in (a[i], b[i], a[i - 1], b[i - 1]) and a[i - 1] <= b[i - 1] and a[i] > b[i] for i in range(len(a))]


def cross_under(a, b):
    return [i > 0 and None not in (a[i], b[i], a[i - 1], b[i - 1]) and a[i - 1] >= b[i - 1] and a[i] < b[i] for i in range(len(a))]


def position(entry, exit_, max_hold=0):
    """一買一賣交替（和 indicators/sig-common.js 的 SigKit.position 相同）→ [(買訊 i, 賣訊 j)]"""
    trades, pos = [], -1
    for i in range(len(entry)):
        if pos < 0:
            if entry[i]: pos = i
        elif exit_[i] or (max_hold and i - pos >= max_hold):
            trades.append((pos, i)); pos = -1
    return trades


def fixed_hold(entry, n):
    """訊號後持有固定 n 天（不重疊）"""
    trades, i = [], 0
    while i < len(entry):
        if entry[i]:
            trades.append((i, i + n)); i += n
        else:
            i += 1
    return trades


# ---------------------------------------------------------------- 各策略（和網頁指標同邏輯）
def s_turn(b, level, hold):
    c = b['c']; r = ref(c, 4); dn = []; k = 0
    for i in range(len(c)):
        k = k + 1 if r[i] is not None and c[i] < r[i] else 0
        dn.append(k)
    return fixed_hold([x == level for x in dn], hold)


def s_aiba(b, trend='ma60', only=None):
    """indicators/aiba.js 的買訊＋第一次「破5MA」出場（預設參數）"""
    c, o = b['c'], b['o']; n = len(c)
    ma5, ma20, ma60 = sma(c, 5), sma(c, 20), sma(c, 60)
    tol = 0.0015
    ok = lambda *a: all(x is not None for x in a)
    upf = lambda a, i: ok(a[i], a[i - 1]) and a[i] >= a[i - 1] * (1 - tol)
    rising = lambda a, i: ok(a[i], a[i - 1]) and a[i] > a[i - 1]
    ppp = [i > 0 and ok(ma5[i], ma20[i], ma60[i]) and ma5[i] > ma20[i] > ma60[i] and rising(ma5, i) and rising(ma20, i) and rising(ma60, i) for i in range(n)]
    buy = [False] * n; last_g = -999
    for i in range(n):
        B = []
        if i >= 2 and ok(ma5[i], ma5[i - 1], ma5[i - 2], ma20[i], ma20[i - 1]):
            bull = c[i] > o[i]; mid = (c[i] + o[i]) / 2
            if bull and o[i] < ma5[i] and mid >= ma5[i] and upf(ma5, i) and c[i - 1] < ma5[i - 1]: B.append('ka')
            golden = ma5[i] > ma20[i] and ma5[i - 1] <= ma20[i - 1]
            if golden and rising(ma20, i): B.append('ku')
            turn_up = ma5[i] > ma5[i - 1] and ma5[i - 1] <= ma5[i - 2]
            n_bull = turn_up and bull and ma5[i] > ma20[i] and 2 <= i - last_g <= 20
            if n_bull: B.append('n')
            gap = (ma5[i - 1] - ma20[i - 1]) / ma20[i - 1] * 100
            if not n_bull and turn_up and ma5[i - 1] > ma20[i - 1] and ma5[i] > ma20[i] and gap <= 1.5 and rising(ma20, i): B.append('mo')
            if golden: last_g = i
        if only: B = [x for x in B if x == only]
        okb = trend == 'none' or (rising(ma60, i) if trend == 'ma60' else ppp[i])
        buy[i] = okb and bool(B)
    trades, pos = [], -1
    for i in range(n):
        if pos >= 0 and i > 0 and ok(ma5[i], ma5[i - 1]) and c[i] < o[i] and c[i] < ma5[i] and (c[i - 1] > ma5[i - 1] or c[i - 1] > o[i - 1]) and i - pos > 0:
            trades.append((pos, i)); pos = -1; continue
        if pos < 0 and buy[i]: pos = i
    return trades


def s_rsi2(b, th=10, trend=200, exit_ma=5, max_hold=10):
    c = b['c']; ch = [None] + [c[i] - c[i - 1] for i in range(1, len(c))]
    up = rma([None if v is None else max(v, 0) for v in ch], 2)
    dn = rma([None if v is None else max(-v, 0) for v in ch], 2)
    rsi = [None if u is None or d is None else (100 if d == 0 else 100 - 100 / (1 + u / d)) for u, d in zip(up, dn)]
    mt, mx = sma(c, trend), sma(c, exit_ma)
    entry = [mt[i] is not None and rsi[i] is not None and c[i] > mt[i] and rsi[i] < th for i in range(len(c))]
    ex = [mx[i] is not None and c[i] > mx[i] for i in range(len(c))]
    return position(entry, ex, max_hold)


def s_boll(b, n=20, k=2, trend=0, max_hold=20):
    c = b['c']; mid = sma(c, n); low = [None] * len(c)
    for i, m in enumerate(mid):
        if m is None: continue
        sd = math.sqrt(sum((c[j] - m) ** 2 for j in range(i - n + 1, i + 1)) / n)
        low[i] = m - k * sd
    mt = sma(c, trend) if trend else None
    entry = [i > 0 and low[i] is not None and low[i - 1] is not None and c[i - 1] < low[i - 1] and c[i] > low[i] and (not mt or (mt[i] is not None and c[i] > mt[i])) for i in range(len(c))]
    ex = [mid[i] is not None and c[i] >= mid[i] for i in range(len(c))]
    return position(entry, ex, max_hold)


def s_kd(b, n=9, lo=20, max_hold=30):
    hh, ll = window(b['h'], n, max), window(b['l'], n, min)
    rsv = [None if hh[i] is None else (50 if hh[i] == ll[i] else (b['c'][i] - ll[i]) / (hh[i] - ll[i]) * 100) for i in range(len(hh))]
    k = cn_sma(rsv, 3, 1, 50); d = cn_sma(k, 3, 1, 50)
    gx, dx = cross_over(k, d), cross_under(k, d)
    return position([g and k[i] < lo for i, g in enumerate(gx)], dx, max_hold)


def s_supertrend(b, n=10, mult=3):
    H, L, C = b['h'], b['l'], b['c']; N = len(C)
    tr = [H[0] - L[0]] + [max(H[i] - L[i], abs(H[i] - C[i - 1]), abs(L[i] - C[i - 1])) for i in range(1, N)]
    atr = rma(tr, n); fu, fd, d = [None] * N, [None] * N, [0] * N
    for i in range(N):
        if atr[i] is None: continue
        hl2 = (H[i] + L[i]) / 2; up, dn = hl2 - mult * atr[i], hl2 + mult * atr[i]
        pu, pd = (fu[i - 1], fd[i - 1]) if i else (None, None); pc = C[i - 1] if i else None
        fu[i] = max(up, pu) if pu is not None and pc > pu else up
        fd[i] = min(dn, pd) if pd is not None and pc < pd else dn
        x = (d[i - 1] if i else 0) or 1
        if pd is not None and C[i] > pd: x = 1
        elif pu is not None and C[i] < pu: x = -1
        d[i] = x
    entry = [i > 0 and d[i] == 1 and d[i - 1] == -1 for i in range(N)]
    ex = [i > 0 and d[i] == -1 and d[i - 1] == 1 for i in range(N)]
    return position(entry, ex)


def s_turtle(b, n=20, m=10):
    c = b['c']; hh = ref(window(b['h'], n, max), 1); ll = ref(window(b['l'], m, min), 1)
    return position([hh[i] is not None and c[i] > hh[i] for i in range(len(c))], [ll[i] is not None and c[i] < ll[i] for i in range(len(c))])


def s_macross(b, f=5, s=20):
    c = b['c']; a, z = sma(c, f), sma(c, s)
    return position(cross_over(a, z), cross_under(a, z))


STRATS = [
    ('turn9_5', '神奇迴轉：下跌數到 9 買，持有 5 天', lambda b: s_turn(b, 9, 5)),
    ('turn9_10', '神奇迴轉：下跌數到 9 買，持有 10 天', lambda b: s_turn(b, 9, 10)),
    ('turn17_10', '神奇迴轉：下跌數到 17 買，持有 10 天', lambda b: s_turn(b, 17, 10)),
    ('turn23_10', '神奇迴轉：下跌數到 23 買，持有 10 天', lambda b: s_turn(b, 23, 10)),
    ('aiba', '相場流 B（60 日線向上，預設）→ 破 5MA 賣', lambda b: s_aiba(b, 'ma60')),
    ('aiba_none', '相場流 B（不過濾趨勢）→ 破 5MA 賣', lambda b: s_aiba(b, 'none')),
    ('aiba_ppp', '相場流 B（只在 PPP）→ 破 5MA 賣', lambda b: s_aiba(b, 'ppp')),
    ('aiba_ka', '相場流：只用下半身', lambda b: s_aiba(b, 'ma60', 'ka')),
    ('aiba_ku', '相場流：只用鳥嘴', lambda b: s_aiba(b, 'ma60', 'ku')),
    ('aiba_n', '相場流：只用 N 大', lambda b: s_aiba(b, 'ma60', 'n')),
    ('aiba_mo', '相場流：只用物別', lambda b: s_aiba(b, 'ma60', 'mo')),
    ('rsi2', 'RSI(2) 拉回買進', s_rsi2),
    ('boll', '布林下軌反彈', s_boll),
    ('boll_t', '布林下軌反彈（只在 200 日線上）', lambda b: s_boll(b, trend=200)),
    ('kd', 'KD 低檔金叉', s_kd),
    ('supertrend', '超級趨勢 SuperTrend', s_supertrend),
    ('turtle', '海龜突破', s_turtle),
    ('macross', '均線交叉 5/20', s_macross),
]


def main():
    files = sorted(glob.glob(os.path.join(DATA, 'kline', '*.json')))
    acc = {k: [] for k, _, _ in STRATS}
    base = {n: [] for n in (5, 10, 20)}
    nstock = 0
    for fp in files:
        code = os.path.basename(fp)[:-5]
        if not re.match(r'^[1-9]\d{3}$', code):
            continue
        with open(fp, encoding='utf-8') as f:
            bars = json.load(f)['bars']
        if len(bars) < 250:
            continue
        nstock += 1
        b = {k: [x[j] for x in bars] for j, k in enumerate(['t', 'o', 'h', 'l', 'c', 'v'])}
        vol20 = sma(b['v'], 20)
        eligible = lambda i: vol20[i] is not None and vol20[i] >= MIN_VOL and b['c'][i] >= MIN_PX

        def ret(i, j):
            if j + 1 >= len(bars) or i + 1 >= len(bars):
                return None
            buy, sell = b['o'][i + 1], b['o'][j + 1]
            if not buy or not sell:
                return None
            return (sell * (1 - COST_SELL)) / (buy * (1 + COST_BUY)) - 1, j - i, b['t'][i + 1][:4]

        for key, _, fn in STRATS:
            for i, j in fn(b):
                if eligible(i):
                    r = ret(i, j)
                    if r: acc[key].append(r)
        for n in base:                         # 對照組：每隔 n 天買一次、持有 n 天
            for i in range(250, len(bars) - n - 1, n):
                if eligible(i):
                    r = ret(i, i + n)
                    if r: base[n].append(r)

    def summ(rs):
        if not rs:
            return {'trades': 0}
        w = [r for r, _, _ in rs if r > 0]
        avg = sum(r for r, _, _ in rs) / len(rs)
        gains = sum(r for r, _, _ in rs if r > 0); losses = -sum(r for r, _, _ in rs if r <= 0)
        by_year = {}
        for r, _, y in rs:
            by_year.setdefault(y, []).append(r)
        return {'trades': len(rs), 'win': round(len(w) / len(rs) * 100, 1), 'avg': round(avg * 100, 2),
                'avgWin': round(sum(w) / len(w) * 100, 2) if w else None,
                'avgLoss': round(-losses / (len(rs) - len(w)) * 100, 2) if len(rs) > len(w) else None,
                'pf': round(gains / losses, 2) if losses else None,
                'hold': round(sum(h for _, h, _ in rs) / len(rs), 1),
                'years': {y: {'n': len(v), 'win': round(sum(1 for x in v if x > 0) / len(v) * 100, 1), 'avg': round(sum(v) / len(v) * 100, 2)} for y, v in sorted(by_year.items())}}

    out = {'date': datetime_tw().strftime('%Y-%m-%d'), 'stocks': nstock,
           'rules': '隔天開盤買賣、含手續費與證交稅 0.585%、20 日均量 ≥ 500 張、股價 ≥ 10 元、未還原權息',
           'baseline': {str(n): summ(v) for n, v in base.items()},
           'results': [dict(id=k, name=nm, **summ(acc[k])) for k, nm, _ in STRATS]}
    write_json('backtest/signals.json', out, pretty=True)
    print(f'股票 {nstock} 檔｜{out["rules"]}')
    print(f'{"策略":<34}{"次數":>7}{"勝率%":>7}{"平均%":>7}{"賺時%":>7}{"賠時%":>7}{"獲利因子":>8}{"持有天":>7}')
    for n, s in out['baseline'].items():
        print(f'{"對照：隨便買持有 " + n + " 天":<30}{s["trades"]:>7}{s["win"]:>7}{s["avg"]:>7}{s["avgWin"]:>7}{s["avgLoss"]:>7}{str(s["pf"]):>8}{s["hold"]:>7}')
    for s in out['results']:
        if s['trades']:
            print(f'{s["name"]:<30}{s["trades"]:>7}{s["win"]:>7}{s["avg"]:>7}{s["avgWin"]:>7}{str(s["avgLoss"]):>7}{str(s["pf"]):>8}{s["hold"]:>7}')


if __name__ == '__main__':
    main()
