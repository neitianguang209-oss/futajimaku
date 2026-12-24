// 裏側の試験。1つずつ、作りものの AI の答え方を決めて、返ってきた物と、AI に頼んだ回数を確かめる。
// eq(名前, 出た物, 期待)。C.名前 が1つの場面で、test/ura.py が何枚かの画面に分けて同時に回す
window.C = (() => {
  const L = LAB;
  const person = (name, o = {}) => ({ name, full: '', who: 'x', hint: '', tags: [], ...o });
  const CAST = { cast: [person('ダナ', { full: 'Dana', who: '船長', tags: ['Dana'] }), person('ミロ', { full: 'Milo', who: '整備士' }), person('サラ', { full: 'Sara', who: '医者' })].map((x, i) => ({ n: i + 1, ...x })) };
  const rows = (a, z) => Array.from({ length: z - a }, (_, i) => `${a + i} line number ${a + i} | せりふ${a + i}`).join('\n');
  const isCast = (c) => c.sys.includes('台本を起こす人です。1本');
  const big = (m) => !/lite/.test(m);
  const ans = (a, z, f = (i) => (i % 3) + 1) => '# 1,2 / 台所\n' + Array.from({ length: z - a }, (_, i) => `${a + i} ${f(a + i)}`).join('\n');
  const cast = (id = 'netflix-x', o = {}) => ({ action: 'yaku', to: 'who', wait: 90, step: 'cast', id, title: '渇水', part: '第3話', n: 1000, ja: 1, text: rows(0, 400), ...o });
  const lines = (a, z, id = 'netflix-x', o = {}) => ({ action: 'yaku', to: 'who', wait: 90, step: 'lines', id, from: a, upto: z, text: rows(a, z), title: '渇水', part: '第3話', ...o });
  // アプリの askWho と同じ聞き方(まだ考えているときは、1秒おいて8回まで聞き直す)
  const app = async (q, o) => {
    const t0 = L.now();
    let r = null;
    for (let n = 0; n < 8; n++) {
      const x = await L.gate(q, o);
      if (x.net) r = { error: x.net };
      else if (x.status >= 300) r = { error: (x.body && (x.body.error || x.body.message)) || '' };
      else r = x.body;
      if (!r || !r.wait) break;
      await L.sleep(1000);
    }
    return { r, sec: (L.now() - t0) / 1000 };
  };
  const names = (r) => (r && r.cast ? r.cast.map((x) => x.name).join() : JSON.stringify(r));
  const count = (r) => (r && r.n ? r.n.filter(Boolean).length : JSON.stringify(r));
  const who = (f) => L.calls.filter(f).length;
  const rest = (ms) => L.cache.set('rest1', Object.fromEntries(['gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-3.7-flash'].map((m) => [m, L.now() + ms])));
  const put = () => L.cache.set('wh1:netflix-x:cast', { cast: CAST.cast, ja: 1, wiki: false });
  const day = (kind) => JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', details: [{ violations: [{ quotaId: `GenerateRequestsPer${kind}PerProjectPerModel-FreeTier` }] }, { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '23s' }] } }, null, 2);
  const err = 'data: {"error":{"code":503,"message":"The model is overloaded.","status":"UNAVAILABLE"}}\r\n\r\n';

  return {
    async 大きいAIが黙ったまま(eq) {
      L.reset({ speed: 100 });
      put();
      L.ai = (m) => (/3\.5-flash$/.test(m) ? { chunks: [], hang: true } : { ms: 15000, text: ans(60, 200) });
      const a = await app(lines(60, 200));
      eq('行: 1回めで名前が出る', count(a.r), 140);
      eq('行: アプリが待っていられる長さで出る', a.sec < 130, true);
      const k = L.calls.length;
      await L.sleep(5000);
      await app(lines(200, 260));
      eq('行: 次の頼みでは、黙っていた AI に頼まない', L.calls.slice(k).filter((c) => /3\.5-flash$/.test(c.model)).length, 0);
      L.reset({ speed: 100 });
      L.ai = (m) => (/3\.6-flash$/.test(m) ? { chunks: [], hang: true } : { ms: 40000, text: JSON.stringify(CAST) });
      const b = await app(cast());
      await L.sleep(15000);
      const c = b.r.cast ? b : await app(cast());
      eq('一覧: 2回めまでに出る', names(c.r), 'ダナ,ミロ,サラ');
    },

    async 話す人が1人の作品(eq) {
      L.reset({ speed: 120 });
      L.ai = () => ({ ms: 20000, text: JSON.stringify({ cast: [CAST.cast[0]] }) });
      const a = await app(cast('netflix-standup'));
      eq('1人でも受け取る', names(a.r), 'ダナ');
      eq('頼むのは1回だけ', L.calls.length, 1);
    },

    async 途中で切れた一覧(eq) {
      const full = JSON.stringify({ cast: ['ダナ', 'ミロ', 'サラ', '署長', 'トム', 'レン'].map((name, i) => ({ n: i + 1, name, full: '', who: 'x', hint: 'y', tags: [] })) });
      const half = full.slice(0, full.indexOf('サラ') - 5);
      for (const [n, r] of [
        ['長さの上限', { chunks: [{ after: 20000, text: half, fin: 'MAX_TOKENS' }] }],
        ['途中で混雑', { chunks: [{ after: 20000, text: half }, { after: 500, raw: err }] }],
        ['いきなり終わる', { chunks: [{ after: 20000, text: half }] }],
      ]) {
        L.reset({ speed: 120 });
        L.ai = (m, c, k) => (k === 1 && /3\.6/.test(m) ? r : { ms: 20000, text: full });
        eq(n + ': 次の AI の、全部そろった一覧を使う', names((await app(cast())).r), 'ダナ,ミロ,サラ,署長,トム,レン');
        eq(n + ': 次に開いたときも同じ', names((await app(cast())).r), 'ダナ,ミロ,サラ,署長,トム,レン');
      }
      L.reset({ speed: 120 });
      L.ai = () => ({ chunks: [{ after: 20000, text: half, fin: 'MAX_TOKENS' }] });
      const a = await app(cast());
      eq('どの AI も途中で切れたら、書けた所までを使う', names(a.r), 'ダナ,ミロ');
      L.ai = () => ({ ms: 20000, text: full });
      eq('すぐには作り直さない', names((await app(cast())).r), 'ダナ,ミロ');
      const d = L.cache.get('wh1:netflix-x:cast');
      L.cache.set('wh1:netflix-x:cast', { ...d, lite: d.lite - 4 * 3600e3 });
      const b = await app(cast());
      eq('3時間たったら作り直す', names(b.r), 'ダナ,ミロ,サラ,署長,トム,レン');
      eq('作り直した一覧は、しるしが変わる', a.r.sig !== b.r.sig && b.r.sig.length, 8);
    },

    async 二台から同時に(eq) {
      const A = { cast: ['ダナ', 'ミロ', 'サラ'].map((x) => person(x)) };
      const B = { cast: ['ミロ', 'ダナ', 'サラ'].map((x) => person(x)) };
      for (const gap of [0, 40, 90, 300]) {
        L.reset({ speed: 40 });
        let k = 0;
        L.ai = (m, c) => (isCast(c) ? { ms: k++ ? 30000 : 20000, text: JSON.stringify(k === 1 ? A : B) } : { ms: 5000, text: ans(0, 60) });
        const [w1, w2] = [L.worker(), L.worker()];
        const p1 = app(cast(), { worker: w1 });
        await L.sleep(gap);
        const p2 = app(cast(), { worker: w2 });
        const [r1, r2] = [await p1, await p2];
        eq(`${gap}ミリ秒ちがい: 一覧を作るのは1回だけ`, who(isCast), 1);
        eq(`${gap}ミリ秒ちがい: 2台に同じ一覧が届く`, [names(r1.r), r1.r.sig === r2.r.sig], [names(r2.r), true]);
      }
      // 止まった仕事を、2台が同時に引き継ごうとしたとき
      L.reset({ speed: 40 });
      L.ai = () => ({ ms: 20000, text: JSON.stringify(A) });
      L.cache.set('wh1:netflix-x:cast', { run: L.now() - 60000 });
      const [x, y] = await Promise.all([app(cast(), { worker: L.worker() }), app(cast(), { worker: L.worker() })]);
      eq('止まった仕事の引き継ぎも1回だけ', [who(isCast), names(x.r), names(y.r)], [1, 'ダナ,ミロ,サラ', 'ダナ,ミロ,サラ']);
    },

    async 一覧のしるし(eq) {
      L.reset({ speed: 100 });
      L.ai = (m, c) => ({ ms: 5000, text: isCast(c) ? JSON.stringify(CAST) : ans(0, 60) });
      const a = await app(cast());
      const s = a.r.sig;
      eq('一覧の前に行を頼むと、一覧からと返す', (await app(lines(0, 60, 'netflix-none'))).r, { need: 'cast' });
      const k = L.calls.length;
      eq('しるしのちがう行は、一覧から取り直してもらう', (await app(lines(0, 60, 'netflix-x', { sig: 'chigau00' }))).r, { need: 'cast' });
      eq('そのとき AI には頼まない', L.calls.length, k);
      const peek = (o = {}) => app({ action: 'yaku', to: 'who', step: 'lines', peek: 1, id: 'netflix-x', sig: s, from: 0, upto: 60, ...o });
      eq('控えが無いのぞき見', (await peek()).r, { none: 1 });
      eq('しるしの合う行', count((await app(lines(0, 60, 'netflix-x', { sig: s }))).r), 60);
      const n = L.calls.length;
      eq('控えがあるのぞき見', count((await peek()).r), 60);
      eq('しるしのちがうのぞき見', (await peek({ sig: 'chigau00' })).r, { none: 1 });
      eq('一覧が無い作品ののぞき見', (await peek({ id: 'netflix-none' })).r, { none: 1 });
      eq('のぞき見では AI に頼まない', L.calls.length, n);
    },

    async 番号の読み取り(eq) {
      L.reset();
      const { readWho, readCast } = L.worker().x;
      const c = ['ダナ', 'ミロ', 'サラ', '店員'].map((x, i) => ({ n: i + 1, ...person(x) }));
      const f = (s, z) => {
        const m = readWho(s, 0, z, c);
        return m ? [...m].map(([i, v]) => i + '→' + v.c + (v.q ? '?' : '')).join(' ') : null;
      };
      eq('ふつう', f('0 2\n1 1\n2 3?\n3 0\n4 +店員\n5 +警官', 6), '0→2 1→1 2→3? 3→0 4→4 5→警官');
      eq('役目に「?」', f('0 +警官?\n1 +警官？\n2 +警官 ?\n3 +店員?\n4 2?\n5 2', 6), '0→警官? 1→警官? 2→警官? 3→4? 4→2? 5→2');
      eq('番号だけの行は、次の字を人の番号と取りちがえない', f('0 2\n1 1\n2 1\n3 1\n4 1\n5 1\n6 1\n7 1\n8 1\n9 1\n10 1\n11 1\n12 ?\n13 1', 14), '0→2 1→1 2→1 3→1 4→1 5→1 6→1 7→1 8→1 9→1 10→1 11→1 13→1');
      eq('場面の見出しに # が無い', f('1,2,3 / 台所で朝ごはん\n0 2\n1 1\n2 3', 3), '0→2 1→1 2→3');
      eq('点つき', f('0: 2\n1, 1\n2 : 3', 3), '0→2 1→1 2→3');
      eq('長い役目', f('0 +ニューヨーク市警の若い巡査部長の男\n1 1', 2), '0→ニューヨーク市警の若い巡査部 1→1');
      eq('一覧に無い番号', f('0 9\n1 1\n2 1\n3 2', 4), '1→1 2→1 3→2');
      eq('7割に足りないと、読めなかったことにする', [f(Array.from({ length: 70 }, (_, i) => i + ' 1').join('\n'), 100) !== null, f(Array.from({ length: 69 }, (_, i) => i + ' 1').join('\n'), 100)], [true, null]);
      const g = (s) => (readCast(s) || []).map((x) => x.n + x.name).join(' ');
      eq('一覧: 番号が飛んでいても、順に付け直す', g(JSON.stringify({ cast: [{ n: 1, name: 'ダナ' }, { n: 2, name: '' }, { n: 5, name: 'サラ' }] })), '1ダナ 2サラ');
      eq('一覧: 囲み付き', g('```json\n' + JSON.stringify({ cast: [{ name: 'ダナ' }, { name: 'ミロ' }] }, null, 2) + '\n```'), '1ダナ 2ミロ');
      eq('一覧: 切れた答えで1人しか読めないのは、使わない', readCast('{"cast":[{"n":1,"name":"ダナ","full":"","who":"","hint":"","tags":[]},{"n":2,"na'), null);
    },

    async やさしい英語(eq) {
      const S = Array.from({ length: 40 }, (_, i) => `He was apprehended by the constabulary number ${i}.`);
      const q = (o = {}) => ({ action: 'yaku', to: 'easy', wait: 60, level: 2, lang: 'en', title: '渇水', before: [], lines: S, ...o });
      const good = S.map((x, i) => (i % 2 ? '' : `{"i":${i},"t":"The police caught him ${i}."}`)).filter(Boolean).join('\n') + '\n{"end":1}';
      const secret = [{ k: 'gemini_key', v: 'KEY' }, { k: 'gemini_models', v: JSON.stringify({ text: ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.5-flash-lite'] }) }];
      for (const [n, ai] of [['遅いとき', (m) => ({ ms: big(m) ? 8000 : 22000, text: good })], ['混んでいるとき', () => ({ status: 503, body: '{}' })]]) {
        L.reset({ secret, speed: 60, ai });
        L.ai = ai;
        await L.gate(q());
        eq(n + 'も、回数の少ない大きい AI には頼まない', who((c) => big(c.model)), 0);
      }
      const five = S.slice(0, 5);
      for (const [n, t] of [
        ['1行の配列', '[' + five.map((x, i) => `{"i":${i},"t":"He got caught ${i}."}`).join(',') + ',{"end":1}]'],
        ['何行かに分けた形', five.map((x, i) => `{\n  "i": ${i},\n  "t": "He got caught ${i}."\n}`).join('\n') + '\n{\n  "end": 1\n}'],
        ['番号が文字', five.map((x, i) => `{"i":"${i}","t":"He got caught ${i}."}`).join('\n') + '\n{"end":1}'],
        ['1行にいくつも', five.map((x, i) => `{"i":${i},"t":"He got caught ${i}."}`).join(' ') + '\n{"end":1}'],
      ]) {
        L.reset({ secret, speed: 100 });
        L.ai = () => ({ ms: 3000, text: t });
        eq(n + 'も読める', (await L.gate(q())).body.items.length, 5);
      }
      L.reset({ secret, speed: 100 });
      let k = 0;
      L.ai = () => ({ ms: 3000, text: k++ ? good : '{"i":0,"t":"He got caught."}\n{"i":1,"t":"He got' });
      eq('途中で切れた答えは使わず、もう一度頼む', [(await L.gate(q())).body.items.length, L.calls.length], [20, 2]);
      L.reset({ secret, speed: 100 });
      L.ai = () => ({ ms: 3000, text: '{"end":1}' });
      eq('直す所が無い', (await L.gate(q())).body, { items: [] });
      eq('2回めは控えから', [(await L.gate(q())).body, L.calls.length], [{ items: [] }, 1]);
      L.reset({ secret, speed: 60 });
      L.ai = () => ({ chunks: [{ after: 800, raw: 'data: {"promptFeedback":{"blockReason":"PROHIBITED_CONTENT"}}\r\n\r\n' }] });
      eq('断られたら、そう返して、くり返し頼まない', [(await L.gate(q())).body, (await L.gate(q())).body, L.calls.length], [{ items: [], no: 1 }, { items: [], no: 1 }, 2]);
    },

    async 今日の分を使い切る(eq) {
      for (const [n, base, want] of [['冬の朝7時', Date.UTC(2026, 11, 23, 22), '12-24 17:05'], ['冬の17:10', Date.UTC(2026, 11, 24, 8, 10), '12-25 17:05'], ['夏の夜21時', Date.UTC(2027, 6, 1, 12), '07-02 17:05']]) {
        L.reset({ base, speed: 60 });
        L.ai = () => ({ status: 429, body: day('Day') });
        await app(cast());
        const k = L.calls.length;
        const b = await app(cast());
        eq(n + ': 休むあいだは頼まず、次に来る時刻を返す', [L.calls.length - k, new Date(L.now() + b.r.later * 1000 + 9 * 3600e3).toISOString().slice(5, 16).replace('T', ' ')], [0, want]);
      }
      L.reset({ speed: 60 });
      L.ai = () => ({ status: 429, body: day('Minute') });
      await app(cast());
      eq('1分の上限なら、1分ほどで戻る', (await app(cast())).r.later < 60, true);
      // 大きい AI が全部休みのときの行は、小さい AI 3回の一致だけ
      L.reset({ speed: 60 });
      put();
      rest(9e6);
      let k = 0;
      L.ai = () => {
        const m = k++;
        return { ms: 9000, text: ans(0, 60, (i) => (m === 2 && i % 5 === 0 ? 3 : (i % 2) + 1)) };
      };
      const s = await app(lines(0, 60));
      eq('小さい AI: 3回そろった所だけ出す', [count(s.r), s.r.n[0], !!s.r.lite, who((c) => big(c.model))], [48, 0, true, 0]);
    },

    async 途中で裏側が止まる(eq) {
      for (const when of [5000, 60000]) {
        L.reset({ speed: 100 });
        L.ai = () => ({ ms: 50000, text: JSON.stringify(CAST) });
        const w = L.worker();
        setTimeout(() => L.kill(w), when / L.speed);
        let r = null;
        for (let k = 0; k < 5 && !(r && r.cast); k++) {
          if (k) await L.sleep(15000);
          r = (await app(cast())).r;
        }
        eq(when / 1000 + '秒で止まっても、あとで一覧が出る', names(r), 'ダナ,ミロ,サラ');
      }
    },

    async 小さいAIの答えの作り直し(eq) {
      const setup = async () => {
        L.reset({ speed: 100 });
        put();
        rest(3600e3);
        L.ai = () => ({ ms: 9000, text: ans(0, 60, () => 1) });
        await app(lines(0, 60));
        const k = [...L.cache.keys()].find((x) => /:0-60:/.test(x));
        const d = L.cache.get(k);
        L.cache.set(k, { ...d, lite: d.lite - 4 * 3600e3 }); // 4時間前に作ったことにする
        L.cache.set('rest1', {});
        L.calls.length = 0;
        L.workers.forEach((w) => L.kill(w)); // 時間がたって、裏側は入れ替わっている
        return k;
      };
      await setup();
      L.ai = (m) => ({ ms: big(m) ? 60000 : 9000, text: ans(0, 60, () => 2) });
      const a = await app(lines(0, 60));
      eq('作り直しを待たせず、前の答えをすぐ出す', [a.sec < 5, a.r.n[0]], [true, 1]);
      const p = await app({ action: 'yaku', to: 'who', step: 'lines', peek: 1, id: 'netflix-x', from: 0, upto: 60 });
      eq('作り直しの途中ののぞき見は、前の答え', p.r.n && p.r.n[0], 1);
      const k = L.calls.length;
      await L.sleep(20000);
      eq('作り直しの途中にもう一度頼まれても、二重に作らない', [(await app(lines(0, 60))).r.n[0], L.calls.filter((c) => big(c.model)).length], [1, 1]);
      await L.sleep(60000);
      const b = await app(lines(0, 60));
      eq('次に開いたら、新しい答え', [b.r.n[0], !!b.r.lite], [2, false]);
      // 作り直しの途中で裏側が止まり、そのあと AI がつながらない
      let key = await setup();
      L.ai = () => ({ ms: 90000, text: ans(0, 60, () => 2) });
      const w = L.worker();
      setTimeout(() => L.kill(w), 40000 / L.speed);
      await app(lines(0, 60));
      await L.sleep(70000);
      L.ai = () => ({ status: 503, body: '{}' });
      eq('止まったあとも、前の答えが出る', (await app(lines(0, 60))).r.n[0], 1);
      await L.sleep(100000);
      eq('混雑が続いても、前の答えは消えない', [(await app(lines(0, 60))).r.n[0], L.cache.has(key)], [1, true]);
    },

    async 日本語の字幕なしで作った一覧(eq) {
      L.reset({ speed: 100 });
      let k = 0;
      L.ai = () => ({ ms: 20000, text: JSON.stringify(k++ ? { cast: [person('デイナ'), person('ミロ')] } : CAST) });
      await app(cast('netflix-x', { ja: 0 }));
      await app(cast('netflix-x', { ja: 0 }));
      eq('日本語なしのままなら、作り直さない', L.calls.length, 1);
      eq('日本語が付いたら、作り直す', names((await app(cast())).r), 'デイナ,ミロ');
      await app(cast());
      await app(cast('netflix-x', { ja: 0 }));
      eq('作り直すのは1回だけ', L.calls.length, 2);
    },

    async 行の答えが切れたとき(eq) {
      const set = () => {
        L.reset({ speed: 100 });
        put();
      };
      set();
      L.ai = (m) => (big(m) && /3\.5/.test(m) ? { chunks: [{ after: 20000, text: ans(200, 380) + '\n' }, { after: 100, raw: err }] } : { ms: 9000, text: ans(200, 450) });
      eq('途中で切れたら、次の AI の全部そろった答えを使う', count((await app(lines(200, 450))).r), 250);
      set();
      L.ai = (m) => (big(m) ? { chunks: [{ after: 20000, text: ans(200, 380) + '\n' }, { after: 100, raw: err }] } : { ms: 9000, text: ans(200, 450) });
      const a = await app(lines(200, 450));
      eq('全部切れたら、書けた所までを使い、あとで作り直す', [count(a.r), !!a.r.lite], [180, true]);
      set();
      L.ai = (m) => ({ ms: 5000, text: Array.from({ length: 60 }, (_, i) => i + ' ' + (i === 5 ? '+店員?' : i === 6 ? '1?' : i === 7 ? '+警官 ?' : i === 8 ? (big(m) ? '+店員' : '+犯人') : i === 9 ? '+店員' : 1)).join('\n') });
      const c = (await app(lines(0, 60))).r;
      eq('迷った役目と、食いちがった役目には「?」', [5, 6, 7, 8, 9, 10].map((i) => c.n[i] + c.sure[i]), ['店員0', '10', '警官0', '店員0', '店員1', '11']);
      set();
      rest(9e6);
      L.ai = () => ({ ms: 5000, text: ans(0, 60, () => '2?') });
      const e = (await app(lines(0, 60))).r;
      eq('小さい AI が3つとも迷っていたら「?」', [e.n[0], e.sure[0]], [2, '0']);
    },

    async 変な頼み方(eq) {
      L.reset({ speed: 100 });
      L.ai = (m, c) => ({ ms: 2000, text: isCast(c) ? JSON.stringify(CAST) : ans(0, 60) });
      const t = async (n, b, st, o) => eq(n, [(await L.gate(b, o)).status, L.calls.length], [st, 0]);
      await t('合言葉なし', cast(), 401, { key: '' });
      await t('合言葉ちがい', cast(), 401, { key: 'chigau-kagi' });
      await t('空の本文', '', 400);
      await t('JSON でない', 'abc', 400);
      await t('知らない to', { action: 'yaku', to: 'zzz' }, 400);
      for (const to of ['bun', 'idiom', 'en']) {
        const q = { action: 'yaku', to, lang: 'en', title: 'X', line: 'I gave it up.', lines: ['I gave it up.'] };
        await t(to + ': 合言葉なし', q, 401, { key: '' });
        await t(to + ': 合言葉ちがい', q, 401, { key: 'chigau-kagi' });
        await t(to + ': 名前ちがい', { ...q, action: to }, 400);
      }
      await t('文のカード: 文が無い', { action: 'yaku', to: 'bun', line: '  ' }, 502);
      for (const [n, q] of [['熟語さがし: 行が無い', { to: 'idiom' }], ['熟語さがし: 行が配列でない', { to: 'idiom', lines: 'abc' }], ['英語への訳: 行が無い', { to: 'en', lines: [] }]]) eq(n, [(await L.gate({ action: 'yaku', ...q })).body, L.calls.length], [{ items: [] }, 0]);
      await t('知らない action', { action: 'lab' }, 400);
      await t('番号が逆', { ...lines(0, 60), from: 60, upto: 0 }, 502);
      await t('多すぎる行', { ...lines(0, 60), upto: 261 }, 502);
      await t('台本が短い', cast('netflix-a', { text: 'x' }), 502);
      await t('のぞき見に番号が無い', { action: 'yaku', to: 'who', step: 'lines', peek: 1, id: 'x' }, 502);
    },

    async ウィキペディアが遅い(eq) {
      for (const [n, wiki] of [['答えない', async (u, nap) => (await nap(1e7), {})], ['いつも混雑', async () => ({ error: { code: 'maxlag' } })], ['JSON でない', async () => '<html>']]) {
        L.reset({ speed: 60, wiki });
        L.ai = () => ({ ms: 2000, text: JSON.stringify(CAST) });
        const a = await app(cast('netflix-w'));
        eq(n + ': 待ちすぎずに一覧を作る', [names(a.r), a.r.wiki, L.calls[0].t < 12], ['ダナ,ミロ,サラ', false, true]);
      }
      L.reset({ speed: 60, wiki: async (u) => (/titles=/.test(u) ? { query: { pages: [{ title: '渇水 (テレビドラマ)', revisions: [{ slots: { main: { content: "'''渇水'''は…\n== あらすじ ==\nあ\n== 登場人物 ==\n; ダナ・リー\n: 演 - [[役者A|役者エー]]<ref name=\"a\">{{Cite web|url=x}}</ref>、[[船長]]。<!-- かくし -->\n; ミロ\n: '''整備士'''。{{仮リンク|サラ|en|Sara}}の弟。無口だが、機械のことならだれよりもくわしい。\n== 外部リンク ==\nい" } } }] }] } } : {}) });
      L.ai = () => ({ ms: 2000, text: JSON.stringify(CAST) });
      const a = await app(cast('netflix-w'));
      const ref = /=== 参考: 登場人物[^\n]*\n([\s\S]*?)\n\n===/.exec(L.calls[0].text);
      eq('登場人物の所だけを、読みやすくして渡す', [a.r.wiki, ref && ref[1]], [true, '(渇水 (テレビドラマ))\n; ダナ・リー\n: 演 - 役者エー、船長。\n; ミロ\n: 整備士。サラの弟。無口だが、機械のことならだれよりもくわしい。']);
      eq('相手に、本人のことを何も書かない', [...new Set(L.log.filter((x) => x[0] === 'wiki').map((x) => x[3]))], ['{"User-Agent":"futajimaku/1.0 (personal subtitle reader)"}']);
    },

    async AIが断る作品(eq) {
      const block = { chunks: [{ after: 3000, raw: 'data: {"promptFeedback":{"blockReason":"PROHIBITED_CONTENT"}}\r\n\r\n' }] };
      const good = { ms: 5000, text: JSON.stringify(CAST) };
      L.reset({ speed: 200 });
      L.ai = () => block;
      eq('一覧: 読めない台本だと返す', (await app(cast())).r, { error: 'AI が読めない台本です' });
      const b = await app(cast());
      eq('一覧: 次からは頼まずに、待ってもらう', [b.r.no, b.r.later > 10000, L.calls.length], [1, true, 3]);
      L.cache.set('wh1:netflix-x:no', Object.fromEntries(Object.keys(L.cache.get('wh1:netflix-x:no')).map((m) => [m, L.now() - 1])));
      L.ai = () => good;
      eq('一覧: 時間がたったら、もう一度ためす', names((await app(cast())).r), 'ダナ,ミロ,サラ');
      L.reset({ speed: 200 });
      L.ai = () => ({ ms: 5000, text: 'すみません、お手伝いできません。' });
      await app(cast());
      eq('一覧: 読めない答えばかりのときも同じ', (await app(cast())).r.no, 1);
      L.reset({ speed: 200 });
      L.ai = (m) => (/3\.6/.test(m) ? block : { status: 503, body: '{}' });
      eq('一覧: ほかの AI が混んでいるだけなら、混雑のせいだと返す', (await app(cast())).r.error, 'AI が混み合っています');
      const w = (await app(cast())).r;
      eq('一覧: 断ったのが1つだけなら、混雑が明けるころに、また来てもらう', [w.later > 60 && w.later <= 120, w.no], [true, undefined]);
      await L.sleep(125_000);
      L.ai = (m) => (/3\.6/.test(m) ? block : good);
      const k6 = who((c) => /3\.6/.test(c.model));
      eq('一覧: 混雑が明けたら、断った AI のほかに頼んで出す', [names((await app(cast())).r), who((c) => /3\.6/.test(c.model)) - k6], ['ダナ,ミロ,サラ', 0]);
      L.reset({ speed: 200 });
      put();
      L.ai = () => block;
      const c = (await app(lines(0, 60))).r;
      const k = L.calls.length;
      eq('行: だれも答えられない所は、名前の無いまま控える', [c.n.length, count(c), !!c.lite, who((x) => big(x.model))], [60, 0, true, 3]);
      await app(lines(0, 60));
      eq('行: 同じ所を、何度も頼まない', L.calls.length, k);
      L.reset({ speed: 200 });
      put();
      L.ai = (m) => (big(m) ? block : { ms: 4000, text: ans(0, 60) });
      const d = (await app(lines(0, 60))).r;
      eq('行: 大きい AI だけが断ったら、小さい AI の答えを使う', [count(d), d.sure[0]], [60, '1']);
      // 断られた所だけの話。ほかの所は、同じ AI にも頼む
      const kb = who((x) => big(x.model));
      L.ai = () => ({ ms: 4000, text: ans(60, 200) });
      eq('行: 1か所で断られても、ほかの所は大きい AI に頼む', [count((await app(lines(60, 200))).r), who((x) => big(x.model)) - kb], [140, 1]);
      // 大きい AI は断り、小さい AI は混んでいるだけ
      L.reset({ speed: 200 });
      put();
      L.ai = (m) => (big(m) ? block : { status: 503, body: '{}' });
      eq('行: 小さい AI が混んでいるだけなら、名前なしとは決めない', [(await app(lines(0, 60))).r.error, [...L.cache.keys()].filter((x) => /:0-60:(?!no)/.test(x)).length], ['AI が混み合っています', 0]);
      const kc = who((x) => big(x.model));
      L.ai = (m) => (big(m) ? block : { ms: 4000, text: ans(0, 60) });
      eq('行: 聞き直しでは、断った AI にはもう頼まない', [count((await app(lines(0, 60))).r), who((x) => big(x.model)) - kc], [60, 0]);
      // 小さい AI は断り、大きい AI は混んでいるだけ
      L.reset({ speed: 200 });
      put();
      L.ai = (m) => (big(m) ? { status: 503, body: '{}' } : block);
      eq('行: 大きい AI が混んでいるだけなら、名前なしとは決めない', [(await app(lines(0, 60))).r.error, [...L.cache.keys()].filter((x) => /:0-60:(?!no)/.test(x)).length], ['AI が混み合っています', 0]);
      // 前に出ていた名前は、断られても混んでいても消さない
      for (const [n, f] of [['混んでいる', { status: 503, body: '{}' }], ['断る', block]]) {
        L.reset({ speed: 200 });
        put();
        rest(3600e3);
        L.ai = () => ({ ms: 4000, text: ans(0, 60) });
        await app(lines(0, 60));
        const key = [...L.cache.keys()].find((x) => /:0-60:(?!no)/.test(x));
        L.cache.set(key, { ...L.cache.get(key), lite: L.now() - 4 * 3600e3 });
        L.cache.set('rest1', {});
        L.workers.forEach((x) => L.kill(x));
        L.ai = (m) => (big(m) ? block : f);
        await app(lines(0, 60));
        await L.sleep(60_000);
        eq('行: 作り直しで大きい AI が断り、小さい AI が' + n + 'とき、前の名前を残す', count((await app(lines(0, 60))).r), 60);
      }
    },

    async 考えすぎて切れるAI(eq) {
      L.reset({ speed: 200 });
      L.ai = (m) => (/3\.6/.test(m) ? { chunks: [{ after: 95000, text: '{"cast":[', fin: 'MAX_TOKENS' }] } : { ms: 45000, text: JSON.stringify(CAST) });
      await app(cast());
      const k = L.calls.length;
      const b = await app(cast());
      eq('次は、ほかの AI から頼む', [names(b.r), /3\.6/.test(L.calls[k].model)], ['ダナ,ミロ,サラ', false]);
      // すぐに切れただけなら、休ませない(ほかの AI で間に合う)
      L.reset({ speed: 200 });
      put();
      L.ai = (m) => (big(m) ? { chunks: [{ after: 2000, raw: err }] } : { ms: 3000, text: ans(0, 60) });
      eq('短い混雑でも名前は出る', count((await app(lines(0, 60))).r), 60);
      eq('すぐに切れただけの AI は、休ませない', L.cache.get('rest1') || {}, {});
      const n = who((c) => big(c.model));
      L.ai = () => ({ ms: 3000, text: ans(60, 200) });
      await app(lines(60, 200));
      eq('次の頼みは、また大きい AI から', who((c) => big(c.model)) - n, 1);
    },

    async 大きいAIの分を残す(eq) {
      const secret = [{ k: 'gemini_key', v: 'KEY' }, { k: 'gemini_models', v: JSON.stringify({ text: ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite'] }) }];
      const e = { action: 'explain', word: 'go', line: 'We need to go now.', lang: 'en', ja: 'もう行かないと' };
      const mean = '{"word":"go","mean":"行く","note":""}';
      L.reset({ speed: 60, secret });
      L.ai = () => ({ ms: 5300, text: mean });
      eq('言葉の意味: 遅いだけなら、大きい AI に頼まない', [(await L.gate(e)).body.mean, who((c) => big(c.model))], ['行く', 0]);
      L.reset({ speed: 60, secret });
      L.ai = (m) => (big(m) ? { ms: 900, text: mean } : { status: 503, body: '{}' });
      eq('言葉の意味: 小さい AI がだめなら、大きい AI に1回だけ頼む', [(await L.gate(e)).body.mean, L.calls.map((c) => c.model.slice(7))], ['行く', ['3.5-flash-lite', '3.1-flash-lite', '3.5-flash-lite', '3.5-flash']]);
      L.reset({ speed: 40, secret });
      L.ai = (m) => (big(m) ? { ms: 2500, text: mean } : { chunks: [], hang: true });
      const t0 = L.now();
      const h = await L.gate(e, { quit: 18_000 });
      eq('言葉の意味: 小さい AI が黙ったままなら、待っているあいだに大きい AI に1回だけ頼む', [h.body && h.body.mean, L.now() - t0 < 15_000, L.calls.map((c) => c.model.slice(7))], ['行く', true, ['3.5-flash-lite', '3.1-flash-lite', '3.5-flash-lite', '3.5-flash']]);
      L.reset({ speed: 40, secret });
      L.ai = () => ({ chunks: [], hang: true });
      const h2 = await L.gate(e, { quit: 18_000 });
      eq('言葉の意味: だれも答えないときも、アプリが待っているうちに返す', [h2.status, h2.body && h2.body.error, L.calls.length], [502, 'いまは AI につながりません', 4]);
      L.reset({ speed: 60, secret });
      L.ai = () => ({ status: 503, body: '{}' });
      await L.gate({ action: 'yaku', lang: 'en', title: 'X', lines: ['Hello there.'] });
      eq('朝の配信が使う AI には、手を付けない', [who((c) => /3\.8/.test(c.model)), who((c) => big(c.model))], [0, 2]);
    },

    async つながらないとき(eq) {
      const e = { action: 'explain', word: 'go', line: 'We need to go now.', lang: 'en', ja: 'もう行かないと' };
      L.reset({ speed: 60, dbDown: true });
      L.ai = () => ({ ms: 900, text: '{"word":"go","mean":"行く","note":""}' });
      const a = await L.gate(e);
      eq('控えの置き場が止まっているだけなら、合言葉のせいにしない', [a.status, a.body.error], [502, 'いまはつながりません']);
      L.dbDown = false;
      eq('戻れば通る', (await L.gate(e)).body.mean, '行く');
      L.reset({ speed: 60, secret: [] });
      L.ai = () => ({ ms: 900, text: '{"word":"go","mean":"行く","note":""}' });
      const w = L.worker();
      eq('鍵を読めなかったとき', (await L.gate(e, { worker: w })).body.error, 'いまは AI につながりません');
      L.secret = [{ k: 'gemini_key', v: 'KEY' }];
      eq('次の頼みでは、鍵を読み直す', (await L.gate(e, { worker: w })).body.mean, '行く');
    },

    async 半分の答え(eq) {
      const S = Array.from({ length: 40 }, (_, i) => 'Line number ' + i);
      const ask = (c) => c.text.split('セリフ ===\n')[1].split('\n').map((x) => +/^\d+/.exec(x)[0]);
      L.reset({ speed: 60 });
      L.ai = (m, c, nth, tot) => {
        const xs = ask(c).map((i) => JSON.stringify({ i, ja: '訳' + i }));
        return tot < 3 ? { chunks: [{ after: 1500, text: xs.slice(0, 8).join('\n') + '\n' }, { after: 100, raw: err }] } : { ms: 1500, text: xs.join('\n') };
      };
      eq('訳: 2回続けて切れても、残りを頼む', (await L.gate({ action: 'yaku', lang: 'en', title: 'X', lines: S })).body.items.length, 40);
      L.reset({ speed: 60 });
      L.ai = () => ({ ms: 1500, text: '{"i":0,"t":"I was late."}\n{"i":0,"t":"So I ran."}\n{"i":1,"t":"Stop it."}\n{"i":1,"t":"Stop it."}\n{"end":1}' });
      eq('やさしい英語: 1つの文を2行に分けて返したら、つなげる', (await L.gate({ action: 'yaku', to: 'easy', level: 2, lines: ['Running behind, I sprinted.', 'Knock it off.'] })).body.items, [{ i: 0, t: 'I was late. So I ran.' }, { i: 1, t: 'Stop it.' }]);
      L.reset({ speed: 200 });
      L.cache.set('wh1:netflix-x:cast', { cast: Array.from({ length: 13 }, (_, i) => ({ n: i + 1, ...person('人' + i) })), ja: 1 });
      L.ai = (m) => (big(m) ? { chunks: [{ after: 5000, text: ans(0, 50, () => 12) + '\n50 1' }, { after: 100, raw: err }] } : { status: 503, body: '{}' });
      const r = (await app(lines(0, 60))).r;
      eq('行: 切れた最後の行は、番号が欠けているかもしれないので使わない', [r.n[49], r.n[50], r.sure[50]], [12, 0, '0']);
      const { readWho } = L.worker().x;
      const m = readWho('0 2\n0 3\n1 2\n1 2\n2 1', 0, 3, CAST.cast);
      eq('行: 同じ行に、ちがう人が2度書いてあれば「?」', [0, 1, 2].map((i) => m.get(i).c + (m.get(i).q ? '?' : '')), ['2?', '2', '1']);
    },

    async 訳を断られたとき(eq) {
      const S = Array.from({ length: 40 }, (_, i) => 'Line number ' + i);
      const asked = (c) => c.text.split('セリフ ===\n')[1].split('\n').map((x) => +/^\d+/.exec(x)[0]);
      const y = (o = {}) => ({ action: 'yaku', lang: 'en', title: 'X', lines: S, ...o });
      const out = (xs) => xs.map((i) => JSON.stringify({ i, ja: '訳' + i })).join('\n');
      const none = (r) => S.map((_, i) => i).filter((i) => !r.body.items.some((x) => x.i === i));
      const shut = { chunks: [{ after: 800, raw: 'data: {"promptFeedback":{"blockReason":"PROHIBITED_CONTENT"}}\r\n\r\n' }] };
      // 書いている途中で、7番だけを断る
      L.reset({ speed: 60 });
      L.ai = (m, c) => {
        const xs = asked(c);
        const at = xs.indexOf(7);
        return at < 0 ? { ms: 1500, text: out(xs) } : { chunks: [{ after: 900, text: out(xs.slice(0, at)) + '\n{"i":7,"ja":"' }, { after: 100, text: '', fin: 'SAFETY' }] };
      };
      eq('途中で断られたら、その行だけを飛ばす', [none(await L.gate(y())), L.calls.length, who((c) => big(c.model))], [[7], 2, 0]);
      const k = L.calls.length;
      eq('飛ばした行があっても、控えから出す', [none(await L.gate(y())), L.calls.length], [[7], k]);
      // どの行かを言わずに断る(33番がある限り、はじめから断る)
      L.reset({ speed: 60 });
      L.ai = (m, c) => (asked(c).includes(33) ? shut : { ms: 1500, text: out(asked(c)) });
      const a = await L.gate(y());
      eq('はじめから断られたら、半分ずつに分けて、だめな所だけを残す', [none(a).includes(33), none(a).length <= 3, who((c) => big(c.model))], [true, true, 0]);
      const ka = L.calls.length;
      await L.gate(y());
      eq('その控えも使う', L.calls.length, ka);
      // 何を渡しても断る
      L.reset({ speed: 60 });
      L.ai = () => shut;
      const b = await L.gate(y());
      eq('全部断られたら、そう返す(混雑とは言わない)', [b.status, b.body, L.calls.length <= 10, who((c) => big(c.model))], [200, { items: [], no: 1 }, true, 0]);
      const kb = L.calls.length;
      eq('断られた所は、くり返し頼まない', [(await L.gate(y())).body, L.calls.length], [{ items: [], no: 1 }, kb]);
      await L.sleep(1000);
      L.base += 73 * 3600e3;
      L.ai = (m, c) => ({ ms: 1500, text: out(asked(c)) });
      eq('何日かたったら、もう一度頼む', none(await L.gate(y())), []);
      // 配列で囲む・何行かに分けて書く
      for (const [n, f] of [['1行の配列', (xs) => JSON.stringify(xs.map((i) => ({ i, ja: '訳' + i })))], ['字下げした配列', (xs) => JSON.stringify(xs.map((i) => ({ i, ja: '訳' + i })), null, 2)], ['かこみの印つき', (xs) => '```json\n' + out(xs) + '\n```']]) {
        L.reset({ speed: 60 });
        L.ai = (m, c) => ({ ms: 1500, text: f(asked(c)) });
        eq(n + 'でも読める', [none(await L.gate(y())), L.calls.length], [[], 1]);
      }
      // とても遅いとき
      L.reset({ speed: 60 });
      L.ai = (m, c) => ({ chunks: asked(c).map((i, n) => ({ after: 4000, text: out([i]) + '\n', ...(n === asked(c).length - 1 ? { fin: 'STOP' } : {}) })) });
      const t0 = L.now();
      const d = await L.gate(y());
      eq('遅いときは、アプリが待っているうちに、できた分を返す', [d.status, d.body && d.body.items.length > 12, L.now() - t0 < 80_000], [200, true, true]);
    },

    async 文のカード(eq) {
      const LINE = 'Look, I gave it up years ago. You can’t get away with this.';
      const q = (o = {}) => ({ action: 'yaku', to: 'bun', wait: 20, lang: 'en', line: LINE, ja: 'とっくにやめた 逃げきれないぞ', title: '渇水', before: ['a1', 'b2', 'c3', 'd4'], after: ['e5', 'f6'], ...o });
      const part = (t, o = {}) => ({ t, base: 'base of ' + t, mean: t + 'の意味', note: 'ひとこと', ...o });
      const full = (o = {}) => ({ ja: 'とっくにやめたんだ。逃げきれると思うな。', parts: [part('gave it up'), part('get away with')], gram: 'years ago があるので過去形', ex: { en: 'I gave up smoking.', ja: 'たばこをやめた。' }, ...o });
      const set = (f, o = {}) => (L.reset({ speed: 60, ...o }), (L.ai = f));
      const one = async (x, o) => (set(() => ({ ms: 1500, text: typeof x === 'string' ? x : JSON.stringify(x) })), await L.gate(q(o)));
      const ts = (r) => r.body.parts.map((x) => x.t);

      const a = await one(full());
      eq('ふつうの答え', [a.status, a.body, L.calls.length], [200, full(), 1]);
      eq('小さい AI に、場面といっしょに頼む', [big(L.calls[0].model), L.calls[0].text], [false, `作品: 渇水\n前のセリフ:\nb2\nc3\nd4\nこのセリフ: ${LINE}\n日本語の字幕: とっくにやめた 逃げきれないぞ\n次のセリフ: f6`]);
      eq('2回めは控えから', [(await L.gate(q())).body, L.calls.length, [...L.cache.keys()].map((k) => k.slice(0, 4))], [full(), 1, ['bu1:']]);
      await L.gate(q({ ja: '' }));
      eq('日本語の字幕がちがえば、頼み直す', [L.calls.length, L.calls[1].text.includes('日本語の字幕')], [2, false]);

      eq('文に無い表現は捨てる', ts(await one(full({ parts: [part('gave it up'), part('give up'), part('call it a day')] }))), ['gave it up']);
      eq('単語の途中や、意味の無い物も捨てる', ts(await one(full({ parts: [part('gave it up'), part('ears ago'), part('get a'), part('years', { mean: '' }), part('years ago')] }))), ['gave it up', 'years ago']);
      eq("大文字小文字・’ と '・はしの句読点がちがっても、文に書いてあるとおりに直す", ts(await one(full({ parts: [part("you can't"), part('…Get away with '), part('look,')] }))), ['You can’t', 'get away with', 'Look']);
      eq('文の記号は、そのままの字として探す', ts(await one(full({ parts: [part('.*'), part('(up|it)'), part('$5 (or so)')] }), { line: 'It cost $5 (or so) to fix it up.' })), ['$5 (or so)']);
      eq('重なる物は、先に挙げたほうだけ', ts(await one(full({ parts: [part('gave it up'), part('it up years'), part('gave it up'), part('years ago')] }))), ['gave it up', 'years ago']);
      eq('4つまで', ts(await one(full({ parts: ['Look', 'gave it up', 'years ago', 'You can’t', 'get away with'].map((t) => part(t)) }))).length, 4);
      const c = (await one(full({ parts: [part('gave it up', { base: '', note: undefined })], gram: null }))).body;
      eq('もとの形・ひとこと・つくりが無いとき', [c.parts, c.gram], [[{ t: 'gave it up', base: 'gave it up', mean: 'gave it upの意味', note: '' }], '']);
      eq('はじめの表現を捨てたら、その例文も出さない', (await one(full({ parts: [part('give up'), part('get away with')] }))).body.ex, null);
      for (const [n, ex] of [['無い', null], ['訳が無い', { en: 'I gave up.' }], ['同じ文', { en: LINE.toUpperCase(), ja: 'あ' }], ['日本語のまま', { en: '私はやめた', ja: '私はやめた' }], ['文字だけ', 'I gave up.']]) eq('例文が' + n + 'ときは null', (await one(full({ ex }))).body.ex, null);
      eq('挙げた表現と関係のない例文は出さない', (await one(full({ ex: { en: 'I had to turn down the offer.', ja: '断った。' } }))).body.ex, null);
      eq('表現が1つも無い文', (await one({ ja: 'ダナはどこ?', parts: [], gram: '', ex: null })).body, { ja: 'ダナはどこ?', parts: [], gram: '', ex: null });
      for (const parts of ['gave it up', { t: 'gave it up' }, null, [null, 3, 'x', [], { t: {}, mean: 1 }]]) eq('くずれた parts: ' + JSON.stringify(parts), [(await one(full({ parts }))).status, ts(await L.gate(q()))], [200, []]);
      const long = (await one({ ja: 'あ'.repeat(999), parts: [part('gave it up', { base: 'b'.repeat(999), mean: 'い'.repeat(999), note: 'う'.repeat(999) })], gram: 'え'.repeat(999), ex: { en: 'gave ' + 'x'.repeat(999), ja: 'お'.repeat(999) } })).body;
      eq('長すぎる答えは切る', [long.ja, long.parts[0].base, long.parts[0].mean, long.parts[0].note, long.gram, long.ex.en, long.ex.ja].map((x) => x.length), [300, 60, 40, 80, 100, 160, 120]);

      for (const [n, t] of [['JSON でない', 'すみません、分かりません。'], ['途中で切れた', JSON.stringify(full()).slice(0, 120)], ['訳が無い', JSON.stringify(full({ ja: '' }))]]) {
        set((m, x, nth, all) => ({ ms: 1500, text: all === 1 ? t : JSON.stringify(full()) }));
        eq(n + '答えは使わず、もう1つの AI に頼む', [(await L.gate(q())).body, L.calls.map((x) => x.model.slice(7))], [full(), ['3.5-flash-lite', '3.1-flash-lite']]);
      }
      eq('かこみの印つき', (await one('```json\n[' + JSON.stringify(full(), null, 2) + ']\n```')).body, full());
      set(() => ({ ms: 3000, text: JSON.stringify(full()) }));
      await L.gate(q());
      eq('3秒かかるだけなら、二重に頼まない', L.calls.length, 1);

      set(() => ({ chunks: [{ after: 800, raw: 'data: {"promptFeedback":{"blockReason":"PROHIBITED_CONTENT"}}\r\n\r\n' }] }));
      const no = await L.gate(q());
      eq('2つとも断ったら、そう伝える(大きい AI には頼まない)', [no.status, no.body, L.calls.length, who((x) => big(x.model))], [502, { error: 'このセリフは、AI(Gemini)が説明できませんでした' }, 2, 0]);
      eq('断られた文は、くり返し頼まない', [(await L.gate(q())).body, L.calls.length], [{ error: 'このセリフは、AI(Gemini)が説明できませんでした' }, 2]);
      const ck = [...L.cache.keys()].find((k) => k.startsWith('bu1:'));
      L.cache.set(ck, { ...L.cache.get(ck), until: L.now() - 1 });
      L.ai = () => ({ ms: 1500, text: JSON.stringify(full()) });
      eq('3日たったら、もう一度ためす', (await L.gate(q())).body, full());
      set((m, x, nth, all) => (all === 1 ? { chunks: [{ after: 800, raw: 'data: {"promptFeedback":{"blockReason":"PROHIBITED_CONTENT"}}\r\n\r\n' }] } : { ms: 1500, text: JSON.stringify(full()) }));
      eq('1つだけが断ったら、もう1つの答えを使う', [(await L.gate(q())).body, L.calls.length], [full(), 2]);
      set(() => ({ status: 503, body: '{}' }));
      const hot = await L.gate(q());
      eq('混んでいるとき', [hot.status, hot.body, L.cache.size], [502, { error: 'AI が混み合っています' }, 0]);
      set((m) => (big(m) ? { ms: 1500, text: JSON.stringify(full()) } : { status: 503, body: '{}' }));
      eq('小さい AI がだめなら、大きい AI に1回だけ頼む', [(await L.gate(q())).body, who((x) => big(x.model))], [full(), 1]);
      set(() => ({ chunks: [], hang: true }), { speed: 30 });
      const mute = await L.gate(q(), { quit: 20_000 });
      eq('だれも答えないときも、アプリが待っているうちに返す', [mute.status, mute.body && mute.body.error, mute.took < 18.5], [502, 'いまは AI につながりません', true]);

      set(() => ({ ms: 1000, text: JSON.stringify(full()) }));
      await L.gate(q({ line: 'word '.repeat(50_000), ja: 'あ'.repeat(50_000), title: 'い'.repeat(9999), before: Array(999).fill('x'.repeat(9999)), after: Array(999).fill('y'.repeat(9999)) }));
      eq('長すぎる頼みは、切ってから AI に渡す', L.calls[0].text.length < 2100, true);
    },

    async 熟語さがし(eq) {
      const S = ['I gave it up.', 'Where is Dana?', 'Let’s call it a day, and don’t put up with him.', 'Good morning.', 'Fair enough.'];
      const q = (o = {}) => ({ action: 'yaku', to: 'idiom', wait: 60, lang: 'en', title: '渇水', before: ['a', 'b', 'c', 'd', 'e'], lines: S, ...o });
      const row = (i, t, base, mean, o = {}) => ({ i, t, base, mean, ...o });
      const GOOD = [row(0, 'gave it up', 'give up', 'あきらめた'), row(2, 'call it a day', 'call it a day', '切り上げる'), row(2, 'put up with', 'put up with', 'がまんする'), row(4, 'Fair enough', 'fair enough', 'それもそうだ')];
      const text = (xs) => xs.map((x) => JSON.stringify(x)).join('\n') + '\n{"end":1}';
      const set = (f, o = {}) => (L.reset({ speed: 100, ...o }), (L.ai = f));
      const one = async (t, o) => (set(() => ({ ms: 2000, text: typeof t === 'string' ? t : text(t) })), await L.gate(q(o)));
      const ts = (r) => r.body.items.map((x) => x.i + x.t);

      const a = await one(GOOD);
      eq('ふつうの答え', [a.status, a.body, L.calls.length], [200, { items: GOOD }, 1]);
      eq('番号つきで、前の流れといっしょに頼む', L.calls[0].text, `作品: 渇水\n=== ここまでの流れ(選ばない) ===\nb\nc\nd\ne\n=== セリフ ===\n${S.map((x, i) => i + ': ' + x).join('\n')}`);
      eq('2回めは控えから', [(await L.gate(q({ before: [] }))).body, L.calls.length, [...L.cache.keys()].map((k) => k.slice(0, 4))], [{ items: GOOD }, 1, ['id1:']]);
      eq('熟語が無い所', (await one([])).body, { items: [] });
      eq('それも控える', [(await L.gate(q())).body, L.calls.length], [{ items: [] }, 1]);

      eq('その行に無い物は捨てる(ほかの行にはあっても)', ts(await one([GOOD[0], row(1, 'gave it up', 'x', 'y'), row(2, 'call it day', 'x', 'y'), row(3, 'good m', 'x', 'y')])), ['0gave it up']);
      eq('1語の単語と、長い文の丸ごとは捨てる', ts(await one([row(3, 'morning', 'x', 'y'), row(1, 'Dana?', 'x', 'y'), row(4, 'Fair …', 'x', 'y'), row(2, S[2], 'x', 'y'), GOOD[0]])), ['0gave it up']);
      eq('1行に2つまで・重ならない・行の順に並べる', ts(await one([GOOD[3], row(2, 'Let’s call it', 'x', 'y'), GOOD[1], GOOD[2], row(2, 'with him', 'x', 'y'), GOOD[0]])), ['0gave it up', '2Let’s call it', '2put up with', '4Fair enough']);
      eq('文に書いてあるとおりの字で返す', ts(await one([row(4, 'fair enough.', 'x', 'y'), row(2, "don't put up with", 'x', 'y')])), ['2don’t put up with', '4Fair enough']);
      eq('意味が無い物・番号が変な物は捨てる', ts(await one([row(0, 'gave it up', 'give up', ''), row(9, 'gave it up', 'x', 'y'), row(null, 'gave it up', 'x', 'y'), row(-1, 'gave it up', 'x', 'y'), GOOD[3]])), ['4Fair enough']);
      eq('もとの形が無ければ、出てくる形を入れる・ほかの欄は返さない', (await one([row(0, 'gave it up', '', 'あきらめた', { note: 'x', z: 1 })])).body.items, [row(0, 'gave it up', 'gave it up', 'あきらめた')]);
      const long = (await one([row(0, 'gave it up', 'b'.repeat(999), 'い'.repeat(999))])).body.items[0];
      eq('長すぎる答えは切る', [long.base.length, long.mean.length], [60, 40]);

      for (const [n, t] of [
        ['1行の配列', '[' + GOOD.map((x) => JSON.stringify(x)).join(',') + ',{"end":1}]'],
        ['字下げした配列', JSON.stringify([...GOOD, { end: 1 }], null, 2)],
        ['番号が文字', text(GOOD.map((x) => ({ ...x, i: String(x.i) })))],
        ['かこみの印つき', '```json\n' + text(GOOD) + '\n```'],
      ]) eq(n + 'も読める', (await one(t)).body.items, GOOD);
      for (const [n, t] of [['途中で切れた', text(GOOD).slice(0, 90)], ['終わりの印が無い', JSON.stringify(GOOD[0])], ['読めない', '{"i":0,"t":"gave it up"base}\n{"end":1}'], ['JSON でない', 'すみません、できません。']]) {
        set((m, x, nth, all) => ({ ms: 2000, text: all === 1 ? t : text(GOOD) }));
        eq(n + '答えは使わず、もう一度頼む', [(await L.gate(q())).body.items, L.calls.length], [GOOD, 2]);
      }

      set(() => ({ chunks: [{ after: 800, raw: 'data: {"promptFeedback":{"blockReason":"PROHIBITED_CONTENT"}}\r\n\r\n' }] }));
      const no = await L.gate(q());
      eq('断られたとき', [no.status, no.body, (await L.gate(q())).body, L.calls.length, who((x) => big(x.model))], [200, { items: [], no: 1 }, { items: [], no: 1 }, 2, 0]);
      set(() => ({ status: 503, body: '{}' }));
      const hot = await L.gate(q());
      eq('混んでいるとき', [hot.status, hot.body, L.cache.size, who((x) => big(x.model))], [502, { error: 'AI が混み合っています' }, 0, 0]);
      set((m, x) => ({ ms: 2000, text: text(x.text.split('セリフ ===\n')[1].split('\n').map((_, i) => row(i, 'gave it up', 'give up', 'y'))) }));
      const many = await L.gate(q({ lines: Array(300).fill('I gave it up. ' + 'x'.repeat(5000)), title: 'い'.repeat(9999), before: Array(99).fill('x'.repeat(9999)) }));
      eq('多すぎる・長すぎる頼みは、切ってから AI に渡す', [many.body.items.length, L.calls[0].text.length < 18_500], [40, true]);
    },

    async 英語への訳(eq) {
      const S = ['おい、待てよ。', '先輩、おはようございます。', 'もう帰る。', 'いただきます。'];
      const q = (o = {}) => ({ action: 'yaku', to: 'en', lang: 'ja', title: '渇水', level: 0, before: ['まえ'], lines: S, ...o });
      const asked = (c) => c.text.split('セリフ ===\n')[1].split('\n').map((x) => +/^\d+/.exec(x)[0]);
      const out = (xs) => xs.map((i) => JSON.stringify({ i, t: 'Line ' + i })).join('\n');
      const ok = (m, c) => ({ ms: 1500, text: out(asked(c)) });
      const set = (f, o = {}) => (L.reset({ speed: 60, ...o }), (L.ai = f));
      const all = S.map((_, i) => ({ i, t: 'Line ' + i }));

      set(ok);
      const a = await L.gate(q());
      eq('ふつうの答え', [a.status, a.body, L.calls.length], [200, { items: all }, 1]);
      eq('英語の字幕を作る人として頼む', [L.calls[0].sys.includes('英語字幕'), L.calls[0].rule.includes('読む人の力'), L.calls[0].text], [true, false, `動画: 渇水\n=== ここまでの流れ(訳さない) ===\nまえ\n=== 訳してほしいセリフ ===\n${S.map((x, i) => i + ': ' + x).join('\n')}`]);
      eq('2回めは控えから', [(await L.gate(q())).body, L.calls.length], [{ items: all }, 1]);
      await L.gate(q({ level: 1 }));
      await L.gate(q({ level: 2 }));
      eq('やさしさごとに、頼み方と控えを分ける', [L.calls.length, L.calls[1].rule.includes('B1'), L.calls[2].rule.includes('A2'), [...L.cache.keys()].map((k) => k.slice(0, 6)).sort()], [3, true, true, ['en1:0:', 'en1:1:', 'en1:2:']]);
      await L.gate(q({ level: 9 }));
      await L.gate(q({ level: 'x' }));
      eq('知らないやさしさは、ふつうと同じ', L.calls.length, 3);
      set((m, c) => ({ ms: 1500, text: c.sys.includes('英語字幕') ? out(asked(c)) : asked(c).map((i) => JSON.stringify({ i, ja: '訳' + i })).join('\n') }));
      await L.gate(q());
      eq('日本語への訳とは、控えも答えの形も混ざらない', (await L.gate({ ...q(), to: undefined })).body, { items: S.map((_, i) => ({ i, ja: '訳' + i })) });

      // 日本語のまま返した行・ちがう名前の欄に入れた行は、訳せていない。そこだけ頼み直す
      set((m, c, nth, n) => ({ ms: 1500, text: n > 1 ? out(asked(c)) : ['{"i":0,"t":"Line 0"}', '{"i":1,"t":"Morning, 先輩."}', '{"i":2,"ja":"I’m going home."}', '{"i":3,"t":"Line 3"}', '{"i":77,"t":"x"}', '{"i":null,"t":"x"}'].join('\n') }));
      const b = await L.gate(q());
      eq('くずれた行だけを、頼み直す', [b.body.items.sort((x, y) => x.i - y.i), asked(L.calls[1])], [all, [1, 2]]);
      set((m, c, nth, n) => ({ ms: 1500, text: n > 1 ? out(asked(c)) : 'すみません、できません。' }));
      eq('読めない答えのときは、次の AI に頼む', [(await L.gate(q())).body.items.length, L.calls.length], [4, 2]);
      set((m, c, nth, n) => ({ ms: 1500, text: n > 1 ? out(asked(c)) : out([0, 1]) + '\n{"i":2,"t":"Li' }));
      eq('途中で切れたら、残りだけを頼む', [(await L.gate(q())).body.items.length, asked(L.calls[1])], [4, [2, 3]]);

      // 断られた行は飛ばす
      const T = Array.from({ length: 40 }, (_, i) => 'せりふ' + i);
      set((m, c) => {
        const xs = asked(c);
        const at = xs.indexOf(7);
        return at < 0 ? { ms: 1500, text: out(xs) } : { chunks: [{ after: 900, text: out(xs.slice(0, at)) + '\n{"i":7,"t":"' }, { after: 100, text: '', fin: 'SAFETY' }] };
      });
      const none = (r) => T.map((_, i) => i).filter((i) => !r.body.items.some((x) => x.i === i));
      eq('途中で断られたら、その行だけを飛ばす', [none(await L.gate(q({ lines: T }))), L.calls.length, who((c) => big(c.model))], [[7], 2, 0]);
      eq('飛ばした行があっても、控えから出す', [none(await L.gate(q({ lines: T }))), L.calls.length], [[7], 2]);
      set(() => ({ chunks: [{ after: 800, raw: 'data: {"promptFeedback":{"blockReason":"PROHIBITED_CONTENT"}}\r\n\r\n' }] }));
      const no = await L.gate(q());
      const k = L.calls.length;
      eq('全部断られたら、そう返して、くり返し頼まない', [no.status, no.body, (await L.gate(q())).body, L.calls.length - k], [200, { items: [], no: 1 }, { items: [], no: 1 }, 0]);
      set(() => ({ status: 503, body: '{}' }));
      const hot = await L.gate(q());
      eq('混んでいるとき', [hot.status, hot.body, L.cache.size], [503, { error: 'AI が混み合っています' }, 0]);
      set((m, c) => ({ chunks: asked(c).map((i, n) => ({ after: 4000, text: out([i]) + '\n', ...(n === asked(c).length - 1 ? { fin: 'STOP' } : {}) })) }));
      const slow = await L.gate(q({ lines: T }));
      eq('遅いときは、アプリが待っているうちに、できた分を返す', [slow.status, slow.body.items.length > 12, slow.body.items.length < 40, slow.took < 80], [200, true, true, true]);
      set(ok);
      eq('できた文から順に受け取る頼み方', (await L.gate(q({ stream: 1 }))).body.trim().split(/\n+/).map((x) => JSON.parse(x)), [...all, { done: true }]);
      set(ok);
      eq('80行まで', [(await L.gate(q({ lines: Array(300).fill('あ'.repeat(5000)) }))).body.items.length, L.calls[0].text.length < 33_000], [80, true]);
    },

    async 記録にセリフを残さない(eq) {
      const q = { lang: 'en', title: 'HIMITSU title', line: 'HIMITSU line.', ja: 'ひみつ', before: ['HIMITSU before'], after: ['HIMITSU after'], lines: ['HIMITSU one.', 'HIMITSU two.'] };
      for (const [n, ai] of [['読めない答え', () => ({ ms: 900, text: 'HIMITSU ひみつ' })], ['途中で切れた答え', () => ({ chunks: [{ after: 900, text: '{"i":0,"t":"HIMITSU ひみつ' }] })], ['混雑', () => ({ status: 503, body: '{"error":"HIMITSU ひみつ"}' })]]) {
        L.reset({ speed: 200, ai });
        L.ai = ai;
        for (const to of ['bun', 'idiom', 'en']) await L.gate({ action: 'yaku', to, ...q });
        const say = L.log.filter((x) => x[0] === 'console').map((x) => x[3]);
        eq(n + 'でも、記録に残るのは AI の名前と理由だけ', [say.length >= 2, say.filter((x) => /HIMITSU|ひみつ/.test(x))], [true, []]);
      }
    },

    async 前からある訳と意味(eq) {
      const S = ['Hello there.', 'We need to go now.', 'Where is Dana?'];
      L.reset({ speed: 60 });
      L.ai = (m, c) => (c.sys.includes('字幕翻訳者') ? { ms: 1500, text: S.map((x, i) => JSON.stringify({ i, ja: '訳' + i })).join('\n') } : { ms: 900, text: '{"word":"go","mean":"行く","note":"ひとこと"}' });
      const y = { action: 'yaku', lang: 'en', title: 'X', lines: S, before: ['a'] };
      const a = await L.gate(y);
      eq('訳', [a.status, a.body.items.map((x) => x.ja)], [200, ['訳0', '訳1', '訳2']]);
      await L.gate(y);
      eq('訳の2回めは控えから', L.calls.length, 1);
      const e = { action: 'explain', word: 'go', line: S[1], lang: 'en', ja: 'もう行かないと' };
      eq('言葉の意味', (await L.gate(e)).body, { word: 'go', mean: '行く', note: 'ひとこと' });
      await L.gate(e);
      eq('意味の2回めは控えから', L.calls.length, 2);
      L.reset({ speed: 60 });
      L.ai = () => ({ chunks: [{ after: 800, raw: 'data: {"promptFeedback":{"blockReason":"PROHIBITED_CONTENT"}}\r\n\r\n' }] });
      eq('意味を断られたら、そう伝えて、くり返し頼まない', [(await L.gate(e)).body, (await L.gate(e)).body, L.calls.length], [{ error: 'このセリフは、AI(Gemini)が説明できませんでした' }, { error: 'このセリフは、AI(Gemini)が説明できませんでした' }, 2]);
      L.reset({ speed: 60 });
      L.ai = () => ({ status: 503, body: '{}' });
      eq('混んでいるとき', [(await L.gate(y)).body.error, (await L.gate(e)).body.error, L.cache.size], ['AI が混み合っています', 'AI が混み合っています', 0]);
      L.reset({ speed: 60 });
      L.ai = (m, c, nth, tot) => ({ ms: 1500, text: tot === 1 ? '{"i":0,"ja":"訳0"}\n{"i":1,"ja":"やく' : c.text.split('セリフ ===\n')[1].split('\n').map((x) => JSON.stringify({ i: +/^\d+/.exec(x)[0], ja: '残り' })).join('\n') });
      eq('訳が途中で切れたら、残りだけを頼む', (await L.gate(y)).body.items.map((x) => x.ja), ['訳0', '残り', '残り']);
    },
  };
})();
