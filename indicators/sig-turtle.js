/* 海龜突破（唐奇安通道）
   買：收盤創「前 N 日」最高價新高；賣：收盤跌破「前 M 日」最低價
   經典順勢策略：勝率低（常只有 3～4 成），靠少數大波段賺錢。 */
registerIndicator({
  id: 'sig-turtle',
  name: '訊號｜海龜突破',
  short: '海龜',
  type: 'overlay',
  description: '收盤突破前 20 日最高買、跌破前 10 日最低賣。台股 5 年回測：勝率 30.0%、每次平均 +0.33%（已扣成本），靠少數大波段賺錢。',
  params: [
    { key: 'n', label: '突破前幾日高點買', type: 'int', default: 20, min: 5, max: 120 },
    { key: 'm', label: '跌破前幾日低點賣', type: 'int', default: 10, min: 3, max: 60 },
    { key: 'line', label: '畫出通道', type: 'bool', default: false },
    { key: 'lineColor', label: '通道顏色', type: 'color', default: '#a78bfa' },
    ...SigKit.colors,
  ],
  label: p => `海龜(${p.n},${p.m})`,
  calc(bars, p, TA) {
    const c = TA.field(bars, 'c');
    const hh = TA.ref(TA.highest(TA.field(bars, 'h'), p.n), 1);
    const ll = TA.ref(TA.lowest(TA.field(bars, 'l'), p.m), 1);
    const entry = c.map((v, i) => hh[i] != null && v > hh[i]);
    const exit = c.map((v, i) => ll[i] != null && v < ll[i]);
    return Object.assign(SigKit.position(entry, exit, 0), { hh, ll });
  },
  plots: p => [
    { key: 'hh', kind: 'line', color: p.lineColor, title: '前高', visible: p.line, lineStyle: 2, lastValue: false },
    { key: 'll', kind: 'line', color: p.lineColor, title: '前低', visible: p.line, lineStyle: 2, lastValue: false },
  ],
  markers: (bars, out, p) => SigKit.markers(out, p, '突破'),
  legendExtra: SigKit.legend,
});
