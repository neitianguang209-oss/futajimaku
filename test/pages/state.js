// テスト用(本番には入らない): いまの画面の様子を1つの文にまとめて返す。押す場所は、画面の左上からの位置(ページの px)
const errs = (window.__errs = window.__errs || (addEventListener('error', (e) => window.__errs.push(String(e.message))), addEventListener('unhandledrejection', (e) => window.__errs.push('約束: ' + ((e.reason && e.reason.message) || e.reason))), []));
const o = { host: location.host, path: location.pathname, title: document.title, iw: innerWidth, ih: innerHeight, zoom: window.visualViewport ? visualViewport.scale : 1, errs };
// 短い間だけ出る物(もう一度・ゆっくり・知らせ)を見のがさないよう、変わり目を順に控えておく
if (!window.__ev) {
  const ev = (window.__ev = []);
  const tips = (window.__tips = []);
  let last = {};
  let n = 0;
  let heard = null;
  setInterval(() => {
    const c = window.FutaView && window.FutaView.cur;
    const u = c && c.ui;
    if (!u) return;
    const sr = u.host.shadowRoot;
    if (heard !== sr) {
      heard = sr;
      for (const k of ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'touchcancel', 'click', 'dblclick']) sr.addEventListener(k, (e) => {
        const p = e.changedTouches ? e.changedTouches[0] : e;
        tips.push([Math.round(performance.now()), Math.round(e.timeStamp), k, (e.target && e.target.className && String(e.target.className.baseVal ?? e.target.className)) || e.target.nodeName, Math.round(p.clientX), Math.round(p.clientY), e.pointerId ?? p.identifier ?? '', e.isPrimary ?? '', e.touches ? e.touches.length : ''].join(' '));
        if (tips.length > 30) tips.shift();
      }, { capture: true, passive: true });
    }
    const l = u.now.loop;
    const v = window.FutaView.site.video();
    const tip = u.host.shadowRoot.querySelector('.toast.on');
    const now = { loop: l ? (l.ever ? 'くり返し' : l.slow ? 'ゆっくり' : '1回') : '', toast: tip ? tip.textContent : '', hop: ((u.host.shadowRoot.querySelector('.hop.on') || {}).textContent || ''), paused: !!(v && v.paused), rate: v ? v.playbackRate : 0, bars: !!sr.querySelector('.wrap.bars') };
    for (const k in now) if (now[k] !== last[k]) ev.push([++n, k, String(now[k])]);
    last = now;
    if (ev.length > 40) ev.splice(0, ev.length - 40);
  }, 40);
}
const seen = (e) => {
  const r = e.getBoundingClientRect();
  if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight) return null;
  if (e.checkVisibility && !e.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return null;
  return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];
};
o.btn = {};
const buttons = (root) => {
  for (const b of root.querySelectorAll('button')) {
    const p = seen(b);
    const n = (b.getAttribute('aria-label') || b.textContent).replace(/\s+/g, ' ').trim().slice(0, 40);
    if (p && n && !o.btn[n]) o.btn[n] = p;
  }
};
if (window.__r) o.r = window.__r;
const V = window.FutaView;
o.view = !!V;
const v = V ? V.site.video() || document.querySelector('video') : null;
if (v) Object.assign(o, { t: Math.round(v.currentTime * 100) / 100, dur: Math.round(v.duration || 0), paused: v.paused, muted: v.muted, rate: v.playbackRate, ready: v.readyState, err: v.error ? v.error.code + ' ' + v.error.message : '' });
if (V) {
  const c = V.cur;
  const u = c && c.ui;
  o.id = V.site.id();
  o.look = V.look;
  o.why = V.link.why;
  o.off = c ? c.off : null;
  if (u) {
    const r = u.host.shadowRoot;
    const line = (s) => {
      const e = r.querySelector(s);
      return e ? e.textContent : '';
    };
    Object.assign(o, {
      ui: u.on,
      a: c.a && c.a.label,
      b: c.b && c.b.label,
      A: line('.line.a'),
      B: line('.line.b'),
      rest: u.now.rest,
      loop: u.now.loop ? (u.now.loop.ever ? 'くり返し' : u.now.loop.slow ? 'ゆっくり' : '1回') : '',
      card: line('.card.on'),
      panel: line('.panel.on .ph span'),
      // 動画の箱 [左, 上, 右, 下] と、開いている板の [左, 上]。一覧が動画をかくしていないか見る
      vr: v ? ((b) => [b.left, b.top, b.right, b.bottom].map(Math.round))(v.getBoundingClientRect()) : [],
      pr: ((b) => (b ? [Math.round(b.left), Math.round(b.top)] : []))((r.querySelector('.panel.on') || { getBoundingClientRect() {} }).getBoundingClientRect()),
      ori: window.orientation,
      down: Math.round((r.querySelector('.panel.on .body') || {}).scrollTop || 0), // 設定を下へ送った量
      note: line('.note'),
      toast: line('.toast.on'),
      z: parseFloat(u.host.style.getPropertyValue('--z')) || 0, // ボタンや字の倍率(1ポイントが何 px か)
      size: parseFloat(getComputedStyle(r.querySelector('.subs')).fontSize),
      bars: r.querySelector('.wrap').classList.contains('bars'),
      hideSite: document.documentElement.classList.contains('futa-hide'),
      nm: [...r.querySelectorAll('.line .nm')].map((e) => [e.textContent, ...(seen(e) || [0, 0])]),
      day: r.querySelector('.wrap').classList.contains('day'),
      w: [...r.querySelectorAll('.line .w')].map((e) => [e.textContent, ...(seen(e) || [0, 0])]),
      seek: (() => {
        const b = r.querySelector('.seek').getBoundingClientRect();
        return [b.left, b.top + b.height / 2, b.width].map(Math.round);
      })(),
    });
    buttons(r);
  } else {
    const chip = document.querySelector('futa-chip');
    if (chip && chip.shadowRoot && chip.style.display !== 'none') buttons(chip.shadowRoot);
  }
} else if (document.body) buttons(document);
o.ev = window.__ev;
o.tips = window.__tips;
Object.assign(o, { mse: typeof MediaSource, mms: typeof ManagedMediaSource, wmk: typeof WebKitMediaKeys, eme: typeof navigator.requestMediaKeySystemAccess, touch: navigator.maxTouchPoints, ua: navigator.userAgent, plat: navigator.platform, body: document.body ? document.body.innerText.replace(/\s+/g, ' ').slice(0, 500) : '' });
return JSON.stringify(o);
