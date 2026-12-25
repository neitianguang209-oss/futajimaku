"""ホームのページの試験と写真。先に serve.ps1(ポート 5519)を動かしておく。  python -I test/home.py [写真を置くフォルダ]
本物の保存先には触れない(supabase への通信は、作りものの返事に差し替える)。
"""
import base64, io, json, os, sys, time
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'test'))
from edge import Browser  # noqa: E402

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', line_buffering=True)
BASE = os.environ.get('FUTA_BASE', 'http://localhost:5519/')
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, '.devdata')

# アプリのかわり。呼ばれたことは __calls に残る。sessionStorage.look があれば、明るさを受け取って覚える新しいアプリ、無ければ古いアプリ
APP = '''
window.__calls = [];
window.__info = { app: '1.0 (1)', level: 1, ver: '202612230338', phone: true, key: '%KEY%', primeOther: false, clip: true, last: 'netflix',
  logs: [{ at: 1766400000, kind: 'しらべる', service: 'youtube' }],
  watch: [
    { service: 'netflix', video: '81000001', title: 'ストレンジャーな夜', part: 'シーズン1 第3話 消えた手紙', url: 'https://www.netflix.com/watch/81000001', t: 1520, dur: 2980, at: Date.now() / 1000 - 600 },
    { service: 'youtube', video: 'abc12345678', title: 'The next outbreak? We are not ready | Bill Gates | TED', part: 'TED', url: 'https://m.youtube.com/watch?v=abc12345678', t: 210, dur: 516, at: Date.now() / 1000 - 90000 },
    { service: 'prime', video: 'B0AAAA1111', title: 'とても長い題名の映画がここに入ったときに二行までで切れるかどうかを見るための題名(字幕版)その二', part: '', url: 'https://www.amazon.co.jp/gp/video/detail/B0AAAA1111/', t: 5600, dur: 5700, at: Date.now() / 1000 - 5000 },
  ] };
if (sessionStorage.look) __info.look = sessionStorage.look;
if (sessionStorage.prefs) __info.prefs = JSON.parse(sessionStorage.prefs);
window.webkit = { messageHandlers: { futaHome: { async postMessage(m) {
  __calls.push(m);
  if (m.name === 'hello') return JSON.parse(JSON.stringify(__info));
  if (m.name === 'update') return { ver: '202612230338', changed: false };
  if (m.name === 'clip') return false;
  if (m.name === 'look') __info.look = sessionStorage.look = m.body.style;
  if (m.name === 'prefs') sessionStorage.prefs = JSON.stringify((__info.prefs = m.body.value));
  return true;
} } } };
'''

