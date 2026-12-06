/* 頁面註冊中心
   每個頁面是 pages/ 底下一個檔案，呼叫 Pages.register({...}) 註冊。
   格式：
   Pages.register({
     id: 'stock',               // 唯一代號，也是網址 #/stock
     name: '個股',              // 導覽列顯示名稱
     icon: '🔍',
     data: ['sample/stocks.json'],   // 需要的資料檔（相對 data/），進頁前會先讀好
     render(el, ctx) {...},     // 畫頁面；ctx.data[檔名] 取資料、ctx.params 取網址參數
     destroy() {...}            // （可選）離開頁面時清理，例如移除圖表
   }); */
(function () {
  'use strict';
  const defs = new Map();
  let manifest = [];

  const Pages = {
    register(def) {
      if (!def || !def.id) throw new Error('頁面缺少 id');
      if (typeof def.render !== 'function') throw new Error(`頁面 ${def.id} 缺少 render 函式`);
      def.name = def.name || def.id; def.icon = def.icon || '📄'; def.data = def.data || [];
      defs.set(def.id, def);
    },
    setManifest(list) { manifest = list; },
    get(id) { return defs.get(id); },
    list() { return Store.resolveList('pages', manifest).map(m => Object.assign(m, { def: defs.get(m.id), loaded: defs.has(m.id) })); },
    active() { return Pages.list().filter(m => m.enabled && m.loaded); },
    setEnabled(id, on) {
      // 至少保留一個頁面
      if (!on && Pages.active().filter(m => m.id !== id).length === 0) return false;
      Store.get().pages.enabled[id] = !!on; Store.save(); U.bus.emit('pages:changed'); return true;
    },
    setOrder(ids) { Store.get().pages.order = ids; Store.save(); U.bus.emit('pages:changed'); },

    // 尚未製作的頁面用的佔位畫面
    placeholder(el, def, plan) {
      const { h } = U;
      el.appendChild(h('h2.page-title', `${def.icon} ${def.name}`));
      el.appendChild(h('div.card.placeholder', [
        h('div.ph-big', def.icon),
        h('div.ph-name', def.name),
        h('div.ph-stage', `此頁將於「${def.stage || '後續階段'}」製作`),
        plan && plan.length ? h('ul.ph-plan', plan.map(t => h('li', t))) : null,
      ]));
    },
  };
  window.Pages = Pages;
})();
