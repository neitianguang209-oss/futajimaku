// 通信1回分。sec 秒で切り上げる(back.js と wait.js の両方が使う)
async function take({ url, opt, sec }) {
  const r = await fetch(url, { credentials: 'omit', cache: 'no-store', ...opt, signal: AbortSignal.timeout(sec * 1000) });
  return { status: r.status, text: await r.text() };
}
