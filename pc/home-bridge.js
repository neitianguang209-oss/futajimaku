// ホームのページの頼みごとを、裏の台本へ届ける(受け口は home-page.js、裏とのやりとりは bridge.js)
document.addEventListener('futa:home', (e) => {
  const { id, m } = JSON.parse(e.detail);
  const say = (o) => document.dispatchEvent(new CustomEvent('futa:home-re', { detail: JSON.stringify({ id, ...o }) }));
  FUTA_NATIVE.postMessage(m).then((v) => say({ v }), (x) => say({ err: x.message }));
});
chrome.runtime.onMessage.addListener((m) => void (m.name === 'shown' && document.dispatchEvent(new CustomEvent('futa:home-shown'))));
