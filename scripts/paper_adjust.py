"""模擬交易用的股價還原：除權息、減資、面額變更（分割）。跟 10 年回測用同一套做法。

參考價來源（官方）：證交所 TWT49U 除權息、TWTAUU 減資、TWTB8U 變更面額；櫃買 exDailyQ 除權息、revivt 減資。
查不到、但價格跳空明顯超過漲跌停時（停牌後恢復 >10.5%，或 <0.6／>1.6 倍），用當天開盤價當參考價。
快取 data/paper/adjust.json：{ last, d: { 日期: { 代號: 參考價/前收 } } }；每天只補新的日期，任何一個來源失敗就不推進 last，下次重抓。
"""
import datetime as dt, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import DATA, fetch_json, write_json  # noqa: E402

FILE = os.path.join(DATA, 'paper', 'adjust.json')
KEEP = 420   # 快取保留幾個日曆天（訊號最多用到約 180 個交易日）


def num(x):
    try: return float(str(x).replace(',', ''))
    except ValueError: return None


def day(s):
    """115年01月12日、115/01/12、1150112 → 2026-01-12"""
    n = ''.join(c for c in str(s) if c.isdigit())
    return f'{int(n[:-4]) + 1911}-{n[-4:-2]}-{n[-2:]}' if len(n) in (6, 7) else None


def fetch(a, b):
    """a～b（含）的全部參考價；任何來源失敗就丟出例外"""
    ta, tb = a.replace('-', ''), b.replace('-', ''); oa, ob = a.replace('-', '/'), b.replace('-', '/')
    tw = 'https://www.twse.com.tw/rwd/zh/'; tp = 'https://www.tpex.org.tw/www/zh-tw/bulletin/'
    rows = []
    for u in ('exRight/TWT49U', 'reducation/TWTAUU', 'change/TWTB8U'):
        j = fetch_json(f'{tw}{u}?startDate={ta}&endDate={tb}&response=json')
        if 'data' not in j and '沒有符合' not in str(j.get('stat', '')): raise RuntimeError(f'{u}：{j.get("stat")}')
        rows += j.get('data') or []
    for u in ('exDailyQ', 'revivt'):
        j = fetch_json(f'{tp}{u}?startDate={oa}&endDate={ob}&response=json')
        if 'tables' not in j: raise RuntimeError(f'{u}：回應沒有 tables')
        for t in j['tables']: rows += t.get('data') or []
    out = {}
    for r in rows:
        d, p, ref = day(r[0]), num(r[3]), num(r[4])
        if d and p and ref: out.setdefault(d, {})[str(r[1]).strip()] = round(ref / p, 8)
    return out


def official(first, last):
    """first～last 的官方係數；回傳（{日期:{代號:係數}}, 錯誤訊息或 None）"""
    C = json.load(open(FILE, encoding='utf-8')) if os.path.exists(FILE) else {'last': None, 'd': {}}
    err = None
    if not C['last'] or C['last'] < last:
        # 重抓最後 5 天，避免當天資料晚公布
        a = max(first, (dt.date.fromisoformat(C['last']) - dt.timedelta(5)).isoformat()) if C['last'] else first
        try:
            while a <= last:
                b = min(last, (dt.date.fromisoformat(a) + dt.timedelta(180)).isoformat())
                for d, m in fetch(a, b).items(): C['d'].setdefault(d, {}).update(m)
                a = (dt.date.fromisoformat(b) + dt.timedelta(1)).isoformat()
            C['last'] = last
            cut = (dt.date.fromisoformat(last) - dt.timedelta(KEEP)).isoformat()
            C['d'] = {d: m for d, m in sorted(C['d'].items()) if d >= cut}
            write_json('paper/adjust.json', C)
        except Exception as e:
            err = str(e); print('參考價抓取失敗：', e)
    return C['d'], err


def apply(st, dates):
    """幫每檔加上 s['fac']＝{日期: 係數}、s['adj']＝{日期: 還原收盤價（以最後一天為準）}。回傳錯誤訊息或 None。"""
    off, err = official(dates[0], dates[-1])
    ix = {d: i for i, d in enumerate(dates)}
    for cd, s in st.items():
        b = s['bars']; ds = [d for d in dates if d in b]; fac = {}
        ev = sorted(d for d in off if cd in off[d])
        for p, d in zip(ds, ds[1:]):
            f = 1.0; hit = [e for e in ev if p < e <= d]
            for e in hit: f *= off[e][cd]
            if not hit:
                g = b[d][1] / b[p][4] if b[d][1] else 1.0
                if g < 0.6 or g > 1.6 or (ix[d] - ix[p] > 1 and abs(g - 1) > 0.105): f = g
            if abs(f - 1) >= 0.0005: fac[d] = f
        adj = {}; k = 1.0
        for d in reversed(ds):
            adj[d] = b[d][4] * k
            if d in fac: k *= fac[d]
        s['fac'], s['adj'] = fac, adj
    return err


def since(s, last, today):
    """上次執行（不含）到今天（含）之間累積的係數：持股要跟著調整"""
    f = 1.0
    for d, x in (s.get('fac') or {}).items():
        if last < d <= today: f *= x
    return f
