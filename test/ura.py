"""裏側(supabase/functions/futajimaku/index.ts)の試験。作りものの控えと AI、早回しの時計で動かすので、本物には何も頼まない。

  python -I test/ura.py            … 全部
  python -I test/ura.py やさしい   … 名前の一部で選ぶ
"""
import io, json, os, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, 'test'), os.path.join(ROOT, 'test', 'ura')]
from edge import Browser  # noqa: E402
from nuki import strip  # noqa: E402

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', line_buffering=True)
rd = lambda *p: io.open(os.path.join(ROOT, *p), encoding='utf-8').read()
GO = """window.__done = null; (async () => {
  let ok = 0; const bad = [];
  const eq = (n, a, b) => (JSON.stringify(a) === JSON.stringify(b) ? ok++ : bad.push(n + '\\n      出た: ' + JSON.stringify(a) + '\\n      期待: ' + JSON.stringify(b)));
  try { await C[%s](eq); } catch (e) { bad.push('止まった: ' + (e && e.stack || e)); }
  window.__done = JSON.stringify([ok, bad]);
})(); 1"""


def main():
    pick = sys.argv[1:]
    body = strip(rd('supabase', 'functions', 'futajimaku', 'index.ts'))
    b = Browser('--disable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding')
    good = ng = 0
    try:
        def page():
            t = b.tab()
            t.serve([(r'^https://ura\.test/', lambda u, r: (200, {'content-type': 'text/html; charset=utf-8'}, '<!doctype html><meta charset=utf-8><title>ura</title>'))])
            t.go('https://ura.test/')
            t.until('document.title === "ura" && isSecureContext', 10)
            t.js('window.BODY = ' + json.dumps(body) + '; 1')
            t.js(rd('test', 'ura', 'lab.js') + '\n;1')
            t.js(rd('test', 'ura', 'cases.js') + '\n;1')
            return t
        first = page()
        names = [n for n in json.loads(first.js('JSON.stringify(Object.keys(C))')) if not pick or any(p in n for p in pick)]
        free = [first] + [page() for _ in range(min(3, len(names) - 1))]
        live = []
        while names or live:
            while names and free:
                t, n = free.pop(), names.pop(0)
                t.js(GO % json.dumps(n))
                live.append((t, n, time.time()))
            for x in live[:]:
                t, n, at = x
                r = t.js('window.__done')
                if not r and time.time() - at < 90:
                    continue
                live.remove(x)
                free.append(t)
                ok, bad = json.loads(r) if r else (0, ['90秒たっても終わらない'])
                good, ng = good + ok, ng + len(bad)
                print('×' if bad else '○', n, ok, '合格', f'({time.time() - at:.0f}秒)')
                for m in bad:
                    print('   -', m)
            time.sleep(0.1)
    finally:
        b.close()
    print('合格', good, '不合格', ng)
    return 1 if ng else 0


if __name__ == '__main__':
    sys.exit(main())
