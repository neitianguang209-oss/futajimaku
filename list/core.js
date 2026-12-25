// 進捗管理(旧ハブ)全体で共通のもの: Supabase との接続・合言葉・保存・日付・小さな部品
import React from 'react';
import htm from 'htm';

export const html = htm.bind(React.createElement);

export const SB_URL = 'https://gzayrjlhruhvklsidraw.supabase.co';
export const SB_KEY = 'sb_publishable_-sNQxpwsU7JxhPF9S2vn5A_-CCTqQZL';
// 合言葉は じぶんノート・就活・家計簿と共通(同じ github.io なので保存場所も共通)
const KEY_NAME = 'jibun-note:key';

export function lsGet(k) {
  try { return localStorage.getItem(k); } catch { return null; }
}
export function lsSet(k, v) {
  try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* 保存できない環境 */ }
}
export function lsJson(k, def) {
  try { return JSON.parse(lsGet(k)) ?? def; } catch { return def; }
}

// 合言葉入りリンク(#k=…)で開いたら保存して、URL から消す
export function takeKeyFromUrl() {
  const m = location.hash.match(/[#&]k=([^&]+)/);
  if (!m) return;
  lsSet(KEY_NAME, decodeURIComponent(m[1]));
  const rest = location.hash.replace(/[#&]k=[^&]+/, '').replace(/^#&/, '#');
  window.history.replaceState(null, '', location.pathname + location.search + (rest === '#' ? '' : rest));
}
export const getKey = () => lsGet(KEY_NAME) || '';
export const setKey = (k) => lsSet(KEY_NAME, k || null);

export class ApiError extends Error {
  constructor(msg, status) { super(msg); this.status = status; }
}

// タブごとの入口(RPC)を呼ぶ。どのタブも (合言葉, 操作名, 引数) の形にそろえる
export async function rpc(fn, action, args = {}, key = getKey()) {
  let r;
  try {
    r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` },
      body: JSON.stringify({ p_key: key, p_action: action, p_args: args }),
      signal: AbortSignal.timeout ? AbortSignal.timeout(25000) : undefined,
    });
  } catch {
    throw new ApiError(navigator.onLine === false ? 'オフラインです' : 'つながりませんでした', 0);
  }
  let data = null;
  try { data = await r.json(); } catch { /* 空 */ }
  if (!r.ok) {
    const msg = data?.message || data?.error || `エラー ${r.status}`;
    throw new ApiError(/bad key/.test(msg) ? '合言葉がちがいます' : msg, r.status);
  }
  return data;
}

/* ---- 日付(日本時間) ---- */
const jst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' });
// このPCでの確認用に、localhost だけ ?today=2026-12-26 で日付を変えられる
const fake = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? new URLSearchParams(location.search).get('today') : null;
export const today = () => (/^\d{4}-\d{2}-\d{2}$/.test(fake || '') ? fake : jst.format(new Date()));
const toUTC = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
export const daysBetween = (from, to) => Math.round((toUTC(to) - toUTC(from)) / 864e5);
const WD = '日月火水木金土';
export const dateJa = (s) => `${+s.slice(5, 7)}月${+s.slice(8, 10)}日（${WD[new Date(toUTC(s)).getUTCDay()]}）`;
export const dateShort = (s) => `${+s.slice(5, 7)}/${+s.slice(8, 10)}（${WD[new Date(toUTC(s)).getUTCDay()]}）`;
export const monthOf = (s) => s.slice(0, 7);
export const addMonth = (ym, n) => {
  const d = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};

export const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

/* ---- 小さな部品 ---- */
// トースト(下に出る一言)。取り消しつき
export function useToast() {
  const [msg, setMsg] = React.useState(null);
  React.useEffect(() => {
    if (!msg) return undefined;
    const id = setTimeout(() => setMsg(null), msg.undo ? 8000 : 4000);
    return () => clearTimeout(id);
  }, [msg]);
  const view = msg && html`<div class="toast" role="status"><span>${msg.text}</span>${msg.undo && html`<button onClick=${() => { const u = msg.undo; setMsg(null); u(); }}>取り消し</button>`}</div>`;
  return [setMsg, view];
}

// 期限の色分け: 期限切れ / 今日 / 明日 / 今週(7日以内) / それ以降
export function dueClass(due, t) {
  if (!due) return '';
  const n = daysBetween(t, due);
  return n < 0 ? 'late' : n === 0 ? 'today' : n === 1 ? 'tmr' : n <= 6 ? 'week' : 'later';
}
export function dueLabel(due, t) {
  const n = daysBetween(t, due);
  if (n < 0) return `${-n}日過ぎ`;
  if (n === 0) return '今日';
  if (n === 1) return '明日';
  if (n <= 6) return `${dateShort(due)}・あと${n}日`;
  return dateShort(due);
}
export const DUE_GROUPS = [['late', '期限切れ'], ['today', '今日'], ['tmr', '明日'], ['week', '今週'], ['later', 'それ以降'], ['', '期限なし']];
export const DUE_COLOR = { late: 'var(--d-late)', today: 'var(--d-today)', tmr: 'var(--d-tmr)', week: 'var(--d-week)', later: 'var(--d-later)', '': 'var(--ink3)' };

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* 古い端末 */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

// 進み具合のリング
export function Ring({ n, d, label, size = 64, color = 'var(--tc)' }) {
  const r = (size - 8) / 2, c = 2 * Math.PI * r, p = d ? Math.min(1, n / d) : 0;
  return html`<div class="ring"><svg width=${size} height=${size} viewBox=${`0 0 ${size} ${size}`} aria-label=${`${label} ${n}/${d}`}>
    <circle cx=${size / 2} cy=${size / 2} r=${r} fill="none" stroke="var(--bg2)" stroke-width="7" />
    <circle cx=${size / 2} cy=${size / 2} r=${r} fill="none" stroke=${color} stroke-width="7" stroke-linecap="round"
      stroke-dasharray=${`${c * p} ${c}`} transform=${`rotate(-90 ${size / 2} ${size / 2})`} />
    <text x="50%" y="50%" text-anchor="middle" dominant-baseline="central" font-size="13" font-weight="700" fill="var(--ink)">${n}<tspan font-size="9" fill="var(--ink3)">/${d}</tspan></text>
  </svg><span class="lbl">${label}</span></div>`;
}
export const Bar = ({ n, d, color }) => html`<span class="bar" style=${color ? { '--c': color } : null}><i style=${{ width: (d ? Math.min(100, (n / d) * 100) : 0) + '%' }}></i></span>`;

// 週の始まり(月曜)
export const weekStart = (s) => {
  const d = new Date(toUTC(s));
  const wd = (d.getUTCDay() + 6) % 7;
  return new Date(toUTC(s) - wd * 864e5).toISOString().slice(0, 10);
};
export const addDays = (s, n) => new Date(toUTC(s) + n * 864e5).toISOString().slice(0, 10);

let sheets = 0; // 窓が重なっているとき、上の1枚を閉じても後ろの画面を動かさない
export function Sheet({ title, onClose, children, cls = '' }) {
  React.useEffect(() => {
    sheets += 1; document.body.classList.add('noscroll');
    return () => { sheets -= 1; if (!sheets) document.body.classList.remove('noscroll'); };
  }, []);
  return html`<div class="sheet-bg" onClick=${(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div class=${'sheet ' + cls} role="dialog" aria-label=${title}>
      <div class="sheet-h"><h2>${title}</h2><button class="x" onClick=${onClose} aria-label="閉じる">閉じる</button></div>
      <div class="sheet-body">${children}</div>
    </div>
  </div>`;
}

// タップで開け閉めするまとまり(v6)。開け閉めはこの端末に覚える。最初はよく使うものだけ開いておく
const FOLD_KEY = 'mirumono:fold';
export function Fold({ id, title, right, count, open: defOpen = true, tc, children }) {
  const [open, setOpen] = React.useState(() => { const v = lsJson(FOLD_KEY, {})[id]; return v == null ? defOpen : v; });
  const toggle = () => {
    const next = !open;
    setOpen(next);
    lsSet(FOLD_KEY, JSON.stringify({ ...lsJson(FOLD_KEY, {}), [id]: next }));
  };
  return html`<section class=${'card fold' + (open ? ' open' : '')} style=${tc ? { '--tc': tc } : null}>
    <div class="fold-h"><button class="fold-t" aria-expanded=${open} onClick=${toggle}><span class="dot"></span><span class="grow">${title}${count != null && html`<small class="num">${count}</small>`}</span><span class="chev" aria-hidden="true"></span></button>${right}</div>
    ${open && html`<div class="fold-b">${children}</div>`}
  </section>`;
}

// メモの中の URL を押せるように・コピーできるようにする(就活のマイページなど)
const URL_RE = /https?:\/\/[^\s<>"'）」』】]+/g;
const ID_RE = /(?:ログイン|マイページ|会員|受験|応募者)?\s*ID\s*[:：]\s*([A-Za-z0-9@._\-]+)/gi;
export const findUrls = (text) => [...new Set(String(text || '').match(URL_RE) || [])].map((u) => u.replace(/[.,、。)]+$/, ''));
export const findIds = (text) => [...new Set([...String(text || '').matchAll(ID_RE)].map((m) => m[1]))];
export function LinkList({ text, url, id, toast }) {
  const urls = [...new Set([...(url ? [url] : []), ...findUrls(text)])];
  const ids = [...new Set([...(id ? [id] : []), ...findIds(text)])];
  if (!urls.length && !ids.length) return null;
  const cp = async (v, what) => toast({ text: (await copyText(v)) ? `${what}をコピーしました` : 'コピーできませんでした' });
  return html`<div class="links">
    ${urls.map((u) => html`<div class="linkrow" key=${u}><a class="grow" href=${u} target="_blank" rel="noopener noreferrer">${u.replace(/^https?:\/\//, '').slice(0, 60)}</a>
      <a class="btn small soft" href=${u} target="_blank" rel="noopener noreferrer">開く</a><button type="button" class="btn small" onClick=${() => cp(u, 'URL')}>コピー</button></div>`)}
    ${ids.map((v) => html`<div class="linkrow" key=${'id' + v}><span class="grow">ID：<b>${v}</b></span><button type="button" class="btn small" onClick=${() => cp(v, 'ID')}>コピー</button></div>`)}
  </div>`;
}
