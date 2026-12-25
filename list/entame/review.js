// みんなの評判: まとめ(ネタバレは分けて隠す)と、レビューサイトへの入口
import React, { useState } from 'react';
import { html } from '../core.js';
import { catOf } from './logic.js';
import * as media from './media.js';

const enc = encodeURIComponent;
export function reviewLinks(w) {
  const t = w.title.normalize('NFKC').replace(/\s*\([^)]*\)\s*$/, '');
  const kind = { movie: 'movies', drama: 'dramas', anime: 'animes' }[catOf(w)];
  const what = { movie: '映画', drama: 'ドラマ', anime: 'アニメ' }[catOf(w)] || '';
  return [
    kind && ['Filmarks', `https://filmarks.com/search/${kind}?q=${enc(t)}`, 'みんなの点数と短い感想'],
    catOf(w) !== 'other' && ['映画.com', `https://eiga.com/search/${enc(t)}/`, 'レビューと批評'],
    ['考察・感想の記事', `https://www.google.com/search?q=${enc(`${t} ${what} 感想 考察`)}`, 'Googleで探す'],
    ['note', `https://note.com/search?context=note&q=${enc(`${t} ${what} 感想`)}`, 'じっくり書かれた感想'],
    ['YouTube', `https://www.youtube.com/results?search_query=${enc(`${t} ${what} 感想 レビュー`)}`, '話して聞かせる感想'],
    ['X', `https://x.com/search?q=${enc(`${t} 感想`)}&f=live`, 'いまの声'],
    w.region === 'overseas' && ['Rotten Tomatoes', `https://www.rottentomatoes.com/search?search=${enc((w.title_aliases || []).find((a) => /^[\x20-\x7e]+$/.test(a)) || t)}`, '海外の批評家と観客'],
  ].filter(Boolean);
}

const Voices = ({ label, items, cls }) => (items?.length ? html`<div class=${'voices ' + cls}><h4>${label}</h4><ul>${items.map((x) => html`<li key=${x}>${x}</li>`)}</ul></div>` : null);

export function Reviews({ w, review, setReview, ready }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [spoil, setSpoil] = useState(false);
  const ask = async () => {
    setBusy(true); setMsg('');
    try { setReview(await media.askReview(w.id)); } catch (e) { setMsg(e.message); }
    setBusy(false);
  };
  const r = review;
  return html`<section class="block"><h3>みんなの評判</h3>
    ${r ? html`
      <p class="overall">${r.overall}</p>
      ${r.scores?.length > 0 && html`<div class="scores">${r.scores.map((s) => html`<div key=${s.site}><b class="num">${s.score}</b><small>/${s.max}</small><span>${s.site}</span></div>`)}</div>`}
      <${Voices} label="よかった" items=${r.good} cls="good" />
      <${Voices} label="気になった" items=${r.bad} cls="bad" />
      <${Voices} label="意見が分かれている" items=${r.split} cls="split" />
      ${r.spoiler?.length > 0 && (spoil ? html`<${Voices} label="結末・場面の話(ネタバレあり)" items=${r.spoiler} cls="spoil" />`
        : html`<button class="btn wide" onClick=${() => setSpoil(true)}>結末・場面の話も見る(ネタバレあり)</button>`)}
      <p class="fine">AIが${r.sources?.length ? '' : 'ネットの'}記事を読んで短くまとめたものです(${String(r.fetched_at).slice(0, 10)})。${r.sources?.length > 0 && html`もとの記事：${r.sources.map((s, i) => html`${i ? '・' : ''}<a key=${s.url} href=${s.url} target="_blank" rel="noopener noreferrer">${s.site}</a>`)}`}</p>`
    : html`<button class="btn wide soft" disabled=${busy || !ready} onClick=${ask}>${busy ? '記事を読んでまとめています…(10〜60秒)' : 'みんなの評判をまとめて見る'}</button>
      ${!busy && !msg && html`<p class="fine">${w.status === 'watched' ? 'よかった声・気になった声・意見が分かれた点に分けて出します。' : 'ネタバレは隠して出します。'}</p>`}`}
    ${msg && html`<p class="warn" role="alert">${msg}</p>`}
    <div class="rlinks">${reviewLinks(w).map(([l, u, d]) => html`<a key=${l} href=${u} target="_blank" rel="noopener noreferrer"><b>${l}</b><span>${d}</span></a>`)}</div>
  </section>`;
}
