/* 均線交叉（最基本的對照組）
   買：短均線由下往上穿過長均線；賣：短均線由上往下穿過長均線 */
registerIndicator({
  id: 'sig-macross',
  name: '訊號｜均線交叉',
  short: '均線交叉',
  type: 'marker',
  description: '5 日線穿過 20 日線買、跌破賣。最基本的對照組。台股 5 年回測：勝率 28.0%、每次平均 +0.06%（已扣成本），約等於打平。',
  params: [
    { key: 'fast', label: '短均線', type: 'int', default: 5, min: 2, max: 60 },
    { key: 'slow', label: '長均線', type: 'int', default: 20, min: 5, max: 240 },
    ...SigKit.colors,
  ],
  label: p => `均線交叉(${p.fast},${p.slow})`,
  calc(bars, p, TA) {
    const c = TA.field(bars, 'c');
    const f = TA.sma(c, p.fast), s = TA.sma(c, p.slow);
    return SigKit.position(TA.crossover(f, s), TA.crossunder(f, s), 0);
  },
  markers: (bars, out, p) => SigKit.markers(out, p, '均線'),
  legendExtra: SigKit.legend,
});
