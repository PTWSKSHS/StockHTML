/* 「設定」面板：分頁「指標」與「頁面」
   - 開關、調整順序（↑↓ 按鈕或拖曳）
   - 指標參數：依指標檔裡的 params 定義自動產生輸入框，改了立刻重繪
   - 全部存在 localStorage */
(function () {
  'use strict';
  const { h } = U;
  const TYPE_LABEL = { overlay: '主圖疊加', pane: '副圖', marker: 'K棒標記' };
  let tab = 'indicators';
  const expanded = new Set();

  function open(which) {
    if (which) tab = which;
    const tabsEl = h('div.seg.settings-tabs');
    const content = h('div.settings-content');
    const modal = Modal.open({ title: '⚙ 設定', body: [tabsEl, content], wide: true });

    function render() {
      tabsEl.innerHTML = '';
      [['indicators', '📈 指標'], ['pages', '🗂 頁面']].forEach(([k, l]) => tabsEl.appendChild(h('button' + (tab === k ? '.on' : ''), { onclick: () => { tab = k; render(); } }, l)));
      content.innerHTML = '';
      if (tab === 'indicators') renderIndicators(content, render); else renderPages(content, render);
    }
    render();
    return modal;
  }

  // 可排序清單（↑↓ 按鈕＋拖曳）
  function sortableList(items, rowFn, onReorder) {
    const list = h('div.sort-list');
    let dragId = null;
    items.forEach((it, idx) => {
      const move = d => { const ids = items.map(x => x.id); const j = idx + d; if (j < 0 || j >= ids.length) return; [ids[idx], ids[j]] = [ids[j], ids[idx]]; onReorder(ids); };
      const row = h('div.sort-row', { draggable: App.layout === 'desktop' }, [
        h('div.order-btns', [
          h('button.btn.btn-xs', { title: '上移', disabled: idx === 0, onclick: () => move(-1) }, '↑'),
          h('button.btn.btn-xs', { title: '下移', disabled: idx === items.length - 1, onclick: () => move(1) }, '↓'),
        ]),
        rowFn(it),
      ]);
      row.addEventListener('dragstart', e => { dragId = it.id; row.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
      row.addEventListener('dragend', () => row.classList.remove('dragging'));
      row.addEventListener('dragover', e => { e.preventDefault(); row.classList.add('drop'); });
      row.addEventListener('dragleave', () => row.classList.remove('drop'));
      row.addEventListener('drop', e => {
        e.preventDefault(); row.classList.remove('drop');
        if (!dragId || dragId === it.id) return;
        const ids = items.map(x => x.id).filter(x => x !== dragId);
        ids.splice(ids.indexOf(it.id), 0, dragId); onReorder(ids);
      });
      list.appendChild(row);
    });
    return list;
  }

  function renderIndicators(el, rerender) {
    const items = IndicatorEngine.list();
    el.appendChild(h('p.hint', '勾選＝在個股 K 線圖顯示。順序會決定副圖由上到下的排列。改參數後圖表會立刻重畫。'));
    el.appendChild(sortableList(items, it => {
      const def = it.def;
      const body = h('div.sort-main');
      const head = h('div.sort-head', [
        h('label.chk', [h('input', { type: 'checkbox', checked: it.enabled, disabled: !it.loaded, onchange: e => { IndicatorEngine.setEnabled(it.id, e.target.checked); } }),
          h('b', def ? def.name : it.id)]),
        def ? h('span.tag', TYPE_LABEL[def.type]) : h('span.tag.err', '載入失敗'),
        def && def.params.length ? h('button.btn.btn-sm', { onclick: () => { expanded.has(it.id) ? expanded.delete(it.id) : expanded.add(it.id); rerender(); } }, expanded.has(it.id) ? '收合參數 ▴' : '參數 ▾') : null,
      ]);
      body.appendChild(head);
      if (def && def.description) body.appendChild(h('div.desc', def.description));
      if (!it.loaded) body.appendChild(h('div.desc.err', `檔案 indicators/${it.file} 無法載入，請檢查檔名或語法。`));
      if (def && expanded.has(it.id)) body.appendChild(paramForm(def, rerender));
      return body;
    }, ids => { IndicatorEngine.setOrder(ids); rerender(); }));
    el.appendChild(h('div.settings-foot', [
      h('button.btn', { onclick: () => { if (confirm('把所有指標的開關、順序與參數恢復預設？')) { Store.reset('indicators'); U.bus.emit('indicators:changed', {}); rerender(); } } }, '全部恢復預設'),
    ]));
  }

  // 依參數定義自動產生表單
  function paramForm(def, rerender) {
    const vals = IndicatorEngine.getParams(def.id);
    const form = h('div.param-form');
    let group = null;
    for (const p of def.params) {
      if (p.group && p.group !== group) { group = p.group; form.appendChild(h('div.pgroup', group)); }
      let input;
      const commit = v => { const nv = IndicatorEngine.setParam(def.id, p.key, v); if (input && input.type !== 'checkbox' && String(nv) !== String(v)) input.value = nv; };
      if (p.type === 'bool') {
        input = h('input', { type: 'checkbox', checked: !!vals[p.key], onchange: e => commit(e.target.checked) });
      } else if (p.type === 'select') {
        input = h('select', { onchange: e => commit(e.target.value) }, (p.options || []).map(op => { const v = op.value ?? op; return h('option', { value: v, selected: v === vals[p.key] }, op.label ?? op); }));
      } else if (p.type === 'color') {
        input = h('input', { type: 'color', value: vals[p.key], oninput: U.debounce(e => commit(e.target.value), 120) });
      } else {
        input = h('input', { type: 'number', value: vals[p.key], min: p.min, max: p.max, step: p.step || (p.type === 'int' ? 1 : 'any'), onchange: e => commit(e.target.value) });
      }
      const range = p.type === 'int' || p.type === 'number' ? `預設 ${p.default}${p.min != null ? `，範圍 ${p.min}～${p.max ?? '∞'}` : ''}` : (p.type === 'color' || p.type === 'bool' || p.type === 'select' ? `預設 ${p.type === 'bool' ? (p.default ? '開' : '關') : p.default}` : '');
      form.appendChild(h('label.prow', [h('span.pl', p.label || p.key), input, h('span.pd', range), p.help ? h('span.ph', p.help) : null]));
    }
    form.appendChild(h('div.pactions', [h('button.btn.btn-sm', { onclick: () => { IndicatorEngine.resetParams(def.id); rerender(); } }, '此指標恢復預設參數')]));
    return form;
  }

  function renderPages(el, rerender) {
    const items = Pages.list();
    el.appendChild(h('p.hint', '勾選＝顯示在導覽列。調整順序會立刻反映在上方（手機版在下方）的分頁列。'));
    el.appendChild(sortableList(items, it => {
      const def = it.def;
      return h('div.sort-main', [h('div.sort-head', [
        h('label.chk', [h('input', { type: 'checkbox', checked: it.enabled, disabled: !it.loaded, onchange: e => { if (!Pages.setEnabled(it.id, e.target.checked)) { e.target.checked = true; alert('至少要保留一個頁面'); } } }),
          h('span', def ? `${def.icon} ${def.name}` : it.id)]),
        def && def.stage ? h('span.tag', def.stage) : null,
        !it.loaded ? h('span.tag.err', '載入失敗') : null,
      ])]);
    }, ids => { Pages.setOrder(ids); rerender(); }));
    el.appendChild(h('div.settings-foot', [
      h('button.btn', { onclick: () => { if (confirm('把頁面的開關與順序恢復預設？')) { Store.reset('pages'); U.bus.emit('pages:changed'); rerender(); } } }, '恢復預設'),
    ]));
  }

  window.SettingsPanel = { open };
})();
