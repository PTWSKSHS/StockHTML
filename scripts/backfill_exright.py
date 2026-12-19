"""研究用：抓 2016 起上市＋上櫃「除權除息計算結果」，存成 research/exright.json
格式 {日期: {代號: 參考價/除權息前收盤價}}。舊行情檔在除權息日沒有漲跌值，靠這份還原股價。"""
import json, os, time, urllib.request
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'research', 'exright.json')
H = {'User-Agent': 'Mozilla/5.0'}

def get(url):
    for k in range(4):
        try:
            return json.load(urllib.request.urlopen(urllib.request.Request(url, headers=H), timeout=30))
        except Exception as e:
            print('重試', k, e); time.sleep(5 + k * 5)
    raise RuntimeError(url)

def f(x):
    try: return float(str(x).replace(',', ''))
    except: return None

def roc(s):  # 106年06月01日 / 106/06/03
    s = s.replace('年', '/').replace('月', '/').replace('日', '')
    y, m, d = s.split('/'); return f'{int(y)+1911}-{int(m):02d}-{int(d):02d}'

out = {}; n = 0
for y in range(2016, 2027):
    for a, b in (('0101', '0630'), ('0701', '1231')):
        j = get(f'https://www.twse.com.tw/rwd/zh/exRight/TWT49U?startDate={y}{a}&endDate={y}{b}&response=json')
        for r in j.get('data') or []:
            p, ref = f(r[3]), f(r[4])
            if p and ref: out.setdefault(roc(r[0]), {})[r[1]] = ref / p; n += 1
        time.sleep(2.5)
        j = get(f'https://www.tpex.org.tw/www/zh-tw/bulletin/exDailyQ?startDate={y}/{a[:2]}/{a[2:]}&endDate={y}/{b[:2]}/{b[2:]}&response=json')
        for t in j.get('tables') or []:
            for r in t.get('data') or []:
                p, ref = f(r[3]), f(r[4])
                if p and ref: out.setdefault(roc(r[0]), {})[r[1]] = ref / p; n += 1
        time.sleep(2.5)
        print(y, a, '累計', n, flush=True)
json.dump(out, open(OUT, 'w'))
print('完成', len(out), '天', n, '筆')
