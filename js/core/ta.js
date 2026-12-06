/* 技術分析小函式庫（給 indicators/ 底下的指標檔使用）
   所有函式都吃「陣列」回傳「等長陣列」，資料不足的位置為 null。
   命名同時提供兩種風格，方便從其他平台改寫：
   - TradingView Pine 風格：sma, ema, rma, highest, lowest, crossover, crossunder, change
   - 富途牛牛／通達信風格：MA, EMA, SMA(X,N,M), HHV, LLV, REF, CROSS, COUNT, BARSLAST */
(function () {
  'use strict';
  const isNum = v => v != null && !isNaN(v);

  function sma(src, n) {
    const out = new Array(src.length).fill(null); let sum = 0, cnt = 0;
    for (let i = 0; i < src.length; i++) {
      const v = src[i];
      if (isNum(v)) { sum += v; cnt++; }
      if (i >= n && isNum(src[i - n])) { sum -= src[i - n]; cnt--; }
      if (cnt === n) out[i] = sum / n;
    }
    return out;
  }
  // 指數移動平均：第一個值用前 n 筆的簡單平均當起點
  function ema(src, n) {
    const out = new Array(src.length).fill(null); const k = 2 / (n + 1);
    let prev = null, seed = [], i0 = src.findIndex(isNum);
    if (i0 < 0) return out;
    for (let i = i0; i < src.length; i++) {
      const v = src[i]; if (!isNum(v)) { out[i] = prev; continue; }
      if (prev == null) { seed.push(v); if (seed.length === n) { prev = seed.reduce((a, b) => a + b, 0) / n; out[i] = prev; } continue; }
      prev = v * k + prev * (1 - k); out[i] = prev;
    }
    return out;
  }
  // Wilder 平滑（RSI 用）
  function rma(src, n) {
    const out = new Array(src.length).fill(null); let prev = null, seed = [];
    for (let i = 0; i < src.length; i++) {
      const v = src[i]; if (!isNum(v)) continue;
      if (prev == null) { seed.push(v); if (seed.length === n) { prev = seed.reduce((a, b) => a + b, 0) / n; out[i] = prev; } continue; }
      prev = (prev * (n - 1) + v) / n; out[i] = prev;
    }
    return out;
  }
  // 中式 SMA(X,N,M)：Y = (M*X + (N-M)*Y') / N；init 為起始值（預設第一筆 X）
  function cnSma(src, n, m, init) {
    const out = new Array(src.length).fill(null); let prev = init != null ? init : null;
    for (let i = 0; i < src.length; i++) {
      const v = src[i]; if (!isNum(v)) continue;
      prev = prev == null ? v : (m * v + (n - m) * prev) / n; out[i] = prev;
    }
    return out;
  }
  function highest(src, n) { return windowFn(src, n, Math.max); }
  function lowest(src, n) { return windowFn(src, n, Math.min); }
  function windowFn(src, n, fn) {
    const out = new Array(src.length).fill(null);
    for (let i = n - 1; i < src.length; i++) {
      let r = null;
      for (let j = i - n + 1; j <= i; j++) { if (!isNum(src[j])) { r = null; break; } r = r == null ? src[j] : fn(r, src[j]); }
      out[i] = r;
    }
    return out;
  }
  // REF(X, n)：n 根之前的值
  function ref(src, n) { return src.map((_, i) => (i - n >= 0 && i - n < src.length ? src[i - n] : null)); }
  function change(src, n = 1) { const r = ref(src, n); return src.map((v, i) => (isNum(v) && isNum(r[i]) ? v - r[i] : null)); }
  // a 由下往上穿越 b（b 可以是數字）
  function crossover(a, b) {
    const B = typeof b === 'number' ? a.map(() => b) : b;
    return a.map((v, i) => i > 0 && isNum(v) && isNum(B[i]) && isNum(a[i - 1]) && isNum(B[i - 1]) && a[i - 1] <= B[i - 1] && v > B[i]);
  }
  function crossunder(a, b) {
    const B = typeof b === 'number' ? a.map(() => b) : b;
    return a.map((v, i) => i > 0 && isNum(v) && isNum(B[i]) && isNum(a[i - 1]) && isNum(B[i - 1]) && a[i - 1] >= B[i - 1] && v < B[i]);
  }
  // COUNT(cond, n)：最近 n 根條件成立的次數
  function count(cond, n) { return cond.map((_, i) => { let c = 0; for (let j = Math.max(0, i - n + 1); j <= i; j++) if (cond[j]) c++; return c; }); }
  // BARSLAST(cond)：距離上一次條件成立過了幾根
  function barslast(cond) { let last = -1; return cond.map((c, i) => { if (c) last = i; return last < 0 ? null : i - last; }); }
  // 兩陣列逐項運算：op(a, b, (x, y) => x - y)
  function op(a, b, fn) {
    const B = Array.isArray(b) ? b : a.map(() => b);
    return a.map((v, i) => (isNum(v) && isNum(B[i]) ? fn(v, B[i]) : null));
  }
  // 從 K 棒取出欄位：field(bars, 'c') → 收盤價陣列（o 開 / h 高 / l 低 / c 收 / v 量）
  function field(bars, k) { return bars.map(b => b[k]); }

  window.TA = {
    isNum, sma, ema, rma, cnSma, highest, lowest, ref, change, crossover, crossunder, count, barslast, op, field,
    // 富途／通達信風格別名
    MA: sma, EMA: ema, SMA: cnSma, HHV: highest, LLV: lowest, REF: ref, CROSS: crossover, COUNT: count, BARSLAST: barslast,
  };
})();
