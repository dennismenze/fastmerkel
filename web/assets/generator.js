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
 * Every pair produced here follows exactly this rule. Two modes:
 *   - anchor: W1 is a real compound word from the dictionary
 *             (window.FASTMERKEL_DICT.anchors), e.g. "hausmeister".
 *   - wild:   W1 is freely combined from two real words; both parts of
 *             W1 and of W2 are dictionary words.
 *
 * Preference when picking pairs:
 *   The swapped parts of W2 must also be real dictionary words, so both
 *   words of a pair are built only from real words (e.g. Fast + Merkel,
 *   not a made-up string). Pairs whose swapped parts are common words
 *   are preferred; pairs with rarer dictionary words are mixed in.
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
  const TIER_WEIGHTS = [0.46, 0.28, 0.13, 0.08, 0.05];
  const MODE = { ANCHOR: 'anchor', WILD: 'wild' };
  const BLOCKED = ['pimmel', 'fick', 'sex', 'huren', 'kack', 'piss', 'arsch', 'titten', 'nazi', 'hitler', 'fotze', 'muschi', 'bordell', 'swast', 'schwanz', 'vergewalt', 'missbrauch', 'mord', 'töten', 'kotzen', 'neger', 'zigeuner'];
  // Acceptance probability per quality class (only 0 and 1 are used):
  //   0 = both swapped parts are common words
  //   1 = both swapped parts are dictionary words (rarer forms)
  // Classes 2 and 3 (a swapped part is not a word) are never returned.
  const ACCEPT = [1, 0.15];
  const MAX_QUALITY = 1;

  function splitOnset(word) {
    const w = String(word).toLowerCase();
    if (w.startsWith('qu')) return ['qu', w.slice(2)];
    let i = 0;
    while (i < w.length && !VOWELS.has(w[i])) i++;
    return [w.slice(0, i), w.slice(i)];
  }

  function capitalize(word) {
    return word ? word[0].toUpperCase() + word.slice(1) : word;
  }

  function displayWord(parts) {
    return capitalize(parts[0].toLowerCase()) + parts[1].toLowerCase();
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

    // Parse rhyme groups and build compact lookup tables:
    //   rem -> { any: Map(onset -> word), hi: Map(onset -> word) }
    const lookups = new Map();
    let groupCount = 0;
    let memberCount = 0;
    Object.keys(dict.groups).forEach(function (rem) {
      const any = new Map();
      const hi = new Map();
      dict.groups[rem].forEach(function (encoded) {
        const isHi = encoded.endsWith('!');
        const raw = isHi ? encoded.slice(0, -1) : encoded;
        if (!raw) return;
        const low = raw.toLowerCase();
        const onset = splitOnset(low)[0];
        if (!any.has(onset)) any.set(onset, low);
        if (isHi && !hi.has(onset)) hi.set(onset, low);
        memberCount++;
      });
      if (any.size >= 2) {
        lookups.set(rem, { any: any, hi: hi });
        groupCount++;
      }
    });

    // Groups that contain at least two high-quality words of handy length.
    // Used for "Wilder Mix": two groups that share two onsets yield two
    // freely combined words whose four parts are all real words.
    const wildGroups = [];
    lookups.forEach(function (lk, rem) {
      if (rem.length < 2 || rem.length > 7) return;
      const hi = new Map();
      lk.hi.forEach(function (low, onset) {
        if (low.length >= 3 && low.length <= 11 && onset.length <= 4) hi.set(onset, low);
      });
      if (hi.size >= 2) {
        wildGroups.push({ rem: rem, hi: hi, onsets: Array.from(hi.keys()) });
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

    // 0 = not a dictionary word, 1 = dictionary word, 2 = common word ('!')
    function wordLevel(word) {
      const parts = splitOnset(word);
      const lk = lookups.get(parts[1]);
      if (!lk) return 0;
      if (lk.hi.has(parts[0])) return 2;
      if (lk.any.has(parts[0])) return 1;
      return 0;
    }

    // Apply the Fastmerkel rule: swap the onsets of A and C.
    // Returns null if nothing would change (identical onsets).
    function swapParts(A, C) {
      const sa = splitOnset(A);
      const sc = splitOnset(C);
      if (sa[0] === sc[0]) return null;
      const a2 = sc[0] + sa[1];
      const c2 = sa[0] + sc[1];
      if (!a2 || !c2) return null;
      return {
        a: A, c: C, a2: a2, c2: c2,
        o1: sa[0], o2: sc[0],
        level1: wordLevel(a2), level2: wordLevel(c2)
      };
    }

    function qualityOf(info) {
      const l1 = info.level1;
      const l2 = info.level2;
      if (l1 && l2) return (l1 === 2 && l2 === 2) ? 0 : 1;
      if (l1 || l2) return 2;
      return 3;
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
        queries: [info.c.toLowerCase(), info.c2.toLowerCase()],
        fallbackQueries: [info.a.toLowerCase(), info.a2.toLowerCase()],
        source: 'generated',
        generator: extra.generator
      };
      if (extra.anchor) pair.anchor = extra.anchor;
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
      const idx = Math.min(arr.length - 1, Math.floor(Math.pow(Math.random(), 1.9) * arr.length));
      return arr[idx];
    }

    // ---------------------------------------------------------------- wild
    // Pick two rhyme groups that share at least two onsets and combine them:
    //   W1 = o1+r1 + o2+r2,   W2 = o2+r1 + o1+r2
    // so all four parts are real high-quality words.
    function pickWildPair() {
      if (wildGroups.length < 2) return null;
      for (let tries = 0; tries < 80; tries++) {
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
        const A = g1.hi.get(o1);
        const A2 = g1.hi.get(o2);
        const C = g2.hi.get(o2);
        const C2 = g2.hi.get(o1);
        if (!A || !A2 || !C || !C2) continue;
        const flip = Math.random() < 0.5;
        const info = {
          a: flip ? C : A,
          c: flip ? A : C,
          a2: flip ? C2 : A2,
          c2: flip ? A2 : C2,
          o1: flip ? o2 : o1,
          o2: flip ? o1 : o2,
          level1: 2,
          level2: 2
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
      const maxAttempts = wild ? 300 : 400;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const cand = makeCandidate(wild);
        if (!cand || cand.quality > MAX_QUALITY) continue;
        if (recentSet.has(pairKey(cand.pair))) continue;
        if (cand.quality === 0 || Math.random() < ACCEPT[cand.quality]) {
          remember(cand.pair);
          return cand.pair;
        }
      }
      // Last resort: accept any valid pair of the allowed quality classes.
      for (let i = 0; i < 4000; i++) {
        const cand = makeCandidate(wild);
        if (cand && cand.quality <= MAX_QUALITY) {
          remember(cand.pair);
          return cand.pair;
        }
      }
      return null;
    }

    function pairForAnchor(A, C) {
      const info = swapParts(A, C);
      if (!info) return null;
      const quality = qualityOf(info);
      if (quality > MAX_QUALITY) return null;
      const pair = buildPair(info, { generator: 'anchor', anchor: A + C });
      if (!reasonablePair(pair)) return null;
      return { pair: pair, quality: quality };
    }

    function searchGenerated(query, limit) {
      const q = String(query || '').trim().toLowerCase();
      if (q.length < 2) return [];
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
              if ((sc[0] + sa[1] + sa[0] + sc[1]).indexOf(q) === -1) continue;
            }
            considered++;
            const info = swapParts(A, C);
            if (!info) continue;
            const qlt = qualityOf(info);
            if (qlt > MAX_QUALITY) continue;
            const pair = buildPair(info, { generator: 'anchor', anchor: A + C });
            if (!reasonablePair(pair) || seen.has(pair.id)) continue;
            seen.add(pair.id);
            (qlt === 0 ? good : okay).push(pair);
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
        groupCount: groupCount,
        memberCount: memberCount,
        anchorCount: anchorCount,
        wildGroupCount: wildGroups.length,
        dictionaryWords: (dict.meta && dict.meta.dictionaryWords) || 0,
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
    displayWord: displayWord,
    pairKey: pairKey,
    capitalize: capitalize,
    MODE: MODE
  };
});
