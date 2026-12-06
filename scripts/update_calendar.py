"""行事曆：除權息（上市＋上櫃）、法說會（上市＋上櫃）、休市日、台指期結算日、自訂事件。

用法：python scripts/update_calendar.py

資料來源（已實測可用，2026-12 測試）：
  上市除權息預告  https://openapi.twse.com.tw/v1/exchangeReport/TWT48U_ALL
  上櫃除權息預告  https://www.tpex.org.tw/openapi/v1/tpex_exright_prepost
  休市日          https://www.twse.com.tw/rwd/zh/holidaySchedule/holidaySchedule?response=json（&date=YYYYMMDD 可查指定年度）
  法說會          https://mopsov.twse.com.tw/mops/web/ajax_t100sb02_1（POST，TYPEK=sii 上市／otc 上櫃，year=民國年，month=月）
                  ※ 公開資訊觀測站沒有 JSON 版本，只能解析網頁表格；新版觀測站（mops.twse.com.tw）的 API 實測會被導回首頁。
                    之後若舊版網址停用，這一項會失敗（其他項照常），狀態頁看得到。
  台指期結算日    依期交所規則計算：每月第三個星期三，遇休市順延到下一個交易日
  財經數據（美國非農、CPI 等）：沒有找到免費、穩定的官方 JSON 來源（含預估值），所以沒有自動抓。
                  可以自己寫在 data/calendar/manual.json（格式見 README），網頁會一起顯示。

產出：data/calendar/events.json
"""
import calendar, datetime as dt, os, re, sys, urllib.parse, urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from common import UA, DATA, read_json, write_json, set_status, datetime_tw, num, fetch_json  # noqa: E402

PAST_DAYS = 14        # 保留過去幾天的事件


def roc(s):
    s = (s or '').strip()
    m = re.match(r'^(\d{3})(\d{2})(\d{2})$', s) or re.match(r'^(\d{2,3})/(\d{1,2})/(\d{1,2})$', s)
    return f'{int(m.group(1)) + 1911:04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}' if m else None


def dividends(log):
    out = []
    for r in fetch_json('https://openapi.twse.com.tw/v1/exchangeReport/TWT48U_ALL', host_gap=1):
        d = roc(r.get('Date'))
        if d:
            out.append({'date': d, 'type': 'div', 'mk': 'T', 'code': r['Code'].strip(), 'name': r['Name'].strip(), 'kind': '除' + r['Exdividend'].strip(),
                        'cash': num(r.get('CashDividend')), 'stock': num(r.get('StockDividendRatio')),
                        'subPrice': num(r.get('SubscriptionPricePerShare')), 'subRatio': num(r.get('SubscriptionRatio'))})
    n1 = len(out)
    for r in fetch_json('https://www.tpex.org.tw/openapi/v1/tpex_exright_prepost', host_gap=1):
        d = roc(r.get('ExRrightsExDividendDate'))
        if d:
            out.append({'date': d, 'type': 'div', 'mk': 'O', 'code': r['SecuritiesCompanyCode'].strip(), 'name': r['CompanyName'].strip(), 'kind': r['ExRrightsExDividend'].strip(),
                        'cash': num(r.get('CashDividend')) or None, 'stock': num(r.get('StockDividendRatio')) or None,
                        'subPrice': num(r.get('SubscriptionPricePerShare')) or None, 'subRatio': num(r.get('SubscriptionRatioToNewSharesIssued')) or None})
    for e in out:          # 0 當成沒有
        for k in ('cash', 'stock', 'subPrice', 'subRatio'):
            if not e[k]:
                e[k] = None
    log(f'除權息：上市 {n1} 筆、上櫃 {len(out) - n1} 筆')
    return out


