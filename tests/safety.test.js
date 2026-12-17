'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../web/assets/safety.js');

test('sexual, vulgar, violent, disgusting and hateful words are blocked', () => {
  ['poppen', 'Poppen', 'Showerpoppen', 'Hure', 'Arschloch', 'Fotze', 'Wichser', 'Pimmel', 'Porno', 'Nutte',
    'Kopfschuss', 'Mörder', 'Totschlag', 'Hinrichtung', 'Folter', 'Leichenwagen', 'erschossen', 'erhängt',
    'Eiter', 'Erbrechen', 'Kotze', 'Kacke', 'Scheiße', 'Durchfall', 'Neger', 'Zigeuner', 'Hitler', 'Nazi', 'Sex'
  ].forEach((w) => assert.equal(S.isBlockedWord(w), true, w + ' should be blocked'));
});

test('politics and politicians are blocked, including Merkel', () => {
  ['Merkel', 'Fastmerkel', 'Merkels', 'Scholz', 'Putin', 'Trump', 'Biden', 'Obama', 'Wagenknecht', 'Söder',
    'Bundestag', 'Regierung', 'Kanzleramt', 'Politiker', 'Partei', 'Wahlkampf', 'Koalition', 'Reichstag', 'AfD', 'SPD'
  ].forEach((w) => assert.equal(S.isBlockedWord(w), true, w + ' should be blocked'));
});

test('everyday words that merely contain a stem stay allowed', () => {
  ['Marschroute', 'Warschau', 'Methoden', 'Fassade', 'trotzen', 'Strotz', 'Verbrechen', 'verhängen', 'schwanken',
    'wanken', 'gleichen', 'vergleichen', 'Blindschleiche', 'weiter', 'Leiter', 'Arbeiter', 'Regiment', 'Regimen',
    'unparteiisch', 'Trumpf', 'Kohlrabi', 'Rotkohl', 'Hausmeister', 'Planwagen', 'Sexte', 'Essex', 'Kotflügel',
    'Harsch', 'Barsch', 'Klarschrift', 'sklerotisch', 'Ministrant', 'Weideland', 'Quelleninhalte', 'Wahnplagen',
    'Heidekraut', 'Kreidehaut', 'Nachtlicht', 'Lachtnicht', 'Rosteimer', 'Metroröhre', 'Baumschaden', 'Wiesenrampe'
  ].forEach((w) => assert.equal(S.isBlockedWord(w), false, w + ' should be allowed'));
});

test('isBlockedPair checks both words and each of the four parts', () => {
  assert.equal(S.isBlockedPair([['plan', 'wagen'], ['wahn', 'plagen']]), false);
  assert.equal(S.isBlockedPair([['power', 'shoppen'], ['shower', 'poppen']]), true);
  assert.equal(S.isBlockedPair([['mast', 'ferkel'], ['fast', 'merkel']]), true);
  assert.equal(S.isBlockedPair([['schopf', 'kuss'], ['kopf', 'schuss']]), true, '"Kopfschuss" is violent');
  assert.equal(S.isBlockedPair([['kopf', 'ball'], ['schopf', 'ball']]), false, 'Kopf alone is fine');
  assert.equal(S.isBlockedPair([['kopfs', 'chuss'], ['x', 'y']]), true, 'the whole word counts, not only the parts');
  assert.equal(S.isBlockedPair('nonsense'), true);
});

test('search texts are checked word by word', () => {
  assert.equal(S.isBlockedText('shower poppen'), true);
  assert.equal(S.isBlockedText('schöner Wagen'), false);
});

test('no pictures for bathing, showering and bare-skin words', () => {
  ['schaumbad', 'Schaumbaden', 'dusche', 'duschen', 'Duschkabine', 'rücken', 'Rückenlage', 'Rückenmark', 'badewanne',
    'bad', 'haut', 'körper', 'bauch', 'brust', 'sauna', 'bikini', 'nackt', 'merkel', 'poppen'
  ].forEach((w) => assert.equal(S.isSensitiveImageTerm(w), true, w));
  ['Buchrücken', 'Bergrücken', 'wagen', 'baum', 'kurbad', 'planwagen', 'plagen', 'u-bahn', 'karotte', 'kuss', 'eimer'
  ].forEach((w) => assert.equal(S.isSensitiveImageTerm(w), false, w));
});

test('picture metadata: nudity, bathing, gore, medical shock and politics are recognised', () => {
  [['Nude women'], ['Bubble bath', 'People in bathrooms'], ['Male human backs'], ['IMG_Duschender.jpg'],
    ['Category:Surgery'], ['Corpses'], ['Gunshot wounds'], ['Skin diseases'], ['Kategorie:Nacktheit'],
    ['Politicians of Germany'], ['Chancellors of Germany'], ['Kategorie:Bundeskanzler (Deutschland)'],
    ['Kategorie:Mitglied des Deutschen Bundestages'], ['Elections in Germany'], ['Kategorie:Partei (Deutschland)']
  ].forEach((m) => assert.equal(S.isSensitiveMeta(m), true, JSON.stringify(m)));
  [['Tree rings', 'Dendrochronology'], ['Calluna vulgaris', 'Flowers of Germany'], ['Sand bucket'],
    ['Carrots'], ['Bahnwagen_Pferdewagen.jpg'], ['Galeries Lafayette'], ['Kategorie:Verkehrsmittel']
  ].forEach((m) => assert.equal(S.isSensitiveMeta(m), false, JSON.stringify(m)));
});

test('the build scripts can read the same lists', () => {
  assert.ok(S.STEMS.length > 150 && S.EXACT.length > 10 && S.EXCEPTIONS.length > 5);
  S.STEMS.forEach((s) => assert.equal(typeof s, 'string'));
});
