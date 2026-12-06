/* ========== 新增指標範本（這個檔案本身不會被載入）==========
   步驟：
   1. 複製這個檔案，改名例如 rsi.js
   2. 修改下面內容
   3. 在 indicators/manifest.json 加一行：{ "id": "rsi", "file": "rsi.js", "enabled": true }
   重新整理網頁，設定面板就會自動出現這個指標與它的參數輸入框。

   type 三選一：
   - 'overlay'：畫在 K 線主圖上（例如均線、布林通道）
   - 'pane'   ：另開一個副圖（例如 KD、MACD、RSI）
   - 'marker' ：在 K 棒上下標記文字／箭頭（例如神奇迴轉）

   params 的 type：'int' 整數、'number' 小數、'color' 顏色、'bool' 開關、'select' 下拉選單（要給 options）
   可加 group 讓設定面板分組顯示、help 顯示說明。

   calc(bars, p, TA) 必須是「純計算」：只根據 K 棒與參數回傳陣列，不要碰畫面。
   選股條件會直接呼叫它（IndicatorEngine.compute('rsi', bars)）。
   bars = [{t:'2026-12-04', o, h, l, c, v}]，TA 是 js/core/ta.js 的工具函式。

   從富途牛牛改寫的對照：
     CLOSE → TA.field(bars,'c')     MA(X,N) → TA.MA(X,N)      EMA(X,N) → TA.EMA(X,N)
     SMA(X,N,M) → TA.SMA(X,N,M)     REF(X,N) → TA.REF(X,N)    HHV/LLV → TA.HHV/TA.LLV
     CROSS(A,B) → TA.CROSS(A,B)     COUNT(C,N) → TA.COUNT(C,N)
   從 TradingView Pine 改寫：ta.sma → TA.sma、ta.ema → TA.ema、ta.rma → TA.rma、
     ta.highest → TA.highest、ta.crossover → TA.crossover、close[4] → TA.ref(close, 4)
*/
registerIndicator({
  id: 'rsi',
  name: 'RSI 相對強弱',
  short: 'RSI',
  type: 'pane',
  precision: 2,
  description: '範例：RSI。',
  params: [
    { key: 'n', label: '週期', type: 'int', default: 14, min: 2, max: 100 },
    { key: 'color', label: '顏色', type: 'color', default: '#c084fc' },
  ],
  label: p => `RSI(${p.n})`,
  calc(bars, p, TA) {
    const ch = TA.change(TA.field(bars, 'c'));
    const up = TA.rma(ch.map(v => (v == null ? null : Math.max(v, 0))), p.n);
    const dn = TA.rma(ch.map(v => (v == null ? null : Math.max(-v, 0))), p.n);
    return { rsi: TA.op(up, dn, (u, d) => (d === 0 ? 100 : 100 - 100 / (1 + u / d))) };
  },
  plots: p => [{ key: 'rsi', kind: 'line', color: p.color, title: 'RSI' }],
  levels: () => [{ value: 70 }, { value: 30 }],
  // markers(bars, out, p) { return [{ index: 10, position: 'aboveBar', shape: 'arrowDown', color: '#f00', text: '說明' }]; },
});
