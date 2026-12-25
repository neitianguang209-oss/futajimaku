// 見た記録のカレンダー: いつ何を見たか
import React, { useState } from 'react';
import { html, monthOf, addMonth, dateJa } from '../core.js';
import { Poster } from './card.js';
import { fmtStar } from './stars.js';

const WD = ['月', '火', '水', '木', '金', '土', '日'];

export function WatchCalendar({ works, log, t, onOpen }) {
  const [ym, setYm] = useState(monthOf(t));
  const [day, setDay] = useState(null);
  const byId = Object.fromEntries(works.map((w) => [w.id, w]));
  // 1日ごとに、その日に「見た」と記録した作品(取り消した分は除く)
  const net = new Map();
  for (const l of log) {
    if (monthOf(l.watched_on) !== ym || !byId[l.work_id]) continue;
    const k = l.watched_on + '|' + l.work_id;
    net.set(k, (net.get(k) || 0) + l.count_delta);
  }
  const days = new Map();
  for (const [k, n] of net) {
    if (n <= 0) continue;
    const [d, id] = k.split('|');
    days.set(d, [...(days.get(d) || []), byId[id]]);
  }
  const first = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const n = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: n }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`)];
  const total = [...days.values()].reduce((a, b) => a + b.length, 0);
  const shown = day ? [[day, days.get(day) || []]] : [...days.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  return html`<div>
    <div class="card">
      <div style=${{ display: 'flex', alignItems: 'center', marginBottom: '8px' }}>
        <button class="iconbtn" onClick=${() => { setYm(addMonth(ym, -1)); setDay(null); }} aria-label="前の月">‹</button>
        <b class="grow" style=${{ textAlign: 'center' }}>${+ym.slice(0, 4)}年${+ym.slice(5)}月　<span class="fine" style=${{ display: 'inline' }}>${total}作品</span></b>
        <button class="iconbtn" onClick=${() => { setYm(addMonth(ym, 1)); setDay(null); }} aria-label="次の月" disabled=${ym >= monthOf(t)}>›</button>
      </div>
      <div class="cal">
        ${WD.map((w) => html`<span class="wd" key=${w}>${w}</span>`)}
        ${cells.map((d, i) => (!d ? html`<span class="day out" key=${'o' + i}></span>` : html`<button key=${d}
          class=${'day' + (days.has(d) ? ' has' : '') + (d === t ? ' today' : '')} aria-pressed=${day === d}
          onClick=${() => setDay(day === d ? null : d)} aria-label=${`${dateJa(d)} ${(days.get(d) || []).length}作品`}>
          <span>${+d.slice(8)}</span>${(days.get(d) || []).slice(0, 1).map((w) => html`<${Poster} key=${w.id} w=${w} />`)}
          ${(days.get(d) || []).length > 1 && html`<span>+${days.get(d).length - 1}</span>`}</button>`))}
      </div>
    </div>
    <div class="card cal-list">
      <h3><span class="dot"></span>${day ? dateJa(day) : 'この月に見たもの'}</h3>
      ${shown.flatMap(([d, ws]) => ws.map((w) => html`<button class="mini" key=${d + w.id} onClick=${() => onOpen(w.id)}>
        <${Poster} w=${w} /><span class="grow"><span class="ttl">${w.title}</span><span class="fine">${dateJa(d)}${w.rating ? '　★' + fmtStar(w.rating) : ''}${w.comment ? '　' + w.comment : ''}</span></span></button>`))}
      ${!shown.some(([, ws]) => ws.length) && html`<p class="empty">記録はありません。</p>`}
    </div>
    <p class="fine">「見た」を押した日で並びます(過去の分をまとめて入れたものは、入れた日に出ます)。</p>
  </div>`;
}
