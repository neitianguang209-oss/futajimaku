// パソコン版(Chrome の拡張機能)の橋わたし。画面の台本(view.js)より先に、同じ「分離した世界」で動く。
// 台本の頼みごとを裏の台本(back.js)へ届けて、答えを返すだけ。合言葉の鍵は、ここには来ない(サイトのページの世界からは、この受け口も見えない)。
(function () {
  'use strict';
  if (window.top !== window || globalThis.FUTA_NATIVE) return;
  const LOST = 'ふたじまくとのつながりが切れました。ページを読み込み直してください(F5)';
  let out = false; // いま、このタブを離れるところか(ほかのタブへ移る・閉じる・別のページへ行く)

  globalThis.FUTA_NATIVE = {
    pc: true,
    async postMessage(m) {
      if (m.name === 'buzz') return true; // 振動は無い
      let r;
      try {
        r = await chrome.runtime.sendMessage({ ...m, out });
      } catch (e) {
        // 拡張機能が新しくなると、開いたままのページの台本は、裏とつながらなくなる
        throw new Error(chrome.runtime && chrome.runtime.id ? 'つながりませんでした' : LOST);
      }
      if (!r) throw new Error('つながりませんでした');
      if (r.err) throw new Error(r.err);
      return r.v;
    },
  };

  // 台本(view.js)は、離れるときに「どこまで見たか」を知らせてくる。先に印を付けておき、裏にすぐ送ってもらう
  const off = () => {
    out = true;
    setTimeout(() => (out = false));
  };
  addEventListener('pagehide', off);
  document.addEventListener('visibilitychange', () => document.hidden && off());

  // 字幕の画面のボタンをマウスで押しても、キーボードの相手はサイトのままにする(M で音を消すなど、サイトのキーが押したあとも効くように)
  addEventListener('mousedown', (e) => /^FUTA-/.test((e.target && e.target.nodeName) || '') && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.composedPath()[0].nodeName) && e.preventDefault(), true);

  // 裏からの問い合わせ
  chrome.runtime.onMessage.addListener((m, who, done) => {
    const V = globalThis.FutaView;
    if (!V) return;
    if (m.name === 'got') V.got(m.body); // ホームや、ほかのタブで変えた設定
    else if (m.name === 'watching') done(!!(V.cur && V.cur.ui));
    else if (m.name === 'report') {
      V.report().then(done, () => done(null));
      return true;
    }
  });
})();
