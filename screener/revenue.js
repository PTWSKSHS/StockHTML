/* 基本面＋籌碼條件：營收大增（可加外資買超）
   依據：scripts/research_chip_rev.py 的回測（2021～2026）。營收大增的股票，60 天後平均比隨便挑多約 1～2%，
   再加上外資 20 天買超，前段多約 1%、後段差不多。但中位數仍為負，大部分個股還是輸大盤，只適合拿來縮小觀察名單。
   s.revYoy＝近 3 個已公布月份的營收年增率 %（新→舊）；s.revYm＝最新月份 */

registerCondition({
  id: 'revenueSurge', name: '營收大增', group: 'chip', side: 'bull',
  description: '最新月營收年增 ≥ A%，且近 3 個月平均年增 ≥ B%，日均成交值夠大；可加「外資近 N 天買超 ≥ 成交量 X%」。回測說明見使用說明',
  params: [
    { key: 'last', label: '最新月年增 ≥ (%)', type: 'number', default: 20, min: 0, max: 500 },
    { key: 'avg', label: '近3月平均年增 ≥ (%)', type: 'number', default: 15, min: 0, max: 500 },
    { key: 'amt', label: '近20日日均成交值 ≥ (千萬)', type: 'number', default: 2, min: 0, max: 1000 },
    { key: 'foreign', label: '外資也要買超', type: 'bool', default: false },
    { key: 'n', label: '外資看幾天', type: 'int', default: 20, min: 5, max: 20 },
    { key: 'x', label: '外資買超 ≥ 成交量 (%)', type: 'number', default: 10, min: 1, max: 100 },
  ],
  test(s, p, X) {
    const y = s.revYoy; if (!y || y.length < 3 || y.some(v => v == null)) return null;
    const avg = (y[0] + y[1] + y[2]) / 3;
    if (y[0] < p.last || avg < p.avg) return null;
    // 流動性（回測用的門檻是日均 2000 萬）：收盤 × 張數 × 1000
    const cs = s.close.slice(-20), vs = s.vol.slice(-20);
    let t = 0, k = 0; cs.forEach((c, i) => { if (c != null && vs[i] != null) { t += c * vs[i] * 1000; k++; } });
    if (!k || t / k < p.amt * 1e7) return null;
    const med = [...y].sort((a, b) => a - b)[1];   // 排序用中間值，避免基期太小的怪異年增率排到最前面
    const f = s.foreign.slice(-p.n), vol = s.vol.slice(-p.n);
    const fSum = f.reduce((a, v) => a + (v || 0), 0), vSum = vol.reduce((a, v) => a + (v || 0), 0);
    const ratio = vSum > 0 ? fSum / vSum * 100 : 0;
    if (p.foreign && (ratio < p.x || f.filter(v => v > 0).length < 0.6 * p.n)) return null;
    return { tag: `營收年增 ${y[0].toFixed(0)}%` + (p.foreign ? '＋外資買' : ''), value: med, yoy: y, ym: s.revYm, fRatio: ratio, fSum, n: p.n };
  },
});
