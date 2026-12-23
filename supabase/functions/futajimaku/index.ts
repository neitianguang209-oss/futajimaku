// ふたじまく Edge Function: AI(Gemini)に頼む2つの仕事だけをする。
//   explain … 字幕の中で押した言葉が、その場面でどういう意味かを短く返す
//   yaku    … 日本語の字幕が無い動画のセリフを、前後の流れをふまえて訳す(できた文から順に返す)
// 合言葉の鍵(jibun_access)を確かめてから動く。同じ頼みには futa_cache の控えを返す。
// キーは同じ Supabase の中の、あさよみ用の Gemini のキー(asayomi_secret.gemini_key)を借りる。
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-futa-key, authorization, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });

async function sha256(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function allowed(req: Request) {
  const key = req.headers.get('x-futa-key') || '';
  if (key.length < 6) return false;
  const { data } = await db.from('jibun_access').select('label').eq('token_hash', await sha256(key)).maybeSingle();
  return !!data;
}

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/';
// 軽くて速い順。大きいモデルは混んでいることが多いので、控えとして最後に頼む
const FAST = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];

let setup: { key: string; models: string[]; at: number } | null = null;
async function gemini() {
  if (setup && Date.now() - setup.at < 600_000) return setup;
  const { data } = await db.from('asayomi_secret').select('k,v').in('k', ['gemini_key', 'gemini_models']);
  const get = (k: string) => (data || []).find((r: { k: string }) => r.k === k)?.v || '';
  let more = ['gemini-3.6-flash', 'gemini-flash-latest'];
  try {
    const m = JSON.parse(get('gemini_models') || '{}');
    if (Array.isArray(m.text) && m.text.length) more = m.text.filter((x: string) => !FAST.includes(x)).slice(0, 2);
  } catch {
    // 決まった順で
  }
  setup = { key: Deno.env.get('GEMINI_API_KEY') || get('gemini_key'), models: [...FAST, ...more], at: Date.now() };
  return setup;
}

type Ask = { system: string; text: string; max: number; json?: boolean };

