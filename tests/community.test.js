'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../web/assets/generator.js');
const C = require('../web/assets/community.js');

function memStorage() {
  const m = new Map();
  return { get: (k, f) => (m.has(k) ? JSON.parse(m.get(k)) : f), set: (k, v) => m.set(k, JSON.stringify(v)) };
}

// In-memory stand-in for the two Supabase RPCs.
function memTransport(initial) {
  const pairs = new Map();
  let clock = 1000;
  const add = (id, parts, t, voters) => pairs.set(id, { id, parts, t, voters: new Set(voters || []) });
  (initial || []).forEach((row) => {
    const id = row.id || C.canonicalId(row.parts);
    add(id, row.parts, row.t || ++clock, row.voters || []);
  });
  const log = [];
  function rows(voter) {
    return Array.from(pairs.values()).map((e) => ({
      id: e.id, parts: e.parts, t: e.t, likes: e.voters.size, mine: e.voters.has(voter)
    }));
  }
  return {
    log,
    pairs,
    async read(voter) { log.push('GET'); return rows(voter); },
    async vote(voter, ops) {
      log.push('VOTE');
      ops.forEach((op) => {
        const id = C.canonicalId(op.parts);
        if (op.d > 0) {
          if (!pairs.has(id)) add(id, op.parts, ++clock);
          pairs.get(id).voters.add(voter);
        } else {
          const e = pairs.get(id);
          if (e) {
            e.voters.delete(voter);
            if (!e.voters.size) pairs.delete(id);
          }
        }
      });
      return rows(voter);
    }
  };
}

const common = { isValid: G.isSwapPair, isBlocked: G.isBlockedPair };
const P = [['plan', 'wagen'], ['wahn', 'plagen']];
const Q = [['nacht', 'licht'], ['lacht', 'nicht']];

test('votes from different browsers add up, sorted by likes', async () => {
  const tr = memTransport();
  const a = C.createCommunity({ transport: tr, storage: memStorage(), ...common, randomId: () => 'aaaa1111' });
  const b = C.createCommunity({ transport: tr, storage: memStorage(), ...common, randomId: () => 'bbbb2222' });
  assert.ok((await a.vote(P, 1)).ok);
  await b.vote(P, 1);
  await b.vote(Q, 1);
  await a.refresh(true);
  assert.deepEqual(a.list('likes').map((x) => [x.id, x.likes]), [['planwagen|wahnplagen', 2], ['lachtnicht|nachtlicht', 1]]);
  assert.equal(a.list()[0].mine, true);
  assert.equal(a.list()[1].mine, false);
});

test('voting twice never counts twice; unliking removes only my vote', async () => {
  const tr = memTransport();
  const a = C.createCommunity({ transport: tr, storage: memStorage(), ...common, randomId: () => 'aaaa1111' });
  const b = C.createCommunity({ transport: tr, storage: memStorage(), ...common, randomId: () => 'bbbb2222' });
  await a.vote(P, 1);
  await a.vote(P, 1);
  await b.vote(P, 1);
  await a.refresh(true);
  assert.equal(a.list()[0].likes, 2);
  await a.vote(P, -1);
  await a.refresh(true);
  assert.equal(a.list()[0].likes, 1);
  await b.vote(P, -1);
  await a.refresh(true);
  assert.equal(a.list().length, 0, 'entries without votes disappear');
});

test('"neueste" sorts by time added', async () => {
  const tr = memTransport();
  const a = C.createCommunity({ transport: tr, storage: memStorage(), ...common, randomId: () => 'aaaa1111' });
  await a.vote(P, 1);
  await a.vote(Q, 1);
  assert.equal(a.list('new')[0].id, 'lachtnicht|nachtlicht');
});

