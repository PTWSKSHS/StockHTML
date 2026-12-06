/* 法人頁：三大法人買賣超（大盤）＋歷史視窗＋個股買賣超排行，可查詢日期 */
(function () {
  const { h, num, signed, updown } = U;
  let table = null;

  const ITEMS = [
    { key: 'foreign', label: '外資及陸資', short: '外資' },
    { key: 'trust', label: '投信', short: '投信' },
    { key: 'dealerSelf', label: '自營商（自行買賣）', short: '自營(自行)' },
    { key: 'dealerHedge', label: '自營商（避險）', short: '自營(避險)' },
  ];

  registerPage({
    id: 'institutional',
    name: '法人',
    icon: '🏛',
    data: ['chips/summary.json', 'chips/dates.json', 'stocks.json'],

    render(el, ctx) {
      const sum = ctx.data['chips/summary.json'];
      const dates = ctx.data['chips/dates.json'].dates;
      const stockSet = new Set(ctx.data['stocks.json'].stocks.map(s => s.code));
      const ui = Store.get().ui;
      let mk = ui.instMarket || 'TWSE';
      let date = dates.includes(ctx.params.date) ? ctx.params.date : dates[dates.length - 1];

      el.appendChild(h('h2.page-title', '🏛 三大法人買賣超'));
      el.appendChild(DatePick.create({ dates, value: date, onChange: d => { date = d; renderBody(); } }));
      const seg = h('div.seg.big');
      el.appendChild(seg);
      const body = h('div');
      el.appendChild(body);
      el.appendChild(h('p.note', '※ 資料來源：證交所、櫃買中心每日公布。金額單位：億元；外資含外資自營商。個股排行單位：張（股數÷1000）。占成交＝法人（買＋賣）÷2 ÷ 當日成交金額（不含權證）。'));

      const renderSeg = () => {
        seg.innerHTML = '';
        [['TWSE', '上市 (TWSE)'], ['TPEx', '上櫃 (TPEx)']].forEach(([k, l]) => seg.appendChild(h('button' + (mk === k ? '.on' : ''), { onclick: () => { mk = k; ui.instMarket = k; Store.save(); renderSeg(); renderBody(); } }, l)));
      };

      const openHistory = key => {
        const m = sum.inst[mk];
        HistoryModal.open({
          title: `${m.label}三大法人買賣超`,
          rows: m.history,
          series: [...ITEMS.map(i => ({ key: i.key, label: i.short })), { key: 'total', label: '合計' }],
          active: key, unit: '億', decimals: 2,
          indexKey: 'index', indexLabel: m.indexName,
          words: { pos: '買', neg: '賣' },
          ranges: [20, 40, 60, 120],
        });
      };

      async function renderBody() {
        if (table) { table.destroy(); table = null; }
        body.innerHTML = '';
        const m = sum.inst[mk];
        const row = m.history.find(r => r.date === date);
        if (!row) { body.appendChild(h('div.empty', `${date.replace(/-/g, '/')} 沒有大盤法人資料`)); return; }

        // 摘要卡
        const cards = h('div.grid-2', ITEMS.map(it => {
          const v = row[it.key], [b, s] = row.bs[it.key];
          return h('div.card.sum-card', [
            h('div.sum-head', [h('span', it.label), h('button.btn.btn-xs', { onclick: () => openHistory(it.key) }, '📊 歷史')]),
            h('div.sum-val.' + updown(v), signed(v, 2) + ' 億'),
            h('div.sum-sub', [`買 ${num(b, 1)} 億`, h('br'), `賣 ${num(s, 1)} 億`]),
          ]);
        }));
        const [tb, ts] = row.bs.total;
        const totalCard = h('div.card.sum-card.total', [
          h('div.sum-head', [h('span', `三大法人合計${row.ratio != null ? `（占成交 ${row.ratio}%）` : ''}`), h('button.btn.btn-xs', { onclick: () => openHistory('total') }, '📊 歷史')]),
          h('div.sum-val.' + updown(row.total), signed(row.total, 2) + ' 億'),
          h('div.sum-sub', [`買 ${num(tb, 1)} 億`, h('span.sep', '｜'), `賣 ${num(ts, 1)} 億`, h('span.sep', '｜'), `總成交 ${num(row.turnover, 0)} 億`]),
        ]);

        // 橫條比較
        const maxAbs = Math.max(...ITEMS.map(i => Math.abs(row[i.key])), 0.01);
        const bars = h('div.hbars', ITEMS.map(it => {
          const v = row[it.key];
          return h('div.hbar', [h('span.hl', it.short), h('div.track', h('div.fill.' + updown(v), { style: { width: (Math.abs(v) / maxAbs * 100).toFixed(1) + '%' } })), h('span.hv.' + updown(v), signed(v, 2) + ' 億')]);
        }));

        body.appendChild(h('div.card.section', [
          h('div.section-head', [h('b', '三大法人買賣超'), h('span.badge' + (mk === 'TPEx' ? '.otc' : ''), m.label), h('span.badge.date', date.replace(/-/g, '/'))]),
          cards, totalCard, bars,
        ]));

        // 個股排行
        const rkBox = h('div.section');
        body.appendChild(rkBox);
        let day;
        const myTurn = ++renderBody.seq;
        try { day = await Data.get(`chips/day/${date}.json`); }
        catch (e) { if (myTurn === renderBody.seq) rkBox.appendChild(h('div.empty', '這一天沒有個股明細（只保留最近 ' + dates.length + ' 個交易日）')); return; }
        if (myTurn !== renderBody.seq) return;      // 使用者已經切到別的日期／市場
        const rows = day.inst[mk].map(([code, name, foreign, trust, dealer]) => ({ code, name, isEtf: code.startsWith('00'), foreign, trust, dealer, total: foreign + trust + dealer }));
        const labels = { foreign: '外資', trust: '投信', dealer: '自營商', total: '三大法人' };
        table = RankTable.create(rkBox, {
          rows, date,
          columns: [
            { key: 'foreign', label: '外資(張)', short: '外資', type: 'signed' },
            { key: 'trust', label: '投信(張)', short: '投信', type: 'signed' },
            { key: 'dealer', label: '自營(張)', short: '自營', type: 'signed' },
            { key: 'total', label: '合計(張)', short: '合計', type: 'signed', mobileHide: true },
          ],
          sort: { key: 'foreign', dir: 'desc' },
          dirLabels: { desc: '買超', asc: '賣超' },
          title: ({ key, dir }) => `${labels[key]}${dir === 'desc' ? '買超' : '賣超'}`,
          topN: 30,
          onPick: r => {
            if (stockSet.has(r.code)) ctx.navigate('stock', { code: r.code });
            else alert(`${r.code} ${r.name}：沒有這檔的 K 線資料`);
          },
        });
      }
      renderBody.seq = 0;
      renderSeg(); renderBody();
    },

    destroy() { if (table) { table.destroy(); table = null; } },
  });
})();
