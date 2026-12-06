/* 「排行表」共用元件
   RankTable.create(container, {
     title: ({col, dir}) => '外資買超',          // 標題（可依排序欄位變化）
     rows: [{code, name, isEtf, foreign: 123, ...}],
     columns: [{ key:'foreign', label:'外資(張)', type:'signed'|'number'|'pct'|'text', decimals:0, sortable:true }],
     sort: { key:'foreign', dir:'desc' },
     dirLabels: { desc:'買超', asc:'賣超' },     // 方向切換鈕文字；不給就不顯示
     topN: 30, etfFilter: true, date: '2026-12-04',
     onPick(row) {}                              // 點股票名稱
   }) → { update(rows, date), destroy() }
   電腦版是表格，手機版自動變卡片。 */
(function () {
  'use strict';
  const { h, num, signed, pct, updown } = U;

  function create(container, opts) {
    const o = Object.assign({ topN: 30, etfFilter: true, columns: [], rows: [] }, opts);
    const st = { key: o.sort ? o.sort.key : o.columns[0].key, dir: o.sort ? o.sort.dir : 'desc', expanded: false, includeEtf: true };
    const root = h('div.rank');
    container.appendChild(root);

    function fmtCell(col, v) {
      if (v == null) return '—';
      switch (col.type) {
        case 'signed': return signed(v, col.decimals || 0);
        case 'pct': return pct(v, col.decimals ?? 1);
        case 'number': return num(v, col.decimals || 0);
        default: return String(v);
      }
    }
    function colorCls(col, v) { return col.type === 'signed' || col.type === 'pct' && col.colored ? updown(v) : ''; }

    function render() {
      const mobile = App.layout === 'mobile';
      const col = o.columns.find(c => c.key === st.key);
      let rows = o.rows.slice();
      if (o.etfFilter && !st.includeEtf) rows = rows.filter(r => !r.isEtf);
      // 方向：desc 取最大的前 N（買超），asc 取最小的前 N（賣超）
      rows.sort((a, b) => st.dir === 'desc' ? (b[st.key] ?? -Infinity) - (a[st.key] ?? -Infinity) : (a[st.key] ?? Infinity) - (b[st.key] ?? Infinity));
      // 有正負的欄位（買賣超、增減）才依方向篩掉另一邊；餘額這類欄位只排序
      if (o.dirLabels && col && col.type === 'signed') rows = rows.filter(r => st.dir === 'desc' ? r[st.key] > 0 : r[st.key] < 0);
      const total = rows.length;
      const shown = st.expanded ? rows : rows.slice(0, o.topN);

      root.innerHTML = '';
      // 控制列
      const ctrl = h('div.rank-ctrl', [
        o.dirLabels ? h('div.seg', ['desc', 'asc'].map(d => h('button' + (st.dir === d ? '.on' : ''), { onclick: () => { st.dir = d; render(); } }, [h('i.dot.' + (d === 'desc' ? 'up' : 'down')), o.dirLabels[d]]))) : null,
        o.etfFilter ? h('label.chk', [h('input', { type: 'checkbox', checked: st.includeEtf, onchange: e => { st.includeEtf = e.target.checked; render(); } }), '含 ETF']) : null,
        h('span.hint', mobile ? '點上方欄位按鈕可排序' : '點欄位標題可排序'),
      ]);
      const title = typeof o.title === 'function' ? o.title({ col, dir: st.dir, key: st.key }) : (o.title || '排行');
      const head = h('div.rank-head', [
        h('div.rank-title', `${title} ${st.expanded ? '全部 ' + total + ' 檔' : 'Top ' + Math.min(o.topN, total)}`),
        h('div.rank-tools', [
          total > o.topN ? h('button.btn.btn-sm', { onclick: () => { st.expanded = !st.expanded; render(); } }, st.expanded ? '收合' : `展開全部（${total}）`) : null,
          o.date ? h('span.badge', o.date.replace(/-/g, '/')) : null,
        ]),
      ]);
      root.append(ctrl, h('div.card', [head, mobile ? cards(shown) : table(shown)]));
    }

    function pickSort(key) {
      if (st.key === key) st.dir = st.dir === 'desc' ? 'asc' : 'desc'; else { st.key = key; st.dir = 'desc'; }
      render();
    }

    function stockCell(r, i) {
      return h('div.stock-cell', [h('span.rk', (i + 1) + '.'), h('div', [h('a.nm', { href: 'javascript:void 0', onclick: () => o.onPick && o.onPick(r) }, r.name), h('div.cd', r.code + (r.isEtf ? ' · ETF' : ''))])]);
    }

    function table(rows) {
      const thead = h('tr', [h('th.l', '股票'), ...o.columns.map(c => h('th' + (c.sortable !== false ? '.sortable' : '') + (c.key === st.key ? '.sorted' : ''), { onclick: c.sortable !== false ? () => pickSort(c.key) : null }, [c.label, c.key === st.key ? (st.dir === 'desc' ? ' ▼' : ' ▲') : '']))]);
      const body = rows.map((r, i) => h('tr', [h('td.l', stockCell(r, i)), ...o.columns.map(c => h('td.' + (colorCls(c, r[c.key]) || 'n'), fmtCell(c, r[c.key])))]));
      if (!rows.length) body.push(h('tr', h('td.empty', { colSpan: o.columns.length + 1 }, '沒有符合的資料')));
      return h('div.table-wrap' + (st.expanded ? '' : '.capped'), h('table.tbl', [h('thead', thead), h('tbody', body)]));
    }

    function cards(rows) {
      const sorter = h('div.sort-chips', o.columns.filter(c => c.sortable !== false).map(c => h('button' + (c.key === st.key ? '.on' : ''), { onclick: () => pickSort(c.key) }, [c.short || c.label, c.key === st.key ? (st.dir === 'desc' ? ' ▼' : ' ▲') : ''])));
      // 手機卡片：mobileHide 的欄位收起（正在排序的欄位除外），標籤用 short
      const mcols = o.columns.filter(c => !c.mobileHide || c.key === st.key);
      const list = rows.map((r, i) => h('div.rcard', [
        stockCell(r, i),
        h('div.rcard-vals', mcols.map(c => h('div' + (c.key === st.key ? '.hl' : ''), [h('span.k', c.short || c.label), h('span.v.' + (colorCls(c, r[c.key]) || 'n'), fmtCell(c, r[c.key]))]))),
      ]));
      if (!rows.length) list.push(h('div.empty', '沒有符合的資料'));
      return h('div', [sorter, h('div.rcards', list)]);
    }

    render();
    return {
      update(rows, date) { o.rows = rows; if (date) o.date = date; render(); },
      setDirection(d) { st.dir = d; render(); },
      destroy() { root.remove(); },
    };
  }
  window.RankTable = { create };
})();
