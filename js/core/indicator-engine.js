/* 技術指標引擎
   每個指標是 indicators/ 底下一個檔案，呼叫 IndicatorEngine.register({...}) 註冊。
   - 個股頁用它畫圖（主圖疊加 overlay／副圖 pane／K 棒標記 marker）
   - 選股條件（階段 4）用 IndicatorEngine.compute(id, bars, params) 取得計算結果
   定義格式請看 indicators/_template.js */
(function () {
  'use strict';
  const defs = new Map();   // id → 定義
  let manifest = [];        // [{id, file, enabled}]

  function validate(def) {
    if (!def || !def.id) throw new Error('指標缺少 id');
    if (!['overlay', 'pane', 'marker'].includes(def.type)) throw new Error(`指標 ${def.id} 的 type 必須是 overlay / pane / marker`);
    if (typeof def.calc !== 'function') throw new Error(`指標 ${def.id} 缺少 calc 函式`);
    def.params = def.params || [];
    def.name = def.name || def.id;
    def.short = def.short || def.name;
  }

  // 依參數定義把值整理成合法範圍
  function sanitize(p, v) {
    switch (p.type) {
      case 'int': case 'number': {
        let n = Number(v); if (isNaN(n)) n = p.default;
        if (p.type === 'int') n = Math.round(n);
        if (p.min != null) n = Math.max(p.min, n);
        if (p.max != null) n = Math.min(p.max, n);
        return n;
      }
      case 'bool': return !!v;
      case 'select': return (p.options || []).some(o => (o.value ?? o) === v) ? v : p.default;
      case 'color': return /^#[0-9a-f]{3,8}$/i.test(v) ? v : p.default;
      default: return v ?? p.default;
    }
  }

  const IndicatorEngine = {
    register(def) { validate(def); defs.set(def.id, def); },
    setManifest(list) { manifest = list; },
    get(id) { return defs.get(id); },

    // 設定面板用：依使用者排序，含未成功載入的項目（loaded=false）
    list() {
      return Store.resolveList('indicators', manifest).map(m => Object.assign(m, { def: defs.get(m.id), loaded: defs.has(m.id) }));
    },
    // 個股頁用：已啟用且載入成功的定義（依排序）
    active() { return IndicatorEngine.list().filter(m => m.enabled && m.loaded).map(m => m.def); },

    defaults(id) { const d = defs.get(id); const o = {}; (d ? d.params : []).forEach(p => { o[p.key] = p.default; }); return o; },
    getParams(id) {
      const d = defs.get(id); if (!d) return {};
      const saved = Store.get().indicators.params[id] || {};
      const o = {};
      for (const p of d.params) o[p.key] = sanitize(p, p.key in saved ? saved[p.key] : p.default);
      return o;
    },
    setParam(id, key, value) {
      const d = defs.get(id); const p = d && d.params.find(x => x.key === key); if (!p) return;
      const all = Store.get().indicators.params; all[id] = all[id] || {};
      all[id][key] = sanitize(p, value); Store.save();
      U.bus.emit('indicators:changed', { id, key });
      return all[id][key];
    },
    resetParams(id) { delete Store.get().indicators.params[id]; Store.save(); U.bus.emit('indicators:changed', { id }); },
    setEnabled(id, on) { Store.get().indicators.enabled[id] = !!on; Store.save(); U.bus.emit('indicators:changed', { id }); },
    setOrder(ids) { Store.get().indicators.order = ids; Store.save(); U.bus.emit('indicators:changed', {}); },

    // 純計算（不畫圖）：選股條件會直接呼叫這個
    compute(id, bars, params) {
      const d = defs.get(id); if (!d) throw new Error('找不到指標：' + id);
      const p = Object.assign(IndicatorEngine.getParams(id), params || {});
      return d.calc(bars, p, TA);
    },
    sanitize,
  };
  window.IndicatorEngine = IndicatorEngine;
})();
