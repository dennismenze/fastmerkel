/* Fastmerkel – app logic (data, live images, cards, search, favorites) */
(function () {
  'use strict';

  // ------------------------------------------------------------ helpers
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
  const cap = (word) => (word ? word[0].toUpperCase() + word.slice(1) : word);
  const fmt = (n) => Number(n || 0).toLocaleString('de-DE');
  const { splitOnset, displayWord, swapNotes, isSwapPair } = window.FastmerkelGenerator;
  const Safety = window.FastmerkelSafety;
  const TABS = ['zufall', 'klassiker', 'community', 'favoriten'];

  const store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch (err) {
        return fallback;
      }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch (err) { /* ignore */ }
    }
  };

  const KEYS = {
    fav: 'fm_favorites_v2',
    reports: 'fm_reports_v1',
    img: 'fm_imgcache_v3',
    settings: 'fm_settings_v1',
    community: 'fm_community_v1',
    communityLiked: 'fm_community_liked_v1'
  };

  // ------------------------------------------------------------- data
  const DICT = window.FASTMERKEL_DICT || {};
  const RAW_DATA = window.FASTMERKEL_DATA || {};
  const BASE_IMAGES = window.FASTMERKEL_IMAGES || {};
  const GEN = window.FastmerkelGenerator.createGenerator(DICT);
  const GEN_STATS = GEN.stats();
  const curatedCount = RAW_DATA.curatedCount || 0;
  const curatedQueries = RAW_DATA.curated || [];
  const rawLines = String(RAW_DATA.raw || '').split('\n').filter(Boolean);

  function canonicalId(pair) {
    return pair.parts.map((p) => p[0] + p[1]).sort().join('|');
  }

  function makePair(parts, opts) {
    opts = opts || {};
    const p1 = [String(parts[0][0]).toLowerCase(), String(parts[0][1]).toLowerCase()];
    const p2 = [String(parts[1][0]).toLowerCase(), String(parts[1][1]).toLowerCase()];
    const source = opts.source || 'generated';
    // Curated classics may carry hand-picked image queries. For everything else
    // (generated, legacy list, community) the complete compound word is always
    // searched first; only if that has no image do we fall back to the second
    // word component.
    const queries = (source === 'classic' && Array.isArray(opts.queries) && opts.queries.length === 2)
      ? opts.queries.map((q) => String(q).toLowerCase())
      : [p1[0] + p1[1], p2[0] + p2[1]];
    const fallbackQueries = [p1[1], p2[1]];
    const pair = {
      parts: [p1, p2],
      words: [displayWord(p1), displayWord(p2)],
      queries,
      fallbackQueries,
      source
    };
    if (opts.generator) pair.generator = opts.generator;
    if (opts.swapMode) pair.swapMode = opts.swapMode;
    if (opts.anchor) pair.anchor = opts.anchor;
    pair.id = canonicalId(pair);
    return pair;
  }

  function normalizeGenerated(genPair) {
    if (!genPair) return null;
    return makePair(genPair.parts, {
      queries: genPair.queries,
      source: genPair.source || 'generated',
      generator: genPair.generator,
      swapMode: genPair.swapMode,
      anchor: genPair.anchor
    });
  }

  function parseLegacyLine(line) {
    const p = String(line).split(',');
    if (p.length !== 4) return null;
    return makePair([[p[0], p[1]], [p[2], p[3]]], { source: 'legacy' });
  }

  const classicsAll = [];
  for (let i = 0; i < curatedCount && i < rawLines.length; i++) {
    const p = rawLines[i].split(',');
    if (p.length !== 4) continue;
    const cq = curatedQueries[i] || {};
    classicsAll.push(makePair([[p[0], p[1]], [p[2], p[3]]], {
      source: 'classic',
      queries: [cq.q1 || p[1], cq.q2 || p[3]]
    }));
  }
  // The content filter applies to the curated classics as well.
  const classics = classicsAll.filter((pair) => !Safety.isBlockedPair(pair.parts));
  const legacyLines = rawLines.slice(Math.min(curatedCount, rawLines.length));
  const legacyCount = legacyLines.length;
  let legacyLower = null;

  // -------------------------------------------------------- favorites
  // Favorites that the content filter blocks are not shown, but they stay in the
  // browser's storage untouched (they would come back if the lists were relaxed).
  let hiddenFavorites = [];

  function loadFavorites() {
    const stored = store.get(KEYS.fav, []);
    const out = [];
    const seen = new Set();
    hiddenFavorites = [];
    if (!Array.isArray(stored)) return out;
    stored.forEach((item) => {
      if (!item || !Array.isArray(item.parts) || item.parts.length !== 2) return;
      try {
        const pair = makePair(item.parts, item);
        if (seen.has(pair.id)) return;
        seen.add(pair.id);
        if (Safety.isBlockedPair(pair.parts)) {
          hiddenFavorites.push(item);
          return;
        }
        pair.savedAt = item.savedAt || Date.now();
        out.push(pair);
      } catch (err) { /* skip broken entry */ }
    });
    return out;
  }

  const settings = store.get(KEYS.settings, {}) || {};
  const state = {
    tab: 'zufall',
    pair: null,
    classicIndex: 0,
    favIndex: 0,
    favorites: loadFavorites(),
    wild: settings.wild === true,
    share: settings.share !== false,
    shareNoticeSeen: settings.shareNoticeSeen === true,
    communitySort: 'likes',
    communityBusy: false,
    searchOpen: false,
    query: '',
    searchResults: [],
    renderedPair: null,
    cardsKey: null,
    modalKind: null,
    lastFocus: null
  };

  function persistFavorites() {
    store.set(KEYS.fav, state.favorites.map((f) => ({
      parts: f.parts,
      queries: f.queries,
      source: f.source,
      generator: f.generator,
      swapMode: f.swapMode,
      anchor: f.anchor,
      savedAt: f.savedAt
    })).concat(hiddenFavorites));
  }

  function saveSettings() {
    store.set(KEYS.settings, { wild: state.wild, share: state.share, shareNoticeSeen: state.shareNoticeSeen });
  }

  // --------------------------------------------------------- community
  // The shared list lives in Supabase (schema + RPCs in supabase/community.sql).
  // Fill in the project URL and the public anon key after creating the project;
  // both are safe to commit, the anon key only grants the two community RPCs.
  const COMMUNITY_SUPABASE = {
    url: 'https://wmrvecvebydvubuppguy.supabase.co',
    key: 'sb_publishable_SpUJKq2Is04-6jVqUgOM3w_lIdgsmPa'
  };
  const COMMUNITY = window.FastmerkelCommunity.createCommunity({
    transport: window.FastmerkelCommunity.supabaseTransport(COMMUNITY_SUPABASE),
    storage: store,
    isValid: isSwapPair,
    isBlocked: Safety.isBlockedPair
  });
  let communityNoticeShown = false;

  function communityVote(pairs, delta) {
    const list = (Array.isArray(pairs) ? pairs : [pairs]).filter((p) => isSwapPair(p.parts));
    if (!list.length) return Promise.resolve(null);
    const request = COMMUNITY.voteMany(list.map((p) => p.parts), delta);
    if (state.tab === 'community') renderCommunity();
    return request.then((status) => {
      if (!status.ok && status.pending && !communityNoticeShown) {
        communityNoticeShown = true;
        toast('Community gerade nicht erreichbar – deine Stimme wird später gesendet.');
      }
      if (state.tab === 'community') renderCommunity();
      return status;
    });
  }

  // ----------------------------------------------------- image service
  function normalizeTerm(term) {
    return String(term || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function sanitizeEntry(entry) {
    if (!entry || !entry.u) return null;
    const u = String(entry.u);
    if (!/^https?:\/\//i.test(u)) return null;
    if (u.toLowerCase().split('?')[0].endsWith('.svg')) return null;
    const out = {
      u,
      p: String(entry.p || ''),
      a: String(entry.a || ''),
      by: entry.by ? String(entry.by) : ''
    };
    out.src = entry.src || (out.a.indexOf('commons.wikimedia.org') !== -1 ? 'commons' : 'wiki');
    return out;
  }

  const searcher = window.FastmerkelImageSearch.create({
    onError: (step, term, err) => console.warn('[Fastmerkel] Bildsuche (' + step + ') für „' + term + '“:', err && err.message ? err.message : err)
  });

  const imagePlans = new Map();
  function planFor(entry) {
    const url = entry && entry.u ? String(entry.u) : '';
    if (imagePlans.has(url)) return imagePlans.get(url);
    const plan = window.FastmerkelImageSearch.imagePlan(url);
    if (imagePlans.size > 600) imagePlans.clear();
    imagePlans.set(url, plan);
    return plan;
  }

  // Pictures found by earlier versions were not checked by the content filter.
  try { localStorage.removeItem('fm_imgcache_v1'); localStorage.removeItem('fm_imgcache_v2'); } catch (err) { /* ignore */ }

  const diskImg = (function () {
    const raw = store.get(KEYS.img, {});
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  })();
  let diskSaveTimer = null;

  function pruneDiskImg() {
    const keys = Object.keys(diskImg);
    if (keys.length <= 480) return;
    keys.sort((a, b) => ((diskImg[a] && diskImg[a].t) || 0) - ((diskImg[b] && diskImg[b].t) || 0));
    const drop = keys.length - 420;
    for (let i = 0; i < drop; i++) delete diskImg[keys[i]];
  }

  function queueDiskSave() {
    clearTimeout(diskSaveTimer);
    diskSaveTimer = setTimeout(() => store.set(KEYS.img, diskImg), 250);
  }

  function localFresh(item) {
    if (!item) return false;
    const age = Date.now() - (item.t || 0);
    return item.e ? age < 30 * 864e5 : age < 3 * 864e5;
  }

  const ImageService = {
    memory: new Map(),
    pending: new Map(),

    peek(term) {
      term = normalizeTerm(term);
      if (!term) return null;
      if (Safety.isSensitiveImageTerm(term)) return null;
      if (BASE_IMAGES[term]) return BASE_IMAGES[term];
      if (this.memory.has(term)) return this.memory.get(term);
      const item = diskImg[term];
      if (item && localFresh(item)) {
        const entry = item.e ? sanitizeEntry(item.e) : null;
        this.memory.set(term, entry);
        return entry;
      }
      return undefined;
    },

    lookup(term) {
      term = normalizeTerm(term);
      if (!term) return Promise.resolve(null);
      const known = this.peek(term);
      if (known !== undefined) return Promise.resolve(known);
      if (this.pending.has(term)) return this.pending.get(term);
      const promise = this._resolve(term).then((raw) => {
        this.pending.delete(term);
        if (raw && raw.transient) return null;
        const entry = raw && raw.u ? sanitizeEntry(raw) : null;
        this.memory.set(term, entry);
        diskImg[term] = { e: entry, t: Date.now() };
        pruneDiskImg();
        queueDiskSave();
        return entry;
      }).catch((err) => {
        this.pending.delete(term);
        console.warn('[Fastmerkel] Bildsuche fehlgeschlagen:', term, err);
        return null;
      });
      this.pending.set(term, promise);
      return promise;
    },

    // A temporary failure (rate limit, offline) gets one more try shortly after.
    async _resolve(term) {
      let raw = await searcher.lookup(term);
      if (raw && raw.transient) {
        await new Promise((resolve) => setTimeout(resolve, 2500));
        raw = await searcher.lookup(term);
      }
      return raw;
    }
  };

  // --------------------------------------------------------------- icons
  const ICON = {
    shuffle: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 3h5v5"/><path d="M4 20 21 3"/><path d="M21 16v5h-5"/><path d="m15 15 6 6"/><path d="m4 4 5 5"/></svg>',
    heart: function (filled) {
      return filled
        ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M12 21.2 4.4 13.9a5.6 5.6 0 0 1 0-7.9 5.5 5.5 0 0 1 7.6-.2 5.5 5.5 0 0 1 7.6.2 5.6 5.6 0 0 1 0 7.9L12 21.2Z"/></svg>'
        : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20.5 4.8 13.6a5.2 5.2 0 0 1 0-7.4 5.1 5.1 0 0 1 7.2-.1 5.1 5.1 0 0 1 7.2.1 5.2 5.2 0 0 1 0 7.4L12 20.5Z"/></svg>';
    },
    flag: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/></svg>'
  };

  // -------------------------------------------------------------- cards
  function renderPart(comp, key, isWordStart) {
    const parts = splitOnset(comp);
    let onText = parts[0];
    let restText = parts[1];
    if (isWordStart) {
      if (onText) onText = cap(onText);
      else restText = cap(restText);
    }
    const onsetHtml = onText ? '<span class="onset onset-' + key + '">' + esc(onText) + '</span>' : '';
    return '<span class="part part-' + key + '">' + onsetHtml + esc(restText) + '</span>';
  }

  function wordHtml(parts) {
    return renderPart(parts[0], 'a', true) + renderPart(parts[1], 'b', false);
  }

  function componentHtml(comp, key) {
    const parts = splitOnset(comp);
    const onText = parts[0] ? cap(parts[0]) : '';
    const restText = parts[0] ? parts[1] : cap(parts[1]);
    return '<span class="fpart"><span class="onset onset-' + key + '">' + esc(onText) + '</span>' + esc(restText) + '</span>';
  }

  function onsetChip(comp, key) {
    const onset = splitOnset(comp)[0];
    if (!onset) return '<span class="chip chip-empty">∅</span>';
    return '<span class="chip"><span class="onset onset-' + key + '">' + esc(cap(onset)) + '</span></span>';
  }

  const cardEls = [0, 1].map((idx) => {
    const slot = $('.card-slot[data-card="' + idx + '"]');
    const card = $('[data-flip]', slot);
    return {
      idx,
      slot,
      card,
      tilt: $('[data-tilt]', slot),
      img: $('.card-img', slot),
      word: $('.card-word', slot),
      creditMini: $('.card-credit-mini', slot),
      fallback: $('.card-fallback', slot),
      monoA: $('.mono-a', slot),
      monoB: $('.mono-b', slot),
      backPair: $('.back-pair', slot),
      formula: $('.back-formula', slot),
      swap: $('.back-swap', slot),
      creditBody: $('.credit-body', slot),
      token: 0
    };
  });

  function setupTilt() {
    if (!window.matchMedia) return;
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    cardEls.forEach((c) => {
      c.slot.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'touch') return;
        const rect = c.slot.getBoundingClientRect();
        const px = (e.clientX - rect.left) / rect.width - 0.5;
        const py = (e.clientY - rect.top) / rect.height - 0.5;
        const ry = Math.max(-10, Math.min(10, px * 14));
        const rx = Math.max(-8, Math.min(8, -py * 12));
        c.tilt.style.setProperty('--ry', ry.toFixed(2) + 'deg');
        c.tilt.style.setProperty('--rx', rx.toFixed(2) + 'deg');
      });
      c.slot.addEventListener('pointerleave', () => {
        c.tilt.style.setProperty('--rx', '0deg');
        c.tilt.style.setProperty('--ry', '0deg');
      });
    });
  }

  function initCards() {
    cardEls.forEach((c) => {
      // A finished animation would start over every time the view is hidden and
      // shown again (other tab and back), so the class is removed once it is done.
      c.slot.addEventListener('animationend', (e) => {
        if (e.target === c.slot && e.animationName === 'dealIn') c.slot.classList.remove('is-dealing');
      });
      c.card.addEventListener('click', (e) => {
        if (e.target.closest && e.target.closest('a')) return;
        toggleFlip(c.idx);
      });
      c.card.addEventListener('keydown', (e) => {
        if (e.target !== c.card) return;
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          toggleFlip(c.idx);
        }
      });
    });
    setupTilt();
  }

  function toggleFlip(idx, force) {
    const c = cardEls[idx];
    if (!c) return;
    const next = force !== undefined ? !!force : !c.card.classList.contains('is-flipped');
    c.card.classList.toggle('is-flipped', next);
    c.card.setAttribute('aria-pressed', next ? 'true' : 'false');
    c.card.setAttribute('aria-label', (idx === 0 ? 'Erste' : 'Zweite') + ' Karte ' + (next ? 'zurückdrehen' : 'umdrehen'));
  }

  function resetFlipInstant(card) {
    if (!card.classList.contains('is-flipped')) return;
    card.classList.add('no-transition');
    card.classList.remove('is-flipped');
    void card.offsetWidth;
    card.classList.remove('no-transition');
  }

  function onsetText(comp) {
    const onset = splitOnset(comp)[0];
    return onset ? cap(onset) : '∅';
  }

  function renderMeta(pair, context) {
    const el = $('#pairMeta');
    const onsets = [onsetText(pair.parts[0][0]), onsetText(pair.parts[0][1])];
    const swapHtml = 'Anfangslaute <b>' + esc(onsets[0]) + '</b> ⇄ <b>' + esc(onsets[1]) + '</b> getauscht';
    let html = '';
    if (context.kind === 'classic') {
      html = '<span class="meta-kicker">Klassiker</span><span>Nr. ' + (state.classicIndex + 1) + ' von ' + classics.length + '</span>';
    } else if (context.kind === 'favorite') {
      html = '<span class="meta-kicker">Favorit</span><span>' + (state.favIndex + 1) + ' von ' + state.favorites.length + '</span>' +
        (pair.source === 'classic' ? '<span>· Klassiker</span>' : '');
    } else if (pair.source === 'community') {
      html = '<span class="meta-kicker">Community</span><span>aus der geteilten Merk-Liste</span>';
    } else if (pair.source === 'legacy') {
      html = '<span class="meta-kicker">Zufall</span><span>Paar aus der alten Fastmerkel-Liste</span>';
    } else if (pair.generator === 'wild') {
      html = '<span class="meta-kicker">Wilder Mix</span><span>zwei Wörter frei kombiniert · ' + swapHtml + '</span>';
    } else if (pair.generator === 'anchor' && pair.anchor) {
      html = '<span class="meta-kicker">Zufall</span><span>Fastmerkel aus <b>' + esc(cap(pair.anchor)) + '</b> · ' + swapHtml + '</span>';
    } else {
      html = '<span class="meta-kicker">Zufall</span><span>dynamisch generiert · ' + swapHtml + '</span>';
    }
    const notes = swapNotes(pair.parts) || [];
    if (notes.length) {
      html += '<span class="meta-sound" title="Gleicher Klang, andere Schreibweise: Bei Fastmerkel zählt, wie es klingt.">lautgleich: ' +
        notes.map((n) => '„' + esc(cap(n[0])) + '“ → „' + esc(cap(n[1])) + '“').join(', ') + '</span>';
    }
    el.innerHTML = html;
  }

  // ------------------------------------------------------------- images
  function inferSrc(entry) {
    if (entry.src) return entry.src;
    return String(entry.a || '').indexOf('commons.wikimedia.org') !== -1 ? 'commons' : 'wiki';
  }

  function setPhotoState(c, stateName) {
    c.card.classList.remove('is-loading', 'is-image-ready', 'is-placeholder');
    c.card.classList.add('is-' + stateName);
  }

  function hashHue(text) {
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
    return h % 360;
  }

  function sourceLabel(entry) {
    const src = inferSrc(entry);
    if (src === 'commons') return 'Wikimedia Commons';
    if (src === 'openverse') return 'Openverse';
    return 'Wikipedia';
  }

  function setCredit(c, entry, term) {
    const src = inferSrc(entry);
    const label = sourceLabel(entry);
    const short = 'Foto: ' + (entry.p || term) + ' · ' + label;
    c.creditMini.textContent = short;
    c.creditMini.title = short;
    const link = entry.a
      ? ' <a class="credit-link" href="' + esc(entry.a) + '" target="_blank" rel="noopener noreferrer">Quelle öffnen ↗</a>'
      : '';
    const by = entry.by
      ? '<div class="credit-by">' + esc(entry.by) + '</div>'
      : '<div class="credit-by">' + (src === 'commons' ? 'Wikimedia Commons' : src === 'openverse' ? 'Openverse' : 'Wikipedia-Artikel') + '</div>';
    c.creditBody.innerHTML = '<div class="credit-title">' + esc(entry.p || term) + '</div>' + by +
      '<div class="credit-links">' + link + '</div>';
  }

  function resetCardPhoto(c, pair, idx) {
    c.token++;
    c.img.onload = null;
    c.img.onerror = null;
    c.img.removeAttribute('src');
    c.img.removeAttribute('srcset');
    c.img.removeAttribute('sizes');
    c.img.alt = '';
    setPhotoState(c, 'loading');
    c.creditMini.textContent = 'Bild wird gesucht …';
    c.creditMini.title = '';
    c.creditBody.innerHTML = '<span class="credit-loading">Bild wird gesucht …</span>';
    const parts = pair.parts[idx];
    c.monoA.textContent = cap(parts[0][0] || '');
    c.monoB.textContent = cap(parts[1][0] || '');
    c.fallback.style.setProperty('--ph-hue', String(hashHue(pair.words[idx])));
  }

  // Recently shown pictures stay in memory, so going back to a pair (another
  // tab, Klassiker, Favoriten ...) shows them at once instead of loading again.
  const keepAlive = new Map();
  function holdImage(url) {
    if (!url) return;
    if (keepAlive.has(url)) {
      const img = keepAlive.get(url);
      keepAlive.delete(url);
      keepAlive.set(url, img);
      return;
    }
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    keepAlive.set(url, img);
    while (keepAlive.size > 40) keepAlive.delete(keepAlive.keys().next().value);
  }

  function applyImagePlan(img, plan) {
    img.removeAttribute('srcset');
    img.removeAttribute('sizes');
    if (plan.srcset && plan.sizes) {
      img.srcset = plan.srcset;
      img.sizes = plan.sizes;
    }
    if (img.getAttribute('src') !== plan.src) img.src = plan.src;
  }

  // A failed candidate (e.g. a file without that thumbnail bucket) tries the
  // next larger Wikimedia version once before the picture counts as broken.
  function useImageFallback(c, img, token, plan, state) {
    if (c.token !== token) return false;
    const current = img.currentSrc || img.src || '';
    state.tried.add(current);
    let next = null;
    while (state.attempt < plan.retry.length) {
      const cand = plan.retry[state.attempt++];
      if (cand && !state.tried.has(cand)) { next = cand; break; }
    }
    if (!next) return false;
    state.tried.add(next);
    img.removeAttribute('srcset');
    img.removeAttribute('sizes');
    img.src = next;
    return true;
  }

  function showImage(c, entry, term, onFail) {
    const token = c.token;
    const plan = planFor(entry);
    const retry = { attempt: 0, tried: new Set() };
    setPhotoState(c, 'loading');
    setCredit(c, entry, term);
    c.img.onload = function () {
      if (c.token !== token) return;
      setPhotoState(c, 'image-ready');
      holdImage(c.img.currentSrc || plan.src);
    };
    c.img.onerror = function () {
      if (c.token !== token) return;
      if (useImageFallback(c, c.img, token, plan, retry)) return;
      c.img.onerror = null;
      onFail();
    };
    c.img.alt = 'Bild zu ' + (entry.p || term);
    applyImagePlan(c.img, plan);
  }

  // The picture is already known (and usually in memory): no loading overlay,
  // no fade-in - the card simply shows it.
  function showCachedImage(c, entry, term, onFail) {
    const token = c.token;
    const plan = planFor(entry);
    const retry = { attempt: 0, tried: new Set() };
    setCredit(c, entry, term);
    c.img.alt = 'Bild zu ' + (entry.p || term);
    c.img.onload = function () {
      if (c.token !== token) return;
      setPhotoState(c, 'image-ready');
      holdImage(c.img.currentSrc || plan.src);
    };
    c.img.onerror = function () {
      if (c.token !== token) return;
      if (useImageFallback(c, c.img, token, plan, retry)) return;
      c.img.onerror = null;
      onFail();
    };
    applyImagePlan(c.img, plan);
    if (c.img.complete && c.img.naturalWidth > 0) {
      c.card.classList.add('no-fade');
      setPhotoState(c, 'image-ready');
      holdImage(c.img.currentSrc || plan.src);
      requestAnimationFrame(() => requestAnimationFrame(() => c.card.classList.remove('no-fade')));
    } else {
      setPhotoState(c, 'loading');
    }
  }

  // Answer from the caches only: which picture can be shown right now?
  function cachedMedia(primary, fallback) {
    const first = ImageService.peek(primary);
    if (first) return { entry: first, term: primary, allowFallback: true };
    if (first === null && fallback && fallback !== primary) {
      const second = ImageService.peek(fallback);
      if (second) return { entry: second, term: fallback, allowFallback: false };
    }
    return null;
  }

  function resolveCardMedia(c, pair, idx) {
    const primary = normalizeTerm(pair.queries[idx]);
    const fallback = normalizeTerm(pair.fallbackQueries[idx]);
    const cached = cachedMedia(primary, fallback);
    if (cached) {
      c.token++;
      c.img.onload = null;
      c.img.onerror = null;
      const parts = pair.parts[idx];
      c.monoA.textContent = cap(parts[0][0] || '');
      c.monoB.textContent = cap(parts[1][0] || '');
      c.fallback.style.setProperty('--ph-hue', String(hashHue(pair.words[idx])));
    } else {
      resetCardPhoto(c, pair, idx);
    }
    const token = c.token;
    const stale = () => c.token !== token;
    const place = () => {
      if (stale()) return;
      setPhotoState(c, 'placeholder');
      c.creditMini.textContent = 'Kein Bild · Platzhalter';
      c.creditMini.title = 'Für dieses Wort wurde kein Bild gefunden.';
      c.creditBody.textContent = 'Kein Bild gefunden – das Motiv wird typografisch dargestellt.';
    };
    const tryShow = (entry, term, allowFallback, quiet) => {
      if (stale()) return;
      (quiet ? showCachedImage : showImage)(c, entry, term, () => {
        if (stale()) return;
        if (allowFallback && fallback && fallback !== term) {
          ImageService.lookup(fallback).then((fb) => {
            if (stale()) return;
            if (fb) tryShow(fb, fallback, false, false);
            else place();
          });
        } else {
          place();
        }
      });
    };
    if (cached) { tryShow(cached.entry, cached.term, cached.allowFallback, true); return; }
    const known = ImageService.peek(primary);
    if (known === null) {
      if (fallback && fallback !== primary) {
        ImageService.lookup(fallback).then((fb) => {
          if (stale()) return;
          if (fb) tryShow(fb, fallback, false, false); else place();
        });
      } else {
        place();
      }
      return;
    }
    const fallbackPromise = fallback && fallback !== primary && ImageService.peek(fallback) === undefined
      ? ImageService.lookup(fallback)
      : null;
    ImageService.lookup(primary).then((entry) => {
      if (stale()) return;
      if (entry) { tryShow(entry, primary, true, false); return; }
      if (fallback && fallback !== primary) {
        return (fallbackPromise || ImageService.lookup(fallback)).then((fb) => {
          if (stale()) return;
          if (fb) tryShow(fb, fallback, false, false); else place();
        });
      }
      place();
    });
  }

  // ------------------------------------------------------- pair rendering
  // What the two cards show: the words and which pictures are asked for.
  function displayKey(pair) {
    return pair.id + '#' + pair.queries.join('~');
  }

  function renderPair(pair, context) {
    if (!pair) return;
    context = context || {};
    state.renderedPair = pair;
    renderMeta(pair, context);
    // Back from another tab (Community, search ...) the cards still show this very
    // pair: keep them exactly as they are - pictures, flip state, no new deal.
    if (state.cardsKey === displayKey(pair)) {
      renderControls();
      updateFavCount();
      return;
    }
    state.cardsKey = displayKey(pair);
    const maxLen = Math.max(pair.words[0].length, pair.words[1].length);
    const lenClass = maxLen <= 11 ? 'len-s' : maxLen <= 15 ? 'len-m' : maxLen <= 19 ? 'len-l' : 'len-xl';
    for (let i = 0; i < 2; i++) {
      const c = cardEls[i];
      const parts = pair.parts[i];
      resetFlipInstant(c.card);
      c.card.setAttribute('aria-pressed', 'false');
      c.card.setAttribute('aria-label', (i === 0 ? 'Erste' : 'Zweite') + ' Karte umdrehen');
      c.card.classList.remove('len-s', 'len-m', 'len-l', 'len-xl');
      c.card.classList.add(lenClass);
      c.word.innerHTML = wordHtml(parts);
      c.word.title = pair.words[i];
      c.backPair.innerHTML = wordHtml(pair.parts[0]) + '<span class="pair-arrow">↔</span>' + wordHtml(pair.parts[1]);
      c.formula.innerHTML = componentHtml(parts[0], 'a') + '<span class="formula-plus">+</span>' + componentHtml(parts[1], 'b');
      c.swap.innerHTML = '<span class="swap-prefix">Anfangslaute getauscht:</span>' +
        '<span class="swap-group">' + onsetChip(parts[0], 'a') + '<span class="swap-arrow">⇄</span>' + onsetChip(parts[1], 'b') + '</span>';
      c.slot.classList.remove('is-dealing');
      void c.slot.offsetWidth;
      c.slot.classList.add('is-dealing');
      resolveCardMedia(c, pair, i);
    }
    renderControls();
    updateFavCount();
  }

  // ------------------------------------------------------------ controls
  function isCurrentFavorite() {
    const pair = state.renderedPair;
    if (!pair) return false;
    return state.favorites.some((f) => f.id === pair.id);
  }

  function updateFavCount() {
    const count = state.favorites.length;
    const el = $('#favCount');
    if (!el) return;
    el.textContent = String(count);
    el.hidden = count === 0;
  }

  function renderModeBar() {
    const bar = $('#modeBar');
    if (!bar) return;
    const show = state.tab === 'zufall' && !state.searchOpen;
    bar.hidden = !show;
    if (!show) {
      bar.innerHTML = '';
      return;
    }
    bar.innerHTML = '<span class="mode-label">Modus</span>' +
      '<label class="switch" title="Zwei Wörter frei kombinieren und die Anfangslaute tauschen"><input type="checkbox" data-action="wild"' + (state.wild ? ' checked' : '') + '>' +
      '<span class="switch-track"><span class="switch-thumb"></span></span><span class="switch-label">Wilder Mix</span></label>' +
      '<span class="mode-desc">' + (state.wild ? 'zwei Wörter frei kombiniert' : 'echtes Kompositum aus dem Wörterbuch') + '</span>';
  }

  function renderControls() {
    const el = $('#controls');
    if (!el) return;
    const tab = state.tab;
    const liked = isCurrentFavorite();
    const likeLabel = tab === 'favoriten' ? 'Entfernen' : (liked ? 'Gemerkt' : 'Merken');
    const likeBtn = '<button class="btn-ghost btn-like' + (liked ? ' is-liked' : '') + '" type="button" data-action="like" aria-pressed="' + (liked ? 'true' : 'false') + '" title="Als Favorit merken (Taste L)">' +
      ICON.heart(liked) + '<span>' + likeLabel + '</span></button>';
    const reportBtn = '<button class="btn-ghost" type="button" data-action="report" title="Paar melden (Taste M)">' +
      ICON.flag + '<span>Melden</span></button>';
    let html = '';
    if (tab === 'zufall') {
      html = '<button class="btn-primary" type="button" data-action="new" title="Neues Paar (Leertaste)">' +
        ICON.shuffle + '<span>Neues Paar</span><kbd>Leertaste</kbd></button>' +
        likeBtn + reportBtn;
    } else if (tab === 'klassiker') {
      html = '<div class="nav-group">' +
        '<button class="btn-round" type="button" data-action="prev" aria-label="Vorheriger Klassiker" title="Vorheriger (←)">‹</button>' +
        '<span class="nav-count">Klassiker <b>' + (state.classicIndex + 1) + '</b> / ' + classics.length + '</span>' +
        '<button class="btn-round" type="button" data-action="next" aria-label="Nächster Klassiker" title="Nächster (→)">›</button></div>' +
        likeBtn + reportBtn;
    } else {
      html = '<div class="nav-group">' +
        '<button class="btn-round" type="button" data-action="prev" aria-label="Vorheriger Favorit" title="Vorheriger (←)">‹</button>' +
        '<span class="nav-count">Favorit <b>' + (state.favIndex + 1) + '</b> / ' + state.favorites.length + '</span>' +
        '<button class="btn-round" type="button" data-action="next" aria-label="Nächster Favorit" title="Nächster (→)">›</button></div>' +
        likeBtn + reportBtn;
    }
    el.innerHTML = html;
    renderModeBar();
  }

  function newPair() {
    const generated = normalizeGenerated(GEN.next({ wild: state.wild }));
    if (!generated) {
      toast('Kein Paar gefunden – bitte noch einmal versuchen.');
      return;
    }
    state.pair = generated;
    setTab('zufall');
  }

  function stepCurrent(dir) {
    if (state.tab === 'klassiker') {
      state.classicIndex = (state.classicIndex + dir + classics.length) % classics.length;
      renderPair(classics[state.classicIndex], { kind: 'classic' });
    } else if (state.tab === 'favoriten' && state.favorites.length) {
      state.favIndex = (state.favIndex + dir + state.favorites.length) % state.favorites.length;
      renderPair(state.favorites[state.favIndex], { kind: 'favorite' });
    }
  }

  function primaryAction() {
    if (state.searchOpen || state.tab === 'community') return;
    if (state.tab === 'zufall') newPair();
    else if (state.tab === 'klassiker') stepCurrent(1);
    else if (state.tab === 'favoriten' && state.favorites.length) stepCurrent(1);
  }

  // Adds or removes a favorite. Saving it also counts as a vote in the
  // community list (if sharing is on, or the user clicked a community heart).
  function toggleFavoritePair(pair, opts) {
    opts = opts || {};
    const idx = state.favorites.findIndex((f) => f.id === pair.id);
    if (idx >= 0) {
      state.favorites.splice(idx, 1);
      persistFavorites();
      updateFavCount();
      if (COMMUNITY.hasVoted(pair.parts)) communityVote(pair, -1);
      return false;
    }
    const fav = makePair(pair.parts, {
      queries: pair.queries,
      source: pair.source,
      generator: pair.generator,
      swapMode: pair.swapMode,
      anchor: pair.anchor
    });
    fav.savedAt = Date.now();
    state.favorites.unshift(fav);
    persistFavorites();
    updateFavCount();
    if ((state.share || opts.explicit) && isSwapPair(pair.parts)) communityVote(pair, 1);
    return true;
  }

  function savedMessage(pair) {
    if (!state.share || !isSwapPair(pair.parts)) return 'Als Favorit gemerkt ♥';
    if (!state.shareNoticeSeen) {
      state.shareNoticeSeen = true;
      saveSettings();
      return 'Gemerkt ♥ – anonym mit der Community geteilt (abschaltbar im Tab „Community“).';
    }
    return 'Gemerkt ♥ – zählt auch in der Community.';
  }

  function toggleFavoriteCurrent() {
    const pair = state.renderedPair;
    if (!pair || state.tab === 'community') return;
    const added = toggleFavoritePair(pair);
    if (!added) {
      if (state.tab === 'favoriten') {
        if (state.favorites.length) {
          state.favIndex = Math.min(state.favIndex, state.favorites.length - 1);
        }
        renderTabView();
      } else {
        renderControls();
      }
      toast('Aus Favoriten entfernt.');
      return;
    }
    renderControls();
    toast(savedMessage(pair));
  }

  // -------------------------------------------------------------- views
  function showView(name) {
    $('#pairView').hidden = name !== 'pair';
    $('#emptyView').hidden = name !== 'empty';
    $('#searchView').hidden = name !== 'search';
    $('#communityView').hidden = name !== 'community';
    // Lists start at the top; the card view stays vertically centered.
    $('.main').classList.toggle('is-top', name === 'community' || name === 'search');
  }

  function updateTabs() {
    $$('.tab').forEach((btn) => {
      const active = btn.dataset.tab === state.tab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  }

  function updateHash(tab) {
    try {
      history.replaceState(null, '', '#' + tab);
    } catch (err) {
      location.hash = tab;
    }
  }

  function renderTabView() {
    updateTabs();
    updateFavCount();
    if (state.tab === 'zufall') {
      if (!state.pair) state.pair = normalizeGenerated(GEN.next({ wild: state.wild }));
      showView('pair');
      renderPair(state.pair, { kind: 'zufall' });
    } else if (state.tab === 'klassiker') {
      showView('pair');
      renderPair(classics[state.classicIndex], { kind: 'classic' });
    } else if (state.tab === 'community') {
      showView('community');
      renderCommunity();
      refreshCommunity(false);
    } else {
      if (!state.favorites.length) {
        showView('empty');
        return;
      }
      state.favIndex = Math.max(0, Math.min(state.favIndex, state.favorites.length - 1));
      showView('pair');
      renderPair(state.favorites[state.favIndex], { kind: 'favorite' });
    }
  }

  function clearSearchState() {
    state.searchOpen = false;
    state.query = '';
    const inp = $('#searchInput');
    if (inp) inp.value = '';
    const results = $('#searchResults');
    if (results) results.innerHTML = '';
  }

  function setTab(tab) {
    if (!TABS.includes(tab)) tab = 'zufall';
    state.tab = tab;
    updateHash(tab);
    if (state.searchOpen || state.query) clearSearchState();
    renderTabView();
  }

  function closeSearch() {
    if (!state.searchOpen && !state.query) return;
    clearSearchState();
    renderTabView();
  }

  // ------------------------------------------------------------- search
  function ensureLegacyLower() {
    if (!legacyLower) legacyLower = legacyLines.map((line) => line.toLowerCase());
    return legacyLower;
  }

  function runSearch(rawQuery) {
    const q = String(rawQuery || '').trim().toLowerCase();
    state.query = q;
    if (!q) {
      closeSearch();
      return;
    }
    state.searchOpen = true;
    // A blocked word as search term finds nothing at all.
    if (Safety.isBlockedText(q)) {
      state.searchResults = [];
      renderSearchView(q, []);
      showView('search');
      return;
    }
    const results = [];
    const seen = new Set();
    const push = (pair, group, extra) => {
      if (!pair || seen.has(pair.id) || Safety.isBlockedPair(pair.parts)) return;
      seen.add(pair.id);
      const item = { pair, group };
      if (extra && typeof extra.classicIndex === 'number') item.classicIndex = extra.classicIndex;
      results.push(item);
    };
    // 1. curated classics
    for (let i = 0; i < classics.length; i++) {
      const p = classics[i];
      const hay = p.parts[0][0] + p.parts[0][1] + ' ' + p.parts[1][0] + p.parts[1][1] + ' ' + p.queries.join(' ');
      if (hay.indexOf(q) !== -1) push(p, 'classic', { classicIndex: i });
    }
    // 2. legacy list (113k pairs)
    const lower = ensureLegacyLower();
    const matches = [];
    for (let i = 0; i < lower.length; i++) {
      const line = lower[i];
      if (line.indexOf(q) === -1) continue;
      const c1 = line.indexOf(',');
      const c2 = line.indexOf(',', c1 + 1);
      const c3 = line.indexOf(',', c2 + 1);
      if (c1 < 0 || c2 < 0 || c3 < 0) continue;
      const a = line.slice(0, c1);
      const b = line.slice(c1 + 1, c2);
      const c = line.slice(c2 + 1, c3);
      const d = line.slice(c3 + 1);
      const w1 = a + b;
      const w2 = c + d;
      let score = 0;
      if (b === q || d === q) score += 12;
      else if (a === q || c === q) score += 10;
      if (w1.indexOf(q) === 0 || w2.indexOf(q) === 0) score += 8;
      else if (w1.indexOf(q) !== -1 || w2.indexOf(q) !== -1) score += 3;
      if (line.indexOf(q) === 0) score += 2;
      if (matches.length < 500 || score >= 10) matches.push({ i, score });
    }
    matches.sort((x, y) => (y.score - x.score) || (x.i - y.i));
    let legacyShown = 0;
    for (let i = 0; i < matches.length && legacyShown < 22; i++) {
      const pair = parseLegacyLine(legacyLines[matches[i].i]);
      if (!pair || Safety.isBlockedPair(pair.parts)) continue;
      push(pair, 'legacy');
      legacyShown++;
    }
    // 3. dynamically from the dictionary
    const generated = GEN.searchGenerated(q, 12);
    for (let i = 0; i < generated.length; i++) push(normalizeGenerated(generated[i]), 'generated');

    state.searchResults = results;
    renderSearchView(q, results);
    showView('search');
  }

  function renderSearchView(q, results) {
    const head = $('#searchHead');
    const list = $('#searchResults');
    head.innerHTML = '<h2>Suchergebnisse</h2><p>' + results.length + ' Treffer für „' + esc(q) + '“</p>';
    if (!results.length) {
      list.innerHTML = '<div class="search-empty"><p>Keine Treffer für „' + esc(q) + '“ gefunden. Probiere ein kürzeres Wort oder lass dir ein neues Paar generieren.</p>' +
        '<button class="btn-primary" type="button" data-search-new>Neues Paar generieren</button></div>';
      return;
    }
    const labels = { classic: 'Klassiker', legacy: 'Alte Liste', generated: 'Wörterbuch' };
    let html = '';
    results.forEach((res, index) => {
      const pair = res.pair;
      html += '<button class="search-row" type="button" data-result="' + index + '">' +
        '<span class="search-words"><span class="search-word">' + wordHtml(pair.parts[0]) + '</span>' +
        '<span class="search-pair-arrow">↔</span>' +
        '<span class="search-word">' + wordHtml(pair.parts[1]) + '</span></span>' +
        '<span class="search-tag tag-' + res.group + '">' + labels[res.group] + '</span></button>';
    });
    list.innerHTML = html;
  }

  function selectSearchResult(index) {
    const res = state.searchResults[index];
    if (!res) return;
    if (res.group === 'classic' && typeof res.classicIndex === 'number') {
      state.classicIndex = res.classicIndex;
      setTab('klassiker');
    } else {
      state.pair = makePair(res.pair.parts, {
        queries: res.pair.queries,
        source: res.pair.source,
        generator: res.pair.generator,
        swapMode: res.pair.swapMode,
        anchor: res.pair.anchor
      });
      setTab('zufall');
    }
  }

  let searchTimer = null;
  function initSearch() {
    const input = $('#searchInput');
    if (!input) return;
    input.addEventListener('input', () => {
      clearTimeout(searchTimer);
      const value = input.value;
      if (!value.trim()) {
        if (state.searchOpen || state.query) closeSearch();
        return;
      }
      searchTimer = setTimeout(() => runSearch(value), 150);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (input.value) {
          input.value = '';
          closeSearch();
        } else {
          input.blur();
        }
      }
    });
    const searchView = $('#searchView');
    searchView.addEventListener('click', (e) => {
      if (e.target.closest('[data-search-new]')) {
        clearSearchState();
        newPair();
        return;
      }
      const row = e.target.closest('[data-result]');
      if (row) selectSearchResult(Number(row.dataset.result));
    });
  }

  // ------------------------------------------------------ community view
  function relTime(ts) {
    if (!ts) return '';
    const diff = Date.now() - ts;
    if (diff < 60000) return 'gerade eben';
    const min = Math.round(diff / 60000);
    if (min < 60) return 'vor ' + min + ' Min.';
    const hours = Math.round(min / 60);
    if (hours < 24) return 'vor ' + hours + ' Std.';
    const days = Math.round(hours / 24);
    if (days < 14) return 'vor ' + days + (days === 1 ? ' Tag' : ' Tagen');
    return 'am ' + new Date(ts).toLocaleDateString('de-DE');
  }

  function communityErrorText(err) {
    if (err && err.unconfigured) return 'Die Community-Liste ist noch nicht mit dem Speicher verbunden.';
    const code = err && err.status;
    if (code === 429) return 'Der Community-Speicher ist gerade überlastet – später klappt es wieder.';
    if (code === 404) return 'Der Community-Speicher ist nicht eingerichtet.';
    return 'Der Community-Speicher ist gerade nicht erreichbar.';
  }

  function unsharedFavorites() {
    return state.favorites.filter((f) => isSwapPair(f.parts) && !COMMUNITY.hasVoted(f.parts));
  }

  function renderCommunity() {
    const view = $('#communityView');
    if (!view || view.hidden) return;
    const items = COMMUNITY.list(state.communitySort);
    const st = COMMUNITY.status();
    const favIds = new Set(state.favorites.map((f) => f.id));

    $$('[data-community-sort]', view).forEach((btn) => {
      const on = btn.dataset.communitySort === state.communitySort;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const refreshBtn = $('[data-community-refresh]', view);
    if (refreshBtn) refreshBtn.disabled = state.communityBusy;

    let msg = '';
    let failed = false;
    if (state.communityBusy) {
      msg = 'Community-Liste wird geladen …';
    } else if (!st.ok) {
      msg = communityErrorText(st.error) + (st.loaded ? ' Angezeigt wird die zuletzt geladene Liste.' : '');
      failed = true;
    } else if (st.loaded) {
      msg = (items.length === 1 ? '1 Paar' : items.length + ' Paare') + ' · Stand ' + relTime(st.updatedAt);
    }
    if (st.pending) {
      msg += (msg ? ' · ' : '') + st.pending + (st.pending === 1 ? ' Stimme wartet' : ' Stimmen warten') + ' auf Übertragung';
    }
    const statusEl = $('#communityStatus');
    statusEl.textContent = msg;
    statusEl.classList.toggle('is-error', failed);

    const listEl = $('#communityList');
    if (!items.length) {
      let text = 'Noch hat niemand ein Paar gemerkt. Merke im Tab „Zufall“ ein Paar – es erscheint hier, und andere können es sich ebenfalls merken.';
      if (state.communityBusy) text = 'Wird geladen …';
      else if (!st.ok && !st.loaded) text = 'Die Liste konnte noch nicht geladen werden. Deine Favoriten und alles andere funktioniert trotzdem.';
      listEl.innerHTML = '<div class="community-empty"><p>' + esc(text) + '</p>' +
        '<button class="btn-primary" type="button" data-community-new>Paar generieren</button></div>';
    } else {
      let html = '';
      items.forEach((item, index) => {
        const pair = makePair(item.parts, { source: 'community' });
        const fav = favIds.has(pair.id);
        const when = state.communitySort === 'new' && item.t ? '<span class="community-when">' + esc(relTime(item.t)) + '</span>' : '';
        html += '<div class="community-row">' +
          '<span class="community-rank">' + (index + 1) + '</span>' +
          '<button class="community-open" type="button" data-community-open="' + esc(item.id) + '" title="Karten ansehen">' +
          '<span class="search-words"><span class="search-word">' + wordHtml(pair.parts[0]) + '</span>' +
          '<span class="search-pair-arrow">↔</span>' +
          '<span class="search-word">' + wordHtml(pair.parts[1]) + '</span></span></button>' + when +
          '<button class="like-chip' + (fav ? ' is-liked' : '') + '" type="button" data-community-like="' + esc(item.id) + '" aria-pressed="' + (fav ? 'true' : 'false') + '" ' +
          'title="' + (fav ? 'Aus meinen Favoriten entfernen' : 'Merken – zu meinen Favoriten') + '" aria-label="' + (fav ? 'Nicht mehr merken' : 'Merken') + ', ' + item.likes + (item.likes === 1 ? ' Merker' : ' Merker') + '">' +
          ICON.heart(fav) + '<b>' + item.likes + '</b></button></div>';
      });
      listEl.innerHTML = html;
    }

    const share = $('[data-community-share]', view);
    if (share) share.checked = state.share;
    const unshared = unsharedFavorites();
    const pushEl = $('#communityPush');
    pushEl.hidden = !unshared.length || !state.share;
    if (!pushEl.hidden) {
      $('button', pushEl).textContent = unshared.length === 1 ? '1 Favorit jetzt teilen' : unshared.length + ' Favoriten jetzt teilen';
    }
  }

  async function refreshCommunity(force) {
    if (state.communityBusy) return;
    state.communityBusy = true;
    renderCommunity();
    try {
      await COMMUNITY.refresh(force);
    } finally {
      state.communityBusy = false;
      if (state.tab === 'community') renderCommunity();
    }
  }

  function communityLike(id) {
    const item = COMMUNITY.list().find((x) => x.id === id);
    if (!item) return;
    const pair = makePair(item.parts, { source: 'community' });
    const added = toggleFavoritePair(pair, { explicit: true });
    updateFavCount();
    renderCommunity();
    toast(added ? 'Gemerkt ♥' : 'Aus Favoriten entfernt.');
  }

  function openCommunityPair(id) {
    const item = COMMUNITY.list().find((x) => x.id === id);
    if (!item) return;
    state.pair = makePair(item.parts, { source: 'community' });
    setTab('zufall');
  }

  function shareAllFavorites() {
    const list = unsharedFavorites();
    if (!list.length) return;
    communityVote(list, 1);
    toast(list.length === 1 ? 'Dein Favorit wird geteilt …' : list.length + ' Favoriten werden geteilt …');
  }

  function initCommunity() {
    const view = $('#communityView');
    if (!view) return;
    view.addEventListener('click', (e) => {
      const like = e.target.closest('[data-community-like]');
      if (like) { e.stopPropagation(); communityLike(like.dataset.communityLike); return; }
      const sortBtn = e.target.closest('[data-community-sort]');
      if (sortBtn) { state.communitySort = sortBtn.dataset.communitySort; renderCommunity(); return; }
      if (e.target.closest('[data-community-refresh]')) { refreshCommunity(true); return; }
      if (e.target.closest('[data-community-push]')) { shareAllFavorites(); return; }
      if (e.target.closest('[data-community-new]')) { setTab('zufall'); return; }
      const open = e.target.closest('[data-community-open]');
      if (open) openCommunityPair(open.dataset.communityOpen);
    });
    view.addEventListener('change', (e) => {
      if (e.target && e.target.matches('[data-community-share]')) {
        state.share = !!e.target.checked;
        saveSettings();
        toast(state.share ? 'Beim Merken wird dein Paar anonym mit der Community geteilt.' : 'Neue Favoriten bleiben nur bei dir.');
        renderCommunity();
      }
    });
  }

  // -------------------------------------------------------------- modal
  function openModal(kind, html) {
    state.modalKind = kind;
    state.lastFocus = document.activeElement;
    const layer = $('#modalLayer');
    $('#modalBody').innerHTML = html;
    layer.hidden = false;
    document.body.classList.add('modal-open');
    const panel = $('.modal-panel', layer);
    requestAnimationFrame(() => {
      try { panel.focus({ preventScroll: true }); } catch (err) { panel.focus(); }
    });
  }

  function closeModal() {
    const layer = $('#modalLayer');
    if (layer.hidden) return;
    layer.hidden = true;
    document.body.classList.remove('modal-open');
    state.modalKind = null;
    $('#modalBody').innerHTML = '';
    if (state.lastFocus && typeof state.lastFocus.focus === 'function') {
      try { state.lastFocus.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
    }
    state.lastFocus = null;
  }

  function openInfoModal() {
    const s = GEN_STATS;
    const html =
      '<h2 id="modalTitle">Über Fastmerkel</h2>' +
      '<p class="modal-lead">Ein <b>Gemischtes Doppel</b> (Fastmerkel) entsteht, wenn man die Anfangslaute zweier Wortteile vertauscht – der Rest bleibt gleich.</p>' +
      '<div class="example-box"><b>Nacht</b> + <b>Licht</b> &nbsp;→&nbsp; <b>Lacht</b> + <b>Nicht</b><br>' +
      '<span style="color:var(--ink-soft)">Die Anfangslaute N und L tauschen die Plätze.</span><br>' +
      'Daraus entsteht das Paar <b>Nachtlicht</b> &amp; <b>Lachtnicht</b>.</div>' +
      '<h3>So entstehen die Paare</h3>' +
      '<p>Fastmerkel nimmt ein echtes Kompositum aus dem Wörterbuch, teilt es in seine beiden Wortteile und vertauscht deren Anfangslaute. Jedes Teilwort beider Wörter ist ein echtes Wort. Mit <b>Wilder Mix</b> (Schalter oberhalb der Karten) werden stattdessen zwei beliebige Alltagswörter frei kombiniert und ebenso vertauscht.</p>' +
      '<p><b>Es zählt der Klang, nicht die Schreibweise.</b> Aus <b>Plan</b> + <b>Wagen</b> wird deshalb <b>Wahn</b> + <b>Plagen</b> und nicht „Wan“: Das <i>a</i> in „Plan“ ist lang, also schreibt man es wie in „Wahn“. Gleich klingende Schreibweisen (Dehnungs-h, <i>aa</i>/<i>ee</i>, <i>ie</i>/<i>i</i>, <i>ei</i>/<i>ai</i>, <i>d</i>/<i>t</i> …) werden zugelassen, wenn das Ergebnis ein geläufiges deutsches Wort ist. Bei solchen Paaren steht über den Karten, was angepasst wurde.</p>' +
      '<div class="stat-grid">' +
        '<div><span class="stat-num">' + fmt(s.dictionaryWords) + '</span><span class="stat-lbl">Wortformen</span></div>' +
        '<div><span class="stat-num">' + fmt(s.commonWords) + '</span><span class="stat-lbl">Alltagswörter</span></div>' +
        '<div><span class="stat-num">' + fmt(s.anchorCount) + '</span><span class="stat-lbl">echte Komposita</span></div>' +
        '<div><span class="stat-num">' + fmt(legacyCount + classics.length) + '</span><span class="stat-lbl">Paare (Liste + Klassiker)</span></div>' +
      '</div>' +
      '<h3>Bilder</h3>' +
      '<p>Zu jedem Wort wird zuerst das ganze zusammengesetzte Wort gesucht (z. B. „Baumring“); nur wenn es dazu nichts gibt, das zweite Wortteil („Ring“). Quellen sind Wikipedia, Wikimedia Commons und Openverse; Gefundenes bleibt in deinem Browser gespeichert.</p>' +
      '<h3>Filter</h3>' +
      '<p>Sexuelle, vulgäre, gewalttätige und ekelerregende Wörter sowie Politisches (Politiker, Parteien, Wahlen …) werden automatisch ausgefiltert – bei Zufall, Suche, Klassikern und Community. Bei Bildern zählen heikle Begriffe (z. B. Dusche, Schaumbad, Rücken) und Hinweise in den Wikipedia-/Commons-Kategorien, Dateinamen und Openverse-Markierungen. Das beruht auf Wortlisten und Metadaten, nicht auf einer KI; ein Restrisiko bleibt.</p>' +
      '<h3>Community</h3>' +
      '<p>Wenn du ein Paar merkst, zählt es anonym als Stimme in der Community-Liste (Tab „Community“, sortiert nach Merkern). Das lässt sich dort abschalten. Die Liste liegt in einem öffentlichen Speicher (Supabase) – ohne Namen, nur mit einer zufälligen Browser-Kennung; der Dienst sieht dabei deine IP-Adresse.</p>' +
      '<h3>Tastatur</h3>' +
      '<ul class="key-list">' +
        '<li><span><kbd>Leertaste</kbd> / <kbd>N</kbd> neues Paar</span></li>' +
        '<li><span><kbd>1</kbd> <kbd>2</kbd> Karte umdrehen</span></li>' +
        '<li><span><kbd>L</kbd> merken · <kbd>M</kbd> melden</span></li>' +
        '<li><span><kbd>/</kbd> suchen · <kbd>I</kbd> Info</span></li>' +
        '<li><span><kbd>←</kbd> <kbd>→</kbd> blättern (Klassiker/Favoriten)</span></li>' +
        '<li><span><kbd>Esc</kbd> Suche/Modal schließen</span></li>' +
      '</ul>' +
      '<h3>Hinweis &amp; Rechte</h3>' +
      '<p class="modal-small"><b>Fastmerkel ist ein inoffizielles Fan- und Hobbyprojekt.</b> Es steht in keiner Verbindung zum SZ Magazin oder zur Süddeutschen Zeitung. Alle Rechte an „Gemischtes Doppel“, den übernommenen klassischen Paaren, Namen und sonstigen Inhalten liegen bei den jeweiligen Rechteinhabern. Die Nutzung erfolgt ohne Gewähr und ohne Anspruch auf Vollständigkeit.</p>' +
      '<p class="modal-small"><b>Datenschutz:</b> Fastmerkel hat keinen eigenen Server, setzt keine Cookies und legt Favoriten, Meldungen und Bild-Cache nur in deinem Browser ab (localStorage). Die Seite wird über GitHub Pages ausgeliefert. Bilder und die Community-Liste lädt dein Browser direkt von Wikipedia/Wikimedia, Openverse und deinem Community-Speicher (Supabase); diese Dienste sehen dabei deine IP-Adresse.</p>' +
      '<p class="modal-small">Wortlisten: davidak/wortliste (GPL-3.0), German-Words-Library und all-the-german-words (Wiktionary, CC BY-SA), LibreOffice de_DE_frami / igerman98 (GPL); Worthäufigkeiten: wordfreq (Apache-2.0 / CC BY-SA). Bilder: Wikipedia-Artikelbilder, Wikimedia-Commons- und Openverse-Suche; Autoren und Lizenzen stehen auf der Rückseite jeder Karte. Favoriten, Meldungen und der Bild-Cache liegen nur lokal in deinem Browser. Der Quellcode dieses Projekts steht unter der MIT-Lizenz; für die genannten Daten- und Bildquellen gelten deren Lizenzen.</p>' +
      '<div class="modal-actions"><button class="btn-primary" type="button" data-modal-close>Alles klar</button></div>';
    openModal('info', html);
  }

  function openReportModal() {
    const pair = state.renderedPair;
    if (!pair) return;
    const html =
      '<h2 id="modalTitle">Paar melden</h2>' +
      '<p class="modal-lead">' + wordHtml(pair.parts[0]) + ' <span style="color:var(--ink-faint)">↔</span> ' + wordHtml(pair.parts[1]) + '</p>' +
      '<form id="reportForm" novalidate>' +
        '<label class="field-label" for="reportReason">Was stimmt nicht?</label>' +
        '<select id="reportReason" class="field">' +
          '<option value="Kein echtes Wort / Unsinn">Kein echtes Wort / Unsinn</option>' +
          '<option value="Bild passt nicht">Bild passt nicht</option>' +
          '<option value="Rechtschreibung / Zeichenfehler">Rechtschreibung / Zeichenfehler</option>' +
          '<option value="Unangemessen">Unangemessen</option>' +
          '<option value="Sonstiges">Sonstiges</option>' +
        '</select>' +
        '<label class="field-label" for="reportNote">Anmerkung (optional)</label>' +
        '<textarea id="reportNote" class="field" rows="3" maxlength="400" placeholder="z. B. Bild zeigt etwas anderes …"></textarea>' +
        '<p class="modal-small" style="margin-top:10px">Die Meldung wird lokal in deinem Browser gespeichert.</p>' +
        '<div class="modal-actions">' +
          '<button class="btn-ghost" type="button" data-modal-close>Abbrechen</button>' +
          '<button class="btn-primary" type="submit">Meldung speichern</button>' +
        '</div>' +
      '</form>';
    openModal('report', html);
    const select = $('#reportReason');
    if (select) select.focus();
  }

  function submitReport(reason, note) {
    const pair = state.renderedPair;
    if (!pair) return;
    const stored = store.get(KEYS.reports, []);
    const list = Array.isArray(stored) ? stored : [];
    list.push({
      words: pair.words,
      parts: pair.parts,
      reason: reason || 'Sonstiges',
      note: String(note || '').trim().slice(0, 400),
      ts: Date.now()
    });
    while (list.length > 300) list.shift();
    store.set(KEYS.reports, list);
    closeModal();
    toast('Danke! Die Meldung wurde lokal gespeichert.');
  }

  function initModal() {
    const layer = $('#modalLayer');
    layer.addEventListener('click', (e) => {
      if (e.target.closest('[data-modal-close]')) closeModal();
    });
    layer.addEventListener('submit', (e) => {
      if (e.target && e.target.id === 'reportForm') {
        e.preventDefault();
        submitReport(
          $('#reportReason') ? $('#reportReason').value : 'Sonstiges',
          $('#reportNote') ? $('#reportNote').value : ''
        );
      }
    });
  }

  // -------------------------------------------------------------- toast
  let toastTimer = null;
  function toast(message) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-visible'), 2400);
  }

  // ------------------------------------------------------- controls/tabs
  function initControls() {
    const controls = $('#controls');
    controls.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'new') newPair();
      else if (action === 'like') toggleFavoriteCurrent();
      else if (action === 'report') openReportModal();
      else if (action === 'prev') stepCurrent(-1);
      else if (action === 'next') stepCurrent(1);
    });
    const modeBar = $('#modeBar');
    if (modeBar) {
      modeBar.addEventListener('change', (e) => {
        if (e.target && e.target.matches('[data-action="wild"]')) {
          state.wild = !!e.target.checked;
          saveSettings();
          toast(state.wild ? 'Wilder Mix an – zwei Wörter frei kombiniert, Anfangslaute getauscht.' : 'Wilder Mix aus – echtes Kompositum aus dem Wörterbuch.');
          if (state.tab === 'zufall') newPair();
        }
      });
    }
    const emptyBtn = $('#emptyNewBtn');
    if (emptyBtn) emptyBtn.addEventListener('click', () => newPair());
    const infoBtn = $('#btnInfo');
    if (infoBtn) infoBtn.addEventListener('click', openInfoModal);
  }

  function initTabs() {
    $$('.tab').forEach((btn) => {
      btn.addEventListener('click', () => setTab(btn.dataset.tab));
    });
    const brand = $('.brand');
    if (brand) {
      brand.addEventListener('click', (e) => {
        e.preventDefault();
        if (state.tab === 'zufall') newPair();
        else setTab('zufall');
      });
    }
  }

  // ----------------------------------------------------------- keyboard
  function initKeyboard() {
    document.addEventListener('keydown', (e) => {
      const modalOpen = !$('#modalLayer').hidden;
      if (e.key === 'Escape') {
        if (modalOpen) { e.preventDefault(); closeModal(); return; }
        if (state.searchOpen) {
          e.preventDefault();
          const inp = $('#searchInput');
          if (inp) inp.value = '';
          closeSearch();
          return;
        }
        return;
      }
      if (modalOpen) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (typing) return;
      const interactive = t && t.closest && t.closest('button, a, [role="button"]');
      const key = e.key;
      const onPair = state.tab !== 'community';
      if (key === ' ' || e.code === 'Space') {
        if (interactive || !onPair) return;
        e.preventDefault();
        primaryAction();
        return;
      }
      const k = String(key || '').toLowerCase();
      if (k === 'n') { if (onPair) { e.preventDefault(); primaryAction(); } }
      else if (k === '1') { if (!state.searchOpen && onPair) toggleFlip(0); }
      else if (k === '2') { if (!state.searchOpen && onPair) toggleFlip(1); }
      else if (k === 'l') { if (!state.searchOpen && onPair) { e.preventDefault(); toggleFavoriteCurrent(); } }
      else if (k === 'm') { if (!state.searchOpen && onPair) { e.preventDefault(); openReportModal(); } }
      else if (k === 'i') { e.preventDefault(); openInfoModal(); }
      else if (k === '/') {
        e.preventDefault();
        const inp = $('#searchInput');
        if (inp) { inp.focus(); inp.select(); }
      } else if (key === 'ArrowLeft') {
        if (!state.searchOpen && (state.tab === 'klassiker' || state.tab === 'favoriten')) {
          e.preventDefault();
          stepCurrent(-1);
        }
      } else if (key === 'ArrowRight') {
        if (!state.searchOpen && (state.tab === 'klassiker' || state.tab === 'favoriten')) {
          e.preventDefault();
          stepCurrent(1);
        }
      }
    });
    window.addEventListener('hashchange', () => {
      const tab = (location.hash || '').replace('#', '');
      if (TABS.includes(tab) && tab !== state.tab) {
        state.tab = tab;
        clearSearchState();
        renderTabView();
      }
    });
  }

  // ---------------------------------------------------------------- init
  function init() {
    initCards();
    initTabs();
    initSearch();
    initControls();
    initModal();
    initCommunity();
    initKeyboard();
    // Votes that could not be sent last time are delivered shortly after start.
    if (COMMUNITY.status().pending) setTimeout(() => { COMMUNITY.sync().then(() => { if (state.tab === 'community') renderCommunity(); }); }, 3000);
    const hashTab = (location.hash || '').replace('#', '');
    if (TABS.includes(hashTab)) state.tab = hashTab;
    renderTabView();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
