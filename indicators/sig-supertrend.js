/* 超級趨勢 SuperTrend（買賣訊號）
   ATR（Wilder 平滑）× 倍數 畫出上下兩條追蹤線；收盤翻到線上方 → 買，跌破下方線 → 賣。
   屬於「順勢」：勝率通常不高，但抱得住大波段。 */
registerIndicator({
  id: 'sig-supertrend',
  name: '訊號｜超級趨勢 SuperTrend',
  short: 'SuperTrend',
  type: 'overlay',
  description: '順勢型：轉多買、轉空賣，一買一賣交替。台股 5 年回測：勝率只有 31.2%，但每次平均 +0.95%（已扣成本），是平均報酬最高的：賺的時候平均 +22%、賠的時候 -9%，平均持有 32 天。',
  params: [
    { key: 'n', label: 'ATR 週期', type: 'int', default: 10, min: 2, max: 100 },
    { key: 'mult', label: 'ATR 倍數', type: 'number', default: 3, min: 0.5, max: 10 },
    { key: 'line', label: '畫出追蹤線', type: 'bool', default: true },
    { key: 'upColor', label: '多方追蹤線', type: 'color', default: '#ef4444' },
    { key: 'dnColor', label: '空方追蹤線', type: 'color', default: '#10b981' },
    ...SigKit.colors,
  ],
  label: p => `SuperTrend(${p.n},${p.mult})`,
  calc(bars, p, TA) {
    const n = bars.length;
    const tr = bars.map((b, i) => (i ? Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c)) : b.h - b.l));
    const atr = TA.rma(tr, p.n);
    const fu = [], fd = [], dir = [];
    for (let i = 0; i < n; i++) {
      if (atr[i] == null) { fu.push(null); fd.push(null); dir.push(0); continue; }
      const hl2 = (bars[i].h + bars[i].l) / 2;
      const up = hl2 - p.mult * atr[i], dn = hl2 + p.mult * atr[i];
      const pu = fu[i - 1], pd = fd[i - 1], pc = i ? bars[i - 1].c : null;
      fu.push(pu != null && pc > pu ? Math.max(up, pu) : up);
      fd.push(pd != null && pc < pd ? Math.min(dn, pd) : dn);
      let d = dir[i - 1] || 1;
      if (pd != null && bars[i].c > pd) d = 1;
      else if (pu != null && bars[i].c < pu) d = -1;
      dir.push(d);
    }
    const entry = dir.map((d, i) => i > 0 && d === 1 && dir[i - 1] === -1);
    const exit = dir.map((d, i) => i > 0 && d === -1 && dir[i - 1] === 1);
    const pos = SigKit.position(entry, exit, 0);
    return Object.assign(pos, { stUp: fu.map((v, i) => (dir[i] === 1 ? v : null)), stDn: fd.map((v, i) => (dir[i] === -1 ? v : null)) });
  },
  plots: p => [
    { key: 'stUp', kind: 'line', color: p.upColor, title: '多方線', visible: p.line, lastValue: false },
    { key: 'stDn', kind: 'line', color: p.dnColor, title: '空方線', visible: p.line, lastValue: false },
  ],
  markers: (bars, out, p) => SigKit.markers(out, p, '趨勢'),
  legendExtra: SigKit.legend,
});