test('untrusted remote data is validated (new rows and old document)', async () => {
  const evilRows = [
    { parts: [['plan', 'wagen'], ['wahn', 'plagen']], t: 1, likes: 2, mine: true },
    { parts: [['<b>', 'x'], ['y', 'z']], t: 1, likes: 3 },
    { parts: [['haus', 'tür'], ['maus', 'tür']], t: 1, likes: 3 },
    { parts: [['nacht', 'licht'], ['lacht', 'nicht']], t: 1, likes: 0 },
    { parts: [['fick', 'nacht'], ['nick', 'facht']], t: 1, likes: 3 },
    { parts: [['mast', 'ferkel'], ['fast', 'merkel']], t: 1, likes: 3 },
    { parts: [['abcdefghijklmnop', 'kuss'], ['x', 'y']], t: 1, likes: 3 }
  ];
  const tr = {
    read: async () => evilRows,
    vote: async () => { throw new Error('unexpected write'); }
  };
  const c = C.createCommunity({ transport: tr, storage: memStorage(), ...common, randomId: () => 'cccc3333' });
  await c.refresh(true);
  assert.deepEqual(c.list().map((x) => [x.id, x.likes]), [['planwagen|wahnplagen', 2]]);

  // Old cached document shape from api.restful-api.dev: voters as a set.
  const old = {
    v: 1,
    pairs: {
      ok: { p: [['plan', 'wagen'], ['wahn', 'plagen']], t: 1, v: ['cccc3333', 'zzzz9999'] },
      duplicateVoter: { p: [['plan', 'wagen'], ['wahn', 'plagen']], t: 2, v: ['cccc3333', 'zzzz9999', 'cccc3333'] },
      noVotes: { p: [['nacht', 'licht'], ['lacht', 'nicht']], t: 1, v: [] },
      badVoter: { p: [['nacht', 'licht'], ['lacht', 'nicht']], t: 1, v: ['<script>'] },
      blocked: { p: [['fick', 'nacht'], ['nick', 'facht']], t: 1, v: ['abcd1234'] }
    }
  };
  const m = c._normalize(old);
  assert.deepEqual(Array.from(m.values()).map((x) => [x.id, x.likes, x.mine]), [['planwagen|wahnplagen', 2, true]]);
});

test('offline votes are queued, survive a reload and are sent later', async () => {
  const tr = memTransport();
  let down = true;
  const realVote = tr.vote;
  tr.vote = async (voter, ops) => {
    if (down) throw Object.assign(new Error('HTTP 503'), { status: 503 });
    return realVote(voter, ops);
  };
  const storage = memStorage();
  const a = C.createCommunity({ transport: tr, storage, ...common, randomId: () => 'dddd4444' });
  const s = await a.vote(Q, 1);
  assert.equal(s.ok, false);
  assert.equal(s.pending, 1);
  assert.equal(s.error.status, 503);
  assert.equal(a.list()[0].likes, 1, 'optimistic local state');

  const reloaded = C.createCommunity({ transport: tr, storage, ...common });
  assert.equal(reloaded.status().pending, 1);
  down = false;
  const done = await reloaded.sync();
  assert.ok(done.ok);
  assert.equal(done.pending, 0);
  assert.equal(reloaded.list()[0].likes, 1);
  assert.equal(tr.pairs.size, 1);
});

test('queued votes from the old document storage keep working after the switch', async () => {
  const storage = memStorage();
  storage.set('fm_voter_v1', 'eeee5555');
  storage.set('fm_community_v1', {
    t: 1,
    data: { v: 1, pairs: { 'planwagen|wahnplagen': { p: P, t: 5, v: ['eeee5555', 'zzzz9999'] } } }
  });
  storage.set('fm_community_pending_v1', [
    { id: 'lachtnicht|nachtlicht', parts: Q, d: 1, ts: 6 },
    { id: 'planwagen|wahnplagen', parts: P, d: 1, ts: 7 }
  ]);
  const tr = memTransport([{ parts: P, t: 5, voters: ['eeee5555', 'zzzz9999'] }]);
  const c = C.createCommunity({ transport: tr, storage, ...common });
  assert.equal(c.status().pending, 2);
  assert.deepEqual(c.list().map((x) => [x.id, x.likes, x.mine]), [['planwagen|wahnplagen', 2, true]]);

  const s = await c.sync();
  assert.ok(s.ok);
  assert.equal(s.pending, 0);
  assert.deepEqual(c.list().map((x) => [x.id, x.likes]), [['planwagen|wahnplagen', 2], ['lachtnicht|nachtlicht', 1]]);
  assert.equal(c.hasVoted(P), true);
});

