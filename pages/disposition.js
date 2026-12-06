/* 注意＆處置股：處置聽牌（估算）｜現行處置｜最新注意，上市／上櫃分兩欄 */
(function () {
  const { h, num } = U;
  const TABS = [['near', '🔥 處置聽牌'], ['current', '🔒 現行處置'], ['latest', '⚠️ 最新注意']];
  const MK = { T: '上市', O: '上櫃' };

  registerPage({
    id: 'disposition',
    name: '處置',
    icon: '⚠️',
    data: ['disposition/summary.json'],

    render(el, ctx) {
      const d = ctx.data['disposition/summary.json'];
      const ui = Store.get().ui;
      const st = ui.disp || (ui.disp = { tab: 'near', hide: true });
      const save = () => Store.save();
      const D = s => (s || '').replace(/-/g, '/');
      const MD = s => (s || '').slice(5).replace('-', '/');

      const tabsEl = h('div.seg.big.disp-tabs');
      const body = h('div');
      el.append(
        h('div.page-head', [h('h2.page-title', '⚠️ 注意＆處置股'), h('label.chk', [
          h('input', { type: 'checkbox', checked: st.hide, onchange: e => { st.hide = e.target.checked; save(); paint(); } }), '隱藏權證／可轉債']),
        ]),
        h('div.page-sub', `資料日期 ${D(d.date)}｜證交所、櫃買中心每天收盤後公布`),
        tabsEl, body,
      );

      const stockCell = s => h('div.disp-stock', [
        s.stock ? h('a.link.nm', { onclick: () => ctx.navigate('stock', { code: s.code }) }, s.name) : h('b.nm', s.name),
        h('div.cd', s.code),
      ]);
      const reasonCell = text => h('div.disp-reason', { title: '點一下展開／收合', onclick: e => e.currentTarget.classList.toggle('open') }, text);

      function openHist(s) {
        const rows = s.hist || [];
        Modal.open({
          title: `${s.name} ${s.code}｜近 30 個營業日被列注意 ${rows.length} 次`,
          wide: true,
          body: [
            h('div.disp-hist-sum', [
              h('span', ['連續 ', h('b.up', String(s.streak)), ' 天']), h('span', ['10 日內 ', h('b.up', String(s.c10)), ' 次']), h('span', ['30 日內 ', h('b.up', String(s.c30)), ' 次']),
              s.prevEnd ? h('span.muted', `上次處置到 ${D(s.prevEnd)}`) : null,
            ]),
            h('p.note', '※「計入」＝原因含第一～八款，才算進處置的連續／累計次數（估算）。'),
            h('div.table-wrap', h('table.tbl', [
              h('thead', h('tr', [h('th.l', '日期'), h('th', '收盤'), h('th', '計入'), h('th.l', '注意原因')])),
              h('tbody', rows.map(r => h('tr', [h('td.l', D(r[0])), h('td', num(r[3], 2)), h('td', r[1] ? '✔' : '—'), h('td.l.wrap', r[2])]))),
            ])),
          ],
        });
      }

      const countBtn = (s, label) => h('button.disp-cnt' + (s.flags && s.flags.length ? '.hot' : ''), { title: '看被列注意的紀錄', onclick: () => openHist(s) }, label);

      function cardFor(mk, kind, items) {
        const title = { near: '🔥 處置聽牌', current: '🔒 現行處置', latest: '⚠️ 最新注意' }[kind];
        let head, row;
        if (kind === 'near') {
          head = ['股票', '近期次數', '注意原因（最近一次）'];
          row = s => [h('td.l', stockCell(s)), h('td.c', [countBtn(s, `連 ${s.streak}｜10日 ${s.c10}`), s.flags.map(f => h('div.tag.hot.sm', f))]),
            h('td.l', [h('div.muted.sm', `最近一次 ${MD(s.last)}`), reasonCell(s.reason)])];
        } else if (kind === 'current') {
          head = ['股票', '處置期間', '處置原因'];
          row = p => [h('td.l', stockCell(p)), h('td.c', h('b.warn', `${MD(p.start)}～${MD(p.end)}`)),
            h('td.l', [h('span.tag.' + (/第二|再次/.test(p.measure) ? 'hot' : 'warn'), p.measure), p.min ? h('span.tag.muted', `${p.min} 分盤`) : null, ' ', h('span.muted', p.reason)])];
        } else {
          head = ['股票', '收盤', '10日次數', '注意原因'];
          row = s => [h('td.l', stockCell(s)), h('td', num(s.close, 2)), h('td.c', [countBtn(s, `${s.c10} 次`), s.inDisp ? h('div.tag.warn.sm', '處置中') : null]), h('td.l', reasonCell(s.reason))];
        }
        // 手機版：原因太長，放到下一列（跨整列）
        const mobile = ctx.layout === 'mobile';
        const rowsOf = s => {
          const cells = row(s);
          if (!mobile) return [h('tr', cells)];
          const last = cells.pop();
          last.colSpan = cells.length; last.classList.add('disp-reason-row');
          return [h('tr.disp-main', cells), h('tr', last)];
        };
        const heads = mobile ? head.slice(0, -1) : head;
        return h('div.card.section', [
          h('div.section-head', [h('b', title), h('span.badge' + (mk === 'O' ? '.otc' : ''), MK[mk]), h('span.badge.date', D(d.date))]),
          items.length ? h('div.table-wrap', h('table.tbl.disp-tbl', [
            h('thead', h('tr', heads.map((x, i) => h('th' + (i === 0 || (!mobile && i === heads.length - 1) ? '.l' : '.c'), x)))),
            h('tbody', items.flatMap(rowsOf)),
          ])) : h('div.empty', kind === 'near' ? '目前沒有接近處置的股票' : '沒有資料'),
        ]);
      }

      function paint() {
        tabsEl.innerHTML = '';
        TABS.forEach(([k, l]) => tabsEl.appendChild(h('button' + (st.tab === k ? '.on' : ''), { onclick: () => { st.tab = k; save(); paint(); } }, l)));
        const all = (d[st.tab] || []).filter(s => !st.hide || s.stock);
        body.innerHTML = '';
        if (st.tab === 'near') body.appendChild(h('p.note', '※ ' + d.note + '「連 N」＝連續幾個營業日被列注意（只算第一～八款），點次數可看紀錄。'));
        if (st.tab === 'current') body.appendChild(h('p.note', '※ 處置期間股票改為人工管制撮合（每 5～20 分鐘撮合一次不等），並可能要預收款券。含即將開始的處置。'));
        body.appendChild(h('div.two-col', ['T', 'O'].map(mk => cardFor(mk, st.tab, all.filter(s => s.mk === mk)))));
      }
      paint();
    },
  });
})();
