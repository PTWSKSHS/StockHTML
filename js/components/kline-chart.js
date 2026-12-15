/* K 線圖元件：主圖（K 棒＋疊加指標＋標記）、成交量、各副圖指標
   全部畫在同一個圖表的不同「窗格（pane）」，所以時間軸縮放、十字準星天生同步。
   KlineChart.create(container, { bars, decimals, title, drawKey }) → { setBars(bars), rebuild(), destroy() }
   drawKey：有給（例如股票代號）就開啟畫圖工具，畫的東西依這個代號存檔
   bars 格式：[{ t:'2026-12-04', o, h, l, c, v }]（由舊到新） */
(function () {
  'use strict';
  const { h, num, signed, pct, updown } = U;
  const LC = ChartTheme.LC;

  // 日線 → 週線（同一週：開=第一天開、高=最高、低=最低、收=最後一天收、量=加總；時間用該週第一個交易日）
  function toWeekly(bars) {
    const out = []; let cur = null, curKey = null;
    for (const b of bars) {
      const d = new Date(b.t + 'T00:00:00Z');
      const monday = new Date(d); monday.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      const key = monday.toISOString().slice(0, 10);
      if (key !== curKey) { cur = { t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }; out.push(cur); curKey = key; }
      else { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v; }
    }
    return out;
  }

  const SERIES = { line: LC.LineSeries, histogram: LC.HistogramSeries };

  function create(container, opts) {
    const o = Object.assign({ decimals: 2 }, opts);
    const wrap = h('div.kchart');
    const chartEl = h('div.kchart-canvas');
    const legendLayer = h('div.kchart-legends');
    wrap.append(chartEl, legendLayer);
    const drawBar = o.drawKey ? h('div.kchart-drawbar') : null;
    if (drawBar) container.appendChild(drawBar);
    container.appendChild(wrap);

    let chart = null, candleS = null, bars = o.bars || [], panes = [], hoverIdx = null, ro = null;
    // 週線判斷：相鄰 K 棒平均間隔 5 天以上
    const isWeekly = () => bars.length > 3 && (Date.parse(bars[bars.length - 1].t) - Date.parse(bars[0].t)) / (bars.length - 1) > 4 * 86400000;
    const draw = o.drawKey && window.DrawLayer
      ? DrawLayer.attach({ wrap, chartEl, barHost: drawBar, key: o.drawKey, get: () => (chart ? { chart, candle: candleS, bars, weekly: isWeekly() } : null) })
      : null;

    function heightFor(nSub) {
      const m = App.layout === 'mobile';
      return (m ? 300 : 400) + (m ? 70 : 90) + nSub * (m ? 110 : 140);
    }

    function build() {
      const keep = chart ? chart.timeScale().getVisibleLogicalRange() : null;
      if (chart) chart.remove();
      panes = [];
      const col = ChartTheme.colors();
      const defs = IndicatorEngine.active();
      const subDefs = defs.filter(d => d.type === 'pane');
      chartEl.style.height = heightFor(subDefs.length) + 'px';

      chart = LC.createChart(chartEl, ChartTheme.baseOptions({
        timeScale: { borderColor: col.border, rightOffset: 3, minBarSpacing: 2 },
        rightPriceScale: { borderColor: col.border, minimumWidth: 64 },
      }));
      const pf = { type: 'price', precision: o.decimals, minMove: Math.pow(10, -o.decimals) };
      const times = bars.map(b => b.t);

      // 窗格 0：K 棒
      const candle = chart.addSeries(LC.CandlestickSeries, {
        upColor: col.up, downColor: col.down, borderUpColor: col.up, borderDownColor: col.down,
        wickUpColor: col.up, wickDownColor: col.down, priceFormat: pf,
      }, 0);
      candle.setData(bars.map(b => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c })));
      candleS = candle;
      panes.push({ index: 0, items: [{ kind: 'ohlc' }] });

      // 窗格 1：成交量
      const vol = chart.addSeries(LC.HistogramSeries, { priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false }, 1);
      vol.setData(bars.map((b, i) => ({ time: b.t, value: b.v, color: (b.c >= (i ? bars[i - 1].c : b.o) ? col.up : col.down) + 'aa' })));
      panes.push({ index: 1, items: [{ kind: 'volume' }] });

      // 指標
      const markers = [];
      let nextPane = 2;
      for (const def of defs) {
        const p = IndicatorEngine.getParams(def.id);
        let out;
        try { out = def.calc(bars, p, TA) || {}; } catch (e) { console.error('指標計算錯誤', def.id, e); continue; }
        const paneIndex = def.type === 'pane' ? nextPane++ : 0;
        const plots = def.plots ? def.plots(p) : [];
        const item = { kind: 'indicator', def, params: p, out, plots: [] };
        for (const pl of plots) {
          if (pl.visible === false) continue;
          const arr = out[pl.key]; if (!arr) continue;
          // kind:'bg'＝背景色帶（陣列每格放顏色字串或 null），畫在獨立刻度、填滿整個主圖高度
          if (pl.kind === 'bg') {
            const bg = chart.addSeries(LC.HistogramSeries, { priceScaleId: 'bg-' + def.id + '-' + pl.key, priceLineVisible: false, lastValueVisible: false, base: 0 }, paneIndex);
            bg.priceScale().applyOptions({ scaleMargins: { top: 0, bottom: 0 }, visible: false });
            bg.setData(arr.map((c, i) => (c ? { time: times[i], value: 1, color: c } : { time: times[i] })));
            continue;
          }
          const s = chart.addSeries(SERIES[pl.kind || 'line'], {
            color: pl.color, lineWidth: pl.lineWidth || (pl.kind === 'histogram' ? undefined : 1.5),
            lineStyle: pl.lineStyle || 0, priceLineVisible: false, lastValueVisible: pl.lastValue !== false,
            crosshairMarkerVisible: pl.kind !== 'histogram', title: '',
            priceFormat: def.type === 'overlay' ? pf : { type: 'price', precision: def.precision ?? 2, minMove: Math.pow(10, -(def.precision ?? 2)) },
          }, paneIndex);
          s.setData(arr.map((v, i) => {
            if (!TA.isNum(v)) return { time: times[i] };
            const d = { time: times[i], value: v };
            if (pl.colorBy) d.color = pl.colorBy(v, i, out);
            return d;
          }));
          item.plots.push(pl);
          if (def.type === 'pane' && def.levels && item.plots.length === 1) {
            for (const lv of def.levels(p)) s.createPriceLine({ price: lv.value, color: lv.color || col.flat, lineStyle: LC.LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false, title: '' });
          }
        }
        if (def.markers) {
          try { for (const m of def.markers(bars, out, p) || []) if (bars[m.index]) markers.push(Object.assign({ time: bars[m.index].t, shape: 'circle', position: 'aboveBar', color: col.accent }, m)); }
          catch (e) { console.error('指標標記錯誤', def.id, e); }
        }
        if (def.type === 'pane') panes.push({ index: paneIndex, items: [item] });
        else panes[0].items.push(item);
      }
      markers.forEach(m => delete m.index);
      markers.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
      if (markers.length) LC.createSeriesMarkers(candle, markers);

      // 窗格高度比例
      const ps = chart.panes();
      ps.forEach((pane, i) => pane.setStretchFactor(i === 0 ? 3.2 : i === 1 ? 0.8 : 1.1));

      chart.subscribeCrosshairMove(param => {
        hoverIdx = param && param.logical != null && param.time ? Math.max(0, Math.min(bars.length - 1, Math.round(param.logical))) : null;
        renderLegends();
      });

      if (keep) chart.timeScale().setVisibleLogicalRange(keep);
      else if (bars.length > 120) chart.timeScale().setVisibleLogicalRange({ from: bars.length - 120, to: bars.length + 2 });
      else chart.timeScale().fitContent();

      if (ro) ro.disconnect();
      ro = new ResizeObserver(() => requestAnimationFrame(renderLegends));
      ro.observe(chartEl);
      requestAnimationFrame(renderLegends);
      if (draw) draw.redraw();
    }

    // 每個窗格左上角的數值說明（滑鼠移到哪一根就顯示哪一根）
    function renderLegends() {
      if (!chart) return;
      const i = hoverIdx ?? bars.length - 1;
      const b = bars[i]; if (!b) return;
      const prev = bars[i - 1];
      const heights = chart.panes().map(p => p.getHeight());
      legendLayer.innerHTML = '';
      let top = 0;
      panes.forEach((pane, pi) => {
        const box = h('div.kleg', { style: { top: top + 4 + 'px' } });
        for (const it of pane.items) {
          if (it.kind === 'ohlc') {
            const chg = prev ? b.c - prev.c : 0;
            U.append(box, h('div.row', [
              h('b.d', b.t), ' 開 ', h('span', num(b.o, o.decimals)), ' 高 ', h('span.up', num(b.h, o.decimals)),
              ' 低 ', h('span.down', num(b.l, o.decimals)), ' 收 ', h('b.' + updown(chg), num(b.c, o.decimals)),
              prev ? h('span.' + updown(chg), ` ${signed(chg, o.decimals)} (${pct(chg / prev.c * 100)})`) : null,
            ]));
          } else if (it.kind === 'volume') {
            U.append(box, h('div.row', ['成交量 ', h('b', num(b.v)), ' 張']));
          } else {
            const { def, params, out, plots } = it;
            const title = def.label ? def.label(params) : def.short;
            const vals = plots.filter(pl => pl.legend !== false).map(pl => {
              const v = out[pl.key] && out[pl.key][i];
              return h('span.lv', { style: { color: pl.colorBy && TA.isNum(v) ? pl.colorBy(v, i, out) : pl.color } }, `${pl.title || pl.key} ${TA.isNum(v) ? num(v, def.type === 'overlay' ? o.decimals : (def.precision ?? 2)) : '—'}`);
            });
            const extra = def.legendExtra ? def.legendExtra(out, i, params) : null;
            U.append(box, h('div.row', [h('b.ind', title), ...vals, extra ? h('span.lv', extra) : null]));
          }
        }
        legendLayer.appendChild(box);
        top += (heights[pi] || 0) + 1; // 1px 分隔線
      });
    }

    const onInd = U.debounce(() => build(), 30);
    const off = U.bus.on('indicators:changed', onInd);
    build();

    return {
      setBars(nb) { bars = nb; hoverIdx = null; if (chart) { chart.remove(); chart = null; } build(); },
      rebuild: build,
      destroy() { off(); if (draw) draw.destroy(); if (ro) ro.disconnect(); if (chart) chart.remove(); chart = null; wrap.remove(); if (drawBar) drawBar.remove(); },
    };
  }

  window.KlineChart = { create, toWeekly };
})();