test('an unsent like followed by an unlike cancels out', async () => {
  const tr = memTransport();
  tr.read = async () => { throw new Error('offline'); };
  tr.vote = async () => { throw new Error('offline'); };
  const a = C.createCommunity({ transport: tr, storage: memStorage(), ...common, randomId: () => 'ffff6666' });
  await a.vote(P, 1);
  assert.equal(a.status().pending, 1);
  await a.vote(P, -1);
  assert.equal(a.status().pending, 0);
  assert.equal(a.list().length, 0);
});

test('sharing several pairs costs one request', async () => {
  const tr = memTransport();
  const a = C.createCommunity({ transport: tr, storage: memStorage(), ...common, randomId: () => 'gggg7777' });
  await a.voteMany([P, Q], 1);
  assert.deepEqual(tr.log, ['VOTE']);
  assert.equal(tr.pairs.size, 2);
});

test('fresh data is not fetched again; the cache survives a reload', async () => {
  const tr = memTransport();
  const storage = memStorage();
  const a = C.createCommunity({ transport: tr, storage, ...common, randomId: () => 'hhhh8888' });
  await a.vote(P, 1);
  tr.log.length = 0;
  await a.refresh(false);
  assert.deepEqual(tr.log, [], 'no request while the copy is fresh');
  const offline = C.createCommunity({ transport: { read: async () => { throw new Error('offline'); }, vote: async () => { throw new Error('offline'); } }, storage, ...common });
  assert.equal(offline.list().length, 1);
  assert.equal(offline.list()[0].mine, true);
});

test('invalid pairs are never sent', async () => {
  const tr = memTransport();
  const a = C.createCommunity({ transport: tr, storage: memStorage(), ...common, randomId: () => 'iiii9999' });
  const s = await a.vote([['rost', 'eimer'], ['ost', 'eimer']], 1);
  assert.equal(s.invalid, true);
  assert.deepEqual(tr.log, []);
});

test('supabaseTransport calls the two RPCs with the anon key', async () => {
  const calls = [];
  const row = { id: 'planwagen|wahnplagen', parts: P, t: 5, likes: 1, mine: true };
  const fakeFetch = async (url, init) => {
    calls.push([url, init]);
    return { ok: true, status: 200, json: async () => [row] };
  };
  const t = C.supabaseTransport({ url: 'https://proj.supabase.co/', key: 'anon-key', fetch: fakeFetch });

  assert.deepEqual(await t.read('aaaa1111'), [row]);
  assert.equal(calls[0][0], 'https://proj.supabase.co/rest/v1/rpc/community_list');
  assert.equal(calls[0][1].method, 'POST');
  assert.equal(calls[0][1].headers.apikey, 'anon-key');
  assert.equal(calls[0][1].headers.Authorization, 'Bearer anon-key');
  assert.deepEqual(JSON.parse(calls[0][1].body), { p_voter: 'aaaa1111' });

  await t.vote('aaaa1111', [{ parts: P, d: 1 }, { parts: Q, d: -1 }]);
  assert.equal(calls[1][0], 'https://proj.supabase.co/rest/v1/rpc/community_vote');
  assert.deepEqual(JSON.parse(calls[1][1].body), { p_voter: 'aaaa1111', p_ops: [{ parts: P, d: 1 }, { parts: Q, d: -1 }] });
});

test('supabaseTransport reports HTTP errors and an unconfigured project', async () => {
  const failing = C.supabaseTransport({
    url: 'https://proj.supabase.co',
    key: 'anon-key',
    fetch: async () => ({ ok: false, status: 503, json: async () => ({ message: 'down' }) })
  });
  await assert.rejects(() => failing.read('aaaa1111'), (err) => err.status === 503 && /down/.test(err.message));

  const empty = C.supabaseTransport({ url: '', key: '', fetch: async () => { throw new Error('must not fetch'); } });
  await assert.rejects(() => empty.read('aaaa1111'), (err) => err.unconfigured === true);

  const c = C.createCommunity({ transport: empty, storage: memStorage(), ...common, randomId: () => 'jjjj0000' });
  const s = await c.vote(P, 1);
  assert.equal(s.ok, false);
  assert.equal(s.pending, 1);
  assert.equal(s.error.unconfigured, true);
});
