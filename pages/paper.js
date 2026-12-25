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
    data: ['paper/state.json', 'paper/s4.json'],
    destroy() { killChart(); },

    async render(el, ctx) {
      const A = ctx.data['paper/state.json'], S4 = ctx.data['paper/s4.json'];
      const S5 = await Data.get('paper/s4b.json').catch(() => null);   // D 帳戶：檔案還沒產生時其他帳戶照常顯示
      const ui = Store.get().ui; const sel = ui.paperAcc || 'A';
      const C = compose(A, S4), C5 = compose(A, S5);
      const ACC = [['A', 'A｜突破＋0050 擇時'], ['B', 'B｜策略4＋0050 一直抱'], ['C', 'C｜策略4＋突破個股'], ['D', 'D｜策略4新版＋0050 一直抱']];
      el.append(h('div.page-head', [h('h2.page-title', '🧪 模擬交易（GENIE）')]),
        h('div.seg.big', ACC.map(([k, t]) => h('button' + (k === sel ? '.on' : ''), { onclick: () => { ui.paperAcc = k; Store.save(); ctx.rerender ? ctx.rerender() : App.rerender(); } }, t))),
        compareCard(A, C, C5));
      if (sel === 'A' || !C) return renderA(el, ctx, A);
      if (sel === 'D' && !C5) return el.append(h('p.muted', 'D 帳戶還沒開始，下次盤後更新後就會出現。'));
      if (sel === 'D') renderS4(el, ctx, A, S5, C5, sel); else renderS4(el, ctx, A, S4, C, sel);
    },
  });

  // 三個帳戶的每日資產：A 直接讀；B、C 由策略 4 帳本組合（B＋0050 一直抱半份；C＋A 的個股部位）
  function compose(A, S4) {
    if (!S4 || !(S4.equity || []).length) return null;
    const ar = {}; (A.equity || []).forEach(r => { ar[r[0]] = r; });
    const st = ar[S4.start] || A.equity[A.equity.length - 1];
    const rows = S4.equity.filter(r => ar[r[0]]).map(r => {
      const a = ar[r[0]], e = a[4] / st[4] * 500000, m = a[2] / st[2] * 500000;
      return { d: r[0], s4: r[1], etf: e, m1: m, B: r[1] + e, C: r[1] + m, D: r[1] + e, bench: a[4] / st[4] * 1000000 };
    });
    return { start: S4.start, rows };
  }
  function perf(vals, cap) {
    let pk = cap, mdd = 0; for (const v of vals) { pk = Math.max(pk, v); mdd = Math.min(mdd, v / pk - 1); }
    const last = vals.length ? vals[vals.length - 1] : cap;
    return { last, ret: last / cap - 1, mdd };
  }
  function compareCard(A, C, C5) {
    const { h, num, pct, updown } = U;
    const row = (n, start, p) => h('tr', [h('td.l', { style: 'min-width:9em' }, n), h('td', (start || '').replace(/-/g, '/')), h('td', p ? num(Math.round(p.last)) : '—'),
      h('td.' + (p ? updown(p.ret) : ''), p ? pct(p.ret * 100) : '—'), h('td.down', p ? pct(p.mdd * 100) : '—')]);
    const table = rows => h('div.table-wrap', h('table.tbl', [h('thead', h('tr', ['帳戶', '開始', '總資產', '累計報酬', '最大回撤'].map((x, i) => h(i ? 'th' : 'th.l', x)))), h('tbody', rows)]));
    const eq = A.equity || [];
    const out = [h('h3.card-title', '四個帳戶比較（各 100 萬）'), table([
      row('A｜突破個股＋0050 擇時', A.start, perf(eq.map(r => r[1]), A.cap)),
      row('B｜策略4＋0050 一直抱', C && C.start, C && perf(C.rows.map(r => r.B), 1e6)),
      row('C｜策略4＋突破個股', C && C.start, C && perf(C.rows.map(r => r.C), 1e6)),
      row('D｜策略4新版＋0050 一直抱', C5 && C5.start, C5 && perf(C5.rows.map(r => r.D), 1e6)),
      row('對照：0050 一直抱', A.start, perf(eq.map(r => r[4]), A.cap))]),
    h('p.note', 'B、C、D 的「突破個股」「0050」部位跟 A 用同一套規則、同樣 50 萬，所以直接共用 A 的紀錄；策略 4 原版、新版各是一本 50 萬的帳。')];
    // 大家開始的日子不同：從 D 開始那天重新起算，才能公平比較
    if (C && C5 && C5.rows.length) {
      const s0 = C5.start, from = (rows, cap) => { const v = rows.filter(r => r[0] >= s0).map(r => r[1]); return v.length ? perf(v.map(x => x / v[0] * cap), cap) : null; };
      const cr = k => C.rows.map(r => [r.d, r[k]]);
      out.push(h('h3.card-title', '公平比較：全部從 D 開始那天重新算'), table([
        row('A', s0, from(eq.map(r => [r[0], r[1]]), 1e6)), row('B', s0, from(cr('B'), 1e6)), row('C', s0, from(cr('C'), 1e6)), row('D', s0, perf(C5.rows.map(r => r.D), 1e6)), row('0050 一直抱', s0, from(eq.map(r => [r[0], r[4]]), 1e6)),
        row('只看策略 4 原版（50 萬）', s0, from(cr('s4'), 5e5)), row('只看策略 4 新版（50 萬）', s0, perf(C5.rows.map(r => r.s4), 5e5))]),
      h('p.note', 'B 和 D 只差在策略 4 用原版還是新版。D 前 5 個交易日分批買進，還沒買滿，剛開始的差距參考就好。'));
    }
    return h('div.card', out);
  }

  // B／C／D：策略 4 帳本（D 用新版）＋另一半
  function renderS4(el, ctx, A, S, C, sel) {
    const { h, num, pct, updown } = U;
    const D = s => (s || '').replace(/-/g, '/');
    const money = v => num(Math.round(v));
    const tbl = (head, rows) => h('div.table-wrap', h('table.tbl', [h('thead', h('tr', head.map((x, i) => h(i ? 'th' : 'th.l', x)))), h('tbody', rows)]));
    const link = (code, name) => h('a.link', { onclick: () => ctx.navigate('stock', { code }) }, `${code} ${name || ''}`);
    const last = C.rows[C.rows.length - 1], isD = sel === 'D', etf = sel !== 'C', nm = isD ? '策略 4 新版' : '策略 4';
    el.append(h('div.page-sub', `從 ${D(S.start)} 開始｜資料日期 ${D(S.last)}｜營收用到 ${S.revYm || '—'}｜${S.built || ''}`),
      h('p.note', (isD ? '策略 4 新版（50 萬，分 5 批、每批 10 萬）：第 1 批在每月 11 日後第一個交易日換股，其餘依序晚 1～4 個交易日。股票池跟原版相同；打分＝營收年增 35%＋60 日漲幅 17.5%＋120 日漲幅 17.5%＋低波動 30%；每批持有前 10 名、買進時要站上 60 日線，跌出前 30 名才賣。另一半：' : '策略 4（50 萬）：每月 11 日後第一個交易日換股。股票池＝20 日均成交額 ≥ 3000 萬、排除 KY；打分＝營收年增 35%＋60 日漲幅 35%＋低波動 30%；持有前 10 名，跌出前 15 名才賣。另一半：')
        + (etf ? '0050 一直抱 50 萬。' : '跟 A 一樣的突破個股（50 萬，詳細看 A 帳戶）。') + '規則自動算出的模擬結果，不是投資建議。'),
      h('div.stat-cards', [
        h('div.stat', [h('div.l', '總資產'), h('div.v', money(last[sel])), h('div.l', `${isD ? '策略4新版' : '策略4'} ${money(last.s4)}｜${etf ? '0050' : '突破個股'} ${money(etf ? last.etf : last.m1)}`)]),
        h('div.stat', [h('div.l', nm + ' 持股'), h('div.v', Object.keys(S.pos).length + (isD ? ' 檔' : ' / 10 檔')), h('div.l', `現金 ${money(S.cash)}`)]),
      ]));
    const orders = S.orders || [];
    el.append(h('div.card', [h('h3.card-title', `${nm}：下一個交易日開盤的預定單（${orders.length} 筆）`),
      orders.length ? tbl(['股票', '動作', '理由'], orders.map(o => h('tr', [h('td.l', link(o.code, o.name)), h('td.' + (o.side === 'buy' ? 'up' : 'down'), o.side === 'buy' ? '買進' : '賣出'), h('td.l.wrap', (o.b ? `第 ${o.b} 批：` : '') + o.why + (o.note ? `（${o.note}）` : ''))]))) : h('p.muted', '沒有要下的單（下次換股：每月 11 日後第一個交易日）。')]));
    const pos = Object.entries(S.pos);
    el.append(h('div.card', [h('h3.card-title', `${nm}：目前持股（${pos.length} 檔）`),
      pos.length ? tbl(['股票', '買進日', '股數', '成本', '現價', '報酬', '市值'], pos.map(([cd, p]) => { const r = p.c / p.px - 1; return h('tr', [h('td.l', [link(cd, p.name), p.b ? h('span.muted', `（第 ${p.b.join('、')} 批）`) : null]), h('td', D(p.in).slice(2)), h('td', num(p.sh, 0)), h('td', num(p.px, 2)), h('td', num(p.c, 2)), h('td.' + updown(r), pct(r * 100)), h('td', money(p.sh * p.c))]); })) : h('p.muted', '目前空手。')]));
    const rk = S.ranks || [];
    if (rk.length) el.append(h('div.card', [h('h3.card-title', nm + '：今天的排名（前 20）'),
      tbl(['名次', '股票', '總分', '營收年增', '60 日漲幅', ...(isD ? ['120 日漲幅', '60 日線'] : []), '日波動'], rk.map((r, k) => h('tr', [h('td.l', String(k + 1)), h('td.l', link(r[0], r[2])), h('td', String(r[1])), h('td', pct(r[3] * 100, 0)), h('td', pct(r[4] * 100, 0)), ...(isD ? [h('td', r[6] == null ? '—' : pct(r[6] * 100, 0)), h('td', r[7] ? '站上' : '跌破')] : []), h('td', (r[5] * 100).toFixed(1) + '%')])))]));
    const tr = (S.trades || []).slice().reverse();
    el.append(h('div.card', [h('h3.card-title', `${nm}：交易紀錄（${tr.length} 筆）`),
      tr.length ? tbl(['日期', '股票', '動作', '價格', '股數', '報酬', '理由'], tr.map(t => h('tr', [h('td.l', D(t.buy ? t.in : t.out).slice(2)), h('td.l', link(t.code, t.name)), h('td.' + (t.buy ? 'up' : 'down'), t.buy ? '買進' : '賣出'), h('td', num(t.buy ? t.pin : t.pout, 2)), h('td', num(t.sh, 0)), h('td.' + (t.buy ? '' : updown(t.ret)), t.buy ? '—' : pct(t.ret * 100)), h('td.l.wrap', t.why)]))) : h('p.muted', '還沒有成交。')]));
    if ((S.log || []).length) el.append(h('div.card', [h('h3.card-title', nm + '：每日備註'), h('ul.pp-log', S.log.slice(0, 20).map(l => h('li', `${D(l.date)}：${l.notes.join('；')}`)))]));
  }

  function renderA(el, ctx, S) {
    {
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
    }
  }
})();
