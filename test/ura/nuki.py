"""裏側の台本(TypeScript)から型だけを消して、ブラウザで動く JavaScript にする。この1つのファイル専用の小さな道具。
消し残しがあると、動かすとき(new Function)に文法の間違いとして止まるので、気づける。"""
import re

ONE = r'(?:Read<T>|string|number|boolean|any|unknown|void|T|Person|Ask|Marks?|Line|Request|Response|AbortSignal)'
BOX = r'(?:Promise|Record|Map)<(?:[^<>()]|<(?:[^<>()]|<[^<>()]*>)*>)*>'
OBJ = r'\{\s*\w+\??:\s*(?:%s|%s)(?:\[\])*(?:\s*[;,]\s*\w+\??:\s*(?:%s|%s)(?:\[\])*)*;?\s*\}' % (ONE, BOX, ONE, BOX)
ATOM = r'(?:%s|%s|%s|\((?:%s|\s\|\s)+\))(?:\[\])*' % (BOX, OBJ, ONE, ONE)
ANY = r'%s(?:\s\|\s(?:%s|null))*' % (ATOM, ATOM)
FUNC = r'\((?:[^()]*)\) => %s' % ANY


def strip(src):
    s = src.replace('\r\n', '\n')
    s = re.sub(r'^import .*supabase-js.*$', '', s, flags=re.M)
    s = re.sub(r'^type \w+(?:<\w+>)? = .*;(?: //.*)?$', '', s, flags=re.M)

    def ctor(m):  # 引数がそのまま欄になる書き方
        names = re.findall(r'public (\w+)', m[1])
        return 'constructor(%s) {\n    super(m); Object.assign(this, { %s });' % (m[1].replace('public ', ''), ', '.join(names))
    s = re.sub(r'constructor\(([^)]*)\) \{\n\s*super\(m\);', ctor, s)
    s = re.sub(r'(function \w+)<T>\(', r'\1(', s)
    s = re.sub(r'new (Map|Promise)<[^()]*?>\(', r'new \1(', s)
    s = re.sub(r'\((\w+)\): \w+ is [^=]*? =>', r'(\1) =>', s)
    s = s.replace(' as any', '').replace(')!', ')').replace('.index!', '.index')
    s = re.sub(r'(?<=\w)\??: %s(?=\s*[,)=])' % FUNC, '', s)
    s = re.sub(r'(?<=[\w)])\??: %s(?=\s*(?:[,)=;{]|=>))' % ANY, '', s)
    return s


if __name__ == '__main__':
    import io, sys
    out = strip(io.open(sys.argv[1], encoding='utf-8').read())
    io.open(sys.argv[2], 'w', encoding='utf-8', newline='\n').write(out)
    for i, l in enumerate(out.split('\n'), 1):
        if re.search(r':\s*(string|number|any|unknown|boolean|void|Person|Ask|Marks?|Line|T|Promise|Record|Map)\b', l):
            print('残り', i, l[:170])
