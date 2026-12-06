/* 通用彈出視窗：Modal.open({title, body, wide, onClose}) → { el, body, close() } */
(function () {
  'use strict';
  const { h } = U;
  const stack = [];

  function open({ title, body, wide = false, onClose } = {}) {
    const bodyEl = h('div.modal-body');
    U.append(bodyEl, body);
    const closeBtn = h('button.modal-x', { title: '關閉', 'aria-label': '關閉' }, '✕');
    const box = h('div.modal' + (wide ? '.wide' : ''), { role: 'dialog', 'aria-modal': 'true' }, [
      h('div.modal-head', [h('div.modal-title', title || ''), closeBtn]), bodyEl,
    ]);
    const mask = h('div.modal-mask', [box]);
    document.body.appendChild(mask);
    document.body.classList.add('modal-open');

    let closed = false;
    const api = {
      el: box, body: bodyEl,
      setTitle(t) { box.querySelector('.modal-title').textContent = t; },
      close() {
        if (closed) return; closed = true;
        mask.remove(); stack.splice(stack.indexOf(api), 1);
        if (!stack.length) document.body.classList.remove('modal-open');
        document.removeEventListener('keydown', onKey);
        if (onClose) onClose();
      },
    };
    function onKey(e) { if (e.key === 'Escape' && stack[stack.length - 1] === api) api.close(); }
    closeBtn.onclick = api.close;
    mask.addEventListener('mousedown', e => { if (e.target === mask) api.close(); });
    document.addEventListener('keydown', onKey);
    stack.push(api);
    return api;
  }
  // 換頁時關掉所有視窗
  function closeAll() { stack.slice().reverse().forEach(m => m.close()); }
  window.Modal = { open, closeAll };
})();
