/* 相場師朗「相場流」線圖訊號（主圖疊加＋K 棒標記＋背景色）
   定義依相場師朗官方網站（aibashiro.jp）的用語解說整理，2026-12 查證：
   - 下半身：5 日線「橫盤或上彎」，陽線，K 棒實體一半以上突出到 5 日線上方（開盤在 5 日線下）
     逆下半身：5 日線「橫盤或下彎」，陰線，實體一半以上跌到 5 日線下方（開盤在 5 日線上）
     官方補充：理想型是先在 5 日線下面走一段，第一次站上 → 參數「前一天收在 5 日線下」
   - 鳥嘴（くちばし）：5 日線由下往上穿過 20 日線，且 20 日線也向上（20 日線向下時的黃金交叉不算）
     逆鳥嘴：5 日線向下穿過 20 日線，且 20 日線向下
   - 物別（ものわかれ）：5 日線靠近 20 日線但沒有交叉，又轉頭往原方向走；5、20 日線都向上（逆向相反）
     官方沒有給「靠近」的數字 → 參數「靠近距離 %」
   - N 大：5 日線穿過 20 日線後先拉回一段，再轉頭往上（像 N 字），比物別更強；逆 N 大相反
     官方沒有給天數 → 參數「交叉後幾天內」
   - PPP：均線由短到長依序排列、全部向上（官方用 5>10>20>50>100；入門版 5>20>60）；逆 PPP 相反
     官方：PPP 時下半身勝率很高；均線糾結（沒有排列）時不要做
   - 出場：官方說「跌破 5 日線」是重要的獲利了結訊號（空單：站回 5 日線）
   - 盤整（七顆星）：連續 7 根小實體 K 棒 —— 這一項是你原本程式裡的自訂判斷，官方網站沒有這個名詞
   ※ 這些是規則化的近似，原作者是看圖主觀判斷；請搭配回測與自己的經驗使用。 */
