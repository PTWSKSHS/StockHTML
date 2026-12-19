/* GENIE 模擬交易：每天盤後由 GitHub 自動執行 scripts/paper_trade.py，這頁只負責顯示 data/paper/state.json
   只在 genie.html 出現（pages/manifest.json 寫 "genie": true） */
(function () {
  const { h, num, pct, updown } = U;
  let chart = null;
  const killChart = () => { if (chart) { chart.remove(); chart = null; } };
  const D = s => (s || '').replace(/-/g, '/');
  const money = v => num(Math.round(v));
  const day = s => s;

  registerPage({
    id: 'paper',
    name: '模擬交易',
    icon: '🧪',
    data: ['paper/state.json'],
    destroy() { killChart(); },

    render(el, ctx) {
      const S = ctx.data['paper/state.json'];
      const eq = S.equity || [];
      const last = eq[eq.length - 1] || [S.start, S.cap, S.cap / 2, S.cap / 2, S.cap];
      const tot = last[1], bench = last[4];
      const r = tot / S.cap - 1, br = bench / S.cap - 1;
      let pk = S.cap, mdd = 0; for (const x of eq) { pk = Math.max(pk, x[1]); mdd = Math.min(mdd, x[1] / pk - 1); }
      const closed = (S.trades || []).filter(t => !t.buy);
      const wins = closed.filter(t => t.ret > 0).length;
      const env = S.env || {};
      const card = (t, v, sub, cls) => h('div.stat', [h('div.l', t), h('div.v' + (cls ? '.' + cls : ''), v), sub ? h('div.l', sub) : null]);
      const tbl = (head, rows) => h('div.table-wrap', h('table.tbl', [h('thead', h('tr', head.map((x, i) => h(i ? 'th' : 'th.l', x)))), h('tbody', rows)]));
      const stockLink = (code, name) => code === '0050' ? h('span', `0050 ${name || ''}`) : h('a.link', { onclick: () => ctx.navigate('stock', { code }) }, `${code} ${name || ''}`);

      el.append(
        h('div.page-head', [h('h2.page-title', '🧪 模擬交易（GENIE）')]),
        h('div.page-sub', `從 ${D(S.start)} 開始｜資料日期 ${D(S.last)}｜每天盤後自動更新（${S.built || ''}）`),
        h('p.note', '本金 100 萬：一半做個股（突破＋營收大增，環境分 ≥ 4 才買，跌 10% 停損、從高點回落 20% 出場），一半做 0050 擇時（加權 > 60 日線且費半 > 50 日線才持有）。收盤算訊號、隔天開盤成交，含手續費與證交稅。規則自動算出的模擬結果，不是投資建議。'),
      );

      // 總覽
      el.append(h('div.stat-cards', [
        card('總資產', money(tot), `個股 ${money(last[2])}｜0050 ${money(last[3])}`),
        card('累計報酬', pct(r * 100), `0050 一直抱 ${pct(br * 100)}`, updown(r)),
        card('最大回撤', pct(mdd * 100), null, 'down'),
        card('已出場', closed.length + ' 筆', closed.length ? `勝率 ${(wins / closed.length * 100).toFixed(0)}%` : '還沒有出場紀錄'),
        card('環境分數', `${env.score ?? '—'} / 5`, env.state || '', env.score >= 4 ? 'up' : env.score <= 1 ? 'down' : null),
      ]));

      // 環境
      const parts = env.parts || {};
      el.append(h('div.card', [
        h('h3.card-title', `今天的大環境（${D(env.date)}）`),
        h('div.pp-parts', Object.entries(parts).map(([k, v]) => h('span.pp-chip' + (v ? '.on' : ''), (v ? '✔ ' : '✘ ') + k))),
        h('p.note', `環境分＝上面 5 項成立幾項，取近 5 天平均。≥ 4 才買新股票。市場廣度 ${((env.breadth || 0) * 100).toFixed(0)}%｜VIX ${env.vix ?? '—'}｜0050 擇時：${env.etf || ''}｜營收用到 ${env.revYm || '—'} 月`),
      ]));

      // 明天預定單
      const orders = S.orders || [];
      el.append(h('div.card', [
        h('h3.card-title', `下一個交易日開盤的預定單（${orders.length} 筆）`),
        orders.length ? tbl(['股票', '動作', '理由'], orders.map(o => h('tr', [
          h('td.l', stockLink(o.code, o.name)), h('td.' + (o.side === 'buy' ? 'up' : 'down'), o.side === 'buy' ? '買進' : '賣出'), h('td.l.wrap', o.why + (o.note ? `（${o.note}）` : '')),
        ]))) : h('p.muted', '沒有要下的單。'),
      ]));

      // 持股
      const pos = Object.entries(S.stock.pos || {});
      const E = S.etf;
      const rows = pos.map(([cd, p]) => {
        const ret = p.c / p.px - 1;
        return h('tr', [h('td.l', stockLink(cd, p.name)), h('td', D(p.in).slice(2)), h('td', num(p.sh, 0)), h('td', num(p.px, 2)), h('td', num(p.c, 2)),
          h('td.' + updown(ret), pct(ret * 100)), h('td', money(p.sh * p.c)), h('td', num(p.hi * 0.8, 2)), h('td', num(p.px * 0.9, 2))]);
      });
      if (E.sh) {
        const c = E.c || E.cost, ret = c / E.cost - 1;
        rows.push(h('tr', [h('td.l', '0050 元大台灣50'), h('td', D(E.since).slice(2)), h('td', num(E.sh, 0)), h('td', num(E.cost, 2)), h('td', num(c, 2)),
          h('td.' + updown(ret), pct(ret * 100)), h('td', money(E.sh * c)), h('td', '—'), h('td', '擇時')]));
      }
      el.append(h('div.card', [
        h('h3.card-title', `目前持股（個股 ${pos.length}／10 檔｜個股現金 ${money(S.stock.cash)}｜0050 現金 ${money(E.cash)}）`),
        rows.length ? tbl(['股票', '買進日', '股數', '成本', '現價', '報酬', '市值', '回落出場價', '停損價'], rows) : h('p.muted', '目前空手。'),
      ]));

      // 資產曲線
      if (eq.length > 1) {
        const chartEl = h('div.bt-chart');
        el.append(h('div.card', [h('h3.card-title', '資產曲線'), h('div.bt-legend', [h('span.l1', '— 模擬交易'), h('span.l2', '— 0050 一直抱')]), chartEl]));
        const LC = ChartTheme.LC, col = ChartTheme.colors();
        killChart();
        chart = LC.createChart(chartEl, ChartTheme.baseOptions({ timeScale: { fixLeftEdge: true, fixRightEdge: true } }));
        const pf = { type: 'price', precision: 0, minMove: 1 };
        chart.addSeries(LC.LineSeries, { color: col.accent, lineWidth: 2, priceFormat: pf, priceLineVisible: false }).setData(eq.map(x => ({ time: day(x[0]), value: x[1] })));
        chart.addSeries(LC.LineSeries, { color: col.index, lineWidth: 1, priceFormat: pf, priceLineVisible: false, lastValueVisible: false }).setData(eq.map(x => ({ time: day(x[0]), value: x[4] })));
        chart.timeScale().fitContent();
      }

      // 交易紀錄
      const tr = (S.trades || []).slice().reverse();
      el.append(h('div.card', [
        h('h3.card-title', `交易紀錄（新到舊，共 ${tr.length} 筆）`),
        tr.length ? tbl(['日期', '股票', '動作', '價格', '股數', '報酬', '理由'], tr.map(t => h('tr', [
          h('td.l', D(t.buy ? t.in : t.out).slice(2)), h('td.l', stockLink(t.code, t.name)), h('td.' + (t.buy ? 'up' : 'down'), t.buy ? '買進' : '賣出'),
          h('td', num(t.buy ? t.pin : t.pout, 2)), h('td', num(t.sh, 0)), h('td.' + (t.buy ? '' : updown(t.ret)), t.buy ? '—' : pct(t.ret * 100)), h('td.l.wrap', t.why),
        ]))) : h('p.muted', '還沒有成交。'),
      ]));

      // 候選與備註
      const cands = S.cands || [];
      if (cands.length) el.append(h('div.card', [
        h('h3.card-title', `今天符合買進條件的股票（前 ${cands.length} 檔，依 60 日漲幅）`),
        tbl(['股票', '收盤', '60 日漲幅', '營收年增（近 3 月）'], cands.map(x => h('tr', [h('td.l', stockLink(x.code, x.name)), h('td', num(x.c, 2)),
          h('td.up', pct(x.r60 * 100, 0)), h('td', x.yoy.map(v => (v * 100).toFixed(0) + '%').join('／'))]))),
      ]));
      if ((S.log || []).length) el.append(h('div.card', [h('h3.card-title', '每日備註'),
        h('ul.pp-log', S.log.slice(0, 20).map(l => h('li', `${D(l.date)}：${l.notes.join('；')}`)))]));
    },
  });
})();
