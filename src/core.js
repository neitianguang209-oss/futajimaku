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
  const END = /[.?!…。？！♪]["'”’)\]」』）]*$/;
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
    t = cjk ? t.replace(/[（(][^）)]*[）)]/g, '') : t.replace(/^([-–—−]?\s*)\((?![^)]*[.?!]\))[^)]*\)|(?<=(?:[.?!…♪"”)]|[A-Z]:)\s*)\((?![^)]*[.?!]\))[^)]*\)(?=\s*(?:$|[-–—♪("“A-Z]))|\([^)]*\)(?=:)/gm, '$1');
    const ls = t.split('\n').map((x) => {
      if (!cjk) x = x.replace(/^([-–—−]?\s*)[A-Z][A-Z0-9 .'’#&-]{1,24}:(?!\d)\s*/, '$1');
      x = x.replace(/[ \u3000]{2,}/g, ' ').trim();
      return /^[-–—−－‐♪♫#\s:.…]*$/.test(x) ? '' : x;
    });
    return ls.filter(Boolean).join('\n');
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

  // 何枚かに分かれた1つの文を、まとめて1つにする
  function units(cues, lang) {
    const out = [];
    let u = null;
    // 句点を付けない字幕(日本語・韓国語や、句読点の無い自動字幕)は、1枚を1つの文とみなす
    const solo = /^(ja|zh|yue|ko)/.test(lang || '') || (cues.length > 8 && cues.filter((c) => END.test(c.t)).length < cues.length * 0.2);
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

  root.FutaCore = { rank, choose, unent, tidy, parseVtt, parseTtml, parseJson3, wordsToCues, cut, flow, noSfx, pair, at, show, lower, units, backTo, nextOf, tokens, lemmas };
})(typeof globalThis !== 'undefined' ? globalThis : this);