(function () {
  const TREND = [
    { value: 'none', label: '不過濾（全部標示）' },
    { value: 'ma60', label: '60 日線向上才標買、向下才標賣（建議）' },
    { value: 'ppp', label: '只在 PPP 標買、逆 PPP 標賣（最嚴格）' },
  ];

  registerIndicator({
    id: 'aiba',
    name: '相場師朗（相場流）',
    short: '相場流',
    type: 'overlay',
    description: '標示下半身、鳥嘴、N 大、物別等買賣訊號，跌破／站回 5 日線出場；背景色顯示 PPP（多頭排列）、逆 PPP、盤整。台股 5 年回測（B 買、第一次破 5MA 賣）：勝率 27.9%、每次平均 -0.55%（已扣成本）：出場太快，手續費吃掉利潤。比較適合拿來看趨勢和位置，不適合機械式照做。',
    params: [
      { key: 'showMA', label: '顯示 5／20／60 日線', type: 'bool', default: true, group: '均線' },
      { key: 'c5', label: '5 日線顏色', type: 'color', default: '#f8fafc', group: '均線' },
      { key: 'c20', label: '20 日線顏色', type: 'color', default: '#facc15', group: '均線' },
      { key: 'c60', label: '60 日線顏色', type: 'color', default: '#3b82f6', group: '均線' },
      { key: 'showLong', label: '標示買進訊號 B', type: 'bool', default: true, group: '訊號' },
      { key: 'showShort', label: '標示賣出（放空）訊號 S', type: 'bool', default: true, group: '訊號' },
      { key: 'showExit', label: '標示出場（跌破／站回 5 日線）', type: 'bool', default: true, group: '訊號' },
      { key: 'detail', label: '標示訊號名稱（關掉只顯示 B／S）', type: 'bool', default: true, group: '訊號' },
      { key: 'trend', label: '趨勢過濾', type: 'select', default: 'ma60', options: TREND, group: '訊號' },
      { key: 'sigKa', label: '下半身／逆下半身', type: 'bool', default: true, group: '要用的訊號' },
      { key: 'sigKu', label: '鳥嘴／逆鳥嘴', type: 'bool', default: true, group: '要用的訊號' },
      { key: 'sigN', label: 'N 大／逆 N 大', type: 'bool', default: true, group: '要用的訊號' },
      { key: 'sigMo', label: '物別／逆物別', type: 'bool', default: true, group: '要用的訊號' },
      { key: 'needBelow', label: '下半身：前一天要收在 5 日線另一側', type: 'bool', default: true, group: '細節參數' },
      { key: 'flatTol', label: '「橫盤」容許誤差 %', type: 'number', default: 0.15, min: 0, max: 2, group: '細節參數' },
      { key: 'near', label: '物別：5 日線靠近 20 日線的距離 %', type: 'number', default: 1.5, min: 0.2, max: 10, group: '細節參數' },
      { key: 'nLook', label: 'N 大：交叉後幾天內', type: 'int', default: 20, min: 5, max: 60, group: '細節參數' },
      { key: 'exitGap', label: '進場後幾天內不算出場（0＝隔天就算）', type: 'int', default: 0, min: 0, max: 20, group: '細節參數' },
      { key: 'bg', label: '背景色：PPP／逆 PPP', type: 'bool', default: true, group: '背景' },
      { key: 'pppMode', label: 'PPP 用哪幾條均線', type: 'select', default: '3', options: [{ value: '3', label: '入門版 5>20>60' }, { value: '5', label: '官方 5>10>20>50>100' }], group: '背景' },
      { key: 'bgStar', label: '背景色：盤整（七顆星，自訂）', type: 'bool', default: false, group: '背景' },
      { key: 'buyColor', label: '買進標示顏色', type: 'color', default: '#ef4444', group: '顏色' },
      { key: 'sellColor', label: '賣出標示顏色', type: 'color', default: '#10b981', group: '顏色' },
      { key: 'exitColor', label: '出場標示顏色', type: 'color', default: '#f5b301', group: '顏色' },
    ],
    label: () => '相場流',
    calc(bars, p, TA) {
      const n = bars.length;
      const c = TA.field(bars, 'c'), o = TA.field(bars, 'o');
      const ma5 = TA.sma(c, 5), ma10 = TA.sma(c, 10), ma20 = TA.sma(c, 20), ma50 = TA.sma(c, 50), ma60 = TA.sma(c, 60), ma100 = TA.sma(c, 100);
      const ok = (...a) => a.every(v => v != null);
      const tol = p.flatTol / 100;
      const upOrFlat = (a, i) => ok(a[i], a[i - 1]) && a[i] >= a[i - 1] * (1 - tol);
      const downOrFlat = (a, i) => ok(a[i], a[i - 1]) && a[i] <= a[i - 1] * (1 + tol);
      const rising = (a, i) => ok(a[i], a[i - 1]) && a[i] > a[i - 1];
      const falling = (a, i) => ok(a[i], a[i - 1]) && a[i] < a[i - 1];

      // PPP／逆 PPP（均線依序排列且全部同向）
      const lines = p.pppMode === '5' ? [ma5, ma10, ma20, ma50, ma100] : [ma5, ma20, ma60];
      const ppp = [], rppp = [];
      for (let i = 0; i < n; i++) {
        const v = lines.map(a => a[i]);
        if (i === 0 || !ok(...v)) { ppp.push(false); rppp.push(false); continue; }
        let up = true, dn = true;
        for (let k = 0; k < lines.length; k++) {
          if (k && !(v[k - 1] > v[k])) up = false;
          if (k && !(v[k - 1] < v[k])) dn = false;
          if (!rising(lines[k], i)) up = false;
          if (!falling(lines[k], i)) dn = false;
        }
        ppp.push(up); rppp.push(dn);
      }

      // 盤整：七顆星（連續 7 根實體小於 60 日平均實體 ×0.8）
      const body = bars.map(b => Math.abs(b.c - b.o));
      const avgBody = TA.sma(body, 60);
      const star = body.map((_, i) => { if (i < 6) return false; for (let k = i - 6; k <= i; k++) if (avgBody[k] == null || !(body[k] < avgBody[k] * 0.8)) return false; return true; });

      const buy = [], sell = [], buyWhy = [], sellWhy = [];
      let lastGolden = -999, lastDead = -999;
      for (let i = 0; i < n; i++) {
        const B = [], S = [];
        if (i >= 2 && ok(ma5[i], ma5[i - 1], ma5[i - 2], ma20[i], ma20[i - 1])) {
          const bull = c[i] > o[i], bear = c[i] < o[i], mid = (c[i] + o[i]) / 2;
          // 下半身／逆下半身
          if (p.sigKa) {
            if (bull && o[i] < ma5[i] && mid >= ma5[i] && upOrFlat(ma5, i) && (!p.needBelow || c[i - 1] < ma5[i - 1])) B.push('下半身');
            if (bear && o[i] > ma5[i] && mid <= ma5[i] && downOrFlat(ma5, i) && (!p.needBelow || c[i - 1] > ma5[i - 1])) S.push('逆下半身');
          }
          // 鳥嘴／逆鳥嘴
          const golden = ma5[i] > ma20[i] && ma5[i - 1] <= ma20[i - 1];
          const dead = ma5[i] < ma20[i] && ma5[i - 1] >= ma20[i - 1];
          if (p.sigKu) {
            if (golden && rising(ma20, i)) B.push('鳥嘴');
            if (dead && falling(ma20, i)) S.push('逆鳥嘴');
          }
          // 5 日線轉折（昨天是低點／高點）
          const turnUp = ma5[i] > ma5[i - 1] && ma5[i - 1] <= ma5[i - 2];
          const turnDn = ma5[i] < ma5[i - 1] && ma5[i - 1] >= ma5[i - 2];
          // N 大：交叉後拉回再轉上（陽線）；物別：沒交叉、靠近 20 日線後轉回
          const nBull = turnUp && bull && ma5[i] > ma20[i] && i - lastGolden <= p.nLook && i - lastGolden >= 2;
          const nBear = turnDn && bear && ma5[i] < ma20[i] && i - lastDead <= p.nLook && i - lastDead >= 2;
          if (p.sigN) { if (nBull) B.push('N大'); if (nBear) S.push('逆N大'); }
          if (p.sigMo) {
            const gapLow = (ma5[i - 1] - ma20[i - 1]) / ma20[i - 1] * 100;
            if (!nBull && turnUp && ma5[i - 1] > ma20[i - 1] && ma5[i] > ma20[i] && gapLow <= p.near && rising(ma20, i)) B.push('物別');
            if (!nBear && turnDn && ma5[i - 1] < ma20[i - 1] && ma5[i] < ma20[i] && -gapLow <= p.near && falling(ma20, i)) S.push('逆物別');
          }
          if (golden) lastGolden = i;
          if (dead) lastDead = i;
        }
        // 趨勢過濾
        const okBuy = p.trend === 'none' || (p.trend === 'ma60' ? rising(ma60, i) : ppp[i]);
        const okSell = p.trend === 'none' || (p.trend === 'ma60' ? falling(ma60, i) : rppp[i]);
        buy.push(okBuy && B.length > 0); buyWhy.push(okBuy ? B : []);
        sell.push(okSell && S.length > 0); sellWhy.push(okSell ? S : []);
      }

      // 出場：陰線收在 5 日線下（前一天還在 5 日線上或是陽線）；空單反之。
      // 只有「先出現 B（S）之後」的第一次才標，看圖時就是一買一賣；進場後 exitGap 天內的不算（FILTER）
      const exitL = [], exitS = [];
      let inL = -1, inS = -1;
      for (let i = 0; i < n; i++) {
        const v = i > 0 && ok(ma5[i], ma5[i - 1]);
        const rl = v && c[i] < o[i] && c[i] < ma5[i] && (c[i - 1] > ma5[i - 1] || c[i - 1] > o[i - 1]);
        const rs = v && c[i] > o[i] && c[i] > ma5[i] && (c[i - 1] < ma5[i - 1] || c[i - 1] < o[i - 1]);
        const el = inL >= 0 && rl && i - inL > p.exitGap;
        const es = inS >= 0 && rs && i - inS > p.exitGap;
        if (el) inL = -1;
        if (es) inS = -1;
        if (inL < 0 && buy[i] && !el) inL = i;
        if (inS < 0 && sell[i] && !es) inS = i;
        exitL.push(el); exitS.push(es);
      }
      const bgc = ppp.map((x, i) => (p.bg && x ? 'rgba(239,68,68,0.10)' : p.bg && rppp[i] ? 'rgba(16,185,129,0.10)' : p.bgStar && star[i] ? 'rgba(250,204,21,0.12)' : null));
      return { ma5, ma20, ma60, ppp, rppp, star, buy, sell, buyWhy, sellWhy, exitL, exitS, bgc };
    },
    plots: p => [
      { key: 'bgc', kind: 'bg', legend: false },
      { key: 'ma5', kind: 'line', color: p.c5, title: 'MA5', visible: p.showMA, lineWidth: 2, lastValue: false },
      { key: 'ma20', kind: 'line', color: p.c20, title: 'MA20', visible: p.showMA, lineWidth: 2, lastValue: false },
      { key: 'ma60', kind: 'line', color: p.c60, title: 'MA60', visible: p.showMA, lastValue: false },
    ],
    markers(bars, out, p) {
      const m = [];
      for (let i = 0; i < bars.length; i++) {
        if (p.showLong && out.buy[i]) m.push({ index: i, position: 'belowBar', shape: 'arrowUp', color: p.buyColor, text: p.detail ? 'B ' + out.buyWhy[i].join('+') : 'B' });
        if (p.showShort && out.sell[i]) m.push({ index: i, position: 'aboveBar', shape: 'arrowDown', color: p.sellColor, text: p.detail ? 'S ' + out.sellWhy[i].join('+') : 'S' });
        if (p.showExit && p.showLong && out.exitL[i]) m.push({ index: i, position: 'aboveBar', shape: 'circle', size: 0.5, color: p.exitColor, text: '破5MA' });
        if (p.showExit && p.showShort && out.exitS[i]) m.push({ index: i, position: 'belowBar', shape: 'circle', size: 0.5, color: p.exitColor, text: '回5MA' });
      }
      return m;
    },
    legendExtra: (out, i) => (out.ppp[i] ? 'PPP 多頭排列' : out.rppp[i] ? '逆 PPP 空頭排列' : out.star[i] ? '盤整（七顆星）' : '均線未排列'),
  });
})();