WORDS = [
    {'id': 'w1', 'service': 'netflix', 'video': '81000001', 'title': 'ストレンジャーな夜', 'part': 'シーズン1 第3話', 'url': 'https://www.netflix.com/watch/81000001', 't': 812.4, 'word': 'gave up', 'base': 'give up', 'lang': 'en', 'line': 'We gave up on the old idea a long time ago.', 'ja': '私たちは、ずっと前に古い考えをあきらめた', 'mean': 'あきらめる', 'here': '(古い考えを)あきらめた', 'note': 'give up on ... で「…に見切りをつける」', 'known': False, 'created_at': '2026-12-22T12:00:00Z'},
    {'id': 'w2', 'service': 'youtube', 'video': 'abc12345678', 'title': 'The next outbreak?', 'part': 'TED', 'url': 'https://m.youtube.com/watch?v=abc12345678', 't': 65.0, 'word': '', 'base': '', 'lang': 'en', 'line': 'If anything kills over ten million people, it is likely to be a virus rather than a war.', 'ja': '1000万人以上の命を奪うものがあるとすれば、戦争ではなくウイルスでしょう', 'mean': '', 'here': '', 'note': 'もとのセリフ: If anything kills over 10 million people in the next few decades', 'known': False, 'created_at': '2026-12-21T12:00:00Z'},
    {'id': 'w3', 'service': 'prime', 'video': 'B0AAAA1111', 'title': '韓国の映画', 'part': '', 'url': 'https://www.amazon.co.jp/gp/video/detail/B0AAAA1111/', 't': 3725.0, 'word': '괜찮아', 'base': '괜찮다', 'lang': 'ko', 'line': '괜찮아, 걱정하지 마.', 'ja': '大丈夫、心配しないで', 'mean': '大丈夫だ', 'here': '大丈夫', 'note': '', 'known': True, 'created_at': '2026-12-20T12:00:00Z'},
]
CLOUD = [
    {'service': 'youtube', 'video': 'abc12345678', 'title': 'The next outbreak? We are not ready | Bill Gates | TED', 'part': 'TED', 'url': 'https://m.youtube.com/watch?v=abc12345678', 't': 300, 'dur': 516, 'updated_at': '2099-01-01T00:00:00Z'},
]
# その中に見えている字の [読みにくい字, 調べた数, 地の明るさ(0〜1)]。地の色との差が 4.5倍に届かない字を、読みにくいとする(大きい太字は 3倍まで)
READ = r'''((root) => {
  const css = getComputedStyle;
  const rgb = (e, k) => css(e)[k].match(/[\d.]+/g).map((x, i) => (css(e)[k].startsWith('color(') && i < 3 ? x * 255 : +x));
  const lum = (c) => c.slice(0, 3).map((x) => ((x /= 255) > 0.03928 ? ((x + 0.055) / 1.055) ** 2.4 : x / 12.92)).reduce((a, x, i) => a + x * [0.2126, 0.7152, 0.0722][i], 0);
  const ground = (e) => (rgb(e, 'backgroundColor')[3] === 0 ? ground(e.parentElement) : rgb(e, 'backgroundColor'));
  const says = (e) => e.offsetHeight && (e.matches('input:not([type=checkbox])') || [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()));
  const es = [...document.querySelectorAll(root)].flatMap((x) => [...x.querySelectorAll('*')]).filter(says);
  const bad = es.flatMap((e) => {
    const [a, b] = [lum(rgb(e, 'color')) + 0.05, lum(ground(e)) + 0.05];
    const x = Math.max(a, b) / Math.min(a, b);
    return x < (parseFloat(css(e).fontSize) > 18.6 && css(e).fontWeight >= 700 ? 3 : 4.5) ? [e.textContent.slice(0, 12) + ' ' + x.toFixed(2)] : [];
  });
  return [bad, es.length, lum(ground(document.querySelector(root)))];
})'''
sent = []
slow = {'load': 0, 'send': 0, 'bad': False}  # 読み込みを待たせる秒数・送る分を待たせる秒数・送る分だけ失敗させる
gone = set()  # 裏側で消えた物(1つでも消したら、一覧から外して返す)


def rpc(u, req):
    head = {'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'}
    if req['method'] == 'OPTIONS':
        return 200, head, ''
    b = json.loads(req.get('postData') or '{}')
    sent.append((u.rsplit('/', 1)[-1], b))
    if b.get('p_key') != 'test-key':
        return 400, head, json.dumps({'message': 'bad key'})
    if b.get('p_action') == 'load':
        r = json.dumps({'words': [w for w in WORDS if w['id'] not in gone], 'watch': CLOUD, 'shows': [{'title': '作品A', 'category': 'drama', 'status': 'watching', 'note': 'シーズン1 第2話', 'netflix': True, 'prime': False}] + [{'title': '気になる' + str(i), 'category': 'movie', 'status': 'unwatched', 'note': None, 'netflix': False, 'prime': i == 3} for i in range(9)], 'now': '2026-12-23T00:00:00Z'}, ensure_ascii=False)
        time.sleep(slow['load'])
        return 200, head, r
    if slow['bad']:
        return 503, head, '{}'
    if slow['send']:
        time.sleep(slow['send'])
        if b['p_action'] == 'unsave':
            gone.add(b['p_args']['id'])
    return 200, head, '{"ok":true}'


