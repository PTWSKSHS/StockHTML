/* 「歷史視窗」共用元件（法人、融資、期貨共用，內容由設定決定）
   HistoryModal.open({
     title: '上市三大法人',
     rows: [{date:'2026-12-04', foreign: 12.3, trust: -4.5, index: 27800}, ...],  // 由舊到新
     series: [{key:'foreign', label:'外資'}, {key:'trust', label:'投信'}],      // 超過一個會出現分頁
     active: 'foreign',
     unit: '億', decimals: 2,
     indexKey: 'index', indexLabel: '加權',      // 指數折線（可勾選），沒有就不顯示
     words: { pos: '買', neg: '賣' },            // 融資可改成 { pos:'增', neg:'減' }
     ranges: [20, 40, 60],
     extraStats(rows, key) { return [{label, value, cls}] }   // （可選）額外統計卡
   }) */
(function () {
  'use strict';
  const { h, num, signed, updown } = U;
  const LC = ChartTheme.LC;

  function streak(vals) {
    // 從最後一天往回數，同方向連續幾天
    let n = 0; const last = vals[vals.length - 1]; if (!last) return { n: 0, dir: 0 };
    const dir = Math.sign(last);
    for (let i = vals.length - 1; i >= 0 && Math.sign(vals[i]) === dir && vals[i] !== 0; i--) n++;
    return { n, dir };
  }

  function open(cfg) {
    const c = Object.assign({ ranges: [20, 40, 60], decimals: 2, unit: '', words: { pos: '買', neg: '賣' }, series: [] }, cfg);
    const st = { key: c.active || (c.series[0] && c.series[0].key), range: c.ranges[0], showIndex: !!c.indexKey };
    const W = c.words;

    const seriesTabs = c.series.length > 1 ? h('div.seg') : null;
    const rangeTabs = h('div.seg');
    const idxToggle = c.indexKey ? h('label.chk.idx', [h('input', { type: 'checkbox', checked: true, onchange: e => { st.showIndex = e.target.checked; draw(); } }), (c.indexLabel || '指數') + '線']) : null;
    const statsEl = h('div.stat-cards');
    const detailEl = h('div.hist-detail');
    const chartEl = h('div.hist-chart');

    const modal = Modal.open({
      title: c.title, wide: true,
      body: [h('div.hist-ctrl', [seriesTabs, h('div.hist-ctrl-r', [rangeTabs, idxToggle])]), statsEl, detailEl, chartEl],
      onClose: () => { if (chart) chart.remove(); },
    });

    function tabs(el, items, cur, onPick) {
      el.innerHTML = '';
      for (const it of items) el.appendChild(h('button' + (it.key === cur ? '.on' : ''), { onclick: () => onPick(it.key) }, it.label));
    }

    let chart, bar, line;
    function label() { const s = c.series.find(x => x.key === st.key); return s ? s.label : ''; }
    function fmt(v) { return signed(v, c.decimals) + (c.unit ? ' ' + c.unit : ''); }

    function showDetail(row) {
      if (!row) { detailEl.innerHTML = ''; return; }
      const v = row[st.key];
      detailEl.innerHTML = '';
      U.append(detailEl, [
        h('b.d', row.date.replace(/-/g, '/')), h('span.sep', '｜'),
        label() + '：', h('b.' + updown(v), fmt(v)),
        c.indexKey && row[c.indexKey] != null ? [h('span.sep', '｜'), (c.indexLabel || '指數') + ' ', h('b.idx', num(row[c.indexKey], 0))] : null,
      ]);
    }

    function draw() {
      if (seriesTabs) tabs(seriesTabs, c.series, st.key, k => { st.key = k; draw(); });
      tabs(rangeTabs, c.ranges.map(n => ({ key: n, label: n + '日' })), st.range, k => { st.range = k; draw(); });

      const rows = c.rows.slice(-st.range);
      const vals = rows.map(r => r[st.key]).filter(v => v != null);
      const sum = vals.reduce((a, b) => a + b, 0);
      const sk = streak(vals);
      const posDays = vals.filter(v => v > 0).length, negDays = vals.filter(v => v < 0).length;

      statsEl.innerHTML = '';
      const cards = [
        { label: `近 ${rows.length} 日累計`, value: fmt(sum), cls: updown(sum) },
        { label: '目前連續', value: sk.n ? `連${sk.dir > 0 ? W.pos : W.neg} ${sk.n} 日` : '—', cls: updown(sk.dir) },
        { label: W.days || `${W.pos}超 / ${W.neg}超 天數`, html: `<b class="up">${posDays}</b> / <b class="down">${negDays}</b> 日` },
        ...(c.extraStats ? c.extraStats(rows, st.key) : []),
      ];
      for (const s of cards) statsEl.appendChild(h('div.stat', [h('div.l', s.label), s.html ? h('div.v', { html: s.html }) : h('div.v.' + (s.cls || ''), s.value)]));

      // 圖表
      const col = ChartTheme.colors();
      if (!chart) {
        chart = LC.createChart(chartEl, ChartTheme.baseOptions({
          rightPriceScale: { borderColor: col.border, scaleMargins: { top: 0.1, bottom: 0.1 } },
          leftPriceScale: { visible: true, borderColor: col.border },
          handleScroll: false, handleScale: false,
          timeScale: { borderColor: col.border, fixLeftEdge: true, fixRightEdge: true },
        }));
        bar = chart.addSeries(LC.HistogramSeries, { priceFormat: { type: 'price', precision: c.decimals, minMove: Math.pow(10, -c.decimals) }, priceLineVisible: false, lastValueVisible: false });
        if (c.indexKey) line = chart.addSeries(LC.LineSeries, { color: col.index, lineWidth: 2, priceScaleId: 'left', priceFormat: { type: 'price', precision: 0, minMove: 1 }, priceLineVisible: false, lastValueVisible: false, crosshairMarkerRadius: 3 });
        chart.subscribeCrosshairMove(p => {
          const rs = c.rows.slice(-st.range);
          const r = p && p.time ? rs.find(x => x.date === p.time) : null;
          showDetail(r || rs[rs.length - 1]);
        });
      }
      bar.setData(rows.filter(r => r[st.key] != null).map(r => ({ time: r.date, value: r[st.key], color: r[st.key] >= 0 ? col.up : col.down })));
      if (line) {
        line.setData(rows.filter(r => r[c.indexKey] != null).map(r => ({ time: r.date, value: r[c.indexKey] })));
        line.applyOptions({ visible: st.showIndex });
        chart.applyOptions({ leftPriceScale: { visible: st.showIndex } });
      }
      chart.timeScale().fitContent();
      showDetail(rows[rows.length - 1]);
    }
    draw();
    return modal;
  }

  window.HistoryModal = { open, streak };
})();
