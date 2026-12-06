/* 布林通道（主圖疊加）
   中軌 = N 日均線；上軌 = 中軌 + K × N 日標準差；下軌 = 中軌 − K × N 日標準差
   （標準差用母體標準差，和富途牛牛、XQ、TradingView 預設相同） */
registerIndicator({
  id: 'boll',
  name: '布林通道 BOLL',
  short: '布林',
  type: 'overlay',
  description: '預設 (20, 2)。股價碰上軌偏強／偏熱、碰下軌偏弱／偏冷；通道變窄（帶寬縮小）常是大行情前的盤整。可選擇在 K 線上標示突破上軌、跌破下軌。',
  params: [
    { key: 'n', label: '週期 N', type: 'int', default: 20, min: 2, max: 200 },
    { key: 'k', label: '標準差倍數 K', type: 'number', default: 2, min: 0.5, max: 5 },
    { key: 'showMid', label: '顯示中軌', type: 'bool', default: true },
    { key: 'marks', label: 'K 線標示：收盤突破上軌／跌破下軌', type: 'bool', default: false },
    { key: 'upColor', label: '上軌顏色', type: 'color', default: '#f472b6' },
    { key: 'midColor', label: '中軌顏色', type: 'color', default: '#94a3b8' },
    { key: 'lowColor', label: '下軌顏色', type: 'color', default: '#38bdf8' },
  ],
  label: p => `BOLL(${p.n},${p.k})`,
  calc(bars, p, TA) {
    const c = TA.field(bars, 'c');
    const mid = TA.sma(c, p.n);
    const sd = c.map((_, i) => {
      if (mid[i] == null) return null;
      let s = 0;
      for (let j = i - p.n + 1; j <= i; j++) s += (c[j] - mid[i]) ** 2;
      return Math.sqrt(s / p.n);
    });
    const up = mid.map((m, i) => (m == null ? null : m + p.k * sd[i]));
    const low = mid.map((m, i) => (m == null ? null : m - p.k * sd[i]));
    const width = mid.map((m, i) => (m ? (up[i] - low[i]) / m * 100 : null));     // 帶寬 %
    return { up, mid, low, width };
  },
  plots: p => [
    { key: 'up', kind: 'line', color: p.upColor, title: '上軌', lastValue: false },
    { key: 'mid', kind: 'line', color: p.midColor, title: '中軌', visible: p.showMid, lineStyle: 2, lastValue: false },
    { key: 'low', kind: 'line', color: p.lowColor, title: '下軌', lastValue: false },
  ],
  markers(bars, out, p) {
    if (!p.marks) return [];
    const m = [];
    for (let i = 1; i < bars.length; i++) {
      if (out.up[i] == null || out.up[i - 1] == null) continue;
      if (bars[i].c > out.up[i] && bars[i - 1].c <= out.up[i - 1]) m.push({ index: i, position: 'aboveBar', shape: 'circle', size: 0.6, color: p.upColor, text: '破上軌' });
      if (bars[i].c < out.low[i] && bars[i - 1].c >= out.low[i - 1]) m.push({ index: i, position: 'belowBar', shape: 'circle', size: 0.6, color: p.lowColor, text: '破下軌' });
    }
    return m;
  },
  legendExtra: (out, i) => (out.width[i] != null ? `帶寬 ${out.width[i].toFixed(1)}%` : ''),
});
