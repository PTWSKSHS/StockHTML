/* 主程式：版面／主題、讀 manifest、載入頁面與指標檔、導覽與路由
   新增頁面或指標「不需要」改這個檔案，只要放檔案＋在 manifest 加一行。 */
(function () {
  'use strict';
  const { h, bus } = U;
  const navEl = document.getElementById('nav');
  const pageEl = document.getElementById('page');
  let current = null;        // { id, def }
  const loadErrors = [];

  const App = {
    layout: 'desktop',
    loadErrors,

    /* ---------- 版面：電腦版／手機版 ---------- */
    applyLayout() {
      const saved = Store.get().layout;
      App.layout = saved || (window.innerWidth < 768 ? 'mobile' : 'desktop');
      document.body.classList.toggle('layout-mobile', App.layout === 'mobile');
      document.body.classList.toggle('layout-desktop', App.layout === 'desktop');
      document.getElementById('btn-layout').textContent = App.layout === 'mobile' ? '🖥 電腦版' : '📱 手機版';
    },
    toggleLayout() {
      Store.set('layout', App.layout === 'mobile' ? 'desktop' : 'mobile');
      App.applyLayout(); bus.emit('layout:changed', App.layout); App.rerender();
    },

    /* ---------- 主題：深色／淺色 ---------- */
    applyTheme() {
      const t = Store.get().theme || 'dark';
      document.body.classList.toggle('theme-dark', t === 'dark');
      document.body.classList.toggle('theme-light', t === 'light');
      document.getElementById('btn-theme').textContent = t === 'dark' ? '☀️' : '🌙';
    },
    toggleTheme() {
      Store.set('theme', Store.get().theme === 'light' ? 'dark' : 'light');
      App.applyTheme(); bus.emit('theme:changed'); App.rerender();
    },

    /* ---------- 導覽列 ---------- */
    renderNav() {
      navEl.innerHTML = '';
      const topEl = document.getElementById('top-pages');
      if (topEl) topEl.innerHTML = '';
      for (const m of Pages.active()) {
        const on = current && current.id === m.id;
        if (m.place === 'top' && topEl) {          // manifest 寫 "place": "top" 的頁面放右上角按鈕列
          topEl.appendChild(h('a.btn.btn-ghost' + (on ? '.active' : ''), { href: '#/' + m.id, title: m.def.name }, [h('span', m.def.icon), h('span.tx', m.def.name)]));
          continue;
        }
        const a = h('a.tab', { href: '#/' + m.id, dataset: { id: m.id } }, [h('span.ic', m.def.icon), h('span.tx', m.def.name)]);
        if (on) a.classList.add('active');
        navEl.appendChild(a);
      }
    },

    /* ---------- 路由：#/頁面id?參數=值 ---------- */
    parseHash() {
      const raw = location.hash.replace(/^#\/?/, '');
      const [id, qs] = raw.split('?');
      const params = Object.fromEntries(new URLSearchParams(qs || ''));
      return { id, params };
    },
    navigate(id, params) {
      const qs = params ? '?' + new URLSearchParams(params).toString() : '';
      const target = '#/' + id + qs;
      if (location.hash === target) App.route(); else location.hash = target;
    },
    async route() {
      let { id, params } = App.parseHash();
      const active = Pages.active();
      if (!active.length) { pageEl.innerHTML = ''; pageEl.appendChild(h('div.empty', '沒有啟用任何頁面，請到「設定 → 頁面」開啟。')); return; }
      let m = active.find(x => x.id === id);
      if (!m) { m = active[0]; history.replaceState(null, '', '#/' + m.id); params = {}; }
      if (window.Modal) Modal.closeAll();
      if (current && current.def.destroy) { try { current.def.destroy(); } catch (e) { console.error(e); } }
      current = { id: m.id, def: m.def, params };
      App.renderNav();
      const activeTab = navEl.querySelector('.tab.active'); if (activeTab) activeTab.scrollIntoView({ block: 'nearest', inline: 'center' });

      pageEl.innerHTML = '';
      pageEl.appendChild(h('div.loading', '資料讀取中…'));
      try {
        const data = await Data.getAll(m.def.data);
        if (!current || current.id !== m.id) return; // 讀資料期間使用者已切到別頁
        pageEl.innerHTML = '';
        await m.def.render(pageEl, { data, params, layout: App.layout, navigate: App.navigate });
      } catch (e) {
        console.error(e);
        pageEl.innerHTML = '';
        pageEl.appendChild(h('div.error-box', [h('b', '這個頁面發生錯誤'), h('div', String(e.message || e))]));
      }
    },
    rerender() { App.route(); },

    /* ---------- 啟動 ---------- */
    async boot() {
      App.applyTheme(); App.applyLayout();
      document.getElementById('btn-layout').onclick = App.toggleLayout;
      document.getElementById('btn-theme').onclick = App.toggleTheme;
      document.getElementById('btn-settings').onclick = () => SettingsPanel.open();

      if (location.protocol === 'file:') {
        pageEl.appendChild(h('div.error-box', [
          h('b', '請用本機伺服器開啟'),
          h('div', '直接雙擊 index.html 時，瀏覽器會擋住讀取 JSON。請雙擊專案資料夾裡的「start-server.bat」，再用瀏覽器開 http://localhost:8000'),
        ]));
        return;
      }

      const [pm, im, sm] = await Promise.all([
        fetch('pages/manifest.json', { cache: 'no-cache' }).then(r => r.json()),
        fetch('indicators/manifest.json', { cache: 'no-cache' }).then(r => r.json()),
        fetch('screener/manifest.json', { cache: 'no-cache' }).then(r => r.json()).catch(() => ({ files: [] })),
      ]);
      // 標題下方顯示最新資料日期（讀 data/status.json）
      Data.get('status.json').then(s => {
        const d = s.jobs && s.jobs.daily && s.jobs.daily.dataDate;
        document.getElementById('data-mode').textContent = d ? `資料日期 ${d.replace(/-/g, '/')}` : '尚無資料';
      }).catch(() => { document.getElementById('data-mode').textContent = '尚無資料（請先執行 Python 更新）'; });
      pm.pages = pm.pages.filter(p => !p.genie || window.GENIE);   // genie＝true 的頁面只有 GENIE 版有
      Pages.setManifest(pm.pages);
      IndicatorEngine.setManifest(im.indicators);
      ScreenerEngine.setManifest(sm.files);

      // 指標共用工具（manifest 的 helpers）要先載入，指標檔才用得到
      await Promise.all((im.helpers || []).map(f => U.loadScript('indicators/' + f).catch(e => loadErrors.push({ kind: '指標工具', id: f, error: e.message }))));
      // 依 manifest 載入檔案；單一檔案壞掉不影響其他
      const jobs = [
        ...pm.pages.map(p => U.loadScript('pages/' + p.file).catch(e => loadErrors.push({ kind: '頁面', id: p.id, error: e.message }))),
        ...im.indicators.map(p => U.loadScript('indicators/' + p.file).catch(e => loadErrors.push({ kind: '指標', id: p.id, error: e.message }))),
        ...sm.files.filter(f => f.enabled !== false).map(f => U.loadScript('screener/' + f.file).catch(e => loadErrors.push({ kind: '選股條件', id: f.file, error: e.message }))),
      ];
      await Promise.all(jobs);
      if (loadErrors.length) console.warn('部分檔案載入失敗', loadErrors);

      window.addEventListener('hashchange', App.route);
      // 導覽列只有一列：放不下時，滑鼠滾輪上下滾 → 導覽列左右捲
      navEl.addEventListener('wheel', e => {
        if (navEl.scrollWidth <= navEl.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
        navEl.scrollLeft += e.deltaY; e.preventDefault();
      }, { passive: false });
      bus.on('pages:changed', () => { App.renderNav(); if (!Pages.active().some(m => current && m.id === current.id)) App.route(); });
      // 沒有手動選過版面時，視窗寬度改變就自動切換
      window.addEventListener('resize', U.debounce(() => {
        if (Store.get().layout) return;
        const before = App.layout; App.applyLayout();
        if (before !== App.layout) { bus.emit('layout:changed', App.layout); App.rerender(); }
      }, 300));
      App.route();
    },
  };
  window.App = App;
  // 頁面檔註冊時呼叫的捷徑
  window.registerPage = Pages.register;
  window.registerIndicator = IndicatorEngine.register;
  window.registerCondition = ScreenerEngine.register;

  App.boot().catch(e => {
    console.error(e);
    pageEl.innerHTML = '';
    pageEl.appendChild(h('div.error-box', [h('b', '啟動失敗'), h('div', String(e.message || e))]));
  });
})();
