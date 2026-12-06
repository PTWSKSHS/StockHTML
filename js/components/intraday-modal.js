/* 「分時圖視窗」共用元件
   IntradayModal.open({ title:'2330 台積電', date:'2026-12-04', prevClose: 1450,
                        points:[{t: 秒數(已是台北時間), p: 價格, v: 量}], decimals: 2 }) */
(function () {
  'use strict';
  const { h, num, signed, pct, updown } = U;
  const LC = ChartTheme.LC;

  function hhmm(t) { const d = new Date(t * 1000); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); }

  function open(cfg) {
    const d = cfg.decimals ?? 2;
    const pts = cfg.points || [];
    const prev = cfg.prevClose;
    if (!pts.length) { Modal.open({ title: cfg.title, body: h('div.empty', '沒有分時資料') }); return; }
    const last = pts[pts.length - 1];
    let hi = pts[0], lo = pts[0];
    for (const x of pts) { if (x.p > hi.p) hi = x; if (x.p < lo.p) lo = x; }
    const chg = last.p - prev;

    const detailEl = h('div.hist-detail');
    const chartEl = h('div.hist-chart.intraday');
    const head = h('div.quote-big', [
      h('span.px.' + updown(chg), num(last.p, d)),
      h('span.chg.' + updown(chg), `${signed(chg, d)} (${pct(chg / prev * 100)})`),
    ]);
    const stats = h('div.stat-cards', [
      ['昨收／參考', num(prev, d), ''], ['最高', num(hi.p, d), updown(hi.p - prev)],
      ['最低', num(lo.p, d), updown(lo.p - prev)], ['振幅', ((hi.p - lo.p) / prev * 100).toFixed(2) + '%', ''],
    ].map(([l, v, cls]) => h('div.stat', [h('div.l', l), h('div.v' + (cls ? '.' + cls : ''), v)])));

    let chart;
    Modal.open({
      title: `${cfg.title}${cfg.date ? '（' + cfg.date.replace(/-/g, '/') + '）' : ''}`, wide: true,
      body: [head, stats, detailEl, chartEl],
      onClose: () => chart && chart.remove(),
    });

    function showDetail(x) {
      detailEl.innerHTML = '';
      const c = x.p - prev;
      U.append(detailEl, [h('b.d', hhmm(x.t)), h('span.sep', '｜'), '價位：', h('b', num(x.p, d)), h('span.sep', '｜'), '較昨收 ', h('b.' + updown(c), `${signed(c, d)} (${pct(c / prev * 100)})`), x.v != null ? [h('span.sep', '｜'), '量 ', h('b', num(x.v))] : null]);
    }

    const col = ChartTheme.colors();
    chart = LC.createChart(chartEl, ChartTheme.baseOptions({
      timeScale: { borderColor: col.border, timeVisible: true, secondsVisible: false, fixLeftEdge: true, fixRightEdge: true },
      handleScroll: false, handleScale: false,
      localization: { locale: 'zh-TW', timeFormatter: hhmm },
    }));
    // Baseline：高於昨收紅色、低於昨收綠色
    const s = chart.addSeries(LC.BaselineSeries, {
      baseValue: { type: 'price', price: prev },
      topLineColor: col.up, topFillColor1: col.up + '55', topFillColor2: col.up + '08',
      bottomLineColor: col.down, bottomFillColor1: col.down + '08', bottomFillColor2: col.down + '55',
      lineWidth: 2, priceLineVisible: false,
      priceFormat: { type: 'price', precision: d, minMove: Math.pow(10, -d) },
      autoscaleInfoProvider: orig => { const r = orig(); if (r && r.priceRange) { r.priceRange.minValue = Math.min(r.priceRange.minValue, prev); r.priceRange.maxValue = Math.max(r.priceRange.maxValue, prev); } return r; },
    });
    s.setData(pts.map(x => ({ time: x.t, value: x.p })));
    s.createPriceLine({ price: prev, color: col.flat, lineStyle: LC.LineStyle.Dashed, lineWidth: 1, axisLabelVisible: true, title: '昨收' });
    LC.createSeriesMarkers(s, [
      { time: hi.t, position: 'aboveBar', color: col.up, shape: 'arrowDown', text: '高 ' + num(hi.p, d) },
      { time: lo.t, position: 'belowBar', color: col.down, shape: 'arrowUp', text: '低 ' + num(lo.p, d) },
    ].sort((a, b) => a.time - b.time));
    chart.timeScale().fitContent();
    chart.subscribeCrosshairMove(p => { const x = p && p.time ? pts.find(q => q.t === p.time) : null; showDetail(x || last); });
    showDetail(last);
  }
  window.IntradayModal = { open };
})();
