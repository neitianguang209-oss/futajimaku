// ホーム: サービスを選ぶ・探す・続きから見る・保存した表現を見返す。
// 専用アプリの中でも、パソコン版(Chrome の拡張機能)でも、ふつうのブラウザでも同じページ(ブラウザでは、保存した表現だけが使える)。
(function () {
  'use strict';
  const SB = 'https://gzayrjlhruhvklsidraw.supabase.co';
  const PK = 'sb_publishable_-sNQxpwsU7JxhPF9S2vn5A_-CCTqQZL'; // 公開してよいキー(合言葉が無ければ何も読めない)
  const IPA = 'https://github.com/neitianguang209-oss/futajimaku/releases/download/ios/futajimaku.ipa';
  const NAMES = { youtube: 'YouTube', netflix: 'Netflix', prime: 'プライム' };
  const port = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.futaHome;
  const native = (name, body) => (port ? port.postMessage({ name, body: body || null }) : Promise.reject(new Error('専用アプリの中で使えます')));
  const pc = !!(port && port.pc); // パソコン版が入っているブラウザ(受け口は pc/home-page.js)
  // まだ入っていないパソコン(iPad は、パソコンの Mac と名乗る)
  const desk = !port && !/iPhone|iPad|Android|Mobile/.test(navigator.userAgent) && !(/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  if (pc || desk) document.documentElement.dataset.pc = '';
  const YT = pc || desk ? 'https://www.youtube.com/' : 'https://m.youtube.com/';

  const store = {
    get(k, d) {
      try {
        const v = localStorage.getItem('futajimaku:' + k);
        return v === null ? d : JSON.parse(v);
      } catch (e) {
        return d;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem('futajimaku:' + k, JSON.stringify(v));
      } catch (e) {}
    },
  };

  let info = null; // アプリからの知らせ(ブラウザでは null)
  let words = store.get('words', []);
  let cloud = store.get('watch', []);
  let shows = store.get('shows', []); // みるもの(映画・ドラマ・アニメのリスト)の、まだ見終わっていない作品
  let tab = ''; // 'watching'=視聴中・'want'=気になる
  let many = 6;
  let known = false; // 「覚えた」のほうを見ているか
  let mask = store.get('mask', false);
  let max = 30;
  let loaded = false;
  let fail = '';
  const opened = new Set();

  /* ---------- 部品 ---------- */

  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'style') e.style.cssText = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat(3)) if (c !== null && c !== undefined && c !== false) e.append(c);
    return e;
  }
  const PATH = {
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
    gear: '<path d="M4 8h9M17 8h3M4 16h3M11 16h9"/><circle cx="15" cy="8" r="2"/><circle cx="9" cy="16" r="2"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    play: '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>',
    sound: '<path d="M5 9.5v5h3.5L13 18V6L8.5 9.5zM16 9.2a4 4 0 010 5.6"/>',
    link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
  };
  function icon(n, s) {
    const t = document.createElement('template');
    t.innerHTML = '<svg viewBox="0 0 24 24" width="' + (s || 22) + '" height="' + (s || 22) + '" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + PATH[n] + '</svg>';
    return t.content.firstChild;
  }
  const ib = (n, label, on, cls) => h('button', { class: 'ib ' + (cls || ''), type: 'button', 'aria-label': label, onclick: on }, icon(n));

  let toastT = 0;
  function toast(text, undo) {
    document.querySelectorAll('.toast').forEach((x) => x.remove());
    const e = h('div', { class: 'toast', role: 'status' }, h('span', null, text), undo && h('button', { type: 'button', onclick: () => (e.remove(), undo()) }, '元に戻す'));
    document.body.append(e);
    clearTimeout(toastT);
    toastT = setTimeout(() => e.remove(), undo ? 6000 : 2600);
  }
  const say = (e) => toast(/[ぁ-ん一-龠]/.test((e && e.message) || '') ? e.message : 'うまくいきませんでした');

  /* ---------- 裏側 ---------- */

  const key = () => window.Aikotoba.get();
  async function api(action, args) {
    let r;
    try {
      r = await fetch(SB + '/rest/v1/rpc/futa_api', { method: 'POST', headers: { apikey: PK, Authorization: 'Bearer ' + PK, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_key: key(), p_action: action, p_args: args || {} }), signal: AbortSignal.timeout(15000) });
    } catch (e) {
      throw new Error('つながりませんでした');
    }
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(/bad key/.test((j && j.message) || '') ? '合言葉が古くなっています' : 'いまは保存先につながりません');
    return j;
  }
  // 手元で変えた分は、順に送る
  let edits = 0;
  let sending = Promise.resolve();
  function send(action, args) {
    edits++;
    const p = sending.then(() => api(action, args));
    sending = p.catch(() => {});
    return p;
  }
  async function pull() {
    if (!key()) return;
    try {
      let j, n;
      do {
        n = edits;
        await sending;
        j = await api('load');
      } while (n !== edits); // 読み込みのあいだに変えたら、届いた一覧はもう古いので読み直す
      words = j.words || [];
      cloud = j.watch || [];
      store.set('words', words);
      store.set('watch', cloud);
      shows = j.shows || [];
      store.set('shows', shows);
      loaded = true;
      fail = '';
    } catch (e) {
      fail = e.message;
    }
    paint();
  }

  /* ---------- 開く ---------- */

  const FIND = {
    youtube: (q) => YT + 'results?search_query=' + q,
    netflix: (q) => 'https://www.netflix.com/search?q=' + q,
    prime: (q) => (info && info.primeOther ? 'https://www.primevideo.com/search/?phrase=' + q : 'https://www.amazon.co.jp/s?i=instant-video&k=' + q),
  };
  function go(service, url) {
    store.set('last', service);
    if (!port) return void window.open(url || FIND[service](''), '_blank', 'noopener');
    native('open', { service, ...(url ? { url } : {}) }).catch(say);
  }
  function sceneUrl(x, t) {
    const s = Math.max(0, Math.floor(t || 0));
    if (x.service === 'youtube') return YT + 'watch?v=' + encodeURIComponent(x.video) + (s > 5 ? '&t=' + s + 's' : '');
    if (x.service === 'netflix') return 'https://www.netflix.com/watch/' + encodeURIComponent(x.video) + (s ? '?t=' + s : '');
    const u = new URL(x.url);
    u.searchParams.set('autoplay', '1');
    if (s) u.searchParams.set('t', String(s));
    return u.href;
  }

  /* ---------- 画面 ---------- */

  const box = document.getElementById('app');
  box.className = 'main';
  const q = h('input', { type: 'search', placeholder: '作品・動画を探す', enterkeyhint: 'search', autocomplete: 'off', autocapitalize: 'off', 'aria-label': '作品・動画を探す', oninput: () => paintSites() });
  const clear = ib('close', '消す', () => {
    q.value = '';
    paintSites();
    q.focus();
  });
  const find = h('form', { class: 'find', role: 'search', onsubmit: (e) => {
    e.preventDefault();
    q.blur();
    const s = q.value.trim();
    const last = store.get('last', 'youtube');
    if (s) go(last, FIND[last](encodeURIComponent(s)));
  } }, icon('search', 20), q, clear);
  const sites = h('div', { class: 'sites' });
  const clip = h('div');
  const setup = h('section');
  const cont = h('section', { class: 'half' });
  const list = h('section');
  const shelf = h('section');
  box.append(h('header', { class: 'top' }, h('h1', null, 'ふたじまく'), ib('gear', '設定と使い方', () => openSheet())), find, sites, clip, setup, cont, shelf, list);

  function paintSites() {
    const s = q.value.trim();
    clear.style.visibility = q.value ? '' : 'hidden';
    sites.replaceChildren(
      ...Object.keys(NAMES).map((k) =>
        h('button', { class: 'site ' + k, type: 'button', 'aria-label': NAMES[k] + (s ? 'で探す' : 'を開く'), onclick: () => go(k, s ? FIND[k](encodeURIComponent(s)) : port ? null : { youtube: YT, netflix: 'https://www.netflix.com/browse', prime: 'https://www.amazon.co.jp/gp/video/storefront' }[k]) },
          h('span', { class: 'tile' }, k === 'youtube' ? icon('play', 24) : k === 'netflix' ? 'N' : 'P'),
          h('span', null, NAMES[k], h('small', null, s ? 'で探す' : '開く'))),
      ),
    );
    clip.replaceChildren(info && info.clip && !s ? h('button', { class: 'clip', type: 'button', onclick: () => native('clip').then((ok) => ok || toast('コピーした中に、開ける動画のリンクがありません'), say) }, icon('link', 18), 'コピーした動画のリンクを開く') : '');
  }

  /* ---------- パソコン ---------- */

  const zip = (label) => h('a', { class: 'btn main', href: 'pc.zip', download: 'futajimaku-pc.zip' }, label);
  const copy = (text) => h('button', { class: 'btn small', type: 'button', onclick: () => navigator.clipboard.writeText(text).then(() => toast('コピーしました'), say) }, '「' + text + '」をコピー');
  const SETUP = [
    ['1. ファイルを保存して、開いておく', 'zip を右クリックして「すべて展開」。できたフォルダは、消えない所(ドキュメントなど)に置きます。ふたじまくを作ったパソコンでは、保存しなくてかまいません。'],
    ['2. Chrome で拡張機能の画面を開く', '上の住所の欄に chrome://extensions と入れます。'],
    ['3. 右上の「デベロッパー モード」を入れる', 'このあとも、入れたままにします(切ると、ふたじまくも止まります)。'],
    ['4.「パッケージ化されていない拡張機能を読み込む」を押して、フォルダを選ぶ', '展開してできたフォルダを選びます(ふたじまくを作ったパソコンでは、futajimaku フォルダの中の pc)。終わると、このページがひとりでに開きます。'],
  ];
  // 入れたあとの入れ替え。手元のフォルダが新しくなれば、拡張機能は自分で読み直す
  const RENEW = '新しい zip を保存して展開し、中身を、前に選んだフォルダに上書きしてから「新しい中身を確かめる」を押します。';
  let old = false; // 配っている版のほうが新しいか
  const flat = (v) => v.split('.').map((x) => x.padStart(4, '0')).join('');
  async function checkOld() {
    const r = await fetch('pc/manifest.json', { cache: 'no-store' });
    old = r.ok && flat((await r.json()).version) > info.ver;
    paintSetup();
    return old;
  }
  function paintSetup() {
    setup.replaceChildren();
    if (desk) setup.append(h('h2', null, 'パソコンで使う'), h('div', { class: 'card note' }, h('b', null, 'Chrome に入れると、いつもの Netflix・プライム・YouTube に字幕が2つ出ます'), lines(SETUP), h('div', { class: 'row' }, zip('ファイルを保存'), copy('chrome://extensions'))));
    else if (old) setup.append(h('div', { class: 'card note' }, h('b', null, 'パソコン版の新しい版があります'), RENEW, h('div', { class: 'row' }, zip('ファイルを保存'), renew())));
  }
  const renew = () =>
    h('button', { class: 'btn small', type: 'button', onclick: () => native('update').then(async (r) => {
      if (!r.changed && pc && (await checkOld().catch(() => false))) return toast('手元のフォルダは、まだ古いままです');
      toast(r.changed ? '新しくしました' : 'いちばん新しい中身です');
      if (r.changed) setTimeout(() => native('reload').catch(() => {}), 700);
    }, say) }, '新しい中身を確かめる');

  const time = (x) => (typeof x.at === 'number' ? x.at * 1000 : Date.parse(x.updated_at) || 0);
  function watching() {
    const m = new Map();
    for (const x of [...((info && info.watch) || []), ...cloud]) {
      if (!NAMES[x.service] || !x.video) continue;
      const k = x.service + '|' + x.video;
      if (!m.has(k) || time(m.get(k)) < time(x)) m.set(k, x);
    }
    return [...m.values()].filter((x) => x.dur - x.t > Math.max(20, x.dur * 0.05)).sort((a, b) => time(b) - time(a)).slice(0, 8);
  }
  const left = (x) => {
    const m = Math.max(1, Math.round((x.dur - x.t) / 60));
    return 'あと' + (m >= 60 ? Math.floor(m / 60) + '時間' + (m % 60 ? (m % 60) + '分' : '') : m + '分');
  };
  // みるもののリストから、そのまま探して開く。Netflix・プライムで見ると、リストの側にも記録される
  function paintShows() {
    shelf.replaceChildren();
    if (!shows.length || !key()) return;
    const on = shows.filter((x) => x.status === 'watching');
    const want = shows.filter((x) => x.status !== 'watching').sort((a, b) => (b.netflix || b.prime) - (a.netflix || a.prime));
    const now = tab || (on.length ? 'watching' : 'want');
    const xs = now === 'watching' ? on : want;
    const pill = (k, label, n) => h('button', { class: 'pill' + (now === k ? ' on' : ''), type: 'button', 'aria-pressed': now === k ? 'true' : 'false', onclick: () => ((tab = k), (many = 6), paintShows()) }, label + ' ' + n);
    const open = (x) => {
      const last = store.get('last', 'netflix');
      const k = x.netflix ? 'netflix' : x.prime ? 'prime' : last === 'prime' ? 'prime' : 'netflix';
      go(k, FIND[k](encodeURIComponent(x.title)));
    };
    shelf.append(
      h('h2', null, 'みるもの'),
      h('div', { class: 'picks' }, pill('watching', '視聴中', on.length), pill('want', '気になる', want.length)),
      h('div', { class: 'card' },
        xs.slice(0, many).map((x) => {
          const k = x.netflix ? 'netflix' : x.prime ? 'prime' : '';
          return h('div', { class: 'go ' + k },
            h('button', { type: 'button', onclick: () => open(x) },
              h('span', { class: 'tile' }, k === 'netflix' ? 'N' : k === 'prime' ? 'P' : icon('search', 17)),
              h('span', { class: 'tx' }, h('span', { class: 't' }, x.title), h('span', { class: 'p' }, h('span', null, x.note || (k ? '見放題' : 'Netflix で探す'))))));
        }),
        xs.length ? '' : h('div', { class: 'set' }, h('p', null, 'いまはありません')),
        xs.length > many ? h('button', { class: 'more', type: 'button', onclick: () => ((many += 20), paintShows()) }, 'もっと見る') : ''),
    );
  }
  function paintWatch() {
    const xs = watching();
    cont.replaceChildren();
    if (!xs.length) return;
    cont.append(
      h('h2', null, '続きから'),
      h('div', { class: 'card' }, xs.map((x) =>
        h('div', { class: 'go ' + x.service },
          h('button', { type: 'button', onclick: () => go(x.service, sceneUrl(x, x.service === 'youtube' ? x.t - 3 : 0)) },
            h('span', { class: 'tile' }, x.service === 'youtube' ? icon('play', 19) : x.service === 'netflix' ? 'N' : 'P'),
            h('span', { class: 'tx' }, h('span', { class: 't' }, x.title || NAMES[x.service]), h('span', { class: 'p' }, h('span', null, x.part || ''), h('span', null, left(x))), h('span', { class: 'b', style: 'display:block' }, h('i', { style: 'width:' + Math.round((x.t / x.dur) * 100) + '%' })))),
          ib('close', '一覧から消す', () => {
            if (info) info.watch = info.watch.filter((y) => y.service !== x.service || y.video !== x.video);
            cloud = cloud.filter((y) => y.service !== x.service || y.video !== x.video);
            store.set('watch', cloud);
            paintWatch();
            if (port) native('unwatch', { service: x.service, video: x.video }).catch(() => {});
            if (key()) send('unwatch', { service: x.service, video: x.video }).catch(say);
          })))),
    );
  }

  function speak(t, lang) {
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(t);
      u.lang = { en: 'en-US', ko: 'ko-KR', fr: 'fr-FR', es: 'es-ES', de: 'de-DE', zh: 'zh-CN' }[lang] || lang || 'en-US';
      u.rate = 0.9;
      speechSynthesis.speak(u);
    } catch (e) {}
  }
  // 文の中の、押した語の所を太くする
  function bold(line, word) {
    const i = word ? line.toLowerCase().indexOf(word.toLowerCase()) : -1;
    return i < 0 ? [line] : [line.slice(0, i), h('b', null, line.slice(i, i + word.length)), line.slice(i + word.length)];
  }
  const hms = (s) => {
    s = Math.max(0, Math.floor(s || 0));
    const p = (n) => String(n).padStart(2, '0');
    return s >= 3600 ? Math.floor(s / 3600) + ':' + p(Math.floor(s / 60) % 60) + ':' + p(s % 60) : Math.floor(s / 60) + ':' + p(s % 60);
  };
  const same = (x) => words.find((y) => y.id === x.id); // 読み直すと中の物が入れ替わるので、番号で探す
  function put(xs) {
    words = xs;
    store.set('words', words);
    paintWords();
  }
  // 見た目を先に変えてから送る。続けて押した分が全部終わったとき、裏側と食いちがっていたら(届かなかったら)見た目を戻す
  const real = new Map();
  function sync(k, was, v, show, action, args) {
    const r = real.get(k) || { v: was, n: 0 };
    real.set(k, r);
    r.n++;
    show(v);
    send(action, args)
      .then(() => (r.v = v), say)
      .then(() => {
        if (--r.n) return;
        real.delete(k);
        if (r.v !== v) show(r.v);
      });
  }
  function change(x, v) {
    const show = (k) => {
      (same(x) || x).known = k;
      put(words);
    };
    sync('known' + x.id, !v, v, show, 'known', { id: x.id, known: v });
  }
  function wordCard(x) {
    const e = h('div', { class: 'word' + (opened.has(x.id) ? ' open' : '') });
    const main = x.word ? x.base || x.word : x.line;
    const mean = x.word ? x.here || x.mean : '';
    e.append(
      h('div', { class: 'hd' }, h('div', { class: 'w' + (x.word ? '' : ' long') }, main), ib('sound', '聞く', () => speak(x.word ? main + '. ' + x.line : x.line, x.lang))),
      mean ? h('div', { class: 'm ja' }, mean) : '',
      x.note ? h('div', { class: 'n ja' }, x.note) : '',
      x.word && x.line ? h('div', { class: 'l' }, bold(x.line, x.word)) : '',
      x.ja ? h('div', { class: 'j ja' }, x.ja) : '',
      h('div', { class: 'ft' },
        h('button', { class: 'src', type: 'button', onclick: () => go(x.service, sceneUrl(x, x.t - 2)), disabled: !NAMES[x.service] }, NAMES[x.service] ? icon('play', 17) : '', h('span', null, hms(x.t) + '　' + [x.title, x.part].filter(Boolean).join(' '))),
        ib('check', known ? 'まだ覚えていないに戻す' : '覚えた', () => {
          change(x, !x.known);
          if ((same(x) || x).known) toast('「覚えた」に移しました', () => change(x, false));
        }, x.known ? 'lit' : ''),
        ib('trash', '消す', () => {
          const i = words.indexOf(x);
          const show = (on) => {
            if (!on) put(words.filter((y) => y.id !== x.id));
            else if (!same(x)) put([...words.slice(0, i), x, ...words.slice(i)]);
          };
          toast('消しました', () => sync('gone' + x.id, false, true, show, 'restore', { id: x.id }));
          sync('gone' + x.id, true, false, show, 'unsave', { id: x.id });
        })),
    );
    if (mask) e.addEventListener('click', (ev) => {
      if (ev.target.closest('button')) return;
      opened.has(x.id) ? opened.delete(x.id) : opened.add(x.id);
      e.classList.toggle('open');
    });
    return e;
  }
  function paintWords() {
    list.replaceChildren();
    if (!key()) {
      list.append(h('h2', null, 'はじめに'), h('div', { class: 'card note' }, h('b', null, '合言葉を1回だけ入れてください'), '単語の意味・だれのセリフか・やさしい英語・日本語の字幕が無い動画の訳・表現の保存に使います。ほかのアプリと同じ合言葉です。', h('div', null, h('button', { class: 'btn main', type: 'button', onclick: login }, '合言葉を入れる'))));
      return;
    }
    const mine = words.filter((x) => !!x.known === known);
    const n = words.filter((x) => x.known).length;
    list.className = mask ? 'mask' : '';
    list.append(
      h('h2', null, '保存した表現', h('span', null, String(words.length - n)),
        n || known ? h('button', { class: 'pill' + (known ? ' on' : ''), type: 'button', onclick: () => ((known = !known), (max = 30), paintWords()) }, '覚えた ' + n) : '',
        words.length ? h('button', { class: 'pill' + (mask ? ' on' : ''), style: n || known ? 'margin-left:0' : '', type: 'button', onclick: () => ((mask = !mask), opened.clear(), store.set('mask', mask), paintWords()) }, '日本語を隠す') : ''),
      h('div', { class: 'card' },
        mine.length
          ? [...mine.slice(0, max).map(wordCard), mine.length > max ? h('button', { class: 'more', type: 'button', onclick: () => ((max += 60), paintWords()) }, 'もっと見る') : '']
          : h('div', { class: 'note' }, fail && !words.length ? fail : known ? 'まだありません。' : words.length ? '全部覚えました。' : !loaded && !fail ? '読み込んでいます…' : '見ている途中で、字幕の単語を押して ☆ を押すと、ここにたまります。')),
    );
  }
  function paint() {
    paintSites();
    paintSetup();
    paintWatch();
    paintShows();
    paintWords();
  }

  function login() {
    return window.Aikotoba.ask({ app: 'ふたじまく' }).then((k) => {
      if (!k) return;
      toast('入りました');
      pull();
    });
  }
  window.addEventListener('aikotoba', (e) => {
    if (port) native('key', { value: e.detail.key }).catch(() => {});
    paint();
  });

  /* ---------- 設定と使い方 ---------- */

  // 明るさ。受け取れる新しいアプリ(返事に look が入る)ではアプリが、古いアプリとブラウザではこのページが覚える
  const LIGHTS = { '': '自動', light: 'ライト', dark: 'ダーク' };
  const light = () => (info && info.look ? info.look.replace('auto', '') : store.get('light', ''));
  function pickLight(v) {
    window.futaLight(v);
    if (pc || !info || !info.look) store.set('light', v);
    if (!info || !info.look) return;
    info.look = v || 'auto';
    native('look', { style: info.look }).catch(say);
  }
  const SKINS = { '': 'オレンジ', mono: '白黒', forest: 'みどり', pink: 'ピンク', navy: '紺' };
  const skin = () => (document.documentElement.dataset.skin = store.get('skin', ''));
  let sheet = null;
  function closeSheet() {
    if (sheet) sheet.remove();
    sheet = null;
    document.body.classList.remove('lock');
  }
  const set = (title, ...kids) => h('div', { class: 'set' }, h('h3', null, title), ...kids);
  const fine = (t) => h('p', { class: 'fine' }, t);
  function opts(xs, now, pick) {
    const row = h('div', { class: 'row' });
    for (const [v, label] of xs) row.append(h('button', { class: 'btn small' + (v === now ? ' on' : ''), type: 'button', onclick: (e) => ([...row.children].forEach((b) => b.classList.toggle('on', b === e.currentTarget)), pick(v)) }, label));
    return row;
  }
  // [見出し, 説明, パソコンでの見出し, パソコンでの説明]。空の所は、iPhone と同じか、出さない
  const HOW = [
    ['作品を開くだけ', 'いつもどおり作品を選んで再生すると、英語と日本語の字幕が2つ出る画面に自動で変わります。', '', 'いつもの Chrome で作品を選んで再生すると、英語と日本語の字幕が2つ出る画面に自動で変わります。このページから開かなくてもかまいません。'],
    ['', '', '画面いっぱいにする', '右下の全画面のボタンか、キーボードの F を押します。F か Esc で戻ります。'],
    ['', '', 'キーボード', 'スペース=止める・流す、← →=10秒、A と D(↑ ↓)=前の文・次の文、S=もう一度、W=その文だけゆっくり、E=文の説明、J=日本語を隠す・出す、L=字幕の一覧。'],
    ['左の「もう一度」', '1回押すと今の文の頭から。続けて2回押すと1つ前の文。長押しで、やめるまでくり返し。'],
    ['左の「ゆっくり」', 'その文だけを頭からゆっくり流します。終わると、もとの速さに戻ります。'],
    ['右の「調べる」「次へ」', '「調べる」は動画を止めて、その文の意味・熟語・文のつくり・例文を出します。「次へ」は次の文へ。'],
    ['字幕の一覧', '上の帯の横線の絵を押すと、右(たて向きでは下)に、いまの文と前後2行が出ます(「ぜんぶ」で全部)。行を押すとそこから流れ、長押しするとお気に入り(保存した表現)に入ります。'],
    ['速さ', '下の帯の右の「1.0×」を押すと、0.5〜1.5倍から選べます。'],
    ['みるもの', 'ホームに「みるもの」のリストが出ます。Netflix・プライムで5分より長く見ると、「視聴中」や何話まで見たかが記録され、映画を最後まで見ると「見た」になります。リストに無い作品は、自動で足します。'],
    ['右の「日」', '上の「英だけ」にすると日本語が隠れます。「日」を押すと、その文だけ日本語が出ます。'],
    ['字幕の単語', '押すと止まって意味が出ます。となりの単語も続けて押すと、つなげて調べます(give → up)。☆で保存。'],
    ['字幕の下の線', '線が付いているのは、熟語や決まり文句です。押すと、まとめて意味が出ます。もう1回押すと、その単語だけ。'],
    ['日本のアニメ', '英語の字幕が無い日本の作品は、日本語の字幕から AI が英語を作って、2つならべます。'],
    ['字幕の左の（名前）', 'だれのセリフかを出します。名前を押すと、どんな人かが出ます。上の人の絵を押すと、ここまでに出た人の一覧です。AI が台本を読んで当てるので、はじめての作品では出るまで1〜2分かかり、まちがうこともあります(YouTube では、字幕に書いてあるときだけ)。'],
    ['英語のむずかしさ', '動画の画面の「設定」で、英語の字幕を「高校くらい」「中学くらい」のやさしい言い方に変えられます。「元」を押すと、もとのセリフが出ます。'],
    ['画面を2回押す', '左は10秒戻る、右は10秒進む。続けて押すと、もう10秒ずつ。まん中は止める・流す。', '動画をクリック', '1回で止める・流す。2回で画面いっぱい。'],
    ['字幕が出ないとき', '下(横向きでは左)の帯の「しらべる」を押すと、直すための記録が残ります。', '', '作品のページを読み込み直してみてください(F5)。それでもだめなら、作品のページを開いたまま、この下の「しらべる」を押すと、直すための記録が残ります。'],
  ];
  const INSTALL = [
    ['1. パソコンに Sideloadly を入れる', 'すでに「ひきがたり」を入れたパソコンなら、もう入っています。'],
    ['2. アプリのファイルを取る', 'パソコンで下のボタンを押して保存します。'],
    ['3. iPhone・iPad をつないで入れる', 'Sideloadly にファイルを落として、いつもの Apple ID で「Start」。入れてから7日で使えなくなるので、その前に1回、iPhone・iPad をパソコンにケーブルでつなぎます(Sideloadly が動いていれば、自動で入れ直されます)。'],
  ];
  function lines(xs) {
    return h('ul', { class: 'how' }, xs.map(([a, b, a2, b2]) => (pc ? [a2 || a, b2 || b] : [a, b])).filter((x) => x[0]).map(([a, b]) => h('li', null, h('b', null, a), b)));
  }

  function openSheet() {
    closeSheet();
    const logs = (info && info.logs) || [];
    const ver = h('p', null, info ? (pc ? 'パソコン版 ' : 'アプリ ' + info.app + '・中身 ') + info.ver : 'ブラウザで開いています');
    sheet = h('div', { class: 'sheet' }, h('div', { class: 'main' },
      h('header', { class: 'top' }, h('h1', null, '設定と使い方'), ib('close', '閉じる', closeSheet)),
      h('h2', null, '使い方'), h('div', { class: 'card' }, h('div', { class: 'set' }, lines(HOW))),
      h('h2', null, '設定'),
      h('div', { class: 'card' },
        set('合言葉', h('p', null, key() ? '入っています。' : 'まだ入っていません。'), h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'btn small', type: 'button', onclick: () => login().then(openSheet) }, key() ? '入れ直す' : '入れる'))),
        set('明るさ', opts(Object.entries(LIGHTS), light(), pickLight), info && fine(pc ? '動画を見ているときの設定や一覧にも効きます。' : info.look ? 'アプリ全体に効きます。' : 'この画面の明るさです。字幕の画面は、動画を見ているときの「設定」で選べます。')),
        set('色', opts(Object.entries(SKINS), store.get('skin', ''), (v) => (store.set('skin', v), skin()))),
        info && set('プライム・ビデオの入口', opts([[false, 'amazon.co.jp'], [true, 'primevideo.com']], !!info.primeOther, (v) => {
          info.primeOther = v;
          native('prime', { other: v }).catch(say);
        }), fine('ふだんは amazon.co.jp。うまく開かないときだけ変えてみてください。')),
        info && !pc && set('ログインからやり直す', h('div', { class: 'row' }, Object.keys(NAMES).map((k) => h('button', { class: 'btn small', type: 'button', onclick: () => confirm(NAMES[k] + ' のログインと控えを、このアプリから消します。次に開いたとき、ログインし直しになります。') && native('clear', { service: k }).then(() => toast(NAMES[k] + ' をまっさらにしました'), say) }, NAMES[k]))), fine('再生できなくなったときに。サービスの契約やほかの端末には何も起きません。')),
        info && set('中身の更新', ver, h('div', { class: 'row', style: 'margin-top:8px' }, renew(), pc && zip('ファイルを保存')), fine(pc ? '選んだフォルダの中身が新しくなると、自動で読み直します。ほかのパソコンに入れたときは、' + RENEW : 'サイトの作りが変わったときの直しは、アプリを開くたびに自動で届きます。')),
        pc && set('しらべる', h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: (e) => {
          const p = e.currentTarget.closest('.set');
          native('inspect').then((r) => {
            p.querySelectorAll('.log').forEach((x) => x.remove());
            p.append(h('pre', { class: 'log' }, (r.sent ? 'この内容は、直すときに見られるように記録しました。' : '合言葉がまだ入っていないので、記録は送っていません。') + '\n\n' + r.text));
          }, say);
        } }, '開いている作品のページをしらべる')), fine('字幕が出ないときに。最後に見ていたページの様子を調べます。')),
        info && logs.length ? set('しらべた記録', h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: (e) => {
          const p = e.currentTarget.closest('.set');
          const o = p.querySelector('.log');
          if (o) return o.remove();
          p.append(h('pre', { class: 'log' }, logs.map((x) => new Date(x.at * 1000).toLocaleString('ja-JP') + '  ' + JSON.stringify({ ...x, at: undefined }, null, 1)).join('\n\n')));
        } }, '最近の' + logs.length + '件を見る'))) : ''),
      !info && [h('h2', null, '専用アプリの入れ方'), h('div', { class: 'card' }, h('div', { class: 'set' }, h('p', null, 'iPhone・iPad で字幕を2つ出すには、専用アプリが要ります。'), lines(INSTALL), h('p', { style: 'margin-top:12px' }, h('a', { class: 'btn main', href: IPA, style: 'text-decoration:none;width:100%' }, 'アプリのファイルを保存'))))],
    ));
    document.body.classList.add('lock');
    document.body.append(sheet);
  }

  /* ---------- はじまり ---------- */

  async function hello() {
    if (!port) return;
    try {
      info = await native('hello');
    } catch (e) {
      if (pc && /読み込み直/.test(e.message)) location.reload(); // 拡張機能が新しくなった・外された。受け口を作り直す
      return;
    }
    // 新しいアプリでは、アプリの値が正。控えは持たない(字幕の画面のほうで変えると、次に開いた瞬間に前の色が見える)。
    // 古いアプリで選んであった分(この画面の控えと、字幕の画面の設定 light)は、ここで1回だけ渡す
    if (info.look) {
      delete document.documentElement.dataset.old;
      const was = info.prefs && info.prefs.light;
      // パソコン版では、描く前に色が決まるように控えも持つ(窓ごと変わるアプリとちがい、返事が来るまで前の色が見える)。渡すのは、入れたあとの1回だけ
      const own = store.get('pc', false) ? '' : store.get('light', '') || (was === 'light' || was === 'dark' ? was : '');
      store.set('light', pc ? light() : '');
      if (pc) store.set('pc', true);
      if (was) {
        info.prefs = { ...info.prefs, light: 'auto' };
        if (was !== 'auto') native('prefs', { value: info.prefs }).catch(() => {});
      }
      if (own && info.look === 'auto') pickLight(own);
      else window.futaLight(light());
    }
    // 合言葉の鍵は、アプリ(鍵の置き場)とこのページの両方で持ち、片方が消えても戻す
    if (info.key && !key()) window.Aikotoba.set(info.key);
    else if (key() && info.key !== key()) native('key', { value: key() }).catch(() => {});
  }
  // アプリがホームに戻ったとき・開き直したときに呼ぶ
  let at = 0;
  window.futaShown = async () => {
    await hello();
    paint();
    if (Date.now() - at > 4000) {
      at = Date.now();
      pull();
    }
  };
  // 新しいアプリの明るさは窓ごと変わり、ここには端末の設定の変化として届く。字幕の画面で変えて戻ったとき、返事を待つ間に前の色を見せない
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => !pc && info && info.look && window.futaLight(''));
  skin();
  paint();
  window.futaShown().then(() => pc && info && checkOld()).catch(() => {});
  if (!port || pc) {
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && window.futaShown());
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
