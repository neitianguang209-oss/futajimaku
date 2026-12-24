"""画面を開かずに、テストを回したり写真を撮ったりする。先に serve.ps1(ポート 5519)を動かしておく。

  python -I test/run.py                      … test/*.html を全部回す
  python -I test/run.py core ui              … 選んで回す
  python -I test/run.py shot 出力.png 幅x高さ "test/demo.html?t=10&play=0" [待つ秒] [ノッチの幅]
つなぎ役(3つのサービス)の試験は test/sites.py。
"""
import sys, os, io, json, time, glob

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'test'))
from edge import Browser  # noqa: E402

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', line_buffering=True)
BASE = os.environ.get('FUTA_BASE', 'http://localhost:5519/')


def url(u):
    return u if '://' in u else BASE + u


def main():
    a = sys.argv[1:]
    b = Browser()
    bad = 0
    try:
        if a and a[0] == 'shot':
            t = b.tab()
            w, h = map(int, a[2].split('x'))
            t.size(w, h, int(a[5]) if len(a) > 5 else 0)
            t.go(url(a[3]))
            time.sleep(float(a[4]) if len(a) > 4 else 1.5)
            t.shot(a[1])
            print('写真', a[1], *t.logs, sep='\n  ')
            return 0
        names = a or [os.path.basename(f)[:-5] for f in sorted(glob.glob(os.path.join(ROOT, 'test', '*.html'))) if not os.path.basename(f).startswith('demo')]
        for n in names:
            t = b.tab()
            t.size(874, 402)
            t.go(url(f'test/{n}.html'))
            for _ in range(30):
                r = t.until('window.__r ? JSON.stringify(window.__r) : ""', 3, gap=0.15)
                if r or any('SyntaxError' in x for x in t.logs):  # 書きまちがいのときは、待たずにやめる
                    break
            if not r:
                print('×', n, '結果が出ない(90秒)')
                bad = 1
            else:
                r = json.loads(r)
                ng = r['fail'] or r.get('error')
                bad = bad or (1 if ng else 0)
                print('×' if ng else '○', n, r['pass'], '合格')
                for f in r['fail']:
                    print('  -', f)
                if r.get('error'):
                    print('  止まった:', r['error'])
            for x in t.logs[:8]:
                print('   ', x[:400])
        return 1 if bad else 0
    finally:
        b.close()


if __name__ == '__main__':
    sys.exit(main())
