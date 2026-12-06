"""熱力圖：依官方產業別把上市＋上櫃股票分組，算各產業當天漲跌（市值加權）。

用法：python scripts/build_heatmap.py   （要先跑 update_daily.py）

資料來源（已實測可用，2026-12 測試）：
  上市公司基本資料（產業別、已發行股數） https://openapi.twse.com.tw/v1/opendata/t187ap03_L
  上櫃公司基本資料（產業別、已發行股數） https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O
  證交所官方類股指數（拿來對照）       https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=YYYYMMDD&type=IND&response=json
  價格：data/snapshot/daily/ 最新一天

產業別代號對照：證交所／櫃買中心的產業別代碼（已用各代號的公司樣本核對過，例如 01＝台泥、亞泥，24＝台積電、聯電）。
每個產業的漲跌＝成分股漲跌幅以「市值（已發行股數×收盤）」加權平均，跟官方類股指數的算法相近但不完全相同
（官方指數有除權息調整、只含上市），網頁會同時顯示官方上市類股指數供對照。

產出：data/heatmap/summary.json
"""
import os, sys

sys.path.insert(0, os.path.dirname(__file__))
from common import read_json, write_json, set_status, num, fetch_json, latest_snapshot  # noqa: E402

INDUSTRY = {
    '01': '水泥工業', '02': '食品工業', '03': '塑膠工業', '04': '紡織纖維', '05': '電機機械', '06': '電器電纜',
    '08': '玻璃陶瓷', '09': '造紙工業', '10': '鋼鐵工業', '11': '橡膠工業', '12': '汽車工業', '14': '建材營造',
    '15': '航運業', '16': '觀光餐旅', '17': '金融保險', '18': '貿易百貨', '19': '綜合', '20': '其他',
    '21': '化學工業', '22': '生技醫療', '23': '油電燃氣', '24': '半導體', '25': '電腦及週邊設備', '26': '光電',
    '27': '通信網路', '28': '電子零組件', '29': '電子通路', '30': '資訊服務', '31': '其他電子', '32': '文化創意',
    '33': '農業科技', '34': '電子商務', '35': '綠能環保', '36': '數位雲端', '37': '運動休閒', '38': '居家生活',
    '91': '存託憑證',
}
# 官方類股指數名稱 → 我們的產業名稱（對照用）
OFFICIAL = {'水泥類指數': '水泥工業', '食品類指數': '食品工業', '塑膠類指數': '塑膠工業', '紡織纖維類指數': '紡織纖維',
            '電機機械類指數': '電機機械', '電器電纜類指數': '電器電纜', '化學類指數': '化學工業', '生技醫療類指數': '生技醫療',
            '玻璃陶瓷類指數': '玻璃陶瓷', '造紙類指數': '造紙工業', '鋼鐵類指數': '鋼鐵工業', '橡膠類指數': '橡膠工業',
            '汽車類指數': '汽車工業', '半導體類指數': '半導體', '電腦及週邊設備類指數': '電腦及週邊設備', '光電類指數': '光電',
            '通信網路類指數': '通信網路', '電子零組件類指數': '電子零組件', '電子通路類指數': '電子通路', '資訊服務類指數': '資訊服務',
            '其他電子類指數': '其他電子', '建材營造類指數': '建材營造', '航運類指數': '航運業', '觀光餐旅類指數': '觀光餐旅',
            '金融保險類指數': '金融保險', '貿易百貨類指數': '貿易百貨', '油電燃氣類指數': '油電燃氣', '綠能環保類指數': '綠能環保',
            '數位雲端類指數': '數位雲端', '運動休閒類指數': '運動休閒', '居家生活類指數': '居家生活', '其他類指數': '其他'}


