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
