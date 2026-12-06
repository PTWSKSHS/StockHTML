"""資料來源實測工具：逐一打各個網址，回報 能不能用 / 格式 / 筆數。
用法：python scripts/probe_sources.py 20261204
結果同時寫到 data/probe_report.json，方便之後對照。
只用 Python 內建模組，不需要另外安裝套件。"""
import json, sys, time, ssl, urllib.request, urllib.error, os, io, csv

DATE = sys.argv[1] if len(sys.argv) > 1 else time.strftime('%Y%m%d')
Y, M, D = DATE[:4], DATE[4:6], DATE[6:]
ROC = f'{int(Y) - 1911}/{M}/{D}'
SLASH = f'{Y}/{M}/{D}'
UA = {'User-Agent': 'Mozilla/5.0 (personal dashboard probe)', 'Accept': '*/*'}

SOURCES = [
    # (分組, 名稱, 網址, 格式)
    ('TWSE', '每日全部個股收盤 MI_INDEX', f'https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date={DATE}&type=ALLBUT0999&response=json', 'json'),
    ('TWSE', '個股單月日K STOCK_DAY', f'https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?date={Y}{M}01&stockNo=2330&response=json', 'json'),
    ('TWSE', '大盤成交/指數 FMTQIK', f'https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK?date={Y}{M}01&response=json', 'json'),
    ('TWSE', '加權指數歷史 MI_5MINS_HIST', f'https://www.twse.com.tw/rwd/zh/TAIEX/MI_5MINS_HIST?date={Y}{M}01&response=json', 'json'),
    ('TWSE', '三大法人金額 BFI82U', f'https://www.twse.com.tw/rwd/zh/fund/BFI82U?type=day&dayDate={DATE}&response=json', 'json'),
    ('TWSE', '三大法人個股 T86', f'https://www.twse.com.tw/rwd/zh/fund/T86?date={DATE}&selectType=ALL&response=json', 'json'),
    ('TWSE', '融資融券 MI_MARGN', f'https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date={DATE}&selectType=ALL&response=json', 'json'),
    ('TWSE', '處置股 punish', 'https://www.twse.com.tw/rwd/zh/announcement/punish?response=json', 'json'),
    ('TWSE', '注意股 notice', 'https://www.twse.com.tw/rwd/zh/announcement/notice?response=json', 'json'),
    ('TWSE', '除權息預告 TWT48U', 'https://www.twse.com.tw/rwd/zh/exRight/TWT48U?response=json', 'json'),
    ('TWSE-OpenAPI', '上市公司基本資料(產業別) t187ap03_L', 'https://openapi.twse.com.tw/v1/opendata/t187ap03_L', 'json'),
    ('TWSE-OpenAPI', '上市個股日成交 STOCK_DAY_ALL', 'https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL', 'json'),
    ('TWSE-MIS', '即時報價 getStockInfo', 'https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=tse_2330.tw|otc_8069.tw|tse_t00.tw', 'json'),
    # 註：/www/zh-tw/afterTrading/dailyQ 實測是 404，正確的是下面這個 otc
    ('TPEx', '上櫃每日收盤 afterTrading/otc', f'https://www.tpex.org.tw/www/zh-tw/afterTrading/otc?date={SLASH}&type=EW&response=json', 'json'),
    ('TPEx', '上櫃個股單月日K tradingStock', f'https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock?code=8069&date={Y}/{M}/01&response=json', 'json'),
    ('TPEx', '上櫃三大法人個股 insti/dailyTrade', f'https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?type=Daily&sect=EW&date={SLASH}&response=json', 'json'),
    ('TPEx', '上櫃三大法人金額 insti/summary', f'https://www.tpex.org.tw/www/zh-tw/insti/summary?type=Daily&date={SLASH}&response=json', 'json'),
    ('TPEx', '上櫃融資融券 margin/balance', f'https://www.tpex.org.tw/www/zh-tw/margin/balance?date={SLASH}&response=json', 'json'),
    ('TPEx', '櫃買指數 indexInfo', f'https://www.tpex.org.tw/www/zh-tw/indexInfo/inx?date={SLASH}&response=json', 'json'),
    ('TPEx-OpenAPI', '上櫃收盤 mainboard_daily_close_quotes', 'https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes', 'json'),
    ('TPEx-OpenAPI', '上櫃公司基本資料 mopsfin_t187ap03_O', 'https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O', 'json'),
    ('TAIFEX-OpenAPI', '期貨三大法人(依商品)', 'https://openapi.taifex.com.tw/v1/MarketDataOfMajorInstitutionalTradersDetailsOfFuturesContractsBytheDate', 'json'),
    ('TAIFEX-OpenAPI', '期貨每日行情', 'https://openapi.taifex.com.tw/v1/DailyMarketReportFut', 'json'),
    ('TAIFEX', '期貨三大法人 CSV 下載', f'https://www.taifex.com.tw/cht/3/futContractsDateDown?queryStartDate={SLASH}&queryEndDate={SLASH}&commodityId=TXF', 'csv'),
]


