"""パソコン版(pc/ の拡張機能)の試験。画面なしの Chrome(無ければ Edge)に、新しい一時のプロファイルで、pc.zip の中身を読み込ませて動かす。
直したら、先に tools/build.py を走らせる。
  python -I test/pc.py                 … 全部(3分ほど)
  python -I test/pc.py ホーム 新しい    … 名前にその字を含むものだけ
  FUTA_BROWSER=edge                    … Edge で走らせる
どの住所も、このパソコンの中の作りもののサーバーに向ける(--host-resolver-rules)ので、本物のサイトや裏側にはつながらない。
"""
import datetime, http.server, io, json, os, re, shutil, ssl, sys, tempfile, threading, time, traceback, urllib.request, zipfile
from urllib.parse import urlsplit, parse_qs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'test'))
import edge  # noqa: E402
from sites import HTML, RULES, cues, read  # noqa: E402  (作りもののページと字幕。標準出力の字の直しも、この中で済む)

CHROME = r'C:\Program Files\Google\Chrome\Application\chrome.exe'
if os.environ.get('FUTA_BROWSER') != 'edge' and os.path.exists(CHROME):
    edge.EDGE = CHROME
HOME = 'https://neitianguang209-oss.github.io/futajimaku/'
KEY = 'k' * 40 + 'himitsu'  # 作りものの鍵
PASS = 'つくりものの合言葉'
sent = []  # 裏側に届いた頼み [道, 見出し, 中身]
slow = {'sec': 0}
newest = {}  # 配っている版を、新しく見せる
CORS = {'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'}


def supabase(u, r):
    if r['method'] == 'OPTIONS':
        return 200, CORS, ''
    path = urlsplit(u).path
    b = json.loads(r.get('postData') or '{}')
    sent.append([path, r['headers'], b])
    if path.endswith('app_login'):
        return 200, CORS, json.dumps({'ok': True, 'token': KEY} if b['p_pass'] == PASS else {'error': 'bad', 'left': 3})
    if path.endswith('futa_api'):
        if b['p_key'] != KEY:
            return 400, CORS, json.dumps({'message': 'bad key'})
        return 200, CORS, json.dumps({'words': [], 'watch': []} if b['p_action'] == 'load' else {'ok': True, 'id': 'x1'})
    if r['headers'].get('x-futa-key') != KEY:
        return 401, CORS, json.dumps({'error': 'bad key'})
    time.sleep(slow['sec'])
    if b['action'] == 'explain':
        return 200, CORS, json.dumps({'word': b['word'], 'mean': 'この場面での意味', 'note': ''})
    return 200, CORS, json.dumps({'items': [{'i': 0, 't': 'easy'}], 'to': b.get('to')})


def timedtext(u, r):
    q = {k: v[0] for k, v in parse_qs(urlsplit(u).query).items()}
    ev = [{'tStartMs': int(s * 1000), 'dDurationMs': int((e - s) * 1000), 'segs': [{'utf8': t}]} for s, e, t in cues(q['lang'], 7)]
    return 200, {'content-type': 'application/json'}, json.dumps({'events': ev}) if q.get('pot') else ''


def home(u, r):
    p = urlsplit(u).path[len('/futajimaku/'):] or 'index.html'
    f = os.path.join(ROOT, *p.split('/'))
    if not os.path.isfile(f):
        return 404, {}, ''
    kind = {'html': 'text/html; charset=utf-8', 'json': 'application/json', 'js': 'text/javascript', 'png': 'image/png', 'zip': 'application/zip'}.get(p.rsplit('.', 1)[-1], 'text/plain')
    with open(f, 'rb') as x:
        if newest and p == 'pc/manifest.json':
            return 200, {'content-type': kind}, json.dumps({'version': newest['v']})
        body = x.read()
        if p == 'index.html':  # 下のタブ(外から部品を読む)は、ここでは外へ出られないので抜く。test/home.py が確かめる
            body = body.replace(b'<script type="module" src="list/app.js"></script>', b'')
        return 200, {'content-type': kind}, body


