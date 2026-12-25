// みるもの(進捗管理のエンタメから独立)。下のボタンで みる(視聴中と今週)・気になる・追加・見た・作品(急ぎ・今月・まとめ・シリーズ)
// 一覧の行の右側で「見始める・今週・見た」をワンタップで押せる。見た作品は★(0.5刻み)と感想の一覧になる
import React, { useEffect, useMemo, useState } from 'react';
import { html, today, daysBetween, dateShort, monthOf, lsJson, lsSet, useToast, Ring, Bar, weekStart, addDays, Fold } from '../core.js';
import {
  SERVICES, SVC, CATS, MONTHLY_TARGET, catOf, isSub, byImportance, monthPicks, watchedIn, matches, norm,
  urgent, isRec, seriesProgress, genresOf,
} from './logic.js';
import * as store from './store.js';
import { WorkRow, WatchCard, ReviewRow, Poster, useSeenFlow, useQuick, untilTag } from './card.js';
import { fmtStar } from './stars.js';
import { Icon } from '../icons.js';
import { Detail } from './detail.js';
import { AddSheet } from './add.js';
import { Month } from './month.js';
import { WatchCalendar } from './cal.js';
import { YearReview } from './year.js';

export const entameExport = store.exportData;

const useStore = () => {
  const [s, setS] = useState(store.getState);
  useEffect(() => store.subscribe(setS), []);
  useEffect(() => {
    store.load(false);
    const f = () => { if (document.visibilityState === 'visible') store.load(); };
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);
  return s;
};

function Shelf({ items, onOpen, empty }) {
  if (!items.length) return html`<p class="empty">${empty}</p>`;
  return html`<div class="shelf">${items.map(({ w, sub }) => html`<button class="shelf-item" key=${w.id} onClick=${() => onOpen(w.id)}>
    <${Poster} w=${w} /><span class="ttl">${w.title}</span>${sub && html`<span class="fine">${sub}</span>`}</button>`)}</div>`;
}

const Hint = ({ children }) => html`<p class="hint">${children}</p>`;

// 視聴中: 大きいカード。続きメモ・＋1・見終わった
function WatchingView({ list, urgMap, card }) {
  if (!list.length) return html`<${Hint}>視聴中の作品はありません。下の作品の <b>見始める</b> を押すか、<b>＋</b> から足せます。<//>`;
  return html`<div class=${'wcards' + (list.length === 1 ? ' one' : '')}>${list.map((w) => card(w, urgMap.get(w.id)))}</div>`;
}

// 今週見よう: 今週の作品 → 先週の残り → 入れる候補
function WeekView({ works, list, picks, t, q, row, toast }) {
  const wk = q.wk;
  const done = list.filter((w) => w.status === 'watched').length;
  const order = { watching: 0, unwatched: 1, watched: 2 };
  const sorted = list.filter((w) => w.status !== 'watching').sort((a, b) => order[a.status] - order[b.status] || byImportance(t)(a, b));
  const left = works.filter((w) => !w.hidden && w.week_of && w.week_of < wk && w.status !== 'watched').sort((a, b) => b.week_of.localeCompare(a.week_of));
  const cands = picks.filter((p) => p.w.week_of !== wk).slice(0, 5);
  const carry = async (w, keep) => {
    try { await store.setWeek(w.id, keep ? wk : ''); toast({ text: keep ? `「${w.title}」を今週にも入れました` : `「${w.title}」を外しました` }); } catch (e) { toast({ text: e.message }); }
  };
  return html`<section>
    <h3 class="sub-h">今週見よう</h3>
    <div class="weekhead"><span>${dateShort(wk)}〜${dateShort(addDays(wk, 6))}</span>${list.length > 0 && html`<span class="grow"><${Bar} n=${done} d=${list.length} /></span><b class="num">${done}/${list.length} 見た</b>`}</div>
    ${list.length ? html`<div class="list">${sorted.map((w) => row(w))}${!sorted.length && html`<p class="empty">今週の作品は、どれも上の視聴中にあります。</p>`}</div>`
      : html`<${Hint}>今週見たい作品の <b>今週</b>(しおりの形)を押すと、ここに並びます。<//>`}
    ${left.length > 0 && html`<h3 class="sub-h">先週までの残り<small class="fine">${left.length}</small></h3>
      <div class="list">${left.map((w) => html`<div class="work" key=${w.id}><${Poster} w=${w} />
        <div class="work-main"><span class="grow"><span class="ttl">${w.title}</span><span class="meta">${dateShort(w.week_of)}の週${w.status === 'watching' ? '・視聴中' : ''}</span></span></div>
        <div class="work-side row"><button class="seen main" onClick=${() => carry(w, true)}>今週も</button><button class="link" onClick=${() => carry(w, false)}>外す</button></div></div>`)}</div>`}
    ${cands.length > 0 && html`<h3 class="sub-h">入れる候補(今月見るべき作品)</h3>
      <div class="list">${cands.map((p) => row(p.w, p.reason))}</div>`}
  </section>`;
}

// 気になる(まだ見ていない): 配信・ジャンル・シリーズで絞る
function WantView({ base, hidden, t, pickIds, row, initSeries, onSeries }) {
  const saved = useMemo(() => lsJson('mirumono:view2', {}), []);
  const [genre, setGenre] = useState('');
  const [svc, setSvc] = useState(saved.svc || '');
  const [limit, setLimit] = useState(30);
  const series = initSeries || '';
  useEffect(() => { lsSet('mirumono:view2', JSON.stringify({ ...saved, svc })); setLimit(30); }, [svc, genre, series]);
  const gcount = new Map();
  base.forEach((w) => genresOf(w).forEach((g) => gcount.set(g, (gcount.get(g) || 0) + 1)));
  const genres = [...gcount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([g]) => g);
  const imp = byImportance(t);
  const list = base.filter((w) => (!genre || genresOf(w).includes(genre)) && (!svc || isSub(w, svc, t)) && (!series || w.series_group === series))
    .sort((a, b) => isRec(b, t, pickIds) - isRec(a, t, pickIds) || imp(a, b));
  // 迷ったらこれ: 絞り込みの中から1つ(おすすめ・大事なものほど出やすい)
  const [lucky, setLucky] = useState(null);
  const roll = () => {
    const pool = list.slice(0, 25).filter((w) => w.id !== lucky);
    if (!pool.length) return;
    const wt = pool.map((w, i) => (isRec(w, t, pickIds) ? 3 : 1) * (25 - i));
    let r = Math.random() * wt.reduce((a, b) => a + b, 0);
    setLucky(pool[wt.findIndex((x) => (r -= x) < 0)]?.id || pool[0].id);
  };
  const luckyW = lucky && list.find((w) => w.id === lucky);
  return html`<section>
    ${list.length > 1 && html`<div class="lucky">${luckyW ? html`<span class="lbl">今日はこれはどう?</span>${row(luckyW)}<button class="link" onClick=${roll}>別のにする</button>`
      : html`<button class="btn wide soft" onClick=${roll}>迷ったらこれ(${svc ? SVC[svc] + 'で見られる作品から' : ''}1つえらぶ)</button>`}</div>`}
    <div class="filters">
      <div class="chips" role="group" aria-label="配信サービス">
        <button class=${'chip' + (!svc ? ' on' : '')} onClick=${() => setSvc('')}>全サービス</button>
        ${SERVICES.map(([k, l]) => html`<button key=${k} class=${'chip' + (svc === k ? ' on' : '')} onClick=${() => setSvc(svc === k ? '' : k)}>${l}で見れる</button>`)}
      </div>
      ${genres.length > 1 && html`<div class="chips" role="group" aria-label="ジャンル">
        <button class=${'chip' + (!genre ? ' on' : '')} onClick=${() => setGenre('')}>全ジャンル</button>
        ${genres.map((g) => html`<button key=${g} class=${'chip' + (genre === g ? ' on' : '')} onClick=${() => setGenre(genre === g ? '' : g)}>${g}</button>`)}
      </div>`}
      ${series && html`<div class="chips"><button class="chip on" onClick=${() => onSeries('')}>シリーズ：${series} ✕</button></div>`}
    </div>
    <p class="fine">${list.length}作品(おすすめ → 大事な順)</p>
    <div class="list">${list.slice(0, limit).map((w) => row(w))}
      ${!list.length && html`<p class="empty">${svc ? SVC[svc] + 'で' : ''}当てはまる作品はありません。</p>`}</div>
    ${list.length > limit && html`<button class="btn wide" onClick=${() => setLimit(limit + 40)}>もっと見る(残り${list.length - limit}件)</button>`}
    ${hidden.length > 0 && html`<details class="hidden-list"><summary>外した作品(${hidden.length})</summary><div class="list">${hidden.map((w) => row(w))}</div></details>`}
  </section>`;
}

// 見た: ポスターの棚(月ごと)か、感想の一覧
const RSORT = [['date', '見た順'], ['rating', '★が高い順'], ['comment', '感想あり']];
const ymJa = (d) => (d ? `${+d.slice(0, 4)}年${+d.slice(5, 7)}月` : '日付なし');
function WatchedView({ list, onOpen, onRate, onAdd }) {
  const [sort, setSort] = useState(() => lsJson('mirumono:rsort', 'date'));
  const [look, setLook] = useState(() => lsJson('mirumono:rlook', 'shelf'));
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(60);
  useEffect(() => lsSet('mirumono:rsort', JSON.stringify(sort)), [sort]);
  useEffect(() => lsSet('mirumono:rlook', JSON.stringify(look)), [look]);
  const rated = list.filter((w) => w.rating);
  const avg = rated.length ? rated.reduce((a, w) => a + Number(w.rating), 0) / rated.length : 0;
  const k = norm(q);
  const shown = list.filter((w) => (sort !== 'comment' || w.comment) && (!k || matches(w, q) || norm(w.comment).includes(k))).sort((a, b) => (sort === 'rating' ? (Number(b.rating) || 0) - (Number(a.rating) || 0) : 0)
    || String(b.watched_at || '').localeCompare(String(a.watched_at || '')) || a.title.localeCompare(b.title, 'ja'));
  const cut = shown.slice(0, limit);
  const groups = [];
  cut.forEach((w) => { const g = sort === 'rating' ? (w.rating ? `★${fmtStar(w.rating)}` : '★はまだ') : ymJa(w.watched_at); if (groups.at(-1)?.g !== g) groups.push({ g, ws: [] }); groups.at(-1).ws.push(w); });
  return html`<section>
    <p class="rline"><b class="num">${list.length}</b>作品<span>★の平均 <b class="num">${avg ? fmtStar(Math.round(avg * 10) / 10) : '−'}</b></span><span>感想 <b class="num">${list.filter((w) => w.comment).length}</b></span></p>
    ${list.length > 8 && html`<label class="searchbox"><${Icon} name="search" size=${18} /><input type="search" value=${q} onChange=${(e) => setQ(e.target.value)} placeholder="見た作品・感想の中から探す" aria-label="見た作品から探す" /></label>`}
    <div class="rtools"><div class="chips" role="group" aria-label="並び">${RSORT.map(([v, l]) => html`<button key=${v} class=${'chip' + (sort === v ? ' on' : '')} aria-pressed=${sort === v} onClick=${() => setSort(v)}>${l}</button>`)}</div>
      <button class="link" onClick=${() => setLook(look === 'shelf' ? 'list' : 'shelf')}>${look === 'shelf' ? '感想で見る' : '棚で見る'}</button></div>
    ${groups.map(({ g, ws }) => html`<div key=${g}><h3 class="sub-h">${g}<small class="fine">${ws.length}作品</small></h3>
      ${look === 'shelf' ? html`<div class="pgrid">${ws.map((w) => html`<button key=${w.id} onClick=${() => onOpen(w.id)} aria-label=${`${w.title}${w.rating ? ` ★${fmtStar(w.rating)}` : ''}`}><${Poster} w=${w} cls="l" />
          <span class="ttl">${w.title}</span><span class="pmeta">${w.rating ? html`<b>★${fmtStar(w.rating)}</b>` : html`<span>★はまだ</span>`}${w.comment ? html`<${Icon} name="pen" size=${13} />` : ''}</span></button>`)}</div>`
        : html`<div class="list">${ws.map((w) => html`<${ReviewRow} key=${w.id} w=${w} onOpen=${onOpen} onRate=${onRate} />`)}</div>`}</div>`)}
    ${!shown.length && html`<div class="hint">${k ? '見つかりませんでした。' : sort === 'comment' ? '感想を書いた作品はまだありません。' : 'まだありません。'}<button class="btn wide soft" onClick=${onAdd}>見た作品を足す</button></div>`}
    ${shown.length > limit && html`<button class="btn wide" onClick=${() => setLimit(limit + 60)}>もっと見る(残り${shown.length - limit}件)</button>`}
  </section>`;
}

// 探す: 名前でリストの中を探す。無ければ、足すか、サービスで探す
function FindWorks({ works, row, onAdd }) {
  const [q, setQ] = useState('');
  const k = q.trim();
  const hit = k ? works.filter((w) => matches(w, k)) : [];
  return html`<div>
    <label class="searchbox"><${Icon} name="search" size=${18} /><input type="search" value=${q} onChange=${(e) => setQ(e.target.value)} placeholder="作品を探す" aria-label="作品を探す" enterkeyhint="search" /></label>
    ${k && html`<div class="sugg">
      <div class="list">${hit.slice(0, 20).map((w) => row(w))}</div>
      ${!hit.length && html`<p class="empty">リストにはありません。</p>`}
      <div class="openrow">${[['netflix', 'Netflix'], ['prime', 'プライム'], ['youtube', 'YouTube']].map(([s, l]) => html`<button key=${s} class="btn" onClick=${() => window.futaOpen?.(k, s)}>${l}で探す</button>`)}
        <button class="btn soft" onClick=${() => onAdd('')}>リストに足す</button></div>
    </div>`}
  </div>`;
}

export function EntameTab({ view, page, adding, onAdd }) {
  const s = useStore();
  const t = today();
  const [openId, setOpenId] = useState(null);
  const [series, setSeries] = useState('');
  const [cat, setCat0] = useState(() => { const c = lsJson('mirumono:cat2', ''); return CATS[c] ? c : ''; });
  const setCat = (c) => { setCat0(c); lsSet('mirumono:cat2', JSON.stringify(c)); };
  const [toast, toastView] = useToast();
  const works = s.works;
  const visible = works.filter((w) => !w.hidden);
  const picks = monthPicks(works, t);
  const pickIds = new Set(picks.map((p) => p.w.id));
  const urg = urgent(works, s.plans, t);
  const urgMap = new Map(urg.map((u) => [u.w.id, u]));
  const q = useQuick(t, toast);
  const wk = q.wk;
  const [seen, rateView, openRate] = useSeenFlow(works, t, toast, setOpenId);
  const open = openId && works.find((w) => w.id === openId);
  const sAll = visible.filter((w) => w.priority === 'S');
  const month = watchedIn(s.log, monthOf(t));
  const sp = seriesProgress(works);
  const plans = (s.plans || []).filter((p) => p.until && p.until >= t);
  // 種類で絞った中で、状態ごとに分ける
  const inCat = visible.filter((w) => !cat || catOf(w) === cat);
  const by = {
    watching: inCat.filter((w) => w.status === 'watching').sort(byImportance(t)),
    week: inCat.filter((w) => w.week_of === wk),
    want: inCat.filter((w) => w.status === 'unwatched'),
    watched: inCat.filter((w) => w.status === 'watched'),
  };
  const setView = (v) => { location.hash = '#/' + v; };
  const common = { t, onOpen: setOpenId, onSeen: seen };
  const row = (w, sub) => html`<${WorkRow} key=${w.id} w=${w} q=${q} sub=${sub} urg=${urgMap.get(w.id)} rec=${isRec(w, t, pickIds)} onRate=${openRate} ...${common} />`;
  const card = (w, u) => html`<${WatchCard} key=${w.id} w=${w} urg=${u} q=${q} toast=${toast} ...${common} />`;
  const weekNow = visible.filter((w) => w.week_of === wk).length;
  const title = { watching: '視聴中', want: '気になる', watched: '見た・振り返り', works: '作品を探す' }[view];
  const top = html`<header class="top">${page ? html`<a class="back" href="#/works">‹ 戻る</a>` : ''}
    <h1>${page === 'month' ? '今月の更新' : page === 'cal' ? '見た記録' : title}</h1>
    ${!page && html`<a class="iconbtn" href="#/cal" aria-label="見た記録のカレンダー"><${Icon} name="cal" size=${20} /></a>`}
    <button class=${'iconbtn' + (s.loading ? ' spin' : '')} onClick=${() => store.load()} aria-label="読み込み直す"><${Icon} name="reload" size=${19} /></button></header>`;
  return html`<div class="page">
    ${top}
    ${s.error && html`<p class="notice">${s.error}${s.syncedAt ? `(${dateShort(s.syncedAt.slice(0, 10))}の控えを表示中)` : ''}${s.error === '合言葉がちがいます' ? html` <a class="link" href="#/settings">設定で入れ直す</a>` : ''}</p>`}
    ${!works.length ? html`<p class="empty">${s.loading ? '読み込み中…' : 'まだ表示できるデータがありません。'}</p>`
      : page === 'month' ? html`<${Month} works=${visible} log=${s.log} history=${s.history} picks=${picks} ...${common} />`
      : page === 'cal' ? html`<${WatchCalendar} works=${works} log=${s.log} ...${common} />`
      : html`
      ${view === 'works' ? html`<${FindWorks} works=${works} row=${row} onAdd=${onAdd} />`
        : html`<div class="entame-nav"><div class="seg" role="group" aria-label="種類">${[['', 'すべて'], ...Object.entries(CATS)].map(([k, l]) => html`<button key=${k} class=${cat === k ? 'on' : ''} aria-pressed=${cat === k} onClick=${() => setCat(k)}>${l}</button>`)}</div></div>`}

      ${view === 'watching' && html`<${WatchingView} list=${by.watching} urgMap=${urgMap} card=${card} />
        <${WeekView} works=${inCat} list=${by.week} picks=${picks.filter((p) => !cat || catOf(p.w) === cat)} t=${t} q=${q} row=${row} toast=${toast} />`}
      ${view === 'want' && html`<${WantView} base=${by.want} hidden=${works.filter((w) => w.hidden)} t=${t} pickIds=${pickIds} row=${row} initSeries=${series} onSeries=${setSeries} />`}
      ${view === 'watched' && html`<${WatchedView} list=${by.watched} onOpen=${setOpenId} onRate=${openRate} onAdd=${() => onAdd('watched')} />`}

      ${view === 'works' && html`
      ${(urg.length > 0 || plans.length > 0) && html`<${Fold} id="entame-urgent" tc="var(--d-today)" title="急ぎ：配信が終わる順" count=${urg.length}>
        ${plans.map((p) => html`<p class="fine" key=${p.service}>${SVC[p.service]}の${p.note || '契約'}は${dateShort(p.until)}まで(あと${daysBetween(t, p.until)}日)</p>`)}
        ${urg.slice(0, 6).map((u) => html`<button class="mini" key=${u.w.id} onClick=${() => setOpenId(u.w.id)}>
          <${Poster} w=${u.w} /><span class="grow"><span class="ttl">${u.w.title}</span><span class="fine">${SVC[u.service]}・${u.why}</span></span>${untilTag(u, t)}</button>`)}
        ${urg.length > 6 && html`<p class="fine">ほか${urg.length - 6}作品(一覧の札で分かります)</p>`}
        ${!urg.length && html`<p class="muted">期限つきで見られる作品はありません。</p>`}
      <//>`}

      <${Fold} id="entame-month" title="今月見るべき5作品" right=${html`<a class="more-link" href="#/month">今月の更新 ›</a>`}>
        <${Shelf} items=${picks.map((p) => ({ w: p.w, sub: p.reason }))} onOpen=${setOpenId} empty="今月の候補はありません。" /><//>

      <${Fold} id="entame-progress" open=${false} title="進み具合">
        <div class="rings">
          <${Ring} n=${month} d=${MONTHLY_TARGET} label="今月見た本数" />
          <${Ring} n=${visible.filter((w) => w.week_of === wk && w.status === 'watched').length} d=${weekNow} label="今週見よう" />
          <${Ring} n=${sAll.filter((w) => w.status === 'watched').length} d=${sAll.length} label="Sランク" />
        </div><//>

      <${Fold} id="entame-year" open=${false} title="今年のまとめ">
        <${YearReview} works=${works} log=${s.log} t=${t} onOpen=${setOpenId} /><//>

      ${sp.length > 0 && html`<${Fold} id="entame-series" open=${false} title="シリーズ" count=${sp.length}>
        ${sp.slice(0, 8).map((x) => html`<button class="series" key=${x.name} onClick=${() => { setSeries(x.name); setCat(''); setView('want'); }}>
          <span class="ttl">${x.name}</span><b class="num">${x.n}/${x.d}</b><${Bar} n=${x.n} d=${x.d} /></button>`)}<//>`}`}`}
    ${open && html`<${Detail} key=${openId} w=${open} log=${s.log} t=${t} onClose=${() => setOpenId(null)} toast=${toast} onSeen=${seen} onRate=${openRate} />`}
    ${adding != null && html`<${AddSheet} works=${works} row=${(w) => html`<${WorkRow} key=${w.id} w=${w} q=${q} t=${t} onRate=${(x) => { onAdd(null); openRate(x); }} onOpen=${(id) => { onAdd(null); setOpenId(id); }} onSeen=${(x) => { onAdd(null); seen(x); }} />`} initAs=${adding} onClose=${() => onAdd(null)} onSeen=${seen} toast=${toast} />`}
    ${rateView}
    ${toastView}
  </div>`;
}
