/*
 * Fastmerkel community list.
 *
 * Everybody who "merkt" a pair adds one anonymous vote to it; the list is
 * sorted by votes. The data lives in Supabase (Postgres behind PostgREST, see
 * supabase/community.sql): two tables hold pairs and one row per vote, and two
 * RPC functions read the list and apply votes atomically in one request.
 *
 *   pairs = { id, parts: [[a, c], [a2, c2]], t }
 *   votes = (pair_id, voter)   -- one row per browser and pair
 *
 * - Votes are keyed by a random per-browser id, so repeating a request never
 *   counts twice and two people voting at the same time never overwrite each
 *   other (the primary key does the deduplication, not a read-modify-write of
 *   one shared document).
 * - The tables are public, so everything read from them is validated: only
 *   letters, only pairs that follow the Fastmerkel swap rule, no blocked words.
 * - Votes that cannot be sent (offline, server down) stay in a local queue and
 *   are sent with the next successful sync.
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
  const MAX_LIKES = 5000;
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
    const isBlocked = options.isBlocked || function () { return false; };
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

    // Accepts the new row shape { parts, t, likes, mine } as well as the old
    // cached document { p, t, v: [voter...] } and the old { pairs: {...} }.
    function sanitizeEntry(raw) {
      if (!raw || typeof raw !== 'object') return null;
      const parts = cleanParts(raw.parts || raw.p);
      if (!parts || !isValid(parts) || isBlocked(parts)) return null;
      let likes;
      let mine;
      if (Array.isArray(raw.v)) {
        const seen = new Set();
        raw.v.forEach(function (id) {
          if (typeof id === 'string' && VOTER_RE.test(id)) seen.add(id);
        });
        likes = Math.min(seen.size, MAX_LIKES);
        mine = seen.has(voter);
      } else {
        const n = Math.floor(Number(raw.likes));
        likes = isFinite(n) && n > 0 ? Math.min(n, MAX_LIKES) : 0;
        mine = raw.mine === true;
        if (mine && !likes) likes = 1;
      }
      if (!likes) return null;
      const t = Number(raw.t);
      return {
        id: canonicalId(parts),
        parts: parts,
        t: isFinite(t) && t > 0 ? Math.min(t, now() + 86400000) : 0,
        likes: likes,
        mine: mine
      };
    }

    function normalize(data) {
      const out = new Map();
      let list = [];
      if (Array.isArray(data)) list = data;
      else if (data && typeof data === 'object') {
        const src = data.pairs;
        if (Array.isArray(src)) list = src;
        else if (src && typeof src === 'object') list = Object.keys(src).map(function (k) { return src[k]; });
      }
      list.forEach(function (raw) {
        const entry = sanitizeEntry(raw);
        if (!entry) return;
        const existing = out.get(entry.id);
        if (!existing) {
          out.set(entry.id, entry);
          return;
        }
        existing.likes = Math.max(existing.likes, entry.likes);
        existing.mine = existing.mine || entry.mine;
        if (entry.t && (!existing.t || entry.t < existing.t)) existing.t = entry.t;
      });
      return out;
    }

    function ranked(m) {
      return Array.from(m.values()).sort(function (a, b) {
        return (b.likes - a.likes) || (b.t - a.t) || (a.id < b.id ? -1 : 1);
      });
    }

    function serialize(m) {
      return ranked(m).map(function (e) {
        return { id: e.id, parts: e.parts, t: e.t, likes: e.likes, mine: e.mine };
      });
    }

    function applyOp(m, op) {
      let entry = m.get(op.id);
      if (op.d > 0) {
        if (!entry) {
          entry = { id: op.id, parts: op.parts, t: op.ts, likes: 0, mine: false };
          m.set(op.id, entry);
        }
        if (!entry.mine) {
          entry.mine = true;
          entry.likes += 1;
        }
      } else if (entry && entry.mine) {
        entry.mine = false;
        entry.likes -= 1;
        if (entry.likes <= 0) m.delete(op.id);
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

    // Send queued votes in one atomic RPC, or just read the freshest list.
    // Both return the complete list, so one request is enough either way.
    function sync() {
      return run(async function () {
        try {
          const ops = pending.slice();
          let rows;
          if (ops.length) {
            rows = await transport.vote(voter, ops.map(function (op) {
              return { parts: op.parts, d: op.d };
            }));
            pending = [];
            persistPending();
          } else {
            rows = await transport.read(voter);
          }
          map = normalize(rows);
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

    // Several votes at once cost a single request.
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
        ? function (a, b) { return (b.t - a.t) || (b.likes - a.likes) || (a.id < b.id ? -1 : 1); }
        : function (a, b) { return (b.likes - a.likes) || (b.t - a.t) || (a.id < b.id ? -1 : 1); });
      return entries.map(function (e) {
        return { id: e.id, parts: e.parts, likes: e.likes, t: e.t, mine: e.mine };
      });
    }

    function hasVoted(rawParts) {
      const parts = cleanParts(rawParts);
      if (!parts || !map) return false;
      const entry = map.get(canonicalId(parts));
      return !!entry && entry.mine === true;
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

  // Supabase (PostgREST) transport for the two RPC functions defined in
  // supabase/community.sql. The project URL and the public anon key are safe
  // to ship in the page: the key only grants EXECUTE on community_list and
  // community_vote, the tables themselves stay locked down.
  function supabaseTransport(options) {
    const base = String(options.url || '').trim().replace(/\/+$/, '');
    const key = String(options.key || '').trim();
    const fetchImpl = options.fetch || (typeof fetch === 'function' ? fetch.bind(typeof self !== 'undefined' ? self : globalThis) : null);
    const timeoutMs = options.timeoutMs || 12000;
    const rpcBase = base + '/rest/v1/rpc/';

    async function call(name, body) {
      if (!base || !key) {
        const err = new Error('Community-Speicher ist nicht eingerichtet');
        err.unconfigured = true;
        throw err;
      }
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs) : null;
      try {
        const res = await fetchImpl(rpcBase + name, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            apikey: key,
            Authorization: 'Bearer ' + key
          },
          body: JSON.stringify(body || {}),
          cache: 'no-store',
          signal: ctrl ? ctrl.signal : undefined
        });
        if (!res.ok) {
          let detail = '';
          try { detail = (await res.json()).message || ''; } catch (err) { /* not JSON */ }
          const error = new Error('HTTP ' + res.status + (detail ? ' ' + detail : ''));
          error.status = res.status;
          throw error;
        }
        const json = await res.json();
        return Array.isArray(json) ? json : [];
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    return {
      read: function (voter) {
        return call('community_list', { p_voter: voter });
      },
      vote: function (voter, ops) {
        return call('community_vote', {
          p_voter: voter,
          p_ops: (ops || []).map(function (op) { return { parts: op.parts, d: op.d }; })
        });
      }
    };
  }

  return {
    createCommunity: createCommunity,
    supabaseTransport: supabaseTransport,
    canonicalId: canonicalId,
    cleanParts: cleanParts,
    FRESH_MS: FRESH_MS
  };
});
