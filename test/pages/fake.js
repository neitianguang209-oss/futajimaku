// テスト用(本番には入らない): 専用アプリをクラウドの iPhone で確かめるとき、台本より先に、2つの世界の両方へ差し込む。
// 字幕の配信元などへの通信を、作りものの答えに差し替える。形は test/sites.py と同じ。会話はこのテストのために書いたもの
(function () {
  'use strict';
  const EN = ['I told you the ferry leaves at six.', 'And I told you I can’t figure out this map.', 'Give me that. You’re holding it upside down.', 'Oh. That explains the mountains.', 'Yeah.', 'We should have asked someone back at the station.', 'It’s not too late to turn around.', 'Look, there’s a light over there.', 'Do you think anyone is still awake?', 'Yeah.', 'Then let’s get going before it rains.', 'You always say that right before it starts pouring down on the two of us.'];
  const JA = ['船は6時発だと言ったでしょ', 'だから、この地図が読めないんだって', '貸して。上下が逆さまだよ', 'どうりで山が変だと思った', 'うん', '駅で誰かに聞けばよかったね', '今からでも引き返せるよ', '見て、あそこに明かりが', 'まだ誰か起きてるかな', 'うん', 'じゃあ、雨が降る前に行こう', '君がそう言うと、いつも\n土砂降りになるんだ'];
  const cues = (lang) => Array.from({ length: 73 }, (_, i) => [8 * i + 0.5, 8 * i + 7.6, (lang === 'ja' ? JA : EN)[i % 12]]);
  const p2 = (n) => String(Math.floor(n)).padStart(2, '0');
  const clock = (t) => p2(t / 3600) + ':' + p2((t / 60) % 60) + ':' + p2(t % 60) + '.' + String(Math.round((t % 1) * 1000)).padStart(3, '0');
  const vtt = (cs) => 'WEBVTT\n\n' + cs.map(([s, e, t], i) => i + 1 + '\n' + clock(s) + ' --> ' + clock(e) + ' position:50.00%,middle align:middle size:80.00% line:84.67% \n<c.bg_transparent>' + t + '</c.bg_transparent>\n').join('\n');
  const ttml = (cs, lang) => '<?xml version="1.0" encoding="UTF-8"?><tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:timeBase="media" xml:lang="' + lang + '"><body><div>' + cs.map(([s, e, t]) => '<p begin="' + clock(s) + '" end="' + clock(e) + '">' + t.replace('\n', '<br/>') + '</p>').join('') + '</div></body></tt>';

  function prime(u) {
    const n = u.searchParams.get('titleId').slice(-1);
    const f = (l) => 'https://cf-timedtext.aux.pv-cdn.net/' + n + '/' + l + '.ttml2';
    const sub = (languageCode, displayName, type, file) => ({ url: f(file), languageCode, displayName, type, subtype: 'Dialog', format: 'TTMLv2' });
    const voice = (id, languageCode, displayName, audioSubtype) => ({ audioTrackId: id, languageCode, displayName, audioSubtype });
    return {
      vodPlaybackUrls: { result: { playbackUrls: { fullTitleDurationMs: 640000, intraTitlePlaylist: [{ type: 'Main', defaultAudioTrackId: 'en-us_dialog_0', audioTracks: [voice('ja-jp_dialog_0', 'ja-jp', '日本語', 'dialog'), voice('en-us_dialog_0', 'en-us', 'English', 'dialog')] }] } } },
      timedTextUrls: { result: { subtitleUrls: [sub('en-us', 'English [CC]', 'Sdh', 'en-us-sdh'), sub('en-us', 'English', 'Subtitle', 'en-us'), sub('ja-jp', '日本語', 'Subtitle', 'ja-jp')], forcedNarrativeUrls: [] } },
    };
  }

  const real = window.fetch.bind(window);
  const say = (body, type) => new Response(body, { status: 200, headers: { 'content-type': type || 'text/plain; charset=utf-8' } });
  window.fetch = async (x, o) => {
    const u = new URL(typeof x === 'string' ? x : x.url || String(x), location.href);
    if (/nflxvideo\.net$/.test(u.hostname)) {
      const [, tid, form] = /^\d+\.(.+?)\.(.+)$/.exec(u.searchParams.get('t')) || [];
      const lang = tid.split(';')[2];
      return say(/^webvtt/.test(form) ? vtt(cues(lang)) : ttml(cues(lang), lang));
    }
    if (/^cf-timedtext/.test(u.hostname)) {
      const lang = /\/([a-z]+)-/.exec(u.pathname)[1];
      return say(ttml(cues(lang), lang));
    }
    if (/GetVodPlaybackResources$/.test(u.pathname)) return say(JSON.stringify(prime(u)), 'application/json');
    if (u.pathname === '/fake/cues.json') return say(JSON.stringify(cues('en')), 'application/json');
    return real(x, o);
  };

  // 音の無い動画(8000Hz・8ビット)。住所を入れられたら、その場で作った物に取り替える
  const wavs = {};
  const wav = (sec) => {
    if (wavs[sec]) return wavs[sec];
    const n = sec * 8000;
    const b = new Uint8Array(44 + n).fill(128);
    const d = new DataView(b.buffer);
    const s = (at, t) => [...t].forEach((c, i) => (b[at + i] = c.charCodeAt(0)));
    s(0, 'RIFF');
    d.setUint32(4, 36 + n, true);
    s(8, 'WAVEfmt ');
    [[16, 16, 4], [20, 1, 2], [22, 1, 2], [24, 8000, 4], [28, 8000, 4], [32, 1, 2], [34, 8, 2]].forEach(([at, v, size]) => (size === 4 ? d.setUint32(at, v, true) : d.setUint16(at, v, true)));
    s(36, 'data');
    d.setUint32(40, n, true);
    return (wavs[sec] = URL.createObjectURL(new Blob([b], { type: 'audio/wav' })));
  };
  const port = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.futa;
  if (!port) {
    // ページの世界
    const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      ...src,
      set(v) {
        const m = /\/fake\/(silence|short)\.wav$/.exec(String(v));
        src.set.call(this, m ? wav(m[1] === 'short' ? 30 : 640) : v);
      },
    });
    return;
  }
  // 画面の世界: 裏側(AI)への頼みだけ、作りものの返事にする。ほかは本物のアプリに頼む
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // クラウドの台は、1回押すのに何秒もかかることがある。帯がひとりでに消えるまでを、3.2秒から8秒にのばす
  const later = globalThis.setTimeout;
  globalThis.setTimeout = (f, ms, ...a) => later(f, ms === 3200 ? 8000 : ms, ...a);
  globalThis.FUTA_NATIVE = {
    async postMessage(m) {
      if (m.name !== 'cloud') return port.postMessage(m);
      await wait(500);
      const b = m.body;
      if (b.action === 'explain') return { word: /figure/i.test(b.word) ? 'figure out' : b.word, mean: '(考えて)分かる、読み解く', note: 'can’t と組むと「どうしても分からない」。' };
      if (b.action === 'save') return { ok: true, id: 'x1' };
      if (/[?&]who=1/.test(location.search)) {
        // 名前と、やさしい英語(2人が代わりばんこに話す。英語は1つおきに替える)
        if (b.to === 'who' && b.step === 'cast') return { cast: [['ユイ', 'Yui', '地図の読める姉'], ['ケン', 'Ken', 'ユイの弟。道に迷いやすい']].map(([name, full, who], i) => ({ n: i + 1, name, full, who, hint: '', tags: [] })) };
        if (b.to === 'who') return { n: Array.from({ length: b.upto - b.from }, (_, i) => ((b.from + i) % 2) + 1), sure: Array.from({ length: b.upto - b.from }, (_, i) => ((b.from + i) % 5 === 4 ? '0' : '1')).join('') };
        if (b.to === 'easy') return { items: b.lines.map((t, i) => ({ i, t: 'Easy words: ' + t.split(' ').slice(0, 5).join(' ') + '.' })).filter((x) => x.i % 2) };
      }
      return { ok: true };
    },
  };
})();
