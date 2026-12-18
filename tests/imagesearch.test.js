'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const IS = require('../web/assets/imagesearch.js');

const json = (body) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => body });
const thumb = (name) => ({ source: 'https://upload.wikimedia.org/x/' + name + '.jpg', width: 800, height: 600 });

// Fake MediaWiki: `routes` decide the answer from the request parameters.
function fakeFetch(routes) {
  const seen = [];
  const fn = async (url) => {
    const u = new URL(url);
    const params = Object.fromEntries(u.searchParams.entries());
    const host = u.hostname;
    seen.push({ host, params });
    for (const route of routes) {
      const answer = route(host, params);
      if (answer) return answer;
    }
    return json({ batchcomplete: true });
  };
  fn.seen = seen;
  return fn;
}

const make = (routes) => {
  const f = fakeFetch(routes);
  return { search: IS.create({ fetch: f, retryDelay: 0 }), fetch: f };
};

test('commonsRelevance prefers files named after the subject', () => {
  const r = IS.commonsRelevance;
  assert.equal(r('File:Baumring.jpg', 'baumring'), 100);
  assert.equal(r('File:Planwagen Wildpark Alte Fasanerie Klein-Auheim Juni 2012.JPG', 'planwagen'), 60);
  assert.equal(r('File:Gold ring.jpg', 'ring'), 40);
  assert.equal(r('File:Ringen 2008.jpg', 'ring'), 0, 'must not match inside another word');
  assert.equal(r('File:Ring-tailed lemur.jpg', 'ring'), 0, 'hyphenated compounds are another subject');
  assert.equal(r('File:Stiel-Eiche an der Kirche in Ladeburg, Krone hoch.JPG', 'stiel'), 0);
  assert.equal(r('File:Sögel - L53 - Wahn - Heimatstein 01 ies.jpg', 'wahn'), 0, 'long names that merely contain the word');
});

test('stemVariants only suggests conservative singulars', () => {
  assert.deepEqual(IS.stemVariants('baumringe'), ['baumring']);
  assert.deepEqual(IS.stemVariants('kuss'), []);
  assert.deepEqual(IS.stemVariants('ring'), []);
});

// Answer for "which categories does this picture file have?"
const fileInfo = (categories) => (host, p) => {
  if ((host === 'commons.wikimedia.org' || host === 'de.wikipedia.org') && /^File:/.test(p.titles || '')) {
    return json({ query: { pages: [{
      title: p.titles,
      categories: categories.map((c) => ({ title: 'Category:' + c })),
      imageinfo: [{ extmetadata: {} }]
    }] } });
  }
  return null;
};

test('the compound is searched first and redirects are followed (Baumring -> Jahresring)', async () => {
  const { search, fetch } = make([fileInfo(['Tree rings', 'Dendrochronology']), (host, p) => {
    if (host === 'de.wikipedia.org' && p.titles === 'baumring') {
      return json({ query: {
        normalized: [{ from: 'baumring', to: 'Baumring' }],
        redirects: [{ from: 'Baumring', to: 'Jahresring' }],
        pages: [{ title: 'Jahresring', pageimage: 'Tree_rings.jpg', thumbnail: thumb('Tree_rings') }]
      } });
    }
    return null;
  }]);
  const r = await search.lookup('Baumring');
  assert.equal(r.p, 'Jahresring');
  assert.equal(r.src, 'wiki');
  assert.equal(fetch.seen.length, 2, 'the article plus one look at the picture file');
  assert.equal(fetch.seen[0].params.titles, 'baumring', 'the compound is asked for first');
});

