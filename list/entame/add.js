// 作品を足す窓: 名前で探す / スクショ・写真 / コピーした画像やリンク / うろ覚えの言葉。1タップで足せる
import React, { useEffect, useRef, useState } from 'react';
import { html, Sheet, lsGet, lsSet } from '../core.js';
import { Icon } from '../icons.js';
import { CATS, matches, matchScore, norm } from './logic.js';
import { ImageButtons } from './image.js';
import * as store from './store.js';
import * as media from './media.js';

const AS = [['watched', '見た'], ['watching', '視聴中'], ['unwatched', '気になる']];
const guessRegion = (d) => (/アメリカ|イギリス|韓国|フランス|中国|台湾|香港|インド|カナダ|ドイツ|イタリア|スペイン|オーストラリア|海外|米国/.test(d || '') ? 'overseas' : 'japan');
const cleanTitle = (t) => t.replace(/[\u200b-\u200f\u2060\ufeff]/g, '').replace(/^映画[『「](.+?)[』」].*$/, '$1').replace(/\s*(?:[|｜].*|を観る.*|\s[-–—]\s.*)$/, '').trim();

export async function quickAdd(c, as) {
  const cat = c.category || 'movie';
  const title = c.title.trim();
  const w = await store.saveWork({ title, category: cat, region: c.region || 'japan', genre: c.genre || '', status: as === 'watching' ? 'watching' : 'unwatched', release_year: c.year ? String(c.year) : '',
    watch_target: 1, min_watch_note: cat === 'movie' ? 'この1本' : '第1シーズン', poster_url: c.poster || c.thumb || '', title_aliases: [...new Set([c.page, c.en].filter((x) => x && x !== title))] });
  // 画像は足したあとで探す(待たせない)
  if (!c.poster) (c.page ? store.posterFor(c) : store.findPoster(title)).then((u) => u && u !== w.poster_url && store.setPoster(w.id, u)).catch(() => {});
  return w;
}

