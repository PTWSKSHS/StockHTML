/* 指標多空總覽：用一檔股票的日 K，列出各技術指標「現在」怎麼說
   - 只列出各指標目前的狀態與理由，「不」加總成買／賣結論（順勢派和逆勢派本來就常互相矛盾）
   - 個股頁（完整表格）和自選頁（精簡標記，點開看完整）共用
   Stance.compute(bars) → { date, items:[{ id, name, kind:'trend'|'mean'|'aux', lean:1|0|-1, state, detail, bt }], trend:{up,dn}, mean:{up,dn} }
   bars：[{ t, o, h, l, c, v }]（舊到新） */
(function () {
  'use strict';
  const { h } = U;
  const isNum = v => v != null && !isNaN(v);
  const f1 = v => (isNum(v) ? (+v).toFixed(1) : '—');
  // 5 年回測（scripts/backtest_signals.py，做多、隔天開盤買、扣成本）的一句話成績
  const BT = {
    ma: '均線交叉回測：勝率 28%、每次平均 +0.06%',
    st: '回測：勝率 31%、每次平均 +0.95%（少數大賺撐起來）',
    brk: '海龜回測：勝率 30%、每次平均 +0.33%',
    aiba: '回測：勝率 28%、每次平均 −0.55%',
    kd: '低檔金叉回測：勝率 30%、每次平均 −0.73%',
    rsi: 'RSI(2) 拉回回測：勝率 55%、每次平均 −0.15%',
    boll: '下軌收回＋200 日線上回測：勝率 62%、每次平均 +0.23%',
    turn: '下跌 9 買回測：勝率 45%、每次平均 −0.21%',
  };

  function compute(bars) {
    const n = bars.length, i = n - 1;
    if (n < 30) return { date: n ? bars[i].t : null, items: [], short: true, trend: { up: 0, dn: 0 }, mean: { up: 0, dn: 0 } };
    const C = bars.map(b => b.c), H = bars.map(b => b.h), L = bars.map(b => b.l), V = bars.map(b => b.v);
    const c = C[i], items = [];
    const add = (id, name, kind, lean, state, detail) => items.push({ id, name, kind, lean, state, detail, bt: BT[id] || null });
    const up = (a) => isNum(a[i]) && isNum(a[i - 1]) && a[i] > a[i - 1];
    const dn = (a) => isNum(a[i]) && isNum(a[i - 1]) && a[i] < a[i - 1];

    // ---- 順勢派 ----
    const m5 = TA.sma(C, 5), m20 = TA.sma(C, 20), m60 = TA.sma(C, 60);
    if (isNum(m60[i])) {
      if (c > m20[i] && c > m60[i] && up(m20)) add('ma', '均線位置（20／60 日）', 'trend', 1, '站上均線', `收盤 ${c} 在 20 日線（${f1(m20[i])}）和 60 日線（${f1(m60[i])}）之上，20 日線向上。`);
      else if (c < m20[i] && c < m60[i] && dn(m20)) add('ma', '均線位置（20／60 日）', 'trend', -1, '跌破均線', `收盤 ${c} 在 20 日線（${f1(m20[i])}）和 60 日線（${f1(m60[i])}）之下，20 日線向下。`);
      else add('ma', '均線位置（20／60 日）', 'trend', 0, '盤整', `收盤 ${c}、20 日線 ${f1(m20[i])}、60 日線 ${f1(m60[i])}，方向不一致。`);
      const bull = up(m5) && up(m20) && up(m60) && m5[i] > m20[i] && m20[i] > m60[i];
      const bear = dn(m5) && dn(m20) && dn(m60) && m5[i] < m20[i] && m20[i] < m60[i];
      add('align', '均線排列（5／20／60）', 'trend', bull ? 1 : bear ? -1 : 0, bull ? '多頭排列' : bear ? '空頭排列' : '糾結',
        bull ? '短中長均線由上而下排好、而且都向上：上漲趨勢最標準的樣子。' : bear ? '短中長均線由下而上排好、而且都向下：下跌趨勢。' : '三條均線沒有排好，趨勢不明確。');
    }
    const dif = TA.op(TA.ema(C, 12), TA.ema(C, 26), (a, b) => a - b), sig = TA.ema(dif, 9);
    if (isNum(sig[i]) && isNum(sig[i - 1])) {
      const hs = dif[i] - sig[i], hs0 = dif[i - 1] - sig[i - 1];
      const x = hs > 0 && hs0 <= 0 ? '今天黃金交叉。' : hs < 0 && hs0 >= 0 ? '今天死亡交叉。' : '';
      if (hs > 0 && dif[i] > 0) add('macd', 'MACD', 'trend', 1, '多方', `DIF 在零軸上、柱狀體為正：短期漲得比長期快。${x}`);
      else if (hs < 0 && dif[i] < 0) add('macd', 'MACD', 'trend', -1, '空方', `DIF 在零軸下、柱狀體為負：短期跌得比長期快。${x}`);
      else add('macd', 'MACD', 'trend', 0, hs > 0 ? '空頭中反彈' : '多頭中拉回', `${hs > 0 ? '柱狀體轉正，但 DIF 還在零軸下' : '柱狀體轉負，但 DIF 還在零軸上'}，方向還沒確定。${x}`);
    }
    // 超級趨勢 10, 3
    {
      const tr = C.map((_, k) => (k ? Math.max(H[k] - L[k], Math.abs(H[k] - C[k - 1]), Math.abs(L[k] - C[k - 1])) : H[k] - L[k]));
      const atr = TA.rma(tr, 10); let fu = null, fd = null, d = 0, dPrev = 0, line = null;
      for (let k = 0; k < n; k++) {
        if (atr[k] == null) continue;
        const hl2 = (H[k] + L[k]) / 2, u = hl2 - 3 * atr[k], w = hl2 + 3 * atr[k];
        const pu = fu, pd = fd, pc = k ? C[k - 1] : null;
        fu = pu != null && pc > pu ? Math.max(u, pu) : u;
        fd = pd != null && pc < pd ? Math.min(w, pd) : w;
        dPrev = d; let x = d || 1;
        if (pd != null && C[k] > pd) x = 1; else if (pu != null && C[k] < pu) x = -1;
        d = x; line = d === 1 ? fu : fd;
      }
      if (d) add('st', '超級趨勢（10, 3）', 'trend', d, d === 1 ? (dPrev === -1 ? '今天轉多' : '多方') : (dPrev === 1 ? '今天轉空' : '空方'),
        d === 1 ? `收盤在支撐線（${f1(line)}）之上；跌破才轉空。` : `收盤在壓力線（${f1(line)}）之下；站上才轉多。`);
    }
    // 突破／跌破（海龜）
    {
      const hh = TA.highest(H, 20)[i - 1], ll = TA.lowest(L, 20)[i - 1];
      if (isNum(hh) && isNum(ll)) {
        const posi = hh > ll ? (c - ll) / (hh - ll) * 100 : 50;
        if (c > hh) add('brk', '20 日高低點（海龜）', 'trend', 1, '創 20 日新高', `收盤突破前 20 天最高價 ${hh}。順勢派：強者恆強。`);
        else if (c < ll) add('brk', '20 日高低點（海龜）', 'trend', -1, '創 20 日新低', `收盤跌破前 20 天最低價 ${ll}。順勢派：弱者恆弱。`);
        else add('brk', '20 日高低點（海龜）', 'trend', 0, `區間內（${posi.toFixed(0)}%）`, `在前 20 天的高點 ${hh} 和低點 ${ll} 之間（0%＝最低、100%＝最高）。`);
      }
    }
    // 相場流（如果指標檔有載入）
    const ab = window.IndicatorEngine && IndicatorEngine.get('aiba');
    if (ab) {
      try {
        const p = {}; ab.params.forEach(x => { p[x.key] = x.default; });
        const a = ab.calc(bars, p, TA);
        if (a.buy && a.buy[i]) add('aiba', '相場流', 'trend', 1, 'B 買訊', `今天出現 ${a.buyWhy[i] || '買進'} 訊號。`);
        else if (a.sell && a.sell[i]) add('aiba', '相場流', 'trend', -1, 'S 賣訊', `今天出現 ${a.sellWhy[i] || '賣出'} 訊號。`);
        else if (a.ppp && a.ppp[i]) add('aiba', '相場流', 'trend', 1, 'PPP', '5／20／60 日線多頭排列（PPP）中。');
        else if (a.rppp && a.rppp[i]) add('aiba', '相場流', 'trend', -1, '逆 PPP', '5／20／60 日線空頭排列（逆 PPP）中。');
        else add('aiba', '相場流', 'trend', 0, '沒有訊號', '今天沒有 B／S 訊號，也不在 PPP／逆 PPP。');
      } catch (e) { /* 相場流算不出來就略過 */ }
    }

    // ---- 逆勢派（看「是不是過頭了」）----
    {
      const hh = TA.highest(H, 9), ll = TA.lowest(L, 9);
      const rsv = C.map((v, k) => (hh[k] == null ? null : hh[k] === ll[k] ? 50 : (v - ll[k]) / (hh[k] - ll[k]) * 100));
      const K = TA.cnSma(rsv, 3, 1, 50), D = TA.cnSma(K, 3, 1, 50);
      if (isNum(K[i])) {
        const x = K[i] > D[i] && K[i - 1] <= D[i - 1] ? '今天 K 向上穿過 D（黃金交叉）。' : K[i] < D[i] && K[i - 1] >= D[i - 1] ? '今天 K 向下穿過 D（死亡交叉）。' : '';
        const t = `K＝${f1(K[i])}、D＝${f1(D[i])}。`;
        if (K[i] > 80) add('kd', 'KD（9）', 'mean', -1, '高檔', `${t}最近 9 天漲到接近最高點，逆勢派認為漲多了。強勢股可以一直鈍化在高檔。${x}`);
        else if (K[i] < 20) add('kd', 'KD（9）', 'mean', 1, '低檔', `${t}最近 9 天跌到接近最低點，逆勢派認為跌深了。弱勢股可以一直鈍化在低檔。${x}`);
        else add('kd', 'KD（9）', 'mean', 0, '中間', t + x);
      }
    }
    {
      const ch = TA.change(C, 1);
      const u = TA.rma(ch.map(v => (v == null ? null : Math.max(v, 0))), 14), d = TA.rma(ch.map(v => (v == null ? null : Math.max(-v, 0))), 14);
      const r = isNum(u[i]) && isNum(d[i]) ? (d[i] === 0 ? 100 : 100 - 100 / (1 + u[i] / d[i])) : null;
      if (r != null) add('rsi', 'RSI（14）', 'mean', r > 70 ? -1 : r < 30 ? 1 : 0, r > 70 ? '過熱' : r < 30 ? '超賣' : '中間', `RSI＝${f1(r)}（70 以上過熱、30 以下超賣）。`);
    }
    if (isNum(m20[i]) && isNum(m20[i - 1])) {
      const sd = k => { let s = 0; for (let j = k - 19; j <= k; j++) s += (C[j] - m20[k]) ** 2; return Math.sqrt(s / 20); };
      const s1 = sd(i), s0 = sd(i - 1);
      const upB = m20[i] + 2 * s1, loB = m20[i] - 2 * s1, up0 = m20[i - 1] + 2 * s0, lo0 = m20[i - 1] - 2 * s0;
      const band = `上軌 ${f1(upB)}、中軌 ${f1(m20[i])}、下軌 ${f1(loB)}。`;
      if (C[i - 1] < lo0 && c > loB) add('boll', '布林通道（20, 2）', 'mean', 1, '下軌收回', `昨天收在下軌外、今天收回通道內：逆勢派的買點。${band}`);
      else if (C[i - 1] > up0 && c < upB) add('boll', '布林通道（20, 2）', 'mean', -1, '上軌跌回', `昨天收在上軌外、今天跌回通道內：逆勢派的賣點。${band}`);
      else if (c > upB) add('boll', '布林通道（20, 2）', 'mean', -1, '上軌之外', `收在上軌之上，短線漲很急。逆勢派看過熱；順勢派反而看成強勢突破。${band}`);
      else if (c < loB) add('boll', '布林通道（20, 2）', 'mean', 1, '下軌之外', `收在下軌之下，短線跌很急。逆勢派看超跌；順勢派反而看成弱勢。${band}`);
      else add('boll', '布林通道（20, 2）', 'mean', 0, c >= m20[i] ? '中軌之上' : '中軌之下', band);
      const bias = (c / m20[i] - 1) * 100;
      add('bias', '乖離率（20 日）', 'mean', bias >= 10 ? -1 : bias <= -10 ? 1 : 0, (bias >= 0 ? '+' : '') + bias.toFixed(1) + '%',
        bias >= 10 ? '離 20 日線太遠（漲多），容易拉回。' : bias <= -10 ? '離 20 日線太遠（跌深），容易反彈。' : '離 20 日線不算遠（±10% 以內）。');
    }
    {
      let du = 0, dd = 0;
      for (let k = i; k >= 4; k--) { if (C[k] < C[k - 4]) dd++; else break; }
      for (let k = i; k >= 4; k--) { if (C[k] > C[k - 4]) du++; else break; }
      if (dd >= 7) add('turn', '神奇迴轉', 'mean', 1, `下跌計數 ${dd}`, `連續 ${dd} 天收盤比 4 天前低。${dd >= 9 ? '已經數到 9 以上，逆勢派的買點。' : '數到 9 是逆勢派的買點。'}`);
      else if (du >= 7) add('turn', '神奇迴轉', 'mean', -1, `上漲計數 ${du}`, `連續 ${du} 天收盤比 4 天前高。${du >= 9 ? '已經數到 9 以上，逆勢派的賣點。' : '數到 9 是逆勢派的賣點。'}`);
      else add('turn', '神奇迴轉', 'mean', 0, dd ? `下跌計數 ${dd}` : du ? `上漲計數 ${du}` : '沒有計數', '要連續 9 天收盤比 4 天前低（或高）才是訊號。');
    }

    // ---- 輔助 ----
    {
      const vm = TA.sma(V, 20)[i - 1];
      if (isNum(vm) && vm > 0) {
        const r = V[i] / vm, dir = c > C[i - 1] ? 1 : c < C[i - 1] ? -1 : 0;
        const big = r >= 1.5;
        add('vol', '成交量', 'aux', big ? dir : 0, `${r.toFixed(1)} 倍均量`, `今天 ${U.num(V[i])} 張，前 20 天平均 ${U.num(Math.round(vm))} 張。${big ? (dir > 0 ? '放量上漲：買盤積極。' : dir < 0 ? '放量下跌：賣壓沉重。' : '放量但平盤。') : r < 0.6 ? '量縮：觀望。' : '量能正常。'}`);
      }
    }
    const cnt = k => ({ up: items.filter(x => x.kind === k && x.lean > 0).length, dn: items.filter(x => x.kind === k && x.lean < 0).length, all: items.filter(x => x.kind === k).length });
    return { date: bars[i].t, items, trend: cnt('trend'), mean: cnt('mean') };
  }

  // 精簡標記（自選頁表格用）：順 ▲3 ▼1｜逆 ▲0 ▼2
  function badge(r) {
    if (!r || r.short) return h('span.muted', '—');
    const part = (lbl, x, tip) => h('span.sb-part', { title: tip }, [h('span.sb-l', lbl), h('b.up', '▲' + x.up), h('b.down', '▼' + x.dn)]);
    return h('span.stance-badge', [part('順', r.trend, `順勢派 ${r.trend.all} 個：${r.trend.up} 個偏多、${r.trend.dn} 個偏空`), part('逆', r.mean, `逆勢派 ${r.mean.all} 個：${r.mean.up} 個偏多（跌深）、${r.mean.dn} 個偏空（漲多）`)]);
  }

  // 完整表格
  function table(r) {
    if (!r || r.short) return h('div.empty', 'K 棒太少（不到 30 天），算不出指標。');
    const KIND = { trend: '順勢派', mean: '逆勢派', aux: '輔助' };
    const lean = x => (x.lean > 0 ? h('span.up', '▲ 偏多') : x.lean < 0 ? h('span.down', '▼ 偏空') : h('span.muted', '－ 中性'));
    // 只列偏多／偏空；中性的只在標題後面列名字
    const sec = kind => {
      const all = r.items.filter(x => x.kind === kind); if (!all.length) return [];
      const xs = all.filter(x => x.lean !== 0), neu = all.filter(x => x.lean === 0);
      const title = kind === 'trend' ? '順勢派（看方向：漲的會繼續漲）' : kind === 'mean' ? '逆勢派（看過頭：漲多會跌、跌深會彈）' : '輔助';
      if (!xs.length && kind === 'aux') return [];
      return [h('tr.st-sec', h('td', { colspan: '3' }, [title, neu.length ? h('span.st-neu', `　中性沒列出：${neu.map(x => x.name.replace(/（.*）/, '')).join('、')}`) : null])),
        ...(xs.length ? [] : [h('tr', h('td.l.muted', { colspan: '3' }, '這一派目前沒有偏多或偏空的指標。'))]),
        ...xs.map(x => h('tr', [
          h('td.l.st-name', x.name),
          h('td.st-lean', [lean(x), h('div.st-state', x.state)]),
          h('td.l.st-why', [x.detail, x.bt ? h('div.muted.st-bt', x.bt) : null]),
        ]))];
    };
    const summary = h('div.st-sum', [
      h('span', [h('b', '順勢派 '), h('span.up', `▲${r.trend.up} 偏多`), ' ', h('span.down', `▼${r.trend.dn} 偏空`), h('span.muted', `（共 ${r.trend.all}）`)]),
      h('span', [h('b', '逆勢派 '), h('span.up', `▲${r.mean.up} 跌深`), ' ', h('span.down', `▼${r.mean.dn} 漲多`), h('span.muted', `（共 ${r.mean.all}）`)]),
      h('span.muted', `${r.date.replace(/-/g, '/')} 收盤`),
    ]);
    return h('div.stance', [
      summary,
      h('div.table-wrap', h('table.tbl.st-tbl', [h('thead', h('tr', [h('th.l', '指標'), h('th', '現在'), h('th.l', '為什麼')])), h('tbody', [...sec('trend'), ...sec('mean'), ...sec('aux')])])),
      h('p.note', '※ 這裡只列出各指標「現在怎麼說」，沒有加總成買賣結論：順勢派和逆勢派常常互相矛盾（強勢股常見順勢全偏多、逆勢全偏空），要用哪一派由你決定，可以先到「回測」驗證。各指標的道理見右上角「📖 指標說明」。這不是投資建議。'),
    ]);
  }

  window.Stance = { compute, badge, table };
})();