test('disambiguation page "Ring" resolves to the jewelry ring, never to "Ringen"', async () => {
  const lead = '\'\'\'Ring\'\'\' steht für:\n* [[Ring (Schmuck)]], kleiner Schmuckgegenstand\n* [[Ring (Familienname)]], Familienname\n* [[Ringen]], ein Kampfsport\n* [[Ring (Heraldik)]]';
  const { search, fetch } = make([(host, p) => {
    if (host !== 'de.wikipedia.org') return null;
    if (p.titles === 'ring' && !p.rvprop) {
      return json({ query: { pages: [{ title: 'Ring', pageprops: { disambiguation: '' } }] } });
    }
    if (p.rvprop === 'content') {
      return json({ query: { pages: [{ title: 'Ring', revisions: [{ slots: { main: { content: lead } } }] }] } });
    }
    if (p.titles && p.titles.indexOf('Ring (Schmuck)') !== -1) {
      return json({ query: { pages: [
        { title: 'Ring (Familienname)' },
        { title: 'Ring (Schmuck)', pageimage: 'Ring_Paul_II.jpg', thumbnail: thumb('Ring_Paul_II') },
        { title: 'Ring (Heraldik)', thumbnail: thumb('Heraldik') }
      ] } });
    }
    return null;
  }]);
  const r = await search.lookup('ring');
  assert.equal(r.p, 'Ring (Schmuck)');
  const asked = fetch.seen.map((s) => s.params.titles || s.params.gsrsearch).join(' | ');
  assert.ok(asked.indexOf('Ringen') === -1, 'unrelated link must not be requested: ' + asked);
});

test('article search only accepts the term itself', async () => {
  const { search } = make([(host, p) => {
    if (host === 'de.wikipedia.org' && p.generator === 'search') {
      return json({ query: { pages: [
        { title: 'Ringen', index: 1, thumbnail: thumb('Ringen') },
        { title: 'Ring Ring', index: 2, thumbnail: thumb('RingRing') }
      ] } });
    }
    if (host === 'de.wikipedia.org' && p.titles) {
      return json({ query: { pages: [{ title: 'Ringx', missing: true }] } });
    }
    return null;
  }]);
  assert.equal(await search.lookup('ringx'), null);
});

test('Commons is used when there is no article; best-named photo wins', async () => {
  const file = (title, index, name) => ({
    title, index,
    imageinfo: [{ thumburl: 'https://upload.wikimedia.org/c/' + name + '.jpg', thumbwidth: 720, thumbheight: 480,
      descriptionurl: 'https://commons.wikimedia.org/wiki/' + encodeURIComponent(title),
      extmetadata: { Artist: { value: '<a>Max</a>' }, LicenseShortName: { value: 'CC BY-SA 4.0' } } }]
  });
  const { search } = make([(host, p) => {
    if (host === 'de.wikipedia.org' && p.titles) return json({ query: { pages: [{ title: 'Heidekraut', missing: true }] } });
    if (host === 'commons.wikimedia.org') {
      return json({ query: { pages: [
        file('File:Sögel - Wahn - Heimatstein - Stein 01 ies.jpg', 1, 'a'),
        file('File:Heidekraut Landschaft.svg', 2, 'b'),
        file('File:Gold Heidekraut Blüte.jpg', 3, 'c'),
        file('File:Heidekraut blossom.jpg', 4, 'd')
      ] } });
    }
    return null;
  }]);
  const r = await search.lookup('heidekraut');
  assert.equal(r.src, 'commons');
  assert.equal(r.p, 'Heidekraut blossom.jpg');
  assert.match(r.by, /Max · CC BY-SA 4\.0 · Wikimedia Commons/);
});

test('a temporary API error is reported as transient, not as "no image"', async () => {
  const { search } = make([(host, p) => {
    if (host === 'de.wikipedia.org' && p.titles) return json({ query: { pages: [{ title: 'Xyz', missing: true }] } });
    if (host === 'commons.wikimedia.org') return json({ error: { code: 'cirrussearch-too-busy-error' } });
    if (host === 'api.openverse.org') return { ok: false, status: 429, headers: { get: () => null }, json: async () => ({}) };
    return null;
  }]);
  const r = await search.lookup('xyzabc');
  assert.deepEqual(r, { none: true, transient: true });
});

