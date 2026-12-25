// ふたじまく(ブラウザで開いたとき用)。ページは毎回新しい物を取り、圏外のときだけ控えを出す。
// 絵を差し替えたら、CACHE_NAME と ?v= を上げる
const CACHE_NAME = 'futajimaku-v2';
const KEEP = ['./', './manifest.json', './icons/icon-192.png?v=1', './icons/icon-180.png?v=1'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(KEEP.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('futajimaku-') && k !== CACHE_NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request, { cache: 'no-cache' })
        .then((r) => {
          if (r.ok) {
            const copy = r.clone();
            caches.open(CACHE_NAME).then((c) => c.put('./', copy));
          }
          return r;
        })
        .catch(() => caches.match('./')),
    );
    return;
  }
  // リストの画面の部品は、毎回新しい物を取る(圏外のときだけ控え)
  if (u.pathname.includes('/list/')) {
    e.respondWith(
      fetch(e.request, { cache: 'no-cache' })
        .then((r) => {
          if (r.ok) {
            const copy = r.clone();
            caches.open(CACHE_NAME).then((c) => c.put(e.request, copy));
          }
          return r;
        })
        .catch(() => caches.match(e.request)),
    );
    return;
  }
  e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request)));
});
