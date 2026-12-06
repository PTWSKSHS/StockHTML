/* 籌碼條件（三大法人）。數值單位：張。s.foreign / s.trust / s.dealer 是最近 20 天的陣列（最後一個是最新一天） */

registerCondition({
  id: 'foreignBuyStreak', name: '外資連買', group: 'chip', side: 'bull',
  description: '外資連續買超至少 N 天',
  params: [{ key: 'n', label: '至少連續天數', type: 'int', default: 3, min: 1, max: 20 }],
  test(s, p, X) {
    const k = X.streak(s.foreign, v => v > 0);
    return k.n >= p.n ? { tag: `外資連買 ${k.n}日`, value: k.n, days: k.n, sum: k.sum, today: s.f } : null;
  },
});

registerCondition({
  id: 'trustBuyStreak', name: '投信連買', group: 'chip', side: 'bull',
  description: '投信連續買超至少 N 天',
  params: [{ key: 'n', label: '至少連續天數', type: 'int', default: 3, min: 1, max: 20 }],
  test(s, p, X) {
    const k = X.streak(s.trust, v => v > 0);
    return k.n >= p.n ? { tag: `投信連買 ${k.n}日`, value: k.n, days: k.n, sum: k.sum, today: s.t } : null;
  },
});

registerCondition({
  id: 'trustFirstBuy', name: '投信首買', group: 'chip', side: 'bull',
  description: '投信今天買超，而且之前 N 天都沒有買超（投信開始布局）',
  params: [
    { key: 'n', label: '之前幾天都沒買', type: 'int', default: 10, min: 3, max: 19 },
    { key: 'min', label: '今日最少買超(張)', type: 'int', default: 50, min: 1, max: 100000 },
  ],
  test(s, p, X) {
    const a = s.trust; if (!(s.t >= p.min)) return null;
    const before = a.slice(-1 - p.n, -1);
    if (before.length < p.n || before.some(v => v > 0)) return null;
    return { tag: '投信首買', value: s.t, days: 1, sum: s.t, today: s.t };
  },
});

registerCondition({
  id: 'foreignTurnBuy', name: '外資翻多', group: 'chip', side: 'bull',
  description: '外資今天買超，之前連續賣超至少 N 天',
  params: [
    { key: 'n', label: '之前連賣至少幾天', type: 'int', default: 3, min: 1, max: 19 },
    { key: 'min', label: '今日最少買超(張)', type: 'int', default: 100, min: 1, max: 100000 },
  ],
  test(s, p, X) {
    if (!(s.f >= p.min)) return null;
    const k = X.streak(s.foreign.slice(0, -1), v => v < 0);
    return k.n >= p.n ? { tag: `外資翻多（前連賣${k.n}日）`, value: s.f, days: 1, sum: s.f, today: s.f } : null;
  },
});

registerCondition({
  id: 'foreignSellStreak', name: '外資連賣', group: 'chip', side: 'bear',
  description: '外資連續賣超至少 N 天',
  params: [{ key: 'n', label: '至少連續天數', type: 'int', default: 3, min: 1, max: 20 }],
  test(s, p, X) {
    const k = X.streak(s.foreign, v => v < 0);
    return k.n >= p.n ? { tag: `外資連賣 ${k.n}日`, value: k.n, days: k.n, sum: k.sum, today: s.f } : null;
  },
});

registerCondition({
  id: 'trustSellStreak', name: '投信連賣', group: 'chip', side: 'bear',
  description: '投信連續賣超至少 N 天',
  params: [{ key: 'n', label: '至少連續天數', type: 'int', default: 3, min: 1, max: 20 }],
  test(s, p, X) {
    const k = X.streak(s.trust, v => v < 0);
    return k.n >= p.n ? { tag: `投信連賣 ${k.n}日`, value: k.n, days: k.n, sum: k.sum, today: s.t } : null;
  },
});

// ---- 以下主要給「複合選股」的籌碼欄用 ----
registerCondition({
  id: 'foreignOrTrustBuy', name: '外資或投信買', group: 'chip', side: 'bull', combo: true,
  description: '今天外資或投信至少一方買超',
  params: [],
  test(s) { return s.f > 0 || s.t > 0 ? { tag: '外/投買', value: (s.f || 0) + (s.t || 0), today: (s.f || 0) + (s.t || 0) } : null; },
});

registerCondition({
  id: 'bothBuy', name: '土洋合買', group: 'chip', side: 'bull', combo: true,
  description: '今天外資、投信同時買超',
  params: [],
  test(s) { return s.f > 0 && s.t > 0 ? { tag: '土洋合買', value: s.f + s.t, today: s.f + s.t } : null; },
});
