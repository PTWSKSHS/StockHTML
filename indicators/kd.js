/* KD 隨機指標（副圖）：台灣常用算法
   RSV = (收 - N日最低) / (N日最高 - N日最低) × 100
   K = 前K × (1 - 1/K平滑) + RSV × 1/K平滑（起始 50）
   D = 前D × (1 - 1/D平滑) + K × 1/D平滑（起始 50） */
registerIndicator({
  id: 'kd',
  name: 'KD 隨機指標',
  short: 'KD',
  type: 'pane',
  precision: 2,
  description: '預設 (9,3,3)。K 由下往上穿越 D 為黃金交叉，反之為死亡交叉。',
  params: [
    { key: 'n', label: 'RSV 週期', type: 'int', default: 9, min: 2, max: 100 },
    { key: 'k', label: 'K 平滑', type: 'int', default: 3, min: 1, max: 20 },
    { key: 'd', label: 'D 平滑', type: 'int', default: 3, min: 1, max: 20 },
    { key: 'hi', label: '超買線', type: 'number', default: 80, min: 50, max: 100 },
    { key: 'lo', label: '超賣線', type: 'number', default: 20, min: 0, max: 50 },
    { key: 'cross', label: 'K 線圖標示金叉／死叉', type: 'bool', default: false },
    { key: 'kColor', label: 'K 顏色', type: 'color', default: '#f5b301' },
    { key: 'dColor', label: 'D 顏色', type: 'color', default: '#38bdf8' },
  ],
  label: p => `KD(${p.n},${p.k},${p.d})`,
  calc(bars, p, TA) {
    const hh = TA.highest(TA.field(bars, 'h'), p.n);
    const ll = TA.lowest(TA.field(bars, 'l'), p.n);
    const rsv = bars.map((b, i) => (hh[i] == null ? null : hh[i] === ll[i] ? 50 : (b.c - ll[i]) / (hh[i] - ll[i]) * 100));
    const k = TA.cnSma(rsv, p.k, 1, 50);
    const d = TA.cnSma(k, p.d, 1, 50);
    return { k, d, golden: TA.crossover(k, d), dead: TA.crossunder(k, d) };
  },
  plots: p => [
    { key: 'k', kind: 'line', color: p.kColor, title: 'K' },
    { key: 'd', kind: 'line', color: p.dColor, title: 'D' },
  ],
  levels: p => [{ value: p.hi }, { value: p.lo }],
  markers(bars, out, p) {
    if (!p.cross) return [];
    const m = [];
    out.golden.forEach((g, i) => g && m.push({ index: i, position: 'belowBar', shape: 'arrowUp', color: '#f5b301', text: 'KD金', size: 0.8 }));
    out.dead.forEach((g, i) => g && m.push({ index: i, position: 'aboveBar', shape: 'arrowDown', color: '#38bdf8', text: 'KD死', size: 0.8 }));
    return m;
  },
});