# 買い物のページ(5分より長い商品の動画がある)。字幕の画面を開いてはいけない
SHOP = '<!doctype html><meta charset="utf-8"><title>商品</title><h1>商品</h1><video src="/fake/silence.wav" style="width:600px;height:340px"></video><script>document.querySelector("video").play()</script>'
CSP = {'content-security-policy': "default-src 'self' 'unsafe-inline'; connect-src 'self' https://*.nflxvideo.net; style-src 'nonce-x'; require-trusted-types-for 'script'"}  # 本番の YouTube より厳しくしてある
MINE = [
    (r'^https://gzayrjlhruhvklsidraw\.supabase\.co/', supabase),
    (r'^' + re.escape(HOME), home),
    (r'^https://www\.youtube\.com/api/timedtext', timedtext),
    (r'^https://www\.youtube\.com/(\?|$|watch)', lambda u, r: (200, {**HTML, **CSP, 'content-security-policy': CSP['content-security-policy'].replace("style-src 'nonce-x'", "style-src 'unsafe-inline'")}, read('test/pages/youtube.html'))),
    (r'^https://www\.amazon\.co\.jp/dp/', lambda u, r: (200, {**HTML, **CSP}, SHOP)),
    *RULES,
]


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def any(self):
        u = 'https://' + self.headers.get('host', '') + self.path
        n = int(self.headers.get('content-length') or 0)
        r = {'method': self.command, 'headers': {k.lower(): v for k, v in self.headers.items()}, 'postData': self.rfile.read(n).decode('utf-8', 'replace') if n else ''}
        st, head, body = next(f for pat, f in MINE if re.search(pat, u))(u, r)
        body = body.encode('utf-8') if isinstance(body, str) else body
        self.send_response(st)
        for k, v in head.items():
            self.send_header(k, v)
        self.send_header('content-length', str(len(body)))
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    do_GET = do_POST = do_HEAD = do_OPTIONS = any

    def log_message(self, *a):
        pass


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True

    def finish_request(self, sock, addr):
        try:
            with self.tls.wrap_socket(sock, server_side=True) as s:
                self.RequestHandlerClass(s, addr, self)
        except OSError:
            pass  # 途中で切られた

    def handle_error(self, *a):
        if not isinstance(sys.exc_info()[1], OSError):
            traceback.print_exc()


def server():
    """このパソコンの中だけの、作りものの証明書のサーバー"""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    k = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, 'futajimaku-test')])
    now = datetime.datetime.now(datetime.timezone.utc)
    c = x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(k.public_key()).serial_number(1).not_valid_before(now - datetime.timedelta(1)).not_valid_after(now + datetime.timedelta(2)).sign(k, hashes.SHA256())
    s = Server(('127.0.0.1', 0), Handler)
    s.tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    d = tempfile.mkdtemp(prefix='futa-pem-')
    try:
        with open(os.path.join(d, 'a.pem'), 'wb') as f:
            f.write(k.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()) + c.public_bytes(serialization.Encoding.PEM))
        s.tls.load_cert_chain(f.name)
    finally:
        shutil.rmtree(d)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s


READY = 'FutaView.cur && FutaView.cur.ui && FutaView.cur.a && FutaView.cur.b ? 1 : 0'
W = 'ふたじまく'  # 拡張機能の世界の名前