test('a rate limit stops the remaining sources', async () => {
  const { search, fetch } = make([() => ({ ok: false, status: 429, headers: { get: () => null }, json: async () => ({}) })]);
  const r = await search.lookup('wagen');
  assert.deepEqual(r, { none: true, transient: true });
  assert.equal(fetch.seen.length, 2, 'only the first request and its single retry');
});

test('flag and logo thumbnails are not used as the picture of a word', async () => {
  const { search } = make([(host, p) => {
    if (host === 'de.wikipedia.org' && p.titles) {
      return json({ query: { pages: [{ title: 'Wiesbach', pageimage: 'Wappen_Wiesbach.svg.png', thumbnail: thumb('Wappen') }] } });
    }
    return null;
  }]);
  assert.equal(await search.lookup('wiesbach'), null);
});

test('Openverse is a bonus source: its failure alone is a definite "no image" and it then rests', async () => {
  let openverseCalls = 0;
  const { search } = make([(host, p) => {
    if (host === 'de.wikipedia.org' && p.titles) return json({ query: { pages: [{ title: 'Xyz', missing: true }] } });
    if (host === 'commons.wikimedia.org') return json({ query: { pages: [] } });
    if (host === 'api.openverse.org') {
      openverseCalls++;
      return { ok: false, status: 429, headers: { get: () => null }, json: async () => ({}) };
    }
    return null;
  }]);
  assert.equal(await search.lookup('xyzabc'), null);
  const callsAfterFirst = openverseCalls;
  assert.ok(callsAfterFirst >= 1);
  assert.equal(await search.lookup('qrstuv'), null);
  assert.equal(openverseCalls, callsAfterFirst, 'no further Openverse requests while it rests');
});

// ------------------------------------------------------------ content filter
test('no picture is looked up for sensitive words (no request at all)', async () => {
  for (const term of ['dusche', 'schaumbad', 'rücken', 'rückenlage', 'merkel', 'poppen', 'bundestag']) {
    const { search, fetch } = make([]);
    assert.equal(await search.lookup(term), null, term);
    assert.equal(fetch.seen.length, 0, 'no request for ' + term);
  }
});

test('an article in a sensitive category is skipped', async () => {
  const article = (cats) => (host, p) => {
    if (host === 'de.wikipedia.org' && p.titles === 'xyzabc') {
      return json({ query: { pages: [{ title: 'Xyzabc', pageimage: 'Foto.jpg', thumbnail: thumb('Foto'),
        categories: cats.map((c) => ({ title: 'Kategorie:' + c })) }] } });
    }
    return null;
  };
  assert.equal((await make([fileInfo([]), article(['Nacktheit'])]).search.lookup('xyzabc')), null);
  assert.equal((await make([fileInfo([]), article(['Politiker (21. Jahrhundert)'])]).search.lookup('xyzabc')), null);
  const ok = await make([fileInfo([]), article(['Verkehrsmittel'])]).search.lookup('xyzabc');
  assert.equal(ok && ok.p, 'Xyzabc');
});

test('a picture file with sensitive categories or name is rejected', async () => {
  const article = (file) => (host, p) => {
    if (host === 'de.wikipedia.org' && p.titles === 'xyzabc') {
      return json({ query: { pages: [{ title: 'Xyzabc', pageimage: file, thumbnail: thumb('Foto') }] } });
    }
    return null;
  };
  assert.equal(await make([fileInfo(['Nude women']), article('Foto.jpg')]).search.lookup('xyzabc'), null);
  assert.equal(await make([fileInfo(['Bubble bath', 'People in bathrooms']), article('Schaumbad.JPG')]).search.lookup('xyzabc'), null);
  assert.equal(await make([fileInfo(['Male human backs']), article('Human_back.jpg')]).search.lookup('xyzabc'), null);
  assert.equal(await make([fileInfo([]), article('IMG_Duschender.jpg')]).search.lookup('xyzabc'), null, 'file name alone is enough');
  assert.equal(await make([fileInfo(['Politicians of Germany']), article('Foto.jpg')]).search.lookup('xyzabc'), null);
  const ok = await make([fileInfo(['Tree rings']), article('Tree_rings.jpg')]).search.lookup('xyzabc');
  assert.equal(ok && ok.p, 'Xyzabc');
});

