// 画像の入れ口: ポスターを変える窓と、思い出の写真(チケット・パンフ・場面のスクショなど)
import React, { useEffect, useRef, useState } from 'react';
import { html, Sheet } from '../core.js';
import { Icon } from '../icons.js';
import { Poster } from './card.js';
import * as store from './store.js';
import * as media from './media.js';

const pasteTo = []; // 窓が重なっているときは、いちばん上の入れ口だけが貼り付けを受け取る
// 「写真から」と「貼り付け」。パソコンは Ctrl+V でもよい
export function ImageButtons({ onBlob, onText, busy, toast, multiple = false, photoLabel = '写真から', pasteLabel = '貼り付け' }) {
  const file = useRef(null);
  const h = useRef(null); h.current = { onBlob, onText };
  useEffect(() => {
    const me = {}; pasteTo.push(me);
    const f = (e) => {
      if (pasteTo.at(-1) !== me) return;
      const it = [...(e.clipboardData?.items || [])].find((x) => x.type.startsWith('image/'));
      if (!it) return; // 文字の貼り付けは入力欄にふつうどおり入れる
      e.preventDefault(); h.current.onBlob([it.getAsFile()]);
    };
    document.addEventListener('paste', f);
    return () => { document.removeEventListener('paste', f); pasteTo.splice(pasteTo.indexOf(me), 1); };
  }, []);
  const paste = async () => {
    try {
      const c = await media.readClipboard();
      if (c.image) onBlob([c.image]);
      else if (onText) onText(c.text);
      else toast({ text: '画像がコピーされていません。画像を「コピー」してから押してください' });
    } catch (e) { toast({ text: e.message }); }
  };
  return html`<div class="imgbtns">
    <button type="button" class="btn" disabled=${busy} onClick=${() => file.current.click()}><${Icon} name="photo" size=${19} />${photoLabel}</button>
    <button type="button" class="btn" disabled=${busy} onClick=${paste}><${Icon} name="copy" size=${18} />${pasteLabel}</button>
    <input ref=${file} type="file" accept="image/*" multiple=${multiple} hidden aria-label="画像を選ぶ" onChange=${(e) => { const l = [...e.target.files]; e.target.value = ''; if (l.length) onBlob(l); }} />
  </div>`;
}

export function PosterSheet({ w, onClose, toast }) {
  const [cands, setCands] = useState(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => {
    let live = true;
    store.posterCandidates(w.title).then((l) => live && setCands(l)).catch(() => live && setCands([]));
    return () => { live = false; };
  }, []);
  const before = w.poster_url || '';
  const put = async (fn, what = '入れています…') => {
    setBusy(what);
    try {
      await fn();
      toast({ text: '画像を変えました', undo: () => store.setPoster(w.id, before).catch((e) => toast({ text: e.message })) });
      onClose();
    } catch (e) { toast({ text: e.message }); setBusy(''); }
  };
  const fromPage = (u) => put(async () => {
    const v = u.trim();
    if (/^https:\/\/\S+\.(jpe?g|png|webp|gif)(\?\S*)?$/i.test(v)) return store.setPoster(w.id, v);
    const d = await media.readLink(v);
    if (!d.image) throw new Error('このページには画像がありませんでした');
    return store.setPoster(w.id, d.image);
  }, 'ページを見ています…');
  return html`<${Sheet} title="画像を変える" onClose=${onClose}>
    <div class="phead"><${Poster} w=${w} cls="big" /><div class="grow"><b>${w.title}</b>
      <${ImageButtons} busy=${!!busy} toast=${toast} onBlob=${(l) => put(async () => media.putPoster(w.id, await media.shrink(l[0], 800)))} onText=${(t) => (/^https:\/\//.test(t) ? fromPage(t) : toast({ text: '画像か、https:// で始まるリンクをコピーしてください' }))} />
      ${busy && html`<p class="fine" role="status">${busy}</p>`}</div></div>
    <h3>見つかった画像</h3>
    ${!cands ? html`<p class="fine">探しています…</p>` : cands.length ? html`<div class="cands">${cands.map((c) => html`<button key=${c} disabled=${!!busy} aria-label="この画像にする" onClick=${() => put(() => store.setPoster(w.id, c))}><${Poster} w=${{ title: '', poster_url: c }} /></button>`)}</div>`
      : html`<p class="fine">見つかりませんでした。上の2つか、下のリンクから入れられます。</p>`}
    <h3>ページのリンクから</h3>
    <form class="inline" onSubmit=${(e) => { e.preventDefault(); if (url.trim()) fromPage(url); }}><input type="url" inputmode="url" value=${url} onChange=${(e) => setUrl(e.target.value)} placeholder="公式サイトやNetflixのURL" aria-label="ページのURL" /><button class="btn primary" disabled=${!!busy || !url.trim()}>入れる</button></form>
    ${before && html`<button class="link" disabled=${!!busy} onClick=${() => put(() => store.setPoster(w.id, ''))}>画像をはずす</button>`}
  <//>`;
}

export function Photos({ w, photos, setPhotos, toast }) {
  const [busy, setBusy] = useState(false);
  const [big, setBig] = useState(null);
  const add = async (blobs) => {
    setBusy(true);
    let n = 0;
    try {
      for (const b of blobs) { const p = await media.addPhoto(w.id, await media.shrink(b, 1200)); setPhotos((l) => [...(l || []), p]); n += 1; }
      toast({ text: `写真を${n}枚入れました` });
    } catch (e) { toast({ text: `${n ? `${n}枚は入りました。` : ''}${e.message}` }); }
    setBusy(false);
  };
  const del = async (p) => {
    try {
      await media.delPhoto(w.id, p.id);
      setPhotos((l) => l.filter((x) => x.id !== p.id)); setBig(null);
      toast({ text: '写真を消しました', undo: () => media.addPhoto(w.id, p.image, p.id).then((q) => setPhotos((l) => [...l, q])).catch((e) => toast({ text: e.message })) });
    } catch (e) { toast({ text: e.message }); }
  };
  return html`<section class="block"><h3>写真<small>チケット・パンフ・好きな場面など</small></h3>
    ${photos?.length > 0 && html`<div class="photos">${photos.map((p) => html`<button key=${p.id} onClick=${() => setBig(p)} aria-label="写真を大きく見る"><img src=${p.image} alt="" /></button>`)}</div>`}
    ${photos && html`<${ImageButtons} multiple=${true} busy=${busy} toast=${toast} onBlob=${add} photoLabel=${busy ? '入れています…' : '写真を足す'} />`}
    ${big && html`<div class="viewer" role="dialog" aria-label="写真" onClick=${() => setBig(null)}><img src=${big.image} alt="" /><div class="btnrow" onClick=${(e) => e.stopPropagation()}><button class="btn" onClick=${() => del(big)}>この写真を消す</button><button class="btn primary" onClick=${() => setBig(null)}>閉じる</button></div></div>`}
  </section>`;
}
