/* 神奇迴轉（9／17／23 轉）—— 照你的富途牛牛寫法改寫
   上漲結構（賣訊，標在 K 棒上方）：收盤 > 4 天前收盤，連續計數 NT
   下跌結構（買訊，標在 K 棒下方）：收盤 < 4 天前收盤，連續計數 NT0
   顯示規則（對應 BACKSET）：
   - 一段計數有數到 9（17、23）時，才回頭把這段的 1～8（10～16、18～22）數字畫出來；沒數到就不畫
   - 最新一根如果正數到 6～8（14～16、20～22），先把目前這段畫出來（快到了的提醒）
   - 數到 9／17／23 那一根用「完成色」
   富途版的「盤中預警（即將符合）」是給盤中還沒收盤的 K 棒用的；本網站只有收盤後資料，所以不需要。 */
(function () {
  const GROUPS = [
    { sw: 'sw9', t: 9, lo: 1 },
    { sw: 'sw17', t: 17, lo: 10 },
    { sw: 'sw23', t: 23, lo: 18 },
  ];

  // 連續計數（BARSLASTCOUNT）
  function runCount(cond) {
    const out = []; let n = 0;
    for (const c of cond) { n = c ? n + 1 : 0; out.push(n); }
    return out;
  }

  // 回傳每根 K 棒要畫的 { n, group, done }（沒有就 null）
  function plan(cnt, p) {
    const last = cnt.length - 1;
    const show = cnt.map(() => null);
    for (const g of GROUPS) {
      if (!p[g.sw]) continue;
      const flag = new Array(cnt.length).fill(false);
      for (let i = 0; i < cnt.length; i++) {
        if (cnt[i] === g.t) for (let k = i - g.t + 1; k <= i; k++) if (k >= 0) flag[k] = true;        // BACKSET(TJ>0, T)
      }
      if (last >= 0 && cnt[last] >= g.t - 3 && cnt[last] <= g.t - 1) {                             // 最新一根正在數
        for (let k = last - cnt[last] + 1; k <= last; k++) flag[k] = true;                          // BACKSET(TJ_SHOW>0, NT)
      }
      for (let i = 0; i < cnt.length; i++) {
        const n = cnt[i];
        if (n === g.t) show[i] = { n, group: g.t, done: true };
        else if (flag[i] && n >= g.lo && n < g.t) show[i] = { n, group: g.t, done: false };
      }
    }
    return show;
  }

  registerIndicator({
    id: 'turn',
    name: '神奇迴轉（9／17／23）',
    short: '神奇迴轉',
    type: 'marker',
    description: '收盤和 N 天前收盤比較的連續計數。下跌計數（買訊）標在 K 棒下方、上漲計數（賣訊）標在上方。數到 9／17／23 用醒目顏色。只畫「有數到」的那幾段，最新一根正在數 6～8、14～16、20～22 時會先畫出來提醒。台股 5 年回測（下跌數到 9 隔天買、抱 5 天）：勝率 45.1%、每次平均 -0.21%（已扣成本），和隨便買差不多。',
    params: [
      { key: 'n', label: '比較基準：與幾天前收盤比較', type: 'int', default: 4, min: 1, max: 20 },
      { key: 'sw9', label: '顯示 9 轉', type: 'bool', default: true, group: '開關' },
      { key: 'sw17', label: '顯示 17 轉', type: 'bool', default: true, group: '開關' },
      { key: 'sw23', label: '顯示 23 轉', type: 'bool', default: true, group: '開關' },
      { key: 'showBuy', label: '顯示買訊（下跌計數）', type: 'bool', default: true, group: '開關' },
      { key: 'showSell', label: '顯示賣訊（上漲計數）', type: 'bool', default: true, group: '開關' },
      { key: 'buyNum', label: '買訊數字（1～22）', type: 'color', default: '#10b981', group: '買訊顏色' },
      { key: 'buy9', label: '買訊完成 9', type: 'color', default: '#d946ef', group: '買訊顏色' },
      { key: 'buy17', label: '買訊完成 17', type: 'color', default: '#facc15', group: '買訊顏色' },
      { key: 'buy23', label: '買訊完成 23', type: 'color', default: '#ef4444', group: '買訊顏色' },
      { key: 'sellNum9', label: '賣訊數字 1～8', type: 'color', default: '#d946ef', group: '賣訊顏色' },
      { key: 'sellNum17', label: '賣訊數字 10～16', type: 'color', default: '#facc15', group: '賣訊顏色' },
      { key: 'sellNum23', label: '賣訊數字 18～22', type: 'color', default: '#ef4444', group: '賣訊顏色' },
      { key: 'sellDone', label: '賣訊完成 9／17／23', type: 'color', default: '#10b981', group: '賣訊顏色' },
    ],
    label: p => `神奇迴轉(${p.n})`,
    calc(bars, p, TA) {
      const c = TA.field(bars, 'c');
      const r = TA.ref(c, p.n);
      const up = runCount(c.map((v, i) => r[i] != null && v > r[i]));     // NT
      const dn = runCount(c.map((v, i) => r[i] != null && v < r[i]));     // NT0
      return { up, dn, upShow: plan(up, p), dnShow: plan(dn, p) };
    },
    markers(bars, out, p) {
      const m = [];
      for (let i = 0; i < bars.length; i++) {
        const b = out.dnShow[i];
        if (p.showBuy && b) {
          const color = b.done ? p['buy' + b.group] : p.buyNum;
          m.push({ index: i, position: 'belowBar', shape: b.done ? 'arrowUp' : 'circle', size: b.done ? 1 : 0, color, text: String(b.n) });
        }
        const s = out.upShow[i];
        if (p.showSell && s) {
          const color = s.done ? p.sellDone : p['sellNum' + s.group];
          m.push({ index: i, position: 'aboveBar', shape: s.done ? 'arrowDown' : 'circle', size: s.done ? 1 : 0, color, text: String(s.n) });
        }
      }
      return m;
    },
    legendExtra: (out, i) => `下跌計數 ${out.dn[i] || 0}／上漲計數 ${out.up[i] || 0}`,
  });
})();
