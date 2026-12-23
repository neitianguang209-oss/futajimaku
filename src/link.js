// B(画面の側)の土台。A との会話・通信・小さな道具。
// A から届く物は、サイトの中を通ってきたただの「データ」として扱う(アプリへの命令の材料にしない)。
(function (root) {
  'use strict';
  root.FutaSites = root.FutaSites || {};

  root.FutaLink = function (native) {
    const doc = document;
    const waits = new Map();
    const hears = new Set();
    let n = 0;
    doc.addEventListener('futa:a', (e) => {
      let m;
      try {
        m = JSON.parse(e.detail);
      } catch (x) {
        return;
      }
      if (m.k === 're') {
        const w = waits.get(m.id);
        if (w) {
          waits.delete(m.id);
          w(m);
        }
        return;
      }
      for (const f of [...hears]) f(m);
    });
    const post = (o) => doc.dispatchEvent(new CustomEvent('futa:b', { detail: JSON.stringify(o) }));

    const L = {
      why: '',
      hear: (f) => hears.add(f),
      hello: () => post({ k: 'hello' }),
      // すぐ答えの出ること。だめなら null
      ask(name, ...args) {
        const id = ++n;
        let r = null;
        waits.set(id, (m) => (r = m));
        post({ k: 'cmd', id, name, args });
        waits.delete(id);
        if (r && r.err) L.why = name + ': ' + r.err;
        return r && !r.err ? r.v : null;
      },
      // 時間のかかること
      later(name, ms, ...args) {
        const id = ++n;
        return new Promise((ok, ng) => {
          const t = setTimeout(() => {
            waits.delete(id);
            ng(new Error(name + ': 返事がありません'));
          }, ms);
          waits.set(id, (m) => {
            clearTimeout(t);
            if (m.err) ng(new Error(m.err));
            else ok(m.v);
          });
          post({ k: 'cmd', id, name, args });
        });
      },
      // 字幕ファイルを取る。ふつうに取れないときだけ、アプリに頼む
      async text(url, opt) {
        try {
          const r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20000), ...opt });
          if (!r.ok) throw Object.assign(new Error('通信 ' + r.status), { status: r.status });
          return await r.text();
        } catch (e) {
          if (e.status && e.status < 500) throw e;
          const t = await native('get', { url }).catch(() => null);
          if (typeof t !== 'string') throw Object.assign(e, { net: true });
          return t;
        }
      },
      // 何本か控えのある住所を、順にためす
      async texts(urls, opt) {
        let err;
        for (const u of urls.slice(0, 4)) {
          try {
            return await L.text(u, opt);
          } catch (e) {
            err = e;
          }
        }
        throw err || new Error('住所がありません');
      },
    };
    return L;
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  root.FutaKit = {
    sleep,
    // 条件がそろうまで待つ。そろった値を返す(だめなら空)
    async until(f, ms, gap) {
      const end = performance.now() + ms;
      for (;;) {
        const v = f();
        if (v) return v;
        if (performance.now() >= end) return null;
        await sleep(gap || 150);
      }
    },
    q: (s, r) => (r || document).querySelector(s),
    qa: (s, r) => [...(r || document).querySelectorAll(s)],
    // 目に見えているか
    seen(e) {
      if (!e || !e.isConnected) return false;
      const r = e.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      return typeof e.checkVisibility === 'function' ? e.checkVisibility({ opacityProperty: false, visibilityProperty: true, checkVisibilityCSS: true }) : getComputedStyle(e).visibility !== 'hidden';
    },
    text: (e) => (e ? (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim() : ''),
    // サイトの部品を押す
    press(e) {
      const t = e && (e.closest('button,[role=button],a') || e.querySelector('button,[role=button]') || e);
      if (!t) return false;
      t.click();
      return true;
    },
    // 字幕ファイルの中身を、先頭を見て読み分ける
    parse(s) {
      const C = root.FutaCore;
      const h = s.slice(0, 400).replace(/^\ufeff/, '').trimStart();
      if (h.startsWith('WEBVTT')) return C.parseVtt(s);
      if (h.startsWith('PK')) throw new Error('字が画像の字幕です');
      if (h.startsWith('<')) {
        const c = C.parseTtml(s);
        if (c.image) throw new Error('字が画像の字幕です');
        return c;
      }
      if (/^\d+\s*\n\d{1,2}:\d{2}/.test(h.replace(/\r/g, ''))) return C.parseVtt(s);
      throw new Error('知らない形の字幕です');
    },
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
