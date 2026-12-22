"""本物の YouTube(ログインなし)で、ふだんの使い方の流れを通す。  python -I test/yt_flow.py [iphone|android]"""
import io, json, os, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'test'))
from edge import Browser  # noqa: E402
from yt import UA, caption, read  # noqa: E402

STATE = '''(() => { const V = FutaView, c = V.cur, v = V.site.video(), chip = document.querySelector('futa-chip'); return JSON.stringify({ path: location.pathname, id: V.site.id(), ui: !!(c && c.ui), a: c && c.a && c.a.label, b: c && c.b && c.b.label, chip: !!chip && chip.style.display !== 'none', t: v && +v.currentTime.toFixed(1), p: v && v.paused, full: document.documentElement.className, ad: V.site.ad(), why: V.link.why }); })()'''


def main():
    kind = sys.argv[1] if len(sys.argv) > 1 else 'android'
    b = Browser()
    ok = True

    def check(name, v, more=''):
        nonlocal ok
        ok = ok and bool(v)
        print('○' if v else '×', name, more)

    try:
        t = b.tab()
        t.size(402, 874)
        t.ua(UA[kind], 'iPhone' if kind == 'iphone' else 'Linux armv81')
        t.serve([(r'/api/timedtext\?', caption)], ['*://*/api/timedtext*'])
        t.inject(read('app/hook.js'))
        t.inject(read('test/native.js') + '\n' + read('app/view.js'), 'futa')
        st = lambda: json.loads(t.js(STATE, 'futa'))
        t.go('https://m.youtube.com/results?search_query=TED+talk+bill+gates+next+outbreak')
        n = t.until("document.querySelectorAll('a[href^=\"/watch\"]').length", 20)
        check('検索の一覧が出る', n, n)
        s = st()
        check('一覧では何も出さない', not s['ui'] and not s['chip'], s)
        t.shot(os.path.join(ROOT, '.devdata', 'f1.png'))
        t.js("document.querySelector('a[href^=\"/watch\"]').click()")
        r = t.until("FutaView.cur && FutaView.cur.ui && FutaView.cur.a && FutaView.cur.b ? 1 : 0", 100, 'futa')  # 広告が先に流れることがある
        s = st()
        check('動画を押すと、自動で開いて字幕が2つ出る', r, s)
        time.sleep(1)
        t.shot(os.path.join(ROOT, '.devdata', 'f2.png'))
        t.size(874, 402)
        time.sleep(1)
        t.shot(os.path.join(ROOT, '.devdata', 'f3.png'))
        t.js('FutaView.leave()', 'futa')
        time.sleep(0.6)
        t.size(402, 874)
        time.sleep(1.2)
        s = st()
        check('戻ると、ページが見えて浮いたボタンが出る', not s['ui'] and s['chip'] and 'futa-' not in s['full'], s)
        t.shot(os.path.join(ROOT, '.devdata', 'f4.png'))
        t.js("document.querySelector('futa-chip').shadowRoot.querySelector('button').click()", 'futa')
        time.sleep(1)
        s = st()
        check('浮いたボタンで、また開く(字幕は取り直さない)', s['ui'] and s['a'] and s['b'], s)
        t.js('FutaView.leave()', 'futa')
        time.sleep(0.5)
        first = s['id']
        # 関連動画へ
        t.js("(() => { const a = [...document.querySelectorAll('a[href^=\"/watch\"]')].find((x) => !x.href.includes('%s') && x.offsetHeight > 20); a.click(); return a.href; })()" % first)
        r = t.until("FutaView.site.id() !== '%s' && FutaView.cur && FutaView.cur.id !== '%s' && (FutaView.cur.ui || FutaView.cur.off) ? 1 : 0" % (first, first), 100, 'futa')
        time.sleep(2)
        s = st()
        check('次の動画に移ると、その動画として始まる', r and s['id'] != first, s)
        # 日本語の動画
        t.go('https://m.youtube.com/results?search_query=%E6%97%A5%E6%9C%AC%E3%81%AE%E6%AD%B4%E5%8F%B2+%E8%A7%A3%E8%AA%AC')
        t.until("document.querySelectorAll('a[href^=\"/watch\"]').length", 20)
        t.js("document.querySelector('a[href^=\"/watch\"]').click()")
        t.until('FutaView.cur && (FutaView.cur.ui || FutaView.cur.off) ? 1 : 0', 100, 'futa')
        time.sleep(1)
        s = st()
        print('   日本語の動画:', s, t.js("JSON.stringify([FutaView.site.orig(), (FutaView.site.tracks() || []).length, FutaView.site.title()])", 'futa'))
        check('日本語の動画では、自動では開かない', not s['ui'], s)
        t.shot(os.path.join(ROOT, '.devdata', 'f5.png'))
        for x in t.logs[:12]:
            print('  ', x[:300])
    finally:
        b.close()
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
