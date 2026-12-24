// 見る画面。動画の上に、字幕2段と親指で押すボタンを重ねる。
// サービスごとの違いは「つなぎ役(ad)」に任せ、この画面はどのサービスでも同じ動きにする。
//
// つなぎ役 ad: { time(), duration(), playing(), play(), pause(), seek(秒), rate(速さ), ad(), title(), extra(), shift(秒)=字幕の時刻の直し }
// ad() は、広告中なら 'ad'、サイトが何か聞いているなら 'ask'、見終わりの画面なら 'end'、ふだんは空
// まわり env : { prefs(), savePrefs(p), dict(語,言語), explain(中身), save(中身), unsave(id), native(名前,中身), leave(), pick(段,字幕), audio(番号),
//   again()=字幕を入れ直す, whoNow()=名前のいまの様子の文, easy()=英語のむずかしさを変えた, look()=アプリ全体の明るさ(受け取れるアプリだけ), setLook(値) }
//
// YouTube などは innerHTML を使わせない(Trusted Types)ので、部品は1つずつ作る。
(function (root) {
  'use strict';
  const C = root.FutaCore;

  /* ---------- 部品 ---------- */

  const NS = 'http://www.w3.org/2000/svg';
  const SHAPE = {
    back: ['M14.5 5 7.5 12l7 7'],
    again: ['M4.6 12.4a7.4 7.4 0 1 0 2.3-5.6', 'M4.4 3.9v4.3h4.3'],
    play: ['*M8.2 5.3v13.4c0 .7.8 1.1 1.3.7l10-6.7a.9.9 0 0 0 0-1.4l-10-6.7c-.5-.4-1.3 0-1.3.7z'],
    pause: ['*M7.2 5h3.3v14H7.2zM13.5 5h3.3v14h-3.3z'],
    prev: ['M17.5 6.2 10 12l7.5 5.8z', 'M6.7 6v12'],
    next: ['M6.5 6.2 14 12l-7.5 5.8z', 'M17.3 6v12'],
    gear: ['M4 7.5h9M17.5 7.5H20M4 16.5h2.5M11 16.5h9', 'M15.2 5.2a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6zM8.7 14.2a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6z'],
    list: ['M4 6.5h16M4 12h16M4 17.5h9'],
    star: ['M12 4l2.4 5 5.4.8-3.9 3.8.9 5.4-4.8-2.6-4.8 2.6.9-5.4-3.9-3.8 5.4-.8z'],
    sound: ['M4 9.7v4.6h3.2L11.5 18V6L7.2 9.7z', 'M14.8 9.4a3.7 3.7 0 0 1 0 5.2M17.3 7a7.2 7.2 0 0 1 0 10'],
    close: ['M6.5 6.5l11 11M17.5 6.5l-11 11'],
    loop: ['M6.5 8.5h9a3 3 0 0 1 3 3v.5M17.5 15.5h-9a3 3 0 0 1-3-3V12', 'M9 5.8 6.2 8.5 9 11.2M15 12.8l2.8 2.7L15 18.2'],
    book: ['M12 6.6C10.4 5.4 8 5 4.6 5v12.6c3.4 0 5.8.4 7.4 1.6 1.6-1.2 4-1.6 7.4-1.6V5C16 5 13.6 5.4 12 6.6z', 'M12 6.6v12.6'],
    skip: ['M5.5 6.2 13 12l-7.5 5.8zM13 6.2 20.5 12 13 17.8z'],
    people: ['M9 11.3a3.3 3.3 0 1 0 0-6.6 3.3 3.3 0 0 0 0 6.6zM3.4 19c.3-3.2 2.5-5.1 5.6-5.1s5.3 1.9 5.6 5.1', 'M15.3 5a3.2 3.2 0 0 1 0 6M17.1 14.2c2 .6 3.2 2.3 3.5 4.8'],
  };
  function icon(name, size) {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.style.width = s.style.height = 'calc(' + (size || 24) + 'px*var(--z,1))';
    s.setAttribute('aria-hidden', 'true');
    for (const d of SHAPE[name]) {
      const p = document.createElementNS(NS, 'path');
      const fill = d[0] === '*';
      p.setAttribute('d', fill ? d.slice(1) : d);
      p.setAttribute('class', fill ? 'f' : 'l');
      s.appendChild(p);
    }
    return s;
  }
  function el(tag, cls, ...kids) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
    return e;
  }
  // 字を取り替える(同じ字なら何もしない)
  const put = (e, s) => e.textContent !== s && e.replaceChildren(el('span', 'leaf', s));
  // 押されたら f。iPhone は、押しているあいだに字幕が替わると click をくれないことがある(新しく出た単語を「先に見せる物」とみなす)。
  // ほかの指が画面に乗ったままのときも、くれない。そこで、指を離した知らせで動かす。click は、マウスと読み上げのために残す
  let flowed = 0; // 設定や一覧が、指の勢いで最後に流れたとき
  // 少し長めに押すと、touchend で止めたはずの click が、あとから届くことがある(iOS 27 で確かめた。離して 0.02〜2.5秒後)。
  // そのままだと2回押したことになり、くり返しや意味のカードがすぐ消える。次に指を置くまでに届いた物は、もう動かした分の残りなので捨てる
  let done = -1e9; // 指を離した知らせで、最後に動かしたとき
  const anew = () => (done = -1e9);
  addEventListener('touchstart', anew, { capture: true, passive: true });
  addEventListener('pointerdown', (e) => e.pointerType === 'mouse' && anew(), true);
  for (const n of ['mousedown', 'mouseup', 'click']) {
    addEventListener(n, (e) => {
      if (!e.detail || performance.now() - done > 5000) return; // detail が 0 なのは、キーボード・読み上げ・台本が押した物
      e.stopImmediatePropagation();
      e.preventDefault();
    }, true);
  }
  // 指を置いた所から、押したとは言えないほど動いたか
  const slid = (p, s) => Math.hypot(p.clientX - s.x, p.clientY - s.y) > Math.max(10, innerWidth * 0.018);
  function onPress(b, f) {
    let d = null; // 指を置いた所
    b.addEventListener('click', (e) => (e.stopPropagation(), f(e)));
    b.addEventListener('touchstart', (e) => {
      const p = e.changedTouches[0];
      const box = b.closest('.body');
      d = { id: p.identifier, x: p.clientX, y: p.clientY, box, top: box ? box.scrollTop : 0, flow: !!box && performance.now() - flowed < 200 };
    }, { passive: true });
    b.addEventListener('touchend', (e) => {
      const p = e.changedTouches[0];
      const s = d;
      d = null;
      if (!s || s.id !== p.identifier || !e.cancelable || slid(p, s)) return;
      if (s.flow || (s.box && Math.abs(s.box.scrollTop - s.top) > 1)) return; // 流れているのを止めただけ・送っただけ
      e.preventDefault(); // ふつうは、これでこのあとの click が来なくなる
      done = performance.now();
      f(e);
    });
  }
  function button(cls, label, on, ...kids) {
    const b = el('button', cls, ...kids);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    onPress(b, (e) => on(e, b));
    return b;
  }

  const SHORT = { en: '英', ja: '日', ko: '韓', zh: '中', fr: '仏', es: '西', de: '独', it: '伊', pt: '葡', ru: '露', th: 'タイ', hi: '印' };
  const LONG = { en: '英語', ja: '日本語', ko: '韓国語', zh: '中国語', fr: 'フランス語', es: 'スペイン語', de: 'ドイツ語', it: 'イタリア語', pt: 'ポルトガル語', ru: 'ロシア語', th: 'タイ語', hi: 'ヒンディー語' };
  const base = (l) => (l || '').toLowerCase().split(/[-_]/)[0];
  const short = (l) => SHORT[base(l)] || base(l).toUpperCase() || '？';
  let intl = null;
  const long = (l) => {
    if (!l) return '';
    if (LONG[base(l)]) return LONG[base(l)];
    try {
      intl = intl || new Intl.DisplayNames(['ja'], { type: 'language' });
      return intl.of(base(l)) || l;
    } catch (e) {
      return l;
    }
  };
  const hms = (s) => {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor(s / 60) % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0');
  };

  /* ---------- 見た目 ---------- */

  const CSS = `
:host { all: initial; position: fixed; inset: 0; z-index: 2147483647; display: none; contain: strict;
  --fs: min(5.7vh, 2.65vw); --k: 1; --accent: #ffc04d;
  --l: max(14px, env(safe-area-inset-left), var(--sl, 0px)); --r: max(14px, env(safe-area-inset-right), var(--sr, 0px));
  --t: max(10px, env(safe-area-inset-top), var(--st, 0px)); --b: max(12px, env(safe-area-inset-bottom), var(--sb, 0px));
  font-family: -apple-system, 'Hiragino Sans', 'Hiragino Kaku Gothic ProN', 'Noto Sans JP', 'Yu Gothic UI', Meiryo, system-ui, sans-serif;
  color: #fff; -webkit-font-smoothing: antialiased; -webkit-text-size-adjust: 100%; -webkit-tap-highlight-color: transparent;
  user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; touch-action: manipulation; }
:host(.on) { display: block; }
/* カード・設定・一覧の色(動画の上に重ねる字やボタンは、どちらの明るさでも同じ) */
.wrap { --pan: #18181a; --crd: #1c1c1e; --ink: #fff; --rule: rgba(255,255,255,.12); --key: rgba(255,255,255,.12); --onb: #fff; --ont: #111; --now: rgba(255,192,77,.2); --tap: rgba(255,255,255,.16); --mk: #ffc04d; --dim: .62; }
.wrap.day { --pan: #fff; --crd: #fff; --ink: #1f1f1f; --rule: #e3e2df; --key: #efeeeb; --onb: #1f1f1f; --ont: #fff; --now: rgba(232,116,0,.14); --tap: rgba(0,0,0,.07); --mk: #d96a00; --dim: .74; }
@media (orientation: portrait) { :host { --fs: min(4.9vw, 2.75vh); } }
/* 2回押しで拡大しない指定。この箱(shadow)の中には外側の指定が届かないので、全部の部品に付ける */
* { box-sizing: border-box; touch-action: manipulation; }
button { all: unset; box-sizing: border-box; cursor: pointer; touch-action: manipulation; }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
svg { display: block; }
svg .l { fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
svg .f { fill: currentColor; }
.touch { position: absolute; inset: 0; touch-action: none; }
/* 層: パソコン用のページは縮めて表示される。そのとき iPhone は、層の一部だけを描き直すと、境目に細い線(消したはずの字の切れ端)を残す。
   そこで、変わる物を1つずつ別の層にして、いつも層ごと丸ごと描かせる。字(.leaf)は、変わるたびに新しい部品に取り替える */
.leaf, .hide, .side, .round, .round svg, .shade, .top, .name, .ib, .seg button, .mid, .mid button, .mid svg, .bottom, .seek i, .seek u, .seek em, .chip, .card, .card > *, .panel, .ph, .opts button, .row.now, .pp, .toast, .extra button, .note { will-change: transform; }
.leaf { display: block; }

/* 字幕 */
.subs { position: absolute; left: calc(var(--l) + 8px); right: calc(var(--r) + 8px); bottom: calc(var(--b) + var(--lift, 0px)); display: flex; flex-direction: column; align-items: center; gap: .18em;
  font-size: calc(var(--fs) * var(--k)); text-align: center; pointer-events: none; transition: bottom .22s ease; }
.bars .subs { bottom: max(calc(var(--b) + 58px), calc(var(--b) + var(--lift, 0px))); }
.line { max-width: min(100%, 34em); line-height: 1.34; font-weight: 700; text-wrap: balance; white-space: pre-line; padding: .02em .3em; }
.line.b { font-size: .84em; font-weight: 600; line-height: 1.38; max-width: min(100%, 38em); }
.w, .nm, .was { pointer-events: auto; }
.line:empty { display: none; }
.edge .line { text-shadow: 0 0 .1em #000, 0 0 .16em #000, .055em .055em .03em #000, -.055em .055em .03em #000, .055em -.055em .03em #000, -.055em -.055em .03em #000, 0 .08em .2em rgba(0,0,0,.9); }
.box .line .in { background: rgba(0,0,0,.74); padding: .1em .42em .12em; border-radius: .18em; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
.w { border-radius: .2em; padding: .16em .02em; margin: -.16em -.02em; cursor: pointer; }
.w.sel { background: var(--accent); color: #1a1408; text-shadow: none; }
/* だれのセリフか。セリフの左に(名前)。押す所は、字より上下に広くとる */
.nm { display: inline-block; font-size: .74em; line-height: 1.2; padding: .46em .1em; margin: -.46em .12em -.46em -.2em; color: var(--c, #e9e9e9); cursor: pointer; white-space: nowrap; font-feature-settings: 'palt'; }
.was { display: inline-block; font-size: .5em; font-weight: 700; line-height: 1; padding: .62em .95em; margin: -.3em 0 -.3em .8em; border-radius: 9em; background: rgba(0,0,0,.5); color: rgba(255,255,255,.86); text-shadow: none; vertical-align: .22em; position: relative; }
.was::after { content: ''; position: absolute; inset: -9px -14px -9px -7px; }
.hide { display: inline-flex; align-items: center; gap: .4em; font-size: .62em; font-weight: 600; padding: .32em .95em; border-radius: 9em; background: rgba(0,0,0,.46); color: rgba(255,255,255,.78); pointer-events: auto; min-height: 30px; }
.hide::before { content: ''; width: .5em; height: .5em; border-radius: 50%; background: var(--accent); }
.just { opacity: .78; }

/* 親指のボタン(いつも出ている。さわっていない間はうすく) */
.side { position: absolute; bottom: calc(var(--b) + 26%); display: flex; flex-direction: column; gap: 14px; opacity: .42; transition: opacity .25s; }
.side.left { left: max(10px, calc(var(--l) - 42px)); }
.side.right { right: max(10px, calc(var(--r) - 42px)); }
.bars .side, .side:active, .wake .side { opacity: 1; }
/* iPhone の横向き: 画面の横のまん中にはカメラの穴がある。そのすぐ下に置き、字幕の行とも重ねない */
@media (min-aspect-ratio: 8/5) {
  .side { bottom: calc(var(--b) + 54px); }
  .subs { left: max(calc(var(--l) + 18px), 74px); right: max(calc(var(--r) + 18px), 74px); }
}
.round { width: 58px; height: 58px; border-radius: 50%; background: rgba(20,20,20,.58); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; font-size: 9.5px; font-weight: 700; line-height: 1.1; }
.round:active { background: rgba(255,255,255,.3); }
.round.lit { background: var(--accent); color: #1a1408; opacity: 1; }
.round b { font-size: 19px; font-weight: 800; }

/* 上と下の帯 */
.shade { position: absolute; left: 0; right: 0; height: 34%; pointer-events: none; opacity: 0; transition: opacity .22s; }
.shade.t { top: 0; background: linear-gradient(rgba(0,0,0,.72), transparent); }
.shade.d { bottom: 0; background: linear-gradient(transparent, rgba(0,0,0,.78)); }
.bars .shade { opacity: 1; }
.top, .bottom, .mid { position: absolute; left: var(--l); right: var(--r); display: flex; align-items: center; opacity: 0; pointer-events: none; transition: opacity .2s; }
.bars .top, .bars .bottom, .bars .mid { opacity: 1; }
.bars .top button, .bars .bottom button, .bars .mid button, .bars .seek { pointer-events: auto; }
.top { top: var(--t); gap: 6px; }
.top .name { flex: 1; min-width: 0; font-size: 14px; font-weight: 700; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-shadow: 0 1px 3px #000; }
.top .name small { display: block; font-size: 11px; font-weight: 500; opacity: .8; overflow: hidden; text-overflow: ellipsis; }
.ib { width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; border-radius: 12px; flex: none; }
.ib:active { background: rgba(255,255,255,.2); }
.card .ib:active, .panel .ib:active { background: var(--tap); }
.ib.lit { color: var(--accent); }
.card .ib.lit { color: var(--mk); }
.ib.lit svg .l { fill: currentColor; }
.seg { display: flex; flex: none; border-radius: 11px; background: rgba(40,40,40,.72); padding: 3px; }
.seg button { font-size: 13px; font-weight: 700; padding: 0 12px; height: 34px; display: flex; align-items: center; border-radius: 8px; color: rgba(255,255,255,.82); }
.seg button.on { background: #fff; color: #111; }
.mid { top: calc(42% - (var(--k) - 1) * 32%); transform: translateY(-50%); left: 0; right: 0; justify-content: center; gap: clamp(26px, 7vw, 74px); }
.mid button { width: 60px; height: 60px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,.4); }
.mid .big { width: 72px; height: 72px; }
.mid button:active { background: rgba(255,255,255,.26); }
.bottom { bottom: var(--b); gap: 10px; height: 46px; font-size: 12.5px; font-weight: 600; font-variant-numeric: tabular-nums; }
.seek { position: relative; flex: 1; height: 44px; touch-action: none; }
.seek i { position: absolute; top: 50%; left: 0; height: 4px; margin-top: -2px; border-radius: 2px; background: rgba(255,255,255,.32); width: 100%; }
.seek i.done { transform: scaleX(var(--p, 0)); transform-origin: 0 50%; background: var(--accent); }
.seek u { position: absolute; top: 50%; left: calc(var(--p, 0) * 100%); width: 16px; height: 16px; margin: -8px; border-radius: 50%; background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,.5); }
.seek em { position: absolute; bottom: 38px; left: calc(var(--p, 0) * 100%); transform: translateX(-50%); font-style: normal; font-size: 14px; font-weight: 700; background: rgba(0,0,0,.8); border-radius: 8px; padding: 5px 9px; display: none; white-space: nowrap; }
.seek.drag em { display: block; }
.chip { height: 34px; padding: 0 12px; border-radius: 10px; background: rgba(40,40,40,.72); display: flex; align-items: center; font-size: 13px; font-weight: 700; flex: none; }
.chip.lit { background: var(--accent); color: #1a1408; }

/* 単語の意味 */
.card { position: absolute; left: 50%; transform: translateX(-50%); top: var(--cardt, auto); bottom: var(--cardb, 40%); width: min(460px, calc(100% - var(--l) - var(--r) - 16px)); max-height: var(--cardh, 60%); overflow: auto; overscroll-behavior: contain; background: var(--crd); color: var(--ink); border-radius: 16px; padding: 12px 14px 13px; box-shadow: 0 8px 30px rgba(0,0,0,.5); display: none; }
.card.on { display: block; animation: up .16s ease; }
@keyframes up { from { transform: translate(-50%, 10px); } }
.card .hd { display: flex; align-items: center; gap: 2px; }
.card .hd h3 { all: unset; touch-action: manipulation; flex: 1; min-width: 0; font-size: 20px; font-weight: 800; line-height: 1.25; overflow-wrap: anywhere; }
.card .hd h3 small { font-size: 12px; font-weight: 500; opacity: .66; margin-left: 8px; }
.card p { margin: 3px 0 0; font-size: 15.5px; line-height: 1.5; font-weight: 600; }
.card p.q { font-weight: 500; font-size: 13.5px; opacity: .78; }
.card p.h { display: flex; gap: 8px; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--rule); }
.card p.h::before { content: 'この場面'; box-sizing: border-box; flex: none; font-size: 10.5px; font-weight: 700; line-height: 1; height: 19px; padding: 4px 6px; margin-top: 2px; border-radius: 5px; background: var(--accent); color: #1a1408; }
.card .wait { opacity: var(--dim); font-weight: 500; font-size: 14px; }
.card .tip { font-size: 11.5px; opacity: var(--dim); margin-top: 7px; font-weight: 500; }
.card .opts { margin-top: 10px; }
.card .say { font-size: 17px; line-height: 1.6; }
.card .say .w { padding: .1em .02em; margin: 0 -.02em; border-bottom: 1px dotted var(--mk); border-radius: 0; }

/* 設定・字幕の一覧 */
.panel { position: absolute; top: 0; bottom: 0; right: 0; width: min(400px, 62%); background: var(--pan); color: var(--ink); display: none; flex-direction: column; padding-top: var(--t); }
.panel.on { display: flex; animation: in .2s ease; }
@keyframes in { from { transform: translateX(40px); } }
.panel .ph { display: flex; align-items: center; font-size: 16px; font-weight: 800; flex: none; padding: 0 var(--r) 0 16px; }
.panel .ph span { flex: 1; }
/* 横に持つと、右の親指は画面の端(カメラの穴をよける余白)に来る。そこでも送れるように、余白は送る箱の中に入れる */
.panel .body { flex: 1; overflow: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding: 0 var(--r) calc(var(--b) + 14px) 16px; }
.set { padding: 10px 0 12px; border-bottom: 1px solid var(--rule); }
.set:last-child { border: 0; }
.set h4 { all: unset; touch-action: manipulation; display: block; font-size: 12px; font-weight: 700; opacity: .7; margin-bottom: 7px; }
.opts { display: flex; flex-wrap: wrap; gap: 7px; }
.opts button { min-height: 38px; padding: 0 13px; border-radius: 10px; background: var(--key); font-size: 14px; font-weight: 600; display: flex; align-items: center; }
.opts button.on { background: var(--onb); color: var(--ont); font-weight: 700; }
.set p, .body > p { margin: 7px 0 0; font-size: 12px; line-height: 1.5; opacity: var(--dim); }
.row { display: block; width: 100%; padding: 9px 10px; border-radius: 10px; }
.row div { font-size: 15px; font-weight: 600; line-height: 1.4; }
.row div + div { font-size: 13px; font-weight: 500; opacity: .72; margin-top: 2px; }
.row.now { background: var(--now); }
.row:active { background: var(--tap); }
.row .nr { font-size: 12.5px; opacity: var(--dim); font-feature-settings: 'palt'; }
.pp { display: flex; gap: 10px; padding: 8px 0; }
.pp i { flex: none; width: 11px; height: 11px; margin-top: 6px; border-radius: 50%; background: var(--c); box-shadow: inset 0 0 0 1px rgba(0,0,0,.16); }
.pp b { font-size: 16px; font-weight: 800; }
.pp small { font-size: 12px; font-weight: 500; opacity: var(--dim); margin-left: 8px; }
.pp p { font-size: 13.5px; opacity: .86; margin: 1px 0 0; }

/* 知らせ */
.toast { position: absolute; top: calc(var(--t) + 50px); left: 50%; transform: translateX(-50%); background: rgba(0,0,0,.78); border-radius: 12px; padding: 9px 16px; font-size: 14px; font-weight: 700; line-height: 1.45; width: max-content; max-width: 80%; text-align: center; opacity: 0; pointer-events: none; transition: opacity .2s; }
.toast.on { opacity: 1; }
.extra { position: absolute; right: var(--r); top: calc(var(--t) + 58px); display: flex; flex-direction: column; gap: 8px; align-items: flex-end; }
.pan .extra, .pan .side.right { display: none; }
.extra button { height: 42px; padding: 0 16px 0 12px; border-radius: 12px; background: rgba(255,255,255,.92); color: #111; font-size: 14px; font-weight: 700; display: flex; align-items: center; gap: 6px; box-shadow: 0 2px 12px rgba(0,0,0,.4); }

/* たて向き: 動画はまんなかに小さく出るので、字幕はそのすぐ下、意味のカードはさらに下 */
@media (orientation: portrait) {
  .mid { top: 50%; }
  .subs, .bars .subs { top: calc(50% + 29vw); bottom: auto; }
  .side { bottom: calc(var(--b) + 66px); }
  .extra { top: calc(var(--t) + 96px); }
  .toast { top: calc(var(--t) + 104px); max-width: 92%; }
  .top { flex-wrap: wrap; row-gap: 2px; }
  .top .name { flex: 1 1 96px; }
  .top .seg { order: 9; margin: 0 auto; }
  .panel { width: 100%; top: auto; height: 62%; border-radius: 18px 18px 0 0; }
  .panel .ph, .panel .body { padding-left: 18px; padding-right: 18px; }
  @keyframes in { from { transform: translateY(40px); } }
}

/* 広告・サイト側の操作中は、こちらは引っ込んで何もさわらない */
:host(.rest) { pointer-events: none; }
:host(.rest) .touch, :host(.rest) .subs, :host(.rest) .side, :host(.rest) .shade, :host(.rest) .top, :host(.rest) .mid, :host(.rest) .bottom, :host(.rest) .card, :host(.rest) .panel, :host(.rest) .extra { display: none; }
.note { position: absolute; top: var(--t); left: 50%; transform: translateX(-50%); font-size: 12px; font-weight: 600; background: rgba(0,0,0,.6); border-radius: 9em; padding: 6px 14px; display: none; pointer-events: none; white-space: nowrap; }
:host(.rest) .note { display: block; }
.note.tap { pointer-events: auto; font-size: 14px; font-weight: 700; padding: 11px 20px; background: rgba(255,255,255,.94); color: #111; box-shadow: 0 2px 14px rgba(0,0,0,.45); }
`;

  // ページ全体を縮めて表示するサイトでも、ボタンや字が小さくならないように、px で決めた大きさは --z 倍にする
  const SHEET = CSS.replace(/(^|[\s(:,])(-?\d*\.?\d+)px/g, (m, a, n) => a + (+n ? 'calc(' + n + 'px*var(--z,1))' : '0px'));

  // who=だれのセリフかを出す、easy=英語のむずかしさ(0 そのまま・1 高校・2 中学)、light=明るさ(アプリが覚えないときだけ使う)、
  // hint=9 なら、単語を押したことがある。tips・tipDay=単語の案内を出した日の数と、最後の日
  const PREFS = { mode: 'both', size: 1, look: 'edge', lift: 0, sfx: true, rate: 1, who: true, easy: 0, light: 'auto', hint: 0, tips: 0, tipDay: '' };
  const SIZES = [
    [0.86, '小'],
    [1, '中'],
    [1.18, '大'],
    [1.36, '特大'],
  ];
  const RATES = [0.5, 0.7, 0.85, 1, 1.25, 1.5];
  const SLOW = 0.7;
  const HUES = ['#ffd27f', '#8fd8ff', '#a8eb9c', '#ffadc4', '#cdb8ff', '#f3f08a', '#7fe6d2', '#ffb48a']; // 人ごとの色
  const same = (t) => (t || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

  /* ---------- 本体 ---------- */

  root.FutaUI = function (ad, env) {
    const P = Object.assign({}, PREFS, env.prefs() || {});
    const host = document.createElement('futa-ui');
    const sh = host.attachShadow({ mode: 'open' });
    try {
      const css = new CSSStyleSheet();
      css.replaceSync(SHEET);
      sh.adoptedStyleSheets = [css];
    } catch (e) {
      const st = document.createElement('style');
      st.textContent = SHEET;
      sh.append(st);
    }
    // 下のサイトに指の動きが伝わって、サイト側のボタンが動かないようにする
    for (const n of ['click', 'dblclick', 'mousedown', 'mouseup', 'mousemove', 'pointerdown', 'pointerup', 'pointermove', 'touchstart', 'touchmove', 'touchend', 'wheel', 'contextmenu', 'keydown', 'keyup']) host.addEventListener(n, (e) => e.stopPropagation(), { passive: true });

    let A = []; // 上の段(学ぶ言葉)
    let B = []; // 下の段(日本語)
    let whole = []; // やさしい言い方に替える前の、上の段
    let W = null; // だれのセリフか { cast: [{ n, name, full, who, tags }], at: { '何枚め|何人め': { c, q } } }
    let E = null; // やさしい言い方 { '何枚め|何人め': { j: 何枚めまで, t } }
    let link = { ab: [], ba: [] };
    let us = []; // くり返しの単位
    let info = { a: null, b: null, list: [], audio: [] };
    let on = false;
    let rest = false;
    let timer = 0;

    /* 骨組み */
    const wrap = el('div', 'wrap');
    const touch = el('div', 'touch');
    const la = el('div', 'line a');
    const lb = el('div', 'line b');
    const hid = button('hide', '日本語を見る', () => peek());
    const subs = el('div', 'subs', la, lb, hid);
    const tAgain = el('span', '', el('span', 'leaf', 'もう一度'));
    const bAgain = button('round again', 'もう一度', () => (held ? (held = false) : again()), icon('again', 26), tAgain);
    const bPeek = button('round peek', '日本語を見る', () => peek(), el('b', '', '日'), el('span', '', '見る'));
    const left = el('div', 'side left', bAgain);
    const right = el('div', 'side right', bPeek);
    const name = el('div', 'name');
    const seg = el('div', 'seg');
    const bStar = button('ib', 'この文を保存', () => saveLine(), icon('star'));
    const bCast = button('ib', '登場人物', () => openCast(), icon('people'));
    bCast.style.display = 'none';
    const top = el('div', 'top', button('ib', '戻る', () => env.leave(), icon('back', 28)), name, seg, bCast, bStar, button('ib', '字幕の一覧', () => openList(), icon('list')), button('ib', '設定', () => openSet(), icon('gear')));
    let played = 0;
    // 画面のまん中の2回押し(止める・流す)が、帯が出ていてこのボタンに当たったときも、1回と数える
    const bPlay = button('big', '再生・一時停止', () => performance.now() - played > 340 && ((played = performance.now()), toggle()), icon('play', 40));
    const midb = el('div', 'mid', button('', '1つ前の文', () => step(-1), icon('prev', 30)), bPlay, button('', '次の文', () => step(1), icon('next', 30)));
    const tNow = el('span', '', '0:00');
    const tAll = el('span', '', '0:00');
    const bub = el('em');
    const seek = el('div', 'seek', el('i'), el('i', 'done'), el('u'), bub);
    const bRate = button('chip', '速さ', () => cycleRate(), '1.0×');
    const bottom = el('div', 'bottom', tNow, seek, tAll, bRate);
    const card = el('div', 'card');
    const panel = el('div', 'panel');
    const toastEl = el('div', 'toast');
    const extra = el('div', 'extra');
    const note = button('note', '字幕の画面に戻る', () => restBy === 'hand' && setRest(false, true), '');
    wrap.append(touch, el('div', 'shade t'), el('div', 'shade d'), subs, left, right, midb, top, bottom, extra, card, panel, toastEl, note);
    sh.append(wrap);
    let swept = false; // 指でなぞって送ったあとか(一覧が自分で動く分とは分ける)
    panel.addEventListener('touchstart', () => (swept = performance.now() - flowed < 200), { passive: true, capture: true });
    panel.addEventListener('touchmove', () => (swept = true), { passive: true, capture: true });
    panel.addEventListener('scroll', () => swept && (flowed = performance.now()), { passive: true, capture: true });
    let from = null; // 指を置いた所
    function land(p, t) {
      from = { id: p.identifier, x: p.clientX, y: p.clientY };
      // 設定・一覧と、いつも出ている丸いボタンは、そのまま押せる
      aim = panel.classList.contains('on') || left.contains(t) || right.contains(t) ? null : missed(from.x, from.y) || (t === touch ? near(from.x, from.y) : null);
    }
    wrap.addEventListener('touchstart', (e) => land(e.changedTouches[0], e.target), { passive: true, capture: true });
    wrap.addEventListener('pointerdown', (e) => e.pointerType === 'mouse' && land(e, e.target), true);
    // ねらった物が決まっていれば、指の下にあるのが何でも(次の人の名前・日本語の段・出たばかりのボタン)、そちらを動かす
    wrap.addEventListener('touchend', (e) => {
      const p = e.changedTouches[0];
      const stale = rest && !note.contains(e.target); // 指を置いているあいだに、広告などで引っ込んだ
      if (!stale && (!aim || !from || from.id !== p.identifier || !e.cancelable || slid(p, from))) return;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      done = performance.now();
      down = null;
      if (stale) aim = null;
      else hit();
    }, { passive: false, capture: true });

    /* ----- 知らせ ----- */
    let toastT = 0;
    let until = 0; // いまの知らせが消えるとき
    function toast(s, ms = 1300) {
      put(toastEl, s);
      toastEl.classList.add('on');
      clearTimeout(toastT);
      until = performance.now() + ms;
      toastT = setTimeout(() => toastEl.classList.remove('on'), ms);
    }
    const notes = []; // 急がない知らせ。流れているときに、ほかの知らせやカードが無くなってから、順に出す
    const buzz = () => env.native && env.native('buzz');

    /* ----- 帯の出し入れ ----- */
    let barT = 0;
    function bars(show, keep, ms = 3200) {
      if (show && sel) return; // カードを出しているあいだは出さない(字幕が上がって、カードの下に隠れる)
      if (show !== barsOn()) keepOld(); // 字幕の高さが変わる。もう指を伸ばしているかもしれない
      wrap.classList.toggle('bars', show);
      clearTimeout(barT);
      if (show && !keep) barT = setTimeout(() => ad.playing() && bars(false), ms);
      if (show) paintBar();
    }
    const barsOn = () => wrap.classList.contains('bars');
    let wakeT = 0;
    function wake() {
      wrap.classList.add('wake');
      clearTimeout(wakeT);
      wakeT = setTimeout(() => wrap.classList.remove('wake'), 1600);
    }

    /* ----- 動画を動かす ----- */
    let rate = P.rate;
    let loop = null; // { u, slow, ever, at }
    function setRate(r, temp) {
      rate = r;
      ad.rate(r);
      if (!temp) {
        P.rate = r;
        keep();
      }
      paintRate();
    }
    function paintRate() {
      put(bRate, (Number.isInteger(rate) ? rate.toFixed(1) : String(rate)) + '×');
      bRate.classList.toggle('lit', rate !== 1);
    }
    function cycleRate() {
      // 押すたびに 1 → 0.85 → 0.7 → 0.5 → 1.25 → 1.5 → 1(ゆっくりを先に)
      const order = [1, 0.85, 0.7, 0.5, 1.25, 1.5];
      setRate(order[(order.indexOf(rate) + 1) % order.length] || 1);
      bars(true);
    }
    function toggle() {
      closeWord(false);
      if (ad.playing()) {
        ad.pause();
        bars(true, true);
      } else {
        ad.play();
        bars(true);
      }
      paintPlay();
    }
    let playShown = null;
    function paintPlay() {
      const p = ad.playing();
      if (p === playShown) return;
      playShown = p;
      bPlay.replaceChildren(icon(p ? 'pause' : 'play', 40));
      if (barsOn()) bars(true, !p);
    }
    function endLoop() {
      if (!loop) return;
      const was = loop;
      loop = null;
      if (was.slow) setRate(P.rate, true);
      bAgain.classList.remove('lit');
      put(tAgain, 'もう一度');
    }

    // いまの時刻。カードを出しているあいだは、その文の中の時刻(押した瞬間に、動画が次の文へ進んでいることがある)
    function timeNow() {
      const t = ad.time();
      const k = sel && A[sel.i] ? us.indexOf(unitOf(sel.i)) : -1;
      return k < 0 ? t : Math.max(us[k].s, Math.min(t, us[k].e - 0.2, us[k + 1] ? us[k + 1].s - 0.2 : t));
    }
    // もう一度: 1回押すと今の文の頭から。聞いている途中でもう1回押すと、その文だけゆっくり。続けて素早く押すと1つ前の文へ
    function again() {
      buzz();
      wake();
      const t = timeNow();
      closeWord(!!(loop && loop.ever)); // くり返しをやめるときは、流れていたなら続きから
      if (!us.length) {
        ad.seek(Math.max(0, ad.time() - 5));
        ad.play();
        return toast('5秒戻る');
      }
      const now = performance.now();
      let u;
      let slow = false;
      if (loop && loop.ever) {
        endLoop();
        return toast('くり返しをやめました');
      }
      if (loop && now - loop.at < 900) {
        const k = us.indexOf(loop.u);
        u = k < 0 ? loop.u : us[Math.max(0, k - 1)];
        slow = false;
        toast('1つ前の文');
      } else if (loop) {
        u = loop.u;
        slow = true;
        toast('ゆっくり');
      } else u = C.backTo(us, t, false) || us[0];
      play(u, slow, false);
    }
    function play(u, slow, ever) {
      if (loop && loop.slow && !slow) setRate(P.rate, true);
      loop = { u, slow, ever, at: performance.now() };
      if (slow) setRate(Math.min(SLOW, P.rate), true);
      bAgain.classList.toggle('lit', slow || ever);
      put(tAgain, ever ? 'くり返し中' : slow ? 'ゆっくり' : 'もう一度');
      ad.seek(Math.max(0, u.s - 0.12));
      ad.play();
      shown = '';
    }
    // 長く押すと、やめるまで同じ文をくり返す(まねして言う練習用)
    let holdT = 0;
    let held = false;
    bAgain.addEventListener('pointerdown', () => {
      held = false;
      clearTimeout(holdT);
      holdT = setTimeout(() => {
        const u = us.length ? (loop ? loop.u : C.backTo(us, timeNow(), false)) : null;
        if (!u) return;
        held = true;
        buzz();
        closeWord(false);
        play(u, false, true);
        toast('この文をくり返します(押すとやめる)', 1800);
      }, 520);
    });
    for (const n of ['pointerup', 'pointercancel', 'pointerleave']) bAgain.addEventListener(n, () => clearTimeout(holdT));

    function step(d) {
      const t = timeNow();
      endLoop();
      closeWord(false);
      if (!us.length) return ad.seek(Math.max(0, t + d * 5));
      const u = d < 0 ? C.backTo(us, t, true) : C.nextOf(us, t);
      if (u) ad.seek(Math.max(0, u.s + (ad.playing() ? -0.1 : 0.05))); // 止めたまま送るときは、その文がすぐ読める所へ
      shown = '';
      if (barsOn()) bars(true, !ad.playing());
    }

    /* ----- 画面をさわる ----- */
    // iPhone は、2回つづけて押すのを「拡大」とみなしたり、あとから click を作って届けたり(指を離した瞬間に出たボタンが押されてしまう)する。
    // どちらも止めて、指の上げ下げを直接見て数える。指は touch の知らせで(pointer の知らせは、端末が別の動きとみなすと途中で打ち切られる)、マウスは pointer で(iPad のペンは両方の知らせを出すので、touch だけで数える)
    let zoom = 1; // 1ポイントが、ページの中で何 px か
    let last = { t: -1e9, a: -1e9, x: 0 };
    let down = null;
    let single = 0;
    // 時間は2通り(指が動いた時刻・知らせが届いた時刻)ではかり、短いほうを使う。どちらかが当てにならなくても数えられるように
    const since = (o, t) => Math.min(Math.abs(t - o.t), performance.now() - o.a);
    const press = (p, t) => (down = { id: p.identifier, t, a: performance.now(), x: p.clientX, y: p.clientY });
    const release = (p, t) => {
      const d = down;
      down = null;
      // なぞった・長く押した・指が2本のときは、押したことにしない
      if (d && since(d, t) < 600 && Math.hypot(p.clientX - d.x, p.clientY - d.y) < 18 * zoom) tap(p.clientX, t);
    };
    const drop1 = () => (down = null);
    const finger = (n, f) => touch.addEventListener(n, (e) => (e.cancelable && e.preventDefault(), f(e, e.changedTouches[0])), { passive: false });
    // 続けて触れた2本目は、つまむ動きとみて数えない。前から置いたままの指(横に持つ手の親指など)は、無かったことにする
    finger('touchstart', (e, p) => (e.changedTouches.length > 1 || (down && since(down, e.timeStamp) < 600) ? drop1() : press(p, e.timeStamp)));
    finger('touchend', (e, p) => down && down.id === p.identifier && release(p, e.timeStamp));
    touch.addEventListener('touchcancel', drop1);
    const mouse = (n, f) => touch.addEventListener(n, (e) => !/touch|pen/.test(e.pointerType) && f(e));
    mouse('pointerdown', (e) => press(e, e.timeStamp));
    mouse('pointerup', (e) => release(e, e.timeStamp));
    mouse('pointercancel', drop1);
    function tap(px, t) {
      if (aim) return hit();
      if (panel.classList.contains('on')) return closePanel();
      if (card.classList.contains('on')) return closeWord(true);
      const w = touch.getBoundingClientRect();
      const x = (px - w.left) / w.width;
      const twice = since(last, t) < 340 && Math.abs(px - last.x) < 80 * zoom;
      last = { t, a: performance.now(), x: px };
      clearTimeout(single);
      if (!twice) {
        single = setTimeout(() => bars(!barsOn(), !ad.playing()), 260);
      } else if (x < 0.38) {
        step(-1);
        toast('1つ前の文', 700);
      } else if (x > 0.62) {
        step(1);
        toast('次の文', 700);
      } else toggle();
    }

    /* ----- 位置の棒 ----- */
    let drag = null;
    const ratio = (e) => {
      const r = seek.getBoundingClientRect();
      return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    };
    seek.addEventListener('pointerdown', (e) => {
      drag = ratio(e);
      seek.setPointerCapture && seek.setPointerCapture(e.pointerId);
      seek.classList.add('drag');
      clearTimeout(barT);
      paintBar();
    });
    seek.addEventListener('pointermove', (e) => {
      if (drag == null) return;
      drag = ratio(e);
      paintBar();
    });
    const drop = (ok) => {
      if (drag == null) return;
      const d = drag;
      drag = null;
      seek.classList.remove('drag');
      if (ok) {
        endLoop();
        ad.seek(d * ad.duration());
        shown = '';
      }
      bars(true, !ad.playing());
    };
    seek.addEventListener('pointerup', () => drop(true));
    seek.addEventListener('pointercancel', () => drop(false));
    function paintBar() {
      const d = ad.duration() || 0;
      const t = drag != null ? drag * d : ad.time();
      seek.style.setProperty('--p', d ? Math.min(1, t / d) : 0);
      put(tNow, hms(t));
      put(tAll, hms(d));
      if (drag != null) put(bub, hms(t));
      paintPlay();
    }

    /* ----- 字幕を出す ----- */
    let shown = '';
    let cur = { a: [], b: [] };
    let peeked = -1; // 日本語を開いてある、上の段の番号
    let seen = []; // そのとき開いた、下の段の番号。1つの訳が英語2枚にまたがるときは、英語が次の1枚になっても開いておく
    const opened = () => peeked !== -1 && (cur.a.includes(peeked) || cur.b.some((j) => seen.includes(j)));
    let hold = null; // 消えた直前の文を、少しのあいだ出し直す { a, b, until }
    function tick() {
      if (!on) return;
      const why = ad.ad && ad.ad();
      if (why && restBy !== 'hand') {
        if (!rest || restBy !== WHY(why)) setRest(true, false, WHY(why));
        return;
      }
      if (rest && restBy !== 'hand') setRest(false, true);
      if (rest) return;
      const t = ad.time();
      if (loop && t >= loop.u.e + 0.12 && performance.now() - loop.at > 500) {
        if (loop.ever) {
          loop.at = performance.now();
          ad.seek(Math.max(0, loop.u.s - 0.12));
        } else endLoop();
      }
      if (hold && (performance.now() > hold.until || C.at(A, t).length || C.at(B, t).length)) hold = null;
      cur = sel && drawn.a.includes(sel.i) ? drawn : hold || C.show(A, B, link, t); // カードを出しているあいだは、その文のまま
      paint();
      if (tip && P.mode !== 'b' && cur.a.length && ad.playing()) {
        tip = false;
        P.tips = (P.tips || 0) + 1;
        P.tipDay = today;
        keep();
        toast(long(info.a && info.a.lang) + 'の字幕の単語を押すと、意味が出ます', 6000);
        if (barsOn()) bars(true, false, 6200); // 読んで指を伸ばすまで、字幕を動かさない
      } else if (notes.length && !sel && ad.playing() && !panel.classList.contains('on') && performance.now() > until + 300) toast(...notes.shift());
      if (barsOn() && drag == null) paintBar();
      else paintPlay();
      if (listRows && panel.classList.contains('on')) markList(t);
      if (++ticks % 8 === 0) paintExtra();
    }
    let ticks = 0;
    // 単語の案内は、一度も押したことが無い人にだけ、1日に1回(10日まで)
    const today = new Date().toDateString();
    let tip = !!env.explain && (P.hint || 0) < 9 && P.tipDay !== today && (P.tips || 0) < 10;

    function paint() {
      const open = P.mode !== 'a' || !A.length || opened();
      const key = cur.a.join() + '|' + cur.b.join() + '|' + P.mode + '|' + open + '|' + (hold ? 1 : 0);
      if (key === shown) return;
      shown = key;
      if (sel && !(cur.a.length && cur.a.includes(sel.i))) return; // 単語を見ているあいだは、その文を出したままにする
      keepOld();
      drawn = { a: cur.a, b: cur.b, A, B };
      line(la, P.mode === 'b' && B.length ? [] : cur.a, A, info.a && info.a.lang, true);
      const showB = open && cur.b.length;
      line(lb, showB ? cur.b : [], B, info.b && info.b.lang, false);
      hid.style.display = !open && cur.b.length ? '' : 'none';
      subs.classList.toggle('just', !!hold);
      if (sel) mark();
    }
    /* ----- 字幕の中の、押せる物(単語・名前・「元」) ----- */
    // 人の指は、決めてから0.2〜0.3秒おくれて届く。そのあいだに字幕が替わったり動いたりしていたら、消えた方を押したことにする
    let drawn = { a: [], b: [], A, B }; // いま描いてある文と、その番号がさす字幕
    const acts = new WeakMap(); // 押せる物 → 押したときの動き
    let gone = null; // 替わる前にあった、押せる物とその場所 { at, es, rs }
    let aim = null; // 指を置いた所からみて、ねらっていた物の動き
    const TAPS = '.w, .nm, .was';
    function tappable(e, f) {
      acts.set(e, f);
      onPress(e, () => hit(f));
      return e;
    }
    function hit(f) {
      const g = aim || f;
      aim = null;
      if (g && !rest) g();
    }
    function keepOld() {
      // 入れ替える前の字幕と、くり返しの折り返しで一瞬だけ見えるとなりの文は、覚えない
      if (sel || drawn.A !== A || (loop && !drawn.a.some((i) => i >= loop.u.i && i <= loop.u.j))) return;
      const es = [...subs.querySelectorAll(TAPS)];
      if (es.length) gone = { at: performance.now(), es, rs: es.map((e) => e.getBoundingClientRect()) };
    }
    function missed(x, y) {
      if (!gone || sel || performance.now() - gone.at > 300) return null;
      // 重なっている所は、あとから描いた方が上
      for (let k = gone.es.length - 1; k >= 0; k--) {
        const r = gone.rs[k];
        if (r.width && x >= r.left - 2 && x <= r.right + 2 && y >= r.top && y <= r.bottom) return acts.get(gone.es[k]);
      }
      return null;
    }
    // 単語と単語のすき間や、字のすぐ外を押したときは、いちばん近い物
    function near(x, y) {
      let best = 8 * zoom;
      let f = null;
      for (const e of subs.querySelectorAll(TAPS)) {
        for (const r of e.getClientRects()) {
          const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
          if (r.width && d < best) [best, f] = [d, acts.get(e)];
        }
      }
      return f;
    }
    // i の文がもう消えていたら、そのとき出ていた形(g)で出し直す
    const linked = (is) => [...new Set(is.flatMap((i) => link.ab[i] || []))];
    function bring(i, g) {
      if (drawn.a.includes(i) || !g || g.A !== A || !g.a.includes(i)) return;
      cur = { a: g.a, b: g.B === B ? g.b : linked(g.a) };
      shown = '';
      paint();
    }
    // 単語を押した。もう消えていたら、その文を出し直してから、同じ単語
    function pressWord(w) {
      const twin = () => words.filter((x) => x.w && x.i === w.i)[w.k];
      if (words[w.n] !== w && !twin()) bring(w.i, w.g);
      const x = words[w.n] === w ? w : twin();
      const y = x && x.t === w.t ? x : words.find((z) => z.w && z.t === w.t);
      if (y) pickWord(y);
    }
    // 1段ぶんの字を並べる。上の段は、語ごとに押せるようにする
    let words = [];
    function line(box, idx, cues, lang, tap) {
      const g = drawn;
      const inn = el('span', 'in');
      if (tap) words = [];
      const put = (i, t) => {
        if (tap) words.push({ i, t });
        inn.append(t);
      };
      const all = idx.flatMap((i) => cues[i].ss.map((x) => ({ i, x, two: cues[i].ss.length > 1 })));
      all.forEach(({ i, x, two }, n) => {
        if (n) put(i, '\n');
        // 名前は、いつも上の段の頭に。上の段を出していないときは、下の段の頭に
        const p = tap ? whoOf(cues[i].o, x) : P.mode === 'b' || !A.length ? whoB(i, x) : null;
        if (p) inn.append(nameTag(p, tap ? i : (link.ba[i] || [])[0]));
        else if (two) put(i, x.d || '- ');
        if (tap && two && n) words.push({ i, t: '||' }); // となりの人のセリフの語とは、つなげて調べない
        if (!tap) return inn.append(x.t);
        for (const k of C.tokens(x.t, lang)) {
          if (!k.w) {
            put(i, k.t);
            continue;
          }
          const s = el('span', 'w', k.t);
          // n=何番めの字か、k=その文の何番めの単語か、g=いっしょに出ていた文
          const me = { i, t: k.t, w: true, el: s, n: words.length, k: words.filter((y) => y.w && y.i === i).length, g };
          words.push(me);
          inn.append(tappable(s, () => pressWord(me)));
        }
        if (x.was) {
          const b = el('button', 'was', '元');
          b.type = 'button';
          b.setAttribute('aria-label', 'もとのセリフを見る');
          inn.append(tappable(b, () => openWas(i, x, g)));
        }
      });
      box.replaceChildren(...(idx.length ? [el('div', 'leaf', inn)] : []));
    }

    /* ----- だれのセリフか ----- */
    const tints = new Map(); // 人の一覧に無い名前の色(出てきた順)
    function named(name, p, q) {
      if (!p && !tints.has(name)) tints.set(name, HUES[tints.size % HUES.length]);
      return { name, p: p || null, q: !!q, c: p ? HUES[(p.n - 1) % HUES.length] : tints.get(name) };
    }
    // 名札([Dana] など)の人。人の一覧に同じ人がいれば、その日本語の呼び名にする
    const tagged = new Map();
    function byTag(x) {
      if (tagged.has(x.tag)) return tagged.get(x.tag);
      const nm = C.tagName(x.tag);
      const k = same(nm);
      const cast = (W && W.cast) || [];
      // 「男」のような名前の無い札は、だれか分かっても置きかえない(作品が、わざと隠していることがある)
      let p = x.role ? null : cast.find((y) => [y.name, y.full, ...(y.tags || [])].some((z) => same(z) === k));
      if (!p && !x.role) {
        const some = cast.filter((y) => (y.full || '').split(/[\s・·]+/).some((z) => same(z) === k));
        if (some.length === 1) p = some[0];
      }
      const r = x.role ? { name: nm, p: null, q: false, c: '' } : named(p ? p.name : nm, p);
      tagged.set(x.tag, r);
      return r;
    }
    // 上の段の o 枚め・x の行を話している人。分からなければ null
    function whoOf(o, x) {
      if (!P.who || x.k < 0) return null;
      if (x.tag) return byTag(x);
      const m = W && W.at[o + '|' + x.k];
      if (!m) return null;
      if (typeof m.c === 'string') return { name: m.c, p: null, q: m.q, c: '', ai: true };
      const p = W.cast[m.c - 1];
      return p ? named(p.name, p, m.q) : null;
    }
    // 下の段の行を話している人。自分に名札が無ければ、組になっている上の段から借りる
    function whoB(j, x) {
      const own = whoOf(-1, x);
      if (own || !P.who || x.k < 0) return own;
      const up = (link.ba[j] || []).flatMap((i) => A[i].ss.filter((y) => y.k >= 0).map((y) => whoOf(A[i].o, y)));
      if (B[j].ss.filter((y) => y.k >= 0).length === up.length) return up[x.k];
      return up.length && up[0] && up.every((y) => y && y.name === up[0].name) ? up[0] : null;
    }
    function nameTag(p, i) {
      const e = el('span', 'nm', '（' + p.name + (p.q ? '？' : '') + '）');
      if (p.c) e.style.setProperty('--c', p.c);
      const g = drawn;
      return tappable(e, () => openWho(p, i, g));
    }

    // 隠している日本語を見る。もうセリフが消えていたら、直前の文を英語といっしょに出し直す
    function peek() {
      buzz();
      wake();
      if (P.mode !== 'a') return;
      if (cur.a.length || cur.b.length) {
        peeked = opened() ? -1 : cur.a.length ? cur.a[0] : -2;
        seen = cur.b;
      } else {
        const i = C.lower(A, ad.time() + 0.01) - 1;
        if (i < 0) return;
        peeked = i;
        seen = link.ab[i];
        hold = { a: [i], b: link.ab[i], until: performance.now() + 2600 };
        cur = hold;
      }
      shown = '';
      paint();
    }

    // 1文ぶんの、上の段と下の段の字
    const textOf = (u) => A.slice(u.i, u.j + 1).map((x) => x.t).join(' ').replace(/\n/g, ' ');
    const jaOf = (u) => [...new Set(link.ab.slice(u.i, u.j + 1).flat())].map((j) => B[j].t).join(' ').replace(/\n/g, ' ');
    const unitOf = (i) => us.find((x) => x.i <= i && x.j >= i) || { i, j: i, s: A[i].s, e: A[i].e };

    /* ----- 単語の意味 ----- */
    let sel = null; // { i, from, to, was }。人のカード・もとのセリフのカードでは from も to も -1
    let seq = 0;
    // カードを開くあいだは止める。was=閉じたら続きを流すか
    function stop() {
      buzz();
      const was = sel ? sel.was : back || ad.playing();
      back = false;
      closePanel();
      if (!sel) ad.pause();
      return was;
    }
    function pickWord(w) {
      const was = stop();
      if (!P.hint || P.hint < 9) {
        P.hint = 9; // もう使い方を知っている
        keep();
      }
      let from = w.n;
      let to = w.n;
      // すぐ隣の語を続けて押したら、つなげて1つの言い回しとして調べる(give → up)
      if (sel && sel.i === w.i && sel.from >= 0 && (w.n < sel.from || w.n > sel.to)) {
        const gap = w.n > sel.to ? words.slice(sel.to + 1, w.n) : words.slice(w.n + 1, sel.from);
        if (!gap.some((x) => x.w) && gap.map((x) => x.t).join('').trim().length < 2) {
          from = Math.min(sel.from, w.n);
          to = Math.max(sel.to, w.n);
        }
      }
      sel = { i: w.i, from, to, was };
      mark();
      openWord(words.slice(from, to + 1).map((x) => x.t).join(''));
    }
    // 選んだ語に色を付け、カードを字幕に合わせる
    function mark() {
      words.forEach((x) => x.el && x.el.classList.toggle('sel', x.n >= sel.from && x.n <= sel.to));
      placeCard();
    }
    // was=もとのセリフのカードで押したときの、もとのセリフ。home=そのカードに戻る
    async function openWord(text, was, home) {
      const my = ++seq;
      const lang = base(info.a && info.a.lang);
      const u = unitOf(sel.i);
      const ja = jaOf(u);
      const item = { word: text, lang, line: was || textOf(u), ja, mean: '', note: '', t: u.s, ...ad.title() };
      const h = el('h3', '', text);
      let job = null; // ☆ を押した保存
      const star = button('ib', '保存', () => (job = toggleSave(item, star)), icon('star'));
      const quick = el('p', 'wait', '…');
      const here = el('p', 'h wait', '考えています…');
      const kids = [el('div', 'hd', h, button('ib', '発音を聞く', () => speak(text, info.a && info.a.lang), icon('sound')), env.native && env.has && env.has('book') ? button('ib', '辞書', () => env.native('book', { word: text }), icon('book')) : null, star, button('ib', '閉じる', () => closeWord(true), icon('close'))), quick];
      if (env.explain) kids.push(here);
      const man = named1(text, item.line);
      if (man) kids.push(person(man));
      if (home) kids.push(el('div', 'opts', button('', 'もとのセリフに戻る', home, 'もとのセリフに戻る')));
      card.replaceChildren(...kids);
      bars(false);
      placeCard();
      card.classList.add('on');
      Promise.resolve(env.dict ? env.dict(text, lang) : null)
        .catch(() => null)
        .then((d) => {
          if (my !== seq) return;
          if (d && d.mean) {
            quick.className = 'q';
            quick.textContent = d.mean;
            if (d.word && d.word.toLowerCase() !== text.toLowerCase()) h.append(el('small', '', d.word));
            item.mean = item.mean || d.mean;
          } else quick.remove();
          placeCard();
        });
      if (!env.explain) return;
      try {
        const r = await env.explain({ word: text, line: item.line, ja, lang, title: item.title || '', before: A.slice(Math.max(0, sel.i - 3), sel.i).map((x) => x.t), after: A.slice(sel.i + 1, sel.i + 2).map((x) => x.t) });
        item.here = r.mean;
        item.note = r.note || '';
        if (r.word) item.base = r.word;
        if (job) job.then(() => item.id && env.save(item)).catch(() => {}); // 説明より先に ☆ を押していたら、意味を足す
        if (my !== seq) return;
        here.className = 'h';
        here.replaceChildren(el('span', '', r.word && r.word.toLowerCase() !== text.toLowerCase() ? el('b', '', r.word + '　') : null, r.mean || '', r.note ? el('span', 'q', '\u3000' + r.note) : null));
      } catch (e) {
        if (my !== seq) return;
        if (e && e.quiet) here.remove();
        else here.textContent = (e && e.message) || 'いまは説明を出せません';
      }
      placeCard();
    }
    // カードを、見出しと中身で開く
    function openCard(title, small, ...kids) {
      seq++;
      card.replaceChildren(el('div', 'hd', el('h3', '', title, small ? el('small', '', small) : null), button('ib', '閉じる', () => closeWord(true), icon('close'))), ...kids.filter(Boolean));
      bars(false);
      mark();
      card.classList.add('on');
    }
    // 名前を押した: どんな人か
    function openWho(p, i, g) {
      bring(i, g);
      sel = { was: stop(), i: i === undefined ? -1 : i, from: -1, to: -1 };
      const x = p.p;
      openCard(
        p.name,
        x && x.full !== p.name ? x.full : '',
        x && x.who ? el('p', '', x.who) : null,
        el('p', 'tip', x || p.ai ? 'AI が台本から読み取りました。まちがうこともあります。' + (p.q ? '「？」は、とくに自信が無い所です。' : '') : '字幕に書いてある名前です。'),
        W && W.cast.length ? el('div', 'opts', button('', '登場人物を見る', () => openCast(), '登場人物')) : null,
      );
    }
    // 「元」を押した: やさしくする前のセリフ。ここの単語も押せる
    function openWas(i, x, g) {
      bring(i, g);
      sel = { was: stop(), i, from: -1, to: -1 };
      const say = el('p', 'say');
      for (const k of C.tokens(x.was, info.a && info.a.lang)) {
        if (!k.w) say.append(k.t);
        else {
          const w = el('span', 'w', k.t);
          onPress(w, () => (buzz(), openWord(k.t, x.was, () => openWas(i, x))));
          say.append(w);
        }
      }
      openCard('もとのセリフ', '', say, el('p', 'tip', '単語を押すと、意味が出ます。'));
    }
    function placeCard() {
      subs.style.transition = 'none'; // 帯が消えて字幕が下がる動きの途中で量らないように、先に下げきる
      const r = subs.getBoundingClientRect();
      const y = la.getBoundingClientRect();
      const topY = y.height ? y.top : r.top;
      const H = window.innerHeight;
      // 字幕の下が広く空いていれば(たて向き)下に、そうでなければ字幕の上に出す
      const under = H - r.bottom > 230;
      card.style.setProperty('--cardb', under ? 'auto' : Math.round(H - topY + 8) + 'px');
      card.style.setProperty('--cardt', under ? Math.round(r.bottom + 12) + 'px' : 'auto');
      card.style.setProperty('--cardh', Math.max(110, Math.round(under ? H - r.bottom - 30 : topY - 18)) + 'px');
      subs.style.transition = '';
    }
    function closeWord(resume) {
      if (!sel) return;
      const was = sel.was;
      sel = null;
      seq++;
      card.classList.remove('on');
      words.forEach((x) => x.el && x.el.classList.remove('sel'));
      shown = '';
      const l = late;
      late = {};
      if (l.easy !== undefined) api.setEasy(l.easy);
      if (l.b) api.patch(l.b);
      if (l.who !== undefined) api.setWho(l.who);
      if (resume && was) ad.play();
    }
    let late = {}; // カードを開いているあいだに届いた物。閉じてから入れ替える
    function speak(text, lang) {
      try {
        speechSynthesis.cancel();
        const s = new SpeechSynthesisUtterance(text);
        const l = base(lang);
        s.lang = { en: 'en-US', ko: 'ko-KR', ja: 'ja-JP', fr: 'fr-FR', es: 'es-ES', de: 'de-DE', zh: 'zh-CN' }[l] || lang || 'en-US';
        s.rate = 0.9;
        speechSynthesis.speak(s);
      } catch (e) {}
    }
    async function toggleSave(item, b) {
      try {
        if (item.id) {
          await env.unsave(item.id);
          item.id = null;
          b.classList.remove('lit');
          return toast('保存をやめました');
        }
        b.classList.add('lit');
        const r = await env.save(item);
        item.id = (r && r.id) || 'x';
        buzz();
        toast('保存しました');
      } catch (e) {
        b.classList.remove('lit');
        toast((e && e.message) || '保存できませんでした', 2200);
      }
    }
    // いまの文(消えていれば直前の文)を、まるごと保存
    async function saveLine() {
      let i = cur.a.length ? cur.a[0] : C.lower(A, ad.time() + 0.01) - 1;
      if (i < 0 || !A[i]) return toast('保存する文がありません');
      const u = unitOf(i);
      const was = A.slice(u.i, u.j + 1).flatMap((c) => c.ss.map((x) => x.was)).filter(Boolean).join(' ');
      const item = { word: '', lang: base(info.a && info.a.lang), line: textOf(u), ja: jaOf(u), t: u.s, ...(was ? { note: 'もとのセリフ: ' + was } : {}), ...ad.title() };
      await toggleSave(item, bStar);
      setTimeout(() => bStar.classList.remove('lit'), 1500);
      bars(true, !ad.playing());
    }

    /* ----- 設定と一覧 ----- */
    let listRows = null;
    let roam = false; // 本人が一覧を動かしたら、追いかけるのをやめる
    let back = false; // 閉じたら続きを流す(カードから開いたとき)
    function openPanel(title, body) {
      back = back || !!(sel && sel.was);
      closeWord(false);
      panel.replaceChildren(el('div', 'ph', el('span', '', title), button('ib', '閉じる', closePanel, icon('close'))), body);
      panel.classList.add('on');
      wrap.classList.add('pan');
      bars(false);
    }
    function closePanel() {
      live = [];
      panel.classList.remove('on');
      wrap.classList.remove('pan');
      listRows = null;
      if (making && P.easy && /作っています/.test((env.easyNow && env.easyNow()) || '')) toast('やさしい英語を作っています。できた所から変わります', 3000);
      making = false;
      if (back) {
        back = false;
        ad.play();
      }
    }
    let making = false; // 設定で、やさしい英語を選んだところか(知らせは、設定を閉じてから出す)
    let live = []; // 開いている設定の、いまの様子で変わる文 [部品, 文を作る関数]
    const fresh = () => live.forEach(([p, f]) => {
      const s = f();
      if (p.textContent !== s) p.textContent = s;
    });
    function choices(title, opts, now, pick, tip) {
      const p = tip ? el('p', '', typeof tip === 'function' ? tip() : tip) : null;
      if (typeof tip === 'function') live.push([p, tip]);
      const box = el('div', 'opts');
      opts.forEach(([v, label]) => {
        const b = button(v === now ? 'on' : '', label, () => {
          [...box.children].forEach((x) => x.classList.toggle('on', x === b));
          pick(v);
          fresh();
        }, label);
        box.append(b);
      });
      return el('div', 'set', el('h4', '', title), box, p);
    }
    const set = (k, v) => {
      P[k] = v;
      keep();
      look();
    };
    function openSet() {
      live = [];
      const body = el('div', 'body');
      const at = (s) => info.list.findIndex((x) => s && x.id === s.id);
      // 言葉が何十もあるときは、よく使う言葉だけを先に見せる
      const ls = info.list.map((x, i) => [i, x.label]);
      const few = ls.filter(([i]) => /^(en|ko|ja)$/.test(base(info.list[i].lang)) || i === at(info.a) || i === at(info.b));
      const tracks = (title, more, now, pick) => {
        const make = (xs) => choices(title, [...xs, ...more], now, pick);
        if (ls.length - few.length < 3) return make(ls);
        const box = make(few);
        const all = button('', 'ほかの言葉', () => box.replaceWith(make(ls)), 'ほかの言葉…');
        box.querySelector('.opts').append(all);
        return box;
      };
      if (env.explain && A.length) body.append(el('div', 'set', el('h4', '', '分からない単語'), el('p', '', long(info.a.lang) + 'の字幕の単語を押すと、止まって意味が出ます。となりの単語も続けて押すと、つなげて調べます。')));
      if (env.easy && base(info.a && info.a.lang) === 'en') {
        body.append(choices('英語のむずかしさ', [[0, 'そのまま'], [1, '高校くらい'], [2, '中学くらい']], P.easy, (v) => {
          set('easy', v);
          env.easy();
          making = !!v;
        }, () => 'むずかしいセリフだけを、AI がやさしい言い方に変えます。聞こえる言葉とはちがってきます。「元」を押すと、もとのセリフが出ます。' + (env.easyNow ? env.easyNow() : '')));
      }
      if (A.length || B.length) {
        body.append(choices('だれのセリフか', [[true, '出す'], [false, '出さない']], P.who, (v) => {
          set('who', v);
          env.again && env.again();
        }, () => 'セリフの左に（名前）を出します。名前を押すと、どんな人かが出ます。' + (env.whoNow ? env.whoNow() : '')));
      }
      body.append(choices('明るさ', [['auto', '自動'], ['light', 'ライト'], ['dark', 'ダーク']], lightNow(), (v) => {
        if (env.look && env.look()) env.setLook(v); // 新しいアプリでは、アプリ全体の明るさを変える
        else set('light', v);
        look();
      }, '設定・一覧・意味のカードの色です。「自動」は端末の設定に合わせます。'));
      body.append(choices('字の大きさ', SIZES, P.size, (v) => set('size', v)));
      body.append(choices('字の見た目', [['edge', '白い字に黒いふち'], ['box', '黒い地に白い字']], P.look, (v) => set('look', v)));
      body.append(choices('字の高さ', [[0, 'いちばん下'], [22, '少し上'], [48, 'もっと上']], P.lift, (v) => set('lift', v)));
      if (ls.length) {
        body.append(tracks('上の段(学ぶ言葉)', [], at(info.a), (v) => env.pick('a', info.list[v])));
        const auto = info.list.some((x) => base(x.lang) === 'ja') ? [] : [[-2, '日本語(自動の訳)']];
        body.append(tracks('下の段', [...auto, [-1, 'なし']], info.b && info.b.id === 'yaku' ? -2 : at(info.b), (v) => env.pick('b', v === -2 ? { id: 'yaku', lang: 'ja' } : info.list[v] || null)));
      }
      if (info.audio.length > 1) body.append(choices('声', info.audio.map((x, i) => [i, x.label]), info.audio.findIndex((x) => x.on), (v) => env.audio(info.audio[v])));
      if (ad.shift && (A.length || B.length)) {
        const say = () => {
          const s = ad.shift();
          return s ? (s > 0 ? s.toFixed(1) + '秒 早く出す' : (-s).toFixed(1) + '秒 遅く出す') : 'ずれの直しなし';
        };
        const p = el('p', '', say());
        const go = (d) => () => {
          ad.shift(d);
          p.textContent = say();
          shown = '';
          tick();
        };
        body.append(el('div', 'set', el('h4', '', '字幕と声がずれているとき'), el('div', 'opts', button('', '字幕を0.5秒早く', go(0.5), '0.5秒 早く'), button('', '字幕を0.5秒遅く', go(-0.5), '0.5秒 遅く'), button('', 'もとに戻す', go(0), 'もとに戻す')), p));
      }
      body.append(choices('効果音の説明', [[true, '出さない'], [false, '出す']], P.sfx, (v) => {
        set('sfx', v);
        env.again && env.again();
      }, '[ドアの音] や (笑い声) のような、音の説明の字幕です。'));
      body.append(choices('サイトのボタンを使う', [[1, '字幕の画面をいったんどける']], 0, () => {
        closePanel();
        setRest(true, false, 'hand');
      }, '画質の変更など、サイト側の操作をしたいときに。上の「字幕の画面に戻る」で戻ります。'));
      openPanel('設定', body);
    }
    // いままでに話した人の一覧。まだ話していない人は、先の話が分かってしまうので出さない
    // ここまでに話した人(past)と、いまの場面で話している人(near)
    function spoken() {
      const t = ad.time() + 0.5;
      const near = new Set();
      const past = new Set();
      for (const c of A) {
        if (c.s > t) break;
        for (const x of c.ss) {
          const p = whoOf(c.o, x);
          if (p && p.p) (past.add(p.p), c.s > t - 150 && near.add(p.p));
        }
      }
      return { near, past };
    }
    // 人ひとり分の行(色の丸・呼び名・もとの名前・どんな人か)
    function person(p) {
      const dot = el('i');
      dot.style.setProperty('--c', HUES[(p.n - 1) % HUES.length]);
      return el('div', 'pp', dot, el('div', '', el('b', '', p.name), p.full && p.full !== p.name ? el('small', '', p.full) : null, p.who ? el('p', '', p.who) : null));
    }
    // セリフの中の Harry・Potter’s などが、だれのことか。何人に当てはまるかは一覧の全員で数え(家族の名字を、先に話した1人のことにしない)、
    // 出すのは、もう話した人だけにする(先の話が分からないように)
    const ANYONE = /^(?:the|a|an|and|of|i|old|young|little|big|man|men|woman|women|boy|girl|guy|sir|mr|mrs|ms|miss)$/i;
    const TITLE = /^(?:[a-z]|i{2,3}|iv|jr|sr|dr|lady|lord|madam|captain|detective|officer|agent|sergeant|professor|doctor|nurse|father|mother|sister|brother|uncle|aunt|king|queen|prince|princess|van|von|de|da|la|le|el)$/i;
    function named1(text, line) {
      const w = text.replace(/['’]s$/i, '');
      const k = same(w);
      if (!k || !W || !P.who || !/^\p{Lu}/u.test(text) || ANYONE.test(w)) return null;
      if (/^(Will|May)$/.test(w) && new RegExp('\\b' + w + '\\s+(?:I|you|he|she|it|we|they|there|the|this|that|these|those|my|your|his|her|our|their|any|some|all|be|not)\\b').test(line)) return null; // Will you…?・May I…?
      const at = (f) => W.cast.filter((p) => f(p).some((z) => same(z) === k));
      const xs = at((p) => [p.name, p.full, ...(p.tags || [])]);
      const ys = xs.length ? xs : TITLE.test(w) ? [] : at((p) => (p.full || '').split(/[\s・·]+/));
      return ys.length === 1 && spoken().past.has(ys[0]) ? ys[0] : null;
    }
    function openCast() {
      const { near, past } = spoken();
      const body = el('div', 'body');
      const group = (title, xs) => {
        if (!xs.length) return;
        body.append(el('div', 'set', el('h4', '', title), ...xs.sort((a, b) => a.n - b.n).map(person)));
      };
      group('いまの場面', [...near]);
      group('ここまでに出た人', [...past].filter((p) => !near.has(p)));
      body.append(el('p', '', (past.size ? '' : 'まだ、だれのセリフも分かっていません。') + 'AI が台本から作った一覧なので、まちがうこともあります。先の話が分からないように、ここまでに AI が読んだ所で、もう話した人だけを出しています。'));
      openPanel('登場人物', body);
    }
    // 一覧の1行ぶん。2人の枚は、名前か線で区切る
    function lineOf(u) {
      let last = '';
      return A.slice(u.i, u.j + 1).flatMap((c) => c.ss.flatMap((x) => {
        const p = whoOf(c.o, x);
        const nm = p && (c.ss.length > 1 || p.name !== last) ? el('span', 'nr', '（' + p.name + (p.q ? '？' : '') + '）') : c.ss.length > 1 ? '- ' : null;
        last = p ? p.name : '';
        return [nm, x.t.replace(/\n/g, ' ') + ' '];
      })).filter(Boolean);
    }
    function openList(stay) {
      const y = stay ? panel.querySelector('.body').scrollTop : 0;
      const body = el('div', 'body');
      if (!us.length) body.append(el('p', '', '字幕がまだありません'));
      if (!stay) roam = false;
      for (const n of ['touchmove', 'wheel']) body.addEventListener(n, () => (roam = true), { passive: true });
      const rows = us.map((u) => {
        const ja = P.mode !== 'a' && jaOf(u);
        const say = el('div');
        const b = button('row', '', () => {
          roam = false;
          endLoop();
          ad.seek(Math.max(0, u.s - 0.1));
          ad.play();
          shown = '';
        }, say, ja ? el('div', '', ja) : null);
        b.removeAttribute('aria-label');
        b.fill = () => say.replaceChildren(...lineOf(u)); // 名前は、あとから届くことがある
        b.fill();
        body.append(b);
        return b;
      });
      openPanel('字幕の一覧', body);
      listRows = rows;
      if (stay) body.scrollTop = y;
      markList(ad.time(), true);
    }
    let marked = -1;
    function markList(t, jump) {
      let k = -1;
      for (let i = 0; i < us.length && us[i].s <= t + 0.1; i++) k = i;
      if (k === marked && !jump) return;
      if (listRows[marked]) listRows[marked].classList.remove('now');
      marked = k;
      const r = listRows[k];
      if (!r) return;
      r.classList.add('now');
      if (roam) return;
      const box = r.parentNode;
      const want = r.offsetTop - box.offsetTop - box.clientHeight * 0.36;
      box.scrollTo({ top: want, behavior: jump ? 'auto' : 'smooth' });
    }

    /* ----- サイト側のボタン(イントロを飛ばす・次の話) ----- */
    let extraKey = '';
    function paintExtra() {
      const xs = (ad.extra && ad.extra()) || [];
      const key = xs.map((x) => x.label).join('|');
      if (key === extraKey) return;
      extraKey = key;
      extra.replaceChildren(...xs.map((x) => button('', x.label, () => x.run(), icon('skip', 20), x.label)));
    }

    /* ----- 引っ込む(広告・サイト側の操作) ----- */
    let restBy = '';
    const WHY = (w) => (typeof w === 'string' ? w : 'ad');
    const NOTE = { ad: '広告のあいだは、字幕を休んでいます', ask: 'サイトからの確認です。答えると字幕に戻ります', end: '見終わりました', err: 'サイト側のエラーで止まっています', hand: '字幕の画面に戻る' };
    function setRest(v, force, by) {
      if (!v && !force && restBy !== 'hand' && ad.ad && ad.ad()) return;
      if (v) {
        closeWord(false);
        back = false;
        closePanel();
        endLoop();
      }
      rest = v;
      restBy = v ? by || 'ad' : '';
      host.classList.toggle('rest', v);
      put(note, NOTE[restBy] || NOTE.ad);
      note.classList.toggle('tap', restBy === 'hand');
      shown = '';
      env.rest && env.rest(v);
    }

    /* ----- 見た目をそろえる ----- */
    const sun = matchMedia('(prefers-color-scheme: light)');
    const lightNow = () => (env.look && env.look()) || P.light || 'auto';
    function look() {
      wrap.classList.toggle('day', lightNow() === 'light' || (lightNow() === 'auto' && sun.matches));
      host.style.setProperty('--k', P.size);
      host.style.setProperty('--lift', P.lift + 'px');
      wrap.classList.toggle('edge', P.look !== 'box');
      wrap.classList.toggle('box', P.look === 'box');
      bPeek.style.display = P.mode === 'a' && B.length && A.length ? '' : 'none';
      const s1 = info.a ? short(info.a.lang) : '英';
      const s2 = info.b ? short(info.b.lang) : '日';
      put(bPeek.firstChild, s2);
      put(hid, long(info.b && info.b.lang) + 'を見る');
      seg.replaceChildren(
        ...[
          ['both', s1 + '＋' + s2],
          ['a', s1 + 'だけ'],
          ['b', s2 + 'だけ'],
        ].map(([v, t]) =>
          button(P.mode === v ? 'on' : '', t, () => {
            P.mode = v;
            peeked = -1;
            keep();
            look();
            bars(true, !ad.playing());
          }, t),
        ),
      );
      seg.style.display = A.length && B.length ? '' : 'none';
      shown = '';
      if (on) paint();
    }
    const keep = () => env.savePrefs({ ...P });

    // 見せる形に直す。o=もとの字幕の何枚めか、ss=話し手ごとに分けた行(C.says)
    function clean(tr) {
      if (!tr) return [];
      const out = [];
      const made = tr.sfx === false; // 自動の訳。本文の( )を残し、[音楽] のような音の説明だけを外す
      tr.cues.forEach((c, o) => {
        if (P.sfx && c.sfx) return;
        const t = made && P.sfx ? c.t.replace(/[[［][^\]］]*[\]］]\s*/g, '').trim() : c.t;
        const ss = C.says(t, tr.lang, made || !P.sfx, !made && !tr.auto && !c.sfx);
        if (ss.length) out.push({ ...c, t: C.joined(ss), o, ss });
      });
      return out;
    }
    // むずかしいセリフを、やさしい言い方に差し替える。何枚かにまたがる1文は、1枚にまとめて続けて出す
    function eased(xs) {
      if (!E) return xs;
      const out = [];
      for (let n = 0; n < xs.length; n++) {
        const c = xs[n];
        const e = c.ss.filter((x) => x.k >= 0).length === 1 && E[c.o + '|0'];
        if (e && e.j > c.o) {
          let m = n;
          while (xs[m + 1] && xs[m + 1].o <= e.j) m++;
          const x = c.ss.find((y) => y.k === 0);
          const was = xs.slice(n, m + 1).flatMap((y) => y.ss.filter((z) => z.k >= 0).map((z) => z.t)).join(' ');
          out.push({ ...c, e: xs[m].e, t: e.t, ss: [{ ...x, t: e.t, was }] });
          n = m;
          continue;
        }
        const ss = c.ss.map((x) => (x.k >= 0 && E[c.o + '|' + x.k] ? { ...x, t: E[c.o + '|' + x.k].t, was: x.t } : x));
        out.push(ss.some((x) => x.was) ? { ...c, ss, t: C.joined(ss) } : c);
      }
      return out;
    }
    const units = () => (A.length ? C.units(A, info.a.lang, whole) : []);

    let titled = '';
    const api = {
      host,
      prefs: P,
      // 字幕を入れる。a=上の段、b=下の段。どちらも { id, lang, label, cues } か null
      setSubs(a, b, more) {
        late = {};
        closeWord(true);
        endLoop();
        info = { ...info, a, b, ...(more || {}) };
        E = W = null; // 名前とやさしい言い方は、このあとで入れ直してもらう
        tagged.clear();
        bCast.style.display = 'none';
        whole = A = clean(a);
        B = clean(b);
        link = C.pair(A, B);
        us = units();
        peeked = -1;
        hold = gone = aim = null;
        words = [];
        cur = { a: [], b: [] };
        look();
        tick();
      },
      // 下の段だけ差し替える(訳があとから届くとき)。見ている単語やくり返しはそのまま
      patch(b) {
        if (sel) return void (late.b = b);
        info = { ...info, b };
        const had = B.length;
        seen = []; // 番号が変わるので忘れる
        B = clean(b);
        link = C.pair(A, B);
        hold = null;
        shown = '';
        if (!had !== !B.length) look();
        tick();
      },
      // だれのセリフか(上の W の形)。名前は、分かった所から出る
      setWho(w) {
        if (sel) return void (late.who = w);
        W = w;
        fresh();
        tagged.clear();
        bCast.style.display = w && w.cast.length && P.who ? '' : 'none';
        shown = '';
        if (listRows) listRows.forEach((r) => r.fill());
        if (on) tick();
      },
      // やさしい言い方(上の E の形)。見ている所・くり返している文は、そのまま
      setEasy(e) {
        if (sel) return void (late.easy = e);
        const s = peeked >= 0 && A[peeked] ? A[peeked].s : -1;
        const l = loop && loop.u;
        const find = (xs, t) => xs.findIndex((x) => x.s <= t + 0.01 && x.e > t);
        E = e;
        A = eased(whole);
        link = C.pair(A, B);
        us = units();
        if (s >= 0) peeked = find(A, s);
        if (l) loop.u = us[find(us, l.s)] || l;
        hold = gone = aim = null;
        words = [];
        shown = '';
        fresh();
        if (listRows) openList(true);
        if (on) tick();
      },
      fresh, // 設定に添えた「いまの様子」を書き直す
      // 画面の切り欠き(l r t b、ポイント)と、ページの縮み(z)に合わせる
      fit(g) {
        const z = (zoom = g.z || 1);
        host.style.setProperty('--z', z);
        for (const k of ['l', 'r', 't', 'b']) host.style.setProperty('--s' + k, Math.round((g[k] || 0) * z) + 'px');
        if (sel) placeCard();
      },
      setInfo(more) {
        info = { ...info, ...more };
        look();
      },
      setTitle() {
        const t = ad.title() || {};
        const k = (t.title || '') + '\n' + (t.part || '');
        if (k === titled) return;
        titled = k;
        name.replaceChildren(t.title || '', t.part ? el('small', '', t.part) : '');
      },
      open() {
        if (!host.isConnected) (document.body || document.documentElement).append(host);
        if (on) return;
        on = true;
        host.classList.add('on');
        api.setTitle();
        paintRate();
        if (P.rate !== 1) ad.rate(P.rate);
        sun.addEventListener('change', look);
        look();
        bars(true);
        clearInterval(timer);
        timer = setInterval(tick, 60);
        tick();
      },
      close() {
        if (!on) return;
        closeWord(false);
        endLoop();
        back = false;
        closePanel();
        on = false;
        host.classList.remove('on');
        sun.removeEventListener('change', look);
        clearInterval(timer);
      },
      destroy() {
        api.close();
        host.remove();
      },
      toast,
      say: (s, ms = 5000) => notes.push([s, ms]), // 急がない知らせ
      again,
      peek,
      step,
      toggle,
      setRest,
      get on() {
        return on;
      },
      get now() {
        return { cur, A, B, link, us, loop, sel, rest };
      },
      tick,
    };
    look();
    return api;
  };
  root.FutaUI.names = { short, long, base, hms };
})(typeof globalThis !== 'undefined' ? globalThis : this);
