// つなぎ役: YouTube(m.youtube.com と www.youtube.com の /watch だけ。ショートは対象外)
// 字幕ファイルの住所には「通行証」が要る。プレーヤーが自分で取った住所を手がかりに、言葉だけ変えて取る。
// 頼みすぎると止められるので、1本の動画で自分から頼むのは数回まで。
(function (root) {
  'use strict';
  root.FutaSites.youtube = function (L) {
    const C = root.FutaCore;
    const { q, sleep, until } = root.FutaKit;
    const LIMIT = 4;

    let info = null; // いまの動画の説明(題・字幕の一覧・音声)
    let look = 0;
    let bodies = new Map(); // もう手に入れた字幕の中身
    let pass = ''; // 通行証つきの住所
    let used = 0;
    let bad = new Set(); // 空で返ってきた住所(2度頼まない)
    let forced = false;

    const box = () => document.getElementById('movie_player');
    const id = () => (/^\/watch/.test(location.pathname) ? new URLSearchParams(location.search).get('v') || '' : '');
    const video = () => {
      const b = box();
      return b ? q('video.html5-main-video', b) || q('video', b) : null;
    };
    const ad = () => {
      const b = box();
      return !!b && /\bad-(showing|interrupting)\b/.test(b.className);
    };
    const key = (p) => ['v', 'lang', 'kind', 'name', 'tlang'].map((k) => p.get(k) || '').join('\t');
    const base = (l) => (l || '').toLowerCase().split('-')[0];

    function saw(u, text) {
      const p = new URL(u, location.href).searchParams;
      if (p.get('v') !== id()) return;
      if (p.get('pot')) pass = new URL(u, location.href).href;
      if (text && text[0] === '{') bodies.set(key(p), text);
    }
    L.hear((m) => m.k === 'body' && saw(m.url, m.text));
    try {
      performance.setResourceTimingBufferSize(4000);
      new PerformanceObserver((l) => l.getEntries().forEach((e) => e.name.includes('/api/timedtext?') && saw(e.name))).observe({ type: 'resource', buffered: true });
    } catch (e) {}

    function refresh(force) {
      const v = id();
      if (!v || (!force && performance.now() - look < 700)) return;
      look = performance.now();
      const i = L.ask('info');
      if (i && i.id === v) info = i;
    }

    // 通行証つきの住所を手に入れる。字幕がオフだと来ないので、少し待ってだめなら1回だけ出させる
    async function permit(lang) {
      const v = id();
      const ok = () => (id() !== v ? 'x' : pass && new URL(pass).searchParams.get('v') === v && pass);
      let r = await until(ok, forced ? 200 : 2500);
      if (!r) {
        forced = true;
        L.ask('capOn', lang);
        r = await until(ok, 9000);
        // オフだった人の画面に字幕を残さない(こちらの字幕が出ているので、どちらでも見た目は同じ)
        L.ask('capBack');
      }
      if (r === 'x') throw new Error('動画が変わりました');
      if (!r) throw Object.assign(new Error('YouTube から字幕を受け取れませんでした'), { net: true });
      return r;
    }

    async function load(t, tl) {
      const want = [id(), t.lang, t.kind, t.key, tl || ''].join('\t');
      const have = () => bodies.get(want);
      if (!have()) {
        const u = new URL(await permit(t.lang));
        const s = u.searchParams;
        const put = (k, x) => (x ? s.set(k, x) : s.delete(k));
        put('lang', t.lang);
        put('kind', t.kind);
        put('name', t.key);
        put('tlang', tl);
        put('fmt', 'json3');
        if (!have()) {
          if (bad.has(want)) throw new Error('この字幕は空でした');
          if (used >= LIMIT) throw new Error('この動画ではもう頼めません');
          used++;
          let text = '';
          for (const wait of [0, 4000, 15000]) {
            if (wait) await sleep(wait);
            try {
              text = await L.text(u.href, { credentials: 'include', referrerPolicy: undefined });
              break;
            } catch (e) {
              if (e.net) used--; // 届かなかった頼みは、数に入れない
              if (e.status !== 429) throw e;
            }
          }
          if (text.length < 3) {
            bad.add(want);
            throw new Error('字幕が空で返ってきました');
          }
          bodies.set(want, text);
        }
      }
      const r = C.parseJson3(JSON.parse(have()));
      return r.words ? { cues: C.wordsToCues(r.words, tl || t.lang) } : { cues: C.cut(r.cues) };
    }

    // もとの言葉: 音声の「オリジナル」→ 自動字幕の言葉(=話している言葉)→ 手作りの字幕が1つだけならその言葉
    function orig() {
      if (!info) return '';
      const a = info.audio.find((x) => x.orig);
      if (a) return a.id.split('.')[0];
      const auto = info.tracks.find((t) => t.kind === 'asr');
      if (auto) return auto.lang;
      return info.tracks.length === 1 ? info.tracks[0].lang : '';
    }
    const roman = (l) => /-Latn/i.test(l);

    return {
      key: 'youtube',
      name: 'YouTube',
      home: 'https://m.youtube.com/',
      id,
      video,
      ad,
      modal: () => false,
      error() {
        const v = video();
        if (v && v.currentTime > 0 && !v.error) return null;
        const r = L.ask('bad');
        if (!r || /^LIVE_STREAM/.test(r.code)) return null;
        return { code: r.code, text: r.text.slice(0, 240), tip: r.code === 'LOGIN_REQUIRED' ? 'YouTube にログインすると見られることがあります。' : '' };
      },
      css: '.ytp-caption-window-container,.caption-window{opacity:0!important;pointer-events:none!important}',
      // 画面いっぱいにする箱
      stage: box,
      reset() {
        info = null;
        look = 0;
        bodies = new Map();
        pass = '';
        used = 0;
        bad = new Set();
        forced = false;
      },
      step: () => refresh(false),
      // 自動で開いてよいか。生放送・字幕の無い動画と、もとの言葉が日本語で英語の字幕も付いていない動画は、ふつうに見てもらう
      auto() {
        refresh(!info);
        if (!info) return null;
        if (info.live || !info.tracks.length) return false;
        return base(orig()) !== 'ja' || info.tracks.some((t) => base(t.lang) === 'en' && t.kind !== 'asr');
      },
      orig,
      tracks() {
        refresh(!info);
        if (!info) return null;
        const names = {};
        return info.tracks
          .filter((t) => !roman(t.lang))
          .map((t) => {
            const lang = root.FutaUI.names.long(t.lang);
            let label = lang + (t.kind === 'asr' ? '(自動)' : t.key ? '(' + t.key + ')' : '');
            names[label] = (names[label] || 0) + 1;
            if (names[label] > 1) label += ' ' + names[label];
            return { id: t.vss || t.lang + t.kind + t.key, lang: t.lang, label, cc: false, auto: t.kind === 'asr', get: () => load(t, ''), rough: t.tl && base(t.lang) !== 'ja' ? () => load(t, 'ja') : null };
          });
      },
      audio() {
        if (!info || info.audio.length < 2) return [];
        return info.audio.map((a) => ({ id: a.id, lang: a.id.split('.')[0], label: a.label || a.id, on: a.id === info.now, orig: a.orig, set: () => L.ask('audio', a.id) }));
      },
      title: () => ({ title: info ? info.title : '', part: info ? info.by : '' }),
      clock() {
        const v = video();
        return { off: 0, dur: (v && v.duration) || (info && info.len) || 0 };
      },
      seek(t) {
        const v = video();
        // 近い所はそのまま動かすほうが速い。遠い所は、続きを読み込む都合があるのでプレーヤーに頼む
        if (v && Math.abs(v.currentTime - t) < 60) v.currentTime = t;
        else if (L.ask('seek', t) === null && v && Math.abs(v.currentTime - t) > 1) v.currentTime = t;
      },
      play: () => video() && video().play().catch(() => L.ask('play')),
      pause: () => video() && video().pause(),
      rate(r) {
        const v = video();
        if (v) v.playbackRate = r;
      },
      sound: () => L.ask('sound'),
      extra: () => [],
      leave: () => 'stay', // ページに戻るだけ(動画は小さく続く)
      diag: () => ({ 一覧: info ? info.tracks.length + '本' : 'なし', もと: orig(), 通行証: !!pass, 頼んだ回数: used, 音声: info && info.now }),
    };
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
