/* 資料讀取：前端只讀 data/ 底下的靜態 JSON
   路徑一律相對於 data/，例如 Data.get('sample/stocks.json') */
(function () {
  'use strict';
  const cache = new Map();
  const BASE = 'data/';

  const Data = {
    get(path, { fresh = false } = {}) {
      if (!fresh && cache.has(path)) return cache.get(path);
      const p = fetch(BASE + path, { cache: 'no-cache' }).then(r => {
        if (!r.ok) throw new Error(`讀取資料失敗（${r.status}）：data/${path}`);
        return r.json();
      });
      cache.set(path, p);
      p.catch(() => cache.delete(path)); // 失敗不要快取，下次可重試
      return p;
    },
    // 一次讀多個，回傳 {path: json}
    async getAll(paths) {
      const out = {};
      await Promise.all(paths.map(async p => { out[p] = await Data.get(p); }));
      return out;
    },
    clear() { cache.clear(); },

    // 個股日 K：檔案裡是精簡陣列 [t,o,h,l,c,v]，這裡轉成 {t,o,h,l,c,v}（只轉一次）
    async kline(code) {
      const j = await Data.get(`kline/${code}.json`);
      if (!j._bars) j._bars = j.bars.map(b => ({ t: b[0], o: b[1], h: b[2], l: b[3], c: b[4], v: b[5] }));
      return { code: j.code, name: j.name, market: j.market, bars: j._bars };
    },
    // 最新報價：回傳 {date, get(code) → {c,chg,pct,v,o,h,l,amt} | null}
    async quotes() {
      const j = await Data.get('quotes.json');
      return {
        date: j.date,
        get(code) {
          const r = j.q[code]; if (!r) return null;
          const o = {}; j.fields.forEach((k, i) => { o[k] = r[i]; }); return o;
        },
      };
    },
  };
  window.Data = Data;
})();
