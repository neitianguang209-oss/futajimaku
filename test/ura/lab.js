// 裏側(index.ts)を、にせの控え・にせの AI・早回しの時計で動かす。本物の AI もデータベースも使わない。
// 裏側は1つずつ「生まれて150秒で止められる」ところまで、本物に合わせてある
window.LAB = (() => {
  const L = { speed: 60, lat: 40, log: [], calls: [], workers: [], cache: new Map(), secret: [{ k: 'gemini_key', v: 'KEY' }], keys: [], base: Date.UTC(2026, 11, 24, 3, 0, 0), wiki: null, dbDown: false };
  let t0 = performance.now();
  L.now = () => L.base + (performance.now() - t0) * L.speed;
  L.sec = () => Math.round((L.now() - L.base) / 100) / 10;
  L.reset = (o = {}) => {
    L.workers.forEach((w) => L.kill(w));
    Object.assign(L, { speed: 60, lat: 40, log: [], calls: [], workers: [], cache: new Map(), secret: [{ k: 'gemini_key', v: 'KEY' }], base: Date.UTC(2026, 11, 24, 3, 0, 0), wiki: null, ai: null, dbDown: false, dblog: [] }, o);
    t0 = performance.now();
  };
  L.sleep = (ms) => new Promise((r) => setTimeout(r, ms / L.speed));
  const hex = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  L.key = 'aikotoba-test';

  function database(W) {
    const wait = () => (W.alive ? new Promise((r) => setTimeout(() => W.alive && r(), (typeof L.lat === 'function' ? L.lat() : L.lat) / L.speed)) : new Promise(() => {}));
    const run = async (q) => {
      await wait();
      if (L.dbDown) return { data: null, error: { message: 'down' } };
      const row = (r) => JSON.parse(JSON.stringify(r));
      if (q.t === 'jibun_access') {
        const h = await hex(L.key);
        L.keys.push(q.f[0][1]);
        return { data: q.f[0][1] === h ? { label: 'iPhone' } : null, error: null };
      }
      if (q.t === 'asayomi_secret') return { data: L.secret.filter((r) => q.in[1].includes(r.k)).map(row), error: null };
      if (q.t === 'futa_cache') {
        if (q.op === 'select') {
          const v = L.cache.get(q.f[0][1]);
          return { data: v === undefined ? null : { data: row(v) }, error: null };
        }
        if (q.op === 'upsert') {
          L.dblog.push([L.sec(), W.name, 'upsert', q.row.key, q.row.data && q.row.data.run ? 'run' : JSON.stringify(q.row.data).slice(0, 80)]);
          L.cache.set(q.row.key, row(q.row.data));
          return { data: null, error: null };
        }
        if (q.op === 'insert') {
          if (L.cache.has(q.row.key)) return { data: null, error: { code: '23505', message: 'duplicate key' } };
          L.dblog.push([L.sec(), W.name, 'insert', q.row.key]);
          L.cache.set(q.row.key, row(q.row.data));
          return { data: null, error: null };
        }
        if (q.op === 'update') {
          const [key, ...more] = q.f;
          const v = L.cache.get(key[1]);
          const run = v && v.run !== undefined ? String(v.run) : null; // data->>run は文字になる
          if (v === undefined || !more.every(([k, x]) => k === 'data->>run' && x === run)) return { data: [], error: null };
          L.dblog.push([L.sec(), W.name, 'update', key[1]]);
          L.cache.set(key[1], row(q.row.data));
          return { data: [{ key: key[1] }], error: null };
        }
        if (q.op === 'delete') {
          L.dblog.push([L.sec(), W.name, 'delete', q.f[0][1]]);
          L.cache.delete(q.f[0][1]);
          return { data: null, error: null };
        }
      }
      return { data: null, error: { message: 'unknown' } };
    };
    return {
      from: (t) => {
        const q = { t, op: 'select', f: [] };
        const b = {
          select: () => b,
          eq: (k, v) => (q.f.push([k, v]), b),
          is: (k, v) => (q.f.push([k, v]), b),
          in: (k, v) => ((q.in = [k, v]), b),
          maybeSingle: () => run(q),
          upsert: (row) => ((q.op = 'upsert'), (q.row = row), b),
          insert: (row) => ((q.op = 'insert'), (q.row = row), b),
          update: (row) => ((q.op = 'update'), (q.row = row), b),
          delete: () => ((q.op = 'delete'), b),
          then: (a, z) => run(q).then(a, z),
        };
        return b;
      },
    };
  }

  // にせの通信。AI は L.ai(モデル, 頼んだ中身, 何回めか) の返す形で答える
  function net(W) {
    return async (u, o = {}) => {
      u = String(u);
      const sig = o.signal;
      const nap = (ms) =>
        new Promise((ok, ng) => {
          if (sig && sig.aborted) return ng(sig.reason || new DOMException('aborted', 'AbortError'));
          const t = setTimeout(() => W.alive && ok(), ms / L.speed);
          if (sig) sig.addEventListener('abort', () => (clearTimeout(t), ng(sig.reason || new DOMException('aborted', 'AbortError'))));
        });
      if (/wikipedia\.org/.test(u)) {
        L.log.push(['wiki', L.sec(), decodeURIComponent(u), JSON.stringify(o.headers || {})]);
        const r = L.wiki ? await L.wiki(u, nap) : null;
        if (!r) return new Response('{}', { status: 200 });
        return new Response(typeof r === 'string' ? r : JSON.stringify(r), { status: 200 });
      }
      const m = /models\/([^:]+):/.exec(u);
      if (!m) throw new Error('知らない住所 ' + u);
      const body = JSON.parse(o.body);
      const c = { t: L.sec(), w: W.name, model: m[1], think: body.generationConfig.thinkingConfig && body.generationConfig.thinkingConfig.thinkingLevel, sys: body.systemInstruction.parts[0].text.slice(0, 40), rule: body.systemInstruction.parts[0].text, text: body.contents[0].parts[0].text, size: o.body.length, end: null };
      L.calls.push(c);
      const n = L.calls.filter((x) => x.model === c.model).length;
      const r = await L.ai(m[1], c, n, L.calls.length);
      try {
        await nap(r.head === undefined ? 300 : r.head);
        if (r.status && r.status !== 200) {
          c.end = r.status;
          return new Response(r.body || '{}', { status: r.status });
        }
        const enc = new TextEncoder();
        const S = new ReadableStream({
          async start(k) {
            try {
              for (const x of r.chunks || [{ after: r.ms || 1000, text: r.text, fin: 'STOP' }]) {
                await nap(x.after || 0);
                if (x.raw !== undefined) k.enqueue(enc.encode(x.raw));
                else k.enqueue(enc.encode('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: x.text }] }, ...(x.fin ? { finishReason: x.fin } : {}) }] }) + '\r\n\r\n'));
              }
              if (r.hang) await nap(1e9);
              c.end = 'ok ' + L.sec();
              k.close();
            } catch (e) {
              c.end = 'abort ' + L.sec();
              try { k.error(e); } catch (x) {}
            }
          },
        });
        return new Response(S, { status: 200 });
      } catch (e) {
        c.end = 'abort ' + L.sec();
        throw e;
      }
    };
  }

  let wn = 0;
  L.worker = () => {
    const W = { name: 'w' + ++wn, alive: true, timers: new Set(), bg: 0, born: L.now(), logs: [] };
    const st = (f, ms, ...a) => {
      const id = setTimeout(() => (W.timers.delete(id), W.alive && f(...a)), (ms || 0) / L.speed);
      W.timers.add(id);
      return id;
    };
    // くり返しも、早回しの setTimeout で作る(通しの試しでは、setTimeout だけを早回しにしているため)
    const iv = (f, ms) => {
      const o = { off: false };
      const go = () => (o.id = setTimeout(() => { if (o.off || !W.alive) return; f(); go(); }, ms / L.speed));
      go();
      return o;
    };
    class D extends Date {
      constructor(...a) {
        if (a.length) super(...a);
        else super(Math.floor(L.now()));
      }
      static now() {
        return Math.floor(L.now());
      }
    }
    const AS = {
      timeout: (ms) => {
        const c = new AbortController();
        st(() => c.abort(new DOMException('Signal timed out.', 'TimeoutError')), ms);
        return c.signal;
      },
    };
    const G = { EdgeRuntime: { waitUntil: (p) => { W.bg++; Promise.resolve(p).finally(() => W.bg--); } } };
    const say = (...a) => (W.logs.push(a.join(' ')), L.log.push(['console', L.sec(), W.name, a.join(' ')]));
    const con = { log: say, warn: say, error: say };
    const deno = { env: { get: (k) => ({ SUPABASE_URL: 'x', SUPABASE_SERVICE_ROLE_KEY: 'y' })[k] }, serve: (h) => (W.h = h) };
    new Function('Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'fetch', 'createClient', 'AbortSignal', 'Deno', 'globalThis', 'console', '__out', window.BODY + '\n;__out({ readWho, readCast, castText, sign, wiki });')(
      D, st, clearTimeout, iv, (o) => { if (o) { o.off = true; clearTimeout(o.id); } }, net(W), () => database(W), AS, deno, G, con, (x) => (W.x = x),
    );
    L.workers.push(W);
    return W;
  };
  L.kill = (W) => {
    W.alive = false;
    W.timers.forEach((t) => (clearTimeout(t), clearInterval(t)));
    W.dead && W.dead.forEach((f) => f());
  };
  // 入口。生まれて75秒を過ぎた裏側には、新しい頼みを回さない。150秒で止める(本物と同じ)
  L.life = 150_000;
  L.gate = async (body, o = {}) => {
    let W = o.worker || L.workers.find((w) => w.alive && L.now() - w.born < L.life / 2);
    if (!W) W = L.worker();
    if (!W.clock) {
      W.dead = W.dead || new Set();
      W.clock = setTimeout(() => L.kill(W), (L.life - (L.now() - W.born)) / L.speed);
    }
    const at = L.now();
    let ng;
    const killed = new Promise((r) => (ng = () => r(new Response(JSON.stringify({ code: 'WORKER_LIMIT', message: 'Function failed due to not having enough compute resources (please check logs)' }), { status: 546 }))));
    (W.dead = W.dead || new Set()).add(ng);
    const req = new Request('https://ura.test/f', { method: 'POST', headers: { 'content-type': 'application/json', 'x-futa-key': o.key === undefined ? L.key : o.key }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    const quit = o.quit === undefined ? 90_000 : o.quit; // アプリが待つのをやめる長さ
    const res = await Promise.race([W.h(req), killed, L.sleep(quit).then(() => null)]);
    W.dead.delete(ng);
    const took = Math.round((L.now() - at) / 100) / 10;
    if (!res) return { net: 'つながりませんでした', took, w: W.name };
    const t = await res.text();
    let j = null;
    try { j = JSON.parse(t); } catch (e) {}
    return { status: res.status, body: j === null ? t : j, took, w: W.name, at: L.sec() };
  };
  L.hex = hex;
  return L;
})();
