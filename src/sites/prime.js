// つなぎ役: Amazon プライム・ビデオ(作品のページの上に、プレーヤーがかぶさって開く)
// 広告が入ると動画の時刻と字幕ファイルの時刻がずれる。画面に出ている字幕と同じ文を字幕ファイルから探し、ずれを割り出す。
(function (root) {
  'use strict';
  root.FutaSites.prime = function (L) {
    const { q, qa, seen, text, press, parse, until } = root.FutaKit;
    const SDK = 'atvwebplayersdk-';
    // 部品の名前は、古い画面ではクラス、新しい画面では id に付いている
    const part = (...n) => n.map((x) => '.' + SDK + x + ',#' + SDK + x).join(',');
    const CAPS = 'atvwebplayersdk_html5_previous_captions';
    const BOX = '.' + SDK + 'player-container[aria-label="Web Player"] > div'; // 新しい画面では、1つめが操作部の包み、2つめがあれば確認やエラーの窓

    const res = new Map(); // 作品の番号 → 字幕の一覧・長さ・音声
    let ready = new Map();
    let index = new Map(); // 文 → 字幕ファイルでの時刻 [{ s, e }]
    let now = null; // いま流れている作品
    let off = 0;
    let sure = false; // ずれが分かったか
    let far = false; // 大きく移った
    let doubt = false; // 大きく移ったので、いまのずれのままでよいか確かめたい
    let marks = [];
    let lastText = null; // 前に見えた文(null はまだ何も見ていない)
    let since = 0;
    let wasAd = false;
    let sought = 0;
    let lastT = 0;
    let lastAt = 0;
    let watched = null; // 見張っている、元の字幕の箱
    let asked = new Set();
    const bare = new Set(); // 字幕が1つも無いと分かった作品
    let gone = 0;

    const lang0 = (l) => (l || '').toLowerCase().split('-')[0];
    // サイトの字幕が出ていないと、ずれを割り出せない。はじめは英語。その言葉の字幕が無い作品では、ある言葉に替えておく。サイトが出す言葉を返す
    function caps(list) {
      try {
        const c = JSON.parse(localStorage.getItem(CAPS) || 'null');
        const has = (l) => list.find((t) => lang0(t.lang) === l);
        if (c && (!list.length || has(lang0(c.language)))) return lang0(c.language);
        const t = has('en') || has('ja') || list[0];
        localStorage.setItem(CAPS, JSON.stringify({ language: t ? t.lang : 'en', type: 'Subtitle', subtype: 'Dialog' }));
        return lang0(t && t.lang);
      } catch (e) {}
    }
    caps([]);

    const rays = []; // 公式の出演者の一覧(届いた順)
    L.hear((m) => {
      if (m.k === 'xray') {
        rays.push(m);
        if (rays.length > 4) rays.shift();
        return;
      }
      if (m.k !== 'subs' || !Array.isArray(m.list)) return;
      if (m.len && m.len < 300000) return; // 予告編
      caps(m.list);
      const o = res.get(m.id);
      res.delete(m.id);
      res.set(m.id, o && !m.list.length ? { ...m, list: o.list } : m);
      if (res.size > 8) res.delete(res.keys().next().value);
    });

    const urlId = () => (/\/(?:detail|dp)\/([A-Z0-9]{10,30})/i.exec(location.pathname) || [])[1] || '';
    const near = (v, r) => r.len && Math.abs(v.duration * 1000 - r.len) <= 3000;
    function find() {
      const vs = qa('video').filter((v) => !v.classList.contains('tst-video-overlay-player-html5') && (v.currentSrc || v.srcObject || v.readyState > 0) && v.duration > 0 && seen(v));
      const all = [...res.values()].reverse();
      for (const v of vs) {
        const r = all.find((x) => near(v, x));
        if (r) return { v, r };
      }
      // 広告が埋めこまれていると、動画の長さは本編より長い
      const v = vs.filter((x) => x.duration >= 300 || x.duration === Infinity).sort((a, b) => b.duration - a.duration)[0];
      if (!v) return null;
      // パソコンでは、ふつうの買い物のページも通る。商品の動画を作品とまちがえないように、プレーヤーの部品があるときだけ
      if (!all.length && !q('[class*="' + SDK + '"],[id^="' + SDK + '"]')) return null;
      const r = all.find((x) => x.id === urlId()) || all.filter((x) => x.len && v.duration * 1000 > x.len && v.duration * 1000 - x.len < 1500000)[0] || (now && now.r) || all[0] || null;
      return { v, r };
    }

    // iPhone の部品では、動画の時刻がどこから数えた物かを、サイトがここに書いている
    const zero = (v) => {
      try {
        const d = v.getStartDate ? +v.getStartDate() : 0;
        return Math.abs(d) < 1e8 ? d / 1000 : 0;
      } catch (e) {
        return 0;
      }
    };
    const plain = (s) => s.toLowerCase().replace(/<[^>]*>/g, '').replace(/&[a-z]+;/g, '').replace(/[\s\p{P}\p{S}]/gu, '');
    function addIndex(cues) {
      const put = (k, c) => {
        if (k.length < 2) return;
        if (!index.has(k)) index.set(k, []);
        const l = index.get(k);
        if (!l.some((x) => Math.abs(x.s - c.s) < 0.05)) l.push(c);
      };
      cues.forEach((c) => {
        put(plain(c.t), c);
        const ls = c.t.split('\n');
        if (ls.length > 1) put(plain(ls[0]), c);
      });
    }
    // 画面に出ている1枚(文と、動画の時刻での始まり)
    function shown(v) {
      for (const t of v.textTracks || []) {
        if (t.mode === 'disabled' || !t.activeCues) continue;
        const c = [...t.activeCues].filter((x) => x.text);
        if (c.length) return { key: c.map((x) => plain(x.text)).join(''), keys: c.map((x) => plain(x.text)), s: c[0].startTime, fine: true };
      }
      const e = q(part('captions-text')) || q(part('captions-overlay'));
      const s = e ? plain(e.textContent || '') : '';
      return s ? { key: s, keys: [s], s: v.currentTime, fine: false } : null;
    }
    // 動画の時刻が、ふつうに進んだ以上に動いていたら、移動があったと考える。動いた秒数を返す
    function moved(v) {
      const t = v.currentTime;
      const n = performance.now();
      const d = Math.abs(t - lastT - ((v.paused ? 0 : n - lastAt) / 1000) * (v.playbackRate || 1));
      lastT = t;
      lastAt = n;
      if (d > 1) sought = n;
      return d;
    }
    function align(v) {
      const c = shown(v);
      const k = c ? c.key : '';
      let hit = null;
      if (c) for (const x of [c.key, ...c.keys]) if (index.has(x)) hit = hit || index.get(x);
      if (doubt && hit && k.length > 5) {
        const t = v.currentTime + off;
        if (hit.some((x) => t > x.s - 0.4 && t < x.e + 0.4)) {
          doubt = false;
          sure = true;
          lastText = k;
          since = performance.now();
          return;
        }
      }
      if (k === lastText || (!c && lastText === null)) return;
      if (moved(v) > 20) far = true;
      // 見はじめたときにもう出ていた文は、いつ始まったのか分からないので、時刻合わせには使わない
      const first = lastText === null;
      lastText = k;
      if (c) since = performance.now();
      if (!c || (!c.fine && (first || performance.now() - sought < 1500))) return;
      if (!hit) return;
      // 同じ文が何度も出てくるときは、いまのずれにいちばん近いものを選ぶ
      const d = hit.map((x) => x.s - c.s).sort((a, b) => Math.abs(a - off) - Math.abs(b - off))[0];
      if (sure && Math.abs(d - off) > 1500) return;
      if (!sure && hit.length > 1 && Math.abs(d - off) > 600) return;
      marks.push(d);
      if (marks.length > 7) marks.shift();
      // 画面に字が出るのは、いつも本当の時刻より少しだけ遅い。近い値の中で、いちばん早かったものが正しい値に近い
      const mid = [...marks].sort((a, b) => a - b)[marks.length >> 1];
      const m = Math.max(...marks.filter((x) => Math.abs(x - mid) < 0.6));
      const rough = c.fine ? 0.05 : 0.12;
      if (!sure) {
        // 短い相づちだけで決めない。長めの文か、2回つづけて同じずれのときに決める
        const two = marks.length > 1 && Math.abs(marks[marks.length - 2] - d) < 0.5;
        if (c.key.length < 12 && !two) return;
        off = d;
        marks = [d];
        sure = true;
        doubt = false;
      } else if (Math.abs(d - off) > 1.5) {
        // 大きく変わったときは、2回つづけて同じずれなら信じる
        if (marks.length > 1 && Math.abs(marks[marks.length - 2] - d) < 0.5) {
          off = d;
          marks = [d];
        }
      } else if (Math.abs(m - off) > rough && Math.abs(m - off) < 1.5 && (c.fine || marks.length > 2)) off = m;
    }
    const lose = () => {
      sure = false;
      marks = [];
      lastText = null;
    };
    // 元の字幕が出た瞬間をとらえる
    const eye = new MutationObserver(() => now && !ad() && align(now.v));
    function look() {
      const e = q(part('captions-overlay')) || (q(part('captions-text')) || {}).parentElement || null;
      if (e === watched) return;
      eye.disconnect();
      watched = e;
      if (e) eye.observe(e, { childList: true, subtree: true, characterData: true });
    }

    const AD = part('ad-timer', 'ad-timer-ad-text', 'ad-timer-countdown', 'ad-timer-remaining-time', 'ad-timer-text', 'ad-resume-message', 'go-ad-free-button', 'skip-ad-button');
    const ad = () => qa(AD).some(seen);

    function step() {
      const f = find();
      if (!f) {
        // 広告の前後や読み込み中は、少しのあいだ見えなくなる
        if (now && ++gone > 14) now = null;
        return;
      }
      gone = 0;
      const key = f.r ? f.r.id : urlId() || 'pv';
      if (!now || now.key !== key) {
        now = { key, r: f.r, v: f.v };
        ready = new Map();
        index = new Map();
        off = 0;
        sure = false;
        doubt = false;
        far = false;
        marks = [];
        lastText = null;
        since = 0;
        lastT = f.v.currentTime;
        lastAt = performance.now();
      }
      now.v = f.v;
      now.r = f.r || now.r;
      if (now.r && !now.r.list.length && !asked.has(key)) {
        asked.add(key);
        const id = key;
        // 頼み直して、返事が来たのに少し待っても一覧が空なら、字幕の無い作品
        L.later('again', 15000, id).then(() => setTimeout(() => bare.add(id), 3000), (e) => (L.why = String(e.message)));
      }
      if (now.r && !sure && !near(f.v, now.r)) {
        // こちらで選んだ言葉と違っても、サイトが出している字幕は読んでおく(ずれは、その文から割り出す)
        const l = caps(now.r.list);
        const n = now;
        // 電波のせいで取れなかったら、5秒おいてもう一度
        if (l !== n.eye) n.r.list.filter((t) => lang0(t.lang) === l).forEach((t) => get(t).catch((e) => e.net && setTimeout(() => (n.eye = null), 5000)));
        n.eye = l;
      }
      look();
      if (moved(f.v) > 20) far = true;
      if (ad()) {
        wasAd = true;
        return;
      }
      if (now.r && near(f.v, now.r)) {
        // 動画の長さが本編と同じ=広告が埋めこまれていない。はじめから時刻は合っている
        if (!sure) {
          off = zero(f.v);
          sure = true;
        }
      } else if (wasAd || (far && sure)) {
        // 広告のあとや、大きく移ったあとは、ずれが変わることがある。確かめられるまでは、サイトの字幕にまかせる
        doubt = sure && !wasAd;
        lose();
      }
      wasAd = false;
      far = false;
      align(f.v);
    }

    function get(t) {
      if (!ready.has(t.url)) {
        const r = now && now.r;
        const p = L.text(t.url).then((s) => {
          const cues = parse(s);
          if (!cues.length) throw new Error('字幕の中身が空でした');
          if (now && now.r === r) addIndex(cues);
          return { cues };
        });
        ready.set(t.url, p);
        p.catch(() => ready.delete(t.url));
      }
      return ready.get(t.url);
    }

    /* 声(吹替と原語)の切り替えは、プレーヤーの部品を押して行う */
    const audioNow = () => {
      const v = now && now.v;
      const on = v && v.audioTracks ? [...v.audioTracks].find((x) => x.enabled) : null;
      let saved = null;
      try {
        saved = JSON.parse(localStorage.getItem('websdk_previous_audio_track') || 'null');
      } catch (e) {}
      const xs = ((now && now.r && now.r.audio) || []).filter((a) => !/descr/i.test(a.sub + a.id));
      const mine = saved && xs.find((a) => a.id === saved.id);
      const lang = on ? on.language : mine ? mine.lang : '';
      const hit = mine || xs.find((a) => lang && a.lang.toLowerCase().split('-')[0] === lang.toLowerCase().split('-')[0]) || xs.find((a) => now && a.id === now.r.def);
      return xs.map((a) => ({ ...a, on: a === hit }));
    };
    // 新しい画面の操作部は、動きがあったときだけ部品がある。動いたことにして出してもらう
    const wake = () => [1, 2].forEach((n) => q(BOX) && q(BOX).dispatchEvent(new MouseEvent('mousemove', { bubbles: true, movementX: n })));
    const hit = (...n) => press(q(part(...n)));
    async function setAudio(a) {
      const opt = () => qa(part('audiotrackoption-container', 'audiotrackoption-text') + ',#' + SDK + 'audio-menu [role^="menuitem"],#' + SDK + 'audio-menu label').find((e) => text(e).startsWith(a.label));
      if (!opt() && !hit('audio-button', 'subtitleaudiomenu-button')) {
        // 新しい画面では、声は「設定」の中にある
        wake();
        if (await until(() => hit('settings-button'), 1500, 50)) await until(() => hit('audio-button'), 1500, 50);
      }
      const e = await until(opt, 2500);
      const ok = e ? press(e) : false;
      setTimeout(() => {
        if (seen(q(part('audio-menu', 'subtitleandaudiomenu-container')))) press(q(part('settings-button')) || q(part('audio-button', 'subtitleaudiomenu-button')));
      }, 400);
      return ok;
    }

    let page = null;
    return {
      key: 'prime',
      name: 'プライム・ビデオ',
      home: 'https://www.amazon.co.jp/gp/video/storefront',
      id: () => (now ? now.key : ''),
      // その話だけを開く住所。続けて次の話へ進んでも、ページの住所は前の話のままのことがあるので、作品の番号から作る。
      // サイトの「話ごとの再生」が使う短い番号は、長い番号の頭に 1 を付けて36進数に直したもの
      link(id) {
        const g = /\.gti\.([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i.exec(id || '');
        const p = location.pathname;
        return location.origin + (g ? p.replace(/(\/detail\/)[^/]+/, (s, a) => a + '0' + BigInt('0x1' + g[1].replace(/-/g, '')).toString(36).toUpperCase()) : p);
      },
      video: () => (now ? now.v : null),
      step,
      ad,
      modal: () => qa(part('are-you-still-watching-modal', 'pin-modal') + ',' + BOX + ' + div h2').some(seen),
      error() {
        const e = qa(part('video-unavailable-error', 'player-stuck-streaming-delay-error', 'player-stuck-network-issue-error')).find(seen);
        if (!e) return null;
        const s = text((e.parentElement && e.parentElement.parentElement) || e);
        return { code: (now && now.r && now.r.bad) || (/\b\d{4}\b/.exec(s) || [''])[0], text: s.slice(0, 240), tip: '帯の「更新」でだめなら、「設定と使い方」でプライムの入口を変えてみてください。' };
      },
      over: () => seen(q(part('recapslate-overlay'))),
      css: '.' + SDK + 'captions-overlay,.' + SDK + 'captions-text,#' + SDK + 'captions-overlay{opacity:0!important}video::cue{color:transparent!important;background:transparent!important;text-shadow:none!important}video::-webkit-media-text-track-container{opacity:0!important}',
      stage: () => null,
      reset() {
        page = null;
      },
      // 生中継(長さが決まっておらず、字幕の一覧も無い)は、ふつうに見てもらう
      auto: () => (now ? !!now.r || now.v.duration !== Infinity : null),
      // 公式の出演者の一覧(届いていれば)。list=「俳優: 役名」、at(秒)=そのとき画面にいる人の役名
      people() {
        const id = now && now.r && now.r.id;
        const x = rays.find((m) => id && m.q.includes(id)) || (rays.length === 1 && res.size < 2 ? rays[0] : null);
        if (!x || !Object.keys(x.who).length) return null;
        const role = (i) => (x.who[i] ? x.who[i][1] || x.who[i][0] : '');
        return {
          list: Object.values(x.who).map(([a, r]) => a + (r ? ': ' + r : '')).slice(0, 80),
          at(t) {
            let p = null;
            for (const o of x.on) {
              if (o[0] > t * 1000) break;
              p = o;
            }
            return p ? [...new Set(p[1].map(role))].filter(Boolean).join(', ') : '';
          },
        };
      },
      // もとの言葉は書いていないので、入っている声から考える(韓国語と日本語だけなら韓国作品)。
      // 英語の吹替が付いた日本のアニメを、洋画の吹替と取りちがえないように、作品のページにある分類も見る
      orig() {
        const xs = audioNow();
        if (xs.some((a) => lang0(a.lang) === 'ja') && qa('[data-testid*="genre" i]').some((e) => /アニメ/.test(e.textContent))) return 'ja';
        const has = (l) => xs.find((a) => lang0(a.lang) === l);
        const on = xs.find((a) => a.on);
        if (on && lang0(on.lang) !== 'ja') return on.lang;
        const o = has('en') || xs.find((a) => lang0(a.lang) !== 'ja') || on;
        return o ? o.lang : '';
      },
      tracks() {
        const r = now && now.r;
        if (!r || !r.list.length) return r && bare.has(now.key) ? [] : null;
        const names = {};
        return r.list.map((t) => {
          let label = (t.label || root.FutaUI.names.long(t.lang)) + (t.cc && !/CC|SDH/.test(t.label) ? '[CC]' : '');
          names[label] = (names[label] || 0) + 1;
          if (names[label] > 1) label += ' ' + names[label];
          return { id: t.lang + (t.cc ? '/cc' : '') + (names[label] > 1 ? names[label] : ''), lang: t.lang, label, cc: t.cc, auto: false, get: () => get(t) };
        });
      },
      audio: () => audioNow().map((a) => ({ ...a, orig: false, set: () => setAudio(a) })),
      title() {
        const t = text(q(part('title-text')));
        if (t) return { title: t, part: text(q(part('episode-info', 'subtitle-text'))) };
        if (!page && now) page = L.ask('page', now.key) || L.ask('page', urlId());
        if (page && page.title) return page;
        const d = document.title.replace(/^Amazon\.co\.jp[:：]\s*/, '').replace(/\s*[|｜を].*$/, '').replace(/^Prime Video[:：]\s*/, '');
        return { title: d, part: '' };
      },
      // ok が false のあいだは、こちらの字幕を出さず、サイトの字幕を見せておく
      clock() {
        const v = now && now.v;
        const r = now && now.r;
        return { off, dur: (r && r.len / 1000) || (v && v.duration) || 0, ok: sure, idle: since ? 0 : 1 };
      },
      // ずれが分からないまま長くたったとき(字幕が切ってあるなど)は、ずれ無しとみなす
      assume() {
        if (sure) return;
        sure = true;
        marks = [];
      },
      seek(t) {
        const v = now && now.v;
        if (!v) return;
        sought = performance.now();
        v.currentTime = Math.max(0, t - off);
      },
      play: () => now && now.v.play().catch(() => press(q(part('play-pause-button', 'playpause-button')))),
      pause: () => now && now.v.pause(),
      rate(r) {
        if (now) now.v.playbackRate = r;
      },
      extra() {
        const out = [];
        const add = (e, label) => e && seen(e) && !out.some((x) => x.label === label) && out.push({ label, run: () => press(e) });
        const s = q(part('skipelement-button')) || qa(BOX + ' button').find((e) => seen(e) && /^skip (intro|recap)$|(イントロ|オープニング|あらすじ).*スキップ/i.test(text(e)));
        add(s, /あらすじ|recap/i.test(text(s)) ? 'あらすじを飛ばす' : 'イントロを飛ばす');
        add(q(part('nextupcard-button', 'next-up-button')), '次の話へ');
        add(q(part('watch-credits-button')), 'クレジットを見る');
        return out;
      },
      leave() {
        const shut = () => press(q(part('close-player-button', 'playerclose-button') + ',.' + SDK + 'closebutton-wrapper button'));
        return shut() || (wake(), shut()) ? 'done' : 'back';
      },
      diag() {
        const v = now && now.v;
        const r = now && now.r;
        return { 作品: !!now, 一覧: r ? r.list.length + '本' : 'なし', 長さ: r ? Math.round(r.len / 1000) + '秒(動画 ' + Math.round((v && v.duration) || 0) + '秒)' : '', ずれ: (sure ? '' : '未定 ') + off.toFixed(2) + '秒', 画面の字幕: v ? [...v.textTracks].filter((t) => t.mode !== 'disabled').map((t) => t.label + ':' + t.mode + ':' + (t.cues ? t.cues.length : '-')).join(' ') : '', 出演者: rays.map((x) => Object.keys(x.who).length + '人・' + x.on.length + '回・' + x.size + '字').join(' ') || 'なし', 理由: r && r.bad };
      },
    };
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
