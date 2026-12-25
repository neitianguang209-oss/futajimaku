/* link.js */
// B(画面の側)の土台。A との会話・通信・小さな道具。
// A から届く物は、サイトの中を通ってきたただの「データ」として扱う(アプリへの命令の材料にしない)。
(function (root) {
  'use strict';
  root.FutaSites = root.FutaSites || {};

  root.FutaLink = function (native) {
    const doc = document;
    const waits = new Map();
    const hears = new Set();
    let n = 0;
    doc.addEventListener('futa:a', (e) => {
      let m;
      try {
        m = JSON.parse(e.detail);
      } catch (x) {
        return;
      }
      if (m.k === 're') {
        const w = waits.get(m.id);
        if (w) {
          waits.delete(m.id);
          w(m);
        }
        return;
      }
      for (const f of [...hears]) f(m);
    });
    const post = (o) => doc.dispatchEvent(new CustomEvent('futa:b', { detail: JSON.stringify(o) }));

    const L = {
      why: '',
      hear: (f) => hears.add(f),
      hello: () => post({ k: 'hello' }),
      // すぐ答えの出ること。だめなら null
      ask(name, ...args) {
        const id = ++n;
        let r = null;
        waits.set(id, (m) => (r = m));
        post({ k: 'cmd', id, name, args });
        waits.delete(id);
        if (r && r.err) L.why = name + ': ' + r.err;
        return r && !r.err ? r.v : null;
      },
      // 時間のかかること
      later(name, ms, ...args) {
        const id = ++n;
        return new Promise((ok, ng) => {
          const t = setTimeout(() => {
            waits.delete(id);
            ng(new Error(name + ': 返事がありません'));
          }, ms);
          waits.set(id, (m) => {
            clearTimeout(t);
            if (m.err) ng(new Error(m.err));
            else ok(m.v);
          });
          post({ k: 'cmd', id, name, args });
        });
      },
      // 字幕ファイルを取る。ふつうに取れないときだけ、アプリに頼む
      async text(url, opt) {
        try {
          const r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20000), ...opt });
          if (!r.ok) throw Object.assign(new Error('通信 ' + r.status), { status: r.status });
          return await r.text();
        } catch (e) {
          if (e.status && e.status < 500) throw e;
          const t = await native('get', { url }).catch(() => null);
          if (typeof t !== 'string') throw Object.assign(e, { net: true });
          return t;
        }
      },
      // 何本か控えのある住所を、順にためす
      async texts(urls, opt) {
        let err;
        for (const u of urls.slice(0, 4)) {
          try {
            return await L.text(u, opt);
          } catch (e) {
            err = e;
          }
        }
        throw err || new Error('住所がありません');
      },
    };
    return L;
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  root.FutaKit = {
    sleep,
    // 条件がそろうまで待つ。そろった値を返す(だめなら空)
    async until(f, ms, gap) {
      const end = performance.now() + ms;
      for (;;) {
        const v = f();
        if (v) return v;
        if (performance.now() >= end) return null;
        await sleep(gap || 150);
      }
    },
    q: (s, r) => (r || document).querySelector(s),
    qa: (s, r) => [...(r || document).querySelectorAll(s)],
    // 目に見えているか
    seen(e) {
      if (!e || !e.isConnected) return false;
      const r = e.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      return typeof e.checkVisibility === 'function' ? e.checkVisibility({ opacityProperty: false, visibilityProperty: true, checkVisibilityCSS: true }) : getComputedStyle(e).visibility !== 'hidden';
    },
    text: (e) => (e ? (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim() : ''),
    // サイトの部品を押す
    press(e) {
      const t = e && (e.closest('button,[role=button],a') || e.querySelector('button,[role=button]') || e);
      if (!t) return false;
      t.click();
      return true;
    },
    // 字幕ファイルの中身を、先頭を見て読み分ける
    parse(s) {
      const C = root.FutaCore;
      const h = s.slice(0, 400).replace(/^\ufeff/, '').trimStart();
      if (h.startsWith('WEBVTT')) return C.parseVtt(s);
      if (h.startsWith('PK')) throw new Error('字が画像の字幕です');
      if (h.startsWith('<')) {
        const c = C.parseTtml(s);
        if (c.image) throw new Error('字が画像の字幕です');
        return c;
      }
      if (/^\d+\s*\n\d{1,2}:\d{2}/.test(h.replace(/\r/g, ''))) return C.parseVtt(s);
      throw new Error('知らない形の字幕です');
    },
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
/* core.js */
// ふたじまくの芯。画面にも通信にも触らない部分だけをここに置く(どこでも試せるように)。
// 1) いろいろな形の字幕ファイルを「始まり・終わり・文」の並びに直す
// 2) 英語と日本語の区切りのずれをならして、同じセリフどうしを組にする
// 3) くり返しの単位(1文)と、押せる単語に分ける
(function (root) {
  'use strict';

  /* ---------- 文字の片づけ ---------- */

  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', lrm: '', rlm: '', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', eacute: 'é', egrave: 'è', ntilde: 'ñ', ccedil: 'ç' };
  function unent(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, k) => {
      if (k[0] === '#') {
        const n = /^#x/i.test(k) ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
        return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
      }
      const v = ENT[k.toLowerCase()];
      return v === undefined ? m : v;
    });
  }

  // 見えない文字を消し、行ごとに空白をそろえる
  function tidy(s) {
    return s
      .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
      .replace(/\{\\[^}]*\}/g, '')
      .split('\n')
      .map((l) => l.replace(/[\s\u00a0]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
  }

  const byTime = (a, b) => a.s - b.s || a.e - b.e;

  // 同じ時刻に2枚(上と下の話し手など)あるものは1枚にまとめ、並べ直す
  function finish(cues) {
    const out = [];
    for (const c of cues.filter((c) => c.t && c.e > c.s).sort(byTime)) {
      const p = out[out.length - 1];
      if (p && Math.abs(p.s - c.s) < 0.02 && Math.abs(p.e - c.e) < 0.02) {
        if (!p.t.split('\n').includes(c.t)) p.t += '\n' + c.t;
      } else out.push(c);
    }
    return out;
  }

  /* ---------- WebVTT / SRT ---------- */

  function clock(s) {
    const m = /(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/.exec(s);
    return m ? (m[1] ? +m[1] * 3600 : 0) + +m[2] * 60 + +m[3] + +m[4].padEnd(3, '0') / 1000 : NaN;
  }

  function parseVtt(src) {
    const out = [];
    for (const b of src.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
      const lines = b.split('\n');
      const i = lines.findIndex((l) => l.includes('-->'));
      if (i < 0) continue;
      const [a, z] = lines[i].split('-->');
      const t = tidy(unent(lines.slice(i + 1).join('\n').replace(/<rt[^>]*>[\s\S]*?<\/rt>/gi, '').replace(/<[^>]*>/g, '')));
      out.push({ s: clock(a), e: clock(z), t });
    }
    return finish(out);
  }

  /* ---------- TTML(DFXP・IMSC) ---------- */

  function parseTtml(src) {
    const head = (/<(?:[\w-]+:)?tt\b[^>]*>/.exec(src) || [''])[0];
    const num = (re, d) => {
      const m = re.exec(head);
      return m ? +m[1] : d;
    };
    const tick = num(/tickRate="(\d+)"/, 0);
    let fps = num(/[^b]frameRate="(\d+)"/i, 30);
    const mul = /frameRateMultiplier="(\d+)[ :](\d+)"/.exec(head);
    if (mul) fps = (fps * +mul[1]) / +mul[2];
    const time = (v) => {
      if (!v) return NaN;
      let m = /^(\d+):(\d{2}):(\d{2})(?:([.,:])(\d+))?/.exec(v);
      if (m) return +m[1] * 3600 + +m[2] * 60 + +m[3] + (m[5] ? (m[4] === ':' ? +m[5] / fps : +('0.' + m[5])) : 0);
      m = /^([\d.]+)(h|ms|m|s|f|t)$/.exec(v);
      if (!m) return NaN;
      const n = +m[1];
      return { h: n * 3600, m: n * 60, s: n, ms: n / 1000, f: n / fps, t: n / (tick || fps) }[m[2]];
    };
    const attrs = (s) => {
      const o = {};
      for (const m of s.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) o[m[1].replace(/^.*:/, '')] = m[2] === undefined ? m[3] : m[2];
      return o;
    };
    // ふりがな(ruby の text)は、本文と混ざって読みにくくなるので外す
    const isRuby = (v) => v === 'text' || v === 'textContainer' || v === 'delimiter';
    const rubyStyle = new Set();
    for (const m of src.matchAll(/<(?:[\w-]+:)?style\b([^>]*)>/g)) {
      const a = attrs(m[1]);
      if (a.id && isRuby(a.ruby)) rubyStyle.add(a.id);
    }

    const out = [];
    const stack = [];
    let p = null;
    let image = false;
    const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
    const add = (s) => {
      if (p && !stack.some((x) => x.skip)) p.b += s;
    };
    for (const m of src.matchAll(re)) {
      if (m[1] !== undefined) add(m[1]);
      else if (m[6] !== undefined) add(unent(m[6].replace(/\s+/g, ' ')));
      else if (m[3]) {
        const name = m[3].replace(/^.*:/, '');
        if (m[2]) {
          while (stack.length && stack.pop().name !== name);
          if (name === 'p' && p) {
            const t = tidy(p.b);
            if (t) out.push({ s: p.s, e: p.e, t });
            p = null;
          }
          continue;
        }
        const a = attrs(m[4] || '');
        if (name === 'br') {
          add('\n');
          continue;
        }
        if (name === 'image' || a.backgroundImage) image = true;
        const up = stack.length ? stack[stack.length - 1] : { s: 0, e: Infinity };
        const s = a.begin ? up.s + time(a.begin) : up.s;
        const e = a.end ? up.s + time(a.end) : a.dur ? s + time(a.dur) : up.e;
        if (name === 'p') p = { s: a.begin ? s : NaN, e: a.begin ? e : NaN, b: '' };
        else if (name === 'span' && p && a.begin) {
          // 時刻が中の span だけに付いている形
          if (!(p.s <= s)) p.s = s;
          if (!(p.e >= e)) p.e = e;
        }
        if (!m[5]) stack.push({ name, s, e, skip: name === 'rt' || isRuby(a.ruby) || (a.style || '').split(/\s+/).some((x) => rubyStyle.has(x)) });
      }
    }
    const cues = finish(out);
    if (!cues.length && image) cues.image = true; // 字が画像でしか入っていない字幕
    return cues;
  }

  /* ---------- YouTube(json3) ---------- */

  // 単語ごとの時刻つき(自動生成の字幕)なら words、ふつうの字幕なら cues
  function parseJson3(j) {
    const ev = ((j && j.events) || []).filter((e) => e.segs && e.segs.length);
    const auto = ev.some((e) => e.segs.some((g) => g.tOffsetMs > 0));
    if (auto) {
      const words = [];
      for (const e of ev) {
        for (const g of e.segs) {
          const t = (g.utf8 || '').replace(/\s+/g, ' ').replace(/\[ ?_+ ?\]/g, '___'); // 伏せ字は、音の説明ではなく文の中の1語
          if (t.trim()) words.push({ s: (e.tStartMs + (g.tOffsetMs || 0)) / 1000, t: t.trim(), sp: /^\s/.test(g.utf8) || !g.tOffsetMs, e: (e.tStartMs + (e.dDurationMs || 4000)) / 1000 });
        }
      }
      return { words: words.sort((a, b) => a.s - b.s) };
    }
    const cues = finish(ev.map((e) => ({ s: e.tStartMs / 1000, e: (e.tStartMs + (e.dDurationMs || 2000)) / 1000, t: tidy(e.segs.map((g) => g.utf8 || '').join('')) })));
    return { cues };
  }

  // つぎの1枚が始まっても前の1枚が残る形(流れる字幕の翻訳など)を、重ならないように切る
  function cut(cues) {
    return cues.map((c, i) => {
      const n = cues[i + 1];
      return n && n.s < c.e && n.s > c.s ? { ...c, e: n.s } : c;
    });
  }

  const CJK = /^(ja|zh|yue)/;
  // 「--」「—」で切れるのは、言いかけてさえぎられたセリフ。次の人の文とつなげない
  const END = /(?:[.?!…。？！♪]|--|[—–])["'”’)\]」』）]*$/;
  const ABBR = /^(?:mr|mrs|ms|dr|st|vs|etc|jr|sr|prof|gen|sgt|lt|[a-z])\.$/i;
  // この語の前で切ると読みやすい
  const JOINT = /^(?:and|but|so|because|that|which|who|when|where|while|if|or|then|to|in|on|at|for|with|from|about|as|than|of)$/i;

  // 単語の並びを、読みやすい長さの1枚ずつにまとめる
  function wordsToCues(words, lang) {
    const cjk = CJK.test(lang || '');
    const max = cjk ? 28 : /^ko/.test(lang || '') ? 44 : 80;
    const hold = (w) => 0.28 + Math.min(1, w.t.length * (cjk ? 0.16 : 0.055));
    const text = (ws) => ws.map((w, i) => (i && w.sp && !cjk ? ' ' : '') + w.t).join('');
    const out = [];
    let cur = [];
    const push = (ws, next) => {
      if (!ws.length) return;
      const last = ws[ws.length - 1];
      const e = Math.min(last.s + hold(last) + 0.4, next ? next.s : Infinity);
      out.push({ s: ws[0].s, e: Math.max(e, ws[0].s + 0.3), t: text(ws), w: ws.map((w) => ({ s: w.s, t: w.t })) });
    };
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const n = words[i + 1];
      // [Music] や [拍手] は、それだけの1枚にする
      if (/^[[(（［].*[\])）］]$/.test(w.t)) {
        push(cur, w);
        cur = [];
        out.push({ s: w.s, e: Math.min(w.s + 2, n ? Math.max(n.s, w.s + 0.3) : w.s + 2), t: w.t, sfx: true });
        continue;
      }
      cur.push(w);
      const gap = n ? n.s - (w.s + hold(w)) : Infinity;
      if ((END.test(w.t) && !ABBR.test(w.t)) || gap > 0.75) {
        push(cur, n);
        cur = [];
      } else if (text(cur).length > max && cur.length > 3) {
        // 長くなりすぎたら、いちばん切れ目らしい所で2つに分ける
        let best = cur.length - 1;
        let score = -Infinity;
        for (let k = Math.ceil(cur.length * 0.4); k < cur.length; k++) {
          const g = cur[k].s - (cur[k - 1].s + hold(cur[k - 1]));
          const sc = Math.max(0, g) * 4 + (/[,、;:]$/.test(cur[k - 1].t) ? 1.6 : 0) + (JOINT.test(cur[k].t) ? 1 : 0) - Math.abs(k / cur.length - 0.62) * 1.6;
          if (sc > score) {
            score = sc;
            best = k;
          }
        }
        push(cur.slice(0, best), cur[best]);
        cur = cur.slice(best);
      }
    }
    push(cur, null);
    return out;
  }

  /* ---------- 読みやすくする ---------- */

  const DASH = /^[-–—−－‐‑ー]\s*(?=\S)/;

  // 元の改行をほどいて1行にする(2人の会話は行のまま残す)。日本語は句読点が無いことが多いので、つなぎ目に空きを入れる
  function flow(t, lang) {
    const ls = t.split('\n');
    if (ls.length < 2) return t;
    if (ls.some((l) => DASH.test(l))) {
      const out = [];
      for (const l of ls) {
        if (DASH.test(l) || !out.length) out.push(l);
        else out[out.length - 1] += (CJK.test(lang || '') ? '' : ' ') + l;
      }
      return out.join('\n');
    }
    if (!CJK.test(lang || '')) return ls.join(' ');
    return ls.reduce((a, l) => a + (/[、。，．！？!?…「『（(]$/.test(a) || /^[、。）」』)]/.test(l) ? '' : '　') + l);
  }

  // 耳の不自由な人向けの説明([door opens]・(笑い声)・JOHN: など)を外す。セリフが残らなければ空
  function noSfx(t, lang) {
    const cjk = CJK.test(lang || '');
    // 説明は2行にまたがることがあるので、行に分ける前に外す。英語の ( ) は話の中身にも使うので、行の頭・名前のあと・文の終わりと次の文のあいだにあって、中身が文になっていないものだけ
    t = t.replace(/\[[^\]]*\]|［[^］]*］/g, '');
    t = cjk ? t.replace(/[（(][^）)]*[）)]/g, '') : t.replace(/^([-–—−]?\s*(?:\ue000\d+\ue001)?\s*)\((?![^)]*[.?!]\))[^)]*\)|(?<=(?:[.?!…♪"”)]|[A-Z]:)\s*)\((?![^)]*[.?!]\))[^)]*\)(?=\s*(?:$|[-–—♪("“A-Z]))|\([^)]*\)(?=:)/gm, '$1');
    const ls = t.split('\n').map((x) => {
      if (!cjk) x = x.replace(/^([-–—−]?\s*)[A-Z][A-Z0-9 .'’#&-]{1,24}:(?!\d)\s*/, '$1');
      x = x.replace(/[ \u3000]{2,}/g, ' ').trim();
      return /^[-–—−－‐♪♫#\s:.…]*$/.test(x) ? '' : x;
    });
    return ls.filter(Boolean).join('\n');
  }

  /* ---------- だれが話しているか(字幕に付いている名札) ---------- */

  // 名札は [Dana]・（みのり）・[영희]・JOHN: のように、行の頭に付く。同じ形で [door slams] のような音の説明も来るので、
  // 「すぐあとにセリフが続くか」「中身が名前らしいか」で見分ける
  const TAG = /^[[(（［]([^\])）］]{1,60})[\])）］]\s*[:：]?\s*(.*)$/;
  const CAPS = /^([A-Z][A-Z0-9.'’&# -]{1,28}?)(?: \([^)]+\))?:(?!\d)\s*(.*)$/;
  const NOTNAME = /^(?:NOTE|WARNING|P\.?S|LOOK|LISTEN|REMEMBER|QUESTION|ANSWER|STEP|RULE|CHAPTER|EPISODE|PART|TIME|DATE|SUBJECT|RE|FACT|OPTION|PLAN|ALSO|OKAY|OK|AND|BUT|SO|NO|YES|TODAY|TOMORROW|BREAKING NEWS|MUSIC|TRANSLATION)\b/;
  // 名前の無い人(man 1・male voice・police officer など)。右は日本語での書き方
  const ROLE = { man: '男', woman: '女', boy: '男の子', girl: '女の子', child: '子ども', kid: '子ども', baby: '赤ちゃん', person: '人', people: '人々', men: '男たち', women: '女たち', boys: '男の子たち', girls: '女の子たち', children: '子どもたち', kids: '子どもたち', crowd: '大勢', audience: '客席', all: 'みんな', both: '2人', everyone: 'みんな', group: 'みんな', voice: '声', narrator: '語り', announcer: 'アナウンス', reporter: '記者', newscaster: 'キャスター', anchor: 'キャスター', host: '司会', interviewer: '聞き手', operator: 'オペレーター', dispatcher: '指令係', officer: '警官', cop: '警官', detective: '刑事', agent: '捜査官', guard: '警備員', soldier: '兵士', captain: '隊長', sergeant: '軍曹', pilot: '操縦士', driver: '運転手', doctor: '医者', nurse: '看護師', patient: '患者', teacher: '先生', student: '生徒', professor: '教授', principal: '校長', coach: 'コーチ', judge: '裁判官', lawyer: '弁護士', attorney: '弁護士', bailiff: '廷吏', clerk: '店員', cashier: 'レジの人', waiter: '店員', waitress: '店員', bartender: 'バーテン', chef: '料理人', servant: '召使い', priest: '神父', king: '王', queen: '女王', mother: '母', father: '父', mom: '母', dad: '父', son: '息子', daughter: '娘', brother: '兄弟', sister: '姉妹', grandma: '祖母', grandpa: '祖父', speaker: '話し手', computer: 'コンピューター', robot: 'ロボット', recording: '録音', tv: 'テレビ', television: 'テレビ', radio: 'ラジオ', phone: '電話', intercom: '放送', pa: '放送' };
  const SIDE = { male: '男の', female: '女の', young: '若い', old: '年配の', older: '年配の', elderly: '年配の', little: '小さな', first: '', second: '', third: '', the: '', tv: 'テレビの', radio: 'ラジオの', automated: '自動の', police: '警察の', news: 'ニュースの', flight: '機内の', shop: '店の', store: '店の' };
  const PERSON = new RegExp('^((?:(?:' + Object.keys(SIDE).join('|') + ') )*)(' + Object.keys(ROLE).join('|') + ')(?: ?#?(\\d+))?(?:,? (?:on|over|through|via|in|from) (.+))?$', 'i');
  const NOISE = /\b(?:\w+ing|laugh(?:s|ter)?|chuckles?|giggles?|sighs?|gasps?|grunts?|groans?|moans?|screams?|shouts?|yells?|cries|sobs?|sniff(?:s|les)?|coughs?|snores?|whispers?|mutters?|clears|exhales?|inhales?|breathes?|scoffs?|hums?|sings?|whistles?|gulps?|hiccups?|burps?|applause|cheers?|chatter|silence|music|song|plays?|stops?|starts?|continues?|fades?|swells?|ends?|rings?|buzz(?:es)?|beeps?|chimes?|dings?|clicks?|clacks?|clatters?|creaks?|slams?|opens?|closes?|knocks?|thuds?|bangs?|crash(?:es)?|explo(?:des|sion)|gunshots?|gunfire|sirens?|thunder|rumbles?|roars?|barks?|neighs?|growls?|howls?|meows?|chirps?|footsteps|honks?|revs?|screech(?:es)?|shatters?|splash(?:es)?|rustles?|whoosh(?:es)?|inaudible|indistinct|crosstalk|foreign|speaks|hesitates|bleep|static)\b/i;
  // -ing で終わる1語は、Sterling のような名前と、Laughing のような音の両方がある
  const DOING = /^(?:laugh|chuckl|cry|sobb|scream|shout|yell|sigh|pant|gasp|groan|grunt|cough|sniff|sniffl|whisper|sing|humm|whistl|clapp|cheer|applaud|ring|buzz|beep|bark|knock|bang|thud|speak|talk|chatter|mutter|mumbl|breath|moan|snor|giggl|snicker|growl|roar|rumbl|crash|play|narrat|exhal|inhal|scoff|stammer|stutter|hesitat|chew|retch|wheez|whimper|wail|weep|squeal|squeak|creak|clatter|click|rustl|honk|revv|screech|splash|whirr|toll|tick|howl|hiss|purr|chirp|chant|murmur|pray|read|imitat|mimick|mock|gulp|yawn|chok|cackl|continu)ing$/i;
  const TONGUE = /^(?:speaking |in )?(?:[A-Z][a-z]+ )?(?:english|spanish|french|german|italian|japanese|korean|chinese|mandarin|cantonese|russian|arabic|portuguese|hindi|latin|foreign language|sign language)(?: accent)?$/i;
  const JA_ROLE = /^(?:若い|年配の|中年の|老いた)?(?:男|女|男性|女性|男の子|女の子|少年|少女|子供|子ども|老人|老婆|客|店員|店主|教師|先生|生徒|医師|医者|看護師|刑事|警官|警察官|兵士|運転手|司会|司会者|記者|アナウンサー|キャスター|ナレーター|ナレーション|母|父|兄|弟|姉|妹|祖母|祖父|一同|全員|皆|みんな|[0-9０-９一二三四五六七八九十]+人)(?:たち|達)?(?:の声)?[ \u3000]?[0-9A-Z０-９Ａ-Ｚ]{0,2}$/;
  const JA_NOISE = /(?:音|声|笑い|笑う|泣き|ため息|溜め息|吐息|息|息遣い|悲鳴|歓声|拍手|雷鳴|銃声|爆発|音楽|曲|歌|いびき|うめき|せき|咳|咳払い|くしゃみ|舌打ち|ノック|ざわめき|どよめき|サイレン|チャイム|ベル|着信|鳴き|遠吠え|沈黙|静寂|無音|発言|語)$|^(?:BGM|ＢＧＭ)|♪|(?:で|ながら|つつ|まま|ように|げに|そうに)$|[一-龯々](?:った|いた|んだ|した|る|って|いて|んで|して)$/;
  const JA_NAME = /^(?:花|莉|美|詩|奏|鈴|琴|彩|綾|紫|天|朱|亜|羽|心|海|愛|希|結|凛|寿|茉|真|初|玲|梨|里|和|千|怜|絢|澄|叶)音$|^(?:美|千|優|結|由|里|万|詩)歌$/; // 音・歌 で終わる名前
  const KO_ROLE = /^(?:남자|여자|소년|소녀|아이|남자아이|여자아이|노인|경찰|의사|간호사|기자|앵커|손님|직원|선생님|함께|모두|일동|내레이션)\s?\d*$/;
  const KO_NOISE = /(?: - |다$|음$|소리$|웃음|재채기|기침|한숨|비명|박수|음악|효과음|며$|말투로$|♪)/;

  // 話し方・聞こえ方・場面の説明(ON PHONE・IN UNISON・QUIETLY・DEEP VOICE)。全部大文字の字幕では、名前と同じ形になる
  const HOW = /^(?:on|over|under|in|to|with|as|no|at|off)\s|\b(?:voice|accent|breath|unison|audio|narration|voiceover|flashback|credits|theme|pause|beat|muffled|distorted|slurred|deadpan|subtitled|translated|high-pitched|heartbeat|(?<!\b(?:van|von|mr\.?|mrs\.?|ms\.?|miss|dr\.?) )horn|tone|breaks|squeals?|mimics|imitates)\b|^(?:[a-z]{2,}(?:ing|ed|ful|less|ous|ic|ent|ant|ive|ish|[ai]b)ly|[a-z]+[io]nally|[a-z]{2,}(?:ic|[cgmrtu])ally|really|quietly|softly|loudly|slowly|quickly|calmly|weakly|hoarsely|angrily|happily|sleepily|wearily|sadly|gently|firmly|faintly|warmly|coldly|dryly|flatly|harshly|sternly)$/i;

  // うしろに付く「on phone」「over radio」など。全部大文字の字幕では、これも大文字
  const FAR = /,? (?:on|over|through|via|in|from) .+$/;
  const near = (x) => x.replace(/[a-z]/.test(x) ? FAR : new RegExp(FAR.source, 'i'), '');
  const AGE = /^(?:(?:young|old|older|little|teen|adult|real|fake) )+(?=[A-Z])/i; // young Sam

  // かっこの中身は何か。'name'=名前、'role'=名前の無い人、''=音の説明など
  function tagKind(x) {
    x = x.trim();
    if (/♪|["“”]/.test(x)) return '';
    if (/[가-힣]/.test(x)) return KO_ROLE.test(x.split('/')[0]) ? 'role' : KO_NOISE.test(x.split('/')[0]) ? '' : 'name';
    if (/[\u3040-\u30ff\u4e00-\u9fff]/.test(x)) {
      x = x.replace(/^(?:電話|無線|テレビ|ラジオ|録音|スピーカー|インターホン)[:：]/, '');
      return JA_ROLE.test(x) ? 'role' : JA_NOISE.test(x) && !JA_NAME.test(x) ? '' : 'name';
    }
    if (TONGUE.test(x)) return '';
    if (PERSON.test(x)) return 'role';
    x = x.replace(AGE, '');
    if (/^[A-Z]\S*ing$/i.test(x)) return /^[A-Z]/.test(x) && !DOING.test(x) ? 'name' : '';
    if (NOISE.test(x) || HOW.test(x) || !/^[A-Z]/.test(x)) return '';
    const n = near(x);
    return /^[A-Z]\S*(?:(?: |, | and | & )(?:[A-Z]\S*|\d+|de|van|von|da|the|and)){0,4}$/.test(n) ? 'name' : '';
  }
  // 名札を、画面に出す呼び名に直す(電話ごし、などは落とす)
  function tagName(x) {
    x = x.trim();
    const m = PERSON.exec(x);
    if (m) {
      const far = /\b(?:tv|television)\b/i.test(m[4] || '') ? 'テレビの' : /\bradio\b/i.test(m[4] || '') ? '無線の' : /\bphone\b/i.test(m[4] || '') ? '電話の' : '';
      return far + m[1].toLowerCase().split(' ').filter(Boolean).map((a) => SIDE[a]).join('') + ROLE[m[2].toLowerCase()] + (m[3] || '');
    }
    x = near(x.replace(AGE, '').replace(/^(?:電話|無線|テレビ|ラジオ|録音|スピーカー|インターホン)[:：]/, '')).split('/')[0];
    return /[a-z]/.test(x) ? x : x.toLowerCase().replace(/(^|[ .'’-])([a-z])/g, (y, a, b) => a + b.toUpperCase());
  }

  // 1枚の字幕を、話し手ごとに分ける。[{ t: 言葉, d: もとの「-」, k: 何人めか(セリフでなければ -1), tag, role }]
  //   keep=音の説明も残す、named=名札を外して tag に入れる(偽なら、音の説明と同じに扱う)
  function says(text, lang, keep, named) {
    const cjk = CJK.test(lang || '');
    const tags = [];
    let ls = text.split('\n');
    if (named) {
      let late = false; // 2行目より下に名札がある=2人の会話
      ls = ls.map((l, i) => {
        const m = /^((?:[-–—−－‐‑ー]|(?:>|＞){2,3})?\s*)(.*)$/.exec(l);
        const n = ls[i + 1];
        const more = !!n && !DASH.test(n) && !TAG.test(n);
        const b = TAG.exec(m[2]);
        let kind = '';
        let rest = '';
        let tag = '';
        if (b) {
          kind = b[2].trim() || more ? tagKind(b[1]) : '';
          tag = b[1];
          rest = b[2];
        } else if (!cjk) {
          const c = CAPS.exec(m[2]);
          if (c && !NOTNAME.test(c[1]) && (c[2] || more)) {
            kind = PERSON.test(c[1]) ? 'role' : 'name';
            tag = c[1];
            rest = c[2];
          }
        }
        if (!kind) return l;
        if (i) late = true;
        tags.push({ tag, role: kind === 'role' });
        return (/^[>＞]/.test(m[1]) ? '' : m[1]) + '\ue000' + (tags.length - 1) + '\ue001' + rest;
      });
      // 名札で始まる行は、話し手の変わり目。線が無ければ足す(線がはじめの行にだけ付いている字幕もある)
      if (late) {
        const bar = ls.some((l) => DASH.test(l));
        ls = ls.map((l, i) => (l[0] === '\ue000' || (!i && !bar) ? '- ' + l : l));
      }
    }
    const t = ls.join('\n');
    const out = [];
    let k = 0;
    for (const l of flow(keep ? t : noSfx(t, lang), lang).split('\n')) {
      const m = /\ue000(\d+)\ue001/.exec(l);
      const x = l.replace(/\ue000\d+\ue001\s*/g, '');
      const d = DASH.test(x) ? /^[-–—−－‐‑ー]\s*/.exec(x)[0] : '';
      const w = x.slice(d.length).trim();
      if (!w || /^[-–—−－‐:.…\s]*$/.test(w)) continue;
      const talk = !/^[♪♫#]/.test(w) && (!keep || !!noSfx(w, lang));
      out.push({ t: w, d, k: talk ? k++ : -1, ...(m ? tags[+m[1]] : { tag: '', role: false }) });
    }
    // 「—and then」のように、前の文から続くしるしの線は、会話の線ではないので残す
    if (out.length === 1 && /^[–—]$/.test(out[0].d)) out[0] = { ...out[0], t: out[0].d + out[0].t, d: '' };
    return out;
  }
  // 分けたものを、ふつうの字幕の形に戻す
  const joined = (ss) => (ss.length > 1 ? ss.map((x) => (x.d || '- ') + x.t).join('\n') : ss.length ? ss[0].t : '');

  // 字幕の全部を、1人のセリフずつに分けて並べる。o=何枚めの字幕か、k=その中の何人めか
  function turns(cues, lang) {
    const out = [];
    cues.forEach((c, o) => {
      if (!c.sfx) for (const x of says(c.t, lang, false, true)) if (x.k >= 0) out.push({ o, k: x.k, s: c.s, e: c.e, t: x.t, tag: x.tag, role: x.role });
    });
    return out;
  }

  // やさしい言い方に直すときの1つ分に分ける。1人の文は、何枚かにまたがっていても1つにまとめ、2人の枚は1人ずつに分ける
  //   [{ i, j: 何枚めから何枚めまで, k: 何人めか, s, e, t }]
  function sentences(cues, lang) {
    const ts = turns(cues, lang);
    const out = [];
    let run = [];
    const flush = () => {
      for (const u of units(run, lang)) {
        const g = run.slice(u.i, u.j + 1);
        out.push({ i: g[0].o, j: g[g.length - 1].o, k: 0, s: u.s, e: u.e, t: g.map((x) => x.t).join(' ') });
      }
      run = [];
    };
    ts.forEach((x, n) => {
      const two = [ts[n - 1], ts[n + 1]].some((y) => y && y.o === x.o);
      if (two || x.tag) flush();
      if (two) out.push({ i: x.o, j: x.o, k: x.k, s: x.s, e: x.e, t: x.t });
      else run.push(x);
    });
    flush();
    return out;
  }

  /* ---------- 2言語を組にする ---------- */

  // それぞれの1枚について、相手の言語のどの1枚(複数もあり)が同じセリフかを決める
  function pair(A, B) {
    const ab = A.map(() => []);
    const ba = B.map(() => []);
    const all = [];
    let j0 = 0;
    for (let i = 0; i < A.length; i++) {
      const a = A[i];
      while (j0 < B.length && B[j0].e < a.s - 30) j0++;
      for (let j = j0; j < B.length && B[j].s < a.e; j++) {
        const b = B[j];
        const ov = Math.min(a.e, b.e) - Math.max(a.s, b.s);
        if (ov > 0) all.push({ i, j, ov, ra: ov / (a.e - a.s), rb: ov / (b.e - b.s) });
      }
    }
    const bestA = new Map();
    const bestB = new Map();
    for (const x of all) {
      if (!(bestA.get(x.i)?.ov >= x.ov)) bestA.set(x.i, x);
      if (!(bestB.get(x.j)?.ov >= x.ov)) bestB.set(x.j, x);
    }
    for (const x of all) {
      // かすっているだけの隣の1枚は、組にしない
      const top = bestA.get(x.i) === x || bestB.get(x.j) === x;
      if (x.ra >= 0.6 || x.rb >= 0.6 || (top && (x.ov >= 0.35 || x.ra >= 0.4 || x.rb >= 0.4))) {
        ab[x.i].push(x.j);
        ba[x.j].push(x.i);
      }
    }
    // 重なりが無くても、すぐ隣(0.8秒以内)に相手のいない1枚があれば組にする
    for (let i = 0; i < A.length; i++) {
      if (ab[i].length) continue;
      let hit = -1;
      let near = 0.8;
      for (let j = lower(B, A[i].s - 6); j < B.length && B[j].s < A[i].e + near; j++) {
        if (ba[j].length) continue;
        const d = Math.max(B[j].s - A[i].e, A[i].s - B[j].e, 0);
        if (d < near) {
          near = d;
          hit = j;
        }
      }
      if (hit >= 0) {
        ab[i].push(hit);
        ba[hit].push(i);
      }
    }
    return { ab, ba };
  }

  // 始まりが t 以上の、最初の番号
  function lower(cues, t) {
    let lo = 0;
    let hi = cues.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (cues[m].s < t) lo = m + 1;
      else hi = m;
    }
    return lo;
  }

  // t に出ている1枚の番号(重なっていれば全部)
  function at(cues, t) {
    const out = [];
    for (let i = lower(cues, t + 1e-6) - 1, k = 0; i >= 0 && k < 6; i--, k++) if (cues[i].e > t) out.unshift(i);
    return out;
  }

  // いま出すもの。片方が少し早く消えたり遅れて出たりしても、同じセリフのあいだは2つとも出しておく
  function show(A, B, link, t) {
    let a = at(A, t);
    let b = at(B, t);
    if (a.length && !b.length) {
      const c = [...new Set(a.flatMap((i) => link.ab[i]))];
      b = c.length > 1 ? [c.reduce((p, q) => (Math.abs(mid(B[q]) - t) < Math.abs(mid(B[p]) - t) ? q : p))] : c;
    } else if (b.length && !a.length) {
      const c = [...new Set(b.flatMap((j) => link.ba[j]))];
      a = c.length > 1 ? [c.reduce((p, q) => (Math.abs(mid(A[q]) - t) < Math.abs(mid(A[p]) - t) ? q : p))] : c;
    } else if (a.length === 1 && b.length === 1 && link.ab[a[0]].length && !link.ab[a[0]].includes(b[0])) {
      // 区切りのずれで、となりのセリフの日本語が出ているあいだは、英語の相手のうち、いまにいちばん近い1枚にする
      const far = (j) => Math.max(B[j].s - t, t - B[j].e);
      b = [link.ab[a[0]].reduce((p, q) => (far(q) < far(p) ? q : p))];
    }
    return { a, b };
  }
  const mid = (c) => (c.s + c.e) / 2;

  /* ---------- くり返しの単位 ---------- */

  // 何枚かに分かれた1つの文を、まとめて1つにする。from は、句点の付き方を見る字幕(やさしい英語に替えた分で、見立てが変わらないように)
  function units(cues, lang, from = cues) {
    const out = [];
    let u = null;
    // 句点を付けない字幕(日本語・韓国語や、句読点の無い自動字幕)は、1枚を1つの文とみなす
    const solo = /^(ja|zh|yue|ko)/.test(lang || '') || (from.length > 8 && from.filter((c) => END.test(c.t)).length < from.length * 0.2);
    cues.forEach((c, i) => {
      const n = cues[i + 1];
      if (!u) u = { i, j: i, s: c.s, e: c.e };
      else {
        u.j = i;
        u.e = Math.max(u.e, c.e);
      }
      const last = c.t.split(/\s+/).pop() || '';
      const done = solo || c.sfx || (END.test(c.t) && !ABBR.test(last)) || DASH.test(c.t);
      const far = !n || n.s - c.e > 0.8 || n.e - u.s > 11 || DASH.test(n.t);
      if (done || far) {
        out.push(u);
        u = null;
      }
    });
    return out;
  }

  // 「もう一度」で戻る先。文の頭を過ぎてすぐ(1秒以内)に押したら、ひとつ前の文へ
  function backTo(us, t, again) {
    let k = -1;
    for (let i = 0; i < us.length && us[i].s <= t + 0.05; i++) k = i;
    if (k < 0) return null;
    if (again && t - us[k].s < 1 && k > 0) k--;
    return us[k];
  }
  const nextOf = (us, t) => us.find((u) => u.s > t + 0.15) || null;

  /* ---------- 単語 ---------- */

  const WORD = /[A-Za-z\u00c0-\u024f]+(?:['’][A-Za-z\u00c0-\u024f]+)*(?:-[A-Za-z\u00c0-\u024f]+)*['’]?/g;

  // 文を「押せる単語」と「それ以外」に分ける
  function tokens(t, lang) {
    const out = [];
    const put = (s, w) => {
      if (s) out.push(w ? { t: s, w: true } : { t: s });
    };
    if (/^(ko|ja|zh|yue|th)/.test(lang || '') && typeof Intl !== 'undefined' && Intl.Segmenter) {
      if (/^ko/.test(lang)) {
        for (const m of t.matchAll(/([\p{L}\p{N}]+)|([^\p{L}\p{N}]+)/gu)) put(m[0], !!m[1]);
        return out;
      }
      for (const g of new Intl.Segmenter(lang, { granularity: 'word' }).segment(t)) put(g.segment, g.isWordLike);
      return out;
    }
    let i = 0;
    for (const m of t.matchAll(WORD)) {
      put(t.slice(i, m.index));
      // 「Walkin'」の ' は残し、引用符の終わりの ' は外す
      const w = /['’]$/.test(m[0]) && !/in['’]$/i.test(m[0]) ? m[0].slice(0, -1) : m[0];
      put(w, true);
      i = m.index + w.length;
    }
    put(t.slice(i));
    return out;
  }

  // 形の変わる動詞・名詞・形容詞(辞書の見出しへ戻すため)
  const IRR = 'am:be is:be are:be was:be were:be been:be being:be has:have had:have having:have does:do did:do done:do goes:go went:go gone:go said:say says:say made:make knew:know known:know got:get gotten:get took:take taken:take came:come saw:see seen:see thought:think gave:give given:give told:tell felt:feel left:leave kept:keep let:let began:begin begun:begin showed:show shown:show heard:hear ran:run brought:bring wrote:write written:write sat:sit stood:stand lost:lose paid:pay met:meet led:lead understood:understand spoke:speak spoken:speak read:read spent:spend grew:grow grown:grow won:win bought:buy sent:send built:build fell:fall fallen:fall cut:cut sold:sell drove:drive driven:drive broke:break broken:break held:hold chose:choose chosen:choose ate:eat eaten:eat wore:wear worn:wear threw:throw thrown:throw caught:catch taught:teach slept:sleep drew:draw drawn:draw flew:fly flown:fly hid:hide hidden:hide sang:sing sung:sing drank:drink drunk:drink swam:swim swum:swim rang:ring rung:ring sank:sink sunk:sink stole:steal stolen:steal woke:wake woken:wake shook:shake shaken:shake forgot:forget forgotten:forget forgave:forgive forgiven:forgive bit:bite bitten:bite beat:beat beaten:beat became:become blew:blow blown:blow bent:bend bled:bleed bred:breed burnt:burn dealt:deal dug:dig dreamt:dream fed:feed fought:fight found:find fled:flee froze:freeze frozen:freeze hung:hang hit:hit hurt:hurt laid:lay lain:lie lay:lie lent:lend lit:light meant:mean rode:ride ridden:ride rose:rise risen:rise sought:seek shot:shoot shut:shut shrank:shrink shrunk:shrink slid:slide spun:spin split:split spread:spread sprang:spring stuck:stick stung:sting struck:strike swore:swear sworn:swear swept:sweep swung:swing tore:tear torn:tear wept:weep wound:wind withdrew:withdraw withdrawn:withdraw undid:undo undone:undo overcame:overcome mistook:mistake mistaken:mistake proven:prove lied:lie lying:lie dying:die tying:tie better:good best:good worse:bad worst:bad more:many most:many less:little least:little further:far farther:far men:man women:woman children:child people:person feet:foot teeth:tooth mice:mouse geese:goose lives:life wives:wife knives:knife wolves:wolf leaves:leaf thieves:thief shelves:shelf selves:self halves:half'
    .split(' ')
    .reduce((m, x) => {
      const [a, b] = x.split(':');
      (m[a] = m[a] || []).push(b);
      return m;
    }, {});
  const GLUE = { "gonna": 'going to', "wanna": 'want to', "gotta": 'got to', "kinda": 'kind of', "sorta": 'sort of', "lemme": 'let me', "gimme": 'give me', "dunno": "don't know", "ain't": 'is not', "y'all": 'you all', "c'mon": 'come on', "'cause": 'because', "outta": 'out of', "whatcha": 'what are you', "coulda": 'could have', "shoulda": 'should have', "woulda": 'would have', "hafta": 'have to', "gotcha": 'got you', "ma'am": "ma'am", "o'clock": "o'clock", "can't": 'cannot', "won't": 'will not', "shan't": 'shall not', "let's": 'let us' };

  // 辞書で引くときの候補(前にあるものほど、もとの形に近い)
  function lemmas(word) {
    const raw = word.toLowerCase().replace(/’/g, "'");
    const w = raw.replace(/^'+|'+$/g, '');
    const out = [w];
    const add = (...x) => x.forEach((y) => y && y.length > 1 && !out.includes(y) && out.push(y));
    const glue = GLUE[raw] || GLUE[w];
    if (glue) add(glue, ...glue.split(' '));
    let b = w;
    const m = /^(.+?)(n't|'s|'re|'ve|'ll|'d|'m)$/.exec(w);
    if (m) {
      b = m[1];
      add(b);
    }
    if (/in$/.test(b) && /in['’]$/i.test(word)) {
      b += 'g';
      add(b);
    }
    (IRR[b] || []).forEach((x) => add(x));
    const e = (re, ...to) => {
      if (re.test(b)) add(...to.map((r) => b.replace(re, r)));
    };
    e(/ies$/, 'y', 'ie');
    e(/ves$/, 'f', 'fe', 've');
    e(/(s|x|z|ch|sh|o)es$/, '$1');
    if (/[^s]s$/.test(b)) add(b.slice(0, -1));
    e(/ied$/, 'y', 'ie');
    e(/([bdfgklmnprtvz])\1ed$/, '$1', '$1$1');
    e(/ed$/, '', 'e');
    e(/([bdfgklmnprtvz])\1ing$/, '$1', '$1$1');
    e(/ying$/, 'ie', 'y');
    e(/ing$/, '', 'e');
    e(/([bdfgklmnprtvz])\1e(r|st)$/, '$1');
    e(/ie(r|st)$/, 'y');
    e(/e(r|st)$/, '', 'e');
    e(/ily$/, 'y');
    e(/ably$/, 'able');
    e(/ibly$/, 'ible');
    e(/ically$/, 'ic', 'ical');
    e(/ly$/, '', 'le');
    e(/ness$/, '');
    if (b.includes('-')) add(b.replace(/-/g, ''), b.replace(/-/g, ' '), ...b.split('-'));
    return out;
  }

  /* ---------- どの字幕を出すか ---------- */

  const lang0 = (l) => (l || '').toLowerCase().split(/[-_]/)[0];
  // ある言葉の字幕を、よい順に並べる(手作り → 自動、ふつう → 音の説明つき)
  function rank(list, lang, want) {
    const w = (want || '').toLowerCase();
    const sc = (t) => (t.auto ? 0 : 8) + (t.cc ? 0 : 4) + (w && t.lang.toLowerCase() === w ? 2 : 0) + (/^(en|en-us|ja|ja-jp|ko|ko-kr)$/i.test(t.lang) ? 1 : 0);
    return list
      .filter((t) => lang0(t.lang) === lang)
      .map((t, i) => ({ t, i, s: sc(t) }))
      .sort((x, y) => y.s - x.s || x.i - y.i)
      .map((x) => x.t);
  }
  // 上の段(学ぶ言葉)と下の段(日本語)の候補。前のものほどよく、取れなければ次をためす。
  // orig=作品のもとの言葉、mine=本人が前に選んだもの({a:{id,lang}, b:{id,lang}|0})
  function choose(list, orig, mine) {
    const m = mine || {};
    const by = (v) => (v ? [...list.filter((t) => t.id === v.id && lang0(t.lang) === lang0(v.lang)), ...rank(list, lang0(v.lang), v.lang)] : []);
    const o = lang0(orig);
    const uniq = (xs) => [...new Set(xs)];
    const a = uniq([...by(m.a), ...(o && o !== 'ja' ? rank(list, o, orig) : []), ...rank(list, 'en', ''), ...(o ? [] : list.filter((t) => lang0(t.lang) !== 'ja'))]);
    const top = a.length ? lang0(a[0].lang) : '';
    const b = m.b === 0 ? [] : uniq([...by(m.b), ...rank(list, 'ja', '')]).filter((t) => lang0(t.lang) !== top || (m.b && t.id === m.b.id));
    // 上の段の言葉がそろわないときに、ほかの言葉へずれないよう、同じ言葉の中だけで次をためす
    return { a: a.filter((t) => lang0(t.lang) === top), b };
  }

  root.FutaCore = { rank, choose, unent, tidy, parseVtt, parseTtml, parseJson3, wordsToCues, cut, flow, noSfx, tagKind, tagName, says, joined, turns, sentences, pair, at, show, lower, units, backTo, nextOf, tokens, lemmas };
})(typeof globalThis !== 'undefined' ? globalThis : this);
/* ui.js */
// 見る画面。動画の上に、字幕2段と親指で押すボタンを重ねる。
// サービスごとの違いは「つなぎ役(ad)」に任せ、この画面はどのサービスでも同じ動きにする。
//
// つなぎ役 ad: { time(), duration(), playing(), play(), pause(), seek(秒), rate(速さ), ad(), title(), extra(), shift(秒)=字幕の時刻の直し }
// ad() は、広告中なら 'ad'、サイトが何か聞いているなら 'ask'、見終わりの画面なら 'end'、ふだんは空
// まわり env : { prefs(), savePrefs(p), dict(語,言語), explain(中身), save(中身), unsave(id), native(名前,中身), leave(), pick(段,字幕), audio(番号),
//   again()=字幕を入れ直す, whoNow()=名前のいまの様子の文, easy()=英語のむずかしさを変えた, look()=アプリ全体の明るさ(受け取れるアプリだけ), setLook(値),
//   room(場所)=右(たて向きでは下)に一覧を出したので、動画をここへ収める。空なら画面いっぱい, sentence(中身)=1文のくわしい説明, idiom()=熟語の線を出す・出さないを変えた, full()=全画面(パソコンだけ) }
//
// YouTube などは innerHTML を使わせない(Trusted Types)ので、部品は1つずつ作る。
(function (root) {
  'use strict';
  const C = root.FutaCore;

  /* ---------- 部品 ---------- */

  const NS = 'http://www.w3.org/2000/svg';
  const SHAPE = {
    back: ['M14.5 5 7.5 12l7 7'],
    again: ['M4.6 12.4a7.4 7.4 0 1 0 2.3-5.6', 'M4.4 3.9v4.3h4.3'],
    play: ['*M8.2 5.3v13.4c0 .7.8 1.1 1.3.7l10-6.7a.9.9 0 0 0 0-1.4l-10-6.7c-.5-.4-1.3 0-1.3.7z'],
    pause: ['*M7.2 5h3.3v14H7.2zM13.5 5h3.3v14h-3.3z'],
    prev: ['M17.5 6.2 10 12l7.5 5.8z', 'M6.7 6v12'],
    next: ['M6.5 6.2 14 12l-7.5 5.8z', 'M17.3 6v12'],
    gear: ['M4 7.5h9M17.5 7.5H20M4 16.5h2.5M11 16.5h9', 'M15.2 5.2a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6zM8.7 14.2a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6z'],
    list: ['M4 6.5h16M4 12h16M4 17.5h9'],
    star: ['M12 4l2.4 5 5.4.8-3.9 3.8.9 5.4-4.8-2.6-4.8 2.6.9-5.4-3.9-3.8 5.4-.8z'],
    sound: ['M4 9.7v4.6h3.2L11.5 18V6L7.2 9.7z', 'M14.8 9.4a3.7 3.7 0 0 1 0 5.2M17.3 7a7.2 7.2 0 0 1 0 10'],
    close: ['M6.5 6.5l11 11M17.5 6.5l-11 11'],
    loop: ['M6.5 8.5h9a3 3 0 0 1 3 3v.5M17.5 15.5h-9a3 3 0 0 1-3-3V12', 'M9 5.8 6.2 8.5 9 11.2M15 12.8l2.8 2.7L15 18.2'],
    book: ['M12 6.6C10.4 5.4 8 5 4.6 5v12.6c3.4 0 5.8.4 7.4 1.6 1.6-1.2 4-1.6 7.4-1.6V5C16 5 13.6 5.4 12 6.6z', 'M12 6.6v12.6'],
    look: ['M10.6 4.6a6 6 0 1 0 0 12 6 6 0 0 0 0-12z', 'M15.1 15.1 20 20'],
    full: ['M4.5 9.2V4.5h4.7M14.8 4.5h4.7v4.7M19.5 14.8v4.7h-4.7M9.2 19.5H4.5v-4.7'],
    skip: ['M5.5 6.2 13 12l-7.5 5.8zM13 6.2 20.5 12 13 17.8z'],
    people: ['M9 11.3a3.3 3.3 0 1 0 0-6.6 3.3 3.3 0 0 0 0 6.6zM3.4 19c.3-3.2 2.5-5.1 5.6-5.1s5.3 1.9 5.6 5.1', 'M15.3 5a3.2 3.2 0 0 1 0 6M17.1 14.2c2 .6 3.2 2.3 3.5 4.8'],
  };
  function icon(name, size) {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.style.width = s.style.height = 'calc(' + (size || 24) + 'px*var(--z,1))';
    s.setAttribute('aria-hidden', 'true');
    for (const d of SHAPE[name]) {
      const p = document.createElementNS(NS, 'path');
      const fill = d[0] === '*';
      p.setAttribute('d', fill ? d.slice(1) : d);
      p.setAttribute('class', fill ? 'f' : 'l');
      s.appendChild(p);
    }
    return s;
  }
  function el(tag, cls, ...kids) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
    return e;
  }
  // 字を取り替える(同じ字なら何もしない)
  const put = (e, s) => e.textContent !== s && e.replaceChildren(el('span', 'leaf', s));
  // 押されたら f。iPhone は、押しているあいだに字幕が替わると click をくれないことがある(新しく出た単語を「先に見せる物」とみなす)。
  // ほかの指が画面に乗ったままのときも、くれない。そこで、指を離した知らせで動かす。click は、マウスと読み上げのために残す
  let flowed = 0; // 設定や一覧が、指の勢いで最後に流れたとき
  // 少し長めに押すと、touchend で止めたはずの click が、あとから届くことがある(iOS 27 で確かめた。離して 0.02〜2.5秒後。とても遅い台では8秒)。
  // そのままだと2回押したことになり、くり返しや意味のカードがすぐ消える。次に指を置くまでに届いた物は、もう動かした分の残りなので捨てる
  let done = -1e9; // 指を離した知らせで、最後に動かしたとき
  const anew = () => (done = -1e9);
  addEventListener('touchstart', anew, { capture: true, passive: true });
  addEventListener('pointerdown', (e) => e.pointerType === 'mouse' && anew(), true);
  for (const n of ['mousedown', 'mouseup', 'click']) {
    addEventListener(n, (e) => {
      if (!e.detail || performance.now() - done > 20000) return; // detail が 0 なのは、キーボード・読み上げ・台本が押した物
      e.stopImmediatePropagation();
      e.preventDefault();
    }, true);
  }
  let typed = null; // 開いている画面の、キーを受ける係。サイトより先に受けられるように、はじめから見張っておく
  addEventListener('keydown', (e) => typed && typed(e), true);
  // 指を置いた所から、押したとは言えないほど動いたか
  const slid = (p, s) => Math.hypot(p.clientX - s.x, p.clientY - s.y) > Math.max(10, innerWidth * 0.018);
  function onPress(b, f) {
    let d = null; // 指を置いた所
    b.addEventListener('click', (e) => (e.stopPropagation(), f(e)));
    b.addEventListener('touchstart', (e) => {
      const p = e.changedTouches[0];
      const box = b.closest('.body');
      d = { id: p.identifier, x: p.clientX, y: p.clientY, box, top: box ? box.scrollTop : 0, flow: !!box && performance.now() - flowed < 200 };
    }, { passive: true });
    b.addEventListener('touchend', (e) => {
      const p = e.changedTouches[0];
      const s = d;
      d = null;
      if (!s || s.id !== p.identifier || !e.cancelable || slid(p, s)) return;
      if (s.flow || (s.box && Math.abs(s.box.scrollTop - s.top) > 1)) return; // 流れているのを止めただけ・送っただけ
      e.preventDefault(); // ふつうは、これでこのあとの click が来なくなる
      done = performance.now();
      f(e);
    });
  }
  function button(cls, label, on, ...kids) {
    const b = el('button', cls, ...kids);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    onPress(b, (e) => on(e, b));
    return b;
  }

  const SHORT = { en: '英', ja: '日', ko: '韓', zh: '中', fr: '仏', es: '西', de: '独', it: '伊', pt: '葡', ru: '露', th: 'タイ', hi: '印' };
  const LONG = { en: '英語', ja: '日本語', ko: '韓国語', zh: '中国語', fr: 'フランス語', es: 'スペイン語', de: 'ドイツ語', it: 'イタリア語', pt: 'ポルトガル語', ru: 'ロシア語', th: 'タイ語', hi: 'ヒンディー語' };
  const base = (l) => (l || '').toLowerCase().split(/[-_]/)[0];
  const short = (l) => SHORT[base(l)] || base(l).toUpperCase() || '？';
  let intl = null;
  const long = (l) => {
    if (!l) return '';
    if (LONG[base(l)]) return LONG[base(l)];
    try {
      intl = intl || new Intl.DisplayNames(['ja'], { type: 'language' });
      return intl.of(base(l)) || l;
    } catch (e) {
      return l;
    }
  };
  const hms = (s) => {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor(s / 60) % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0');
  };

  /* ---------- 見た目 ---------- */

  const CSS = `
:host { all: initial; position: fixed; inset: 0; z-index: 2147483647; display: none; contain: strict;
  --fs: min(5.7vh, 2.65vw); --k: 1; --accent: #ffc04d;
  --l: max(14px, env(safe-area-inset-left), var(--sl, 0px)); --r: max(14px, env(safe-area-inset-right), var(--sr, 0px));
  --t: max(10px, env(safe-area-inset-top), var(--st, 0px)); --b: max(12px, env(safe-area-inset-bottom), var(--sb, 0px));
  font-family: -apple-system, 'Hiragino Sans', 'Hiragino Kaku Gothic ProN', 'Noto Sans JP', 'Yu Gothic UI', Meiryo, system-ui, sans-serif;
  color: #fff; -webkit-font-smoothing: antialiased; -webkit-text-size-adjust: 100%; -webkit-tap-highlight-color: transparent;
  user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; touch-action: manipulation; }
:host(.on) { display: block; }
/* カード・設定・一覧の色(動画の上に重ねる字やボタンは、どちらの明るさでも同じ) */
.wrap { --pan: #18181a; --crd: #1c1c1e; --ink: #fff; --rule: rgba(255,255,255,.12); --key: rgba(255,255,255,.12); --onb: #fff; --ont: #111; --now: rgba(255,192,77,.2); --tap: rgba(255,255,255,.16); --mk: #ffc04d; --dim: .62; --dot: rgba(255,255,255,.34); }
.wrap.day { --pan: #fff; --crd: #fff; --ink: #1f1f1f; --rule: #e3e2df; --key: #efeeeb; --onb: #1f1f1f; --ont: #fff; --now: rgba(232,116,0,.14); --tap: rgba(0,0,0,.07); --mk: #d96a00; --dim: .74; --dot: rgba(0,0,0,.3); }
@media (orientation: portrait) { :host { --fs: min(4.9vw, 2.75vh); } }
/* 2回押しで拡大しない指定。この箱(shadow)の中には外側の指定が届かないので、全部の部品に付ける */
* { box-sizing: border-box; touch-action: manipulation; }
/* パソコンの一覧や設定の右はしに、白い太い棒が出ないように */
@media (hover: hover) and (pointer: fine) { * { scrollbar-width: thin; scrollbar-color: rgba(128,128,128,.55) transparent; } }
button { all: unset; box-sizing: border-box; cursor: pointer; touch-action: manipulation; }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
svg { display: block; }
svg .l { fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
svg .f { fill: currentColor; }
/* 場面: 動画と重ねる物の全部。一覧を出しているあいだは、その分だけせまくなる(--dr 右・--db 下) */
.scene { position: absolute; inset: 0 var(--dr, 0px) var(--db, 0px) 0; }
.dock .scene { --r: 14px; --fs: min(5vh, calc((100vw - var(--dr, 0px)) * .036)); }
.dock.low .scene { --r: var(--l); --b: 10px; --fs: min(4.6vw, 2.6vh); }
.dock.low .toast { top: calc(var(--t) + 6px); }
.touch { position: absolute; inset: 0; touch-action: none; }
.mouse:not(.bars) .touch { cursor: none; }
/* 層: パソコン用のページは縮めて表示される。そのとき iPhone は、層の一部だけを描き直すと、境目に細い線(消したはずの字の切れ端)を残す。
   そこで、変わる物を1つずつ別の層にして、いつも層ごと丸ごと描かせる。字(.leaf)は、変わるたびに新しい部品に取り替える */
.leaf, .hide, .side, .round, .round svg, .hop, .shade, .top, .name, .ib, .seg button, .mid, .mid button, .mid svg, .bottom, .seek i, .seek u, .seek em, .chip, .card, .card > *, .panel, .ph, .opts button, .row.now, .pp, .toast, .extra button, .note { will-change: transform; }
.leaf { display: block; }

/* 字幕 */
.subs { position: absolute; left: calc(var(--l) + 8px); right: calc(var(--r) + 8px); bottom: calc(var(--b) + var(--lift, 0px)); display: flex; flex-direction: column; align-items: center; gap: .18em;
  font-size: calc(var(--fs) * var(--k)); text-align: center; pointer-events: none; transition: bottom .22s ease; }
.bars .subs, .mouse .subs { bottom: max(calc(var(--b) + 58px), calc(var(--b) + var(--lift, 0px))); }
.line { max-width: min(100%, 34em); line-height: 1.34; font-weight: 700; text-wrap: balance; white-space: pre-line; padding: .02em .3em; }
.line.b { font-size: .84em; font-weight: 600; line-height: 1.38; max-width: min(100%, 38em); }
.w, .nm, .was { pointer-events: auto; }
.line:empty { display: none; }
.edge .line { text-shadow: 0 0 .1em #000, 0 0 .16em #000, .055em .055em .03em #000, -.055em .055em .03em #000, .055em -.055em .03em #000, -.055em -.055em .03em #000, 0 .08em .2em rgba(0,0,0,.9); }
.box .line .in { background: rgba(0,0,0,.74); padding: .1em .42em .12em; border-radius: .18em; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
.w { border-radius: .2em; padding: .16em .02em; margin: -.16em -.02em; cursor: pointer; }
.w.sel { background: var(--accent); color: #1a1408; text-shadow: none; }
/* 熟語・決まり文句。押すと、まとめて意味が出る */
.idm { text-decoration: underline; text-decoration-color: var(--mk); text-decoration-thickness: .07em; text-underline-offset: .2em; text-decoration-skip-ink: none; }
/* だれのセリフか。セリフの左に(名前)。押す所は、字より上下に広くとる */
.nm { display: inline-block; font-size: .74em; line-height: 1.2; padding: .46em .1em; margin: -.46em .12em -.46em -.2em; color: var(--c, #e9e9e9); cursor: pointer; white-space: nowrap; font-feature-settings: 'palt'; }
.was { display: inline-block; font-size: .5em; font-weight: 700; line-height: 1; padding: .62em .95em; margin: -.3em 0 -.3em .8em; border-radius: 9em; background: rgba(0,0,0,.5); color: rgba(255,255,255,.86); text-shadow: none; vertical-align: .22em; position: relative; }
.was::after { content: ''; position: absolute; inset: -9px -14px -9px -7px; }
.hide { display: inline-flex; align-items: center; gap: .4em; font-size: .62em; font-weight: 600; padding: .32em .95em; border-radius: 9em; background: rgba(0,0,0,.46); color: rgba(255,255,255,.78); pointer-events: auto; min-height: 30px; }
.hide::before { content: ''; width: .5em; height: .5em; border-radius: 50%; background: var(--accent); }
.just { opacity: .78; }

/* 親指のボタン(いつも出ている。さわっていない間はうすく) */
.side { position: absolute; bottom: calc(var(--b) + 26%); display: flex; flex-direction: column; gap: 14px; opacity: .42; transition: opacity .25s; }
.side.left { left: max(10px, calc(var(--l) - 42px)); }
.side.right { right: max(10px, calc(var(--r) - 42px)); }
.bars .side, .side:active, .wake .side { opacity: 1; }
/* iPhone の横向き: 画面の横のまん中にはカメラの穴がある。そのすぐ下に2つ置き、字幕の行とも重ねない。帯は、あいだに収める */
@media (min-aspect-ratio: 8/5) {
  .side { bottom: var(--b); gap: 8px; }
  .side .round { width: 52px; height: 52px; }
  .subs { left: max(calc(var(--l) + 18px), 74px); right: max(calc(var(--r) + 18px), 74px); }
}
.round { width: 58px; height: 58px; border-radius: 50%; background: rgba(20,20,20,.58); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; font-size: 9.5px; font-weight: 700; line-height: 1.1; }
.round:active { background: rgba(255,255,255,.3); }
.round.lit { background: var(--accent); color: #1a1408; opacity: 1; }
.round b { font-size: 19px; font-weight: 800; }
.slow b { font-size: 15px; line-height: 24px; letter-spacing: -.02em; }
/* 一覧を出しているあいだは、動画の下のすき間に、小さめに置く */
.dock .side { gap: 7px; bottom: calc(var(--b) - 4px); }
.dock .side .round { width: 50px; height: 50px; }
.dock .subs { left: max(calc(var(--l) + 18px), 70px); right: 70px; }
.dock .side.right { right: 10px; }
.dock .side { opacity: .72; }
/* 左右を2回押したときの、10秒の知らせ */
.hop { position: absolute; top: 0; bottom: 0; width: 36%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; font-size: 15px; font-weight: 800; text-shadow: 0 1px 4px #000; background: rgba(255,255,255,.13); opacity: 0; pointer-events: none; transition: opacity .25s; }
.hop.l { left: 0; border-radius: 0 50% 50% 0 / 0 100% 100% 0; }
.hop.r { right: 0; border-radius: 50% 0 0 50% / 100% 0 0 100%; }
.hop.on { opacity: 1; transition: none; }

/* 上と下の帯 */
.shade { position: absolute; left: 0; right: 0; height: 34%; pointer-events: none; opacity: 0; transition: opacity .22s; }
.shade.t { top: 0; background: linear-gradient(rgba(0,0,0,.72), transparent); }
.shade.d { bottom: 0; background: linear-gradient(transparent, rgba(0,0,0,.78)); }
.bars .shade { opacity: 1; }
.top, .bottom, .mid { position: absolute; left: var(--l); right: var(--r); display: flex; align-items: center; opacity: 0; pointer-events: none; transition: opacity .2s; }
.bars .top, .bars .bottom, .bars .mid { opacity: 1; }
.bars .top button, .bars .bottom button, .bars .mid button, .bars .seek { pointer-events: auto; }
.top { top: var(--t); gap: 6px; }
.top .name { flex: 1; min-width: 0; font-size: 14px; font-weight: 700; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-shadow: 0 1px 3px #000; }
.top .name small { display: block; font-size: 11px; font-weight: 500; opacity: .8; overflow: hidden; text-overflow: ellipsis; }
.ib { width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; border-radius: 12px; flex: none; }
.ib:active { background: rgba(255,255,255,.2); }
.card .ib:active, .panel .ib:active { background: var(--tap); }
.ib.lit { color: var(--accent); }
.card .ib.lit { color: var(--mk); }
.ib.lit svg .l { fill: currentColor; }
.seg { display: flex; flex: none; border-radius: 11px; background: rgba(40,40,40,.72); padding: 3px; }
.seg button { font-size: 13px; font-weight: 700; padding: 0 12px; height: 34px; display: flex; align-items: center; border-radius: 8px; color: rgba(255,255,255,.82); }
.seg button.on { background: #fff; color: #111; }
.mid { top: calc(42% - (var(--k) - 1) * 32%); transform: translateY(-50%); left: 0; right: 0; justify-content: center; gap: clamp(26px, 7vw, 74px); }
.mid button { width: 60px; height: 60px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,.4); }
.mid .big { width: 72px; height: 72px; }
.mid button:active { background: rgba(255,255,255,.26); }
.bottom { bottom: var(--b); gap: 10px; height: 46px; font-size: 12.5px; font-weight: 600; font-variant-numeric: tabular-nums; }
@media (min-aspect-ratio: 8/5) { .bottom { left: max(var(--l), 84px); right: max(var(--r), 84px); } }
.dock .bottom { left: calc(max(10px, calc(var(--l) - 42px)) + 60px); right: 70px; }
.seek { position: relative; flex: 1; height: 44px; touch-action: none; }
.seek i { position: absolute; top: 50%; left: 0; height: 4px; margin-top: -2px; border-radius: 2px; background: rgba(255,255,255,.32); width: 100%; }
.seek i.done { transform: scaleX(var(--p, 0)); transform-origin: 0 50%; background: var(--accent); }
.seek u { position: absolute; top: 50%; left: calc(var(--p, 0) * 100%); width: 16px; height: 16px; margin: -8px; border-radius: 50%; background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,.5); }
.seek em { position: absolute; bottom: 38px; left: calc(var(--p, 0) * 100%); transform: translateX(-50%); font-style: normal; font-size: 14px; font-weight: 700; background: rgba(0,0,0,.8); border-radius: 8px; padding: 5px 9px; display: none; white-space: nowrap; }
.seek.drag em { display: block; }
.chip { height: 34px; padding: 0 12px; border-radius: 10px; background: rgba(40,40,40,.72); display: flex; align-items: center; font-size: 13px; font-weight: 700; flex: none; }
.chip.lit { background: var(--accent); color: #1a1408; }

/* 単語の意味 */
.card { position: absolute; left: 50%; transform: translateX(-50%); top: var(--cardt, auto); bottom: var(--cardb, 40%); width: min(460px, calc(100% - var(--l) - var(--r) - 16px)); max-height: var(--cardh, 60%); overflow: auto; overscroll-behavior: contain; background: var(--crd); color: var(--ink); border-radius: 16px; padding: 12px 14px 13px; box-shadow: 0 8px 30px rgba(0,0,0,.5); display: none; }
.card.on { display: block; animation: up .16s ease; }
@keyframes up { from { transform: translate(-50%, 10px); } }
.card .hd { display: flex; align-items: center; gap: 2px; }
.card .hd h3 { all: unset; touch-action: manipulation; flex: 1; min-width: 0; font-size: 20px; font-weight: 800; line-height: 1.25; overflow-wrap: anywhere; }
.card .hd h3 small { font-size: 12px; font-weight: 500; opacity: .66; margin-left: 8px; }
.card p { margin: 3px 0 0; font-size: 15.5px; line-height: 1.5; font-weight: 600; }
.card p.q { font-weight: 500; font-size: 13.5px; opacity: .78; }
.card p.h { display: flex; gap: 8px; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--rule); }
.card p.h::before { content: 'この場面'; box-sizing: border-box; flex: none; font-size: 10.5px; font-weight: 700; line-height: 1; height: 19px; padding: 4px 6px; margin-top: 2px; border-radius: 5px; background: var(--accent); color: #1a1408; }
.card .wait { opacity: var(--dim); font-weight: 500; font-size: 14px; }
.card .tip { font-size: 11.5px; opacity: var(--dim); margin-top: 7px; font-weight: 500; }
.card .opts { margin-top: 10px; }
.card .part { display: flex; align-items: flex-start; gap: 2px; padding: 7px 0 0; margin-top: 7px; border-top: 1px solid var(--rule); }
.card .part div { flex: 1; min-width: 0; }
.card .part b { font-size: 16.5px; font-weight: 800; }
.card .part p { margin: 1px 0 0; font-size: 14.5px; }
.card .part .ib { width: 40px; height: 40px; }
.card .lab { display: inline-block; font-size: 10.5px; font-weight: 700; line-height: 1; padding: 4px 6px; margin-right: 7px; border-radius: 5px; background: var(--key); vertical-align: .12em; }
.card .say { font-size: 17px; line-height: 1.6; }
.card .say .w { padding: .1em .02em; margin: 0 -.02em; }
.card .say .w:not(.idm) { border-bottom: 1px dotted var(--dot); border-radius: 0; }
.reading .subs { visibility: hidden; }

/* 設定・字幕の一覧。動画はとなりへずれるので、かくれない */
.panel { position: absolute; top: 0; bottom: 0; right: 0; width: var(--dr, 60%); --r: var(--pr, 14px); background: var(--pan); color: var(--ink); display: none; flex-direction: column; padding-top: var(--t); }
.panel.on { display: flex; animation: in .2s ease; }
@keyframes in { from { transform: translateX(40px); } }
.panel .ph { display: flex; align-items: center; font-size: 16px; font-weight: 800; flex: none; padding: 0 var(--r) 0 16px; }
.panel .ph span { flex: 1; }
/* 横に持つと、右の親指は画面の端(カメラの穴をよける余白)に来る。そこでも送れるように、余白は送る箱の中に入れる */
.panel .body { flex: 1; overflow: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding: 0 var(--r) calc(var(--b) + 14px) 16px; }
.set { padding: 10px 0 12px; border-bottom: 1px solid var(--rule); }
.set:last-child { border: 0; }
.set h4 { all: unset; touch-action: manipulation; display: block; font-size: 12px; font-weight: 700; opacity: .7; margin-bottom: 7px; }
.opts { display: flex; flex-wrap: wrap; gap: 7px; }
.opts button { min-height: 38px; padding: 0 13px; border-radius: 10px; background: var(--key); font-size: 14px; font-weight: 600; display: flex; align-items: center; }
.opts button.on { background: var(--onb); color: var(--ont); font-weight: 700; }
.set p, .body > p { margin: 7px 0 0; font-size: 12px; line-height: 1.5; opacity: var(--dim); }
.row { display: block; width: 100%; padding: 8px 9px; border-radius: 10px; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
.row div { font-size: 14px; font-weight: 600; line-height: 1.4; }
.row div + div { font-size: 12px; font-weight: 500; opacity: .72; margin-top: 2px; }
/* ふだんの一覧は、いまの文と前後2行だけ。動画といっしょに流れていく */
.short .row:not(.near) { display: none; }
.row.kept { box-shadow: inset 3px 0 0 var(--mk); }
.ph button.all { min-height: 30px; padding: 0 10px; border-radius: 8px; background: var(--key); font-size: 12px; font-weight: 700; }
/* 速さを選ぶ */
.speeds { position: absolute; right: var(--r); bottom: calc(var(--b) + 52px); display: none; gap: 6px; padding: 7px; border-radius: 14px; background: rgba(0,0,0,.82); }
.speeds.on { display: flex; }
.speeds button { min-width: 46px; height: 40px; border-radius: 10px; background: rgba(255,255,255,.14); color: #fff; font-size: 14px; font-weight: 700; }
.speeds button.on { background: var(--accent); color: #1a1408; }
.row.now { background: var(--now); }
.row:active { background: var(--tap); }
.row .nr { font-size: 12.5px; opacity: var(--dim); font-feature-settings: 'palt'; }
.pp { display: flex; gap: 10px; padding: 8px 0; }
.pp i { flex: none; width: 11px; height: 11px; margin-top: 6px; border-radius: 50%; background: var(--c); box-shadow: inset 0 0 0 1px rgba(0,0,0,.16); }
.pp b { font-size: 16px; font-weight: 800; }
.pp small { font-size: 12px; font-weight: 500; opacity: var(--dim); margin-left: 8px; }
.pp p { font-size: 13.5px; opacity: .86; margin: 1px 0 0; }

/* 知らせ */
.toast { position: absolute; top: calc(var(--t) + 50px); left: 50%; transform: translateX(-50%); background: rgba(0,0,0,.78); border-radius: 12px; padding: 9px 16px; font-size: 14px; font-weight: 700; line-height: 1.45; width: max-content; max-width: 80%; text-align: center; opacity: 0; pointer-events: none; transition: opacity .2s; }
.toast.on { opacity: 1; }
.extra { position: absolute; right: var(--r); top: calc(var(--t) + 58px); display: flex; flex-direction: column; gap: 8px; align-items: flex-end; }
.extra button { height: 42px; padding: 0 16px 0 12px; border-radius: 12px; background: rgba(255,255,255,.92); color: #111; font-size: 14px; font-weight: 700; display: flex; align-items: center; gap: 6px; box-shadow: 0 2px 12px rgba(0,0,0,.4); }

/* 帯がせまいとき(たて向き・小さい iPhone で一覧を出しているとき)は、切り替えを次の行へ */
.thin .top { flex-wrap: wrap; row-gap: 2px; }
.thin .top .name { flex: 1 1 60px; }
.thin .top .seg { order: 9; margin: 0 auto; }
/* たて向き: 動画はまんなかに小さく出るので、字幕はそのすぐ下、意味のカードはさらに下 */
@media (orientation: portrait) {
  .mid { top: 50%; }
  .subs, .bars .subs { top: calc(50% + 29vw); bottom: auto; }
  .side { bottom: calc(var(--b) + 66px); }
  .extra { top: calc(var(--t) + 96px); }
  .toast { top: calc(var(--t) + 104px); max-width: 92%; }
  .panel { width: 100%; top: auto; height: var(--db, 56%); border-radius: 18px 18px 0 0; }
  .dock .subs, .dock.bars .subs { top: auto; bottom: calc(var(--b) + var(--lift, 0px)); left: 70px; right: 70px; }
  .dock.bars .subs { bottom: calc(var(--b) + 54px); }
  .dock .side { bottom: 0; }
  .panel .ph, .panel .body { padding-left: 18px; padding-right: 18px; }
  @keyframes in { from { transform: translateY(40px); } }
}

/* 広告・サイト側の操作中は、こちらは引っ込んで何もさわらない */
:host(.rest) { pointer-events: none; }
:host(.rest) .scene, :host(.rest) .panel { display: none; }
.note { position: absolute; top: var(--t); left: 50%; transform: translateX(-50%); font-size: 12px; font-weight: 600; background: rgba(0,0,0,.6); border-radius: 9em; padding: 6px 14px; display: none; pointer-events: none; white-space: nowrap; }
:host(.rest) .note { display: block; }
.note.tap { pointer-events: auto; font-size: 14px; font-weight: 700; padding: 11px 20px; background: rgba(255,255,255,.94); color: #111; box-shadow: 0 2px 14px rgba(0,0,0,.45); }
`;

  // ページ全体を縮めて表示するサイトでも、ボタンや字が小さくならないように、px で決めた大きさは --z 倍にする
  const SHEET = CSS.replace(/(^|[\s(:,])(-?\d*\.?\d+)px/g, (m, a, n) => a + (+n ? 'calc(' + n + 'px*var(--z,1))' : '0px'));

  // who=だれのセリフかを出す、easy=英語のむずかしさ(0 そのまま・1 高校・2 中学)、light=明るさ(アプリが覚えないときだけ使う)、
  // idiom=熟語に線を引く、list=字幕の一覧を出したままにしている、hint=9 なら、単語を押したことがある。tips・tipDay=単語の案内を出した日の数と、最後の日
  const PREFS = { mode: 'both', size: 1, look: 'edge', lift: 0, sfx: true, rate: 1, who: true, easy: 0, idiom: true, list: false, all: false, light: 'auto', hint: 0, tips: 0, tipDay: '' };
  const SIZES = [
    [0.86, '小'],
    [1, '中'],
    [1.18, '大'],
    [1.36, '特大'],
  ];
  const RATES = [0.5, 0.75, 1, 1.25, 1.5];
  const SLOW = 0.7;
  const LATE = 0.3; // 人の指は、決めてからこれくらい(秒)おくれて届く
  const HUES = ['#ffd27f', '#8fd8ff', '#a8eb9c', '#ffadc4', '#cdb8ff', '#f3f08a', '#7fe6d2', '#ffb48a']; // 人ごとの色
  const same = (t) => (t || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

  /* ---------- 本体 ---------- */

  root.FutaUI = function (ad, env) {
    const P = Object.assign({}, PREFS, env.prefs() || {});
    const host = document.createElement('futa-ui');
    const sh = host.attachShadow({ mode: 'open' });
    try {
      const css = new CSSStyleSheet();
      css.replaceSync(SHEET);
      sh.adoptedStyleSheets = [css];
    } catch (e) {
      const st = document.createElement('style');
      st.textContent = SHEET;
      sh.append(st);
    }
    // 下のサイトに指の動きが伝わって、サイト側のボタンが動かないようにする
    for (const n of ['click', 'dblclick', 'mousedown', 'mouseup', 'mousemove', 'pointerdown', 'pointerup', 'pointermove', 'touchstart', 'touchmove', 'touchend', 'wheel', 'contextmenu', 'keydown', 'keyup']) host.addEventListener(n, (e) => e.stopPropagation(), { passive: true });

    let A = []; // 上の段(学ぶ言葉)
    let B = []; // 下の段(日本語)
    let whole = []; // やさしい言い方に替える前の、上の段
    let W = null; // だれのセリフか { cast: [{ n, name, full, who, tags }], at: { '何枚め|何人め': { c, q } } }
    let E = null; // やさしい言い方 { '何枚め|何人め': { j: 何枚めまで, t } }
    let link = { ab: [], ba: [] };
    let us = []; // くり返しの単位
    let info = { a: null, b: null, list: [], audio: [] };
    let on = false;
    let rest = false;
    let timer = 0;

    /* 骨組み */
    const wrap = el('div', 'wrap');
    const touch = el('div', 'touch');
    const la = el('div', 'line a');
    const lb = el('div', 'line b');
    const hid = button('hide', '日本語を見る', () => peek());
    const subs = el('div', 'subs', la, lb, hid);
    const cap = (s) => el('span', '', el('span', 'leaf', s));
    const tAgain = cap('もう一度');
    const bAgain = button('round again', 'もう一度', () => (held ? (held = false) : again(false)), icon('again', 26), tAgain);
    const tSlow = cap('ゆっくり');
    const bSlow = button('round slow', 'ゆっくり', () => (held ? (held = false) : again(true)), el('b', '', SLOW + '×'), tSlow);
    const bPeek = button('round peek', '日本語を見る', () => peek(), el('b', '', '日'), cap('見る'));
    const bLook = button('round find', '調べる', () => openLine(), icon('look', 25), cap('調べる'));
    const bNext = button('round next', '次へ', () => (buzz(), wake(), step(1)), icon('next', 25), cap('次へ'));
    const left = el('div', 'side left', bSlow, bAgain);
    const right = el('div', 'side right', bPeek, bLook, bNext);
    const name = el('div', 'name');
    const seg = el('div', 'seg');
    const bStar = button('ib', 'この文を保存', () => saveLine(), icon('star'));
    const bCast = button('ib', '登場人物', () => openCast(), icon('people'));
    bCast.style.display = 'none';
    const top = el('div', 'top', button('ib', '戻る', () => env.leave(), icon('back', 28)), name, seg, bCast, bStar, button('ib', '字幕の一覧', () => (shelf === 'list' ? closePanel() : openList()), icon('list')), button('ib', '設定', () => openSet(), icon('gear')));
    let played = 0;
    // 画面のまん中の2回押し(止める・流す)が、帯が出ていてこのボタンに当たったときも、1回と数える
    const bPlay = button('big', '再生・一時停止', () => performance.now() - played > 340 && ((played = performance.now()), toggle()), icon('play', 40));
    const midb = el('div', 'mid', button('', '1つ前の文', () => step(-1), icon('prev', 30)), bPlay, button('', '次の文', () => step(1), icon('next', 30)));
    const tNow = el('span', '', '0:00');
    const tAll = el('span', '', '0:00');
    const bub = el('em');
    const seek = el('div', 'seek', el('i'), el('i', 'done'), el('u'), bub);
    const bRate = button('chip', '速さ', () => pickRate(), '1.0×');
    const bottom = el('div', 'bottom', tNow, seek, tAll, bRate, env.full ? button('ib', '全画面', () => env.full(), icon('full')) : null);
    const card = el('div', 'card');
    const panel = el('div', 'panel');
    const toastEl = el('div', 'toast');
    const speeds = el('div', 'speeds');
    const extra = el('div', 'extra');
    const note = button('note', '字幕の画面に戻る', () => restBy === 'hand' && setRest(false, true), '');
    const hopL = el('div', 'hop l');
    const hopR = el('div', 'hop r');
    const scene = el('div', 'scene', touch, el('div', 'shade t'), el('div', 'shade d'), hopL, hopR, subs, left, right, midb, top, bottom, speeds, extra, card, toastEl);
    wrap.append(scene, panel, note);
    sh.append(wrap);
    let swept = false; // 指でなぞって送ったあとか(一覧が自分で動く分とは分ける)
    panel.addEventListener('touchstart', () => (swept = performance.now() - flowed < 200), { passive: true, capture: true });
    panel.addEventListener('touchmove', () => (swept = true), { passive: true, capture: true });
    panel.addEventListener('scroll', () => swept && (flowed = performance.now()), { passive: true, capture: true });
    let from = null; // 指を置いた所
    // 棒に指を伸ばしたところで帯がひとりでに消えたら、帯を出し直す(下がってきた字幕の単語を開かない)
    const barGone = (p) => {
      const s = slipped && performance.now() - slipped.at < LATE * 1000 + 50 && slipped.r;
      return s && p.x >= s.left && p.x <= s.right && p.y >= s.top && p.y <= s.bottom ? () => bars(true) : null;
    };
    function land(p, t) {
      from = { id: p.identifier, x: p.clientX, y: p.clientY };
      // 設定・一覧・丸いボタン・帯の上は、そのまま押せる
      aim = [panel, left, right, top, midb, bottom, speeds].some((x) => x.contains(t)) ? null : barGone(from) || missed(from.x, from.y) || (t === touch ? near(from.x, from.y) : null);
    }
    wrap.addEventListener('touchstart', (e) => land(e.changedTouches[0], e.target), { passive: true, capture: true });
    wrap.addEventListener('pointerdown', (e) => e.pointerType === 'mouse' && land(e, e.target), true);
    // ねらった物が決まっていれば、指の下にあるのが何でも(次の人の名前・日本語の段・出たばかりのボタン)、そちらを動かす
    wrap.addEventListener('touchend', (e) => {
      const p = e.changedTouches[0];
      const stale = rest && !note.contains(e.target); // 指を置いているあいだに、広告などで引っ込んだ
      if (!stale && (!aim || !from || from.id !== p.identifier || !e.cancelable || slid(p, from))) return;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      done = performance.now();
      down = null;
      if (stale) aim = null;
      else hit();
    }, { passive: false, capture: true });

    /* ----- 知らせ ----- */
    let toastT = 0;
    let until = 0; // いまの知らせが消えるとき
    function toast(s, ms = 1300) {
      put(toastEl, s);
      toastEl.classList.add('on');
      clearTimeout(toastT);
      until = performance.now() + ms;
      toastT = setTimeout(() => toastEl.classList.remove('on'), ms);
    }
    const notes = []; // 急がない知らせ。流れているときに、ほかの知らせやカードが無くなってから、順に出す
    const buzz = () => env.native && env.native('buzz');

    /* ----- 帯の出し入れ ----- */
    let barT = 0;
    let slipped = null; // 帯がひとりでに消えたときと、下の棒のあった所
    function bars(show, keep, ms = 3200) {
      if (show && sel) return; // カードを出しているあいだは出さない(字幕が上がって、カードの下に隠れる)
      if (show !== barsOn()) keepOld(); // 字幕の高さが変わる。もう指を伸ばしているかもしれない
      wrap.classList.toggle('bars', show);
      if (!show) speeds.classList.remove('on');
      clearTimeout(barT);
      if (show && !keep) {
        barT = setTimeout(() => {
          if (!ad.playing()) return;
          const r = bottom.getBoundingClientRect();
          bars(false);
          slipped = { at: performance.now(), r };
        }, ms);
      }
      if (show) paintBar();
    }
    const barsOn = () => wrap.classList.contains('bars');
    let wakeT = 0;
    function wake() {
      wrap.classList.add('wake');
      clearTimeout(wakeT);
      wakeT = setTimeout(() => wrap.classList.remove('wake'), 1600);
    }

    /* ----- 動画を動かす ----- */
    let rate = P.rate;
    let loop = null; // { u, slow, ever, at }
    function setRate(r, temp) {
      rate = r;
      ad.rate(r);
      if (!temp) {
        P.rate = r;
        keep();
      }
      paintRate();
    }
    function paintRate() {
      put(bRate, (Number.isInteger(rate) ? rate.toFixed(1) : String(rate)) + '×');
      bRate.classList.toggle('lit', rate !== 1);
    }
    // 「速さ」を押すと選ぶ札が出る。選ぶと閉じる
    function pickRate() {
      if (speeds.classList.contains('on')) return void speeds.classList.remove('on');
      speeds.replaceChildren(...RATES.map((r) => button(r === rate ? 'on' : '', r + '倍', () => {
        speeds.classList.remove('on');
        endLoop();
        setRate(r);
        bars(true, !ad.playing());
      }, r + '倍')));
      speeds.classList.add('on');
      bars(true, true);
    }
    function toggle() {
      closeWord(false);
      if (ad.playing()) {
        ad.pause();
        bars(true, true);
      } else {
        ad.play();
        bars(true);
      }
      paintPlay();
    }
    let playShown = null;
    function paintPlay() {
      const p = ad.playing();
      if (p === playShown) return;
      playShown = p;
      bPlay.replaceChildren(icon(p ? 'pause' : 'play', 40));
      if (barsOn()) bars(true, !p);
    }
    function endLoop() {
      if (!loop) return;
      const was = loop;
      loop = null;
      if (was.slow) setRate(P.rate, true);
      paintLoop();
    }
    function paintLoop() {
      const l = loop || {};
      bAgain.classList.toggle('lit', !!l.ever && !l.slow);
      put(tAgain, l.ever && !l.slow ? 'くり返し中' : 'もう一度');
      bSlow.classList.toggle('lit', !!l.slow);
      put(tSlow, l.ever && l.slow ? 'くり返し中' : 'ゆっくり');
    }

    // いまの時刻。カードを出しているあいだは、その文の中の時刻(押した瞬間に、動画が次の文へ進んでいることがある)
    function timeNow() {
      const t = ad.time();
      const k = sel && A[sel.i] ? us.indexOf(unitOf(sel.i)) : -1;
      return k < 0 ? t : Math.max(us[k].s, Math.min(t, us[k].e - 0.2, us[k + 1] ? us[k + 1].s - 0.2 : t));
    }
    // もう一度: 1回押すと今の文の頭から。続けて2回押すと1つ前の文、3回ならもう1つ前。「ゆっくり」も同じで、その文だけゆっくり流す
    let pressed = { s: 0, slow: false, at: -1e9 }; // 前に押したときの文の頭
    // 押そうと決めてから指が届くまでに進んだ分をひいた、いまの時刻。次の文が始まった直後に押しても、聞いていた文を選べる
    const heard = () => timeNow() - (!sel && !loop && ad.playing() ? LATE * rate : 0);
    function again(slow) {
      buzz();
      wake();
      const t = heard();
      const ever = !!(loop && loop.ever);
      closeWord(ever); // くり返しをやめるときは、流れていたなら続きから
      if (!us.length || (!loop && t < us[0].s - LATE * rate - 0.05)) {
        ad.seek(Math.max(0, ad.time() - 5));
        ad.play();
        return toast('5秒戻る');
      }
      if (ever) {
        endLoop();
        return toast('くり返しをやめました');
      }
      let u = loop ? loop.u : C.backTo(us, t, false) || us[0];
      if (performance.now() - pressed.at < 1200 && pressed.slow === !!slow) {
        u = us[Math.max(0, us.findIndex((x) => x.s > pressed.s - 0.01) - 1)];
        toast('1つ前の文');
      }
      play(u, slow, false);
      pressed = { s: u.s, slow: !!slow, at: performance.now() };
    }
    function play(u, slow, ever) {
      if (loop && loop.slow && !slow) setRate(P.rate, true);
      loop = { u, slow, ever, at: performance.now() };
      if (slow) setRate(Math.min(SLOW, P.rate), true);
      paintLoop();
      ad.seek(Math.max(0, u.s - 0.12));
      ad.play();
      shown = '';
    }
    // 長く押すと、やめるまで同じ文をくり返す(まねして言う練習用)
    let holdT = 0;
    let held = false;
    for (const [b, slow] of [[bAgain, false], [bSlow, true]]) {
      b.addEventListener('pointerdown', () => {
        held = false;
        const at = heard();
        clearTimeout(holdT);
        holdT = setTimeout(() => {
          const pick = () => (loop ? loop.u : C.backTo(us, at, false));
          if (!pick()) return;
          held = true;
          buzz();
          closeWord(false); // カードのあいだに届いた字幕に替わることがあるので、選ぶのは閉じてから
          play(pick() || us[0], slow, true);
          toast('この文をくり返します(押すとやめる)', 1800);
        }, 520);
      });
      for (const n of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(n, () => clearTimeout(holdT));
    }

    // 画面の左右を2回押すと10秒。続けて押すと、その分だけ重なる
    let hopped = { d: 0, n: 0, at: -1e9 };
    let hopT = 0;
    const hopping = (d) => hopped.d === d && performance.now() - hopped.at < 700;
    function hop(d) {
      const t = timeNow();
      const go = !!(sel && sel.was); // カードのために止めていたなら、送ったあと流す
      endLoop();
      closeWord(false);
      pressed.at = -1e9;
      hopped = { d, n: hopping(d) ? hopped.n + 1 : 1, at: performance.now() };
      ad.seek(Math.max(0, Math.min(Math.max(0, (ad.duration() || 1e9) - 1), t + d * 10)));
      if (go) ad.play();
      shown = '';
      const e = d < 0 ? hopL : hopR;
      (d < 0 ? hopR : hopL).classList.remove('on');
      put(e, (d < 0 ? '−' : '＋') + hopped.n * 10 + '秒');
      e.classList.add('on');
      clearTimeout(hopT);
      hopT = setTimeout(() => e.classList.remove('on'), 650);
      if (barsOn()) bars(true, !ad.playing());
    }

    let stepped = -1e9; // 前に送ったとき
    function step(d) {
      const t = timeNow();
      // 次の文が始まった直後に「次へ」を押したら、その文の頭へ(1文とばさない)。続けて送っているときは、そのまま先へ
      const late = d > 0 && performance.now() - stepped > 1200 ? t - heard() : 0;
      stepped = performance.now();
      const go = !!(sel && sel.was);
      pressed.at = -1e9;
      endLoop();
      closeWord(false);
      if (go) ad.play();
      if (!us.length) return ad.seek(Math.max(0, t + d * 5));
      const u = d < 0 ? C.backTo(us, t, true) : C.nextOf(us, late ? t - late - 0.15 : t);
      if (u) ad.seek(Math.max(0, u.s + (go || ad.playing() ? -0.1 : 0.05))); // 止めたまま送るときは、その文がすぐ読める所へ
      shown = '';
      if (barsOn()) bars(true, !ad.playing());
    }

    /* ----- 画面をさわる ----- */
    // iPhone は、2回つづけて押すのを「拡大」とみなしたり、あとから click を作って届けたり(指を離した瞬間に出たボタンが押されてしまう)する。
    // どちらも止めて、指の上げ下げを直接見て数える。指は touch の知らせで(pointer の知らせは、端末が別の動きとみなすと途中で打ち切られる)、マウスは pointer で(iPad のペンは両方の知らせを出すので、touch だけで数える)
    let zoom = 1; // 1ポイントが、ページの中で何 px か
    let last = { t: -1e9, a: -1e9, x: 0 };
    let down = null;
    let single = 0;
    // 時間は2通り(指が動いた時刻・知らせが届いた時刻)ではかり、短いほうを使う。どちらかが当てにならなくても数えられるように
    const since = (o, t) => Math.min(Math.abs(t - o.t), performance.now() - o.a);
    const press = (p, t) => (down = { id: p.identifier, t, a: performance.now(), x: p.clientX, y: p.clientY });
    const release = (p, t) => {
      const d = down;
      down = null;
      // なぞった・長く押した・指が2本のときは、押したことにしない
      if (d && since(d, t) < 600 && Math.hypot(p.clientX - d.x, p.clientY - d.y) < 18 * zoom) tap(p.clientX, t, p.pointerType === 'mouse');
    };
    const drop1 = () => (down = null);
    const finger = (n, f) => touch.addEventListener(n, (e) => (e.cancelable && e.preventDefault(), f(e, e.changedTouches[0])), { passive: false });
    // 続けて触れた2本目は、つまむ動きとみて数えない。前から置いたままの指(横に持つ手の親指など)は、無かったことにする
    finger('touchstart', (e, p) => (e.changedTouches.length > 1 || (down && since(down, e.timeStamp) < 600) ? drop1() : press(p, e.timeStamp)));
    finger('touchend', (e, p) => down && down.id === p.identifier && release(p, e.timeStamp));
    touch.addEventListener('touchcancel', drop1);
    const mouse = (n, f) => touch.addEventListener(n, (e) => !/touch|pen/.test(e.pointerType) && f(e));
    mouse('pointerdown', (e) => press(e, e.timeStamp));
    mouse('pointerup', (e) => release(e, e.timeStamp));
    mouse('pointercancel', drop1);
    function tap(px, t, byMouse) {
      if (aim) return hit();
      if (shelf && shelf !== 'list') return closePanel();
      if (card.classList.contains('on')) return closeWord(true);
      const w = touch.getBoundingClientRect();
      const x = (px - w.left) / w.width;
      const side = x < 0.38 ? -1 : x > 0.62 ? 1 : 0;
      const twice = since(last, t) < 340 && Math.abs(px - last.x) < 80 * zoom;
      last = { t, a: performance.now(), x: px };
      clearTimeout(single);
      if (byMouse) {
        // マウスは、ふつうの動画と同じ(1回で止める・流す、2回で全画面)
        toggle();
        if (twice && env.full) env.full();
      } else if (side && hopping(side)) hop(side);
      else if (!twice) single = setTimeout(() => bars(!barsOn(), !ad.playing()), 260);
      else if (side) hop(side);
      else toggle();
    }
    // マウスを動かしたら帯を出す。字幕は、帯の分だけいつも上に置いておく(動かした拍子に単語が逃げないように)
    let moved = 0;
    wrap.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || performance.now() - moved < 150) return;
      moved = performance.now();
      if (!wrap.classList.contains('mouse')) {
        keepOld();
        wrap.classList.add('mouse');
      }
      if (!sel && !rest && drag == null) bars(true, !ad.playing(), 2600);
    });

    /* ----- キーボード(パソコン・iPad のキーボード) ----- */
    const KEYS = {
      Space: () => toggle(),
      ArrowLeft: () => hop(-1),
      ArrowRight: () => hop(1),
      ArrowUp: () => step(-1),
      ArrowDown: () => step(1),
      KeyA: () => step(-1),
      KeyS: () => again(false),
      KeyD: () => step(1),
      KeyW: () => again(true),
      KeyE: () => openLine(),
      KeyJ: () => A.length && B.length && setMode(P.mode === 'a' ? 'both' : 'a'),
      KeyL: () => (shelf === 'list' ? closePanel() : openList()),
      KeyF: () => env.full && env.full(),
    };
    function onKey(e) {
      if (rest || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const at = e.composedPath()[0] || {};
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName) || at.isContentEditable) return;
      const esc = e.key === 'Escape' && (sel ? () => closeWord(true) : shelf ? () => closePanel() : null);
      const f = esc || KEYS[e.code];
      if (!f) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat || /^Arrow/.test(e.code)) f();
    }

    /* ----- 位置の棒 ----- */
    let drag = null;
    const ratio = (e) => {
      const r = seek.getBoundingClientRect();
      return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    };
    seek.addEventListener('pointerdown', (e) => {
      drag = ratio(e);
      seek.setPointerCapture && seek.setPointerCapture(e.pointerId);
      seek.classList.add('drag');
      clearTimeout(barT);
      paintBar();
    });
    seek.addEventListener('pointermove', (e) => {
      if (drag == null) return;
      drag = ratio(e);
      paintBar();
    });
    const drop = (ok) => {
      if (drag == null) return;
      const d = drag;
      drag = null;
      seek.classList.remove('drag');
      if (ok) {
        endLoop();
        ad.seek(d * ad.duration());
        shown = '';
      }
      bars(true, !ad.playing());
    };
    seek.addEventListener('pointerup', () => drop(true));
    seek.addEventListener('pointercancel', () => drop(false));
    function paintBar() {
      const d = ad.duration() || 0;
      const t = drag != null ? drag * d : ad.time();
      seek.style.setProperty('--p', d ? Math.min(1, t / d) : 0);
      put(tNow, hms(t));
      put(tAll, hms(d));
      if (drag != null) put(bub, hms(t));
      paintPlay();
    }

    /* ----- 字幕を出す ----- */
    let shown = '';
    let cur = { a: [], b: [] };
    let peeked = -1; // 日本語を開いてある、上の段の番号
    let seen = []; // そのとき開いた、下の段の番号。1つの訳が英語2枚にまたがるときは、英語が次の1枚になっても開いておく
    const opened = () => peeked !== -1 && (cur.a.includes(peeked) || cur.b.some((j) => seen.includes(j)));
    let hold = null; // 消えた直前の文を、少しのあいだ出し直す { a, b, until }
    function tick() {
      if (!on) return;
      const why = ad.ad && ad.ad();
      if (why && restBy !== 'hand') {
        if (!rest || restBy !== WHY(why)) setRest(true, false, WHY(why));
        return;
      }
      if (rest && restBy !== 'hand') setRest(false, true);
      if (rest) return;
      const t = ad.time();
      if (loop && t >= loop.u.e + 0.12 && performance.now() - loop.at > 500) {
        if (loop.ever) {
          loop.at = performance.now();
          ad.seek(Math.max(0, loop.u.s - 0.12));
        } else endLoop();
      }
      if (hold) {
        // 次の文にかぶせて出し直しているときは、読む間だけ待つ。飛んだら、すぐやめる
        const stay = hold.over && t > hold.t - 0.3 && t < hold.t + ((performance.now() - hold.at) / 1000) * rate + 0.6;
        if (performance.now() > hold.until || (!stay && (hold.over || C.at(A, t).length || C.at(B, t).length))) hold = null;
      }
      cur = sel && drawn.a.includes(sel.i) ? drawn : hold || C.show(A, B, link, t); // カードを出しているあいだは、その文のまま
      paint();
      if (tip && P.mode !== 'b' && cur.a.length && ad.playing()) {
        tip = false;
        P.tips = (P.tips || 0) + 1;
        P.tipDay = today;
        keep();
        toast(long(info.a && info.a.lang) + 'の字幕の単語を押すと、意味が出ます', 6000);
        if (barsOn()) bars(true, false, 6200); // 読んで指を伸ばすまで、字幕を動かさない
      } else if (notes.length && !sel && ad.playing() && (!shelf || shelf === 'list') && performance.now() > until + 300) toast(...notes.shift());
      if (barsOn() && drag == null) paintBar();
      else paintPlay();
      if (listRows) markList(t);
      if (++ticks % 8 === 0) paintExtra();
    }
    let ticks = 0;
    // 単語の案内は、一度も押したことが無い人にだけ、1日に1回(10日まで)
    const today = new Date().toDateString();
    let tip = !!env.explain && (P.hint || 0) < 9 && P.tipDay !== today && (P.tips || 0) < 10;

    function paint() {
      const open = P.mode !== 'a' || !A.length || opened();
      const key = cur.a.join() + '|' + cur.b.join() + '|' + P.mode + '|' + open + '|' + (hold ? 1 : 0);
      if (key === shown) return;
      shown = key;
      if (sel && !(cur.a.length && cur.a.includes(sel.i))) return; // 単語を見ているあいだは、その文を出したままにする
      keepOld();
      drawn = { a: cur.a, b: cur.b, A, B };
      line(la, P.mode === 'b' && B.length ? [] : cur.a, A, info.a && info.a.lang, true);
      const showB = open && cur.b.length;
      line(lb, showB ? cur.b : [], B, info.b && info.b.lang, false);
      hid.style.display = !open && cur.b.length ? '' : 'none';
      subs.classList.toggle('just', !!hold);
      if (sel) mark();
    }
    /* ----- 字幕の中の、押せる物(単語・名前・「元」) ----- */
    // 人の指は、決めてから0.2〜0.3秒おくれて届く。そのあいだに字幕が替わったり動いたりしていたら、消えた方を押したことにする
    let drawn = { a: [], b: [], A, B }; // いま描いてある文と、その番号がさす字幕
    const acts = new WeakMap(); // 押せる物 → 押したときの動き
    let gone = []; // 替わる前にあった、押せる物とその場所 { at, i, es, rs }。続けて2回替わることがあるので、少し前の分まで。古い順
    let aim = null; // 指を置いた所からみて、ねらっていた物の動き
    const TAPS = '.w, .nm, .was';
    function tappable(e, f) {
      acts.set(e, f);
      onPress(e, () => hit(f));
      return e;
    }
    function hit(f) {
      const g = aim || f;
      aim = null;
      if (g && !rest) g();
    }
    // 小さな単語は、ねらうのに少し長くかかる(0.45秒)。ボタンは0.3秒
    const justGone = (ms) => gone.filter((g) => performance.now() - g.at <= ms);
    function keepOld() {
      // 入れ替える前の字幕と、くり返しの折り返しで一瞬だけ見えるとなりの文は、覚えない
      if (sel || drawn.A !== A || (loop && !drawn.a.some((i) => i >= loop.u.i && i <= loop.u.j))) return;
      const es = [...subs.querySelectorAll(TAPS)];
      gone = justGone(450);
      if (es.length) gone.push({ at: performance.now(), i: drawn.a.length ? drawn.a[0] : -1, es, rs: es.map((e) => e.getBoundingClientRect()) });
    }
    function missed(x, y) {
      if (sel) return null;
      for (const g of justGone(450)) {
        // 重なっている所は、あとから描いた方が上
        for (let k = g.es.length - 1; k >= 0; k--) {
          const r = g.rs[k];
          if (r.width && x >= r.left - 2 && x <= r.right + 2 && y >= r.top && y <= r.bottom) return acts.get(g.es[k]);
        }
      }
      return null;
    }
    // 単語と単語のすき間や、字のすぐ外を押したときは、いちばん近い物
    function near(x, y) {
      if (sel && sel.line) return null; // 隠している字幕
      let best = 8 * zoom;
      let f = null;
      for (const e of subs.querySelectorAll(TAPS)) {
        for (const r of e.getClientRects()) {
          const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
          if (r.width && d < best) [best, f] = [d, acts.get(e)];
        }
      }
      return f;
    }
    // i の文がもう消えていたら、そのとき出ていた形(g)で出し直す
    const linked = (is) => [...new Set(is.flatMap((i) => link.ab[i] || []))];
    function bring(i, g) {
      if (drawn.a.includes(i) || !g || g.A !== A || !g.a.includes(i)) return;
      cur = { a: g.a, b: g.B === B ? g.b : linked(g.a) };
      shown = '';
      paint();
    }
    // 単語を押した。もう消えていたら、その文を出し直してから、同じ単語
    function pressWord(w) {
      const twin = () => words.filter((x) => x.w && x.i === w.i)[w.k];
      if (words[w.n] !== w && !twin()) bring(w.i, w.g);
      const x = words[w.n] === w ? w : twin();
      const y = x && x.t === w.t ? x : words.find((z) => z.w && z.t === w.t);
      if (y) pickWord(y);
    }
    // 1段ぶんの字を並べる。上の段は、語ごとに押せるようにする
    let words = [];
    function line(box, idx, cues, lang, tap) {
      const g = drawn;
      const inn = el('span', 'in');
      if (tap) words = [];
      const put = (i, t, cls) => {
        if (tap) words.push({ i, t });
        inn.append(cls ? el('span', cls, t) : t);
      };
      const all = idx.flatMap((i) => cues[i].ss.map((x) => ({ i, x, two: cues[i].ss.length > 1 })));
      all.forEach(({ i, x, two }, n) => {
        if (n) put(i, '\n');
        // 名前は、いつも上の段の頭に。上の段を出していないときは、下の段の頭に
        const p = tap ? whoOf(cues[i].o, x) : P.mode === 'b' || !A.length ? whoB(i, x) : null;
        if (p) inn.append(nameTag(p, tap ? i : (link.ba[i] || [])[0]));
        else if (two) put(i, x.d || '- ');
        if (tap && two && n) words.push({ i, t: '||' }); // となりの人のセリフの語とは、つなげて調べない
        if (!tap) return inn.append(x.t);
        const ids = idioms(cues[i].o, x);
        let pos = 0;
        for (const k of C.tokens(x.t, lang)) {
          const id = ids.find((y) => pos >= y.from && pos < y.to);
          pos += k.t.length;
          if (!k.w) {
            put(i, k.t, id && pos <= id.to ? 'idm' : '');
            continue;
          }
          const s = el('span', id ? 'w idm' : 'w', k.t);
          // n=何番めの字か、k=その文の何番めの単語か、g=いっしょに出ていた文、id=この語が入っている熟語
          const me = { i, t: k.t, w: true, el: s, n: words.length, k: words.filter((y) => y.w && y.i === i).length, g, id };
          words.push(me);
          inn.append(tappable(s, () => pressWord(me)));
        }
        if (x.was) {
          const b = el('button', 'was', '元');
          b.type = 'button';
          b.setAttribute('aria-label', 'もとのセリフを見る');
          inn.append(tappable(b, () => openWas(i, x, g)));
        }
      });
      box.replaceChildren(...(idx.length ? [el('div', 'leaf', inn)] : []));
    }

    /* ----- 熟語・決まり文句 ----- */
    let I = null; // { '何枚め|何人め': [{ t: 文の中の形, base: もとの形, mean }] }。文が2枚にまたがるときは、両方の枚に同じ物が入っている
    // x の行の中の、熟語の場所 [{ from, to, t, base, mean }]
    const LETTER = /[\p{L}\p{N}]/u;
    function places(text, xs) {
      const s = text.replace(/\n/g, ' ').toLowerCase();
      return (xs || []).flatMap((y) => {
        const n = y.t.length;
        let from = s.indexOf(y.t.toLowerCase());
        while (from >= 0 && (LETTER.test(s[from - 1] || '') || LETTER.test(s[from + n] || ''))) from = s.indexOf(y.t.toLowerCase(), from + 1); // 語の途中は数えない
        return from < 0 ? [] : [{ ...y, from, to: from + n }];
      });
    }
    const idioms = (o, x) => (P.idiom && I && !x.was ? places(x.t, I[o + '|' + x.k]) : []);

    /* ----- だれのセリフか ----- */
    const tints = new Map(); // 人の一覧に無い名前の色(出てきた順)
    function named(name, p, q) {
      if (!p && !tints.has(name)) tints.set(name, HUES[tints.size % HUES.length]);
      return { name, p: p || null, q: !!q, c: p ? HUES[(p.n - 1) % HUES.length] : tints.get(name) };
    }
    // 名札([Dana] など)の人。人の一覧に同じ人がいれば、その日本語の呼び名にする
    const tagged = new Map();
    function byTag(x) {
      if (tagged.has(x.tag)) return tagged.get(x.tag);
      const nm = C.tagName(x.tag);
      const k = same(nm);
      const cast = (W && W.cast) || [];
      // 「男」のような名前の無い札は、だれか分かっても置きかえない(作品が、わざと隠していることがある)
      let p = x.role ? null : cast.find((y) => [y.name, y.full, ...(y.tags || [])].some((z) => same(z) === k));
      if (!p && !x.role) {
        const some = cast.filter((y) => (y.full || '').split(/[\s・·]+/).some((z) => same(z) === k));
        if (some.length === 1) p = some[0];
      }
      const r = x.role ? { name: nm, p: null, q: false, c: '' } : named(p ? p.name : nm, p);
      tagged.set(x.tag, r);
      return r;
    }
    // 上の段の o 枚め・x の行を話している人。分からなければ null
    function whoOf(o, x) {
      if (!P.who || x.k < 0) return null;
      if (x.tag) return byTag(x);
      const m = W && W.at[o + '|' + x.k];
      if (!m) return null;
      if (typeof m.c === 'string') return { name: m.c, p: null, q: m.q, c: '', ai: true };
      const p = W.cast[m.c - 1];
      return p ? named(p.name, p, m.q) : null;
    }
    // 下の段の行を話している人。自分に名札が無ければ、組になっている上の段から借りる
    function whoB(j, x) {
      const own = whoOf(-1, x);
      if (own || !P.who || x.k < 0) return own;
      const up = (link.ba[j] || []).flatMap((i) => A[i].ss.filter((y) => y.k >= 0).map((y) => whoOf(A[i].o, y)));
      if (B[j].ss.filter((y) => y.k >= 0).length === up.length) return up[x.k];
      return up.length && up[0] && up.every((y) => y && y.name === up[0].name) ? up[0] : null;
    }
    function nameTag(p, i) {
      const e = el('span', 'nm', '（' + p.name + (p.q ? '？' : '') + '）');
      if (p.c) e.style.setProperty('--c', p.c);
      const g = drawn;
      return tappable(e, () => openWho(p, i, g));
    }

    // 隠している日本語を見る。もうセリフが消えていたら、直前の文を英語といっしょに出し直す
    function peek() {
      buzz();
      wake();
      if (P.mode !== 'a') return;
      const v = inView();
      const over = v >= 0 && v !== peeked && cur.a.length > 0 && !cur.a.includes(v) && link.ab[v].length > 0; // 次の文に替わった直後
      if (!over && (cur.a.length || cur.b.length)) {
        peeked = opened() ? -1 : cur.a.length ? cur.a[0] : -2;
        seen = cur.b;
      } else {
        const i = over ? v : C.lower(A, ad.time() + 0.01) - 1;
        if (i < 0) return;
        peeked = i;
        seen = link.ab[i];
        hold = { a: [i], b: link.ab[i], until: performance.now() + 2600, over, t: ad.time(), at: performance.now() };
        cur = hold;
      }
      shown = '';
      paint();
    }

    // 1文ぶんの、上の段と下の段の字
    const textOf = (u) => A.slice(u.i, u.j + 1).map((x) => x.t).join(' ').replace(/\n/g, ' ');
    const jaOf = (u) => [...new Set(link.ab.slice(u.i, u.j + 1).flat())].map((j) => B[j].t).join(' ').replace(/\n/g, ' ');
    const unitOf = (i) => us.find((x) => x.i <= i && x.j >= i) || { i, j: i, s: A[i].s, e: A[i].e };

    /* ----- 単語の意味 ----- */
    let sel = null; // { i, from, to, was }。人のカード・もとのセリフのカードでは from も to も -1
    let seq = 0;
    // カードを開くあいだは止める。was=閉じたら続きを流すか
    function stop() {
      buzz();
      const was = sel ? sel.was : back || ad.playing();
      back = false;
      if (shelf && shelf !== 'list') closePanel();
      if (!sel) ad.pause();
      return was;
    }
    function pickWord(w) {
      const was = stop();
      if (!P.hint || P.hint < 9) {
        P.hint = 9; // もう使い方を知っている
        keep();
      }
      let from = w.n;
      let to = w.n;
      let id = w.id;
      if (id) {
        // 熟語の中の語は、まず熟語としてまとめて。もう一度押すと、その語だけ
        const own = words.filter((x) => x.id === id);
        [from, to] = [own[0].n, own[own.length - 1].n];
        if (sel && sel.i === w.i && sel.from === from && sel.to === to) [id, from, to] = [null, w.n, w.n];
      }
      // すぐ隣の語を続けて押したら、つなげて1つの言い回しとして調べる(give → up)
      if (!id && sel && sel.i === w.i && sel.from >= 0 && (w.n < sel.from || w.n > sel.to)) {
        const gap = w.n > sel.to ? words.slice(sel.to + 1, w.n) : words.slice(w.n + 1, sel.from);
        if (!gap.some((x) => x.w) && gap.map((x) => x.t).join('').trim().length < 2) {
          from = Math.min(sel.from, w.n);
          to = Math.max(sel.to, w.n);
        }
      }
      if (sel && sel.i === w.i && sel.from === from && sel.to === to) return; // もう出ている
      sel = { i: w.i, from, to, was };
      mark();
      openWord(words.slice(from, to + 1).map((x) => x.t).join(''), '', null, id);
    }
    // 選んだ語に色を付け、カードを字幕に合わせる
    function mark() {
      words.forEach((x) => x.el && x.el.classList.toggle('sel', x.n >= sel.from && x.n <= sel.to));
      placeCard();
    }
    // was=もとのセリフのカードで押したときの、もとのセリフ。home=[戻るボタンの字, もとのカードに戻る]、id=もう意味の分かっている熟語
    async function openWord(text, was, home, id) {
      const my = ++seq;
      const lang = base(info.a && info.a.lang);
      const u = unitOf(sel.i);
      const ja = jaOf(u);
      const item = { word: text, lang, line: was || textOf(u), ja, mean: '', note: '', t: u.s, ...ad.title() };
      const h = el('h3', '', text);
      let job = null; // ☆ を押した保存
      const star = button('ib', '保存', () => (job = toggleSave(item, star)), icon('star'));
      const quick = el('p', id ? 'q' : 'wait', id ? id.mean : '…');
      if (id && id.base && same(id.base) !== same(text)) h.append(el('small', '', id.base));
      const here = el('p', 'h wait', '考えています…');
      const kids = [el('div', 'hd', h, button('ib', '発音を聞く', () => speak(text, info.a && info.a.lang), icon('sound')), env.native && env.has && env.has('book') ? button('ib', '辞書', () => env.native('book', { word: text }), icon('book')) : null, star, button('ib', '閉じる', () => closeWord(true), icon('close'))), quick];
      if (env.explain) kids.push(here);
      const man = named1(text, item.line);
      if (man) kids.push(person(man));
      if (home) kids.push(el('div', 'opts', button('', home[0], home[1], home[0])));
      card.replaceChildren(...kids);
      bars(false);
      placeCard();
      card.classList.add('on');
      Promise.resolve(env.dict && !id ? env.dict(text, lang) : null)
        .catch(() => null)
        .then((d) => {
          if (my !== seq || id) return;
          if (d && d.mean) {
            quick.className = 'q';
            quick.textContent = d.mean;
            if (d.word && d.word.toLowerCase() !== text.toLowerCase()) h.append(el('small', '', d.word));
            item.mean = item.mean || d.mean;
          } else quick.remove();
          placeCard();
        });
      if (!env.explain) return;
      try {
        const r = await env.explain({ word: text, line: item.line, ja, lang, title: item.title || '', before: A.slice(Math.max(0, sel.i - 3), sel.i).map((x) => x.t), after: A.slice(sel.i + 1, sel.i + 2).map((x) => x.t) });
        item.here = r.mean;
        item.note = r.note || '';
        if (r.word) item.base = r.word;
        if (job) job.then(() => item.id && env.save(item)).catch(() => {}); // 説明より先に ☆ を押していたら、意味を足す
        if (my !== seq) return;
        here.className = 'h';
        if (id) quick.remove(); // この場面での意味が届いたら、そちらだけでよい
        here.replaceChildren(el('span', '', r.word && r.word.toLowerCase() !== text.toLowerCase() ? el('b', '', r.word + '　') : null, r.mean || '', r.note ? el('span', 'q', '\u3000' + r.note) : null));
      } catch (e) {
        if (my !== seq) return;
        if (e && e.quiet) here.remove();
        else here.textContent = (e && e.message) || 'いまは説明を出せません';
      }
      placeCard();
    }
    // カードを、見出しと中身で開く
    function openCard(title, small, ...kids) {
      seq++;
      card.replaceChildren(el('div', 'hd', el('h3', '', title, small ? el('small', '', small) : null), button('ib', '閉じる', () => closeWord(true), icon('close'))), ...kids.filter(Boolean));
      bars(false);
      mark();
      if (!card.classList.contains('on')) toastEl.classList.remove('on'); // 前の知らせが、カードの字にかぶらないように
      card.classList.add('on');
    }
    // 名前を押した: どんな人か
    function openWho(p, i, g) {
      bring(i, g);
      sel = { was: stop(), i: i === undefined ? -1 : i, from: -1, to: -1 };
      const x = p.p;
      openCard(
        p.name,
        x && x.full !== p.name ? x.full : '',
        x && x.who ? el('p', '', x.who) : null,
        el('p', 'tip', x || p.ai ? 'AI が台本から読み取りました。まちがうこともあります。' + (p.q ? '「？」は、とくに自信が無い所です。' : '') : '字幕に書いてある名前です。'),
        W && W.cast.length ? el('div', 'opts', button('', '登場人物を見る', () => openCast(), '登場人物')) : null,
      );
    }
    // 「元」を押した: やさしくする前のセリフ。ここの単語も押せる
    function openWas(i, x, g) {
      bring(i, g);
      sel = { was: stop(), i, from: -1, to: -1 };
      const say = el('p', 'say');
      for (const k of C.tokens(x.was, info.a && info.a.lang)) {
        if (!k.w) say.append(k.t);
        else {
          const w = el('span', 'w', k.t);
          onPress(w, () => (buzz(), openWord(k.t, x.was, ['もとのセリフに戻る', () => openWas(i, x)])));
          say.append(w);
        }
      }
      openCard('もとのセリフ', '', say, el('p', 'tip', '単語を押すと、意味が出ます。'));
    }
    function placeCard() {
      // 「調べる」のカードは中身が多いので、字幕を隠して、画面の下から上まで使う
      wrap.classList.toggle('reading', !!(sel && sel.line));
      if (sel && sel.line) {
        card.style.setProperty('--cardb', 'calc(var(--b) - 4px)');
        card.style.setProperty('--cardt', 'auto');
        card.style.setProperty('--cardh', 'calc(100% - var(--t) - var(--b))');
        return;
      }
      subs.style.transition = 'none'; // 帯が消えて字幕が下がる動きの途中で量らないように、先に下げきる
      const f = scene.getBoundingClientRect();
      const r = subs.getBoundingClientRect();
      const y = la.getBoundingClientRect();
      const topY = y.height ? y.top : r.top;
      // 字幕の下が広く空いていれば(たて向き)下に、そうでなければ字幕の上に出す
      const under = f.bottom - r.bottom > 230;
      card.style.setProperty('--cardb', under ? 'auto' : Math.round(f.bottom - topY + 8) + 'px');
      card.style.setProperty('--cardt', under ? Math.round(r.bottom - f.top + 12) + 'px' : 'auto');
      card.style.setProperty('--cardh', Math.max(110, Math.round(under ? f.bottom - r.bottom - 30 : topY - f.top - 18)) + 'px');
      subs.style.transition = '';
    }

    /* ----- 調べる: 1文を、熟語・決まり文句・文のつくりまで ----- */
    const known = new Map(); // もう調べた文 → 答え
    function openLine(at) {
      if (at === undefined && sel && sel.line) return closeWord(true); // もう一度押すと閉じる
      const i = at !== undefined ? at : sel && sel.i >= 0 ? sel.i : inView();
      if (i < 0 || !A[i]) return toast('調べる文がまだありません');
      bring(i, { a: [i], b: linked([i]), A, B });
      sel = { was: stop(), i, from: -1, to: -1, line: true };
      const u = unitOf(i);
      const lang = base(info.a && info.a.lang);
      const text = textOf(u);
      if (/^[…\s]*$/.test(text)) {
        const was = sel.was;
        closeWord(was);
        return toast('英語の字幕を作っています。少し待ってください');
      }
      const ja = jaOf(u);
      const ask = { line: text, ja, lang, title: (ad.title() || {}).title || '', before: us.filter((x) => x.e <= u.s + 0.01).slice(-3).map(textOf), after: us.filter((x) => x.s >= u.e - 0.01).slice(0, 1).map(textOf) };
      const item = (more) => ({ word: '', lang, line: text, ja, mean: '', note: '', t: u.s, ...ad.title(), ...more });
      const say = el('p', 'say');
      const draw = (parts) => {
        const ids = places(text, parts);
        let pos = 0;
        say.replaceChildren(...C.tokens(text, info.a && info.a.lang).map((k) => {
          const id = ids.find((y) => pos >= y.from && pos < y.to);
          pos += k.t.length;
          if (!k.w) return id && pos <= id.to ? el('span', 'idm', k.t) : k.t;
          const w = el('span', id ? 'w idm' : 'w', k.t);
          onPress(w, () => (buzz(), openWord(k.t, text, ['文に戻る', () => openLine(i)])));
          return w;
        }));
      };
      draw(I && !A[i].ss.some((x) => x.was) ? Object.values(Object.fromEntries(A.slice(u.i, u.j + 1).flatMap((c) => c.ss.flatMap((x) => I[c.o + '|' + x.k] || [])).map((y) => [y.t, y]))) : []);
      const more = el('div', '', el('p', 'wait', '熟語や文のつくりを調べています…'));
      const whole = item();
      const star = button('ib', 'この文を保存', () => toggleSave(whole, star), icon('star'));
      openCard('この文', '', say, ja ? el('p', 'q', ja) : null, env.sentence ? more : null, el('div', 'opts', button('', 'この文をもう一度', () => again(false), 'もう一度'), button('', 'この文をゆっくり', () => again(true), 'ゆっくり')));
      card.querySelector('.hd').lastChild.before(button('ib', '読み上げる', () => speak(text, info.a && info.a.lang), icon('sound')), star);
      if (!env.sentence) return;
      const my = seq;
      const show = (r) => {
        known.set(text, r);
        if (my !== seq) return;
        const parts = r.parts || [];
        if (parts.length) draw(parts);
        const row = (p) => {
          const word = p.base || p.t;
          const it = item({ word: p.t, base: word, here: p.mean, mean: p.mean, note: p.note || '' });
          const b = button('ib', word + ' を保存', () => toggleSave(it, b), icon('star'));
          return el('div', 'part', el('div', '', el('b', '', word), el('p', '', p.mean), p.note ? el('p', 'q', p.note) : null), button('ib', word + ' の発音を聞く', () => speak(word, info.a && info.a.lang), icon('sound')), b);
        };
        more.replaceChildren(
          ...[
            r.ja && same(r.ja) !== same(ja) ? el('p', '', el('span', 'lab', '意味'), r.ja) : null,
            ...parts.map(row),
            r.gram ? el('p', 'q', el('span', 'lab', 'つくり'), r.gram) : null,
            r.ex && r.ex.en ? el('p', 'q', el('span', 'lab', '例'), r.ex.en + '　' + (r.ex.ja || '')) : null,
            !parts.length && !r.gram ? el('p', 'tip', 'この文には、とくに覚える熟語はありません。単語を押すと、意味が出ます。') : null,
          ].filter(Boolean),
        );
        placeCard();
      };
      if (known.has(text)) return show(known.get(text));
      env.sentence(ask).then(show, (e) => {
        if (my !== seq) return;
        more.replaceChildren(el('p', 'wait', (e && e.message) || 'いまは説明を出せません'));
        placeCard();
      });
    }
    function closeWord(resume) {
      if (!sel) return;
      const was = sel.was;
      sel = null;
      seq++;
      wrap.classList.remove('reading');
      card.classList.remove('on');
      words.forEach((x) => x.el && x.el.classList.remove('sel'));
      shown = '';
      gone = [];
      drawn = { a: [], b: [], A: null, B: null }; // カードの文から、いまの文へ描き直すのは「替わった」に数えない
      const l = late;
      late = {};
      if (l.subs) api.setSubs(...l.subs);
      if (l.a) api.fill(l.a);
      if (l.easy !== undefined) api.setEasy(l.easy);
      if (l.b) api.patch(l.b);
      if (l.who !== undefined) api.setWho(l.who);
      if (l.idiom !== undefined) api.setIdiom(l.idiom);
      if (resume && was) ad.play();
    }
    let late = {}; // カードを開いているあいだに届いた物。閉じてから入れ替える
    function speak(text, lang) {
      try {
        speechSynthesis.cancel();
        const s = new SpeechSynthesisUtterance(text);
        const l = base(lang);
        s.lang = { en: 'en-US', ko: 'ko-KR', ja: 'ja-JP', fr: 'fr-FR', es: 'es-ES', de: 'de-DE', zh: 'zh-CN' }[l] || lang || 'en-US';
        s.rate = 0.9;
        speechSynthesis.speak(s);
      } catch (e) {}
    }
    async function toggleSave(item, b) {
      try {
        if (item.id) {
          await env.unsave(item.id);
          item.id = null;
          b.classList.remove('lit');
          return toast('保存をやめました');
        }
        b.classList.add('lit');
        const r = await env.save(item);
        item.id = (r && r.id) || 'x';
        buzz();
        toast('保存しました');
      } catch (e) {
        b.classList.remove('lit');
        toast((e && e.message) || '保存できませんでした', 2200);
      }
    }
    // いま見ている文。消えていれば直前の文、次の文に替わった直後なら見ていた文(ボタンで飛んだときは、いまの文)
    function inView() {
      const g = !sel && ad.playing() && justGone(LATE * 1000).find((x) => A[x.i] && Math.abs(timeNow() - A[x.i].e) < 0.6);
      return g ? g.i : cur.a.length ? cur.a[0] : C.lower(A, ad.time() + 0.01) - 1;
    }
    // 見ている文を、まるごと保存
    async function saveLine() {
      const i = inView();
      if (i < 0 || !A[i]) return toast('保存する文がありません');
      const u = unitOf(i);
      const was = A.slice(u.i, u.j + 1).flatMap((c) => c.ss.map((x) => x.was)).filter(Boolean).join(' ');
      const item = { word: '', lang: base(info.a && info.a.lang), line: textOf(u), ja: jaOf(u), t: u.s, ...(was ? { note: 'もとのセリフ: ' + was } : {}), ...ad.title() };
      await toggleSave(item, bStar);
      setTimeout(() => bStar.classList.remove('lit'), 1500);
      bars(true, !ad.playing());
    }

    /* ----- 設定と一覧 ----- */
    let listRows = null;
    let roam = -1e9; // 本人が一覧を動かしたとき。しばらくは、追いかけない
    let back = false; // 閉じたら続きを流す(カードから設定などを開いたとき)
    let shelf = ''; // いま出している板。'list' 字幕の一覧・'set' 設定・'cast' 登場人物
    function openPanel(kind, title, body) {
      const list = kind === 'list';
      const go = !!(sel && sel.was);
      if (!list) back = back || go;
      closeWord(list && go); // 一覧は、流したまま使う
      shelf = kind;
      listRows = null;
      panel.replaceChildren(el('div', 'ph', el('span', '', title), button('ib', '閉じる', () => closePanel(), icon('close'))), body);
      panel.classList.add('on');
      if (!list) bars(false);
      layout();
    }
    // 出しておくことにしてある一覧を、出し直す(次の話・広告のあと・設定を閉じたあと)
    const relist = () => P.list && on && !rest && !shelf && us.length && openList();
    // away=本人が閉じたのではない(広告・画面を閉じる)
    function closePanel(away) {
      const was = shelf;
      live = [];
      shelf = '';
      panel.classList.remove('on');
      listRows = null;
      if (was === 'list' && !away) {
        P.list = false;
        keep();
      }
      layout();
      if (making && P.easy && /作っています/.test((env.easyNow && env.easyNow()) || '')) toast('やさしい英語を作っています。できた所から変わります', 3000);
      making = false;
      if (back) {
        back = false;
        ad.play();
      }
      if (was !== 'list' && !away) relist();
    }
    // 板を出しているあいだは、その分だけ場面をせまくし、動画もとなりへ寄せてもらう。たて向きでは下に出す
    let edge = { l: 0, r: 0, t: 0, b: 0 }; // 画面の切り欠き(ページの px)
    function layout() {
      const open = !!shelf && on && !rest;
      const r = host.getBoundingClientRect();
      const [W, H] = [r.width, r.height];
      const low = H > W;
      const turn = window.orientation; // iPhone の横向き。90=カメラの穴が左、-90=右
      const pr = Math.round(turn === 90 ? 20 * zoom : Math.max(14 * zoom, edge.r));
      const dr = open && !low ? Math.round(Math.min(W * 0.4, Math.min(360 * zoom, Math.max(230 * zoom, W * 0.27)) + 12 * zoom + pr)) : 0;
      const db = open && low ? Math.round(H * 0.56) : 0;
      for (const [k, v] of [['--dr', dr], ['--db', db], ['--pr', open && !low ? pr : 0]]) v ? host.style.setProperty(k, v + 'px') : host.style.removeProperty(k);
      wrap.classList.toggle('dock', open);
      wrap.classList.toggle('low', open && low);
      wrap.classList.toggle('thin', W - dr < 430 * zoom);
      // 日本語を見るボタンは、カメラの穴に重ならない側へ(右には、もう2つある)
      const side = turn === -90 && !open ? left : right;
      if (bPeek.parentNode !== side) side.prepend(bPeek);
      const x = low ? 0 : turn === -90 ? Math.min(edge.l, 20 * zoom) : edge.l;
      const y = low ? edge.t : edge.l ? 14 * zoom : 0; // 角の丸みで絵が欠けないように
      if (env.room) env.room(open && W ? { x, y, w: W - dr - x, h: H - db - y, foot: (low ? 84 : 104) * zoom } : null);
      if (sel) placeCard();
    }
    let making = false; // 設定で、やさしい英語を選んだところか(知らせは、設定を閉じてから出す)
    let live = []; // 開いている設定の、いまの様子で変わる文 [部品, 文を作る関数]
    const fresh = () => live.forEach(([p, f]) => {
      const s = f();
      if (p.textContent !== s) p.textContent = s;
    });
    function choices(title, opts, now, pick, tip) {
      const p = tip ? el('p', '', typeof tip === 'function' ? tip() : tip) : null;
      if (typeof tip === 'function') live.push([p, tip]);
      const box = el('div', 'opts');
      opts.forEach(([v, label]) => {
        const b = button(v === now ? 'on' : '', label, () => {
          [...box.children].forEach((x) => x.classList.toggle('on', x === b));
          pick(v);
          fresh();
        }, label);
        box.append(b);
      });
      return el('div', 'set', el('h4', '', title), box, p);
    }
    const set = (k, v) => {
      P[k] = v;
      keep();
      look();
    };
    function openSet() {
      live = [];
      const body = el('div', 'body');
      const at = (s) => info.list.findIndex((x) => s && x.id === s.id);
      // 言葉が何十もあるときは、よく使う言葉だけを先に見せる
      const ls = info.list.map((x, i) => [i, x.label]);
      const few = ls.filter(([i]) => /^(en|ko|ja)$/.test(base(info.list[i].lang)) || i === at(info.a) || i === at(info.b));
      const tracks = (title, more, now, pick) => {
        const make = (xs) => choices(title, [...xs, ...more], now, pick);
        if (ls.length - few.length < 3) return make(ls);
        const box = make(few);
        const all = button('', 'ほかの言葉', () => box.replaceWith(make(ls)), 'ほかの言葉…');
        box.querySelector('.opts').append(all);
        return box;
      };
      if (env.explain && A.length) body.append(el('div', 'set', el('h4', '', '分からない単語'), el('p', '', long(info.a.lang) + 'の字幕の単語を押すと、止まって意味が出ます。となりの単語も続けて押すと、つなげて調べます。')));
      if (env.easy && base(info.a && info.a.lang) === 'en') {
        body.append(choices('英語のむずかしさ', [[0, 'そのまま'], [1, '高校くらい'], [2, '中学くらい']], P.easy, (v) => {
          set('easy', v);
          env.easy();
          making = !!v;
        }, () => 'むずかしいセリフだけを、AI がやさしい言い方に変えます。聞こえる言葉とはちがってきます。「元」を押すと、もとのセリフが出ます。' + (env.easyNow ? env.easyNow() : '')));
      }
      if (env.idiom && base(info.a && info.a.lang) === 'en') {
        body.append(choices('熟語・決まり文句', [[true, '線を引く'], [false, '引かない']], P.idiom, (v) => {
          set('idiom', v);
          env.idiom();
        }, '覚えておくとよい言い回しを AI が見つけて、線を引きます。押すと、まとめて意味が出ます。'));
      }
      if (A.length || B.length) {
        body.append(choices('だれのセリフか', [[true, '出す'], [false, '出さない']], P.who, (v) => {
          set('who', v);
          env.again && env.again();
        }, () => 'セリフの左に（名前）を出します。名前を押すと、どんな人かが出ます。' + (env.whoNow ? env.whoNow() : '')));
      }
      body.append(choices('明るさ', [['auto', '自動'], ['light', 'ライト'], ['dark', 'ダーク']], lightNow(), (v) => {
        if (env.look && env.look()) env.setLook(v); // 新しいアプリでは、アプリ全体の明るさを変える
        else set('light', v);
        look();
      }, '設定・一覧・意味のカードの色です。「自動」は端末の設定に合わせます。'));
      body.append(choices('字の大きさ', SIZES, P.size, (v) => set('size', v)));
      body.append(choices('字の見た目', [['edge', '白い字に黒いふち'], ['box', '黒い地に白い字']], P.look, (v) => set('look', v)));
      body.append(choices('字の高さ', [[0, 'いちばん下'], [22, '少し上'], [48, 'もっと上']], P.lift, (v) => set('lift', v)));
      if (ls.length) {
        // 英語の字幕が無い作品(日本のアニメなど)では、日本語の字幕から AI が作る
        const make = info.list.some((x) => base(x.lang) === 'en') ? [] : [[-2, '英語(自動の訳)']];
        body.append(tracks('上の段(学ぶ言葉)', make, info.a && info.a.id === 'yaku' ? -2 : at(info.a), (v) => env.pick('a', v === -2 ? { id: 'yaku', lang: 'en' } : info.list[v])));
        const auto = info.list.some((x) => base(x.lang) === 'ja') ? [] : [[-2, '日本語(自動の訳)']];
        body.append(tracks('下の段', [...auto, [-1, 'なし']], info.b && info.b.id === 'yaku' ? -2 : at(info.b), (v) => env.pick('b', v === -2 ? { id: 'yaku', lang: 'ja' } : info.list[v] || null)));
      }
      if (info.audio.length > 1) body.append(choices('声', info.audio.map((x, i) => [i, x.label]), info.audio.findIndex((x) => x.on), (v) => env.audio(info.audio[v])));
      if (ad.shift && (A.length || B.length)) {
        const say = () => {
          const s = ad.shift();
          return s ? (s > 0 ? s.toFixed(1) + '秒 早く出す' : (-s).toFixed(1) + '秒 遅く出す') : 'ずれの直しなし';
        };
        const p = el('p', '', say());
        const go = (d) => () => {
          ad.shift(d);
          p.textContent = say();
          shown = '';
          tick();
        };
        body.append(el('div', 'set', el('h4', '', '字幕と声がずれているとき'), el('div', 'opts', button('', '字幕を0.5秒早く', go(0.5), '0.5秒 早く'), button('', '字幕を0.5秒遅く', go(-0.5), '0.5秒 遅く'), button('', 'もとに戻す', go(0), 'もとに戻す')), p));
      }
      body.append(choices('効果音の説明', [[true, '出さない'], [false, '出す']], P.sfx, (v) => {
        set('sfx', v);
        env.again && env.again();
      }, '[ドアの音] や (笑い声) のような、音の説明の字幕です。'));
      body.append(choices('サイトのボタンを使う', [[1, '字幕の画面をいったんどける']], 0, () => {
        closePanel();
        setRest(true, false, 'hand');
      }, '画質の変更など、サイト側の操作をしたいときに。上の「字幕の画面に戻る」で戻ります。'));
      openPanel('set', '設定', body);
    }
    // いままでに話した人の一覧。まだ話していない人は、先の話が分かってしまうので出さない
    // ここまでに話した人(past)と、いまの場面で話している人(near)
    function spoken() {
      const t = ad.time() + 0.5;
      const near = new Set();
      const past = new Set();
      for (const c of A) {
        if (c.s > t) break;
        for (const x of c.ss) {
          const p = whoOf(c.o, x);
          if (p && p.p) (past.add(p.p), c.s > t - 150 && near.add(p.p));
        }
      }
      return { near, past };
    }
    // 人ひとり分の行(色の丸・呼び名・もとの名前・どんな人か)
    function person(p) {
      const dot = el('i');
      dot.style.setProperty('--c', HUES[(p.n - 1) % HUES.length]);
      return el('div', 'pp', dot, el('div', '', el('b', '', p.name), p.full && p.full !== p.name ? el('small', '', p.full) : null, p.who ? el('p', '', p.who) : null));
    }
    // セリフの中の Harry・Potter’s などが、だれのことか。何人に当てはまるかは一覧の全員で数え(家族の名字を、先に話した1人のことにしない)、
    // 出すのは、もう話した人だけにする(先の話が分からないように)
    const ANYONE = /^(?:the|a|an|and|of|i|old|young|little|big|man|men|woman|women|boy|girl|guy|sir|mr|mrs|ms|miss)$/i;
    const TITLE = /^(?:[a-z]|i{2,3}|iv|jr|sr|dr|lady|lord|madam|captain|detective|officer|agent|sergeant|professor|doctor|nurse|father|mother|sister|brother|uncle|aunt|king|queen|prince|princess|van|von|de|da|la|le|el)$/i;
    function named1(text, line) {
      const w = text.replace(/['’]s$/i, '');
      const k = same(w);
      if (!k || !W || !P.who || !/^\p{Lu}/u.test(text) || ANYONE.test(w)) return null;
      if (/^(Will|May)$/.test(w) && new RegExp('\\b' + w + '\\s+(?:I|you|he|she|it|we|they|there|the|this|that|these|those|my|your|his|her|our|their|any|some|all|be|not)\\b').test(line)) return null; // Will you…?・May I…?
      const at = (f) => W.cast.filter((p) => f(p).some((z) => same(z) === k));
      const xs = at((p) => [p.name, p.full, ...(p.tags || [])]);
      const ys = xs.length ? xs : TITLE.test(w) ? [] : at((p) => (p.full || '').split(/[\s・·]+/));
      return ys.length === 1 && spoken().past.has(ys[0]) ? ys[0] : null;
    }
    function openCast() {
      const { near, past } = spoken();
      const body = el('div', 'body');
      const group = (title, xs) => {
        if (!xs.length) return;
        body.append(el('div', 'set', el('h4', '', title), ...xs.sort((a, b) => a.n - b.n).map(person)));
      };
      group('いまの場面', [...near]);
      group('ここまでに出た人', [...past].filter((p) => !near.has(p)));
      body.append(el('p', '', (past.size ? '' : 'まだ、だれのセリフも分かっていません。') + 'AI が台本から作った一覧なので、まちがうこともあります。先の話が分からないように、ここまでに AI が読んだ所で、もう話した人だけを出しています。'));
      openPanel('cast', '登場人物', body);
    }
    // 一覧の1行ぶん。2人の枚は、名前か線で区切る
    function lineOf(u) {
      let last = '';
      return A.slice(u.i, u.j + 1).flatMap((c) => c.ss.flatMap((x) => {
        const p = whoOf(c.o, x);
        const nm = p && (c.ss.length > 1 || p.name !== last) ? el('span', 'nr', '（' + p.name + (p.q ? '？' : '') + '）') : c.ss.length > 1 ? '- ' : null;
        last = p ? p.name : '';
        return [nm, ...inked(x.t.replace(/\n/g, ' '), idioms(c.o, x)), ' '];
      })).filter(Boolean);
    }
    // 熟語に線を引いた文
    function inked(t, ids) {
      const out = [];
      let at = 0;
      for (const y of [...ids].sort((a, b) => a.from - b.from)) {
        if (y.from < at) continue;
        out.push(t.slice(at, y.from), el('span', 'idm', t.slice(y.from, y.to)));
        at = y.to;
      }
      return [...out, t.slice(at)];
    }
    function openList(stay) {
      const y = stay ? panel.querySelector('.body').scrollTop : 0;
      if (!P.list) {
        P.list = true;
        keep();
      }
      const body = el('div', P.all ? 'body' : 'body short');
      if (!us.length) body.append(el('p', '', '字幕がまだありません'));
      if (!stay) roam = -1e9;
      for (const n of ['touchmove', 'wheel']) body.addEventListener(n, () => (roam = performance.now()), { passive: true });
      const rows = us.map((u) => {
        const ja = P.mode !== 'a' && jaOf(u);
        const say = el('div');
        const b = button('row', '', () => {
          if (pressedLong) return;
          roam = -1e9;
          pressed.at = -1e9;
          closeWord(false);
          endLoop();
          ad.seek(Math.max(0, u.s - 0.1));
          ad.play();
          shown = '';
        }, say, ja ? el('div', '', ja) : null);
        longPress(b, () => keepRow(u, b));
        if (kept.has(keyOf(u))) b.classList.add('kept');
        b.removeAttribute('aria-label');
        b.fill = () => say.replaceChildren(...lineOf(u)); // 名前は、あとから届くことがある
        b.fill();
        body.append(b);
        return b;
      });
      openPanel('list', '字幕の一覧', body);
      const ph = panel.querySelector('.ph');
      ph.insertBefore(button('all', P.all ? '前後だけにする' : 'ぜんぶ見る', () => {
        P.all = !P.all;
        keep();
        openList();
      }, P.all ? '前後だけ' : 'ぜんぶ'), ph.lastChild);
      listRows = rows;
      if (stay) body.scrollTop = y;
      markList(ad.time(), true);
    }
    // 行を長く押すと、お気に入り(保存した表現)に入る。もう一度長く押すと外れる
    const kept = new Map(); // 文 → 保存した番号つきの中身
    const keyOf = (u) => u.s + '|' + textOf(u);
    let pressedLong = false; // 長く押したあとに遅れて届く「押した」は捨てる
    function longPress(b, f) {
      let t = 0;
      let at = null;
      const stop = () => clearTimeout(t);
      b.addEventListener('pointerdown', (e) => {
        pressedLong = false;
        at = { x: e.clientX, y: e.clientY };
        stop();
        t = setTimeout(() => {
          pressedLong = true;
          f();
        }, 520);
      });
      b.addEventListener('pointermove', (e) => at && slid(e, at) && stop());
      for (const n of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(n, stop);
      b.addEventListener('touchend', (e) => pressedLong && e.cancelable && e.preventDefault(), true);
    }
    async function keepRow(u, b) {
      buzz();
      const k = keyOf(u);
      const item = kept.get(k) || { word: '', lang: base(info.a && info.a.lang), line: textOf(u), ja: jaOf(u), t: u.s, ...ad.title() };
      await toggleSave(item, { classList: { add: () => b.classList.add('kept'), remove: () => b.classList.remove('kept') } });
      if (item.id) kept.set(k, item);
      else kept.delete(k);
    }
    let marked = -1;
    let chased = true; // いまの行を追いかけているか
    function markList(t, jump) {
      let k = -1;
      for (let i = 0; i < us.length && us[i].s <= t + 0.1; i++) k = i;
      const free = performance.now() - roam > 6000;
      if (k === marked && !jump && (free === chased || !free)) return void (chased = free);
      chased = free;
      if (listRows[marked]) listRows[marked].classList.remove('now');
      listRows.forEach((x, i) => x.classList.toggle('near', Math.abs(i - Math.max(0, k)) <= 2));
      marked = k;
      const r = listRows[k];
      if (!r) return;
      r.classList.add('now');
      if (!free) return;
      const box = r.parentNode;
      const want = r.offsetTop - box.offsetTop - box.clientHeight * 0.36;
      box.scrollTo({ top: want, behavior: jump ? 'auto' : 'smooth' });
    }

    /* ----- サイト側のボタン(イントロを飛ばす・次の話) ----- */
    let extraKey = '';
    function paintExtra() {
      const xs = (ad.extra && ad.extra()) || [];
      const key = xs.map((x) => x.label).join('|');
      if (key === extraKey) return;
      extraKey = key;
      extra.replaceChildren(...xs.map((x) => button('', x.label, () => x.run(), icon('skip', 20), x.label)));
    }

    /* ----- 引っ込む(広告・サイト側の操作) ----- */
    let restBy = '';
    const WHY = (w) => (typeof w === 'string' ? w : 'ad');
    const NOTE = { ad: '広告のあいだは、字幕を休んでいます', ask: 'サイトからの確認です。答えると字幕に戻ります', end: '見終わりました', err: 'サイト側のエラーで止まっています', hand: '字幕の画面に戻る' };
    function setRest(v, force, by) {
      if (!v && !force && restBy !== 'hand' && ad.ad && ad.ad()) return;
      if (v) {
        closeWord(false);
        back = false;
        closePanel(true);
        endLoop();
      }
      rest = v;
      restBy = v ? by || 'ad' : '';
      host.classList.toggle('rest', v);
      put(note, NOTE[restBy] || NOTE.ad);
      note.classList.toggle('tap', restBy === 'hand');
      shown = '';
      env.rest && env.rest(v);
      if (!v) relist();
    }

    /* ----- 見た目をそろえる ----- */
    const sun = matchMedia('(prefers-color-scheme: light)');
    const lightNow = () => (env.look && env.look()) || P.light || 'auto';
    function look() {
      wrap.classList.toggle('day', lightNow() === 'light' || (lightNow() === 'auto' && sun.matches));
      host.style.setProperty('--k', P.size);
      host.style.setProperty('--lift', P.lift + 'px');
      wrap.classList.toggle('edge', P.look !== 'box');
      wrap.classList.toggle('box', P.look === 'box');
      bPeek.style.display = P.mode === 'a' && B.length && A.length ? '' : 'none';
      bLook.style.display = env.sentence && A.length ? '' : 'none';
      const s1 = info.a ? short(info.a.lang) : '英';
      const s2 = info.b ? short(info.b.lang) : '日';
      put(bPeek.firstChild, s2);
      put(hid, long(info.b && info.b.lang) + 'を見る');
      seg.replaceChildren(
        ...[
          ['both', s1 + '＋' + s2],
          ['a', s1 + 'だけ'],
          ['b', s2 + 'だけ'],
        ].map(([v, t]) =>
          button(P.mode === v ? 'on' : '', t, () => setMode(v), t),
        ),
      );
      seg.style.display = A.length && B.length ? '' : 'none';
      shown = '';
      if (on) paint();
    }
    const keep = () => env.savePrefs({ ...P });
    function setMode(v) {
      P.mode = v;
      peeked = -1;
      keep();
      look();
      if (listRows) openList(true); // 日本語の行を、出す・隠す
      bars(true, !ad.playing());
    }

    // 見せる形に直す。o=もとの字幕の何枚めか、ss=話し手ごとに分けた行(C.says)
    function clean(tr) {
      if (!tr) return [];
      const out = [];
      const made = tr.sfx === false; // 自動の訳。本文の( )を残し、[音楽] のような音の説明だけを外す
      tr.cues.forEach((c, o) => {
        if (P.sfx && c.sfx) return;
        const t = made && P.sfx ? c.t.replace(/[[［][^\]］]*[\]］]\s*/g, '').trim() : c.t;
        const ss = C.says(t, tr.lang, made || !P.sfx, !made && !tr.auto && !c.sfx);
        if (!ss.length && c.wait) ss.push({ t: '…', d: '', k: 0, tag: '', role: false }); // 訳を待っている行。消すと、一覧の行がずれる
        if (ss.length) out.push({ ...c, t: C.joined(ss), o, ss });
      });
      return out;
    }
    // むずかしいセリフを、やさしい言い方に差し替える。何枚かにまたがる1文は、1枚にまとめて続けて出す
    function eased(xs) {
      if (!E) return xs;
      const out = [];
      for (let n = 0; n < xs.length; n++) {
        const c = xs[n];
        const e = c.ss.filter((x) => x.k >= 0).length === 1 && E[c.o + '|0'];
        if (e && e.j > c.o) {
          let m = n;
          while (xs[m + 1] && xs[m + 1].o <= e.j) m++;
          const x = c.ss.find((y) => y.k === 0);
          const was = xs.slice(n, m + 1).flatMap((y) => y.ss.filter((z) => z.k >= 0).map((z) => z.t)).join(' ');
          out.push({ ...c, e: xs[m].e, t: e.t, ss: [{ ...x, t: e.t, was }] });
          n = m;
          continue;
        }
        const ss = c.ss.map((x) => (x.k >= 0 && E[c.o + '|' + x.k] ? { ...x, t: E[c.o + '|' + x.k].t, was: x.t } : x));
        out.push(ss.some((x) => x.was) ? { ...c, ss, t: C.joined(ss) } : c);
      }
      return out;
    }
    const units = () => (A.length ? C.units(A, info.a.solo || info.a.lang, whole) : []);
    // 上の段を入れ替える(f の中で A を替える)。見ている所・くり返している文は、そのまま
    function swap(f) {
      const s = peeked >= 0 && A[peeked] ? A[peeked].s : -1;
      const l = loop && loop.u;
      const find = (xs, t) => xs.findIndex((x) => x.s <= t + 0.01 && x.e > t);
      f();
      link = C.pair(A, B);
      us = units();
      if (s >= 0) peeked = find(A, s);
      if (l) loop.u = us[find(us, l.s)] || l;
      hold = aim = null;
      gone = [];
      words = [];
      shown = '';
      fresh();
      if (listRows) openList(true);
      if (on) tick();
    }

    let titled = '';
    const api = {
      host,
      prefs: P,
      // 字幕を入れる。a=上の段、b=下の段。どちらも { id, lang, label, cues } か null
      setSubs(a, b, more) {
        late = {};
        if (sel) return void (late.subs = [a, b, more]); // 読んでいるカードを、かってに閉じない
        endLoop();
        info = { ...info, a, b, ...(more || {}) };
        E = W = I = null; // 名前・やさしい言い方・熟語は、このあとで入れ直してもらう
        tagged.clear();
        bCast.style.display = 'none';
        whole = A = clean(a);
        B = clean(b);
        link = C.pair(A, B);
        us = units();
        peeked = -1;
        hold = aim = null;
        gone = [];
        words = [];
        cur = { a: [], b: [] };
        look();
        if (listRows) openList(true);
        else relist();
        tick();
      },
      // 下の段だけ差し替える(訳があとから届くとき)。見ている単語やくり返しはそのまま
      patch(b) {
        if (sel) return void (late.b = b);
        info = { ...info, b };
        const had = B.length;
        seen = []; // 番号が変わるので忘れる
        B = clean(b);
        link = C.pair(A, B);
        hold = null;
        shown = '';
        if (!had !== !B.length) look();
        if (listRows) openList(true);
        tick();
      },
      // 上の段だけ差し替える(英語の訳があとから届くとき)。枚数と時刻は同じ
      fill(a) {
        if (sel) return void (late.a = a);
        swap(() => {
          info = { ...info, a };
          whole = A = clean(a);
        });
      },
      // 熟語・決まり文句(上の I の形)
      setIdiom(m) {
        if (sel && late.subs) return void (late.idiom = m);
        I = m;
        if (sel) return; // カードを閉じると描き直す
        shown = '';
        if (listRows) listRows.forEach((r) => r.fill());
        if (on) tick();
      },
      // だれのセリフか(上の W の形)。名前は、分かった所から出る
      setWho(w) {
        if (sel) return void (late.who = w);
        W = w;
        fresh();
        tagged.clear();
        bCast.style.display = w && w.cast.length && P.who ? '' : 'none';
        shown = '';
        if (listRows) listRows.forEach((r) => r.fill());
        if (on) tick();
      },
      // やさしい言い方(上の E の形)。見ている所・くり返している文は、そのまま
      setEasy(e) {
        if (sel) return void (late.easy = e);
        swap(() => {
          E = e;
          A = eased(whole);
        });
      },
      fresh, // 設定に添えた「いまの様子」を書き直す
      // 画面の切り欠き(l r t b、ポイント)と、ページの縮み(z)に合わせる
      fit(g) {
        const z = (zoom = g.z || 1);
        host.style.setProperty('--z', z);
        for (const k of ['l', 'r', 't', 'b']) host.style.setProperty('--s' + k, (edge[k] = Math.round((g[k] || 0) * z)) + 'px');
        layout();
      },
      setInfo(more) {
        info = { ...info, ...more };
        look();
      },
      setTitle() {
        const t = ad.title() || {};
        const k = (t.title || '') + '\n' + (t.part || '');
        if (k === titled) return;
        titled = k;
        name.replaceChildren(t.title || '', t.part ? el('small', '', t.part) : '');
      },
      open() {
        if (!host.isConnected) (document.body || document.documentElement).append(host);
        if (on) return;
        on = true;
        host.classList.add('on');
        api.setTitle();
        paintRate();
        if (P.rate !== 1) ad.rate(P.rate);
        sun.addEventListener('change', look);
        addEventListener('resize', layout);
        addEventListener('orientationchange', layout);
        typed = onKey;
        look();
        bars(true);
        layout();
        clearInterval(timer);
        timer = setInterval(tick, 60);
        tick();
      },
      close() {
        if (!on) return;
        closeWord(false);
        endLoop();
        back = false;
        closePanel(true);
        on = false;
        if (typed === onKey) typed = null;
        host.classList.remove('on');
        sun.removeEventListener('change', look);
        removeEventListener('resize', layout);
        removeEventListener('orientationchange', layout);
        clearInterval(timer);
      },
      destroy() {
        api.close();
        host.remove();
      },
      toast,
      say: (s, ms = 5000) => notes.push([s, ms]), // 急がない知らせ
      again,
      peek,
      step,
      toggle,
      setRest,
      get on() {
        return on;
      },
      get now() {
        return { cur, A, B, link, us, loop, sel, rest };
      },
      tick,
    };
    look();
    return api;
  };
  root.FutaUI.names = { short, long, base, hms };
})(typeof globalThis !== 'undefined' ? globalThis : this);
/* sites/youtube.js */
// つなぎ役: YouTube(m.youtube.com と www.youtube.com の /watch だけ。ショートは対象外)
// 字幕ファイルの住所には「通行証」が要る。プレーヤーが自分で取った住所を手がかりに、言葉だけ変えて取る。
// 頼みすぎると止められるので、1本の動画で自分から頼むのは数回まで。
(function (root) {
  'use strict';
  root.FutaSites.youtube = function (L) {
    const C = root.FutaCore;
    const { q, sleep, until } = root.FutaKit;
    const LIMIT = 4;

    let info = null; // いまの動画の説明(題・字幕の一覧・音声)
    let look = 0;
    let bodies = new Map(); // もう手に入れた字幕の中身
    let pass = ''; // 通行証つきの住所
    let used = 0;
    let bad = new Set(); // 空で返ってきた住所(2度頼まない)
    let forced = false;

    const box = () => document.getElementById('movie_player');
    const id = () => (/^\/watch/.test(location.pathname) ? new URLSearchParams(location.search).get('v') || '' : '');
    const video = () => {
      const b = box();
      return b ? q('video.html5-main-video', b) || q('video', b) : null;
    };
    const ad = () => {
      const b = box();
      return !!b && /\bad-(showing|interrupting)\b/.test(b.className);
    };
    const key = (p) => ['v', 'lang', 'kind', 'name', 'tlang'].map((k) => p.get(k) || '').join('\t');
    const base = (l) => (l || '').toLowerCase().split('-')[0];

    function saw(u, text) {
      const p = new URL(u, location.href).searchParams;
      if (p.get('v') !== id()) return;
      if (p.get('pot')) pass = new URL(u, location.href).href;
      if (text && text[0] === '{') bodies.set(key(p), text);
    }
    L.hear((m) => m.k === 'body' && saw(m.url, m.text));
    try {
      performance.setResourceTimingBufferSize(4000);
      new PerformanceObserver((l) => l.getEntries().forEach((e) => e.name.includes('/api/timedtext?') && saw(e.name))).observe({ type: 'resource', buffered: true });
    } catch (e) {}

    function refresh(force) {
      const v = id();
      if (!v || (!force && performance.now() - look < 700)) return;
      look = performance.now();
      const i = L.ask('info');
      if (i && i.id === v) info = i;
    }

    // 通行証つきの住所を手に入れる。字幕がオフだと来ないので、少し待ってだめなら1回だけ出させる
    async function permit(lang) {
      const v = id();
      const ok = () => (id() !== v ? 'x' : pass && new URL(pass).searchParams.get('v') === v && pass);
      let r = await until(ok, forced ? 200 : 2500);
      if (!r) {
        forced = true;
        L.ask('capOn', lang);
        r = await until(ok, 9000);
        // オフだった人の画面に字幕を残さない(こちらの字幕が出ているので、どちらでも見た目は同じ)
        L.ask('capBack');
      }
      if (r === 'x') throw new Error('動画が変わりました');
      if (!r) throw Object.assign(new Error('YouTube から字幕を受け取れませんでした'), { net: true });
      return r;
    }

    async function load(t, tl) {
      const want = [id(), t.lang, t.kind, t.key, tl || ''].join('\t');
      const have = () => bodies.get(want);
      if (!have()) {
        const u = new URL(await permit(t.lang));
        const s = u.searchParams;
        const put = (k, x) => (x ? s.set(k, x) : s.delete(k));
        put('lang', t.lang);
        put('kind', t.kind);
        put('name', t.key);
        put('tlang', tl);
        put('fmt', 'json3');
        if (!have()) {
          if (bad.has(want)) throw new Error('この字幕は空でした');
          if (used >= LIMIT) throw new Error('この動画ではもう頼めません');
          used++;
          let text = '';
          for (const wait of [0, 4000, 15000]) {
            if (wait) await sleep(wait);
            try {
              text = await L.text(u.href, { credentials: 'include', referrerPolicy: undefined });
              break;
            } catch (e) {
              if (e.net) used--; // 届かなかった頼みは、数に入れない
              if (e.status !== 429) throw e;
            }
          }
          if (text.length < 3) {
            bad.add(want);
            throw new Error('字幕が空で返ってきました');
          }
          bodies.set(want, text);
        }
      }
      const r = C.parseJson3(JSON.parse(have()));
      return r.words ? { cues: C.wordsToCues(r.words, tl || t.lang) } : { cues: C.cut(r.cues) };
    }

    // もとの言葉: 音声の「オリジナル」→ 自動字幕の言葉(=話している言葉)→ 手作りの字幕が1つだけならその言葉
    function orig() {
      if (!info) return '';
      const a = info.audio.find((x) => x.orig);
      if (a) return a.id.split('.')[0];
      const auto = info.tracks.find((t) => t.kind === 'asr');
      if (auto) return auto.lang;
      return info.tracks.length === 1 ? info.tracks[0].lang : '';
    }
    const roman = (l) => /-Latn/i.test(l);

    return {
      key: 'youtube',
      name: 'YouTube',
      home: 'https://m.youtube.com/',
      id,
      video,
      ad,
      modal: () => false,
      error() {
        const v = video();
        if (v && v.currentTime > 0 && !v.error) return null;
        const r = L.ask('bad');
        if (!r || /^LIVE_STREAM/.test(r.code)) return null;
        return { code: r.code, text: r.text.slice(0, 240), tip: r.code === 'LOGIN_REQUIRED' ? 'YouTube にログインすると見られることがあります。' : '' };
      },
      css: '.ytp-caption-window-container,.caption-window{opacity:0!important;pointer-events:none!important}',
      // 画面いっぱいにする箱
      stage: box,
      reset() {
        info = null;
        look = 0;
        bodies = new Map();
        pass = '';
        used = 0;
        bad = new Set();
        forced = false;
      },
      step: () => refresh(false),
      // 自動で開いてよいか。生放送・字幕の無い動画と、もとの言葉が日本語で英語の字幕も付いていない動画は、ふつうに見てもらう
      auto() {
        refresh(!info);
        if (!info) return null;
        if (info.live || !info.tracks.length) return false;
        return base(orig()) !== 'ja' || info.tracks.some((t) => base(t.lang) === 'en' && t.kind !== 'asr');
      },
      orig,
      tracks() {
        refresh(!info);
        if (!info) return null;
        const names = {};
        return info.tracks
          .filter((t) => !roman(t.lang))
          .map((t) => {
            const lang = root.FutaUI.names.long(t.lang);
            let label = lang + (t.kind === 'asr' ? '(自動)' : t.key ? '(' + t.key + ')' : '');
            names[label] = (names[label] || 0) + 1;
            if (names[label] > 1) label += ' ' + names[label];
            return { id: t.vss || t.lang + t.kind + t.key, lang: t.lang, label, cc: false, auto: t.kind === 'asr', get: () => load(t, ''), rough: t.tl && base(t.lang) !== 'ja' ? () => load(t, 'ja') : null };
          });
      },
      audio() {
        if (!info || info.audio.length < 2) return [];
        return info.audio.map((a) => ({ id: a.id, lang: a.id.split('.')[0], label: a.label || a.id, on: a.id === info.now, orig: a.orig, set: () => L.ask('audio', a.id) }));
      },
      title: () => ({ title: info ? info.title : '', part: info ? info.by : '' }),
      clock() {
        const v = video();
        return { off: 0, dur: (v && v.duration) || (info && info.len) || 0 };
      },
      seek(t) {
        const v = video();
        // 近い所はそのまま動かすほうが速い。遠い所は、続きを読み込む都合があるのでプレーヤーに頼む
        if (v && Math.abs(v.currentTime - t) < 60) v.currentTime = t;
        else if (L.ask('seek', t) === null && v && Math.abs(v.currentTime - t) > 1) v.currentTime = t;
      },
      play: () => video() && video().play().catch(() => L.ask('play')),
      pause: () => video() && video().pause(),
      rate(r) {
        const v = video();
        if (v) v.playbackRate = r;
      },
      sound: () => L.ask('sound'),
      extra: () => [],
      leave: () => 'stay', // ページに戻るだけ(動画は小さく続く)
      diag: () => ({ 一覧: info ? info.tracks.length + '本' : 'なし', もと: orig(), 通行証: !!pass, 頼んだ回数: used, 音声: info && info.now }),
    };
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
/* sites/netflix.js */
// つなぎ役: Netflix(/watch/番号 の画面)
// 時刻・移動・速さは、必ず Netflix のプレーヤーに頼む(動画の時刻を直接書きかえるとエラーで止まる)。
(function (root) {
  'use strict';
  root.FutaSites.netflix = function (L) {
    const { q, qa, seen, text, press, parse, until } = root.FutaKit;
    // 字幕の形式。上にあるものほど読みやすい
    const ORDER = ['webvtt-lssdh-ios8', 'webvtt-lssdh-ios13', 'dfxp-ls-sdh', 'simplesdh', 'imsc1.1'];
    const RETRY = 'futajimaku:again:';

    const lists = new Map(); // 作品の番号 → { 字幕の一覧, 長さ }
    let ready = new Map(); // 読み終わった字幕
    let st = null; // プレーヤーのいまの様子
    let at = 0;
    let off = 0;
    let audios = null;
    let name = null;
    let line = Promise.resolve(); // 読み込みの頼みごとは1つずつ
    let was = ''; // 前に見ていた作品

    const id = () => (/^\/watch\/(\d+)/.exec(location.pathname) || [])[1] || '';
    const movie = () => (st && st.id) || id();
    const video = () => {
      const vs = qa('.watch-video video, [data-uia="player"] video').filter((v) => v.isConnected);
      return (vs.length ? vs : qa('video')).sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] || null;
    };

    function merge(m, list, len) {
      const x = lists.get(m) || { list: new Map(), len: 0 };
      lists.delete(m);
      lists.set(m, x);
      x.len = len || x.len;
      for (const t of list) {
        const o = x.list.get(t.tid);
        x.list.set(t.tid, o && !Object.keys(t.files).length ? { ...t, files: o.files } : t);
      }
      if (lists.size > 10) lists.delete(lists.keys().next().value);
    }
    L.hear((m) => m.k === 'subs' && Array.isArray(m.list) && merge(String(m.id), m.list, m.len));
    const pull = (deep) => {
      const r = L.ask('tracks', !!deep);
      if (r && r.id) merge(String(r.id), r.list, 0);
    };

    function step() {
      if (performance.now() - at < 200) return;
      at = performance.now();
      st = L.ask('state');
      const v = video();
      if (!st || !v || st.ad || typeof st.seg !== 'number' || typeof st.cur !== 'number') return;
      // 字幕の時刻(本編の時刻)と、動画の時刻のずれ。広告が入ると、その長さだけずれる
      const d = Math.abs(st.cur / 1000 - v.currentTime) < 0.7 ? (st.seg - st.cur) / 1000 : st.seg / 1000 - v.currentTime;
      if (Math.abs(d - off) > 0.35) off = Math.abs(d) < 0.35 ? 0 : d;
    }

    // いま電波が届いているか。届いていなければ、あとで取り直してもらう
    const alive = () =>
      fetch('/favicon.ico', { method: 'HEAD', mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(5000) }).then((r) => r.status < 500, () => false).then((ok) => {
        if (!ok) throw Object.assign(new Error('電波が届いていません'), { net: true });
        return true;
      });

    // その字幕の住所をもらう。まだ無ければ、だんだん強い頼み方に変えていく
    async function files(t) {
      const m = movie();
      const have = () => {
        const x = lists.get(m);
        const o = x && x.list.get(t.tid);
        return o && Object.keys(o.files).length ? o.files : null;
      };
      const look = () => {
        pull(false);
        return have();
      };
      if (have() || look()) return have();
      // 1) 画面の字幕は変えずに、その言葉だけ読み込んでもらう
      await L.later('load', 12000, t.tid).catch((e) => (L.why = String(e.message)));
      if (await until(look, 2500, 250)) return have();
      if (movie() !== m) throw new Error('作品が変わりました');
      // 電波が切れているときに 2) をすると、Netflix は再生ごとエラーで閉じ、4) は「つながりません」で止まる
      await alive();
      // 2) 画面の字幕をいったん切り替えて読み込ませ、すぐ戻す
      if (L.ask('swap', t.tid)) {
        const ok = await until(look, 8000, 250);
        setTimeout(() => L.ask('swapBack'), 300);
        if (ok) return have();
      }
      // 3) プレーヤーの中を歩いて探す
      pull(true);
      if (have()) return have();
      // 4) はじめから全部の言葉をもらう形で、1回だけ開き直す
      await alive();
      let once = true;
      try {
        once = !sessionStorage.getItem(RETRY + m);
        sessionStorage.setItem(RETRY + m, '1');
      } catch (e) {
        once = false;
      }
      if (once && id() === m && L.ask('askAll')) {
        location.reload();
        await new Promise(() => {});
      }
      throw new Error('Netflix から字幕を受け取れませんでした');
    }
    async function read(t, f) {
      const names = Object.keys(f).sort((a, b) => (ORDER.indexOf(a) + 1 || 9) - (ORDER.indexOf(b) + 1 || 9));
      let best = null;
      let err;
      for (const k of names) {
        // 日本語は、形式によって行が欠けていることがある。2つの形式を見比べて、多いほうを使う
        if (best && !(/^ja/.test(t.lang) && k === 'imsc1.1')) continue;
        try {
          const c = parse(await L.texts(f[k]));
          if (c.length && (!best || c.length > best.length * 1.1)) best = c;
        } catch (e) {
          err = e;
        }
      }
      if (!best) throw err || new Error('字幕の中身が空でした');
      return { cues: best };
    }
    function get(t) {
      const k = movie() + '\t' + t.tid;
      if (!ready.has(k)) {
        line = line.catch(() => {}).then(() => files(t));
        const p = line.then((f) => read(t, f));
        ready.set(k, p);
        p.catch(() => ready.delete(k));
      }
      return ready.get(k);
    }

    const audioNow = () => {
      if (!audios || !audios.length) audios = L.ask('audioList');
      return (audios || []).map((a) => ({ ...a, on: !!st && a.id === st.audio }));
    };
    const SKIP = [
      ['player-skip-intro', 'イントロを飛ばす'],
      ['player-skip-recap', 'あらすじを飛ばす'],
      ['player-skip-preplay', '飛ばす'],
      ['next-episode-seamless-button', '次の話へ'],
      ['next-episode-seamless-button-draining', '次の話へ'],
      ['watch-credits-seamless-button', 'クレジットを見る'],
      ['interrupt-autoplay-continue', '続けて見る'],
    ];

    return {
      key: 'netflix',
      name: 'Netflix',
      home: 'https://www.netflix.com/browse',
      link: (x) => location.origin + '/watch/' + x, // 次の話へ移る瞬間は、住所だけ先に変わっている
      id,
      video,
      step,
      ad: () => !!(st && st.ad) || seen(q('[data-uia^="ads-info"]')),
      modal: () => qa('[role="dialog"], [data-uia*="pin-entry"]').some(seen),
      error() {
        const e = qa('.nfp-fatal-error-view, [data-uia="error-page-container"], [data-uia="nfplayer-error"]').find(seen);
        if (!e) return null;
        const s = text(e);
        const code = (/\b[A-Z]{1,4}-?\d{3,5}(?:-[A-Z0-9]+)*\b/.exec(s) || [''])[0];
        const tip = /^S73(51|61)/.test(code) ? 'このアプリの部品では再生が始まりませんでした。記録をもとに直します。' : '帯の「更新」でだめなら、「設定と使い方」の「ログインからやり直す」で Netflix を選んでみてください。';
        return { code, text: s.slice(0, 240), tip };
      },
      // 見終わったあとの、次の作品をすすめる画面
      over: () => !!(st && st.ended) || seen(q('[data-uia="postplay-background"], .postplay, [data-uia="promoted-video-actions"]')),
      css: '.player-timedtext{visibility:hidden!important;opacity:0!important}',
      stage: () => null,
      reset() {
        was = st ? st.id : '';
        line = Promise.resolve();
        st = null;
        at = 0;
        off = 0;
        audios = null;
        name = null;
        ready = new Map();
      },
      // 住所だけ先に次の話へ変わり、前の話のプレーヤーがまだ残っているあいだは待つ
      auto: () => (st && st.id && (st.id === id() || st.id !== was) ? true : null),
      orig() {
        const xs = audioNow().filter((a) => !a.assist);
        const o = xs.find((a) => a.orig) || xs.find((a) => a.on);
        return o ? o.lang : '';
      },
      tracks() {
        let x = lists.get(movie());
        if (!x || !x.list.size) {
          pull(false);
          x = lists.get(movie());
        }
        if (!x || !x.list.size) return null;
        const names = {};
        return [...x.list.values()].map((t) => {
          let label = (t.label || root.FutaUI.names.long(t.lang)) + (t.cc && !/CC|字幕ガイド/.test(t.label) ? '[CC]' : '');
          names[label] = (names[label] || 0) + 1;
          if (names[label] > 1) label += ' ' + names[label];
          return { id: t.tid, lang: t.lang, label, cc: t.cc, auto: false, get: () => get(t) };
        });
      },
      audio: () => audioNow().map((a) => ({ ...a, set: () => L.ask('audio', a.id) })),
      title() {
        if (!name || !name.title) name = L.ask('title') || name;
        if (name && name.title) return name;
        const e = q('[data-uia="video-title"]');
        if (e) {
          const h = q('h4', e);
          const s = qa('span', e).map(text).filter(Boolean);
          if (h || s.length) return { title: h ? text(h) : s[0] || text(e), part: (h ? s : s.slice(1)).join(' ') };
          if (text(e)) return { title: text(e), part: '' };
        }
        return { title: '', part: '' };
      },
      clock() {
        const v = video();
        const x = lists.get(movie());
        return { off, dur: (st && st.d / 1000) || (x && x.len / 1000) || (v && v.duration) || 0 };
      },
      seek: (t) => L.ask('seek', t * 1000),
      play: () => L.ask('play'),
      pause: () => L.ask('pause'),
      rate: (r) => L.ask('rate', r),
      extra() {
        const out = [];
        for (const [k, label] of SKIP) {
          const e = q('[data-uia="' + k + '"]');
          if (e && seen(e) && !out.some((x) => x.label === label)) out.push({ label, run: () => press(e) });
        }
        return out;
      },
      leave: () => 'back',
      diag() {
        const x = lists.get(movie());
        const xs = x ? [...x.list.values()] : [];
        return { プレーヤー: st ? st.sid : 'なし', 作品: !!movie(), 一覧: xs.length + '本', 住所あり: xs.filter((t) => Object.keys(t.files).length).map((t) => t.lang + (t.cc ? '(CC)' : '')).join(' '), ずれ: off.toFixed(2) + '秒', 音声: st && st.audio };
      },
    };
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
/* sites/prime.js */
// つなぎ役: Amazon プライム・ビデオ(作品のページの上に、プレーヤーがかぶさって開く)
// 広告が入ると動画の時刻と字幕ファイルの時刻がずれる。画面に出ている字幕と同じ文を字幕ファイルから探し、ずれを割り出す。
(function (root) {
  'use strict';
  root.FutaSites.prime = function (L) {
    const { q, qa, seen, text, press, parse, until } = root.FutaKit;
    const SDK = 'atvwebplayersdk-';
    // 部品の名前は、古い画面ではクラス、新しい画面では id に付いている
    const part = (...n) => n.map((x) => '.' + SDK + x + ',#' + SDK + x).join(',');
    const CAPS = 'atvwebplayersdk_html5_previous_captions';
    const BOX = '.' + SDK + 'player-container[aria-label="Web Player"] > div'; // 新しい画面では、1つめが操作部の包み、2つめがあれば確認やエラーの窓

    const res = new Map(); // 作品の番号 → 字幕の一覧・長さ・音声
    let ready = new Map();
    let index = new Map(); // 文 → 字幕ファイルでの時刻 [{ s, e }]
    let now = null; // いま流れている作品
    let off = 0;
    let sure = false; // ずれが分かったか
    let far = false; // 大きく移った
    let doubt = false; // 大きく移ったので、いまのずれのままでよいか確かめたい
    let marks = [];
    let lastText = null; // 前に見えた文(null はまだ何も見ていない)
    let since = 0;
    let wasAd = false;
    let sought = 0;
    let lastT = 0;
    let lastAt = 0;
    let watched = null; // 見張っている、元の字幕の箱
    let asked = new Set();
    const bare = new Set(); // 字幕が1つも無いと分かった作品
    let gone = 0;

    const lang0 = (l) => (l || '').toLowerCase().split('-')[0];
    // サイトの字幕が出ていないと、ずれを割り出せない。はじめは英語。その言葉の字幕が無い作品では、ある言葉に替えておく。サイトが出す言葉を返す
    function caps(list) {
      try {
        const c = JSON.parse(localStorage.getItem(CAPS) || 'null');
        const has = (l) => list.find((t) => lang0(t.lang) === l);
        if (c && (!list.length || has(lang0(c.language)))) return lang0(c.language);
        const t = has('en') || has('ja') || list[0];
        localStorage.setItem(CAPS, JSON.stringify({ language: t ? t.lang : 'en', type: 'Subtitle', subtype: 'Dialog' }));
        return lang0(t && t.lang);
      } catch (e) {}
    }
    caps([]);

    const rays = []; // 公式の出演者の一覧(届いた順)
    L.hear((m) => {
      if (m.k === 'xray') {
        rays.push(m);
        if (rays.length > 4) rays.shift();
        return;
      }
      if (m.k !== 'subs' || !Array.isArray(m.list)) return;
      if (m.len && m.len < 300000) return; // 予告編
      caps(m.list);
      const o = res.get(m.id);
      res.delete(m.id);
      res.set(m.id, o && !m.list.length ? { ...m, list: o.list } : m);
      if (res.size > 8) res.delete(res.keys().next().value);
    });

    const urlId = () => (/\/(?:detail|dp)\/([A-Z0-9]{10,30})/i.exec(location.pathname) || [])[1] || '';
    const near = (v, r) => r.len && Math.abs(v.duration * 1000 - r.len) <= 3000;
    function find() {
      const vs = qa('video').filter((v) => !v.classList.contains('tst-video-overlay-player-html5') && (v.currentSrc || v.srcObject || v.readyState > 0) && v.duration > 0 && seen(v));
      const all = [...res.values()].reverse();
      for (const v of vs) {
        const r = all.find((x) => near(v, x));
        if (r) return { v, r };
      }
      // 広告が埋めこまれていると、動画の長さは本編より長い
      const v = vs.filter((x) => x.duration >= 300 || x.duration === Infinity).sort((a, b) => b.duration - a.duration)[0];
      if (!v) return null;
      // パソコンでは、ふつうの買い物のページも通る。商品の動画を作品とまちがえないように、プレーヤーの部品があるときだけ
      if (!all.length && !q('[class*="' + SDK + '"],[id^="' + SDK + '"]')) return null;
      const r = all.find((x) => x.id === urlId()) || all.filter((x) => x.len && v.duration * 1000 > x.len && v.duration * 1000 - x.len < 1500000)[0] || (now && now.r) || all[0] || null;
      return { v, r };
    }

    // iPhone の部品では、動画の時刻がどこから数えた物かを、サイトがここに書いている
    const zero = (v) => {
      try {
        const d = v.getStartDate ? +v.getStartDate() : 0;
        return Math.abs(d) < 1e8 ? d / 1000 : 0;
      } catch (e) {
        return 0;
      }
    };
    const plain = (s) => s.toLowerCase().replace(/<[^>]*>/g, '').replace(/&[a-z]+;/g, '').replace(/[\s\p{P}\p{S}]/gu, '');
    function addIndex(cues) {
      const put = (k, c) => {
        if (k.length < 2) return;
        if (!index.has(k)) index.set(k, []);
        const l = index.get(k);
        if (!l.some((x) => Math.abs(x.s - c.s) < 0.05)) l.push(c);
      };
      cues.forEach((c) => {
        put(plain(c.t), c);
        const ls = c.t.split('\n');
        if (ls.length > 1) put(plain(ls[0]), c);
      });
    }
    // 画面に出ている1枚(文と、動画の時刻での始まり)
    function shown(v) {
      for (const t of v.textTracks || []) {
        if (t.mode === 'disabled' || !t.activeCues) continue;
        const c = [...t.activeCues].filter((x) => x.text);
        if (c.length) return { key: c.map((x) => plain(x.text)).join(''), keys: c.map((x) => plain(x.text)), s: c[0].startTime, fine: true };
      }
      const e = q(part('captions-text')) || q(part('captions-overlay'));
      const s = e ? plain(e.textContent || '') : '';
      return s ? { key: s, keys: [s], s: v.currentTime, fine: false } : null;
    }
    // 動画の時刻が、ふつうに進んだ以上に動いていたら、移動があったと考える。動いた秒数を返す
    function moved(v) {
      const t = v.currentTime;
      const n = performance.now();
      const d = Math.abs(t - lastT - ((v.paused ? 0 : n - lastAt) / 1000) * (v.playbackRate || 1));
      lastT = t;
      lastAt = n;
      if (d > 1) sought = n;
      return d;
    }
    function align(v) {
      const c = shown(v);
      const k = c ? c.key : '';
      let hit = null;
      if (c) for (const x of [c.key, ...c.keys]) if (index.has(x)) hit = hit || index.get(x);
      if (doubt && hit && k.length > 5) {
        const t = v.currentTime + off;
        if (hit.some((x) => t > x.s - 0.4 && t < x.e + 0.4)) {
          doubt = false;
          sure = true;
          lastText = k;
          since = performance.now();
          return;
        }
      }
      if (k === lastText || (!c && lastText === null)) return;
      if (moved(v) > 20) far = true;
      // 見はじめたときにもう出ていた文は、いつ始まったのか分からないので、時刻合わせには使わない
      const first = lastText === null;
      lastText = k;
      if (c) since = performance.now();
      if (!c || (!c.fine && (first || performance.now() - sought < 1500))) return;
      if (!hit) return;
      // 同じ文が何度も出てくるときは、いまのずれにいちばん近いものを選ぶ
      const d = hit.map((x) => x.s - c.s).sort((a, b) => Math.abs(a - off) - Math.abs(b - off))[0];
      if (sure && Math.abs(d - off) > 1500) return;
      if (!sure && hit.length > 1 && Math.abs(d - off) > 600) return;
      marks.push(d);
      if (marks.length > 7) marks.shift();
      // 画面に字が出るのは、いつも本当の時刻より少しだけ遅い。近い値の中で、いちばん早かったものが正しい値に近い
      const mid = [...marks].sort((a, b) => a - b)[marks.length >> 1];
      const m = Math.max(...marks.filter((x) => Math.abs(x - mid) < 0.6));
      const rough = c.fine ? 0.05 : 0.12;
      if (!sure) {
        // 短い相づちだけで決めない。長めの文か、2回つづけて同じずれのときに決める
        const two = marks.length > 1 && Math.abs(marks[marks.length - 2] - d) < 0.5;
        if (c.key.length < 12 && !two) return;
        off = d;
        marks = [d];
        sure = true;
        doubt = false;
      } else if (Math.abs(d - off) > 1.5) {
        // 大きく変わったときは、2回つづけて同じずれなら信じる
        if (marks.length > 1 && Math.abs(marks[marks.length - 2] - d) < 0.5) {
          off = d;
          marks = [d];
        }
      } else if (Math.abs(m - off) > rough && Math.abs(m - off) < 1.5 && (c.fine || marks.length > 2)) off = m;
    }
    const lose = () => {
      sure = false;
      marks = [];
      lastText = null;
    };
    // 元の字幕が出た瞬間をとらえる
    const eye = new MutationObserver(() => now && !ad() && align(now.v));
    function look() {
      const e = q(part('captions-overlay')) || (q(part('captions-text')) || {}).parentElement || null;
      if (e === watched) return;
      eye.disconnect();
      watched = e;
      if (e) eye.observe(e, { childList: true, subtree: true, characterData: true });
    }

    const AD = part('ad-timer', 'ad-timer-ad-text', 'ad-timer-countdown', 'ad-timer-remaining-time', 'ad-timer-text', 'ad-resume-message', 'go-ad-free-button', 'skip-ad-button');
    const ad = () => qa(AD).some(seen);

    function step() {
      const f = find();
      if (!f) {
        // 広告の前後や読み込み中は、少しのあいだ見えなくなる
        if (now && ++gone > 14) now = null;
        return;
      }
      gone = 0;
      const key = f.r ? f.r.id : urlId() || 'pv';
      if (!now || now.key !== key) {
        now = { key, r: f.r, v: f.v };
        ready = new Map();
        index = new Map();
        off = 0;
        sure = false;
        doubt = false;
        far = false;
        marks = [];
        lastText = null;
        since = 0;
        lastT = f.v.currentTime;
        lastAt = performance.now();
      }
      now.v = f.v;
      now.r = f.r || now.r;
      if (now.r && !now.r.list.length && !asked.has(key)) {
        asked.add(key);
        const id = key;
        // 頼み直して、返事が来たのに少し待っても一覧が空なら、字幕の無い作品
        L.later('again', 15000, id).then(() => setTimeout(() => bare.add(id), 3000), (e) => (L.why = String(e.message)));
      }
      if (now.r && !sure && !near(f.v, now.r)) {
        // こちらで選んだ言葉と違っても、サイトが出している字幕は読んでおく(ずれは、その文から割り出す)
        const l = caps(now.r.list);
        const n = now;
        // 電波のせいで取れなかったら、5秒おいてもう一度
        if (l !== n.eye) n.r.list.filter((t) => lang0(t.lang) === l).forEach((t) => get(t).catch((e) => e.net && setTimeout(() => (n.eye = null), 5000)));
        n.eye = l;
      }
      look();
      if (moved(f.v) > 20) far = true;
      if (ad()) {
        wasAd = true;
        return;
      }
      if (now.r && near(f.v, now.r)) {
        // 動画の長さが本編と同じ=広告が埋めこまれていない。はじめから時刻は合っている
        if (!sure) {
          off = zero(f.v);
          sure = true;
        }
      } else if (wasAd || (far && sure)) {
        // 広告のあとや、大きく移ったあとは、ずれが変わることがある。確かめられるまでは、サイトの字幕にまかせる
        doubt = sure && !wasAd;
        lose();
      }
      wasAd = false;
      far = false;
      align(f.v);
    }

    function get(t) {
      if (!ready.has(t.url)) {
        const r = now && now.r;
        const p = L.text(t.url).then((s) => {
          const cues = parse(s);
          if (!cues.length) throw new Error('字幕の中身が空でした');
          if (now && now.r === r) addIndex(cues);
          return { cues };
        });
        ready.set(t.url, p);
        p.catch(() => ready.delete(t.url));
      }
      return ready.get(t.url);
    }

    /* 声(吹替と原語)の切り替えは、プレーヤーの部品を押して行う */
    const audioNow = () => {
      const v = now && now.v;
      const on = v && v.audioTracks ? [...v.audioTracks].find((x) => x.enabled) : null;
      let saved = null;
      try {
        saved = JSON.parse(localStorage.getItem('websdk_previous_audio_track') || 'null');
      } catch (e) {}
      const xs = ((now && now.r && now.r.audio) || []).filter((a) => !/descr/i.test(a.sub + a.id));
      const mine = saved && xs.find((a) => a.id === saved.id);
      const lang = on ? on.language : mine ? mine.lang : '';
      const hit = mine || xs.find((a) => lang && a.lang.toLowerCase().split('-')[0] === lang.toLowerCase().split('-')[0]) || xs.find((a) => now && a.id === now.r.def);
      return xs.map((a) => ({ ...a, on: a === hit }));
    };
    // 新しい画面の操作部は、動きがあったときだけ部品がある。動いたことにして出してもらう
    const wake = () => [1, 2].forEach((n) => q(BOX) && q(BOX).dispatchEvent(new MouseEvent('mousemove', { bubbles: true, movementX: n })));
    const hit = (...n) => press(q(part(...n)));
    async function setAudio(a) {
      const opt = () => qa(part('audiotrackoption-container', 'audiotrackoption-text') + ',#' + SDK + 'audio-menu [role^="menuitem"],#' + SDK + 'audio-menu label').find((e) => text(e).startsWith(a.label));
      if (!opt() && !hit('audio-button', 'subtitleaudiomenu-button')) {
        // 新しい画面では、声は「設定」の中にある
        wake();
        if (await until(() => hit('settings-button'), 1500, 50)) await until(() => hit('audio-button'), 1500, 50);
      }
      const e = await until(opt, 2500);
      const ok = e ? press(e) : false;
      setTimeout(() => {
        if (seen(q(part('audio-menu', 'subtitleandaudiomenu-container')))) press(q(part('settings-button')) || q(part('audio-button', 'subtitleaudiomenu-button')));
      }, 400);
      return ok;
    }

    let page = null;
    return {
      key: 'prime',
      name: 'プライム・ビデオ',
      home: 'https://www.amazon.co.jp/gp/video/storefront',
      id: () => (now ? now.key : ''),
      // その話だけを開く住所。続けて次の話へ進んでも、ページの住所は前の話のままのことがあるので、作品の番号から作る。
      // サイトの「話ごとの再生」が使う短い番号は、長い番号の頭に 1 を付けて36進数に直したもの
      link(id) {
        const g = /\.gti\.([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i.exec(id || '');
        const p = location.pathname;
        return location.origin + (g ? p.replace(/(\/detail\/)[^/]+/, (s, a) => a + '0' + BigInt('0x1' + g[1].replace(/-/g, '')).toString(36).toUpperCase()) : p);
      },
      video: () => (now ? now.v : null),
      step,
      ad,
      modal: () => qa(part('are-you-still-watching-modal', 'pin-modal') + ',' + BOX + ' + div h2').some(seen),
      error() {
        const e = qa(part('video-unavailable-error', 'player-stuck-streaming-delay-error', 'player-stuck-network-issue-error')).find(seen);
        if (!e) return null;
        const s = text((e.parentElement && e.parentElement.parentElement) || e);
        return { code: (now && now.r && now.r.bad) || (/\b\d{4}\b/.exec(s) || [''])[0], text: s.slice(0, 240), tip: '帯の「更新」でだめなら、「設定と使い方」でプライムの入口を変えてみてください。' };
      },
      over: () => seen(q(part('recapslate-overlay'))),
      css: '.' + SDK + 'captions-overlay,.' + SDK + 'captions-text,#' + SDK + 'captions-overlay{opacity:0!important}video::cue{color:transparent!important;background:transparent!important;text-shadow:none!important}video::-webkit-media-text-track-container{opacity:0!important}',
      stage: () => null,
      reset() {
        page = null;
      },
      // 生中継(長さが決まっておらず、字幕の一覧も無い)は、ふつうに見てもらう
      auto: () => (now ? !!now.r || now.v.duration !== Infinity : null),
      // 公式の出演者の一覧(届いていれば)。list=「俳優: 役名」、at(秒)=そのとき画面にいる人の役名
      people() {
        const id = now && now.r && now.r.id;
        const x = rays.find((m) => id && m.q.includes(id)) || (rays.length === 1 && res.size < 2 ? rays[0] : null);
        if (!x || !Object.keys(x.who).length) return null;
        const role = (i) => (x.who[i] ? x.who[i][1] || x.who[i][0] : '');
        return {
          list: Object.values(x.who).map(([a, r]) => a + (r ? ': ' + r : '')).slice(0, 80),
          at(t) {
            let p = null;
            for (const o of x.on) {
              if (o[0] > t * 1000) break;
              p = o;
            }
            return p ? [...new Set(p[1].map(role))].filter(Boolean).join(', ') : '';
          },
        };
      },
      // もとの言葉は書いていないので、入っている声から考える(韓国語と日本語だけなら韓国作品)。
      // 英語の吹替が付いた日本のアニメを、洋画の吹替と取りちがえないように、作品のページにある分類も見る
      orig() {
        const xs = audioNow();
        if (xs.some((a) => lang0(a.lang) === 'ja') && qa('[data-testid*="genre" i]').some((e) => /アニメ/.test(e.textContent))) return 'ja';
        const has = (l) => xs.find((a) => lang0(a.lang) === l);
        const on = xs.find((a) => a.on);
        if (on && lang0(on.lang) !== 'ja') return on.lang;
        const o = has('en') || xs.find((a) => lang0(a.lang) !== 'ja') || on;
        return o ? o.lang : '';
      },
      tracks() {
        const r = now && now.r;
        if (!r || !r.list.length) return r && bare.has(now.key) ? [] : null;
        const names = {};
        return r.list.map((t) => {
          let label = (t.label || root.FutaUI.names.long(t.lang)) + (t.cc && !/CC|SDH/.test(t.label) ? '[CC]' : '');
          names[label] = (names[label] || 0) + 1;
          if (names[label] > 1) label += ' ' + names[label];
          return { id: t.lang + (t.cc ? '/cc' : '') + (names[label] > 1 ? names[label] : ''), lang: t.lang, label, cc: t.cc, auto: false, get: () => get(t) };
        });
      },
      audio: () => audioNow().map((a) => ({ ...a, orig: false, set: () => setAudio(a) })),
      title() {
        const t = text(q(part('title-text')));
        if (t) return { title: t, part: text(q(part('episode-info', 'subtitle-text'))) };
        if (!page && now) page = L.ask('page', now.key) || L.ask('page', urlId());
        if (page && page.title) return page;
        const d = document.title.replace(/^Amazon\.co\.jp[:：]\s*/, '').replace(/\s*[|｜を].*$/, '').replace(/^Prime Video[:：]\s*/, '');
        return { title: d, part: '' };
      },
      // ok が false のあいだは、こちらの字幕を出さず、サイトの字幕を見せておく
      clock() {
        const v = now && now.v;
        const r = now && now.r;
        return { off, dur: (r && r.len / 1000) || (v && v.duration) || 0, ok: sure, idle: since ? 0 : 1 };
      },
      // ずれが分からないまま長くたったとき(字幕が切ってあるなど)は、ずれ無しとみなす
      assume() {
        if (sure) return;
        sure = true;
        marks = [];
      },
      seek(t) {
        const v = now && now.v;
        if (!v) return;
        sought = performance.now();
        v.currentTime = Math.max(0, t - off);
      },
      play: () => now && now.v.play().catch(() => press(q(part('play-pause-button', 'playpause-button')))),
      pause: () => now && now.v.pause(),
      rate(r) {
        if (now) now.v.playbackRate = r;
      },
      extra() {
        const out = [];
        const add = (e, label) => e && seen(e) && !out.some((x) => x.label === label) && out.push({ label, run: () => press(e) });
        const s = q(part('skipelement-button')) || qa(BOX + ' button').find((e) => seen(e) && /^skip (intro|recap)$|(イントロ|オープニング|あらすじ).*スキップ/i.test(text(e)));
        add(s, /あらすじ|recap/i.test(text(s)) ? 'あらすじを飛ばす' : 'イントロを飛ばす');
        add(q(part('nextupcard-button', 'next-up-button')), '次の話へ');
        add(q(part('watch-credits-button')), 'クレジットを見る');
        return out;
      },
      leave() {
        const shut = () => press(q(part('close-player-button', 'playerclose-button') + ',.' + SDK + 'closebutton-wrapper button'));
        return shut() || (wake(), shut()) ? 'done' : 'back';
      },
      diag() {
        const v = now && now.v;
        const r = now && now.r;
        return { 作品: !!now, 一覧: r ? r.list.length + '本' : 'なし', 長さ: r ? Math.round(r.len / 1000) + '秒(動画 ' + Math.round((v && v.duration) || 0) + '秒)' : '', ずれ: (sure ? '' : '未定 ') + off.toFixed(2) + '秒', 画面の字幕: v ? [...v.textTracks].filter((t) => t.mode !== 'disabled').map((t) => t.label + ':' + t.mode + ':' + (t.cues ? t.cues.length : '-')).join(' ') : '', 出演者: rays.map((x) => Object.keys(x.who).length + '人・' + x.on.length + '回・' + x.size + '字').join(' ') || 'なし', 理由: r && r.bad };
      },
    };
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
/* view.js */
// 起動部: どのサービスでも同じ流れで「見る画面」を開け閉めする。
//   本編の再生が始まる → 画面を開いて横向きに → 字幕の一覧から2つ選んで出す → 広告や確認の窓のあいだは引っ込む → 終わったら閉じる
// 毎回押すものは無い。サービスごとの違いは src/sites/*.js にだけ書く。
(function (root) {
  'use strict';
  if (window.top !== window || root.FutaView) return;
  const H = location.hostname;
  const KEY = /(^|\.)youtube\.com$/.test(H) ? 'youtube' : /(^|\.)netflix\.com$/.test(H) ? 'netflix' : /(^|\.)(primevideo\.com|amazon\.(com|co\.[a-z]+|[a-z]{2}))$/.test(H) ? 'prime' : '';
  if (!KEY) return;
  const C = root.FutaCore;
  const K = root.FutaKit;
  const base = root.FutaUI.names.base;
  const now = () => performance.now();

  // アプリとの受け口(この世界からだけ見える。サイトの側からは触れない)
  const port = root.FUTA_NATIVE || (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.futa);
  const native = (name, body) => (port ? Promise.resolve(port.postMessage({ name, body: body === undefined ? null : body })) : Promise.reject(new Error('アプリの外です')));
  const tell = (name, body) => void native(name, body).catch(() => {});

  const L = root.FutaLink(native);
  const S = root.FutaSites[KEY](L);
  L.hello();

  /* ---------- うまくいかないときの記録(アプリが、直すときに見られる所へ残す) ---------- */

  let bad = null; // サイトのエラー { code, text, tip }
  const told = new Set(); // 同じことは1回だけ。1つのページで8つまで
  const plainData = (o) => JSON.parse(JSON.stringify(o)); // 数でない物などを、送れる形に直す
  function note(kind, more) {
    const key = kind + '|' + ((more && more.code) || '') + '|' + (cur && kind !== '見られた' ? cur.id : '');
    if (told.size >= 8 || told.has(key)) return;
    told.add(key);
    diag()
      .catch(() => ({}))
      .then((d) => tell('log', plainData({ kind, service: KEY, ...more, ...d })));
  }

  /* ---------- 画面いっぱいにする見た目 ---------- */

  const FULL = `
html.futa-on, html.futa-on body { overflow: hidden !important; overscroll-behavior: none !important; }
html.futa-full body { visibility: hidden !important; }
html.futa-full .futa-stage { visibility: visible !important; position: fixed !important; inset: 0 !important; width: 100% !important; height: 100% !important; min-width: 0 !important; min-height: 0 !important; max-width: none !important; max-height: none !important; margin: 0 !important; padding: 0 !important; transform: none !important; border-radius: 0 !important; background: #000 !important; z-index: 2147483000 !important; }
html.futa-full .futa-stage .html5-video-container, html.futa-full .futa-stage video { width: 100% !important; height: 100% !important; max-width: none !important; max-height: none !important; left: 0 !important; top: 0 !important; margin: 0 !important; transform: none !important; object-fit: contain !important; border-radius: 0 !important; }
html.futa-full .futa-up { transform: none !important; translate: none !important; scale: none !important; rotate: none !important; filter: none !important; backdrop-filter: none !important; perspective: none !important; contain: none !important; container-type: normal !important; content-visibility: visible !important; will-change: auto !important; clip-path: none !important; mask: none !important; overflow: visible !important; opacity: 1 !important; }
`;
  const hideCss = S.css.replace(/(^|[,}])([^{},@]+)/g, (m, a, b) => a + 'html.futa-hide ' + b.trim());
  function addCss() {
    if (document.getElementById('futa-css')) return;
    const s = document.createElement('style');
    s.id = 'futa-css';
    s.textContent = FULL + hideCss + (moved.css || '');
    (document.head || document.documentElement).append(s);
  }
  const cls = (n, v) => document.documentElement && document.documentElement.classList.toggle(n, v);

  let staged = null;
  function stage(v) {
    const e = v ? S.stage() : null;
    if (staged && staged !== e) {
      staged.classList.remove('futa-stage');
      K.qa('.futa-up').forEach((x) => x.classList.remove('futa-up'));
      staged = null;
    }
    if (e) {
      if (!e.classList.contains('futa-stage')) e.classList.add('futa-stage');
      for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (!p.classList.contains('futa-up')) p.classList.add('futa-up');
      staged = e;
    }
    cls('futa-full', !!e);
  }

  /* ---------- 一覧を出しているあいだ、動画をとなりへ寄せる ---------- */

  // サービスごとに置き方がちがうので、動画のいまの場所を量り、絵がちょうど収まるように縮めて動かす(サイトの部品の大きさは変えない)
  let room = null; // 字幕の画面から届く、動画を置いてよい場所 { x, y, w, h, foot=下に空けておきたい高さ }
  const moved = { v: null, key: '', css: '' };
  function place() {
    const v = room && vid && cur && cur.ui && !why ? vid : null;
    if (moved.v && moved.v !== v) moved.v.classList.remove('futa-pic');
    if (!v) {
      if (moved.v) [moved.v, moved.key, moved.css] = [null, '', ''];
      return;
    }
    const key = [room.x, room.y, room.w, room.h, innerWidth, innerHeight, v.offsetWidth, v.offsetHeight, v.videoWidth, v.videoHeight].join();
    if (moved.v === v && key === moved.key && v.classList.contains('futa-pic')) return;
    v.classList.remove('futa-pic'); // もとの場所を量る
    const r = v.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const f = r.width / (v.offsetWidth || r.width); // 親ごと縮めて出すページのとき
    const ar = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : r.width / r.height;
    const pw = Math.min(r.width, r.height * ar); // 箱の中の、絵の大きさ
    const ph = pw / ar;
    const s = Math.min(room.w / pw, room.h / ph);
    const gap = room.h - ph * s;
    const x = room.x + (room.w - pw * s) / 2 - (r.width - pw) * 0.5 * s;
    const y = room.y + Math.max(0, Math.min(gap / 2, gap - room.foot)) - (r.height - ph) * 0.5 * s;
    const n = (a) => Math.round(a * 1000) / 1000;
    moved.v = v;
    moved.key = key;
    let tx = (x - r.left) / f;
    let ty = (y - r.top) / f;
    let k = s;
    const put1 = () => {
      moved.css = 'html.futa-on video.futa-pic.futa-pic{transform-origin:0 0!important;transform:translate(' + n(tx) + 'px,' + n(ty) + 'px) scale(' + n(k) + ')!important;translate:none!important;scale:none!important}';
      const e = document.getElementById('futa-css');
      if (e) e.textContent = FULL + hideCss + moved.css;
      v.classList.add('futa-pic');
    };
    put1();
    // サイトが自分で掛けていた変形(まん中寄せなど)は上の指定で消えるので、そのぶんずれる。実際の場所と大きさを量って合わせる
    const now1 = v.getBoundingClientRect();
    if (now1.width && (Math.abs(now1.left - x) > 1 || Math.abs(now1.top - y) > 1 || Math.abs(now1.width - r.width * s) > 1)) {
      k = (s * (r.width * s)) / now1.width;
      tx += (x - now1.left) / f;
      ty += (y - now1.top) / f;
      put1();
    }
  }

  /* ---------- 浮いた小さなボタン(自動で開かなかったとき・いったん閉じたとき) ---------- */

  let chipEl = null;
  function chip(show) {
    if (!show) {
      if (chipEl) chipEl.style.display = 'none';
      return;
    }
    if (!chipEl) {
      fitted = '';
      chipEl = document.createElement('futa-chip');
      const sh = chipEl.attachShadow({ mode: 'open' });
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = '字幕の画面へ';
      b.style.cssText = 'all:unset;box-sizing:border-box;cursor:pointer;height:46px;padding:0 20px;border-radius:23px;background:rgba(255,255,255,.96);color:#141414;font:700 15px/46px -apple-system,"Hiragino Sans","Noto Sans JP",Meiryo,sans-serif;box-shadow:0 3px 16px rgba(0,0,0,.45);-webkit-tap-highlight-color:transparent;touch-action:manipulation';
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        if (cur) {
          cur.off = false;
          cur.want = true;
          beat();
        }
      });
      sh.append(b);
      chipEl.style.cssText = 'all:initial;position:fixed;right:max(14px,env(safe-area-inset-right));bottom:calc(76px + env(safe-area-inset-bottom));z-index:2147483646;';
    }
    chipEl.style.display = 'block';
    if (!chipEl.isConnected && document.body) document.body.append(chipEl);
    fit();
  }

  /* ---------- 画面の大きさ ---------- */

  let geo = null; // アプリから届く、画面の大きさと切り欠き { w, h, l, r, t, b }(ポイント)
  let fitted = '';
  // 1ポイントが、ページの中で何 px にあたるか。窓の幅(innerWidth)は、向きが変わる途中で見当ちがいの値になるので、
  // 字幕の画面そのものの幅で量る。見張り(beat)からも呼ぶので、途中の値を拾っても、すぐ直る
  function fit() {
    const box = cur && cur.ui && cur.ui.on ? cur.ui.host.getBoundingClientRect().width : document.documentElement.clientWidth;
    const z = geo && geo.w && box ? box / geo.w : 1;
    const zz = z < 1.02 || !isFinite(z) ? 1 : Math.round(z * 1000) / 1000;
    const key = (cur && cur.ui ? cur.id : '') + '|' + zz + '|' + JSON.stringify(geo);
    if (key === fitted) return;
    fitted = key;
    if (cur && cur.ui) cur.ui.fit({ ...(geo || {}), z: zz });
    if (chipEl) chipEl.style.zoom = zz;
  }
  window.addEventListener('resize', () => setTimeout(() => (fit(), place()), 60));

  // 端末の全画面プレーヤーに持っていかれたら、すぐこの画面に戻す(あちらでは字幕を重ねられない)
  const tamed = new WeakSet();
  function home(v) {
    if (!v || !v.webkitDisplayingFullscreen) return;
    try {
      v.webkitExitFullscreen();
    } catch (e) {}
    setTimeout(() => cur && cur.ui && v.paused && S.play(), 500);
  }
  function tame(v) {
    if (tamed.has(v)) return;
    tamed.add(v);
    v.addEventListener('webkitbeginfullscreen', () => cur && cur.ui && setTimeout(home, 60, v));
  }

  /* ---------- 覚えておくこと ---------- */

  let prefs = null;
  let picks = { t: {}, o: {} }; // t=作品ごと、o=もとの言葉ごとに、本人が選んだ字幕
  let has = new Set();
  let look = ''; // アプリ全体の明るさ。受け取れない古いアプリでは空のまま
  const workKey = (c) => KEY + ':' + ((KEY !== 'youtube' && S.title().title) || c.id);
  const mine = (c) => ({ ...(picks.o[base(S.orig())] || {}), ...(picks.t[workKey(c)] || {}) });
  function remember(c, more) {
    const k = workKey(c);
    const t = { ...(picks.t[k] || {}), ...more, at: Date.now() };
    picks.t[k] = t;
    const ks = Object.keys(picks.t);
    if (ks.length > 200) ks.sort((a, b) => picks.t[a].at - picks.t[b].at).slice(0, ks.length - 200).forEach((x) => delete picks.t[x]);
    const o = base(S.orig());
    if (o && (more.a !== undefined || more.b !== undefined)) picks.o[o] = { ...(picks.o[o] || {}), ...(more.a !== undefined ? { a: { lang: more.a.lang } } : {}), ...(more.b !== undefined ? { b: more.b ? { lang: more.b.lang } : 0 } : {}) };
    tell('keep', { name: 'picks', value: picks });
  }

  /* ---------- いまの作品 ---------- */

  let cur = null;
  let door = 1; // 見る画面に入ったときの、履歴の長さ
  let folds = 0; // アプリが中身を開き直したために、履歴で重なっている数
  let halt = 0; // 開き直したあと、止めたままにするために止める残りの回数
  let vid = null;
  let k = { off: 0, dur: 0 };
  let why = ''; // 引っ込む理由
  let rate = 1;
  let rateAt = 0;
  let rateTry = 0;

  const fresh = (id) => ({ id, born: now(), ui: null, a: null, b: null, off: false, want: false, turn: { a: 0, b: 0 }, shift: 0, lost: 0, shown: null, saveAt: 0, voiced: false, loaded: false });

  const raw = (c) => (vid ? vid.currentTime + k.off + c.shift : 0);
  const adapter = (c) => ({
    // 移動を頼んだら、着くまでは行き先に居ることにする(Netflix の移動は少しかかる)
    time() {
      const t = raw(c);
      const a = c.aim;
      if (!a) return t;
      const old = a.old.some((x) => t > x.t - 0.3 && t < x.t + ((now() - x.at) / 1000) * 2 + 0.3); // まだ、頼む前の続きを流している
      if (!old || Math.abs(t - a.t) < a.near || now() - a.at > 5000) c.aim = null;
      return c.aim ? a.t : t;
    },
    duration: () => k.dur || 0,
    playing: () => !!vid && !vid.paused && !vid.ended,
    play() {
      halt = 0; // 本人が流した
      S.play();
    },
    pause: () => S.pause(),
    seek(t) {
      const p = c.aim; // まだ着いていない、前の頼み(続けて押したときは、その行き先から数える)
      const from = p ? p.t : raw(c);
      const d = Math.abs(from - t);
      if (d >= 0.6) c.aim = { t, at: now(), near: Math.min(0.7, d / 2), old: [...(p ? p.old : []), { t: from, at: now() }] };
      else if (p) p.t = t;
      else c.aim = null;
      S.seek(Math.max(0, t - c.shift));
    },
    rate(r) {
      rate = r;
      rateAt = now();
      rateTry = 0;
      S.rate(r);
    },
    ad: () => why,
    title: () => ({ service: KEY, video: c.id, url: pageUrl(c), ...S.title() }),
    extra: () => S.extra(),
    shift(d) {
      if (d === undefined) return c.shift;
      c.shift = d ? Math.max(-20, Math.min(20, Math.round((c.shift + d) * 10) / 10)) : 0;
      remember(c, { shift: c.shift });
      return c.shift;
    },
  });
  const pageUrl = (c) => (S.link ? S.link(c.id) : location.origin + location.pathname + (KEY === 'youtube' ? '?v=' + c.id : ''));

  const envOf = (c) => ({
    prefs: () => prefs,
    savePrefs(p) {
      prefs = p;
      tell('keep', { name: 'prefs', value: p });
    },
    dict: (word, lang) => (has.has('dict') ? native('dict', { word, lang, forms: C.lemmas(word) }) : null),
    explain: (x) =>
      native('cloud', { action: 'explain', ...x }).catch((e) => {
        note('意味を出せない', { text: String((e && e.message) || e).slice(0, 200) });
        return Promise.reject(plain(e));
      }),
    // 1文のくわしい説明(熟語・決まり文句・文のつくり)
    sentence: (x) =>
      native('cloud', { action: 'yaku', to: 'bun', wait: 20, ...x }).then(
        (r) => (r && !r.error && (r.parts || r.ja) ? r : Promise.reject(new Error((r && r.error) || 'いまは説明を出せません'))),
        (e) => {
          note('文の説明を出せない', { text: String((e && e.message) || e).slice(0, 200) });
          return Promise.reject(plain(e));
        },
      ),
    idiom: () => paintIdiom(c),
    room(r) {
      room = c === cur ? r : null;
      place();
    },
    full: root.FUTA_NATIVE && root.FUTA_NATIVE.pc ? () => Promise.resolve(document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}) : null,
    save: (x) => native('cloud', { action: 'save', ...x }).catch((e) => Promise.reject(plain(e))),
    unsave: (id) => native('cloud', { action: 'unsave', id }).catch((e) => Promise.reject(plain(e))),
    native: (n, b) => tell(n, b),
    has: (n) => has.has(n),
    leave: () => leave(c),
    pick(w, t) {
      remember(c, { [w]: t ? { id: t.id, lang: t.lang } : 0 });
      if (w === 'b' && !t) own(c);
      if (w === 'a') c.noEn = !!t && t.id === 'yaku';
      if (c.noEn && w === 'a') {
        c.turn.a++;
        needEn(c);
      } else if (t && t.id === 'yaku') {
        c.turn.b++;
        c.noJa = true;
        c.yaku = null;
        needJa(c);
      } else if (!t) {
        c.turn[w]++;
        c[w] = null;
        show(c);
      } else fetchOne(c, w, [t]);
    },
    audio(a) {
      remember(c, { voice: 1 });
      Promise.resolve(a.set()).then(() => setTimeout(() => c === cur && c.ui && c.ui.setInfo({ audio: S.audio() }), 900));
    },
    rest: () => hide(c),
    again: () => show(c, true),
    whoNow: () => whoNow(c),
    easyNow: () => easyNow(c),
    easy() {
      needEasy(c);
      if (c.noEn) needEn(c); // 日本語から作る英語は、はじめから選んだやさしさで作る
    },
    look: () => look,
    setLook(v) {
      look = v;
      tell('look', { style: v });
    },
  });
  // アプリや裏側から返った失敗の文を、そのまま読める形に
  function plain(e) {
    const m = String((e && e.message) || e || '').replace(/^Error:\s*/, '');
    return new Error(/[ぁ-ん一-龠]/.test(m) ? m : 'いまはつながりません');
  }

  /* ---------- 字幕を出す ---------- */

  // サイトの字幕を隠すのは、こちらの字幕が出ているあいだだけ
  function hide(c) {
    cls('futa-hide', !!(c.ui && c.ui.on && (c.a || c.b) && k.ok !== false && !c.ui.now.rest));
  }
  function show(c, force) {
    if (!c.ui) return;
    const ok = k.ok !== false;
    const key = [ok, c.a && c.a.id, c.b && c.b.id, c.a && c.a.cues.length, c.a && c.a.lv, c.b && c.b.id !== 'yaku' && c.b.cues.length].join('|');
    if (!force && key === c.shown) return hide(c);
    c.shown = key;
    const list = (S.tracks() || []).map((t) => t);
    c.ui.setSubs(ok ? c.a : null, ok ? c.b : null, { list, audio: S.audio() });
    paintWho(c);
    paintEasy(c);
    paintIdiom(c);
    hide(c);
  }
  // 名前を当てるときに読む字幕。日本語から作った英語なら、もとの日本語(枚数も順番も同じ)
  const told0 = (c) => (c.a && c.a.of) || c.a;

  // 日本語の段が決まった(取れた・本人が選んだ)ので、自動の訳では上書きしない
  function own(c) {
    c.noJa = false;
    c.yaku = null;
  }

  // 候補を順にためし、取れたものを段に入れる
  async function fetchOne(c, w, cands) {
    const my = ++c.turn[w];
    let err = null;
    for (const rest of [0, 5000, 10000, 20000, 40000, 60000]) {
      // 電波のせいで取れなかったときは、間をおいて取り直す
      if (rest) {
        if (!err || !err.net) break;
        await K.sleep(rest);
        if (c !== cur || my !== c.turn[w]) return false;
      }
      for (const t of cands.slice(0, 3)) {
        try {
          const r = await t.get();
          if (c !== cur || my !== c.turn[w]) return false;
          c[w] = { id: t.id, lang: t.lang, label: t.label, cues: r.cues, auto: t.auto, rough: t.rough };
          if (w === 'b') own(c);
          if (w === 'b' && c.noEn) needEn(c);
          show(c);
          if (w === 'a') needJa(c);
          return true;
        } catch (e) {
          err = e;
          L.why = t.label + ': ' + ((e && e.message) || e);
          if (c !== cur || my !== c.turn[w]) return false;
        }
      }
      if (err && !rest) {
        note('字幕を取れない', { code: w, text: L.why });
        if (c.ui) c.ui.toast((w === 'a' ? '上の段' : '日本語') + 'の字幕を取れませんでした', 2600);
        // 取り直しているあいだは、自動の訳でしのぐ
        if (w === 'b' && base(cands[0].lang) === 'ja' && (!c.b || c.b.id === 'yaku')) {
          c.noJa = true;
          needJa(c);
        }
      }
    }
    return false;
  }

  async function load(c) {
    const list = await K.until(() => (c !== cur || !c.ui ? 'x' : S.tracks()), 40000, 300);
    if (list === 'x') return;
    if (!list) {
      note('字幕の一覧が来ない');
      if (c.ui) c.ui.toast('字幕の一覧が届きませんでした。サイトの字幕のままにします', 3500);
      return;
    }
    if (c.loaded) return;
    c.loaded = true;
    c.empty = !list.length; // 字幕が1つも無い。あとから届いたら、取り直す(beat)
    await voice(c);
    if (c !== cur || !c.ui) return void (c.loaded = false); // 声を替えているあいだに閉じた。次に開いたとき、はじめから取り直す
    const m = mine(c);
    c.shift = m.shift || 0;
    const p = C.choose(S.tracks() || list, S.orig(), m);
    c.noJa = !p.b.length && m.b !== 0;
    // 学ぶ言葉の字幕が無い。もとの声が日本語の作品なら、日本語の字幕から英語を作る。
    // もとが英語などのときは、声と合わない英語になるので、本人が選んだときだけ
    const only = !p.a.length && p.b.length > 0;
    c.noEn = only && ((m.a && m.a.id === 'yaku') || base(S.orig() || (S.audio().find((x) => x.on) || {}).lang) === 'ja');
    c.ui.setInfo({ list: S.tracks() || list, audio: S.audio() });
    const a = p.a.length ? fetchOne(c, 'a', p.a) : null;
    const b = p.b.length ? fetchOne(c, 'b', p.b) : null;
    const [ra, rb] = await Promise.all([a, b]);
    if (c !== cur || !c.ui) return;
    if (!ra && !rb && !p.a.length && !p.b.length) c.ui.toast('この作品には、英語と日本語の字幕がありません', 3200);
    else if (only && !c.noEn) c.ui.say('この作品には英語の字幕がありません。設定の「上の段」で「英語(自動の訳)」を選ぶと、AI が日本語の字幕から作ります', 6000);
    if (ra) setTimeout(() => c === cur && c.ui && vid && !vid.paused && note('見られた'), 6000);
  }

  // 吹替になっていたら、もとの声に1回だけ戻す(本人が声を選んだ作品では何もしない)
  async function voice(c) {
    if (c.voiced) return;
    c.voiced = true;
    if (mine(c).voice) return;
    const xs = S.audio();
    const on = xs.find((a) => a.on);
    if (!on || base(on.lang) !== 'ja') return;
    const o = base(S.orig());
    const to = xs.find((a) => a.orig) || xs.find((a) => base(a.lang) === o && o !== 'ja');
    if (!to || to === on || base(to.lang) === 'ja') return;
    if (await Promise.resolve(to.set()).catch(() => false)) {
      if (c.ui) c.ui.toast('もとの声(' + root.FutaUI.names.long(to.lang) + ')に切り替えました。戻すときは、設定の「声」で', 4000);
      await K.sleep(700);
    }
  }

  /* ---------- 日本語の字幕が無いとき ---------- */

  // まず粗い訳(YouTube の自動翻訳)を出し、流れをふまえた AI の訳ができた所から入れ替えていく
  function needJa(c) {
    if (!c.noJa || !c.a || base(c.a.lang) === 'ja' || (c.yaku && c.yaku.of === c.a)) return;
    const src = c.a;
    // [Music] などの音の説明は、訳にも文の区切りにも入れない
    const cues = src.cues.map((x) => ({ ...x, t: x.sfx ? '' : C.noSfx(x.t, src.lang) })).filter((x) => x.t);
    const Y = { of: src, cues, units: C.units(cues, src.lang), ja: [], rough: [], busy: false, fail: 0, wait: 0, no: 0 };
    c.yaku = Y;
    Y.ja = Y.units.map(() => '');
    if (src.rough) src.rough().then((r) => {
      Y.rough = r.cues;
      paintJa(c);
    }, (e) => (L.why = '自動翻訳: ' + e.message));
    moreJa(c);
  }
  const NONE = '\u200b'; // AI が訳せなかった行の印(YouTube の自動の訳があれば、それを残す)
  function paintJa(c) {
    const Y = c.yaku;
    if (c !== cur || !c.ui || !Y || Y.of !== c.a) return;
    const good = Y.units.map((u, i) => (Y.ja[i] && Y.ja[i] !== NONE ? { s: u.s, e: u.e, t: Y.ja[i] } : null)).filter(Boolean);
    let j = 0;
    const rest = Y.rough.filter((r) => {
      while (j < good.length && good[j].e <= r.s) j++;
      const g = good[j];
      return !(g && Math.min(g.e, r.e) - Math.max(g.s, r.s) > 0.15 * (r.e - r.s));
    });
    c.b = { id: 'yaku', lang: 'ja', label: '日本語(自動の訳)', cues: [...good, ...rest].sort((a, b) => a.s - b.s), sfx: false };
    if (k.ok === false) return;
    if (c.shown && c.shown.includes('|yaku|')) c.ui.patch(c.b);
    else show(c);
  }
  // 混雑や電波のせいではなく、答えそのものが読めないことが、同じ所(i)で3回続いたか。続いたら、そこは飛ばして先へ進む
  function stuck(Z, i, e) {
    const bad = /AI につながりません|空でした|返ってきません/.test(String((e && e.message) || e));
    Z.bad = { i, n: bad ? (Z.bad && Z.bad.i === i ? Z.bad.n : 0) + 1 : 0 };
    return Z.bad.n > 2;
  }
  const UNITS = 16; // 日本語訳を1回に頼む文の数。少ないほど早く出る。いつも同じ所で区切るので、2回めからは裏側の控えが使える
  // 見ている所の少し先まで、まとめて訳を頼む
  async function moreJa(c) {
    const Y = c.yaku;
    if (!Y || Y.busy || Y.of !== c.a || now() < Y.wait) return;
    const t = vid ? vid.currentTime + k.off : 0;
    let i = Y.units.findIndex((u, n) => u.e > t - 1 && !Y.ja[n]);
    if (i < 0 || Y.units[i].s > t + 150) return;
    i -= i % UNITS;
    const idx = [];
    for (let j = i; j < Math.min(i + UNITS, Y.units.length); j++) if (!Y.ja[j]) idx.push(j);
    const say = (u) => Y.cues.slice(u.i, u.j + 1).map((x) => x.t).join(' ').replace(/\n/g, ' ');
    Y.busy = true;
    try {
      const r = await native('cloud', { action: 'yaku', lang: base(Y.of.lang), title: S.title().title, lines: idx.map((j) => say(Y.units[j])), before: Y.units.slice(Math.max(0, i - 5), i).map(say) });
      const xs = (r && r.items) || [];
      for (const x of xs) if (idx[x.i] !== undefined && x.ja) Y.ja[idx[x.i]] = x.ja;
      if (!xs.length && !(r && r.no)) throw new Error((r && r.error) || '訳が空でした');
      Y.fail = 0;
      // 途中の抜けた行・AI が中身を理由に訳さなかった行(no)は、空けたまま先へ進む。何度も頼みつづけない。
      // おしりがまとめて無いのは、時間切れで途中までしか返らなかったとき。そこは、次にもう一度頼む
      const last = r.no || !xs.length ? idx.length : Math.max(...xs.map((x) => x.i));
      idx.forEach((j, n) => n < last && !Y.ja[j] && (Y.ja[j] = NONE));
      paintJa(c);
      // まとめて断られることが続く動画では、しばらく頼まない
      Y.no = xs.length ? 0 : Y.no + 1;
      if (Y.no > 2) Y.wait = now() + 1800000;
      if (Y.no === 3 && c.ui) c.ui.toast('この動画のセリフは、AI(Gemini)が訳せませんでした', 4000);
    } catch (e) {
      Y.fail++;
      Y.wait = now() + Math.min(120000, 8000 * Y.fail);
      if (stuck(Y, i, e)) {
        for (const j of idx) Y.ja[j] = NONE;
        Y.wait = 0;
      }
      L.why = '訳: ' + ((e && e.message) || e);
      if (Y.fail === 1 && !Y.rough.length && !Y.of.rough && c.ui) c.ui.toast(((S.tracks() || []).some((t) => base(t.lang) === 'ja') ? '日本語の字幕を取れませんでした。' : '日本語の字幕が無い作品です。') + plain(e).message, 3200);
    } finally {
      Y.busy = false;
    }
  }

  /* ---------- 英語の字幕が無いとき(日本のアニメなど) ---------- */

  // 日本語の字幕と同じ枚数・同じ時刻で、英語の段を作る。まだの所は「…」にしておき、見ている所から順に入れ替える
  const LINES = 40; // 1回に頼む行の数。いつも同じ所で区切るので、2回めからは裏側の控えが使える
  function needEn(c) {
    const src = c.b;
    if (!c.noEn || !src || src.id === 'yaku' || base(src.lang) !== 'ja') return;
    const lv = (prefs && prefs.easy) || 0;
    if (c.a && c.a.of === src && c.a.lv === lv) return;
    const ts = C.turns(src.cues, 'ja'); // 1枚に2人いるときは、分けて頼む
    c.a = { id: 'yaku', lang: 'en', label: '英語(自動の訳)', of: src, solo: 'ja', lv, sfx: false, cues: [], ts, got: [], en: ts.map(() => ''), busy: false, wait: 0, fail: 0 };
    fillEn(c.a);
    show(c);
    moreEn(c);
  }
  function fillEn(Q) {
    const by = new Map();
    Q.ts.forEach((x, n) => (by.has(x.o) ? by.get(x.o).push(n) : by.set(x.o, [n])));
    Q.cues = Q.of.cues.map((x, o) => {
      const ns = by.get(o) || [];
      const t = ns.map((n) => (ns.length > 1 ? '- ' : '') + (Q.en[n] === undefined ? '…' : Q.en[n])).join('\n');
      return { s: x.s, e: x.e, t: ns.length ? t : x.t, sfx: x.sfx, wait: ns.length > 0 && ns.every((n) => Q.en[n] === undefined) };
    });
  }
  async function moreEn(c) {
    const Q = c.a;
    if (!Q || !Q.of || Q.busy || now() < Q.wait) return;
    const t = place0(c);
    const n = Q.ts.findIndex((x) => x.e > t - 1);
    if (n < 0) return;
    let i = Math.floor(n / LINES);
    if (Q.got[i]) {
      i++;
      if (Q.got[i] || !Q.ts[i * LINES] || Q.ts[i * LINES].s > t + 150) return;
    }
    const xs = Q.ts.slice(i * LINES, (i + 1) * LINES);
    Q.busy = true;
    try {
      const r = await native('cloud', { action: 'yaku', to: 'en', wait: 90, level: Q.lv, lang: 'ja', title: S.title().title || '', before: Q.ts.slice(Math.max(0, i * LINES - 5), i * LINES).map((x) => one(x.t)), lines: xs.map((x) => one(x.t)) });
      const ys = (r && r.items) || [];
      for (const y of ys) if (xs[y.i] && y.t) Q.en[i * LINES + y.i] = String(y.t);
      if (!ys.length && !(r && r.no)) throw new Error((r && r.error) || '訳が空でした');
      xs.forEach((_, m) => Q.en[i * LINES + m] === undefined && (Q.en[i * LINES + m] = '')); // 訳が返らなかった行は、日本語だけ
      Q.got[i] = true;
      Q.fail = 0;
      if (c.a !== Q || c !== cur || !c.ui) return;
      fillEn(Q);
      if (k.ok !== false) c.ui.fill(Q);
    } catch (e) {
      Q.fail++;
      Q.wait = now() + Math.min(120000, 8000 * Q.fail);
      if (stuck(Q, i, e)) {
        xs.forEach((_, m) => (Q.en[i * LINES + m] = ''));
        Q.got[i] = true;
        Q.wait = 0;
        fillEn(Q);
        if (c.a === Q && c === cur && c.ui && k.ok !== false) c.ui.fill(Q);
      }
      L.why = '英訳: ' + ((e && e.message) || e);
      if (Q.fail === 1 && c.a === Q && c.ui) c.ui.toast('英語の字幕を、いまは作れません。' + plain(e).message, 5000);
    } finally {
      Q.busy = false;
    }
  }

  /* ---------- 熟語・決まり文句に線を引く ---------- */

  function needIdiom(c) {
    const a = c.a;
    if (c.idiom && c.idiom.of === a) return;
    c.idiom = a && !a.of && base(a.lang) === 'en' ? { of: a, us: C.sentences(a.cues, a.lang), at: {}, got: [], busy: false, wait: 0, fail: 0 } : null;
  }
  async function moreIdiom(c) {
    if (prefs && prefs.idiom === false) return;
    needIdiom(c);
    const Z = c.idiom;
    if (!Z || Z.busy || now() < Z.wait) return;
    const t = place0(c);
    const n = Z.us.findIndex((u) => u.e > t - 1);
    if (n < 0) return;
    let i = Math.floor(n / LINES);
    if (Z.got[i]) {
      i++;
      if (Z.got[i] || !Z.us[i * LINES] || Z.us[i * LINES].s > t + 150) return;
    }
    const xs = Z.us.slice(i * LINES, (i + 1) * LINES);
    Z.busy = true;
    try {
      const r = await native('cloud', { action: 'yaku', to: 'idiom', wait: 60, lang: 'en', title: S.title().title || '', before: Z.us.slice(Math.max(0, i * LINES - 4), i * LINES).map((u) => one(u.t)), lines: xs.map((u) => one(u.t)) });
      if (!r || !Array.isArray(r.items)) throw new Error((r && r.error) || '答えが空でした');
      for (const x of r.items) {
        const u = xs[x.i];
        if (!u || !x.t || !x.mean) continue;
        const it = { t: String(x.t), base: String(x.base || x.t), mean: String(x.mean) };
        for (let o = u.i; o <= u.j; o++) (Z.at[o + '|' + u.k] = Z.at[o + '|' + u.k] || []).push(it);
      }
      Z.got[i] = true;
      Z.fail = 0;
      if (r.items.length) paintIdiom(c);
    } catch (e) {
      Z.fail++;
      Z.wait = now() + Math.min(300000, 15000 * Z.fail); // おまけなので、だまって間をあける
      if (stuck(Z, i, e)) [Z.got[i], Z.wait, Z.fail] = [true, 0, 0];
      if (Z.fail === 4) note('熟語の線が出ない', { text: String((e && e.message) || e).slice(0, 200) });
    } finally {
      Z.busy = false;
    }
  }
  function paintIdiom(c) {
    const Z = c.idiom;
    if (c === cur && c.ui && Z && Z.of === c.a && Z.got.length && k.ok !== false) c.ui.setIdiom({ ...Z.at });
  }

  /* ---------- だれのセリフか ---------- */

  // 台本を裏側の AI に読んでもらい、話している人を当てる。1) 全体から人の一覧を作る 2) いま見ている所から順に、1行ずつ人を付ける。
  // 答えは裏側が控えるので、同じ作品は次からすぐ出る。うまくいかなくても、字幕そのものには何も起きない
  const one = (s) => s.replace(/\s*\n\s*/g, ' ');
  const place0 = (c) => (vid ? vid.currentTime + k.off + c.shift : 0);
  const sum = (s, n) => {
    let a = 0xdeadbeef ^ n;
    let b = 0x41c6ce57 ^ n;
    for (let i = 0; i < s.length; i++) {
      const x = s.charCodeAt(i);
      a = Math.imul(a ^ x, 2654435761);
      b = Math.imul(b ^ x, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  };
  function needWho(c) {
    const a = told0(c);
    if (!c.who || c.who.of !== a) {
      const ts = C.turns(a.cues, a.lang);
      c.who = { of: a, ts, born: now(), id: '', rows: [], cuts: [], seen: '', cast: null, sig: '', at: {}, got: [], none: [], busy: new Set(), wait: 0, back: 0, slip: 0, until: 0, fail: 0, lost: 0, no: false, off: ts.length < 40 ? 'few' : '', why: '' };
    }
    const G = c.who;
    if (G.off || G.id) return;
    // 日本語の字幕・作品名・公式の出演者は、当てる手がかりになる。そろうのを少しだけ待つ。
    // 日本語の字幕があるはずの作品では、取り直しているあいだも、しばらく待つ(無いまま作ると、呼び名が字幕と食いちがう)
    const old = now() - G.born;
    const ja = base(a.lang) === 'ja' || (c.b && c.b.id !== 'yaku');
    const due = mine(c).b !== 0 && (S.tracks() || []).some((t) => base(t.lang) === 'ja' && !t.auto);
    if ((!ja && old < (due ? 60000 : c.noJa ? 0 : 12000)) || (!S.title().title && old < 20000) || (S.people && !S.people() && old < 6000)) return;
    script(c, G);
  }
  // 渡す台本を作る。1行は「番号 [名札] セリフ | 日本語」
  function script(c, G) {
    const ts = G.ts;
    const ja = ts.map(() => '');
    if (c.b && c.b !== G.of && c.b.id !== 'yaku' && base(c.b.lang) === 'ja') {
      const bs = C.turns(c.b.cues, 'ja');
      const say = (n) => (bs[n].tag ? '（' + bs[n].tag + '）' : '') + bs[n].t;
      const sheets = (xs) => {
        const m = new Map();
        xs.forEach((x, n) => (m.has(x.o) ? m.get(x.o).n.push(n) : m.set(x.o, { s: x.s, e: x.e, n: [n] })));
        return [...m.values()];
      };
      const [ga, gb] = [sheets(ts), sheets(bs)];
      const used = new Set(); // 1つの訳が何枚かにまたがるときは、はじめの1枚にだけ添える
      C.pair(ga, gb).ab.forEach((js, i) => {
        const ns = js.filter((j) => !used.has(j)).flatMap((j) => (used.add(j), gb[j].n));
        const mine = ga[i].n;
        if (ns.length === mine.length) mine.forEach((n, x) => (ja[n] = say(ns[x])));
        else if (ns.length) ja[mine[0]] = ns.map(say).join(' ');
      });
    }
    const X = S.people && S.people(); // 公式の出演者の一覧があれば、それも添える
    G.seen = X ? X.list.join('\n') : '';
    G.ja = ja.some(Boolean) || base(G.of.lang) === 'ja' ? 1 : 0;
    let end = 0;
    let on = '';
    G.rows = ts.map((x, n) => {
      let head = '';
      if (n && x.s - end > 4) head += '--- ' + Math.round(x.s - end) + '秒あく ---\n';
      end = Math.max(end, x.e);
      const p = X ? X.at(x.s + 0.3) : '';
      if (p !== on && (on = p)) head += '--- 画面: ' + p + ' ---\n';
      return head + n + ' ' + (x.tag ? '[' + x.tag + '] ' : '') + one(x.t) + (ja[n] ? ' | ' + one(ja[n]) : '');
    });
    // はじめは短く区切って、早く出す
    G.cuts = [0];
    for (const n of [60, 140]) if (ts.length - G.cuts[G.cuts.length - 1] > n + 40) G.cuts.push(G.cuts[G.cuts.length - 1] + n);
    while (ts.length - G.cuts[G.cuts.length - 1] > 260) G.cuts.push(G.cuts[G.cuts.length - 1] + 250);
    G.cuts.push(ts.length);
    const all = ts.map((x) => x.tag + ':' + x.t).join('\n');
    G.id = KEY + '-' + sum(all, 1) + sum(all, 2);
  }
  // いま見ている所と、その少し先(答えに1分ほどかかる)を頼んでおく
  function moreWho(c) {
    if (KEY === 'youtube' || told0(c).auto || (prefs && prefs.who === false)) return;
    needWho(c);
    const G = c.who;
    if (!G.id || G.off || now() < G.wait) return;
    if (!G.cast) return void askWho(c, G, -1);
    const t = place0(c);
    const n = G.ts.findIndex((x) => x.e > t - 1);
    if (n < 0) return;
    const i = G.cuts.findIndex((x) => x > n) - 1;
    for (let j = i; j < G.cuts.length - 1 && (j === i || G.ts[G.cuts[j]].s < t + 300); j++) if (!G.got[j]) askWho(c, G, j, j === i);
    // 途中から見たときも、前の所に出た人が「登場人物」に載るように。前に作った控えがあるときだけもらう(AI は使わない)
    for (let j = i - 1; j >= 0 && !G.busy.size && now() >= G.back; j--) if (!G.got[j] && !G.none[j]) pastWho(c, G, j);
  }
  async function pastWho(c, G, i) {
    const sig = G.sig;
    G.busy.add(i);
    try {
      const r = await native('cloud', { action: 'yaku', to: 'who', step: 'lines', peek: 1, wait: 20, id: G.id, sig, from: G.cuts[i], upto: G.cuts[i + 1] });
      if (c !== cur || c.who !== G || told0(c) !== G.of || G.sig !== sig || !G.cast) return;
      if (r && Array.isArray(r.n) && r.n.length) {
        takeWho(G, i, r);
        paintWho(c);
        G.slip = 0;
      } else if (r && r.none) G.none[i] = true;
      else throw new Error((r && r.error) || '答えが空でした');
    } catch (e) {
      G.back = now() + 15000 * Math.min(20, ++G.slip); // 「控えが無い」のではなく、聞けなかっただけ。間をあけて聞き直す
    } finally {
      G.busy.delete(i);
    }
  }
  function takeWho(G, i, r) {
    const [from, upto] = [G.cuts[i], G.cuts[i + 1]];
    r.n.forEach((w, n) => {
      const x = G.ts[from + n];
      if (x && w && n < upto - from) G.at[x.o + '|' + x.k] = { c: w, q: !!r.sure && r.sure[n] === '0' };
    });
    G.got[i] = r.n.some(Boolean) ? 1 : 2; // 2=だれも当てられなかった
  }
  // 名前がまだ出ないわけを、見ている画面でも1回だけ知らせる(だまっていると、こわれているように見える)
  function tellWho(c, G, s) {
    if (c !== cur || c.who !== G || !c.ui || G.told === s) return;
    G.told = s;
    c.ui.say(s);
  }
  async function askWho(c, G, i, here) {
    if (G.busy.has(i) || G.busy.size > (here ? 2 : 1)) return; // 先へ飛ばしたときは、前の所の答えを待たずに、いま見ている所を頼む
    G.busy.add(i);
    if (i < 0 && !G.told) setTimeout(() => !G.cast && !G.until && !G.why && tellWho(c, G, '（名前）は、AI が台本を読み終わると出ます。はじめての作品は1〜2分かかります'), 5000);
    const [from, upto] = i < 0 ? [0, G.ts.length] : [G.cuts[i], G.cuts[i + 1]];
    const sig = G.sig;
    try {
      const rows = (a, z) => G.rows.slice(Math.max(0, a), z).join('\n');
      const q = { action: 'yaku', to: 'who', wait: 90, id: G.id, lang: base(G.of.lang), title: S.title().title || '', part: S.title().part || '' };
      if (i < 0) Object.assign(q, { step: 'cast', n: G.ts.length, text: rows(0), seen: G.seen, ja: G.ja });
      else {
        // 直前の流れには、もう分かっている名前を付けておく
        const past = G.ts.slice(Math.max(0, from - 20), from).map((x) => {
          const m = G.at[x.o + '|' + x.k];
          const p = m && (typeof m.c === 'string' ? m.c : (G.cast[m.c - 1] || {}).name);
          return (p ? '（' + p + (m.q ? '？' : '') + '）' : '') + one(x.t);
        });
        Object.assign(q, { step: 'lines', sig, from, upto, text: rows(from, upto), before: past.join('\n'), after: rows(upto, upto + 8) });
      }
      let r = null;
      for (let n = 0; n < 8; n++) {
        r = await native('cloud', q);
        if (c !== cur || c.who !== G || told0(c) !== G.of) return;
        if (i >= 0 && (G.sig !== sig || !G.cast)) return; // 待つあいだに一覧が作り直された。前の一覧の番号は、別の人を指す
        if (!r || !r.wait) break; // まだ考えているときは、すぐ聞き直す
        await K.sleep(1000);
      }
      if (r && r.later) {
        G.no = !!r.no; // AI が断った・読めなかった作品
        G.until = Date.now() + r.later * 1000;
        G.wait = now() + Math.min(r.later + 5, 1800) * 1000;
        tellWho(c, G, '（名前）は、いま出せません。' + whoNow(c));
        return;
      }
      if (r && r.need) {
        // 一覧が消えていた・ほかの端末で作り直されていた。もう一度、一覧から(何度も続くときは、やめておく)
        if (++G.lost > 4) G.off = 'bad';
        G.cast = null;
        G.at = {};
        G.got = [];
        G.none = [];
        return;
      }
      const xs = r && (i < 0 ? r.cast : r.n);
      if (!Array.isArray(xs) || !xs.length) throw new Error((r && r.error) || '答えが空でした');
      if (i < 0) {
        G.cast = xs.map((x, n) => ({ n: n + 1, name: String(x.name || '？'), full: String(x.full || ''), who: String(x.who || ''), tags: Array.isArray(x.tags) ? x.tags.map(String) : [] }));
        G.sig = String((r && r.sig) || '');
        if (G.cast.length < 2) G.off = 'solo';
      } else takeWho(G, i, r);
      G.fail = 0;
      G.until = 0;
      G.no = false;
      G.why = '';
      paintWho(c);
    } catch (e) {
      G.why = String((e && e.message) || e).slice(0, 200);
      // うまくいかなくても、あきらめずに間をあけて続ける。同時に頼んだ2つの失敗は1回、電波が切れているだけなら0回と数える
      if (now() >= G.wait) {
        if (!OFFLINE.test(G.why)) G.fail++;
        G.wait = now() + (G.fail > 5 ? 600000 : 15000 * Math.max(1, G.fail));
        if (G.fail === 2) tellWho(c, G, '（名前）は、いま出せません。' + whoNow(c));
        if (G.fail === 6) note('名前が出ない', { text: G.why });
      }
    } finally {
      G.busy.delete(i);
      if (c === cur && c.ui) c.ui.fresh();
    }
  }
  function paintWho(c) {
    const G = c.who;
    if (c === cur && c.ui && G && G.cast && !G.off && G.of === told0(c) && k.ok !== false) c.ui.setWho({ cast: G.cast, at: G.at });
  }
  // 設定に添える、いまの様子
  function whoNow(c) {
    const G = c.who;
    if (KEY === 'youtube' || (c.a && c.a.auto)) return 'YouTube では、字幕に名前が書いてあるときだけ出ます。';
    if (prefs && prefs.who === false) return 'AI(Gemini)が台本を読んで当てます。';
    if (!G) return '';
    if (G.off === 'few') return 'セリフの少ない作品では、AI は使いません。';
    if (G.off === 'solo') return '話す人が1人の作品なので、名前は出しません。';
    if (G.off) return 'いまは AI が名前を当てられません。作品を開き直すと、もう一度ためします。';
    if (G.no) return 'この作品の台本は、AI(Gemini)が読めませんでした。時間をおいて、もう一度ためします。';
    if (G.until > Date.now() + 1200000) {
      const at = new Date(G.until);
      return 'AI(Gemini)の今日の分を使い切りました。' + (at.getDate() !== new Date().getDate() ? 'あしたの' : '') + at.getHours() + '時すぎから出ます。';
    }
    if (G.until || G.why) return trouble(G.why, '名前');
    if (!G.cast) return 'いま AI(Gemini)が台本を読んでいます。はじめての作品は1〜2分かかります。';
    const n = G.ts.findIndex((x) => x.e > place0(c) - 1);
    const got = n < 0 ? 1 : G.got[G.cuts.findIndex((x) => x > n) - 1];
    if (!got) return 'いまの所を AI(Gemini)が読んでいます。出るまで少しかかります。';
    if (got === 2) return 'いまの所は、だれのセリフかを AI(Gemini)が当てられませんでした。';
    return 'AI(Gemini)が台本を読んで当てているので、まちがうこともあります。';
  }
  const OFFLINE = /つながりませんでした/;
  // 名前・やさしい英語が出ない理由を、本人が次にどうすればよいか分かる言葉で
  function trouble(why, what) {
    if (/読み込み直/.test(why)) return why; // パソコン版が新しくなった
    if (/合言葉/.test(why)) return what + 'を出すには合言葉が要ります。ホーム画面で入れてください。';
    if (OFFLINE.test(why)) return 'いまは電波が届いていません。つながりしだい出ます。';
    return 'AI(Gemini)が混み合っています。このまま見ていると、つながりしだい出ます。';
  }

  /* ---------- 英語をやさしく ---------- */

  const EASY = 40; // 1回に頼む文の数。いつも同じ所で区切るので、2回めからは裏側の控えが使える
  function needEasy(c) {
    const a = c.a;
    const lv = (prefs && prefs.easy) || 0;
    const was = c.easy;
    if (was ? was.of === a && was.lv === lv : !lv) return;
    c.easy = lv ? { of: a, lv, us: a && !a.of && base(a.lang) === 'en' ? C.sentences(a.cues, a.lang) : [], at: {}, got: [], busy: false, wait: 0, fail: 0, why: '' } : null;
    if (was && was.got.length && c.ui) c.ui.setEasy(null);
    if (lv) moreEasy(c);
  }
  async function moreEasy(c) {
    needEasy(c);
    const Z = c.easy;
    if (!Z || Z.busy || Z.of !== c.a || now() < Z.wait) return;
    const t = place0(c);
    const n = Z.us.findIndex((u) => u.e > t - 1);
    if (n < 0) return;
    let i = Math.floor(n / EASY);
    if (Z.got[i]) {
      i++;
      if (Z.got[i] || !Z.us[i * EASY] || Z.us[i * EASY].s > t + 150) return;
    }
    const xs = Z.us.slice(i * EASY, (i + 1) * EASY);
    Z.busy = true;
    try {
      const r = await native('cloud', { action: 'yaku', to: 'easy', wait: 60, level: Z.lv, lang: 'en', title: S.title().title || '', before: Z.us.slice(Math.max(0, i * EASY - 4), i * EASY).map((u) => one(u.t)), lines: xs.map((u) => one(u.t)) });
      if (!r || !Array.isArray(r.items)) throw new Error((r && r.error) || '答えが空でした');
      for (const x of r.items) if (xs[x.i] && x.t) Z.at[xs[x.i].i + '|' + xs[x.i].k] = { j: xs[x.i].j, t: String(x.t) };
      Z.got[i] = r.no ? 2 : 1; // 2=AI が作れなかった
      Z.fail = 0;
      Z.why = '';
      if (r.items.length) paintEasy(c);
    } catch (e) {
      Z.why = String((e && e.message) || e).slice(0, 200);
      Z.fail++;
      Z.wait = now() + Math.min(120000, 8000 * Z.fail);
      if (stuck(Z, i, e)) [Z.got[i], Z.wait, Z.fail, Z.why] = [2, 0, 0, ''];
      if (Z.fail === 2 && c === cur && c.easy === Z && c.ui) c.ui.toast('やさしい英語を、いまは出せません。' + plain(e).message, 6000);
      if (Z.fail === 5) note('やさしい英語が出ない', { text: String((e && e.message) || e).slice(0, 200) });
    } finally {
      Z.busy = false;
      if (c === cur && c.ui) c.ui.fresh();
    }
  }
  function easyNow(c) {
    const Z = c.easy;
    if (!Z || Z.of !== c.a) return '';
    if (Z.why) return trouble(Z.why, 'やさしい英語');
    const t = place0(c);
    const n = Z.us.findIndex((u) => u.e > t - 1);
    if (n < 0) return '';
    const i = Math.floor(n / EASY);
    if (!Z.got[i]) return 'いま AI(Gemini)が作っています。';
    if (Z.got[i] === 2) return 'いまの所は、AI(Gemini)が作れませんでした。';
    return Z.us.slice(i * EASY, (i + 1) * EASY).some((u) => Z.at[u.i + '|' + u.k]) ? '' : 'いまの所には、直すほどむずかしいセリフがありません。';
  }
  function paintEasy(c) {
    const Z = c.easy;
    if (c === cur && c.ui && Z && Z.got.length && Z.of === c.a && k.ok !== false) c.ui.setEasy({ ...Z.at });
  }

  // 名前・やさしい英語・熟語は、おまけの仕事。ここで何か起きても、字幕と「続きから」には響かせない
  function extras(c) {
    for (const f of [moreWho, moreEasy, moreIdiom]) {
      if (c.quit && c.quit.has(f)) continue;
      try {
        Promise.resolve(f(c)).catch(() => {});
      } catch (e) {
        (c.quit = c.quit || new Set()).add(f);
        note('台本の失敗', { code: f.name, text: String((e && e.stack) || e).slice(0, 500) });
      }
    }
  }

  /* ---------- 開け閉め ---------- */

  // 字幕の画面を開いた・閉じたの知らせ。アプリは、開いているあいだ横向きにして帯をしまう。
  // 次の動画へ移るだけのときは、すぐ次が始まるので少し待つ(続けて見るたびに、画面が縮んだり回ったりしないように)
  let later = 0;
  const settle = () => {
    if (!later) return;
    clearTimeout(later);
    later = 0;
    tell('screen', { on: false, next: true });
  };
  function screen(on, next) {
    clearTimeout(later);
    later = 0;
    if (on || !next) tell('screen', { on, next: false });
    else later = setTimeout(settle, 8000);
  }

  function open(c) {
    chip(false);
    addCss();
    cls('futa-on', true);
    stage(true);
    screen(true);
    rate = (prefs && prefs.rate) || 1;
    rateTry = 0;
    k = S.clock();
    c.ui = root.FutaUI(adapter(c), envOf(c));
    c.ui.open();
    fitted = '';
    fit();
    home(vid);
    if (S.sound && !c.heard) c.heard = !!S.sound() || true;
    c.shown = null;
    if (c.a || c.b) show(c, true);
    else load(c);
  }
  function close(c, next) {
    if (!c || !c.ui) return;
    save(c, true);
    const ui = c.ui;
    c.ui = null;
    ui.destroy();
    room = null;
    place();
    stage(false);
    cls('futa-on', false);
    cls('futa-hide', false);
    if (vid && rate !== 1) S.rate(1);
    screen(false, next);
  }
  function leave(c) {
    const how = S.leave();
    if (how === 'stay') {
      c.off = true;
      c.want = false;
      close(c);
      chip(true);
      return;
    }
    c.off = true;
    close(c);
    if (how !== 'back') return;
    S.pause();
    // 何話つづけて見ていても、入る前のページまで戻る
    const n = Math.max(1, history.length - door + 1);
    if (history.length > n) history.go(-n);
    else location.assign(S.home);
    setTimeout(() => c === cur && S.id() && location.assign(S.home), 1500);
  }

  // どこまで見たかを、アプリに覚えてもらう
  function save(c, force) {
    if (!vid || !k.dur || k.dur === Infinity || k.ok === false) return;
    let t = vid.currentTime + k.off;
    const end = why === 'end' && t > k.dur * 0.8; // 見終わりの画面が出たら、最後まで見たことにする(「続きから」に残さない)
    if (why && !end) return;
    if (end) t = k.dur;
    if (t < 20 || (!force && now() - c.saveAt < 15000)) return;
    c.saveAt = now();
    tell('watch', { service: KEY, video: c.id, ...S.title(), url: pageUrl(c), t: Math.round(t), dur: Math.round(k.dur), paused: !!c.idle });
  }

  let beats = 0;
  function beat() {
    try {
      S.step();
      beats++;
      bad = S.error() || null;
      if (bad) note('サイトのエラー', { code: bad.code, text: bad.text });
      const id = S.id();
      if ((cur ? cur.id : '') !== id) {
        if (!cur) door = Math.max(1, history.length - folds);
        folds = 0; // アプリが開き直して重なった分は、開いてすぐの作品だけ
        close(cur, !!id);
        if (!id) settle();
        chip(false);
        S.reset(id);
        cur = id ? fresh(id) : null;
        k = { off: 0, dur: 0 };
        why = '';
        S.step();
      }
      if (!cur) return;
      vid = S.video();
      if (vid) tame(vid);
      const ad = S.ad();
      if (!cur.ui) return maybe(cur, ad);
      const c = cur;
      if (!vid) {
        if (++c.lost > 10) close(c);
        return;
      }
      c.lost = 0;
      if (!document.hidden) c.idle = vid.paused; // 裏に回るときは、端末が止めた分と見分けがつかないので、見ているあいだの様子を覚える
      if (halt && !vid.paused && !ad) (S.pause(), halt--); // 止めておいた作品は、開き直しても止めたままにする
      const was = why;
      why = ad ? 'ad' : bad ? 'err' : S.modal() ? 'ask' : S.over && S.over() ? 'end' : '';
      if (why !== was) {
        c.ui.tick(); // 「ゆっくり」の途中なら、先に片づける(そこで速さが戻る)
        if (why === 'ad' && rate !== 1) S.rate(1); // 広告は、ふつうの速さで流す
        if (why === 'end') save(c, true);
        hide(c);
      }
      addCss(); // サイトが頭の部分を書き直しても、付け直す
      if (S.stage()) stage(true);
      const inFull = document.fullscreenElement || document.webkitFullscreenElement;
      const box = inFull || document.body;
      if (box && c.ui.host.parentNode !== box) box.append(c.ui.host);
      fit();
      place();
      if (why) return;
      k = S.clock();
      if (k.ok === false) {
        // 時刻のずれが分かるまでは、サイトの字幕を見せておく。画面に字幕が出ないままなら、ずれ無しとみなす
        c.blind = c.blind || now();
        if (k.idle && (c.a || c.b) && now() - c.blind > 25000 && S.assume) {
          note('ずれが分からない');
          S.assume();
        }
      } else c.blind = 0;
      show(c);
      // サイトに速さを戻されたら、付け直す
      if (Math.abs(vid.playbackRate - rate) > 0.01 && now() - rateAt > 700 && rateTry < 12) {
        rateAt = now();
        rateTry++;
        S.rate(rate);
      }
      if (beats % 8 === 0) c.ui.setTitle();
      if (c.empty && (S.tracks() || []).length) {
        c.loaded = false;
        load(c);
      }
      // 字幕をいったんどけているあいだは、AI に頼まない(1日に使える回数を残しておく)
      if (!c.ui.now.rest) {
        if (c.yaku) moreJa(c);
        if (c.noEn) moreEn(c);
        if (c.a) extras(c);
      }
      if (!vid.paused) save(c, false);
    } catch (e) {
      L.why = '見張り: ' + ((e && e.stack) || e);
      note('台本の失敗', { text: L.why.slice(0, 500) });
    }
  }
  // 自動で開くか、ふつうに見てもらうか
  function maybe(c, ad) {
    const live = vid && !ad && vid.readyState >= 2 && (!vid.paused || vid.currentTime > 0.05);
    if (c.want) {
      if (vid && !ad) {
        c.want = false;
        open(c);
      }
      return;
    }
    if (c.off) return chip(!!vid && c.off !== 'none');
    if (!live) {
      if (!ad && now() - c.born > 40000) note(vid ? '再生が始まらない' : '動画が見つからない');
      return;
    }
    const au = S.auto();
    if (au === null) {
      if (now() - c.born > 9000) {
        note('作品の説明が来ない');
        chip(true);
      }
      return;
    }
    if (au) open(c);
    else {
      settle();
      c.off = true;
      if (S.tracks() && S.tracks().length) chip(true);
      else c.off = 'none';
    }
  }

  /* ---------- 診断(アプリの「しらべる」から呼ばれる) ---------- */

  async function diag() {
    const c = cur;
    const v = vid;
    const t = (x) => (x ? x.label + ' ' + x.cues.length + '行' : 'なし');
    return {
      サービス: S.name,
      ページ: location.hostname + location.pathname.replace(/[^/]+/g, (x) => (/^(watch|browse|title|gp|video|detail|dp|storefront|region|-|[a-z]{2})$/.test(x) ? x : '…')),
      見る画面: !!(c && c.ui),
      動画: v ? { 元: (v.currentSrc || (v.srcObject ? 'srcObject' : '')).slice(0, 12), 長さ: Math.round(v.duration || 0), 大きさ: v.videoWidth + '×' + v.videoHeight, 状態: v.readyState + (v.paused ? ' 停止' : ' 再生') + (v.error ? ' エラー' + v.error.code : '') } : 'なし',
      上の段: t(c && c.a),
      下の段: t(c && c.b),
      名前: c && c.who ? { セリフ: c.who.ts.length, 人: c.who.cast ? c.who.cast.length : 0, 付いた数: Object.keys(c.who.at).length, 様子: c.who.off || c.who.why || 'よい' } : 'なし',
      やさしい英語: c && c.easy ? c.easy.lv + '・' + Object.keys(c.easy.at).length + '文' : 'なし',
      つなぎ役: S.diag(),
      部品: await L.later('probe', 5000).catch((e) => String(e.message)),
      最後の失敗: L.why || 'なし',
    };
  }

  // 「しらべる」で見せる文。はじめに分かりやすく、下に細かい中身
  async function report() {
    const d = plainData(await diag());
    const c = cur;
    const parts = [c && c.a, c && c.b].filter(Boolean).map((x) => x.label);
    let head;
    if (bad) head = 'サイト側のエラーで止まっています' + (bad.code ? '(' + bad.code + ')' : '') + '。' + (port && port.pc ? 'ページを読み込み直してみてください(F5)。' : bad.tip || '');
    else if (!c) head = '作品を見る画面ではないようです。作品を再生してから押すと、くわしく分かります。';
    else if (!c.ui) head = c.off === 'none' ? 'この動画には字幕がありません。' : c.off ? '字幕の画面は閉じています。「字幕の画面へ」を押すと開きます。' : '再生が始まるのを待っています。';
    else if (parts.length > 1) head = '字幕は2つともそろっています(' + parts.join('・') + ')。';
    else head = (parts.length ? parts[0] + 'の字幕だけ出ています。' : '字幕をまだ受け取れていません。') + (L.why ? '(' + L.why.slice(0, 120) + ')' : '');
    const lines = [];
    const walk = (o, pad) => {
      for (const [n, v] of Object.entries(o)) {
        if (v && typeof v === 'object') {
          lines.push(pad + n);
          walk(v, pad + '　');
        } else lines.push(pad + n + ': ' + (v === true ? 'はい' : v === false ? 'いいえ' : v === null || v === '' ? '-' : v));
      }
    };
    walk(d, '');
    return { text: head + '\n\n' + lines.join('\n'), data: { service: KEY, 見立て: head, ...d } };
  }

  root.FutaView = {
    frame(g) {
      geo = g;
      fit();
    },
    // アプリのホームで変えた設定(このページを開いたままのとき)
    got(o) {
      if (o.look) look = o.look;
      if (o.prefs) prefs = o.prefs;
      if (o.picks) picks = o.picks; // パソコンでは、いくつものタブで同時に見られる
    },
    get look() {
      return look;
    },
    diag,
    report,
    beat,
    site: S,
    link: L,
    close: () => close(cur),
    leave: () => cur && leave(cur),
    get cur() {
      return cur;
    },
  };

  Promise.resolve(native('start', { service: KEY }))
    .catch(() => null)
    .then((s) => {
      s = s || {};
      prefs = s.prefs || null;
      if (s.picks && s.picks.t) picks = { t: s.picks.t || {}, o: s.picks.o || {} };
      has = new Set(s.has || []);
      look = (has.has('look') && s.look) || '';
      if (s.frame) geo = s.frame;
      folds = s.folds || 0;
      halt = s.rest ? 4 : 0;
      const go = () => {
        if (!document.documentElement) return setTimeout(go, 20);
        beat();
        setInterval(beat, 250);
      };
      go();
      // ページを離れるとき・アプリを裏に回すとき・画面を消すときも、どこまで見たかを残す(長く置くと、端末が中身を止めてしまうことがある)
      const mark = () => cur && cur.ui && save(cur, true);
      window.addEventListener('pagehide', mark);
      document.addEventListener('visibilitychange', () => document.hidden && mark());
    });
})(typeof globalThis !== 'undefined' ? globalThis : this);
