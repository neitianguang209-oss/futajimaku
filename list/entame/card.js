// 作品の行・ポスター・ワンタップの操作(見始める/今週/見た)・「見た」の流れ(見た日 → ★ → 一言 → シリーズの次作)
import React, { useState } from 'react';
import { html, Sheet, Bar, dateShort, daysBetween, monthOf, weekStart, addDays, uuid } from '../core.js';
import { SERVICES, SVC, CATS, catOf, av, isSub, nextInSeries } from './logic.js';
import { Icon } from '../icons.js';
import { StarPicker, StarsView } from './stars.js';
import { useComment, CommentBox } from './comment.js';
import * as store from './store.js';

export function Poster({ w, cls = '' }) {
  const [bad, setBad] = useState(''); // 開けなかった画像のURL(画像を変えたら、また試す)
  return html`<span class=${'poster ' + cls} aria-hidden="true">${w.poster_url && bad !== w.poster_url
    ? html`<img src=${w.poster_url} alt="" loading="lazy" referrerpolicy="no-referrer" onError=${() => setBad(w.poster_url)} />`
    : w.title.slice(0, 8)}</span>`;
}

export const Stars = ({ n }) => html`<${StarsView} n=${n} />`;

// 見放題で見られるところ(色つきの札)。レンタルは薄く
export function SvcTags({ w, t, rental = false }) {
  return SERVICES.filter(([s]) => isSub(w, s, t) || (rental && av(w, s).state === 'rental'))
    .map(([s, l]) => html`<span key=${s} class=${'tag c svc ' + s + (isSub(w, s, t) ? '' : ' rental')}>${window.futaIcons?.[s] && html`<img class="svcicon" src=${window.futaIcons[s]} alt="" />`}${l}${isSub(w, s, t) ? '' : ' レンタル'}</span>`);
}

export function untilTag(u, t) {
  if (!u) return null;
  const n = daysBetween(t, u.until);
  // 色はアプリ全体と同じ: 今日まで=赤 / あと3日以内=オレンジ / 1週間以内=黄 / それ以降=灰。「あと○日」を札にする
  const cls = n <= 0 ? 'late' : n <= 3 ? 'today' : n <= 7 ? 'tmr' : 'later';
  return html`<span class=${'tag solid due ' + cls}>${n <= 0 ? '今日まで' : n <= 7 ? `あと${n}日` : `${dateShort(u.until)}まで`}</span>`;
}

const metaOf = (w) => `${CATS[catOf(w)]}${w.genre ? `・${w.genre}` : ''}${w.release_year ? `・${w.release_year}` : ''}${w.watch_target > 1 ? `・${w.watched_count}/${w.watch_target}` : ''}`;

// ワンタップの操作。どれも「取り消し」つき
export function useQuick(t, toast) {
  const wk = weekStart(t);
  const err = (e) => toast({ text: `保存できませんでした：${e.message}` });
  const start = async (w) => {
    const before = w.status;
    try {
      await store.setStatus(w.id, 'watching');
      toast({ text: `「${w.title}」を視聴中にしました`, undo: () => store.setStatus(w.id, before).catch(err) });
    } catch (e) { err(e); }
  };
  const week = async (w) => {
    const on = w.week_of === wk;
    const before = w.week_of || '';
    try {
      await store.setWeek(w.id, on ? '' : wk);
      toast({ text: on ? `「${w.title}」を今週見ようから外しました` : `「${w.title}」を今週見ように入れました`, undo: () => store.setWeek(w.id, before).catch(err) });
    } catch (e) { err(e); }
  };
  return { start, week, wk };
}

// 一覧の1行。右側にワンタップの操作(まだ→見始める・今週・見た / 視聴中→見た・今週 / 見た→★)
export function WorkRow({ w, t, onOpen, onSeen, onRate, q, sub, urg, rec }) {
  const done = w.status === 'watched';
  const watching = w.status === 'watching';
  const inWeek = q && w.week_of === q.wk;
  return html`<div class=${'work' + (done ? ' done' : '')}>
    <button class="work-main" onClick=${() => onOpen(w.id)}>
      <${Poster} w=${w} />
      <span class="grow">
        <span class="ttl">${w.title}</span>
        <span class="meta">${metaOf(w)}</span>
        <span class="tags">
          ${watching && html`<span class="tag solid" style=${{ '--c': 'var(--tc)' }}>視聴中</span>`}
          ${inWeek && !done && html`<span class="tag tc">今週</span>`}
          ${rec && !done && !watching && html`<span class="tag tc">おすすめ</span>`}
          ${w.is_trending && html`<span class="tag c" style=${{ '--c': 'var(--d-today)' }}>今話題</span>`}
          ${urg && untilTag(urg, t)}
          <${SvcTags} w=${w} t=${t} />
          ${sub && html`<span class="fine">${sub}</span>`}
        </span>
        ${watching && w.progress_note && html`<span class="fine">続き：${w.progress_note}</span>`}
      </span>
    </button>
    <div class="work-side">
      ${done ? html`<button class="rate-btn" onClick=${() => (onRate || onSeen)(w)} aria-label=${`「${w.title}」の★と感想`}>${w.rating ? html`<${StarsView} n=${w.rating} />` : html`<span class="seen">★を付ける</span>`}</button>`
        : watching ? html`<button class="seen main" onClick=${() => onSeen(w)}>${w.watch_target > 1 ? '＋1 見た' : '見た'}</button>`
        : q ? html`<button class="seen main" onClick=${() => q.start(w)}><${Icon} name="play" size=${14} />見始める</button>`
        : html`<button class="seen main" onClick=${() => onSeen(w)}>見た</button>`}
      ${!done && q && html`<div class="minis">
        <button class=${'mini-act' + (inWeek ? ' on' : '')} aria-pressed=${!!inWeek} onClick=${() => q.week(w)} aria-label=${inWeek ? '今週見ようから外す' : '今週見ように入れる'}><${Icon} name="flag" size=${17} /><span>今週</span></button>
        ${!watching && html`<button class="mini-act" onClick=${() => onSeen(w)} aria-label=${`「${w.title}」を見た`}><${Icon} name="done" size=${17} /><span>見た</span></button>`}
      </div>`}
    </div>
  </div>`;
}

