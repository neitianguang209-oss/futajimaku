"""ホームのページの試験と写真。先に serve.ps1(ポート 5519)を動かしておく。  python -I test/home.py [写真を置くフォルダ]
本物の保存先には触れない(supabase への通信は、作りものの返事に差し替える)。
"""
import io, json, os, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'test'))
from edge import Browser  # noqa: E402

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
BASE = os.environ.get('FUTA_BASE', 'http://localhost:5519/')
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, '.devdata')

# アプリのかわり。呼ばれたことは __calls に残る
APP = '''
window.__calls = [];
window.__info = { app: '1.0 (1)', level: 1, ver: '202612230338', phone: true, key: '%KEY%', primeOther: false, clip: true, last: 'netflix',
  logs: [{ at: 1766400000, kind: 'しらべる', service: 'youtube' }],
  watch: [
    { service: 'netflix', video: '81000001', title: 'ストレンジャーな夜', part: 'シーズン1 第3話 消えた手紙', url: 'https://www.netflix.com/watch/81000001', t: 1520, dur: 2980, at: Date.now() / 1000 - 600 },
    { service: 'youtube', video: 'abc12345678', title: 'The next outbreak? We are not ready | Bill Gates | TED', part: 'TED', url: 'https://m.youtube.com/watch?v=abc12345678', t: 210, dur: 516, at: Date.now() / 1000 - 90000 },
    { service: 'prime', video: 'B0AAAA1111', title: 'とても長い題名の映画がここに入ったときに二行までで切れるかどうかを見るための題名(字幕版)その二', part: '', url: 'https://www.amazon.co.jp/gp/video/detail/B0AAAA1111/', t: 5600, dur: 5700, at: Date.now() / 1000 - 5000 },
  ] };
window.webkit = { messageHandlers: { futaHome: { async postMessage(m) {
  __calls.push(m);
  if (m.name === 'hello') return JSON.parse(JSON.stringify(__info));
  if (m.name === 'update') return { ver: '202612230338', changed: false };
  if (m.name === 'clip') return false;
  return true;
} } } };
'''

WORDS = [
    {'id': 'w1', 'service': 'netflix', 'video': '81000001', 'title': 'ストレンジャーな夜', 'part': 'シーズン1 第3話', 'url': 'https://www.netflix.com/watch/81000001', 't': 812.4, 'word': 'gave up', 'base': 'give up', 'lang': 'en', 'line': 'We gave up on the old idea a long time ago.', 'ja': '私たちは、ずっと前に古い考えをあきらめた', 'mean': 'あきらめる', 'here': '(古い考えを)あきらめた', 'note': 'give up on ... で「…に見切りをつける」', 'known': False, 'created_at': '2026-12-22T12:00:00Z'},
    {'id': 'w2', 'service': 'youtube', 'video': 'abc12345678', 'title': 'The next outbreak?', 'part': 'TED', 'url': 'https://m.youtube.com/watch?v=abc12345678', 't': 65.0, 'word': '', 'base': '', 'lang': 'en', 'line': 'If anything kills over ten million people, it is likely to be a virus rather than a war.', 'ja': '1000万人以上の命を奪うものがあるとすれば、戦争ではなくウイルスでしょう', 'mean': '', 'here': '', 'note': '', 'known': False, 'created_at': '2026-12-21T12:00:00Z'},
    {'id': 'w3', 'service': 'prime', 'video': 'B0AAAA1111', 'title': '韓国の映画', 'part': '', 'url': 'https://www.amazon.co.jp/gp/video/detail/B0AAAA1111/', 't': 3725.0, 'word': '괜찮아', 'base': '괜찮다', 'lang': 'ko', 'line': '괜찮아, 걱정하지 마.', 'ja': '大丈夫、心配しないで', 'mean': '大丈夫だ', 'here': '大丈夫', 'note': '', 'known': True, 'created_at': '2026-12-20T12:00:00Z'},
]
CLOUD = [
    {'service': 'youtube', 'video': 'abc12345678', 'title': 'The next outbreak? We are not ready | Bill Gates | TED', 'part': 'TED', 'url': 'https://m.youtube.com/watch?v=abc12345678', 't': 300, 'dur': 516, 'updated_at': '2099-01-01T00:00:00Z'},
]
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
        r = json.dumps({'words': [w for w in WORDS if w['id'] not in gone], 'watch': CLOUD, 'now': '2026-12-23T00:00:00Z'}, ensure_ascii=False)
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
        t.call('Emulation.setEmulatedMedia', features=[{'name': 'prefers-color-scheme', 'value': 'dark' if dark else 'light'}])
        t.serve([(r'supabase\.co/', rpc)], ['*supabase.co/*'])
        t.inject("try { if (!sessionStorage.fresh) { localStorage.clear(); sessionStorage.fresh = 1; } } catch (e) {}")
        if app:
            t.inject(APP.replace('%KEY%', key))
        t.go(BASE + 'index.html')
        t.until("document.querySelector('.sites .site') ? 1 : 0", 10)
        time.sleep(0.9)
        return t

    try:
        # アプリの中・合言葉あり
        t = tab('test-key')
        t.shot(os.path.join(OUT, 'h1.png'))
        check('アプリの鍵がページにも入る', t.js("localStorage.getItem('jibun-note:key')") == 'test-key')
        rows = json.loads(t.js("JSON.stringify([...document.querySelectorAll('.go')].map((x) => x.className + ' ' + x.querySelector('.t').textContent + ' ' + x.querySelector('.p').textContent))"))
        check('続きから: 新しい順・見終わりは出ない・クラウドのほうが新しければそちら', len(rows) == 2 and 'youtube' in rows[0] and 'あと4分' in rows[0] and 'netflix' in rows[1] and 'あと24分' in rows[1], rows)
        t.js("document.querySelector('.go.youtube > button').click()")
        c = json.loads(t.js("JSON.stringify(__calls.filter((x) => x.name === 'open'))"))
        check('続きから YouTube は、少し手前の時刻つきで開く', c and c[0]['body'] == {'service': 'youtube', 'url': 'https://m.youtube.com/watch?v=abc12345678&t=297s'}, c)
        t.js("document.querySelector('.go.netflix > button').click()")
        c = json.loads(t.js("JSON.stringify(__calls.filter((x) => x.name === 'open').pop())"))
        check('続きから Netflix は、Netflix の覚えている続きにまかせる', c['body'] == {'service': 'netflix', 'url': 'https://www.netflix.com/watch/81000001'}, c)
        w = json.loads(t.js("JSON.stringify([...document.querySelectorAll('.word')].map((x) => x.innerText))"))
        check('保存した表現が2つ(覚えた物は別)', len(w) == 2 and 'give up' in w[0], w)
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
        check('例外なし(ブラウザ)', not t.logs, t.logs)
        # iPad のたて
        t = tab('test-key', w=820, h=1180, dark=True)
        t.shot(os.path.join(OUT, 'h9.png'))
    finally:
        b.close()
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
