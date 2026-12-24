// パソコン版の裏の台本(service worker)。iPhone のアプリの SiteView・HomeView・Keep・Cloud と同じ頼みごとに、同じ答えを返す。
// 30秒ほど何も無いと Chrome に止められ、次の頼みごとでまた始まる。覚えておくことは、変数ではなく chrome.storage に置く。
// 合言葉の鍵は、ここと自分のホームだけが読める。サイトのページに入る台本(bridge.js・view.js)には渡さない
'use strict';
importScripts('take.js');

const HOME = 'https://neitianguang209-oss.github.io/futajimaku/';
const BASE = 'https://gzayrjlhruhvklsidraw.supabase.co';
const OPEN = 'sb_publishable_-sNQxpwsU7JxhPF9S2vn5A_-CCTqQZL'; // 公開してよいキー(これだけでは何も読めない)
const ME = chrome.runtime.getManifest();
const [SITES, , HOMES] = ME.content_scripts.map((x) => x.matches);
const fail = (s) => {
  throw new Error(s);
};

/* ---------- 覚えておくこと ---------- */

const store = chrome.storage.local;
store.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }); // ページに入る台本からは、直接読めないようにする
const read = async (k) => (await store.get(k))[k];
const key = async () => (await read('key')) || '';

// 読んで直して書く仕事は1つずつ(続けて来た頼みごとが、互いの分を消さないように)
let line = Promise.resolve();
function turn(f) {
  const p = line.then(f);
  line = p.catch(() => {});
  return p;
}
// 開いているサービスのタブ。使ったばかりの順
const tabs = async () => (await chrome.tabs.query({ url: SITES })).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
// ページの台本に聞く。Chrome が休ませているタブは答えないので、sec 秒で切り上げる
const ask = (t, name, sec) => Promise.race([chrome.tabs.sendMessage(t.id, { name }), new Promise((ok) => setTimeout(ok, sec * 1000))]).catch(() => null);
// 変えた設定を、ほかの開いているページの台本にも届ける(古い値を持ったままだと、あとで書き戻される)
async function spread(body, but) {
  for (const t of await tabs()) if (t.id !== but) chrome.tabs.sendMessage(t.id, { name: 'got', body }).catch(() => {});
}
async function look(v, but) {
  if (!['auto', 'light', 'dark'].includes(v)) fail('知らない明るさです');
  await store.set({ look: v });
  spread({ look: v }, but);
}

/* ---------- 裏側(Supabase)。住所・見出し・失敗の文は Cloud.swift と同じ ---------- */

async function post(path, body, head, sec) {
  const q = { url: BASE + path, sec, opt: { method: 'POST', headers: { 'content-type': 'application/json', apikey: OPEN, ...head }, body: JSON.stringify(body) } };
  const r = await (sec > 20 ? far(q) : take(q)).catch(() => null);
  if (!r || !r.status) fail('つながりませんでした');
  let j = null;
  try {
    j = JSON.parse(r.text);
  } catch (e) {}
  if (r.status < 300) return j;
  const m = String((j && (j.error || j.message)) || '');
  return fail(m.includes('bad key') ? '合言葉が古くなっています。ホーム画面で入れ直してください' : m || 'いまはつながりません');
}
const need = async () => (await key()) || fail('ホーム画面で合言葉を1回入れると使えます');
const rpc = async (action, args) => post('/rest/v1/rpc/futa_api', { p_key: await need(), p_action: action, p_args: args }, { authorization: 'Bearer ' + OPEN }, 15);
// 説明・訳など。待つ長さは、頼む側が wait(秒)で決められる
async function ai(b) {
  const sec = typeof b.wait === 'number' ? b.wait : b.action === 'yaku' ? 90 : 18;
  return post('/functions/v1/futajimaku', b, { 'x-futa-key': await need() }, Math.min(Math.max(sec, 5), 120));
}