// 視聴中のカード(大きめ)。続きメモはその場で書ける
export function WatchCard({ w, t, urg, onOpen, onSeen, q, toast }) {
  const [edit, setEdit] = useState(false);
  const [note, setNote] = useState(w.progress_note || '');
  const inWeek = w.week_of === q.wk;
  const save = async () => {
    setEdit(false);
    if (note.trim() === (w.progress_note || '')) return;
    try { await store.setProgress(w.id, note.trim()); } catch (e) { toast({ text: `保存できませんでした：${e.message}` }); }
  };
  const left = w.watch_target - w.watched_count;
  const finish = async () => {
    try {
      const id = uuid();
      await store.watch(w.id, left, id);
      onSeen({ ...w, status: 'watched' }, id);
    } catch (e) { toast({ text: `保存できませんでした：${e.message}` }); }
  };
  return html`<div class="wcard">
    <button class="wcard-main" onClick=${() => onOpen(w.id)}><${Poster} w=${w} cls="big" />
      <span class="grow"><span class="ttl">${w.title}</span>
        <span class="meta">${CATS[catOf(w)]}${w.watch_target > 1 ? `・${w.watched_count}/${w.watch_target}` : ''}</span>
        <span class="tags">${urg && untilTag(urg, t)}<${SvcTags} w=${w} t=${t} /></span>
        ${w.watch_target > 1 && html`<${Bar} n=${w.watched_count} d=${w.watch_target} />`}</span></button>
    <div class="wnote">${edit
      ? html`<input value=${note} autoFocus maxlength="100" placeholder="例:S2 5話 / 1時間12分" onChange=${(e) => setNote(e.target.value)} onBlur=${save} onKeyDown=${(e) => { if (e.key === 'Enter') e.target.blur(); }} enterkeyhint="done" aria-label="どこまで見たか" />`
      : html`<button class="wnote-btn" onClick=${() => setEdit(true)}><${Icon} name="pen" size=${15} /><span class="grow">${w.progress_note ? html`続き：<b>${w.progress_note}</b>` : html`<span class="fine">どこまで見たかメモする(例:S2 5話)</span>`}</span></button>`}</div>
    <div class="wbtns">
      <button class="btn" onClick=${() => window.futaOpen?.(w.title, isSub(w, 'netflix', t) ? 'netflix' : isSub(w, 'prime', t) ? 'prime' : '')}>開く</button>
      <button class="btn primary" onClick=${() => onSeen(w)}>${w.watch_target > 1 && left > 1 ? `＋1 見た（${w.watched_count + 1}/${w.watch_target}）` : '見終わった'}</button>
      ${w.watch_target > 1 && left > 1 && html`<button class="btn" onClick=${finish}>最後まで見た</button>`}
      <button class=${'mini-act' + (inWeek ? ' on' : '')} aria-pressed=${inWeek} onClick=${() => q.week(w)} aria-label=${inWeek ? '今週見ようから外す' : '今週見ように入れる'}><${Icon} name="flag" size=${17} /><span>今週</span></button>
    </div>
  </div>`;
}

// 見た作品(感想の一覧の1行)
export function ReviewRow({ w, onOpen, onRate }) {
  return html`<div class="work rv">
    <button class="work-main" onClick=${() => onOpen(w.id)}><${Poster} w=${w} />
      <span class="grow"><span class="ttl">${w.title}</span>
        <span class="meta">${CATS[catOf(w)]}${w.watched_at ? `・${dateShort(w.watched_at)}に見た` : ''}</span>
        ${w.rating ? html`<${StarsView} n=${w.rating} small=${false} />` : html`<span class="fine">★はまだ</span>`}
        ${w.comment && html`<span class="comment">${w.comment}</span>`}</span></button>
    <div class="work-side"><button class="mini-act" onClick=${() => onRate(w)} aria-label=${`「${w.title}」の★と感想を直す`}><${Icon} name="pen" size=${17} /><span>${w.rating || w.comment ? '直す' : '書く'}</span></button></div>
  </div>`;
}