test('Commons search results with sensitive categories are skipped, the next clean one is used', async () => {
  const file = (title, index, categories) => ({
    title, index,
    imageinfo: [{ thumburl: 'https://upload.wikimedia.org/c/' + index + '.jpg', thumbwidth: 720, thumbheight: 480,
      descriptionurl: 'https://commons.wikimedia.org/wiki/' + encodeURIComponent(title),
      extmetadata: { Categories: { value: categories.join('|') } } }]
  });
  const { search } = make([(host, p) => {
    if (host === 'de.wikipedia.org' && p.titles) return json({ query: { pages: [{ title: 'Heidekraut', missing: true }] } });
    if (host === 'commons.wikimedia.org') {
      return json({ query: { pages: [
        file('File:Heidekraut Frau.jpg', 1, ['Nude women', 'Calluna']),
        file('File:Heidekraut Wahlkampf.jpg', 2, ['Elections in Germany']),
        file('File:Heidekraut blossom.jpg', 3, ['Calluna vulgaris', 'Flowers of Germany'])
      ] } });
    }
    return null;
  }]);
  const r = await search.lookup('heidekraut');
  assert.equal(r.p, 'Heidekraut blossom.jpg');
});

test('Openverse results flagged as mature or sensitive are skipped', async () => {
  const item = (extra) => Object.assign({ title: 'Xyzabc view', thumbnail: 'https://example.org/a.jpg', width: 800, height: 600,
    tags: [{ name: 'xyzabc' }], license: 'by', license_version: '4.0', creator: 'A' }, extra);
  const run = (extra) => make([(host, p) => {
    if (host === 'de.wikipedia.org' && p.titles) return json({ query: { pages: [{ title: 'Xyzabc', missing: true }] } });
    if (host === 'commons.wikimedia.org') return json({ query: { pages: [] } });
    if (host === 'api.openverse.org') return json({ results: [item(extra)] });
    return null;
  }]).search.lookup('xyzabc');
  assert.equal((await run({ mature: true })), null);
  assert.equal((await run({ unstable__sensitivity: ['sensitive_text'] })), null);
  assert.equal((await run({ tags: [{ name: 'xyzabc' }, { name: 'nude' }] })), null);
  const ok = await run({});
  assert.equal(ok && ok.src, 'openverse');
});

// ------------------------------------------------------------- image sizes
test('Wikimedias thumbnails can be rewritten to the standard smaller buckets', () => {
  const bach = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/ba/WeesenerBach.JPG/960px-WeesenerBach.JPG';
  assert.equal(IS.thumbAtWidth(bach, 500),
    'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/ba/WeesenerBach.JPG/500px-WeesenerBach.JPG');
  assert.equal(IS.thumbAtWidth(bach, 330),
    'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/ba/WeesenerBach.JPG/330px-WeesenerBach.JPG');
  const tif = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/7d/ETH-BIB-Weite-LBS_H1-025045.tif/lossy-page1-960px-ETH-BIB-Weite-LBS_H1-025045.tif.jpg';
  assert.equal(IS.thumbAtWidth(tif, 500),
    'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/7d/ETH-BIB-Weite-LBS_H1-025045.tif/lossy-page1-500px-ETH-BIB-Weite-LBS_H1-025045.tif.jpg');
  const original = 'https://upload.wikimedia.org/wikipedia/commons/5/53/Location_of_Baq%C3%AAn_within_Xizang_%28China%29.png';
  assert.equal(IS.thumbAtWidth(original, 500),
    'https://thumb.wikimedia.org/wikipedia/commons/thumb/5/53/Location_of_Baq%C3%AAn_within_Xizang_%28China%29.png/500px-Location_of_Baq%C3%AAn_within_Xizang_%28China%29.png');
  assert.equal(IS.thumbAtWidth('https://api.openverse.org/x.jpg', 500), null);
});

