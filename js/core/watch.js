/* 自選股清單（存在 localStorage，個股頁與自選頁共用）
   Watch.lists() / active() / setActive(i) / has(code) / add(code) / remove(code) / move(code, ±1) / rename(i, name) / addMany(codes)
   有變動會發出 'watch:changed' 事件 */
(function () {
  'use strict';
  const st = () => Store.get().watch;
  const changed = () => { Store.save(); U.bus.emit('watch:changed'); };
  const L = i => st().lists[i == null ? st().active : i];

  window.Watch = {
    lists: () => st().lists,
    activeIndex: () => st().active,
    active: () => L(),
    setActive(i) { st().active = i; changed(); },
    has: (code, i) => L(i).codes.includes(code),
    add(code, i) { const l = L(i); if (!l.codes.includes(code)) { l.codes.push(code); changed(); return true; } return false; },
    remove(code, i) { const l = L(i); l.codes = l.codes.filter(c => c !== code); changed(); },
    toggle(code, i) { if (Watch.has(code, i)) Watch.remove(code, i); else Watch.add(code, i); },
    move(code, dir, i) {
      const a = L(i).codes, k = a.indexOf(code), j = k + dir;
      if (k < 0 || j < 0 || j >= a.length) return;
      [a[k], a[j]] = [a[j], a[k]]; changed();
    },
    rename(i, name) { if (name && name.trim()) { st().lists[i].name = name.trim().slice(0, 12); changed(); } },
    addMany(codes, i) { const l = L(i); let n = 0; for (const c of codes) if (!l.codes.includes(c)) { l.codes.push(c); n++; } changed(); return n; },
  };
})();