// 1つのモデルに頼む。文字が届くたびに onText へ渡す
async function call(model: string, key: string, q: Ask, signal: AbortSignal, onText: (s: string) => void) {
  const gc: Record<string, unknown> = { maxOutputTokens: q.max, thinkingConfig: { thinkingLevel: 'LOW' } };
  if (q.json) gc.responseMimeType = 'application/json';
  const send = () =>
    fetch(`${GEMINI}models/${model}:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: q.system }] }, contents: [{ role: 'user', parts: [{ text: q.text }] }], generationConfig: gc }),
      signal,
    });
  let r = await send();
  if (r.status === 400) {
    delete gc.thinkingConfig; // 考える量の設定を受け付けないモデル
    r = await send();
  }
  if (!r.ok || !r.body) throw new Error(`${model} ${r.status}`);
  const rd = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  while (true) {
    const { value, done } = await rd.read();
    if (done) break;
    buf += value;
    let k;
    while ((k = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, k).trim();
      buf = buf.slice(k + 1);
      if (!line.startsWith('data:')) continue;
      try {
        const j = JSON.parse(line.slice(5));
        for (const p of j?.candidates?.[0]?.content?.parts || []) if (p.text && !p.thought) onText(p.text);
      } catch {
        // 途中で切れた行
      }
    }
  }
}

/* ---------- 押した言葉の意味 ---------- */

const EXPLAIN = [
  'あなたは、映画・ドラマ・動画の字幕で語学を学ぶ日本人の、となりに座っている先生です。',
  'セリフの中で押された言葉が「この場面で」どういう意味かを、ひと目で読める短さで教えてください。',
  'word: 押された言葉を含む意味のまとまり。句動詞・熟語・決まり文句の一部なら、そのもとの形(例: gave を押された I gave it up → give up)。ただの1語なら原形。韓国語なら辞書形。',
  'mean: この場面での意味を日本語で(20字まで)。日本語の字幕があれば、それと食いちがわないように。訳せない相づちなどは、その働きを書く。',
  'note: 知っていると役に立つこと(成り立ち・ニュアンス・くだけた言い方・ほかの場面での使い方など)を1文、45字まで。中学で習う簡単な語や、書くことが無いときは空文字。',
  '答えは JSON 1つだけ: {"word":"","mean":"","note":""}',
].join('\n');

const cut = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// 最初のモデルが遅いときは、待ったまま次のモデルにも頼み、先に答えたほうを使う
async function fastest(q: Ask, ok: (s: string) => unknown, wait: number, limit: number) {
  const { key, models } = await gemini();
  if (!key) throw new Error('AI のキーがありません');
  const ctrl = new AbortController();
  const why: string[] = [];
  let i = 0;
  let live = 0;
  // deno-lint-ignore no-explicit-any
  return await new Promise<any>((resolve, reject) => {
    const end = setTimeout(() => fail('時間切れ'), limit);
    let timer = 0;
    const fail = (s: string) => {
      clearTimeout(end);
      clearTimeout(timer);
      ctrl.abort();
      console.log('explain:', why.join(' | '), s);
      reject(new Error(/429|503/.test(why.join(' ')) ? 'AI が混み合っています' : 'いまは説明を出せません'));
    };
    const start = () => {
      clearTimeout(timer);
      if (i >= models.length) {
        if (!live) fail('ぜんぶだめ');
        return;
      }
      const model = models[i++];
      live++;
      let out = '';
      call(model, key, q, ctrl.signal, (s) => (out += s))
        .then(() => {
          const v = ok(out);
          if (!v) throw new Error(`${model} 読めない答え`);
          clearTimeout(end);
          clearTimeout(timer);
          ctrl.abort();
          resolve(v);
        })
        .catch((e) => {
          if (ctrl.signal.aborted) return;
          why.push(e instanceof Error ? e.message : String(e));
          live--;
          start();
        });
      timer = setTimeout(start, wait);
    };
    start();
  });
}

// deno-lint-ignore no-explicit-any
function readObj(s: string): any {
  const m = /\{[\s\S]*\}/.exec(s);
  try {
    return m ? JSON.parse(m[0]) : null;
  } catch {
    return null;
  }
}

// deno-lint-ignore no-explicit-any
async function explain(b: any) {
  const word = cut(b.word, 80);
  const line = cut(b.line, 600);
  if (!word || !line) throw new Error('言葉がありません');
  const lang = cut(b.lang, 8) || 'en';
  const ja = cut(b.ja, 400);
  const ck = 'ex1:' + (await sha256([lang, word.toLowerCase(), line, ja].join('|'))).slice(0, 40);
  const { data } = await db.from('futa_cache').select('data').eq('key', ck).maybeSingle();
  if (data?.data) return data.data;
  const list = (v: unknown, n: number) => (Array.isArray(v) ? v : []).slice(-n).map((x) => cut(x, 200)).filter(Boolean);
  const before = list(b.before, 3);
  const after = list(b.after, 1);
  const text = [
    b.title ? `作品: ${cut(b.title, 120)}` : '',
    before.length ? `前のセリフ:\n${before.join('\n')}` : '',
    `このセリフ: ${line}`,
    ja ? `日本語の字幕: ${ja}` : '',
    after.length ? `次のセリフ: ${after.join(' ')}` : '',
    `押された言葉: ${word}`,
  ].filter(Boolean).join('\n');
  const r = await fastest(
    { system: EXPLAIN, text, max: 4096, json: true }, // 上限には、答える前に考える分も入る
    (s) => {
      const o = readObj(s);
      const one = Array.isArray(o) ? o[0] : o;
      return one?.mean ? { word: cut(one.word, 80) || word, mean: cut(one.mean, 80), note: cut(one.note, 160) } : null;
    },
    2200,
    14000,
  );
  await db.from('futa_cache').upsert({ key: ck, data: r, at: new Date().toISOString() });
  return r;
}

/* ---------- 日本語の字幕が無い動画の訳 ---------- */

const YAKU = [
  'あなたは、映画やドラマ、YouTube の字幕翻訳者です。渡すのは、1本の動画のセリフを順に並べたもの(番号つき)です。',
  '番号ごとに、日本語の字幕を作ってください。',
  '- 話の流れと話し手の調子をふまえ、耳で聞いて自然な話し言葉にする。直訳調や、代名詞の「彼は」「それは」の連発を避ける。',
  '- 1つの番号の訳は、その番号の英文(原文)の内容だけにする。前や次の番号の内容を混ぜない。長さは35字くらいまで。',
  '- 自動で聞き取った字幕のときは、聞きまちがいや句読点の抜けがある。前後から正しい言葉を考えて訳す。',
  '- 人名・作品名は、日本で通っている書き方にする。句点「。」は付けない(文が2つ続くときは空白で区切る)。',
  '答えは1行に1つの JSON だけ(配列で囲まない・前置きを書かない)。頼まれた全部の番号を順に: {"i":0,"ja":"…"}',
].join('\n');

type Line = { i: number; ja: string };

// deno-lint-ignore no-explicit-any
async function yaku(b: any, emit: (o: Line) => void) {
  const lines: string[] = (Array.isArray(b.lines) ? b.lines : []).slice(0, 80).map((x: unknown) => cut(x, 400));
  if (!lines.length) return '';
  const before = (Array.isArray(b.before) ? b.before : []).slice(-6).map((x: unknown) => cut(x, 300));
  const title = cut(b.title, 160);
  const ck = 'ya1:' + (await sha256([cut(b.lang, 8), title, lines.join('\n')].join('|'))).slice(0, 40);
  const { data } = await db.from('futa_cache').select('data').eq('key', ck).maybeSingle();
  if (Array.isArray(data?.data)) {
    data.data.forEach((ja: string, i: number) => ja && emit({ i, ja }));
    return '';
  }
  const { key, models } = await gemini();
  if (!key) return 'AI のキーがありません';
  const got: string[] = lines.map(() => '');
  const why: string[] = [];
  let ended = 0; // 最後まで書き終えた回数
  for (const model of [...models.slice(0, 2), ...models]) {
    const left = lines.map((_, i) => i).filter((i) => lines[i] && !got[i]);
    if (!left.length) break;
    const text =
      (title ? `動画: ${title}\n` : '') +
      (before.length ? `=== ここまでの流れ(訳さない) ===\n${before.join('\n')}\n` : '') +
      `=== 訳してほしいセリフ ===\n${left.map((i) => `${i}: ${lines[i]}`).join('\n')}`;
    const ctrl = new AbortController();
    let last = Date.now();
    const watch = setInterval(() => Date.now() - last > 9000 && ctrl.abort(), 500);
    let out = '';
    const take = (s: string) => {
      const o = readObj(s);
      const i = Number(o?.i);
      const ja = cut(o?.ja, 200);
      if (!Number.isInteger(i) || !lines[i] || got[i] || !ja) return;
      got[i] = ja;
      emit({ i, ja });
    };
    try {
      await call(model, key, { system: YAKU, text, max: 12000 }, ctrl.signal, (s) => {
        last = Date.now();
        out += s;
        let n;
        while ((n = out.indexOf('\n')) >= 0) {
          take(out.slice(0, n));
          out = out.slice(n + 1);
        }
      });
      take(out);
      if (got.some(Boolean) && ++ended > 1) break; // 2回頼んでも抜ける行は、あきらめる(できた訳まで待たせない)
    } catch (e) {
      why.push(ctrl.signal.aborted ? `${model} 止まった` : e instanceof Error ? e.message : String(e));
      await new Promise((r) => setTimeout(r, 500));
    } finally {
      clearInterval(watch);
    }
  }
  if (why.length) console.log('yaku:', why.join(' | ').slice(0, 300));
  const n = got.filter(Boolean).length;
  const miss = lines.filter((x, i) => x && !got[i]).length;
  if (n && miss <= Math.max(1, lines.length * 0.05)) await db.from('futa_cache').upsert({ key: ck, data: got, at: new Date().toISOString() });
  return n ? '' : /429|503/.test(why.join(' ')) ? 'AI が混み合っています' : '訳が返ってきませんでした';
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  try {
    if (!(await allowed(req))) return json({ error: '合言葉がまだ入っていません', code: 'key' }, 401);
    const b = await req.json().catch(() => ({}));
    if (b.action === 'explain') return json(await explain(b));
    if (b.action !== 'yaku') return json({ error: 'unknown action' }, 400);
    if (!b.stream) {
      const items: Line[] = [];
      const error = await yaku(b, (o) => items.push(o));
      return json(error ? { error } : { items }, error ? 503 : 200);
    }
    const enc = new TextEncoder();
    const work: { p?: Promise<unknown> } = {};
    const out = new ReadableStream({
      start(c) {
        const put = (s: string) => {
          try {
            c.enqueue(enc.encode(s));
          } catch {
            // 画面を閉じた(訳は最後まで作って、控えに残す)
          }
        };
        put('\n');
        const beat = setInterval(() => put('\n'), 4000);
        work.p = yaku(b, (o) => put(JSON.stringify(o) + '\n'))
          .then((error) => put(JSON.stringify(error ? { error } : { done: true }) + '\n'), (e) => put(JSON.stringify({ error: String(e?.message || e) }) + '\n'))
          .finally(() => {
            clearInterval(beat);
            try {
              c.close();
            } catch {
              // もう閉じている
            }
          });
      },
    });
    // deno-lint-ignore no-explicit-any
    (globalThis as any).EdgeRuntime?.waitUntil?.(work.p);
    return new Response(out, { headers: { ...CORS, 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 502);
  }
});
