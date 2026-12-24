"""指の動きの試験。見本のページ(test/demo.html)を、いろいろな画面の大きさで開き、本物の指の知らせを送って確かめる。
  python -I test/touch.py    … 確認用のサーバー(5519)が動いていること
"""
import io, os, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'test'))
from edge import Browser  # noqa: E402

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', line_buffering=True)
BASE = os.environ.get('FUTA_BASE', 'http://localhost:5519/')


def main():
    b = Browser('--disable-gpu')  # 画面部品(GPU)が混んでいると、指の知らせが 0.3 秒ほど遅れて届く
    bad = 0
    try:
        t = b.tab()

        def push(x, y, n=1, gap=0.05):
            for i in range(n):
                t.call('Input.dispatchTouchEvent', type='touchStart', touchPoints=[{'x': x, 'y': y}])
                t.call('Input.dispatchTouchEvent', type='touchEnd', touchPoints=[])
                if i < n - 1:
                    time.sleep(gap)

        def open_(play=1):
            t.go(BASE + f'test/demo.html?t=6.5&play={play}&do=hide')
            time.sleep(0.2)
            t.until('window.ui && ui.on ? 1 : 0')
            time.sleep(0.5)
            t.js("__log.length = 0; window.__ends = []; for (const n of ['touchstart', 'touchend']) addEventListener(n, () => __ends.push(performance.now()), true)")

        # 2回押し。遅れて届いた回は「2回押し」になっていないので、数えずに押し直す
        def twice(x, y, gap=0.05):
            for _ in range(12):
                open_()
                push(x, y() if callable(y) else y, 2, gap)
                if (t.js('__ends[3] - __ends[1]') or 999) < 200:
                    return
            raise RuntimeError('2回押しが届かない ' + str(t.js('__ends.map(Math.round).join()')))

        bars = lambda: t.js("ui.host.shadowRoot.querySelector('.wrap').classList.contains('bars')")
        for w, h in ((874, 402), (402, 874), (820, 1180), (1180, 820)):
            t.size(w, h, 62 if max(w, h) < 900 else 0)
            ng = []

            def check(name, v, more=''):
                if not v:
                    ng.append(f'{name} … {more}')

            open_()
            push(w * 0.5, h * 0.2)
            time.sleep(0.45)
            check('空いた所を1回押すと、帯が出る', bars() and t.js('__log.join()') == '', t.js('__log.join()'))
            twice(w * 0.85, h * 0.3)
            time.sleep(0.45)
            check('右を2回押すと、10秒進む', 15.5 < float((t.js('__log.join()').split('seek ') + ['0'])[1]) < 20 and not bars(), t.js('__log.join()'))
            twice(w * 0.1, h * 0.3)
            time.sleep(0.45)
            check('左を2回押すと、10秒戻る(はじめより前には行かない)', t.js('__log.join()').startswith('seek 0') and not bars(), t.js('__log.join()'))
            # 帯が出ると、押した所のすぐ下に大きな再生ボタンが来る。それが勝手に押されないこと
            for gap in (0.03, 0.12):
                y = lambda: t.js("(() => { const r = ui.host.shadowRoot.querySelector('.mid .big').getBoundingClientRect(); return r.top + r.height / 2; })()")
                twice(w * 0.5, y, gap)
                time.sleep(0.8)
                check('まん中を2回押すと、止まったまま帯が出る', t.js('__log.join()') == 'pause' and bars(), t.js('__log.join()'))
            push(w * 0.5, y())
            time.sleep(0.4)
            check('出てきた再生ボタンは、ふつうに押せる', t.js('__log.join()') == 'pause,play', t.js('__log.join()'))
            # ボタンは、1回押すと1回だけ動く(指を離した知らせと click の、二重にならない)
            spot = lambda q: t.js("(() => { const e = [...ui.host.shadowRoot.querySelectorAll('" + q + "')].find((x) => x.getBoundingClientRect().width); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()")
            hits = lambda: t.js("window.__hits || 0")
            open_(0)
            t.js("window.__hits = 0; for (const n of ['.round.again', '.mid button', '.w']) for (const e of ui.host.shadowRoot.querySelectorAll(n)) e.addEventListener('click', () => __hits++, true)")
            push(*spot('.round.again'))
            time.sleep(0.4)
            check('もう一度は、1回押すと1回だけ', t.js("__log.filter((x) => /^seek/.test(x)).length") == 1 and hits() == 0, t.js('__log.join()') + f' click {hits()}')
            open_(1)
            push(*spot('.w'))
            time.sleep(0.4)
            card = lambda: t.js("ui.host.shadowRoot.querySelector('.card').classList.contains('on') ? 1 : 0")
            check('単語を押すと、カードが出たまま', card() == 1 and t.js("__log.filter((x) => x === 'pause').length") == 1, t.js('__log.join()'))
            push(*spot('.card .ib[aria-label=閉じる]'))
            time.sleep(0.4)
            check('カードの×を押すと、閉じて続きが流れる', card() == 0 and t.js("__log.filter((x) => x === 'play').length") == 1, t.js('__log.join()'))
            # 指を置いてから大きくずらしたら、押したことにしない
            open_(1)
            x, y1 = spot('.w')
            t.call('Input.dispatchTouchEvent', type='touchStart', touchPoints=[{'x': x, 'y': y1}])
            t.call('Input.dispatchTouchEvent', type='touchMove', touchPoints=[{'x': x, 'y': y1 - 60}])
            t.call('Input.dispatchTouchEvent', type='touchEnd', touchPoints=[])
            time.sleep(0.4)
            check('ずらして離したら、押したことにしない', card() == 0, t.js('__log.join()'))
            # 設定の中: 送っただけでは、置いた所の選択肢が選ばれない
            t.js("[...ui.host.shadowRoot.querySelectorAll('.ib')].find((b) => b.getAttribute('aria-label') === '設定').click()")
            time.sleep(0.5)
            now = lambda: t.js("[...ui.host.shadowRoot.querySelectorAll('.opts .on')].map((x) => x.textContent).join()")
            was = now()
            x, y1 = spot('.panel .opts button:not(.on)')
            t.call('Input.dispatchTouchEvent', type='touchStart', touchPoints=[{'x': x, 'y': y1}])
            for k in range(8):
                t.call('Input.dispatchTouchEvent', type='touchMove', touchPoints=[{'x': x, 'y': y1 - 8 * (k + 1)}])
            t.call('Input.dispatchTouchEvent', type='touchEnd', touchPoints=[])
            time.sleep(0.6)
            check('設定を送っただけでは、選ばれない', now() == was, now() + ' / ' + was)
            # 送ったあとは見出しの下に隠れている物もあるので、まん中に見えている物を押す(「0.5秒 早く」のような、選ぶのではない物は除く)
            x, y1, label = t.js("(() => { const h = innerHeight; const [e, r] = [...ui.host.shadowRoot.querySelectorAll('.panel .opts button.on')].flatMap((x) => [...x.parentElement.children]).filter((x) => !x.classList.contains('on')).map((x) => [x, x.getBoundingClientRect()]).filter(([x, r]) => r.width && ui.host.shadowRoot.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === x).sort((a, b) => Math.abs(a[1].top - h * .55) - Math.abs(b[1].top - h * .55))[0]; return [r.left + r.width / 2, r.top + r.height / 2, e.textContent]; })()")
            push(x, y1)
            time.sleep(0.4)
            check('設定の選択肢は、押すと選ばれる', now() != was and label in now(), f'{label}({x:.0f},{y1:.0f}) を押した / ' + now())
            bad += bool(ng)
            print('×' if ng else '○', w, h)
            for x in ng:
                print('  -', x)
        for x in t.logs[:6]:
            print('   ', x[:300])
    finally:
        b.close()
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
