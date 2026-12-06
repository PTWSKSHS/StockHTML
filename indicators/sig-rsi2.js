/* RSI(2) 拉回買進（Larry Connors 的短線策略）
   買：收盤在 200 日線之上（長多），且 RSI(2) < 門檻（短線急跌、超賣）
   賣：收盤站上 5 日線（反彈到了），或持有超過最多天數
   屬於「逆勢拉回」：勝率通常較高、每次賺得少，碰到崩跌會被套。 */
registerIndicator({
  id: 'sig-rsi2',
  name: '訊號｜RSI(2) 拉回買進',
  short: 'RSI2',
  type: 'marker',
  description: '長多股（200 日線之上）短線急跌時買、反彈站上 5 日線賣。台股 5 年回測：勝率 54.6%，但每次平均 -0.15%（已扣成本）：常常小賺，偶爾大賠，手續費也吃掉不少。',
  params: [
    { key: 'th', label: 'RSI(2) 低於多少買', type: 'number', default: 10, min: 1, max: 40 },
    { key: 'trend', label: '長期均線（收盤要在它上面）', type: 'int', default: 200, min: 20, max: 300 },
    { key: 'exitMa', label: '站上幾日線賣', type: 'int', default: 5, min: 2, max: 30 },
    { key: 'maxHold', label: '最多持有幾天', type: 'int', default: 10, min: 1, max: 60 },
    ...SigKit.colors,
  ],
  label: p => `RSI2(<${p.th})`,
  calc(bars, p, TA) {
    const c = TA.field(bars, 'c');
    const ch = TA.change(c);
    const up = TA.rma(ch.map(v => (v == null ? null : Math.max(v, 0))), 2);
    const dn = TA.rma(ch.map(v => (v == null ? null : Math.max(-v, 0))), 2);
    const rsi = up.map((u, i) => (u == null || dn[i] == null ? null : dn[i] === 0 ? 100 : 100 - 100 / (1 + u / dn[i])));
    const maT = TA.sma(c, p.trend), maX = TA.sma(c, p.exitMa);
    const entry = c.map((v, i) => maT[i] != null && rsi[i] != null && v > maT[i] && rsi[i] < p.th);
    const exit = c.map((v, i) => maX[i] != null && v > maX[i]);
    return Object.assign(SigKit.position(entry, exit, p.maxHold), { rsi });
  },
  markers: (bars, out, p) => SigKit.markers(out, p, 'RSI2'),
  legendExtra: (out, i) => `RSI(2) ${out.rsi[i] != null ? out.rsi[i].toFixed(1) : '—'}｜${SigKit.legend(out, i)}`,
});