def fetch(url):
    req = urllib.request.Request(url, headers=UA)
    ctx = ssl.create_default_context()
    t0 = time.time()
    with urllib.request.urlopen(req, timeout=25, context=ctx) as r:
        body = r.read()
        return r.status, r.headers.get('Content-Type', ''), body, time.time() - t0


def describe(fmt, body):
    if fmt == 'csv':
        for enc in ('utf-8-sig', 'big5', 'cp950'):
            try:
                txt = body.decode(enc); break
            except UnicodeDecodeError:
                continue
        rows = list(csv.reader(io.StringIO(txt)))
        return {'rows': len(rows), 'header': rows[0][:8] if rows else None, 'first': rows[1][:8] if len(rows) > 1 else None}
    j = json.loads(body.decode('utf-8-sig'))
    if isinstance(j, list):
        return {'type': 'list', 'rows': len(j), 'keys': list(j[0].keys())[:12] if j and isinstance(j[0], dict) else None,
                'first': j[0] if j else None}
    info = {'type': 'object', 'keys': list(j.keys())[:15], 'stat': j.get('stat') or j.get('rtmessage')}
    # TWSE 新格式：tables[]；舊格式：fields/data
    if 'tables' in j:
        info['tables'] = [{'title': t.get('title'), 'fields': (t.get('fields') or [])[:10], 'rows': len(t.get('data') or [])} for t in j['tables']]
    if 'fields' in j:
        info['fields'] = j['fields'][:12]
    if 'data' in j and isinstance(j['data'], list):
        info['rows'] = len(j['data']); info['first'] = j['data'][0] if j['data'] else None
    if 'msgArray' in j:
        info['rows'] = len(j['msgArray']); info['first'] = {k: j['msgArray'][0].get(k) for k in ('c', 'n', 'z', 'y', 'tlong')} if j['msgArray'] else None
    return info


def main():
    report = []
    for grp, name, url, fmt in SOURCES:
        rec = {'group': grp, 'name': name, 'url': url}
        try:
            st, ct, body, dt = fetch(url)
            rec.update(ok=True, status=st, contentType=ct, bytes=len(body), sec=round(dt, 2))
            try:
                rec['shape'] = describe(fmt, body)
            except Exception as e:
                rec['ok'] = False; rec['error'] = f'解析失敗: {e}'; rec['head'] = body[:200].decode('utf-8', 'replace')
        except urllib.error.HTTPError as e:
            rec.update(ok=False, status=e.code, error=f'HTTP {e.code}')
        except Exception as e:
            rec.update(ok=False, error=f'{type(e).__name__}: {e}')
        mark = 'OK ' if rec['ok'] else 'NG '
        print(mark, grp.ljust(14), name, '|', rec.get('error') or f"{rec['bytes']} bytes {rec['sec']}s")
        report.append(rec)
        time.sleep(1.5)   # 證交所有頻率限制，慢慢打
    os.makedirs('data', exist_ok=True)
    with open('data/probe_report.json', 'w', encoding='utf-8') as f:
        json.dump({'date': DATE, 'at': time.strftime('%Y-%m-%d %H:%M:%S'), 'results': report}, f, ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
