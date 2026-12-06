"""主動式 ETF：每天記錄規模（受益權單位數）、市價、預估淨值、折溢價、申購買回單位數變化。

用法：python scripts/update_etf.py    （收盤後約 17:30 以後資料才是當天最終值；晚上跑最保險）

資料來源（已實測可用，2026-12 測試）：
  證交所基本市況報導網 ETF 預估淨值  https://mis.twse.com.tw/stock/data/all_etf.txt
    欄位：a 代號、b 名稱、c 已發行單位數、d 與前日單位數差異（＋申購／－買回）、e 市價、f 預估淨值、g 折溢價%、h 前日淨值、i 日期、j 時間
沒做的：主動 ETF「每日持股明細／買進賣出」——法規要求每天揭露，但只公布在各家投信自己的網站，
         沒有證交所或投信投顧公會的集中 API；各家網站格式不同（不少要用網頁程式才看得到），所以這一版沒有自動抓。

產出：
  data/snapshot/etf/history.json   {日期: {代號: [名稱, 單位數, 單位變化, 市價, 淨值, 折溢價%, 前日淨值]}}
  data/etf/active.json             網頁用
"""
import json, os, sys, urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from common import UA, read_json, write_json, set_status, num  # noqa: E402

KEEP = 260


def main():
    log = lambda m: print(m, flush=True)
    try:
        req = urllib.request.Request('https://mis.twse.com.tw/stock/data/all_etf.txt', headers=UA)
        with urllib.request.urlopen(req, timeout=40) as r:
            j = json.loads(r.read().decode('utf-8-sig'))
        hist = read_json('snapshot/etf/history.json', {}) or {}
        n = 0
        for grp in j.get('a1', []):
            for m in grp.get('msgArray', []):
                code = str(m.get('a', '')).strip()
                d = str(m.get('i', '')).strip()
                if not code.endswith('A') or len(d) != 8:
                    continue                                  # 只要主動式（代號結尾 A）、已結出淨值的
                date = f'{d[:4]}-{d[4:6]}-{d[6:]}'
                name = str(m.get('b', '')).split('(')[0].strip()
                hist.setdefault(date, {})[code] = [name, num(m.get('c')), num(m.get('d')), num(m.get('e')), num(m.get('f')),
                                                   num(m.get('g')), num(m.get('h')), str(m.get('k', ''))]
                n += 1
        if not n:
            raise RuntimeError('沒有抓到任何主動式 ETF')
        dates = sorted(hist)[-KEEP:]
        hist = {d: hist[d] for d in dates}
        write_json('snapshot/etf/history.json', hist)
        last = dates[-1]
        etfs = []
        for code, v in hist[last].items():
            name, units, dU, px, nav, prem, prevNav, kind = v
            series = [[d, hist[d][code][1], hist[d][code][2], hist[d][code][3], hist[d][code][4], hist[d][code][5]] for d in dates if code in hist[d]]
            etfs.append({'code': code, 'name': name, 'units': units, 'unitsChg': dU, 'price': px, 'nav': nav, 'prem': prem, 'prevNav': prevNav,
                         'kind': kind, 'aum': round(units * nav / 1e8, 1) if units and nav else None,
                         'flow': round(dU * nav / 1e8, 2) if dU is not None and nav else None, 'hist': series})
        etfs.sort(key=lambda e: -(e['aum'] or 0))
        write_json('etf/active.json', {'date': last, 'days': len(dates), 'etfs': etfs,
                                       'note': '規模＝已發行單位數×預估淨值；資金流向＝單位數變化×預估淨值（正＝申購流入，負＝買回流出）'})
        log(f'產生完成：{last}｜主動式 ETF {len(etfs)} 檔，累積 {len(dates)} 天')
        set_status('etf', True, f'主動式 ETF {len(etfs)} 檔，累積 {len(dates)} 天（持股明細未提供）', data_date=last, files=['etf/active.json'])
    except Exception as e:
        log(f'失敗：{e}')
        set_status('etf', False, str(e))
        sys.exit(1)


if __name__ == '__main__':
    main()
