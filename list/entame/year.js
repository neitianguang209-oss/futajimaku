// 今年のまとめ(v9、Letterboxd の Year in Review 風): 見た本数・月ごと・種類の割合・★の高い作品
import React, { useState } from 'react';
import { html } from '../core.js';
import { CATS, catOf } from './logic.js';
import { Poster } from './card.js';
import { fmtStar } from './stars.js';

// その年に「見た」と記録した作品(取り消した分は除く)。月は最後に見た記録の月
export function watchedInYear(works, log, y) {
  const byId = new Map(works.map((w) => [w.id, w]));
  const net = new Map();
  log.forEach((l) => {
    if (!l.watched_on || l.watched_on.slice(0, 4) !== String(y) || !byId.has(l.work_id)) return;
    const o = net.get(l.work_id) || { n: 0, last: '' };
    o.n += l.count_delta;
    if (l.count_delta > 0 && l.watched_on > o.last) o.last = l.watched_on;
    net.set(l.work_id, o);
  });
  return [...net.entries()].filter(([, o]) => o.n > 0).map(([id, o]) => ({ w: byId.get(id), day: o.last }));
}

export function YearReview({ works, log, t, onOpen }) {
  const [y, setY] = useState(+t.slice(0, 4));
  const xs = watchedInYear(works, log, y);
  const months = Array.from({ length: 12 }, (_, i) => xs.filter((x) => +x.day.slice(5, 7) === i + 1).length);
  const max = Math.max(1, ...months);
  const cats = Object.entries(CATS).map(([k, l]) => [l, xs.filter((x) => catOf(x.w) === k).length]).filter(([, n]) => n);
  const rated = xs.filter((x) => x.w.rating);
  const avg = rated.length ? rated.reduce((a, x) => a + Number(x.w.rating), 0) / rated.length : null;
  const best = [...rated].sort((a, b) => b.w.rating - a.w.rating || b.day.localeCompare(a.day)).slice(0, 5);
  const topMonth = months.indexOf(Math.max(...months));
  const genres = new Map();
  xs.forEach((x) => String(x.w.genre || '').split(/[・/／]/).map((g) => g.trim()).filter(Boolean).forEach((g) => genres.set(g, (genres.get(g) || 0) + 1)));
  const topG = [...genres.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  return html`<div>
    <div class="period-nav"><button class="iconbtn" onClick=${() => setY(y - 1)} aria-label="前の年">‹</button>
      <span class="grow">${y}年</span><button class="iconbtn" disabled=${y >= +t.slice(0, 4)} onClick=${() => setY(y + 1)} aria-label="次の年">›</button></div>
    ${!xs.length ? html`<p class="empty">${y}年に見た記録はありません。</p>` : html`
      <div class="rstats"><div><b class="num">${xs.length}</b><span>見た作品</span></div><div><b class="num">${avg ? fmtStar(Math.round(avg * 10) / 10) : '−'}</b><span>★の平均</span></div><div><b class="num">${xs.filter((x) => x.w.comment).length}</b><span>感想</span></div></div>
      <div class="ybars" role="img" aria-label=${`${y}年の月ごとの本数`}>${months.map((n, i) => html`<div key=${i} class=${'yb' + (n ? '' : ' z')}><i style=${{ height: (n / max) * 100 + '%' }}></i><b class="num">${n || ''}</b><span>${i + 1}</span></div>`)}</div>
      <p class="fine">いちばん見たのは${topMonth + 1}月（${months[topMonth]}作品）${cats.length ? '。' + cats.map(([l, n]) => `${l}${n}`).join('・') : ''}${topG.length ? `。よく見たジャンル：${topG.map(([g]) => g).join('・')}` : ''}</p>
      ${best.length > 0 && html`<h4 class="sub">★が高かった作品</h4>
        ${best.map((x) => html`<button class="mini" key=${x.w.id} onClick=${() => onOpen(x.w.id)}><${Poster} w=${x.w} /><span class="grow"><span class="ttl">${x.w.title}</span><span class="fine">★${fmtStar(x.w.rating)}${x.w.comment ? '　' + x.w.comment.slice(0, 40) : ''}</span></span></button>`)}`}`}
  </div>`;
}
