/* 自選頁：4 組清單（可改名）、加入／刪除／排序、複製與匯入代號、匯出／匯入 JSON、收盤價／今日籌碼切換 */
(function () {
  const { h, num, signed, pct, updown } = U;

  const COLS = [
    { key: 'c', label: '收盤', dec: 2 },
    { key: 'chg', label: '漲跌', dec: 2, signed: true, color: true },
    { key: 'pct', label: '漲跌幅', pct: true, color: true },
    { key: 'v', label: '成交量(張)', dec: 0 },
    { key: 'amt', label: '成交值(億)', dec: 2 },
    { key: 'o', label: '開盤', dec: 2 },
    { key: 'h', label: '最高', dec: 2 },
    { key: 'l', label: '最低', dec: 2 },
  ];
  // 今日籌碼（單位：張）
  const CHIP_COLS = [
    { key: 'foreign', label: '外資', dec: 0, signed: true, color: true },
    { key: 'trust', label: '投信', dec: 0, signed: true, color: true },
    { key: 'dealer', label: '自營', dec: 0, signed: true, color: true },
    { key: 'instTotal', label: '法人合計', dec: 0, signed: true, color: true },
    { key: 'finChg', label: '融資增減', dec: 0, signed: true, color: true },
    { key: 'finToday', label: '融資餘額', dec: 0 },
    { key: 'shortChg', label: '融券增減', dec: 0, signed: true, color: true },
    { key: 'shortToday', label: '融券餘額', dec: 0 },
  ];

  // 讀最新一天的個股籌碼 → Map(code → {foreign, trust, ...})
  async function loadChips() {
    const dd = await Data.get('chips/dates.json');
    const day = await Data.get(`chips/day/${dd.latest}.json`);
    if (!day._map) {
      const m = new Map();
      for (const mk of ['TWSE', 'TPEx']) {
        for (const [code, , foreign, trust, dealer] of day.inst[mk]) m.set(code, { foreign, trust, dealer, instTotal: foreign + trust + dealer });
        for (const [code, , finChg, finToday, , shortChg, shortToday] of day.margin[mk]) m.set(code, Object.assign(m.get(code) || {}, { finChg, finToday, shortChg, shortToday }));
      }
      day._map = m;
    }
    return { date: day.date, map: day._map };
  }

  registerPage({
    id: 'watchlist',
    name: '自選',
    icon: '⭐',
    data: ['stocks.json', 'quotes.json'],

    async render(el, ctx) {
      const list = ctx.data['stocks.json'].stocks;
      const byCode = new Map(list.map(s => [s.code, s]));
      const qt = await Data.quotes();
      const ui = Store.get().ui;
      // 排序狀態：收盤價、今日籌碼各自記；key=null → 自訂順序
      const sorts = { price: ui.watchSort || (ui.watchSort = { key: null, dir: -1 }), chip: ui.watchSortChip || (ui.watchSortChip = { key: null, dir: -1 }) };
      let view = ui.watchView || 'price';
      let sort = sorts[view];
      let chips = null;            // 今日籌碼（第一次切到該分頁才讀）

      const fmtCell = (col, v) => {
        if (v == null) return h('span.muted', '—');
        const txt = col.pct ? pct(v) : col.signed ? signed(v, col.dec) : num(v, col.dec);
        return col.color ? h('span.' + updown(v), txt) : txt;
      };
      const findStock = q => {
        q = q.trim(); if (!q) return null;
        const c0 = q.split(/\s+/)[0];
        return byCode.get(c0) || byCode.get(c0.toUpperCase()) || list.find(s => s.name === q) || list.find(s => s.name.includes(q));
      };

      // ---- 標題列 ----
      const copyCodes = async () => {
        const txt = Watch.active().codes.join(' ');
        if (!txt) { alert('這組清單是空的'); return; }
        try { await navigator.clipboard.writeText(txt); alert(`已複製 ${Watch.active().codes.length} 個代號：\n${txt}`); }
        catch (e) { prompt('請手動複製：', txt); }
      };
      const importCodes = () => {
        const txt = prompt(`貼上股票代號（空白、逗號或換行分隔都可以），會加入「${Watch.active().name}」：`, '');
        if (!txt) return;
        const toks = txt.split(/[\s,，、;；]+/).filter(Boolean);
        const ok = [], bad = [];
        for (const t of toks) { const s = byCode.get(t.toUpperCase()); if (s) ok.push(s.code); else bad.push(t); }
        const n = Watch.addMany(ok);
        alert(`加入 ${n} 檔${ok.length - n ? `（${ok.length - n} 檔原本就在清單）` : ''}${bad.length ? `\n找不到：${bad.join(' ')}` : ''}`);
      };
      el.appendChild(h('div.page-head', [
        h('h2.page-title', '⭐ 我的自選股'),
        h('div.page-tools', [
          h('button.btn.btn-sm', { onclick: copyCodes }, '📋 複製代號'),
          h('button.btn.btn-sm', { onclick: importCodes }, '📥 匯入代號'),
          h('button.btn.btn-sm', { onclick: () => Backup.exportDialog() }, '💾 匯出 JSON'),
          h('button.btn.btn-sm', { onclick: () => Backup.importDialog(byCode) }, '📂 匯入 JSON'),
        ]),
      ]));

      const tabsEl = h('div.seg.big.watch-tabs');
      const input = h('input.inp', { type: 'search', placeholder: '輸入代號或股名加入自選，例如 2330 或 台積電', list: 'watch-dl' });
      const addOne = () => {
        const s = findStock(input.value);
        if (!s) { alert('找不到：' + input.value); return; }
        if (!Watch.add(s.code)) alert(`${s.code} ${s.name} 已經在清單裡`);
        input.value = '';
      };
      input.addEventListener('keydown', e => { if (e.key === 'Enter') addOne(); });
      const viewSeg = h('div.seg.big.view-seg');
      const sumEl = h('div.watch-sum');
      const bodyEl = h('div.watch-body');

      el.appendChild(tabsEl);
      el.appendChild(h('div.card.watch-card', [
        h('div.search-row', [input, h('button.btn.btn-primary', { onclick: addOne }, '＋ 加入自選')]),
        h('datalist#watch-dl', list.map(s => h('option', { value: `${s.code} ${s.name}` }))),
        viewSeg, sumEl, bodyEl,
      ]));

      const paintTabs = () => {
        tabsEl.innerHTML = '';
        Watch.lists().forEach((l, i) => {
          const on = i === Watch.activeIndex();
          tabsEl.appendChild(h('button' + (on ? '.on' : ''), {
            title: on ? '再點一次可以改名' : '',
            onclick: () => {
              if (!on) { Watch.setActive(i); return; }
              const name = prompt('清單名稱（最多 12 字）：', l.name);
              if (name != null) Watch.rename(i, name);
            },
          }, [l.name, h('span.cnt', String(l.codes.length)), on ? h('span.pen', '✎') : null]));
        });
      };
      const paintView = () => {
        viewSeg.innerHTML = '';
        [['price', '📈 收盤價'], ['chip', '🏛 今日籌碼']].forEach(([k, l]) => viewSeg.appendChild(h('button' + (view === k ? '.on' : ''), {
          onclick: () => { view = k; sort = sorts[k]; ui.watchView = k; Store.save(); paint(); },
        }, l)));
      };

      const rowsNow = () => {
        const codes = Watch.active().codes;
        let rows = codes.map((code, i) => {
          const q = qt.get(code) || {};
          return { code, i, s: byCode.get(code), q, v: view === 'chip' ? ((chips && chips.map.get(code)) || {}) : q };
        });
        if (sort.key) rows.sort((a, b) => ((a.v[sort.key] ?? -Infinity) - (b.v[sort.key] ?? -Infinity)) * sort.dir);
        return rows;
      };

      // 指標多空：每檔讀自己的日 K 算一次（存起來，重畫不重算），點一下開完整說明
      const klineMemo = new Map();
      const getBars = code => {
        if (!klineMemo.has(code)) klineMemo.set(code, Data.kline(code).then(k => k.bars).catch(() => null));
        return klineMemo.get(code);
      };
      const stanceMemo = new Map();
      const getStance = code => {
        if (!stanceMemo.has(code)) stanceMemo.set(code, getBars(code).then(b => (b ? Stance.compute(b) : null)));
        return stanceMemo.get(code);
      };
      // GENIE 版才有：最後一欄「買進／賣出」（規則 A：60／120 日均線），點一下看這檔的回測
      const GENIE = !!window.GENIE && !!window.Genie;
      const genieMemo = new Map();
      const getGenie = code => {
        if (!genieMemo.has(code)) genieMemo.set(code, getBars(code).then(b => Genie.compute(b)));
        return genieMemo.get(code);
      };
      const genieCell = (sel, r) => {
        const cell = h(sel, { title: '點一下看這檔的訊號說明與回測', onclick: async e => {
          e.stopPropagation();
          const g = await getGenie(r.code);
          Modal.open({ title: `${r.code} ${r.s ? r.s.name : ''}｜GENIE 進出場`, wide: true, body: [
            Genie.detail(g, `${r.code} ${r.s ? r.s.name : ''}`),
            h('div.sg-actions', [h('button.btn.btn-primary', { onclick: () => { Modal.closeAll(); ctx.navigate('stock', { code: r.code }); } }, '看 K 線')]),
          ] });
        } }, h('span.muted', '…'));
        getGenie(r.code).then(g => { cell.innerHTML = ''; cell.appendChild(Genie.badge(g)); });
        return cell;
      };
      const stanceCell = (sel, r) => {
        const cell = h(sel, { title: '點一下看各指標的說明', onclick: async e => {
          e.stopPropagation();
          const st = await getStance(r.code);
          Modal.open({ title: `${r.code} ${r.s ? r.s.name : ''}｜指標多空總覽`, wide: true, body: [
            Stance.table(st),
            h('div.sg-actions', [h('button.btn.btn-primary', { onclick: () => { Modal.closeAll(); ctx.navigate('stock', { code: r.code }); } }, '看 K 線')]),
          ] });
        } }, h('span.muted', '…'));
        getStance(r.code).then(st => { cell.innerHTML = ''; cell.appendChild(Stance.badge(st)); });
        return cell;
      };

      const paintTable = rows => {
        const custom = !sort.key;
        const cols = view === 'chip' ? CHIP_COLS : COLS;
        const th = (label, key, cls) => h('th' + (cls || '') + (key ? '.sortable' : '') + (key && sort.key === key ? '.sorted' : ''), {
          onclick: key ? () => { if (sort.key === key) { if (sort.dir === -1) sort.dir = 1; else sort.key = null; } else { sort.key = key; sort.dir = -1; } Store.save(); paint(); } : null,
        }, label + (key && sort.key === key ? (sort.dir < 0 ? ' ▼' : ' ▲') : ''));
        const thead = h('tr', [
          th('#', null, '.l'), th('代號', null, '.l'), th('名稱', null, '.l'),
          ...cols.map(c => th(c.label, c.key)),
          view === 'price' ? h('th', { title: '各技術指標現在偏多還是偏空，點格子看完整說明' }, '指標多空') : null,
          h('th', custom ? '排序／刪除' : h('a.link', { onclick: () => { sort.key = null; Store.save(); paint(); } }, '回自訂順序')),
          GENIE ? h('th.gn-th', { title: '規則 A：60 日線在 120 日線上方＝買進／持有，下方＝賣出／空手（只做多）。點格子看回測。' }, '🧞 進出場') : null,
        ]);
        const n = rows.length;
        const tbody = rows.map((r, k) => h('tr', [
          h('td.l.muted', String(k + 1)),
          h('td.l', h('a.link', { onclick: () => ctx.navigate('stock', { code: r.code }) }, r.code)),
          h('td.l', [h('a.link', { onclick: () => ctx.navigate('stock', { code: r.code }) }, r.s ? r.s.name : '（已下市？）'), r.s && r.s.market === 'TPEx' ? h('span.badge.otc.sm', '櫃') : null]),
          ...cols.map(c => h('td', fmtCell(c, r.v[c.key]))),
          view === 'price' ? stanceCell('td.st-cell', r) : null,
          h('td.ops', [
            custom ? h('button.btn.btn-xs', { disabled: k === 0, onclick: () => Watch.move(r.code, -1), title: '上移' }, '↑') : null,
            custom ? h('button.btn.btn-xs', { disabled: k === n - 1, onclick: () => Watch.move(r.code, 1), title: '下移' }, '↓') : null,
            h('button.btn.btn-xs', { onclick: () => Watch.remove(r.code), title: '從清單刪除' }, '✕'),
          ]),
          GENIE ? genieCell('td.gn-cell', r) : null,
        ]));
        return h('div.table-wrap', h('table.tbl.watch-tbl', [h('thead', thead), h('tbody', tbody)]));
      };

      const paintCards = rows => {
        const chips = h('div.chips.sort-chips', [
          h('button.chip' + (!sort.key ? '.on' : ''), { onclick: () => { sort.key = null; Store.save(); paint(); } }, '自訂順序'),
          ...(view === 'chip' ? [['foreign', '外資'], ['trust', '投信'], ['instTotal', '法人合計'], ['finChg', '融資增減']] : [['pct', '漲跌幅'], ['v', '成交量'], ['amt', '成交值']]).map(([k, l]) => h('button.chip' + (sort.key === k ? '.on' : ''), {
            onclick: () => { if (sort.key === k) sort.dir *= -1; else { sort.key = k; sort.dir = -1; } Store.save(); paint(); },
          }, l + (sort.key === k ? (sort.dir < 0 ? ' ▼' : ' ▲') : ''))),
        ]);
        const n = rows.length;
        return h('div', [chips, h('div.wcards', rows.map((r, k) => h('div.wcard', [
          h('div.wc-main', { onclick: () => ctx.navigate('stock', { code: r.code }) }, [
            h('div.wc-name', [h('b', r.s ? r.s.name : r.code), h('span.cd', r.code), GENIE ? genieCell('span.gn-cell', r) : null]),
            view === 'chip'
              ? h('div.wc-px', [h('span.muted', '法人'), h('b.' + updown(r.v.instTotal), r.v.instTotal != null ? signed(r.v.instTotal) + ' 張' : '—')])
              : h('div.wc-px', [h('b.' + updown(r.q.chg), r.q.c != null ? num(r.q.c, 2) : '—'), h('span.' + updown(r.q.chg), r.q.pct != null ? pct(r.q.pct) : '')]),
          ]),
          h('div.wc-sub', [
            ...(view === 'chip'
              ? [['外', 'foreign'], ['投', 'trust'], ['自', 'dealer'], ['資', 'finChg']].map(([l, k]) => h('span', [l + ' ', h('b.' + updown(r.v[k]), r.v[k] != null ? signed(r.v[k]) : '—')]))
              : [h('span', `量 ${num(r.q.v)} 張`), stanceCell('span.st-cell', r)]),
            h('span.wc-ops', [
              !sort.key ? h('button.btn.btn-xs', { disabled: k === 0, onclick: () => Watch.move(r.code, -1) }, '↑') : null,
              !sort.key ? h('button.btn.btn-xs', { disabled: k === n - 1, onclick: () => Watch.move(r.code, 1) }, '↓') : null,
              h('button.btn.btn-xs', { onclick: () => Watch.remove(r.code) }, '✕'),
            ]),
          ]),
        ])))]);
      };

      function paint() {
        paintTabs(); paintView();
        const rows = rowsNow();
        sumEl.innerHTML = ''; bodyEl.innerHTML = '';
        if (!rows.length) {
          bodyEl.appendChild(h('div.empty', '這組清單還沒有股票。可在上方輸入代號，或到「個股」頁按「☆ 加入自選」。'));
          return;
        }
        if (view === 'chip') {
          if (!chips) {
            bodyEl.appendChild(h('div.empty', '讀取籌碼資料中…'));
            loadChips().then(c => { chips = c; paint(); }).catch(() => { bodyEl.innerHTML = ''; bodyEl.appendChild(h('div.empty', '讀不到籌碼資料（請先執行 update_chips.py）')); });
            return;
          }
          const pos = rows.filter(r => r.v.instTotal > 0).length, neg = rows.filter(r => r.v.instTotal < 0).length;
          U.append(sumEl, [
            h('span', `共 ${rows.length} 檔`), h('span.up', `法人買超 ${pos}`), h('span.down', `法人賣超 ${neg}`), h('span.muted', '單位：張'),
            h('span.badge.date', `籌碼 ${chips.date.replace(/-/g, '/')}`),
          ]);
          bodyEl.appendChild(ctx.layout === 'mobile' ? paintCards(rows) : paintTable(rows));
          return;
        }
        const up = rows.filter(r => r.q.chg > 0).length, dn = rows.filter(r => r.q.chg < 0).length;
        U.append(sumEl, [
          h('span', `共 ${rows.length} 檔`), h('span.up', `上漲 ${up}`), h('span.down', `下跌 ${dn}`), h('span.muted', `平盤／無成交 ${rows.length - up - dn}`),
          h('span.badge.date', `${qt.date.replace(/-/g, '/')} 收盤`),
        ]);
        bodyEl.appendChild(ctx.layout === 'mobile' ? paintCards(rows) : paintTable(rows));
      }
      paint();
      el.appendChild(h('p.note', '※ 報價為每日收盤後更新的官方資料（不是盤中即時價）。自選清單存在這台電腦的瀏覽器裡；換電腦可用「複製代號／匯入代號」，或「💾 匯出 JSON／📂 匯入 JSON」（可連同策略、指標參數一起）搬過去。'));
      this._off = U.bus.on('watch:changed', paint);
    },

    destroy() { if (this._off) { this._off(); this._off = null; } },
  });
})();