class Lab:
    """拡張機能の入ったブラウザ。本人が zip から入れるときと同じように、広げたフォルダを読み込ませる"""

    def __init__(self, port):
        self.dir = os.path.join(tempfile.mkdtemp(prefix='futa-ext-'), 'pc')
        with zipfile.ZipFile(os.path.join(ROOT, 'pc.zip')) as z:
            z.extractall(self.dir)
        self.b = edge.Browser('--disable-gpu', '--window-size=1280,720', '--lang=ja', '--ignore-certificate-errors', '--enable-unsafe-extension-debugging', '--disable-component-update', '--disable-background-networking', '--disable-sync',
                              f'--host-resolver-rules=MAP * 127.0.0.1:{port}')
        # 入れ方の手順3と同じ。切れていると、Chrome は次に読み直すときに拡張機能を止める
        e = self.open('chrome://extensions')
        e.until('chrome.developerPrivate ? 1 : 0')
        e.js('chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true })')
        self.main = edge.Tab(self.json('version')['webSocketDebuggerUrl'], 'browser')
        self.id = self.main.call('Extensions.loadUnpacked', path=self.dir)['id']
        self.ok = 0
        self.ng = []

    def json(self, p):
        return json.load(urllib.request.urlopen(f'http://127.0.0.1:{self.b.port}/json/{p}'))

    def check(self, name, v, more=''):
        if v:
            self.ok += 1
        else:
            self.ng.append(name + ('  … ' + str(more) if more != '' else ''))

    # 開いているページの中から、住所の頭が合うものにつなぐ(拡張機能が開いたタブなど)
    def find(self, url, sec=8):
        end = time.time() + sec
        while time.time() < end:
            for x in self.json('list'):
                if x['type'] == 'page' and x['url'].startswith(url):
                    return edge.Tab(x['webSocketDebuggerUrl'])
            time.sleep(0.2)
        raise RuntimeError('開いていません: ' + url + ' ' + str([x['url'] for x in self.json('list') if x['type'] == 'page']))

    def open(self, url):
        t = self.b.tab()
        t.go(url)
        return t

    # 裏の台本の中で計算する(つないでいるあいだは、Chrome は裏の台本を止めない)
    def back(self, s):
        for _ in range(40):
            x = [x for x in self.json('list') if x['url'] == f'chrome-extension://{self.id}/back.js']
            if x:
                t = edge.Tab(x[0]['webSocketDebuggerUrl'], 'worker')
                try:
                    return t.js(s)
                finally:
                    t.w.close()
            time.sleep(0.1)
        raise RuntimeError('裏の台本が見つかりません')

    def login(self):
        t = self.find(HOME)
        t.until("document.querySelector('.note .btn.main') ? 1 : 0")
        t.js("[...document.querySelectorAll('button')].find((x) => x.textContent === '合言葉を入れる').click()")
        t.js(f"document.querySelector('.akt-in').value = '{PASS}'; document.querySelector('.akt-go').click()")
        t.until("document.querySelector('.akt-in') ? 0 : 1")
        time.sleep(0.5)
        return t

    def close(self):
        self.b.close()
        shutil.rmtree(os.path.dirname(self.dir), ignore_errors=True)


def names(action):
    return [x[2]['p_args'] for x in sent if x[2].get('p_action') == action]


def native(t, name, body, sec=20):
    """画面の側の世界から、裏へ頼む。{v} か {err}"""
    return json.loads(t.js(f"FUTA_NATIVE.postMessage({json.dumps({'name': name, 'body': body}, ensure_ascii=False)}).then((v) => JSON.stringify({{ v }}), (e) => JSON.stringify({{ err: e.message }}))", W))


# いま並んでいる字幕 [英語, 日本語]。want になるまで3秒待つ
def shown(t, want=None):
    end = time.time() + 3
    while want and time.time() < end and shown(t) != want:
        time.sleep(0.1)
    return json.loads(t.js("(() => { const c = FutaView.cur, n = c.ui.now; return JSON.stringify([n.cur.a.map((i) => n.A[i].t).join('/'), n.cur.b.map((i) => n.B[i].t).join('/')]); })()", W))


def ireru(c):
    """入れたとき: 警告なし・ホームがひとりでに開く・ホームが「パソコン版」として動く・合言葉が裏に届く"""
    with zipfile.ZipFile(os.path.join(ROOT, 'pc.zip')) as z:
        c.check('pc.zip は、pc フォルダと同じ中身', all(z.read(n) == open(os.path.join(ROOT, 'pc', *n.split('/')), 'rb').read() for n in z.namelist()) and len(z.namelist()) == sum(len(x[2]) for x in os.walk(os.path.join(ROOT, 'pc'))))
    t = c.find(HOME)
    c.check('入れると、ホームがひとりでに開く', t.until("document.querySelector('.sites .site') ? 1 : 0"))
    c.check('ホームに受け口がある', t.js('!!(webkit.messageHandlers.futaHome.pc)'))
    c.check('入れ方の案内は出ない', not t.js("document.body.innerText.includes('デベロッパー モード')"))
    c.login()
    c.check('ホームで入れた合言葉が、裏に届く', c.back("store.get('key').then((k) => k.key)") == KEY)
    x = [x for x in sent if x[0].endswith('app_login')]
    c.check('合言葉そのものは、ログインの窓口にだけ送る', len(x) == 1 and not [y for y in sent if y not in x and PASS in json.dumps(y, ensure_ascii=False)])
    t.js("document.querySelector('[aria-label=\"設定と使い方\"]').click()")
    s = t.js("document.querySelector('.sheet').innerText")
    c.check('設定は、パソコンに合う文', 'パソコン版 2026' in s and '2回で画面いっぱい' in s and 'ログインからやり直す' not in s and '横向きでは左' not in s and 'アプリ全体' not in s, s)
    t.js("[...document.querySelectorAll('.sheet button')].find((x) => x.textContent === '黒').click()")
    time.sleep(0.4)
    c.check('明るさを裏が覚える', c.back("store.get('look').then((k) => k.look)") == 'dark')
    c.check('例外なし(ホーム)', not t.logs, t.logs)
    e = c.open('chrome://extensions')
    e.until('chrome.developerPrivate ? 1 : 0')
    x = json.loads(e.js("chrome.developerPrivate.getExtensionsInfo().then((x) => JSON.stringify(x.filter((e) => e.id === '%s').map((e) => [e.state, e.manifestErrors, e.installWarnings, e.runtimeErrors, e.version])))" % c.id))
    c.check('manifest の警告も、裏の台本の失敗も無い', x and x[0][:4] == ['ENABLED', [], [], []], x)


