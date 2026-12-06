/* 回測引擎（給 pages/backtest.js 用）
   - 資料：data/backtest/pack.bin（全部股票日 K 打包，scripts/build_backtest_pack.py 產生）
   - 條件：下面 COND 清單，每個條件吃一檔股票的 K 棒 S，回傳每一天「成立／不成立」
   - 規則：收盤後看條件 → 隔天開盤價買／賣；一檔股票同時間只持有一筆
   新增條件：在 COND 加一筆 { id, name, group, params, fn(S, p) → 布林陣列 } 即可，畫面會自動產生輸入框。 */
(function () {
  'use strict';
  const isNum = v => v != null && !isNaN(v);

  // ---------------------------------------------------------------- 資料
  // base：'pack'＝5 年完整資料（回測用）、'recent'＝最近 300 天（今日訊號用，小很多）
  const packs = {};
  let pack = null;
  async function load(onProgress, base = 'pack') {
    if (packs[base]) return packs[base];
    const meta = await Data.get(`backtest/${base}.json`);
    const r = await fetch(`data/backtest/${base}.bin`, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`讀取回測資料失敗（${r.status}）：請先執行 python scripts/build_backtest_pack.py`);
    // 邊下載邊回報進度
    const total = meta.bytes || +r.headers.get('content-length') || 0;
    const reader = r.body.getReader(); const parts = []; let got = 0;
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      parts.push(value); got += value.length;
      if (onProgress) onProgress(`下載資料 ${(got / 1e6).toFixed(1)}${total ? ' / ' + (total / 1e6).toFixed(1) : ''} MB`);
    }
    let buf = new Uint8Array(got); let off = 0;
    for (const p of parts) { buf.set(p, off); off += p.length; }
    if (buf[0] === 0x1f && buf[1] === 0x8b) {      // gzip（伺服器沒有自動解壓時）
      if (onProgress) onProgress('解壓縮中…');
      buf = new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    }
    const I = new Int32Array(buf.buffer, buf.byteOffset, buf.byteLength >> 2);
    const stocks = []; let p = 0;
    for (const [code, name, market, n, common] of meta.stocks) {
      stocks.push({ code, name, market, n, common: !!common, etf: /^00/.test(code), off: p, I });
      p += n * 6;
    }
    if (p !== I.length) throw new Error('回測資料格式不符，請重新執行 build_backtest_pack.py');
    const P = { meta, dates: meta.dates, stocks, I, byCode: new Map(stocks.map((s, i) => [s.code, i])) };
    packs[base] = P; if (base === 'pack') pack = P;
    return P;
  }

  // 解開一檔股票 → { t（交易日序號）, o, h, l, c, v }（一般陣列，給 TA 用）
  function series(st) {
    const { I } = st; const n = st.n, b = st.off;
    const t = new Array(n), o = new Array(n), h = new Array(n), l = new Array(n), c = new Array(n), v = new Array(n);
    let d = 0, cc = 0;
    for (let i = 0; i < n; i++) {
      d += I[b + i]; cc += I[b + n + i];
      t[i] = d; c[i] = cc / 100;
      o[i] = (cc + I[b + 2 * n + i]) / 100; h[i] = (cc + I[b + 3 * n + i]) / 100; l[i] = (cc + I[b + 4 * n + i]) / 100;
      v[i] = I[b + 5 * n + i];
    }
    return { st, n, t, o, h, l, c, v, memo: new Map() };
  }
  const M = (S, key, fn) => { if (!S.memo.has(key)) S.memo.set(key, fn()); return S.memo.get(key); };

  // ---------------------------------------------------------------- 共用計算
  const ma = (S, n, type) => M(S, `ma${type || 'S'}${n}`, () => (type === 'E' ? TA.ema(S.c, n) : TA.sma(S.c, n)));
  const runCount = cond => { let k = 0; return cond.map(x => (k = x ? k + 1 : 0)); };
  const rising = (a, i) => i > 0 && isNum(a[i]) && isNum(a[i - 1]) && a[i] > a[i - 1];
  const falling = (a, i) => i > 0 && isNum(a[i]) && isNum(a[i - 1]) && a[i] < a[i - 1];
  const bars = S => M(S, 'bars', () => S.c.map((c, i) => ({ o: S.o[i], h: S.h[i], l: S.l[i], c, v: S.v[i] })));
  function kd(S, n) {
    return M(S, 'kd' + n, () => {
      const hh = TA.highest(S.h, n), ll = TA.lowest(S.l, n);
      const rsv = S.c.map((c, i) => (hh[i] == null ? null : hh[i] === ll[i] ? 50 : (c - ll[i]) / (hh[i] - ll[i]) * 100));
      const k = TA.cnSma(rsv, 3, 1, 50), d = TA.cnSma(k, 3, 1, 50);
      return { k, d };
    });
  }
  function rsi(S, n) {
    return M(S, 'rsi' + n, () => {
      const ch = TA.change(S.c, 1);
      const up = TA.rma(ch.map(v => (v == null ? null : Math.max(v, 0))), n), dn = TA.rma(ch.map(v => (v == null ? null : Math.max(-v, 0))), n);
      return up.map((u, i) => (u == null || dn[i] == null ? null : dn[i] === 0 ? 100 : 100 - 100 / (1 + u / dn[i])));
    });
  }
  function macd(S, f, s, g) {
    return M(S, `macd${f},${s},${g}`, () => {
      const dif = TA.op(TA.ema(S.c, f), TA.ema(S.c, s), (a, b) => a - b);
      const sig = TA.ema(dif, g);
      return { dif, sig };
    });
  }
  function boll(S, n, k) {
    return M(S, `boll${n},${k}`, () => {
      const mid = ma(S, n), up = [], low = [];
      for (let i = 0; i < S.n; i++) {
        if (mid[i] == null) { up.push(null); low.push(null); continue; }
        let s = 0; for (let j = i - n + 1; j <= i; j++) s += (S.c[j] - mid[i]) ** 2;
        const sd = Math.sqrt(s / n); up.push(mid[i] + k * sd); low.push(mid[i] - k * sd);
      }
      return { mid, up, low };
    });
  }
  function supertrend(S, n, mult) {
    return M(S, `st${n},${mult}`, () => {
      const { h: H, l: L, c: C } = S; const N = S.n;
      const tr = C.map((_, i) => (i ? Math.max(H[i] - L[i], Math.abs(H[i] - C[i - 1]), Math.abs(L[i] - C[i - 1])) : H[i] - L[i]));
      const atr = TA.rma(tr, n); const fu = new Array(N).fill(null), fd = new Array(N).fill(null), d = new Array(N).fill(0);
      for (let i = 0; i < N; i++) {
        if (atr[i] == null) continue;
        const hl2 = (H[i] + L[i]) / 2, up = hl2 - mult * atr[i], dn = hl2 + mult * atr[i];
        const pu = i ? fu[i - 1] : null, pd = i ? fd[i - 1] : null, pc = i ? C[i - 1] : null;
        fu[i] = pu != null && pc > pu ? Math.max(up, pu) : up;
        fd[i] = pd != null && pc < pd ? Math.min(dn, pd) : dn;
        let x = (i ? d[i - 1] : 0) || 1;
        if (pd != null && C[i] > pd) x = 1; else if (pu != null && C[i] < pu) x = -1;
        d[i] = x;
      }
      return d;
    });
  }
  function aiba(S, trend) {
    return M(S, 'aiba' + trend, () => {
      const def = IndicatorEngine.get('aiba');
      if (!def) throw new Error('相場流指標沒有載入');
      const p = {}; def.params.forEach(x => { p[x.key] = x.default; }); p.trend = trend;
      return def.calc(bars(S), p, TA);
    });
  }
  const sel = (value, label) => ({ value, label });

  // ---------------------------------------------------------------- 條件清單
  const COND = [
    { id: 'turn', name: '神奇迴轉', params: [
      { key: 'dir', label: '', type: 'select', default: 'dn', options: [sel('dn', '下跌計數'), sel('up', '上漲計數')] },
      { key: 'mode', label: '', type: 'select', default: 'eq', options: [sel('eq', '剛好數到'), sel('ge', '數到以上')] },
      { key: 'cnt', label: '', nm: '數到幾', type: 'int', default: 9, min: 1, max: 40, suffix: '' },
      { key: 'n', label: '和幾天前比', type: 'int', default: 4, min: 1, max: 20 },
    ], fn(S, p) {
      const r = TA.ref(S.c, p.n);
      const k = runCount(S.c.map((v, i) => r[i] != null && (p.dir === 'dn' ? v < r[i] : v > r[i])));
      return k.map(x => (p.mode === 'eq' ? x === p.cnt : x >= p.cnt));
    } },
    { id: 'aiba', name: '相場流', params: [
      { key: 'sig', label: '', type: 'select', default: 'anyB', options: [
        sel('anyB', 'B 任一買訊'), sel('下半身', 'B 下半身'), sel('鳥嘴', 'B 鳥嘴'), sel('N大', 'B N 大'), sel('物別', 'B 物別'),
        sel('anyS', 'S 任一賣訊'), sel('逆下半身', 'S 逆下半身'), sel('逆鳥嘴', 'S 逆鳥嘴'), sel('逆N大', 'S 逆 N 大'), sel('逆物別', 'S 逆物別'),
        sel('brk5', '陰線跌破 5 日線'), sel('back5', '陽線站回 5 日線'), sel('ppp', 'PPP 多頭排列中'), sel('rppp', '逆 PPP 空頭排列中')] },
      { key: 'trend', label: '趨勢過濾', type: 'select', default: 'ma60', options: [sel('none', '不過濾'), sel('ma60', '60 日線方向'), sel('ppp', '只在 PPP／逆 PPP')] },
    ], fn(S, p) {
      if (p.sig === 'brk5' || p.sig === 'back5') {
        const m5 = ma(S, 5), { c, o } = S;
        return c.map((v, i) => i > 0 && isNum(m5[i]) && isNum(m5[i - 1]) && (p.sig === 'brk5'
          ? v < o[i] && v < m5[i] && (c[i - 1] > m5[i - 1] || c[i - 1] > o[i - 1])
          : v > o[i] && v > m5[i] && (c[i - 1] < m5[i - 1] || c[i - 1] < o[i - 1])));
      }
      const a = aiba(S, p.trend);
      if (p.sig === 'ppp') return a.ppp;
      if (p.sig === 'rppp') return a.rppp;
      if (p.sig === 'anyB') return a.buy;
      if (p.sig === 'anyS') return a.sell;
      const why = p.sig.startsWith('逆') ? a.sellWhy : a.buyWhy;
      return why.map(w => w.includes(p.sig));
    } },
    { id: 'maPos', name: '收盤 vs 均線', params: [
      { key: 'mode', label: '', type: 'select', default: 'above', options: [sel('above', '收盤在均線之上'), sel('below', '收盤在均線之下'), sel('up', '收盤向上突破均線'), sel('dn', '收盤向下跌破均線')] },
      { key: 'n', label: '均線天數', type: 'int', default: 20, min: 2, max: 400 },
      { key: 'type', label: '', type: 'select', default: 'S', options: [sel('S', 'SMA'), sel('E', 'EMA')] },
    ], fn(S, p) {
      const m = ma(S, p.n, p.type);
      if (p.mode === 'up') return TA.crossover(S.c, m);
      if (p.mode === 'dn') return TA.crossunder(S.c, m);
      return S.c.map((v, i) => isNum(m[i]) && (p.mode === 'above' ? v > m[i] : v < m[i]));
    } },
    { id: 'maCross', name: '均線交叉', params: [
      { key: 'mode', label: '', type: 'select', default: 'golden', options: [sel('golden', '黃金交叉（短穿過長）'), sel('dead', '死亡交叉（短跌破長）'), sel('above', '短均線在長均線上'), sel('below', '短均線在長均線下')] },
      { key: 'f', label: '短', type: 'int', default: 5, min: 2, max: 200 },
      { key: 's', label: '長', type: 'int', default: 20, min: 3, max: 400 },
    ], fn(S, p) {
      const a = ma(S, p.f), b = ma(S, p.s);
      if (p.mode === 'golden') return TA.crossover(a, b);
      if (p.mode === 'dead') return TA.crossunder(a, b);
      return a.map((v, i) => isNum(v) && isNum(b[i]) && (p.mode === 'above' ? v > b[i] : v < b[i]));
    } },
    { id: 'maSlope', name: '均線方向', params: [
      { key: 'mode', label: '', type: 'select', default: 'up', options: [sel('up', '均線向上'), sel('dn', '均線向下')] },
      { key: 'n', label: '均線天數', type: 'int', default: 60, min: 2, max: 400 },
    ], fn(S, p) { const m = ma(S, p.n); return m.map((_, i) => (p.mode === 'up' ? rising(m, i) : falling(m, i))); } },
    { id: 'maAlign', name: '均線排列', params: [
      { key: 'mode', label: '', type: 'select', default: 'bull', options: [sel('bull', '多頭排列（短>中>長且都向上）'), sel('bear', '空頭排列（短<中<長且都向下）')] },
      { key: 'a', label: '短', type: 'int', default: 5, min: 2, max: 100 },
      { key: 'b', label: '中', type: 'int', default: 20, min: 3, max: 200 },
      { key: 'c', label: '長', type: 'int', default: 60, min: 5, max: 400 },
    ], fn(S, p) {
      const A = ma(S, p.a), B = ma(S, p.b), C = ma(S, p.c);
      return A.map((_, i) => (p.mode === 'bull'
        ? rising(A, i) && rising(B, i) && rising(C, i) && A[i] > B[i] && B[i] > C[i]
        : falling(A, i) && falling(B, i) && falling(C, i) && A[i] < B[i] && B[i] < C[i]));
    } },
    { id: 'bias', name: '乖離率', params: [
      { key: 'mode', label: '', type: 'select', default: 'le', options: [sel('le', '低於（跌深）'), sel('ge', '高於（漲多）')] },
      { key: 'x', label: '%', nm: '乖離 %', type: 'number', default: -10, min: -80, max: 200 },
      { key: 'n', label: '均線天數', type: 'int', default: 20, min: 2, max: 400 },
    ], fn(S, p) { const m = ma(S, p.n); return S.c.map((v, i) => isNum(m[i]) && (p.mode === 'le' ? (v / m[i] - 1) * 100 <= p.x : (v / m[i] - 1) * 100 >= p.x)); } },
    { id: 'kd', name: 'KD', params: [
      { key: 'mode', label: '', type: 'select', default: 'golden', options: [sel('golden', '黃金交叉，且 K 低於（0＝不限）'), sel('dead', '死亡交叉，且 K 高於（0＝不限）'), sel('kLow', 'K 值低於'), sel('kHigh', 'K 值高於')] },
      { key: 'lv', label: '', nm: 'K 門檻', type: 'number', default: 20, min: 0, max: 100 },
      { key: 'n', label: 'RSV 天數', type: 'int', default: 9, min: 2, max: 60 },
    ], fn(S, p) {
      const { k, d } = kd(S, p.n);
      if (p.mode === 'golden') return TA.crossover(k, d).map((x, i) => x && (!p.lv || k[i] < p.lv));
      if (p.mode === 'dead') return TA.crossunder(k, d).map((x, i) => x && (!p.lv || k[i] > p.lv));
      return k.map(v => isNum(v) && (p.mode === 'kLow' ? v < p.lv : v > p.lv));
    } },
    { id: 'rsi', name: 'RSI', params: [
      { key: 'mode', label: '', type: 'select', default: 'below', options: [sel('below', '低於'), sel('above', '高於'), sel('up', '向上穿越'), sel('dn', '向下穿越')] },
      { key: 'lv', label: '', nm: 'RSI 門檻', type: 'number', default: 30, min: 0, max: 100 },
      { key: 'n', label: '天數', type: 'int', default: 14, min: 2, max: 60 },
    ], fn(S, p) {
      const r = rsi(S, p.n);
      if (p.mode === 'up') return TA.crossover(r, p.lv);
      if (p.mode === 'dn') return TA.crossunder(r, p.lv);
      return r.map(v => isNum(v) && (p.mode === 'below' ? v < p.lv : v > p.lv));
    } },
    { id: 'macd', name: 'MACD', params: [
      { key: 'mode', label: '', type: 'select', default: 'golden', options: [sel('golden', 'DIF 上穿訊號線（柱轉正）'), sel('dead', 'DIF 下穿訊號線（柱轉負）'), sel('pos', '柱狀體 > 0'), sel('neg', '柱狀體 < 0'), sel('difPos', 'DIF > 0（零軸上）'), sel('difNeg', 'DIF < 0（零軸下）')] },
      { key: 'f', label: '快', type: 'int', default: 12, min: 2, max: 100 },
      { key: 's', label: '慢', type: 'int', default: 26, min: 3, max: 200 },
      { key: 'g', label: '訊號', type: 'int', default: 9, min: 2, max: 50 },
    ], fn(S, p) {
      const { dif, sig } = macd(S, p.f, p.s, p.g);
      if (p.mode === 'golden') return TA.crossover(dif, sig);
      if (p.mode === 'dead') return TA.crossunder(dif, sig);
      return dif.map((v, i) => isNum(v) && (p.mode === 'difPos' ? v > 0 : p.mode === 'difNeg' ? v < 0 : isNum(sig[i]) && (p.mode === 'pos' ? v > sig[i] : v < sig[i])));
    } },
    { id: 'boll', name: '布林通道', params: [
      { key: 'mode', label: '', type: 'select', default: 'backLow', options: [
        sel('backLow', '跌破下軌後收回'), sel('belowLow', '收盤在下軌之下'), sel('aboveUp', '收盤在上軌之上'), sel('backUp', '突破上軌後跌回'),
        sel('breakUp', '收盤向上突破上軌'), sel('geMid', '收盤在中軌之上'), sel('ltMid', '收盤在中軌之下')] },
      { key: 'n', label: '天數', type: 'int', default: 20, min: 5, max: 100 },
      { key: 'k', label: '倍數', type: 'number', default: 2, min: 0.5, max: 4 },
    ], fn(S, p) {
      const { mid, up, low } = boll(S, p.n, p.k); const c = S.c;
      const ok = i => isNum(low[i]);
      const prev = i => i > 0 && ok(i - 1);
      return c.map((v, i) => {
        if (!ok(i)) return false;
        switch (p.mode) {
          case 'backLow': return prev(i) && c[i - 1] < low[i - 1] && v > low[i];
          case 'belowLow': return v < low[i];
          case 'aboveUp': return v > up[i];
          case 'backUp': return prev(i) && c[i - 1] > up[i - 1] && v < up[i];
          case 'breakUp': return prev(i) && c[i - 1] <= up[i - 1] && v > up[i];
          case 'geMid': return v >= mid[i];
          default: return v < mid[i];
        }
      });
    } },
    { id: 'brk', name: '突破／跌破', params: [
      { key: 'mode', label: '', type: 'select', default: 'high', options: [sel('high', '收盤突破前 N 日最高價'), sel('low', '收盤跌破前 N 日最低價')] },
      { key: 'n', label: 'N', type: 'int', default: 20, min: 2, max: 250 },
    ], fn(S, p) {
      const r = TA.ref(p.mode === 'high' ? TA.highest(S.h, p.n) : TA.lowest(S.l, p.n), 1);
      return S.c.map((v, i) => isNum(r[i]) && (p.mode === 'high' ? v > r[i] : v < r[i]));
    } },
    { id: 'st', name: '超級趨勢', params: [
      { key: 'mode', label: '', type: 'select', default: 'flipUp', options: [sel('flipUp', '轉多'), sel('flipDn', '轉空'), sel('isUp', '多方中'), sel('isDn', '空方中')] },
      { key: 'n', label: 'ATR 天數', type: 'int', default: 10, min: 2, max: 100 },
      { key: 'm', label: '倍數', type: 'number', default: 3, min: 0.5, max: 10 },
    ], fn(S, p) {
      const d = supertrend(S, p.n, p.m);
      return d.map((x, i) => (p.mode === 'flipUp' ? i > 0 && x === 1 && d[i - 1] === -1 : p.mode === 'flipDn' ? i > 0 && x === -1 && d[i - 1] === 1 : p.mode === 'isUp' ? x === 1 : x === -1));
    } },
    { id: 'vol', name: '成交量', params: [
      { key: 'mode', label: '', type: 'select', default: 'above', options: [sel('above', '大於均量的'), sel('below', '小於均量的')] },
      { key: 'k', label: '倍', type: 'number', default: 2, min: 0.1, max: 20 },
      { key: 'n', label: '均量天數', type: 'int', default: 20, min: 2, max: 120 },
    ], fn(S, p) {
      const m = TA.ref(M(S, 'vma' + p.n, () => TA.sma(S.v, p.n)), 1);       // 和「前 N 日」均量比
      return S.v.map((v, i) => isNum(m[i]) && m[i] > 0 && (p.mode === 'above' ? v > m[i] * p.k : v < m[i] * p.k));
    } },
    { id: 'chg', name: '當日漲跌幅', params: [
      { key: 'mode', label: '', type: 'select', default: 'ge', options: [sel('ge', '漲幅 ≥'), sel('le', '漲幅 ≤（負數＝跌）')] },
      { key: 'x', label: '%', nm: '漲跌幅 %', type: 'number', default: 5, min: -10, max: 10 },
    ], fn(S, p) { return S.c.map((v, i) => i > 0 && (p.mode === 'ge' ? (v / S.c[i - 1] - 1) * 100 >= p.x : (v / S.c[i - 1] - 1) * 100 <= p.x)); } },
    { id: 'streak', name: '連續漲跌', params: [
      { key: 'mode', label: '', type: 'select', default: 'dn', options: [sel('dn', '連續收黑（收盤比前一天低）'), sel('up', '連續收紅（收盤比前一天高）')] },
      { key: 'n', label: '天數 ≥', type: 'int', default: 3, min: 1, max: 20 },
    ], fn(S, p) { return runCount(S.c.map((v, i) => i > 0 && (p.mode === 'up' ? v > S.c[i - 1] : v < S.c[i - 1]))).map(k => k >= p.n); } },
  ];
  const byId = new Map(COND.map(c => [c.id, c]));

  function defaults(id) { const d = byId.get(id); const p = {}; d.params.forEach(x => { p[x.key] = x.default; }); return p; }
  function describe(cond) {
    const d = byId.get(cond.id); if (!d) return '?';
    const parts = d.params.map(x => {
      const v = cond.p[x.key] ?? x.default;
      if (x.type === 'select') return (x.options.find(o => o.value === v) || {}).label || v;
      return (x.label ? x.label + ' ' : '') + v;
    });
    return d.name + '：' + parts.join(' ');
  }

  // 把多個條件合併（all＝全部成立、any＝任一成立）
  function combine(S, conds, mode) {
    if (!conds.length) return null;
    const arrs = conds.map(c => byId.get(c.id).fn(S, Object.assign(defaults(c.id), c.p)));
    const out = new Array(S.n);
    for (let i = 0; i < S.n; i++) {
      let r = mode === 'any' ? false : true;
      for (const a of arrs) { if (mode === 'any') { if (a[i]) { r = true; break; } } else if (!a[i]) { r = false; break; } }
      out[i] = r;
    }
    return out;
  }

  // ---------------------------------------------------------------- 回測
  /* cfg = { side: 'long'（做多）|'short'（放空）, borrow（放空借券費 %）,
             buy:{mode, conds}（進場：做多＝買進、放空＝融券賣出）, sell:{mode, conds}（出場：賣出／回補）, stopLoss, takeProfit, trail, maxHold,
             from, to (YYYY-MM-DD), universe: 'common'|'all'|'codes', codes:[], minVol, minPx, fee, tax, taxEtf } */
  // 共用的前置處理：日期區間、股票清單、成本公式
  function prep(P, cfg) {
    const { dates } = P;
    const d0 = lowerBound(dates, cfg.from || dates[0]);
    const d1 = upperBound(dates, cfg.to || dates[dates.length - 1]) - 1;
    if (d1 < d0) throw new Error('日期區間內沒有交易日');
    const short = cfg.side === 'short';
    if (!cfg.buy.conds.length) throw new Error(short ? '至少要有一個放空條件' : '至少要有一個買進條件');
    if (!cfg.sell.conds.length && !cfg.stopLoss && !cfg.takeProfit && !cfg.trail && !cfg.maxHold) throw new Error(`至少要有一個${short ? '回補' : '賣出'}條件（或停損／停利／最多持有天數）`);
    let list;
    if (cfg.universe === 'codes') list = cfg.codes.map(c => P.byCode.get(c)).filter(i => i != null).map(i => P.stocks[i]);
    else list = P.stocks.filter(s => cfg.universe === 'all' ? (s.common || s.etf) : s.common);
    if (!list.length) throw new Error('股票範圍是空的（代號找不到，或自選清單沒有股票）');
    const fee = cfg.fee / 100, borrow = (cfg.borrow || 0) / 100;
    // 報酬：做多＝先買後賣；放空＝先融券賣出（付證交稅＋借券費）、之後買回
    const retFn = tax => (short
      ? (a, b) => (a * (1 - fee - tax - borrow) - b * (1 + fee)) / a
      : (a, b) => (b * (1 - fee - tax)) / (a * (1 + fee)) - 1);
    const W = { sl: '停損', tp: '停利', tr: '移動停利', sig: short ? '回補訊號' : '賣出訊號' };
    return { d0, d1, short, list, fee, borrow, retFn, W };
  }

  /* 一檔股票跑一次：找出所有交易，呼叫 push(交易)
     E.path＝要記下持有期間每天收盤（資金模擬用）；E.scale＝分批進場 { n 批, mode: signal|up|down, x % } */
  function simStock(S, cfg, E, buy, sell, push) {
    const { d0, d1, short, W } = E;
    const tax = ((S.st.etf ? cfg.taxEtf : cfg.tax) || 0) / 100;
    const ret = E.retFn(tax);
    const vma = M(S, 'vma20', () => TA.sma(S.v, 20));
    const okAt = i => (!cfg.minVol || (isNum(vma[i]) && vma[i] >= cfg.minVol)) && (!cfg.minPx || S.c[i] >= cfg.minPx);
    const sc = E.scale && E.scale.n > 1 ? E.scale : null;
    const inR = i => S.t[i] >= d0 && S.t[i] <= d1;
    let pos = null;
    for (let i = 0; i < S.n; i++) {
      if (S.t[i] < d0) continue;
      if (S.t[i] > d1) break;
      const last = i + 1 >= S.n || !inR(i + 1);              // 明天已超出區間
      if (pos) {
        if (i < pos.ei) continue;
        const c = S.c[i]; pos.peak = short ? Math.min(pos.peak, c) : Math.max(pos.peak, c);   // 放空時記最低收盤
        const g = short ? -(c / pos.avg - 1) * 100 : (c / pos.avg - 1) * 100;                   // 目前帳面賺幾 %（用平均成本）
        const back = short ? (c / pos.peak - 1) * 100 : (1 - c / pos.peak) * 100;               // 從最有利的位置回吐幾 %
        let why = null;
        if (cfg.stopLoss && g <= -cfg.stopLoss) why = W.sl;
        else if (cfg.takeProfit && g >= cfg.takeProfit) why = W.tp;
        else if (cfg.trail && back >= cfg.trail) why = W.tr;
        else if (sell && sell[i]) why = W.sig;
        else if (cfg.maxHold && i - pos.ei + 1 >= cfg.maxHold) why = '持有到期';
        else if (last) why = '區間結束';
        if (why) {
          const xi = why === '區間結束' || last ? i : i + 1;
          const xp = xi === i ? S.c[i] : S.o[xi];
          const t = { s: S.st, sig: pos.sig, ed: S.t[pos.ei], ep: pos.px, xd: S.t[xi], xp, days: xi - pos.ei, why, open: why === '區間結束', amt: pos.amt, tax };
          if (pos.adds.length) {                                 // 分批：每批投入一樣多錢，報酬取平均
            t.adds = pos.adds;
            t.ret = (ret(pos.px, xp) + pos.adds.reduce((a, x) => a + ret(x.px, xp), 0)) / (pos.adds.length + 1);
          } else t.ret = ret(pos.px, xp);
          if (E.path) { t.pt = S.t.slice(pos.ei, xi + 1); t.pc = S.c.slice(pos.ei, xi + 1); }
          push(t);
          pos = null;
        } else if (sc && !last && pos.adds.length < sc.n - 1 && S.o[i + 1] > 0) {
          const k = pos.adds.length + 1;                         // 第 k 次加碼
          const g1 = short ? -(c / pos.px - 1) * 100 : (c / pos.px - 1) * 100;   // 和第一批價格比
          const add = sc.mode === 'signal' ? buy[i] : sc.mode === 'up' ? g1 >= sc.x * k : g1 <= -sc.x * k;
          if (add) {
            pos.adds.push({ d: S.t[i + 1], px: S.o[i + 1] });
            pos.avg = (pos.px + pos.adds.reduce((a, x) => a + x.px, 0)) / (pos.adds.length + 1);
          }
        }
        continue;
      }
      if (!last && buy[i] && okAt(i) && S.o[i + 1] > 0) {
        pos = { sig: S.t[i], ei: i + 1, px: S.o[i + 1], avg: S.o[i + 1], peak: S.o[i + 1], adds: [], amt: (vma[i] || 0) * S.c[i] };
      }
    }
  }

  const tick = async (state, onProgress, msg) => {
    if (performance.now() - state.t0 > 60) { if (onProgress) onProgress(msg()); await new Promise(r => setTimeout(r, 0)); state.t0 = performance.now(); }
  };

  async function run(cfg, onProgress) {
    const P = await load(onProgress);
    const { dates } = P;
    const E = prep(P, cfg);
    const { d0, d1, list, retFn } = E;
    const pf = cfg.pf && cfg.pf.on ? cfg.pf : null;
    if (pf) { E.path = true; E.scale = { n: Math.max(1, Math.min(10, pf.n | 0)), mode: pf.add, x: pf.addX || 0 }; }

    const trades = []; const base = [];
    const tk = { t0: performance.now() }; let done = 0;
    for (const st of list) {
      done++; await tick(tk, onProgress, () => `計算中 ${done} / ${list.length} 檔`);
      if (st.n < 2) continue;
      const S = series(st);
      let buy, sell;
      try { buy = combine(S, cfg.buy.conds, cfg.buy.mode); sell = combine(S, cfg.sell.conds, cfg.sell.mode); }
      catch (e) { throw new Error(`${st.code} 計算條件失敗：${e.message}`); }
      simStock(S, cfg, E, buy, sell, t => trades.push(t));
      S.memo.clear();
    }
    if (onProgress) onProgress('整理結果…');

    // 對照組：同樣的股票、區間、門檻，每隔 H 天隨便買一次、抱 H 天（H＝策略平均持有天數）
    const closed = trades;
    const H = Math.max(1, Math.round(closed.reduce((a, t) => a + t.days, 0) / (closed.length || 1)));
    if (closed.length) {
      for (const st of list) {
        if (st.n < H + 2) continue;
        const S = series(st);
        const tax = (st.etf ? cfg.taxEtf : cfg.tax) / 100;
        const vma = TA.sma(S.v, 20); const ret = retFn(tax);
        for (let i = 0; i + H + 1 < S.n; i += H) {
          if (S.t[i] < d0 || S.t[i + H + 1] > d1) continue;
          if (cfg.minVol && !(isNum(vma[i]) && vma[i] >= cfg.minVol)) continue;
          if (cfg.minPx && S.c[i] < cfg.minPx) continue;
          const b = S.o[i + 1], s = S.o[i + H + 1];
          if (b > 0 && s > 0) base.push(ret(b, s));
        }
      }
    }
    const out = { trades, stats: stats(trades.map(t => t.ret), trades), base: stats(base), H, dates, list: list.length, d0, d1 };
    if (pf) { if (onProgress) onProgress('模擬資金…'); out.pf = portfolio(out, cfg, pf); }
    return out;
  }

  // ---------------------------------------------------------------- 資金模擬
  /* pf = { capital 起始資金, size: 'pct'|'amt', pct 每檔占總資產 %, amt 每檔固定金額, maxPos 最多同時持有幾檔（0＝不限）,
            n 分幾批, add 加碼時機, addX, lot: 'lot'（整張）|'odd'（零股）, pri 錢不夠時誰先: 'value'|'random'|'code' }
     每天的順序：開盤先賣（出場）→ 加碼 → 新買進 → 收盤結算資產 */
  function portfolio(r, cfg, pf) {
    const { trades, dates, d0, d1 } = r;
    const short = cfg.side === 'short';
    const fee = cfg.fee / 100, borrow = (cfg.borrow || 0) / 100;
    const lot = pf.lot === 'odd' ? 1 : 1000;
    const nB = Math.max(1, Math.min(10, pf.n | 0));
    const cap = Math.max(1, +pf.capital || 0);
    // 隨機用固定種子，同樣設定每次結果一樣
    let seed = 12345; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const entries = new Map();
    for (const t of trades) { if (!entries.has(t.ed)) entries.set(t.ed, []); entries.get(t.ed).push(t); }
    const pri = pf.pri === 'random' ? null : pf.pri === 'code' ? (a, b) => a.s.code.localeCompare(b.s.code) : (a, b) => b.amt - a.amt;

    let cash = cap, equity = cap;
    const open = []; const taken = [];
    const sk = { cash: 0, slots: 0, lot: 0, addCash: 0 }; let adds = 0;
    const curve = [], dd = [];
    let peak = cap, mdd = 0, mddPeakD = d0, mddLowD = d0, peakD = d0, sumExpo = 0, sumPos = 0;
    // 0050 當大盤對照
    let bench = null;
    const bi = pack.byCode.get('0050');
    if (bi != null) {
      const B = series(pack.stocks[bi]); const m = new Map(); B.t.forEach((d, i) => m.set(d, B.c[i]));
      bench = { m, c0: null, last: null, curve: [], peak: 0, mdd: 0 };
    }

    const batchAmt = () => (pf.size === 'amt' ? +pf.amt || 0 : equity * (+pf.pct || 0) / 100) / nB;
    function buyBatch(p, px, amt) {
      amt = Math.min(amt, cash);
      const sh = Math.floor(amt / (px * (short ? 1 : 1 + fee)) / lot) * lot;
      if (sh <= 0) return false;
      const cost = short ? sh * px : sh * px * (1 + fee);      // 放空：先把等值現金押著當保證金（簡化）
      cash -= cost; p.b.push({ sh, px, cost });
      return true;
    }
    function closeVal(p, c) {                                  // 用價格 c 估算這個部位現在值多少
      let v = 0;
      for (const b of p.b) v += short ? b.cost + b.sh * (b.px - c) : b.sh * c;
      return v;
    }
    function closePos(p, xp) {
      let got = 0, cost = 0, sh = 0;
      for (const b of p.b) {
        cost += b.cost; sh += b.sh;
        got += short ? b.cost + b.sh * (b.px * (1 - fee - p.t.tax - borrow) - xp * (1 + fee)) : b.sh * xp * (1 - fee - p.t.tax);
      }
      cash += got;
      taken.push({ t: p.t, sh, cost, pnl: got - cost, ret: got / cost - 1, batches: p.b.length });
    }

    for (let d = d0; d <= d1; d++) {
      // 1) 出場
      for (let k = open.length - 1; k >= 0; k--) if (open[k].t.xd === d) { closePos(open[k], open[k].t.xp); open.splice(k, 1); }
      // 2) 加碼
      for (const p of open) {
        const ad = p.t.adds; if (!ad) continue;
        while (p.ai < ad.length && ad[p.ai].d <= d) {
          const a = ad[p.ai++];
          if (a.d !== d) continue;
          if (buyBatch(p, a.px, batchAmt())) adds++; else sk.addCash++;
        }
      }
      // 3) 新買進
      const todays = entries.get(d);
      if (todays) {
        const arr = todays.slice();
        if (pri) arr.sort(pri); else for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
        for (const t of arr) {
          if (pf.maxPos && open.length >= pf.maxPos) { sk.slots++; continue; }
          const amt = batchAmt();
          if (cash < amt * 0.999 && cash < t.ep * lot * (1 + fee)) { sk.cash++; continue; }
          const p = { t, b: [], j: 0, ai: 0, last: t.ep };
          if (!buyBatch(p, t.ep, amt)) { if (cash >= amt * 0.999) sk.lot++; else sk.cash++; continue; }
          open.push(p);
        }
      }
      // 4) 收盤結算
      let inv = 0;
      for (const p of open) {
        const { pt, pc } = p.t;
        while (p.j + 1 < pt.length && pt[p.j + 1] <= d) p.j++;
        if (pt[p.j] <= d) p.last = pc[p.j];
        inv += closeVal(p, p.last);
      }
      equity = cash + inv;
      sumExpo += equity > 0 ? Math.min(1, Math.max(0, inv / equity)) : 0; sumPos += open.length;
      if (equity > peak) { peak = equity; peakD = d; }
      const ddv = peak > 0 ? (equity / peak - 1) * 100 : 0;
      if (ddv < mdd) { mdd = ddv; mddPeakD = peakD; mddLowD = d; }
      curve.push({ d, v: equity }); dd.push({ d, v: ddv });
      if (bench) {
        let c = bench.m.get(d);
        if (c != null) {
          // 0050 在 2025/6 做過 1 拆 4，價格突然變成約 1/4：偵測到就把之後的價格乘回來
          if (bench.raw != null && c / bench.raw < 0.6) bench.f = (bench.f || 1) * Math.round(bench.raw / c);
          bench.raw = c; c *= bench.f || 1;
          if (bench.c0 == null) bench.c0 = c; bench.last = c;
        }
        if (bench.c0 != null) {
          const v = cap * bench.last / bench.c0; bench.curve.push({ d, v });
          bench.peak = Math.max(bench.peak, v); bench.mdd = Math.min(bench.mdd, (v / bench.peak - 1) * 100);
        }
      }
    }
    // 區間結束還沒賣的（理論上 simStock 已經在最後一天出場，這裡只是保險）
    for (const p of open) closePos(p, p.last);

    const days = d1 - d0 + 1;
    const yrs = Math.max(1 / 365, (new Date(dates[d1]) - new Date(dates[d0])) / 864e5 / 365.25);
    const cagr = v => (v > 0 ? (Math.pow(v / cap, 1 / yrs) - 1) * 100 : -100);
    // 每年報酬
    const years = []; let prevEnd = cap, prevB = cap;
    for (let i = 0; i < curve.length; i++) {
      const y = dates[curve[i].d].slice(0, 4);
      const endOfYear = i === curve.length - 1 || dates[curve[i + 1].d].slice(0, 4) !== y;
      if (!endOfYear) continue;
      const bv = bench && bench.curve.length ? (bench.curve.find(x => x.d === curve[i].d) || {}).v : null;
      years.push({ y, start: prevEnd, end: curve[i].v, ret: (curve[i].v / prevEnd - 1) * 100, bret: bv != null ? (bv / prevB - 1) * 100 : null });
      prevEnd = curve[i].v; if (bv != null) prevB = bv;
    }
    const tr = taken.map(x => x.ret);
    const bEnd = bench && bench.curve.length ? bench.curve[bench.curve.length - 1].v : null;
    return {
      cap, final: equity, total: (equity / cap - 1) * 100, cagr: cagr(equity), mdd, mddPeak: mddPeakD, mddLow: mddLowD,
      expo: sumExpo / days * 100, avgPos: sumPos / days, taken, tstats: stats(tr, taken.map(x => ({ days: x.t.days, open: x.t.open, s: x.t.s }))),
      skip: sk, adds, curve, dd, years,
      bench: bEnd != null ? { total: (bEnd / cap - 1) * 100, cagr: cagr(bEnd), mdd: bench.mdd, curve: bench.curve } : null,
      pnl: taken.reduce((a, x) => a + x.pnl, 0),
    };
  }

  // ---------------------------------------------------------------- 參數掃描
  /* axes：1～2 個要掃的參數 [{ ref: 'buy.0.cnt' | 'sell.1.n' | 'top.stopLoss', from, to, step }]
     opt：{ split: 'YYYY-MM-DD'（之前＝訓練、之後＝驗證） }
     做法：每檔股票只解碼一次，所有參數組合輪流跑，速度比一組一組跑快很多。 */
  function axisValues(a) {
    const out = []; const step = Math.abs(+a.step) || 1;
    const lo = Math.min(+a.from, +a.to), hi = Math.max(+a.from, +a.to);
    for (let v = lo, k = 0; v <= hi + 1e-9 && k < 500; v = lo + step * ++k) out.push(+v.toFixed(6));
    return out;
  }
  function setRef(cfg, ref, v) {
    const [g, idx, key] = ref.split('.');
    if (g === 'top') cfg[idx] = v; else cfg[g].conds[+idx].p[key] = v;
  }
  function getRef(cfg, ref) {
    const [g, idx, key] = ref.split('.');
    if (g === 'top') return cfg[idx];
    const c = cfg[g].conds[+idx]; if (!c) return undefined;
    return c.p[key] ?? (byId.get(c.id).params.find(x => x.key === key) || {}).default;
  }
  async function scan(cfg, axes, opt, onProgress) {
    const P = await load(onProgress);
    const vals = axes.map(axisValues);
    if (vals.some(v => !v.length)) throw new Error('掃描範圍是空的，請檢查「從／到／間隔」');
    const combos = [];
    if (vals.length === 1) vals[0].forEach(a => combos.push([a]));
    else vals[0].forEach(a => vals[1].forEach(b => combos.push([a, b])));
    if (combos.length > 600) throw new Error(`組合太多（${combos.length} 組），請加大間隔或縮小範圍（最多 600 組）`);
    const cfgs = combos.map(vs => { const c = JSON.parse(JSON.stringify(cfg)); axes.forEach((a, k) => setRef(c, a.ref, vs[k])); return c; });
    const E = prep(P, cfgs[0]);
    cfgs.forEach(c => prep(P, c));                             // 每組都檢查一次條件是否合理
    const split = opt.split ? lowerBound(P.dates, opt.split) : null;
    const buckets = combos.map(() => []);
    const tk = { t0: performance.now() }; let done = 0;
    for (const st of E.list) {
      done++; await tick(tk, onProgress, () => `掃描中 ${done} / ${E.list.length} 檔（${combos.length} 組參數）`);
      if (st.n < 2) continue;
      const S = series(st);
      const cache = new Map();
      const comb = g => { const k = JSON.stringify(g); if (!cache.has(k)) cache.set(k, combine(S, g.conds, g.mode)); return cache.get(k); };
      for (let k = 0; k < cfgs.length; k++) {
        const c = cfgs[k];
        let buy, sell;
        try { buy = comb(c.buy); sell = comb(c.sell); } catch (e) { throw new Error(`${st.code} 計算條件失敗：${e.message}`); }
        simStock(S, c, E, buy, sell, t => buckets[k].push({ ret: t.ret, days: t.days, open: t.open, s: t.s, ed: t.ed }));
      }
      S.memo.clear();
    }
    if (onProgress) onProgress('整理結果…');
    const rows = combos.map((vs, k) => {
      const ts = buckets[k];
      const tr = split == null ? ts : ts.filter(t => t.ed < split), te = split == null ? [] : ts.filter(t => t.ed >= split);
      const st = a => stats(a.map(t => t.ret), a);
      return { vals: vs, all: st(ts), train: st(tr), test: st(te) };
    });
    return { rows, axes, vals, split, dates: P.dates, d0: E.d0, d1: E.d1, list: E.list.length };
  }

  function stats(rs, trades) {
    const n = rs.length; if (!n) return { n: 0 };
    let w = 0, sw = 0, sl = 0, best = -Infinity, worst = Infinity, sum = 0;
    for (const r of rs) { sum += r; if (r > 0) { w++; sw += r; } else sl += r; if (r > best) best = r; if (r < worst) worst = r; }
    const sorted = rs.slice().sort((a, b) => a - b);
    const o = { n, win: w / n * 100, avg: sum / n * 100, med: sorted[n >> 1] * 100, avgWin: w ? sw / w * 100 : null, avgLoss: n > w ? sl / (n - w) * 100 : null, pf: sl ? sw / -sl : null, best: best * 100, worst: worst * 100 };
    if (trades) {
      o.hold = trades.reduce((a, t) => a + t.days, 0) / n;
      o.open = trades.filter(t => t.open).length;
      o.stocks = new Set(trades.map(t => t.s.code)).size;
    }
    return o;
  }

  // ---------------------------------------------------------------- 今日訊號
  /* strats：[{ id, cfg }]（cfg 和回測一樣）；watch：自選股代號
     回傳每個策略：最後一個交易日收盤出現「進場訊號」的股票（明天開盤就是規則上的進場點），
     以及自選股裡出現「出場訊號」的股票。用最近 300 天的小資料包算。 */
  async function today(strats, watch, onProgress) {
    const P = await load(onProgress, 'recent');
    const L = P.dates.length - 1;
    const wset = new Set(watch);
    const uni = strats.map(s => {
      const u = s.cfg.universe;
      if (u === 'watch') return st => wset.has(st.code);
      if (u === 'codes') { const set = new Set(Array.isArray(s.cfg.codes) ? s.cfg.codes : String(s.cfg.codes || '').split(/[\s,，、]+/).filter(Boolean)); return st => set.has(st.code); }
      return u === 'all' ? st => st.common || st.etf : st => st.common;
    });
    const out = strats.map(s => ({ id: s.id, buy: [], sell: [], err: null }));
    const tk = { t0: performance.now() }; let done = 0;
    for (const st of P.stocks) {
      done++; await tick(tk, onProgress, () => `檢查中 ${done} / ${P.stocks.length} 檔`);
      if (st.n < 2) continue;
      const inU = uni.map(f => f(st)), inW = wset.has(st.code);
      if (!inW && !inU.some(Boolean)) continue;
      const S = series(st); const i = S.n - 1;
      if (S.t[i] !== L) continue;                              // 最後一天沒交易（停牌等）
      const vma = M(S, 'vma20', () => TA.sma(S.v, 20));
      const row = () => ({ code: st.code, name: st.name, market: st.market, c: S.c[i], pct: i ? (S.c[i] / S.c[i - 1] - 1) * 100 : 0, v: S.v[i], vma: vma[i], amt: (vma[i] || 0) * S.c[i] });
      strats.forEach((s, k) => {
        if (out[k].err) return;
        const c = s.cfg;
        try {
          if (inU[k] && c.buy.conds.length) {
            const b = combine(S, c.buy.conds, c.buy.mode);
            const ok = (!c.minVol || (isNum(vma[i]) && vma[i] >= c.minVol)) && (!c.minPx || S.c[i] >= c.minPx);
            if (b[i] && ok) out[k].buy.push(row());
          }
          if (inW && c.sell.conds.length) {
            const x = combine(S, c.sell.conds, c.sell.mode);
            if (x[i]) out[k].sell.push(row());
          }
        } catch (e) { out[k].err = `${st.code}：${e.message}`; }
      });
      S.memo.clear();
    }
    out.forEach(o => { o.buy.sort((a, b) => b.amt - a.amt); o.sell.sort((a, b) => b.amt - a.amt); });
    return { date: P.dates[L], res: out };
  }

  function lowerBound(a, x) { let l = 0, r = a.length; while (l < r) { const m = (l + r) >> 1; if (a[m] < x) l = m + 1; else r = m; } return l; }
  function upperBound(a, x) { let l = 0, r = a.length; while (l < r) { const m = (l + r) >> 1; if (a[m] <= x) l = m + 1; else r = m; } return l; }

  window.Backtest = { load, run, scan, today, getRef, axisValues, stats, COND, get: id => byId.get(id), defaults, describe, loaded: () => !!pack, meta: () => pack && pack.meta };
})();
