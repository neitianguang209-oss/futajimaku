// エンタメの決まりごと(画面に依存しない)。「今月見る作品」の順番はDBの entame_picks と同じにする
import { daysBetween, monthOf } from '../core.js';

export const SERVICES = [['netflix', 'Netflix'], ['prime', 'Prime'], ['unext', 'U-NEXT'], ['telasa', 'TELASA']];
export const SVC = Object.fromEntries(SERVICES);
export const CATS = { movie: '映画', drama: 'ドラマ', anime: 'アニメ', other: 'その他' };
export const catOf = (w) => (w.category === 'reality' ? 'other' : w.category);
export const REGIONS = { japan: '日本', overseas: '海外' };
export const STATUS = { unwatched: 'まだ', watching: '視聴中', watched: '見た' };
export const STATE = { subscription: '見放題', rental: 'レンタル・購入', none: '配信なし', unknown: '不明' };

export const UNEXT_LIMIT = '2026-12-25';
export const ALERT_DAYS = 30;
export const STALE_DAYS = 90;
export const MONTHLY_TARGET = 4; // 週1本ペース

export const av = (w, s) => w.availability?.[s] || { state: 'unknown' };
// 終了日を過ぎた見放題は、確認し直すまで見放題に数えない
export const isSub = (w, s, t) => { const a = av(w, s); return a.state === 'subscription' && (!a.ends_on || a.ends_on >= t); };
export const anySub = (w, t) => SERVICES.some(([s]) => isSub(w, s, t));
export const unextOnly = (w, t) => isSub(w, 'unext', t) && !SERVICES.some(([s]) => s !== 'unext' && isSub(w, s, t));
export const endings = (w, t) => SERVICES.map(([s]) => ({ service: s, ...av(w, s) }))
  .filter((a) => a.state === 'subscription' && a.ends_on && a.ends_on >= t && daysBetween(t, a.ends_on) <= ALERT_DAYS)
  .sort((a, b) => a.ends_on.localeCompare(b.ends_on));

const PR = { S: 0, A: 1, B: 2 };
export const byImportance = (t) => (a, b) => PR[a.priority] - PR[b.priority] || b.commonness - a.commonness
  || (anySub(b, t) - anySub(a, t)) || a.title.localeCompare(b.title, 'ja');

export function monthPicks(works, t, limit = 5) {
  const ym = monthOf(t);
  const list = [];
  for (const w of works) {
    if (w.hidden || w.status === 'watched') continue;
    const e = endings(w, t)[0];
    let g = 0, reason = '';
    if (w.pinned_month === ym) [g, reason] = [1, '今月見るに固定'];
    else if (w.status === 'watching') [g, reason] = [2, '続きを見る'];
    else if (e) [g, reason] = [3, 'もうすぐ見放題終了'];
    else if (t <= UNEXT_LIMIT && unextOnly(w, t)) [g, reason] = [4, 'U-NEXTだけで見放題'];
    else if (w.priority === 'S' && w.status === 'unwatched') [g, reason] = [5, 'Sランク'];
    else if (w.is_trending) [g, reason] = [6, '今話題'];
    if (g) list.push({ w, g, reason, end: e?.ends_on || '' });
  }
  const imp = byImportance(t);
  list.sort((a, b) => a.g - b.g
    || (a.g === 3 ? a.end.localeCompare(b.end) : 0)
    || (a.g === 6 ? String(b.w.trending_since || '').localeCompare(String(a.w.trending_since || '')) : 0)
    || imp(a.w, b.w));
  return list.slice(0, limit);
}

export function unextPicks(works, t, limit = 4) {
  const imp = byImportance(t);
  return works.filter((w) => !w.hidden && w.status !== 'watched' && isSub(w, 'unext', t))
    .sort((a, b) => unextOnly(b, t) - unextOnly(a, t) || imp(a, b))
    .slice(0, limit);
}

export const alerts = (works, t) => works.filter((w) => !w.hidden && w.status !== 'watched')
  .flatMap((w) => endings(w, t).map((e) => ({ w, ...e })))
  .sort((a, b) => a.ends_on.localeCompare(b.ends_on) || byImportance(t)(a.w, b.w));