def load_meta(log):
    """{代號: [產業代碼, 已發行股數]}；抓不到就用上次存的"""
    try:
        meta = {}
        for r in fetch_json('https://openapi.twse.com.tw/v1/opendata/t187ap03_L', host_gap=1):
            meta[r['公司代號'].strip()] = [r['產業別'].strip(), num(r.get('已發行普通股數或TDR原股發行股數')) or 0]
        n1 = len(meta)
        for r in fetch_json('https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O', host_gap=1):
            meta[r['SecuritiesCompanyCode'].strip()] = [r['SecuritiesIndustryCode'].strip(), num(r.get('IssueShares')) or 0]
        log(f'產業別：上市 {n1}、上櫃 {len(meta) - n1} 家')
        write_json('snapshot/meta/industry.json', meta)
        return meta, None
    except Exception as e:
        old = read_json('snapshot/meta/industry.json')
        if not old:
            raise
        log(f'產業別抓取失敗，改用上次的資料：{e}')
        return old, str(e)


def official_pct(date):
    j = fetch_json(f'https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date={date.replace("-", "")}&type=IND&response=json')
    out = {}
    for t in j.get('tables', []):
        for r in t.get('data', []):
            name = OFFICIAL.get(str(r[0]).strip().replace('窯製', '').replace('化工', ''))
            if name and len(r) > 4:
                v = num(r[4])
                if v is not None:
                    sign = -1 if 'green' in str(r[2]) or str(r[2]).strip().endswith('-') else 1
                    out[name] = round(abs(v) * sign, 2)
    return out


def main():
    log = lambda m: print(m, flush=True)
    try:
        meta, warn = load_meta(log)
        snap = latest_snapshot()
        date = snap['date']
        groups = {}
        for mk, key in (('T', 'twse'), ('O', 'tpex')):
            for r in snap.get(key, []):
                code, name, c, chg, amt = r[0], r[1], r[5], r[6], r[8]
                m = meta.get(code)
                if not m or c is None or chg is None or not m[1]:
                    continue
                ind = INDUSTRY.get(m[0])
                if not ind:
                    continue
                prev = c - chg
                pct = round(chg / prev * 100, 2) if prev else 0
                cap = m[1] * c / 1e8          # 市值（億）
                g = groups.setdefault(ind, {'name': ind, 'code': m[0], 'stocks': []})
                g['stocks'].append([code, name, mk, c, pct, round(cap, 1), round((amt or 0) / 1e8, 2)])
        try:
            off = official_pct(date)
        except Exception as e:
            log(f'官方類股指數抓取失敗（不影響熱力圖）：{e}')
            off = {}
        out = []
        for g in groups.values():
            S = g['stocks']
            S.sort(key=lambda s: -s[5])
            capT = sum(s[5] for s in S) or 1
            wavg = lambda L: round(sum(s[4] * s[5] for s in L) / (sum(s[5] for s in L) or 1), 2) if L else None
            g.update(pct=wavg(S), pctT=wavg([s for s in S if s[2] == 'T']), pctO=wavg([s for s in S if s[2] == 'O']),
                     cap=round(capT), amt=round(sum(s[6] for s in S), 1), n=len(S),
                     up=sum(1 for s in S if s[4] > 0), down=sum(1 for s in S if s[4] < 0), official=off.get(g['name']))
            out.append(g)
        out.sort(key=lambda g: -g['pct'])
        # 對照：上市部分的計算值 vs 官方類股指數
        diffs = [(g['name'], g['pctT'], g['official']) for g in out if g['official'] is not None and g['pctT'] is not None]
        big = [d for d in diffs if abs(d[1] - d[2]) > 0.5]
        log(f'對照官方類股指數 {len(diffs)} 類，差距 > 0.5% 的：{big if big else "無"}')
        write_json('heatmap/summary.json', {'date': date, 'note': '產業漲跌＝成分股以市值加權；官方＝證交所上市類股指數', 'groups': out})
        log(f'產生完成：{date}｜{len(out)} 個產業、{sum(g["n"] for g in out)} 檔')
        set_status('heatmap', True, f'{len(out)} 個產業' + (f'（產業別用舊資料：{warn}）' if warn else ''), data_date=date, files=['heatmap/summary.json'])
    except Exception as e:
        log(f'失敗：{e}')
        set_status('heatmap', False, str(e))
        sys.exit(1)


if __name__ == '__main__':
    main()