test('imagePlan picks 330/500/960 px candidates and keeps a retry path', () => {
  const base = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/ba/WeesenerBach.JPG/';
  const url = base + '960px-WeesenerBach.JPG';
  const plan = IS.imagePlan(url);
  assert.equal(plan.src, base + '500px-WeesenerBach.JPG');
  assert.match(plan.srcset, /330px-WeesenerBach\.JPG 330w/);
  assert.match(plan.srcset, /500px-WeesenerBach\.JPG 500w/);
  assert.match(plan.srcset, /960px-WeesenerBach\.JPG 960w/);
  assert.deepEqual(plan.retry, [base + '500px-WeesenerBach.JPG', url]);
  assert.ok(plan.sizes.indexOf('max-width') !== -1);

  const original = 'https://upload.wikimedia.org/wikipedia/commons/f/f4/Leivinarkki.jpg';
  const direct = IS.imagePlan(original);
  assert.equal(direct.src, 'https://thumb.wikimedia.org/wikipedia/commons/thumb/f/f4/Leivinarkki.jpg/500px-Leivinarkki.jpg');
  assert.match(direct.srcset, /330px-Leivinarkki\.jpg 330w/);
  assert.match(direct.srcset, /500px-Leivinarkki\.jpg 500w/);
  assert.equal(direct.retry[1], original);

  const small = IS.imagePlan(base + '250px-WeesenerBach.JPG');
  assert.equal(small.srcset, '');
  assert.equal(small.src, base + '250px-WeesenerBach.JPG');

  const other = IS.imagePlan('https://api.openverse.org/x.jpg');
  assert.equal(other.src, 'https://api.openverse.org/x.jpg');
  assert.equal(other.srcset, '');
});

test('image requests ask Wikimedia for the 500px bucket', async () => {
  const { search, fetch } = make([]);
  await search.lookup('xyzabc');
  const title = fetch.seen.find((s) => s.host === 'de.wikipedia.org' && s.params.titles === 'xyzabc');
  assert.equal(title && title.params.pithumbsize, '500');
  const commons = fetch.seen.find((s) => s.host === 'commons.wikimedia.org' && s.params.generator === 'search');
  assert.equal(commons && commons.params.iiurlwidth, '500');
});

test('remaining sources run in parallel but article search still wins', async () => {
  let active = 0;
  let maxActive = 0;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const fetch = async (url) => {
    const u = new URL(url);
    const p = Object.fromEntries(u.searchParams.entries());
    active++;
    maxActive = Math.max(maxActive, active);
    await wait(10);
    active--;
    if (u.hostname === 'de.wikipedia.org' && p.titles) {
      return json({ query: { pages: [{ title: 'Xyzabc', missing: true }] } });
    }
    if (u.hostname === 'de.wikipedia.org' && p.generator === 'search') {
      return json({ query: { pages: [
        { title: 'Xyzabc', index: 1, thumbnail: { source: 'https://upload.wikimedia.org/x/Xyzabc.jpg', width: 500, height: 400 } }
      ] } });
    }
    if (u.hostname === 'commons.wikimedia.org') {
      return json({ query: { pages: [{
        title: 'File:Xyzabc photo.jpg', index: 1,
        imageinfo: [{ thumburl: 'https://upload.wikimedia.org/wikipedia/commons/x/xx/Xyzabc_photo.jpg', thumbwidth: 500, thumbheight: 400 }]
      }] } });
    }
    if (u.hostname === 'api.openverse.org') return json({ results: [] });
    return json({ query: { pages: [] } });
  };
  const search = IS.create({ fetch, retryDelay: 0 });
  const r = await search.lookup('xyzabc');
  assert.equal(r && r.src, 'wiki');
  assert.ok(maxActive >= 3, 'search, Commons and Openverse overlap: ' + maxActive);
});
