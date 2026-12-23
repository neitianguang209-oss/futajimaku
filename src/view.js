// 起動部: どのサービスでも同じ流れで「見る画面」を開け閉めする。
//   本編の再生が始まる → 画面を開いて横向きに → 字幕の一覧から2つ選んで出す → 広告や確認の窓のあいだは引っ込む → 終わったら閉じる
// 毎回押すものは無い。サービスごとの違いは src/sites/*.js にだけ書く。
(function (root) {
  'use strict';
  if (window.top !== window || root.FutaView) return;
  const H = location.hostname;
  const KEY = /(^|\.)youtube\.com$/.test(H) ? 'youtube' : /(^|\.)netflix\.com$/.test(H) ? 'netflix' : /(^|\.)(primevideo\.com|amazon\.(com|co\.[a-z]+|[a-z]{2}))$/.test(H) ? 'prime' : '';
  if (!KEY) return;
  const C = root.FutaCore;
  const K = root.FutaKit;
  const base = root.FutaUI.names.base;
  const now = () => performance.now();

  // アプリとの受け口(この世界からだけ見える。サイトの側からは触れない)
  const port = root.FUTA_NATIVE || (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.futa);
  const native = (name, body) => (port ? Promise.resolve(port.postMessage({ name, body: body === undefined ? null : body })) : Promise.reject(new Error('アプリの外です')));
  const tell = (name, body) => void native(name, body).catch(() => {});

  const L = root.FutaLink(native);
  const S = root.FutaSites[KEY](L);
  L.hello();

  /* ---------- うまくいかないときの記録(アプリが、直すときに見られる所へ残す) ---------- */

  let bad = null; // サイトのエラー { code, text, tip }
  const told = new Set(); // 同じことは1回だけ。1つのページで8つまで
  const plainData = (o) => JSON.parse(JSON.stringify(o)); // 数でない物などを、送れる形に直す
  function note(kind, more) {
    const key = kind + '|' + ((more && more.code) || '') + '|' + (cur && kind !== '見られた' ? cur.id : '');
    if (told.size >= 8 || told.has(key)) return;
    told.add(key);
    diag()
      .catch(() => ({}))
      .then((d) => tell('log', plainData({ kind, service: KEY, ...more, ...d })));
  }

  /* ---------- 画面いっぱいにする見た目 ---------- */

  const FULL = `
html.futa-on, html.futa-on body { overflow: hidden !important; overscroll-behavior: none !important; }
html.futa-full body { visibility: hidden !important; }
html.futa-full .futa-stage { visibility: visible !important; position: fixed !important; inset: 0 !important; width: 100% !important; height: 100% !important; min-width: 0 !important; min-height: 0 !important; max-width: none !important; max-height: none !important; margin: 0 !important; padding: 0 !important; transform: none !important; border-radius: 0 !important; background: #000 !important; z-index: 2147483000 !important; }
html.futa-full .futa-stage .html5-video-container, html.futa-full .futa-stage video { width: 100% !important; height: 100% !important; max-width: none !important; max-height: none !important; left: 0 !important; top: 0 !important; margin: 0 !important; transform: none !important; object-fit: contain !important; border-radius: 0 !important; }
html.futa-full .futa-up { transform: none !important; translate: none !important; scale: none !important; rotate: none !important; filter: none !important; backdrop-filter: none !important; perspective: none !important; contain: none !important; container-type: normal !important; content-visibility: visible !important; will-change: auto !important; clip-path: none !important; mask: none !important; overflow: visible !important; opacity: 1 !important; }
`;
  const hideCss = S.css.replace(/(^|[,}])([^{},@]+)/g, (m, a, b) => a + 'html.futa-hide ' + b.trim());
  function addCss() {
    if (document.getElementById('futa-css')) return;
    const s = document.createElement('style');
    s.id = 'futa-css';
    s.textContent = FULL + hideCss;
    (document.head || document.documentElement).append(s);
  }
  const cls = (n, v) => document.documentElement && document.documentElement.classList.toggle(n, v);

  let staged = null;
  function stage(v) {
    const e = v ? S.stage() : null;
    if (staged && staged !== e) {
      staged.classList.remove('futa-stage');
      K.qa('.futa-up').forEach((x) => x.classList.remove('futa-up'));
      staged = null;
    }
    if (e) {
      if (!e.classList.contains('futa-stage')) e.classList.add('futa-stage');
      for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (!p.classList.contains('futa-up')) p.classList.add('futa-up');
      staged = e;
    }
    cls('futa-full', !!e);
  }

  /* ---------- 浮いた小さなボタン(自動で開かなかったとき・いったん閉じたとき) ---------- */

  let chipEl = null;
  function chip(show) {
    if (!show) {
      if (chipEl) chipEl.style.display = 'none';
      return;
    }
    if (!chipEl) {
      fitted = '';
      chipEl = document.createElement('futa-chip');
      const sh = chipEl.attachShadow({ mode: 'open' });
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = '字幕の画面へ';
      b.style.cssText = 'all:unset;box-sizing:border-box;cursor:pointer;height:46px;padding:0 20px;border-radius:23px;background:rgba(255,255,255,.96);color:#141414;font:700 15px/46px -apple-system,"Hiragino Sans","Noto Sans JP",Meiryo,sans-serif;box-shadow:0 3px 16px rgba(0,0,0,.45);-webkit-tap-highlight-color:transparent;touch-action:manipulation';
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        if (cur) {
          cur.off = false;
          cur.want = true;
          beat();
        }
      });
      sh.append(b);
      chipEl.style.cssText = 'all:initial;position:fixed;right:max(14px,env(safe-area-inset-right));bottom:calc(76px + env(safe-area-inset-bottom));z-index:2147483646;';
    }
    chipEl.style.display = 'block';
    if (!chipEl.isConnected && document.body) document.body.append(chipEl);
    fit();
  }

  /* ---------- 画面の大きさ ---------- */

  let geo = null; // アプリから届く、画面の大きさと切り欠き { w, h, l, r, t, b }(ポイント)
  let fitted = '';
  // 1ポイントが、ページの中で何 px にあたるか。窓の幅(innerWidth)は、向きが変わる途中で見当ちがいの値になるので、
  // 字幕の画面そのものの幅で量る。見張り(beat)からも呼ぶので、途中の値を拾っても、すぐ直る
  function fit() {
    const box = cur && cur.ui && cur.ui.on ? cur.ui.host.getBoundingClientRect().width : document.documentElement.clientWidth;
    const z = geo && geo.w && box ? box / geo.w : 1;
    const zz = z < 1.02 || !isFinite(z) ? 1 : Math.round(z * 1000) / 1000;
    const key = (cur && cur.ui ? cur.id : '') + '|' + zz + '|' + JSON.stringify(geo);
    if (key === fitted) return;
    fitted = key;
    if (cur && cur.ui) cur.ui.fit({ ...(geo || {}), z: zz });
    if (chipEl) chipEl.style.zoom = zz;
  }
  window.addEventListener('resize', () => setTimeout(fit, 60));

  // 端末の全画面プレーヤーに持っていかれたら、すぐこの画面に戻す(あちらでは字幕を重ねられない)
  const tamed = new WeakSet();
  function home(v) {
    if (!v || !v.webkitDisplayingFullscreen) return;
    try {
      v.webkitExitFullscreen();
    } catch (e) {}
    setTimeout(() => cur && cur.ui && v.paused && S.play(), 500);
  }
  function tame(v) {
    if (tamed.has(v)) return;
    tamed.add(v);
    v.addEventListener('webkitbeginfullscreen', () => cur && cur.ui && setTimeout(home, 60, v));
  }

  /* ---------- 覚えておくこと ---------- */

  let prefs = null;
  let picks = { t: {}, o: {} }; // t=作品ごと、o=もとの言葉ごとに、本人が選んだ字幕
  let has = new Set();
  const workKey = (c) => KEY + ':' + ((KEY !== 'youtube' && S.title().title) || c.id);
  const mine = (c) => ({ ...(picks.o[base(S.orig())] || {}), ...(picks.t[workKey(c)] || {}) });
  function remember(c, more) {
    const k = workKey(c);
    const t = { ...(picks.t[k] || {}), ...more, at: Date.now() };
    picks.t[k] = t;
    const ks = Object.keys(picks.t);
    if (ks.length > 200) ks.sort((a, b) => picks.t[a].at - picks.t[b].at).slice(0, ks.length - 200).forEach((x) => delete picks.t[x]);
    const o = base(S.orig());
    if (o && (more.a !== undefined || more.b !== undefined)) picks.o[o] = { ...(picks.o[o] || {}), ...(more.a !== undefined ? { a: { lang: more.a.lang } } : {}), ...(more.b !== undefined ? { b: more.b ? { lang: more.b.lang } : 0 } : {}) };
    tell('keep', { name: 'picks', value: picks });
  }

  /* ---------- いまの作品 ---------- */

  let cur = null;
  let door = 1; // 見る画面に入ったときの、履歴の長さ
  let vid = null;
  let k = { off: 0, dur: 0 };
  let why = ''; // 引っ込む理由
  let rate = 1;
  let rateAt = 0;
  let rateTry = 0;

  const fresh = (id) => ({ id, born: now(), ui: null, a: null, b: null, off: false, want: false, turn: { a: 0, b: 0 }, shift: 0, lost: 0, shown: null, saveAt: 0, voiced: false, loaded: false });

  const raw = (c) => (vid ? vid.currentTime + k.off + c.shift : 0);
  const adapter = (c) => ({
    // 移動を頼んだら、着くまでは行き先に居ることにする(Netflix の移動は少しかかる)
    time() {
      const t = raw(c);
      const a = c.aim;
      if (!a) return t;
      const old = a.old.some((x) => t > x.t - 0.3 && t < x.t + ((now() - x.at) / 1000) * 2 + 0.3); // まだ、頼む前の続きを流している
      if (!old || Math.abs(t - a.t) < a.near || now() - a.at > 5000) c.aim = null;
      return c.aim ? a.t : t;
    },
    duration: () => k.dur || 0,
    playing: () => !!vid && !vid.paused && !vid.ended,
    play: () => S.play(),
    pause: () => S.pause(),
    seek(t) {
      const p = c.aim; // まだ着いていない、前の頼み(続けて押したときは、その行き先から数える)
      const from = p ? p.t : raw(c);
      const d = Math.abs(from - t);
      if (d >= 0.6) c.aim = { t, at: now(), near: Math.min(0.7, d / 2), old: [...(p ? p.old : []), { t: from, at: now() }] };
      else if (p) p.t = t;
      else c.aim = null;
      S.seek(Math.max(0, t - c.shift));
    },
    rate(r) {
      rate = r;
      rateAt = now();
      rateTry = 0;
      S.rate(r);
    },
    ad: () => why,
    title: () => ({ service: KEY, video: c.id, url: pageUrl(c), ...S.title() }),
    extra: () => S.extra(),
    shift(d) {
      if (d === undefined) return c.shift;
      c.shift = d ? Math.max(-20, Math.min(20, Math.round((c.shift + d) * 10) / 10)) : 0;
      remember(c, { shift: c.shift });
      return c.shift;
    },
  });
  const pageUrl = (c) => location.origin + location.pathname + (KEY === 'youtube' ? '?v=' + c.id : '');

  const envOf = (c) => ({
    prefs: () => prefs,
    savePrefs(p) {
      prefs = p;
      tell('keep', { name: 'prefs', value: p });
    },
    dict: (word, lang) => (has.has('dict') ? native('dict', { word, lang, forms: C.lemmas(word) }) : null),
    explain: (x) => native('cloud', { action: 'explain', ...x }).catch((e) => Promise.reject(plain(e))),
    save: (x) => native('cloud', { action: 'save', ...x }).catch((e) => Promise.reject(plain(e))),
    unsave: (id) => native('cloud', { action: 'unsave', id }).catch((e) => Promise.reject(plain(e))),
    native: (n, b) => tell(n, b),
    has: (n) => has.has(n),
    leave: () => leave(c),
    pick(w, t) {
      remember(c, { [w]: t ? { id: t.id, lang: t.lang } : 0 });
      if (w === 'b' && !t) own(c);
      if (t && t.id === 'yaku') {
        c.turn.b++;
        c.noJa = true;
        c.yaku = null;
        needJa(c);
      } else if (!t) {
        c.turn[w]++;
        c[w] = null;
        show(c);
      } else fetchOne(c, w, [t]);
    },
    audio(a) {
      remember(c, { voice: 1 });
      Promise.resolve(a.set()).then(() => setTimeout(() => c === cur && c.ui && c.ui.setInfo({ audio: S.audio() }), 900));
    },
    rest: () => hide(c),
    again: () => show(c, true),
  });
  // アプリや裏側から返った失敗の文を、そのまま読める形に
  function plain(e) {
    const m = String((e && e.message) || e || '').replace(/^Error:\s*/, '');
    return new Error(/[ぁ-ん一-龠]/.test(m) ? m : 'いまはつながりません');
  }

  /* ---------- 字幕を出す ---------- */

  // サイトの字幕を隠すのは、こちらの字幕が出ているあいだだけ
  function hide(c) {
    cls('futa-hide', !!(c.ui && c.ui.on && (c.a || c.b) && k.ok !== false && !c.ui.now.rest));
  }
  function show(c, force) {
    if (!c.ui) return;
    const ok = k.ok !== false;
    const key = [ok, c.a && c.a.id, c.b && c.b.id, c.a && c.a.cues.length, c.b && c.b.id !== 'yaku' && c.b.cues.length].join('|');
    if (!force && key === c.shown) return hide(c);
    c.shown = key;
    const list = (S.tracks() || []).map((t) => t);
    c.ui.setSubs(ok ? c.a : null, ok ? c.b : null, { list, audio: S.audio() });
    hide(c);
  }

  // 日本語の段が決まった(取れた・本人が選んだ)ので、自動の訳では上書きしない
  function own(c) {
    c.noJa = false;
    c.yaku = null;
  }

  // 候補を順にためし、取れたものを段に入れる
  async function fetchOne(c, w, cands) {
    const my = ++c.turn[w];
    let err = null;
    for (const rest of [0, 5000, 10000, 20000, 40000, 60000]) {
      // 電波のせいで取れなかったときは、間をおいて取り直す
      if (rest) {
        if (!err || !err.net) break;
        await K.sleep(rest);
        if (c !== cur || my !== c.turn[w]) return false;
      }
      for (const t of cands.slice(0, 3)) {
        try {
          const r = await t.get();
          if (c !== cur || my !== c.turn[w]) return false;
          c[w] = { id: t.id, lang: t.lang, label: t.label, cues: r.cues, auto: t.auto, rough: t.rough };
          if (w === 'b') own(c);
          show(c);
          if (w === 'a') needJa(c);
          return true;
        } catch (e) {
          err = e;
          L.why = t.label + ': ' + ((e && e.message) || e);
          if (c !== cur || my !== c.turn[w]) return false;
        }
      }
      if (err && !rest) {
        note('字幕を取れない', { code: w, text: L.why });
        if (c.ui) c.ui.toast((w === 'a' ? '上の段' : '日本語') + 'の字幕を取れませんでした', 2600);
        // 取り直しているあいだは、自動の訳でしのぐ
        if (w === 'b' && base(cands[0].lang) === 'ja' && (!c.b || c.b.id === 'yaku')) {
          c.noJa = true;
          needJa(c);
        }
      }
    }
    return false;
  }

  async function load(c) {
    const list = await K.until(() => (c !== cur || !c.ui ? 'x' : S.tracks()), 40000, 300);
    if (list === 'x') return;
    if (!list) {
      note('字幕の一覧が来ない');
      if (c.ui) c.ui.toast('字幕の一覧が届きませんでした。サイトの字幕のままにします', 3500);
      return;
    }
    if (c.loaded) return;
    c.loaded = true;
    await voice(c);
    if (c !== cur || !c.ui) return;
    const m = mine(c);
    c.shift = m.shift || 0;
    const p = C.choose(S.tracks() || list, S.orig(), m);
    c.noJa = !p.b.length && m.b !== 0;
    c.ui.setInfo({ list: S.tracks() || list, audio: S.audio() });
    const a = p.a.length ? fetchOne(c, 'a', p.a) : null;
    const b = p.b.length ? fetchOne(c, 'b', p.b) : null;
    const [ra, rb] = await Promise.all([a, b]);
    if (c !== cur || !c.ui) return;
    if (!ra && !rb && !p.a.length && !p.b.length) c.ui.toast('この作品には、英語と日本語の字幕がありません', 3200);
    if (ra) setTimeout(() => c === cur && c.ui && vid && !vid.paused && note('見られた'), 6000);
  }

  // 吹替になっていたら、もとの声に1回だけ戻す(本人が声を選んだ作品では何もしない)
  async function voice(c) {
    if (c.voiced) return;
    c.voiced = true;
    if (mine(c).voice) return;
    const xs = S.audio();
    const on = xs.find((a) => a.on);
    if (!on || base(on.lang) !== 'ja') return;
    const o = base(S.orig());
    const to = xs.find((a) => a.orig) || xs.find((a) => base(a.lang) === o && o !== 'ja');
    if (!to || to === on || base(to.lang) === 'ja') return;
    if (await Promise.resolve(to.set()).catch(() => false)) {
      if (c.ui) c.ui.toast('もとの声(' + root.FutaUI.names.long(to.lang) + ')に切り替えました', 2200);
      await K.sleep(700);
    }
  }

  /* ---------- 日本語の字幕が無いとき ---------- */

  // まず粗い訳(YouTube の自動翻訳)を出し、流れをふまえた AI の訳ができた所から入れ替えていく
  function needJa(c) {
    if (!c.noJa || !c.a || base(c.a.lang) === 'ja' || (c.yaku && c.yaku.of === c.a)) return;
    const src = c.a;
    // [Music] などの音の説明は、訳にも文の区切りにも入れない
    const cues = src.cues.map((x) => ({ ...x, t: x.sfx ? '' : C.noSfx(x.t, src.lang) })).filter((x) => x.t);
    const Y = { of: src, cues, units: C.units(cues, src.lang), ja: [], rough: [], busy: false, fail: 0, wait: 0, done: false };
    c.yaku = Y;
    Y.ja = Y.units.map(() => '');
    if (src.rough) src.rough().then((r) => {
      Y.rough = r.cues;
      paintJa(c);
    }, (e) => (L.why = '自動翻訳: ' + e.message));
    moreJa(c);
  }
  function paintJa(c) {
    const Y = c.yaku;
    if (c !== cur || !c.ui || !Y || Y.of !== c.a) return;
    const good = Y.units.map((u, i) => (Y.ja[i] ? { s: u.s, e: u.e, t: Y.ja[i] } : null)).filter(Boolean);
    let j = 0;
    const rest = Y.rough.filter((r) => {
      while (j < good.length && good[j].e <= r.s) j++;
      const g = good[j];
      return !(g && Math.min(g.e, r.e) - Math.max(g.s, r.s) > 0.15 * (r.e - r.s));
    });
    c.b = { id: 'yaku', lang: 'ja', label: '日本語(自動の訳)', cues: [...good, ...rest].sort((a, b) => a.s - b.s), sfx: false };
    if (k.ok === false) return;
    if (c.shown && c.shown.includes('|yaku|')) c.ui.patch(c.b);
    else show(c);
  }
  // 見ている所の少し先まで、まとめて訳を頼む
  async function moreJa(c) {
    const Y = c.yaku;
    if (!Y || Y.busy || Y.of !== c.a || now() < Y.wait) return;
    const t = vid ? vid.currentTime + k.off : 0;
    const from = Math.max(0, Y.units.findIndex((u) => u.e > t - 1));
    let i = from;
    while (i < Y.units.length && Y.ja[i]) i++;
    if (i >= Y.units.length || Y.units[i].s > t + 150) return;
    const n = i === from ? 14 : 40; // はじめと、飛んだ直後は、少なく頼んで早く出す
    const idx = [];
    for (let j = i; j < Y.units.length && idx.length < n; j++) if (!Y.ja[j]) idx.push(j);
    const say = (u) => Y.cues.slice(u.i, u.j + 1).map((x) => x.t).join(' ').replace(/\n/g, ' ');
    Y.busy = true;
    try {
      const r = await native('cloud', { action: 'yaku', lang: base(Y.of.lang), title: S.title().title, lines: idx.map((j) => say(Y.units[j])), before: Y.units.slice(Math.max(0, i - 5), i).map(say) });
      for (const x of (r && r.items) || []) if (idx[x.i] !== undefined && x.ja) Y.ja[idx[x.i]] = x.ja;
      if (r && r.items && r.items.length) Y.fail = 0;
      else throw new Error((r && r.error) || '訳が空でした');
      // 返ってこなかった行を、何度も頼みつづけない
      for (const j of idx) if (!Y.ja[j]) Y.ja[j] = '\u200b';
      paintJa(c);
    } catch (e) {
      Y.fail++;
      Y.wait = now() + Math.min(120000, 8000 * Y.fail);
      L.why = '訳: ' + ((e && e.message) || e);
      if (Y.fail === 1 && !Y.rough.length && !Y.of.rough && c.ui) c.ui.toast(((S.tracks() || []).some((t) => base(t.lang) === 'ja') ? '日本語の字幕を取れませんでした。' : '日本語の字幕が無い作品です。') + plain(e).message, 3200);
    } finally {
      Y.busy = false;
    }
  }

  /* ---------- 開け閉め ---------- */

  // 字幕の画面を開いた・閉じたの知らせ。アプリは、開いているあいだ横向きにして帯をしまう。
  // 次の動画へ移るだけのときは、すぐ次が始まるので少し待つ(続けて見るたびに、画面が縮んだり回ったりしないように)
  let later = 0;
  const settle = () => {
    if (!later) return;
    clearTimeout(later);
    later = 0;
    tell('screen', { on: false, next: true });
  };
  function screen(on, next) {
    clearTimeout(later);
    later = 0;
    if (on || !next) tell('screen', { on, next: false });
    else later = setTimeout(settle, 8000);
  }

  function open(c) {
    chip(false);
    addCss();
    cls('futa-on', true);
    stage(true);
    screen(true);
    rate = (prefs && prefs.rate) || 1;
    rateTry = 0;
    k = S.clock();
    c.ui = root.FutaUI(adapter(c), envOf(c));
    c.ui.open();
    fitted = '';
    fit();
    home(vid);
    if (S.sound && !c.heard) c.heard = !!S.sound() || true;
    c.shown = null;
    if (c.a || c.b) show(c, true);
    else load(c);
  }
  function close(c, next) {
    if (!c || !c.ui) return;
    save(c, true);
    const ui = c.ui;
    c.ui = null;
    ui.destroy();
    stage(false);
    cls('futa-on', false);
    cls('futa-hide', false);
    if (vid && rate !== 1) S.rate(1);
    screen(false, next);
  }
  function leave(c) {
    const how = S.leave();
    if (how === 'stay') {
      c.off = true;
      c.want = false;
      close(c);
      chip(true);
      return;
    }
    c.off = true;
    close(c);
    if (how !== 'back') return;
    S.pause();
    // 何話つづけて見ていても、入る前のページまで戻る
    const n = Math.max(1, history.length - door + 1);
    if (history.length > n) history.go(-n);
    else location.assign(S.home);
    setTimeout(() => c === cur && S.id() && location.assign(S.home), 1500);
  }

  // どこまで見たかを、アプリに覚えてもらう
  function save(c, force) {
    if (!vid || !k.dur || k.dur === Infinity || k.ok === false) return;
    let t = vid.currentTime + k.off;
    const end = why === 'end' && t > k.dur * 0.8; // 見終わりの画面が出たら、最後まで見たことにする(「続きから」に残さない)
    if (why && !end) return;
    if (end) t = k.dur;
    if (t < 20 || (!force && now() - c.saveAt < 15000)) return;
    c.saveAt = now();
    tell('watch', { service: KEY, video: c.id, ...S.title(), url: pageUrl(c), t: Math.round(t), dur: Math.round(k.dur) });
  }

  let beats = 0;
  function beat() {
    try {
      S.step();
      beats++;
      bad = S.error() || null;
      if (bad) note('サイトのエラー', { code: bad.code, text: bad.text });
      const id = S.id();
      if ((cur ? cur.id : '') !== id) {
        if (!cur) door = history.length;
        close(cur, !!id);
        if (!id) settle();
        chip(false);
        S.reset(id);
        cur = id ? fresh(id) : null;
        k = { off: 0, dur: 0 };
        why = '';
        S.step();
      }
      if (!cur) return;
      vid = S.video();
      if (vid) tame(vid);
      const ad = S.ad();
      if (!cur.ui) return maybe(cur, ad);
      const c = cur;
      if (!vid) {
        if (++c.lost > 10) close(c);
        return;
      }
      c.lost = 0;
      const was = why;
      why = ad ? 'ad' : bad ? 'err' : S.modal() ? 'ask' : S.over && S.over() ? 'end' : '';
      if (why !== was) {
        c.ui.tick(); // 「ゆっくり」の途中なら、先に片づける(そこで速さが戻る)
        if (why === 'ad' && rate !== 1) S.rate(1); // 広告は、ふつうの速さで流す
        if (why === 'end') save(c, true);
        hide(c);
      }
      addCss(); // サイトが頭の部分を書き直しても、付け直す
      if (S.stage()) stage(true);
      const inFull = document.fullscreenElement || document.webkitFullscreenElement;
      const place = inFull || document.body;
      if (place && c.ui.host.parentNode !== place) place.append(c.ui.host);
      fit();
      if (why) return;
      k = S.clock();
      if (k.ok === false) {
        // 時刻のずれが分かるまでは、サイトの字幕を見せておく。画面に字幕が出ないままなら、ずれ無しとみなす
        c.blind = c.blind || now();
        if (k.idle && (c.a || c.b) && now() - c.blind > 25000 && S.assume) {
          note('ずれが分からない');
          S.assume();
        }
      } else c.blind = 0;
      show(c);
      // サイトに速さを戻されたら、付け直す
      if (Math.abs(vid.playbackRate - rate) > 0.01 && now() - rateAt > 700 && rateTry < 12) {
        rateAt = now();
        rateTry++;
        S.rate(rate);
      }
      if (beats % 8 === 0) c.ui.setTitle();
      if (c.yaku) moreJa(c);
      if (!vid.paused) save(c, false);
    } catch (e) {
      L.why = '見張り: ' + ((e && e.stack) || e);
      note('台本の失敗', { text: L.why.slice(0, 500) });
    }
  }
  // 自動で開くか、ふつうに見てもらうか
  function maybe(c, ad) {
    const live = vid && !ad && vid.readyState >= 2 && (!vid.paused || vid.currentTime > 0.05);
    if (c.want) {
      if (vid && !ad) {
        c.want = false;
        open(c);
      }
      return;
    }
    if (c.off) return chip(!!vid && c.off !== 'none');
    if (!live) {
      if (!ad && now() - c.born > 40000) note(vid ? '再生が始まらない' : '動画が見つからない');
      return;
    }
    const au = S.auto();
    if (au === null) {
      if (now() - c.born > 9000) {
        note('作品の説明が来ない');
        chip(true);
      }
      return;
    }
    if (au) open(c);
    else {
      settle();
      c.off = true;
      if (S.tracks() && S.tracks().length) chip(true);
      else c.off = 'none';
    }
  }

  /* ---------- 診断(アプリの「しらべる」から呼ばれる) ---------- */

  async function diag() {
    const c = cur;
    const v = vid;
    const t = (x) => (x ? x.label + ' ' + x.cues.length + '行' : 'なし');
    return {
      サービス: S.name,
      ページ: location.hostname + location.pathname.replace(/[^/]+/g, (x) => (/^(watch|browse|title|gp|video|detail|dp|storefront|region|-|[a-z]{2})$/.test(x) ? x : '…')),
      見る画面: !!(c && c.ui),
      動画: v ? { 元: (v.currentSrc || (v.srcObject ? 'srcObject' : '')).slice(0, 12), 長さ: Math.round(v.duration || 0), 大きさ: v.videoWidth + '×' + v.videoHeight, 状態: v.readyState + (v.paused ? ' 停止' : ' 再生') + (v.error ? ' エラー' + v.error.code : '') } : 'なし',
      上の段: t(c && c.a),
      下の段: t(c && c.b),
      つなぎ役: S.diag(),
      部品: await L.later('probe', 5000).catch((e) => String(e.message)),
      最後の失敗: L.why || 'なし',
    };
  }

  // 「しらべる」で見せる文。はじめに分かりやすく、下に細かい中身
  async function report() {
    const d = plainData(await diag());
    const c = cur;
    const parts = [c && c.a, c && c.b].filter(Boolean).map((x) => x.label);
    let head;
    if (bad) head = 'サイト側のエラーで止まっています' + (bad.code ? '(' + bad.code + ')' : '') + '。' + (bad.tip || '');
    else if (!c) head = '作品を見る画面ではないようです。作品を再生してから押すと、くわしく分かります。';
    else if (!c.ui) head = c.off === 'none' ? 'この動画には字幕がありません。' : c.off ? '字幕の画面は閉じています。「字幕の画面へ」を押すと開きます。' : '再生が始まるのを待っています。';
    else if (parts.length > 1) head = '字幕は2つともそろっています(' + parts.join('・') + ')。';
    else head = (parts.length ? parts[0] + 'の字幕だけ出ています。' : '字幕をまだ受け取れていません。') + (L.why ? '(' + L.why.slice(0, 120) + ')' : '');
    const lines = [];
    const walk = (o, pad) => {
      for (const [n, v] of Object.entries(o)) {
        if (v && typeof v === 'object') {
          lines.push(pad + n);
          walk(v, pad + '　');
        } else lines.push(pad + n + ': ' + (v === true ? 'はい' : v === false ? 'いいえ' : v === null || v === '' ? '-' : v));
      }
    };
    walk(d, '');
    return { text: head + '\n\n' + lines.join('\n'), data: { service: KEY, 見立て: head, ...d } };
  }

  root.FutaView = {
    frame(g) {
      geo = g;
      fit();
    },
    diag,
    report,
    beat,
    site: S,
    link: L,
    close: () => close(cur),
    leave: () => cur && leave(cur),
    get cur() {
      return cur;
    },
  };

  Promise.resolve(native('start', { service: KEY }))
    .catch(() => null)
    .then((s) => {
      s = s || {};
      prefs = s.prefs || null;
      if (s.picks && s.picks.t) picks = { t: s.picks.t || {}, o: s.picks.o || {} };
      has = new Set(s.has || []);
      if (s.frame) geo = s.frame;
      const go = () => {
        if (!document.documentElement) return setTimeout(go, 20);
        beat();
        setInterval(beat, 250);
      };
      go();
      // 画面を離れるときも、どこまで見たかを残す
      window.addEventListener('pagehide', () => cur && cur.ui && save(cur, true));
    });
})(typeof globalThis !== 'undefined' ? globalThis : this);
