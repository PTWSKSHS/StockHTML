/* 畫圖工具：在 K 線主圖上畫趨勢線、水平線、方框、文字；可選取、拖曳、改大小、改顏色。
   每個圖形釘在「日期＋價格」上，縮放／平移時跟著 K 線走；日線、週線共用同一份。
   存在 Store.get().ui.drawings[股票代號]，所以「匯出全部設定」也會帶走。

   DrawLayer.attach({ wrap, chartEl, barHost, key, get }) → { redraw(), destroy() }
     wrap     圖表外框（相對定位），畫布會疊在上面
     barHost  工具列要放的位置
     key      存檔用的代號（例如 '2330'）
     get()    → { chart, candle, bars, weekly }（圖表重建後要能拿到新的） */
(function () {
  'use strict';
  const { h } = U;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs || {}) if (attrs[k] != null) e.setAttribute(k, attrs[k]); return e; };

  const TOOLS = [
    { id: 'select', icon: '↖', name: '選取／移動' },
    { id: 'trend', icon: '╱', name: '趨勢線（按住拖曳）' },
    { id: 'hline', icon: '━', name: '水平線（點一下）' },
    { id: 'rect', icon: '▭', name: '方框（按住拖曳）' },
    { id: 'text', icon: 'T', name: '文字（點一下）' },
  ];
  const DEF_COLOR = { trend: '#f59e0b', hline: '#60a5fa', rect: '#a78bfa', text: '#f8fafc' };
  const SWATCH = ['#ef4444', '#f59e0b', '#facc15', '#10b981', '#60a5fa', '#a78bfa', '#f472b6', '#f8fafc', '#94a3b8'];
  const NAMES = { trend: '趨勢線', hline: '水平線', rect: '方框', text: '文字' };

  // ---- 日期 ↔ K 棒位置（logical index）----
  const DAY = 86400000;
  const toD = s => Date.parse(s + 'T00:00:00Z');
  const fromD = ms => new Date(ms).toISOString().slice(0, 10);
  function addWeekdays(s, n) {           // 往後數 n 個平日（未來沒有 K 棒時用）
    let ms = toD(s);
    while (n > 0) { ms += DAY; const w = new Date(ms).getUTCDay(); if (w !== 0 && w !== 6) n--; }
    return fromD(ms);
  }
  function weekdaysBetween(a, b) {
    let n = 0, ms = toD(a); const end = toD(b);
    while (ms < end) { ms += DAY; const w = new Date(ms).getUTCDay(); if (w !== 0 && w !== 6) n++; }
    return n;
  }
  function dateToLogical(bars, weekly, d) {
    const n = bars.length; if (!n) return 0;
    if (d < bars[0].t) return 0;
    const last = bars[n - 1].t;
    if (d > last) {                        // 週線的最後一根代表整週：同一週內都算最後一根
      const wd = weekdaysBetween(last, d);
      return weekly ? n - 1 + Math.max(0, Math.round((wd - 4) / 5 + 0.49)) : n - 1 + wd;
    }
    let lo = 0, hi = n - 1;                // 找最後一根 t <= d
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (bars[m].t <= d) lo = m; else hi = m - 1; }
    return lo;
  }
  function logicalToDate(bars, weekly, L) {
    const n = bars.length; const i = Math.round(L);
    if (i < 0) return bars[0].t;
    if (i < n) return bars[i].t;
    return addWeekdays(bars[n - 1].t, (i - n + 1) * (weekly ? 5 : 1));
  }

  function attach({ wrap, chartEl, barHost, key, get }) {
    const ui = Store.get().ui;
    ui.drawings = ui.drawings || {};
    let shapes = ui.drawings[key] = ui.drawings[key] || [];
    let tool = 'select', selId = null, open = false, drag = null, raf = 0;
    const save = () => { if (shapes.length) ui.drawings[key] = shapes; else delete ui.drawings[key]; Store.save(); };
    const uid = () => 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

    // ---- 畫布 ----
    const root = svg('svg', { class: 'draw-svg' });
    const clip = svg('clipPath', { id: 'dclip-' + Math.random().toString(36).slice(2) });
    const clipRect = svg('rect', { x: 0, y: 0, width: 0, height: 0 });
    clip.appendChild(clipRect);
    const defs = svg('defs'); defs.appendChild(clip); root.appendChild(defs);
    const g = svg('g', { 'clip-path': `url(#${clip.id})` });
    root.appendChild(g);
    wrap.appendChild(root);

    // ---- 工具列 ----
    const toolBtns = {};
    const toggle = h('button.btn.btn-sm.draw-toggle', { title: '畫線、方框、文字', onclick: () => setOpen(!open) });
    const toolsEl = h('div.draw-tools', TOOLS.map(t => (toolBtns[t.id] = h('button.dt-btn', { title: t.name, onclick: () => setTool(t.id) }, t.icon))));
    const props = h('div.draw-props');
    const clearBtn = h('button.btn.btn-xs.draw-clear', {
      onclick: () => { if (shapes.length && confirm(`清除這檔股票的全部 ${shapes.length} 個畫線？`)) { shapes.length = 0; selId = null; save(); paintProps(); redraw(); } },
    }, '🗑 全部清除');
    const bar = h('div.draw-bar', [toggle, toolsEl, clearBtn, props]);
    barHost.appendChild(bar);

    function setOpen(v) {
      open = v; bar.classList.toggle('open', open);
      toggle.textContent = open ? '✏️ 畫圖中（點這裡收起）' : `✏️ 畫圖${shapes.length ? `（${shapes.length}）` : ''}`;
      if (!open) setTool('select'); else paintTools();
    }
    function setTool(t) { tool = t; paintTools(); root.classList.toggle('drawing', tool !== 'select'); }
    function paintTools() { for (const id in toolBtns) toolBtns[id].classList.toggle('on', id === tool); }

    // ---- 座標換算 ----
    function ctx() {
      const c = get(); if (!c || !c.chart) return null;
      const ts = c.chart.timeScale();
      const w = ts.width(); const ph = c.chart.panes()[0].getHeight();
      return {
        ...c, w, ph,
        x: t => ts.logicalToCoordinate(dateToLogical(c.bars, c.weekly, t)),
        y: p => c.candle.priceToCoordinate(p),
        t: x => logicalToDate(c.bars, c.weekly, ts.coordinateToLogical(x)),
        p: y => c.candle.coordinateToPrice(y),
      };
    }
    const fmt = v => (v == null ? '' : v >= 100 ? v.toFixed(1) : v.toFixed(2));

    // ---- 繪製 ----
    function redraw() {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(paint);
    }
    function paint() {
      const c = ctx();
      g.innerHTML = '';
      if (!c) return;
      root.setAttribute('width', c.w); root.setAttribute('height', c.ph);
      root.style.width = c.w + 'px'; root.style.height = c.ph + 'px';
      clipRect.setAttribute('width', c.w); clipRect.setAttribute('height', c.ph);
      for (const s of shapes) drawShape(c, s);
      if (!open) toggle.textContent = `✏️ 畫圖${shapes.length ? `（${shapes.length}）` : ''}`;
    }
    function drawShape(c, s) {
      const sel = s.id === selId;
      const grp = svg('g', { class: 'dshape' + (sel ? ' sel' : ''), 'data-id': s.id });
      const dash = s.dash ? '6 4' : null;
      const w = s.w || 2;
      const handles = [];
      if (s.type === 'trend') {
        let x1 = c.x(s.a.t), y1 = c.y(s.a.p), x2 = c.x(s.b.t), y2 = c.y(s.b.p);
        if ([x1, y1, x2, y2].some(v => v == null)) return;
        let ex = x2, ey = y2;
        if (s.ext && x2 !== x1) { ex = x2 > x1 ? c.w : 0; ey = y1 + (y2 - y1) * (ex - x1) / (x2 - x1); }
        grp.appendChild(svg('line', { x1, y1, x2: ex, y2: ey, class: 'hit' }));
        grp.appendChild(svg('line', { x1, y1, x2: ex, y2: ey, stroke: s.color, 'stroke-width': w, 'stroke-dasharray': dash, 'stroke-linecap': 'round' }));
        handles.push(['a', x1, y1], ['b', x2, y2]);
      } else if (s.type === 'hline') {
        const y = c.y(s.a.p); if (y == null) return;
        grp.appendChild(svg('line', { x1: 0, y1: y, x2: c.w, y2: y, class: 'hit' }));
        grp.appendChild(svg('line', { x1: 0, y1: y, x2: c.w, y2: y, stroke: s.color, 'stroke-width': w, 'stroke-dasharray': dash }));
        const lbl = svg('text', { x: c.w - 4, y: y - 4, fill: s.color, 'text-anchor': 'end', class: 'dlabel' });
        lbl.textContent = fmt(s.a.p) + (s.label ? '  ' + s.label : '');
        grp.appendChild(lbl);
        handles.push(['a', Math.min(c.w - 20, Math.max(20, c.w * 0.5)), y]);
      } else if (s.type === 'rect') {
        const x1 = c.x(s.a.t), y1 = c.y(s.a.p), x2 = c.x(s.b.t), y2 = c.y(s.b.p);
        if ([x1, y1, x2, y2].some(v => v == null)) return;
        const x = Math.min(x1, x2), y = Math.min(y1, y2), rw = Math.abs(x2 - x1), rh = Math.abs(y2 - y1);
        grp.appendChild(svg('rect', { x, y, width: rw, height: rh, fill: s.color, 'fill-opacity': s.fill ?? 0.15, stroke: s.color, 'stroke-width': w, 'stroke-dasharray': dash, class: 'body' }));
        handles.push(['a', x1, y1], ['b', x2, y2], ['ab', x1, y2], ['ba', x2, y1]);
      } else if (s.type === 'text') {
        const x = c.x(s.a.t), y = c.y(s.a.p); if (x == null || y == null) return;
        const size = s.size || 14;
        const lines = String(s.text || '').split('\n');
        const tx = svg('text', { x, y, fill: s.color, 'font-size': size, 'font-weight': 600, class: 'dtext body' });
        lines.forEach((ln, i) => { const sp = svg('tspan', { x, dy: i ? size * 1.25 : 0 }); sp.textContent = ln; tx.appendChild(sp); });
        grp.appendChild(tx);
        handles.push(['a', x, y]);
        requestAnimationFrame(() => {   // 文字後面加半透明底，比較好讀，也比較好點
          try { const b = tx.getBBox(); const bg = svg('rect', { x: b.x - 4, y: b.y - 2, width: b.width + 8, height: b.height + 4, rx: 3, class: 'dtext-bg' }); grp.insertBefore(bg, tx); } catch (e) { /* 不在畫面上 */ }
        });
      }
      if (sel) for (const [k, hx, hy] of handles) {
        grp.appendChild(svg('circle', { cx: hx, cy: hy, r: 12, class: 'hhit', 'data-h': k }));
        grp.appendChild(svg('circle', { cx: hx, cy: hy, r: 5, class: 'handle', stroke: s.color, 'data-h': k }));
      }
      g.appendChild(grp);
    }

    // ---- 選取後的屬性列 ----
    function paintProps() {
      props.innerHTML = '';
      const s = shapes.find(x => x.id === selId);
      bar.classList.toggle('has-sel', !!s);
      if (!s) return;
      const set = (k, v) => { s[k] = v; save(); redraw(); paintProps(); };
      const items = [h('span.dp-name', NAMES[s.type])];
      items.push(h('span.dp-sw', SWATCH.map(col => h('button.sw' + (s.color === col ? '.on' : ''), { style: { background: col }, title: col, onclick: () => set('color', col) }))));
      items.push(h('input.dp-color', { type: 'color', value: s.color, title: '自訂顏色', oninput: e => { s.color = e.target.value; save(); redraw(); } }));
      if (s.type !== 'text') {
        items.push(h('select.inp.dp-sel', { title: '線條粗細', onchange: e => set('w', +e.target.value) }, [1, 2, 3, 4, 6].map(v => h('option', { value: v, selected: (s.w || 2) === v }, `粗 ${v}`))));
        items.push(h('select.inp.dp-sel', { title: '線條樣式', onchange: e => set('dash', e.target.value === '1') }, [h('option', { value: '0', selected: !s.dash }, '實線'), h('option', { value: '1', selected: !!s.dash }, '虛線')]));
      }
      if (s.type === 'trend') items.push(h('label.dp-chk', [h('input', { type: 'checkbox', checked: !!s.ext, onchange: e => set('ext', e.target.checked) }), '向右延伸']));
      if (s.type === 'rect') items.push(h('select.inp.dp-sel', { title: '底色濃淡', onchange: e => set('fill', +e.target.value) }, [0, 0.08, 0.15, 0.25, 0.4].map(v => h('option', { value: v, selected: (s.fill ?? 0.15) === v }, v ? `底色 ${Math.round(v * 100)}%` : '無底色'))));
      if (s.type === 'hline') items.push(h('button.btn.btn-xs', { onclick: () => { const t = prompt('水平線旁邊的說明（例如：壓力、停損），空白＝不顯示', s.label || ''); if (t != null) set('label', t.trim().slice(0, 20)); } }, '✎ 說明'));
      if (s.type === 'text') {
        items.push(h('select.inp.dp-sel', { title: '文字大小', onchange: e => set('size', +e.target.value) }, [11, 13, 14, 16, 20, 24, 32].map(v => h('option', { value: v, selected: (s.size || 14) === v }, `字 ${v}`))));
        items.push(h('button.btn.btn-xs', { onclick: () => { const t = prompt('修改文字（可用 \\n 換行）', s.text); if (t != null && t.trim()) set('text', t.replace(/\\n/g, '\n').slice(0, 200)); } }, '✎ 改文字'));
      }
      items.push(h('button.btn.btn-xs.dp-del', { onclick: () => { shapes.splice(shapes.indexOf(s), 1); selId = null; save(); paintProps(); redraw(); } }, '🗑 刪除'));
      U.append(props, items);
    }
    function select(id) { selId = id; paintProps(); redraw(); }

    // ---- 滑鼠／手指操作 ----
    const pt = e => { const r = root.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    function onDown(e) {
      const c = ctx(); if (!c) return;
      const { x, y } = pt(e);
      if (tool !== 'select') {                       // 新增圖形
        e.preventDefault(); e.stopPropagation();
        const a = { t: c.t(x), p: c.p(y) };
        if (a.p == null) return;
        const base = { id: uid(), type: tool, color: DEF_COLOR[tool], w: 2 };
        if (tool === 'hline') { shapes.push({ ...base, a }); finish(base.id); return; }
        if (tool === 'text') {
          const t = prompt('輸入文字（可用 \\n 換行）', '');
          if (t && t.trim()) { shapes.push({ ...base, a, text: t.replace(/\\n/g, '\n').slice(0, 200), size: 14 }); finish(base.id); } else setTool('select');
          return;
        }
        const s = { ...base, a, b: { ...a }, ...(tool === 'rect' ? { fill: 0.15 } : {}) };
        shapes.push(s); selId = s.id;
        drag = { mode: 'create', s, ax: x, ay: y };
        root.classList.add('dragging'); try { root.setPointerCapture(e.pointerId); } catch (er) { /* 沒有可擷取的指標 */ }
        redraw();
        return;
      }
      const tgt = e.target;
      const grp = tgt.closest && tgt.closest('.dshape');
      if (!grp) { if (selId) select(null); return; }
      e.preventDefault(); e.stopPropagation();
      const s = shapes.find(z => z.id === grp.getAttribute('data-id')); if (!s) return;
      if (s.id !== selId) select(s.id);
      const hk = tgt.getAttribute('data-h');
      drag = { mode: hk ? 'handle' : 'move', hk, s, x0: x, y0: y, orig: JSON.parse(JSON.stringify(s)), moved: false };
      root.classList.add('dragging'); try { root.setPointerCapture(e.pointerId); } catch (er) { /* 沒有可擷取的指標 */ }
    }
    function onMove(e) {
      if (!drag) return;
      e.preventDefault();
      const c = ctx(); if (!c) return;
      const { x, y } = pt(e);
      const s = drag.s;
      if (drag.mode === 'create') { s.b = { t: c.t(x), p: c.p(y) }; redraw(); return; }
      drag.moved = true;
      if (drag.mode === 'handle') {
        const np = { t: c.t(x), p: c.p(y) };
        if (drag.hk === 'a' || drag.hk === 'b') s[drag.hk] = s.type === 'hline' ? { t: s.a.t, p: np.p } : np;
        else if (drag.hk === 'ab') { s.a = { t: np.t, p: s.a.p }; s.b = { t: s.b.t, p: np.p }; }
        else if (drag.hk === 'ba') { s.b = { t: np.t, p: s.b.p }; s.a = { t: s.a.t, p: np.p }; }
      } else {                                       // 整個移動：用 K 棒位置差與價格差
        const ts = c.chart.timeScale();
        const dL = Math.round(ts.coordinateToLogical(x) - ts.coordinateToLogical(drag.x0));
        const dP = c.p(y) - c.p(drag.y0);
        for (const k of ['a', 'b']) if (drag.orig[k]) {
          const L = dateToLogical(c.bars, c.weekly, drag.orig[k].t) + dL;
          s[k] = { t: s.type === 'hline' ? drag.orig[k].t : logicalToDate(c.bars, c.weekly, L), p: drag.orig[k].p + dP };
        }
      }
      redraw();
    }
    function onUp(e) {
      if (!drag) return;
      try { root.releasePointerCapture(e.pointerId); } catch (er) { /* 已放開 */ }
      const d = drag; drag = null; root.classList.remove('dragging');
      if (d.mode === 'create') {
        const c = ctx();
        const tooSmall = c && Math.hypot((c.x(d.s.b.t) || 0) - (c.x(d.s.a.t) || 0), (c.y(d.s.b.p) || 0) - (c.y(d.s.a.p) || 0)) < 6;
        if (tooSmall) { shapes.splice(shapes.indexOf(d.s), 1); selId = null; redraw(); paintProps(); return; }   // 只是點一下，不算
        finish(d.s.id); return;
      }
      if (d.moved) save();
    }
    function finish(id) { save(); setTool('select'); select(id); }

    root.addEventListener('pointerdown', onDown);
    const onChartDown = () => { if (selId && !drag) select(null); };   // 點圖表空白處 → 取消選取
    chartEl.addEventListener('pointerdown', onChartDown);
    root.addEventListener('pointermove', onMove);
    root.addEventListener('pointerup', onUp);
    root.addEventListener('pointercancel', onUp);
    const onKey = e => {
      if (/INPUT|TEXTAREA|SELECT/.test((e.target.tagName || ''))) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selId) { const i = shapes.findIndex(s => s.id === selId); if (i >= 0) { shapes.splice(i, 1); selId = null; save(); paintProps(); redraw(); e.preventDefault(); } }
      else if (e.key === 'Escape') { setTool('select'); select(null); }
    };
    document.addEventListener('keydown', onKey);
    // 圖表縮放、拖曳、改刻度時重畫
    const kick = () => redraw();
    ['pointermove', 'pointerup', 'wheel', 'touchmove', 'touchend'].forEach(ev => chartEl.addEventListener(ev, kick, { passive: true }));
    const ro = new ResizeObserver(kick); ro.observe(chartEl);
    let subChart = null;
    function hook() {                                // 圖表重建後重新掛上
      const c = get(); if (!c || !c.chart || c.chart === subChart) return;
      subChart = c.chart;
      c.chart.timeScale().subscribeVisibleLogicalRangeChange(kick);
      c.chart.timeScale().subscribeSizeChange(kick);
    }

    setOpen(false);
    return {
      redraw() { hook(); redraw(); },
      destroy() {
        cancelAnimationFrame(raf); ro.disconnect(); document.removeEventListener('keydown', onKey); chartEl.removeEventListener('pointerdown', onChartDown);
        ['pointermove', 'pointerup', 'wheel', 'touchmove', 'touchend'].forEach(ev => chartEl.removeEventListener(ev, kick));
        root.remove(); bar.remove();
      },
    };
  }

  window.DrawLayer = { attach, _t: { dateToLogical, logicalToDate } };
})();
