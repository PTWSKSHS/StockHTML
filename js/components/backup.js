/* 設定備份：把自選股（或全部設定）存成 JSON 檔，之後再匯入。
   Backup.exportDialog()            選擇匯出範圍 → 下載 .json
   Backup.importDialog(byCode)      選檔案 → 預覽內容 → 取代或合併
   檔案格式：{ app:'台股看盤', type:'watch'|'all', version:1, exportedAt, watch:{active,lists}, settings? } */
(function () {
  'use strict';
  const { h } = U;
  const APP = '台股看盤';
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  function download(name, obj) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  function exportDialog() {
    const st = Store.get();
    const nCodes = st.watch.lists.reduce((s, l) => s + l.codes.length, 0);
    const nStrat = ((st.ui && st.ui.strategies) || []).length;
    let scope = 'watch';
    const opt = (v, title, sub) => h('label.bk-opt', [
      h('input', { type: 'radio', name: 'bk-scope', checked: v === scope, onchange: () => { scope = v; } }),
      h('span', [h('b', title), h('small', sub)]),
    ]);
    const m = Modal.open({
      title: '💾 匯出設定（存成 JSON 檔）',
      body: [
        opt('watch', '只匯出自選股', `4 組清單，共 ${nCodes} 檔`),
        opt('all', '匯出全部設定', `自選股＋我的策略（${nStrat} 個）＋指標參數＋頁面排列＋外觀`),
        h('p.note', '檔案會存到「下載」資料夾。換手機或電腦時，在新裝置按「📂 匯入 JSON」選這個檔案就能還原。'),
        h('div.bk-actions', [
          h('button.btn.btn-primary', {
            onclick: () => {
              const out = { app: APP, type: scope, version: 1, exportedAt: new Date().toISOString(), watch: U.clone(st.watch) };
              if (scope === 'all') out.settings = U.clone(st);
              download(`台股看盤-${scope === 'all' ? '全部設定' : '自選股'}-${today()}.json`, out);
              m.close();
            },
          }, '⬇ 下載'),
        ]),
      ],
    });
  }

  // 讀檔並檢查格式；也接受舊版直接存整份設定的檔案
  function parse(text) {
    let j;
    try { j = JSON.parse(text); } catch (e) { throw new Error('這不是 JSON 檔，或檔案內容損壞'); }
    const watch = j && (j.watch || (j.settings && j.settings.watch));
    if (!watch || !Array.isArray(watch.lists)) throw new Error('檔案裡找不到自選股資料（不是本網站匯出的檔案？）');
    const lists = watch.lists.slice(0, 4).map((l, i) => ({
      name: String((l && l.name) || '自選' + (i + 1)).slice(0, 12),
      codes: [...new Set(((l && l.codes) || []).map(c => String(c).trim().toUpperCase()).filter(Boolean))],
    }));
    while (lists.length < 4) lists.push({ name: '自選' + (lists.length + 1), codes: [] });
    const settings = j.settings && typeof j.settings === 'object' ? j.settings : null;
    return { lists, active: Math.min(3, Math.max(0, watch.active | 0)), settings, exportedAt: j.exportedAt };
  }

  function importDialog(byCode) {
    const file = h('input', { type: 'file', accept: '.json,application/json', style: 'display:none' });
    document.body.appendChild(file);
    file.onchange = () => {
      const f = file.files[0]; file.remove();
      if (!f) return;
      const rd = new FileReader();
      rd.onload = () => {
        let d;
        try { d = parse(rd.result); } catch (e) { alert('無法匯入：' + e.message); return; }
        preview(d, byCode, f.name);
      };
      rd.readAsText(f, 'utf-8');
    };
    file.click();
  }

  function preview(d, byCode, fname) {
    const known = c => !byCode || byCode.has(c);
    let mode = 'replace', restoreAll = !!d.settings;
    const cur = Watch.lists();
    const rows = d.lists.map((l, i) => {
      const bad = l.codes.filter(c => !known(c));
      return h('tr', [h('td.l', l.name), h('td', String(l.codes.length - bad.length)),
        h('td.l.muted', bad.length ? `找不到 ${bad.length} 檔：${bad.join(' ')}` : ''), h('td.l.muted', `目前：${cur[i].name} ${cur[i].codes.length} 檔`)]);
    });
    const nStrat = d.settings && d.settings.ui && Array.isArray(d.settings.ui.strategies) ? d.settings.ui.strategies.length : 0;
    const radio = (v, t) => h('label.bk-opt.inline', [h('input', { type: 'radio', name: 'bk-mode', checked: v === mode, onchange: () => { mode = v; } }), h('span', t)]);
    const m = Modal.open({
      title: '📂 匯入設定',
      wide: true,
      body: [
        h('p', [`檔案：${fname}`, d.exportedAt ? `（${d.exportedAt.slice(0, 10)} 匯出）` : '']),
        h('div.table-wrap', h('table.tbl.bk-tbl', [h('thead', h('tr', [h('th.l', '清單'), h('th', '檔數'), h('th.l', ''), h('th.l', '')])), h('tbody', rows)])),
        h('div.bk-modes', [radio('replace', '取代：4 組清單換成檔案裡的'), radio('merge', '合併：保留目前的，只把檔案裡沒有的代號加進來')]),
        d.settings ? h('label.bk-opt', [
          h('input', { type: 'checkbox', checked: restoreAll, onchange: e => { restoreAll = e.target.checked; } }),
          h('span', [h('b', '同時還原其他設定'), h('small', `我的策略（${nStrat} 個）、指標參數、頁面排列、外觀；會取代目前這些設定`)]),
        ]) : null,
        h('div.bk-actions', [
          h('button.btn', { onclick: () => m.close() }, '取消'),
          h('button.btn.btn-primary', { onclick: () => { apply(d, mode, restoreAll, known); m.close(); } }, '匯入'),
        ]),
      ],
    });
  }

  function apply(d, mode, restoreAll, known) {
    const st = Store.get();
    if (restoreAll && d.settings) {
      // 其他設定整份換掉（自選股另外依「取代／合併」處理）
      const keep = st.watch;
      for (const k of Object.keys(st)) delete st[k];
      Object.assign(st, U.clone(d.settings));
      for (const k of ['pages', 'indicators', 'ui']) st[k] = st[k] && typeof st[k] === 'object' ? st[k] : {};
      st.pages = Object.assign({ order: [], enabled: {} }, st.pages);
      st.indicators = Object.assign({ order: [], enabled: {}, params: {} }, st.indicators);
      st.watch = keep;
    }
    const lists = d.lists.map(l => ({ name: l.name, codes: l.codes.filter(known) }));
    if (mode === 'replace') {
      st.watch = { active: d.active, lists };
    } else {
      st.watch.lists.forEach((l, i) => { for (const c of lists[i].codes) if (!l.codes.includes(c)) l.codes.push(c); });
    }
    Store.save();
    alert('匯入完成，網頁會重新整理');
    // 等設定寫進瀏覽器後重新整理，讓每一頁都用新設定
    setTimeout(() => location.reload(), 400);
  }

  window.Backup = { exportDialog, importDialog };
})();
