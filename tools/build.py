"""アプリに届ける台本を組み立てる。  python -I tools/build.py

  src/hook.js                                   → app/hook.js (ページの世界)
  src/link.js + core.js + ui.js + sites/*.js + view.js → app/view.js (画面側だけの世界)
  src/home/home.html + css + js + aikotoba.js   → app/home.html(アプリのホーム)と index.html(ブラウザ用。同じ物)
  app/manifest.json                             … 版と、中身が壊れていないか確かめる印(sha256)
アプリは起動のたびに manifest.json を見て、版が新しければ裏で取り込む。サイトの作りが変わっても、アプリの入れ直しは要らない。
"""
import hashlib, io, json, os, re, sys, time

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


def main():
    ver = time.strftime('%Y%m%d%H%M')
    hook = read('src/hook.js')
    view = ''.join('/* ' + n + ' */\n' + read('src/' + n).rstrip() + '\n' for n in VIEW)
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
