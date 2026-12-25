// 画像(ポスター・思い出の写真)と、みんなの評判・AIでの作品さがしの通信。画像と評判は端末に控えない(開いたときに読む)
import { rpc, SB_URL, SB_KEY, getKey, ApiError, uuid } from '../core.js';
import * as store from './store.js';

const FN = `${SB_URL}/functions/v1/mirumono`;
async function edge(action, args) {
  let r;
  try {
    r = await fetch(FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SB_KEY, 'x-app-key': getKey() }, body: JSON.stringify({ action, ...args }),
      signal: AbortSignal.timeout ? AbortSignal.timeout(100000) : undefined });
  } catch { throw new ApiError(navigator.onLine === false ? 'オフラインです' : 'つながりませんでした。もう一度押してください', 0); }
  const d = await r.json().catch(() => ({}));
  if (d.error) throw new ApiError(d.error === 'bad key' ? '合言葉がちがいます' : d.error, r.status);
  if (!r.ok) throw new ApiError(`エラー ${r.status}`, r.status);
  return d;
}
export const identify = (args) => edge('identify', args).then((d) => d.items || []);
export const readLink = (url) => edge('link', { url });
export const askReview = (workId) => edge('review', { work_id: workId }).then((d) => d.review);

const media = (action, workId, args = {}) => rpc('entame_media', action, { work_id: workId, ...args });
export const getMedia = (workId) => media('get', workId);
export async function addPhoto(workId, image, id = uuid()) {
  await media('add', workId, { kind: 'photo', image, id });
  return { id, image };
}
export const delPhoto = (workId, id) => media('del', workId, { id });
export async function putPoster(workId, image) {
  const id = uuid();
  await media('add', workId, { kind: 'poster', image, id });
  return store.setPoster(workId, `${FN}?img=${id}`);
}

// 縮めた JPEG の文字列にする(通信と控えを軽くするため)
export async function shrink(blob, max = 900) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('この画像は読めませんでした。スクショか JPEG の写真で試してください')); i.src = url; });
    for (let size = max, q = 0.82; ; size *= 0.8, q = 0.75) {
      const k = Math.min(1, size / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      const out = c.toDataURL('image/jpeg', q);
      if (out.length < 850000 || size < 300) return out;
    }
  } finally { URL.revokeObjectURL(url); }
}
// コピーしてあるもの(画像か文字)を読む
export async function readClipboard() {
  if (!navigator.clipboard?.read) throw new Error('この端末では貼り付けられません。「写真から」を使ってください');
  let items;
  try { items = await navigator.clipboard.read(); } catch { throw new Error('貼り付けられませんでした。もう一度押して「ペースト」を選んでください'); }
  for (const it of items) { const t = it.types.find((x) => x.startsWith('image/')); if (t) return { image: await it.getType(t) }; }
  for (const it of items) if (it.types.includes('text/plain')) { const text = (await (await it.getType('text/plain')).text()).trim(); if (text) return { text }; }
  throw new Error('コピーされているものがありません。画像やリンクをコピーしてから押してください');
}
