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
    s.textContent = FULL + hideCss + (moved.css || '');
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

  /* ---------- 一覧を出しているあいだ、動画をとなりへ寄せる ---------- */

  // サービスごとに置き方がちがうので、動画のいまの場所を量り、絵がちょうど収まるように縮めて動かす(サイトの部品の大きさは変えない)
  let room = null; // 字幕の画面から届く、動画を置いてよい場所 { x, y, w, h, foot=下に空けておきたい高さ }
  const moved = { v: null, key: '', css: '' };
  function place() {
    const v = room && vid && cur && cur.ui && !why ? vid : null;
    if (moved.v && moved.v !== v) moved.v.classList.remove('futa-pic');
    if (!v) {
      if (moved.v) [moved.v, moved.key, moved.css] = [null, '', ''];
      return;
    }
    const key = [room.x, room.y, room.w, room.h, innerWidth, innerHeight, v.offsetWidth, v.offsetHeight, v.videoWidth, v.videoHeight].join();
    if (moved.v === v && key === moved.key && v.classList.contains('futa-pic')) return;
    v.classList.remove('futa-pic'); // もとの場所を量る
    const r = v.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const f = r.width / (v.offsetWidth || r.width); // 親ごと縮めて出すページのとき
    const ar = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : r.width / r.height;
    const pw = Math.min(r.width, r.height * ar); // 箱の中の、絵の大きさ
    const ph = pw / ar;
    const s = Math.min(room.w / pw, room.h / ph);
    const gap = room.h - ph * s;
    const x = room.x + (room.w - pw * s) / 2 - (r.width - pw) * 0.5 * s;
    const y = room.y + Math.max(0, Math.min(gap / 2, gap - room.foot)) - (r.height - ph) * 0.5 * s;
    const n = (a) => Math.round(a * 1000) / 1000;
    moved.v = v;
    moved.key = key;
    let tx = (x - r.left) / f;
    let ty = (y - r.top) / f;
    let k = s;
    const put1 = () => {
      moved.css = 'html.futa-on video.futa-pic.futa-pic{transform-origin:0 0!important;transform:translate(' + n(tx) + 'px,' + n(ty) + 'px) scale(' + n(k) + ')!important;translate:none!important;scale:none!important}';
      const e = document.getElementById('futa-css');
      if (e) e.textContent = FULL + hideCss + moved.css;
      v.classList.add('futa-pic');
    };
    put1();
    // サイトが自分で掛けていた変形(まん中寄せなど)は上の指定で消えるので、そのぶんずれる。実際の場所と大きさを量って合わせる
    const now1 = v.getBoundingClientRect();
    if (now1.width && (Math.abs(now1.left - x) > 1 || Math.abs(now1.top - y) > 1 || Math.abs(now1.width - r.width * s) > 1)) {
      k = (s * (r.width * s)) / now1.width;
      tx += (x - now1.left) / f;
      ty += (y - now1.top) / f;
      put1();
    }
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
  window.addEventListener('resize', () => setTimeout(() => (fit(), place()), 60));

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
  let look = ''; // アプリ全体の明るさ。受け取れない古いアプリでは空のまま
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
  let folds = 0; // アプリが中身を開き直したために、履歴で重なっている数
  let halt = 0; // 開き直したあと、止めたままにするために止める残りの回数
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
    play() {
      halt = 0; // 本人が流した
      S.play();
    },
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
  const pageUrl = (c) => (S.link ? S.link(c.id) : location.origin + location.pathname + (KEY === 'youtube' ? '?v=' + c.id : ''));

  const envOf = (c) => ({
    prefs: () => prefs,
    savePrefs(p) {
      prefs = p;
      tell('keep', { name: 'prefs', value: p });
    },
    dict: (word, lang) => (has.has('dict') ? native('dict', { word, lang, forms: C.lemmas(word) }) : null),
    explain: (x) =>
      native('cloud', { action: 'explain', ...x }).catch((e) => {
        note('意味を出せない', { text: String((e && e.message) || e).slice(0, 200) });
        return Promise.reject(plain(e));
      }),
    // 1文のくわしい説明(熟語・決まり文句・文のつくり)
    sentence: (x) =>
      native('cloud', { action: 'yaku', to: 'bun', wait: 20, ...x }).then(
        (r) => (r && !r.error && (r.parts || r.ja) ? r : Promise.reject(new Error((r && r.error) || 'いまは説明を出せません'))),
        (e) => {
          note('文の説明を出せない', { text: String((e && e.message) || e).slice(0, 200) });
          return Promise.reject(plain(e));
        },
      ),
    idiom: () => paintIdiom(c),
    room(r) {
      room = c === cur ? r : null;
      place();
    },
    full: root.FUTA_NATIVE && root.FUTA_NATIVE.pc ? () => Promise.resolve(document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}) : null,
    save: (x) => native('cloud', { action: 'save', ...x }).catch((e) => Promise.reject(plain(e))),
    unsave: (id) => native('cloud', { action: 'unsave', id }).catch((e) => Promise.reject(plain(e))),
    native: (n, b) => tell(n, b),
    has: (n) => has.has(n),
    leave: () => leave(c),
    pick(w, t) {
      remember(c, { [w]: t ? { id: t.id, lang: t.lang } : 0 });
      if (w === 'b' && !t) own(c);
      if (w === 'a') c.noEn = !!t && t.id === 'yaku';
      if (c.noEn && w === 'a') {
        c.turn.a++;
        needEn(c);
      } else if (t && t.id === 'yaku') {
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
    whoNow: () => whoNow(c),
    easyNow: () => easyNow(c),
    easy() {
      needEasy(c);
      if (c.noEn) needEn(c); // 日本語から作る英語は、はじめから選んだやさしさで作る
    },
    look: () => look,
    setLook(v) {
      look = v;
      tell('look', { style: v });
    },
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
    const key = [ok, c.a && c.a.id, c.b && c.b.id, c.a && c.a.cues.length, c.a && c.a.lv, c.b && c.b.id !== 'yaku' && c.b.cues.length].join('|');
    if (!force && key === c.shown) return hide(c);
    c.shown = key;
    const list = (S.tracks() || []).map((t) => t);
    c.ui.setSubs(ok ? c.a : null, ok ? c.b : null, { list, audio: S.audio() });
    paintWho(c);
    paintEasy(c);
    paintIdiom(c);
    hide(c);
  }
  // 名前を当てるときに読む字幕。日本語から作った英語なら、もとの日本語(枚数も順番も同じ)
  const told0 = (c) => (c.a && c.a.of) || c.a;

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
          if (w === 'b' && c.noEn) needEn(c);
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
    c.empty = !list.length; // 字幕が1つも無い。あとから届いたら、取り直す(beat)
    await voice(c);
    if (c !== cur || !c.ui) return void (c.loaded = false); // 声を替えているあいだに閉じた。次に開いたとき、はじめから取り直す
    const m = mine(c);
    c.shift = m.shift || 0;
    const p = C.choose(S.tracks() || list, S.orig(), m);
    c.noJa = !p.b.length && m.b !== 0;
    // 学ぶ言葉の字幕が無い。もとの声が日本語の作品なら、日本語の字幕から英語を作る。
    // もとが英語などのときは、声と合わない英語になるので、本人が選んだときだけ
    const only = !p.a.length && p.b.length > 0;
    c.noEn = only && ((m.a && m.a.id === 'yaku') || base(S.orig() || (S.audio().find((x) => x.on) || {}).lang) === 'ja');
    c.ui.setInfo({ list: S.tracks() || list, audio: S.audio() });
    const a = p.a.length ? fetchOne(c, 'a', p.a) : null;
    const b = p.b.length ? fetchOne(c, 'b', p.b) : null;
    const [ra, rb] = await Promise.all([a, b]);
    if (c !== cur || !c.ui) return;
    if (!ra && !rb && !p.a.length && !p.b.length) c.ui.toast('この作品には、英語と日本語の字幕がありません', 3200);
    else if (only && !c.noEn) c.ui.say('この作品には英語の字幕がありません。設定の「上の段」で「英語(自動の訳)」を選ぶと、AI が日本語の字幕から作ります', 6000);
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
      if (c.ui) c.ui.toast('もとの声(' + root.FutaUI.names.long(to.lang) + ')に切り替えました。戻すときは、設定の「声」で', 4000);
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
    const Y = { of: src, cues, units: C.units(cues, src.lang), ja: [], rough: [], busy: false, fail: 0, wait: 0, no: 0 };
    c.yaku = Y;
    Y.ja = Y.units.map(() => '');
    if (src.rough) src.rough().then((r) => {
      Y.rough = r.cues;
      paintJa(c);
    }, (e) => (L.why = '自動翻訳: ' + e.message));
    moreJa(c);
  }
  const NONE = '\u200b'; // AI が訳せなかった行の印(YouTube の自動の訳があれば、それを残す)
  function paintJa(c) {
    const Y = c.yaku;
    if (c !== cur || !c.ui || !Y || Y.of !== c.a) return;
    const good = Y.units.map((u, i) => (Y.ja[i] && Y.ja[i] !== NONE ? { s: u.s, e: u.e, t: Y.ja[i] } : null)).filter(Boolean);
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
  // 混雑や電波のせいではなく、答えそのものが読めないことが、同じ所(i)で3回続いたか。続いたら、そこは飛ばして先へ進む
  function stuck(Z, i, e) {
    const bad = /AI につながりません|空でした|返ってきません/.test(String((e && e.message) || e));
    Z.bad = { i, n: bad ? (Z.bad && Z.bad.i === i ? Z.bad.n : 0) + 1 : 0 };
    return Z.bad.n > 2;
  }
  const UNITS = 16; // 日本語訳を1回に頼む文の数。少ないほど早く出る。いつも同じ所で区切るので、2回めからは裏側の控えが使える
  // 見ている所の少し先まで、まとめて訳を頼む
  async function moreJa(c) {
    const Y = c.yaku;
    if (!Y || Y.busy || Y.of !== c.a || now() < Y.wait) return;
    const t = vid ? vid.currentTime + k.off : 0;
    let i = Y.units.findIndex((u, n) => u.e > t - 1 && !Y.ja[n]);
    if (i < 0 || Y.units[i].s > t + 150) return;
    i -= i % UNITS;
    const idx = [];
    for (let j = i; j < Math.min(i + UNITS, Y.units.length); j++) if (!Y.ja[j]) idx.push(j);
    const say = (u) => Y.cues.slice(u.i, u.j + 1).map((x) => x.t).join(' ').replace(/\n/g, ' ');
    Y.busy = true;
    try {
      const r = await native('cloud', { action: 'yaku', lang: base(Y.of.lang), title: S.title().title, lines: idx.map((j) => say(Y.units[j])), before: Y.units.slice(Math.max(0, i - 5), i).map(say) });
      const xs = (r && r.items) || [];
      for (const x of xs) if (idx[x.i] !== undefined && x.ja) Y.ja[idx[x.i]] = x.ja;
      if (!xs.length && !(r && r.no)) throw new Error((r && r.error) || '訳が空でした');
      Y.fail = 0;
      // 途中の抜けた行・AI が中身を理由に訳さなかった行(no)は、空けたまま先へ進む。何度も頼みつづけない。
      // おしりがまとめて無いのは、時間切れで途中までしか返らなかったとき。そこは、次にもう一度頼む
      const last = r.no || !xs.length ? idx.length : Math.max(...xs.map((x) => x.i));
      idx.forEach((j, n) => n < last && !Y.ja[j] && (Y.ja[j] = NONE));
      paintJa(c);
      // まとめて断られることが続く動画では、しばらく頼まない
      Y.no = xs.length ? 0 : Y.no + 1;
      if (Y.no > 2) Y.wait = now() + 1800000;
      if (Y.no === 3 && c.ui) c.ui.toast('この動画のセリフは、AI(Gemini)が訳せませんでした', 4000);
    } catch (e) {
      Y.fail++;
      Y.wait = now() + Math.min(120000, 8000 * Y.fail);
      if (stuck(Y, i, e)) {
        for (const j of idx) Y.ja[j] = NONE;
        Y.wait = 0;
      }
      L.why = '訳: ' + ((e && e.message) || e);
      if (Y.fail === 1 && !Y.rough.length && !Y.of.rough && c.ui) c.ui.toast(((S.tracks() || []).some((t) => base(t.lang) === 'ja') ? '日本語の字幕を取れませんでした。' : '日本語の字幕が無い作品です。') + plain(e).message, 3200);
    } finally {
      Y.busy = false;
    }
  }

  /* ---------- 英語の字幕が無いとき(日本のアニメなど) ---------- */

  // 日本語の字幕と同じ枚数・同じ時刻で、英語の段を作る。まだの所は「…」にしておき、見ている所から順に入れ替える
  const LINES = 40; // 1回に頼む行の数。いつも同じ所で区切るので、2回めからは裏側の控えが使える
  function needEn(c) {
    const src = c.b;
    if (!c.noEn || !src || src.id === 'yaku' || base(src.lang) !== 'ja') return;
    const lv = (prefs && prefs.easy) || 0;
    if (c.a && c.a.of === src && c.a.lv === lv) return;
    const ts = C.turns(src.cues, 'ja'); // 1枚に2人いるときは、分けて頼む
    c.a = { id: 'yaku', lang: 'en', label: '英語(自動の訳)', of: src, solo: 'ja', lv, sfx: false, cues: [], ts, got: [], en: ts.map(() => ''), busy: false, wait: 0, fail: 0 };
    fillEn(c.a);
    show(c);
    moreEn(c);
  }
  function fillEn(Q) {
    const by = new Map();
    Q.ts.forEach((x, n) => (by.has(x.o) ? by.get(x.o).push(n) : by.set(x.o, [n])));
    Q.cues = Q.of.cues.map((x, o) => {
      const ns = by.get(o) || [];
      const t = ns.map((n) => (ns.length > 1 ? '- ' : '') + (Q.en[n] === undefined ? '…' : Q.en[n])).join('\n');
      return { s: x.s, e: x.e, t: ns.length ? t : x.t, sfx: x.sfx, wait: ns.length > 0 && ns.every((n) => Q.en[n] === undefined) };
    });
  }
  async function moreEn(c) {
    const Q = c.a;
    if (!Q || !Q.of || Q.busy || now() < Q.wait) return;
    const t = place0(c);
    const n = Q.ts.findIndex((x) => x.e > t - 1);
    if (n < 0) return;
    let i = Math.floor(n / LINES);
    if (Q.got[i]) {
      i++;
      if (Q.got[i] || !Q.ts[i * LINES] || Q.ts[i * LINES].s > t + 150) return;
    }
    const xs = Q.ts.slice(i * LINES, (i + 1) * LINES);
    Q.busy = true;
    try {
      const r = await native('cloud', { action: 'yaku', to: 'en', wait: 90, level: Q.lv, lang: 'ja', title: S.title().title || '', before: Q.ts.slice(Math.max(0, i * LINES - 5), i * LINES).map((x) => one(x.t)), lines: xs.map((x) => one(x.t)) });
      const ys = (r && r.items) || [];
      for (const y of ys) if (xs[y.i] && y.t) Q.en[i * LINES + y.i] = String(y.t);
      if (!ys.length && !(r && r.no)) throw new Error((r && r.error) || '訳が空でした');
      xs.forEach((_, m) => Q.en[i * LINES + m] === undefined && (Q.en[i * LINES + m] = '')); // 訳が返らなかった行は、日本語だけ
      Q.got[i] = true;
      Q.fail = 0;
      if (c.a !== Q || c !== cur || !c.ui) return;
      fillEn(Q);
      if (k.ok !== false) c.ui.fill(Q);
    } catch (e) {
      Q.fail++;
      Q.wait = now() + Math.min(120000, 8000 * Q.fail);
      if (stuck(Q, i, e)) {
        xs.forEach((_, m) => (Q.en[i * LINES + m] = ''));
        Q.got[i] = true;
        Q.wait = 0;
        fillEn(Q);
        if (c.a === Q && c === cur && c.ui && k.ok !== false) c.ui.fill(Q);
      }
      L.why = '英訳: ' + ((e && e.message) || e);
      if (Q.fail === 1 && c.a === Q && c.ui) c.ui.toast('英語の字幕を、いまは作れません。' + plain(e).message, 5000);
    } finally {
      Q.busy = false;
    }
  }

  /* ---------- 熟語・決まり文句に線を引く ---------- */

  function needIdiom(c) {
    const a = c.a;
    if (c.idiom && c.idiom.of === a) return;
    c.idiom = a && !a.of && base(a.lang) === 'en' ? { of: a, us: C.sentences(a.cues, a.lang), at: {}, got: [], busy: false, wait: 0, fail: 0 } : null;
  }
  async function moreIdiom(c) {
    if (prefs && prefs.idiom === false) return;
    needIdiom(c);
    const Z = c.idiom;
    if (!Z || Z.busy || now() < Z.wait) return;
    const t = place0(c);
    const n = Z.us.findIndex((u) => u.e > t - 1);
    if (n < 0) return;
    let i = Math.floor(n / LINES);
    if (Z.got[i]) {
      i++;
      if (Z.got[i] || !Z.us[i * LINES] || Z.us[i * LINES].s > t + 150) return;
    }
    const xs = Z.us.slice(i * LINES, (i + 1) * LINES);
    Z.busy = true;
    try {
      const r = await native('cloud', { action: 'yaku', to: 'idiom', wait: 60, lang: 'en', title: S.title().title || '', before: Z.us.slice(Math.max(0, i * LINES - 4), i * LINES).map((u) => one(u.t)), lines: xs.map((u) => one(u.t)) });
      if (!r || !Array.isArray(r.items)) throw new Error((r && r.error) || '答えが空でした');
      for (const x of r.items) {
        const u = xs[x.i];
        if (!u || !x.t || !x.mean) continue;
        const it = { t: String(x.t), base: String(x.base || x.t), mean: String(x.mean) };
        for (let o = u.i; o <= u.j; o++) (Z.at[o + '|' + u.k] = Z.at[o + '|' + u.k] || []).push(it);
      }
      Z.got[i] = true;
      Z.fail = 0;
      if (r.items.length) paintIdiom(c);
    } catch (e) {
      Z.fail++;
      Z.wait = now() + Math.min(300000, 15000 * Z.fail); // おまけなので、だまって間をあける
      if (stuck(Z, i, e)) [Z.got[i], Z.wait, Z.fail] = [true, 0, 0];
      if (Z.fail === 4) note('熟語の線が出ない', { text: String((e && e.message) || e).slice(0, 200) });
    } finally {
      Z.busy = false;
    }
  }
  function paintIdiom(c) {
    const Z = c.idiom;
    if (c === cur && c.ui && Z && Z.of === c.a && Z.got.length && k.ok !== false) c.ui.setIdiom({ ...Z.at });
  }

  /* ---------- だれのセリフか ---------- */

  // 台本を裏側の AI に読んでもらい、話している人を当てる。1) 全体から人の一覧を作る 2) いま見ている所から順に、1行ずつ人を付ける。
  // 答えは裏側が控えるので、同じ作品は次からすぐ出る。うまくいかなくても、字幕そのものには何も起きない
  const one = (s) => s.replace(/\s*\n\s*/g, ' ');
  const place0 = (c) => (vid ? vid.currentTime + k.off + c.shift : 0);
  const sum = (s, n) => {
    let a = 0xdeadbeef ^ n;
    let b = 0x41c6ce57 ^ n;
    for (let i = 0; i < s.length; i++) {
      const x = s.charCodeAt(i);
      a = Math.imul(a ^ x, 2654435761);
      b = Math.imul(b ^ x, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  };
  function needWho(c) {
    const a = told0(c);
    if (!c.who || c.who.of !== a) {
      const ts = C.turns(a.cues, a.lang);
      c.who = { of: a, ts, born: now(), id: '', rows: [], cuts: [], seen: '', cast: null, sig: '', at: {}, got: [], none: [], busy: new Set(), wait: 0, back: 0, slip: 0, until: 0, fail: 0, lost: 0, no: false, off: ts.length < 40 ? 'few' : '', why: '' };
    }
    const G = c.who;
    if (G.off || G.id) return;
    // 日本語の字幕・作品名・公式の出演者は、当てる手がかりになる。そろうのを少しだけ待つ。
    // 日本語の字幕があるはずの作品では、取り直しているあいだも、しばらく待つ(無いまま作ると、呼び名が字幕と食いちがう)
    const old = now() - G.born;
    const ja = base(a.lang) === 'ja' || (c.b && c.b.id !== 'yaku');
    const due = mine(c).b !== 0 && (S.tracks() || []).some((t) => base(t.lang) === 'ja' && !t.auto);
    if ((!ja && old < (due ? 60000 : c.noJa ? 0 : 12000)) || (!S.title().title && old < 20000) || (S.people && !S.people() && old < 6000)) return;
    script(c, G);
  }
  // 渡す台本を作る。1行は「番号 [名札] セリフ | 日本語」
  function script(c, G) {
    const ts = G.ts;
    const ja = ts.map(() => '');
    if (c.b && c.b !== G.of && c.b.id !== 'yaku' && base(c.b.lang) === 'ja') {
      const bs = C.turns(c.b.cues, 'ja');
      const say = (n) => (bs[n].tag ? '（' + bs[n].tag + '）' : '') + bs[n].t;
      const sheets = (xs) => {
        const m = new Map();
        xs.forEach((x, n) => (m.has(x.o) ? m.get(x.o).n.push(n) : m.set(x.o, { s: x.s, e: x.e, n: [n] })));
        return [...m.values()];
      };
      const [ga, gb] = [sheets(ts), sheets(bs)];
      const used = new Set(); // 1つの訳が何枚かにまたがるときは、はじめの1枚にだけ添える
      C.pair(ga, gb).ab.forEach((js, i) => {
        const ns = js.filter((j) => !used.has(j)).flatMap((j) => (used.add(j), gb[j].n));
        const mine = ga[i].n;
        if (ns.length === mine.length) mine.forEach((n, x) => (ja[n] = say(ns[x])));
        else if (ns.length) ja[mine[0]] = ns.map(say).join(' ');
      });
    }
    const X = S.people && S.people(); // 公式の出演者の一覧があれば、それも添える
    G.seen = X ? X.list.join('\n') : '';
    G.ja = ja.some(Boolean) || base(G.of.lang) === 'ja' ? 1 : 0;
    let end = 0;
    let on = '';
    G.rows = ts.map((x, n) => {
      let head = '';
      if (n && x.s - end > 4) head += '--- ' + Math.round(x.s - end) + '秒あく ---\n';
      end = Math.max(end, x.e);
      const p = X ? X.at(x.s + 0.3) : '';
      if (p !== on && (on = p)) head += '--- 画面: ' + p + ' ---\n';
      return head + n + ' ' + (x.tag ? '[' + x.tag + '] ' : '') + one(x.t) + (ja[n] ? ' | ' + one(ja[n]) : '');
    });
    // はじめは短く区切って、早く出す
    G.cuts = [0];
    for (const n of [60, 140]) if (ts.length - G.cuts[G.cuts.length - 1] > n + 40) G.cuts.push(G.cuts[G.cuts.length - 1] + n);
    while (ts.length - G.cuts[G.cuts.length - 1] > 260) G.cuts.push(G.cuts[G.cuts.length - 1] + 250);
    G.cuts.push(ts.length);
    const all = ts.map((x) => x.tag + ':' + x.t).join('\n');
    G.id = KEY + '-' + sum(all, 1) + sum(all, 2);
  }
  // いま見ている所と、その少し先(答えに1分ほどかかる)を頼んでおく
  function moreWho(c) {
    if (KEY === 'youtube' || told0(c).auto || (prefs && prefs.who === false)) return;
    needWho(c);
    const G = c.who;
    if (!G.id || G.off || now() < G.wait) return;
    if (!G.cast) return void askWho(c, G, -1);
    const t = place0(c);
    const n = G.ts.findIndex((x) => x.e > t - 1);
    if (n < 0) return;
    const i = G.cuts.findIndex((x) => x > n) - 1;
    for (let j = i; j < G.cuts.length - 1 && (j === i || G.ts[G.cuts[j]].s < t + 300); j++) if (!G.got[j]) askWho(c, G, j, j === i);
    // 途中から見たときも、前の所に出た人が「登場人物」に載るように。前に作った控えがあるときだけもらう(AI は使わない)
    for (let j = i - 1; j >= 0 && !G.busy.size && now() >= G.back; j--) if (!G.got[j] && !G.none[j]) pastWho(c, G, j);
  }
  async function pastWho(c, G, i) {
    const sig = G.sig;
    G.busy.add(i);
    try {
      const r = await native('cloud', { action: 'yaku', to: 'who', step: 'lines', peek: 1, wait: 20, id: G.id, sig, from: G.cuts[i], upto: G.cuts[i + 1] });
      if (c !== cur || c.who !== G || told0(c) !== G.of || G.sig !== sig || !G.cast) return;
      if (r && Array.isArray(r.n) && r.n.length) {
        takeWho(G, i, r);
        paintWho(c);
        G.slip = 0;
      } else if (r && r.none) G.none[i] = true;
      else throw new Error((r && r.error) || '答えが空でした');
    } catch (e) {
      G.back = now() + 15000 * Math.min(20, ++G.slip); // 「控えが無い」のではなく、聞けなかっただけ。間をあけて聞き直す
    } finally {
      G.busy.delete(i);
    }
  }
  function takeWho(G, i, r) {
    const [from, upto] = [G.cuts[i], G.cuts[i + 1]];
    r.n.forEach((w, n) => {
      const x = G.ts[from + n];
      if (x && w && n < upto - from) G.at[x.o + '|' + x.k] = { c: w, q: !!r.sure && r.sure[n] === '0' };
    });
    G.got[i] = r.n.some(Boolean) ? 1 : 2; // 2=だれも当てられなかった
  }
  // 名前がまだ出ないわけを、見ている画面でも1回だけ知らせる(だまっていると、こわれているように見える)
  function tellWho(c, G, s) {
    if (c !== cur || c.who !== G || !c.ui || G.told === s) return;
    G.told = s;
    c.ui.say(s);
  }
  async function askWho(c, G, i, here) {
    if (G.busy.has(i) || G.busy.size > (here ? 2 : 1)) return; // 先へ飛ばしたときは、前の所の答えを待たずに、いま見ている所を頼む
    G.busy.add(i);
    if (i < 0 && !G.told) setTimeout(() => !G.cast && !G.until && !G.why && tellWho(c, G, '（名前）は、AI が台本を読み終わると出ます。はじめての作品は1〜2分かかります'), 5000);
    const [from, upto] = i < 0 ? [0, G.ts.length] : [G.cuts[i], G.cuts[i + 1]];
    const sig = G.sig;
    try {
      const rows = (a, z) => G.rows.slice(Math.max(0, a), z).join('\n');
      const q = { action: 'yaku', to: 'who', wait: 90, id: G.id, lang: base(G.of.lang), title: S.title().title || '', part: S.title().part || '' };
      if (i < 0) Object.assign(q, { step: 'cast', n: G.ts.length, text: rows(0), seen: G.seen, ja: G.ja });
      else {
        // 直前の流れには、もう分かっている名前を付けておく
        const past = G.ts.slice(Math.max(0, from - 20), from).map((x) => {
          const m = G.at[x.o + '|' + x.k];
          const p = m && (typeof m.c === 'string' ? m.c : (G.cast[m.c - 1] || {}).name);
          return (p ? '（' + p + (m.q ? '？' : '') + '）' : '') + one(x.t);
        });
        Object.assign(q, { step: 'lines', sig, from, upto, text: rows(from, upto), before: past.join('\n'), after: rows(upto, upto + 8) });
      }
      let r = null;
      for (let n = 0; n < 8; n++) {
        r = await native('cloud', q);
        if (c !== cur || c.who !== G || told0(c) !== G.of) return;
        if (i >= 0 && (G.sig !== sig || !G.cast)) return; // 待つあいだに一覧が作り直された。前の一覧の番号は、別の人を指す
        if (!r || !r.wait) break; // まだ考えているときは、すぐ聞き直す
        await K.sleep(1000);
      }
      if (r && r.later) {
        G.no = !!r.no; // AI が断った・読めなかった作品
        G.until = Date.now() + r.later * 1000;
        G.wait = now() + Math.min(r.later + 5, 1800) * 1000;
        tellWho(c, G, '（名前）は、いま出せません。' + whoNow(c));
        return;
      }
      if (r && r.need) {
        // 一覧が消えていた・ほかの端末で作り直されていた。もう一度、一覧から(何度も続くときは、やめておく)
        if (++G.lost > 4) G.off = 'bad';
        G.cast = null;
        G.at = {};
        G.got = [];
        G.none = [];
        return;
      }
      const xs = r && (i < 0 ? r.cast : r.n);
      if (!Array.isArray(xs) || !xs.length) throw new Error((r && r.error) || '答えが空でした');
      if (i < 0) {
        G.cast = xs.map((x, n) => ({ n: n + 1, name: String(x.name || '？'), full: String(x.full || ''), who: String(x.who || ''), tags: Array.isArray(x.tags) ? x.tags.map(String) : [] }));
        G.sig = String((r && r.sig) || '');
        if (G.cast.length < 2) G.off = 'solo';
      } else takeWho(G, i, r);
      G.fail = 0;
      G.until = 0;
      G.no = false;
      G.why = '';
      paintWho(c);
    } catch (e) {
      G.why = String((e && e.message) || e).slice(0, 200);
      // うまくいかなくても、あきらめずに間をあけて続ける。同時に頼んだ2つの失敗は1回、電波が切れているだけなら0回と数える
      if (now() >= G.wait) {
        if (!OFFLINE.test(G.why)) G.fail++;
        G.wait = now() + (G.fail > 5 ? 600000 : 15000 * Math.max(1, G.fail));
        if (G.fail === 2) tellWho(c, G, '（名前）は、いま出せません。' + whoNow(c));
        if (G.fail === 6) note('名前が出ない', { text: G.why });
      }
    } finally {
      G.busy.delete(i);
      if (c === cur && c.ui) c.ui.fresh();
    }
  }
  function paintWho(c) {
    const G = c.who;
    if (c === cur && c.ui && G && G.cast && !G.off && G.of === told0(c) && k.ok !== false) c.ui.setWho({ cast: G.cast, at: G.at });
  }
  // 設定に添える、いまの様子
  function whoNow(c) {
    const G = c.who;
    if (KEY === 'youtube' || (c.a && c.a.auto)) return 'YouTube では、字幕に名前が書いてあるときだけ出ます。';
    if (prefs && prefs.who === false) return 'AI(Gemini)が台本を読んで当てます。';
    if (!G) return '';
    if (G.off === 'few') return 'セリフの少ない作品では、AI は使いません。';
    if (G.off === 'solo') return '話す人が1人の作品なので、名前は出しません。';
    if (G.off) return 'いまは AI が名前を当てられません。作品を開き直すと、もう一度ためします。';
    if (G.no) return 'この作品の台本は、AI(Gemini)が読めませんでした。時間をおいて、もう一度ためします。';
    if (G.until > Date.now() + 1200000) {
      const at = new Date(G.until);
      return 'AI(Gemini)の今日の分を使い切りました。' + (at.getDate() !== new Date().getDate() ? 'あしたの' : '') + at.getHours() + '時すぎから出ます。';
    }
    if (G.until || G.why) return trouble(G.why, '名前');
    if (!G.cast) return 'いま AI(Gemini)が台本を読んでいます。はじめての作品は1〜2分かかります。';
    const n = G.ts.findIndex((x) => x.e > place0(c) - 1);
    const got = n < 0 ? 1 : G.got[G.cuts.findIndex((x) => x > n) - 1];
    if (!got) return 'いまの所を AI(Gemini)が読んでいます。出るまで少しかかります。';
    if (got === 2) return 'いまの所は、だれのセリフかを AI(Gemini)が当てられませんでした。';
    return 'AI(Gemini)が台本を読んで当てているので、まちがうこともあります。';
  }
  const OFFLINE = /つながりませんでした/;
  // 名前・やさしい英語が出ない理由を、本人が次にどうすればよいか分かる言葉で
  function trouble(why, what) {
    if (/読み込み直/.test(why)) return why; // パソコン版が新しくなった
    if (/合言葉/.test(why)) return what + 'を出すには合言葉が要ります。ホーム画面で入れてください。';
    if (OFFLINE.test(why)) return 'いまは電波が届いていません。つながりしだい出ます。';
    return 'AI(Gemini)が混み合っています。このまま見ていると、つながりしだい出ます。';
  }

  /* ---------- 英語をやさしく ---------- */

  const EASY = 40; // 1回に頼む文の数。いつも同じ所で区切るので、2回めからは裏側の控えが使える
  function needEasy(c) {
    const a = c.a;
    const lv = (prefs && prefs.easy) || 0;
    const was = c.easy;
    if (was ? was.of === a && was.lv === lv : !lv) return;
    c.easy = lv ? { of: a, lv, us: a && !a.of && base(a.lang) === 'en' ? C.sentences(a.cues, a.lang) : [], at: {}, got: [], busy: false, wait: 0, fail: 0, why: '' } : null;
    if (was && was.got.length && c.ui) c.ui.setEasy(null);
    if (lv) moreEasy(c);
  }
  async function moreEasy(c) {
    needEasy(c);
    const Z = c.easy;
    if (!Z || Z.busy || Z.of !== c.a || now() < Z.wait) return;
    const t = place0(c);
    const n = Z.us.findIndex((u) => u.e > t - 1);
    if (n < 0) return;
    let i = Math.floor(n / EASY);
    if (Z.got[i]) {
      i++;
      if (Z.got[i] || !Z.us[i * EASY] || Z.us[i * EASY].s > t + 150) return;
    }
    const xs = Z.us.slice(i * EASY, (i + 1) * EASY);
    Z.busy = true;
    try {
      const r = await native('cloud', { action: 'yaku', to: 'easy', wait: 60, level: Z.lv, lang: 'en', title: S.title().title || '', before: Z.us.slice(Math.max(0, i * EASY - 4), i * EASY).map((u) => one(u.t)), lines: xs.map((u) => one(u.t)) });
      if (!r || !Array.isArray(r.items)) throw new Error((r && r.error) || '答えが空でした');
      for (const x of r.items) if (xs[x.i] && x.t) Z.at[xs[x.i].i + '|' + xs[x.i].k] = { j: xs[x.i].j, t: String(x.t) };
      Z.got[i] = r.no ? 2 : 1; // 2=AI が作れなかった
      Z.fail = 0;
      Z.why = '';
      if (r.items.length) paintEasy(c);
    } catch (e) {
      Z.why = String((e && e.message) || e).slice(0, 200);
      Z.fail++;
      Z.wait = now() + Math.min(120000, 8000 * Z.fail);
      if (stuck(Z, i, e)) [Z.got[i], Z.wait, Z.fail, Z.why] = [2, 0, 0, ''];
      if (Z.fail === 2 && c === cur && c.easy === Z && c.ui) c.ui.toast('やさしい英語を、いまは出せません。' + plain(e).message, 6000);
      if (Z.fail === 5) note('やさしい英語が出ない', { text: String((e && e.message) || e).slice(0, 200) });
    } finally {
      Z.busy = false;
      if (c === cur && c.ui) c.ui.fresh();
    }
  }
  function easyNow(c) {
    const Z = c.easy;
    if (!Z || Z.of !== c.a) return '';
    if (Z.why) return trouble(Z.why, 'やさしい英語');
    const t = place0(c);
    const n = Z.us.findIndex((u) => u.e > t - 1);
    if (n < 0) return '';
    const i = Math.floor(n / EASY);
    if (!Z.got[i]) return 'いま AI(Gemini)が作っています。';
    if (Z.got[i] === 2) return 'いまの所は、AI(Gemini)が作れませんでした。';
    return Z.us.slice(i * EASY, (i + 1) * EASY).some((u) => Z.at[u.i + '|' + u.k]) ? '' : 'いまの所には、直すほどむずかしいセリフがありません。';
  }
  function paintEasy(c) {
    const Z = c.easy;
    if (c === cur && c.ui && Z && Z.got.length && Z.of === c.a && k.ok !== false) c.ui.setEasy({ ...Z.at });
  }

  // 名前・やさしい英語・熟語は、おまけの仕事。ここで何か起きても、字幕と「続きから」には響かせない
  function extras(c) {
    for (const f of [moreWho, moreEasy, moreIdiom]) {
      if (c.quit && c.quit.has(f)) continue;
      try {
        Promise.resolve(f(c)).catch(() => {});
      } catch (e) {
        (c.quit = c.quit || new Set()).add(f);
        note('台本の失敗', { code: f.name, text: String((e && e.stack) || e).slice(0, 500) });
      }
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
    room = null;
    place();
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
    tell('watch', { service: KEY, video: c.id, ...S.title(), url: pageUrl(c), t: Math.round(t), dur: Math.round(k.dur), paused: !!c.idle });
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
        if (!cur) door = Math.max(1, history.length - folds);
        folds = 0; // アプリが開き直して重なった分は、開いてすぐの作品だけ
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
      if (!document.hidden) c.idle = vid.paused; // 裏に回るときは、端末が止めた分と見分けがつかないので、見ているあいだの様子を覚える
      if (halt && !vid.paused && !ad) (S.pause(), halt--); // 止めておいた作品は、開き直しても止めたままにする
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
      const box = inFull || document.body;
      if (box && c.ui.host.parentNode !== box) box.append(c.ui.host);
      fit();
      place();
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
      if (c.empty && (S.tracks() || []).length) {
        c.loaded = false;
        load(c);
      }
      // 字幕をいったんどけているあいだは、AI に頼まない(1日に使える回数を残しておく)
      if (!c.ui.now.rest) {
        if (c.yaku) moreJa(c);
        if (c.noEn) moreEn(c);
        if (c.a) extras(c);
      }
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
      名前: c && c.who ? { セリフ: c.who.ts.length, 人: c.who.cast ? c.who.cast.length : 0, 付いた数: Object.keys(c.who.at).length, 様子: c.who.off || c.who.why || 'よい' } : 'なし',
      やさしい英語: c && c.easy ? c.easy.lv + '・' + Object.keys(c.easy.at).length + '文' : 'なし',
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
    if (bad) head = 'サイト側のエラーで止まっています' + (bad.code ? '(' + bad.code + ')' : '') + '。' + (port && port.pc ? 'ページを読み込み直してみてください(F5)。' : bad.tip || '');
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
    // アプリのホームで変えた設定(このページを開いたままのとき)
    got(o) {
      if (o.look) look = o.look;
      if (o.prefs) prefs = o.prefs;
      if (o.picks) picks = o.picks; // パソコンでは、いくつものタブで同時に見られる
    },
    get look() {
      return look;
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
      look = (has.has('look') && s.look) || '';
      if (s.frame) geo = s.frame;
      folds = s.folds || 0;
      halt = s.rest ? 4 : 0;
      const go = () => {
        if (!document.documentElement) return setTimeout(go, 20);
        beat();
        setInterval(beat, 250);
      };
      go();
      // ページを離れるとき・アプリを裏に回すとき・画面を消すときも、どこまで見たかを残す(長く置くと、端末が中身を止めてしまうことがある)
      const mark = () => cur && cur.ui && save(cur, true);
      window.addEventListener('pagehide', mark);
      document.addEventListener('visibilitychange', () => document.hidden && mark());
    });
})(typeof globalThis !== 'undefined' ? globalThis : this);
