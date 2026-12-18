/* 選股頁：籌碼篩選／技術強勢／複合選股／收盤雷達
   條件都寫在 screener/*.js（ScreenerEngine 註冊），這個頁面只負責畫面與組合。 */
(function () {
  const { h, num, signed, pct, updown } = U;
  const SHOW = 100;             // 一次先顯示幾檔
  let offs = [];

  const TABS = [['chip', '籌碼篩選'], ['tech', '技術強勢'], ['combo', '複合選股'], ['radar', '收盤雷達']];
  const PRESETS = [
    { label: '土洋合買＋↑破月線', chip: 'bothBuy', tech: ['crossUpMa20'] },
    { label: '投信連買＋創20日高', chip: 'trustBuyStreak', tech: ['high20'] },
    { label: '外資或投信買＋KD金叉', chip: 'foreignOrTrustBuy', tech: ['kdGolden'] },
    { label: '外資或投信買＋爆量2倍', chip: 'foreignOrTrustBuy', tech: ['volSurge'] },
  ];

  registerPage({
    id: 'screener',
    name: '選股',
    icon: '🎯',
    data: ['screener/dataset.json'],

    render(el, ctx) {
      const ds = ctx.data['screener/dataset.json'];
      const ui = Store.get().ui;
      const st = ui.scr || (ui.scr = { tab: 'chip', exclude: true, chip: 'foreignBuyStreak', tech: ['high20'], onlyTrust: false, onlyForeign: false, combo: { chip: 'foreignOrTrustBuy', tech: ['crossUpMa20'] }, radar: 'radarVol' });
      const save = () => Store.save();
      const allStocks = ds.stocks.map(ScreenerEngine.makeStock);
      const cache = new Map();     // 條件 id → Map(code → 結果)
      const res = id => { if (!cache.has(id)) cache.set(id, ScreenerEngine.runOne(id, allStocks)); return cache.get(id); };
      const pool = () => allStocks.filter(s => s.traded && (!st.exclude || s.isCommon));
      const D = d => (d || '').replace(/-/g, '/');
      let showAll = false;

      // ---- 標題、分頁 ----
      const tabsEl = h('div.seg.big.scr-tabs');
      const titleEl = h('h2.page-title');
      const noteEl = h('div.page-sub');
      const exChk = h('input', { type: 'checkbox', checked: st.exclude, onchange: e => { st.exclude = e.target.checked; save(); paint(); } });
      const ctrlEl = h('div.card.scr-ctrl');
      const listEl = h('div');
      el.append(tabsEl, h('div.page-head', [titleEl, h('div.page-tools', [
        h('label.chk', [exChk, '不含 ETF／特別股']),
        h('button.btn.btn-sm', { onclick: openParams }, '⚙ 條件參數'),
      ])]), noteEl, ctrlEl, listEl);

      function paintTabs() {
        tabsEl.innerHTML = '';
        for (const [k, l] of TABS) tabsEl.appendChild(h('button' + (st.tab === k ? '.on' : ''), { onclick: () => { st.tab = k; showAll = false; save(); paint(); } }, l));
      }

      // 條件按鈕
      const btn = (d, on, onclick, extra) => h('button.cbtn.' + d.side + (on ? '.on' : ''), { title: d.description || '', onclick }, [d.name, extra != null ? h('span.cnt', ` (${extra})`) : null]);
      const row = (label, cls, kids) => h('div.crow', [h('span.clabel.' + cls, label), h('div.cbtns', kids)]);

      // ---- 結果列表（電腦版表格／手機版卡片）----
      // cols: [{label, cell(s, r) → node|string}]；tags(s) → [{text, side}]
      function renderList(items, { summary, cols, tags }) {
        listEl.innerHTML = '';
        const total = items.length;
        const shown = showAll ? items : items.slice(0, SHOW);
        const head = h('div.scr-sum', [summary, total > SHOW ? h('button.btn.btn-sm', { onclick: () => { showAll = !showAll; paint(); } }, showAll ? '只顯示前 ' + SHOW + ' 檔' : `顯示全部 ${total} 檔`) : null]);
        const star = s => h('button.star' + (Watch.has(s.code) ? '.on' : ''), { title: '加入／移出自選', onclick: e => { e.stopPropagation(); Watch.toggle(s.code); } }, Watch.has(s.code) ? '★' : '☆');
        const nameCell = s => h('div.scr-stock', [
          h('div', [h('a.link.nm', { onclick: () => ctx.navigate('stock', { code: s.code }) }, s.name), s.market === 'TPEx' ? h('span.badge.otc.sm', '櫃') : null]),
          h('div.cd', [s.code, star(s)]),
          tags ? h('div.tags', tags(s).map(t => h('span.tag.' + t.side, t.text))) : null,
        ]);
        const pxCell = s => h('div.scr-px', [h('b', num(s.c, 2)), h('span.' + updown(s.chg), s.pct != null ? pct(s.pct) : '—'), h('span.muted', `量 ${num(s.v)} 張`)]);
        const instCell = s => h('div.scr-inst', [h('div', ['外 ', h('b.' + updown(s.f), s.f != null ? signed(s.f) : '—')]), h('div', ['投 ', h('b.' + updown(s.t), s.t != null ? signed(s.t) : '—')])]);
        if (!total) { listEl.appendChild(h('div.card', [head, h('div.empty', '沒有符合條件的股票')])); return; }
        if (ctx.layout === 'mobile') {
          listEl.appendChild(h('div.card', [head, h('div.scr-cards', shown.map(s => h('div.scr-card', [
            h('div.scr-card-top', [nameCell(s), pxCell(s)]),
            h('div.scr-card-bot', [...cols.map(c => h('span', [h('span.k', c.label + ' '), c.cell(s)])), instCell(s)]),
          ])))]));
          return;
        }
        listEl.appendChild(h('div.card', [head, h('div.table-wrap', h('table.tbl.scr-tbl', [
          h('thead', h('tr', [h('th.l', '股票'), ...cols.map(c => h('th', c.label)), h('th', '收盤／漲跌／量'), h('th', '法人(張)')])),
          h('tbody', shown.map(s => h('tr', [h('td.l', nameCell(s)), ...cols.map(c => h('td', c.cell(s))), h('td', pxCell(s)), h('td', instCell(s))]))),
        ]))]));
      }

      // ---- 1. 籌碼篩選 ----
      function paintChip() {
        titleEl.textContent = '🏛 籌碼篩選';
        noteEl.textContent = `※ 以法人盤後資料為準（${D(ds.chipDate)}），法人單位：張`;
        const list = ScreenerEngine.list('chip').filter(d => !d.combo);
        const pick = id => { st.chip = id; showAll = false; save(); paint(); };
        ctrlEl.innerHTML = '';
        ctrlEl.append(
          row('偏多訊號', 'bull', list.filter(d => d.side === 'bull').map(d => btn(d, st.chip === d.id, () => pick(d.id)))),
          row('偏空訊號', 'bear', list.filter(d => d.side === 'bear').map(d => btn(d, st.chip === d.id, () => pick(d.id)))),
        );
        const d = ScreenerEngine.get(st.chip) || list[0]; if (!d) return;
        const r = res(d.id);
        const items = pool().filter(s => r.has(s.code)).sort((a, b) => (r.get(b.code).value - r.get(a.code).value) || (Math.abs(r.get(b.code).sum || 0) - Math.abs(r.get(a.code).sum || 0)));
        if (d.id === 'revenueSurge') {
          noteEl.textContent = `※ 月營收（各公司最新已公布月份）＋法人盤後資料（${D(ds.chipDate)}）。回測：平均略勝大盤，但多數個股仍輸大盤，只適合縮小觀察名單，不是買進訊號。`;
          renderList(items, {
            summary: `「${d.name}」共 ${items.length} 檔（依近 3 個月營收年增率的中間值排序）`,
            cols: [
              { label: '營收年增(近3月)', cell: s => { const x = r.get(s.code); return h('div.scr-v', [h('b.up', pct(x.yoy[0], 0)), h('span.muted', `${x.ym.slice(5)}月｜${x.yoy[1].toFixed(0)}%、${x.yoy[2].toFixed(0)}%`)]); } },
              { label: '外資買超', cell: s => { const x = r.get(s.code); return h('div.scr-v', [h('b.' + updown(x.fSum), signed(x.fSum)), h('span.muted', `${x.n}日 佔量 ${x.fRatio.toFixed(1)}%`)]); } },
            ],
          });
          return;
        }
        renderList(items, {
          summary: `「${d.name}」共 ${items.length} 檔（依連續天數、累計張數排序）`,
          cols: [
            { label: '連續／累計', cell: s => { const x = r.get(s.code); return h('div.scr-v', [h('b', `${x.days || 0} 日`), h('span.' + updown(x.sum), signed(x.sum || 0))]); } },
            { label: '今日', cell: s => { const x = r.get(s.code); return h('b.' + updown(x.today), signed(x.today || 0)); } },
          ],
        });
      }

      // ---- 2. 技術強勢 ----
      function paintTech() {
        titleEl.textContent = '⚡ 技術強勢';
        noteEl.textContent = `※ 以收盤日 K 為準（${D(ds.date)}）。可複選：同時符合所有選取的條件；標籤顯示這檔符合的全部同方向條件。`;
        const list = ScreenerEngine.list('tech');
        const sel = new Set(st.tech);
        const toggle = id => {
          const d = ScreenerEngine.get(id);
          // 多空不能混選：選了另一邊就清掉原本的
          for (const x of [...sel]) if (ScreenerEngine.get(x) && ScreenerEngine.get(x).side !== d.side) sel.delete(x);
          sel.has(id) ? sel.delete(id) : sel.add(id);
          st.tech = [...sel]; showAll = false; save(); paint();
        };
        ctrlEl.innerHTML = '';
        ctrlEl.append(
          row('偏多訊號', 'bull', list.filter(d => d.side === 'bull').map(d => btn(d, sel.has(d.id), () => toggle(d.id)))),
          row('偏空／超跌', 'bear', list.filter(d => d.side === 'bear').map(d => btn(d, sel.has(d.id), () => toggle(d.id)))),
          row('籌碼疊加', 'muted', [
            h('label.chk', [h('input', { type: 'checkbox', checked: st.onlyTrust, onchange: e => { st.onlyTrust = e.target.checked; save(); paint(); } }), '只看投信買超']),
            h('label.chk', [h('input', { type: 'checkbox', checked: st.onlyForeign, onchange: e => { st.onlyForeign = e.target.checked; save(); paint(); } }), '只看外資買超']),
          ]),
        );
        if (!sel.size) { listEl.innerHTML = ''; listEl.appendChild(h('div.empty', '請在上方選一個或多個條件')); return; }
        const side = ScreenerEngine.get([...sel][0]).side;
        const same = list.filter(d => d.side === side);
        const tagsOf = s => same.filter(d => res(d.id).has(s.code)).map(d => ({ text: res(d.id).get(s.code).tag, side }));
        let items = pool().filter(s => [...sel].every(id => res(id).has(s.code)));
        if (st.onlyTrust) items = items.filter(s => s.t > 0);
        if (st.onlyForeign) items = items.filter(s => s.f > 0);
        const cnt = new Map(items.map(s => [s.code, same.filter(d => res(d.id).has(s.code)).length]));
        items.sort((a, b) => (cnt.get(b.code) - cnt.get(a.code)) || (b.v - a.v));
        renderList(items, { summary: `共 ${items.length} 檔（依符合條件數、成交量排序）`, cols: [], tags: tagsOf });
      }

      // ---- 3. 複合選股 ----
      function paintCombo() {
        titleEl.textContent = '🎯 複合交集選股';
        noteEl.textContent = `※ 籌碼（${D(ds.chipDate)}）× 技術日 K（${D(ds.date)}）取交集，依外資＋投信今日買超排序`;
        const c = st.combo;
        const chips = ScreenerEngine.list('chip').filter(d => d.side === 'bull');
        const techs = ScreenerEngine.list('tech').filter(d => d.side === 'bull');
        const set = (k, v) => { c[k] = v; showAll = false; save(); paint(); };
        ctrlEl.innerHTML = '';
        ctrlEl.append(
          row('⚡ 快速組合', 'muted', PRESETS.map(p => h('button.cbtn.preset', { onclick: () => { c.chip = p.chip; c.tech = p.tech.slice(); showAll = false; save(); paint(); } }, p.label))),
          row('籌碼（單選）', 'bull', [h('button.cbtn' + (!c.chip ? '.on' : ''), { onclick: () => set('chip', null) }, '不限'), ...chips.map(d => btn(d, c.chip === d.id, () => set('chip', d.id)))]),
          row('技術（可複選）', 'bull', techs.map(d => btn(d, c.tech.includes(d.id), () => set('tech', c.tech.includes(d.id) ? c.tech.filter(x => x !== d.id) : [...c.tech, d.id])))),
        );
        if (!c.chip && !c.tech.length) { listEl.innerHTML = ''; listEl.appendChild(h('div.empty', '請至少選一個籌碼或技術條件')); return; }
        const ids = [c.chip, ...c.tech].filter(Boolean);
        const items = pool().filter(s => ids.every(id => res(id).has(s.code)))
          .sort((a, b) => ((b.f || 0) + (b.t || 0)) - ((a.f || 0) + (a.t || 0)));
        renderList(items, {
          summary: `共 ${items.length} 檔符合交集條件`, cols: [],
          tags: s => ids.map(id => ({ text: res(id).get(s.code).tag, side: ScreenerEngine.get(id).group === 'chip' ? 'chip' : 'bull' })),
        });
      }

      // ---- 4. 收盤雷達 ----
      function paintRadar() {
        titleEl.textContent = '📡 收盤雷達';
        noteEl.textContent = `※ 以收盤資料掃描（${D(ds.date)}）。本網站只用盤後資料，所以不是盤中即時。`;
        const list = ScreenerEngine.list('radar');
        const p0 = pool();
        ctrlEl.innerHTML = '';
        ctrlEl.append(h('div.radar-btns', list.map(d => btn(d, st.radar === d.id, () => { st.radar = d.id; showAll = false; save(); paint(); }, p0.filter(s => res(d.id).has(s.code)).length))));
        const d = ScreenerEngine.get(st.radar) || list[0]; if (!d) return;
        const r = res(d.id);
        const items = p0.filter(s => r.has(s.code)).sort((a, b) => r.get(b.code).value - r.get(a.code).value);
        const avg5 = s => { const b = s.bars(); return b.length >= 6 ? b.slice(-6, -1).reduce((a, x) => a + x.v, 0) / 5 : null; };
        renderList(items, {
          summary: `「${d.name}」共 ${items.length} 檔`,
          cols: [
            { label: '量／倍數', cell: s => { const a = avg5(s); return h('div.scr-v', [h('b', num(s.v) + ' 張'), h('span.warn', a ? `量 ${(s.v / a).toFixed(1)} 倍` : '—')]); } },
            { label: '成交額', cell: s => num(s.amt, s.amt < 10 ? 2 : 1) + ' 億' },
          ],
          tags: s => (r.get(s.code).tag ? [{ text: r.get(s.code).tag, side: d.side }] : []),
        });
      }

      // ---- 條件參數（依條件檔的 params 自動產生輸入框）----
      function openParams() {
        const groups = { chip: '籌碼', tech: '技術', radar: '收盤雷達' };
        const g = st.tab === 'combo' ? ['chip', 'tech'] : [st.tab];
        const body = h('div.scr-params');
        const fill = () => {
          body.innerHTML = '';
          for (const gg of g) {
            body.appendChild(h('h4', groups[gg] + '條件'));
            for (const d of ScreenerEngine.list(gg)) {
              const p = ScreenerEngine.getParams(d.id);
              body.appendChild(h('div.sp-item', [
                h('div.sp-head', [h('b.' + (d.side === 'bull' ? 'up' : 'down'), d.name), h('span.muted', d.description || ''),
                  d.params.length ? h('button.btn.btn-xs', { onclick: () => { ScreenerEngine.resetParams(d.id); fill(); } }, '恢復預設') : null]),
                d.params.length ? h('div.sp-fields', d.params.map(pp => h('label.sp-f', [pp.label,
                  h('input.inp', { type: pp.type === 'bool' ? 'checkbox' : 'number', value: p[pp.key], checked: pp.type === 'bool' ? p[pp.key] : undefined, min: pp.min, max: pp.max, step: pp.step || (pp.type === 'int' ? 1 : 'any'),
                    onchange: e => { ScreenerEngine.setParam(d.id, pp.key, pp.type === 'bool' ? e.target.checked : e.target.value); fill(); } })]))) : h('div.muted.sp-none', '（沒有參數）'),
              ]));
            }
          }
          body.appendChild(h('p.note', '※ 參數存在這台電腦的瀏覽器；新增條件請看 screener/_template.js'));
        };
        fill();
        Modal.open({ title: '⚙ 選股條件參數', body, wide: true });
      }

      function paint() {
        paintTabs();
        ({ chip: paintChip, tech: paintTech, combo: paintCombo, radar: paintRadar }[st.tab] || paintChip)();
      }
      paint();
      offs = [
        U.bus.on('screener:changed', ({ id }) => { cache.delete(id); paint(); }),
        U.bus.on('indicators:changed', () => { cache.clear(); }),
        U.bus.on('watch:changed', () => paint()),
      ];
    },

    destroy() { offs.forEach(f => f()); offs = []; },
  });
})();
