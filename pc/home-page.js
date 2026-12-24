// ホーム(自分のページ)にだけ入る。iPhone のアプリと同じ形の受け口を、ページの世界に用意する。頼みごとは home-bridge.js が裏へ届ける
(function () {
  'use strict';
  if (window.top !== window || window.webkit) return;
  const waits = new Map();
  let n = 0;
  document.addEventListener('futa:home-re', (e) => {
    const r = JSON.parse(e.detail);
    const w = waits.get(r.id);
    if (!w) return;
    waits.delete(r.id);
    if (r.err) w.ng(new Error(r.err));
    else w.ok(r.v);
  });
  document.addEventListener('futa:home-shown', () => window.futaShown && window.futaShown());
  const futaHome = {
    pc: true,
    postMessage: (m) =>
      new Promise((ok, ng) => {
        waits.set(++n, { ok, ng });
        document.dispatchEvent(new CustomEvent('futa:home', { detail: JSON.stringify({ id: n, m }) }));
      }),
  };
  Object.defineProperty(window, 'webkit', { value: { messageHandlers: { futaHome } } });
})();
