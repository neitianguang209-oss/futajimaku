// 星(0.5刻み)。星の左半分を押すと「.5」、右半分で「.0」。指でなぞっても付けられる
import React, { useRef, useState } from 'react';
import { html } from '../core.js';

export const fmtStar = (n) => (n ? Number(n).toFixed(1) : '');
const WORD = [[5, '最高'], [4.5, 'すごくよかった'], [4, 'とてもよかった'], [3.5, 'よかった'], [3, 'ふつうに楽しめた'], [2, 'いまいち'], [0.5, '合わなかった']];
export const starWord = (n) => (n ? (WORD.find(([v]) => n >= v) || [0, ''])[1] : '');

const Star = ({ fill }) => html`<span class="st" aria-hidden="true"><i style=${{ width: fill * 100 + '%' }}>★</i>★</span>`;
const fills = (v) => [0, 1, 2, 3, 4].map((i) => Math.max(0, Math.min(1, v - i)));

// 表示だけ(一覧用)。num を付けると数字も出す
export const StarsView = ({ n, num = true, small = true }) => (n ? html`<span class=${'stars5' + (small ? ' s' : '')} aria-label=${`★${fmtStar(n)}`}>
  ${fills(Number(n)).map((f, i) => html`<${Star} key=${i} fill=${f} />`)}${num && html`<b class="num">${fmtStar(n)}</b>`}</span>` : null);

// 押して付ける。onChange は指を離したときに1回だけ呼ぶ
export function StarPicker({ value, onChange, onClear }) {
  const box = useRef(null);
  const [drag, setDrag] = useState(null);
  const v = drag ?? Number(value || 0);
  const at = (e) => {
    const r = box.current.getBoundingClientRect();
    const x = Math.min(Math.max(e.clientX - r.left, 0), r.width - 1);
    return Math.max(0.5, Math.ceil((x / r.width) * 10) / 2);
  };
  const key = (e) => {
    const d = { ArrowRight: 0.5, ArrowUp: 0.5, ArrowLeft: -0.5, ArrowDown: -0.5 }[e.key];
    if (!d) return;
    e.preventDefault();
    onChange(Math.max(0.5, Math.min(5, (Number(value) || 0) + d)));
  };
  return html`<div class="starpick">
    <div class="stars5 big" ref=${box} role="slider" tabindex="0" aria-label="評価(0.5刻み)" aria-valuemin="0.5" aria-valuemax="5" aria-valuenow=${v || 0}
      aria-valuetext=${v ? `★${fmtStar(v)}` : 'まだ'} onKeyDown=${key}
      onPointerDown=${(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); setDrag(at(e)); }}
      onPointerMove=${(e) => { if (drag != null) setDrag(at(e)); }}
      onPointerUp=${(e) => { if (drag == null) return; const nv = at(e); setDrag(null); if (nv !== Number(value)) onChange(nv); }}
      onPointerCancel=${() => setDrag(null)}>
      ${fills(v).map((f, i) => html`<${Star} key=${i} fill=${f} />`)}
    </div>
    <div class="starnum"><b class="num">${v ? fmtStar(v) : '−'}</b><span class="fine">${v ? starWord(v) : '星の左半分で .5'}</span>
      ${value && onClear && drag == null && html`<button class="link" onClick=${onClear}>消す</button>`}</div>
  </div>`;
}
