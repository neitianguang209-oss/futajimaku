"""つなぎ役(3つのサービス)の試験。本物の住所に作りもののページを返し、台本を2つの世界に分けて差し込む。
  python -I test/sites.py            … 全部
  python -I test/sites.py netflix    … 名前に netflix を含むものだけ
"""
import io, json, os, re, struct, sys, time, traceback
from urllib.parse import urlsplit, parse_qs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'test'))
from edge import Browser  # noqa: E402

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', line_buffering=True)


def read(p):
    return io.open(os.path.join(ROOT, p), encoding='utf-8').read()


def wav(sec, hz=3000):
    n = sec * hz
    return b'RIFF' + struct.pack('<I', 36 + n) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 1, hz, hz, 1, 8) + b'data' + struct.pack('<I', n) + b'\x80' * n


LONG, SHORT = wav(640), wav(30)
NUM = 'zero one two three four five six seven eight nine ten eleven twelve'.split()


# 3秒に1つ。5つに1つは同じ文(時刻合わせで迷いやすい形)
def cues(lang, m):
    out = []
    for i in range(190):
        s = 3 * i + 0.5
        if lang == 'en':
            t = 'Yeah.' if i % 5 == 4 else f'This is line {i} of story {m}.'
        else:
            t = 'うん' if i % 5 == 4 else f'{m}話の{i}行目です'
        out.append((s, s + 2.6, t))
    return out


