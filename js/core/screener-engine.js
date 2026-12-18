/* 選股條件引擎
   每個條件用 registerCondition({...}) 註冊，放在 screener/ 底下（一個檔可以放一個或多個條件），
   再到 screener/manifest.json 加一行檔名即可。範本：screener/_template.js

   條件定義：
   {
     id: 'foreignBuyStreak', name: '外資連買',
     group: 'chip' | 'tech' | 'radar',          // 出現在哪個分頁
     side: 'bull' | 'bear',                      // 偏多（紅）／偏空（綠）
     description: '…',
     params: [{ key, label, type:'int'|'number'|'bool', default, min, max, step }],
     test(s, p, X) → null（不符合）或 { tag: '外資連買 5日', value: 數字（排序用）, ...其他欄位 }
   }
   s：一檔股票的資料（見下方 makeStock）；p：參數；X：小工具（TA、指標計算、連續天數…） */
(function () {
  'use strict';
  const defs = new Map();
  const order = [];
  let manifest = [];

  function register(def) {
    if (!def || !def.id || typeof def.test !== 'function') throw new Error('選股條件缺少 id 或 test');
    if (!['chip', 'tech', 'radar'].includes(def.group)) throw new Error(`條件 ${def.id} 的 group 必須是 chip / tech / radar`);
    def.params = def.params || []; def.side = def.side || 'bull'; def.short = def.short || def.name;
    if (!defs.has(def.id)) order.push(def.id);
    defs.set(def.id, def);
  }

  const saved = () => { const s = Store.get(); s.screener = s.screener || { params: {} }; s.screener.params = s.screener.params || {}; return s.screener; };
  function getParams(id) {
    const d = defs.get(id); if (!d) return {};
    const sv = saved().params[id] || {}; const o = {};
    for (const p of d.params) o[p.key] = IndicatorEngine.sanitize(p, p.key in sv ? sv[p.key] : p.default);
    return o;
  }
  function setParam(id, key, v) {
    const d = defs.get(id); const p = d && d.params.find(x => x.key === key); if (!p) return;
    const all = saved().params; all[id] = all[id] || {}; all[id][key] = IndicatorEngine.sanitize(p, v); Store.save();
    U.bus.emit('screener:changed', { id });
  }
  function resetParams(id) { delete saved().params[id]; Store.save(); U.bus.emit('screener:changed', { id }); }

  /* ---------- 小工具 ---------- */
  // 從最後一天往前數，符合 pred 的連續天數與累計（null 視為中斷）
  function streak(arr, pred) {
    let n = 0, sum = 0;
    for (let i = arr.length - 1; i >= 0; i--) { const v = arr[i]; if (v == null || !pred(v)) break; n++; sum += v; }
    return { n, sum };
  }
  // 台股升降單位（股票）；ETF 價格 50 元以下 0.01、以上 0.05
  function tick(price, isEtf) {
    if (isEtf) return price < 50 ? 0.01 : 0.05;
    if (price < 10) return 0.01; if (price < 50) return 0.05; if (price < 100) return 0.1;
    if (price < 500) return 0.5; if (price < 1000) return 1; return 5;
  }
  // 漲跌停價：參考價 ×(1±10%) 再依升降單位捨去（近似官方算法）
  function limitPrice(ref, up, isEtf) {
    const raw = ref * (up ? 1.1 : 0.9);
    const t = tick(raw, isEtf);
    const v = up ? Math.floor(raw / t + 1e-9) * t : Math.ceil(raw / t - 1e-9) * t;
    return Math.round(v * 100) / 100;
  }

  /* ---------- 資料集 → 每檔股票物件 ---------- */
  // dataset.stocks 每列：[code, name, mkt, high[], low[], close[], vol[], chg, pct, amt, foreign[], trust[], dealer[], finChg, rev]
  //   rev＝[最新營收年月 'YYYY-MM', [近 3 個月營收年增率 %（新→舊）]] 或 null
  function makeStock(r) {
    const [code, name, mkt, high, low, close, vol, chg, pct, amt, foreign, trust, dealer, finChg, rev] = r;
    const n = close.length - 1;
    const s = {
      code, name, market: mkt === 'O' ? 'TPEx' : 'TWSE', isEtf: code.startsWith('00'),
      isCommon: /^[1-9]\d{3}$/.test(code),          // 一般股票（排除 ETF、特別股、存託憑證…）
      high, low, close, vol, chg, pct, amt, foreign, trust, dealer, finChg,
      revYm: rev ? rev[0] : null, revYoy: rev ? rev[1] : null,
      c: close[n], v: vol[n], traded: close[n] != null,
      cache: {},
    };
    s.prevClose = s.c != null && chg != null ? Math.round((s.c - chg) * 100) / 100 : null;
    s.f = foreign[foreign.length - 1]; s.t = trust[trust.length - 1]; s.d = dealer[dealer.length - 1];
    // 技術計算用：去掉沒成交的日子
    s.bars = () => s.cache.bars || (s.cache.bars = close.map((c, i) => (c == null ? null : { h: high[i], l: low[i], c, o: c, v: vol[i] })).filter(Boolean));
    return s;
  }

  const X = {
    TA: null, streak, tick, limitPrice,
    // 指標計算（用個股頁的指標檔，參數可覆寫），有快取
    ind(s, id, params) {
      const k = id + JSON.stringify(params || {});
      return s.cache[k] || (s.cache[k] = IndicatorEngine.compute(id, s.bars(), params));
    },
    ma(s, n, back = 0) {
      const b = s.bars(); const end = b.length - back; if (end < n) return null;
      let t = 0; for (let i = end - n; i < end; i++) t += b[i].c; return t / n;
    },
    last: arr => arr[arr.length - 1],
    prev: (arr, k = 1) => arr[arr.length - 1 - k],
  };

  /* ---------- 執行 ---------- */
  // 對全部股票跑一個條件，回傳 Map(code → 結果)
  function runOne(id, stocks) {
    const d = defs.get(id); const p = getParams(id); const out = new Map();
    X.TA = window.TA;
    for (const s of stocks) {
      if (!s.traded) continue;
      try { const r = d.test(s, p, X); if (r) out.set(s.code, Object.assign({ id, side: d.side, tag: d.short, value: 0 }, r)); }
      catch (e) { /* 單檔資料不足就略過 */ }
    }
    return out;
  }

  window.ScreenerEngine = {
    register, setManifest(m) { manifest = m || []; }, manifest: () => manifest,
    get: id => defs.get(id),
    list: group => order.map(id => defs.get(id)).filter(d => !group || d.group === group),
    getParams, setParam, resetParams, makeStock, runOne, X,
  };
})();