def netflix(c):
    """Netflix: 字幕が2つ・鍵がサイトから見えない・意味・設定が残る・続きからがホームに出る"""
    h = c.login()
    h.js("document.querySelector('.site.netflix').click()")
    t = c.find('https://www.netflix.com/browse')
    c.check('ホームから、ふつうのタブで開く', bool(t))
    t.go('https://www.netflix.com/watch/81000001')
    c.check('字幕が2つ出る', t.until(READY, 20, W), t.logs)
    t.js('FutaView.site.seek(31)', W)
    t.until('FutaView.site.video().currentTime > 30.5 ? 1 : 0', 5, W)
    time.sleep(0.5)
    c.check('同じ時刻の英語と日本語が並ぶ', shown(t, ['This is line 10 of story 1.', '1話の10行目です']) == ['This is line 10 of story 1.', '1話の10行目です'], shown(t))
    # ページの世界から見えない
    c.check('ページの世界から、受け口も拡張機能の部品も見えない', t.js("[typeof FUTA_NATIVE, typeof FutaView, typeof webkit, typeof (window.chrome && chrome.storage), !!(window.chrome && chrome.runtime && chrome.runtime.id)].join()") == 'undefined,undefined,undefined,undefined,false', t.js("[typeof FUTA_NATIVE, typeof FutaView, typeof webkit, typeof (window.chrome && chrome.storage)].join()"))
    c.check('ページにも、画面の側の世界にも、鍵は来ない', not t.js(f"JSON.stringify([{{ ...localStorage }}, {{ ...sessionStorage }}, document.cookie, document.documentElement.outerHTML]).includes('{KEY}')") and KEY not in json.dumps(native(t, 'start', {})))
    x = t.js("chrome.storage.local.get('key').then((x) => 'よめた ' + JSON.stringify(x), (e) => 'だめ')", W)
    c.check('画面の側の世界からは、置き場を直接読めない', x == 'だめ', x)
    c.check('ホームだけの頼みごと(鍵を返す物)は、サイトからは断る', all('知らない頼みごと' in native(t, n, {}).get('err', '') for n in ('hello', 'key', 'open', 'toString')))
    # 意味
    sent.clear()
    t.js("FutaView.cur.ui.host.shadowRoot.querySelector('.w').click()", W)
    c.check('単語の意味が出る', t.until("FutaView.cur.ui.host.shadowRoot.querySelector('.card.on').textContent.includes('この場面での意味') ? 1 : 0", 5, W))
    x = [x for x in sent if x[0] == '/functions/v1/futajimaku' and x[2]['action'] == 'explain']
    c.check('裏への頼みに、鍵が付く', x and x[0][1].get('x-futa-key') == KEY and x[0][1].get('apikey', '').startswith('sb_publishable_'), x)
    # 字幕ファイル
    x = native(t, 'get', {'url': 'https://ipv4-c001-tyo001-ix.1.oca.nflxvideo.net/?t=81000001.T:2:0;1;ja;0;0;0;.webvtt-lssdh-ios8'})
    c.check('字幕ファイルを裏で取れる', str(x.get('v', '')).startswith('WEBVTT'), str(x)[:200])
    c.check('字幕の配信元でない所は断る', [native(t, 'get', {'url': u}).get('err') for u in ('https://example.com/a', 'http://a.nflxvideo.net/', 'https://nflxvideo.net.example.com/', HOME, '')] == ['取ってよい住所ではありません'] * 5)
    # 設定
    t.js("(() => { const r = FutaView.cur.ui.host.shadowRoot; r.querySelector('[aria-label=\"閉じる\"]').click(); r.querySelector('[aria-label=\"設定\"]').click(); [...r.querySelectorAll('.panel button')].find((x) => x.textContent === '特大').click(); })()", W)
    time.sleep(0.5)
    # ほかのタブへ移ると、どこまで見たかがすぐ届き、ホームに出る
    sent.clear()
    h.call('Page.bringToFront')
    c.check('ホームに戻ると、続きからに出る', h.until("document.querySelector('.go.netflix') ? 1 : 0", 5), h.js('document.body.innerText'))
    c.check('題と、残りの時間も出る', '作りものの物語' in h.js("document.querySelector('.go.netflix').innerText") and 'あと9分' in h.js("document.querySelector('.go.netflix').innerText"), h.js("document.querySelector('.go.netflix') && document.querySelector('.go.netflix').innerText"))
    x = names('watch')
    c.check('続きからを、裏側へも届ける', x and x[-1]['video'] == '81000001' and 30 <= x[-1]['t'] <= 45, x)
    c.check('ホームで変えた明るさが、開いたままのページに届く', h.js("webkit.messageHandlers.futaHome.postMessage({ name: 'look', body: { style: 'light' } })") and t.until("FutaView.look === 'light' ? 1 : 0", 3, W))
    h.js("document.querySelector('[aria-label=\"設定と使い方\"]').click(); [...document.querySelectorAll('.sheet button')].find((x) => x.textContent.includes('しらべる')).click()")
    c.check('「しらべる」で、見ていたページの様子が出る', h.until("(document.querySelector('.log') || {}).textContent ? 1 : 0", 8) and '字幕は2つともそろっています' in h.js("document.querySelector('.log').textContent") and names('log')[-1]['kind'] == 'しらべる', h.js("(document.querySelector('.log') || document.querySelector('.toast') || {}).textContent"))
    t.go('https://www.netflix.com/watch/81000002')
    time.sleep(1)
    t.call('Page.bringToFront')
    c.check('開き直しても、設定が残る', t.until(READY, 20, W) and t.js('FutaView.cur.ui.prefs.size', W) == 1.36, t.js('FutaView.cur && FutaView.cur.ui && JSON.stringify(FutaView.cur.ui.prefs)', W))
    c.check('例外なし', not [x for x in t.logs + h.logs if '404' not in x], t.logs + h.logs)


