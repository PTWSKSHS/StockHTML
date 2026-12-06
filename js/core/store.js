/* 使用者設定：存在瀏覽器 localStorage（清除瀏覽器資料就會回到預設） */
(function () {
  'use strict';
  const KEY = 'twstock.settings.v1';
  const DEFAULT = {
    layout: null,          // null = 依螢幕寬度自動判斷；'desktop' / 'mobile' = 使用者選過
    theme: 'dark',
    pages: { order: [], enabled: {} },
    indicators: { order: [], enabled: {}, params: {} },
    ui: {},                // 各頁面零碎狀態（例如上次看的股票）
    watch: {               // 自選股：4 組清單
      active: 0,
      lists: [1, 2, 3, 4].map(n => ({ name: '自選' + n, codes: [] })),
    },
  };

  let state;
  try { state = Object.assign(U.clone(DEFAULT), JSON.parse(localStorage.getItem(KEY) || '{}')); }
  catch (e) { state = U.clone(DEFAULT); }
  for (const k of ['pages', 'indicators', 'ui', 'watch']) state[k] = Object.assign(U.clone(DEFAULT[k]), state[k] || {});

  const save = U.debounce(() => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { console.warn(e); } }, 150);

  const Store = {
    get: () => state,
    set(path, value) {
      const keys = path.split('.'); let o = state;
      for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]] = o[keys[i]] || {};
      o[keys[keys.length - 1]] = value; save();
    },
    save,
    reset(section) {
      if (section) state[section] = U.clone(DEFAULT[section]); else state = U.clone(DEFAULT);
      save();
    },

    /* 依「manifest 預設」＋「使用者覆寫」排出最終清單
       items: [{id, enabled}]（manifest 順序）；section: 'pages' | 'indicators' */
    resolveList(section, items) {
      const s = state[section];
      const ids = items.map(i => i.id);
      const order = s.order.filter(id => ids.includes(id));
      for (const id of ids) if (!order.includes(id)) order.push(id); // manifest 新增的項目自動排到最後
      return order.map(id => {
        const item = items.find(i => i.id === id);
        const enabled = id in s.enabled ? !!s.enabled[id] : item.enabled !== false;
        return Object.assign({}, item, { enabled });
      });
    },
  };
  window.Store = Store;
})();
