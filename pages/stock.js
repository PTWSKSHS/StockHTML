/* 個股頁：查詢、報價、K 線（日／週）＋技術指標、加入自選 */
(function () {
  const { h, num, signed, pct, updown } = U;
  let chart = null, extra = null;
  const HOT = ['2330', '2317', '2454', '0050', '8069', '6488'];

  registerPage({
    id: 'stock',
    name: '個股',
    icon: '🔍',
    data: ['stocks.json'],

    async render(el, ctx) {
      const list = ctx.data['stocks.json'].stocks;
      const byCode = new Map(list.map(s => [s.code, s]));
      const ui = Store.get().ui;
      const code = ctx.params.code || ui.stockCode || '2330';
      const interval = ui.stockInterval || 'D';
      const stock = byCode.get(code);

      // ---- 查詢列 ----
      const input = h('input.inp', { type: 'search', placeholder: '輸入股票代號或名稱，例如 2330 或 台積電', list: 'stock-dl', value: '' });
      const go = () => {
        const q = input.value.trim(); if (!q) return;
        const c0 = q.split(/\s+/)[0];
        const hit = byCode.get(c0) || list.find(s => s.name === q) || list.find(s => s.name.includes(q)) || list.find(s => s.code.startsWith(q));
        if (hit) ctx.navigate('stock', { code: hit.code }); else alert('找不到：' + q);
      };
      input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
      input.addEventListener('change', () => { if (byCode.has(input.value.split(' ')[0]) && input.value.includes(' ')) go(); });
      // 快捷按鈕：目前自選清單（沒有就用熱門股）
      const quick = (Watch.active().codes.length ? Watch.active().codes : HOT).slice(0, 14).filter(c => byCode.has(c));
      el.appendChild(h('h2.page-title', '🔍 個股 K 線'));
      el.appendChild(h('div.card.search-card', [
        h('div.search-row', [input, h('button.btn.btn-primary', { onclick: go }, '查詢')]),
        h('datalist#stock-dl', list.map(s => h('option', { value: `${s.code} ${s.name}` }))),
        h('div.chips', quick.map(c => { const s = byCode.get(c); return h('button.chip' + (c === code ? '.on' : ''), { onclick: () => ctx.navigate('stock', { code: c }) }, `${c} ${s.name}${s.market === 'TPEx' ? '（上櫃）' : ''}`); })),
      ]));

      if (!stock) { el.appendChild(h('div.empty', `找不到股票 ${code}（可能已下市或代號有誤）`)); return; }
      ui.stockCode = code; Store.save();

      let kd, qt;
      try { [kd, qt] = await Promise.all([Data.kline(code), Data.quotes()]); }
      catch (e) { el.appendChild(h('div.empty', `${code} ${stock.name} 目前沒有 K 線資料`)); return; }
      const daily = kd.bars;
      const last = daily[daily.length - 1];
      const q = qt.get(code);
      // 漲跌用官方數字（除權息日會以參考價計算）；沒有就用前一根算
      const chg = q && q.chg != null ? q.chg : (daily.length > 1 ? last.c - daily[daily.length - 2].c : 0);
      const chgPct = q && q.pct != null ? q.pct : (daily.length > 1 ? chg / daily[daily.length - 2].c * 100 : 0);

      // ---- 報價列 ----
      const starBtn = h('button.btn.btn-sm');
      const paintStar = () => {
        const on = Watch.has(code);
        starBtn.textContent = on ? `★ 已在${Watch.active().name}` : `☆ 加入${Watch.active().name}`;
        starBtn.classList.toggle('btn-primary', on);
      };
      starBtn.onclick = () => { Watch.toggle(code); };
      paintStar();
      el.appendChild(h('div.card.quote-card', [
        h('div.q-name', [h('b', stock.name), h('span.cd', code), h('span.badge' + (stock.market === 'TPEx' ? '.otc' : ''), stock.market === 'TPEx' ? '上櫃' : '上市'), stock.isEtf ? h('span.badge', 'ETF') : null]),
        h('div.q-price', [
          h('span.px.' + updown(chg), num(last.c, 2)),
          h('span.chg.' + updown(chg), `${chg > 0 ? '▲' : chg < 0 ? '▼' : ''} ${signed(chg, 2)} (${pct(chgPct)})`),
        ]),
        h('div.q-meta', [`${last.t.replace(/-/g, '/')} 收盤`, h('span.sep', '｜'), `量 ${num(last.v)} 張`, h('span.sep', '｜'), `開 ${num(last.o, 2)} 高 ${num(last.h, 2)} 低 ${num(last.l, 2)}`]),
        starBtn,
      ]));

      // ---- 工具列：日／週、指標快速開關 ----
      const segIv = h('div.seg');
      const chipsEl = h('div.ind-chips');
      const renderChips = () => {
        const keep = chipsEl.scrollLeft;
        chipsEl.innerHTML = '';
        for (const m of IndicatorEngine.list().filter(x => x.loaded)) {
          chipsEl.appendChild(h('button.chip' + (m.enabled ? '.on' : ''), { title: m.def.description || '', onclick: () => IndicatorEngine.setEnabled(m.id, !m.enabled) }, m.def.short));
        }
        chipsEl.scrollLeft = keep;   // 按了指標後重畫，捲動位置不要跳回最左邊
      };
      // 指標按鈕只排一列，放不下就左右滑；滑鼠滾輪上下滾 → 左右捲
      chipsEl.addEventListener('wheel', e => {
        if (chipsEl.scrollWidth <= chipsEl.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
        chipsEl.scrollLeft += e.deltaY; e.preventDefault();
      }, { passive: false });
      const paramBtn = h('button.chip.ghost', { onclick: () => SettingsPanel.open('indicators') }, '⚙ 參數');
      el.appendChild(h('div.toolbar', [segIv, chipsEl, paramBtn]));
      const chartBox = h('div.card.chart-card');
      el.appendChild(chartBox);
      // 指標多空總覽（可收合，記住開關）
      const st = Stance.compute(daily);
      const stDet = h('details.card.st-card', { open: ui.stanceOpen !== false, ontoggle: e => { ui.stanceOpen = e.target.open; Store.save(); } }, [
        h('summary', [h('b', '📊 指標多空總覽'), h('span.st-sumbadge', Stance.badge(st))]),
        Stance.table(st),
      ]);
      el.appendChild(stDet);
      // 籌碼與基本面分頁（法人／資券／持股／大戶散戶／營收／獲利）
      extra = StockExtra.mount(el, { code, bars: daily, navigate: ctx.navigate });
      el.appendChild(h('p.note', `※ 共 ${daily.length} 根日 K（${daily[0].t.replace(/-/g, '/')} 起），資料來源：${stock.market === 'TPEx' ? '櫃買中心' : '證交所'}每日收盤行情。價格未還原權息，除權息日會有缺口。週線由日線在瀏覽器端合併。滾輪縮放、拖曳平移；副圖分隔線可拖曳調整高度。`));

      let iv = interval;
      const barsFor = v => (v === 'W' ? KlineChart.toWeekly(daily) : daily);
      const renderSeg = () => {
        segIv.innerHTML = '';
        [['D', '日線'], ['W', '週線']].forEach(([k, l]) => segIv.appendChild(h('button' + (iv === k ? '.on' : ''), {
          onclick: () => { iv = k; ui.stockInterval = k; Store.save(); renderSeg(); chart.setBars(barsFor(k)); },
        }, l)));
      };
      renderSeg(); renderChips();
      chart = KlineChart.create(chartBox, { bars: barsFor(iv), decimals: 2, drawKey: code });
      this._offs = [U.bus.on('indicators:changed', renderChips), U.bus.on('watch:changed', paintStar)];
    },

    destroy() {
      if (chart) { chart.destroy(); chart = null; }
      if (extra) { extra.destroy(); extra = null; }
      (this._offs || []).forEach(f => f()); this._offs = null;
    },
  });
})();
