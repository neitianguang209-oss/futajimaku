// 感想の入力欄: よく使う一言は押すだけ。書いている途中でも自動で保存する(アプリを切りかえても消えない)
import React, { useEffect, useRef, useState } from 'react';
import { html } from '../core.js';
import * as store from './store.js';

const WORDS = ['泣いた', '笑った', '考えさせられた', '映像がきれい', '音楽がいい', '役者がいい', 'ラストがいい', 'もう一回見たい', '途中だれた', '期待とちがった'];

// 返り値の flush は閉じる前に呼ぶ(まだ送っていない分を保存する。失敗したら例外)
export function useComment(w) {
  const [c, setC] = useState(w.comment || '');
  const [state, setState] = useState('');
  const ref = useRef({}); ref.current = { ...ref.current, c, w };
  const flush = async () => {
    const { c: text, w: now } = ref.current;
    if (text.trim() === (ref.current.sent ?? (now.comment || ''))) return;
    ref.current.sent = text.trim();
    try { setState('保存しています…'); await store.rate(now.id, now.rating, text); setState('保存しました'); } catch (e) { ref.current.sent = undefined; setState(`まだ保存できていません(${e.message})`); throw e; }
  };
  const f = useRef(flush); f.current = flush;
  useEffect(() => {
    if (c.trim() === (w.comment || '')) return undefined;
    const id = setTimeout(() => f.current().catch(() => {}), 1200);
    return () => clearTimeout(id);
  }, [c]);
  useEffect(() => {
    const h = () => { if (document.visibilityState === 'hidden') f.current().catch(() => {}); };
    document.addEventListener('visibilitychange', h);
    return () => document.removeEventListener('visibilitychange', h);
  }, []);
  return { c, setC, state, flush };
}

export function CommentBox({ cm, rows = 5 }) {
  const { c, setC, state } = cm;
  const toggle = (x) => {
    if (c.includes(x + '。')) setC(c.replace(x + '。', '').trim());
    else setC((c.trim() ? c.trimEnd() + (/[。!?！？\n]$/.test(c.trimEnd()) ? '' : '。') : '') + x + '。');
  };
  return html`<div class="cbox">
    <div class="chips wrap" role="group" aria-label="よく使う一言">${WORDS.map((x) => { const on = c.includes(x + '。'); return html`<button type="button" key=${x} class=${'chip' + (on ? ' on' : '')} aria-pressed=${on} onClick=${() => toggle(x)}>${x}</button>`; })}</div>
    <textarea rows=${rows} value=${c} onChange=${(e) => setC(e.target.value)} placeholder="好きだった場面、引っかかったところ、だれと見たか。短くても長くても" maxlength="4000" aria-label="感想"></textarea>
    <p class="fine" role="status">${state || '書くと自動で保存されます'}</p>
  </div>`;
}
