/* 買賣訊號類指標的共用小工具（不是指標，manifest 裡標成 helper，會最先載入）
   SigKit.position(entry, exit, maxHold)：把「進場條件」「出場條件」轉成一買一賣交替的訊號
     - 空手時 entry 成立 → 買（B）；持有時 exit 成立或持有超過 maxHold 天 → 賣（S）
   SigKit.markers(out, p, name)：畫 B／S 標記
   回測時（scripts/backtest_signals.py）用一模一樣的規則：訊號當天收盤後看到 → 隔天開盤買／賣 */
window.SigKit = {
  position(entry, exit, maxHold) {
    const buy = [], sell = [], hold = [];
    let pos = -1;
    for (let i = 0; i < entry.length; i++) {
      let b = false, s = false;
      if (pos < 0) { if (entry[i]) { b = true; pos = i; } }
      else if (exit[i] || (maxHold && i - pos >= maxHold)) { s = true; pos = -1; }
      buy.push(b); sell.push(s); hold.push(pos >= 0);
    }
    return { buy, sell, hold };
  },
  markers(out, p, name) {
    const m = [];
    out.buy.forEach((b, i) => b && m.push({ index: i, position: 'belowBar', shape: 'arrowUp', color: p.buyColor || '#ef4444', text: 'B ' + name }));
    out.sell.forEach((s, i) => s && m.push({ index: i, position: 'aboveBar', shape: 'arrowDown', color: p.sellColor || '#10b981', text: 'S ' + name }));
    return m;
  },
  colors: [
    { key: 'buyColor', label: '買進標示顏色', type: 'color', default: '#ef4444', group: '顏色' },
    { key: 'sellColor', label: '賣出標示顏色', type: 'color', default: '#10b981', group: '顏色' },
  ],
  legend: (out, i) => (out.hold[i] ? '持有中' : '空手'),
};
