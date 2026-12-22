// テスト用の小さな道具。結果は window.__r と、画面の <pre id="r"> の両方に出す(画面を開かずに回すときは、こちらを読む)
(function () {
  const list = [];
  const show = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
  window.eq = (name, got, want) => list.push({ ok: show(got) === show(want), name, got: show(got), want: show(want) });
  window.ok = (name, cond, more) => list.push({ ok: !!cond, name, got: show(more === undefined ? cond : more), want: '真' });
  window.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // 条件がそろうまで待つ(そろわなければ、そのまま先へ進んで eq で落とす)
  window.until = async (f, ms = 5000) => {
    for (let i = 0; i < ms / 20; i++) {
      if (await f()) return true;
      await window.sleep(20);
    }
    return false;
  };
  window.done = (error) => {
    const bad = list.filter((x) => !x.ok);
    window.__r = { pass: list.length - bad.length, fail: bad.map((x) => `${x.name}\n   出た  : ${x.got}\n   ほしい: ${x.want}`) };
    if (error) window.__r.error = String((error && error.stack) || error);
    document.title = bad.length || error ? '×' + bad.length : '○' + window.__r.pass;
    const p = document.createElement('pre');
    p.id = 'r';
    p.textContent = JSON.stringify(window.__r, null, 1);
    (document.body || document.documentElement).append(p);
  };
  window.run = (f) => Promise.resolve().then(f).then(() => window.done(), (e) => window.done(e));
})();
