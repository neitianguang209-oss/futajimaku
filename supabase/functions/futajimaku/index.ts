// ふたじまく Edge Function: AI(Gemini)に頼む仕事だけをする。
//   explain          … 字幕の中で押した言葉が、その場面でどういう意味かを短く返す
//   yaku             … 日本語の字幕が無い動画のセリフを、前後の流れをふまえて訳す(できた文から順に返す)
//   yaku + to:'who'  … だれのセリフかを当てる(step:'cast' は登場人物の一覧、step:'lines' は1つずつの話し手)
//   yaku + to:'easy' … 英語のセリフを、やさしい英語に言いかえる
//   yaku + to:'en'   … 日本語の字幕しか無い作品のセリフを、英語に訳す(動きは yaku と同じ)
//   yaku + to:'idiom' … 字幕に下線を引くための、熟語さがし
//   yaku + to:'bun'  … 1つの文から何を覚えればよいかを、カードにする
//   (to で分けるのは、iPhone に入れてあるアプリが、AI への頼みごとを explain と yaku の2つの名前でしか通さないため)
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
  const { data, error } = await db.from('jibun_access').select('label').eq('token_hash', await sha256(key)).maybeSingle();
  if (error) throw new Error('いまはつながりません'); // 確かめられなかっただけなので、「合言葉が無い」とは言わない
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
    // いちばん新しい物(先頭)は、朝の配信(あさよみ)が使うので手を付けない
    if (Array.isArray(m.text) && m.text.length > 1) more = m.text.slice(1).filter((x: string) => !FAST.includes(x)).slice(0, 2);
  } catch {
    // 決まった順で
  }
  const now = { key: Deno.env.get('GEMINI_API_KEY') || get('gemini_key'), models: [...FAST, ...more], at: Date.now() };
  if (!now.key) {
    console.warn('AI のキーを読めない');
    throw new Error('いまは AI につながりません'); // 覚えずに、次の頼みで読み直す
  }
  return (setup = now);
}

type Ask = { system: string; text: string; max: number; json?: boolean; think?: 'LOW' | 'MEDIUM' | 'HIGH' };

// 断られたときの中身。day=1日の回数を使い切った、wait=あと何ミリ秒待てばよいか
class Refused extends Error {
  constructor(m: string, public status: number, public day = false, public wait = 0) {
    super(m);
  }
}
async function refused(model: string, r: Response) {
  const t = await r.text().catch(() => '');
  return new Refused(`${model} ${r.status}${/PerDay/i.test(t) ? '(1日の上限)' : /PerMinute/i.test(t) ? '(1分の上限)' : ''}`, r.status, /PerDay/i.test(t), (+(/"retryDelay":\s*"([\d.]+)s"/.exec(t)?.[1] || 0)) * 1000);
}

// 1つのモデルに頼む。文字が届くたびに onText へ渡す。終わり方を返す('STOP' なら、最後まで書き終えている)
async function call(model: string, key: string, q: Ask, signal: AbortSignal, onText: (s: string) => void) {
  const gc: Record<string, unknown> = { maxOutputTokens: q.max, thinkingConfig: { thinkingLevel: q.think || 'LOW' } };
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
  if (!r.ok || !r.body) throw await refused(model, r);
  const rd = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  let why = '';
  while (true) {
    const { value, done } = await rd.read();
    buf += done ? '\n' : value;
    let k;
    while ((k = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, k).trim();
      buf = buf.slice(k + 1);
      if (!line.startsWith('data:')) continue;
      try {
        const j = JSON.parse(line.slice(5));
        const c = j?.candidates?.[0];
        for (const p of c?.content?.parts || []) if (p.text && !p.thought) onText(p.text);
        why = c?.finishReason || (j?.promptFeedback?.blockReason ? `block ${j.promptFeedback.blockReason}` : j?.error ? `error ${j.error.code}` : why);
      } catch {
        // 途中で切れた行
      }
    }
    if (done) return why;
  }
}

