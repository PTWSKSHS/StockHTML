"""每天執行這一支就好：依序跑全部資料更新。某一項失敗不會影響其他項，結果都記在 data/status.json。

用法：python scripts/update_all.py
建議時間：晚上 9:30 以後（融資融券約晚上 9 點才公布；太早跑，籌碼那一項會等下次再補）。
之後放到 GitHub Actions 排程時，也是跑這一支。
"""
import os, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
# 依序執行（後面的會用到前面產生的資料）
JOBS = [
    ('每日行情', ['update_daily.py']),
    ('三大法人／融資融券', ['update_chips.py']),
    ('選股資料集', ['build_screener.py']),
]
# 之後階段新增的工作檔，存在就一起跑
OPTIONAL = [
    ('期貨', ['update_futures.py']),
    ('處置／注意股', ['update_disposition.py']),
    ('行事曆', ['update_calendar.py']),
    ('首頁行情卡', ['update_market.py']),
    ('主動 ETF', ['update_etf.py']),
    ('熱力圖', ['build_heatmap.py']),
    ('回測資料包', ['build_backtest_pack.py']),
    ('持股（外資／集保／董監）', ['update_holding.py']),
    ('營收／財報', ['update_fundamental.py']),
    ('個股分頁資料', ['build_stock_extra.py']),
    ('GENIE 模擬交易', ['paper_trade.py']),
    ('GENIE 模擬交易（策略4）', ['paper_s4.py']),
    ('GENIE 模擬交易（策略4新版）', ['paper_d.py']),
    ('強勢族群', ['build_groups.py']),   # 放在模擬交易後面，共用它抓好的除權息參考價
]


def main():
    env = dict(os.environ, PYTHONIOENCODING='utf-8')
    failed = []
    for name, args in JOBS + [j for j in OPTIONAL if os.path.exists(os.path.join(HERE, j[1][0]))]:
        t0 = time.time()
        print(f'=== {name} ===', flush=True)
        r = subprocess.run([sys.executable, os.path.join(HERE, args[0])] + args[1:], env=env)
        print(f'--- {name}：{"完成" if r.returncode == 0 else "失敗"}（{time.time() - t0:.0f} 秒）', flush=True)
        if r.returncode != 0:
            failed.append(name)
    if failed:
        print('有失敗的項目：' + '、'.join(failed) + '（詳細看 data/status.json，或網站的「狀態」頁）')
        sys.exit(1)
    print('全部完成')


if __name__ == '__main__':
    main()
