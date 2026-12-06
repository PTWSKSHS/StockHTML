/* 均線（主圖疊加）：最多 6 條，每條可選 SMA / EMA、週期、顏色、開關 */
(function () {
  const LINES = [
    { n: 5, color: '#f5b301', on: true }, { n: 10, color: '#38bdf8', on: true },
    { n: 20, color: '#c084fc', on: true }, { n: 60, color: '#f472b6', on: true },
    { n: 120, color: '#fb923c', on: false }, { n: 240, color: '#a3e635', on: false },
  ];
  const params = [];
  LINES.forEach((l, i) => {
    const g = `第 ${i + 1} 條`;
    params.push(
      { key: `on${i + 1}`, label: '顯示', type: 'bool', default: l.on, group: g },
      { key: `type${i + 1}`, label: '種類', type: 'select', default: 'SMA', options: [{ value: 'SMA', label: 'SMA 簡單平均' }, { value: 'EMA', label: 'EMA 指數平均' }], group: g },
      { key: `n${i + 1}`, label: '週期', type: 'int', default: l.n, min: 1, max: 500, group: g },
      { key: `color${i + 1}`, label: '顏色', type: 'color', default: l.color, group: g },
    );
  });

  registerIndicator({
    id: 'ma',
    name: '均線 MA',
    short: '均線',
    type: 'overlay',
    description: '移動平均線，最多 6 條，可各自設定 SMA/EMA、週期與顏色。',
    params,
    calc(bars, p, TA) {
      const close = TA.field(bars, 'c');
      const out = {};
      LINES.forEach((_, i) => {
        const k = i + 1;
        if (!p['on' + k]) return;
        out['ma' + k] = p['type' + k] === 'EMA' ? TA.ema(close, p['n' + k]) : TA.sma(close, p['n' + k]);
      });
      return out;
    },
    plots(p) {
      return LINES.map((_, i) => ({ key: 'ma' + (i + 1), kind: 'line', color: p['color' + (i + 1)], title: (p['type' + (i + 1)] === 'EMA' ? 'EMA' : 'MA') + p['n' + (i + 1)], visible: !!p['on' + (i + 1)], lineWidth: 1.5, lastValue: false }));
    },
  });
})();