export function AddSheet({ works, row, initAs, onClose, onSeen, toast }) {
  const [as, setAs0] = useState(initAs || lsGet('mirumono:addas') || 'watched');
  const setAs = (v) => { setAs0(v); lsSet('mirumono:addas', v); };
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('movie');
  const [out, setOut] = useState({ list: [], busy: false, err: '' });
  const [ai, setAi] = useState(null); // { list, from } AI・画像・リンクから分かった作品
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [adding, setAdding] = useState('');
  const seq = useRef(0);
  const k = q.trim();
  const isUrl = /^https:\/\/\S+$/.test(k);
  useEffect(() => {
    const n = ++seq.current;
    if (k.length < 2 || isUrl) { setOut({ list: [], busy: false, err: '' }); return undefined; }
    setOut((o) => ({ ...o, busy: true }));
    const id = setTimeout(() => {
      store.searchOutside(k).then((list) => n === seq.current && setOut({ list, busy: false, err: '' }))
        .catch((e) => n === seq.current && setOut({ list: [], busy: false, err: e.message }));
    }, 350);
    return () => clearTimeout(id);
  }, [k]);
  const byName = (t) => works.find((w) => [w.title, ...(w.title_aliases || [])].some((x) => norm(x) === norm(t)));
  const local = k && !isUrl ? works.filter((w) => matches(w, k)).sort((a, b) => matchScore(a, k) - matchScore(b, k)).slice(0, 5) : [];
  const outside = out.list.filter((c) => !byName(c.page) && !byName(c.title)).slice(0, 6);

  const work = async (what, fn) => {
    setBusy(what); setMsg(''); setAi(null);
    try { await fn(); } catch (e) { setMsg(e.message); }
    setBusy('');
  };
  const NONE = '作品が分かりませんでした。名前を入れて「そのまま足す」でも足せます';
  const fromImage = (blobs) => work('画像から作品を探しています…', async () => {
    const list = await media.identify({ image: await media.shrink(blobs[0], 1100) });
    if (!list.length) throw new Error(NONE);
    setAi({ list, from: '画像に写っていた作品' });
  });
  const fromWords = () => work('AIが探しています…', async () => {
    const list = await media.identify({ text: k });
    if (!list.length) throw new Error(NONE);
    setAi({ list, from: 'もしかして、これ？' });
  });
  const fromLink = (u) => work('ページを見ています…', async () => {
    const d = await media.readLink(u);
    const title = cleanTitle(d.title || '');
    if (!title) throw new Error('このページからは題名が分かりませんでした');
    setAi({ list: [{ title, poster: d.image, category: /アニメ/.test(d.title + d.desc) ? 'anime' : /ドラマ|シリーズ/.test(d.title + d.desc) ? 'drama' : /映画/.test(d.title + d.desc) || /filmarks|eiga/.test(d.site) ? 'movie' : 'other', region: guessRegion(d.desc), why: d.site }], from: 'リンクの作品' });
  });
  const onText = (t) => { if (/^https:\/\/\S+$/.test(t)) { setQ(''); fromLink(t); } else setQ(t.slice(0, 80)); };

  const add = async (c) => {
    setAdding(c.title); setMsg('');
    try {
      const w = await quickAdd(c, as);
      if (as === 'watched') { onClose(); onSeen(w); } else toast({ text: `「${w.title}」を${as === 'watching' ? '視聴中' : '気になる'}に足しました` });
    } catch (e) { setMsg(e.message); }
    setAdding('');
  };
  const label = { watched: '見た', watching: '視聴中へ', unwatched: '気になる' }[as];
  const cand = (c, i) => {
    const have = byName(c.title);
    if (have) return row(have);
    return html`<div class="work" key=${c.page || c.title + i}>
      <span class="poster" aria-hidden="true">${c.poster || c.thumb ? html`<img src=${c.poster || c.thumb} alt="" loading="lazy" referrerpolicy="no-referrer" />` : c.title.slice(0, 6)}</span>
      <div class="work-main"><span class="grow"><span class="ttl">${c.title}</span><span class="meta">${CATS[c.category] || ''}${c.year ? `・${c.year}` : ''}${c.desc || c.why ? `・${c.desc || c.why}` : ''}</span></span></div>
      <div class="work-side"><button class="seen main" disabled=${!!adding} onClick=${() => add(c)}>${adding === c.title ? '…' : label}</button></div></div>`;
  };
  return html`<${Sheet} title="作品を足す" onClose=${onClose} cls="tall">
    <div class="seg" role="group" aria-label="どこに足すか">${AS.map(([v, l]) => html`<button key=${v} class=${as === v ? 'on' : ''} aria-pressed=${as === v} onClick=${() => setAs(v)}>${l}</button>`)}</div>
    <label class="searchbox"><${Icon} name="search" size=${18} /><input type="search" autoFocus value=${q} onChange=${(e) => { setQ(e.target.value); setAi(null); setMsg(''); }} placeholder="作品名・うろ覚えの内容・リンク" aria-label="足す作品を探す" enterkeyhint="search" />
      ${q && html`<button class="clear" onClick=${(e) => { e.preventDefault(); setQ(''); setAi(null); }} aria-label="入力を消す">✕</button>`}</label>
    <${ImageButtons} busy=${!!busy} toast=${toast} onBlob=${fromImage} onText=${onText} photoLabel="スクショ・写真から" pasteLabel="コピーしたもの" />
    ${busy && html`<p class="empty" role="status">${busy}</p>`}
    ${msg && html`<p class="warn" role="alert">${msg}</p>`}
    ${ai && html`<div class="sugg"><h4>${ai.from}</h4>${ai.list.map(cand)}</div>`}
    ${isUrl && !ai && !busy && html`<button class="btn wide primary" onClick=${() => fromLink(k)}>このリンクの作品を読み取る</button>`}
    ${k && !isUrl && html`<div>
      ${local.length > 0 && html`<div class="sugg"><h4>もうリストにある作品</h4>${local.map((w) => row(w))}</div>`}
      ${k.length >= 2 && (outside.length > 0 || out.busy || out.err) && html`<div class="sugg"><h4>見つかった作品${out.busy ? '(探しています…)' : ''}</h4>${outside.map(cand)}${out.err && html`<p class="empty">${out.err}</p>`}</div>`}
      ${!byName(k) && html`<div class="plain"><b>見つからないとき</b>
        <div class="chips wrap" role="group" aria-label="種類">${Object.entries(CATS).map(([v, l]) => html`<button key=${v} class=${'chip' + (kind === v ? ' on' : '')} aria-pressed=${kind === v} onClick=${() => setKind(v)}>${v === 'other' ? 'その他(舞台・番組・動画)' : l}</button>`)}</div>
        <button class="btn wide" disabled=${!!adding} onClick=${() => add({ title: k, category: kind })}>「${k}」をそのまま足す</button>
        ${k.length >= 4 && !ai && html`<button class="btn wide soft" disabled=${!!busy} onClick=${fromWords}>うろ覚えなので、AIに題名を探してもらう</button>`}</div>`}
    </div>`}
    ${!k && !ai && !busy && html`<ul class="howto"><li>名前の一部を入れると候補が出ます。右のボタンを1回押せば足せます。</li><li>Netflixなどの画面のスクショなら、写っている作品をまとめて読み取ります。</li><li>作品ページのリンクをコピーして「コピーしたもの」を押すと、画像つきで入ります。</li></ul>`}
  <//>`;
}