// 見た → ★と一言 → シリーズの次作、を1つの流れで
export function useSeenFlow(works, t, toast, onOpen) {
  const [rate, setRate] = useState(null); // { id, logId }
  const seen = async (w, logId) => {
    if (w.status === 'watched') { setRate({ id: w.id, logId: logId || null }); return; }
    try {
      const left = w.watch_target - w.watched_count;
      const id = uuid();
      if (left > 1) {
        const next = await store.watch(w.id, 1, id);
        toast({ text: `「${w.title}」${next.watched_count}/${next.watch_target}を記録しました`, undo: () => store.watch(w.id, -1).catch((e) => toast({ text: e.message })) });
        return;
      }
      await store.watch(w.id, 1, id);
      setRate({ id: w.id, logId: id });
    } catch (e) { toast({ text: `保存できませんでした：${e.message}` }); }
  };
  const openRate = (w) => setRate({ id: w.id, logId: null });
  const rw = rate && works.find((x) => x.id === rate.id);
  const view = rw && html`<${RateSheet} key=${rw.id} w=${rw} logId=${rate.logId} works=${works} t=${t} toast=${toast} onClose=${() => setRate(null)} onOpen=${onOpen} />`;
  return [seen, view, openRate];
}

function RateSheet({ w, logId, works, t, toast, onClose, onOpen }) {
  const cm = useComment(w);
  const [day, setDay] = useState(t);
  const [saved, setSaved] = useState('');
  const nx = logId ? nextInSeries(works, w) : null;
  const wk = weekStart(t);
  const err = (e) => toast({ text: `保存できませんでした：${e.message}` });
  const pick = async (v) => {
    try { await store.rate(w.id, v); setSaved('★を保存しました'); } catch (e) { err(e); }
  };
  const pickDay = async (d) => {
    if (!d || d === day) return;
    setDay(d);
    try { await store.setLogDate(w.id, logId, d); setSaved(`${dateShort(d)}に見たことにしました`); } catch (e) { setDay(day); err(e); }
  };
  const close = async () => {
    try { await cm.flush(); } catch (e) { err(e); return false; }
    onClose();
    return true;
  };
  const undo = async () => {
    try { await store.watch(w.id, -1); onClose(); toast({ text: '「見た」を取り消しました' }); } catch (e) { err(e); }
  };
  const days = [[t, '今日'], [addDays(t, -1), '昨日'], [addDays(t, -2), 'おととい']];
  return html`<${Sheet} title=${logId ? '見た！' : '★と感想'} onClose=${close}>
    <div class="hero"><${Poster} w=${w} cls="big" /><div class="grow"><b>${w.title}</b>
      ${logId ? html`<p class="fine">見た日</p>
        <div class="chips wrap">${days.map(([d, l]) => html`<button key=${d} class=${'chip' + (day === d ? ' on' : '')} onClick=${() => pickDay(d)}>${l}</button>`)}
          <label class=${'chip date' + (days.some(([d]) => d === day) ? '' : ' on')}>${days.some(([d]) => d === day) ? '日付を選ぶ' : dateShort(day)}
            <input type="date" max=${t} min=${addDays(t, -365)} value=${day} onChange=${(e) => pickDay(e.target.value)} aria-label="見た日を選ぶ" /></label></div>
        <button class="link" onClick=${undo}>まちがえた(取り消す)</button>`
      : html`${w.watched_at && html`<p class="fine">${dateShort(w.watched_at)}に見た</p>`}`}
    </div></div>
    <h3>どうだった？(押すだけで保存・なぞっても付けられます)</h3>
    <${StarPicker} value=${w.rating} onChange=${pick} onClear=${() => pick('')} />
    ${saved && html`<p class="fine" role="status">${saved}</p>`}
    <h3>感想(なくてもよい)</h3>
    <${CommentBox} cm=${cm} rows=${4} />
    <button class="btn wide soft" onClick=${async () => { if (await close()) onOpen(w.id); }}>みんなの評判を見る・写真を足す</button>
    ${nx && html`<h3>次はこれ(${w.series_group})</h3>
      <div class="list"><div class="work"><${Poster} w=${nx} /><div class="grow"><b>${nx.title}</b><p class="fine">${nx.release_year || ''}</p>
        <div class="btnrow" style=${{ marginTop: '6px' }}>
          <button class="btn small primary" onClick=${async () => { try { await store.setStatus(nx.id, 'watching'); toast({ text: `「${nx.title}」を視聴中にしました` }); await close(); } catch (e) { err(e); } }}>見始める</button>
          <button class="btn small" onClick=${async () => { try { await store.setWeek(nx.id, wk); toast({ text: '今週見ように入れました' }); await close(); } catch (e) { err(e); } }}>今週見よう</button>
        </div></div></div></div>`}
    <button class="btn wide primary" onClick=${close}>できた</button>
  <//>`;
}

export const pinnedNow = (w, t) => w.pinned_month === monthOf(t);
export { SVC };
