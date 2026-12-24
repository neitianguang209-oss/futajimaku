// 長い返事を待つ係(画面には出ない1枚)。AI の答えは1分以上かかることがある。
// 裏の台本(back.js)は、30秒答えの来ない通信や、30秒何も起きないことで止められるので、通信はここで行い、待つあいだ20秒おきに裏へ声をかける
let busy = 0;
let idle = 0;
setInterval(() => busy && chrome.runtime.sendMessage({ to: 'back' }).catch(() => {}), 20000);
chrome.runtime.onMessage.addListener((m, who, done) => {
  if (m.to !== 'wait' || who.tab) return; // 頼めるのは裏の台本だけ
  busy++;
  clearTimeout(idle);
  take(m)
    .then(done, () => done({ status: 0, text: '' }))
    .finally(() => {
      if (!--busy) idle = setTimeout(() => chrome.runtime.sendMessage({ to: 'back', idle: true }).catch(() => {}), 120000);
    });
  return true;
});
