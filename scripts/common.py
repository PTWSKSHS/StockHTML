"""共用小工具：抓網址（含重試、限速）、數字解析、寫 JSON、狀態紀錄。
只用 Python 內建模組。"""
import json, os, time, urllib.request, urllib.error, urllib.parse, http.client, datetime as dt

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
DATA = os.path.join(ROOT, 'data')
UA = {'User-Agent': 'Mozilla/5.0 (personal tw-stock dashboard)', 'Accept': 'application/json,text/plain,*/*'}

_last_call = {}


def fetch_json(url, host_gap=2.2, retries=3, post=None):
    """抓 JSON。同一個網站兩次呼叫之間至少間隔 host_gap 秒（證交所有頻率限制）。post＝dict 時用 POST 表單送出。"""
    host = url.split('/')[2]
    body_data = urllib.parse.urlencode(post).encode() if post else None
    for attempt in range(1, retries + 1):
        wait = _last_call.get(host, 0) + host_gap - time.time()
        if wait > 0:
            time.sleep(wait)
        try:
            req = urllib.request.Request(url, headers=UA, data=body_data)
            with urllib.request.urlopen(req, timeout=30) as r:
                body = r.read()
            _last_call[host] = time.time()
            return json.loads(body.decode('utf-8-sig'))
        except (urllib.error.URLError, http.client.HTTPException, OSError, json.JSONDecodeError) as e:   # 含連線中斷、讀到一半斷掉
            _last_call[host] = time.time()
            if attempt == retries:
                raise RuntimeError(f'{url} 失敗：{e}') from e
            time.sleep(5 * attempt)


def fetch_bytes(url, host_gap=2.2, retries=3, post=None):
    """抓原始內容（HTML、CSV 用）。限速規則和 fetch_json 一樣。"""
    host = url.split('/')[2]
    body_data = urllib.parse.urlencode(post).encode() if post else None
    for attempt in range(1, retries + 1):
        wait = _last_call.get(host, 0) + host_gap - time.time()
        if wait > 0:
            time.sleep(wait)
        try:
            req = urllib.request.Request(url, headers=UA, data=body_data)
            with urllib.request.urlopen(req, timeout=60) as r:
                body = r.read()
            _last_call[host] = time.time()
            return body
        except (urllib.error.URLError, http.client.HTTPException, OSError) as e:
            _last_call[host] = time.time()
            if attempt == retries:
                raise RuntimeError(f'{url} 失敗：{e}') from e
            time.sleep(5 * attempt)


def num(s):
    """'1,234.50' → 1234.5；'--'、''、'X' → None"""
    if s is None:
        return None
    if isinstance(s, (int, float)):
        return s
    s = str(s).replace(',', '').strip()
    if s in ('', '--', '---', '----', 'X', '除權', '除息', '除權息'):
        return None
    try:
        v = float(s)
    except ValueError:
        return None
    return int(v) if v.is_integer() else v


def write_json(path, obj, pretty=False):
    full = os.path.join(DATA, path)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    tmp = full + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        if pretty:
            json.dump(obj, f, ensure_ascii=False, indent=1)
        else:
            json.dump(obj, f, ensure_ascii=False, separators=(',', ':'))
    os.replace(tmp, full)   # 先寫暫存檔再換名，避免寫一半壞掉


def read_json(path, default=None):
    full = os.path.join(DATA, path)
    if not os.path.exists(full):
        return default
    with open(full, encoding='utf-8') as f:
        return json.load(f)


def latest_snapshot():
    """最新一天的每日行情快照。漲跌是空的（證交所標 X＝不比價）就用前一天收盤價補算。"""
    snaps = sorted(f for f in os.listdir(os.path.join(DATA, 'snapshot/daily')) if f.endswith('.json'))
    if not snaps:
        return None
    snap = read_json('snapshot/daily/' + snaps[-1])
    if len(snaps) > 1:
        prev = read_json('snapshot/daily/' + snaps[-2])
        for mk in ('twse', 'tpex'):
            pc = {r[0]: r[5] for r in prev.get(mk, []) if r[5] is not None}
            for r in snap.get(mk, []):
                if r[6] is None and r[5] is not None and r[0] in pc:
                    r[6] = round(r[5] - pc[r[0]], 4)
    return snap


def now_tw():
    return datetime_tw().strftime('%Y-%m-%d %H:%M:%S')


def datetime_tw():
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=8)))


def set_status(job, ok, message, data_date=None, files=None):
    """寫入 data/status.json（狀態頁會讀這個檔）"""
    st = read_json('status.json', {'jobs': {}})
    rec = st['jobs'].get(job, {})
    rec.update(lastRun=now_tw(), ok=ok, message=message)
    if ok:
        rec['lastSuccess'] = rec['lastRun']
        if data_date:
            rec['dataDate'] = data_date
    if files:
        rec['files'] = files
    st['jobs'][job] = rec
    st['updated'] = now_tw()
    write_json('status.json', st, pretty=True)
