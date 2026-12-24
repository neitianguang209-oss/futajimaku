"""画面を出さずに Edge を動かす係(テストと写真で使う)。
Tab.js(式) はページの世界で、Tab.js(式, 'futa') は画面側だけの世界で計算する。
Tab.serve([(住所の形, 返す関数)]) で、本物の住所に作りもののページを返せる。
"""
import json, os, re, time, base64, queue, threading, subprocess, tempfile, shutil, urllib.request
import websocket

EDGE = r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'


class Browser:
    def __init__(self, *more):
        self.dir = tempfile.mkdtemp(prefix='futa-edge-')
        self.p = subprocess.Popen([EDGE, '--headless=new', '--remote-debugging-port=0', '--remote-allow-origins=*', '--no-first-run',
                                   '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', '--mute-audio', *more,
                                   '--user-data-dir=' + self.dir, 'about:blank'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        f = os.path.join(self.dir, 'DevToolsActivePort')
        for _ in range(300):
            if os.path.exists(f) and os.path.getsize(f):
                break
            time.sleep(0.1)
        self.port = open(f).read().split()[0]

    def tab(self):
        r = urllib.request.Request(f'http://127.0.0.1:{self.port}/json/new?about:blank', method='PUT')
        return Tab(json.load(urllib.request.urlopen(r))['webSocketDebuggerUrl'])

    def close(self):
        try:
            u = json.load(urllib.request.urlopen(f'http://127.0.0.1:{self.port}/json/version'))['webSocketDebuggerUrl']
            w = websocket.create_connection(u)
            w.send(json.dumps({'id': 1, 'method': 'Browser.close'}))
            w.recv()
            w.close()
        except Exception:
            pass
        try:
            self.p.wait(10)
        except Exception:
            self.p.kill()
        for _ in range(20):
            shutil.rmtree(self.dir, ignore_errors=True)
            if not os.path.exists(self.dir):
                break
            time.sleep(0.2)


class Tab:
    # kind: page(ふつう) / worker(拡張機能の裏の台本) / browser(ブラウザそのもの。call だけ使える)
    def __init__(self, url, kind='page'):
        self.w = websocket.create_connection(url, enable_multithread=True)
        self.n = 0
        self.lock = threading.Lock()
        self.box = {}
        self.on = {}
        self.ctx = {}
        self.logs = []
        self.seen = []  # serve を通った住所
        threading.Thread(target=self._read, daemon=True).start()
        if kind == 'worker':
            self.call('Runtime.enable')
        if kind != 'page':
            return
        for m in ('Page.enable', 'Runtime.enable', 'Log.enable'):
            self.call(m)
        self.frame = self.call('Page.getFrameTree')['frameTree']['frame']['id']

    def _read(self):
        while True:
            try:
                r = json.loads(self.w.recv())
            except Exception:
                return
            if 'id' in r:
                b = self.box.pop(r['id'], None)
                if b:
                    b.put(r)
                continue
            m, p = r.get('method'), r.get('params', {})
            if m == 'Runtime.exceptionThrown':
                d = p['exceptionDetails']
                self.logs.append('例外: ' + (d.get('exception', {}).get('description') or d.get('text', '')))
            elif m == 'Runtime.consoleAPICalled' and p['type'] == 'error':
                self.logs.append('console.error: ' + ' '.join(str(x.get('value', x.get('description', ''))) for x in p['args']))
            elif m == 'Log.entryAdded' and p['entry']['level'] == 'error':
                self.logs.append('log: ' + p['entry']['text'] + ' ' + p['entry'].get('url', ''))
            elif m == 'Runtime.executionContextCreated':
                c = p['context']
                a = c.get('auxData', {})
                if a.get('frameId') == getattr(self, 'frame', a.get('frameId')):
                    self.ctx['main' if a.get('isDefault') else c.get('name', '')] = c['id']
            elif m == 'Runtime.executionContextsCleared':
                self.ctx = {}
            f = self.on.get(m)
            if f:
                threading.Thread(target=f, args=(p,), daemon=True).start()

    def call(self, method, **a):
        q = queue.Queue()
        with self.lock:
            self.n += 1
            i = self.n
            self.box[i] = q
        self.w.send(json.dumps({'id': i, 'method': method, 'params': a}))
        r = q.get(timeout=90)
        if 'error' in r:
            raise RuntimeError(method + ': ' + r['error'].get('message', ''))
        return r['result']

    def size(self, w, h, notch=0):
        self.call('Emulation.setDeviceMetricsOverride', width=w, height=h, deviceScaleFactor=2, mobile=True)
        self.call('Emulation.setTouchEmulationEnabled', enabled=True, maxTouchPoints=5)
        if notch:
            i = {'left': notch, 'right': notch, 'bottom': 21, 'top': 0} if w > h else {'top': notch, 'bottom': 34, 'left': 0, 'right': 0}
            self.call('Emulation.setSafeAreaInsetsOverride', insets=i)

    def ua(self, s, platform=''):
        self.call('Emulation.setUserAgentOverride', userAgent=s, acceptLanguage='ja-JP,ja;q=0.9', platform=platform)

    # 台本を差し込む。world を渡すと、ページからは見えない別の世界で動く
    def inject(self, src, world=None):
        self.call('Page.addScriptToEvaluateOnNewDocument', source=src, **({'worldName': world} if world else {}))

    def serve(self, rules, patterns=('*',)):
        def paused(p):
            try:
                answer(p)
            except RuntimeError as e:
                if 'InterceptionId' not in str(e):  # ページが先に移って、取り消された頼み
                    raise

        def answer(p):
            u = p['request']['url']
            self.seen.append(u)
            for pat, f in rules:
                if re.search(pat, u):
                    r = f(u, p['request'])
                    if r is None:
                        break
                    st, head, body = r
                    if isinstance(body, str):
                        body = body.encode('utf-8')
                    self.call('Fetch.fulfillRequest', requestId=p['requestId'], responseCode=st, responseHeaders=[{'name': k, 'value': v} for k, v in head.items()], body=base64.b64encode(body).decode())
                    return
            self.call('Fetch.continueRequest', requestId=p['requestId'])

        self.on['Fetch.requestPaused'] = paused
        self.call('Fetch.enable', patterns=[{'urlPattern': x} for x in patterns])

    def go(self, url):
        self.call('Page.navigate', url=url)

    def js(self, s, world=None):
        a = {}
        if world:
            for _ in range(100):
                if world in self.ctx:
                    break
                time.sleep(0.05)
            a['contextId'] = self.ctx[world]
        r = self.call('Runtime.evaluate', expression=s, returnByValue=True, awaitPromise=True, userGesture=True, **a)
        if 'exceptionDetails' in r:
            raise RuntimeError(r['exceptionDetails'].get('exception', {}).get('description', '') or r['exceptionDetails'].get('text', ''))
        return r['result'].get('value')

    # 式が真になるまで待つ。真になった値を返す(だめなら空)
    def until(self, s, sec=10, world=None, gap=0.1):
        end = time.time() + sec
        while True:
            try:
                v = self.js(s, world)
            except (RuntimeError, KeyError):
                v = None
            if v or time.time() > end:
                return v
            time.sleep(gap)

    def shot(self, path):
        with open(path, 'wb') as f:
            f.write(base64.b64decode(self.call('Page.captureScreenshot', format='png')['data']))