def calls(months, log):
    out = []
    cell = lambda c: re.sub(r'\s+', ' ', re.sub(r'<[^>]+>|&nbsp;', ' ', c)).strip()
    for typek, mk in (('sii', 'T'), ('otc', 'O')):
        for y, m in months:
            data = urllib.parse.urlencode({'encodeURIComponent': 1, 'step': 1, 'firstin': 1, 'off': 1, 'TYPEK': typek,
                                           'year': str(y - 1911), 'month': f'{m:02d}', 'co_id': ''}).encode()
            req = urllib.request.Request('https://mopsov.twse.com.tw/mops/web/ajax_t100sb02_1', headers=UA, data=data)
            with urllib.request.urlopen(req, timeout=60) as r:
                html = r.read().decode('utf-8', 'replace')
            n = 0
            for row in re.findall(r'<tr[^>]*>(.*?)</tr>', html, re.S):
                c = [cell(x) for x in re.findall(r'<td[^>]*>(.*?)</td>', row, re.S)]
                if len(c) < 6 or not re.match(r'^\w{4,6}$', c[0]):
                    continue
                d = roc(c[2].split('至')[0].strip())
                if not d:
                    continue
                out.append({'date': d, 'type': 'call', 'mk': mk, 'code': c[0], 'name': c[1], 'time': c[3], 'place': c[4][:60], 'info': c[5][:120]})
                n += 1
            log(f'法說會 {typek} {y}-{m:02d}：{n} 筆')
    return out


def holidays(years, log):
    out = []
    for y in years:
        j = fetch_json(f'https://www.twse.com.tw/rwd/zh/holidaySchedule/holidaySchedule?response=json&date={y}0101')
        for r in j.get('data', []):
            out.append({'date': r[0], 'type': 'holiday', 'name': r[1].strip(), 'info': re.sub(r'\s+', ' ', r[2]).strip()})
    log(f'休市日：{len(out)} 筆')
    return out


def settle_days(months, closed):
    """台指期結算日：第三個星期三；遇休市（例如春節）順延到下一個交易日"""
    out = []
    for y, m in months:
        wed = [d for d in range(1, 32) if d <= calendar.monthrange(y, m)[1] and dt.date(y, m, d).weekday() == 2][2]
        d = dt.date(y, m, wed)
        while d.isoformat() in closed or d.weekday() >= 5:
            d += dt.timedelta(days=1)
        out.append({'date': d.isoformat(), 'type': 'settle', 'name': f'台指期 {y}{m:02d} 月合約結算', 'info': '期交所規則：第三個星期三（遇休市順延）'})
    return out


def main():
    log = lambda m: print(m, flush=True)
    today = datetime_tw().date()
    months = [(today.year, today.month)]
    nx = today.replace(day=1) + dt.timedelta(days=32)
    months.append((nx.year, nx.month))
    errors, events = [], []
    try:
        events += dividends(log)
    except Exception as e:
        errors.append(f'除權息：{e}')
    try:
        events += calls(months, log)
    except Exception as e:
        errors.append(f'法說會：{e}')
    hol = []
    try:
        hol = holidays(sorted({today.year, nx.year}), log)
        events += hol
    except Exception as e:
        errors.append(f'休市日：{e}')
    # 只有「放假」的才算休市（「開始交易日」「最後交易日」那幾列不是）
    closed = {h['date'] for h in hol if not re.search(r'開始交易|最後交易', h['name'])}
    events += settle_days(months, closed)
    manual = read_json('calendar/manual.json', {'events': []}) or {'events': []}
    for e in manual.get('events', []):
        if e.get('date') and e.get('name'):
            events.append(dict(e, type='manual'))
    lo = (today - dt.timedelta(days=PAST_DAYS)).isoformat()
    # 同一天同一檔不重複
    seen, uniq = set(), []
    for e in sorted(events, key=lambda e: (e['date'], e['type'], e.get('code', ''), e.get('name', ''))):
        k = (e['date'], e['type'], e.get('code'), e.get('name'))
        if e['date'] >= lo and k not in seen:
            seen.add(k); uniq.append(e)
    write_json('calendar/events.json', {'date': today.isoformat(), 'errors': errors, 'events': uniq})
    cnt = {t: sum(1 for e in uniq if e['type'] == t) for t in ('div', 'call', 'holiday', 'settle', 'manual')}
    msg = f'除權息 {cnt["div"]}、法說會 {cnt["call"]}、休市 {cnt["holiday"]}、結算 {cnt["settle"]}、自訂 {cnt["manual"]}'
    log('產生完成：' + msg)
    if errors:
        log('部分失敗：' + '；'.join(errors))
    ok = len(errors) < 3
    set_status('calendar', ok, msg + ('｜部分失敗：' + '；'.join(errors) if errors else ''), data_date=today.isoformat(), files=['calendar/events.json'])
    if not ok:
        sys.exit(1)


if __name__ == '__main__':
    main()