def prime(c):
    """プライム・YouTube: 字幕が2つ。買い物のページでは何もしない"""
    t = c.open('https://www.amazon.co.jp/gp/video/detail/B0FAKE0001/?autoplay=1')
    t.call('Page.bringToFront')  # 入れた直後にホームのタブが前に出ると、こちらが裏に回って動画が読まれない
    c.check('プライムでも字幕が2つ出る', t.until(READY, 20, W), t.logs)
    t.js('FutaView.site.seek(31)', W)
    time.sleep(1.2)
    c.check('プライム: 同じ時刻の英語と日本語が並ぶ', shown(t, ['This is line 10 of story 1.', '1話の10行目です']) == ['This is line 10 of story 1.', '1話の10行目です'], shown(t))
    c.check('合言葉がまだのときは、入れる所を案内する', native(t, 'cloud', {'action': 'explain', 'word': 'x'}) == {'err': 'ホーム画面で合言葉を1回入れると使えます'})
    t.go('https://www.amazon.co.jp/dp/B0SHOP0001')
    t.until("document.querySelector('video') && document.querySelector('video').currentTime > 1 ? 1 : 0")
    time.sleep(1)
    c.check('買い物のページの動画では、字幕の画面を開かない', t.js('[!!FutaView.cur, FutaView.site.id()].join()', W) == 'false,', t.js('[!!FutaView.cur, FutaView.site.id()].join()', W))


