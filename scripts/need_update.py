"""排程用：判斷這個時段還要不要更新。已經更新完整就跳過，省 GitHub 的時間和流量。

跳過的條件（全部成立）：data/status.json 每一項都成功、籌碼日期＝行情日期、而且上次更新是在最近一次「15:00」或「21:30」之後
（15:00 後有當天行情；融資融券約 21:00 才公布，所以 21:30 後要再跑一次補齊）。
輸出 run=true／false 給 GitHub Actions；只用 GITHUB_OUTPUT，不改任何檔案。
"""
import datetime as dt, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import read_json, datetime_tw  # noqa: E402


def need(jobs, now):
    if not jobs: return True, '沒有上次的紀錄'
    bad = [k for k, v in jobs.items() if not v.get('ok')]
    if bad: return True, '上次有失敗的項目：' + '、'.join(bad)
    d, c = jobs.get('daily', {}), jobs.get('chips', {})
    if d.get('dataDate') != c.get('dataDate'): return True, f'籌碼（{c.get("dataDate")}）還沒跟上行情（{d.get("dataDate")}）'
    # 最近一個已經過了的時間點：15:00（行情、法人公布）或 21:30（融資融券公布）
    at = lambda day, h, m: (now - dt.timedelta(days=day)).replace(hour=h, minute=m, second=0, microsecond=0)
    cut = max(t for t in (at(0, 21, 30), at(0, 15, 0), at(1, 21, 30)) if t <= now)
    last = min(v.get('lastRun', '') for v in (d, c))
    if last < f'{cut:%Y-%m-%d %H:%M:%S}': return True, f'上次更新 {last}，在 {cut:%m/%d %H:%M} 之前'
    return False, f'上次更新 {last} 已完整'


if __name__ == '__main__':
    run, why = need((read_json('status.json', {}) or {}).get('jobs'), datetime_tw().replace(tzinfo=None))
    print('要更新：' if run else '跳過：', why)
    if os.environ.get('GITHUB_OUTPUT'):
        with open(os.environ['GITHUB_OUTPUT'], 'a') as f: f.write(f'run={"true" if run else "false"}\n')
