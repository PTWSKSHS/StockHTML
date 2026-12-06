/* 熱力圖：依官方產業別分組（上市＋上櫃），方塊顏色＝當天漲跌（市值加權），點方塊在下方展開成分股 */
(function () {
  const { h, num, pct } = U;
  const MKS = [['all', '全部'], ['T', '上市'], ['O', '上櫃']];

  // 漲跌幅 → 背景色（紅漲綠跌，越深越多，±6% 封頂）
  function heat(p) {
    if (p == null) return 'var(--panel-2)';
    const a = Math.min(Math.abs(p) / 6, 1);
    const alpha = (0.18 + a * 0.82).toFixed(2);
    if (Math.abs(p) < 0.05) return 'rgba(120,130,150,.35)';
    return p > 0 ? `rgba(229,57,53,${alpha})` : `rgba(16,163,104,${alpha})`;
  }

  registerPage({
    id: 'heatmap',
    name: '熱力圖',
    icon: '🔥',
    data: ['heatmap/summary.json'],

    render(el, ctx) {
      const hm = ctx.data['heatmap/summary.json'];
      const ui = Store.get().ui;
      const st = ui.heat || (ui.heat = { mk: 'all', sort: 'pct', open: null });
      const save = () => Store.save();
      const segEl = h('div.seg'), sortEl = h('div.seg');
      const grid = h('div.heat-grid'), detail = h('div');
      el.append(
        h('div.page-head', [h('h2.page-title', '🔥 類股漲跌熱力圖'), h('div.page-tools', [segEl, sortEl])]),
        h('div.page-sub', `資料日期 ${hm.date.replace(/-/g, '/')}｜依證交所／櫃買中心官方產業別分類；漲跌＝成分股以市值加權`),
        h('div.card.section', [h('div.heat-legend', ['點一個方塊在下方展開成分股　', h('span.muted', '跌'), ...[-6, -3, -1, 0, 1, 3, 6].map(p => h('i', { style: { background: heat(p) } })), h('span.muted', '漲')]), grid]),
        detail,
      );

      const view = g => {
        const S = st.mk === 'all' ? g.stocks : g.stocks.filter(s => s[2] === st.mk);
        const p = st.mk === 'all' ? g.pct : st.mk === 'T' ? g.pctT : g.pctO;
        return { g, S, p, cap: S.reduce((a, s) => a + s[5], 0) };
      };

      function paint() {
        segEl.innerHTML = ''; sortEl.innerHTML = '';
        MKS.forEach(([k, l]) => segEl.appendChild(h('button' + (st.mk === k ? '.on' : ''), { onclick: () => { st.mk = k; save(); paint(); } }, l)));
        [['pct', '依漲跌'], ['cap', '依市值']].forEach(([k, l]) => sortEl.appendChild(h('button' + (st.sort === k ? '.on' : ''), { onclick: () => { st.sort = k; save(); paint(); } }, l)));
        const vs = hm.groups.map(view).filter(v => v.S.length && v.p != null);
        vs.sort(st.sort === 'cap' ? (a, b) => b.cap - a.cap : (a, b) => b.p - a.p);
        grid.innerHTML = '';
        vs.forEach(v => grid.appendChild(h('button.heat-tile' + (st.open === v.g.name ? '.on' : ''), {
          style: { background: heat(v.p) },
          title: `${v.g.name}｜${v.S.length} 檔｜市值 ${num(v.cap)} 億` + (v.g.official != null ? `｜官方上市類股指數 ${pct(v.g.official)}` : ''),
          onclick: () => { st.open = st.open === v.g.name ? null : v.g.name; save(); paint(); if (st.open) detail.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
        }, [h('b', v.g.name), h('span', pct(v.p)), h('small', `${v.g.up}↑ ${v.g.down}↓`)])));
        paintDetail(vs.find(v => v.g.name === st.open));
      }

      function paintDetail(v) {
        detail.innerHTML = '';
        if (!v) return;
        const { g, S } = v;
        const top = S.slice(0, 60);
        detail.appendChild(h('div.card.section', [
          h('div.section-head', [h('b', `${g.name}（${S.length} 檔）`), h('span.badge', `市值加權 ${pct(v.p)}`),
            g.official != null ? h('span.badge.otc', `官方上市類股指數 ${pct(g.official)}`) : null,
            h('button.btn.btn-sm', { style: { marginLeft: 'auto' }, onclick: () => { st.open = null; save(); paint(); } }, '✕ 收合')]),
          h('div.heat-sub', top.map(s => h('button.heat-stock', {
            style: { background: heat(s[4]), flexGrow: Math.max(1, Math.sqrt(s[5])) },
            title: `${s[1]} ${s[0]}｜收 ${num(s[3], 2)}｜市值 ${num(s[5])} 億｜成交 ${num(s[6], 2)} 億`,
            onclick: () => ctx.navigate('stock', { code: s[0] }),
          }, [h('b', s[1]), h('span', pct(s[4]))]))),
          S.length > top.length ? h('p.note', `※ 只畫出市值最大的 ${top.length} 檔，完整清單在下表`) : null,
          h('div.table-wrap.heat-tbl', h('table.tbl', [
            h('thead', h('tr', [h('th.l', '股票'), h('th', '收盤'), h('th', '漲跌幅'), h('th', '市值(億)'), h('th', '成交(億)')])),
            h('tbody', S.map(s => h('tr', [
              h('td.l', [h('a.link', { onclick: () => ctx.navigate('stock', { code: s[0] }) }, `${s[1]} ${s[0]}`), s[2] === 'O' ? h('span.badge.otc.sm', '櫃') : null]),
              h('td', num(s[3], 2)), h('td.' + U.updown(s[4]), pct(s[4])), h('td', num(s[5])), h('td', num(s[6], 2)),
            ]))),
          ])),
        ]));
      }
      paint();
    },
  });
})();
