/* 收盤雷達（原本參考圖是「盤中雷達」；本專案只用盤後資料，所以改成用收盤資料掃描） */

registerCondition({
  id: 'radarVol', name: '收盤爆量', group: 'radar', side: 'bull',
  description: '今天成交量 ≥ 前 5 日平均量的 X 倍',
  params: [
    { key: 'x', label: '倍數', type: 'number', default: 2, min: 1.2, max: 10, step: 0.1 },
    { key: 'min', label: '今日最少成交量(張)', type: 'int', default: 1000, min: 0, max: 100000 },
  ],
  test(s, p) {
    const b = s.bars(); if (b.length < 6) return null;
    const avg = b.slice(-6, -1).reduce((a, x) => a + x.v, 0) / 5;
    const r = avg ? s.v / avg : 0;
    return r >= p.x && s.v >= p.min ? { tag: `量 ${r.toFixed(1)}倍`, value: r, ratio: r } : null;
  },
});

registerCondition({
  id: 'radarLimitUp', name: '漲停', group: 'radar', side: 'bull',
  description: '收盤價等於漲停價（以官方漲跌反推參考價計算）',
  params: [],
  test(s, p, X) {
    if (s.prevClose == null || !(s.chg > 0)) return null;
    return s.c >= X.limitPrice(s.prevClose, true, s.isEtf) ? { tag: '漲停', value: s.pct } : null;
  },
});

registerCondition({
  id: 'radarNearUp', name: '逼近漲停', group: 'radar', side: 'bull',
  description: '漲幅 ≥ X%，但還沒漲停',
  params: [{ key: 'pct', label: '漲幅門檻(%)', type: 'number', default: 7, min: 3, max: 9.9, step: 0.1 }],
  test(s, p, X) {
    if (!(s.pct >= p.pct) || s.prevClose == null) return null;
    return s.c < X.limitPrice(s.prevClose, true, s.isEtf) ? { tag: `+${s.pct.toFixed(1)}%`, value: s.pct } : null;
  },
});

registerCondition({
  id: 'radarDown', name: '跌停／重挫', group: 'radar', side: 'bear',
  description: '收在跌停，或跌幅 ≥ X%',
  params: [{ key: 'pct', label: '跌幅門檻(%)', type: 'number', default: 7, min: 3, max: 9.9, step: 0.1 }],
  test(s, p, X) {
    if (s.prevClose == null || !(s.chg < 0)) return null;
    const lim = s.c <= X.limitPrice(s.prevClose, false, s.isEtf);
    return lim || s.pct <= -p.pct ? { tag: lim ? '跌停' : `${s.pct.toFixed(1)}%`, value: -s.pct } : null;
  },
});
