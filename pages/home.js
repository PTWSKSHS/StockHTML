/* 首頁：盤後行情卡（台股＋國際）、上市／上櫃漲跌家數；點卡片看走勢（加權指數有官方分時） */
(function () {
  const { h, num, signed, pct, updown } = U;
  const GROUPS = [['tw', '🇹🇼 台股'], ['world', '🌐 國際']];

  // 小走勢圖（SVG），顏色跟著區間漲跌
  function spark(rows, n = 60) {
    const v = rows.slice(-n).map(r => r[1]);
    if (v.length < 2) return h('div.spark');
    const lo = Math.min(...v), hi = Math.max(...v), W = 110, H = 34;
    const y = x => (hi === lo ? H / 2 : H - 2 - (x - lo) / (hi - lo) * (H - 4));
    const pts = v.map((x, i) => `${(i / (v.length - 1) * W).toFixed(1)},${y(x).toFixed(1)}`).join(' ');
    const cls = v[v.length - 1] >= v[0] ? 'up' : 'down';
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'spark ' + cls); svg.setAttribute('preserveAspectRatio', 'none');
    const area = document.createElementNS(ns, 'polygon'); area.setAttribute('points', `0,${H} ${pts} ${W},${H}`); area.setAttribute('class', 'a');
    const line = document.createElementNS(ns, 'polyline'); line.setAttribute('points', pts); line.setAttribute('class', 'l');
    svg.append(area, line);
    return svg;
  }

  // 日線走勢視窗（沒有官方分時的卡片用）
  function openTrend(c) {
    const RANGES = [[22, '1 個月'], [66, '3 個月'], [130, '6 個月'], [260, '1 年']];
    let range = 66, chart;
    const d = c.decimals;
    const seg = h('div.seg'), statsEl = h('div.stat-cards'), detailEl = h('div.hist-detail'), chartEl = h('div.hist-chart');
    const fmtV = v => num(v, d) + (c.unit === '%' ? '%' : '');
    Modal.open({
      title: `${c.name}（${c.date.replace(/-/g, '/')}）`, wide: true,
      body: [h('div.quote-big', [h('span.px.' + updown(c.chg), fmtV(c.close)), h('span.chg.' + updown(c.chg), `${signed(c.chg, d)} (${pct(c.pct)})`)]),
        seg, statsEl, detailEl, chartEl, h('p.note', `※ 資料來源：${c.src}。${c.note || ''}這是每日收盤走勢（沒有免費的官方分時資料）。`)],
      onClose: () => chart && chart.remove(),
    });
    const col = ChartTheme.colors(), LC = ChartTheme.LC;
    chart = LC.createChart(chartEl, ChartTheme.baseOptions({ handleScroll: false, handleScale: false, timeScale: { fixLeftEdge: true, fixRightEdge: true } }));
    const s = chart.addSeries(LC.AreaSeries, { lineWidth: 2, priceLineVisible: false, priceFormat: { type: 'price', precision: d, minMove: Math.pow(10, -d) } });
    function paint() {
      seg.innerHTML = '';
      RANGES.forEach(([n, l]) => seg.appendChild(h('button' + (range === n ? '.on' : ''), { onclick: () => { range = n; paint(); } }, l)));
      const rows = c.hist.slice(-range);
      const first = rows[0][1], last = rows[rows.length - 1][1];
      const up = last >= first, lc = up ? col.up : col.down;
      s.applyOptions({ lineColor: lc, topColor: lc + '44', bottomColor: lc + '05' });
      s.setData(rows.map(r => ({ time: r[0], value: r[1] })));
      chart.timeScale().fitContent();
      const v = rows.map(r => r[1]);
      const hi = Math.max(...v), lo = Math.min(...v), ch = last - first;
      statsEl.innerHTML = '';
      [['區間起點', fmtV(first), ''], ['區間漲跌', `${signed(ch, d)} (${pct(ch / first * 100)})`, updown(ch)], ['區間最高', fmtV(hi), ''], ['區間最低', fmtV(lo), '']]
        .forEach(([l, x, cls]) => statsEl.appendChild(h('div.stat', [h('div.l', l), h('div.v' + (cls ? '.' + cls : ''), x)])));
      const show = r => { detailEl.innerHTML = ''; const cc = r[1] - first; U.append(detailEl, [h('b.d', r[0].replace(/-/g, '/')), h('span.sep', '｜'), '收盤 ', h('b', fmtV(r[1])), h('span.sep', '｜'), '較區間起點 ', h('b.' + updown(cc), `${signed(cc, d)} (${pct(cc / first * 100)})`)]); };
      show(rows[rows.length - 1]);
      chart.unsubscribeCrosshairMove && chart.__h && chart.unsubscribeCrosshairMove(chart.__h);
      chart.__h = p => { const t = p && p.time; const r = t ? rows.find(x => x[0] === (typeof t === 'string' ? t : `${t.year}-${String(t.month).padStart(2, '0')}-${String(t.day).padStart(2, '0')}`)) : null; show(r || rows[rows.length - 1]); };
      chart.subscribeCrosshairMove(chart.__h);
    }
    paint();
  }

  async function openCard(c) {
    if (c.intraday) {
      try {
        const it = await Data.get(c.intraday);
        IntradayModal.open({ title: c.name, date: it.date, prevClose: it.prevClose, decimals: c.decimals, points: it.points.map(p => ({ t: p[0], p: p[1] })) });
        return;
      } catch (e) { console.warn(e); }
    }
    openTrend(c);
  }

  registerPage({
    id: 'home',
    name: '首頁',
    icon: '🏠',
    data: ['market/cards.json'],

    render(el, ctx) {
      const m = ctx.data['market/cards.json'];
      const ui = Store.get().ui;
      const st = ui.home || (ui.home = { order: [], hidden: [], edit: false });
      const save = () => Store.save();
      const body = h('div');
      const editBtn = h('button.btn.btn-sm');
      el.append(
        h('div.page-head', [h('h2.page-title', '🌐 盤後行情 & 國際指標'), h('div.page-tools', [editBtn])]),
        h('div.page-sub', `台股資料日期 ${(m.date || '').replace(/-/g, '/')}｜點卡片看走勢（加權指數為官方分時）｜國際資料是美國時間的收盤`),
        body,
      );

      function breadthBar(label, b) {
        if (!b) return null;
        const tot = b.up + b.down + b.flat || 1;
        return h('div.card.breadth', [
          h('div.breadth-head', [h('b', label), h('span', [h('span.up', `漲 ${b.up}`), b.limitUp ? h('span.lim.up', `漲停 ${b.limitUp}`) : null,
            h('span.muted', ` 平 ${b.flat} `), h('span.down', `跌 ${b.down}`), b.limitDown ? h('span.lim.down', `跌停 ${b.limitDown}`) : null])]),
          h('div.breadth-bar', [h('i.up', { style: { width: b.up / tot * 100 + '%' } }), h('i.flat', { style: { width: b.flat / tot * 100 + '%' } }), h('i.down', { style: { width: b.down / tot * 100 + '%' } })]),
        ]);
      }

      function ordered() {
        const ids = m.cards.map(c => c.id);
        const order = st.order.filter(id => ids.includes(id)).concat(ids.filter(id => !st.order.includes(id)));
        return order.map(id => m.cards.find(c => c.id === id));
      }
      function move(id, dir) {
        const o = ordered().map(c => c.id); const i = o.indexOf(id), j = i + dir;
        if (j < 0 || j >= o.length) return;
        [o[i], o[j]] = [o[j], o[i]]; st.order = o; save(); paint();
      }

      function cardEl(c) {
        const hidden = st.hidden.includes(c.id);
        if (hidden && !st.edit) return null;
        const d = c.decimals, unit = c.unit === '%' ? '%' : '';
        return h('div.card.mk-card' + (hidden ? '.off' : '') + (c.intraday ? '.has-intra' : ''), { onclick: () => !st.edit && openCard(c), title: st.edit ? '' : '點一下看走勢' }, [
          h('div.mk-name', [c.name, h('span.muted', ` (${c.date.slice(5).replace('-', '/')})`)]),
          h('div.mk-row', [
            h('div', [h('div.mk-px', num(c.close, d) + unit), h('div.mk-chg.' + updown(c.chg), `${signed(c.chg, d)} (${pct(c.pct)})`)]),
            spark(c.hist),
          ]),
          st.edit ? h('div.mk-edit', [
            h('button.btn.btn-xs', { onclick: e => { e.stopPropagation(); move(c.id, -1); } }, '◀'),
            h('button.btn.btn-xs', { onclick: e => { e.stopPropagation(); move(c.id, 1); } }, '▶'),
            h('button.btn.btn-xs', { onclick: e => { e.stopPropagation(); st.hidden = hidden ? st.hidden.filter(x => x !== c.id) : st.hidden.concat(c.id); save(); paint(); } }, hidden ? '👁 顯示' : '🙈 隱藏'),
          ]) : null,
        ]);
      }

      function paint() {
        editBtn.textContent = st.edit ? '✔ 完成' : '⚙ 排列／隱藏';
        editBtn.onclick = () => { st.edit = !st.edit; save(); paint(); };
        body.innerHTML = '';
        if (m.errors && m.errors.length) body.appendChild(h('div.card.warn-box', '⚠ 部分資料這次沒更新（顯示上次的）：' + m.errors.join('；')));
        body.appendChild(h('div.two-col.breadth-row', [breadthBar('上市漲跌家數（一般股票）', m.breadth.T), breadthBar('上櫃漲跌家數（一般股票）', m.breadth.O)]));
        if (st.edit) body.appendChild(h('p.note', '※ 用 ◀ ▶ 調整順序、🙈 隱藏不想看的卡片，設定存在這台裝置的瀏覽器。'));
        const all = ordered();
        GROUPS.forEach(([g, label]) => {
          const cs = all.filter(c => c.group === g).map(cardEl).filter(Boolean);
          if (cs.length) body.append(h('div.section-head.mt', h('b', label)), h('div.mk-grid', cs));
        });
        body.appendChild(h('p.note', '※ 來源：證交所、櫃買中心、期交所、美國聖路易聯準銀行 FRED、臺灣銀行。費城半導體、黃金、台積電 ADR 等沒有免費的官方來源，暫不提供。'));
      }
      paint();
    },
  });
})();
