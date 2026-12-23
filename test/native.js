// テスト用: アプリのかわりに返事をする物(画面側の世界に、台本より先に差し込む)
(function () {
  const calls = (globalThis.__calls = []);
  const set = (globalThis.__native = { start: { prefs: null, picks: null, has: ['dict'] }, yaku: null, explain: null, delay: 60 });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  globalThis.FUTA_NATIVE = {
    async postMessage(m) {
      calls.push(m);
      await wait(set.delay);
      const b = m.body || {};
      if (m.name === 'start') return set.start;
      if (m.name === 'dict') return { word: b.word, mean: '(辞書の意味)' };
      if (m.name === 'get') throw new Error('取れません');
      if (m.name === 'cloud') {
        if (b.to === 'who') return set.who ? set.who(b) : { error: '作りもの' }; // だれのセリフか。頼まれた試験でだけ答える
        if (b.to === 'easy') return set.easy ? set.easy(b) : { items: [] };
        if (b.action === 'yaku') {
          if (set.yaku) return set.yaku(b);
          return { items: b.lines.map((t, i) => ({ i, ja: '訳「' + t.slice(0, 14) + '」' })) };
        }
        if (b.action === 'explain') return set.explain ? set.explain(b) : { word: b.word, mean: 'この場面での意味', note: 'ひとこと' };
        if (b.action === 'save') return { ok: true, id: 'x1' };
        return { ok: true };
      }
      return true;
    },
  };
  globalThis.__named = (n) => calls.filter((c) => c.name === n);
})();