def youtube(c):
    """YouTube(パソコン用のページ・部品の作り方を制限する見出しつき)"""
    t = c.open('https://www.youtube.com/watch?v=abc12345678')
    c.check('字幕が2つ出る', t.until(READY, 25, W), t.logs)
    t.js('FutaView.site.seek(31)', W)
    time.sleep(1.2)
    c.check('同じ時刻の英語と日本語が並ぶ', shown(t, ['This is line 10 of story 7.', '7話の10行目です']) == ['This is line 10 of story 7.', '7話の10行目です'], shown(t))
    r = json.loads(t.js("(() => { const r = document.querySelector('video').getBoundingClientRect(); return JSON.stringify([r.left, r.top, r.width - innerWidth, r.height - innerHeight]); })()"))
    c.check('動画が窓いっぱいに広がる', r == [0, 0, 0, 0], r)
    c.check('見た目の決まりが効いている(制限の見出しがあっても)', t.js("getComputedStyle(FutaView.cur.ui.host).position + getComputedStyle(document.querySelector('.ytp-caption-window-container')).opacity", W) == 'fixed0')
    # マウスでボタンを押しても、キーボードの相手はサイトのまま
    p = json.loads(t.js("(() => { const r = FutaView.cur.ui.host.shadowRoot.querySelector('.again').getBoundingClientRect(); return JSON.stringify([r.left + r.width / 2, r.top + r.height / 2]); })()", W))
    before = t.js("FutaView.site.video().currentTime", W)
    t.js("window.keys = []; addEventListener('keydown', (e) => keys.push(e.key))")
    for k in ('mousePressed', 'mouseReleased'):
        t.call('Input.dispatchMouseEvent', type=k, x=p[0], y=p[1], button='left', clickCount=1)
    time.sleep(0.4)
    c.check('マウスで「もう一度」を押すと、文の頭へ戻る', t.js("FutaView.site.video().currentTime", W) < before + 0.3, [before, t.js("FutaView.site.video().currentTime", W)])
    t.call('Input.dispatchKeyEvent', type='keyDown', key='m', code='KeyM', text='m')
    c.check('そのあとも、サイトのキー(M で音を消すなど)が効く', t.js('keys.join()') == 'm', t.js('keys.join()'))
    # 全画面のボタンがある画面(ui.js の env.full)なら、F で全画面になり、もう一度で戻る
    if t.js("!!FutaView.cur.ui.host.shadowRoot.querySelector('[aria-label=\"全画面\"]')", W):
        t.call('Page.bringToFront')
        for want in ('true', 'false'):
            t.call('Input.dispatchKeyEvent', type='keyDown', key='f', code='KeyF', windowsVirtualKeyCode=70)
            t.call('Input.dispatchKeyEvent', type='keyUp', key='f', code='KeyF', windowsVirtualKeyCode=70)
            c.check('F で全画面: ' + want, t.until(f'!!document.fullscreenElement === {want} ? 1 : 0', 4))


def nagai(c):
    """60秒より長くかかる AI の答え。裏の台本が止められずに、受け取れる"""
    c.login()
    t = c.open('https://www.netflix.com/browse')
    t.until('globalThis.FutaView ? 1 : 0', 8, W)
    slow['sec'] = 66
    try:
        t0 = time.time()
        r = native(t, 'cloud', {'action': 'yaku', 'to': 'easy', 'wait': 90, 'lines': ['x']})
        d = time.time() - t0
        c.check('66秒かかった答えを受け取れる', r.get('v', {}).get('to') == 'easy' and d > 65, [r, d])
        c.check('その頼みにも鍵が付く', sent[-1][1].get('x-futa-key') == KEY)
        slow['sec'] = 8
        r = native(t, 'cloud', {'action': 'yaku', 'wait': 5, 'lines': ['x']})
        c.check('頼んだ秒数で切り上げる', r == {'err': 'つながりませんでした'}, r)
    finally:
        slow['sec'] = 0


def bump(c, v):
    p = os.path.join(c.dir, 'manifest.json')
    s = io.open(p, encoding='utf-8').read()
    io.open(p, 'w', encoding='utf-8', newline='\n').write(re.sub(r'"version": "[^"]*"', f'"version": "{v}"', s))