// 終わり方が「中身を理由に断られた」か(混んでいる・長すぎるのではなく)。同じ頼みは、くり返しても同じになる
const refusal = (fin: string) => !!fin && !/^(STOP|error|MAX_TOKENS)/.test(fin);
// 小さいモデルが2つとも、中身を理由に断った
class Unfit extends Error {}
// 控えを見てから頼む。断られたことも控えて、3日は同じ頼みをくり返さない(1日の回数だけが減るので)。none=断られたときの答え
// deno-lint-ignore no-explicit-any
async function once(ck: string, make: () => Promise<any>, none?: unknown) {
  const old = await cached(ck);
  if (old && !old.no) return old;
  if (!old || !(old.until > Date.now())) {
    try {
      const r = await make();
      await keep(ck, r);
      return r;
    } catch (e) {
      if (!(e instanceof Unfit)) throw e;
      await keep(ck, { no: 1, until: Date.now() + 72 * 3600_000 });
    }
  }
  if (none) return none;
  throw new Error('このセリフは、AI(Gemini)が説明できませんでした');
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

// 小さいモデルに頼む。遅いときは、待ったままもう1つにも頼み、先に答えたほうを使う。
// spare=回数の少ない大きいモデル。少し遅いだけのときは頼まず、小さいモデルが全部だめだったときと、
// 待てる時間の半分をすぎても、どれからも答えが来ないときにだけ使う。小さいモデルが2つとも中身を理由に断ったら、大きいモデルには頼まずに Unfit
async function fastest(q: Ask, ok: (s: string) => unknown, wait: number, limit: number, spare: string[] = []) {
  const { key } = await gemini();
  const list = [...FAST, FAST[0]];
  const models = [...list, ...spare];
  const ctrl = new AbortController();
  const why: string[] = [];
  const no: string[] = []; // 中身を理由に断ったモデル
  let i = 0;
  let live = 0;
  let upto = list.length; // 返事を待っているあいだにも頼んでよい所まで
  // deno-lint-ignore no-explicit-any
  return await new Promise<any>((resolve, reject) => {
    const end = setTimeout(() => fail('時間切れ'), limit);
    const half = setTimeout(() => {
      if (upto === models.length) return;
      upto = models.length;
      i = Math.max(i, list.length);
      start();
    }, limit * 0.55);
    let timer = 0;
    const stop = () => {
      for (const t of [end, half, timer]) clearTimeout(t);
      ctrl.abort();
    };
    const fail = (s: string) => {
      stop();
      console.log('ai:', why.join(' | '), s);
      reject(no.length > 1 ? new Unfit(s) : new Error(/429|503/.test(why.join(' ')) ? 'AI が混み合っています' : 'いまは AI につながりません'));
    };
    const start = () => {
      clearTimeout(timer);
      if (i >= (live ? upto : models.length)) {
        if (!live) fail('ぜんぶだめ');
        return;
      }
      const model = models[i++];
      live++;
      let out = '';
      call(model, key, q, ctrl.signal, (s) => (out += s))
        .then((fin) => {
          const v = ok(out);
          if (!v && refusal(fin) && !no.includes(model)) no.push(model);
          if (!v) throw new Error(`${model} ${refusal(fin) ? `断られた(${fin})` : '読めない答え'}`);
          stop();
          resolve(v);
        })
        .catch((e) => {
          if (ctrl.signal.aborted) return;
          why.push(e instanceof Error ? e.message : String(e));
          live--;
          if (no.length > 1) fail('断られた');
          else start();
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

// 押された所のまわり(作品・前後のセリフ・日本語の字幕)を、AI に渡す形に並べる
// deno-lint-ignore no-explicit-any
function scene(b: any, line: string, ja: string) {
  const list = (v: unknown, n: number) => (Array.isArray(v) ? v : []).slice(-n).map((x) => cut(x, 200)).filter(Boolean);
  const before = list(b.before, 3);
  const after = list(b.after, 1);
  return [
    b.title ? `作品: ${cut(b.title, 120)}` : '',
    before.length ? `前のセリフ:\n${before.join('\n')}` : '',
    `このセリフ: ${line}`,
    ja ? `日本語の字幕: ${ja}` : '',
    after.length ? `次のセリフ: ${after.join(' ')}` : '',
  ].filter(Boolean).join('\n');
}

// deno-lint-ignore no-explicit-any
async function explain(b: any) {
  const word = cut(b.word, 80);
  const line = cut(b.line, 600);
  if (!word || !line) throw new Error('言葉がありません');
  const lang = cut(b.lang, 8) || 'en';
  const ja = cut(b.ja, 400);
  const ck = 'ex1:' + (await sha256([lang, word.toLowerCase(), line, ja].join('|'))).slice(0, 40);
  return await once(ck, () => fastest(
    { system: EXPLAIN, text: `${scene(b, line, ja)}\n押された言葉: ${word}`, max: 4096, json: true }, // 上限には、答える前に考える分も入る
    (s) => {
      const o = readObj(s);
      const one = Array.isArray(o) ? o[0] : o;
      return one?.mean ? { word: cut(one.word, 80) || word, mean: cut(one.mean, 80), note: cut(one.note, 160) } : null;
    },
    2200,
    15_000, // アプリは18秒で待つのをやめる
    [BIG[0]],
  ));
}

/* ---------- 日本語の字幕が無い動画の訳・英語の字幕が無い作品の訳 ---------- */

const YAKU = [
  'あなたは、映画やドラマ、YouTube の字幕翻訳者です。渡すのは、1本の動画のセリフを順に並べたもの(番号つき)です。',
  '番号ごとに、日本語の字幕を作ってください。',
  '- 話の流れと話し手の調子をふまえ、耳で聞いて自然な話し言葉にする。直訳調や、代名詞の「彼は」「それは」の連発を避ける。',
  '- 1つの番号の訳は、その番号の英文(原文)の内容だけにする。前や次の番号の内容を混ぜない。長さは35字くらいまで。',
  '- 自動で聞き取った字幕のときは、聞きまちがいや句読点の抜けがある。前後から正しい言葉を考えて訳す。',
  '- 人名・作品名は、日本で通っている書き方にする。句点「。」は付けない(文が2つ続くときは空白で区切る)。',
  '答えは1行に1つの JSON だけ(配列で囲まない・前置きを書かない)。頼まれた全部の番号を順に: {"i":0,"ja":"…"}',
].join('\n');

// 英語を読む人の力。やさしい英語(下の EASY)と分け合う
const READER = (lv: number) => (lv === 2 ? '読む人の力: 中学校の英語くらい(CEFR A2。よく使う1500語くらい。短い文なら読める)。' : '読む人の力: 高校の英語くらい(CEFR B1。よく使う3000語くらい。ふつうの長さの文なら読める)。');

const ENGLISH = (lv: number) =>
  [
    'あなたは、日本のアニメ・映画・ドラマの英語字幕を作る翻訳者です。渡すのは、1本の作品の日本語のセリフを順に並べたもの(番号つき)です。',
    '番号ごとに、英語の字幕を作ってください。英語を学ぶ日本人がお手本として読むので、文法の正しい、その場面で本当に言いそうな話し言葉の英語だけを書きます。',
    lv ? READER(lv) + 'その人がそのまま読める言葉と、文の長さで書く。むずかしい単語・熟語・スラングは使わない。' : '',
    '- 直訳調にしない。日本語で省かれている主語や目的語は、話の流れから考えておぎなう。',
    '- 話し手の調子(ていねい・乱暴・子どもっぽい、など)が、英語でも伝わるようにする。I’m, don’t, can’t のような短い形でよい。',
    '- 1つの番号の訳は、その番号のセリフの内容だけにする。前や次の番号の内容を混ぜない。長さは12語くらいまで(長いセリフは、大事な内容を落とさずに短く言う)。',
    '- 1つの文がいくつかの番号に分かれているときは、順に読んでつながる英語になるように分ける。どの番号も空にしない。',
    '- 自動で聞き取った字幕のときは、聞きまちがいや句読点の抜けがある。前後から正しい言葉を考えて訳す。',
    '- 人名・場所や技の名前・作品名は、その作品の英語版で通っている書き方にする。分からなければ、ふつうのローマ字で。',
    '- 「さん」「君」「先輩」「お兄ちゃん」などの呼び方は、-san や senpai のまま残さず、英語の字幕として自然な形にする(下の名前だけ、Mr. や Ms.、2人の間がらに合う呼びかけ)。',
    '- 「いただきます」「よろしく」「お疲れさま」のような決まり文句は、英語ならその場面で何と言うかで訳す。',
    '- 頭に (太郎) のような話し手の名前が付いていても、訳には入れない。音の説明だけの番号は、(door closes) のように短く書く。',
    '答えは1行に1つの JSON だけ(配列で囲まない・前置きを書かない)。頼まれた全部の番号を順に: {"i":0,"t":"…"}',
  ].filter(Boolean).join('\n');

const JA = /[ぁ-んァ-ヶ一-龠]/; // 日本語の字

type Line = { i: number; ja?: string; t?: string };

// 訳を、できた順に emit へ渡す。en=英語への訳(答えは ja の代わりに t に入れる)。
// 返すのは終わり方: error=できなかった、no=AI が中身を理由に訳さなかった(くり返し頼んでも同じ)
// deno-lint-ignore no-explicit-any
async function yaku(b: any, emit: (o: Line) => void, en = false): Promise<{ error?: string; no?: number }> {
  const lines: string[] = (Array.isArray(b.lines) ? b.lines : []).slice(0, 80).map((x: unknown) => cut(x, 400));
  if (!lines.length) return {};
  const before = (Array.isArray(b.before) ? b.before : []).slice(-6).map((x: unknown) => cut(x, 300));
  const title = cut(b.title, 160);
  const lv = +b.level === 1 || +b.level === 2 ? +b.level : 0;
  const ck = (en ? `en1:${lv}:` : 'ya1:') + (await sha256([cut(b.lang, 8), title, lines.join('\n')].join('|'))).slice(0, 40);
  const put = (i: number, s: string) => emit(en ? { i, t: s } : { i, ja: s });
  const had = await cached(ck);
  if (Array.isArray(had) || had?.until > Date.now()) {
    const xs: string[] = had.ja || had;
    xs.forEach((s: string, i: number) => s && put(i, s));
    return xs.some(Boolean) ? {} : { no: 1 };
  }
  const { key, models } = await gemini();
  const got: string[] = lines.map(() => '');
  const why: string[] = [];
  const end = Date.now() + 70_000; // アプリは90秒で待つのをやめるので、その前に、できた分を返す
  const order = [...models.slice(0, 2), ...models];
  // 頼む行のまとまり。n=最後まで書き終えたのに、抜けた行があった回数
  const parts = [{ is: lines.map((_, i) => i).filter((i) => lines[i]), n: 0 }];
  let shut = 0; // 断られて、あきらめた行の数
  let no = 0; // 断られた回数
  let k = 0;
  while (parts.length && k < order.length && no < 10 && end - Date.now() > 8000) {
    const p = parts[0];
    const model = no ? FAST[(k + no) % 2] : order[k]; // 断られた所は何度か頼むことになるので、回数の多い小さいモデルにだけ
    const text =
      (title ? `動画: ${title}\n` : '') +
      (before.length ? `=== ここまでの流れ(訳さない) ===\n${before.join('\n')}\n` : '') +
      `=== 訳してほしいセリフ ===\n${p.is.map((i) => `${i}: ${lines[i]}`).join('\n')}`;
    const ctrl = new AbortController();
    let last = Date.now();
    const watch = setInterval(() => (Date.now() - last > 9000 || Date.now() > end) && ctrl.abort(), 500);
    let out = '';
    // 1行に1つと頼んでも、1行にまとめたり、配列で囲んだりすることがあるので、{ } の1組ずつで読む
    const take = () => {
      let to = 0;
      for (const m of out.matchAll(/\{[^{}]*\}/g)) {
        to = m.index! + m[0].length;
        const o = readObj(m[0]);
        const i = Number(o?.i ?? NaN);
        const s = en ? cut(o?.t, 400) : cut(o?.ja, 200);
        if (!Number.isInteger(i) || !lines[i] || got[i] || !s || (en && JA.test(s))) continue; // 英語の中に日本語が残っていたら、訳せていない
        got[i] = s;
        put(i, s);
      }
      out = out.slice(to);
    };
    let fin = '';
    try {
      fin = await call(model, key, { system: en ? ENGLISH(lv) : YAKU, text, max: 12000 }, ctrl.signal, (s) => {
        last = Date.now();
        out += s;
        take();
      });
      if (fin !== 'STOP') why.push(`${model} 途中で切れた(${fin || '終わりの知らせ無し'})`);
    } catch (e) {
      why.push(ctrl.signal.aborted ? `${model} 止まった` : e instanceof Error ? e.message : String(e));
      await nap(500);
    } finally {
      clearInterval(watch);
    }
    const left = p.is.filter((i) => !got[i]);
    const some = left.length < p.is.length;
    if (!left.length) parts.shift();
    else if (refusal(fin)) {
      no++;
      if (some) {
        // 書いている途中で断られた。書けた所のすぐ次が、断られた行。そこだけ飛ばして、残りを頼む
        const bad = p.is[p.is.findLastIndex((i) => !!got[i]) + 1];
        p.is = left.filter((i) => i !== bad);
        shut += left.length - p.is.length;
        if (!p.is.length) parts.shift();
      } else if (left.length > 3) {
        // はじめから断られた。どの行のせいかは分からないので、半分ずつに分けて頼む
        const h = left.length >> 1;
        parts.splice(0, 1, { is: left.slice(0, h), n: 0 }, { is: left.slice(h), n: 0 });
      } else {
        shut += left.length;
        parts.shift();
      }
    } else {
      p.is = left;
      k++;
      if (fin === 'STOP' && some && ++p.n > 1) parts.shift(); // 2回頼んでも抜ける行は、あきらめる(できた訳まで待たせない)
    }
  }
  if (why.length) console.log('yaku:', why.join(' | ').slice(0, 300));
  const n = got.filter(Boolean).length;
  const miss = lines.filter((x, i) => x && !got[i]).length;
  if (n && miss <= Math.max(1, lines.length * 0.05)) await keep(ck, got);
  else if (no > 9 || (shut && miss - shut <= Math.max(1, lines.length * 0.05))) {
    await keep(ck, { ja: got, until: Date.now() + 72 * 3600_000 }); // 断られた行は抜けたまま控えて、しばらく頼まない
    return n ? {} : { no: 1 };
  }
  return n ? {} : { error: /429|503/.test(why.join(' ')) ? 'AI が混み合っています' : '訳が返ってきませんでした' };
}

/* ---------- 時間のかかる仕事 ---------- */

// 裏側は、起きてから150秒で止められる。長い仕事は、その前に切り上げる
const BORN = Date.now();
const limit = () => Date.now() + Math.min(118_000, Math.max(60_000, BORN + 145_000 - Date.now()));

const nap = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
// deno-lint-ignore no-explicit-any
const cached = async (ck: string): Promise<any> => (await db.from('futa_cache').select('data').eq('key', ck).maybeSingle()).data?.data;
const keep = async (ck: string, data: unknown) => void (await db.from('futa_cache').upsert({ key: ck, data, at: new Date().toISOString() }));

// 控えの場所に「作業中」の印(run)を付ける。作り直しのときは、前の答えも old に残しておく。
// 2台が同時に聞いてきても、作るのは1つだけにする(見たときのままでなければ、印を取れずに false)
// deno-lint-ignore no-explicit-any
const prev = (d: any) => (d?.run ? d.old : d) || null;
// deno-lint-ignore no-explicit-any
const busy = (d: any) => ({ run: Date.now(), ...(prev(d) ? { old: prev(d) } : {}) });
// deno-lint-ignore no-explicit-any
async function claim(ck: string, d: any) {
  const row = { data: busy(d), at: new Date().toISOString() };
  if (!d) return !(await db.from('futa_cache').insert({ key: ck, ...row })).error;
  const q = db.from('futa_cache').update(row).eq('key', ck);
  const { data } = await (d.run ? q.eq('data->>run', String(d.run)) : q.is('data->>run', null)).select('key');
  return !!data?.length;
}

// 1分を超えることのある仕事。アプリは90秒で待つのをやめるので、68秒たったら { wait: 1 } を返し、もう一度聞きに来てもらう。
// 裏側ごと止められて「作業中」の印が動かなくなったら、次に聞かれたときに作り直す。
// stale=控えが古いので作り直すか。quick=作り直しているあいだは、前の答えをすぐ返す
// deno-lint-ignore no-explicit-any
async function job(ck: string, make: () => Promise<any>, stale?: (d: any) => Promise<boolean>, quick = false) {
  const end = Date.now() + 68_000;
  let d = await cached(ck);
  if (d && !d.run && !(await stale?.(d))) return d;
  const old = prev(d);
  if ((!d?.run || Date.now() - d.run > 26_000) && (await claim(ck, d))) {
    let last: Promise<void> = Promise.resolve();
    const beat = setInterval(() => (last = keep(ck, busy(d)).catch(() => {})), 8000);
    // 印を書いている途中なら、それが済んでから答えを書く(あとから届いた印で、答えを消さないように)
    const done = async (v: unknown) => {
      clearInterval(beat);
      await last;
      if (v) await keep(ck, v);
      else await db.from('futa_cache').delete().eq('key', ck);
    };
    const work = make().then(
      async (r) => (await done(r), r),
      async (e) => (console.log('job:', ck.slice(0, 24), msg(e)), await done(old), old || { error: msg(e) }),
    );
    // deno-lint-ignore no-explicit-any
    (globalThis as any).EdgeRuntime?.waitUntil?.(work);
    if (old && quick) return old;
    return (await Promise.race([work, nap(end - Date.now()).then(() => null)])) || { wait: 1 };
  }
  if (old && quick) return old;
  while (Date.now() < end) {
    await nap(1500);
    d = await cached(ck);
    if (!d) return { error: 'いまは分かりませんでした' };
    if (!d.run) return d;
    if (Date.now() - d.run > 26_000) break;
  }
  return { wait: 1 };
}

/* ---------- だれのセリフか ---------- */

// 大きいモデルのほうがよく当たるが、ただで使えるのは1日に20回ずつ。朝の配信(あさよみ)が使う3.8は、使わずに残しておく
const BIG = ['gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-3.7-flash'];
// 断られたモデルは、しばらく休ませる(頼んでも断られるだけなので)。ほかの呼び出しとも分け合う
const REST = 'rest1';
let tired: Record<string, number> = {};
async function awake(list = BIG) {
  tired = { ...tired, ...((await cached(REST)) || {}) };
  return list.filter((m) => !(tired[m] > Date.now()));
}
async function tire(model: string, e: unknown, took: number) {
  // 長く待っても答えが来なかった・書ききれなかった。休ませて、次はほかのモデルから頼む
  const mute = took > 80_000 && ((e instanceof DOMException && e.name === 'TimeoutError') || (e instanceof Cut && !e.unfit));
  if (!(e instanceof Refused) && !mute) return;
  const now = Date.now();
  const reset = new Date(now);
  reset.setUTCHours(8, 5, 0, 0); // 回数が戻るのは、日本の17時ごろ
  if (+reset <= now) reset.setUTCDate(reset.getUTCDate() + 1);
  tired[model] = !(e instanceof Refused) ? now + 600_000 : e.day ? +reset : now + (e.status === 429 ? Math.max(e.wait, 40_000) : e.status === 503 ? 120_000 : 600_000);
  await keep(REST, { ...((await cached(REST)) || {}), [model]: tired[model] });
}
// 途中で切れた答え。text は、書けた所まで。unfit=混んでいるのではなく、中身を理由に断られた
class Cut extends Error {
  constructor(m: string, public text: string, public unfit: boolean) {
    super(m);
  }
}
async function ask(model: string, q: Ask, limit: number) {
  const { key } = await gemini();
  let out = '';
  const why = await call(model, key, q, AbortSignal.timeout(limit), (s) => (out += s));
  if (why !== 'STOP') throw new Cut(`${model} 途中で切れた(${why || '終わりの知らせ無し'})`, out, refusal(why));
  return out;
}
type Read<T> = (s: string, part?: boolean) => T | null; // part=途中で切れた答え
// 中身を理由に断ったモデルと、読めない答えを返したモデルには、同じ頼みを3時間くり返さない(同じ結果になって、1日の回数だけが減る)。
// 控えの no に { モデル名: いつまで } と書いておく。断ったのが1つだけなら、ほかのモデルには頼む
type Marks = Record<string, number>;
const barred = (marks: Marks | null, m: string) => (marks?.[m] || 0) > Date.now();
// 大きいモデルに、順に頼む。ok を通った答えだけを受け取る。1つだめだったら missed を呼ぶ。
// 途中で切れた答えは、ほかが全部だめだったときにだけ使う(half)。shut=どのモデルにも断られた
async function big<T>(q: Ask, end: number, ok: Read<T>, no: string, missed?: () => void, list = BIG): Promise<{ v: T | null; half: boolean; shut: boolean }> {
  let half: T | null = null;
  const marks: Marks = (await cached(no)) || {};
  for (const m of await awake(list)) {
    if (barred(marks, m)) continue;
    const from = Date.now();
    if (end - from < 25_000) break;
    let unfit = false;
    try {
      // 残りが100秒を切ったら、深く考えさせない(考えているうちに時間切れになる)
      const v = ok(await ask(m, q.think === 'HIGH' && end - from < 100_000 ? { ...q, think: 'MEDIUM' } : q, end - from));
      if (v) return { v, half: false, shut: false };
      console.log('who:', m, '読めない答え');
      unfit = true;
    } catch (e) {
      console.log('who:', m, msg(e));
      if (e instanceof Cut) {
        half ??= ok(e.text, true);
        unfit = e.unfit;
      }
      await tire(m, e, Date.now() - from);
    }
    missed?.();
    if (unfit) {
      marks[m] = Date.now() + 3 * 3600_000;
      await keep(no, marks);
    }
  }
  return { v: half, half: !!half, shut: BIG.every((m) => barred(marks, m)) };
}
// 小さいモデルに頼む。混んでいたら、もう1つの小さいモデルへ。2つとも中身を理由に断ったら shut を呼ぶ
async function small<T>(q: Ask, end: number, ok: Read<T>, first = 0, shut?: () => void) {
  let half: T | null = null;
  let no = 0;
  for (let k = first; k < first + 5 && end - Date.now() > 12_000; k++) {
    const m = FAST[k % 2];
    try {
      const v = ok(await ask(m, q, end - Date.now()));
      if (v) return v;
      console.log('who:', m, '読めない答え');
    } catch (e) {
      console.log('who:', m, msg(e));
      if (e instanceof Cut) half ??= ok(e.text, true);
      if (e instanceof Cut && e.unfit && ++no > 1) {
        shut?.();
        break;
      }
      await nap(1500);
    }
  }
  return half;
}

const CAST = [
  'あなたは、映画・ドラマの台本を起こす人です。1本の作品の字幕を、はじめから終わりまで渡します(「|」の右は日本語の字幕、「--- 秒あく ---」は間や場面の変わり目)。',
  'まず頭の中で場面ごとに「だれがその場にいて、だれがどのセリフを言っているか」をたどり、そのうえで、セリフを話している人を全部そろえた一覧を作ってください。',
  '気をつけること:',
  '- 名前を呼ばれている人は聞き手。呼ばれた直後に答えた人が、その名前の人。行の頭の [Dana] のような名札は、画面に映っていない人が話すときの印で、その行の話し手の名前。',
  '- 呼び名だけ出てくる人(「船長」「ママ」など)と、名前で出てくる人が、同じ人でないか確かめて1人にまとめる。反対に、別々の人を1人にまとめない。',
  // 刑事が2人いる台本で、2人の名字を入れ替えてしまい、名前の3割がくずれたことがあった
  '- 名字は、だれの物かを確かめてから結び付ける。電話や無線に出た人が "Rusk." のように名字だけを言うのは、呼びかけではなく名乗り。名乗った人がだれかは、その前後の行の口調(日本語字幕の です・ます や一人称)・話の中身・話している相手で決める。相棒どうしのように、いつも一緒にいる2人は特に取りちがえやすい。確かめられないときは結び付けず、分かっている呼び名だけを書く。',
  '- 話題に出るだけで話していない人は入れない。名前の出ない脇役は役目で書く(店員、警官、無線の声)。',
  '- 作品名で本当に知っている作品なら、その知識も使う。「参考」に役名の説明が付いていれば、名前の書き方はそれに合わせる。ただし参考は別の作品のこともある。食いちがうときは字幕の中身を信じる。',
  '- はじめ正体が隠れている人は、分かる前と後を分けて2人として書く(「覆面の男」と、本当の名前)。',
  '書くこと:',
  '- name: 画面に出す呼び名。作品の中でいちばんよく呼ばれている下の名前など1語を、日本語の字幕と同じ書き方で。名前が分からない人は役目を短く。',
  '- full: もとの言葉での名前(分かるところまで)。',
  '- who: どういう人か。20字くらいで、仕事や、ほかの人との関係。物語のはじめのほうで分かることだけ。正体・裏切り・生死・結末は書かない。',
  '- hint: だれのセリフかを見分ける手がかり(口調・一人称・立場・その人しか知らないこと・よく話す相手)。60字くらい。',
  '- tags: その人を指す名札の中の文字。',
  'よく話す人から順に、30人まで。答えは JSON だけ: {"cast":[{"n":1,"name":"","full":"","who":"","hint":"","tags":[""]}]}',
].join('\n');

const WHO = [
  'あなたは、映画・ドラマの字幕から台本を起こす人です。字幕の1行ごとに、話している人の番号を付けてください。',
  '渡す物: 人の一覧と、番号つきの字幕。「|」の右は、同じ所の日本語の字幕。「--- 秒あく ---」は、間や場面の変わり目の目安。「--- 画面: 〇〇 ---」があれば、そこから画面に映っている人。',
  '考え方:',
  '- 行の頭の [Dana] のような名札は、画面に映っていない人が話すときの印。その行は、その人で決まり。名札の無い行は、ふつう画面に映っている人。',
  '- 名前を呼ばれた人は聞き手であって、話し手ではない。直後に答えた人が、その名前の人であることが多い。ただし、電話や無線に出た人が自分の名字だけを言うのは、呼びかけではなく名乗り。',
  '- 問いと答え、頼みと返事、話の中身(その人しか知らないこと・その人の仕事)、口調(日本語字幕の 俺・私・敬語・子どもの言い方)から考える。',
  '- 文の途中で切れて次の行へ続くときは、同じ人。交互に話しているとは限らず、同じ人が何行も続くことも多い。',
  '- 電話の場面では、相手の声が字幕に無いことがある。そのときは、ずっと同じ人。',
  '- 一覧のだれでもない人が話しているときは、番号の代わりに +役目 を書く(例: +店員)。',
  '- 迷うときは、番号のあとに ? を付ける。まったく分からないときは 0。',
  '書き方: 場面が変わるごとに、まず「# その場にいる人の番号 / どんな場面か(15字)」を1行書き、続けて、その場面の行を「行の番号 人の番号」で1行ずつ書く。頼まれた行を全部、順に。ほかには何も書かない。',
  '例:',
  '# 1,2,5 / 台所で朝ごはん',
  '0 2',
  '1 1',
  '2 5?',
].join('\n');

type Person = { n: number; name: string; full: string; who: string; hint: string; tags: string[] };

const plain = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');

function readCast(s: string): Person[] | null {
  let xs = readObj(s)?.cast;
  const whole = Array.isArray(xs);
  if (!whole) {
    // 途中で切れていても、書けている人までは使う
    xs = [...s.matchAll(/\{[^{}]*\}/g)].map((m) => readObj(m[0])).filter((x) => x?.name);
  }
  const out: Person[] = [];
  for (const x of xs) {
    const name = cut(x?.name, 24).replace(/[（(][^）)]*[）)]/g, '').replace(/[（）()?？]/g, '').trim().slice(0, 14);
    if (!name || out.length >= 32) continue;
    let nm = name;
    for (let k = 2; out.some((y) => y.name === nm); k++) nm = name + k; // 「店員」が2人いる、など
    out.push({ n: out.length + 1, name: nm, full: cut(x.full, 60), who: cut(x.who, 60), hint: cut(x.hint, 160), tags: (Array.isArray(x.tags) ? x.tags : []).map((t: unknown) => cut(t, 40).replace(/^[[(（［]|[\])）］]$/g, '')).filter(Boolean).slice(0, 6) });
  }
  return out.length > 1 || (whole && out.length) ? out : null; // 話す人が1人だけの作品もある
}
const castText = (c: Person[]) => c.map((x) => `${x.n} ${x.name}${x.full && x.full !== x.name ? ' (' + x.full + ')' : ''} — ${x.who}${x.hint ? '。' + x.hint : ''}${x.tags.length ? '。名札: ' + x.tags.join(', ') : ''}`).join('\n');
// 一覧のしるし。作り直すと番号の指す人が変わるので、1行ずつの答えは、同じしるしの一覧とだけ組み合わせる
const sign = async (c: Person[]) => (await sha256(castText(c))).slice(0, 8);

// 作品の登場人物の説明を、日本語版ウィキペディアから借りる(名前の書き方と、人どうしの関係の手がかりにするだけ)。無くても困らない。
// 続けて何度も聞くと断られるので、本文ごと1回でもらって、要る所をこちらで切り出す
async function wiki(title: string, series: boolean) {
  const end = AbortSignal.timeout(9000);
  // deno-lint-ignore no-explicit-any
  const get = async (lang: string, p: Record<string, string>): Promise<any[]> => {
    const u = `https://${lang}.wikipedia.org/w/api.php?` + new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', ...p });
    for (let k = 0; ; k++) {
      const r = await fetch(u, { headers: { 'User-Agent': 'futajimaku/1.0 (personal subtitle reader)' }, signal: end });
      const j = r.ok ? await r.json() : (await r.body?.cancel(), null);
      // deno-lint-ignore no-explicit-any
      if (j && !/busy|ratelimited|maxlag/.test(j.error?.code || '')) return (j.query?.pages || []).sort((x: any, y: any) => (x.index || 0) - (y.index || 0));
      console.warn('ウィキペディアに断られた', r.status, j?.error?.code || '');
      if (k > 1) return [];
      await nap(Math.min(4000, Math.max(1200, (+(r.headers.get('retry-after') || 0) || 0) * 1000)));
    }
  };
  const BODY = { prop: 'revisions', rvprop: 'content', rvslots: 'main' };
  const PEOPLE = /登場人物|登場キャラクター|人物一覧|キャスト|出演/;
  const neat = (w: string) => {
    let t = w.replace(/<ref[^>]*\/>|<ref[\s\S]*?<\/ref>/g, '').replace(/\{\{仮リンク\|([^|}]+)[^}]*\}\}/g, '$1');
    for (let k = 0; k < 3; k++) t = t.replace(/\{\{[^{}]*\}\}/g, '');
    return t.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/'{2,}|<[^>]+>/g, '').replace(/\n{2,}/g, '\n').trim();
  };
  // 記事の中の「登場人物」や「キャスト」の所(次の同じ大きさの見出しまで)
  // deno-lint-ignore no-explicit-any
  const people = async (pg: any, deep = true): Promise<string> => {
    const w = String(pg?.revisions?.[0]?.slots?.main?.content || '').replace(/<!--[\s\S]*?-->/g, '');
    const heads = [...w.matchAll(/^(={2,5})[ \t]*(.+?)[ \t]*\1[ \t]*$/gm)];
    const i = heads.findIndex((h) => /^(主な|主要な?|おもな)?(登場人物|登場キャラクター|キャスト|出演)/.test(neat(h[2])));
    if (i < 0) return '';
    const next = heads.slice(i + 1).find((h) => h[1].length <= heads[i][1].length);
    const part = w.slice(heads[i].index! + heads[i][0].length, next?.index);
    const t = neat(part);
    // 人物の説明だけ、別の記事に分けてある作品
    const more = [...part.matchAll(/\{\{\s*(?:main2?|see|see also|details|詳細記事)\s*\|([^{}]*)\}\}/gi)].flatMap((m) => m[1].split('|')).map((x) => x.replace(/#.*$|[[\]]/g, '').trim()).filter((x) => PEOPLE.test(x) && x.length > 6).pop();
    if (deep && t.length < 600 && more) {
      const [q] = await get('ja', { ...BODY, redirects: '1', titles: more });
      const all = neat(String(q?.revisions?.[0]?.slots?.main?.content || '').replace(/<!--[\s\S]*?-->/g, ''));
      if (all.length > t.length) return `(${q.title})\n${all}`.slice(0, 9000);
    }
    return t.length > 40 ? `(${pg.title})\n${t}`.slice(0, 9000) : '';
  };
  // deno-lint-ignore no-explicit-any
  const first = async (pages: any[]) => {
    for (const x of pages) {
      const t = await people(x);
      if (t) return t;
    }
    return '';
  };
  try {
    const name = title.replace(/\s*[（(［\[【].*$/, '').trim();
    if (name.length < 2) return '';
    const like = (t: string) => {
      const [a, b] = [plain(t.replace(/\s*[（(].*$/, '')), plain(name)];
      return a.length > 1 && (a === b || (b.length > 4 && a.includes(b)) || (a.length > 4 && b.includes(a)));
    };
    // 同じ名前の本などがあるときは、(映画)や(テレビドラマ)の付いた記事が本命
    const direct = async () => {
      const r = await get('ja', { ...BODY, redirects: '1', titles: [name + (series ? ' (テレビドラマ)' : ' (映画)'), name].join('|') });
      return await first(r.sort((x, y) => +/\)$/.test(y.title) - +/\)$/.test(x.title)));
    };
    if (/[ぁ-んァ-ヶ一-龠]/.test(name)) {
      const search = async (q: string) => await first((await get('ja', { ...BODY, generator: 'search', gsrlimit: '4', gsrnamespace: '0', gsrsearch: q })).filter((x) => like(x.title)));
      const kind = series ? 'テレビドラマ' : '映画';
      return (await direct()) || (await search(`intitle:"${name.replace(/"/g, '')}" ${kind}`)) || (await search(`${name} ${kind} 登場人物`));
    }
    // 英語の題は、英語版で探してから、対になる日本語の記事へ
    const t = (await get('en', { generator: 'search', gsrlimit: '5', gsrnamespace: '0', gsrsearch: name + (series ? ' TV series' : ' film'), prop: 'langlinks', lllang: 'ja', lllimit: '50' })).find((x) => like(x.title) && x.langlinks?.length);
    return (t && (await first(await get('ja', { ...BODY, redirects: '1', titles: t.langlinks[0].title })))) || (await direct());
  } catch (e) {
    console.warn('ウィキペディアを読めない', String(e));
    return '';
  }
}

// deno-lint-ignore no-explicit-any
const head = (b: any) => `作品: ${cut(b.title, 160) || '(題は不明)'} ${cut(b.part, 120)}`.trim();
const long = (v: unknown, n: number) => String(v ?? '').slice(0, n);

// 1) 台本の全部から、話している人の一覧を作る。ここを取りちがえると全部の行がくずれるので、小さいモデルでは作らない
//    (試したら、小さいモデルの一覧では、名前の当たりが5割ほどに落ちた)。大きいモデルが使えないときは、何秒後に来ればよいかを返す
// deno-lint-ignore no-explicit-any
async function whoCast(b: any) {
  const id = cut(b.id, 60);
  const text = long(b.text, 400_000);
  if (!id || text.length < 200) throw new Error('台本がありません');
  const show = b.part && b.title ? 'wh1:show:' + (await sha256(plain(cut(b.title, 160)))).slice(0, 40) : ''; // 続きもの
  const ck = `wh1:${id}:cast`;
  const bad = `wh1:${id}:no`; // この台本を断ったモデルの印(big が付ける)
  const [has, no] = await Promise.all([cached(ck), cached(bad)]);
  if (!has && !(await awake()).some((m) => !barred(no, m))) {
    // 頼めるモデルが無い。いちばん早く頼めるようになるのは、何秒あとか。no=全部に断られた
    const at = Math.min(...BIG.map((m) => Math.max(tired[m] || 0, no?.[m] || 0)));
    return { later: Math.max(1, Math.ceil((at - Date.now()) / 1000)), ...(BIG.every((m) => barred(no, m)) ? { no: 1 } : {}) };
  }
  return await job(ck, async () => {
    const end = limit();
    const [ref, past] = await Promise.all([wiki(cut(b.title, 160), !!b.part), show ? cached(show) : null]);
    const q: Ask = {
      system: CAST,
      json: true,
      max: 40_000,
      think: +b.n > 700 ? 'MEDIUM' : 'HIGH', // 長い台本を深く考えさせると、時間切れになる
      text: [
        head(b),
        ref ? `=== 参考: 登場人物の説明(先の話も含むので、who には書かない) ===\n${ref}` : '',
        b.seen ? `=== 参考: 公式の出演者の一覧(役名) ===\n${long(b.seen, 3000)}` : '',
        past?.cast?.length ? `=== 前の話での呼び名(同じ人なら、同じ name にする) ===\n${past.cast.map((x: Person) => `${x.name}${x.full ? ' (' + x.full + ')' : ''} — ${x.who}`).join('\n')}` : '',
        `=== 字幕 ===\n${text}`,
      ].filter(Boolean).join('\n\n'),
    };
    // 1行ずつの仕事(下の whoLines)とは、頼む順を変えて、1日の回数を分け合う
    const r = await big(q, end - 2000, readCast, bad, undefined, [BIG[1], BIG[0], BIG[2]]);
    if (!r.v) throw new Error(r.shut ? 'AI が読めない台本です' : 'AI が混み合っています');
    const cast = r.v;
    if (show && cast.length > 1) {
      const old: Person[] = past?.cast || [];
      await keep(show, { cast: [...cast.filter((x) => !/\d$/.test(x.name)).map(({ name, full, who }) => ({ name, full, who })), ...old.filter((x) => !cast.some((y) => y.name === x.name))].slice(0, 40) });
    }
    return { cast, sig: await sign(cast), ja: +b.ja === 1 ? 1 : 0, wiki: !!ref, ...(r.half ? { lite: Date.now() } : {}) };
    // 途中で切れた一覧と、日本語の字幕が無いまま作った一覧は、作り直せるときに1回だけ作り直す
  }, async (d) => ((!!d.lite && Date.now() - d.lite > 3 * 3600_000) || (!d.ja && +b.ja === 1)) && (await awake()).length > 0);
}

type Mark = { c: number | string; q: boolean };
// 「行の番号 人の番号」を読む。一覧に無い人は「+店員」。「/」のある行は、場面の見出し(頭の # が抜けることがある)
function readWho(s: string, from: number, to: number, cast: Person[]) {
  const m = new Map<number, Mark>();
  for (const l of s.split('\n')) {
    const x = l.includes('/') ? null : /^\s*(\d+)(?:\s*[:,]\s*|\s+)(?:(\d+)|\+\s*([^?？\s]{1,14})[^\s?？]*)\s*([?？])?/.exec(l);
    if (!x) continue;
    const i = +x[1];
    if (i < from || i >= to) continue;
    const c = x[3] ? cast.find((p) => plain(p.name) === plain(x[3]))?.n || x[3] : +x[2];
    if (typeof c === 'number' && c > cast.length) continue;
    const was = m.get(i);
    if (!was) m.set(i, { c, q: !!x[4] });
    else if (!agree(was.c, c)) was.q = true; // 同じ行に、ちがう人が2度書いてある
  }
  return m.size >= (to - from) * 0.7 ? m : null;
}
const agree = (x: number | string, y: number | string) => x === y || (typeof x === 'string' && typeof y === 'string' && plain(x) === plain(y));

// 2) 一覧をもとに、頼まれた所の1つずつに、話している人を付ける
// deno-lint-ignore no-explicit-any
async function whoLines(b: any) {
  const id = cut(b.id, 60);
  const from = Math.max(0, Math.floor(+b.from));
  const to = Math.floor(+b.upto);
  const text = long(b.text, 80_000);
  if (!id || !(to > from) || to - from > 260 || (!text && !b.peek)) throw new Error('頼み方が変です');
  const cast: Person[] = prev(await cached(`wh1:${id}:cast`))?.cast;
  const sig = cast ? await sign(cast) : '';
  // 一覧を作り直したら、前の番号とは合わなくなるので、別の控えにする。アプリが持っている一覧が古ければ、取り直してもらう
  const ck = `wh1:${id}:${from}-${to}:${sig}`;
  const same = !!cast && (!b.sig || b.sig === sig);
  if (b.peek) return (same && prev(await cached(ck))) || { none: 1 }; // 控えがあるときだけ返す(前の所の、出た人を知るため)
  if (!same) return { need: 'cast' };
  return await job(ck, async () => {
    const end = limit();
    const q: Ask = {
      system: WHO,
      think: 'HIGH',
      max: 40_000,
      text: [
        head(b),
        `=== 人の一覧 ===\n${castText(cast)}`,
        b.before ? `=== 直前の流れ(答えない。頭のかっこは、いまのところの見立て) ===\n${long(b.before, 6000)}` : '',
        `=== 字幕(${from} から ${to - 1} まで全部に付ける) ===\n${text}`,
        b.after ? `=== このあと(答えない) ===\n${long(b.after, 3000)}` : '',
      ].filter(Boolean).join('\n\n'),
    };
    // 途中で切れた答えの最後の行は、番号が欠けていることがある(12 が 1 になる)ので使わない
    const read = (s: string, part = false) => readWho(part ? s.slice(0, s.lastIndexOf('\n') + 1) : s, from, to, cast);
    let shut = false; // 小さいモデルが、2つとも断った
    const lite = (first = 0) => small(q, end, read, first, () => void (shut = true));
    const side = lite();
    let more: Promise<Map<number, Mark> | null>[] = [];
    const call2 = () => void (more.length || (more = [lite(), lite(1)]));
    // 大きいモデルが黙ったままのときは、残り45秒で小さいモデルにも頼んでおく
    const hurry = setTimeout(call2, Math.max(0, end - 45_000 - Date.now()));
    const r = await big(q, end - 4000, read, `wh1:${id}:${from}-${to}:no`, call2);
    clearTimeout(hurry);
    const main = r.v;
    const n: (number | string)[] = [];
    let sure = '';
    if (main) {
      // 大きいモデルの答えを使い、小さいモデルと食いちがう所には「?」を付ける
      const s = await Promise.race([side, nap(Math.max(1000, Math.min(25_000, end - Date.now()))).then(() => null)]);
      for (let i = from; i < to; i++) {
        const a = main.get(i);
        const z = s?.get(i);
        const ok = !!a && !a.q && (!s || (!!z && agree(z.c, a.c)));
        n.push(a ? a.c : 0);
        sure += ok ? '1' : '0';
      }
      return { from, to, n, sure, ...(r.half ? { lite: Date.now() } : {}) };
    }
    // 大きいモデルが使えないときは、小さいモデルに3回頼み、答えが全部そろった所だけを出す
    // (難しい台本で試したら、3回そろった所は8〜9割が当たり、2回だけの所は半分しか当たらなかった。まちがった名前を出すより、出さない)
    call2();
    const xs = (await Promise.all([side, ...more])).filter((x): x is Map<number, Mark> => !!x);
    // どのモデルにも断られた所は、名前の無いまま控えて、何度も頼まない(3時間たったら作り直す)。
    // ただ混んでいるだけのときと、前に作った名前があるときは、控えに手を付けない
    if (xs.length < 2 && (!shut || !r.shut || prev(await cached(ck)))) throw new Error('AI が混み合っています');
    for (let i = from; i < to; i++) {
      const votes = new Map<number | string, number>();
      for (const x of xs) {
        const v = x.get(i);
        if (v?.c) votes.set(v.c, (votes.get(v.c) || 0) + 1);
      }
      const best = [...votes].sort((a, z) => z[1] - a[1])[0];
      const ok = xs.length > 1 && best && best[1] === xs.length;
      n.push(ok ? best[0] : 0);
      sure += ok && best[1] >= 3 && !xs.some((x) => x.get(i)?.q) ? '1' : '0';
    }
    return { from, to, n, sure, lite: Date.now() };
    // 小さいモデルだけで作った答えは、3時間たって大きいモデルが使えるときに、作り直す
  }, async (d) => !!d.lite && Date.now() - d.lite > 3 * 3600_000 && (await awake()).length > 0, true);
}

/* ---------- やさしい英語 ---------- */

const EASY = (lv: number) =>
  [
    'あなたは、英語を学んでいる日本人のために、映画・ドラマの英語の字幕を、やさしい英語に書き直す人です。お手本として読まれるので、文法の正しい英語だけを書きます。',
    READER(lv),
    '渡すのは、1本の作品のセリフを順に並べたもの(番号つき)です。その人にはむずかしいセリフだけを、書き直してください。',
    '- むずかしい単語・熟語・スラング・遠回しな言い方を、その力の人が知っている言葉に替える。長くて入り組んだ文は、短い文に分ける。',
    // やさしくしようとして、時制のくずれた英語(We should be there an hour ago など)を書くことがあったので、例を付けてある
    '- いつの話か(時制)と、「するはずだった」「したかもしれない」「すべきだった」「もし〜だったら」の意味は、もとのセリフと同じに保つ。やさしくするために have や had を落として、まちがった文にしない。',
    '  例: We were supposed to be there an hour ago. → ○ We are an hour late. / × We should be there an hour ago.',
    '  例: Had I known, I would’ve stayed. → ○ If I had known, I would have stayed. / × If I knew, I would stay.',
    '  例: He’s been dodging me since May. → ○ He has been avoiding me since May. / × He is avoiding me since May.',
    '- 意味・気持ち・話し手と相手の関係は変えない。説明や、もとに無いことを足さない。もとのセリフと同じくらいか、短くする。',
    '- 書き直した文も、その場面で本当に言いそうな、自然な話し言葉の英語にする(I’m, don’t, can’t のような短い形でよい)。同じ人が話している形(I は I のまま)にする。',
    '- 人や場所の名前、その作品だけの言葉、決まったあいさつは、そのまま残す。',
    '- その力の人がそのまま読めるセリフは、書き直さない。答えにも入れない。',
    '答えは1行に1つの JSON だけ(配列で囲まない・前置きを書かない): {"i":3,"t":"…"}。最後の行に必ず {"end":1} を書く。',
  ].join('\n');

// 1本の作品のセリフを、番号つきで AI に渡す形に並べる
// deno-lint-ignore no-explicit-any
function script(b: any, title: string, lines: string[], not: string) {
  const before = (Array.isArray(b.before) ? b.before : []).slice(-4).map((x: unknown) => cut(x, 300));
  return (title ? `作品: ${title}\n` : '') + (before.length ? `=== ここまでの流れ(${not}) ===\n${before.join('\n')}\n` : '') + `=== セリフ ===\n${lines.map((x, i) => `${i}: ${x}`).join('\n')}`;
}

// deno-lint-ignore no-explicit-any
async function easy(b: any) {
  const lines: string[] = (Array.isArray(b.lines) ? b.lines : []).slice(0, 80).map((x: unknown) => cut(x, 400));
  const lv = +b.level === 2 ? 2 : 1;
  if (!lines.length) return { items: [] };
  const title = cut(b.title, 160);
  const ck = 'ea2:' + (await sha256([lv, title, lines.join('\n')].join('|'))).slice(0, 40);
  return await once(ck, () => fastest(
    { system: EASY(lv), text: script(b, title, lines, '書き直さない'), max: 12_000 },
    (s) => {
      if (!/"end"/.test(s)) return null; // 途中で切れた答え
      // 1行に1つと頼んでも、1行にまとめたり、配列で囲んだり、番号を文字にしたりすることがある
      const got = [...s.matchAll(/\{[^{}]*\}/g)].map((m) => readObj(m[0])).map((o) => ({ i: Number(o?.i ?? NaN), t: cut(o?.t, 400) })).filter((o) => Number.isInteger(o.i) && lines[o.i] && o.t);
      if (!got.length && /"i"/.test(s)) return null; // 書いてあるのに読めなかった(「直す所なし」と控えてしまわないように)
      // 長い文を短い文に分けるとき、同じ番号を2回に分けて書くことがある。つなげて1つにする
      const all = new Map<number, string>();
      for (const o of got) all.set(o.i, all.has(o.i) && all.get(o.i) !== o.t ? all.get(o.i) + ' ' + o.t : o.t);
      return { items: [...all].map(([i, t]) => ({ i, t })).filter((o) => plain(o.t) !== plain(lines[o.i])) };
    },
    9000,
    45_000, // 1本の作品で40回ほど頼むので、大きいモデルには頼まない
  ), { items: [], no: 1 });
}

/* ---------- 熟語さがしと、文のカード ---------- */

// AI が挙げた表現(t)が、その文に本当に出てくるか。出てくれば、文に書いてあるとおりの字と場所を返す。
// 大文字と小文字・’ と '・はしの句読点は、AI が書きかえることがあるので、ちがっていてもよい
function spot(line: string, t: string) {
  const w = t.replace(/^[\s.,!?…"“”]+|[\s.,!?…"“”]+$/g, '').replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replace(/['’‘]/g, "['’‘]").replace(/\s+/g, '\\s+');
  const m = w ? new RegExp(`(?<![\\p{Script=Latin}\\p{N}])${w}(?![\\p{Script=Latin}\\p{N}])`, 'iu').exec(line) : null;
  return m && { t: m[0], from: m.index, to: m.index + m[0].length };
}
// 文に無い物・意味の無い物・shape に合わない物を捨てる。文の中で重なる物は、先に挙げたほうだけを残す
// deno-lint-ignore no-explicit-any
function real(xs: any, line: string, most: number, shape = /./) {
  const at: { from: number; to: number }[] = [];
  // deno-lint-ignore no-explicit-any
  const out: any[] = [];
  for (const x of Array.isArray(xs) ? xs : []) {
    const p = spot(line, cut(x?.t, 160));
    const mean = cut(x?.mean, 40);
    if (!p || !shape.test(p.t) || !mean || out.length >= most || at.some((y) => p.from < y.to && y.from < p.to)) continue;
    at.push(p);
    out.push({ t: p.t, base: cut(x.base, 60) || p.t, mean, note: cut(x.note, 80) });
  }
  return out;
}

const IDIOM = [
  'あなたは、英語を学んでいる日本人のために、映画・ドラマの英語の字幕から、覚えるとよい熟語を見つけて下線を引く人です。',
  '渡すのは、1本の作品のセリフを順に並べたもの(番号つき)です。高校の英語を終えた人が、単語を1つずつ知っていても意味をつかめない言い方だけを選んでください。',
  '- 選ぶ物: 句動詞(put up with, show up)・熟語(call it a day, out of the blue)・決まり文句(Fair enough, You bet)。2語より少ない物は選ばない。',
  '- 選ばない物: 1語の単語。中学で習う物(want to, have to, be going to, a lot of, thank you, look at, get up, come back, How about など)。文字どおりに読めば分かる言い方。人・場所・作品の名前。長いセリフの丸ごと。',
  '- 1つの番号に、多くて2つ。何も選ばない番号のほうが多いのがふつう。多すぎると画面がうるさくなるので、迷ったら選ばない。',
  '- t: その番号のセリフに出てくる形のまま、続いている字を写す(大文字と小文字・短い形を変えない)。離れた句動詞は、間もふくめて写す(例: I gave it up. → gave it up)。',
  '- base: もとの形(例: give up)。',
  '- mean: この場面での意味を日本語で、16字まで。',
  '答えは1行に1つの JSON だけ(配列で囲まない・前置きを書かない): {"i":3,"t":"gave it up","base":"give up","mean":"あきらめた"}。最後の行に必ず {"end":1} を書く。',
].join('\n');

// deno-lint-ignore no-explicit-any
async function idiom(b: any) {
  const lines: string[] = (Array.isArray(b.lines) ? b.lines : []).slice(0, 40).map((x: unknown) => cut(x, 400));
  if (!lines.length) return { items: [] };
  const title = cut(b.title, 160);
  const ck = 'id1:' + (await sha256([title, lines.join('\n')].join('|'))).slice(0, 40);
  return await once(ck, () => fastest(
    { system: IDIOM, text: script(b, title, lines, '選ばない'), max: 12_000 },
    (s) => {
      if (!/"end"/.test(s)) return null; // 途中で切れた答え
      const got = [...s.matchAll(/\{[^{}]*\}/g)].map((m) => readObj(m[0])).map((o) => ({ ...o, i: Number(o?.i ?? NaN) })).filter((o) => Number.isInteger(o.i) && lines[o.i] && o.t);
      if (!got.length && /"i"/.test(s)) return null; // 書いてあるのに読めなかった(「熟語なし」と控えてしまわないように)
      // 下線を引くのは、2〜8語の続きだけ(1語の単語と、文を丸ごと写したような物は捨てる)
      return { items: lines.flatMap((x, i) => real(got.filter((o) => o.i === i), x, 2, /^\S+(\s+\S+){1,7}$/).map(({ t, base, mean }) => ({ i, t, base, mean }))) };
    },
    9000,
    45_000, // やさしい英語と同じく、1本の作品で何十回も頼むので、大きいモデルには頼まない
  ), { items: [], no: 1 });
}

const BUN = [
  'あなたは、映画・ドラマ・動画の字幕で英語を学ぶ日本人の、となりに座っている先生です。',
  '1つのセリフを渡します。そこから何を覚えればよいかが、ひと目で分かるカードを作ってください。',
  'ja: この場面での自然な訳。日本語の字幕があれば、それと食いちがわないように。字幕が意訳や省略のときは、英語が何と言っているのかが分かる訳にする。前や次のセリフの内容は混ぜない。',
  'parts: 覚えるとよい表現を、大事な順に0〜4個。句動詞・熟語・決まり文句・くだけた言い方・知らないと取りちがえる語から選ぶ。中学のはじめに習う物(want to, look at, I think など)と、人や場所の名前は入れない。数をそろえるために、ふつうの語を足さない。無ければ空の配列。',
  '- t: このセリフに出てくる形のまま、続いている字を写す(大文字と小文字・短い形を変えない。「…」で略さない)。離れた句動詞は、間もふくめて写す(例: I gave it up. → gave it up)。',
  '- base: もとの形(例: give up)。',
  '- mean: この場面での意味を日本語で、20字まで。',
  '- note: 使い方やニュアンス(どんなときに言うか・くだけた言い方か・もとの意味とのつながりなど)を1文、40字まで。書くことが無ければ空文字。',
  'gram: 文のつくりで大事な1点(省かれた語・語順・時制・仮定の言い方など)を、このセリフの言葉を使って50字まで。とくに無ければ空文字。',
  'ex: parts のはじめの表現を使った、このセリフとは別の短い例文(en。10語まで。ふだんの暮らしで言いそうな文)と、その訳(ja)。parts が空なら null。',
  '答えは JSON 1つだけ: {"ja":"","parts":[{"t":"","base":"","mean":"","note":""}],"gram":"","ex":{"en":"","ja":""}}',
].join('\n');

// どの文にも出てくる語(例文が、挙げた表現を使っているかを見分けるときに数えない)
const SMALL = new Set('the an to of in on at it is be am are was were do does did have has had you your he she we they me my him his her us our them their this that and or but if not so for with one'.split(' '));
// deno-lint-ignore no-explicit-any
async function bun(b: any) {
  const line = cut(b.line, 600);
  if (!line) throw new Error('文がありません');
  const ja = cut(b.ja, 400);
  const ck = 'bu1:' + (await sha256([cut(b.lang, 8) || 'en', line, ja].join('|'))).slice(0, 40);
  return await once(ck, () => fastest(
    { system: BUN, text: scene(b, line, ja), max: 4096, json: true },
    (s) => {
      const o = readObj(s);
      const main = cut(o?.ja, 300);
      if (!main) return null;
      // 例文は、挙げた表現のどれかを使った物だけ(ほかの言葉の例文が来ることがある)
      const parts = real(o.parts, line, 4);
      const words = (s: string) => s.toLowerCase().match(/[\p{L}]{2,}/gu) || [];
      const mine = new Set(words(parts.map((x) => x.t + ' ' + x.base).join(' ')).filter((w) => !SMALL.has(w)));
      const ex = { en: cut(o.ex?.en, 160), ja: cut(o.ex?.ja, 120) };
      const good = ex.en && ex.ja && !JA.test(ex.en) && plain(ex.en) !== plain(line) && words(ex.en).some((w) => mine.has(w));
      return { ja: main, parts, gram: cut(o.gram, 100), ex: good ? ex : null };
    },
    4000, // 答えが長めなので、言葉の意味(explain)より少し待ってから、もう1つに頼む
    16_000, // アプリは20秒で待つのをやめる
    [BIG[0]],
  ));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  try {
    if (!(await allowed(req))) return json({ error: '合言葉がまだ入っていません', code: 'key' }, 401);
    const b = await req.json().catch(() => ({}));
    if (b.action === 'explain') return json(await explain(b));
    if (b.action !== 'yaku') return json({ error: 'unknown action' }, 400);
    if (b.to === 'who') return json(await (b.step === 'cast' ? whoCast(b) : whoLines(b)));
    if (b.to === 'easy') return json(await easy(b));
    if (b.to === 'idiom') return json(await idiom(b));
    if (b.to === 'bun') return json(await bun(b));
    const en = b.to === 'en';
    if (b.to && !en) return json({ error: 'unknown action' }, 400);
    if (!b.stream) {
      const items: Line[] = [];
      const r = await yaku(b, (o) => items.push(o), en);
      return json(r.error ? r : { items, ...r }, r.error ? 503 : 200);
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
        work.p = yaku(b, (o) => put(JSON.stringify(o) + '\n'), en)
          .then((r) => put(JSON.stringify(r.error ? r : { done: true, ...r }) + '\n'), (e) => put(JSON.stringify({ error: String(e?.message || e) }) + '\n'))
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