// 長くかかる頼みは、別の1枚(wait.html)に待ってもらう
let room = null; // その1枚を開け閉めしているところ
let going = 0;
async function far(q) {
  going++;
  try {
    for (let n = 0; n < 2; n++) {
      await room;
      if (!(await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length) {
        room = room || chrome.offscreen.createDocument({ url: 'wait.html', reasons: ['WORKERS'], justification: '1分以上かかる返事を、途中で止められずに待つため' }).finally(() => (room = null));
        await room;
      }
      const r = await chrome.runtime.sendMessage({ to: 'wait', ...q }).catch(() => null);
      if (r) return r;
    }
  } finally {
    going--;
  }
}
function shut() {
  if (!going && !room) room = chrome.offscreen.closeDocument().catch(() => {}).finally(() => (room = null));
}

// 字幕ファイルを取る(サイトの画面からは取れなかったときだけ)。字幕の配信元だけに限る
const FROM = /(^|\.)(nflxvideo\.net|nflxso\.net|nflxext\.com|pv-cdn\.net|media-amazon\.com|aiv-cdn\.net)$/;
async function subtitle(s) {
  const u = URL.canParse(s) ? new URL(s) : null;
  if (!u || u.protocol !== 'https:' || !FROM.test(u.hostname)) fail('取ってよい住所ではありません');
  const r = await take({ url: u.href, sec: 20 }).catch(() => fail('つながりませんでした'));
  return r.status === 200 && r.text.length < 12e6 ? r.text : fail('取れませんでした');
}

/* ---------- 続きから・記録 ---------- */

const same = (x, s, v) => x.service === s && x.video === v;
// この端末に60件まで。裏側へは、60秒に1回と、タブを離れるとき
const seen = (x, out) =>
  turn(async () => {
    if (!x.service || !x.video) return;
    const k = await store.get(['watch', 'wait', 'last']);
    if (k.wait && k.wait.video !== x.video) send(k.wait);
    const now = out || Date.now() - (k.last || 0) > 60000;
    if (now) send(x);
    await store.set({ watch: [{ ...x, at: Date.now() / 1000 }, ...(k.watch || []).filter((y) => !same(y, x.service, x.video))].slice(0, 60), wait: now ? null : x, ...(now ? { last: Date.now() } : {}) });
    // ホームに戻ったのなら、もう「続きから」を読んだあとかもしれないので、出し直してもらう
    if (out) for (const t of await chrome.tabs.query({ url: HOMES })) chrome.tabs.sendMessage(t.id, { name: 'shown' }).catch(() => {});
  });
const send = (x) => rpc('watch', x).catch(() => {});
// まだ送っていない分を送る
const push = () =>
  turn(async () => {
    const x = await read('wait');
    if (!x) return;
    await store.set({ wait: null, last: Date.now() });
    send(x);
  });

const flat = (v) => v.split('.').map((x) => x.padStart(4, '0')).join(''); // 版。そのまま字として大小を比べられる形
const browser = () => {
  const b = ((navigator.userAgentData && navigator.userAgentData.brands) || []).find((x) => /Google Chrome|Edge/.test(x.brand)) || { brand: 'Chrome', version: '' };
  return (b.brand + ' ' + b.version).trim();
};
const log = (kind, b) =>
  turn(async () => {
    const x = { ...b, kind, app: 'pc', ver: flat(ME.version), os: (navigator.userAgentData || {}).platform || '', model: browser() };
    await store.set({ logs: [{ ...x, at: Date.now() / 1000 }, ...((await read('logs')) || [])].slice(0, 12) });
    rpc('log', x).catch(() => {});
  });

/* ---------- 新しい中身 ---------- */

// フォルダの中の版(手元のファイルをそのまま読む)が、動いている版より新しいか
async function newer() {
  const v = (await (await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })).json()).version;
  return flat(v) > flat(ME.version) ? flat(v) : '';
}
// 読み直すと、開いたままのページの台本は裏とつながらなくなる。見ている最中のタブがあるあいだは待ち、いま開いたばかりのタブは、読み直したあとで開き直す
const young = new Map(); // サービスのページを開いたタブと、その時刻
async function fresh() {
  if (!(await newer().catch(() => ''))) return;
  await new Promise((ok) => setTimeout(ok, 1000)); // まだ、ほかのファイルを書きかえている途中かもしれない
  for (const t of await tabs()) if (await ask(t, 'watching', 2)) return;
  await store.set({ again: [...young].filter((x) => Date.now() - x[1] < 15000).map((x) => x[0]) });
  chrome.runtime.reload();
}
async function home() {
  const [t] = await chrome.tabs.query({ url: HOMES });
  if (!t) return chrome.tabs.create({ url: HOME });
  await chrome.tabs.update(t.id, { active: true });
  await chrome.windows.update(t.windowId, { focused: true });
  return t;
}
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  for (const t of await chrome.tabs.query({ url: HOMES })) chrome.tabs.reload(t.id); // 開いたままのホームに、受け口を入れ直す
  if (reason === 'install') return home();
  const again = (await read('again')) || [];
  await store.remove('again');
  for (const t of again) chrome.tabs.reload(t).catch(() => {});
});
chrome.runtime.onStartup.addListener(() => (push(), fresh()));
chrome.alarms.get('new').then((a) => a || chrome.alarms.create('new', { periodInMinutes: 60 }));
chrome.alarms.onAlarm.addListener(() => fresh());
chrome.action.onClicked.addListener(home);