// 今月(ym)見た本数。「前に見た分」の登録は数えない
export const watchedIn = (log, ym) => Math.max(0, log.filter((l) => l.counts_for_pace && monthOf(l.watched_on) === ym)
  .reduce((n, l) => n + l.count_delta, 0));

export const needsCheck = (w, t) => Object.values(w.availability || {}).some((a) => a.checked_at
  && (daysBetween(a.checked_at, t) >= STALE_DAYS || (a.state === 'subscription' && a.ends_on && a.ends_on < t)));

// ひらがな・カタカナ・全角半角・記号の違いを気にせず探す
export const norm = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/[\s・、。,.!?'"“”:;&/\-‐—–~〜×☆★【】「」『』()[\]]/g, '');
export const matches = (w, q) => !q || [w.title, w.series_group, w.genre, ...(w.title_aliases || [])].some((s) => norm(s).includes(norm(q)));
// 検索の並び: 名前が前から合うもの → 含むもの
export const matchScore = (w, q) => {
  const k = norm(q);
  const names = [w.title, ...(w.title_aliases || [])].map(norm);
  if (names.some((n) => n === k)) return 0;
  if (names.some((n) => n.startsWith(k))) return 1;
  if (names.some((n) => n.includes(k))) return 2;
  return 3;
};

// 急ぎ: 見放題で見られる場所がすべて期限つき(作品の終了日か、自分の契約の期限)で、30日以内に終わるもの
export function urgent(works, plans, t, days = ALERT_DAYS) {
  const planEnd = Object.fromEntries((plans || []).filter((p) => p.until && p.until >= t).map((p) => [p.service, p.until]));
  const out = [];
  for (const w of works || []) {
    if (w.hidden || w.status === 'watched') continue;
    const subs = SERVICES.map(([s]) => s).filter((s) => isSub(w, s, t));
    if (!subs.length) continue;
    const ends = subs.map((s) => {
      const e = [av(w, s).ends_on, planEnd[s]].filter(Boolean).sort()[0];
      return { s, e, why: e && e === av(w, s).ends_on ? '配信終了' : '契約の期限' };
    });
    if (ends.some((x) => !x.e)) continue;
    const last = ends.sort((a, b) => b.e.localeCompare(a.e))[0];
    if (daysBetween(t, last.e) <= days) out.push({ w, until: last.e, service: last.s, why: last.why });
  }
  return out.sort((a, b) => a.until.localeCompare(b.until) || byImportance(t)(a.w, b.w));
}

// おすすめ: 今月見るに固定・今話題・Sランク・今月の5作品
export const isRec = (w, t, pickIds) => w.status !== 'watched' && (w.pinned_month === monthOf(t) || w.is_trending || w.priority === 'S' || pickIds?.has(w.id));

// シリーズの進み具合
export function seriesProgress(works) {
  const m = new Map();
  for (const w of works) {
    if (w.hidden || !w.series_group) continue;
    const x = m.get(w.series_group) || { name: w.series_group, n: 0, d: 0, works: [] };
    x.d += 1; if (w.status === 'watched') x.n += 1; x.works.push(w);
    m.set(w.series_group, x);
  }
  return [...m.values()].sort((a, b) => (b.n > 0) - (a.n > 0) || b.d - a.d || a.name.localeCompare(b.name, 'ja'));
}
// シリーズで次に見る作品(公開順)
export const nextInSeries = (works, w) => (!w.series_group ? null : works
  .filter((x) => !x.hidden && x.id !== w.id && x.series_group === w.series_group && x.status !== 'watched')
  .sort((a, b) => (a.release_year || 9999) - (b.release_year || 9999) || a.title.localeCompare(b.title, 'ja'))[0] || null);

// ジャンルの札(「SF・アクション」は SF と アクション に分ける)
export const genresOf = (w) => String(w.genre || '').split(/[・/／]/).map((g) => g.trim()).filter(Boolean);
