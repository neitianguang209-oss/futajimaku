"""本物の YouTube(ログインなし)で動きを見る。  python -I test/yt.py 動画の番号 [幅x高さ] [iphone|android|pc] [待つ秒] [写真] [あとで動かす式]
機械で動かしているブラウザには、YouTube は字幕の中身を渡さない(空で返る)。そこは突破せず、字幕の中身だけ作りものに差し替える。
ロボット確認などが出たら、そこでやめる。
"""
import io, json, os, sys, time
from urllib.parse import urlsplit, parse_qs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'test'))
from edge import Browser  # noqa: E402

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', line_buffering=True)
UA = {
    'iphone': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1',
    'android': 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36',
}


def read(p):
    return io.open(os.path.join(ROOT, p), encoding='utf-8').read()


EN = ['So this is the first line of the talk.', 'We gave up on the old idea a long time ago,', 'and we decided to try something completely new.', "It's not that hard, really.", '(Applause)', 'What do you think would happen next?']
JA = ['さて、これが最初の一言です', '私たちは、ずっと前に古い考えをあきらめて', 'まったく新しいことを試すことにしました', '実はそれほど難しくありません', '(拍手)', '次に何が起きると思いますか?']


def caption(u, req):
    q = {k: v[0] for k, v in parse_qs(urlsplit(u).query).items()}
    ja = (q.get('tlang') or q.get('lang', '')).startswith('ja')
    ev = []
    for i in range(160):
        t = i * 3000 + 200
        if q.get('kind') == 'asr' and not q.get('tlang'):
            w = EN[i % 6].lower().replace(',', '').replace('.', '').split()
            ev.append({'tStartMs': t, 'dDurationMs': 4800, 'wWinId': 1, 'segs': [{'utf8': ('' if k == 0 else ' ') + x, 'tOffsetMs': k * 260} for k, x in enumerate(w)]})
        else:
            ev.append({'tStartMs': t, 'dDurationMs': 2700, 'segs': [{'utf8': (JA if ja else EN)[i % 6]}]})
    return 200, {'content-type': 'application/json; charset=UTF-8', 'access-control-allow-origin': '*'}, json.dumps({'wireMagic': 'pb3', 'events': ev}, ensure_ascii=False)


def main():
    a = sys.argv[1:]
    vid = a[0]
    w, h = map(int, (a[1] if len(a) > 1 else '874x402').split('x'))
    kind = a[2] if len(a) > 2 else 'android'
    sec = float(a[3]) if len(a) > 3 else 25
    out = a[4] if len(a) > 4 else os.path.join(ROOT, '.devdata', 'yt.png')
    b = Browser()
    try:
        t = b.tab()
        t.size(w, h)
        if kind in UA:
            t.ua(UA[kind], 'iPhone' if kind == 'iphone' else 'Linux armv81')
        t.serve([(r'/api/timedtext\?', caption)], ['*://*/api/timedtext*'])
        t.inject(read('app/hook.js'))
        t.inject(read('test/native.js') + '\n' + read('app/view.js'), 'futa')
        host = 'www' if kind == 'pc' else 'm'
        t.go(f'https://{host}.youtube.com/watch?v={vid}')
        end = time.time() + sec
        last = ''
        while time.time() < end:
            try:
                s = t.js('''(() => { const c = FutaView.cur, v = FutaView.site.video(); return JSON.stringify({ id: FutaView.site.id(), ui: !!(c && c.ui), a: c && c.a && c.a.label + ' ' + c.a.cues.length, b: c && c.b && c.b.label + ' ' + c.b.cues.length, t: v && +v.currentTime.toFixed(1), rs: v && v.readyState, p: v && v.paused, ad: FutaView.site.ad(), auto: c ? FutaView.site.auto() : '-', why: FutaView.link.why }); })()''', 'futa')
            except (RuntimeError, KeyError) as e:
                s = 'まだ: ' + str(e)[:100]
            if s != last:
                print(round(sec - (end - time.time()), 1), s)
                last = s
            time.sleep(1)
        if len(a) > 5:
            print('式:', t.js(a[5], 'futa'))
            time.sleep(1.2)
        print(json.dumps(json.loads(t.js('FutaView.diag().then((x) => JSON.stringify(x))', 'futa')), ensure_ascii=False, indent=1))
        print('ページの文:', (t.js('document.body.innerText') or '')[:200].replace('\n', ' / '))
        t.shot(out)
        print('写真', out)
        for x in t.logs[:12]:
            print('  ', x[:300])
    finally:
        b.close()


if __name__ == '__main__':
    main()
