// ふたじまくの下のタブと、映画・ドラマ・アニメのリストの画面。もとは別のアプリ「みるもの」(2026-12-25 に移した)。
// ホーム(src/home/home.js)の画面の中に、shadow root で差し込む(見た目の指定が混ざらないように)
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { html, getKey } from './core.js';
import { Icon } from './icons.js';
import { EntameTab, entameExport } from './entame/index.js';
import * as store from './entame/store.js';

// 左から 見る・探す・追加(まんなか)・気になる・見た
const TABS = [
  { id: 'watching', label: '見る', icon: 'play' },
  { id: 'works', label: '探す', icon: 'search' },
  { id: 'add', label: '追加', icon: 'plus' },
  { id: 'want', label: '気になる', icon: 'heart' },
  { id: 'watched', label: '見た', icon: 'done' },
];

// #/watching などは下のタブの画面。#/month と #/cal は「探す」の下の画面
const parse = () => {
  const [, a] = location.hash.split('/');
  if (a === 'settings') return { view: 'settings' };
  if (a === 'month' || a === 'cal') return { view: 'works', page: a };
  return { view: a !== 'add' && TABS.some((x) => x.id === a) ? a : 'watching' };
};

function Settings() {
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(entameExport(), null, 1)], { type: 'application/json' }));
    a.download = `mirumono-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  return html`<div class="page">
    <header class="top"><a class="back" href="#/works">‹ 戻る</a><h1>リストの控え</h1></header>
    <section class="card"><h3><span class="dot"></span>データの書き出し</h3><p class="muted">この端末にある控えをファイルにします。</p><button class="btn" onClick=${download}>JSONで書き出す</button></section>
    <section class="card"><h3><span class="dot"></span>通知</h3><p class="muted">配信終了が近い作品の朝の通知は進捗管理から届きます。</p></section>
  </div>`;
}

function App() {
  const [route, setRoute] = useState(parse);
  const [hasKey, setHasKey] = useState(!!getKey());
  const [adding, setAdding] = useState(null); // null=閉じている / 最初に選んでおく状態
  const [, redraw] = useState(0); // サービスの絵が変わったら描き直す
  useEffect(() => {
    const f = () => { setAdding(null); setRoute(parse()); window.scrollTo(0, 0); };
    const k = () => setHasKey(!!getKey());
    const i = () => redraw((n) => n + 1);
    window.addEventListener('hashchange', f);
    window.addEventListener('aikotoba', k);
    window.addEventListener('futaicons', i);
    return () => { window.removeEventListener('hashchange', f); window.removeEventListener('aikotoba', k); window.removeEventListener('futaicons', i); };
  }, []);
  useEffect(() => { window.futaTab?.(route.view === 'settings' ? 'works' : route.view); }, [route.view]);
  useEffect(() => { if (hasKey) store.load(); }, [hasKey]);
  return html`<div class="shell">
    <main class="main">
      ${!hasKey ? (route.view !== 'watching' && html`<div class="card gate"><p class="muted">合言葉を入れると、ここにリストが出ます。合言葉は、右上の歯車から入れられます。</p></div>`)
        : route.view === 'settings' ? html`<${Settings} />`
        : html`<${EntameTab} view=${route.view} page=${route.page || ''} adding=${adding} onAdd=${setAdding} />`}
    </main>
    <nav class="tabbar">${TABS.map((x) => (x.id === 'add'
      ? html`<button key="add" class="addtab" disabled=${!hasKey || route.view === 'settings'} onClick=${() => setAdding({ watched: 'watched', want: 'unwatched', watching: 'watching' }[route.view] || '')} aria-label="作品を足す"><span class="pill"><${Icon} name="plus" size=${24} /></span>${x.label}</button>`
      : html`<a key=${x.id} href=${'#/' + x.id} class=${route.view === x.id ? 'on' : ''} style=${{ '--tabc': 'var(--accent)' }} aria-current=${route.view === x.id ? 'page' : null}><span class="pill"><${Icon} name=${x.icon} /></span>${x.label}</a>`))}</nav>
  </div>`;
}

const host = document.getElementById('listHost');
const shadow = host.attachShadow({ mode: 'open' });
const css = document.createElement('link');
css.rel = 'stylesheet';
css.href = new URL('styles.css', import.meta.url).href;
const box = document.createElement('div');
shadow.append(css, box);
const start = () => { css.onload = css.onerror = null; createRoot(box).render(html`<${App} />`); };
css.onload = css.onerror = start;
