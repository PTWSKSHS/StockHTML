/* 布林下軌反彈
   買：前一天收盤在下軌之下、今天收回下軌之上（跌深止跌），且 N 日均線（長期）向上可選
   賣：收盤碰到中軌（20 日線），或持有超過最多天數
   屬於「逆勢拉回」。 */
registerIndicator({
  id: 'sig-boll',
  name: '訊號｜布林下軌反彈',
  short: '布林反彈',
  type: 'marker',
  description: '跌破布林下軌後收回時買、反彈到中軌賣。台股 5 年回測（預設只在 200 日線上）：勝率 61.6%、每次平均 +0.23%（已扣成本），是所有訊號裡勝率最高的；但賠的時候平均 -8.4%，比賺的時候（+5.6%）多。',
  params: [
    { key: 'n', label: '布林週期', type: 'int', default: 20, min: 5, max: 100 },
    { key: 'k', label: '標準差倍數', type: 'number', default: 2, min: 1, max: 4 },
    { key: 'trend', label: '只在長期均線上做（0＝不限）', type: 'int', default: 200, min: 0, max: 300 },
    { key: 'maxHold', label: '最多持有幾天', type: 'int', default: 20, min: 1, max: 60 },
    ...SigKit.colors,
  ],
  label: p => `布林反彈(${p.n},${p.k})`,
  calc(bars, p, TA) {
    const c = TA.field(bars, 'c');
    const mid = TA.sma(c, p.n);
    const low = mid.map((m, i) => {
      if (m == null) return null;
      let s = 0; for (let j = i - p.n + 1; j <= i; j++) s += (c[j] - m) ** 2;
      return m - p.k * Math.sqrt(s / p.n);
    });
    const maT = p.trend ? TA.sma(c, p.trend) : null;
    const entry = c.map((v, i) => i > 0 && low[i] != null && low[i - 1] != null && c[i - 1] < low[i - 1] && v > low[i] && (!maT || (maT[i] != null && v > maT[i])));
    const exit = c.map((v, i) => mid[i] != null && v >= mid[i]);
    return SigKit.position(entry, exit, p.maxHold);
  },
  markers: (bars, out, p) => SigKit.markers(out, p, '布林'),
  legendExtra: SigKit.legend,
});
