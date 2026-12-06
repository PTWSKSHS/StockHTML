/* 回測頁：自己組合買進／賣出條件、調參數、選日期區間 → 算出勝率
   條件與計算在 js/core/backtest-engine.js；這裡只負責畫面。 */
(function () {
  const { h, num, pct, updown } = U;

  const DEF = () => ({
    side: 'long', borrow: 0.08,
    buy: { mode: 'all', conds: [{ id: 'boll', p: { mode: 'backLow' } }, { id: 'maPos', p: { mode: 'above', n: 200 } }] },
    sell: { mode: 'any', conds: [{ id: 'boll', p: { mode: 'geMid' } }] },
    stopLoss: 0, takeProfit: 0, trail: 0, maxHold: 20,
    from: '', to: '', universe: 'common', codes: '', minVol: 500, minPx: 10,
    fee: 0.1425, tax: 0.3, taxEtf: 0.1,
    pf: PF_DEF(),
    scan: { axes: [{ ref: '', from: 5, to: 13, step: 1 }], split: '', sort: 'avg', minN: 30 },
  });
  const PF_DEF = () => ({ on: false, capital: 1000000, size: 'pct', pct: 10, amt: 100000, maxPos: 10, n: 1, add: 'signal', addX: 5, lot: 'lot', pri: 'value' });
  const SORTS = [['avg', '每次平均報酬（期望值）'], ['win', '勝率'], ['pf', '獲利因子'], ['sum', '總報酬（平均×次數）']];
  let chart = null;
  const killChart = () => { if (chart) { try { chart.remove(); } catch (e) { /* 已經移除 */ } chart = null; } };
  const SHORT_PRESETS = [
    { label: '神奇迴轉：上漲 9 放空、下跌 9 回補', cfg: { buy: { mode: 'all', conds: [{ id: 'turn', p: { dir: 'up', mode: 'eq', cnt: 9 } }] }, sell: { mode: 'any', conds: [{ id: 'turn', p: { dir: 'dn', mode: 'eq', cnt: 9 } }] }, maxHold: 30 } },
    { label: '超級趨勢 轉空放空、轉多回補', cfg: { buy: { mode: 'all', conds: [{ id: 'st', p: { mode: 'flipDn' } }] }, sell: { mode: 'any', conds: [{ id: 'st', p: { mode: 'flipUp' } }] }, maxHold: 0 } },
    { label: '相場流 S → 站回 5 日線', cfg: { buy: { mode: 'all', conds: [{ id: 'aiba', p: { sig: 'anyS', trend: 'ma60' } }] }, sell: { mode: 'any', conds: [{ id: 'aiba', p: { sig: 'back5' } }] }, maxHold: 0 } },
    { label: '跌破 20 日低放空、突破 10 日高回補', cfg: { buy: { mode: 'all', conds: [{ id: 'brk', p: { mode: 'low', n: 20 } }] }, sell: { mode: 'any', conds: [{ id: 'brk', p: { mode: 'high', n: 10 } }] }, maxHold: 0 } },
    { label: '布林上軌跌回（200 日線下）', cfg: { buy: { mode: 'all', conds: [{ id: 'boll', p: { mode: 'backUp' } }, { id: 'maPos', p: { mode: 'below', n: 200 } }] }, sell: { mode: 'any', conds: [{ id: 'boll', p: { mode: 'ltMid' } }] }, maxHold: 20 } },
  ];
  const PRESETS = [
    { label: '布林下軌反彈（200 日線上）', cfg: { buy: { mode: 'all', conds: [{ id: 'boll', p: { mode: 'backLow' } }, { id: 'maPos', p: { mode: 'above', n: 200 } }] }, sell: { mode: 'any', conds: [{ id: 'boll', p: { mode: 'geMid' } }] }, maxHold: 20 } },
    { label: '神奇迴轉：下跌 9 買、上漲 9 賣', cfg: { buy: { mode: 'all', conds: [{ id: 'turn', p: { dir: 'dn', mode: 'eq', cnt: 9 } }] }, sell: { mode: 'any', conds: [{ id: 'turn', p: { dir: 'up', mode: 'eq', cnt: 9 } }] }, maxHold: 30 } },
    { label: '超級趨勢 轉多買、轉空賣', cfg: { buy: { mode: 'all', conds: [{ id: 'st', p: { mode: 'flipUp' } }] }, sell: { mode: 'any', conds: [{ id: 'st', p: { mode: 'flipDn' } }] }, maxHold: 0 } },
    { label: 'RSI(2) 拉回', cfg: { buy: { mode: 'all', conds: [{ id: 'rsi', p: { mode: 'below', lv: 10, n: 2 } }, { id: 'maPos', p: { mode: 'above', n: 200 } }] }, sell: { mode: 'any', conds: [{ id: 'maPos', p: { mode: 'above', n: 5 } }] }, maxHold: 10 } },
    { label: '相場流 B → 破 5 日線', cfg: { buy: { mode: 'all', conds: [{ id: 'aiba', p: { sig: 'anyB', trend: 'ma60' } }] }, sell: { mode: 'any', conds: [{ id: 'aiba', p: { sig: 'brk5' } }] }, maxHold: 0 } },
    { label: '海龜 20 日突破／10 日跌破', cfg: { buy: { mode: 'all', conds: [{ id: 'brk', p: { mode: 'high', n: 20 } }] }, sell: { mode: 'any', conds: [{ id: 'brk', p: { mode: 'low', n: 10 } }] }, maxHold: 0 } },
    { label: 'KD 低檔金叉 → 死叉', cfg: { buy: { mode: 'all', conds: [{ id: 'kd', p: { mode: 'golden', lv: 20 } }] }, sell: { mode: 'any', conds: [{ id: 'kd', p: { mode: 'dead', lv: 0 } }] }, maxHold: 30 } },
  ];
  const UNIVERSE = [['common', '全部上市櫃股票（不含 ETF）'], ['all', '股票＋ETF'], ['watch', '目前的自選清單'], ['codes', '指定代號']];
  let busy = false;

  registerPage({
    id: 'backtest',
    name: '回測',
    icon: '🧪',
    data: ['backtest/pack.json'],
    destroy() { killChart(); },

    async render(el, ctx) {
      if (!window.Backtest) await U.loadScript('js/core/backtest-engine.js');
      const meta = ctx.data['backtest/pack.json'];
      const ui = Store.get().ui;
      const st = ui.bt = Object.assign(DEF(), ui.bt || {});
      st.pf = Object.assign(PF_DEF(), st.pf || {});
      st.scan = Object.assign(DEF().scan, st.scan || {});
      const save = () => Store.save();
      const D = d => (d || '').replace(/-/g, '/');
      const first = meta.dates[0], lastD = meta.dates[meta.dates.length - 1];

      el.appendChild(h('h2.page-title', '🧪 回測'));
      el.appendChild(h('div.page-sub', `自己組合買賣條件，用 ${meta.stocks.length} 檔股票、${D(first)}～${D(lastD)} 的日 K 算勝率。規則：收盤出現訊號 → 隔天開盤價買／賣，已扣手續費與證交稅。`));

      // ---- 方向＋範本 ----
      const presetsEl = h('div.card.bt-presets');
      el.appendChild(presetsEl);
      function paintPresets() {
        presetsEl.innerHTML = '';
        const sideSeg = h('div.seg.big', [['long', '📈 做多（先買後賣）'], ['short', '📉 放空（先賣後買）']].map(([k, l]) => h('button' + (st.side === k ? '.on' : ''), {
          onclick: () => { if (st.side === k) return; st.side = k; const pr = (k === 'short' ? SHORT_PRESETS : PRESETS)[0]; applyPreset(pr); },
        }, l)));
        presetsEl.append(h('div.bt-side', sideSeg), h('div.bt-plist', [h('span.muted', '範本：'), ...(st.side === 'short' ? SHORT_PRESETS : PRESETS).map(pr => h('button.chip', { onclick: () => applyPreset(pr) }, pr.label))]));
        if (st.side === 'short') presetsEl.appendChild(h('div.note', '※ 放空＝融券賣出，股價下跌才賺。實際上不是每檔都能融券，還有融券餘額上限、除權息與股東會前強制回補、平盤以下放空限制，回測沒有考慮這些，結果會比實際好看一點。'));
      }
      function applyPreset(pr) {
        Object.assign(st, U.clone(pr.cfg)); if (!('stopLoss' in pr.cfg)) Object.assign(st, { stopLoss: 0, takeProfit: 0, trail: 0 });
        save(); paintPresets(); paintForm();
      }

      const formEl = h('div.bt-form');
      const runBtn = h('button.btn.btn-primary.bt-run', { onclick: go }, '▶ 開始回測');
      const progEl = h('span.muted.bt-prog');
      const resEl = h('div.bt-res');
      el.append(formEl, h('div.bt-runrow', [runBtn, progEl]));
      const scanSlot = h('div'); el.append(scanSlot, resEl);

      // ---- 條件區 ----
      function paramInput(x, obj, onChange) {
        const v = obj[x.key] ?? x.default;
        if (x.type === 'select') {
          return h('select.inp.bt-sel', { onchange: e => { obj[x.key] = e.target.value; onChange(); } },
            x.options.map(o => h('option', { value: o.value, selected: o.value === v }, o.label)));
        }
        return h('input.inp.bt-num', {
          type: 'number', value: v, step: x.type === 'int' ? 1 : 'any', min: x.min, max: x.max,
          onchange: e => { const n = x.type === 'int' ? parseInt(e.target.value, 10) : parseFloat(e.target.value); obj[x.key] = isNaN(n) ? x.default : n; e.target.value = obj[x.key]; onChange(); },
        });
      }
      function condBox(side, title, cls) {
        const grp = st[side];
        const box = h('div.card.bt-box.' + cls);
        const modeSeg = h('div.seg', [['all', '全部同時成立'], ['any', '任一成立']].map(([k, l]) => h('button' + (grp.mode === k ? '.on' : ''), { onclick: () => { grp.mode = k; save(); paintForm(); } }, l)));
        box.appendChild(h('div.bt-box-head', [h('b', title), grp.conds.length > 1 ? modeSeg : null]));
        grp.conds.forEach((c, idx) => {
          const d = Backtest.get(c.id);
          const typeSel = h('select.inp.bt-sel.bt-type', { onchange: e => { grp.conds[idx] = { id: e.target.value, p: {} }; save(); paintForm(); } },
            Backtest.COND.map(x => h('option', { value: x.id, selected: x.id === c.id }, x.name)));
          box.appendChild(h('div.bt-cond', [
            h('span.bt-idx', String(idx + 1)), typeSel,
            ...(d ? d.params.map(x => h('label.bt-p', [x.label ? h('span', x.label) : null, paramInput(x, c.p, save)])) : [h('span.down', '未知條件')]),
            h('button.btn.btn-xs.btn-ghost.bt-del', { title: '刪除這個條件', onclick: () => { grp.conds.splice(idx, 1); save(); paintForm(); } }, '✕'),
          ]));
        });
        box.appendChild(h('button.btn.btn-sm.bt-add', { onclick: () => { grp.conds.push({ id: side === 'buy' ? 'maCross' : 'maPos', p: side === 'buy' ? {} : { mode: 'dn' } }); save(); paintForm(); } }, '＋ 加一個條件'));
        return box;
      }
      const numField = (label, key, opt = {}) => { const o = opt.obj || st; return h('label.bt-f', [h('span', label), h('input.inp.bt-num' + (opt.wide ? '.bt-wide' : ''), {
        type: 'number', value: o[key], step: opt.step || 'any', min: opt.min ?? 0, max: opt.max,
        onchange: e => { let n = parseFloat(e.target.value); if (isNaN(n)) n = opt.def ?? 0; if (opt.max != null) n = Math.min(opt.max, n); if (opt.min != null) n = Math.max(opt.min, n); o[key] = n; e.target.value = n; save(); if (opt.after) opt.after(); },
      }), opt.unit ? h('span.muted', opt.unit) : null]); };
      const segOf = (obj, key, items, after) => h('div.seg', items.map(([k, l]) => h('button' + (obj[key] === k ? '.on' : ''), { onclick: () => { obj[key] = k; save(); (after || paintForm)(); } }, l)));
      const selOf = (obj, key, items, after) => h('select.inp.bt-sel', { onchange: e => { obj[key] = e.target.value; save(); (after || paintForm)(); } }, items.map(([k, l]) => h('option', { value: k, selected: obj[key] === k }, l)));

      // ---- 資金模擬設定 ----
      function pfBox() {
        const pf = st.pf, S = st.side === 'short';
        const box = h('div.card.bt-box.pf');
        box.appendChild(h('div.bt-box-head', [h('b', '💰 資金模擬'), segOf(pf, 'on', [[false, '關'], [true, '開']])]));
        if (!pf.on) { box.appendChild(h('div.muted', '打開後，會用一筆模擬資金照這個策略實際「買賣」，算出資產變化、年化報酬、最大回檔，並和同期間買 0050 抱著比較。')); return box; }
        const per = pf.size === 'pct' ? `總資產的 ${pf.pct}%` : `${num(pf.amt)} 元`;
        box.appendChild(h('div.bt-fields', [
          numField('起始資金', 'capital', { obj: pf, unit: '元', step: 10000, min: 10000, def: 1000000, wide: true }),
          h('label.bt-f', [h('span', '每檔投入'), segOf(pf, 'size', [['pct', '總資產的 %'], ['amt', '固定金額']]),
            pf.size === 'pct' ? numField('', 'pct', { obj: pf, unit: '%', min: 1, max: 100, def: 10 }) : numField('', 'amt', { obj: pf, unit: '元', step: 10000, min: 1000, def: 100000, wide: true })]),
          numField('最多同時持有', 'maxPos', { obj: pf, unit: '檔（0＝不限，錢用完為止）', step: 1, min: 0, max: 500 }),
          h('label.bt-f', [h('span', '單位'), segOf(pf, 'lot', [['lot', '整張（1000 股）'], ['odd', '可買零股']])]),
          h('label.bt-f', [h('span', `同一天訊號太多、錢不夠時`), selOf(pf, 'pri', [['value', '成交值大的先買'], ['random', '隨機挑'], ['code', '代號小的先買']])]),
        ]));
        // 分批
        const addName = { signal: `持有中再出現${S ? '放空' : '買進'}訊號`, up: `每${S ? '跌' : '漲'} X% 加一批（順勢加碼）`, down: `每${S ? '漲' : '跌'} X% 加一批（攤平）` };
        box.appendChild(h('div.bt-sub', [
          h('div.bt-fields', [
            numField('分批進場：分成', 'n', { obj: pf, unit: '批（1＝一次買滿）', step: 1, min: 1, max: 5, def: 1, after: paintForm }),
            pf.n > 1 ? h('label.bt-f', [h('span', '第 2 批起什麼時候加'), selOf(pf, 'add', Object.entries(addName))]) : null,
            pf.n > 1 && pf.add !== 'signal' ? numField('X＝', 'addX', { obj: pf, unit: '%（和第一批價格比）', min: 0.5, max: 50, def: 5 }) : null,
          ]),
          h('div.note', pf.n > 1
            ? `每檔最多投入 ${per}，分 ${pf.n} 批，每批 1/${pf.n}。第一批在訊號隔天開盤買，之後符合條件才加，最多加到 ${pf.n} 批；出場時全部一起${S ? '回補' : '賣'}。停損／停利改用「平均成本」計算。`
            : `每次訊號投入 ${per}，一次買滿。`),
        ]));
        return box;
      }

      function paintForm() {
        formEl.innerHTML = '';
        const S = st.side === 'short';
        const sellBox = condBox('sell', S ? '回補條件（買回）' : '賣出條件', 'sell');
        sellBox.appendChild(h('div.bt-extra', [
          h('div.muted', `另外（填 0＝不用；任一個先發生就${S ? '回補' : '賣'}）：`),
          h('div.bt-fields', S ? [
            numField('停損：收盤漲超過放空價', 'stopLoss', { unit: '%' }),
            numField('停利：收盤跌超過放空價', 'takeProfit', { unit: '%' }),
            numField('移動停利：從最低收盤反彈', 'trail', { unit: '%' }),
            numField('最多持有', 'maxHold', { unit: '天', step: 1 }),
          ] : [
            numField('停損：收盤跌破買價', 'stopLoss', { unit: '%' }),
            numField('停利：收盤漲超過買價', 'takeProfit', { unit: '%' }),
            numField('移動停利：從最高收盤回落', 'trail', { unit: '%' }),
            numField('最多持有', 'maxHold', { unit: '天', step: 1 }),
          ]),
        ]));
        const uniSel = h('select.inp.bt-sel', { onchange: e => { st.universe = e.target.value; save(); paintForm(); } }, UNIVERSE.map(([k, l]) => h('option', { value: k, selected: st.universe === k }, l)));
        const dateInp = key => h('input.inp.bt-date', { type: 'date', value: st[key] || (key === 'from' ? first : lastD), min: first, max: lastD, onchange: e => { st[key] = e.target.value; save(); } });
        const rangeBox = h('div.card.bt-box.range', [
          h('div.bt-box-head', [h('b', '範圍與成本')]),
          h('div.bt-fields', [
            h('label.bt-f', [h('span', '日期'), dateInp('from'), h('span', '～'), dateInp('to'),
              h('button.btn.btn-xs', { onclick: () => { st.from = ''; st.to = ''; save(); paintForm(); } }, '全部'),
              ...[[1, '近 1 年'], [3, '近 3 年']].map(([y, l]) => h('button.btn.btn-xs', { onclick: () => { const d = new Date(lastD); d.setFullYear(d.getFullYear() - y); st.from = d.toISOString().slice(0, 10); st.to = ''; save(); paintForm(); } }, l))]),
            h('label.bt-f', [h('span', '股票'), uniSel,
              st.universe === 'codes' ? h('input.inp.bt-codes', { placeholder: '例如 2330 2317 2454', value: st.codes, onchange: e => { st.codes = e.target.value; save(); } }) : null,
              st.universe === 'watch' ? h('span.muted', `${Watch.active().name}（${Watch.active().codes.length} 檔）`) : null]),
            numField(`${S ? '放空' : '買進'}當天 20 日均量 ≥`, 'minVol', { unit: '張', step: 1 }),
            numField('股價 ≥', 'minPx', { unit: '元' }),
            numField('手續費（買賣各）', 'fee', { unit: '%' }),
            numField('證交稅 股票', 'tax', { unit: '%' }),
            numField('ETF', 'taxEtf', { unit: '%' }),
            S ? numField('融券借券費', 'borrow', { unit: '%' }) : null,
          ]),
        ]);
        formEl.append(condBox('buy', S ? '放空條件（融券賣出）' : '買進條件', S ? 'sell' : 'buy'), sellBox, rangeBox, pfBox());
        if (S) sellBox.classList.replace('sell', 'buy');
        paintScan();
      }

      // ---- 參數掃描設定 ----
      const TOP_REFS = [['top.maxHold', '最多持有天數', [5, 40, 5]], ['top.stopLoss', '停損 %', [2, 12, 2]], ['top.takeProfit', '停利 %', [5, 30, 5]], ['top.trail', '移動停利 %', [3, 15, 3]]];
      function scanRefs() {
        const S = st.side === 'short', out = [];
        for (const g of ['buy', 'sell']) {
          st[g].conds.forEach((c, i) => {
            const d = Backtest.get(c.id); if (!d) return;
            d.params.forEach(x => { if (x.type !== 'select') out.push([`${g}.${i}.${x.key}`, `${g === 'buy' ? (S ? '放空' : '買進') : (S ? '回補' : '賣出')} #${i + 1} ${d.name}：${x.nm || x.label || x.key}`]); });
          });
        }
        TOP_REFS.forEach(([k, l]) => out.push([k, l]));
        return out;
      }
      function paramDef(ref) {
        const [g, i, key] = ref.split('.'); if (g === 'top') return null;
        const c = st[g].conds[+i]; const d = c && Backtest.get(c.id);
        return d ? d.params.find(x => x.key === key) : null;
      }
      function axisDefaults(a) {
        const top = TOP_REFS.find(x => x[0] === a.ref);
        if (top) { [a.from, a.to, a.step] = top[2]; return; }
        const x = paramDef(a.ref); const cur = +Backtest.getRef(st, a.ref);
        if (!x || isNaN(cur)) { Object.assign(a, { from: 1, to: 10, step: 1 }); return; }
        let step = x.type === 'int' ? Math.max(1, Math.round(Math.abs(cur) / 10)) : (Math.abs(cur) >= 10 ? 2 : Math.abs(cur) >= 2 ? 0.5 : 0.1);
        let lo = cur - 4 * step, hi = cur + 4 * step;
        if (x.min != null) lo = Math.max(x.min, lo);
        if (x.max != null) hi = Math.min(x.max, hi);
        Object.assign(a, { from: +lo.toFixed(4), to: +hi.toFixed(4), step });
      }
      function rangeIdx() {
        const ds = meta.dates;
        const lb = x => { let i = ds.findIndex(d => d >= x); return i < 0 ? ds.length - 1 : i; };
        const a = st.from ? lb(st.from) : 0;
        let b = st.to ? ds.findIndex(d => d > st.to) - 1 : ds.length - 1; if (b < -1) b = ds.length - 1; if (b < 0) b = ds.length - 1;
        return a <= b ? [a, b] : [b, a];
      }
      const autoSplit = () => { const [a, b] = rangeIdx(); return meta.dates[a + Math.round((b - a) * 0.7)]; };
      const scanEl = h('div.card.bt-box.scan');
      const scanBtn = h('button.btn.btn-primary', { onclick: goScan }, '🔍 開始掃描');
      scanSlot.appendChild(scanEl);
      function paintScan() {
        const sc = st.scan, refs = scanRefs();
        // 參數對應的條件換掉了（例如套用了別的範本）→ 重新選、重新給預設範圍
        const sig = ref => { const [g, i] = ref.split('.'); return g === 'top' ? 'top' : (st[g].conds[+i] || {}).id; };
        sc.axes.forEach((a, k) => {
          if (!refs.some(r => r[0] === a.ref)) a.ref = (refs[k] || refs[0])[0];
          if (a.sig !== sig(a.ref)) { axisDefaults(a); a.sig = sig(a.ref); }
        });
        const combos = sc.axes.reduce((m, a) => m * Backtest.axisValues(a).length, 1);
        scanEl.innerHTML = '';
        U.append(scanEl, [
          h('div.bt-box-head', [h('b', '🔍 參數掃描：自動試出哪組參數最好')]),
          h('div.muted', '選 1～2 個參數和範圍，每一組都用上面的條件完整回測一次。日期會切成兩段：前段「訓練」用來挑參數，後段「驗證」用來檢查挑出來的參數，在沒看過的資料上是不是一樣好。'),
          ...sc.axes.map((a, k) => h('div.bt-fields.bt-axis', [
            h('label.bt-f', [h('span', `參數 ${k + 1}`), h('select.inp.bt-sel', { onchange: e => { a.ref = e.target.value; axisDefaults(a); save(); paintScan(); } }, refs.map(([v, l]) => h('option', { value: v, selected: a.ref === v }, l)))]),
            numField('從', 'from', { obj: a, min: -1000, after: paintScan }),
            numField('到', 'to', { obj: a, min: -1000, after: paintScan }),
            numField('間隔', 'step', { obj: a, min: 0.01, def: 1, after: paintScan }),
            sc.axes.length > 1 ? h('button.btn.btn-xs.btn-ghost', { title: '刪除', onclick: () => { sc.axes.splice(k, 1); save(); paintScan(); } }, '✕') : null,
          ])),
          sc.axes.length < 2 ? h('button.btn.btn-sm.bt-add', { onclick: () => { const a = { ref: (refs.find(r => r[0].startsWith('sell')) || refs[1] || refs[0])[0] }; axisDefaults(a); sc.axes.push(a); save(); paintScan(); } }, '＋ 加第二個參數（交叉組合）') : null,
          h('div.bt-fields', [
            h('label.bt-f', [h('span', '驗證期從'), h('input.inp.bt-date', { type: 'date', value: sc.split || autoSplit(), min: meta.dates[0], max: meta.dates[meta.dates.length - 1], onchange: e => { sc.split = e.target.value; save(); } }),
              h('span.muted', '開始'), h('button.btn.btn-xs', { onclick: () => { sc.split = ''; save(); paintScan(); } }, '自動（後 30%）')]),
            h('label.bt-f', [h('span', '排名依據'), selOf(sc, 'sort', SORTS, paintScan)]),
            numField('訓練期最少交易', 'minN', { obj: sc, unit: '次', step: 1, min: 1, def: 30 }),
          ]),
          h('div.bt-runrow', [scanBtn, h('span.muted', `共 ${combos} 組${combos > 600 ? '（太多了，最多 600 組）' : ''}`)]),
        ]);
      }
      paintPresets(); paintForm();

      // ---- 執行 ----
      function makeCfg() {
        const cfg = U.clone(st);
        cfg.codes = st.universe === 'watch' ? Watch.active().codes.slice() : (st.codes || '').split(/[\s,，、]+/).filter(Boolean);
        cfg.uniOrig = st.universe;
        if (st.universe === 'watch') cfg.universe = 'codes';
        if (cfg.from > cfg.to && cfg.to) [cfg.from, cfg.to] = [cfg.to, cfg.from];
        delete cfg.scan;
        return cfg;
      }
      async function exec(btn, prog, job) {
        if (busy) return;
        busy = true; runBtn.disabled = true; scanBtn.disabled = true; killChart(); resEl.innerHTML = '';
        const t0 = performance.now();
        try {
          await job(m => { prog.textContent = m; });
          prog.textContent = `完成，用時 ${((performance.now() - t0) / 1000).toFixed(1)} 秒`;
        } catch (e) {
          console.error(e); prog.textContent = '';
          resEl.appendChild(h('div.card.empty.down', '❌ ' + e.message));
        } finally { busy = false; runBtn.disabled = false; scanBtn.disabled = false; }
      }
      function go() {
        const cfg = makeCfg();
        return exec(runBtn, progEl, async p => { const r = await Backtest.run(cfg, p); paintResult(r, cfg); });
      }
      function goScan() {
        const cfg = makeCfg(); cfg.pf = { on: false };
        const sc = st.scan;
        const scanProg = scanBtn.nextElementSibling;
        return exec(scanBtn, scanProg, async p => {
          const r = await Backtest.scan(cfg, sc.axes.map(a => ({ ...a })), { split: sc.split || autoSplit() }, p);
          paintScanResult(r, cfg);
        });
      }

      // ---- 掃描結果 ----
      function paintScanResult(r, cfg) {
        resEl.innerHTML = '';
        const sc = st.scan, refs = new Map(scanRefs());
        const SH = cfg.side === 'short';
        const M = { avg: s => s.avg, win: s => s.win, pf: s => (s.pf == null ? null : s.pf), sum: s => s.avg * s.n / 100 };
        const F = { avg: v => pct(v), win: v => v.toFixed(1) + '%', pf: v => v.toFixed(2), sum: v => (v >= 0 ? '+' : '') + v.toFixed(1) + ' 倍' };
        const key = sc.sort, met = M[key], fmt = v => (v == null || isNaN(v) ? '—' : F[key](v));
        const val = (s) => (s && s.n ? met(s) : null);
        const ok = row => row.train.n >= sc.minN;
        const ranked = r.rows.filter(ok).filter(x => val(x.train) != null).sort((a, b) => val(b.train) - val(a.train));
        const best = ranked[0];
        const name = k => refs.get(r.axes[k].ref) || r.axes[k].ref;
        const short = k => { const l = name(k); const m = l.match(/^(\S+) #\d+ .*：(.+)$/); return m ? m[1] + m[2] : l; };   // 例如「買進數到幾」
        const D2 = i => D(r.dates[i]);
        const splitI = r.split;
        U.append(resEl, [h('div.card.bt-sumtext', [
          h('div', [h('b', '掃描：'), r.axes.map((a, k) => `${name(k)}（${r.vals[k][0]}～${r.vals[k][r.vals[k].length - 1]}）`).join(' × '), `，共 ${r.rows.length} 組`]),
          h('div.muted', `訓練期 ${D2(r.d0)}～${D2(Math.max(r.d0, splitI - 1))}｜驗證期 ${D2(Math.min(splitI, r.d1))}～${D2(r.d1)}｜${r.list} 檔股票｜依「訓練期」的${SORTS.find(x => x[0] === key)[1]}排名`),
          best ? h('div.bt-verdict', `訓練期最好的是 ${best.vals.map((v, k) => `${short(k)}＝${v}`).join('、')}：${fmt(val(best.train))}；拿到驗證期${best.test.n ? `是 ${fmt(val(best.test))}（${best.test.n} 次）` : '沒有交易'}。`
            + (best.test.n && val(best.test) != null && val(best.train) > 0 && val(best.test) < val(best.train) * 0.5 ? '驗證期差很多，可能是「剛好過去有效」，要小心。' : best.test.n ? '' : '')) : h('div.bt-verdict', `沒有任何一組在訓練期達到 ${sc.minN} 次交易，請放寬條件或降低「最少交易」。`),
        ])]);

        // 熱力圖（兩個參數）或長條（一個參數）
        let hv = 'train';
        const heat = h('div.card');
        const paintHeat = () => {
          heat.innerHTML = '';
          const cellVal = row => (row.train.n >= sc.minN || hv === 'test' ? val(row[hv]) : null);
          const all = r.rows.map(cellVal).filter(v => v != null);
          const mx = Math.max(1e-9, ...all.map(Math.abs));
          const zero = key === 'win' ? 50 : key === 'pf' ? 1 : 0;
          const span = Math.max(1e-9, ...all.map(v => Math.abs(v - zero)));
          const bg = v => { if (v == null) return ''; const a = Math.min(1, Math.abs(v - zero) / span) * 0.55 + 0.08; return v >= zero ? `rgba(239,68,68,${a.toFixed(2)})` : `rgba(16,185,129,${a.toFixed(2)})`; };
          const cell = row => { const v = cellVal(row); const s = row[hv]; return h('td.bt-heat' + (row === best ? '.best' : ''), { style: { background: bg(v) }, title: s.n ? `${s.n} 次｜勝率 ${s.win.toFixed(1)}%｜平均 ${pct(s.avg)}` : '沒有交易' }, v == null ? (s.n ? `(${s.n}次)` : '—') : fmt(v)); };
          const head = h('div.page-head', [h('h3.card-title', '每組結果' + (r.axes.length === 2 ? '（熱力圖）' : '')), h('div.seg', [['train', '訓練期'], ['test', '驗證期'], ['all', '全期']].map(([k, l]) => h('button' + (hv === k ? '.on' : ''), { onclick: () => { hv = k; paintHeat(); } }, l)))]);
          let table;
          if (r.axes.length === 2) {
            const [A, B] = r.vals; const idx = new Map(r.rows.map(x => [x.vals.join('|'), x]));
            table = h('table.tbl.bt-tbl.bt-heatmap', [
              h('thead', h('tr', [h('th.l', `${short(0)} ↓ ／ ${short(1)} →`), ...B.map(b => h('th', String(b)))])),
              h('tbody', A.map(a => h('tr', [h('th.l', String(a)), ...B.map(b => cell(idx.get(a + '|' + b)))]))),
            ]);
          } else {
            table = h('table.tbl.bt-tbl', [
              h('thead', h('tr', ['參數', '次數', '勝率', '平均', '獲利因子', '持有天'].map((x, i) => h(i ? 'th' : 'th.l', x)))),
              h('tbody', r.rows.map(row => { const s = row[hv]; return h('tr' + (row === best ? '.bt-best' : ''), [
                h('td.l', `${short(0)}＝${row.vals[0]}`), h('td', num(s.n || 0)),
                h('td', { style: { background: key === 'win' ? bg(cellVal(row)) : '' } }, s.n ? s.win.toFixed(1) + '%' : '—'),
                h('td.' + updown(s.avg || 0), { style: { background: key === 'avg' || key === 'sum' ? bg(cellVal(row)) : '' } }, s.n ? pct(s.avg) : '—'),
                h('td', { style: { background: key === 'pf' ? bg(cellVal(row)) : '' } }, s.pf != null ? s.pf.toFixed(2) : '—'), h('td', s.n ? s.hold.toFixed(1) : '—'),
              ]); })),
            ]);
          }
          U.append(heat, [head, h('div.note', `紅＝好、綠＝差；顏色越深差越多。格子裡是${SORTS.find(x => x[0] === key)[1]}，滑鼠移上去看細節。訓練期交易少於 ${sc.minN} 次的格子不上色。好參數通常是「一整片都紅」的區域，而不是旁邊都綠、只有一格特別紅。`), h('div.table-wrap', table)]);
        };
        paintHeat();
        resEl.appendChild(heat);

        // 排行
        const top = ranked.slice(0, 15);
        const apply = row => { r.axes.forEach((a, k) => setStateRef(a.ref, row.vals[k])); save(); paintForm(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
        const sCols = s => (s.n ? [h('td', num(s.n)), h('td.' + (s.win >= 50 ? 'up' : 'down'), s.win.toFixed(1) + '%'), h('td.' + updown(s.avg), pct(s.avg))] : [h('td', '0'), h('td', '—'), h('td', '—')]);
        resEl.appendChild(h('div.card', [
          h('h3.card-title', `訓練期排名前 ${top.length}（至少 ${sc.minN} 次交易）`),
          h('div.table-wrap', h('table.tbl.bt-tbl', [
            h('thead', [h('tr', [h('th.l', { rowspan: '2' }, '參數'), h('th', { colspan: '3' }, '訓練期（挑參數）'), h('th', { colspan: '3' }, '驗證期（考試）'), h('th', { rowspan: '2' }, '')]),
              h('tr', ['次數', '勝率', '平均', '次數', '勝率', '平均'].map(x => h('th', x)))]),
            h('tbody', top.map(row => h('tr', [
              h('td.l', row.vals.map((v, k) => `${short(k)}＝${v}`).join('、')), ...sCols(row.train), ...sCols(row.test),
              h('td', h('button.btn.btn-xs', { onclick: () => apply(row) }, '套用')),
            ]))),
          ])),
          h('div.note', '按「套用」會把這組參數填回上面的條件，再按「▶ 開始回測」就能看完整結果（也可以打開資金模擬）。'),
        ]));
        resEl.appendChild(h('p.note', '※ 怎麼看：①驗證期也要好，才比較可能不是巧合。②旁邊的參數也不錯（一整片紅）比較可靠。③交易次數越多越可信；只掃一檔股票時次數通常很少，結果多半是運氣，建議用整個市場或同一類股票來掃。過去的結果不代表未來，這不是投資建議。'));
      }
      function setStateRef(ref, v) {
        const [g, i, key] = ref.split('.');
        if (g === 'top') st[i] = v; else if (st[g].conds[+i]) st[g].conds[+i].p[key] = v;
      }

      // ---- 存成策略（給今日訊號頁用） ----
      function saveStrategy(r, cfg) {
        const SH = cfg.side === 'short';
        const desc = g => g.conds.map(Backtest.describe).join(g.mode === 'any' ? ' 或 ' : ' 且 ');
        const name = prompt('幫這個策略取個名字：', (SH ? '空｜' : '') + desc(cfg.buy).slice(0, 24));
        if (name == null) return;
        // 後 30% 的期間另外算一次，看近期是不是還有效
        const split = r.d0 + Math.round((r.d1 - r.d0) * 0.7);
        const late = r.trades.filter(t => t.ed >= split);
        const pick = x => (x && x.n ? { n: x.n, win: +x.win.toFixed(1), avg: +x.avg.toFixed(2), pf: x.pf != null ? +x.pf.toFixed(2) : null, hold: x.hold != null ? +x.hold.toFixed(1) : null } : { n: 0 });
        const keep = ['side', 'borrow', 'buy', 'sell', 'stopLoss', 'takeProfit', 'trail', 'maxHold', 'universe', 'codes', 'minVol', 'minPx', 'fee', 'tax', 'taxEtf'];
        const c = {}; keep.forEach(k => { c[k] = U.clone(cfg[k]); });
        if (cfg.uniOrig === 'watch') { c.universe = 'watch'; c.codes = []; }
        const list = ui.strategies || (ui.strategies = []);
        list.push({
          id: 's' + Date.now().toString(36), name: name.trim() || '未命名策略', on: true, saved: new Date().toISOString().slice(0, 10), cfg: c,
          bt: { from: r.dates[r.d0], to: r.dates[r.d1], all: pick(r.stats), late: pick(Backtest.stats(late.map(t => t.ret), late)), lateFrom: r.dates[split], base: pick(r.base), H: r.H,
            pf: r.pf ? { cagr: +r.pf.cagr.toFixed(1), mdd: +r.pf.mdd.toFixed(1) } : null },
        });
        save();
        if (confirm(`已存成「${name}」。要現在到「📡 今日訊號」看看嗎？`)) ctx.navigate('signals');
      }

      // ---- 資金模擬結果 ----
      function paintPortfolio(r, cfg, card) {
        const P = r.pf, pf = cfg.pf, B = P.bench;
        const SH = cfg.side === 'short', OUT = SH ? '回補' : '賣出';
        const day = i => r.dates[i];
        const money = v => num(Math.round(v));
        const skipN = P.skip.cash + P.skip.slots + P.skip.lot;
        resEl.appendChild(h('h3.bt-sec', '💰 資金模擬'));
        const box = h('div.card');
        const cmp = B ? `同期間買 0050 抱著：年化 ${pct(B.cagr)}、最大回檔 ${B.mdd.toFixed(1)}%。` : '';
        const verdict = `${money(P.cap)} 元照這個策略做，最後變成 ${money(P.final)} 元（${pct(P.total)}，年化 ${pct(P.cagr)}），途中最多從高點掉了 ${Math.abs(P.mdd).toFixed(1)}%。${cmp}`
          + (B ? (P.cagr > B.cagr ? (Math.abs(P.mdd) <= Math.abs(B.mdd) ? '報酬比 0050 高、回檔也比較小。' : '報酬比 0050 高，但回檔比較大。') : '報酬沒有贏過直接買 0050。') : '')
          + (skipN ? `另外有 ${num(skipN)} 次訊號因為錢不夠或檔數滿了沒買到，所以和下面「每筆訊號」的統計不一樣是正常的。` : '');
        U.append(box, [
          h('div.stat-cards', [
            card('最後資產', money(P.final) + ' 元', `起始 ${money(P.cap)} 元`, updown(P.total)),
            card('總報酬', pct(P.total), B ? `0050 ${pct(B.total)}` : null, updown(P.total)),
            card('年化報酬', pct(P.cagr), B ? `0050 ${pct(B.cagr)}` : null, updown(P.cagr)),
            card('最大回檔', P.mdd.toFixed(1) + '%', `${D(day(P.mddPeak))} → ${D(day(P.mddLow))}`, 'down'),
            card('實際成交', num(P.taken.length) + ' 筆', skipN ? `沒買到 ${num(skipN)} 次（錢不夠 ${num(P.skip.cash)}、檔數滿 ${num(P.skip.slots)}${P.skip.lot ? `、買不起一張 ${num(P.skip.lot)}` : ''}）` : '每個訊號都有買到'),
            card('勝率（實際成交）', P.tstats.n ? P.tstats.win.toFixed(1) + '%' : '—', P.tstats.n ? `平均每筆 ${pct(P.tstats.avg)}` : null, P.tstats.win >= 50 ? 'up' : 'down'),
            card('平均資金使用率', P.expo.toFixed(0) + '%', `平均同時持有 ${P.avgPos.toFixed(1)} 檔`),
            pf.n > 1 ? card('分批加碼', num(P.adds) + ' 次', P.skip.addCash ? `錢不夠沒加 ${num(P.skip.addCash)} 次` : '想加的都有加到') : null,
          ]),
          h('div.bt-verdict', verdict),
        ]);
        // 資產曲線
        const legend = h('div.bt-legend', [h('span.l1', '— 策略資產'), B ? h('span.l2', '— 買 0050 抱著') : null, h('span.l3', '▇ 從高點回檔 %（下方）')]);
        const chartEl = h('div.bt-chart');
        box.append(legend, chartEl);
        resEl.appendChild(box);
        const LC = ChartTheme.LC, col = ChartTheme.colors();
        killChart();
        chart = LC.createChart(chartEl, ChartTheme.baseOptions({ timeScale: { fixLeftEdge: true, fixRightEdge: true }, rightPriceScale: { scaleMargins: { top: 0.08, bottom: 0.05 } } }));
        const pfmt = { type: 'price', precision: 0, minMove: 1 };
        const eq = chart.addSeries(LC.LineSeries, { color: col.accent, lineWidth: 2, priceFormat: pfmt, priceLineVisible: false });
        eq.setData(P.curve.map(x => ({ time: day(x.d), value: Math.round(x.v) })));
        if (B) {
          const bs = chart.addSeries(LC.LineSeries, { color: col.index, lineWidth: 1, priceFormat: pfmt, priceLineVisible: false, lastValueVisible: false });
          bs.setData(B.curve.map(x => ({ time: day(x.d), value: Math.round(x.v) })));
        }
        const ds = chart.addSeries(LC.AreaSeries, { lineColor: col.down, topColor: 'rgba(16,185,129,.05)', bottomColor: 'rgba(16,185,129,.45)', lineWidth: 1, invertFilledArea: true, priceFormat: { type: 'price', precision: 1, minMove: 0.1 }, priceLineVisible: false, lastValueVisible: false }, 1);
        ds.setData(P.dd.map(x => ({ time: day(x.d), value: +x.v.toFixed(2) })));
        try { chart.panes()[1].setHeight(90); } catch (e) { /* 舊版沒有 panes() */ }
        chart.timeScale().fitContent();

        // 每年
        const tbl = (head, rows) => h('div.table-wrap', h('table.tbl.bt-tbl', [h('thead', h('tr', head.map((x, i) => h(i ? 'th' : 'th.l', x)))), h('tbody', rows)]));
        const yearCard = h('div.card', [h('h3.card-title', '每年資產變化'), tbl(['年', '年底資產', '當年報酬', '0050'], P.years.map(y => h('tr', [
          h('td.l', y.y), h('td', money(y.end)), h('td.' + updown(y.ret), pct(y.ret)), h('td.' + updown(y.bret || 0), y.bret != null ? pct(y.bret) : '—'),
        ])))]);
        // 實際成交明細
        const LIM = 200; let all = false;
        const listCard = h('div.card');
        const sorted = P.taken.slice().sort((a, b) => b.t.ed - a.t.ed);
        const paintList = () => {
          listCard.innerHTML = '';
          const shown = all ? sorted.slice(0, 5000) : sorted.slice(0, LIM);
          U.append(listCard, [h('div.page-head', [h('h3.card-title', `實際成交明細（新到舊，共 ${num(P.taken.length)} 筆）`),
            P.taken.length > LIM ? h('button.btn.btn-sm', { onclick: () => { all = !all; paintList(); } }, all ? `只顯示前 ${LIM} 筆` : '顯示全部') : null]),
          tbl(['股票', SH ? '放空日' : '買進日', '批數', '股數', '投入', OUT + '日', '損益（元）', '報酬'], shown.map(x => h('tr', [
            h('td.l', h('a.link', { onclick: () => ctx.navigate('stock', { code: x.t.s.code }) }, `${x.t.s.code} ${x.t.s.name}`)),
            h('td', D(day(x.t.ed)).slice(2)), h('td', String(x.batches)), h('td', num(x.sh)), h('td', money(x.cost)), h('td', D(day(x.t.xd)).slice(2)),
            h('td.' + updown(x.pnl), (x.pnl >= 0 ? '+' : '') + money(x.pnl)), h('td.' + updown(x.ret), pct(x.ret * 100)),
          ])))]);
        };
        paintList();
        resEl.append(yearCard, listCard);
        resEl.appendChild(h('p.note', `※ 資金模擬：每天開盤先處理${OUT}，再加碼、再買新的；用收盤價計算資產。${SH ? '放空時把等值現金當保證金押著（實際融券保證金成數是 90%，這裡簡化）。' : ''}沒有算除權息配到的股利（價格也沒還原），0050 對照組同樣沒算配息。`));
      }

      // ---- 結果 ----
      function paintResult(r, cfg) {
        resEl.innerHTML = '';
        const s = r.stats, b = r.base;
        const SH = cfg.side === 'short', IN = SH ? '放空' : '買進', OUT = SH ? '回補' : '賣出', RND = SH ? '隨便放空' : '隨便買';
        const day = i => r.dates[i];
        const desc = g => (g.conds.length ? g.conds.map(Backtest.describe).join(g.mode === 'any' ? ' 或 ' : ' 且 ') : '');
        const extra = [cfg.stopLoss && `停損 ${cfg.stopLoss}%`, cfg.takeProfit && `停利 ${cfg.takeProfit}%`, cfg.trail && `移動停利 ${cfg.trail}%`, cfg.maxHold && `最多 ${cfg.maxHold} 天`].filter(Boolean);
        resEl.appendChild(h('div.card.bt-sumtext', [
          h('div', [h('b.' + (SH ? 'down' : 'up'), SH ? '空：' : '買：'), desc(cfg.buy)]),
          h('div', [h('b.' + (SH ? 'up' : 'down'), SH ? '補：' : '賣：'), [desc(cfg.sell), ...extra].filter(Boolean).join('，或 ')]),
          h('div.muted', `${D(day(r.d0))}～${D(day(r.d1))}｜${r.list} 檔股票`),
          s.n ? h('div.bt-save', [h('button.btn.btn-sm.btn-primary', { onclick: () => saveStrategy(r, cfg) }, '💾 存成我的策略'), h('span.muted', '存起來後，「📡 今日訊號」頁每天會自動列出符合這個策略的股票')]) : null,
        ]));
        if (!s.n) { resEl.appendChild(h('div.card.empty', `這段期間沒有任何一次${IN}訊號，`+'試著放寬條件或拉長日期。')); return; }

        const card = (l, v, sub, cls) => h('div.stat', [h('div.l', l), h('div.v' + (cls ? '.' + cls : ''), v), sub ? h('div.l', sub) : null]);
        if (r.pf) paintPortfolio(r, cfg, card);
        if (r.pf) resEl.appendChild(h('h3.bt-sec', '每筆訊號統計（不管錢夠不夠，每個訊號都算一筆）'));
        if (r.pf && cfg.pf.n > 1) resEl.appendChild(h('div.note', '※ 分批時，每筆報酬＝「實際投入的錢」賺幾 %。只買到 1 批的交易投入比較少，所以這裡的平均報酬會和上面資金模擬的結果差很多，請以資金模擬為準。'));
        const diffWin = b.n ? s.win - b.win : null, diffAvg = b.n ? s.avg - b.avg : null;
        const verdict = !b.n ? '' : `比「${RND}、抱 ${r.H} 天」：勝率${diffWin >= 0 ? '高' : '低'} ${Math.abs(diffWin).toFixed(1)} 個百分點，每次平均${diffAvg >= 0 ? '多賺' : '少賺'} ${Math.abs(diffAvg).toFixed(2)}%。`
          + (s.avg <= 0 ? '扣掉成本平均是賠的。' : diffAvg <= 0 ? `有賺，但沒比${RND}好。` : `比${RND}好。`)
          + (s.n < 30 ? '（交易次數太少，結果參考就好）' : '');
        resEl.appendChild(h('div.card', [
          h('div.stat-cards', [
            card('交易次數', num(s.n), `${s.stocks} 檔股票${s.open ? `，${s.open} 筆到期末還沒${OUT}` : ''}`),
            card('勝率', s.win.toFixed(1) + '%', b.n ? `${RND} ${b.win.toFixed(1)}%` : null, s.win >= 50 ? 'up' : 'down'),
            card('每次平均報酬', pct(s.avg), b.n ? `${RND} ${pct(b.avg)}` : null, updown(s.avg)),
            card('中位數', pct(s.med), '一半交易比這個好'),
            card('賺的時候平均', pct(s.avgWin), `賠的時候 ${pct(s.avgLoss)}`, 'up'),
            card('獲利因子', s.pf != null ? s.pf.toFixed(2) : '—', '總賺÷總賠，>1 才賺', s.pf > 1 ? 'up' : 'down'),
            card('平均持有', s.hold.toFixed(1) + ' 天'),
            card('最好／最差一筆', pct(s.best, 1), `最差 ${pct(s.worst, 1)}`),
          ]),
          verdict ? h('div.bt-verdict', verdict) : null,
        ]));

        const tr = r.trades;
        const grp = (keyFn) => { const m = new Map(); for (const t of tr) { const k = keyFn(t); if (!m.has(k)) m.set(k, []); m.get(k).push(t); } return m; };
        const row = (label, ts) => { const x = Backtest.stats(ts.map(t => t.ret), ts); return h('tr', [h('td.l', label), h('td', num(x.n)), h('td.' + (x.win >= 50 ? 'up' : 'down'), x.win.toFixed(1) + '%'), h('td.' + updown(x.avg), pct(x.avg)), h('td', x.hold.toFixed(1))]); };
        const tbl = (head, rows) => h('div.table-wrap', h('table.tbl.bt-tbl', [h('thead', h('tr', head.map((x, i) => h(i ? 'th' : 'th.l', x)))), h('tbody', rows)]));
        const byYear = [...grp(t => day(t.ed).slice(0, 4))].sort();
        const byWhy = [...grp(t => t.why)].sort((a, b) => b[1].length - a[1].length);
        // 報酬分布
        const bins = [[-Infinity, -20], [-20, -10], [-10, -5], [-5, 0], [0, 5], [5, 10], [10, 20], [20, Infinity]];
        const cnt = bins.map(([lo, hi]) => tr.filter(t => t.ret * 100 > lo && t.ret * 100 <= hi).length);
        const mx = Math.max(...cnt);
        const binLabel = ([lo, hi]) => (lo === -Infinity ? `≤ ${hi}%` : hi === Infinity ? `> +${lo}%` : `${lo > 0 ? '+' : ''}${lo}～${hi > 0 ? '+' : ''}${hi}%`);
        resEl.appendChild(h('div.bt-grid', [
          h('div.card', [h('h3.card-title', `每年表現（依${IN}年份）`), tbl(['年', '次數', '勝率', '平均', '持有天'], byYear.map(([y, ts]) => row(y, ts)))]),
          h('div.card', [h('h3.card-title', `${OUT}原因`), tbl(['原因', '次數', '勝率', '平均', '持有天'], byWhy.map(([w, ts]) => row(w, ts)))]),
          h('div.card', [h('h3.card-title', '每筆報酬分布'), h('div.bt-hist', bins.map((bn, i) => h('div.bt-hrow', [
            h('span.bt-hl', binLabel(bn)), h('div.bt-hbar', h('div.' + (bn[0] >= 0 ? 'up' : 'down'), { style: { width: (mx ? cnt[i] / mx * 100 : 0) + '%' } })), h('span.bt-hn', `${num(cnt[i])}（${(cnt[i] / tr.length * 100).toFixed(0)}%）`),
          ])))]),
        ]));

        // 依股票
        const byStock = [...grp(t => t.s.code)].map(([code, ts]) => ({ st: ts[0].s, ts, x: Backtest.stats(ts.map(t => t.ret), ts) }));
        let sortBy = 'n';
        const stockCard = h('div.card');
        const paintStocks = () => {
          stockCard.innerHTML = '';
          const arr = byStock.filter(o => sortBy === 'n' || o.x.n >= 3).sort((a, b) => (sortBy === 'n' ? b.x.n - a.x.n || b.x.avg - a.x.avg : sortBy === 'win' ? b.x.win - a.x.win || b.x.n - a.x.n : sortBy === 'avg' ? b.x.avg - a.x.avg : a.x.avg - b.x.avg)).slice(0, 30);
          U.append(stockCard, [h('div.page-head', [h('h3.card-title', `各股表現（${byStock.length} 檔，顯示前 30）`), h('div.seg', [['n', '次數多'], ['win', '勝率高'], ['avg', '平均賺最多'], ['worst', '平均賠最多']].map(([k, l]) => h('button' + (sortBy === k ? '.on' : ''), { onclick: () => { sortBy = k; paintStocks(); } }, l)))]),
          sortBy !== 'n' ? h('div.note', '只列交易 3 次以上的股票') : null,
          tbl(['股票', '次數', '勝率', '平均', '持有天'], arr.map(o => h('tr', [
            h('td.l', h('a.link', { onclick: () => ctx.navigate('stock', { code: o.st.code }) }, `${o.st.code} ${o.st.name}`)),
            h('td', num(o.x.n)), h('td.' + (o.x.win >= 50 ? 'up' : 'down'), o.x.win.toFixed(1) + '%'), h('td.' + updown(o.x.avg), pct(o.x.avg)), h('td', o.x.hold.toFixed(1)),
          ])))]);
        };
        paintStocks();
        resEl.appendChild(stockCard);

        // 交易明細
        const LIM = 200; let all = false;
        const listCard = h('div.card');
        const sorted = tr.slice().sort((a, b) => b.ed - a.ed || a.s.code.localeCompare(b.s.code));
        const paintList = () => {
          listCard.innerHTML = '';
          const shown = all ? sorted.slice(0, 5000) : sorted.slice(0, LIM);
          U.append(listCard, [h('div.page-head', [h('h3.card-title', `交易明細（新到舊，共 ${num(tr.length)} 筆）`),
            tr.length > LIM ? h('button.btn.btn-sm', { onclick: () => { all = !all; paintList(); } }, all ? `只顯示前 ${LIM} 筆` : `顯示全部${tr.length > 5000 ? '（最多 5000 筆）' : ''}`) : null]),
          tbl(['股票', '訊號日', IN + '日', SH ? '放空價' : '買價', OUT + '日', SH ? '回補價' : '賣價', '天數', '報酬', '原因'], shown.map(t => h('tr', [
            h('td.l', h('a.link', { onclick: () => ctx.navigate('stock', { code: t.s.code }) }, `${t.s.code} ${t.s.name}`)),
            h('td', D(day(t.sig)).slice(2)), h('td', D(day(t.ed)).slice(2)), h('td', num(t.ep, 2)), h('td', D(day(t.xd)).slice(2)), h('td', num(t.xp, 2)),
            h('td', String(t.days)), h('td.' + updown(t.ret), pct(t.ret * 100)), h('td.l.muted', t.open ? `區間結束（還沒${OUT}）` : t.why),
          ])))]);
        };
        paintList();
        resEl.appendChild(listCard);
        resEl.appendChild(h('p.note', '※ 價格沒有還原權息（除權息當天會被當成下跌）；停損／停利用收盤價判斷、隔天開盤賣，跳空時實際賠更多；沒有算滑價與漲跌停買不到的情況。過去的結果不代表未來，這不是投資建議。'));
      }
    },
  });
})();
