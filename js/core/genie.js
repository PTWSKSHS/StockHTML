/* StockHTML-GENIE 進出場訊號（只有 genie.html 會用到）
   規則 A（2026-12 回測選出，829 檔、訓練 2021/10–2024/6、驗證 2024/7–2026/12）：
     60 日均線在 120 日均線上方 → 買進／持有；下方 → 賣出／空手。只做多，不放空（放空版本回測全部較差）。
     收盤算出訊號，隔天開盤成交；成本：買 0.1425%、賣 0.1425%＋證交稅 0.3%。
   Genie.compute(bars) → { ok, state:'buy'|'sell', days, flipDate, today, ma60, ma120, bt }
   Genie.badge(r) / Genie.detail(r) 畫欄位與彈出視窗 */
(function () {
  'use strict';
  const { h, num, pct } = U;
  const FAST = 60, SLOW = 120, BUY = 0.001425, SELL = 0.001425 + 0.003;

  function sma(c, n) {
    const out = new Array(c.length).fill(null); let s = 0;
    for (let i = 0; i < c.length; i++) { s += c[i]; if (i >= n) s -= c[i - n]; if (i >= n - 1) out[i] = s / n; }
    return out;
  }

  // 分割、減資等造成的跳空（台股漲跌幅限制 10%，超過 ±40% 一定是公司行動）：把之前的價格按比例調整，均線才不會失真
  function adjust(bars) {
    let f = 1; const out = new Array(bars.length);
    for (let i = bars.length - 1; i >= 0; i--) {
      const b = bars[i];
      out[i] = f === 1 ? b : { t: b.t, o: b.o * f, h: b.h * f, l: b.l * f, c: b.c * f, v: b.v };
      if (i > 0) { const r = b.o / bars[i - 1].c; if (r < 0.6 || r > 1.6) f *= r; }
    }
    return out;
  }

  function compute(raw) {
    const bars = raw ? adjust(raw) : raw;
    const n = bars ? bars.length : 0;
    if (n < SLOW + 2) return { ok: false, reason: `K 線不到 ${SLOW + 2} 天，還算不出 120 日線` };
    const c = bars.map(b => b.c);
    const f = sma(c, FAST), s = sma(c, SLOW);
    const st = c.map((_, i) => (s[i] == null ? 0 : f[i] > s[i] ? 1 : -1));
    const last = n - 1;
    let k = last; while (k > 0 && st[k - 1] === st[last]) k--;
    // 回測：st[i-1] 決定第 i 天開盤的部位
    const trades = []; let pos = 0, entry = null, eq = 1, peak = 1, mdd = 0;
    for (let i = 1; i < n; i++) {
      const want = st[i - 1] === 1 ? 1 : 0;
      const o = bars[i].o, prevC = c[i - 1];
      let r = pos ? o / prevC : 1;
      if (want !== pos) {
        if (want) { entry = { i, px: o }; r *= 1 - BUY; }
        else { r *= 1 - SELL; trades.push({ in: bars[entry.i].t, inPx: entry.px, out: bars[i].t, outPx: o, ret: (o * (1 - SELL)) / (entry.px * (1 + BUY)) - 1, days: i - entry.i }); entry = null; }
      }
      r *= want ? c[i] / o : 1;
      pos = want; eq *= r; peak = Math.max(peak, eq); mdd = Math.min(mdd, eq / peak - 1);
    }
    const open = entry ? { in: bars[entry.i].t, inPx: entry.px, now: c[last], ret: c[last] * (1 - SELL) / (entry.px * (1 + BUY)) - 1, days: last - entry.i } : null;
    const first = st.findIndex(x => x !== 0);
    const wins = trades.filter(t => t.ret > 0).length;
    return {
      ok: true, state: st[last] === 1 ? 'buy' : 'sell', days: last - k + 1, flipDate: bars[k].t, today: k === last && k > first,
      ma60: f[last], ma120: s[last], date: bars[last].t,
      bt: { from: bars[first].t, trades, open, total: eq - 1, bh: c[last] / c[first] - 1, mdd, win: trades.length ? wins / trades.length : null },
    };
  }

  function badge(r) {
    if (!r || !r.ok) return h('span.gn-badge.na', { title: r && r.reason }, '—');
    const buy = r.state === 'buy';
    return h('span.gn-badge.' + (buy ? 'buy' : 'sell') + (r.today ? '.today' : ''), [
      h('b', buy ? '買進' : '賣出'),
      h('small', r.today ? (buy ? '今天翻多' : '今天翻空') : `${buy ? '翻多' : '翻空'}第 ${r.days} 天`),
    ]);
  }

  function detail(r, name) {
    if (!r || !r.ok) return h('p', (r && r.reason) || '算不出訊號');
    const buy = r.state === 'buy', bt = r.bt;
    const sgn = v => h('span.' + (v > 0 ? 'up' : v < 0 ? 'down' : 'flat'), pct(v * 100));
    const now = buy
      ? (r.today ? '60 日線今天剛升到 120 日線上方 → 明天開盤買進。' : `60 日線在 120 日線上方已經 ${r.days} 天 → 持有中；手上沒有的話，規則上這段也算「該持有」。`)
      : (r.today ? '60 日線今天剛跌到 120 日線下方 → 明天開盤賣出。' : `60 日線在 120 日線下方已經 ${r.days} 天 → 空手，等下次翻多再買。`);
    const rows = bt.trades.slice().reverse().slice(0, 30).map(t => h('tr', [
      h('td.l', t.in.replace(/-/g, '/')), h('td', num(t.inPx, 2)), h('td.l', t.out.replace(/-/g, '/')), h('td', num(t.outPx, 2)), h('td', String(t.days)), h('td', sgn(t.ret)),
    ]));
    if (bt.open) rows.unshift(h('tr.gn-open', [h('td.l', bt.open.in.replace(/-/g, '/')), h('td', num(bt.open.inPx, 2)), h('td.l', '持有中'), h('td', num(bt.open.now, 2)), h('td', String(bt.open.days)), h('td', sgn(bt.open.ret))]));
    return h('div.gn-detail', [
      h('div.gn-head', [badge(r), h('div', [h('b', name || ''), h('div.muted', `${r.date.replace(/-/g, '/')} 收盤｜60 日線 ${num(r.ma60, 2)}｜120 日線 ${num(r.ma120, 2)}`)])]),
      h('p', now),
      h('h4', `這檔股票用同一個規則的回測（${bt.from.replace(/-/g, '/')} 起，已扣成本）`),
      h('div.stat-cards.gn-stats', [
        h('div.stat', [h('div.l', '規則總報酬'), h('div.v', sgn(bt.total))]),
        h('div.stat', [h('div.l', '一直抱著'), h('div.v', sgn(bt.bh))]),
        h('div.stat', [h('div.l', '規則最大跌幅'), h('div.v.down', pct(bt.mdd * 100))]),
        h('div.stat', [h('div.l', '完成交易／勝率'), h('div.v', `${bt.trades.length} 次／${bt.win == null ? '—' : Math.round(bt.win * 100) + '%'}`)]),
      ]),
      bt.total < bt.bh ? h('p.note', '※ 這檔用規則的報酬比一直抱著差（常見於長期上漲的股票：規則用少賺換少賠）。') : null,
      rows.length ? h('div.table-wrap', h('table.tbl.gn-tbl', [h('thead', h('tr', [h('th.l', '買進日'), h('th', '買價'), h('th.l', '賣出日'), h('th', '賣價'), h('th', '天數'), h('th', '報酬')])), h('tbody', rows)])) : h('p.muted', '這段期間沒有完整的進出。'),
      h('p.note', '規則 A：60 日均線在 120 日均線上方＝買進／持有，下方＝賣出／空手；只做多。2026/12 用 829 檔台股回測選出（最穩定、跌幅最小，但報酬不一定贏一直抱著）。收盤出訊號、隔天開盤成交。遇到股票分割、減資會先調整價格；價格未還原權息。這是規則自動算出的結果，不是投資建議；過去回測不保證未來。'),
    ]);
  }

  window.Genie = { compute, badge, detail, FAST, SLOW };
})();
