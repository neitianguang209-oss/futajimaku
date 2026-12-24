// つなぎ役: Netflix(/watch/番号 の画面)
// 時刻・移動・速さは、必ず Netflix のプレーヤーに頼む(動画の時刻を直接書きかえるとエラーで止まる)。
(function (root) {
  'use strict';
  root.FutaSites.netflix = function (L) {
    const { q, qa, seen, text, press, parse, until } = root.FutaKit;
    // 字幕の形式。上にあるものほど読みやすい
    const ORDER = ['webvtt-lssdh-ios8', 'webvtt-lssdh-ios13', 'dfxp-ls-sdh', 'simplesdh', 'imsc1.1'];
    const RETRY = 'futajimaku:again:';

    const lists = new Map(); // 作品の番号 → { 字幕の一覧, 長さ }
    let ready = new Map(); // 読み終わった字幕
    let st = null; // プレーヤーのいまの様子
    let at = 0;
    let off = 0;
    let audios = null;
    let name = null;
    let line = Promise.resolve(); // 読み込みの頼みごとは1つずつ
    let was = ''; // 前に見ていた作品

    const id = () => (/^\/watch\/(\d+)/.exec(location.pathname) || [])[1] || '';
    const movie = () => (st && st.id) || id();
    const video = () => {
      const vs = qa('.watch-video video, [data-uia="player"] video').filter((v) => v.isConnected);
      return (vs.length ? vs : qa('video')).sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] || null;
    };

    function merge(m, list, len) {
      const x = lists.get(m) || { list: new Map(), len: 0 };
      lists.delete(m);
      lists.set(m, x);
      x.len = len || x.len;
      for (const t of list) {
        const o = x.list.get(t.tid);
        x.list.set(t.tid, o && !Object.keys(t.files).length ? { ...t, files: o.files } : t);
      }
      if (lists.size > 10) lists.delete(lists.keys().next().value);
    }
    L.hear((m) => m.k === 'subs' && Array.isArray(m.list) && merge(String(m.id), m.list, m.len));
    const pull = (deep) => {
      const r = L.ask('tracks', !!deep);
      if (r && r.id) merge(String(r.id), r.list, 0);
    };

    function step() {
      if (performance.now() - at < 200) return;
      at = performance.now();
      st = L.ask('state');
      const v = video();
      if (!st || !v || st.ad || typeof st.seg !== 'number' || typeof st.cur !== 'number') return;
      // 字幕の時刻(本編の時刻)と、動画の時刻のずれ。広告が入ると、その長さだけずれる
      const d = Math.abs(st.cur / 1000 - v.currentTime) < 0.7 ? (st.seg - st.cur) / 1000 : st.seg / 1000 - v.currentTime;
      if (Math.abs(d - off) > 0.35) off = Math.abs(d) < 0.35 ? 0 : d;
    }

    // いま電波が届いているか。届いていなければ、あとで取り直してもらう
    const alive = () =>
      fetch('/favicon.ico', { method: 'HEAD', mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(5000) }).then((r) => r.status < 500, () => false).then((ok) => {
        if (!ok) throw Object.assign(new Error('電波が届いていません'), { net: true });
        return true;
      });

    // その字幕の住所をもらう。まだ無ければ、だんだん強い頼み方に変えていく
    async function files(t) {
      const m = movie();
      const have = () => {
        const x = lists.get(m);
        const o = x && x.list.get(t.tid);
        return o && Object.keys(o.files).length ? o.files : null;
      };
      const look = () => {
        pull(false);
        return have();
      };
      if (have() || look()) return have();
      // 1) 画面の字幕は変えずに、その言葉だけ読み込んでもらう
      await L.later('load', 12000, t.tid).catch((e) => (L.why = String(e.message)));
      if (await until(look, 2500, 250)) return have();
      if (movie() !== m) throw new Error('作品が変わりました');
      // 電波が切れているときに 2) をすると、Netflix は再生ごとエラーで閉じ、4) は「つながりません」で止まる
      await alive();
      // 2) 画面の字幕をいったん切り替えて読み込ませ、すぐ戻す
      if (L.ask('swap', t.tid)) {
        const ok = await until(look, 8000, 250);
        setTimeout(() => L.ask('swapBack'), 300);
        if (ok) return have();
      }
      // 3) プレーヤーの中を歩いて探す
      pull(true);
      if (have()) return have();
      // 4) はじめから全部の言葉をもらう形で、1回だけ開き直す
      await alive();
      let once = true;
      try {
        once = !sessionStorage.getItem(RETRY + m);
        sessionStorage.setItem(RETRY + m, '1');
      } catch (e) {
        once = false;
      }
      if (once && id() === m && L.ask('askAll')) {
        location.reload();
        await new Promise(() => {});
      }
      throw new Error('Netflix から字幕を受け取れませんでした');
    }
    async function read(t, f) {
      const names = Object.keys(f).sort((a, b) => (ORDER.indexOf(a) + 1 || 9) - (ORDER.indexOf(b) + 1 || 9));
      let best = null;
      let err;
      for (const k of names) {
        // 日本語は、形式によって行が欠けていることがある。2つの形式を見比べて、多いほうを使う
        if (best && !(/^ja/.test(t.lang) && k === 'imsc1.1')) continue;
        try {
          const c = parse(await L.texts(f[k]));
          if (c.length && (!best || c.length > best.length * 1.1)) best = c;
        } catch (e) {
          err = e;
        }
      }
      if (!best) throw err || new Error('字幕の中身が空でした');
      return { cues: best };
    }
    function get(t) {
      const k = movie() + '\t' + t.tid;
      if (!ready.has(k)) {
        line = line.catch(() => {}).then(() => files(t));
        const p = line.then((f) => read(t, f));
        ready.set(k, p);
        p.catch(() => ready.delete(k));
      }
      return ready.get(k);
    }

    const audioNow = () => {
      if (!audios || !audios.length) audios = L.ask('audioList');
      return (audios || []).map((a) => ({ ...a, on: !!st && a.id === st.audio }));
    };
    const SKIP = [
      ['player-skip-intro', 'イントロを飛ばす'],
      ['player-skip-recap', 'あらすじを飛ばす'],
      ['player-skip-preplay', '飛ばす'],
      ['next-episode-seamless-button', '次の話へ'],
      ['next-episode-seamless-button-draining', '次の話へ'],
      ['watch-credits-seamless-button', 'クレジットを見る'],
      ['interrupt-autoplay-continue', '続けて見る'],
    ];

    return {
      key: 'netflix',
      name: 'Netflix',
      home: 'https://www.netflix.com/browse',
      link: (x) => location.origin + '/watch/' + x, // 次の話へ移る瞬間は、住所だけ先に変わっている
      id,
      video,
      step,
      ad: () => !!(st && st.ad) || seen(q('[data-uia^="ads-info"]')),
      modal: () => qa('[role="dialog"], [data-uia*="pin-entry"]').some(seen),
      error() {
        const e = qa('.nfp-fatal-error-view, [data-uia="error-page-container"], [data-uia="nfplayer-error"]').find(seen);
        if (!e) return null;
        const s = text(e);
        const code = (/\b[A-Z]{1,4}-?\d{3,5}(?:-[A-Z0-9]+)*\b/.exec(s) || [''])[0];
        const tip = /^S73(51|61)/.test(code) ? 'このアプリの部品では再生が始まりませんでした。記録をもとに直します。' : '帯の「更新」でだめなら、「設定と使い方」の「ログインからやり直す」で Netflix を選んでみてください。';
        return { code, text: s.slice(0, 240), tip };
      },
      // 見終わったあとの、次の作品をすすめる画面
      over: () => !!(st && st.ended) || seen(q('[data-uia="postplay-background"], .postplay, [data-uia="promoted-video-actions"]')),
      css: '.player-timedtext{visibility:hidden!important;opacity:0!important}',
      stage: () => null,
      reset() {
        was = st ? st.id : '';
        line = Promise.resolve();
        st = null;
        at = 0;
        off = 0;
        audios = null;
        name = null;
        ready = new Map();
      },
      // 住所だけ先に次の話へ変わり、前の話のプレーヤーがまだ残っているあいだは待つ
      auto: () => (st && st.id && (st.id === id() || st.id !== was) ? true : null),
      orig() {
        const xs = audioNow().filter((a) => !a.assist);
        const o = xs.find((a) => a.orig) || xs.find((a) => a.on);
        return o ? o.lang : '';
      },
      tracks() {
        let x = lists.get(movie());
        if (!x || !x.list.size) {
          pull(false);
          x = lists.get(movie());
        }
        if (!x || !x.list.size) return null;
        const names = {};
        return [...x.list.values()].map((t) => {
          let label = (t.label || root.FutaUI.names.long(t.lang)) + (t.cc && !/CC|字幕ガイド/.test(t.label) ? '[CC]' : '');
          names[label] = (names[label] || 0) + 1;
          if (names[label] > 1) label += ' ' + names[label];
          return { id: t.tid, lang: t.lang, label, cc: t.cc, auto: false, get: () => get(t) };
        });
      },
      audio: () => audioNow().map((a) => ({ ...a, set: () => L.ask('audio', a.id) })),
      title() {
        if (!name || !name.title) name = L.ask('title') || name;
        if (name && name.title) return name;
        const e = q('[data-uia="video-title"]');
        if (e) {
          const h = q('h4', e);
          const s = qa('span', e).map(text).filter(Boolean);
          if (h || s.length) return { title: h ? text(h) : s[0] || text(e), part: (h ? s : s.slice(1)).join(' ') };
          if (text(e)) return { title: text(e), part: '' };
        }
        return { title: '', part: '' };
      },
      clock() {
        const v = video();
        const x = lists.get(movie());
        return { off, dur: (st && st.d / 1000) || (x && x.len / 1000) || (v && v.duration) || 0 };
      },
      seek: (t) => L.ask('seek', t * 1000),
      play: () => L.ask('play'),
      pause: () => L.ask('pause'),
      rate: (r) => L.ask('rate', r),
      extra() {
        const out = [];
        for (const [k, label] of SKIP) {
          const e = q('[data-uia="' + k + '"]');
          if (e && seen(e) && !out.some((x) => x.label === label)) out.push({ label, run: () => press(e) });
        }
        return out;
      },
      leave: () => 'back',
      diag() {
        const x = lists.get(movie());
        const xs = x ? [...x.list.values()] : [];
        return { プレーヤー: st ? st.sid : 'なし', 作品: !!movie(), 一覧: xs.length + '本', 住所あり: xs.filter((t) => Object.keys(t.files).length).map((t) => t.lang + (t.cc ? '(CC)' : '')).join(' '), ずれ: off.toFixed(2) + '秒', 音声: st && st.audio };
      },
    };
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
