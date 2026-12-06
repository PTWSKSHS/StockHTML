/* KD 低檔黃金交叉（台灣最常見的買賣點）
   買：K 由下往上穿過 D，且交叉時 K 在低檔（< 門檻）
   賣：K 由上往下穿過 D（任何位置），或持有超過最多天數 */
registerIndicator({
  id: 'sig-kd',
  name: '訊號｜KD 低檔金叉',
  short: 'KD金叉',
  type: 'marker',
  description: 'KD(9,3,3) 低檔黃金交叉買、死亡交叉賣。台灣散戶最常用的買賣點。台股 5 年回測：勝率 30.0%、每次平均 -0.73%（已扣成本），表現最差，不建議單獨使用。',
  params: [
    { key: 'n', label: 'RSV 週期', type: 'int', default: 9, min: 2, max: 100 },
    { key: 'lo', label: 'K 低於多少才算低檔', type: 'number', default: 20, min: 5, max: 50 },
    { key: 'maxHold', label: '最多持有幾天', type: 'int', default: 30, min: 1, max: 120 },
    ...SigKit.colors,
  ],
  label: p => `KD金叉(<${p.lo})`,
  calc(bars, p, TA) {
    const hh = TA.highest(TA.field(bars, 'h'), p.n), ll = TA.lowest(TA.field(bars, 'l'), p.n);
    const rsv = bars.map((b, i) => (hh[i] == null ? null : hh[i] === ll[i] ? 50 : (b.c - ll[i]) / (hh[i] - ll[i]) * 100));
    const k = TA.cnSma(rsv, 3, 1, 50), d = TA.cnSma(k, 3, 1, 50);
    const gx = TA.crossover(k, d), dx = TA.crossunder(k, d);
    const entry = gx.map((g, i) => g && k[i] < p.lo);
    return Object.assign(SigKit.position(entry, dx, p.maxHold), { k, d });
  },
  markers: (bars, out, p) => SigKit.markers(out, p, 'KD'),
  legendExtra: (out, i) => `K ${out.k[i] != null ? out.k[i].toFixed(1) : '—'} D ${out.d[i] != null ? out.d[i].toFixed(1) : '—'}｜${SigKit.legend(out, i)}`,
});