def clock(t, sep='.'):
    return '%02d:%02d:%02d%s%03d' % (t // 3600, t // 60 % 60, t % 60, sep, round(t % 1 * 1000))


def vtt(cs):
    return 'WEBVTT\n\nNOTE Profile: webvtt-lssdh-ios8\n\n' + '\n'.join(f'{i + 1}\n{clock(s)} --> {clock(e)} position:50.00%,middle align:middle size:80.00% line:84.67% \n<c.bg_transparent>{t}</c.bg_transparent>\n' for i, (s, e, t) in enumerate(cs))


def ttml(cs, lang):
    return f'<?xml version="1.0" encoding="UTF-8"?><tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:timeBase="media" xml:lang="{lang}"><body><div>' + ''.join(f'<p begin="{clock(s)}" end="{clock(e)}">{t}</p>' for s, e, t in cs) + '</div></body></tt>'


def media(data):
    def f(u, r):
        h = {k.lower(): v for k, v in r['headers'].items()}
        m = re.match(r'bytes=(\d+)-(\d*)', h.get('range', ''))
        head = {'content-type': 'audio/wav', 'accept-ranges': 'bytes'}
        if not m:
            return 200, head, data
        a = int(m.group(1))
        z = min(int(m.group(2) or len(data) - 1), len(data) - 1)
        return 206, {**head, 'content-range': f'bytes {a}-{z}/{len(data)}'}, data[a:z + 1]
    return f


HTML = {'content-type': 'text/html; charset=utf-8'}
CORS = {'access-control-allow-origin': '*', 'content-type': 'text/plain; charset=utf-8'}
fails = {}  # 住所に含まれる字 → わざと返す失敗の番号


def nf_sub(u, r):
    for k, v in fails.items():
        if k in u:
            return v, CORS, ''
    m, tid, form = parse_qs(urlsplit(u).query)['t'][0].split('.', 2)
    lang = tid.split(';')[2]
    cs = cues(lang, int(m) % 10)
    return 200, CORS, vtt(cs) if form.startswith('webvtt') else ttml(cs, lang)


def pv_res(u, r):
    q = {k: v[0] for k, v in parse_qs(urlsplit(u).query).items()}
    if r['method'] == 'OPTIONS':
        return 200, {'access-control-allow-origin': 'https://www.amazon.co.jp', 'access-control-allow-headers': 'content-type', 'access-control-allow-credentials': 'true'}, ''
    b = json.loads(r.get('postData') or '{}')
    n = q['titleId'][-1]
    f = lambda l, x='': f'https://cf-timedtext.aux.pv-cdn.net/{n}/{l}{x}.ttml2'
    subs = [{'url': f('en-us', '-sdh'), 'languageCode': 'en-us', 'displayName': 'English [CC]', 'type': 'Sdh', 'subtype': 'Dialog', 'format': 'TTMLv2'},
            {'url': f('en-us'), 'languageCode': 'en-us', 'displayName': 'English', 'type': 'Subtitle', 'subtype': 'Dialog', 'format': 'TTMLv2'},
            {'url': f('ja-jp'), 'languageCode': 'ja-jp', 'displayName': '日本語', 'type': 'Subtitle', 'subtype': 'Dialog', 'format': 'TTMLv2'}]
    o = {'vodPlaybackUrls': {'result': {'playbackUrls': {'fullTitleDurationMs': 595000 if q.get('ads') else 640000, 'intraTitlePlaylist': [{'type': 'Main', 'defaultAudioTrackId': 'en-us_dialog_0', 'audioTracks': [
        {'audioTrackId': 'ja-jp_dialog_0', 'languageCode': 'ja-jp', 'displayName': '日本語', 'audioSubtype': 'dialog'},
        {'audioTrackId': 'en-us_dialog_0', 'languageCode': 'en-us', 'displayName': 'English', 'audioSubtype': 'dialog'},
        {'audioTrackId': 'en-us_descriptive_0', 'languageCode': 'en-us', 'displayName': 'English [Audio Description]', 'audioSubtype': 'descriptive'}]}]}}}}
    if b.get('timedTextUrlsRequest'):
        o['timedTextUrls'] = {'result': {'subtitleUrls': [] if q.get('nosub') else subs, 'forcedNarrativeUrls': []}}
    return 200, {'content-type': 'application/json', 'access-control-allow-origin': 'https://www.amazon.co.jp', 'access-control-allow-credentials': 'true'}, json.dumps(o)


def pv_sub(u, r):
    for k, v in fails.items():
        if k in u:
            return v, CORS, ''
    n, l = re.search(r'/(\d)/([a-z]+)', u).groups()
    return 200, CORS, ttml(cues(l, int(n)), l)


# 公式の出演者の一覧(X-Ray)。形は、公開されている取り出し道具の説明に合わせた
def pv_xray(u, r):
    man = lambda i, a, n: {'id': f'/name/nm{i}/{n}', 'item': {'blueprint': {'id': 'XrayPersonItem'}, 'textMap': {'PRIMARY': a, 'SECONDARY': n}}}
    o = {'page': {'sections': {'center': {'widgets': {'widgetList': [
        {'items': {'itemList': [man(1, 'Ann Actor', 'John'), man(2, 'Bob Actor', 'Dana'), {'id': '/music/1', 'item': {'textMap': {'PRIMARY': '曲'}}}]}},
        {'partitionedChangeList': [
            {'timeRange': {'startTime': 0, 'endTime': 30000}, 'initialItemIds': ['/name/nm1/John', '/music/1'], 'changesCollection': [{'changeType': 'AddItem', 'itemId': '/name/nm2/Dana', 'timePosition': 12000}]},
            {'timeRange': {'startTime': 30000, 'endTime': 640000}, 'initialItemIds': ['/name/nm2/Dana'], 'changesCollection': []}]}]}}}}}
    return 200, {'content-type': 'application/json', 'access-control-allow-origin': 'https://www.amazon.co.jp', 'access-control-allow-credentials': 'true'}, json.dumps(o)


def pv_cues(u, r):
    return 200, {'content-type': 'application/json'}, json.dumps(cues('en', int(u[-1])))


RULES = [
    (r'/fake/silence\.wav', media(LONG)),
    (r'/fake/short\.wav', media(SHORT)),
    (r'^https://www\.netflix\.com/', lambda u, r: (200, HTML, read('test/pages/netflix.html'))),
    (r'nflxvideo\.net/', nf_sub),
    (r'/fake/cues\.json', pv_cues),
    (r'GetVodPlaybackResources', pv_res),
    (r'/swift/page/xrayVOD', pv_xray),
    (r'cf-timedtext', pv_sub),
    (r'^https://www\.amazon\.co\.jp/', lambda u, r: (200, HTML, read('test/pages/prime.html'))),
    (r'^https?://', lambda u, r: (404, {}, '')),
]


class Case:
    def __init__(self, b, url, native=''):
        self.t = t = b.tab()
        self.ok = 0
        self.ng = []
        t.size(874, 402)
        t.serve(RULES)
        t.inject(read('app/hook.js'))
        t.inject(read('test/native.js') + '\n' + native + '\n' + read('app/view.js'), 'futa')
        t.go(url)

    def check(self, name, v, more=''):
        if v:
            self.ok += 1
        else:
            self.ng.append(name + ('  … ' + str(more) if more != '' else ''))

    def f(self, s):
        return self.t.js(s, 'futa')

    def wait(self, s, sec=12):
        return self.t.until(s, sec, 'futa')

    # 画面にいま出ている、上の段と下の段の字
    def shown(self):
        return json.loads(self.f("(() => { const c = FutaView.cur; if (!c || !c.ui) return '[null,null]'; const n = c.ui.now; return JSON.stringify([n.cur.a.map((i) => n.A[i].t).join('/'), n.cur.b.map((i) => n.B[i].t).join('/')]); })()"))

    def st(self):
        return json.loads(self.f("(() => { const c = FutaView.cur, V = FutaView; return JSON.stringify({ id: V.site.id(), ui: !!(c && c.ui), a: c && c.a && c.a.label, b: c && c.b && c.b.label, rest: !!(c && c.ui && c.ui.now.rest), cls: document.documentElement.className, clock: V.site.clock(), t: V.site.video() && V.site.video().currentTime, why: V.link.why, note: c && c.ui && c.ui.host.shadowRoot.querySelector('.note').textContent }); })()"))

    def page(self, s):
        return self.t.js(s)


READY = 'FutaView.cur && FutaView.cur.ui && FutaView.cur.a && FutaView.cur.b ? 1 : 0'


def netflix_futsuu(b):
    c = Case(b, 'https://www.netflix.com/browse')
    c.wait('FutaView.link ? 1 : 0')
    c.check('一覧の画面では何もしない', not c.st()['ui'])
    c.page("history.pushState({}, '', '/watch/81000001'); dispatchEvent(new PopStateEvent('popstate'))")
    c.check('再生が始まると自動で開き、字幕が2つ出る', c.wait(READY), c.st())
    s = c.st()
    c.check('上の段は、音の説明つきでない英語', s['a'] == '英語', s)
    c.check('下の段は日本語', s['b'] == '日本語', s)
    c.check('字幕の形式を1つ多く頼んだ', c.page("asked.every((p) => p.profiles.includes('webvtt-lssdh-ios8') && p.profiles.length === 8)"), c.page('JSON.stringify(asked)'))
    c.check('頼みの、ほかの所は変えない', c.page('asked[0].supportsPartialHydration === true && asked[0].viewableId === 81000001'))
    c.check('画面の字幕は変えずに読み込んだ', c.page("calls.some((x) => x[0] === 'hydrate') && !calls.some((x) => x[0] === 'text')"), c.page('JSON.stringify(calls)'))
    c.f("FutaView.site.seek(31)")
    c.wait("FutaView.site.video().currentTime > 30.5 ? 1 : 0")
    time.sleep(0.5)
    c.check('同じ時刻の英語と日本語が並ぶ', c.shown() == ['This is line 10 of story 1.', '1話の10行目です'], c.shown())
    c.check('移動はプレーヤーに頼む(動画の時刻を直接書かない)', c.page("calls.some((x) => x[0] === 'seek' && x[1] === 31000)"))
    c.check('もとの字幕は隠れる', c.page("getComputedStyle(document.querySelector('.player-timedtext')).visibility") == 'hidden')
    c.check('題と話の名前が取れる', c.f('JSON.stringify(FutaView.site.title())') and json.loads(c.f('JSON.stringify(FutaView.site.title())')) == {'title': '作りものの物語', 'part': 'シーズン1 第1話 はじまり', 'type': 'show'}, c.f('JSON.stringify(FutaView.site.title())'))
    c.check('横向きと画面の帯隠しを頼んだ', c.f("JSON.stringify(__named('screen').map((x) => x.body.on))") == '[true]')
    # 速さ
    c.f("FutaView.cur.ui.host.shadowRoot; FutaView.cur.ui.again()")
    time.sleep(0.4)
    c.check('もう一度: 文の頭へ', c.page("calls.filter((x) => x[0] === 'seek').length") == 2, c.page('JSON.stringify(calls.slice(-4))'))
    c.f('FutaView.cur.ui.again()')  # 続けて押したので1つ前の文
    time.sleep(1.4)
    c.f('FutaView.cur.ui.again(true)')
    time.sleep(0.3)
    c.check('「ゆっくり」を押すと、その文をゆっくり', c.page("calls.some((x) => x[0] === 'rate' && x[1] < 1)"), c.page('JSON.stringify(calls.slice(-4))'))
    # サイトのボタン
    c.page('site.skip(true)')
    time.sleep(0.9)
    c.check('イントロを飛ばすボタンが、こちらの画面にも出る', c.f("[...FutaView.cur.ui.host.shadowRoot.querySelectorAll('.extra button')].map((x) => x.textContent).join()") == 'イントロを飛ばす', c.f("FutaView.cur.ui.host.shadowRoot.querySelector('.extra') && FutaView.cur.ui.host.shadowRoot.querySelector('.extra').textContent"))
    c.f("[...FutaView.cur.ui.host.shadowRoot.querySelectorAll('.extra button')][0].click()")
    c.check('押すと、サイトのボタンが押される', c.page("calls.some((x) => x[0] === 'skip')"))
    c.page('site.skip(false)')
    c.page('site.still(true)')
    c.check('確認の窓が出たら引っ込む', c.wait('FutaView.cur.ui.now.rest ? 1 : 0', 3), c.st())
    c.check('引っ込んでいるあいだは、もとの字幕を見せる', 'futa-hide' not in c.st()['cls'], c.st())
    c.page('site.still(false)')
    c.check('答えると戻る', c.wait('FutaView.cur.ui.now.rest ? 0 : 1', 3), c.st())
    # 次の話
    c.page('site.next(81000002)')
    c.check('次の話でも、自動で字幕が2つ出る', c.wait("FutaView.cur && FutaView.cur.id === '81000002' && FutaView.cur.a && FutaView.cur.b ? 1 : 0"), c.st())
    c.f('FutaView.site.seek(31)')
    c.wait("FutaView.site.video().currentTime > 30.5 ? 1 : 0")
    time.sleep(0.5)
    c.check('次の話の字幕になっている', c.shown() == ['This is line 10 of story 2.', '2話の10行目です'], c.shown())
    c.check('続けて見ている間は、画面を縮めたり回したりしない', c.f("JSON.stringify(__named('screen').map((x) => x.body.on))") == '[true,true]', c.f("JSON.stringify(__named('screen').map((x) => x.body))"))
    c.f("[...FutaView.cur.ui.host.shadowRoot.querySelectorAll('.w')].pop().click()")
    c.wait("FutaView.cur.ui.host.shadowRoot.querySelector('.card.on') ? 1 : 0", 3)
    c.f("[...FutaView.cur.ui.host.shadowRoot.querySelectorAll('.card button')].find((x) => x.getAttribute('aria-label') === '保存').click()")
    time.sleep(0.4)
    x = json.loads(c.f("JSON.stringify((__named('cloud').map((x) => x.body).filter((x) => x.action === 'save')[0]) || {})"))
    # アプリを裏に回したとき。前に知らせてから15秒たっていなくても、いまの場所を覚える
    c.f("Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); delete document.hidden")
    w = json.loads(c.f("JSON.stringify(__named('watch').map((x) => x.body).pop() || {})"))
    c.check('裏に回すときに、いまの場所を覚える', w.get('video') == '81000002' and 30 <= w.get('t', 0) <= 36, w)
    c.check('保存する表現に、ホームから場面へ戻るための印が付く', [x.get('service'), x.get('video')] == ['netflix', '81000002'] and x.get('url', '').startswith('https://www.netflix.com/watch/81000002'), x)
    c.f('FutaView.leave()')
    time.sleep(0.8)
    c.check('閉じたことを知らせる', c.f("JSON.stringify(__named('screen').map((x) => x.body.on))") == '[true,true,false]', c.f("JSON.stringify(__named('screen').map((x) => x.body))"))
    c.check('戻ると、画面を閉じて、入る前のページへ', not c.st()['ui'] and c.page('location.pathname') == '/browse', c.page('location.href'))
    return c


def netflix_miowari(b):
    c = Case(b, 'https://www.netflix.com/watch/81000001')
    c.wait(READY)
    c.f('FutaView.site.seek(545)')
    c.wait('FutaView.site.video().currentTime > 544 ? 1 : 0')
    time.sleep(0.6)
    c.page('site.over(true)')
    c.wait('FutaView.cur.ui.now.rest ? 1 : 0', 3)
    x = json.loads(c.f("JSON.stringify(__named('watch').map((x) => x.body).pop() || {})"))
    c.check('見終わりの画面が出たら、最後まで見たことにする', x.get('t') == 590 and x.get('dur') == 590, x)
    c.page('site.next(81000002)')
    time.sleep(2)
    x = json.loads(c.f("JSON.stringify(__named('watch').map((x) => [x.body.video, x.body.t]))"))
    c.check('次の話へ移っても、見終わりのまま', [v for v in x if v[0] == '81000001'][-1] == ['81000001', 590], x)
    return c


def netflix_hiraki(b):
    # アプリが、止められた中身を開き直したとき(履歴で同じ作品が重なっている・本人が止めておいた作品だった)
    c = Case(b, 'https://www.netflix.com/browse', "__native.start.folds = 1; __native.start.rest = true;")
    c.wait('FutaView.link ? 1 : 0')
    c.page("location.assign('/watch/81000001')")
    c.wait(READY)
    c.page("location.assign('/watch/81000001?t=111')")
    time.sleep(1.2)
    c.wait(READY)
    c.check('止めておいた作品は、開き直しても止まったまま', c.wait('FutaView.site.video().paused ? 1 : 0', 4), c.st())
    time.sleep(1.5)
    c.check('そのあとも、ひとりでに流れださない', c.f('FutaView.site.video().paused'))
    c.f('FutaView.cur.ui.toggle()')
    c.check('押せば流れる', c.wait('FutaView.site.video().paused ? 0 : 1', 4))
    time.sleep(1)
    c.check('流したあとは、もう止めない', not c.f('FutaView.site.video().paused'))
    c.f("FutaView.site.seek(60)")
    c.wait("FutaView.site.video().currentTime > 59 ? 1 : 0")
    c.f("Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); delete document.hidden")
    w = json.loads(c.f("JSON.stringify(__named('watch').map((x) => x.body).pop() || {})"))
    c.check('流していたことを、アプリに知らせる', w.get('paused') is False, w)
    # 次の話へ移った瞬間は、住所だけ先に変わっている
    c.page('site.next(81000002)')
    c.wait("FutaView.cur && FutaView.cur.id === '81000002' && FutaView.cur.ui ? 1 : 0")
    w = json.loads(c.f("JSON.stringify(__named('watch').map((x) => x.body).pop() || {})"))
    c.check('前の話の場所に、次の話の住所を付けない', w.get('url', '').endswith('/watch/' + w.get('video', '?')), w)
    c.f('FutaView.leave()')
    time.sleep(1.2)
    c.check('「戻る」1回で、入る前のページへ', c.page('location.pathname') == '/browse', c.page('location.href'))
    return c


def netflix_osoi_idou(b):
    c = Case(b, 'https://www.netflix.com/watch/81000001?mode=slow')
    c.wait(READY)
    c.f('FutaView.cur.ui.seekTo ? 0 : FutaView.site.seek(31)')
    c.wait('FutaView.site.video().currentTime > 30.5 ? 1 : 0')
    time.sleep(0.5)
    c.f("(() => { const b = [...FutaView.cur.ui.host.shadowRoot.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === '次の文'); b.click(); setTimeout(() => b.click(), 250); })()")
    time.sleep(2.2)
    x = c.shown()
    c.check('移動に時間がかかっても、2回押せば2つ先の文へ', x[0] == 'This is line 12 of story 1.', [x, c.page('JSON.stringify(calls.filter((x) => x[0] === "seek"))')])
    return c


def press(c, label, n=1, gap=150):
    c.f("(() => { const b = [...FutaView.cur.ui.host.shadowRoot.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === '%s' || x.textContent === '%s'); for (let i = 0; i < %d; i++) setTimeout(() => b.click(), i * %d); })()" % (label, label, n, gap))


def netflix_renda(b):
    c = Case(b, 'https://www.netflix.com/watch/81000001?mode=slow')
    c.wait(READY)
    c.f('FutaView.site.seek(31)')
    c.wait('FutaView.site.video().currentTime > 30.5 ? 1 : 0')
    time.sleep(0.5)
    press(c, '次の文', 5, 250)  # 1つ目の移動が着いたあとも、続けて押している
    time.sleep(2.4)
    x = c.shown()
    c.check('続けて5回押したら、5つ先の文へ', x[0] == 'This is line 15 of story 1.', [x, c.page('JSON.stringify(calls.filter((x) => x[0] === "seek"))')])
    return c


def netflix_okureru_tsugi(b):
    c = Case(b, 'https://www.netflix.com/watch/81000001')
    c.wait(READY)
    c.page("history.pushState({}, '', '/watch/81000002'); setTimeout(() => { const f = history.pushState; history.pushState = () => {}; site.next(81000002); history.pushState = f; }, 1200)")
    time.sleep(5)
    c.wait(READY)
    c.f('FutaView.site.seek(31)')
    time.sleep(1.2)
    c.check('住所だけ先に変わっても、前の話の字幕を出さない', c.shown() == ['This is line 10 of story 2.', '2話の10行目です'], c.shown())
    return c


def netflix_muki(b):
    c = Case(b, 'https://www.netflix.com/watch/81000001')
    c.wait(READY)
    z = lambda: float(c.f("FutaView.cur.ui.host.style.getPropertyValue('--z') || 0"))
    c.t.size(980, 2131)
    c.f('FutaView.frame({ w: 402, h: 874, l: 0, r: 0, t: 62, b: 34 })')
    time.sleep(0.5)
    c.check('たて向き: 縮めて表示されるぶん、ボタンを大きく作る', abs(z() - 980 / 402) < 0.01, z())
    # 回した直後は、窓の幅が一瞬おかしな値になる(iPhone で実際に起きた)
    c.t.size(2130, 980)
    c.f('FutaView.frame({ w: 874, h: 402, l: 62, r: 62, t: 0, b: 21 })')
    time.sleep(0.1)
    c.t.size(980, 451)
    time.sleep(0.8)
    c.check('横に回したあと、大きさが合い直す', abs(z() - 980 / 874) < 0.01, z())
    x = json.loads(c.f("(() => { const r = FutaView.cur.ui.host.shadowRoot.querySelector('.again').getBoundingClientRect(); return JSON.stringify([r.left, r.bottom, r.width]); })()"))
    c.check('「もう一度」は、画面の中のちょうどよい大きさ', 0 < x[0] < 140 and x[1] < 451 and 50 < x[2] * 874 / 980 < 70, x)
    return c


def netflix_denpa(b):
    fails['nflxvideo'] = 503
    try:
        c = Case(b, 'https://www.netflix.com/watch/81000001')
        c.wait('FutaView.cur && FutaView.cur.ui ? 1 : 0')
        time.sleep(4)
        c.check('電波が無い間は、字幕が無いだけ', c.st()['ui'] and not c.st()['a'], c.st())
    finally:
        fails.clear()
    c.check('電波が戻れば、自分で取り直す', c.wait(READY, 20), c.st())
    return c


def netflix_nihongo_denpa(b):
    fails['T:2:0;1;ja'] = 503
    try:
        c = Case(b, 'https://www.netflix.com/watch/81000001')
        c.check('日本語だけ取れないあいだは、自動の訳でしのぐ', c.wait("FutaView.cur && FutaView.cur.b && FutaView.cur.b.id === 'yaku' ? 1 : 0", 9), c.st())
    finally:
        fails.clear()
    c.check('取れるようになったら、本物に替わる', c.wait("FutaView.cur.b && FutaView.cur.b.id !== 'yaku' ? 1 : 0", 20), c.st())
    time.sleep(3)
    c.check('そのあとも、本物のまま', c.st()['b'] == '日本語', c.st())
    return c


def netflix_kokoku(b):
    c = Case(b, 'https://www.netflix.com/watch/81000001?mode=ads')
    c.check('広告入りプランでも開く', c.wait(READY), c.st())
    c.f('FutaView.site.seek(31)')
    c.wait("FutaView.site.video().currentTime > 60 ? 1 : 0")
    time.sleep(0.6)
    c.check('広告の長さぶんずれた時刻を直して、正しい字幕が出る', c.shown() == ['This is line 10 of story 1.', '1話の10行目です'], [c.shown(), c.st()])
    c.f("FutaView.cur.ui.now && FutaView.site.rate(0.75)")
    c.page('site.adOn(true)')
    c.check('広告のあいだは引っ込む', c.wait('FutaView.cur.ui.now.rest ? 1 : 0', 3), c.st())
    c.check('広告のあいだの知らせ', '広告' in c.st()['note'], c.st())
    c.page('site.adOn(false)')
    c.check('広告が終わると戻る', c.wait('FutaView.cur.ui.now.rest ? 0 : 1', 3), c.st())
    return c


def netflix_yobi(b):
    c = Case(b, 'https://www.netflix.com/watch/81000001?mode=nohydrate')
    c.check('そっと読み込む道がだめでも、切り替えて取れる', c.wait(READY, 25), c.st())
    time.sleep(0.8)
    x = json.loads(c.page("JSON.stringify(calls.filter((x) => x[0] === 'text').map((x) => x[1]))"))
    c.check('切り替えたあと、もとの字幕に戻す', x and x[-1] == 'T:2:0;1;en;1;1;0;', x)
    return c


def netflix_saigo(b):
    c = Case(b, 'https://www.netflix.com/watch/81000001?mode=nohydrate,noswap')
    c.check('どの道もだめなときは、1回だけ開き直して全部もらう', c.wait(READY, 40), c.st())
    c.check('開き直したときだけ「全部ください」と頼む', c.page('asked[0].supportsPartialHydration') is False, c.page('JSON.stringify(asked)'))
    return c


def netflix_fukikae(b):
    c = Case(b, 'https://www.netflix.com/watch/81000001?mode=dub')
    c.check('吹替で始まっても開く', c.wait(READY, 15), c.st())
    c.check('もとの声に1回だけ戻す', c.page("JSON.stringify(calls.filter((x) => x[0] === 'audio'))") == '[["audio","A:2:1;2;en;0;1;"]]', c.page("JSON.stringify(calls.filter((x) => x[0] === 'audio'))"))
    return c


def netflix_nihongonashi(b):
    c = Case(b, 'https://www.netflix.com/watch/81000001?mode=noja')
    c.check('日本語字幕の無い作品は、訳を作って出す', c.wait("FutaView.cur && FutaView.cur.b && FutaView.cur.b.id === 'yaku' ? 1 : 0", 20), c.st())
    c.f('FutaView.site.seek(31)')
    time.sleep(1.5)
    c.check('訳が、同じ時刻の英語の下に出る', c.shown()[1].startswith('訳「'), c.shown())
    n = json.loads(c.f("JSON.stringify(__named('cloud').filter((x) => !x.body.to).map((x) => [x.body.action, x.body.lines.length, x.body.lang, x.body.title]))"))
    c.check('最初は少なく頼む(早く出すため)', n[0][0] == 'yaku' and n[0][1] <= 16 and n[0][2] == 'en' and n[0][3] == '作りものの物語', n[:3])
    return c


# AI が中身を理由に訳さなかった所は、空けたまま先へ進む
def netflix_nihongonashi_kotowari(b):
    pre = "globalThis.__y = []; __native.yaku = (b) => { if (b.to) return { items: [] }; __y.push(b.lines.join('|')); return { items: globalThis.__ok ? b.lines.map((t, i) => (i ? { i, ja: '訳' + t.slice(8, 15) } : null)).filter(Boolean) : [], no: 1 }; };"
    c = Case(b, 'https://www.netflix.com/watch/81000001?mode=noja', pre)
    toast = "(FutaView.cur.ui.host.shadowRoot.querySelector('.toast.on') || {}).textContent || ''"
    c.check('続けて断られたら、そう知らせる', c.wait('FutaView.cur && FutaView.cur.ui && /訳せませんでした/.test(' + toast + ') ? 1 : 0', 20), c.f(toast))
    time.sleep(2.5)
    y = json.loads(c.f('JSON.stringify(__y)'))
    c.check('同じ所はくり返さず先へ進み、3回でやめる', len(y) == 3 and len(set(y)) == 3, [x[:60] for x in y])
    c.check('英語の字幕は、そのまま', c.st()['a'] == '英語' and not c.st()['rest'], c.st())
    c.f('globalThis.__ok = 1; FutaView.cur.yaku.wait = 0; FutaView.site.seek(400)')
    c.check('また訳せるようになったら、その先から出す', c.wait("/^訳line/.test(FutaView.cur.ui.host.shadowRoot.querySelector('.line.b').textContent) ? 1 : 0", 12), c.shown())
    # YouTube には、サイトの粗い訳がある。AI が断った文では、それを消さずに残す
    c.f("FutaView.cur.yaku.rough = FutaView.cur.yaku.units.map((u, i) => ({ s: u.s, e: u.e, t: '粗い' + i })); FutaView.cur.yaku.wait = 0; FutaView.site.seek(480)")
    c.wait("(FutaView.cur.b.cues || []).some((x) => /^粗い/.test(x.t)) ? 1 : 0", 12)
    c.f('FutaView.site.seek(4)')
    c.check('AI が断った文には、サイトの粗い訳を残す', c.wait("/^粗い/.test(FutaView.cur.ui.host.shadowRoot.querySelector('.line.b').textContent) ? 1 : 0", 8), c.shown())
    return c


# 訳が時間切れで途中までしか返らない・読めない答えが続く・字幕をどけているあいだ
def netflix_nihongonashi_tochuu(b):
    pre = "globalThis.__y = []; __native.yaku = (b) => { if (b.to) return { items: [] }; __y.push(b.lines); const n = __y.length; if (globalThis.__bad) throw new Error('いまは AI につながりません'); return { items: b.lines.map((t, i) => ({ i, ja: '訳' + t.slice(8, 15) })).filter((x) => n > 1 || (x.i < 5 && x.i !== 2)) }; };"
    c = Case(b, 'https://www.netflix.com/watch/81000001?mode=noja', pre)
    c.wait('(globalThis.__y || []).length > 2 ? 1 : 0', 20)
    y = json.loads(c.f('JSON.stringify(__y)'))
    c.check('途中までしか返らなければ、残りをもう一度頼む', len(y[0]) == 16 and y[1] == y[0][5:], [len(x) for x in y])
    c.check('間の1つだけ抜けた文は、あきらめて先へ進む', y[0][2] not in y[1] and all(y[0][2] not in x for x in y[1:]), y[:2])
    at = json.loads(c.f("JSON.stringify([FutaView.cur.yaku.ja.slice(0, 16), FutaView.cur.yaku.units.length])"))
    c.check('残りの訳も入る', all(at[0][i].startswith('訳') for i in range(16) if i != 2) and at[0][2] == '\u200b', at)
    c.check('次からは、いつも同じ所で区切る(裏側の控えが使えるように)', len(y[2]) == 16, [len(x) for x in y])
    # 字幕をどけているあいだは、頼まない
    press(c, '設定')
    c.f("[...FutaView.cur.ui.host.shadowRoot.querySelectorAll('button')].find((x) => x.textContent === '字幕の画面をいったんどける').click()")
    c.wait('FutaView.cur.ui.now.rest ? 1 : 0', 4)
    time.sleep(1)
    k = c.f('__y.length')
    c.f('FutaView.site.seek(420)')
    time.sleep(2.5)
    c.check('字幕をどけているあいだは、AI に頼まない', c.f('FutaView.cur.ui.now.rest') and c.f('__y.length') == k, [k, c.f('__y.length')])
    c.f("globalThis.__bad = 1; FutaView.cur.ui.host.shadowRoot.querySelector('.note').click()")
    c.check('戻すと、また頼む', c.wait('!FutaView.cur.ui.now.rest && __y.length > ' + str(k) + ' ? 1 : 0', 8), c.f('__y.length'))
    for _ in range(4):
        time.sleep(0.8)
        c.f('FutaView.cur.yaku.wait = 0')
    y = json.loads(c.f('JSON.stringify(__y)'))[k:]
    c.check('読めない答えが3回続いた所は、飛ばして先へ進む', len(y) > 3 and y[0] == y[1] == y[2] and y[3] != y[0], [x[0][:30] for x in y])
    return c


# 日本の作品で、英語の字幕が無い → 日本語の字幕から英語を作って、上の段に出す
def netflix_anime(b):
    pre = "globalThis.__en = []; __native.yaku = (b) => { if (b.to !== 'en') return { items: [] }; __en.push(b); return new Promise((ok) => setTimeout(ok, 900, { items: b.lines.map((t, i) => ({ i, t: 'EN ' + t })) })); };"
    c = Case(b, 'https://www.netflix.com/watch/81000001?mode=anime,noen', pre)
    c.check('字幕2つの画面が開く(上は作った英語、下は日本語)', c.wait("FutaView.cur && FutaView.cur.a && FutaView.cur.a.id === 'yaku' && FutaView.cur.b ? 1 : 0", 20), c.st())
    c.f('FutaView.site.seek(31)')
    line = "FutaView.cur.ui.host.shadowRoot.querySelector('.line.%s').textContent"
    c.check('英語が、同じ時刻の日本語の上に出る', c.wait("/^EN /.test(" + line % 'a' + ") ? 1 : 0", 8), c.shown())
    x = c.shown()
    c.check('同じ行どうし', x[0] == 'EN ' + (x[1] or ''), x)
    n = json.loads(c.f("JSON.stringify(__en.map((x) => [x.action, x.to, x.lang, x.title, x.lines.length, x.lines.some((t) => /line/.test(t))]))"))
    c.check('頼み方: 日本語を40行まで', n and n[0][:4] == ['yaku', 'en', 'ja', '作りものの物語'] and 0 < n[0][4] <= 40 and not n[0][5], n)
    time.sleep(1.5)
    c.check('同じ所を2度頼まない', len({json.dumps(b['lines']) for b in json.loads(c.f('JSON.stringify(__en)'))}) == int(c.f('__en.length')), c.f('__en.length'))
    c.check('声は日本語のまま', not c.page("calls.some((x) => x[0] === 'audio' && /en/.test(x[1]))"), c.page('JSON.stringify(calls.slice(0, 8))'))
    c.check('やさしい英語・熟語は、作った英語には頼まない', c.f("__named('cloud').some((x) => x.body.to === 'idiom' || x.body.to === 'easy')") is False)
    return c


# 日本の作品に、はじめから英語の字幕がある → そのまま2つ出す。もとが英語の作品に英語の字幕だけ無いときは、勝手に作らない
def netflix_anime_eigo(b):
    c = Case(b, 'https://www.netflix.com/watch/81000001?mode=anime')
    c.check('英語の字幕があれば、それを使う', c.wait(READY, 20) and c.st()['a'].startswith('英語') and c.f("FutaView.cur.a.id !== 'yaku'"), c.st())
    c2 = Case(b, 'https://www.netflix.com/watch/81000001?mode=noen')
    c2.wait('FutaView.cur && FutaView.cur.ui && FutaView.cur.b ? 1 : 0', 20)
    time.sleep(1.5)
    c2.check('もとの声が英語なら、作らずに知らせる', c2.f('!FutaView.cur.a') is True and c2.f("!__named('cloud').some((x) => x.body.to === 'en')") is True, c2.st())
    c2.f("(() => { const r = FutaView.cur.ui.host.shadowRoot; [...r.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === '設定').click(); [...r.querySelectorAll('.set')].find((x) => /上の段/.test(x.textContent)).querySelectorAll('button')[0]; [...r.querySelectorAll('.panel button')].find((x) => x.textContent === '英語(自動の訳)').click(); })()")
    c2.check('設定で選ぶと、作る', c2.wait("__named('cloud').some((x) => x.body.to === 'en') ? 1 : 0", 8), c2.st())
    c2.ok += c.ok
    c2.ng += c.ng
    return c2


# 右の一覧を出すと、動画の絵が左へずれて、全部見える。閉じると戻る
def netflix_zure(b):
    c = Case(b, 'https://www.netflix.com/watch/81000001')
    c.wait(READY)
    time.sleep(0.6)
    press(c, '字幕の一覧')
    time.sleep(0.9)
    box = "(() => { const v = FutaView.site.video().getBoundingClientRect(), p = FutaView.cur.ui.host.shadowRoot.querySelector('.panel').getBoundingClientRect(); return JSON.stringify([v.left, v.top, v.right, v.bottom, p.left, p.right, innerWidth, innerHeight, FutaView.site.video().currentTime].map((x) => Math.round(x))); })()"
    x = json.loads(c.f(box))
    c.check('一覧が右の端まであって、動画はその左に全部入る', x[5] == x[6] and x[2] <= x[4] + 1 and x[0] >= -1 and x[1] >= -1 and x[3] <= x[7] + 1 and x[2] - x[0] > 300, x)
    # サイトが動画に自分で変形(まん中寄せなど)を掛けていても、下にずれて切れない
    press(c, '字幕の一覧')
    time.sleep(0.8)
    c.f("FutaView.site.video().style.transform = 'translate(4%, 12%) scale(1.05)'")
    press(c, '字幕の一覧')
    time.sleep(1)
    u = json.loads(c.f(box))
    c.check('サイトの変形があっても、動画は一覧の左に全部入る', u[2] <= u[4] + 1 and u[0] >= -1 and u[1] >= -1 and u[3] <= u[7] + 1 and u[2] - u[0] > 300, u)
    c.f("FutaView.site.video().style.transform = ''")
    c.f("FutaView.cur.ui.host.shadowRoot.querySelectorAll('.panel .row')[5].click()")
    time.sleep(1)
    y = json.loads(c.f(box))
    c.check('行を押すと、そこから流れる。一覧は出たまま', y[4] == x[4] and y[8] != x[8] and c.f('!FutaView.site.video().paused') is True, y)
    c.t.size(402, 874)
    time.sleep(1)
    z = json.loads(c.f(box))
    c.check('たてに持ちかえると、一覧は下に。動画はその上に全部入る', z[4] == 0 and z[2] <= z[6] + 1 and z[2] - z[0] > 300 and z[3] < z[7] * 0.5, z)
    c.t.size(874, 402)
    time.sleep(0.8)
    press(c, '字幕の一覧')
    time.sleep(0.8)
    w = json.loads(c.f("(() => { const v = FutaView.site.video().getBoundingClientRect(); return JSON.stringify([v.left, v.top, v.right, v.bottom, innerWidth, innerHeight, getComputedStyle(FutaView.site.video()).transform]); })()"))
    c.check('閉じると、画面いっぱいに戻る', w[2] - w[0] >= w[4] - 1 and w[6] == 'none', w)
    return c


# 熟語の線と、1文を調べる
def netflix_jukugo(b):
    pre = "__native.yaku = (b) => (b.to === 'idiom' ? { items: b.lines.map((t, i) => ({ i, t: 'is line', base: 'be line', mean: '行である' })) } : b.to === 'bun' ? { ja: '訳した文', parts: [{ t: 'is line', base: 'be line', mean: '行である', note: '' }], gram: 'つくり', ex: null } : { items: [] });"
    c = Case(b, 'https://www.netflix.com/watch/81000001', pre)
    c.wait(READY)
    c.f('FutaView.site.seek(31)')
    c.wait("FutaView.site.video().currentTime > 30.5 ? 1 : 0")
    time.sleep(0.4)
    c.check('字幕の熟語に線が付く', c.wait("[...FutaView.cur.ui.host.shadowRoot.querySelectorAll('.line.a .idm')].map((x) => x.textContent).join('') === 'is line' ? 1 : 0", 10), c.shown())
    press(c, '調べる')
    c.check('調べると、文の意味と熟語が出る', c.wait("/訳した文/.test(FutaView.cur.ui.host.shadowRoot.querySelector('.card').textContent) ? 1 : 0", 6), c.f("FutaView.cur.ui.host.shadowRoot.querySelector('.card').textContent"))
    q = json.loads(c.f("JSON.stringify(__named('cloud').filter((x) => x.body.to === 'bun').map((x) => x.body))"))
    c.check('頼み方: 文・日本語・前後の文', len(q) == 1 and q[0]['action'] == 'yaku' and q[0]['line'] == 'This is line 10 of story 1.' and q[0]['ja'] == '1話の10行目です' and len(q[0]['before']) == 3 and len(q[0]['after']) == 1, q)
    c.check('調べているあいだは止まる', c.f('FutaView.site.video().paused') is True)
    return c


def netflix_erabu(b):
    c = Case(b, 'https://www.netflix.com/watch/81000001?mode=noja')
    c.wait("FutaView.cur && FutaView.cur.b && FutaView.cur.b.id === 'yaku' ? 1 : 0", 20)
    press(c, '設定')
    time.sleep(0.4)
    press(c, 'なし')
    time.sleep(0.4)
    c.check('「なし」を選んだら、訳も消える', c.st()['b'] is None, c.st())
    c.f('FutaView.site.seek(200)')
    time.sleep(6)
    c.check('先へ進んでも、訳は戻ってこない', c.st()['b'] is None and c.shown()[1] == '', [c.st(), c.shown()])
    press(c, '日本語(自動の訳)')
    c.check('「自動の訳」を選び直すと、また出る', c.wait("FutaView.cur.b && FutaView.cur.b.id === 'yaku' ? 1 : 0", 10), c.st())
    return c


def netflix_oboeru(b):
    pre = "__native.start = { prefs: { mode: 'a', size: 1.2, rate: 0.9 }, picks: { t: {}, o: { en: { a: { lang: 'en' }, b: 0 } } }, has: [] };"
    c = Case(b, 'https://www.netflix.com/watch/81000001', pre)
    c.check('前に「下の段なし」を選んでいたら、日本語は出さない', c.wait('FutaView.cur && FutaView.cur.ui && FutaView.cur.a ? 1 : 0', 15) and c.st()['b'] is None, c.st())
    c.check('前に決めた速さで始まる', c.page("calls.some((x) => x[0] === 'rate' && x[1] === 0.9)"), c.page('JSON.stringify(calls)'))
    c.f("(() => { const u = FutaView.cur.ui; u.toggle(); u.toggle(); })()")
    c.f("(() => { const L = FutaView.site.tracks(); const s = FutaView.cur.ui.host.shadowRoot; })()")
    return c


def netflix_kowareta(b):
    fails['T:2:0;1;ja;0;0;0;'] = 403
    try:
        c = Case(b, 'https://www.netflix.com/watch/81000001')
        c.check('ふつうの日本語が取れないときは、音の説明つきの日本語を使う', c.wait(READY, 25) and c.st()['b'] == '日本語 (CC)', c.st())
    finally:
        fails.clear()
    return c


# だれのセリフかを、交互に2人で答える。はじめの1回は「まだ考えている」
WHO = """
globalThis.__who = [];
__native.who = (b) => {
  __who.push(b);
  if (b.step === 'cast') return __who.filter((x) => x.step === 'cast').length === 1 ? { wait: 1 } : { cast: [{ n: 1, name: 'ジョン', full: 'John', who: '町の刑事', tags: [] }, { n: 2, name: 'デイナ', full: 'Dana', who: '相棒', tags: [] }] };
  const n = [];
  for (let i = b.from; i < b.upto; i++) n.push(i === 11 ? 0 : i === 12 ? '店員' : (i % 2) + 1);
  return { from: b.from, to: b.upto, n, sure: n.map((x, i) => (b.from + i === 13 ? '0' : '1')).join('') };
};
"""
LINE = "FutaView.cur.ui.host.shadowRoot.querySelector('.line.a').textContent"


# 名前の答えを待っているあいだに、先へ飛ばした
def netflix_dare_tobasu(b):
    pre = "globalThis.__who = []; __native.who = (b) => { __who.push(b); if (b.step === 'cast') { FutaView.cur.who.cuts = [0, 40, 80, 130, 190]; return { cast: [{ n: 1, name: 'ジョン', full: 'John', who: '', tags: [] }, { n: 2, name: 'デイナ', full: 'Dana', who: '', tags: [] }] }; } return new Promise(() => {}); };"
    c = Case(b, 'https://www.netflix.com/watch/81000001', pre)
    at = "JSON.stringify(__who.filter((x) => x.step === 'lines').map((x) => x.from))"
    c.wait("(globalThis.__who || []).filter((x) => x.step === 'lines').length > 1 ? 1 : 0", 15)
    time.sleep(1.5)
    c.check('はじめは2つまで頼む', json.loads(c.f(at)) == [0, 40], c.f(at))
    c.f('FutaView.site.seek(480)')
    time.sleep(2)
    c.check('先へ飛ばしたら、前の答えを待たずに、いまの所を頼む', json.loads(c.f(at)) == [0, 40, 130], c.f(at))
    c.f('FutaView.site.seek(300)')
    time.sleep(1.5)
    c.check('それより多くは、いちどに頼まない', len(json.loads(c.f(at))) == 3, c.f(at))
    return c


def netflix_dare(b):
    c = Case(b, 'https://www.netflix.com/watch/81000001', WHO)
    c.wait(READY)
    c.check('一覧と、いま見ている所の話し手を頼む', c.wait("FutaView.cur.who && FutaView.cur.who.got[0] && FutaView.cur.who.got[1] ? 1 : 0", 15), c.f('JSON.stringify(__who.map((x) => [x.step, x.from, x.upto]))'))
    q = json.loads(c.f('JSON.stringify(__who)'))
    c.check('考え中なら聞き直し、行は短い区切りから', [[x['step'], x.get('from'), x.get('upto')] for x in q] == [['cast', None, None]] * 2 + [['lines', 0, 60], ['lines', 60, 190]], [[x['step'], x.get('from'), x.get('upto')] for x in q])
    a = q[0]
    c.check('台本の全部に番号と日本語を付けて渡す', a['text'].startswith('0 This is line 0 of story 1. | 1話の0行目です\n1 This is line 1') and a['text'].count('\n') == 189 and a['n'] == 190, a['text'][:200])
    c.check('作品と、控えの名前', [a['title'], a['part'], a['lang'], a['action'], bool(re.match(r'^netflix-[0-9a-z]{16,26}$', a['id']))] == ['作りものの物語', 'シーズン1 第1話 はじまり', 'en', 'yaku', True], a['id'])
    c.check('続きの区切りには、直前の流れを名前つきで', q[-1]['text'].startswith('60 ') and 'This is line 59 of story 1.' not in q[-1]['text'] and q[-1]['before'].count('\n') == 19 and q[-1]['after'] == '', [q[-1]['before'][:120], q[-1]['text'][:60]])
    out = []
    for t in (28, 31, 34, 37, 40):
        c.f('FutaView.site.seek(%d)' % t)
        c.wait('FutaView.site.video().currentTime > %f ? 1 : 0' % (t - 0.5))
        time.sleep(0.4)
        out.append(c.f(LINE))
    c.check('セリフの左に名前が出る', out == ['（デイナ）Yeah.', '（ジョン）This is line 10 of story 1.', 'This is line 11 of story 1.', '（店員）This is line 12 of story 1.', '（デイナ？）This is line 13 of story 1.'], out)
    press(c, '設定')
    time.sleep(0.3)
    c.check('いまの様子', 'まちがうこともあります' in c.f("[...FutaView.cur.ui.host.shadowRoot.querySelectorAll('.set')].find((x) => /だれのセリフか/.test(x.textContent)).textContent"))
    press(c, '出さない')
    time.sleep(0.4)
    c.check('出さないようにできる', c.f(LINE) == 'This is line 13 of story 1.' and c.f("__named('keep').pop().body.value.who") is False, c.f(LINE))
    press(c, '出す')
    time.sleep(0.4)
    c.check('また出すときは、頼み直さない', c.f(LINE) == '（デイナ？）This is line 13 of story 1.' and c.f('__who.length') == 4, [c.f(LINE), c.f('__who.length')])
    d = json.loads(c.f('FutaView.diag().then((x) => JSON.stringify(x.名前))'))
    c.check('しらべるにも出る', d == {'セリフ': 190, '人': 2, '付いた数': 189, '様子': 'よい'}, d)
    c.page('site.next(81000002)')
    c.wait("FutaView.cur && FutaView.cur.id === '81000002' && FutaView.cur.who && FutaView.cur.who.got[0] ? 1 : 0", 20)
    x = json.loads(c.f('JSON.stringify([...new Set(__who.map((x) => x.id))])'))
    c.check('次の話は、別の台本として頼む', len(x) == 2, x)
    return c


def netflix_dare_dame(b):
    pre = """
globalThis.__n = 0;
__native.who = (b) => { __n++; if (__n === 1) return { later: 7200 }; throw new Error('AI が混み合っています'); };
"""
    c = Case(b, 'https://www.netflix.com/watch/81000001', pre)
    c.wait(READY)
    c.wait('__n ? 1 : 0', 15)
    time.sleep(1)
    c.check('今日の分が無いときは、しばらく頼まない', c.f('__n') == 1, c.f('__n'))
    press(c, '設定')
    time.sleep(0.3)
    c.check('いつごろ出るかを伝える', '今日の分を使い切りました' in c.f("FutaView.cur.ui.host.shadowRoot.querySelector('.panel').textContent"))
    c.f('FutaView.cur.who.wait = 0')
    c.wait('__n > 1 ? 1 : 0', 4)
    time.sleep(0.5)
    c.check('名前がだめでも、字幕はそのまま', c.st()['a'] == '英語' and c.st()['b'] == '日本語' and not c.st()['rest'], c.st())
    c.f('FutaView.cur.who.fail = 5; FutaView.cur.who.wait = 0')
    c.check('続けてだめなら、記録する', c.wait("__named('log').some((x) => x.body.kind === '名前が出ない') ? 1 : 0", 6), c.f("JSON.stringify(__named('log').map((x) => x.body.kind))"))
    n = c.f('__n')
    time.sleep(1.5)
    c.check('そのあとは、10分おき', c.f('__n') == n and c.f('FutaView.cur.who.wait - performance.now()') > 590000, [n, c.f('__n'), c.f('FutaView.cur.who.wait - performance.now()')])
    c.f(WHO.replace('globalThis.__who = [];', 'globalThis.__who = [0];') + '; FutaView.cur.who.wait = 0')
    c.check('それでもあきらめず、つながれば名前が出る', c.wait('/^（/.test(' + LINE + ') ? 1 : 0', 8), c.f(LINE))
    return c


def tip(c, title='だれのセリフか'):
    return c.f("([...FutaView.cur.ui.host.shadowRoot.querySelectorAll('.set')].find((x) => x.querySelector('h4').textContent === '%s') || {}).textContent" % title)


# 名前を頼んでいる最中に、電波が切れる
def netflix_dare_denpa(b):
    pre = WHO + """
const good = __native.who;
globalThis.__cut = { why: '', n: 0 };
__native.who = (b) => { if (!__cut.why) return good(b); __cut.n++; throw new Error(__cut.why); };
"""
    c = Case(b, 'https://www.netflix.com/watch/81000001', pre + "__cut.why = 'つながりませんでした';")
    c.wait(READY)
    c.wait('__cut.n ? 1 : 0', 15)
    for _ in range(9):  # 15秒おきに頼み直す所を、早回しで
        c.f('FutaView.cur.who.wait = 0')
        n = c.f('__cut.n')
        c.wait('__cut.n > %d ? 1 : 0' % n, 6)
    time.sleep(0.3)
    x = json.loads(c.f('JSON.stringify([FutaView.cur.who.fail, FutaView.cur.who.off, __cut.n])'))
    c.check('電波が切れているだけなら、何度でも頼み直す', x[:2] == [0, ''] and x[2] >= 10, x)
    press(c, '設定')
    time.sleep(0.3)
    c.check('設定に、電波が届いていないと書く', '電波が届いていません' in tip(c), tip(c))
    c.f("__cut.why = 'ホーム画面で合言葉を1回入れると使えます'; FutaView.cur.who.wait = 0")
    c.check('合言葉が無いときは、そう書く(開いたままの設定も変わる)', c.wait("/名前を出すには合言葉が要ります/.test(FutaView.cur.ui.host.shadowRoot.querySelector('.panel.on').textContent) ? 1 : 0", 6), tip(c))
    c.f("__cut.why = 'AI が混み合っています'; FutaView.cur.who.wait = 0")
    c.check('混んでいるときは、そう書く', c.wait("/混み合っています/.test(FutaView.cur.ui.host.shadowRoot.querySelector('.panel.on').textContent) ? 1 : 0", 6), tip(c))
    c.f("__cut.why = ''; FutaView.cur.who.wait = 0")
    c.check('つながったら、名前が出る', c.wait('/^（/.test(' + LINE + ') ? 1 : 0', 12), c.f(LINE))
    c.f("FutaView.cur.who.until = Date.now() + 86400000")
    c.f('FutaView.cur.ui.fresh()')
    c.check('夜に使い切ったときは、あしたと書く', re.search(r'今日の分を使い切りました。あしたの\d+時すぎから', tip(c)), tip(c))
    return c


# 途中から見る。前の所は、控えがあるときだけもらう(AI には頼まない)
def netflix_dare_tochu(b):
    pre = WHO + """
const good = __native.who;
__native.who = (b) => {
  if (b.step === 'cast') { __who.push(b); return { sig: 'shirushi', cast: good({ ...b, step: 'cast', again: __who.push(b) }).cast }; }
  if (b.peek && b.from) { __who.push(b); return { none: 1 }; }
  return good(b);
};
__native.start = { prefs: {}, picks: null, has: [] };
"""
    c = Case(b, 'https://www.netflix.com/watch/81000001', pre)
    c.wait('FutaView.site && FutaView.site.video() && FutaView.site.video().readyState > 1 ? 1 : 0')
    c.f('FutaView.site.seek(400)')
    c.wait(READY)
    c.wait('FutaView.cur.who && FutaView.cur.who.got[0] ? 1 : 0', 20)
    time.sleep(1.5)
    q = [x for x in json.loads(c.f('JSON.stringify(__who)')) if x['step'] == 'lines']
    c.check('いまの所は AI に頼み、前の所は控えだけをのぞく', sorted([x['from'], x['upto'], x.get('peek', 0), x['sig']] for x in q) == [[0, 60, 1, 'shirushi'], [60, 190, 0, 'shirushi']], [[x['from'], x['upto'], x.get('peek'), x.get('sig')] for x in q])
    c.check('のぞくだけのときは、台本を送らない', [('text' in x) for x in q if x.get('peek')] == [False], '')
    n = c.f('__who.length')
    time.sleep(2)
    c.check('同じ所を、何度ものぞかない', c.f('__who.length') == n, [n, c.f('__who.length')])
    c.check('前の所で話した人も、名前が分かる', c.f("Object.keys(FutaView.cur.who.at).some((x) => +x.split('|')[0] < 60)"))
    return c


# 前の所をのぞくのに失敗しても、「控えが無い」とは決めない
def netflix_dare_nozoki(b):
    pre = WHO + """
const good = __native.who;
globalThis.__peek = 0;
__native.who = (b) => {
  if (!b.peek || b.from) return good(b);
  __peek++;
  if (__peek === 1) throw new Error('つながりませんでした');
  return __peek === 2 ? { later: 60 } : good(b);
};
"""
    c = Case(b, 'https://www.netflix.com/watch/81000001', pre)
    c.wait('FutaView.site && FutaView.site.video() && FutaView.site.video().readyState > 1 ? 1 : 0')
    c.f('FutaView.site.seek(400)')
    c.wait('globalThis.__peek ? 1 : 0', 25)
    time.sleep(2)
    c.check('失敗したら、間をあける', c.f('__peek') == 1 and 8000 < c.f('FutaView.cur.who.back - performance.now()') < 15000, [c.f('__peek'), c.f('FutaView.cur.who.back - performance.now()')])
    c.f('FutaView.cur.who.back = 0')
    c.wait('__peek > 1 ? 1 : 0', 6)
    time.sleep(1.5)
    c.check('続けて失敗したら、もっと間をあける', c.f('__peek') == 2 and 20000 < c.f('FutaView.cur.who.back - performance.now()') < 30000, [c.f('__peek'), c.f('FutaView.cur.who.back - performance.now()')])
    c.f('FutaView.cur.who.back = 0')
    c.check('つながれば、前の所の名前も届く', c.wait('FutaView.cur.who.got[0] ? 1 : 0', 6) and c.f('__peek') == 3, c.f('__peek'))
    return c


# 待っているあいだに、ほかの所の頼みで一覧が作り直された。前の一覧の番号を、新しい一覧の人に当てはめない
def netflix_dare_kumikae(b):
    pre = """
globalThis.__who = [];
const num = (b, k) => ({ from: b.from, to: b.upto, n: Array(b.upto - b.from).fill(k), sure: '1'.repeat(b.upto - b.from) });
__native.who = (b) => {
  __who.push([b.step, b.from, b.sig].join());
  const first = __who.filter((x) => /^cast/.test(x)).length === 1;
  if (b.step === 'cast') return { sig: first ? 'mae' : 'ato', cast: (first ? ['ジョン', 'デイナ', 'サム'] : ['サム', 'ジョン', 'デイナ']).map((name) => ({ name })) };
  if (b.sig !== 'mae') return num(b, 2);
  return b.from ? new Promise((ok) => setTimeout(ok, 400, { need: 'cast' })) : new Promise((ok) => (globalThis.__old = () => ok(num(b, 1))));
};
"""
    c = Case(b, 'https://www.netflix.com/watch/81000001', pre)
    c.wait(READY)
    c.wait("FutaView.cur.who && FutaView.cur.who.sig === 'ato' && FutaView.cur.who.got[1] ? 1 : 0", 20)
    c.f('__old()')
    c.wait('FutaView.cur.who.got[0] ? 1 : 0', 8)
    time.sleep(0.5)
    x = json.loads(c.f("JSON.stringify([[...new Set(Object.values(FutaView.cur.who.at).map((x) => FutaView.cur.who.cast[x.c - 1].name))], __who])"))
    c.check('前の一覧の番号は捨てて、新しい一覧で頼み直す', x[0] == ['ジョン'] and 'lines,0,ato' in x[1], x)
    return c


# 名前がまだ出ないわけを、見ている画面でも知らせる(設定を開かなくても分かるように)
def netflix_dare_shirase(b):
    c = Case(b, 'https://www.netflix.com/watch/81000001', "__native.who = (b) => new Promise((ok) => setTimeout(ok, 7000, { later: 7200 }));")
    c.wait(READY)
    now = "(FutaView.cur.ui.host.shadowRoot.querySelector('.toast.on') || {}).textContent || ''"
    c.check('はじめは、単語の案内', c.wait('/英語の字幕の単語を押すと/.test(' + now + ') ? 1 : 0', 8), c.f(now))
    c.check('AI が読んでいるあいだは、待てば出ると知らせる', c.wait('/読み終わると出ます/.test(' + now + ') ? 1 : 0', 12), c.f(now))
    c.check('今日の分が無いときは、いつ出るかを知らせる', c.wait('/いま出せません.*今日の分を使い切りました.*時すぎ/.test(' + now + ') ? 1 : 0', 12), c.f(now))
    c.check('同じ知らせは1回だけ', not c.wait('/（名前）/.test(' + now + ') ? 0 : 1', 8) or not c.wait('/（名前）/.test(' + now + ') ? 1 : 0', 3), c.f(now))
    return c


# AI が中身を理由に断った作品
def netflix_dare_kotowari(b):
    c = Case(b, 'https://www.netflix.com/watch/81000001', "globalThis.__n = 0; __native.who = (b) => (__n++, { later: 10000, no: 1 });")
    c.wait(READY)
    c.wait('__n ? 1 : 0', 15)
    time.sleep(1.5)
    press(c, '設定')
    time.sleep(0.3)
    c.check('「使い切った」ではなく、読めなかったと書く。頼むのは1回だけ', 'AI(Gemini)が読めませんでした' in tip(c) and '使い切り' not in tip(c) and c.f('__n') == 1, [tip(c), c.f('__n')])
    press(c, '閉じる')
    c.f(WHO + '; FutaView.cur.who.wait = 0')
    c.check('時間をおいて読めたら、名前が出る', c.wait('/^（/.test(' + LINE + ') ? 1 : 0', 12), c.f(LINE))
    press(c, '設定')
    time.sleep(0.3)
    c.check('わけも消える', '読めませんでした' not in tip(c), tip(c))
    return c


# いまの所だけ、だれのセリフかを当てられなかったとき
def netflix_dare_nashi(b):
    c = Case(b, 'https://www.netflix.com/watch/81000001', WHO + "const good = __native.who; __native.who = (b) => { const r = good(b); if (r.n && !b.from) { r.n = r.n.map(() => 0); r.sure = r.sure.replace(/1/g, '0'); } return r; };")
    c.wait(READY)
    c.wait("FutaView.cur.who && FutaView.cur.who.got[0] && FutaView.cur.who.got[1] ? 1 : 0", 15)
    press(c, '設定')
    time.sleep(0.3)
    c.check('当てられなかったと書く。同じ所を頼み直さない', 'いまの所は、だれのセリフかを AI(Gemini)が当てられませんでした' in tip(c) and c.f("__who.filter((x) => x.step === 'lines' && !x.from).length") == 1, tip(c))
    press(c, '閉じる')
    c.f('FutaView.site.seek(400)')
    c.check('ほかの所では、名前が出る', c.wait('/^（/.test(' + LINE + ') ? 1 : 0', 8), c.f(LINE))
    return c


# 話す人が1人だけの作品・裏側の一覧が消えつづけるとき
def netflix_dare_hitori(b):
    pre = """
globalThis.__n = 0;
__native.who = (b) => { __n++; return globalThis.__need ? (b.step === 'cast' ? { sig: 'x', cast: [{ name: 'ア' }, { name: 'イ' }] } : { need: 'cast' }) : { sig: 'x', cast: [{ name: 'アリ' }] }; };
"""
    c = Case(b, 'https://www.netflix.com/watch/81000001', pre)
    c.wait(READY)
    c.wait("FutaView.cur.who && FutaView.cur.who.off ? 1 : 0", 15)
    time.sleep(1.5)
    c.check('1人だけなら、名前は出さず、頼むのも1回だけ', c.f('__n') == 1 and not c.f(LINE).startswith('（'), [c.f('__n'), c.f(LINE)])
    press(c, '設定')
    time.sleep(0.3)
    c.check('わけを書く', '話す人が1人の作品' in tip(c), tip(c))
    press(c, '閉じる')
    c.f('__need = 1; __n = 0')
    c.page('site.next(81000002)')
    c.wait("FutaView.cur && FutaView.cur.id === '81000002' && FutaView.cur.who && FutaView.cur.who.off ? 1 : 0", 20)
    time.sleep(1.5)
    c.check('一覧が消えつづけるときは、少しでやめる', c.f('FutaView.cur.who.off') == 'bad' and c.f('__n') <= 15, [c.f('FutaView.cur.who.off'), c.f('__n')])
    c.check('字幕はそのまま', c.st()['a'] == '英語' and c.st()['b'] == '日本語', c.st())
    return c


# 日本語の字幕がおくれるときは、そろうまで名前を頼まない(無いまま頼むと、呼び名が字幕と食いちがう)
def netflix_dare_matsu(b):
    fails['T:2:0;1;ja'] = 503
    try:
        c = Case(b, 'https://www.netflix.com/watch/81000001', WHO)
        c.wait("FutaView.cur && FutaView.cur.b && FutaView.cur.b.id === 'yaku' ? 1 : 0", 9)
        time.sleep(4)
        c.check('自動の訳でしのいでいる間は、頼まない', c.f('__who.length') == 0, c.f('JSON.stringify(__who.map((x) => x.step))'))
        press(c, '設定')
        time.sleep(0.3)
        c.check('設定には、読んでいる所と書く', '台本を読んでいます' in tip(c), tip(c))
    finally:
        fails.clear()
    c.wait('__who.length ? 1 : 0', 30)
    q = json.loads(c.f('JSON.stringify(__who[0] || {})'))
    c.check('本物の日本語が届いたら、添えて頼む', q.get('ja') == 1 and ' | 1話の0行目です' in q.get('text', ''), [q.get('ja'), q.get('text', '')[:80]])
    return c


def netflix_yasashii(b):
    pre = """
__native.start = { prefs: { easy: 2, who: false }, picks: null, has: [] };
globalThis.__easy = [];
__native.easy = (b) => (__easy.push(b), { items: b.lines.map((t, i) => (/line 1[01] /.test(t) ? { i, t: 'Easy ' + /line (\\d+)/.exec(t)[1] + '.' } : null)).filter(Boolean) });
"""
    c = Case(b, 'https://www.netflix.com/watch/81000001', pre)
    c.wait(READY)
    c.wait('FutaView.cur.easy ? 1 : 0', 8)
    c.wait('FutaView.cur.easy.got[0] ? 1 : 0', 8)
    q = json.loads(c.f('JSON.stringify(__easy)'))
    c.check('40文ずつ、選んだむずかしさで頼む', [q[0]['level'], q[0]['lang'], len(q[0]['lines']), q[0]['lines'][0], q[0]['title']] == [2, 'en', 40, 'This is line 0 of story 1.', '作りものの物語'], q[0])
    c.f('FutaView.site.seek(31)')
    c.wait('FutaView.site.video().currentTime > 30.5 ? 1 : 0')
    time.sleep(0.5)
    c.check('やさしい言い方が出る', c.f(LINE) == 'Easy 10.元', c.f(LINE))
    c.check('少し先の分も頼んでおく', c.wait('FutaView.cur.easy.got[1] ? 1 : 0', 6) and c.f('__easy.length') == 2, c.f('__easy.length'))
    press(c, '設定')
    time.sleep(0.3)
    press(c, 'そのまま')
    time.sleep(0.5)
    c.check('「そのまま」で戻る', c.f(LINE) == 'This is line 10 of story 1.', c.f(LINE))
    press(c, '高校くらい')
    c.check('ほかのむずかしさは、頼み直す', c.wait('__easy.some((x) => x.level === 1) ? 1 : 0', 5), c.f('JSON.stringify(__easy.map((x) => x.level))'))
    time.sleep(0.6)
    c.check('名前を出さない人には、頼まない', c.f("__named('cloud').some((x) => x.body.to === 'who')") is False)
    # いまの様子
    c.f("globalThis.__go = null; __native.easy = (b) => new Promise((ok, ng) => (__go = [ok, ng]))")
    press(c, '中学くらい')
    c.wait('__go ? 1 : 0', 5)
    c.f('FutaView.cur.ui.fresh()')
    c.check('作っている間は、設定にそう書く', tip(c, '英語のむずかしさ').endswith('いま AI(Gemini)が作っています。'), tip(c, '英語のむずかしさ'))
    c.f('__go[0]({ items: [] })')
    c.check('直す所が無ければ、そう書く', c.wait("/直すほどむずかしいセリフがありません/.test(FutaView.cur.ui.host.shadowRoot.querySelector('.panel.on').textContent) ? 1 : 0", 3), tip(c, '英語のむずかしさ'))
    press(c, 'そのまま')
    c.f("__native.easy = () => { throw new Error('合言葉が古くなっています。ホーム画面で入れ直してください'); }")
    press(c, '高校くらい')
    c.check('合言葉が要るときは、そう書く', c.wait("/やさしい英語を出すには合言葉が要ります/.test(FutaView.cur.ui.host.shadowRoot.querySelector('.panel.on').textContent) ? 1 : 0", 5), tip(c, '英語のむずかしさ'))
    return c


def prime_dare(b):
    c = Case(b, 'https://www.amazon.co.jp/gp/video/detail/B0FAKE0001/?mode=xray', WHO)
    c.wait('FutaView.link ? 1 : 0')
    c.page("document.getElementById('go').click()")
    c.check('出演者の一覧をのぞいても、字幕は2つ届く', c.wait(READY), c.st())
    c.wait('__who.length ? 1 : 0', 15)
    q = json.loads(c.f('JSON.stringify(__who[0] || {})'))
    ls = q.get('text', '').split('\n')
    c.check('公式の役名を添える', q.get('seen') == 'Ann Actor: John\nBob Actor: Dana', q.get('seen'))
    c.check('画面にいる人の変わり目を、台本に書く', [(i, x) for i, x in enumerate(ls) if x.startswith('---')] == [(0, '--- 画面: John ---'), (5, '--- 画面: John, Dana ---'), (12, '--- 画面: Dana ---')], [(i, x) for i, x in enumerate(ls) if x.startswith('---')])
    c.check('サイトの受け取る中身は、そのまま', c.page('xray.page && res.vodPlaybackUrls ? 1 : 0'))
    c.check('名前が出る', c.wait("/^（(ジョン|デイナ)）/.test(" + LINE + ") ? 1 : 0", 12), c.f(LINE))
    return c


# 公式の出演者の一覧が、字幕より少しおくれて届く
def prime_dare_okure(b):
    c = Case(b, 'https://www.amazon.co.jp/gp/video/detail/B0FAKE0001/?mode=xray,osoi', WHO)
    c.wait('FutaView.link ? 1 : 0')
    c.page("document.getElementById('go').click()")
    c.wait(READY)
    c.wait('__who.length ? 1 : 0', 15)
    q = json.loads(c.f('JSON.stringify(__who[0] || {})'))
    c.check('公式の役名を、少しだけ待つ', q.get('seen') == 'Ann Actor: John\nBob Actor: Dana', q.get('seen'))
    return c


ERR = "(() => { const e = document.createElement('div'); e.className = '%s'; e.innerHTML = '%s'; document.body.append(e); window.__e = e; })()"


def netflix_era(b):
    c = Case(b, 'https://www.netflix.com/browse')
    c.wait('FutaView.link ? 1 : 0')
    r = json.loads(c.f('FutaView.report().then((x) => JSON.stringify(x))'))
    c.check('しらべる: 作品の画面でないとき', r['text'].startswith('作品を見る画面ではないようです'), r['text'][:200])
    c.page("history.pushState({}, '', '/watch/81000001'); dispatchEvent(new PopStateEvent('popstate'))")
    c.wait(READY)
    r = json.loads(c.f('FutaView.report().then((x) => JSON.stringify(x))'))
    c.check('しらべる: 字幕が2つとも出ているとき', '字幕は2つともそろっています(英語・日本語)' in r['text'] and '下の段: 日本語 190行' in r['text'], r['text'][:700])
    c.check('しらべる: 記録に付ける中身', r['data']['service'] == 'netflix' and r['data']['見る画面'] is True and r['data']['つなぎ役']['一覧'], r['data'])
    c.check('見られたことを、1回だけ記録', c.wait("__named('log').some((x) => x.body.kind === '見られた') ? 1 : 0", 10), c.f("JSON.stringify(__named('log').map((x) => x.body))"))
    c.page(ERR % ('nfp-fatal-error-view', '<h1>おっと、問題が発生しました</h1><p>予期しないエラーが発生しました。</p><span>エラーコード: M7361-1254-80070005</span>'))
    c.check('エラーの画面が出たら引っ込む', c.wait('FutaView.cur && FutaView.cur.ui.now.rest ? 1 : 0', 4) and 'サイト側のエラー' in c.st()['note'], c.st())
    time.sleep(3)
    x = json.loads(c.f("JSON.stringify(__named('log').map((x) => x.body).filter((x) => x.kind === 'サイトのエラー'))"))
    c.check('エラーの番号つきで、1回だけ記録', len(x) == 1 and x[0]['code'] == 'M7361-1254-80070005' and x[0]['service'] == 'netflix' and '下の段' in x[0], x)
    r = json.loads(c.f('FutaView.report().then((x) => JSON.stringify(x))'))
    c.check('しらべる: エラーの番号と、次にすること', 'M7361-1254-80070005' in r['text'].split('\n')[0] and 'ログインからやり直す' in r['text'], r['text'][:300])
    c.page('__e.remove()')
    c.check('消えたら戻る', c.wait('FutaView.cur.ui.now.rest ? 0 : 1', 4), c.st())
    return c


def prime_era(b):
    c = Case(b, 'https://www.amazon.co.jp/gp/video/detail/B0FAKE0001/')
    c.wait('FutaView.link ? 1 : 0')
    c.page("document.getElementById('go').click()")
    c.wait(READY)
    c.page(ERR % ('modal', '<div><h2 class="atvwebplayersdk-video-unavailable-error">動画を再生できません</h2><p>問題が発生しました。エラーコード: 7031</p></div>'))
    c.check('プライムのエラーでも引っ込む', c.wait('FutaView.cur && FutaView.cur.ui.now.rest ? 1 : 0', 4) and 'サイト側のエラー' in c.st()['note'], c.st())
    time.sleep(1)
    x = json.loads(c.f("JSON.stringify(__named('log').map((x) => x.body).filter((x) => x.kind === 'サイトのエラー'))"))
    c.check('番号つきで記録', len(x) == 1 and x[0]['code'] == '7031' and '動画を再生できません' in x[0]['text'], x)
    return c


def prime_futsuu(b):
    c = Case(b, 'https://www.amazon.co.jp/gp/video/detail/B0FAKE0001/')
    c.wait('FutaView.link ? 1 : 0')
    time.sleep(1.2)
    c.check('作品のページの予告編では開かない', not c.st()['ui'], c.st())
    c.page("document.getElementById('go').click()")
    c.check('再生すると自動で開き、字幕が2つ届く', c.wait(READY), c.st())
    s = c.st()
    c.check('音の説明つきでない英語と日本語', [s['a'], s['b']] == ['English', '日本語'], s)
    c.check('広告の無い作品は、はじめから時刻が合っている', s['clock']['ok'] and s['clock']['off'] == 0, s)
    c.f('FutaView.site.seek(31)')
    c.wait("FutaView.site.video().currentTime > 30.5 ? 1 : 0")
    time.sleep(0.6)
    c.check('同じ時刻の英語と日本語が並ぶ', c.shown() == ['This is line 10 of story 1.', '1話の10行目です'], c.shown())
    c.check('もとの字幕は見えなくする(読み取りは続ける)', c.page("getComputedStyle(document.querySelector('.atvwebplayersdk-captions-text')).opacity") == '0')
    c.check('題と話の名前が取れる', json.loads(c.f('JSON.stringify(FutaView.site.title())')) == {'title': '作りものの物語', 'part': 'シーズン2 第1話 はじまり'}, c.f('JSON.stringify(FutaView.site.title())'))
    c.check('はじめての人は、字幕を出した状態から始める', c.page("localStorage.getItem('atvwebplayersdk_html5_previous_captions')") == '{"language":"en","type":"Subtitle","subtype":"Dialog"}')
    c.page('site.skip(true)')
    time.sleep(0.9)
    c.check('イントロを飛ばす', c.f("[...FutaView.cur.ui.host.shadowRoot.querySelectorAll('.extra button')].map((x) => x.textContent).join()") == 'イントロを飛ばす')
    c.page('site.skip(false); site.still(true)')
    c.check('確認の窓で引っ込む', c.wait('FutaView.cur.ui.now.rest ? 1 : 0', 3))
    c.page('site.still(false)')
    c.check('答えると戻る', c.wait('FutaView.cur.ui.now.rest ? 0 : 1', 3))
    # 次の話(住所は変わらない)
    c.page("site.next('amzn1.dv.gti.0002')")
    c.check('住所が変わらなくても、次の話の字幕になる', c.wait("FutaView.cur && /2$/.test(FutaView.cur.id) && FutaView.cur.a && FutaView.cur.b && FutaView.site.clock().ok ? 1 : 0", 20), c.st())
    c.f('FutaView.site.seek(31)')
    c.wait("FutaView.site.video().currentTime > 30.5 ? 1 : 0")
    time.sleep(0.6)
    c.check('次の話の中身', c.shown() == ['This is line 10 of story 2.', '2話の10行目です'], c.shown())
    # 住所が変わらなくても、「続きから」はその話を開く(番号と短い番号の組は、公開ページに書いてある本物)
    c.check('話ごとの住所を、作品の番号から作る', c.f("FutaView.site.link('amzn1.dv.gti.30aaa366-745e-1127-277c-99e8095a7c86')") == 'https://www.amazon.co.jp/gp/video/detail/0I1BY5J6OXME348WU3A7IZWBD2/', c.f("FutaView.site.link('amzn1.dv.gti.30aaa366-745e-1127-277c-99e8095a7c86')"))
    c.f('FutaView.leave()')
    time.sleep(0.6)
    c.check('戻ると、サイトの閉じるボタンが押される', c.page("calls.some((x) => x[0] === 'close')") and not c.st()['ui'], c.st())
    time.sleep(4)
    c.check('閉じたあとは何も出さない', not c.st()['ui'] and not c.st()['id'], c.st())
    return c


def prime_kokoku(b):
    c = Case(b, 'https://www.amazon.co.jp/gp/video/detail/B0FAKE0001/?mode=ads')
    c.wait('FutaView.link ? 1 : 0')
    c.page("document.getElementById('go').click()")
    time.sleep(2.5)
    c.check('広告から始まるときは、まだ開かない', not c.st()['ui'], c.st())
    c.page('site.adOn(false); site.v.currentTime = 45')
    c.check('広告が終わると開く', c.wait(READY, 10), c.st())
    s = c.st()
    c.check('ずれが分かるまでは、サイトの字幕を見せておく', s['clock']['ok'] or 'futa-hide' not in s['cls'], s)
    c.check('画面の字幕から、45秒のずれを割り出す', c.wait('FutaView.site.clock().ok ? 1 : 0', 12) and abs(c.st()['clock']['off'] + 45) < 0.3, c.st())
    c.f('FutaView.site.seek(31)')
    time.sleep(1.5)
    x = c.shown()
    c.check('正しい字幕が出る', x == ['This is line 10 of story 1.', '1話の10行目です'], [x, c.st()])
    c.page('site.adOn(true)')
    c.check('途中の広告で引っ込む', c.wait('FutaView.cur.ui.now.rest ? 1 : 0', 3))
    c.page('site.adOn(false)')
    c.check('広告のあと、合わせ直して戻る', c.wait('!FutaView.cur.ui.now.rest && FutaView.site.clock().ok ? 1 : 0', 12), c.st())
    c.f('FutaView.site.seek(301)')
    time.sleep(0.6)
    c.check('大きく移った直後は、合わせ直すまでサイトの字幕にまかせる', 'futa-hide' not in c.st()['cls'] or c.st()['clock']['ok'], c.st())
    c.wait('FutaView.site.clock().ok ? 1 : 0', 12)
    time.sleep(3)
    x = json.loads(c.f("(() => { const v = FutaView.site.video(), k = FutaView.site.clock(); return JSON.stringify([v.currentTime + k.off, k.off]); })()"))
    c.check('合わせ直したあとも、ずれは同じ', abs(x[1] + 45) < 0.3, x)
    return c


def prime_okure(b):
    c = Case(b, 'https://www.amazon.co.jp/gp/video/detail/B0FAKE0001/?mode=late')
    c.wait('FutaView.link ? 1 : 0')
    c.page("document.getElementById('go').click()")
    c.check('一覧に字幕が無いときは、字幕だけ1回頼み直す', c.wait(READY, 15), c.st())
    return c


def prime_torinaoshi(b):
    # サイトが出している字幕(ここでは日本語)は、時刻合わせのために裏で読む。電波で1回取り損ねても、また取りに行く
    fails['ja-jp'] = 503
    try:
        c = Case(b, 'https://www.amazon.co.jp/gp/video/detail/B0FAKE0001/?mode=ads', "__native.start = { prefs: {}, picks: { t: {}, o: { en: { a: { lang: 'en' }, b: 0 } } }, has: [] };")
        c.wait('FutaView.link ? 1 : 0')
        c.page("localStorage.setItem('atvwebplayersdk_html5_previous_captions', JSON.stringify({ language: 'ja-jp', type: 'Subtitle', subtype: 'Dialog' })); document.getElementById('go').click()")
        c.wait('FutaView.cur && FutaView.cur.ui && FutaView.cur.a ? 1 : 0', 15)
        time.sleep(2)
    finally:
        fails.clear()
    n = lambda: len([u for u in c.t.seen if 'ja-jp.ttml2' in u])
    a = n()
    time.sleep(6)
    c.check('時刻合わせ用の字幕を、あとで取り直す', a > 0 and n() > a, [a, n(), c.st()])
    return c


def prime_jimakunashi(b):
    c = Case(b, 'https://www.amazon.co.jp/gp/video/detail/B0FAKE0001/?mode=capoff,ads')
    c.wait('FutaView.link ? 1 : 0')
    c.page("document.getElementById('go').click()")
    c.t.until('window.site')
    c.page('site.adOn(false); site.v.currentTime = 45')
    c.check('字幕は届く', c.wait(READY, 15), c.st())
    c.check('画面に字幕が出ないままなら、ずれ無しとみなして出す', c.wait('FutaView.site.clock().ok ? 1 : 0', 40), c.st())
    return c


# 字幕が1つも無い作品
def prime_jimakuzero(b):
    c = Case(b, 'https://www.amazon.co.jp/gp/video/detail/B0FAKE0001/?mode=nosub')
    c.wait('FutaView.link ? 1 : 0')
    c.page("document.getElementById('go').click()")
    t0 = time.time()
    toast = "(FutaView.cur && FutaView.cur.ui && FutaView.cur.ui.host.shadowRoot.querySelector('.toast.on') || {}).textContent || ''"
    c.check('字幕の無い作品だと、すぐ知らせる', c.wait('/英語と日本語の字幕がありません/.test(' + toast + ') ? 1 : 0', 20) and time.time() - t0 < 14, [round(time.time() - t0, 1), c.f(toast)])
    c.page("fetch('https://atv-ps-fe.amazon.co.jp/playback/prs/GetVodPlaybackResources?deviceID=x&titleId=amzn1.dv.gti.0001', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ globalParameters: { a: 1 }, vodPlaybackUrlsRequest: {}, timedTextUrlsRequest: { supportedTimedTextFormats: ['TTMLv2'] } }) })")
    c.check('あとから字幕が届いたら、出す', c.wait(READY, 12), c.st())
    return c


def prime_koe(b):
    c = Case(b, 'https://www.amazon.co.jp/gp/video/detail/B0FAKE0001/')
    c.wait('FutaView.link ? 1 : 0')
    c.page("localStorage.setItem('websdk_previous_audio_track', JSON.stringify({ id: 'ja-jp_dialog_0' })); document.getElementById('go').click()")
    c.wait(READY, 15)
    c.check('吹替だったら、もとの声に戻す', c.t.until("calls.some((x) => x[0] === 'audio' && x[1] === 'English')", 6), c.page('JSON.stringify(calls)'))
    return c


def main():
    names = [n for n in globals() if re.match(r'(netflix|prime)_', n) and callable(globals()[n])]
    want = sys.argv[1:]
    names = [n for n in names if not want or n in want or any(w in n for w in want if w not in names)]  # 名前そのものなら、その1つだけ
    b = Browser()
    bad = 0
    try:
        for n in names:
            t0 = time.time()
            try:
                c = globals()[n](b)
                ng = c.ng
                ok = c.ok
                logs = c.t.logs
            except Exception:
                ng, ok, logs = ['止まった: ' + traceback.format_exc()[-900:]], 0, []
            bad += bool(ng)
            print('×' if ng else '○', n, ok, '合格', '(%d秒)' % (time.time() - t0))
            for x in ng:
                print('  -', x[:900])
            for x in [x for x in logs if '404' not in x and '403' not in x][:6]:
                print('    ', x[:300])
    finally:
        b.close()
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
