/* 行事曆：財經行事曆（休市、結算、自訂事件＋每天的除權息／法說會摘要）｜近期除權息｜近期法說會 */
(function () {
  const { h, num } = U;
  const TABS = [['all', '📅 財經行事曆'], ['div', '💰 近期除權息'], ['call', '📣 近期法說會']];
  const WD = '日一二三四五六';
  const TAG = { div: ['💰 除權息', 'warn'], call: ['📣 法說會', 'accent'], holiday: ['🏖 休市', 'hot'], open: ['📌 交易日', 'muted'], settle: ['⏱ 結算', 'accent'], manual: ['📝 自訂', 'muted'] };

  function todayTW() {
    const d = new Date(Date.now() + 8 * 3600e3);
    return d.toISOString().slice(0, 10);
  }

  registerPage({
    id: 'calendar',
    name: '行事曆',
    icon: '📅',
    data: ['calendar/events.json'],

    render(el, ctx) {
      const cal = ctx.data['calendar/events.json'];
      const ui = Store.get().ui;
      const st = ui.cal || (ui.cal = { tab: 'all', mine: false, past: false });
      const save = () => Store.save();
      const today = todayTW();
      const dayLabel = d => { const x = new Date(d + 'T00:00:00'); return `${d.slice(5).replace('-', '/')}（${WD[x.getDay()]}）`; };
      const isHol = e => e.type === 'holiday' && !/交易/.test(e.name);
      const kindOf = e => (e.type === 'holiday' ? (isHol(e) ? 'holiday' : 'open') : e.type);
      const stockLink = e => h('a.link', { onclick: () => ctx.navigate('stock', { code: e.code }) }, `${e.name} (${e.code})`);
      const mineMark = e => (e.code && Watch.has(e.code) ? h('span.tag.hot.inl', '自選') : null);

      const tabsEl = h('div.seg.big.disp-tabs');
      const toolsEl = h('div.page-tools');
      const body = h('div');
      el.append(
        h('div.page-head', [h('h2.page-title', '📅 行事曆'), toolsEl]),
        h('div.page-sub', `更新日期 ${cal.date.replace(/-/g, '/')}｜除權息、休市日來自證交所／櫃買中心；法說會來自公開資訊觀測站`),
        tabsEl, body,
      );

      const divText = e => {
        const p = [];
        if (e.cash) p.push(`現金 ${num(e.cash, e.cash < 1 ? 3 : 2)} 元`);
        if (e.stock) p.push(`股票 ${num(e.stock, 4)}`);
        if (e.subPrice) p.push(`現增 認購價 ${num(e.subPrice, 2)} 元`);
        if (!p.length) p.push('金額待公告');
        return p.join('｜');
      };

      function groupByDate(list) {
        const m = new Map();
        list.forEach(e => { if (!m.has(e.date)) m.set(e.date, []); m.get(e.date).push(e); });
        return [...m.entries()];
      }

      function dayCard(date, kids) {
        return h('div.card.cal-day' + (date === today ? '.today' : date < today ? '.past' : ''), [
          h('div.cal-date', [dayLabel(date), date === today ? h('span.badge', '今天') : null]), kids,
        ]);
      }
      const item = (kind, title, sub, extra) => h('div.cal-item', [
        h('span.tag.cal-tag.' + TAG[kind][1], TAG[kind][0]),
        h('div.cal-body', [h('div.cal-title', title), sub ? h('div.cal-sub', sub) : null, extra || null]),
      ]);

      // 一天內的除權息／法說會：先顯示前幾筆，點「更多」展開
      function bunch(kind, list, fmt) {
        const N = 6;
        const box = h('div.cal-sub');
        let open = false;
        const paintB = () => {
          box.innerHTML = '';
          (open ? list : list.slice(0, N)).forEach((e, i) => { if (i) box.append('、'); box.append(fmt(e)); });
          if (list.length > N) box.append(' ', h('a.link.more', { onclick: () => { open = !open; paintB(); } }, open ? '收合' : `…等 ${list.length} 檔（展開）`));
        };
        paintB();
        return item(kind, kind === 'div' ? `除權息 ${list.length} 檔` : `法說會 ${list.length} 家`, null, box);
      }

      function paintAll(events) {
        const lo = st.past ? '' : today;
        const days = groupByDate(events.filter(e => e.date >= lo));
        if (!days.length) return h('div.empty', '近期沒有事件');
        return days.map(([d, list]) => {
          const kids = [];
          list.filter(e => e.type === 'holiday').forEach(e => kids.push(item(kindOf(e), e.name, e.info)));
          list.filter(e => e.type === 'settle').forEach(e => kids.push(item('settle', e.name, e.info)));
          list.filter(e => e.type === 'manual').forEach(e => kids.push(item('manual', [e.tag ? h('span.muted', `[${e.tag}] `) : null, e.name, e.time ? h('span.muted', ` ${e.time}`) : null], e.info)));
          const dv = list.filter(e => e.type === 'div' && (!st.mine || Watch.has(e.code)));
          if (dv.length) kids.push(bunch('div', dv, e => h('span', [stockLink(e), ` ${divText(e)}`])));
          const cl = list.filter(e => e.type === 'call' && (!st.mine || Watch.has(e.code)));
          if (cl.length) kids.push(bunch('call', cl, e => h('span', [stockLink(e), e.time ? ` ${e.time}` : ''])));
          return kids.length ? dayCard(d, kids) : null;
        });
      }

      function paintList(events, kind) {
        const lo = st.past ? '' : today;
        const list = events.filter(e => e.type === kind && e.date >= lo && (!st.mine || Watch.has(e.code)));
        if (!list.length) return h('div.empty', st.mine ? '自選股近期沒有' + (kind === 'div' ? '除權息' : '法說會') : '近期沒有資料');
        return groupByDate(list).map(([d, l]) => dayCard(d, h('div.table-wrap', h('table.tbl.cal-tbl.' + kind, [
          h('thead', h('tr', kind === 'div'
            ? [h('th.l', '股票'), h('th.l', '類型'), h('th', '現金股利'), h('th', '股票股利'), h('th.l', '其他')]
            : [h('th.l', '股票'), h('th.l', '時間'), h('th.l', '地點／摘要')])),
          h('tbody', l.map(e => h('tr', kind === 'div'
            ? [h('td.l', [stockLink(e), e.mk === 'O' ? h('span.badge.otc.sm', '櫃') : null, mineMark(e)]), h('td.l', e.kind),
              h('td', e.cash ? num(e.cash, e.cash < 1 ? 3 : 2) + ' 元' : '—'), h('td', e.stock ? num(e.stock, 4) : '—'),
              h('td.l.wrap', e.subPrice ? `現增 認購價 ${num(e.subPrice, 2)} 元` : (e.cash || e.stock ? '' : '金額待公告'))]
            : [h('td.l', [stockLink(e), e.mk === 'O' ? h('span.badge.otc.sm', '櫃') : null, mineMark(e)]), h('td.l', e.time || '—'),
              h('td.l.wrap', [h('div', e.place), h('div.muted', e.info)])]))),
        ]))));
      }

      function paint() {
        tabsEl.innerHTML = '';
        TABS.forEach(([k, l]) => tabsEl.appendChild(h('button' + (st.tab === k ? '.on' : ''), { onclick: () => { st.tab = k; save(); paint(); } }, l)));
        toolsEl.innerHTML = '';
        toolsEl.append(
          h('label.chk', [h('input', { type: 'checkbox', checked: st.mine, onchange: e => { st.mine = e.target.checked; save(); paint(); } }), '只看自選股']),
          h('label.chk', [h('input', { type: 'checkbox', checked: st.past, onchange: e => { st.past = e.target.checked; save(); paint(); } }), '顯示過去兩週']),
        );
        body.innerHTML = '';
        if (cal.errors && cal.errors.length) body.appendChild(h('div.card.warn-box', '⚠ 部分資料這次沒抓到：' + cal.errors.join('；')));
        if (st.tab === 'all') body.appendChild(h('p.note', '※ 財經數據（美國非農、CPI、FOMC 等）沒有免費穩定的官方來源，可自己寫在 data/calendar/manual.json。台指期結算日依期交所規則計算。'));
        U.append(body, st.tab === 'all' ? paintAll(cal.events) : paintList(cal.events, st.tab));
      }
      paint();
    },
  });
})();
