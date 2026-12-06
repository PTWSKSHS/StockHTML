/* 今日訊號頁：用你在「回測」頁存的策略，檢查最新一天收盤
   - 哪些股票出現「進場訊號」（照規則，明天開盤就是進場點）
   - 你的自選股有沒有出現「出場訊號」
   計算在 js/core/backtest-engine.js 的 Backtest.today()，資料用 data/backtest/recent.bin（最近 300 天）。 */
(function () {
  const { h, num, pct, updown } = U;
  let cache = null;          // { key, r }：同一天、同樣策略就不重算

  // 範例策略（成績來自 scripts/backtest_signals.py 的 5 年回測）
  const EXAMPLES = [
    { name: '布林下軌反彈（200 日線上）', cfg: { side: 'long', buy: { mode: 'all', conds: [{ id: 'boll', p: { mode: 'backLow' } }, { id: 'maPos', p: { mode: 'above', n: 200 } }] }, sell: { mode: 'any', conds: [{ id: 'boll', p: { mode: 'geMid' } }] }, maxHold: 20 },
      bt: { all: { n: 5732, win: 61.6, avg: 0.23 } } },
    { name: '超級趨勢 轉多買、轉空賣', cfg: { side: 'long', buy: { mode: 'all', conds: [{ id: 'st', p: { mode: 'flipUp' } }] }, sell: { mode: 'any', conds: [{ id: 'st', p: { mode: 'flipDn' } }] }, maxHold: 0 },
      bt: { all: { n: 11891, win: 31.2, avg: 0.95 } } },
  ];
  const BASE = { borrow: 0.08, stopLoss: 0, takeProfit: 0, trail: 0, maxHold: 0, universe: 'common', codes: [], minVol: 500, minPx: 10, fee: 0.1425, tax: 0.3, taxEtf: 0.1 };

  registerPage({
    id: 'signals',
    name: '今日訊號',
    icon: '📡',
    data: ['backtest/recent.json'],

    async render(el, ctx) {
      if (!window.Backtest) await U.loadScript('js/core/backtest-engine.js');
      const meta = ctx.data['backtest/recent.json'];
      const ui = Store.get().ui;
      const list = ui.strategies || (ui.strategies = []);
      const save = () => Store.save();
      const D = d => (d || '').replace(/-/g, '/');
      const lastD = meta.dates[meta.dates.length - 1];

      el.appendChild(h('h2.page-title', '📡 今日訊號'));
      el.appendChild(h('div.page-sub', `用你在「🧪 回測」存的策略，機械式檢查 ${D(lastD)} 收盤：哪些股票符合你的進場規則（照規則是明天開盤進場），以及自選股有沒有出現出場訊號。`));

      const mgrEl = h('div.card.sg-mgr');
      const progEl = h('div.muted.sg-prog');
      const resEl = h('div.sg-res');
      el.append(mgrEl, progEl, resEl);
      el.appendChild(h('p.note', '※ 這是「你自己訂的規則」的檢查結果，不是投資建議，也不保證會漲。停損、停利、最多持有天數要看你自己的買進價和日期，這裡沒辦法替你判斷。訊號以收盤資料計算，盤中不會更新。'));

      const desc = g => (g.conds.length ? g.conds.map(Backtest.describe).join(g.mode === 'any' ? ' 或 ' : ' 且 ') : '（沒有）');
      const btLine = s => {
        const b = s.bt || {}; const a = b.all;
        if (!a || !a.n) return h('span.muted', '還沒有回測成績');
        return h('span.sg-bt', [
          `回測 ${a.n} 次：勝率 `, h('b.' + (a.win >= 50 ? 'up' : 'down'), a.win + '%'), '、每次平均 ', h('b.' + updown(a.avg), pct(a.avg)),
          b.late && b.late.n ? [`｜近期（${D(b.lateFrom).slice(0, 7)} 起）勝率 `, h('b.' + (b.late.win >= 50 ? 'up' : 'down'), b.late.win + '%'), '、每次 ', h('b.' + updown(b.late.avg), pct(b.late.avg))] : null,
          b.pf ? `｜資金模擬年化 ${pct(b.pf.cagr)}、最大回檔 ${b.pf.mdd}%` : null,
        ]);
      };

      function paintMgr() {
        mgrEl.innerHTML = '';
        if (!list.length) {
          U.append(mgrEl, [
            h('div.bt-box-head', [h('b', '你還沒有存任何策略')]),
            h('ol.sg-steps', [
              h('li', '到「🧪 回測」組好買進／賣出條件，按「▶ 開始回測」'),
              h('li', '結果還不錯的話，按「💾 存成我的策略」'),
              h('li', '回到這頁，每天收盤資料更新後就會自動列出符合的股票'),
            ]),
            h('div.sg-actions', [
              h('button.btn.btn-primary', { onclick: () => ctx.navigate('backtest') }, '🧪 到回測頁'),
              h('button.btn', { onclick: () => { EXAMPLES.forEach((x, k) => list.push({ id: 'ex' + Date.now().toString(36) + k, name: x.name, on: true, saved: lastD, cfg: Object.assign(U.clone(BASE), U.clone(x.cfg)), bt: U.clone(x.bt) })); save(); paintMgr(); go(); } }, '先放 2 個範例策略試試'),
            ]),
          ]);
          return;
        }
        mgrEl.appendChild(h('div.bt-box-head', [h('b', `我的策略（${list.length}）`), h('span.muted', '打勾的才會檢查')]));
        list.forEach((s, k) => {
          const SH = s.cfg.side === 'short';
          mgrEl.appendChild(h('div.sg-strat' + (s.on ? '' : '.off'), [
            h('label.sg-chk', [h('input', { type: 'checkbox', checked: s.on, onchange: e => { s.on = e.target.checked; save(); go(); } })]),
            h('div.sg-info', [
              h('div.sg-name', [h('span.badge' + (SH ? '.down' : '.up'), SH ? '放空' : '做多'), h('b', s.name)]),
              h('div.sg-rule', [h('span.' + (SH ? 'down' : 'up'), SH ? '空：' : '買：'), desc(s.cfg.buy)]),
              h('div.sg-rule', [h('span.' + (SH ? 'up' : 'down'), SH ? '補：' : '賣：'), [desc(s.cfg.sell), s.cfg.stopLoss && `停損 ${s.cfg.stopLoss}%`, s.cfg.takeProfit && `停利 ${s.cfg.takeProfit}%`, s.cfg.trail && `移動停利 ${s.cfg.trail}%`, s.cfg.maxHold && `最多 ${s.cfg.maxHold} 天`].filter(Boolean).join('，或 ')]),
              h('div.sg-rule', btLine(s)),
            ]),
            h('div.sg-ops', [
              h('button.btn.btn-xs', { title: '把這個策略載入回測頁', onclick: () => { ui.bt = Object.assign(ui.bt || {}, U.clone(s.cfg), { codes: Array.isArray(s.cfg.codes) ? s.cfg.codes.join(' ') : (s.cfg.codes || '') }); save(); ctx.navigate('backtest'); } }, '🧪 回測'),
              h('button.btn.btn-xs', { onclick: () => { const n = prompt('新名稱：', s.name); if (n && n.trim()) { s.name = n.trim(); save(); paintMgr(); go(); } } }, '✎ 改名'),
              h('button.btn.btn-xs', { onclick: () => { if (confirm(`刪除策略「${s.name}」？`)) { list.splice(k, 1); save(); paintMgr(); go(); } } }, '✕'),
            ]),
          ]));
        });
      }

      async function go() {
        resEl.innerHTML = '';
        const on = list.filter(s => s.on);
        if (!on.length) { progEl.textContent = list.length ? '沒有打勾的策略。' : ''; return; }
        const watch = [...new Set(Watch.lists().flatMap(l => l.codes))];
        const key = JSON.stringify([lastD, on.map(s => [s.id, s.cfg]), watch]);
        let r;
        if (cache && cache.key === key) r = cache.r;
        else {
          try { r = await Backtest.today(on, watch, m => { progEl.textContent = m; }); cache = { key, r }; }
          catch (e) { console.error(e); progEl.textContent = ''; resEl.appendChild(h('div.card.empty.down', '❌ ' + e.message)); return; }
        }
        progEl.textContent = `${D(r.date)} 收盤檢查完成｜自選股共 ${watch.length} 檔`;
        resEl.innerHTML = '';
        const wset = new Set(watch);
        on.forEach((s, k) => paintOne(s, r.res[k], wset));
      }

      function paintOne(s, o, wset) {
        const SH = s.cfg.side === 'short', IN = SH ? '放空' : '買進', OUT = SH ? '回補' : '賣出';
        const card = h('div.card.sg-card');
        card.appendChild(h('div.bt-box-head', [h('b', [h('span.badge' + (SH ? '.down' : '.up'), SH ? '放空' : '做多'), ' ', s.name]), h('span.sg-cnt', [h('span.' + (SH ? 'down' : 'up'), `${IN} ${o.buy.length}`), '｜', h('span.' + (SH ? 'up' : 'down'), `自選股${OUT} ${o.sell.length}`)])]));
        if (o.err) card.appendChild(h('div.down', '計算失敗：' + o.err));
        const tbl = (rows, star) => {
          let all = false; const box = h('div');
          const paint = () => {
            box.innerHTML = '';
            const shown = all ? rows : rows.slice(0, 30);
            U.append(box, [h('div.table-wrap', h('table.tbl.sg-tbl', [
              h('thead', h('tr', ['股票', '收盤', '漲跌幅', '成交量', '20 日均量', ''].map((x, i) => h(i ? 'th' : 'th.l', x)))),
              h('tbody', shown.map(x => h('tr', [
                h('td.l', [h('a.link', { onclick: () => ctx.navigate('stock', { code: x.code }) }, `${x.code} ${x.name}`), x.market === 'TPEx' ? h('span.badge.otc.sm', '櫃') : null]),
                h('td', num(x.c, 2)), h('td.' + updown(x.pct), pct(x.pct)), h('td', num(x.v)), h('td', x.vma != null ? num(Math.round(x.vma)) : '—'),
                h('td', star ? (wset.has(x.code) ? h('span.sg-star', { title: '在你的自選股裡' }, '★') : h('button.btn.btn-xs', { onclick: e => { Watch.add(x.code); e.target.replaceWith(h('span.sg-star', '★')); } }, '☆ 自選')) : ''),
              ]))),
            ])), rows.length > 30 ? h('button.btn.btn-sm', { onclick: () => { all = !all; paint(); } }, all ? '只顯示前 30 檔' : `顯示全部 ${rows.length} 檔`) : null]);
          };
          paint(); return box;
        };
        card.appendChild(h('h3.card-title', `今天收盤出現${IN}訊號（照規則：明天開盤${IN}）`));
        card.appendChild(o.buy.length ? tbl(o.buy, true) : h('div.muted.sg-none', '今天沒有股票符合。'));
        if (o.buy.length > 50) card.appendChild(h('div.note', `訊號很多（${o.buy.length} 檔）。回測時每個訊號都算一筆，實際上錢不夠全買；可以在回測頁打開「💰 資金模擬」看只買得起一部分時的結果，或把條件訂嚴一點。`));
        card.appendChild(h('h3.card-title', `你的自選股出現${OUT}訊號`));
        card.appendChild(s.cfg.sell.conds.length ? (o.sell.length ? tbl(o.sell, false) : h('div.muted.sg-none', `自選股今天都沒有${OUT}訊號。`)) : h('div.muted.sg-none', `這個策略沒有設${OUT}條件（只用停損／停利／天數出場），請自己對照買進價判斷。`));
        resEl.appendChild(card);
      }

      paintMgr();
      go();
    },
  });
})();
