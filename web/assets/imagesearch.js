/*
 * Fastmerkel image search.
 *
 * Finds one fitting photo for a word - directly from the browser, no server
 * needed. Sources, in this order:
 *   1. German Wikipedia article with exactly that title (redirects are
 *      followed: "Baumring" -> "Jahresring"; disambiguation pages such as
 *      "Ring" are resolved through the first linked meaning with a picture)
 *   2. German Wikipedia article search, exact title only
 *   3. Wikimedia Commons file search, filename must contain the whole word
 *   4. Openverse (CC images), title or tag must contain the whole word
 *
 * The caller is expected to ask for the complete compound first ("planwagen")
 * and only then for its second component ("wagen").
 *
 * Content filter (safety.js, no AI): no picture is looked up for sensitive
 * words; articles, files and Openverse results whose categories, file names or
 * flags point to nudity, gore, medical shock images or politics are skipped.
 *
 * lookup(term) resolves to
 *   { u, p, a, by?, src }          an image
 *   null                           nothing suitable exists
 *   { none: true, transient: true } a source failed temporarily - do not cache
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./safety.js'));
  } else {
    root.FastmerkelImageSearch = factory(root.FastmerkelSafety);
  }
})(typeof self !== 'undefined' ? self : this, function (Safety) {
  'use strict';

  const WIKI = 'https://de.wikipedia.org/w/api.php';
  const COMMONS = 'https://commons.wikimedia.org/w/api.php';
  const OPENVERSE = 'https://api.openverse.org/v1/images/';
  const PHOTO_EXT = /\.(jpe?g|png|webp)$/i;
  // File names that are almost never a fitting photo for a noun.
  const NOISE = ['wappen', 'coat of arms', 'flagge', 'flag', 'logo', 'locator', 'location map', 'karte', 'map',
    'diagramm', 'diagram', 'schema', 'icon', 'signature', 'unterschrift', 'piktogramm', 'briefmarke', 'stamp',
    'cover', 'plakat', 'poster', 'screenshot', 'scan', 'banner', 'blason', 'escudo', 'symbol'];

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function acceptableThumb(width, height) {
    const w = Number(width) || 0;
    const h = Number(height) || 0;
    if (!w || !h) return true;
    const ratio = w / h;
    return w >= 160 && h >= 120 && ratio <= 2.8 && ratio >= 0.36;
  }

  function decodeHtmlText(value) {
    return String(value || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#0?39;|&apos;/g, "'")
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // "Ring (Schmuck)" -> "ring"
  function baseTitle(title) {
    return String(title || '')
      .replace(/_/g, ' ')
      .toLowerCase()
      .replace(/\s*\([^)]*\)\s*$/, '')
      .trim();
  }

  function isDisambiguation(page) {
    const pp = page && page.pageprops;
    return !!(pp && Object.prototype.hasOwnProperty.call(pp, 'disambiguation'));
  }

  // Position of the term as a whole word (not inside "Ringen"), or null.
  function findWholeWord(text, term) {
    const re = new RegExp('(^|[^a-zäöüß0-9])(' + escapeRegExp(term) + ')(?=[^a-zäöüß0-9]|$)', 'i');
    const m = re.exec(String(text || '').toLowerCase());
    if (!m) return null;
    const start = m.index + m[1].length;
    return { start: start, end: start + term.length };
  }

  function containsWholeWord(text, term) {
    return !!findWholeWord(text, term);
  }

  // Wikimedia only serves pre-rendered thumbnail widths (buckets). The card
  // needs much less than the old 960px thumb on most screens, so serve the
  // matching bucket and let srcset pick the right one.
  const THUMB_BUCKETS = [330, 500, 960, 1280];
  const CARD_PHOTO_SIZES = '(max-width: 620px) 210px, 400px';

  function wikiThumbInfo(value) {
    let parsed;
    try {
      parsed = new URL(String(value || ''));
    } catch (err) {
      return null;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'thumb.wikimedia.org' && host !== 'upload.wikimedia.org') return null;
    const path = parsed.pathname;
    const thumb = path.match(/^(.*\/)((?:[a-z0-9]+-)*?)(\d+)px-([^/]+)$/i);
    if (thumb) {
      return {
        kind: 'thumb',
        origin: parsed.origin,
        base: thumb[1],
        prefix: thumb[2],
        width: Number(thumb[3]),
        name: thumb[4]
      };
    }
    if (host === 'upload.wikimedia.org') {
      const original = path.match(/^(\/wikipedia\/[^/]+\/)([0-9a-f])\/([0-9a-f]{2})\/([^/]+)$/i);
      if (original) {
        return {
          kind: 'original',
          origin: parsed.origin,
          project: original[1],
          hashA: original[2],
          hashAB: original[3],
          name: original[4]
        };
      }
    }
    return null;
  }

  // Same Wikimedia thumbnail (or an original upload) at another bucket width.
  // Returns null for other hosts and for URLs that are not Wikimedia files.
  function thumbAtWidth(value, width) {
    const info = wikiThumbInfo(value);
    const w = Math.round(Number(width) || 0);
    if (!info || w < 1) return null;
    if (info.kind === 'thumb') {
      return info.origin + info.base + info.prefix + w + 'px-' + info.name;
    }
    return 'https://thumb.wikimedia.org' + info.project + 'thumb/' +
      info.hashA + '/' + info.hashAB + '/' + info.name + '/' + w + 'px-' + info.name;
  }

  // What the <img> should load for one image entry: a small valid candidate,
  // a srcset with the larger Wikimedia buckets for dense/high-DPR screens,
  // and retry candidates for the rare small original where a bucket is missing.
  function imagePlan(value) {
    const raw = String(value || '');
    const info = raw ? wikiThumbInfo(raw) : null;
    if (!info) return { src: raw, srcset: '', sizes: '', retry: raw ? [raw] : [] };
    if (info.kind === 'thumb') {
      if (!(info.width >= 500)) return { src: raw, srcset: '', sizes: '', retry: [raw] };
      const widths = THUMB_BUCKETS.filter(function (w) { return w < info.width; });
      if (widths.indexOf(info.width) === -1) widths.push(info.width);
      const src = thumbAtWidth(raw, 500) || raw;
      const srcset = widths.map(function (w) {
        return thumbAtWidth(raw, w) + ' ' + w + 'w';
      }).join(', ');
      const retry = [src];
      if (info.width >= 960 && raw !== src) retry.push(raw);
      return { src: src, srcset: srcset, sizes: CARD_PHOTO_SIZES, retry: retry };
    }
    const small = thumbAtWidth(raw, 330);
    const medium = thumbAtWidth(raw, 500);
    if (!small || !medium) return { src: raw, srcset: '', sizes: '', retry: [raw] };
    return {
      src: medium,
      srcset: small + ' 330w, ' + medium + ' 500w',
      sizes: CARD_PHOTO_SIZES,
      retry: [medium, raw]
    };
  }

  // How well does a Commons file name describe the term? 0 = unrelated.
  // Photos of a subject are named after it ("Heidekraut blossom.jpg"), so:
  //   - exactly the term                         -> best
  //   - the name starts with the term            -> good
  //   - the term appears in a short name         -> fair
  // A hyphen joined to a letter means a different compound ("Stiel-Eiche"),
  // and a long name with the term somewhere in it is usually about something
  // else (a monument, an event, a series ...).
  function commonsRelevance(fileTitle, term) {
    const name = String(fileTitle || '').replace(/^File:/i, '').replace(/_/g, ' ')
      .replace(/\.[a-z0-9]{2,5}$/i, '').toLowerCase().trim();
    const t = String(term || '').toLowerCase().trim();
    if (!t || !name) return 0;
    if (name === t) return 100;
    const hit = findWholeWord(name, t);
    if (!hit) return 0;
    const before = name.charAt(hit.start - 1);
    const after = name.charAt(hit.end);
    if ((after === '-' && /[a-zäöüß]/.test(name.charAt(hit.end + 1))) ||
        (before === '-' && /[a-zäöüß]/.test(name.charAt(hit.start - 2)))) return 0;
    if (hit.start === 0) return 60;
    const words = name.split(/[^a-zäöüß0-9]+/).filter(Boolean);
    return words.length <= 4 ? 40 : 0;
  }

  function isNoisyName(name, term) {
    const n = String(name || '').replace(/_/g, ' ').toLowerCase();
    const t = String(term || '').toLowerCase();
    for (let i = 0; i < NOISE.length; i++) {
      if (t.indexOf(NOISE[i]) !== -1) continue;
      if (containsWholeWord(n, NOISE[i])) return true;
    }
    return false;
  }

  // Conservative singular candidates, used only when the word itself has no
  // article at all ("Baumringe" -> "Baumring").
  function stemVariants(term) {
    const t = String(term || '').toLowerCase();
    if (t.length < 6 || /[^a-zäöüß]/.test(t)) return [];
    const out = [];
    if (t.endsWith('en')) out.push(t.slice(0, -1), t.slice(0, -2));
    else if (t.endsWith('er') || t.endsWith('es')) out.push(t.slice(0, -2));
    else if (t.endsWith('e') || t.endsWith('n') || t.endsWith('s')) out.push(t.slice(0, -1));
    return out.filter(function (v, i) { return v.length >= 4 && out.indexOf(v) === i; });
  }

  function create(options) {
    options = options || {};
    const fetchImpl = options.fetch || (typeof fetch === 'function' ? fetch.bind(typeof self !== 'undefined' ? self : globalThis) : null);
    const timeoutMs = options.timeoutMs || 12000;
    const maxParallel = options.maxParallel || 4;
    const retryDelay = typeof options.retryDelay === 'number' ? options.retryDelay : null;
    if (!fetchImpl) throw new Error('FastmerkelImageSearch: no fetch available');

    let running = 0;
    const waiting = [];
    function slot() {
      if (running < maxParallel) {
        running++;
        return Promise.resolve();
      }
      return new Promise(function (resolve) { waiting.push(resolve); });
    }
    function release() {
      running--;
      const next = waiting.shift();
      if (next) { running++; next(); }
    }

    function sleep(ms) {
      return new Promise(function (resolve) { setTimeout(resolve, ms); });
    }

    // One retry after a short pause when the server asks us to slow down.
    async function getJson(url) {
      let lastError = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        let pause = 0;
        await slot();
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs) : null;
        try {
          const res = await fetchImpl(url, ctrl ? { signal: ctrl.signal } : undefined);
          if (res.ok) {
            const data = await res.json();
            // MediaWiki reports overload ("cirrussearch-too-busy-error",
            // "ratelimited", "maxlag" ...) as HTTP 200 with an error object.
            if (data && data.error) {
              lastError = new Error('API: ' + (data.error.code || 'error'));
              lastError.status = /ratelimit/i.test(String(data.error.code)) ? 429 : 503;
              if (attempt === 0) {
                pause = retryDelay !== null ? retryDelay : 1500;
              } else {
                throw lastError;
              }
            } else {
              return data;
            }
          } else {
            lastError = new Error('HTTP ' + res.status);
            lastError.status = res.status;
            if ((res.status === 429 || res.status === 503) && attempt === 0) {
              const retryAfter = Number(res.headers && res.headers.get && res.headers.get('retry-after'));
              pause = retryDelay !== null
                ? retryDelay
                : Math.min(Math.max(retryAfter > 0 ? retryAfter * 1000 : 1500, 800), 4000);
            } else {
              throw lastError;
            }
          }
        } finally {
          if (timer) clearTimeout(timer);
          release();
        }
        if (pause) await sleep(pause);
      }
      throw lastError || new Error('request failed');
    }

    function wikiUrl(base, params) {
      const usp = new URLSearchParams(Object.assign({ format: 'json', formatversion: '2', origin: '*' }, params));
      return base + '?' + usp.toString();
    }

    function wikiEntry(page, term) {
      if (!page || 'missing' in page || 'invalid' in page) return null;
      if (isDisambiguation(page)) return null;
      const thumb = page.thumbnail || {};
      if (!thumb.source || !acceptableThumb(thumb.width, thumb.height)) return null;
      if (/\.(svg|pdf|tiff?|djvu)(\/|$|\?)/i.test(thumb.source)) return null;
      if (page.pageimage && isNoisyName(page.pageimage, term)) return null;
      // content filter: the picture's file name and the article's categories
      if (page.pageimage && Safety.isSensitiveMeta([page.pageimage])) return null;
      if (Array.isArray(page.categories) &&
          Safety.isSensitiveMeta(page.categories.map(function (c) { return c && c.title; }))) return null;
      const title = page.title || term;
      return {
        u: thumb.source,
        p: title,
        a: 'https://de.wikipedia.org/wiki/' + encodeURIComponent(String(title).replace(/ /g, '_')),
        src: 'wiki',
        file: page.pageimage || ''
      };
    }

    const PAGE_PARAMS = {
      action: 'query', prop: 'pageimages|pageprops|categories', piprop: 'thumbnail|name', pithumbsize: '500',
      clshow: '!hidden', cllimit: 'max'
    };

    // The picture file itself must not look sensitive either: ask Commons (or the
    // German Wikipedia for local files) for its categories. A failed request is
    // an error and bubbles up, so nothing doubtful is shown or cached.
    const fileVerdicts = new Map();
    async function fileIsSafe(fileName) {
      if (!fileName) return true;
      if (fileVerdicts.has(fileName)) return fileVerdicts.get(fileName);
      const title = 'File:' + String(fileName).replace(/_/g, ' ');
      const hosts = [COMMONS, WIKI];
      let safe = true;
      for (let i = 0; i < hosts.length; i++) {
        const data = await getJson(wikiUrl(hosts[i], {
          action: 'query', titles: title, prop: 'categories|imageinfo', iiprop: 'extmetadata', cllimit: 'max'
        }));
        const page = ((data.query && data.query.pages) || [])[0];
        if (!page || 'missing' in page) continue;
        const info = (page.imageinfo && page.imageinfo[0] && page.imageinfo[0].extmetadata) || {};
        const names = [fileName, info.ObjectName && info.ObjectName.value]
          .concat((page.categories || []).map(function (c) { return c && c.title; }));
        safe = !Safety.isSensitiveMeta(names);
        break;
      }
      fileVerdicts.set(fileName, safe);
      return safe;
    }

    async function approve(entry) {
      if (!entry) return null;
      if (entry.file && !(await fileIsSafe(entry.file))) return null;
      return { u: entry.u, p: entry.p, a: entry.a, src: entry.src };
    }

    // A disambiguation page ("Ring") has no picture of its own. Its lead
    // section lists the meanings, most common first - take the first
    // "Ring (...)" article that has a usable picture.
    async function viaDisambiguation(title, term) {
      const wanted = baseTitle(term);
      const data = await getJson(wikiUrl(WIKI, {
        action: 'query', redirects: '1', prop: 'revisions', rvprop: 'content',
        rvslots: 'main', rvsection: '0', titles: title
      }));
      const page = ((data.query && data.query.pages) || [])[0];
      if (!page || 'missing' in page) return null;
      const rev = page.revisions && page.revisions[0];
      const content = rev && rev.slots && rev.slots.main ? String(rev.slots.main.content || '') : '';
      const links = [];
      const seen = new Set();
      const re = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;
      let m;
      while ((m = re.exec(content)) !== null) {
        const link = m[1].trim();
        const key = link.toLowerCase();
        if (!link || seen.has(key) || baseTitle(link) !== wanted) continue;
        seen.add(key);
        links.push(link);
        if (links.length >= 12) break;
      }
      if (!links.length) return null;
      const data2 = await getJson(wikiUrl(WIKI, Object.assign({}, PAGE_PARAMS, { titles: links.join('|') })));
      const byTitle = new Map();
      ((data2.query && data2.query.pages) || []).forEach(function (pg) {
        if (pg && pg.title) byTitle.set(String(pg.title).toLowerCase(), pg);
      });
      for (let i = 0; i < links.length; i++) {
        const entry = wikiEntry(byTitle.get(links[i].toLowerCase()), term);
        if (!entry) continue;
        const approved = await approve(entry);
        if (approved) return approved;
      }
      return null;
    }

    // Step 1: exact title (plus plural/inflection variants if the word itself
    // has no article).
    async function stepTitle(term) {
      const candidates = [term].concat(stemVariants(term));
      const data = await getJson(wikiUrl(WIKI, Object.assign({}, PAGE_PARAMS, {
        redirects: '1', titles: candidates.join('|')
      })));
      const q = data.query || {};
      const pages = q.pages || [];
      const hop = new Map();
      (q.normalized || []).forEach(function (n) { hop.set(n.from, n.to); });
      const redirects = new Map();
      (q.redirects || []).forEach(function (r) { redirects.set(r.from, r.to); });
      const byTitle = new Map();
      pages.forEach(function (pg) { if (pg && pg.title) byTitle.set(pg.title, pg); });
      for (let i = 0; i < candidates.length; i++) {
        let title = hop.get(candidates[i]) || candidates[i];
        const guard = new Set();
        while (redirects.has(title) && !guard.has(title)) { guard.add(title); title = redirects.get(title); }
        const page = byTitle.get(title) || byTitle.get(title.charAt(0).toUpperCase() + title.slice(1));
        if (!page || 'missing' in page || 'invalid' in page) continue;
        // The word itself has an article: never fall back to a variant.
        if (isDisambiguation(page)) return viaDisambiguation(page.title, term);
        return approve(wikiEntry(page, term));
      }
      return null;
    }

    // Step 2: article search, accepted only if the article is the term itself.
    async function stepSearch(term) {
      const data = await getJson(wikiUrl(WIKI, Object.assign({}, PAGE_PARAMS, {
        generator: 'search', gsrsearch: term, gsrlimit: '8', gsrnamespace: '0'
      })));
      const pages = ((data.query && data.query.pages) || []).slice();
      pages.sort(function (a, b) { return (a.index || 99) - (b.index || 99); });
      for (let i = 0; i < pages.length; i++) {
        const pg = pages[i];
        if (isDisambiguation(pg)) continue;
        if (String(pg.title || '').toLowerCase() !== term) continue;
        const entry = wikiEntry(pg, term);
        if (!entry) continue;
        const approved = await approve(entry);
        if (approved) return approved;
      }
      return null;
    }

    // Step 3: Wikimedia Commons, whole-word file name match.
    async function stepCommons(term) {
      const data = await getJson(wikiUrl(COMMONS, {
        action: 'query', generator: 'search', gsrsearch: term, gsrnamespace: '6', gsrlimit: '15',
        prop: 'imageinfo', iiprop: 'url|extmetadata|size', iiurlwidth: '500'
      }));
      const ranked = [];
      ((data.query && data.query.pages) || []).forEach(function (pg) {
        const fileTitle = String(pg.title || '');
        if (!PHOTO_EXT.test(fileTitle)) return;
        const rel = commonsRelevance(fileTitle, term);
        if (!rel || isNoisyName(fileTitle, term)) return;
        const idx = typeof pg.index === 'number' ? pg.index : 99;
        ranked.push({ pg: pg, idx: idx, score: rel * 100 - idx });
      });
      ranked.sort(function (a, b) { return (b.score - a.score) || (a.idx - b.idx); });
      for (let i = 0; i < ranked.length; i++) {
        const pg = ranked[i].pg;
        const info = (pg.imageinfo && pg.imageinfo[0]) || {};
        const url = info.thumburl || info.url || '';
        if (!url || !acceptableThumb(info.thumbwidth || info.width, info.thumbheight || info.height)) continue;
        const meta = info.extmetadata || {};
        const fileName = String(pg.title || '').replace(/^File:/, '');
        // content filter: the file's own categories travel with the search result
        const categories = String((meta.Categories && meta.Categories.value) || '').split('|').filter(Boolean)
          .map(function (name) { return 'Category:' + name; });
        if (Safety.isSensitiveMeta([fileName, meta.ObjectName && meta.ObjectName.value].concat(categories))) continue;
        const artist = decodeHtmlText(meta.Artist && meta.Artist.value).slice(0, 120);
        const lic = decodeHtmlText(meta.LicenseShortName && meta.LicenseShortName.value);
        let by = [artist, lic].filter(Boolean).join(' · ');
        by = by ? by + ' · Wikimedia Commons' : 'Wikimedia Commons';
        return {
          u: url,
          p: fileName,
          a: info.descriptionurl || ('https://commons.wikimedia.org/wiki/' + encodeURIComponent(String(pg.title || '').replace(/ /g, '_'))),
          by: by,
          src: 'commons'
        };
      }
      return null;
    }

    // Step 4: Openverse, only results that really name the word. A best-effort
    // extra source: anonymous access is rate limited hard (and its error pages
    // carry no CORS headers), so after a failure it rests for ten minutes.
    let openverseRestUntil = 0;
    async function stepOpenverse(term) {
      if (Date.now() < openverseRestUntil) return null;
      let data;
      try {
        data = await getJson(OPENVERSE + '?' + new URLSearchParams({ q: term, page_size: '10' }).toString());
      } catch (err) {
        openverseRestUntil = Date.now() + 10 * 60 * 1000;
        throw err;
      }
      const items = Array.isArray(data.results) ? data.results : [];
      for (let i = 0; i < items.length; i++) {
        const it = items[i] || {};
        const img = it.thumbnail || it.url || '';
        if (!/^https?:\/\//i.test(img)) continue;
        if (/\.(svg|pdf|djvu|tiff?|webm|ogv|gif)(\?|$)/i.test(img)) continue;
        if (!acceptableThumb(it.width, it.height)) continue;
        const tags = Array.isArray(it.tags) ? it.tags.map(function (tg) { return tg && tg.name; }).filter(Boolean) : [];
        // content filter: Openverse's own mature / sensitivity flags and the tags
        if (it.mature === true) continue;
        if (Array.isArray(it.unstable__sensitivity) && it.unstable__sensitivity.length) continue;
        if (Safety.isSensitiveMeta([it.title].concat(tags))) continue;
        const named = containsWholeWord(it.title, term) || tags.some(function (name) { return String(name).toLowerCase() === term; });
        if (!named || isNoisyName(it.title, term)) continue;
        const licLabel = [it.license, it.license_version].filter(Boolean).join(' ').toUpperCase();
        const byParts = [it.creator ? String(it.creator).slice(0, 80) : '', licLabel, it.source || '', 'Openverse'].filter(Boolean);
        return {
          u: img,
          p: String(it.title || term).replace(/^File:\s*/i, '').slice(0, 110),
          a: it.foreign_landing_url || it.detail_url || 'https://openverse.org/',
          by: byParts.join(' · '),
          src: 'openverse'
        };
      }
      return null;
    }

    async function lookup(rawTerm) {
      const term = String(rawTerm || '').trim().toLowerCase().replace(/\s+/g, ' ');
      if (term.length < 2) return null;
      if (Safety.isSensitiveImageTerm(term)) return null;
      let transient = false;
      function failed(name, err, bonus) {
        if (!bonus) transient = true;
        if (options.onError) options.onError(name, term, err);
      }

      // The article title is the best answer; ask it first. If there is no
      // article (by far the common case for a long compound), the remaining
      // sources run side by side instead of one after another, but their
      // priority stays the same: article search, Commons, then Openverse.
      try {
        const found = await stepTitle(term);
        if (found) return found;
      } catch (err) {
        failed('Wikipedia-Titel', err, false);
        // Rate limited: do not hammer the remaining sources.
        if (err && err.status === 429) return { none: true, transient: true };
      }

      function run(name, step, bonus) {
        return step(term).then(
          function (entry) { return { entry: entry }; },
          function (err) { failed(name, err, bonus); return { error: err }; }
        );
      }
      const search = run('Wikipedia-Suche', stepSearch, false);
      const commons = run('Wikimedia Commons', stepCommons, false);
      const openverse = run('Openverse', stepOpenverse, true);
      const fromSearch = await search;
      if (fromSearch.entry) return fromSearch.entry;
      const fromCommons = await commons;
      if (fromCommons.entry) return fromCommons.entry;
      const fromOpenverse = await openverse;
      if (fromOpenverse.entry) return fromOpenverse.entry;
      return transient ? { none: true, transient: true } : null;
    }

    return { lookup: lookup };
  }

  return {
    create: create,
    baseTitle: baseTitle,
    commonsRelevance: commonsRelevance,
    stemVariants: stemVariants,
    acceptableThumb: acceptableThumb,
    isNoisyName: isNoisyName,
    containsWholeWord: containsWholeWord,
    thumbAtWidth: thumbAtWidth,
    imagePlan: imagePlan
  };
});
