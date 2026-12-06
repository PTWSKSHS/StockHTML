/* MACD（副圖）
   DIF = EMA(收, 快) - EMA(收, 慢)
   MACD（訊號線）= EMA(DIF, 訊號)
   柱狀 OSC = DIF - MACD（正值紅、負值綠） */
registerIndicator({
  id: 'macd',
  name: 'MACD',
  short: 'MACD',
  type: 'pane',
  precision: 2,
  description: '預設 (12,26,9)。柱狀體由負轉正（DIF 上穿 MACD）常被視為轉強訊號。',
  params: [
    { key: 'fast', label: '快線 EMA', type: 'int', default: 12, min: 2, max: 100 },
    { key: 'slow', label: '慢線 EMA', type: 'int', default: 26, min: 3, max: 200 },
    { key: 'signal', label: '訊號線 EMA', type: 'int', default: 9, min: 1, max: 50 },
    { key: 'difColor', label: 'DIF 顏色', type: 'color', default: '#f5b301' },
    { key: 'sigColor', label: 'MACD 顏色', type: 'color', default: '#38bdf8' },
  ],
  label: p => `MACD(${p.fast},${p.slow},${p.signal})`,
  calc(bars, p, TA) {
    const c = TA.field(bars, 'c');
    const dif = TA.op(TA.ema(c, p.fast), TA.ema(c, p.slow), (a, b) => a - b);
    const sig = TA.ema(dif, p.signal);
    const osc = TA.op(dif, sig, (a, b) => a - b);
    return { dif, sig, osc };
  },
  plots: p => [
    { key: 'osc', kind: 'histogram', title: 'OSC', colorBy: v => (v >= 0 ? '#ef4444' : '#10b981') },
    { key: 'dif', kind: 'line', color: p.difColor, title: 'DIF' },
    { key: 'sig', kind: 'line', color: p.sigColor, title: 'MACD' },
  ],
  levels: () => [{ value: 0 }],
});
