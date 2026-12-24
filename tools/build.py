"""アプリに届ける台本を組み立てる。  python -I tools/build.py

  src/hook.js                                   → app/hook.js (ページの世界)
  src/link.js + core.js + ui.js + sites/*.js + view.js → app/view.js (画面側だけの世界)
  src/home/home.html + css + js + aikotoba.js   → app/home.html(アプリのホーム)と index.html(ブラウザ用。同じ物)
  app/manifest.json                             … 版と、中身が壊れていないか確かめる印(sha256)
  pc/hook.js・view.js・icons/                   … パソコン版(Chrome の拡張機能)。中身は上と同じ物。pc/ のほかのファイルは、そのまま手で直す
  pc.zip                                        … pc/ をまとめた物(ホームの「ファイルを保存」で渡す)
アプリは起動のたびに manifest.json を見て、版が新しければ裏で取り込む。サイトの作りが変わっても、アプリの入れ直しは要らない。
パソコン版は、pc/manifest.json の version が上がると、自分で読み直す。
"""
import hashlib, io, json, os, re, sys, time, zipfile

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VIEW = ['link.js', 'core.js', 'ui.js', 'sites/youtube.js', 'sites/netflix.js', 'sites/prime.js', 'view.js']


def read(p):
    with io.open(os.path.join(ROOT, p), encoding='utf-8') as f:
        return f.read()


def write(p, s):
    p = os.path.join(ROOT, p)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with io.open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(s)


# パソコン版。pc/ の中身が、前にまとめた pc.zip とちがうときだけ、版を上げてまとめ直す
def pc(ver, hook, view):
    write('pc/hook.js', hook)
    write('pc/view.js', view)
    now = {}
    for d in ('pc', 'icons'):
        for n in sorted(os.listdir(os.path.join(ROOT, d))):
            if d == 'pc' and n.endswith(('.js', '.json', '.html')):
                now[n] = read('pc/' + n).encode('utf-8')
            elif n in ('favicon-32.png', 'icon-192.png'):
                with open(os.path.join(ROOT, 'icons', n), 'rb') as f:
                    now['icons/' + n] = f.read()
    old = {}
    p = os.path.join(ROOT, 'pc.zip')
    if os.path.exists(p):
        with zipfile.ZipFile(p) as z:
            old = {n: z.read(n) for n in z.namelist()}
    if old == now:
        print('変わりなし(パソコン版)', json.loads(now['manifest.json'])['version'])
        return
    for n, x in now.items():
        if n.startswith('icons/'):
            os.makedirs(os.path.join(ROOT, 'pc', 'icons'), exist_ok=True)
            with open(os.path.join(ROOT, 'pc', n), 'wb') as f:
                f.write(x)
    # Chrome の版は、点で区切った数しか使えない(202612240905 → 2026.1224.905)。同じ1分のうちに作り直したら、うしろに番号を足す
    new = [int(ver[:4]), int(ver[4:8]), int(ver[8:])]
    was = [int(x) for x in json.loads(old.get('manifest.json', b'{"version": "0"}'))['version'].split('.')]
    if new <= was:
        new = was[:3] + [(was + [0])[3] + 1]
    now['manifest.json'] = re.sub(rb'"version": "[^"]*"', b'"version": "' + '.'.join(map(str, new)).encode() + b'"', now['manifest.json'], count=1)
    write('pc/manifest.json', now['manifest.json'].decode('utf-8'))  # いちばん最後に書く(これが新しくなると、拡張機能が読み直す)
    # 日時をそろえておくと、中身が同じなら zip も同じになる
    with zipfile.ZipFile(p, 'w', zipfile.ZIP_DEFLATED) as z:
        for n in sorted(now):
            z.writestr(zipfile.ZipInfo(n, (2026, 1, 1, 0, 0, 0)), now[n], zipfile.ZIP_DEFLATED)
    print('組み立てた(パソコン版)', '.'.join(map(str, new)), os.path.getsize(p))


def main():
    ver = time.strftime('%Y%m%d%H%M')
    hook = read('src/hook.js')
    view = ''.join('/* ' + n + ' */\n' + read('src/' + n).rstrip() + '\n' for n in VIEW)
    pc(ver, hook, view)
    home = read('src/home/home.html')
    for k, p in {'css': 'src/home/home.css', 'aikotoba': 'aikotoba.js', 'js': 'src/home/home.js'}.items():
        part = read(p).rstrip()
        if p.endswith('.js'):  # 1枚に埋め込むと、注釈の中の閉じタグでも台本がそこで切れてしまう
            part = re.sub(r'</(?=script|style)', r'<\\/', part)
        assert '</script' not in part and '</style' not in part and '<!--' not in part, p
        assert home.count('/*{' + k + '}*/') == 1, k
        home = home.replace('/*{' + k + '}*/', part)
    out = {'hook.js': hook, 'view.js': view, 'home.html': home}
    old = {}
    try:
        old = json.loads(read('app/manifest.json'))
    except (OSError, ValueError):
        pass
    sums = {k: hashlib.sha256(v.encode('utf-8')).hexdigest() for k, v in out.items()}
    if old.get('files') == sums:
        print('変わりなし', old['ver'])
        return
    for k, v in out.items():
        write('app/' + k, v)
    write('index.html', home)
    # need: この台本が動くのに要る、アプリ本体の番号(アプリ側に新しい受け口が要るときだけ上げる)
    write('app/manifest.json', json.dumps({'ver': ver, 'need': 1, 'files': sums}, indent=1) + '\n')
    print('組み立てた', ver, {k: len(v.encode('utf-8')) for k, v in out.items()})


main()
