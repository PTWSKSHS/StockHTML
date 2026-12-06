/* 選股條件範本（這個檔沒有列在 manifest.json，所以不會被載入）
   使用方式：複製成新檔（例如 my-rsi.js），修改後在 screener/manifest.json 加一行 { "file": "my-rsi.js", "enabled": true }

   s（一檔股票）可以用的欄位：
     s.code / s.name / s.market('TWSE'|'TPEx') / s.isEtf / s.isCommon（一般股票）
     s.c 今日收盤、s.chg 漲跌、s.pct 漲跌幅%、s.v 今日量(張)、s.amt 成交值(億)、s.prevClose 參考價
     s.close[] / s.high[] / s.low[] / s.vol[]   最近 70 天（沒成交的日子是 null）
     s.bars()                                   去掉沒成交日子的 K 棒 [{h,l,c,v}]
     s.foreign[] / s.trust[] / s.dealer[]       最近 20 天法人買賣超(張)；s.f / s.t / s.d 是今天
     s.finChg                                   今天融資增減(張)
   X 小工具：
     X.TA（技術分析函式庫）、X.ind(s, 'kd' | 'macd' | 其他指標id, 參數)、X.ma(s, n, 往前幾天)
     X.streak(陣列, 條件) → {n 連續天數, sum 累計}、X.last(陣列)、X.prev(陣列, k)
   回傳 null＝不符合；回傳 { tag: '顯示的標籤', value: 排序用數字 }＝符合 */

registerCondition({
  id: 'rsiOversold', name: 'RSI 超賣', group: 'tech', side: 'bull',
  description: 'RSI(N) 低於門檻',
  params: [
    { key: 'n', label: 'RSI 天數', type: 'int', default: 14, min: 2, max: 60 },
    { key: 'th', label: '門檻', type: 'number', default: 30, min: 1, max: 99 },
  ],
  test(s, p, X) {
    const c = s.bars().map(b => b.c);
    const up = c.map((v, i) => (i ? Math.max(v - c[i - 1], 0) : 0));
    const dn = c.map((v, i) => (i ? Math.max(c[i - 1] - v, 0) : 0));
    const au = X.TA.rma(up, p.n), ad = X.TA.rma(dn, p.n);
    const rsi = ad[ad.length - 1] ? 100 - 100 / (1 + au[au.length - 1] / ad[ad.length - 1]) : 100;
    return rsi < p.th ? { tag: `RSI ${rsi.toFixed(0)}`, value: -rsi } : null;
  },
});