def atarashii(c):
    """新しい中身: 見ているあいだは待ち、次にサービスを開いたときに自分で読み直す。開いたままのページは、読み込み直すように言う"""
    h = c.login()
    VER = "webkit.messageHandlers.futaHome.postMessage({ name: 'hello' }).then((x) => x.ver)"
    a = c.open('https://www.netflix.com/watch/81000001')
    a.until(READY, 20, W)
    bump(c, '2099.101.5')
    b = c.open('https://www.youtube.com/')
    b.until('globalThis.FutaView ? 1 : 0', 8, W)
    time.sleep(2)
    c.check('見ている最中のタブがあるあいだは、読み直さない', h.js(VER).startswith('2026'), h.js(VER))
    c.back('young.clear()')  # YouTube のほうは、ずっと前から開いてあったことにする
    a.go('https://www.netflix.com/browse')
    c.check('見終わっていれば、サービスを開いたときに新しくなる(ホームも入れ直される)', h.until(VER.replace('(x) => x.ver', "(x) => x.ver === '209901010005'"), 12), h.logs)
    x = native(b, 'keep', {'name': 'prefs', 'value': {}})
    c.check('開いたままだったページは、読み込み直すように言う', 'ページを読み込み直してください' in x.get('err', ''), x)
    c.check('いま開いたページは、ひとりでに開き直されて、つながっている', a.until("FUTA_NATIVE.postMessage({ name: 'start', body: {} }).then((x) => (x.has ? 1 : 0), () => 0)", 8, W))
    c.check('合言葉も設定も残っている', c.back("store.get('key').then((k) => k.key)") == KEY)
    # ホームの「新しい中身を確かめる」
    bump(c, '2099.101.6')
    h.js("document.querySelector('[aria-label=\"設定と使い方\"]').click(); [...document.querySelectorAll('.sheet button')].find((x) => x.textContent === '新しい中身を確かめる').click()")
    c.check('ホームのボタンでも新しくなる', h.until(VER.replace('(x) => x.ver', "(x) => x.ver === '209901010006'"), 12), h.logs)


def annai(c):
    """まだ入れていないパソコンの案内と、アイコンを押したとき"""
    t = c.find(HOME)
    t.until("document.querySelector('.sites .site') ? 1 : 0")
    c.back('home().then(() => 1)')
    time.sleep(0.5)
    c.check('アイコンを押すと、開いているホームへ(増えない)', len([x for x in c.json('list') if x['type'] == 'page' and x['url'].startswith(HOME)]) == 1)
    c.check('いちばん新しい版なら、入れ替えの案内は出ない', not t.js("document.querySelector('a[href=\"pc.zip\"]')"))
    newest['v'] = '2098.101.1'
    t.go(HOME)
    c.check('配っている版のほうが新しければ、入れ替え方が出る', t.until("document.querySelector('a[href=\"pc.zip\"]') && document.body.innerText.includes('新しい版があります') ? 1 : 0", 5))
    newest.clear()
    c.main.call('Extensions.uninstall', id=c.id)
    t.go(HOME)
    c.check('入っていないパソコンでは、入れ方が出る', t.until("document.body.innerText.includes('パッケージ化されていない拡張機能を読み込む') ? 1 : 0", 8), t.js('document.body.innerText'))
    c.check('zip を保存できる', t.js("fetch(document.querySelector('a[href=\"pc.zip\"]').href).then((r) => r.status + r.headers.get('content-type'))") == '200application/zip')
    c.check('YouTube はパソコン用のページを開く', t.js("(() => { let u; window.open = (x) => (u = x); document.querySelector('.site.youtube').click(); return u; })()") == 'https://www.youtube.com/')


CASES = {'入れたとき': ireru, 'Netflix': netflix, 'プライム': prime, 'YouTube': youtube, '長い返事': nagai, '新しい中身': atarashii, '案内': annai}


def main():
    want = sys.argv[1:]
    s = server()
    bad = 0
    try:
        for n, f in CASES.items():
            if want and not any(w in n for w in want):
                continue
            sent.clear()
            t0 = time.time()
            c = None
            try:
                c = Lab(s.server_address[1])
                f(c)
                ok, ng = c.ok, c.ng
            except Exception:
                ok, ng = (c.ok, c.ng) if c else (0, [])
                ng = ng + ['止まった: ' + traceback.format_exc()[-900:]]
            finally:
                if c:
                    c.close()
            bad += bool(ng)
            print('×' if ng else '○', n, ok, '合格', '(%d秒)' % (time.time() - t0), flush=True)
            for x in ng:
                print('  -', x[:900], flush=True)
    finally:
        s.shutdown()
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
