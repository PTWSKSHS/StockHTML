/* 共用小工具：DOM 產生、數字格式、漲跌顏色、事件匯流排 */
(function () {
  'use strict';

  // 建立 DOM：h('div.card#id', {onclick:fn, title:'x'}, [子元素或文字])
  function h(sel, attrs, children) {
    if (Array.isArray(attrs) || typeof attrs === 'string' || attrs instanceof Node) { children = attrs; attrs = null; }
    const m = sel.match(/^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i);
    const el = document.createElement((m && m[1]) || 'div');
    if (m && m[2]) m[2].replace(/([.#])([\w-]+)/g, (_, t, v) => { if (t === '.') el.classList.add(v); else el.id = v; });
    if (attrs) {
      for (const k in attrs) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k === 'html') el.innerHTML = v;
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else if (k in el && typeof v !== 'string') el[k] = v;
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    append(el, children);
    return el;
  }
  function append(el, children) {
    if (children == null || children === false) return;
    if (!Array.isArray(children)) children = [children];
    for (const c of children) {
      if (c == null || c === false) continue;
      if (Array.isArray(c)) append(el, c);
      else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
    }
  }

  // 數字格式
  function num(v, d = 0) {
    if (v == null || isNaN(v)) return '—';
    return Number(v).toLocaleString('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function signed(v, d = 0) {
    if (v == null || isNaN(v)) return '—';
    return (v > 0 ? '+' : '') + num(v, d);
  }
  function pct(v, d = 2) {
    if (v == null || isNaN(v)) return '—';
    return (v > 0 ? '+' : '') + Number(v).toFixed(d) + '%';
  }
  // 大數字縮寫（張數）：12345 → 1.2萬
  function short(v) {
    if (v == null || isNaN(v)) return '—';
    const a = Math.abs(v);
    if (a >= 1e8) return (v / 1e8).toFixed(1) + '億';
    if (a >= 1e4) return (v / 1e4).toFixed(1) + '萬';
    return num(v);
  }
  // 紅漲綠跌：回傳 class 名稱
  function updown(v) { return v > 0 ? 'up' : v < 0 ? 'down' : 'flat'; }

  // 簡易事件匯流排
  const handlers = {};
  const bus = {
    on(name, fn) { (handlers[name] = handlers[name] || []).push(fn); return () => bus.off(name, fn); },
    off(name, fn) { handlers[name] = (handlers[name] || []).filter(f => f !== fn); },
    emit(name, payload) { (handlers[name] || []).slice().forEach(f => { try { f(payload); } catch (e) { console.error(e); } }); },
  };

  // 讀 CSS 變數（圖表配色用）
  function cssVar(name) { return getComputedStyle(document.body).getPropertyValue(name).trim(); }

  // 動態載入 script，回傳 Promise
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src + (window.APP_VERSION ? (src.includes('?') ? '&' : '?') + 'v=' + window.APP_VERSION : ''); s.onload = () => resolve(src); s.onerror = () => reject(new Error('載入失敗：' + src));
      document.head.appendChild(s);
    });
  }

  function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  window.U = { h, append, num, signed, pct, short, updown, bus, cssVar, loadScript, debounce, clone };
})();