def main():
    b = Browser()
    ok = True

    def check(name, v, more=''):
        nonlocal ok
        ok = ok and bool(v)
        print('○' if v else '×', name, more if not v else '')

    def tab(key='', app=True, w=402, h=874, dark=False):
        t = b.tab()
        t.size(w, h, 62 if h > w else 0)
        device(t, dark)
        t.serve([(r'supabase\.co/', rpc)], ['*supabase.co/*'])
        t.inject("try { if (!sessionStorage.fresh) { localStorage.clear(); sessionStorage.fresh = 1; } } catch (e) {}")
        # 本文が始まる前(まだ何も描いていないとき)の明るさ
        t.inject("new MutationObserver((_, o) => document.body && (o.disconnect(), (window.__first = getComputedStyle(document.documentElement).colorScheme))).observe(document, { childList: true, subtree: true })")
        if app:
            t.inject(APP.replace('%KEY%', key))
        again(t)
        return t

    def again(t):
        t.go(BASE + 'index.html')
        t.until("document.querySelector('.sites .site') ? 1 : 0", 10)
        time.sleep(0.9)

    def device(t, dark):
        t.call('Emulation.setEmulatedMedia', features=[{'name': 'prefers-color-scheme', 'value': 'dark' if dark else 'light'}])

    def seen(t):
        """[時計の後ろの色, 地の色, ブラウザの枠の色(端末がライトのとき・ダークのとき)]。色は、描かれた画面から読む"""
        im = Image.open(io.BytesIO(base64.b64decode(t.call('Page.captureScreenshot', format='png')['data']))).convert('RGB')
        return ['#%02x%02x%02x' % im.getpixel((6, y * 2)) for y in (30, 400)] + [t.js("[...document.querySelectorAll('meta[name=\"theme-color\"]')].map((m) => m.content).join()")]

    def pick(t, label):
        """設定の「明るさ」を選んで、そこの説明を返す"""
        t.js("document.querySelector('.sheet') || document.querySelector('[aria-label=\"設定と使い方\"]').click()")
        v = t.js("(() => { const x = [...document.querySelectorAll('.sheet h3')].find((x) => x.textContent === '明るさ').parentElement; [...x.querySelectorAll('button')].find((b) => b.textContent === '%s').click(); return (x.querySelector('.fine') || {}).textContent || ''; })()" % label)
        time.sleep(0.4)
        return v

    def skins(t, root):
        """5つの色を順に当てて、読みにくい字と、調べた数を集める"""
        r = [t.js("document.documentElement.dataset.skin = '" + k + "'; " + READ + "('" + root + "')") for k in ('mono', 'forest', 'pink', 'navy', '')]
        return [x[0] for x in r if x[0]], min(x[1] for x in r)

    def told(t):
        return json.loads(t.js("JSON.stringify(__calls.filter((x) => x.name === 'look').map((x) => x.body.style))"))

    try:
        # アプリの中・合言葉あり
        t = tab('test-key')
        t.shot(os.path.join(OUT, 'h1.png'))
        check('アプリの鍵がページにも入る', t.js("localStorage.getItem('jibun-note:key')") == 'test-key')
        rows = json.loads(t.js("JSON.stringify([...document.querySelectorAll('.half .go')].map((x) => x.className + ' ' + x.querySelector('.t').textContent + ' ' + x.querySelector('.p').textContent))"))
        check('続きから: 新しい順・見終わりは出ない・クラウドのほうが新しければそちら', len(rows) == 2 and 'youtube' in rows[0] and 'あと4分' in rows[0] and 'netflix' in rows[1] and 'あと24分' in rows[1], rows)
        t.js("document.querySelector('.go.youtube > button').click()")
        c = json.loads(t.js("JSON.stringify(__calls.filter((x) => x.name === 'open'))"))
        check('続きから YouTube は、少し手前の時刻つきで開く', c and c[0]['body'] == {'service': 'youtube', 'url': 'https://m.youtube.com/watch?v=abc12345678&t=297s'}, c)
        t.js("document.querySelector('.go.netflix > button').click()")
        c = json.loads(t.js("JSON.stringify(__calls.filter((x) => x.name === 'open').pop())"))
        check('続きから Netflix は、Netflix の覚えている続きにまかせる', c['body'] == {'service': 'netflix', 'url': 'https://www.netflix.com/watch/81000001'}, c)
        w = json.loads(t.js("JSON.stringify([...document.querySelectorAll('.word')].map((x) => x.innerText))"))
        check('保存した表現が2つ(覚えた物は別)', len(w) == 2 and 'give up' in w[0], w)
        check('やさしい言い方で保存した文には、もとのセリフも出る', 'もとのセリフ: If anything kills' in w[1], w[1])
        check('文の中の語だけ太字', t.js("document.querySelector('.word .l b').textContent") == 'gave up')
        t.js("document.querySelector('.word .src').click()")
        c = json.loads(t.js("JSON.stringify(__calls.filter((x) => x.name === 'open').pop())"))
        check('表現を押すと、その場面(2秒手前)へ', c['body'] == {'service': 'netflix', 'url': 'https://www.netflix.com/watch/81000001?t=810'}, c)
        t.js("[...document.querySelectorAll('h2 .pill')].find((x) => x.textContent.includes('隠す')).click()")
        time.sleep(0.2)
        t.shot(os.path.join(OUT, 'h2.png'))
        check('日本語を隠すと、にじむ', 'blur' in t.js("getComputedStyle(document.querySelector('.word .ja')).filter"))
        t.js("document.querySelector('.word .w').click()")
        check('押した物だけ見える', t.js("getComputedStyle(document.querySelector('.word .ja')).filter") == 'none' and 'blur' in t.js("getComputedStyle(document.querySelectorAll('.word')[1].querySelector('.ja')).filter"))
        t.js("document.querySelector('.word [aria-label=\"覚えた\"]').click()")
        time.sleep(0.4)
        check('覚えた → 一覧から移る', t.js("document.querySelectorAll('.word').length") == 1 and ('futa_api', {'p_key': 'test-key', 'p_action': 'known', 'p_args': {'id': 'w1', 'known': True}}) in sent, sent[-2:])
        check('短い知らせは、1行で出る', t.js("document.querySelector('.toast').offsetHeight") < 60)
        t.js("document.querySelector('.toast button').click()")
        time.sleep(0.3)
        check('元に戻す', t.js("document.querySelectorAll('.word').length") == 2 and sent[-1][1]['p_args'] == {'id': 'w1', 'known': False}, sent[-1:])
        t.js("document.querySelector('.word [aria-label=\"消す\"]').click()")
        time.sleep(0.3)
        check('消す', t.js("document.querySelectorAll('.word').length") == 1 and sent[-1][1]['p_action'] == 'unsave')
        t.js("document.querySelector('.toast button').click()")
        time.sleep(0.3)
        check('消したあとも元に戻せる', t.js("document.querySelectorAll('.word').length") == 2 and sent[-1][1]['p_action'] == 'restore')
        # 読み直しの途中で消しても、古い一覧で戻らない
        n = lambda: t.js("[...document.querySelectorAll('.word .w')].map((x) => x.textContent).join()")
        for x in WORDS:
            x.pop('gone', None)
        slow['load'] = 1.2
        t.js("futaShown()")
        time.sleep(0.4)
        t.js("document.querySelector('.word [aria-label=\"消す\"]').click()")
        keep = WORDS.pop(0)
        time.sleep(3.4)
        check('読み込み中に消した物が、戻ってこない', 'give up' not in n(), n())
        slow['load'] = 0
        t.js("document.querySelector('.toast button').click()")
        WORDS.insert(0, keep)
        time.sleep(0.4)
        check('そのあと元に戻しても、二重にならない', n().count('give up') == 1, n())
        # 続けて2つ消しているあいだに読み直しても、消した物は戻らない
        WORDS[2]['known'] = False
        t.js("futaShown()")
        time.sleep(0.6)
        many = t.js("document.querySelectorAll('.word').length")
        slow.update(load=0.6, send=0.7)
        t.js("futaShown()")
        time.sleep(0.2)
        t.js("document.querySelector('.word [aria-label=\"消す\"]').click()")
        time.sleep(0.7)
        t.js("document.querySelector('.word [aria-label=\"消す\"]').click()")
        time.sleep(4.5)
        check('続けて消した物が、戻ってこない', many == 3 and len(gone) == 2 and t.js("document.querySelectorAll('.word').length") == 1, [many, gone, n()])
        gone.clear()
        slow.update(load=0, send=0)
        WORDS[2]['known'] = True
        t.js("futaShown()")
        time.sleep(0.6)
        # 届かなかったら、見た目も戻す
        slow['bad'] = True
        t.js("document.querySelector('.word [aria-label=\"覚えた\"]').click()")
        time.sleep(0.4)
        check('「覚えた」が届かなければ、一覧に戻る', 'give up' in n(), n())
        t.js("document.querySelector('.word [aria-label=\"消す\"]').click()")
        time.sleep(0.4)
        check('「消す」が届かなければ、一覧に戻る', 'give up' in n() and n().count('give up') == 1, n())
        slow['bad'] = False
        t.logs[:] = [x for x in t.logs if '503' not in x]
        t.js("const q = document.querySelector('.find input'); q.value = 'the bear'; q.dispatchEvent(new Event('input')); document.querySelector('.site.prime').click()")
        c = json.loads(t.js("JSON.stringify(__calls.filter((x) => x.name === 'open').pop())"))
        check('探す: 1つの欄から、選んだサービスで', c['body'] == {'service': 'prime', 'url': 'https://www.amazon.co.jp/s?i=instant-video&k=the%20bear'}, c)
        t.shot(os.path.join(OUT, 'h3.png'))
        t.js("document.querySelector('[aria-label=\"設定と使い方\"]').click()")
        time.sleep(0.4)
        t.shot(os.path.join(OUT, 'h4.png'))
        t.js("document.querySelector('.sheet').scrollTop = 99999")
        time.sleep(0.3)
        t.shot(os.path.join(OUT, 'h5.png'))
        check('設定が開く', t.js("document.querySelectorAll('.sheet .set').length") >= 6)
        wide = t.js("(() => { const bad = [...document.querySelectorAll('*')].filter((x) => x.getBoundingClientRect().right > innerWidth + 1 && getComputedStyle(x).position !== 'fixed'); return bad.map((x) => x.tagName + '.' + x.className).slice(0, 5).join(); })()")
        check('横にはみ出さない', not wide, wide)
        small = t.js("[...document.querySelectorAll('button')].filter((x) => x.offsetHeight && x.offsetHeight < 34).map((x) => x.className + ':' + x.textContent + ':' + x.offsetHeight).join()")
        check('小さすぎるボタンが無い', not small, small)
        check('例外なし', not t.logs, t.logs)

        # 合言葉がまだ・暗い画面・小さい iPhone
        t = tab('', w=320, h=568, dark=True)
        t.shot(os.path.join(OUT, 'h6.png'))
        check('合言葉が無いときは、案内が出る', t.js("document.querySelector('.note .btn.main') ? 1 : 0"))
        r = skins(t, '.main')
        check('ダークの5つの色のどれでも、「合言葉を入れる」が読める', not r[0] and r[1] > 8, r)
        wide = t.js("(() => { const bad = [...document.querySelectorAll('*')].filter((x) => x.getBoundingClientRect().right > innerWidth + 1); return bad.map((x) => x.tagName + '.' + x.className).slice(0, 5).join(); })()")
        check('いちばん小さい画面でもはみ出さない', not wide, wide)
        t.js("document.querySelector('.note .btn.main').click()")
        time.sleep(0.5)
        t.shot(os.path.join(OUT, 'h7.png'))
        check('合言葉の画面が出る', t.js("document.querySelector('input[type=password]') || document.querySelectorAll('input').length > 1 ? 1 : 0"))

        # ふつうのブラウザ
        t = tab(app=False, w=1100, h=800)
        t.js("document.querySelector('[aria-label=\"設定と使い方\"]').click()")
        time.sleep(0.4)
        t.shot(os.path.join(OUT, 'h8.png'))
        check('ブラウザでは、専用アプリの入れ方が出る', 'Sideloadly' in t.js("document.querySelector('.sheet').innerText"))
        s = t.js("document.querySelector('.sheet').innerText")
        check('入れ直しは、7日のうちにケーブルでつなぐと書いてある', '7日' in s and 'ケーブル' in s and '同じ Wi-Fi' not in s)
        check('例外なし(ブラウザ)', not t.logs, t.logs)
        # iPad のたて
        t = tab('test-key', w=820, h=1180, dark=True)
        t.shot(os.path.join(OUT, 'h9.png'))

        # 明るさ。古いアプリ(いまの iPhone に入っている物)では、このページだけに効かせる
        L, D = '#f2f2f0', '#000000'
        for dark, label, own, want, v in ((True, 'ライト', D, L, 'light'), (False, 'ダーク', L, D, 'dark')):
            n = f'端末が{"ダーク" if dark else "ライト"}で{label}: '
            t = tab('test-key', dark=dark)
            check(n + '選ぶまでは端末のまま・上の帯なし', seen(t) == [own, own, L + ',' + D] and t.js('__first') == 'light dark', [seen(t), t.js('__first')])
            fine = pick(t, label)
            x = [own, want, want + ',' + want]
            check(n + '画面が変わる・時計の後ろは端末の側の色', seen(t) == x, seen(t))
            check(n + '古いアプリには頼まず、説明も「この画面」', not told(t) and fine.startswith('この画面の明るさです。'), [told(t), fine])
            t.js("document.querySelector('.sheet').scrollTop = 560")
            time.sleep(0.2)
            t.shot(os.path.join(OUT, v + '-set.png'))
            again(t)
            check(n + '開き直しても覚えていて、描く前から選んだ色', seen(t) == x and t.js('__first') == v, [seen(t), t.js('__first')])
            t.shot(os.path.join(OUT, v + '-home.png'))
            t.js("Aikotoba.ask(); document.querySelector('.akt-go').click()")
            time.sleep(0.4)
            r = t.js(READ + "('.akt-box')")
            check(n + '合言葉の窓も選んだ明るさで、どの字も読める', not r[0] and r[1] == 8 and (r[2] > 0.8 if v == 'light' else r[2] < 0.05), r)
            t.shot(os.path.join(OUT, v + '-pass.png'))
            t.js("document.querySelector('.akt-later').click()")
            t.js("[...document.querySelectorAll('h2 .pill')].pop().click()")
            r = skins(t, '.main')
            t.js("document.querySelector('.word [aria-label=\"覚えた\"]').click()")
            r2 = skins(t, '.toast')
            check(n + '5つの色のどれでも、選んだボタンも知らせも読める', not r[0] and r[1] > 25 and not r2[0] and r2[1] == 2, [r, r2])
            device(t, not dark)
            time.sleep(0.2)
            check(n + '端末も同じ明るさに変われば、帯は消える', seen(t) == [want, want, x[2]], seen(t))
            device(t, dark)
            pick(t, '自動')
            check(n + '自動に戻すと端末に従い、帯も消える', seen(t) == [own, own, L + ',' + D], seen(t))
            device(t, not dark)
            time.sleep(0.2)
            check(n + '自動のまま端末が変わると、ついていく', seen(t) == [want, want, L + ',' + D] and not told(t), seen(t))
            check(n + '例外なし', not t.logs, t.logs)
        # 明るさを受け取れる新しいアプリに替えると、アプリの値が正
        t = tab('test-key')
        pick(t, 'ライト')
        t.js("sessionStorage.look = 'dark'")
        again(t)
        check('新しいアプリ: このページの控えより、アプリの値', seen(t) == [D, D, D + ',' + D] and t.js("localStorage['futajimaku:light']") == '""' and not told(t), [seen(t), told(t)])
        fine = pick(t, 'ライト')
        pick(t, '自動')
        pick(t, 'ダーク')
        check('新しいアプリ: 変えたら送る・説明は「アプリ全体」・上の帯なし', told(t) == ['light', 'auto', 'dark'] and fine == 'アプリ全体に効きます。' and seen(t)[0] == D, [told(t), fine, seen(t)])
        t.js("__info.look = 'auto'; futaShown()")
        time.sleep(0.4)
        check('新しいアプリ: アプリの側で変われば、ついていく', seen(t) == [L, L, L + ',' + D] and len(told(t)) == 3, seen(t))
        # 字幕の画面のほうで変えたとき。アプリの窓の明るさは、端末の設定のかわりにページへ届く
        pick(t, 'ライト')
        t.js("__info.look = sessionStorage.look = 'dark'")
        device(t, True)
        time.sleep(0.2)
        check('新しいアプリ: ほかの画面で変えると、アプリに聞き直す前から新しい色', seen(t)[:2] == [D, D], seen(t))
        again(t)
        check('新しいアプリ: ほかの画面で変えたあとに開いても、前の色から始まらない', t.js('__first') == 'light dark' and seen(t) == [D, D, D + ',' + D], [t.js('__first'), seen(t)])
        # 古いアプリで選んであった分は、入れ替えたときに1回だけ渡す(アプリのほうでは、まだ選んでいないとき)
        t = tab('test-key', dark=True)
        pick(t, 'ライト')
        t.js("sessionStorage.look = 'auto'")
        again(t)
        check('アプリを入れ替えても、選んだ明るさが残る', seen(t) == [L, L, L + ',' + L] and told(t) == ['light'], [seen(t), told(t)])
        t.js("__info.look = 'auto'; futaShown()")
        time.sleep(0.4)
        check('渡すのは1回だけ', seen(t) == [D, D, L + ',' + D] and told(t) == ['light'], [seen(t), told(t)])
        # 古いアプリの字幕の画面(設定)で選んであった分も、入れ替えたあとに残る。ほかの設定は変えない
        t = tab('test-key', dark=True)
        t.js("sessionStorage.look = 'auto'; sessionStorage.prefs = JSON.stringify({ light: 'light', size: 1.36, easy: 2 })")
        again(t)
        kept = lambda: json.loads(t.js("sessionStorage.prefs"))
        check('字幕の画面で選んだ明るさも、アプリを入れ替えたあとに残る', seen(t) == [L, L, L + ',' + L] and told(t) == ['light'] and kept() == {'light': 'auto', 'size': 1.36, 'easy': 2}, [seen(t), told(t), kept()])
        again(t)
        check('その受け渡しも1回だけ', told(t) == [] and not t.js("__calls.some((x) => x.name === 'prefs')"), [told(t), kept()])
        check('例外なし(新しいアプリ)', not t.logs, t.logs)
        # ブラウザでは、このページだけ。説明も帯も要らない
        t = tab(app=False, dark=True)
        check('ブラウザ: ライトにできる・説明なし・帯なし', pick(t, 'ライト') == '' and seen(t) == [L, L, L + ',' + L], seen(t))
    finally:
        b.close()
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
