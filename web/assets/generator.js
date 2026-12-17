/*
 * Fastmerkel pair generator.
 *
 * Rule ("Gemischtes Doppel" / Fastmerkel):
 *   Take a word made of two parts   W1 = A + C
 *   and split each part into initial sound (onset) and remainder:
 *                                   A = o1 + r1,  C = o2 + r2.
 *   Swapping the two onsets gives   W2 = o2 + r1 + o1 + r2.
 *
 *   Example: Mast + ferkel  ->  Fast + merkel   (Mastferkel / Fastmerkel)
 *
 * Sound counts, not spelling: the swapped words may use a phonetically
 * identical spelling of the remainder (German homophones) so that both
 * swapped parts are real words:
 *   Plan + wagen  ->  Wahn + plagen   (not "Wan": the remainder of "Plan"
 *                                      sounds like "ahn", as in "Wahn")
 *
 * Every pair produced here follows this rule. Two modes:
 *   - anchor: W1 is a real compound word from the dictionary
 *             (window.FASTMERKEL_DICT.anchors), e.g. "hausmeister".
 *   - wild:   W1 is freely combined from two real words; all four parts
 *             of the pair are real dictionary words.
 *
 * Word ranks (suffix flags in the dictionary payload):
 *   3 = "!!!" German everyday word, 2 = "!!" broadly attested,
 *   1 = "!" high-quality word,      0 = any dictionary word.
 * A homophone spelling is only substituted when it is an everyday German
 * word (rank 3) and the literal spelling is not itself a well attested
 * word (rank < 2). That turns "Wan" into "Wahn" but keeps "Waise".
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.FastmerkelGenerator = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VOWELS = new Set(['a', 'e', 'i', 'o', 'u', 'ä', 'ö', 'ü', 'y']);
  const TIER_WEIGHTS = [0.55, 0.30, 0.10, 0.05];
  const MODE = { ANCHOR: 'anchor', WILD: 'wild' };
  const BLOCKED = ['pimmel', 'fick', 'sex', 'huren', 'kack', 'piss', 'arsch', 'titten', 'nazi', 'hitler', 'fotze', 'muschi', 'bordell', 'swast', 'schwanz', 'vergewalt', 'missbrauch', 'mord', 'töten', 'kotzen', 'neger', 'zigeuner'];
  // Word ranks used throughout (see the file header).
  const RANK_COMMON = 3;   // "!!!" German everyday word
  const RANK_CORE = 2;     // "!!"  broadly attested
  // Quality class of a pair, judged by the weaker of the two swapped words
  // (the anchor tiers in the dictionary are built per class):
  //   0 = both are German everyday words
  //   1 = both are broadly attested words
  //   2 = both are high-quality dictionary words
  //   3 = both are (rarer) dictionary words
  // A pair where a swapped part is not a word at all is never returned.
  const MAX_QUALITY = 3;
  const REJECT = 9;

  function splitOnset(word) {
    const w = String(word).toLowerCase();
    if (w.startsWith('qu')) return ['qu', w.slice(2)];
    let i = 0;
    while (i < w.length && !VOWELS.has(w[i])) i++;
    return [w.slice(0, i), w.slice(i)];
  }

  // Coarse German phonetic key for spelling variants that sound identical
  // (or practically identical) in Standard German. It is deliberately
  // conservative: only well-known silent-letter / vowel-length variants,
  // diphthong spellings and final devoicing are merged.
  function phoneticKey(value) {
    let s = String(value || '').toLowerCase();
    if (!s) return '';
    // consonant digraphs with the same sound (Stadt/Statt, Maß/Mass)
    s = s.replace(/ph/g, 'f').replace(/th/g, 't').replace(/dt/g, 't').replace(/ß/g, 'ss');
    // silent Dehnungs-h after a vowel (Bahn -> ban, sehen -> seen);
    // h in ch/sch is untouched because it follows a consonant
    s = s.replace(/([aeiouäöüy])h/g, '$1');
    // Protect diphthongs before collapsing "ie" so Eier/Feier stay intact.
    s = s.replace(/ei/g, '\uE000').replace(/ey/g, '\uE000')
         .replace(/ay/g, '\uE000').replace(/ai/g, '\uE000');
    s = s.replace(/eu/g, '\uE001').replace(/äu/g, '\uE001');
    // long i spellings and doubled vowels
    s = s.replace(/ie/g, 'i');
    s = s.replace(/aa/g, 'a').replace(/ee/g, 'e').replace(/oo/g, 'o');
    // x / chs sound like ks (Fuchs / Fux)
    s = s.replace(/chs/g, 'ks').replace(/x/g, 'ks');
    s = s.replace(/\uE000/g, 'ai').replace(/\uE001/g, 'oi');
    // final devoicing (Rad/Rat, Bund/bunt)
    const last = s.charAt(s.length - 1);
    if (last === 'd') s = s.slice(0, -1) + 't';
    else if (last === 'b') s = s.slice(0, -1) + 'p';
    else if (last === 'g') s = s.slice(0, -1) + 'k';
    return s;
  }

  function capitalize(word) {
    return word ? word[0].toUpperCase() + word.slice(1) : word;
  }

  function displayWord(parts) {
    return capitalize(parts[0].toLowerCase()) + parts[1].toLowerCase();
  }

  // Does [[a, c], [a2, c2]] follow the swap rule (in either direction)?
  // The onsets trade places; the remainders must sound the same.
  // Returns null if not, otherwise the spelling differences that were needed
  // to make the swapped words real words, e.g. [['wan', 'wahn']].
  function swapNotes(parts) {
    if (!Array.isArray(parts) || parts.length !== 2) return null;
    const w = parts.map(function (p) { return [String(p[0]).toLowerCase(), String(p[1]).toLowerCase()]; });
    function check(x, y, x2, y2) {
      const sx = splitOnset(x);
      const sy = splitOnset(y);
      const sx2 = splitOnset(x2);
      const sy2 = splitOnset(y2);
      if (sx[0] === sy[0] || !sx[1] || !sy[1]) return null;
      if (phoneticKey(sx[1]) === phoneticKey(sy[1])) return null;
      if (sx2[0] !== sy[0] || sy2[0] !== sx[0]) return null;
      if (phoneticKey(sx2[1]) !== phoneticKey(sx[1]) || phoneticKey(sy2[1]) !== phoneticKey(sy[1])) return null;
      const notes = [];
      if (sx2[1] !== sx[1]) notes.push([sy[0] + sx[1], x2]);
      if (sy2[1] !== sy[1]) notes.push([sx[0] + sy[1], y2]);
      return notes;
    }
    const forward = check(w[0][0], w[0][1], w[1][0], w[1][1]);
    const backward = check(w[1][0], w[1][1], w[0][0], w[0][1]);
    if (forward && backward) return backward.length < forward.length ? backward : forward;
    return forward || backward;
  }

  function isSwapPair(parts) {
    return swapNotes(parts) !== null;
  }

  function pairKey(pair) {
    return pair.parts
      .map(function (p) { return (p[0] + p[1]).toLowerCase(); })
      .sort()
      .join('|');
  }

  function createGenerator(dict) {
    if (!dict || !dict.groups || !dict.anchors) {
      throw new Error('FastmerkelGenerator: dictionary payload missing');
    }

    // Parse rhyme groups into a phonetic lookup table:
    //   phoneticKey(remainder) -> Map(onset -> [candidate, ...])
    // A candidate is { word, rem, rank } where rank is:
    //   0 = dictionary word, 1 = high quality ('!'), 2 = broadly attested ('!!'),
    //   3 = German everyday word ('!!!').
    const soundLookups = new Map();
    let memberCount = 0;
    let commonWordCount = 0;
    const groupKeys = Object.keys(dict.groups);
    groupKeys.forEach(function (rem) {
      const pk = phoneticKey(rem);
      let byOnset = soundLookups.get(pk);
      if (!byOnset) {
        byOnset = new Map();
        soundLookups.set(pk, byOnset);
      }
      dict.groups[rem].forEach(function (encoded) {
        let flags = 0;
        while (flags < encoded.length && encoded.charAt(encoded.length - 1 - flags) === '!') flags++;
        const raw = flags ? encoded.slice(0, -flags) : encoded;
        if (!raw) return;
        const low = raw.toLowerCase();
        const onset = splitOnset(low)[0];
        const rank = Math.min(flags, RANK_COMMON);
        const noun = raw.charAt(0) !== raw.charAt(0).toLowerCase();
        let arr = byOnset.get(onset);
        if (!arr) {
          arr = [];
          byOnset.set(onset, arr);
        }
        arr.push({ word: low, rem: rem, rank: rank, noun: noun });
        memberCount++;
        if (rank >= RANK_COMMON) commonWordCount++;
      });
    });

    // Preference between homophone spellings: the most common word first,
    // then the one whose spelling is closest to the literal remainder.
    function betterCandidate(cand, best, targetRem) {
      if (!best) return true;
      if (cand.rank !== best.rank) return cand.rank > best.rank;
      if (targetRem) {
        const candGap = Math.abs(cand.rem.length - targetRem.length);
        const bestGap = Math.abs(best.rem.length - targetRem.length);
        if (candGap !== bestGap) return candGap < bestGap;
      }
      if (cand.word.length !== best.word.length) return cand.word.length < best.word.length;
      return cand.word < best.word;
    }

    // Find the real word for onset + remainder *sound*. The onset spelling
    // stays exactly the same (W + "an" -> W + "ahn" -> "Wahn"); only the
    // remainder may use a homophonic spelling, and only if
    //   - the literal spelling ("Wan") is no well attested word, and
    //   - the homophone ("Wahn") is a German everyday noun.
    // Otherwise the literal spelling is used (if it is a word at all).
    function soundWord(onset, rem) {
      const byOnset = soundLookups.get(phoneticKey(rem));
      if (!byOnset) return null;
      const arr = byOnset.get(onset);
      if (!arr || !arr.length) return null;
      let exact = null;
      let alt = null;
      for (let i = 0; i < arr.length; i++) {
        const cand = arr[i];
        if (cand.rem === rem) {
          exact = cand;
        } else if (cand.rank >= RANK_COMMON && cand.noun && betterCandidate(cand, alt, rem)) {
          alt = cand;
        }
      }
      if (exact && exact.rank >= RANK_CORE) return exact;
      return alt || exact;
    }

    // Groups used for "Wilder Mix": German everyday nouns that share a
    // phonetic remainder, collected per onset (compounds are noun + noun).
    const wildGroups = [];
    soundLookups.forEach(function (byOnset) {
      const hi = new Map();
      byOnset.forEach(function (arr, onset) {
        if (onset.length > 4) return;
        const words = [];
        for (let i = 0; i < arr.length; i++) {
          const c = arr[i];
          if (c.rank < RANK_COMMON || !c.noun) continue;
          if (c.word.length < 3 || c.word.length > 10) continue;
          words.push(c);
        }
        if (words.length) hi.set(onset, words);
      });
      if (hi.size >= 2) {
        wildGroups.push({ hi: hi, onsets: Array.from(hi.keys()) });
      }
    });

    // Parse anchors in quality tiers. Each tier is sorted best-first.
    const tiers = [];
    Object.keys(dict.anchors)
      .map(Number)
      .sort(function (a, b) { return a - b; })
      .forEach(function (t) {
        tiers[t] = dict.anchors[String(t)].map(function (entry) {
          const idx = entry.indexOf(',');
          return [entry.slice(0, idx), entry.slice(idx + 1)];
        });
      });
    const tierCount = tiers.length;
    const anchorCount = tiers.reduce(function (n, arr) { return n + (arr ? arr.length : 0); }, 0);

    const recent = [];
    const recentSet = new Set();
    const RECENT_MAX = 80;

    function remember(pair) {
      const key = pairKey(pair);
      recent.push(key);
      recentSet.add(key);
      while (recent.length > RECENT_MAX) {
        recentSet.delete(recent.shift());
      }
    }

    // Apply the Fastmerkel rule: swap the onsets of A and C. The remainders
    // stay phonetically identical, but may use a homophonic spelling so the
    // swapped parts are real (and preferably common) German words.
    // Returns null if nothing would change (identical onsets).
    function swapParts(A, C) {
      const a = String(A).toLowerCase();
      const c = String(C).toLowerCase();
      const sa = splitOnset(a);
      const sc = splitOnset(c);
      if (sa[0] === sc[0]) return null;
      if (!sa[1] || !sc[1]) return null;
      // Same remainder on both sides (Auf+Lauf): swapping the onsets would only
      // put the two parts in reverse order.
      if (phoneticKey(sa[1]) === phoneticKey(sc[1])) return null;
      const naiveA2 = sc[0] + sa[1];
      const naiveC2 = sa[0] + sc[1];
      const candA2 = soundWord(sc[0], sa[1]);
      const candC2 = soundWord(sa[0], sc[1]);
      const a2 = candA2 ? candA2.word : naiveA2;
      const c2 = candC2 ? candC2.word : naiveC2;
      if (!a2 || !c2) return null;
      return {
        a: a, c: c, a2: a2, c2: c2,
        o1: sa[0], o2: sc[0],
        rank1: candA2 ? candA2.rank : -1,
        rank2: candC2 ? candC2.rank : -1,
        homophone: a2 !== naiveA2 || c2 !== naiveC2
      };
    }

    // Quality class of a pair, judged by the weaker swapped word.
    function qualityOf(info) {
      const weakest = Math.min(info.rank1, info.rank2);
      if (weakest < 0) return REJECT;
      if (weakest >= RANK_COMMON) return 0;
      if (weakest >= RANK_CORE) return 1;
      return weakest >= 1 ? 2 : 3;
    }

    function buildPair(info, extra) {
      const p1 = [info.a, info.c];
      const p2 = [info.a2, info.c2];
      const w1 = info.a + info.c;
      const w2 = info.a2 + info.c2;
      const pair = {
        id: [w1, w2].sort().join('|'),
        parts: [p1, p2],
        words: [displayWord(p1), displayWord(p2)],
        // Images: always try the complete compound word first; if that
        // yields nothing, fall back to the second word component.
        queries: [w1.toLowerCase(), w2.toLowerCase()],
        fallbackQueries: [info.c.toLowerCase(), info.c2.toLowerCase()],
        source: 'generated',
        generator: extra.generator
      };
      if (extra.anchor) pair.anchor = extra.anchor;
      if (info.homophone) pair.homophone = true;
      return pair;
    }

    function reasonablePair(pair) {
      const w1 = pair.parts[0][0] + pair.parts[0][1];
      const w2 = pair.parts[1][0] + pair.parts[1][1];
      if (w1 === w2) return false;
      if (w1.length < 5 || w2.length < 5) return false;
      if (w1.length > 22 || w2.length > 22) return false;
      for (let k = 0; k < 2; k++) {
        for (let j = 0; j < 2; j++) {
          const part = pair.parts[k][j];
          if (!part || part.length > 13) return false;
        }
      }
      // Three identical letters in a row never look like a real word.
      if (/(.)\1\1/.test(w1) || /(.)\1\1/.test(w2)) return false;
      for (let i = 0; i < BLOCKED.length; i++) {
        if (w1.indexOf(BLOCKED[i]) !== -1 || w2.indexOf(BLOCKED[i]) !== -1) return false;
      }
      return true;
    }

    // ------------------------------------------------------------- anchors
    function pickAnchor() {
      let r = Math.random();
      let tier = 0;
      for (let t = 0; t < Math.min(tierCount, TIER_WEIGHTS.length); t++) {
        if (r < TIER_WEIGHTS[t]) { tier = t; break; }
        r -= TIER_WEIGHTS[t];
        tier = t;
      }
      const arr = tiers[tier] || tiers[0];
      if (!arr || !arr.length) return null;
      // Sorted best-first: bias toward the front of the tier.
      const idx = Math.min(arr.length - 1, Math.floor(Math.pow(Math.random(), 1.6) * arr.length));
      return arr[idx];
    }

    // ---------------------------------------------------------------- wild
    // Pick two phonetic rhyme groups that share at least two onsets and
    // combine them:
    //   W1 = o1+r1 + o2+r2,   W2 = o2+r1 + o1+r2
    // All four parts are real high-quality words; homophonic spellings are
    // selected automatically through the sound index.
    function pickWildPair() {
      if (wildGroups.length < 2) return null;
      for (let tries = 0; tries < 120; tries++) {
        const g1 = wildGroups[Math.floor(Math.random() * wildGroups.length)];
        const g2 = wildGroups[Math.floor(Math.random() * wildGroups.length)];
        if (g1 === g2) continue;
        const common = [];
        for (let i = 0; i < g1.onsets.length; i++) {
          if (g2.hi.has(g1.onsets[i])) common.push(g1.onsets[i]);
        }
        if (common.length < 2) continue;
        const i1 = Math.floor(Math.random() * common.length);
        let i2 = Math.floor(Math.random() * (common.length - 1));
        if (i2 >= i1) i2++;
        const o1 = common[i1];
        const o2 = common[i2];
        const pickOne = function (list) { return list[Math.floor(Math.random() * list.length)]; };
        const A = pickOne(g1.hi.get(o1));
        const A2 = pickOne(g1.hi.get(o2));
        const C = pickOne(g2.hi.get(o2));
        const C2 = pickOne(g2.hi.get(o1));
        if (!A || !A2 || !C || !C2) continue;
        const flip = Math.random() < 0.5;
        const info = {
          a: flip ? C.word : A.word,
          c: flip ? A.word : C.word,
          a2: flip ? C2.word : A2.word,
          c2: flip ? A2.word : C2.word,
          o1: flip ? o2 : o1,
          o2: flip ? o1 : o2,
          rank1: RANK_COMMON,
          rank2: RANK_COMMON,
          homophone: A.rem !== A2.rem || C.rem !== C2.rem
        };
        const pair = buildPair(info, { generator: 'wild' });
        if (reasonablePair(pair)) return { pair: pair, quality: 0 };
      }
      return null;
    }

    // ----------------------------------------------------------- candidates
    function makeCandidate(wild) {
      if (wild) return pickWildPair();
      const anchor = pickAnchor();
      if (!anchor) return null;
      const info = swapParts(anchor[0], anchor[1]);
      if (!info) return null;
      const pair = buildPair(info, { generator: 'anchor', anchor: anchor[0] + anchor[1] });
      if (!reasonablePair(pair)) return null;
      return { pair: pair, quality: qualityOf(info) };
    }

    function next(options) {
      options = options || {};
      const wild = options.wild === true || options.mode === MODE.WILD;
      for (let attempt = 0; attempt < 600; attempt++) {
        const cand = makeCandidate(wild);
        if (!cand || cand.quality > MAX_QUALITY) continue;
        if (recentSet.has(pairKey(cand.pair))) continue;
        remember(cand.pair);
        return cand.pair;
      }
      return null;
    }

    function pairForAnchor(A, C) {
      const a = String(A).toLowerCase();
      const c = String(C).toLowerCase();
      const info = swapParts(a, c);
      if (!info) return null;
      const quality = qualityOf(info);
      if (quality > MAX_QUALITY) return null;
      const pair = buildPair(info, { generator: 'anchor', anchor: a + c });
      if (!reasonablePair(pair)) return null;
      return { pair: pair, quality: quality };
    }

    function searchGenerated(query, limit) {
      const q = String(query || '').trim().toLowerCase();
      if (q.length < 2) return [];
      const qPhone = phoneticKey(q);
      const max = limit || 12;
      const good = [];
      const okay = [];
      const seen = new Set();
      let considered = 0;
      const MAX_SCAN = 6000;
      const scan = function (swapped) {
        for (let t = 0; t < tiers.length && good.length < max && considered < MAX_SCAN; t++) {
          const arr = tiers[t] || [];
          for (let i = 0; i < arr.length && good.length < max && considered < MAX_SCAN; i++) {
            const A = arr[i][0];
            const C = arr[i][1];
            if (!swapped) {
              if ((A + C).indexOf(q) === -1) continue;
            } else {
              const sa = splitOnset(A);
              const sc = splitOnset(C);
              if (sa[0] === sc[0]) continue;
              const naive = sc[0] + sa[1] + sa[0] + sc[1];
              const hit = naive.indexOf(q) !== -1 ||
                (qPhone.length >= 2 && phoneticKey(naive).indexOf(qPhone) !== -1);
              if (!hit) continue;
            }
            considered++;
            const info = swapParts(A, C);
            if (!info) continue;
            const qlt = qualityOf(info);
            if (qlt > MAX_QUALITY) continue;
            if (swapped) {
              // The phonetic pre-filter above is intentionally broad; make
              // sure the generated pair really contains the searched sound.
              const actual = info.a2 + info.c2;
              const hit = actual.indexOf(q) !== -1 ||
                (qPhone.length >= 2 && phoneticKey(actual).indexOf(qPhone) !== -1);
              if (!hit) continue;
            }
            const pair = buildPair(info, { generator: 'anchor', anchor: A + C });
            if (!reasonablePair(pair) || seen.has(pair.id)) continue;
            seen.add(pair.id);
            (qlt <= 1 ? good : okay).push(pair);
          }
        }
      };
      scan(false);
      if (good.length < max) scan(true);
      const out = good.slice(0, max);
      for (let i = 0; i < okay.length && out.length < max; i++) out.push(okay[i]);
      return out;
    }

    function stats() {
      return {
        groupCount: groupKeys.length,
        memberCount: memberCount,
        anchorCount: anchorCount,
        wildGroupCount: wildGroups.length,
        commonWords: commonWordCount,
        dictionaryWords: (dict.meta && dict.meta.dictionaryWords) || 0,
        coreWords: (dict.meta && dict.meta.coreWords) || 0,
        sourceCounts: (dict.meta && dict.meta.sourceCounts) || null
      };
    }

    return {
      next: next,
      searchGenerated: searchGenerated,
      stats: stats,
      _pairFromAnchor: pairForAnchor,
      MODE: MODE
    };
  }

  return {
    createGenerator: createGenerator,
    splitOnset: splitOnset,
    phoneticKey: phoneticKey,
    isSwapPair: isSwapPair,
    swapNotes: swapNotes,
    displayWord: displayWord,
    pairKey: pairKey,
    capitalize: capitalize,
    BLOCKED: BLOCKED,
    MODE: MODE
  };
});
