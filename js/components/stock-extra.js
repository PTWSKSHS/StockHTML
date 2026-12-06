/* 個股頁下方的資料分頁：法人｜資券｜持股分佈｜大戶散戶｜營收｜獲利
   資料：data/extra/{代號}.json（scripts/build_stock_extra.py 產生）
   StockExtra.mount(el, { code, bars, navigate }) → { destroy() } */
(function () {
  'use strict';
  const { h, num, pct, signed, updown } = U;
  const TABS = [['inst', '法人'], ['margin', '資券'], ['hold', '持股分佈'], ['big', '大戶散戶'], ['rev', '營收'], ['inc', '獲利']];
  // 集保 15 級距的下限（股）
  const LV_LO = [1, 1000, 5001, 10001, 15001, 20001, 30001, 40001, 50001, 100001, 200001, 400001, 600001, 800001, 1000001];
  const LV_NAME = ['1～999 股', '1～5 張', '5～10 張', '10～15 張', '15～20 張', '20～30 張', '30～40 張', '40～50 張', '50～100 張', '100～200 張', '200～400 張', '400～600 張', '600～800 張', '800～1000 張', '1000 張以上'];
  const BIG_OPTS = [[1, 1], [5, 2], [10, 3], [15, 4], [20, 5], [30, 6], [40, 7], [50, 8], [100, 9], [200, 10], [400, 11], [600, 12], [800, 13], [1000, 14]];   // [張, 大戶從第幾級開始（0 起算）]
  const D = d => (d || '').replace(/-/g, '/');
  const sum = a => a.reduce((s, x) => s + (x || 0), 0);
  const yi = v => (v == null ? '—' : num(v / 1e5, 2));                 // 千元 → 億元
  const ratio = (a, b) => (a != null && b ? (a / b - 1) * 100 : null);
  const qDate = q => { const [y, n] = q.split('Q'); return `${y}-${['03-31', '06-30', '09-30', '12-31'][n - 1]}`; };

  function mount(root, opt) {
    const { code, bars } = opt;
    const ui = Store.get().ui;
    let tab = ui.extraTab || 'inst';
    let chart = null, data = null;
    const closeBy = new Map(bars.map(b => [b.t, b.c]));
    const killChart = () => { if (chart) { try { chart.remove(); } catch (e) { /* 已移除 */ } chart = null; } };

    const segEl = h('div.seg.ex-tabs');
    const body = h('div.ex-body');
    const card = h('div.card.ex-card', [h('div.ex-head', [h('b', '📑 籌碼與基本面'), segEl]), body]);
    root.appendChild(card);

    function paintSeg() {
      segEl.innerHTML = '';
      TABS.forEach(([k, l]) => segEl.appendChild(h('button' + (tab === k ? '.on' : ''), { onclick: () => { tab = k; ui.extraTab = k; Store.save(); paint(); } }, l)));
    }

    // ---- 共用：時間序列圖（左軸＝股價線，右軸＝主要資料）----
    function makeChart(el, height) {
      killChart();
      const LC = ChartTheme.LC, col = ChartTheme.colors();
      el.style.height = (height || 260) + 'px';
      chart = LC.createChart(el, ChartTheme.baseOptions({
        handleScroll: false, handleScale: false,
        leftPriceScale: { visible: true, borderColor: col.border },
        timeScale: { borderColor: col.border, fixLeftEdge: true, fixRightEdge: true },
      }));
      return { LC, col };
    }
    function priceLine(LC, col, dates) {
      const s = chart.addSeries(LC.LineSeries, { color: col.text, lineWidth: 1, priceScaleId: 'left', priceLineVisible: false, lastValueVisible: false, crosshairMarkerRadius: 2 });
      s.setData(dates.filter(d => closeBy.has(d)).map(d => ({ time: d, value: closeBy.get(d) })));
      return s;
    }
    const legend = items => h('div.ex-legend', items.map(([c, t]) => h('span', [h('i', { style: { background: c } }), t])));
    const tbl = (head, rows) => h('div.table-wrap.ex-tw', h('table.tbl.ex-tbl', [h('thead', h('tr', head.map((x, i) => h(i ? 'th' : 'th.l', x)))), h('tbody', rows)]));
    const cell = (v, fmt, color) => h('td' + (color ? '.' + updown(v) : ''), v == null ? '—' : fmt(v));
    const stat = (l, v, sub, cls) => h('div.stat', [h('div.l', l), h('div.v' + (cls ? '.' + cls : ''), v), sub ? h('div.l', sub) : null]);
    const empty = msg => h('div.empty', msg);

    // ---- 法人 ----
    let instWho = 'all';
    function paintInst() {
      const rows = data.chips.filter(r => r[1] != null);
      if (!rows.length) return body.appendChild(empty('沒有三大法人資料。'));
      const val = r => (instWho === 'all' ? sum([r[1], r[2], r[3]]) : r[{ f: 1, t: 2, d: 3 }[instWho]]);
      const acc = (k, n) => sum(rows.slice(-n).map(r => r[k]));
      const name = { all: '三大法人', f: '外資', t: '投信', d: '自營商' };
      U.append(body, [
        h('div.stat-cards', [5, 20, 60].map(n => stat(`近 ${n} 日（張）`, signed(sum(rows.slice(-n).map(val))), `外 ${signed(acc(1, n))}｜投 ${signed(acc(2, n))}｜自 ${signed(acc(3, n))}`, updown(sum(rows.slice(-n).map(val)))))),
        h('div.seg.ex-sub', Object.entries(name).map(([k, l]) => h('button' + (instWho === k ? '.on' : ''), { onclick: () => { instWho = k; paint(); } }, l))),
      ]);
      const ce = h('div.ex-chart'); body.append(legend([[ChartTheme.colors().up, name[instWho] + ' 買賣超（張，右軸）'], [ChartTheme.colors().text, '股價（左軸）']]), ce);
      const { LC, col } = makeChart(ce);
      const s = chart.addSeries(LC.HistogramSeries, { priceLineVisible: false, lastValueVisible: false, priceFormat: { type: 'volume' } });
      s.setData(rows.map(r => ({ time: r[0], value: val(r) || 0, color: (val(r) || 0) >= 0 ? col.up : col.down })));
      priceLine(LC, col, rows.map(r => r[0]));
      chart.timeScale().fitContent();
      body.appendChild(tbl(['日期', '外資', '投信', '自營商', '合計'], rows.slice(-30).reverse().map(r => h('tr', [
        h('td.l', D(r[0]).slice(5)), cell(r[1], signed, 1), cell(r[2], signed, 1), cell(r[3], signed, 1), cell(sum([r[1], r[2], r[3]]), signed, 1),
      ]))));
      body.appendChild(h('p.note', `單位：張。共 ${rows.length} 個交易日（網站保留約半年）。`));
    }

    // ---- 資券 ----
    let marWho = 'fin';
    function paintMargin() {
      const rows = data.chips.filter(r => r[5] != null);
      if (!rows.length) return body.appendChild(empty('這檔沒有融資融券資料（可能不能信用交易）。'));
      const last = rows[rows.length - 1];
      const sr = r => (r[5] ? r[8] / r[5] * 100 : null);
      const accF = n => sum(rows.slice(-n).map(r => r[4])), accS = n => sum(rows.slice(-n).map(r => r[7]));
      U.append(body, [
        h('div.stat-cards', [
          stat('融資餘額', num(last[5]) + ' 張', `今日 ${signed(last[4])}｜近 20 日 ${signed(accF(20))}`, updown(last[4])),
          stat('融資使用率', last[6] != null ? last[6] + '%' : '—', '融資餘額 ÷ 融資限額'),
          stat('融券餘額', num(last[8]) + ' 張', `今日 ${signed(last[7])}｜近 20 日 ${signed(accS(20))}`, updown(last[7])),
          stat('券資比', sr(last) != null ? sr(last).toFixed(2) + '%' : '—', '融券 ÷ 融資，高代表空方多（也可能軋空）'),
        ]),
        h('div.seg.ex-sub', [['fin', '融資'], ['short', '融券']].map(([k, l]) => h('button' + (marWho === k ? '.on' : ''), { onclick: () => { marWho = k; paint(); } }, l))),
      ]);
      const F = marWho === 'fin';
      const ce = h('div.ex-chart'); body.append(legend([[ChartTheme.colors().up, (F ? '融資' : '融券') + '增減（張，右軸）'], [ChartTheme.colors().index, (F ? '融資' : '融券') + '餘額（右軸）'], [ChartTheme.colors().text, '股價（左軸）']]), ce);
      const { LC, col } = makeChart(ce);
      const s = chart.addSeries(LC.HistogramSeries, { priceLineVisible: false, lastValueVisible: false, priceFormat: { type: 'volume' }, priceScaleId: 'chg' });
      chart.priceScale('chg').applyOptions({ scaleMargins: { top: 0.6, bottom: 0 } });
      s.setData(rows.map(r => { const v = F ? r[4] : r[7]; return { time: r[0], value: v || 0, color: (v || 0) >= 0 ? col.up : col.down }; }));
      const bal = chart.addSeries(LC.LineSeries, { color: col.index, lineWidth: 2, priceLineVisible: false, priceFormat: { type: 'volume' } });
      chart.priceScale('right').applyOptions({ scaleMargins: { top: 0.1, bottom: 0.4 } });
      bal.setData(rows.map(r => ({ time: r[0], value: F ? r[5] : r[8] })));
      priceLine(LC, col, rows.map(r => r[0]));
      chart.timeScale().fitContent();
      body.appendChild(tbl(['日期', '融資餘額', '融資增減', '使用率', '融券餘額', '融券增減', '券資比'], rows.slice(-30).reverse().map(r => h('tr', [
        h('td.l', D(r[0]).slice(5)), cell(r[5], num), cell(r[4], signed, 1), cell(r[6], v => v + '%'), cell(r[8], num), cell(r[7], signed, 1), cell(sr(r), v => v.toFixed(2) + '%'),
      ]))));
    }

    // ---- 持股分佈 ----
    function paintHold() {
      const iss = data.issued; const lots = iss ? iss / 1000 : null;
      const fr = data.foreign; const fl = fr[fr.length - 1];
      const f20 = fr.length > 20 ? fr[fr.length - 21] : fr[0];
      const dir = data.director[data.director.length - 1];
      const ch = data.chips;
      const acc = (k, n) => sum(ch.slice(-n).map(r => r[k]));
      const lastM = ch.filter(r => r[5] != null).slice(-1)[0];
      const p = sh => (iss && sh != null ? (sh / iss * 100).toFixed(2) + '%' : '—');
      const rows = [
        ['董監', dir ? num(Math.round(dir[1] / 1000)) : '—', dir ? p(dir[1]) : '—', dir ? `${dir[0].replace('-', '/')} 申報（每月）` : '沒有資料', null],
        ['外資', fl ? num(Math.round(fl[2] / 1000)) : '—', fl ? fl[1] + '%' : '—', fl && f20 ? `近 ${Math.min(20, fr.length - 1)} 日 ${signed(Math.round((fl[2] - f20[2]) / 1000))} 張` : '', fl && f20 ? fl[2] - f20[2] : null],
        ['投信（估）', '—', '—', `近 20 日買賣超 ${signed(acc(2, 20))} 張｜近 60 日 ${signed(acc(2, 60))} 張`, acc(2, 20)],
        ['自營商（估）', '—', '—', `近 20 日買賣超 ${signed(acc(3, 20))} 張｜近 60 日 ${signed(acc(3, 60))} 張`, acc(3, 20)],
        ['融資', lastM ? num(lastM[5]) : '—', lastM && iss ? (lastM[5] * 1000 / iss * 100).toFixed(2) + '%' : '—', lastM ? `近 20 日 ${signed(acc(4, 20))} 張` : '', lastM ? acc(4, 20) : null],
      ];
      body.appendChild(h('div.page-sub', `發行股數 ${lots ? num(Math.round(lots)) + ' 張' : '—'}${fl ? `｜外資持股資料 ${D(fl[0])}` : ''}`));
      body.appendChild(tbl(['持有者', '持股（張）', '占股本', '變化'], rows.map(r => h('tr', [h('td.l', r[0]), h('td', r[1]), h('td', r[2]), h('td.l' + (r[4] != null ? '.' + updown(r[4]) : ''), r[3])]))));
      if (fr.length > 1) {
        const ce = h('div.ex-chart'); body.append(legend([[ChartTheme.colors().accent, '外資持股 %（右軸）'], [ChartTheme.colors().text, '股價（左軸）']]), ce);
        const { LC, col } = makeChart(ce, 220);
        const s = chart.addSeries(LC.LineSeries, { color: col.accent, lineWidth: 2, priceLineVisible: false, priceFormat: { type: 'price', precision: 2, minMove: 0.01 } });
        s.setData(fr.map(r => ({ time: r[0], value: r[1] })));
        priceLine(LC, col, fr.map(r => r[0]));
        chart.timeScale().fitContent();
      }
      body.appendChild(h('p.note', '※ 董監＝董事、監察人「本人」持股（不含法人代表人），每月公布。外資＝證交所／櫃買每天公布的外資及陸資持股。投信、自營商官方沒有公布持股張數，這裡只列買賣超累計當參考（App 上的持股張數也是估算的）。'));
    }

    // ---- 大戶散戶 ----
    function paintBig() {
      const td = data.tdcc;
      if (!td.length) return body.appendChild(empty('還沒有集保股權分散資料。'));
      const T = ui.bigHolder || 400;
      const opt = BIG_OPTS.find(x => x[0] === T) || BIG_OPTS[10];
      const k0 = opt[1];
      const calc = lv => {
        const tp = sum(lv.map(x => x[0])), ts = sum(lv.map(x => x[1]));
        const bp = sum(lv.slice(k0).map(x => x[0])), bs = sum(lv.slice(k0).map(x => x[1]));
        return { tp, ts, bp, bs, sp: tp - bp, ss: ts - bs, bPct: ts ? bs / ts * 100 : 0, sPct: ts ? (ts - bs) / ts * 100 : 0 };
      };
      const ws = td.map(([d, lv]) => Object.assign({ d }, calc(lv)));
      const cur = ws[ws.length - 1], prev = ws.length > 1 ? ws[ws.length - 2] : null;
      const lab = T === 1 ? '1 張以上' : `超過 ${T} 張`;
      U.append(body, [
        h('div.ex-bigset', [h('span', '大戶＝持股'), h('select.inp.bt-sel', { onchange: e => { ui.bigHolder = +e.target.value; Store.save(); paint(); } },
          BIG_OPTS.map(([t]) => h('option', { value: String(t), selected: t === T }, t === 1 ? '1 張以上' : `超過 ${t} 張`))), h('span.muted', `，其他都算散戶（預設：超過 400 張）`)]),
        h('div.stat-cards', [
          stat(`大戶（${lab}）`, cur.bPct.toFixed(2) + '%', `${num(cur.bp)} 人${prev ? `｜比上週 ${signed(+(cur.bPct - prev.bPct).toFixed(2))}%` : ''}`, prev ? updown(cur.bPct - prev.bPct) : null),
          stat('散戶', cur.sPct.toFixed(2) + '%', `${num(cur.sp)} 人${prev ? `｜比上週 ${signed(+(cur.sPct - prev.sPct).toFixed(2))}%` : ''}`, prev ? updown(cur.sPct - prev.sPct) : null),
          stat('總股東人數', num(cur.tp) + ' 人', prev ? `比上週 ${signed(cur.tp - prev.tp)} 人` : `${D(cur.d)} 集保資料`),
          stat('平均每人持股', num(Math.round(cur.ts / cur.tp / 1000 * 10) / 10, 1) + ' 張'),
        ]),
      ]);
      if (ws.length > 1) {
        const ce = h('div.ex-chart'); body.append(legend([[ChartTheme.colors().up, '大戶持股 %（右軸）'], [ChartTheme.colors().text, '股價（左軸）']]), ce);
        const { LC, col } = makeChart(ce, 220);
        const s = chart.addSeries(LC.LineSeries, { color: col.up, lineWidth: 2, priceLineVisible: false, priceFormat: { type: 'price', precision: 2, minMove: 0.01 } });
        s.setData(ws.map(w => ({ time: w.d, value: +w.bPct.toFixed(2) })));
        priceLine(LC, col, ws.map(w => w.d));
        chart.timeScale().fitContent();
        body.appendChild(tbl(['週', '大戶 %', '大戶人數', '散戶 %', '總人數'], ws.slice().reverse().map(w => h('tr', [h('td.l', D(w.d)), h('td', w.bPct.toFixed(2) + '%'), h('td', num(w.bp)), h('td', w.sPct.toFixed(2) + '%'), h('td', num(w.tp))]))));
      }
      const lv = td[td.length - 1][1];
      body.appendChild(h('h3.card-title', `${D(cur.d)} 持股分級（集保每週五公布）`));
      body.appendChild(tbl(['級距', '人數', '張數', '占比', ''], lv.map((x, i) => h('tr' + (i >= k0 ? '.ex-big' : ''), [
        h('td.l', LV_NAME[i]), h('td', num(x[0])), h('td', num(Math.round(x[1] / 1000))), h('td', cur.ts ? (x[1] / cur.ts * 100).toFixed(2) + '%' : '—'), h('td', i >= k0 ? h('span.up', '大戶') : h('span.muted', '散戶')),
      ]))));
      body.appendChild(h('p.note', `※ 集保結算所的開放資料只提供「最新一週」，所以歷史是從 ${D(td[0][0])} 開始每週累積，越久越完整。占比是占「集保庫存」的比例。`));
    }

    // ---- 營收 ----
    let revMode = 'rev';
    function paintRev() {
      const rs = data.rev;
      if (!rs.length) return body.appendChild(empty('沒有月營收資料（ETF 或剛上市的公司沒有）。'));
      const x = rs.map(r => ({ ym: r[0], rev: r[1], mom: ratio(r[1], r[2]), yoy: ratio(r[1], r[3]), cyoy: ratio(r[4], r[5]), note: r[6] }));
      const last = x[x.length - 1];
      const max = Math.max(...x.map(r => r.rev || 0));
      U.append(body, [
        h('div.stat-cards', [
          stat(`${last.ym.replace('-', '/')} 營收`, yi(last.rev) + ' 億', last.rev === max ? '🏆 5 年新高' : `5 年最高 ${yi(max)} 億`, last.rev === max ? 'up' : null),
          stat('月增率 MoM', last.mom != null ? pct(last.mom) : '—', '和上個月比', updown(last.mom)),
          stat('年增率 YoY', last.yoy != null ? pct(last.yoy) : '—', '和去年同月比', updown(last.yoy)),
          stat('今年累計 YoY', last.cyoy != null ? pct(last.cyoy) : '—', '今年累計和去年同期比', updown(last.cyoy)),
        ]),
        last.note ? h('div.bt-verdict', '公司說明：' + last.note) : null,
        h('div.seg.ex-sub', [['rev', '月營收'], ['yoy', '年增率']].map(([k, l]) => h('button' + (revMode === k ? '.on' : ''), { onclick: () => { revMode = k; paint(); } }, l))),
      ]);
      const ce = h('div.ex-chart'); body.append(legend([[revMode === 'rev' ? ChartTheme.colors().index : ChartTheme.colors().up, revMode === 'rev' ? '月營收（億元，右軸）' : '年增率 %（右軸）'], [ChartTheme.colors().text, '股價（左軸，月底）']]), ce);
      const { LC, col } = makeChart(ce);
      const s = chart.addSeries(LC.HistogramSeries, { priceLineVisible: false, lastValueVisible: false, priceFormat: { type: 'price', precision: revMode === 'rev' ? 1 : 1, minMove: 0.1 } });
      s.setData(x.filter(r => (revMode === 'rev' ? r.rev != null : r.yoy != null)).map(r => ({ time: r.ym + '-01', value: revMode === 'rev' ? +(r.rev / 1e5).toFixed(2) : +r.yoy.toFixed(1), color: revMode === 'rev' ? col.index : r.yoy >= 0 ? col.up : col.down })));
      // 每月最後一個交易日的收盤
      const mEnd = new Map(); bars.forEach(b => mEnd.set(b.t.slice(0, 7), b.c));
      const ps = chart.addSeries(LC.LineSeries, { color: col.text, lineWidth: 1, priceScaleId: 'left', priceLineVisible: false, lastValueVisible: false });
      ps.setData(x.filter(r => mEnd.has(r.ym)).map(r => ({ time: r.ym + '-01', value: mEnd.get(r.ym) })));
      chart.timeScale().fitContent();
      body.appendChild(tbl(['年月', '營收（億）', 'MoM', 'YoY', '累計 YoY', '備註'], x.slice().reverse().slice(0, 36).map(r => h('tr', [
        h('td.l', r.ym.replace('-', '/')), h('td', yi(r.rev)), cell(r.mom, pct, 1), cell(r.yoy, pct, 1), cell(r.cyoy, pct, 1), h('td.l.muted.ex-note', r.note || ''),
      ]))));
      body.appendChild(h('p.note', '※ 來源：公開資訊觀測站。每月 10 日前公布上個月營收。股價沒有還原權息。'));
    }

    // ---- 獲利 ----
    let incMode = 'margin';
    function paintInc() {
      const qs = data.inc;
      if (!qs.length) return body.appendChild(empty('沒有財報資料（ETF 沒有）。'));
      const x = qs.map(r => ({ q: r[0], rev: r[1], gross: r[2], op: r[3], pre: r[4], net: r[5], parent: r[6], eps: r[7] }))
        .map(r => Object.assign(r, { gm: r.rev && r.gross != null ? r.gross / r.rev * 100 : null, om: r.rev && r.op != null ? r.op / r.rev * 100 : null, nm: r.rev && r.net != null ? r.net / r.rev * 100 : null }));
      const last = x[x.length - 1];
      const ttm = x.length >= 4 && x.slice(-4).every(r => r.eps != null) ? sum(x.slice(-4).map(r => r.eps)) : null;
      const lastClose = bars[bars.length - 1].c;
      const yAgo = x.find(r => r.q === `${+last.q.slice(0, 4) - 1}Q${last.q.slice(-1)}`);
      U.append(body, [
        h('div.stat-cards', [
          stat(`${last.q} EPS`, last.eps != null ? num(last.eps, 2) + ' 元' : '—', yAgo && yAgo.eps != null ? `去年同季 ${num(yAgo.eps, 2)} 元` : null, yAgo && last.eps != null && yAgo.eps != null ? updown(last.eps - yAgo.eps) : null),
          stat('近 4 季 EPS', ttm != null ? num(ttm, 2) + ' 元' : '—', ttm > 0 ? `本益比約 ${(lastClose / ttm).toFixed(1)} 倍` : '虧損或資料不足'),
          stat('毛利率', last.gm != null ? last.gm.toFixed(2) + '%' : '—', yAgo && yAgo.gm != null ? `去年同季 ${yAgo.gm.toFixed(2)}%` : '金融業沒有毛利'),
          stat('營益率／淨利率', `${last.om != null ? last.om.toFixed(1) + '%' : '—'}／${last.nm != null ? last.nm.toFixed(1) + '%' : '—'}`, '營業利益÷營收／稅後淨利÷營收'),
        ]),
        h('div.seg.ex-sub', [['margin', '三率'], ['eps', 'EPS'], ['money', '營收與獲利']].map(([k, l]) => h('button' + (incMode === k ? '.on' : ''), { onclick: () => { incMode = k; paint(); } }, l))),
      ]);
      const ce = h('div.ex-chart');
      const C = ChartTheme.colors();
      const lg = incMode === 'margin' ? [[C.index, '毛利率'], [C.accent, '營益率'], [C.up, '淨利率'], [C.text, '股價（左軸）']] : incMode === 'eps' ? [[C.up, '單季 EPS（元）'], [C.text, '股價（左軸）']] : [[C.index, '營收（億）'], [C.up, '稅後淨利（億）'], [C.text, '股價（左軸）']];
      body.append(legend(lg), ce);
      const { LC, col } = makeChart(ce);
      const pf = { type: 'price', precision: 2, minMove: 0.01 };
      const line = (key, color, f) => { const s = chart.addSeries(LC.LineSeries, { color, lineWidth: 2, priceLineVisible: false, priceFormat: pf }); s.setData(x.filter(r => r[key] != null).map(r => ({ time: qDate(r.q), value: +(f ? f(r[key]) : r[key]).toFixed(2) }))); };
      if (incMode === 'margin') { line('gm', col.index); line('om', col.accent); line('nm', col.up); }
      else if (incMode === 'eps') {
        const s = chart.addSeries(LC.HistogramSeries, { priceLineVisible: false, priceFormat: pf });
        s.setData(x.filter(r => r.eps != null).map(r => ({ time: qDate(r.q), value: r.eps, color: r.eps >= 0 ? col.up : col.down })));
      } else { line('rev', col.index, v => v / 1e5); line('net', col.up, v => v / 1e5); }
      const qEnd = new Map(); bars.forEach(b => { const m = +b.t.slice(5, 7); qEnd.set(`${b.t.slice(0, 4)}Q${Math.ceil(m / 3)}`, b.c); });
      const ps = chart.addSeries(LC.LineSeries, { color: col.text, lineWidth: 1, priceScaleId: 'left', priceLineVisible: false, lastValueVisible: false });
      ps.setData(x.filter(r => qEnd.has(r.q)).map(r => ({ time: qDate(r.q), value: qEnd.get(r.q) })));
      chart.timeScale().fitContent();
      const f2 = v => v.toFixed(2) + '%';
      body.appendChild(tbl(['年季', '營收（億）', '毛利率', '營益率', '淨利率', '稅後淨利（億）', 'EPS'], x.slice().reverse().map(r => h('tr', [
        h('td.l', r.q), h('td', yi(r.rev)), cell(r.gm, f2), cell(r.om, f2), cell(r.nm, f2), h('td.' + updown(r.net), yi(r.net)), h('td.' + updown(r.eps), r.eps != null ? num(r.eps, 2) : '—'),
      ]))));
      body.appendChild(h('p.note', '※ 來源：公開資訊觀測站綜合損益表（合併報表）。官方公布的是「今年累計」，單季數字是相減算出來的；EPS 是累計相減，和公司公布的單季 EPS 可能差幾分錢。金融業沒有毛利。'));
    }

    async function paint() {
      paintSeg(); killChart(); body.innerHTML = '';
      if (!data) {
        body.appendChild(h('div.loading', '讀取中…'));
        try { data = await Data.get(`extra/${code}.json`); }
        catch (e) { body.innerHTML = ''; body.appendChild(empty('這檔還沒有籌碼與基本面資料（請先執行 python scripts/update_all.py）。')); return; }
        body.innerHTML = '';
      }
      try {
        ({ inst: paintInst, margin: paintMargin, hold: paintHold, big: paintBig, rev: paintRev, inc: paintInc })[tab]();
      } catch (e) { console.error(e); body.appendChild(h('div.error-box', '顯示失敗：' + e.message)); }
    }
    paint();
    return { destroy: killChart };
  }

  window.StockExtra = { mount };
})();
