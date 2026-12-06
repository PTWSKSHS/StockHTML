"""把籌碼、持股、營收、財報整理成「每檔股票一個檔」，給個股頁的分頁用。

用法：python scripts/build_stock_extra.py     （update_all.py 會自動跑，要在籌碼、持股、基本面之後）
讀：data/chips/day/、data/holding/{foreign,tdcc,director}/、data/fund/{revenue,income}/
寫：data/extra/{代號}.json
{
  code, built,
  chips:   [[日期, 外資, 投信, 自營, 融資增減, 融資餘額, 融資使用率, 融券增減, 融券餘額], …]   （張，舊到新）
  foreign: [[日期, 外資持股%, 外資持股數], …]，issued：發行股數
  tdcc:    [[日期, [[人數, 股數] × 15 級]], …]
  director:[[年月, 董監持股數], …]
  rev:     [[年月, 營收, 上月, 去年同月, 今年累計, 去年累計, 備註], …]   （千元）
  inc:     [[年季, 營收, 毛利, 營業利益, 稅前, 稅後, 歸屬母公司, EPS], …]   （單季，千元；由累計數相減）
}
"""
import glob, json, os, sys

sys.path.insert(0, os.path.dirname(__file__))
from common import write_json, read_json, datetime_tw, set_status, DATA  # noqa: E402


def load_dir(sub):
    out = []
    for fp in sorted(glob.glob(os.path.join(DATA, sub, '*.json'))):
        with open(fp, encoding='utf-8') as f:
            out.append((os.path.basename(fp)[:-5], json.load(f)))
    return out


def main():
    stocks = read_json('stocks.json')['stocks']
    codes = [s['code'] for s in stocks]
    E = {c: {'chips': [], 'foreign': [], 'tdcc': [], 'director': [], 'rev': [], 'inc': []} for c in codes}

    # 籌碼（法人、融資融券）
    for date, j in load_dir('chips/day'):
        inst, mar = {}, {}
        for mk in ('TWSE', 'TPEx'):
            for r in j['inst'].get(mk, []):
                inst[r[0]] = r[2:5]
            for r in j['margin'].get(mk, []):
                mar[r[0]] = r[2:7]
        for c in codes:
            a, b = inst.get(c), mar.get(c)
            if a or b:
                E[c]['chips'].append([date] + (a or [None] * 3) + (b or [None] * 5))
    # 外資持股
    issued = {}
    for date, j in load_dir('holding/foreign'):
        for c, (iss, sh, p) in j['d'].items():
            if c in E:
                E[c]['foreign'].append([date, p, sh]); issued[c] = iss
    # 集保
    for date, j in load_dir('holding/tdcc'):
        for c, lv in j['d'].items():
            if c in E:
                E[c]['tdcc'].append([date, lv])
    # 董監
    for ym, j in load_dir('holding/director'):
        for c, sh in j['d'].items():
            if c in E:
                E[c]['director'].append([ym, sh])
    # 月營收
    for ym, j in load_dir('fund/revenue'):
        for c, r in j['d'].items():
            if c in E:
                E[c]['rev'].append([ym] + r)
    # 損益表：累計 → 單季
    cum = {}
    for key, j in load_dir('fund/income'):
        for c, r in j['d'].items():
            if c in E:
                cum.setdefault(c, {})[key] = r
    for c, m in cum.items():
        for key in sorted(m):
            y, q = key.split('Q'); q = int(q)
            cur = m[key]
            if q == 1:
                one = cur
            else:
                prev = m.get(f'{y}Q{q - 1}')
                if not prev:
                    continue                                  # 少了上一季，算不出單季
                one = [(a - b) if a is not None and b is not None else None for a, b in zip(cur, prev)]
                if one[6] is not None:
                    one[6] = round(one[6], 2)
            E[c]['inc'].append([key] + one)

    built = datetime_tw().strftime('%Y-%m-%d %H:%M')
    n = 0
    for c in codes:
        e = E[c]
        if not any(e.values()):
            continue
        e.update(code=c, built=built, issued=issued.get(c))
        write_json(f'extra/{c}.json', e)
        n += 1
    msg = f'個股資料 {n} 檔'
    set_status('extra', True, msg)
    print(msg)


if __name__ == '__main__':
    main()
