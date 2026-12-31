/* 強勢族群：官方「產業價值鏈」細分類，找連續好幾天都強的族群，點開看成分股的月線（資料由 scripts/build_groups.py 每天產生） */
(function () {
  const { h, num, pct, updown } = U;
  const KIND = {
    all: ['整群連強', 'bull', '過半成分股贏過平均，而且六成以上月線往上'],
    part: ['連強・月線未齊', 'warn', '過半成分股贏過平均，但月線往上的還不到六成'],
    few: ['少數幾檔拉動', 'warn', '贏過平均的成分股不到一半，主要靠幾檔大漲'],
    back: ['短線反彈', '', '近 10 天常常排在前面，但 20 天算起來仍輸給平均'],
  };
  const MA = [['月線下', 'down'], ['站上月線', 'flat'], ['月線往上', 'up']];
  const SORT = [['r20', '20 天'], ['r60', '60 天'], ['up', '月線往上'], ['d1', '當天']];
  const sg = v => (v > 0 ? '+' : '') + num(v, 1) + '%';

  registerPage({
    id: 'groups',
    name: '強勢族群',
    icon: '🚀',
    data: ['groups/summary.json'],

    render(el, ctx) {
      const D = ctx.data['groups/summary.json'];
      const ui = Store.get().ui;
      const st = ui.groups || (ui.groups = { show: 'hot', sort: 'r20', open: null });
      const save = () => Store.save();
      let q = '';
      const showEl = h('div.seg'), sortEl = h('div.seg'), list = h('div.gp-list');
      const nHot = D.groups.filter(g => g.hot >= 5).length;
      const find = h('input.gp-find', { type: 'search', placeholder: '找族群或股票，例如 2330', 'aria-label': '找族群或股票', oninput: e => { q = e.target.value.trim().toLowerCase(); paint(); } });
      U.append(el, [
        h('div.page-head', [h('h2.page-title', '🚀 強勢族群'), h('div.page-tools', [showEl, find])]),
        h('div.page-sub', `資料日期 ${D.date.replace(/-/g, '/')}｜每天把 ${D.groups.length} 個細族群依漲跌排名，近 10 天有 5 天以上排進前 1/4 就算「連強」`),
        D.warn ? h('div.error-box', D.warn) : null,
        h('div.gp-bar', [h('span.muted', '排序'), sortEl, h('span.gp-key', [h('i.s3'), '前 1/4', h('i.s2'), '中上', h('i.s1'), '中下', h('i.s0'), '後 1/4'])]),
        list,
        h('details.card.section.gp-help', [
          h('summary', '怎麼看？歷史上有用嗎？'),
          h('ul', [
            h('li', '10 個小方格是近 10 個交易日的排名，左舊右新；越紅代表那天在所有族群中越強。'),
            h('li', '「比平均」＝這個族群比全部股票的平均多漲（或少漲）多少。大盤漲時它也漲不稀奇，要比平均強才算。'),
            h('li', '「月線往上」＝股價在月線（20 日均線）之上，而且月線比 5 天前高。'),
            h('li', '回測 2017 年到 2026 年 12 月：「整群連強」之後 60 個交易日，平均比全部股票多漲約 1.5%（2017～2020）和 3.1%（2021 以後）。'),
            h('li', '但只有約 43% 的股票真的贏過平均，是少數大漲股拉高的；多漲的幅度也還沒扣手續費和稅。單獨照這個買賣，沒有明顯贏過一直抱 0050。'),
            h('li', '月線「走平後剛翻揚」回測沒有額外加分；族群連強、個股月線已經往上，才有。'),
            h('li', `分類來自證交所／櫃買中心的產業價值鏈資訊平台（${D.chain.replace(/-/g, '/')} 版），一檔股票可能屬於好幾個族群。近 20 日平均成交額不到 3,000 萬的股票不列入計算。人工智慧、區塊鏈等題材頁沒有放進來。`),
          ]),
        ]),
        h('p.note', '※ 這是規則自動算出的結果，不是投資建議。回測用的是現在的分類，也不含已下市的股票，成績可能偏樂觀。'),
      ]);

      const strip = g => h('div.gp-strip', { role: 'img', 'aria-label': `近 10 天有 ${g.hot} 天排進前 1/4` }, g.strip.map((v, i) =>
        h('i.' + (v == null ? 'na' : v >= 75 ? 's3' : v >= 50 ? 's2' : v >= 25 ? 's1' : 's0'), { title: `${D.days[i]}：${v == null ? '可交易的股票不到 5 檔' : `贏過 ${v}% 的族群`}` })));
      const cell = (label, v, cls) => h('span.gp-v', [h('small', label), h('b' + (cls ? '.' + cls : ''), v)]);

      function members(g) {
        return h('div.gp-members', [
          g.like ? h('p.note', `成分股大多相同、合併顯示的族群：${g.like.join('、')}`) : null,
          h('div.table-wrap.capped', h('table.tbl', [
            h('thead', h('tr', [h('th.l', '股票'), h('th', '20 天'), h('th', '月線'), h('th', '離月線'), h('th', '季線'), h('th', '60 天'), h('th', '當天'), h('th', '收盤'), h('th', '日均成交(億)')])),
            h('tbody', g.m.map(c => {
              const s = D.stocks[c];
              return h('tr' + (s[10] ? '' : '.gp-thin'), [
                h('td.l', [h('a.link', { onclick: () => ctx.navigate('stock', { code: c }) }, `${s[0]} ${c}`), s[1] === 'O' ? h('span.badge.otc.sm', '櫃') : null, s[10] ? null : h('span.muted.gp-small', '量小不計')]),
                h('td.' + updown(s[4]), pct(s[4])), h('td' + (s[6] == null ? '' : '.' + MA[s[6]][1]), s[6] == null ? '—' : MA[s[6]][0]), h('td', s[7] == null ? '—' : pct(s[7])), h('td', s[8] == null ? '—' : s[8] ? '之上' : '之下'),
                h('td.' + updown(s[5]), pct(s[5])), h('td.' + updown(s[3]), pct(s[3])), h('td', num(s[2], 2)), h('td', num(s[9], 2)),
              ]);
            })),
          ])),
        ]);
      }

      function row(g) {
        const k = g.kind && KIND[g.kind], open = st.open === g.id;
        return h('div.card.gp-row' + (open ? '.on' : ''), [
          h('button.gp-head', { 'aria-expanded': String(open), onclick: () => { st.open = open ? null : g.id; save(); paint(); } }, [
            h('span.gp-name', [h('small', g.page), h('b', g.name), h('span.gp-tags', [k ? h('span.tag' + (k[1] ? '.' + k[1] : ''), { title: k[2] }, k[0]) : null, h('small', `${g.n} 檔`)])]),
            h('span.gp-hot', [strip(g), h('small', `近 10 天強 ${g.hot} 天`)]),
            h('span.gp-vals', [cell('20 天比平均', sg(g.r20), updown(g.r20)), cell('60 天比平均', sg(g.r60), updown(g.r60)), cell('月線往上', g.up + '%'), cell('當天漲跌', pct(g.d1), updown(g.d1))]),
            h('span.gp-arrow', open ? '▲' : '▼'),
          ]),
          open ? members(g) : null,
        ]);
      }

      function paint() {
        showEl.innerHTML = ''; sortEl.innerHTML = ''; list.innerHTML = '';
        [['hot', `連強（${nHot}）`], ['every', `全部（${D.groups.length}）`]].forEach(([k, l]) => showEl.appendChild(h('button' + (st.show === k && !q ? '.on' : ''), { onclick: () => { st.show = k; q = find.value = ''; save(); paint(); } }, l)));
        SORT.forEach(([k, l]) => sortEl.appendChild(h('button' + (st.sort === k ? '.on' : ''), { onclick: () => { st.sort = k; save(); paint(); } }, l)));
        const hit = g => (g.page + g.name + (g.like || []).join()).toLowerCase().includes(q) || g.m.some(c => c === q || D.stocks[c][0].toLowerCase().includes(q));
        const L = D.groups.filter(g => (q ? hit(g) : st.show === 'every' || g.hot >= 5)).sort((a, b) => b[st.sort] - a[st.sort]);
        if (!L.length) list.appendChild(h('div.card.section.muted', q ? '找不到。可能是分類裡沒有這檔，或族群可交易的股票不到 5 檔。' : '今天沒有連強的族群。'));
        L.forEach(g => list.appendChild(row(g)));
      }
      paint();
    },
  });
})();
