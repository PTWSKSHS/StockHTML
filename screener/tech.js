/* 技術條件（日 K）。s.bars() 是去掉沒成交日子的 K 棒；X.ind() 會用個股頁的指標檔計算（KD、MACD…） */

(function () {
const highLow = (id, name, side, n) => registerCondition({
  id, name, group: 'tech', side,
  description: side === 'bull' ? `今天最高價是近 N 天最高` : `今天最低價是近 N 天最低`,
  params: [{ key: 'n', label: '天數 N', type: 'int', default: n, min: 5, max: 65 }],
  test(s, p) {
    const b = s.bars(); if (b.length < p.n) return null;
    const w = b.slice(-p.n), t = b[b.length - 1];
    if (side === 'bull') return t.h >= Math.max(...w.map(x => x.h)) ? { tag: `${p.n}日高` } : null;
    return t.l <= Math.min(...w.map(x => x.l)) ? { tag: `${p.n}日低` } : null;
  },
});
highLow('high20', '創20日高', 'bull', 20);
highLow('high60', '創60日高', 'bull', 60);
highLow('low20', '創20日低', 'bear', 20);
highLow('low60', '創60日低', 'bear', 60);

const crossMa = (id, name, side, n, label) => registerCondition({
  id, name, group: 'tech', side,
  description: side === 'bull' ? `收盤由下往上突破 ${label}（${n}日均線）` : `收盤由上往下跌破 ${label}（${n}日均線）`,
  params: [{ key: 'n', label: '均線天數', type: 'int', default: n, min: 5, max: 65 }],
  test(s, p, X) {
    const b = s.bars(); if (b.length < p.n + 1) return null;
    const m0 = X.ma(s, p.n), m1 = X.ma(s, p.n, 1);
    const c0 = b[b.length - 1].c, c1 = b[b.length - 2].c;
    if (side === 'bull') return c0 > m0 && c1 <= m1 ? { tag: `↑${label}` } : null;
    return c0 < m0 && c1 >= m1 ? { tag: `↓${label}` } : null;
  },
});
crossMa('crossUpMa20', '↑破月線', 'bull', 20, '月線');
crossMa('crossUpMa60', '↑破季線', 'bull', 60, '季線');
crossMa('crossDnMa20', '↓破月線', 'bear', 20, '月線');
crossMa('crossDnMa60', '↓破季線', 'bear', 60, '季線');

registerCondition({
  id: 'kdGolden', name: 'KD 金叉', group: 'tech', side: 'bull',
  description: 'K 由下往上穿過 D（參數跟個股頁的 KD 設定一樣）',
  params: [{ key: 'below', label: '只看 K 低於多少', type: 'number', default: 100, min: 0, max: 100 }],
  test(s, p, X) {
    const r = X.ind(s, 'kd'); const k = X.last(r.k);
    return X.last(r.golden) && k <= p.below ? { tag: `KD金叉 K${k.toFixed(0)}` } : null;
  },
});
registerCondition({
  id: 'kdDead', name: 'KD 死叉', group: 'tech', side: 'bear',
  description: 'K 由上往下穿過 D',
  params: [{ key: 'above', label: '只看 K 高於多少', type: 'number', default: 0, min: 0, max: 100 }],
  test(s, p, X) {
    const r = X.ind(s, 'kd'); const k = X.last(r.k);
    return X.last(r.dead) && k >= p.above ? { tag: `KD死叉 K${k.toFixed(0)}` } : null;
  },
});

registerCondition({
  id: 'macdUp', name: 'MACD 轉正', group: 'tech', side: 'bull',
  description: 'MACD 柱狀體（OSC）由負轉正',
  params: [],
  test(s, p, X) {
    const r = X.ind(s, 'macd'); const o0 = X.last(r.osc), o1 = X.prev(r.osc);
    return o0 > 0 && o1 <= 0 ? { tag: `MACD轉正 DIF ${X.last(r.dif).toFixed(2)}` } : null;
  },
});
registerCondition({
  id: 'macdDown', name: 'MACD 轉負', group: 'tech', side: 'bear',
  description: 'MACD 柱狀體（OSC）由正轉負',
  params: [],
  test(s, p, X) {
    const r = X.ind(s, 'macd'); const o0 = X.last(r.osc), o1 = X.prev(r.osc);
    return o0 < 0 && o1 >= 0 ? { tag: `MACD轉負 DIF ${X.last(r.dif).toFixed(2)}` } : null;
  },
});

const bias = (id, name, side) => registerCondition({
  id, name, group: 'tech', side,
  description: `收盤與 N 日均線的距離（乖離率）${side === 'bull' ? '≥' : '≤ −'} X%`,
  params: [
    { key: 'n', label: '均線天數', type: 'int', default: 5, min: 3, max: 60 },
    { key: 'pct', label: '乖離率門檻(%)', type: 'number', default: 5, min: 1, max: 50, step: 0.5 },
  ],
  test(s, p, X) {
    const m = X.ma(s, p.n); if (!m) return null;
    const v = (s.c - m) / m * 100;
    if (side === 'bull') return v >= p.pct ? { tag: `正乖離 +${v.toFixed(1)}%`, value: v } : null;
    return v <= -p.pct ? { tag: `負乖離 ${v.toFixed(1)}%`, value: -v } : null;
  },
});
bias('biasPos', '5日正乖離', 'bull');
bias('biasNeg', '5日負乖離', 'bear');

registerCondition({
  id: 'volSurge', name: '爆量2倍', group: 'tech', side: 'bull',
  description: '今天成交量 ≥ 前 5 日平均量的 X 倍（量太小的股票不算）',
  params: [
    { key: 'x', label: '倍數', type: 'number', default: 2, min: 1.2, max: 10, step: 0.1 },
    { key: 'min', label: '今日最少成交量(張)', type: 'int', default: 500, min: 0, max: 100000 },
  ],
  test(s, p) {
    const b = s.bars(); if (b.length < 6) return null;
    const prev = b.slice(-6, -1), avg = prev.reduce((a, x) => a + x.v, 0) / 5;
    const r = avg ? s.v / avg : 0;
    return r >= p.x && s.v >= p.min ? { tag: `爆量 ${r.toFixed(1)}倍`, value: r, ratio: r } : null;
  },
});
})();