/* ---------- サイトの画面からの頼みごと(iPhone の SiteView.swift と同じ) ---------- */

const SITE = {
  async start(b, tab) {
    young.set(tab, Date.now());
    fresh();
    const k = await store.get(['prefs', 'picks', 'look']);
    return { prefs: k.prefs || null, picks: k.picks || null, has: ['look', 'cloud'], look: k.look || 'auto', folds: 0 };
  },
  async keep(b, tab) {
    if (!['prefs', 'picks'].includes(b.name) || !b.value || typeof b.value !== 'object' || JSON.stringify(b.value).length > 400000) return;
    await store.set({ [b.name]: b.value });
    spread({ [b.name]: b.value }, tab);
  },
  screen: (b) => void (b.on || push()),
  look: (b, tab) => look(b.style, tab),
  watch: (b, tab, out) => seen(b, out),
  log: (b) => log(b.kind || '記録', b),
  get: (b) => subtitle(b.url),
  cloud: (b) => (!b.action ? fail('知らない頼みごと') : ['save', 'unsave'].includes(b.action) ? rpc(b.action, b) : ai(b)),
};

/* ---------- ホームからの頼みごと(iPhone の HomeView.swift と同じ) ---------- */

const TOP = { youtube: 'https://www.youtube.com/', netflix: 'https://www.netflix.com/browse', prime: 'https://www.amazon.co.jp/gp/video/storefront' };
const OF = { youtube: /(^|\.)youtube\.com$/, netflix: /(^|\.)netflix\.com$/, prime: /(^|\.)(primevideo\.com|amazon\.co\.jp|amazon\.com)$/ };
const HOME_CAN = {
  async hello() {
    const k = await store.get(['key', 'watch', 'logs', 'primeOther', 'look', 'prefs']);
    return { pc: true, app: browser(), level: 2, ver: flat(ME.version), phone: false, key: k.key || '', watch: k.watch || [], logs: k.logs || [], primeOther: !!k.primeOther, clip: false, last: '', look: k.look || 'auto', prefs: k.prefs || null };
  },
  key: (b) => store.set({ key: String(b.value || '') }),
  async open({ service: s, url }, tab) {
    const u = url && URL.canParse(url) ? new URL(url) : null;
    if (!TOP[s] || (url && !(u && u.protocol === 'https:' && OF[s].test(u.hostname)))) fail('開けない住所です');
    await chrome.tabs.create({ url: u ? u.href : s === 'prime' && (await read('primeOther')) ? 'https://www.primevideo.com/' : TOP[s], openerTabId: tab });
  },
  unwatch: (b) => turn(async () => store.set({ watch: ((await read('watch')) || []).filter((x) => !same(x, b.service, b.video)) })),
  prime: (b) => store.set({ primeOther: !!b.other }),
  look: (b) => look(b.style),
  async prefs(b) {
    if (!b.value) return;
    await store.set({ prefs: b.value });
    spread({ prefs: b.value });
  },
  async update() {
    const v = await newer();
    return { ver: v || flat(ME.version), changed: !!v };
  },
  reload: () => void setTimeout(() => chrome.runtime.reload(), 200),
  // 「しらべる」。最後に使ったサービスのページの様子を聞く
  async inspect() {
    for (const t of await tabs()) {
      const r = await ask(t, 'report', 10);
      if (!r) continue;
      await log('しらべる', r.data);
      return { text: 'パソコン版 ' + flat(ME.version) + '・' + browser() + '\n' + r.text, sent: !!(await key()) };
    }
    return fail('しらべるページが見つかりません。作品のページを開いて(開いてあれば読み込み直して)から、もう一度押してください');
  },
};

chrome.runtime.onMessage.addListener((m, who, done) => {
  if (!who.tab) return void (m.to === 'back' && m.idle && shut()); // 待つ係から
  const can = who.url.startsWith(HOME) ? HOME_CAN : SITE;
  Promise.resolve()
    .then(() => (Object.hasOwn(can, m.name) ? can[m.name](m.body || {}, who.tab.id, m.out) : fail('知らない頼みごと')))
    .then((v) => done({ v: v === undefined ? true : v }), (e) => done({ err: e.message }));
  return true;
});
