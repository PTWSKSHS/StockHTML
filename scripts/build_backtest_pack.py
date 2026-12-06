"""把 data/kline/ 全部日 K 打包成一個壓縮檔，給網站的「回測」頁一次讀進來（不用逐檔下載 2000 多個檔）。

用法：python scripts/build_backtest_pack.py     （update_all.py 會自動跑）
產出：
- data/backtest/pack.json      目錄：交易日清單、每檔股票的代號／名稱／市場／K 棒數
- data/backtest/pack.bin       gzip 壓縮的整數陣列（Int32、little-endian）
  每檔股票依 pack.json 的順序接在一起，每檔 6 段、每段 n 個數字：
  日期序號差、收盤×100 的差、(開−收)×100、(高−收)×100、(低−收)×100、成交量（張）
  用「差」來存，壓縮後會小很多。
"""
import glob, gzip, json, os, re, struct, sys

sys.path.insert(0, os.path.dirname(__file__))
from common import DATA, write_json, datetime_tw  # noqa: E402


def main():
    files = sorted(glob.glob(os.path.join(DATA, 'kline', '*.json')))
    stocks, cols_all, dates = [], [], set()
    for fp in files:
        with open(fp, encoding='utf-8') as f:
            j = json.load(f)
        bars = [b for b in j['bars'] if all(x is not None for x in b[:6]) and b[4] > 0]
        if len(bars) < 30:
            continue
        stocks.append((j['code'], j.get('name') or '', j.get('market') or '', bars))
        dates.update(b[0] for b in bars)
    dates = sorted(dates)
    os.makedirs(os.path.join(DATA, 'backtest'), exist_ok=True)
    write_pack('pack', stocks, dates)
    # 近期小包：只留最近 RECENT 個交易日，給「今日訊號」頁用（檔案小很多，手機也讀得動）
    rd = dates[-RECENT:]
    first = rd[0]
    recent = [(c, nm, mk, [b for b in bars if b[0] >= first]) for c, nm, mk, bars in stocks]
    write_pack('recent', [x for x in recent if len(x[3]) >= 2], rd)


RECENT = 300


def write_pack(base, stocks, dates):
    di = {d: i for i, d in enumerate(dates)}
    out = bytearray(); meta = []
    for code, name, market, bars in stocks:
        n = len(bars)
        day = [di[b[0]] for b in bars]
        c = [round(b[4] * 100) for b in bars]
        cols = [
            [day[0]] + [day[i] - day[i - 1] for i in range(1, n)],
            [c[0]] + [c[i] - c[i - 1] for i in range(1, n)],
            [round(b[1] * 100) - c[i] for i, b in enumerate(bars)],
            [round(b[2] * 100) - c[i] for i, b in enumerate(bars)],
            [round(b[3] * 100) - c[i] for i, b in enumerate(bars)],
            [int(round(b[5])) for b in bars],
        ]
        for col in cols:
            out += struct.pack(f'<{n}i', *col)
        common = 1 if re.match(r'^[1-9]\d{3}$', code) else 0
        meta.append([code, name, market, n, common])

    gz = gzip.compress(bytes(out), compresslevel=9)
    with open(os.path.join(DATA, 'backtest', base + '.bin'), 'wb') as f:
        f.write(gz)
    write_json(f'backtest/{base}.json', {
        'date': dates[-1], 'built': datetime_tw().strftime('%Y-%m-%d %H:%M'),
        'fields': ['code', 'name', 'market', 'n', 'common'],
        'dates': dates, 'stocks': meta, 'bytes': len(gz)})
    print(f'{base}：打包 {len(meta)} 檔、{len(dates)} 個交易日：原始 {len(out) / 1e6:.1f} MB → 壓縮 {len(gz) / 1e6:.1f} MB')


if __name__ == '__main__':
    main()
