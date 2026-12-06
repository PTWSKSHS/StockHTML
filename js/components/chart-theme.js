/* 圖表共用設定：顏色從 CSS 變數讀取，深色／淺色自動跟著變 */
(function () {
  'use strict';
  const LC = window.LightweightCharts;

  function colors() {
    return {
      up: U.cssVar('--up') || '#ef4444',
      down: U.cssVar('--down') || '#10b981',
      flat: U.cssVar('--muted') || '#94a3b8',
      text: U.cssVar('--text-2') || '#cbd5e1',
      grid: U.cssVar('--chart-grid') || 'rgba(148,163,184,.12)',
      border: U.cssVar('--border') || '#334155',
      bg: U.cssVar('--panel') || '#111827',
      accent: U.cssVar('--accent') || '#38bdf8',
      index: U.cssVar('--index-line') || '#f5b301',
    };
  }

  // 時間軸刻度：年 → 2026、月 → 12月、日 → 11/12（日期型資料才處理，其餘用預設）
  function tickMarkFormatter(time, type) {
    let y, m, d;
    if (typeof time === 'object' && time) { y = time.year; m = time.month; d = time.day; }
    else if (typeof time === 'string') { [y, m, d] = time.split('-').map(Number); }
    else return null;
    if (type === 0) return String(y);
    if (type === 1) return m + '月';
    if (type === 2) return m + '/' + d;
    return null;
  }

  // 建立圖表的基本選項
  function baseOptions(extra) {
    const c = colors();
    return merge({
      autoSize: true,
      layout: {
        background: { type: 'solid', color: 'transparent' },
        textColor: c.text, fontSize: 11,
        fontFamily: '"Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif',
        attributionLogo: false,
        panes: { separatorColor: c.border, separatorHoverColor: c.accent, enableResize: true },
      },
      grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      rightPriceScale: { borderColor: c.border },
      leftPriceScale: { borderColor: c.border },
      timeScale: { borderColor: c.border, rightOffset: 3, tickMarkFormatter },
      crosshair: { mode: LC.CrosshairMode.Normal },
      localization: { locale: 'zh-TW', dateFormat: 'yyyy-MM-dd' },
    }, extra || {});
  }
  // 深層合併（extra 只覆蓋有寫到的欄位）
  function merge(a, b) {
    for (const k in b) {
      const v = b[k];
      if (v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object') merge(a[k], v); else a[k] = v;
    }
    return a;
  }

  window.ChartTheme = { colors, baseOptions, LC };
})();
