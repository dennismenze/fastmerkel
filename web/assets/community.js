/*
 * Fastmerkel community list.
 *
 * Everybody who "merkt" a pair adds one anonymous vote to it; the list is
 * sorted by votes. There is no server of our own: all pairs live in one small
 * JSON document on a public storage endpoint (see restfulTransport below).
 *
 *   document = { v: 1, pairs: { "<id>": { p: [[a, c], [a2, c2]], t: <ms>, v: ["voterId", ...] } } }
 *
 * - Votes are sets of random per-browser ids, so repeating a request never
 *   counts twice and two people never overwrite each other's votes (each
 *   change is applied to the freshest remote copy before it is written back).
 * - The document is public, so everything read from it is validated: only
 *   letters, only pairs that follow the Fastmerkel swap rule, no blocked words.
 * - Votes that cannot be sent (offline, daily quota of the free endpoint used
 *   up) stay in a local queue and are sent with the next successful sync.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.FastmerkelCommunity = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MAX_ITEMS = 500;
  const MAX_VOTES = 5000;
  const FRESH_MS = 5 * 60 * 1000;
  const WORD_RE = /^[a-zäöüß]{1,13}$/;
  const VOTER_RE = /^[a-z0-9]{4,12}$/;

  function canonicalId(parts) {
    return parts.map(function (p) { return p[0] + p[1]; }).sort().join('|');
  }

  function cleanWord(value) {
    const w = String(value == null ? '' : value).toLowerCase();
    return WORD_RE.test(w) ? w : '';
  }

  function cleanParts(raw) {
    if (!Array.isArray(raw) || raw.length !== 2) return null;
    const out = [];
    for (let i = 0; i < 2; i++) {
      const word = raw[i];
      if (!Array.isArray(word) || word.length !== 2) return null;
      const a = cleanWord(word[0]);
      const b = cleanWord(word[1]);
      if (!a || !b) return null;
      out.push([a, b]);
    }
    return out;
  }

  function randomId() {
    try {
      if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
        const bytes = new Uint8Array(8);
        crypto.getRandomValues(bytes);
        let id = '';
        for (let i = 0; i < bytes.length; i++) id += (bytes[i] % 36).toString(36);
        return id;
      }
    } catch (err) { /* fall through */ }
    return Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  }

  function createCommunity(options) {
    const transport = options.transport;
    const storage = options.storage;
    const isValid = options.isValid || function () { return true; };
    const blocked = options.blocked || [];
    const now = options.now || function () { return Date.now(); };
    const keys = Object.assign({
      cache: 'fm_community_v1',
      pending: 'fm_community_pending_v1',
      voter: 'fm_voter_v1'
    }, options.keys || {});

    let voter = storage.get(keys.voter, '');
    if (typeof voter !== 'string' || !VOTER_RE.test(voter)) {
      voter = (options.randomId || randomId)();
      storage.set(keys.voter, voter);
    }

    let map = null;
    let updatedAt = 0;
    let lastError = null;
    let pending = [];
    const stored = storage.get(keys.pending, []);
    if (Array.isArray(stored)) {
      stored.forEach(function (op) {
        const parts = cleanParts(op && op.parts);
        if (parts && (op.d === 1 || op.d === -1)) {
          pending.push({ id: canonicalId(parts), parts: parts, d: op.d, ts: Number(op.ts) || now() });
        }
      });
    }

    function sanitizeEntry(raw) {
      if (!raw || typeof raw !== 'object') return null;
      const parts = cleanParts(raw.p);
      if (!parts || !isValid(parts)) return null;
      const text = (parts[0][0] + parts[0][1] + ' ' + parts[1][0] + parts[1][1]);
      for (let i = 0; i < blocked.length; i++) {
        if (text.indexOf(blocked[i]) !== -1) return null;
      }
      const votes = [];
      const seen = new Set();
      if (Array.isArray(raw.v)) {
        for (let i = 0; i < raw.v.length && votes.length < MAX_VOTES; i++) {
          const id = raw.v[i];
          if (typeof id === 'string' && VOTER_RE.test(id) && !seen.has(id)) {
            seen.add(id);
            votes.push(id);
          }
        }
      }
      if (!votes.length) return null;
      const t = Number(raw.t);
      return {
        id: canonicalId(parts),
        parts: parts,
        t: isFinite(t) && t > 0 ? Math.min(t, now() + 86400000) : 0,
        v: votes
      };
    }

    function normalize(data) {
      const out = new Map();
      const src = data && typeof data === 'object' ? data.pairs : null;
      let list = [];
      if (Array.isArray(src)) list = src;
      else if (src && typeof src === 'object') list = Object.keys(src).map(function (k) { return src[k]; });
      list.forEach(function (raw) {
        const entry = sanitizeEntry(raw);
        if (!entry) return;
        const existing = out.get(entry.id);
        if (!existing) {
          out.set(entry.id, entry);
          return;
        }
        const have = new Set(existing.v);
        entry.v.forEach(function (id) { if (!have.has(id) && existing.v.length < MAX_VOTES) existing.v.push(id); });
        existing.t = Math.min(existing.t || entry.t, entry.t || existing.t);
      });
      return out;
    }

    function ranked(m) {
      return Array.from(m.values()).sort(function (a, b) {
        return (b.v.length - a.v.length) || (b.t - a.t) || (a.id < b.id ? -1 : 1);
      });
    }

    function serialize(m) {
      const pairs = {};
      ranked(m).slice(0, MAX_ITEMS).forEach(function (e) {
        pairs[e.id] = { p: e.parts, t: e.t, v: e.v };
      });
      return { v: 1, pairs: pairs };
    }

    function applyOp(m, op) {
      let entry = m.get(op.id);
      if (op.d > 0) {
        if (!entry) {
          entry = { id: op.id, parts: op.parts, t: op.ts, v: [] };
          m.set(op.id, entry);
        }
        if (entry.v.indexOf(voter) === -1 && entry.v.length < MAX_VOTES) entry.v.push(voter);
      } else if (entry) {
        entry.v = entry.v.filter(function (id) { return id !== voter; });
        if (!entry.v.length) m.delete(op.id);
      }
    }

    function persistCache() {
      if (map) storage.set(keys.cache, { t: updatedAt, data: serialize(map) });
    }

    function persistPending() {
      storage.set(keys.pending, pending);
    }

    const cached = storage.get(keys.cache, null);
    if (cached && cached.data) {
      map = normalize(cached.data);
      updatedAt = Number(cached.t) || 0;
    }

    let chain = Promise.resolve();
    function run(task) {
      const result = chain.then(task);
      chain = result.then(function () {}, function () {});
      return result;
    }

    function status() {
      return {
        ok: !lastError,
        error: lastError,
        updatedAt: updatedAt,
        pending: pending.length,
        loaded: !!map,
        count: map ? map.size : 0
      };
    }

    // Read the freshest remote copy, apply queued votes on top of it and
    // write it back only if there was something to send.
    function sync() {
      return run(async function () {
        try {
          const remote = await transport.read();
          const fresh = normalize(remote);
          if (pending.length) {
            pending.forEach(function (op) { applyOp(fresh, op); });
            await transport.write(serialize(fresh));
            pending = [];
            persistPending();
          }
          map = fresh;
          updatedAt = now();
          lastError = null;
          persistCache();
        } catch (err) {
          lastError = err || new Error('Community nicht erreichbar');
        }
        return status();
      });
    }

    function refresh(force) {
      if (!force && map && !pending.length && now() - updatedAt < FRESH_MS) {
        return Promise.resolve(status());
      }
      return sync();
    }

    // Several votes at once cost a single read + write.
    function voteMany(rawList, delta) {
      const d = delta > 0 ? 1 : -1;
      let accepted = 0;
      (rawList || []).forEach(function (rawParts) {
        const parts = cleanParts(rawParts);
        if (!parts || !isValid(parts)) return;
        accepted++;
        const id = canonicalId(parts);
        if (!map) map = new Map();
        applyOp(map, { id: id, parts: parts, d: d, ts: now() });
        // An unsent opposite vote for the same pair simply cancels out.
        const opposite = pending.findIndex(function (op) { return op.id === id && op.d === -d; });
        if (opposite >= 0) {
          pending.splice(opposite, 1);
        } else if (!pending.some(function (op) { return op.id === id && op.d === d; })) {
          pending.push({ id: id, parts: parts, d: d, ts: now() });
        }
      });
      if (!accepted) return Promise.resolve({ ok: false, invalid: true });
      persistCache();
      persistPending();
      return pending.length ? sync() : Promise.resolve(status());
    }

    function vote(rawParts, delta) {
      return voteMany([rawParts], delta);
    }

    function list(sort) {
      const entries = map ? Array.from(map.values()) : [];
      entries.sort(sort === 'new'
        ? function (a, b) { return (b.t - a.t) || (b.v.length - a.v.length) || (a.id < b.id ? -1 : 1); }
        : function (a, b) { return (b.v.length - a.v.length) || (b.t - a.t) || (a.id < b.id ? -1 : 1); });
      return entries.map(function (e) {
        return { id: e.id, parts: e.parts, likes: e.v.length, t: e.t, mine: e.v.indexOf(voter) !== -1 };
      });
    }

    function hasVoted(rawParts) {
      const parts = cleanParts(rawParts);
      if (!parts || !map) return false;
      const entry = map.get(canonicalId(parts));
      return !!entry && entry.v.indexOf(voter) !== -1;
    }

    return {
      refresh: refresh,
      sync: sync,
      vote: vote,
      voteMany: voteMany,
      list: list,
      hasVoted: hasVoted,
      status: status,
      voterId: function () { return voter; },
      _normalize: normalize,
      _serialize: serialize
    };
  }

  // Public JSON object on api.restful-api.dev: free, no sign-up, CORS for all
  // origins. The public tier is limited to 50 requests per day and visitor,
  // which is why sync() only talks to it when something has changed.
  function restfulTransport(options) {
    const fetchImpl = options.fetch || (typeof fetch === 'function' ? fetch.bind(typeof self !== 'undefined' ? self : globalThis) : null);
    const url = (options.base || 'https://api.restful-api.dev/objects/') + options.id;
    const timeoutMs = options.timeoutMs || 12000;

    async function call(init) {
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs) : null;
      try {
        const res = await fetchImpl(url, Object.assign({}, init, ctrl ? { signal: ctrl.signal } : {}));
        if (!res.ok) {
          const err = new Error('HTTP ' + res.status);
          err.status = res.status;
          throw err;
        }
        return res;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    return {
      read: async function () {
        const res = await call({ method: 'GET', headers: { Accept: 'application/json' }, cache: 'no-store' });
        const body = await res.json();
        return body && body.data ? body.data : null;
      },
      write: async function (data) {
        await call({
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: options.name || 'fastmerkel-community', data: data })
        });
      }
    };
  }

  return {
    createCommunity: createCommunity,
    restfulTransport: restfulTransport,
    canonicalId: canonicalId,
    cleanParts: cleanParts,
    FRESH_MS: FRESH_MS
  };
});
