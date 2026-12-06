/* 主動式 ETF：規模、市價／預估淨值／折溢價、申購買回（資金流向），每天累積 */
(function () {
  const { h, num, signed, pct, updown } = U;

  registerPage({
    id: 'active-etf',
    name: '主動ETF',
    icon: '🛡',
    data: ['etf/active.json'],

    render(el, ctx) {
      const E = ctx.data['etf/active.json'];
      const ui = Store.get().ui;
      const st = ui.etf || (ui.etf = { sel: null, sort: 'aum' });
      const save = () => Store.save();
      if (!st.sel || !E.etfs.find(e => e.code === st.sel)) st.sel = E.etfs[0] && E.etfs[0].code;
      const pick = h('div.etf-pick'), detail = h('div'), table = h('div');
      el.append(
        h('h2.page-title', '🛡 主動式 ETF'),
        h('div.page-sub', `資料日期 ${E.date.replace(/-/g, '/')}｜證交所 ETF 預估淨值資料（收盤後結算值）｜已累積 ${E.days} 天`),
        pick, detail, table,
        h('p.note', '※ 每日持股明細（今日買進／賣出）只公布在各家投信網站，沒有官方集中 API，這一版沒有自動抓取。' + E.note + '。'),
      );

      function paintPick() {
        pick.innerHTML = '';
        E.etfs.slice(0, 9).forEach(e => pick.appendChild(h('button.card.etf-btn' + (st.sel === e.code ? '.on' : ''), { onclick: () => { st.sel = e.code; save(); paintPick(); paintDetail(); } }, [
          h('div', [h('b.acc', e.code), ' ', e.name]), h('div.muted.sm', ['規模 ', h('b.warn', num(e.aum, 1)), ' 億']),
        ])));
      }

      function paintDetail() {
        const e = E.etfs.find(x => x.code === st.sel);
        detail.innerHTML = '';
        if (!e) return;
        const chgPx = e.prevNav ? e.price - e.prevNav : null;
        const stat = (l, v, cls, sub) => h('div.card.sum-card', [h('div.sum-head', h('span', l)), h('div.sum-val' + (cls ? '.' + cls : ''), v), sub ? h('div.sum-sub', sub) : null]);
        detail.appendChild(h('div.card.section', [
          h('div.section-head', [h('b', `${e.code} ${e.name}`), h('a.link.sm', { style: { marginLeft: '8px' }, onclick: () => ctx.navigate('stock', { code: e.code }) }, '看 K 線 →'), h('span.badge.date', E.date.replace(/-/g, '/'))]),
          h('div.grid-2', [
            stat('市價（收盤）', num(e.price, 2), updown(chgPx), chgPx != null ? `較前日淨值 ${signed(chgPx, 2)}` : ''),
            stat('預估淨值', num(e.nav, 2), 'acc', `前日淨值 ${num(e.prevNav, 2)}`),
            stat('折溢價', pct(e.prem), updown(e.prem), e.prem > 0 ? '溢價（市價高於淨值）' : e.prem < 0 ? '折價（市價低於淨值）' : '平價'),
            stat('今日申購／買回', (e.unitsChg > 0 ? '+' : '') + num(e.unitsChg / 1000) + ' 張', updown(e.unitsChg), `資金流向約 ${signed(e.flow, 2)} 億｜規模 ${num(e.aum, 1)} 億`),
          ]),
          e.hist.length > 1 ? h('div.table-wrap', h('table.tbl', [
            h('thead', h('tr', [h('th.l', '日期'), h('th', '市價'), h('th', '淨值'), h('th', '折溢價'), h('th', '單位變化(張)'), h('th', '已發行(張)')])),
            h('tbody', e.hist.slice().reverse().slice(0, 30).map(r => h('tr', [h('td.l', r[0].replace(/-/g, '/')), h('td', num(r[3], 2)), h('td', num(r[4], 2)),
              h('td.' + updown(r[5]), pct(r[5])), h('td.' + updown(r[2]), signed(r[2] / 1000)), h('td', num(r[1] / 1000))]))),
          ])) : h('p.note', '※ 歷史從 2026/12/04 開始每天累積，過幾天就能看到規模與申購買回的變化。'),
        ]));
      }

      function paintTable() {
        const S = { aum: (a, b) => (b.aum || 0) - (a.aum || 0), flow: (a, b) => (b.flow || 0) - (a.flow || 0), prem: (a, b) => (b.prem || 0) - (a.prem || 0) };
        const list = E.etfs.slice().sort(S[st.sort]);
        const th = (k, l) => h('th.sortable' + (st.sort === k ? '.sorted' : ''), { onclick: () => { st.sort = k; save(); paintTable(); } }, l);
        table.innerHTML = '';
        table.appendChild(h('div.card.section', [
          h('div.section-head', [h('b', `全部主動式 ETF（${list.length} 檔）`), h('span.muted.sm', '點欄位排序、點列切換上方')]),
          h('div.table-wrap', h('table.tbl', [
            h('thead', h('tr', [h('th.l', 'ETF'), th('aum', '規模(億)'), h('th', '市價'), h('th', '淨值'), th('prem', '折溢價'), th('flow', '資金流向(億)')])),
            h('tbody', list.map(e => h('tr' + (e.code === st.sel ? '.sel' : ''), { style: { cursor: 'pointer' }, onclick: () => { st.sel = e.code; save(); paintPick(); paintDetail(); paintTable(); window.scrollTo({ top: 0, behavior: 'smooth' }); } }, [
              h('td.l', [h('b', e.code), ' ', e.name]), h('td', num(e.aum, 1)), h('td', num(e.price, 2)), h('td', num(e.nav, 2)),
              h('td.' + updown(e.prem), pct(e.prem)), h('td.' + updown(e.flow), signed(e.flow, 2)),
            ]))),
          ])),
        ]));
      }
      paintPick(); paintDetail(); paintTable();
    },
  });
})();
