/* 期貨頁：三大法人台指期（未平倉／當日）、P/C Ratio、散戶小台多空比、台指期近月日盤／夜盤、全日盤三大法人表 */
(function () {
  const { h, num, signed, updown } = U;

  const SERIES = [
    { key: 'foreignOI', label: '外資未平倉' }, { key: 'foreignDay', label: '外資當日' },
    { key: 'trustOI', label: '投信未平倉' }, { key: 'dealerOI', label: '自營未平倉' },
  ];

  registerPage({
    id: 'futures',
    name: '期貨',
    icon: '📈',
    data: ['futures/summary.json'],

    render(el, ctx) {
      const f = ctx.data['futures/summary.json'];
      const ui = Store.get().ui;
      const H = f.history, r = H[H.length - 1];
      const D = d => d.replace(/-/g, '/');
      const lots = v => (v == null ? '—' : signed(v) + ' 口');

      const openHist = key => HistoryModal.open({
        title: '台指期三大法人（口數）', rows: H, series: SERIES, active: key, unit: '口', decimals: 0,
        indexKey: 'index', indexLabel: '加權', words: { pos: '多', neg: '空', days: '淨多 / 淨空 天數' }, ranges: [20, 40, 60, 120],
        extraStats(rows, k) {
          const v = rows.map(x => x[k]).filter(x => x != null);
          return v.length ? [{ label: '區間高 / 低', value: `${signed(Math.max(...v))} / ${signed(Math.min(...v))}` }] : [];
        },
      });
      const openRetail = () => HistoryModal.open({
        title: '散戶小台多空比', rows: H, series: [{ key: 'retailRatio', label: '多空比(%)' }, { key: 'retailNet', label: '散戶淨部位(口)' }],
        active: 'retailRatio', unit: '', decimals: 2, indexKey: 'index', indexLabel: '加權', words: { pos: '多', neg: '空', days: '偏多 / 偏空 天數' }, ranges: [20, 40, 60, 120],
      });

      const card = (title, val, cls, sub, onHist) => h('div.card.sum-card', [
        h('div.sum-head', [h('span', title), onHist ? h('button.btn.btn-xs', { onclick: onHist }, '📊 歷史') : null]),
        h('div.sum-val' + (cls ? '.' + cls : ''), val), h('div.sum-sub', sub),
      ]);

      el.appendChild(h('h2.page-title', '📈 台指期貨（TAIFEX）'));
      el.appendChild(h('div.page-sub', `資料日期 ${D(f.date)}｜期交所約 15:00 公布三大法人；夜盤（15:00～隔天 05:00）期交所歸在下一個交易日`));

      // ---- 左：三大法人＋選擇權 ----
      const left = h('div.card.section', [
        h('div.section-head', [h('b', '三大法人台指期 & 選擇權'), h('span.badge.date', D(r.date))]),
        h('div.grid-2', [
          card('外資未平倉', lots(r.foreignOI), updown(r.foreignOI), `多 ${num(r.foreignOILong)}　空 ${num(r.foreignOIShort)} 口`, () => openHist('foreignOI')),
          card('外資當日', lots(r.foreignDay), updown(r.foreignDay), `多 ${num(r.foreignDayLong)}　空 ${num(r.foreignDayShort)} 口`, () => openHist('foreignDay')),
          card('投信未平倉', lots(r.trustOI), updown(r.trustOI), ['當日交易 ', h('b.' + updown(r.trustDay), lots(r.trustDay))], () => openHist('trustOI')),
          card('自營未平倉', lots(r.dealerOI), updown(r.dealerOI), ['當日交易 ', h('b.' + updown(r.dealerDay), lots(r.dealerDay))], () => openHist('dealerOI')),
          card('選擇權 P/C Ratio', r.pcOI != null ? r.pcOI.toFixed(2) + '%' : '—', r.pcOI != null ? (r.pcOI >= 100 ? 'up' : 'down') : '',
            r.pcOI != null ? `未平倉 ${r.pcOI >= 100 ? '≥100% 偏多' : '<100% 偏空'}　量比 ${r.pcVol}%` : '尚無資料（每天累積）'),
          card('散戶小台多空比', r.retailRatio != null ? (r.retailRatio > 0 ? '+' : '') + r.retailRatio.toFixed(2) + '%' : '—', updown(r.retailRatio),
            `淨部位 ${lots(r.retailNet)}　總未平倉 ${num(r.mtxOI)} 口`, openRetail),
        ]),
        h('p.note', '※ 外資＝外資及陸資。散戶多空比＝−(三大法人小台未平倉淨額) ÷ 小台全市場未平倉（散戶常被視為反指標）。'),
      ]);

      // ---- 右：台指期近月＋全日盤三大法人表 ----
      const sess = (icon, title, q) => q ? h('div.card.fut-sess', [
        h('div.sum-head', [h('span', `${icon} ${title}`), h('span.muted', D(q.date))]),
        h('div.fut-px', [h('b.' + updown(q.chg), num(q.c)), h('span.' + updown(q.chg), `${signed(q.chg)} (${q.pct})`)]),
        h('div.sum-sub', `開 ${num(q.o)}｜高 ${num(q.h)}｜低 ${num(q.l)}`),
        h('div.sum-sub', `量 ${num(q.vol)}${q.oi != null ? `｜未平倉 ${num(q.oi)}` : ''}`),
      ]) : h('div.card.fut-sess', h('div.empty', '沒有資料'));
      let mode = ui.futMode || 'day';
      const tblBox = h('div');
      const seg = h('div.seg');
      const paintTable = () => {
        seg.innerHTML = '';
        [['day', '當日成交'], ['oi', '未平倉']].forEach(([k, l]) => seg.appendChild(h('button' + (mode === k ? '.on' : ''), { onclick: () => { mode = k; ui.futMode = k; Store.save(); paintTable(); } }, l)));
        const t = f.table[mode];
        const rows = [['外資', 'foreign'], ['投信', 'trust'], ['自營', 'dealer'], ['合計', 'total']];
        const cell = (v, dec) => h('td.' + updown(v), signed(v, dec || 0));
        tblBox.innerHTML = '';
        tblBox.appendChild(h('div.table-wrap', h('table.tbl', [
          h('thead', h('tr', [h('th.l', '身份別'), h('th', '大台'), h('th', '小台'), h('th', '微台'), h('th', '折合大台')])),
          h('tbody', rows.map(([l, k]) => h('tr' + (k === 'total' ? '.total-row' : ''), [h('td.l', l), cell(t[k].TX), cell(t[k].MTX), cell(t[k].TMF), cell(t[k].combo, 1)]))),
        ])));
      };
      paintTable();
      const tx = f.tx.day || f.tx.night;
      const right = h('div.card.section', [
        h('div.section-head', [h('b', `台指期近月${tx ? `（TX ${tx.month}）` : ''}`)]),
        h('div.grid-2', [sess('☀️', '日盤', f.tx.day), sess('🌙', '夜盤', f.tx.night)]),
        h('div.section-head.mt', [h('b', '📊 全日盤三大法人'), h('span.badge', `${D(f.date)} 多空淨口數`), seg]),
        tblBox,
        h('p.note', '※ 折合大台＝大台＋小台÷4＋微台÷20（單位：口）'),
      ]);

      el.appendChild(h('div.two-col', [left, right]));
    },
  });
})();
