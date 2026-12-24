// ふたじまく A: ページの中(サイトと同じ世界)で動く部分。
// することは2つだけ。1) 字幕の一覧が通る所をのぞく 2) 画面の側(B)に頼まれたら、サイトのプレーヤーに聞く・動かす。
// 画面は作らない。アプリへの命令もここからは出せない。B とは、文字(JSON)だけを載せた合図で話す。
// 映像の保護・広告・通信の中身には手を出さない(Netflix に字幕の形式を1つ多く頼むのだけが例外)。
(function () {
  'use strict';
  const MARK = Symbol.for('futajimaku');
  if (window.top !== window || window[MARK]) return;
  const HOST = location.hostname;
  const site = /(^|\.)youtube\.com$/.test(HOST) ? 'youtube' : /(^|\.)netflix\.com$/.test(HOST) ? 'netflix' : /(^|\.)(primevideo\.com|amazon\.(com|co\.[a-z]+|[a-z]{2}))$/.test(HOST) ? 'prime' : '';
  if (!site) return;
  Object.defineProperty(window, MARK, { value: true });

  // サイトや自分があとで包んでも平気なように、元の物を控えておく
  const parse = JSON.parse;
  const str = JSON.stringify;
  const fetch0 = window.fetch;
  const doc = document;

  let why = ''; // 最後の失敗(診断用)
  const quiet = (f) => {
    try {
      return f();
    } catch (e) {
      why = String((e && e.message) || e).slice(0, 160);
      return undefined;
    }
  };
  const send = (o) => quiet(() => doc.dispatchEvent(new CustomEvent('futa:a', { detail: str.call(JSON, o) })));

  // B があとから来ても困らないように、知らせた物は取っておく
  const kept = new Map();
  function tell(key, o) {
    kept.delete(key);
    kept.set(key, o);
    if (kept.size > 24) kept.delete(kept.keys().next().value);
    send(o);
  }

  // fetch と XHR の応答のうち、want(住所) が真のものだけ写しを読む。サイトへ渡る物はそのまま
  function watchNet(want, got) {
    if (typeof fetch0 === 'function') {
      window.fetch = function (input, init) {
        const p = fetch0.apply(this, arguments);
        quiet(() => {
          const url = typeof input === 'string' ? input : (input && input.url) || String(input);
          if (!want(url)) return;
          const body = init && typeof init.body === 'string' ? init.body : null;
          const req = body === null && input && typeof input === 'object' && typeof input.clone === 'function' && !input.bodyUsed ? quiet(() => input.clone()) : null;
          p.then((r) => {
            if (!r || !r.ok) return;
            r.clone()
              .text()
              .then(async (t) => got(url, t, { body: body !== null ? body : req ? await req.text().catch(() => null) : null, method: (init && init.method) || (input && input.method) || 'GET', headers: quiet(() => plain((init && init.headers) || (input && input.headers))) }))
              .catch(() => {});
          }).catch(() => {});
        });
        return p;
      };
    }
    const X = window.XMLHttpRequest && XMLHttpRequest.prototype;
    if (!X) return;
    const open = X.open;
    const sendX = X.send;
    const memo = new WeakMap();
    X.open = function (method, url) {
      quiet(() => (want(String(url)) ? memo.set(this, { url: String(url), method }) : memo.delete(this)));
      return open.apply(this, arguments);
    };
    X.send = function (body) {
      quiet(() => {
        const m = memo.get(this);
        if (!m) return;
        this.addEventListener('load', () =>
          quiet(() => {
            if (this.status < 200 || this.status > 299) return;
            const k = this.responseType;
            const t = k === '' || k === 'text' ? this.responseText : k === 'json' ? str.call(JSON, this.response) : k === 'arraybuffer' ? new TextDecoder().decode(this.response) : '';
            if (t) got(m.url, t, { body: typeof body === 'string' ? body : null, method: m.method, headers: null });
          }),
        );
      });
      return sendX.apply(this, arguments);
    };
  }
  function plain(h) {
    if (!h) return null;
    const o = {};
    new Headers(h).forEach((v, k) => {
      o[k] = v;
    });
    return o;
  }

  /* ---------- B から頼まれること ---------- */

  const can = {
    why: () => why,
  };
  doc.addEventListener('futa:b', (ev) => {
    const m = quiet(() => parse.call(JSON, ev.detail));
    if (!m) return;
    if (m.k === 'hello') {
      send({ k: 'hi', site });
      for (const o of kept.values()) send(o);
      return;
    }
    if (m.k !== 'cmd') return;
    let v;
    let err;
    try {
      v = Object.prototype.hasOwnProperty.call(can, m.name) ? can[m.name](...(m.args || [])) : undefined;
    } catch (e) {
      err = why = String((e && e.message) || e).slice(0, 160);
    }
    if (v && typeof v.then === 'function') v.then((x) => send({ k: 're', id: m.id, v: x === undefined ? null : x }), (e) => send({ k: 're', id: m.id, err: (why = String((e && e.message) || e).slice(0, 160)) }));
    else send({ k: 're', id: m.id, v: v === undefined ? null : v, err });
  });

  /* ---------- YouTube ---------- */

  if (site === 'youtube') {
    const player = () => {
      const p = doc.getElementById('movie_player');
      return p && typeof p.getPlayerResponse === 'function' ? p : null;
    };
    const text = (n) => (n ? n.simpleText || (n.runs || []).map((r) => r.text).join('') : '');
    const urlId = () => new URLSearchParams(location.search).get('v') || '';

    // いま開いている動画の説明(字幕の一覧・音声・もとの言葉)
    can.info = () => {
      const p = player();
      let r = p && quiet(() => p.getPlayerResponse());
      if (!r || !r.videoDetails) r = window.ytInitialPlayerResponse;
      if (!r || !r.videoDetails) return null;
      const list = (r.captions && r.captions.playerCaptionsTracklistRenderer) || {};
      const au = new Map();
      for (const f of (r.streamingData && r.streamingData.adaptiveFormats) || []) {
        if (f.audioTrack && f.audioTrack.id) au.set(f.audioTrack.id, { id: f.audioTrack.id, label: f.audioTrack.displayName || '', def: !!f.audioTrack.audioIsDefault, orig: /\.4$/.test(f.audioTrack.id) || /acont=original/.test(quiet(() => atob(f.xtags || '')) || f.xtags || ''), auto: !!f.audioTrack.isAutoDubbed || /\.10$/.test(f.audioTrack.id) });
      }
      const live = (p && quiet(() => p.getAvailableAudioTracks())) || [];
      for (const t of live) {
        const i = quiet(() => t.getLanguageInfo());
        const id = i && quiet(() => i.getId());
        if (id && id !== 'und' && !au.has(id)) au.set(id, { id, label: quiet(() => i.getName()) || '', def: !!quiet(() => i.getIsDefault()), orig: /\.4$/.test(id), auto: !!quiet(() => i.getIsAutoDubbed()) || /\.10$/.test(id) });
      }
      const now = p && quiet(() => p.getAudioTrack().getLanguageInfo().getId());
      return {
        id: r.videoDetails.videoId,
        title: r.videoDetails.title || '',
        by: r.videoDetails.author || '',
        len: +r.videoDetails.lengthSeconds || 0,
        live: !!r.videoDetails.isLiveContent && !+r.videoDetails.lengthSeconds,
        tracks: (list.captionTracks || []).map((t) => ({ url: new URL(t.baseUrl, location.href).href, lang: t.languageCode, kind: t.kind || '', vss: t.vssId || '', name: text(t.name), key: new URL(t.baseUrl, location.href).searchParams.get('name') || '', tl: t.isTranslatable !== false })),
        audio: [...au.values()],
        now: now && now !== 'und' ? now : '',
      };
    };
    can.state = () => {
      const p = player();
      return p ? { id: (quiet(() => p.getVideoData()) || {}).video_id || '', st: quiet(() => p.getPlayerState()), ad: /\bad-(showing|interrupting)\b/.test(p.className), t: quiet(() => p.getCurrentTime()), d: quiet(() => p.getDuration()) } : null;
    };
    // 流せない動画のときの、YouTube の言い分(流せるときは空)
    can.bad = () => {
      const p = player();
      const s = p && quiet(() => p.getPlayerResponse().playabilityStatus);
      return s && s.status && s.status !== 'OK' ? { code: String(s.status), text: String(s.reason || '') } : null;
    };
    can.play = () => player().playVideo();
    can.pause = () => player().pauseVideo();
    can.seek = (t) => player().seekTo(t, true);
    // 住所から直接開くと、YouTube は無音で再生を始める。音を出す
    can.sound = () => {
      const p = player();
      if (!p.isMuted()) return false;
      p.unMute();
      return true;
    };
    can.audio = (id) => {
      const p = player();
      const t = p.getAvailableAudioTracks().find((x) => quiet(() => x.getLanguageInfo().getId()) === id);
      return !!t && p.setAudioTrack(t) !== false;
    };
    // 字幕がオフのままだと、プレーヤーが字幕を取りに行かない。1回だけ出させて、取れたら元に戻す
    let before;
    can.capOn = (lang) => {
      const p = player();
      quiet(() => p.loadModule('captions'));
      if (before === undefined) before = quiet(() => p.getOption('captions', 'track')) || {};
      const all = quiet(() => p.getOption('captions', 'tracklist', { includeAsr: true })) || [];
      const t = all.find((x) => x.languageCode === lang) || all[0] || { languageCode: lang };
      p.setOption('captions', 'track', t);
      return { had: !!(before && before.languageCode), n: all.length };
    };
    can.capBack = () => {
      if (before === undefined) return false;
      const b = before;
      before = undefined;
      player().setOption('captions', 'track', b && b.languageCode ? b : {});
      return true;
    };
    watchNet(
      (u) => /\/api\/timedtext\?/.test(u),
      (u, t) => {
        const url = new URL(u, location.href).href;
        const q = new URL(url).searchParams;
        if (t.length > 2) tell('cap:' + q.get('v') + q.get('lang') + (q.get('kind') || '') + (q.get('tlang') || ''), { k: 'body', url, text: t });
      },
    );
    can.urlId = urlId;
  }

  /* ---------- Netflix ---------- */

  if (site === 'netflix') {
    const VTT = 'webvtt-lssdh-ios8';
    const TEXTUAL = /^(webvtt|dfxp|simplesdh|imsc|nflx-cmisc)/;
    const ALL = 'futajimaku:all'; // 「はじめから全部の言葉をください」と頼む印(ほかの道がだめなときだけ。1回きり)
    const askAll = quiet(() => {
      const v = sessionStorage.getItem(ALL) === '1';
      sessionStorage.removeItem(ALL);
      return v;
    });

    const urlsOf = (d) => {
      const u = d && (d.urls || d.downloadUrls);
      const xs = Array.isArray(u) ? u : u && typeof u === 'object' ? Object.values(u) : [];
      return xs.map((x) => (typeof x === 'string' ? x : x && x.url)).filter((x) => /^https:/.test(x || ''));
    };
    const zero = (s) => String(s || '').replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '').trim();
    // 一覧の1本を、要る所だけの形に直す
    const slim = (t) => {
      const down = t.downloadables || t.ttDownloadables || {};
      const files = {};
      for (const k of Object.keys(down)) if (TEXTUAL.test(k) && !down[k].isImage) files[k] = urlsOf(down[k]);
      for (const k of Object.keys(files)) if (!files[k].length || k === 'nflx-cmisc') delete files[k];
      const kind = String(t.rawTrackType || t.trackType || '').toLowerCase();
      return { tid: String(t.new_track_id || t.trackId || t.id || ''), lang: t.language || t.bcp47 || '', label: zero(t.languageDescription || t.displayName), cc: /caption/.test(kind), files };
    };
    const usable = (t) => t && !t.isNoneTrack && !t.isForcedNarrative && (t.language || t.bcp47);
    function take(v) {
      const rs = v && v.result ? (Array.isArray(v.result) ? v.result : [v.result]) : [];
      for (const r of rs) {
        const m = r && r.movieId != null ? r : r && r.manifest;
        const list = m && m.movieId != null && (m.textTracks || m.timedtexttracks);
        if (Array.isArray(list)) tell('subs:' + m.movieId + ':' + list.filter((t) => Object.keys((t && (t.downloadables || t.ttDownloadables)) || {}).length).length, { k: 'subs', id: String(m.movieId), list: list.filter(usable).map(slim), len: +m.duration || 0 });
      }
    }
    function more(m) {
      const p = m && m.params;
      const xs = p && p.profiles;
      if (!Array.isArray(xs) || !xs.some((x) => TEXTUAL.test(x))) return m;
      const add = {};
      if (!xs.includes(VTT)) add.profiles = xs.concat(VTT);
      if (askAll && p.supportsPartialHydration) add.supportsPartialHydration = false;
      return Object.keys(add).length ? Object.assign({}, m, { params: Object.assign({}, p, add) }) : m;
    }
    JSON.stringify = function (m) {
      const a = Array.prototype.slice.call(arguments);
      if (m && typeof m === 'object' && m.params) quiet(() => (a[0] = more(m)));
      return str.apply(this, a);
    };
    JSON.parse = function () {
      const v = parse.apply(this, arguments);
      if (v && typeof v === 'object' && v.result) quiet(() => take(v));
      return v;
    };
    const R = window.Response && Response.prototype;
    const json0 = R && R.json;
    if (json0)
      R.json = function () {
        const p = json0.apply(this, arguments);
        p.then((v) => v && typeof v === 'object' && v.result && quiet(() => take(v))).catch(() => {});
        return p;
      };

    const app = () => window.netflix.appContext.state.playerApp;
    const store = () => app().getState().videoPlayer;
    const urlId = () => (/\/watch\/(\d+)/.exec(location.pathname) || [])[1] || '';
    // 本編のプレーヤー(広告や予告編のものは選ばない)
    function main() {
      const va = app().getAPI().videoPlayer;
      const want = urlId();
      const all = (va.getAllPlayerSessionIds() || []).map((sid) => ({ sid, p: va.getVideoPlayerBySessionId(sid) })).filter((x) => x.p);
      const id = (x) => String(quiet(() => x.p.getMovieId()) || '');
      const len = (x) => quiet(() => x.p.getDuration()) || 0;
      const adish = (x) => /(^|[-_:])ad([-_:]|$)/i.test(x.sid);
      return all.find((x) => want && id(x) === want && !adish(x)) || all.filter((x) => /^watch/.test(x.sid) && !adish(x) && len(x) > 120000)[0] || all.filter((x) => !adish(x)).sort((a, b) => len(b) - len(a))[0] || null;
    }
    const need = () => {
      const x = main();
      if (!x) throw new Error('プレーヤーがまだありません');
      return x.p;
    };
    const inner = (x) => quiet(() => store().cadmiumPlayerRepository.playersById[x.sid].getInternalPlayer().playback) || quiet(() => x.p.getInternalPlayer().playback);

    can.state = () => {
      const x = main();
      if (!x) return null;
      const p = x.p;
      const q = (n) => quiet(() => (typeof p[n] === 'function' ? p[n]() : undefined));
      return { sid: x.sid, id: String(q('getMovieId') || ''), cur: q('getCurrentTime'), seg: q('getSegmentTime'), d: q('getDuration'), playing: q('isPlaying'), paused: q('isPaused'), ready: q('isReady'), ended: q('isEnded'), rate: q('getPlaybackRate'), audio: String((q('getAudioTrack') || {}).trackId || ''), text: String((q('getTimedTextTrack') || {}).trackId || ''), ad: inAd(q('getAdManager') || quiet(() => inner(x).adManager)) };
    };
    // いま広告を流しているか(エンジンが知っている)
    const inAd = (m) => !!m && !!(quiet(() => m.adPresenting.value) || quiet(() => m.inAdBreak));
    can.audioList = () =>
      (need().getAudioTrackList() || []).map((t) => ({ id: String(t.trackId), lang: t.bcp47 || '', label: zero(t.displayName), orig: !!t.isNative, assist: /assist|descr/i.test(String(t.trackType) + String(t.rawTrackType)) }));
    can.play = () => need().play();
    can.pause = () => need().pause();
    can.seek = (ms) => need().seek(Math.max(0, Math.round(ms)));
    can.rate = (r) => need().setPlaybackRate(r);
    can.audio = (id) => {
      const p = need();
      const t = p.getAudioTrackList().find((x) => String(x.trackId) === id);
      if (!t) return false;
      p.setAudioTrack(t);
      return true;
    };
    can.title = () => {
      const id = urlId();
      const e = (store().videoMetadata || {})[id];
      const v = e && ((e._metadataObject && e._metadataObject.video) || e._video || e.video);
      if (!v) return null;
      const o = { title: zero(v.title), part: '', type: v.type || '' };
      for (const s of v.seasons || []) {
        for (const x of s.episodes || []) if (String(x.id || x.episodeId) === id) o.part = [s.shortName || (s.seq ? 'シーズン' + s.seq : ''), x.seq ? '第' + x.seq + '話' : '', zero(x.title)].filter(Boolean).join(' ');
      }
      return o;
    };

    // 字幕の住所をもらう道 1: いま再生している本編の一覧を、そのまま読む
    function direct(x) {
      const pb = inner(x);
      const seg = pb && pb.currentSegment;
      const r = seg && quiet(() => seg.manifest.manifestResult);
      const list = r && r.textTracks;
      if (!Array.isArray(list)) return null;
      const id = String(quiet(() => seg.movieId) || r.movieId || quiet(() => x.p.getMovieId()) || '');
      return { id, list: list.filter(usable).map(slim) };
    }
    // 道 2: 状態の中を歩いて、字幕の住所を持つ物を探す(1 の形が変わったときの備え)
    function dig(root) {
      const out = {};
      const seen = new WeakSet();
      let n = 0;
      let wave = [root];
      for (let deep = 0; wave.length && deep < 20 && n < 60000; deep++) {
        const next = [];
        for (const o of wave) {
          if (!o || typeof o !== 'object' || seen.has(o) || ArrayBuffer.isView(o) || o instanceof ArrayBuffer || o instanceof Node) continue;
          seen.add(o);
          n++;
          let keys;
          try {
            if (o.type === 'timedtext' && typeof o.trackId === 'string' && o.urls && o.urls[0] && typeof o.urls[0].url === 'string') out[o.trackId] = out[o.trackId] || { profile: o.profile || o.contentProfile || '', urls: urlsOf(o) };
            if (o instanceof Map) next.push(...o.values());
            keys = Object.keys(o);
          } catch (e) {
            continue;
          }
          for (const k of keys) {
            try {
              const v = o[k];
              if (v && typeof v === 'object') next.push(v);
            } catch (e) {}
          }
        }
        wave = next;
      }
      return out;
    }
    can.tracks = (deep) => {
      const x = main();
      if (!x) return null;
      const d = quiet(() => direct(x));
      if (d && d.list.some((t) => Object.keys(t.files).length)) return d;
      if (!deep) return d;
      const urls = dig(quiet(() => store().cadmiumPlayerRepository.playersById[x.sid]) || x.p);
      const list = (quiet(() => x.p.getTimedTextTrackList()) || []).filter((t) => usable(t) && !t.isImageBased).map(slim);
      for (const t of list) if (urls[t.tid] && !Object.keys(t.files).length) t.files = { [urls[t.tid].profile || 'any']: urls[t.tid].urls };
      return { id: String(quiet(() => x.p.getMovieId()) || ''), list };
    };

    // まだ住所の無い字幕を、読み込んでもらう。画面の字幕は変えない
    can.load = (tid) => {
      const x = main();
      const pb = x && inner(x);
      const seg = pb && pb.currentSegment;
      if (!pb || typeof pb.hydrateRequiredTracks !== 'function' || !seg) throw new Error('読み込みの命令が見つかりません');
      const now = seg.tracks;
      return Promise.resolve(pb.hydrateRequiredTracks(now.audioTrack.trackId, tid, now.videoTrack && now.videoTrack.trackId)).then(() => true);
    };
    // それがだめなときは、画面の字幕をいったん切り替えて読み込ませ、すぐ戻す
    let back = null;
    can.swap = (tid) => {
      const p = need();
      const t = (p.getTimedTextTrackList() || []).find((x) => String(x.trackId) === tid);
      if (!t) return false;
      if (!back) back = { p, t: p.getTimedTextTrack() };
      clearTimeout(back.timer);
      back.timer = setTimeout(() => can.swapBack(), 9000);
      Promise.resolve(p.setTimedTextTrack(t)).catch(() => {});
      return true;
    };
    can.swapBack = () => {
      if (!back) return false;
      const b = back;
      back = null;
      clearTimeout(b.timer);
      if (b.t) Promise.resolve(b.p.setTimedTextTrack(b.t)).catch(() => {});
      return true;
    };
    can.askAll = () => {
      sessionStorage.setItem(ALL, '1');
      return true;
    };

    // iPhone の部品には MediaSource が無く、同じ役目の ManagedMediaSource だけがある。Netflix が読み込まれる前に、その名でも呼べるようにする
    if (!window.MediaSource && window.ManagedMediaSource) {
      quiet(() => {
        window.MediaSource = window.ManagedMediaSource;
        const def = (o, k, v) => quiet(() => Object.defineProperty(o, k, { get: () => v, configurable: true }));
        def(Navigator.prototype, 'platform', 'MacIntel');
        def(Screen.prototype, 'width', 1024);
        def(Screen.prototype, 'height', 1366);
        def(Screen.prototype, 'availWidth', 1024);
        def(Screen.prototype, 'availHeight', 1366);
      });
      inline(true);
      can.guise = () => true;
    } else inline(false);
  }

  /* ---------- プライム・ビデオ ---------- */

  if (site === 'prime') {
    const last = new Map(); // titleId → 頼み方(1回だけ頼み直すため)
    const isRes = (u) => /\/(GetVodPlaybackResources|GetPlaybackResources)(\?|$)/.test(u);
    function read(url, t) {
      const j = parse.call(JSON, t);
      const q = new URL(url, location.href).searchParams;
      const id = q.get('titleId') || q.get('asin') || '';
      const tt = (j.timedTextUrls && j.timedTextUrls.result) || j;
      const list = (tt.subtitleUrls || [])
        .filter((s) => s && s.url && s.languageCode && !/forced/i.test((s.type || '') + (s.subtype || '')))
        .map((s) => ({ url: s.url, lang: s.languageCode, label: s.displayName || '', cc: /sdh|\bcc\b|caption/i.test(s.type || ''), sub: s.subtype || '' }));
      let len = 0;
      let audio = [];
      let def = '';
      for (const k of Object.keys(j)) {
        const pu = j[k] && j[k].result && j[k].result.playbackUrls;
        if (!pu) continue;
        len = +pu.fullTitleDurationMs || len;
        for (const s of pu.intraTitlePlaylist || []) {
          if (s && (!s.type || s.type === 'Main')) {
            def = def || s.defaultAudioTrackId || '';
            for (const a of s.audioTracks || []) if (a && a.audioTrackId && !audio.some((x) => x.id === a.audioTrackId)) audio.push({ id: String(a.audioTrackId), lang: a.languageCode || String(a.audioTrackId).split('_')[0], label: a.displayName || '', sub: a.audioSubtype || '' });
          }
        }
      }
      const bad = (j.globalError && j.globalError.code) || (j.timedTextUrls && j.timedTextUrls.error && j.timedTextUrls.error.code) || '';
      return { id, list, len, audio, def, bad, has: !!(tt.subtitleUrls || (j.timedTextUrls && j.timedTextUrls.result)) };
    }
    // 公式の出演者の一覧(X-Ray)。再生を始めると、サイトが自分で取りに行く。だれのセリフかを当てる手がかりに、役名と、画面にいる時間だけを写す
    const isXray = (u) => /\/swift\/page\/xray/i.test(u);
    function xray(url, t) {
      const who = {};
      const parts = [];
      let deep = 0;
      (function walk(o) {
        if (!o || typeof o !== 'object' || deep > 60) return;
        deep++;
        if (!Array.isArray(o)) {
          const m = o.item && o.item.textMap;
          if (m && typeof o.id === 'string' && o.id.startsWith('/name/')) who[o.id] = [String(m.PRIMARY || ''), String(m.SECONDARY || '')];
          for (const p of Array.isArray(o.partitionedChangeList) ? o.partitionedChangeList : []) if (p && p.timeRange) parts.push(p);
        }
        for (const x of Object.values(o)) walk(x);
        deep--;
      })(parse.call(JSON, t));
      const on = [];
      const isMan = (x) => typeof x === 'string' && x.startsWith('/name/');
      parts.forEach((p) => {
        const ids = (p.initialItemIds || []).filter(isMan);
        on.push([+p.timeRange.startTime, ids.slice()]);
        for (const c of (p.changesCollection || []).filter((x) => x && isMan(x.itemId)).sort((a, b) => a.timePosition - b.timePosition)) {
          if (/remove/i.test(c.changeType || '')) ids.splice(0, ids.length, ...ids.filter((x) => x !== c.itemId));
          else if (!ids.includes(c.itemId)) ids.push(c.itemId);
          on.push([+c.timePosition, ids.slice()]);
        }
      });
      return { q: new URL(url, location.href).search.slice(0, 600), who, on: on.filter((x) => x[0] >= 0).sort((a, b) => a[0] - b[0]).slice(0, 6000), size: t.length };
    }
    // fetch を包むのは1回だけ(2回包むと、先の1つが効かなくなる)
    watchNet((u) => isRes(u) || isXray(u), (url, t, req) => {
      if (isXray(url)) {
        const x = quiet(() => xray(url, t));
        if (x) tell('xray', { k: 'xray', ...x });
        return;
      }
      const r = quiet(() => read(url, t));
      if (!r || !r.id) return;
      if (req.body) {
        last.delete(r.id);
        last.set(r.id, { url, body: req.body, headers: req.headers });
        if (last.size > 6) last.delete(last.keys().next().value);
      }
      if (r.list.length || r.len || r.bad) tell('subs:' + r.id + ':' + (r.has ? 1 : 0), { k: 'subs', ...r });
    });
    // 一覧に字幕が入っていなかったとき、同じ頼み方で字幕だけ1回頼み直す
    can.again = async (id) => {
      const q = last.get(id);
      if (!q) return false;
      last.delete(id);
      const b = parse.call(JSON, q.body);
      if (!b.timedTextUrlsRequest) b.timedTextUrlsRequest = { supportedTimedTextFormats: ['TTMLv2', 'DFXP'] };
      const r = await fetch0.call(window, q.url, { method: 'POST', credentials: 'include', headers: Object.assign({ 'content-type': 'application/json' }, q.headers || {}), body: str.call(JSON, b) });
      const o = read(q.url, await r.text());
      if (o.list.length) tell('subs:' + id + ':1', { k: 'subs', ...o, id });
      return o.list.length;
    };
    can.resources = () => [...kept.values()].filter((o) => o.k === 'subs');
    // 作品名(ページに埋まっている一覧から。題は画面にも出るので、無くても困らない)
    can.page = (id) => {
      for (const s of doc.querySelectorAll('script[type="application/json"]')) {
        const t = s.textContent || '';
        if (t.length > 4e6 || !t.includes(id)) continue;
        const j = quiet(() => parse.call(JSON, t));
        const st = j && (quiet(() => j.init.preparations.body.btf.state) || quiet(() => j.props.body[0].props.btf.state) || quiet(() => j.props.state));
        const map = st && st.detail && (st.detail.detail || st.detail.headerDetail);
        const e = map && map[id];
        if (!e) continue;
        const up = (st.pageTitleId && st.pageTitleId !== id && map[st.pageTitleId]) || null;
        if (String(e.titleType || '').toLowerCase() === 'episode') return { title: (up && (up.parentTitle || up.title)) || '', part: [up && up.seasonNumber ? 'シーズン' + up.seasonNumber : '', e.episodeNumber ? '第' + e.episodeNumber + '話' : '', e.title || ''].filter(Boolean).join(' ') };
        return { title: e.title || '', part: '' };
      }
      return null;
    };
    inline(false);
  }

  /* ---------- 画面の中で再生させる(OS の全画面に飛ばさない) ---------- */

  function inline(noCast) {
    if (!/iPhone|iPad|Macintosh/.test(navigator.userAgent) || !(navigator.maxTouchPoints > 0)) return;
    const fix = (v) => {
      if (v.hasAttribute('playsinline')) return;
      v.playsInline = true;
      v.setAttribute('playsinline', '');
      v.setAttribute('webkit-playsinline', '');
      if (noCast) v.disableRemotePlayback = true;
    };
    const make = Document.prototype.createElement;
    Document.prototype.createElement = function (n) {
      const e = make.apply(this, arguments);
      if (e instanceof HTMLVideoElement) quiet(() => fix(e));
      return e;
    };
    new MutationObserver(() => doc.querySelectorAll('video:not([playsinline])').forEach((v) => quiet(() => fix(v)))).observe(doc, { childList: true, subtree: true });
  }

  /* ---------- 診断 ---------- */

  can.probe = async () => {
    const o = { ua: navigator.userAgent, platform: navigator.platform, touch: navigator.maxTouchPoints, mse: 'MediaSource' in window, mms: 'ManagedMediaSource' in window, same: !!window.MediaSource && window.MediaSource === window.ManagedMediaSource, webkitKeys: 'WebKitMediaKeys' in window, full: doc.fullscreenEnabled, screen: screen.width + '×' + screen.height, why };
    o.fps = await (navigator.requestMediaKeySystemAccess
      ? navigator.requestMediaKeySystemAccess('com.apple.fps', [{ initDataTypes: ['sinf'], videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }] }]).then(() => 'できる', (e) => 'できない ' + ((e && e.name) || ''))
      : Promise.resolve('命令なし'));
    return o;
  };

  send({ k: 'hi', site });
})();
