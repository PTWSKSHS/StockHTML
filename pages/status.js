/* 狀態：每一項資料更新工作的最後執行時間、成功／失敗、資料日期（讀 data/status.json） */
(function () {
  const { h } = U;
  const JOBS = [
    ['daily', '每日行情', '收盤價、K 線、大盤指數'],
    ['chips', '三大法人／融資融券', '約 15:00 法人、21:00 融資融券公布'],
    ['screener', '選股資料集', '由行情與籌碼產生'],
    ['futures', '期貨', '期交所三大法人、台指期行情、P/C Ratio'],
    ['disposition', '注意／處置股', '證交所、櫃買中心公告'],
    ['calendar', '行事曆', '除權息、法說會、休市日'],
    ['market', '首頁行情卡', '國際指數等'],
    ['etf', '主動 ETF', '持股變化'],
    ['heatmap', '熱力圖', '產業分類＋漲跌'],
    ['groups', '強勢族群', '細分類族群連強天數、成分股月線'],
    ['holding', '持股（外資／集保／董監）', '外資每天、集保每週、董監每月'],
    ['fundamental', '營收／財報', '月營收每月 10 日前、季報約 5/15、8/14、11/14、3/31'],
    ['extra', '個股分頁資料', '把籌碼、持股、營收、財報整理成每檔一個檔'],
  ];

  registerPage({
    id: 'status',
    name: '狀態',
    icon: '🩺',
    data: ['status.json'],

    render(el, ctx) {
      const st = ctx.data['status.json'] || { jobs: {} };
      const jobs = st.jobs || {};
      const known = new Set(JOBS.map(j => j[0]));
      const list = JOBS.concat(Object.keys(jobs).filter(k => !known.has(k)).map(k => [k, k, '']));
      const latestData = Object.entries(jobs).filter(([k]) => k !== 'calendar').map(([, j]) => j.dataDate).filter(Boolean).sort().pop();
      const days = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);

      el.appendChild(h('h2.page-title', '🩺 資料更新狀態'));
      el.appendChild(h('div.page-sub', `最後一次寫入狀態：${st.updated || '—'}（台灣時間）｜網頁版本 ${window.APP_VERSION}`));

      const fail = list.filter(([k]) => jobs[k] && !jobs[k].ok).length;
      const okN = list.filter(([k]) => jobs[k] && jobs[k].ok).length;
      el.appendChild(h('div.grid-3.stat-row', [
        h('div.card.sum-card', [h('div.sum-head', h('span', '成功')), h('div.sum-val.down', String(okN)), h('div.sum-sub', '最後一次執行成功的項目')]),
        h('div.card.sum-card', [h('div.sum-head', h('span', '失敗')), h('div.sum-val' + (fail ? '.up' : ''), String(fail)), h('div.sum-sub', fail ? '請看下方訊息' : '沒有失敗')]),
        h('div.card.sum-card', [h('div.sum-head', h('span', '最新資料日期')), h('div.sum-val', (latestData || '—').replace(/-/g, '/')), h('div.sum-sub', '各項目最新的交易日')]),
      ]));

      const rows = list.map(([k, name, desc]) => {
        const j = jobs[k];
        if (!j) return h('tr.muted', [h('td.l', [h('b', name), h('div.muted.sm', desc)]), h('td.c', '—'), h('td.l', '尚未執行過（或還沒做這一項）'), h('td', '—'), h('td', '—')]);
        const stale = j.dataDate && latestData && k !== 'calendar' && days(j.dataDate, latestData) > 0;
        return h('tr', [
          h('td.l', [h('b', name), h('div.muted.sm', desc)]),
          h('td.c', j.ok ? h('span.tag.ok', '✔ 成功') : h('span.tag.hot', '✖ 失敗')),
          h('td.l.wrap', [j.message || '', !j.ok && j.lastSuccess ? h('div.muted', `上次成功：${j.lastSuccess}`) : null,
            j.files ? h('div.muted.sm', '檔案：' + j.files.map(f => 'data/' + f).join('、')) : null]),
          h('td', [h('div', j.lastRun || '—')]),
          h('td' + (stale ? '.warn' : ''), [(j.dataDate || '—').replace(/-/g, '/'), stale ? h('div.sm', '比其他項舊') : null]),
        ]);
      });
      el.appendChild(h('div.card.section', [
        h('div.section-head', h('b', '各項資料')),
        h('div.table-wrap', h('table.tbl.status-tbl', [
          h('thead', h('tr', [h('th.l', '項目'), h('th.c', '結果'), h('th.l', '訊息'), h('th', '最後執行'), h('th', '資料日期')])),
          h('tbody', rows),
        ])),
      ]));
      el.appendChild(h('div.card.section', [
        h('div.section-head', h('b', '怎麼更新')),
        h('ul.help', [
          h('li', '全部更新：在專案資料夾執行 python scripts/update_all.py（建議晚上 9:30 以後，融資融券才公布）'),
          h('li', '某一項失敗不會影響其他項；下次執行會自動補抓缺的日期。'),
          h('li', '「資料日期」是資料所屬的交易日；假日執行時日期不變是正常的。'),
          h('li', '之後放到網路上時，會由排程每天自動執行，這一頁可以確認有沒有成功。'),
        ]),
      ]));
    },
  });
})();
