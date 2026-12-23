"""指の動きの試験。見本のページ(test/demo.html)を、いろいろな画面の大きさで開き、本物の指の知らせを送って確かめる。
  python -I test/touch.py    … 確認用のサーバー(5519)が動いていること
"""
import io, os, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'test'))
from edge import Browser  # noqa: E402

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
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
            check('右を2回押すと、次の文へ', t.js('__log.join()').startswith('seek') and not bars(), t.js('__log.join()'))
            twice(w * 0.1, h * 0.3)
            time.sleep(0.45)
            check('左を2回押すと、1つ前の文へ', t.js('__log.join()').startswith('seek') and not bars(), t.js('__log.join()'))
            # 帯が出ると、押した所のすぐ下に大きな再生ボタンが来る。それが勝手に押されないこと
            for gap in (0.03, 0.12):
                y = lambda: t.js("(() => { const r = ui.host.shadowRoot.querySelector('.mid .big').getBoundingClientRect(); return r.top + r.height / 2; })()")
                twice(w * 0.5, y, gap)
                time.sleep(0.8)
                check('まん中を2回押すと、止まったまま帯が出る', t.js('__log.join()') == 'pause' and bars(), t.js('__log.join()'))
            push(w * 0.5, y())
            time.sleep(0.4)
            check('出てきた再生ボタンは、ふつうに押せる', t.js('__log.join()') == 'pause,play', t.js('__log.join()'))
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
