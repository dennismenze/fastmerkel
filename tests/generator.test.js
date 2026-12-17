'use strict';
// Run all tests:  node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');

global.window = global;
require('../web/assets/dictionary.js');
const dict = global.FASTMERKEL_DICT;
const G = require('../web/assets/generator.js');
const gen = G.createGenerator(dict);

const pairOf = (a, c) => {
  const r = gen._pairFromAnchor(a, c);
  return r && r.pair;
};

test('splitOnset separates the initial sound', () => {
  assert.deepEqual(G.splitOnset('plan'), ['pl', 'an']);
  assert.deepEqual(G.splitOnset('schwan'), ['schw', 'an']);
  assert.deepEqual(G.splitOnset('qualle'), ['qu', 'alle']);
  assert.deepEqual(G.splitOnset('ohm'), ['', 'ohm']);
});

test('phoneticKey merges spellings that sound alike', () => {
  const alike = [['an', 'ahn'], ['aal', 'al'], ['eite', 'aite'], ['uchs', 'ux'], ['ohren', 'oren'],
    ['ad', 'at'], ['ir', 'ihr'], ['iel', 'il'], ['ahre', 'aare'], ['eu', 'äu']];
  alike.forEach(([x, y]) => assert.equal(G.phoneticKey(x), G.phoneticKey(y), x + ' ~ ' + y));
  const different = [['an', 'ann'], ['ein', 'in'], ['ach', 'ak'], ['ust', 'ost']];
  different.forEach(([x, y]) => assert.notEqual(G.phoneticKey(x), G.phoneticKey(y), x + ' !~ ' + y));
});

test('classic: Mast+Ferkel -> Fast+Merkel', () => {
  const p = pairOf('mast', 'ferkel');
  assert.deepEqual(p.words, ['Mastferkel', 'Fastmerkel']);
  assert.equal(G.swapNotes(p.parts).length, 0);
});

test('homophones count: Plan+Wagen -> Wahn+Plagen, not "Wan"', () => {
  const p = pairOf('plan', 'wagen');
  assert.deepEqual(p.words, ['Planwagen', 'Wahnplagen']);
  assert.deepEqual(G.swapNotes(p.parts), [['wan', 'wahn']]);
  assert.equal(p.homophone, true);
});

test('more homophone examples', () => {
  assert.deepEqual(pairOf('wahl', 'seite').words, ['Wahlseite', 'Saalweite']);
  assert.deepEqual(pairOf('lohn', 'tage').words, ['Lohntage', 'Tonlage']);
  assert.deepEqual(pairOf('ein', 'reiher').words, ['Einreiher', 'Reineier']);
});

test('swapping equal remainders only reverses the parts and is rejected', () => {
  assert.equal(pairOf('auf', 'lauf'), null);
  assert.equal(G.isSwapPair([['auf', 'lauf'], ['lauf', 'auf']]), false);
});

test('swapNotes / isSwapPair work in both directions and reject non-swaps', () => {
  assert.ok(G.isSwapPair([['plan', 'wagen'], ['wahn', 'plagen']]));
  assert.ok(G.isSwapPair([['wahn', 'plagen'], ['plan', 'wagen']]));
  assert.equal(G.isSwapPair([['rost', 'eimer'], ['ost', 'eimer']]), false);
  assert.equal(G.isSwapPair([['a', 'b'], ['c', 'd']]), false);
  assert.equal(G.isSwapPair([['plan', 'wagen']]), false);
});

test('every stored anchor yields a valid pair in its quality class', () => {
  let total = 0;
  Object.keys(dict.anchors).forEach((tier) => {
    dict.anchors[tier].forEach((entry) => {
      const i = entry.indexOf(',');
      const r = gen._pairFromAnchor(entry.slice(0, i), entry.slice(i + 1));
      total++;
      assert.ok(r, 'anchor without pair: ' + entry);
      assert.equal(String(r.quality), tier, 'class != tier for ' + entry);
    });
  });
  assert.ok(total > 10000, 'expected a large anchor pool, got ' + total);
});

test('generated pairs follow the rule and only use real dictionary words', () => {
  const words = new Set();
  Object.keys(dict.groups).forEach((rem) => dict.groups[rem].forEach((w) => words.add(w.replace(/!+$/, '').toLowerCase())));
  const check = (p, mode) => {
    assert.ok(G.isSwapPair(p.parts), mode + ' pair breaks the rule: ' + p.words);
    p.parts.flat().forEach((part) => assert.match(part, /^[a-zäöüß]+$/, 'odd characters in ' + p.words));
    // the swapped (second) word consists of dictionary words
    const swapped = p.parts[1];
    const original = p.parts[0];
    const verify = mode === 'anchor' ? swapped : swapped.concat(original);
    verify.forEach((w) => assert.ok(words.has(w), 'not a dictionary word: "' + w + '" in ' + p.words));
    G.BLOCKED.forEach((b) => assert.ok(p.words.join(' ').toLowerCase().indexOf(b) === -1, 'blocked term in ' + p.words));
  };
  for (let i = 0; i < 1500; i++) check(gen.next({ wild: false }), 'anchor');
  for (let i = 0; i < 300; i++) check(gen.next({ wild: true }), 'wild');
});

test('some generated pairs use sound-alike spellings', () => {
  let homophones = 0;
  for (let i = 0; i < 600; i++) if (gen.next({ wild: false }).homophone) homophones++;
  assert.ok(homophones > 20, 'expected homophone pairs, got ' + homophones);
});

test('search finds a pair by either spelling of the sound', () => {
  assert.ok(gen.searchGenerated('wahnplagen', 5).some((p) => p.words[0] === 'Planwagen'));
  assert.ok(gen.searchGenerated('wanplagen', 5).some((p) => p.words[0] === 'Planwagen'));
  assert.ok(gen.searchGenerated('planwagen', 5).some((p) => p.words[1] === 'Wahnplagen'));
});

test('images: the generator asks for the compound first, then the second part', () => {
  const p = pairOf('plan', 'wagen');
  assert.deepEqual(p.queries, ['planwagen', 'wahnplagen']);
  assert.deepEqual(p.fallbackQueries, ['wagen', 'plagen']);
});
