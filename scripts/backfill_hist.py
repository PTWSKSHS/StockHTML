"""研究用：補抓 2016 年起「每天全市場」的行情與三大法人（含之後下市的股票，避免倖存者偏差）。

存到（只在本機，research/ 不上傳）：
  research/daily/YYYY-MM-DD.json  {"taiex": [收盤, 漲跌], "s": {代號: [開, 高, 低, 收, 漲跌, 成交股數, 成交金額, 市場T/O]}}
  research/inst/YYYY-MM-DD.json   {代號: [外資, 投信, 自營] 買賣超股數}（已有的跳過）
上市（證交所）、上櫃（櫃買）兩個網站分開同時抓；同一網站每次間隔 2.2 秒。休市日會回傳空資料，記在 research/daily/_closed.json。
用法：python scripts/backfill_hist.py [起日 YYYY-MM-DD] [迄日]
"""
import datetime as dt, json, os, sys, threading

sys.path.insert(0, os.path.dirname(__file__))
import update_daily as UD  # noqa: E402
import backfill_inst as BI  # noqa: E402

_num = UD.num
UD.num = lambda x: _num(x.replace(' ', '')) if isinstance(x, str) else _num(x)   # 舊資料「+ 6.00」中間有空白

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DD = os.path.join(ROOT, 'research', 'daily'); ID = os.path.join(ROOT, 'research', 'inst')
CLOSED = os.path.join(DD, '_closed.json')


def main():
    os.makedirs(DD, exist_ok=True); os.makedirs(ID, exist_ok=True)
    a = dt.date.fromisoformat(sys.argv[1] if len(sys.argv) > 1 else '2016-01-01')
    b = dt.date.fromisoformat(sys.argv[2]) if len(sys.argv) > 2 else dt.date.today() - dt.timedelta(days=1)
    closed = set(json.load(open(CLOSED))) if os.path.exists(CLOSED) else set()
    days = []
    d = a
    while d <= b:
        if d.weekday() < 5 and d.isoformat() not in closed and not os.path.exists(os.path.join(DD, d.isoformat() + '.json')):
            days.append(d)
        d += dt.timedelta(days=1)
    print('要補', len(days), '天', flush=True)
    part = {x: {} for x in days}; lock = threading.Lock()

    def save(x):
        p = part[x]
        if 'TWSE' not in p or 'TPEx' not in p: return
        k = x.isoformat()
        if p['TWSE'] is None:                      # 證交所沒資料＝休市
            closed.add(k); json.dump(sorted(closed), open(CLOSED, 'w')); return
        s = {}
        for mk, rows in (('O', p['TPEx'] or []), ('T', p['TWSE']['rows'])):
            for code, name, o, h, l, c, chg, sh, amt in rows:
                s[code] = [o, h, l, c, chg, sh, amt, mk]
        json.dump({'taiex': p['TWSE']['taiex'], 's': s}, open(os.path.join(DD, k + '.json'), 'w'), separators=(',', ':'))
        if 'iT' in p and 'iO' in p and p['iT'] is not None and not os.path.exists(os.path.join(ID, k + '.json')):
            m = dict(p['iO'] or {}); m.update(p['iT'])
            json.dump(m, open(os.path.join(ID, k + '.json'), 'w'), separators=(',', ':'))

    def worker(host):
        for n, x in enumerate(days):
            k = x.isoformat()
            try:
                if host == 'TWSE':
                    rows, taiex = UD.fetch_twse(x)
                    val = {'rows': rows, 'taiex': taiex} if rows else None
                    inst = BI.twse(x) if (val and not os.path.exists(os.path.join(ID, k + '.json'))) else None
                    with lock: part[x]['TWSE'] = val; part[x]['iT'] = inst; save(x)
                else:
                    try: rows = UD.fetch_tpex(x)
                    except RuntimeError: rows = None
                    inst = None
                    if rows and not os.path.exists(os.path.join(ID, k + '.json')):
                        inst = BI.tpex(x)
                    with lock: part[x]['TPEx'] = rows; part[x]['iO'] = inst; save(x)
            except Exception as e:
                print(host, k, '失敗', e, flush=True)
            if n % 100 == 0: print(host, n, '/', len(days), k, flush=True)

    ts = [threading.Thread(target=worker, args=(h,)) for h in ('TWSE', 'TPEx')]
    for t in ts: t.start()
    for t in ts: t.join()
    print('完成', flush=True)


if __name__ == '__main__':
    main()
