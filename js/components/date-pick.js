/* 「查詢日期」共用元件：只能選有資料的日期
   DatePick.create({ dates: ['2026-12-01', ...]（舊到新）, value: '2026-12-04', onChange(date) {} }) → element */
(function () {
  'use strict';
  const { h } = U;

  function create({ dates, value, onChange }) {
    const latest = dates[dates.length - 1];
    const input = h('input.inp.date-inp', { type: 'date', min: dates[0], max: latest, value: value || latest });
    const msg = h('span.date-msg');
    const go = d => {
      msg.textContent = '';
      if (!dates.includes(d)) {
        // 找不到就往前找最近一個有資料的交易日
        const prev = dates.filter(x => x <= d).pop();
        if (!prev) { msg.textContent = `只有 ${dates[0].replace(/-/g, '/')} 以後的資料`; return; }
        msg.textContent = `${d.replace(/-/g, '/')} 沒有資料（休市），改顯示 ${prev.replace(/-/g, '/')}`;
        d = prev;
      }
      input.value = d;
      onChange(d);
    };
    return h('div.card.date-pick', [
      h('span.lbl', '📅 查詢日期'), input,
      h('button.btn.btn-primary.btn-sm', { onclick: () => input.value && go(input.value) }, '查詢'),
      h('button.btn.btn-sm', { onclick: () => go(latest) }, '最新交易日'),
      h('span.muted.date-range', `可查 ${dates[0].replace(/-/g, '/')} ～ ${latest.replace(/-/g, '/')}`),
      msg,
    ]);
  }
  window.DatePick = { create };
})();
