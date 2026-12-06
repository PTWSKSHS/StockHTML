/* 融資頁：信用交易（融資融券）大盤統計＋歷史視窗＋個股融資增減排行，可查詢日期 */
(function () {
  const { h, num, signed, updown } = U;
  let table = null;

  const SERIES = [
    { key: 'finAmtChg', label: '融資金額增減', unit: '億', decimals: 2, bal: 'finAmt', balLabel: '最新融資餘額', balFmt: v => num(v, 1) + ' 億' },
    { key: 'finLotsChg', label: '融資張數增減', unit: '張', decimals: 0, bal: 'finLots', balLabel: '最新融資張數', balFmt: v => num(v) + ' 張' },
    { key: 'shortLotsChg', label: '融券張數增減', unit: '張', decimals: 0, bal: 'shortLots', balLabel: '最新融券張數', balFmt: v => num(v) + ' 張' },
  ];

  registerPage({
    id: 'margin',
    name: '融資',
    icon: '💳',
    data: ['chips/summary.json', 'chips/dates.json', 'stocks.json'],

    render(el, ctx) {
      const sum = ctx.data['chips/summary.json'];
      const dates = ctx.data['chips/dates.json'].dates;
      const stockSet = new Set(ctx.data['stocks.json'].stocks.map(s => s.code));
      const ui = Store.get().ui;
      let mk = ui.marginMarket || 'TWSE';
      let date = dates.includes(ctx.params.date) ? ctx.params.date : dates[dates.length - 1];

      el.appendChild(h('h2.page-title', '💳 信用交易（融資融券）'));
      el.appendChild(DatePick.create({ dates, value: date, onChange: d => { date = d; renderBody(); } }));
      const seg = h('div.seg.big');
      el.appendChild(seg);
      const body = h('div');
      el.appendChild(body);
      el.appendChild(h('p.note', '※ 資料來源：證交所、櫃買中心每日公布（約晚上 9 點）。融資使用率＝融資餘額 ÷ 融資限額。券資比＝融券張數 ÷ 融資張數。'));

      const renderSeg = () => {
        seg.innerHTML = '';
        [['TWSE', '上市 (TWSE)'], ['TPEx', '上櫃 (TPEx)']].forEach(([k, l]) => seg.appendChild(h('button' + (mk === k ? '.on' : ''), { onclick: () => { mk = k; ui.marginMarket = k; Store.save(); renderSeg(); renderBody(); } }, l)));
      };

      const openHistory = key => {
        const m = sum.margin[mk];
        const s0 = SERIES.find(s => s.key === key);
        HistoryModal.open({
          title: `${m.label}${s0.label}`,
          rows: m.history,
          series: SERIES.map(s => ({ key: s.key, label: s.label })),
          active: key, unit: s0.unit, decimals: s0.decimals,
          indexKey: 'index', indexLabel: m.indexName,
          words: { pos: '增', neg: '減', days: '增加 / 減少 天數' },
          ranges: [20, 40, 60, 120],
          extraStats(rows, k) {
            const s = SERIES.find(x => x.key === k), last = rows[rows.length - 1];
            return last ? [{ label: s.balLabel, value: s.balFmt(last[s.bal]) }] : [];
          },
        });
      };

      async function renderBody() {
        if (table) { table.destroy(); table = null; }
        body.innerHTML = '';
        const m = sum.margin[mk];
        const r = m.history.find(x => x.date === date);
        if (!r) { body.appendChild(h('div.empty', `${date.replace(/-/g, '/')} 沒有信用交易資料`)); return; }

        const card = (title, val, cls, sub, histKey) => h('div.card.sum-card', [
          h('div.sum-head', [h('span', title), histKey ? h('button.btn.btn-xs', { onclick: () => openHistory(histKey) }, '📊 歷史') : null]),
          h('div.sum-val' + (cls ? '.' + cls : ''), val),
          h('div.sum-sub', sub),
        ]);
        const ratio = r.finLots ? r.shortLots / r.finLots * 100 : null;
        body.appendChild(h('div.card.section', [
          h('div.section-head', [h('b', '信用交易'), h('span.badge' + (mk === 'TPEx' ? '.otc' : ''), m.label), h('span.badge.date', date.replace(/-/g, '/'))]),
          h('div.grid-2', [
            card('融資金額餘額', num(r.finAmt, 2) + ' 億', '', `前日餘額 ${num(r.finAmtPrev, 2)} 億`, 'finAmtChg'),
            card('融資金額增減', signed(r.finAmtChg, 2) + ' 億', updown(r.finAmtChg), `資買 ${num(r.finBuyAmt, 1)} 億　資賣 ${num(r.finSellAmt, 1)} 億`, 'finAmtChg'),
            card('融資張數餘額', num(r.finLots) + ' 張', '', [`增減 `, h('b.' + updown(r.finLotsChg), signed(r.finLotsChg) + ' 張')], 'finLotsChg'),
            card('融券張數餘額', num(r.shortLots) + ' 張', '', [`增減 `, h('b.' + updown(r.shortLotsChg), signed(r.shortLotsChg) + ' 張'), ratio != null ? `　券資比 ${ratio.toFixed(2)}%` : ''], 'shortLotsChg'),
          ]),
          h('div.foot-note', `融資現金償還：${num(r.finRepayAmt, 2)} 億元（${num(r.finRepayLots)} 張）`),
        ]));

        const rkBox = h('div.section');
        body.appendChild(rkBox);
        const myTurn = ++renderBody.seq;
        let day;
        try { day = await Data.get(`chips/day/${date}.json`); }
        catch (e) { if (myTurn === renderBody.seq) rkBox.appendChild(h('div.empty', '這一天沒有個股明細（只保留最近 ' + dates.length + ' 個交易日）')); return; }
        if (myTurn !== renderBody.seq) return;
        const rows = day.margin[mk].map(([code, name, finChg, finToday, finUse, shortChg, shortToday]) => ({ code, name, isEtf: code.startsWith('00'), finChg, finToday, finUse, shortChg, shortToday }));
        const colLabel = { finChg: '融資', shortChg: '融券' };
        table = RankTable.create(rkBox, {
          rows, date,
          columns: [
            { key: 'finChg', label: '融資增減(張)', short: '資增減', type: 'signed' },
            { key: 'finToday', label: '融資餘額(張)', short: '資餘額', type: 'number' },
            { key: 'finUse', label: '使用率(%)', short: '使用率%', type: 'number', decimals: 1 },
            { key: 'shortChg', label: '融券增減(張)', short: '券增減', type: 'signed', mobileHide: true },
            { key: 'shortToday', label: '融券餘額(張)', short: '券餘額', type: 'number', mobileHide: true },
          ],
          sort: { key: 'finChg', dir: 'desc' },
          dirLabels: { desc: '增加', asc: '減少' },
          title: ({ key, dir, col }) => colLabel[key] ? `${colLabel[key]}${dir === 'desc' ? '增加' : '減少'}` : `${col.label}${dir === 'desc' ? '由高到低' : '由低到高'}`,
          topN: 30,
          onPick: x => {
            if (stockSet.has(x.code)) ctx.navigate('stock', { code: x.code });
            else alert(`${x.code} ${x.name}：沒有這檔的 K 線資料`);
          },
        });
      }
      renderBody.seq = 0;
      renderSeg(); renderBody();
    },

    destroy() { if (table) { table.destroy(); table = null; } },
  });
})();
