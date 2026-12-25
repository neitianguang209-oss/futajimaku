// 「今月の更新」(月初に見るページ)
import { html, monthOf, addMonth, dateShort, dateJa } from '../core.js';
import { SVC, isSub, alerts, watchedIn, byImportance, MONTHLY_TARGET } from './logic.js';
import { Poster } from './card.js';

const important = (w) => w.priority !== 'B' || w.must_know;

export function Month({ works, log, history, picks, t, onOpen }) {
  const ym = monthOf(t);
  const last = addMonth(ym, -1);
  const lastLabel = `${+last.slice(5)}月`;
  const byId = Object.fromEntries(works.map((w) => [w.id, w]));
  const trend = works.filter((w) => w.trending_since && monthOf(w.trending_since) === last).sort((a, b) => b.trending_since.localeCompare(a.trending_since));
  // 先月か今月に見放題へ変わって、今も見放題のもの
  const seen = new Set();
  const added = history.filter((h) => {
    const w = byId[h.work_id];
    const k = h.work_id + h.service;
    if (!w || !important(w) || h.new_state !== 'subscription' || h.old_state === 'subscription' || monthOf(h.changed_on) < last || !isSub(w, h.service, t) || seen.has(k)) return false;
    seen.add(k); return true;
  }).sort((a, b) => byImportance(t)(byId[a.work_id], byId[b.work_id]));
  const ending = alerts(works, t).filter((a) => important(a.w));
  const lastCount = watchedIn(log, last);
  const s = works.filter((w) => w.priority === 'S');
  const sDone = s.filter((w) => w.status === 'watched');
  const row = (key, w, sub) => html`<button class="mini" key=${key} onClick=${() => onOpen(w.id)}><${Poster} w=${w} />
    <span class="grow"><span class="ttl">${w.title}</span><span class="fine">${sub}</span></span></button>`;
  const sec = (title, items, empty) => html`<section class="card"><h3><span class="dot"></span>${title}</h3>${items.length ? items : html`<p class="muted">${empty}</p>`}</section>`;
  return html`<div>
    ${sec(`新しく話題になった作品（${lastLabel}）`, trend.map((w) => row(w.id, w, `${dateShort(w.trending_since)}　${w.trending_note || ''}`)), 'ありません。')}
    ${sec(`新しく見放題になった重要作品（${lastLabel}以降）`, added.map((h) => row(h.hid, byId[h.work_id], `${SVC[h.service]}（${dateShort(h.changed_on)}に確認）`)), '確認できた変化はありません。')}
    ${sec('見放題終了予定の重要作品（30日以内）', ending.map((a) => row(a.w.id + a.service, a.w, `${dateJa(a.ends_on)}まで ${SVC[a.service]}`)), '終了日が分かっているものはありません。')}
    ${sec('今月見るべき作品', picks.map((p) => row(p.w.id, p.w, p.reason)), '候補はありません。')}
    <section class="card"><h3><span class="dot"></span>先月からの変化</h3>
      <p>${lastLabel}に見た本数：<b class="num">${lastCount}本</b>（目安 ${MONTHLY_TARGET}本）</p>
      <p>今月ここまで：<b class="num">${watchedIn(log, ym)}本</b></p>
      <p>Sランク：<b class="num">${sDone.length} / ${s.length}</b></p></section>
  </div>`;
}
