'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../web/assets/generator.js');
const C = require('../web/assets/community.js');

function memStorage() {
  const m = new Map();
  return { get: (k, f) => (m.has(k) ? JSON.parse(m.get(k)) : f), set: (k, v) => m.set(k, JSON.stringify(v)) };
}

function memTransport(initial) {
  let doc = initial || { v: 1, pairs: {} };
  const log = [];
  return {
    log,
    doc: () => doc,
    async read() { log.push('GET'); return JSON.parse(JSON.stringify(doc)); },
    async write(d) { log.push('PUT'); doc = JSON.parse(JSON.stringify(d)); }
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
  let t = 1000;
  const a = C.createCommunity({ transport: tr, storage: memStorage(), ...common, randomId: () => 'aaaa1111', now: () => (t += 10) });
  await a.vote(P, 1);
  await a.vote(Q, 1);
  assert.equal(a.list('new')[0].id, 'lachtnicht|nachtlicht');
});

test('untrusted remote data is validated', async () => {
  const evil = {
    v: 1,
    pairs: {
      ok: { p: [['plan', 'wagen'], ['wahn', 'plagen']], t: 1, v: ['abcd1234'] },
      junk: { p: [['<b>', 'x'], ['y', 'z']], t: 1, v: ['abcd1234'] },
      notRule: { p: [['haus', 'tür'], ['maus', 'tür']], t: 1, v: ['abcd1234'] },
      noVotes: { p: [['nacht', 'licht'], ['lacht', 'nicht']], t: 1, v: [] },
      badVoter: { p: [['nacht', 'licht'], ['lacht', 'nicht']], t: 1, v: ['<script>'] },
      blocked: { p: [['fick', 'nacht'], ['nick', 'facht']], t: 1, v: ['abcd1234'] },
      political: { p: [['mast', 'ferkel'], ['fast', 'merkel']], t: 1, v: ['abcd1234'] },
      tooLong: { p: [['abcdefghijklmnop', 'kuss'], ['x', 'y']], t: 1, v: ['abcd1234'] },
      duplicate: { p: [['wahn', 'plagen'], ['plan', 'wagen']], t: 2, v: ['abcd1234', 'zzzz9999', 'abcd1234'] }
    }
  };
  const c = C.createCommunity({ transport: memTransport(evil), storage: memStorage(), ...common, randomId: () => 'cccc3333' });
  await c.refresh(true);
  assert.deepEqual(c.list().map((x) => [x.id, x.likes]), [['planwagen|wahnplagen', 2]]);
});

test('offline votes are queued, survive a reload and are sent later', async () => {
  const tr = memTransport();
  let down = true;
  const read = tr.read;
  tr.read = async () => {
    if (down) throw Object.assign(new Error('HTTP 429'), { status: 429 });
    return read();
  };
  const storage = memStorage();
  const a = C.createCommunity({ transport: tr, storage, ...common, randomId: () => 'dddd4444' });
  const s = await a.vote(Q, 1);
  assert.equal(s.ok, false);
  assert.equal(s.pending, 1);
  assert.equal(s.error.status, 429);
  assert.equal(a.list()[0].likes, 1, 'optimistic local state');

  const reloaded = C.createCommunity({ transport: tr, storage, ...common });
  assert.equal(reloaded.status().pending, 1);
  down = false;
  const done = await reloaded.sync();
  assert.ok(done.ok);
  assert.equal(done.pending, 0);
  assert.equal(Object.keys(tr.doc().pairs).length, 1);
});

test('an unsent like followed by an unlike cancels out', async () => {
  const tr = memTransport();
  tr.read = async () => { throw new Error('offline'); };
  const a = C.createCommunity({ transport: tr, storage: memStorage(), ...common, randomId: () => 'eeee5555' });
  await a.vote(P, 1);
  assert.equal(a.status().pending, 1);
  await a.vote(P, -1);
  assert.equal(a.status().pending, 0);
});

test('sharing several pairs costs one read and one write', async () => {
  const tr = memTransport();
  const a = C.createCommunity({ transport: tr, storage: memStorage(), ...common, randomId: () => 'ffff6666' });
  await a.voteMany([P, Q], 1);
  assert.deepEqual(tr.log, ['GET', 'PUT']);
  assert.equal(Object.keys(tr.doc().pairs).length, 2);
});

test('fresh data is not fetched again; the cache survives a reload', async () => {
  const tr = memTransport();
  const storage = memStorage();
  const a = C.createCommunity({ transport: tr, storage, ...common, randomId: () => 'gggg7777' });
  await a.vote(P, 1);
  tr.log.length = 0;
  await a.refresh(false);
  assert.deepEqual(tr.log, [], 'no request while the copy is fresh');
  const offline = C.createCommunity({ transport: { read: async () => { throw new Error('offline'); }, write: async () => {} }, storage, ...common });
  assert.equal(offline.list().length, 1);
});

test('invalid pairs are never sent', async () => {
  const tr = memTransport();
  const a = C.createCommunity({ transport: tr, storage: memStorage(), ...common, randomId: () => 'hhhh8888' });
  const s = await a.vote([['rost', 'eimer'], ['ost', 'eimer']], 1);
  assert.equal(s.invalid, true);
  assert.deepEqual(tr.log, []);
});

test('restfulTransport talks to the public JSON endpoint', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push([init.method, url, init.body]);
    return { ok: true, status: 200, json: async () => ({ id: 'x', name: 'n', data: { v: 1, pairs: {} } }) };
  };
  const t = C.restfulTransport({ id: 'abc123', fetch: fakeFetch, name: 'fastmerkel-test' });
  assert.deepEqual(await t.read(), { v: 1, pairs: {} });
  await t.write({ v: 1, pairs: {} });
  assert.equal(calls[0][0], 'GET');
  assert.equal(calls[0][1], 'https://api.restful-api.dev/objects/abc123');
  assert.equal(calls[1][0], 'PUT');
  assert.deepEqual(JSON.parse(calls[1][2]), { name: 'fastmerkel-test', data: { v: 1, pairs: {} } });
});
