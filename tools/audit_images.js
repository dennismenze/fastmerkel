#!/usr/bin/env node
/*
 * Checks the pre-computed pictures (web/assets/images.js) with the content filter
 * from web/assets/safety.js and writes tools/image_denylist.json.
 *
 * For every term it looks at
 *   - the term itself (words that never get a picture),
 *   - the categories and the name of the picture file (Wikimedia Commons / de.wikipedia),
 *   - the categories of the Wikipedia article.
 * tools/build_data.py leaves the flagged terms out when it builds images.js.
 *
 *   node tools/audit_images.js            (takes a few minutes: ~110 polite API requests)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Safety = require('../web/assets/safety.js');

const ROOT = path.resolve(__dirname, '..');
const UA = 'FastmerkelAudit/1.0 (https://github.com/dennismenze/fastmerkel; one-off picture check)';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const WIKI = 'https://de.wikipedia.org/w/api.php';
const GAP_MS = 1100;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function loadImages() {
  const text = fs.readFileSync(path.join(ROOT, 'web', 'assets', 'images.js'), 'utf8');
  return JSON.parse(text.slice(text.indexOf('=') + 1).trim().replace(/;$/, ''));
}

// https://thumb.wikimedia.org/wikipedia/commons/thumb/f/fd/Name.jpg/960px-Name.jpg
// https://upload.wikimedia.org/wikipedia/commons/1/13/Name.jpg
function fileOf(url) {
  const parts = String(url).split('?')[0].split('/');
  const wp = parts.indexOf('wikipedia');
  if (wp < 0) return null;
  const project = parts[wp + 1];
  const thumb = parts[wp + 2] === 'thumb';
  const name = thumb ? parts[wp + 5] : parts[wp + 4];
  if (!name) return null;
  return { host: project === 'commons' ? COMMONS : WIKI, name: decodeURIComponent(name).replace(/_/g, ' ') };
}

let lastRequest = 0;
async function api(base, params) {
  const url = base + '?' + new URLSearchParams(Object.assign({ format: 'json', formatversion: '2' }, params)).toString();
  for (let attempt = 0; attempt < 5; attempt++) {
    const wait = GAP_MS - (Date.now() - lastRequest);
    if (wait > 0) await sleep(wait);
    lastRequest = Date.now();
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (res.status === 429 || res.status === 503) { await sleep(4000 * (attempt + 1)); continue; }
    if (!res.ok) throw new Error('HTTP ' + res.status + ' for ' + url.slice(0, 120));
    const data = await res.json();
    if (data.error) { await sleep(3000 * (attempt + 1)); continue; }
    return data;
  }
  throw new Error('giving up: ' + url.slice(0, 120));
}

// title -> [category titles], following the API's continuation
async function categoriesOf(base, titles, extra) {
  const out = new Map();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    let cont = {};
    do {
      const data = await api(base, Object.assign({ action: 'query', titles: batch.join('|'), prop: 'categories', cllimit: 'max' }, extra, cont));
      ((data.query && data.query.pages) || []).forEach((pg) => {
        const list = out.get(pg.title) || [];
        (pg.categories || []).forEach((c) => list.push(c.title));
        out.set(pg.title, list);
      });
      cont = data.continue || null;
    } while (cont);
    process.stdout.write('.');
  }
  return out;
}

(async () => {
  const images = loadImages();
  const terms = Object.keys(images);
  console.log('checking', terms.length, 'pictures ...');

  const flagged = {};
  const flag = (term, reason) => { (flagged[term] = flagged[term] || []).push(reason); };

  const fileTerms = new Map();   // "host|File:name" -> terms
  const articleTitles = new Map(); // title -> terms
  terms.forEach((term) => {
    if (Safety.isSensitiveImageTerm(term)) flag(term, 'term');
    const entry = images[term];
    const file = fileOf(entry.u);
    if (file) {
      const key = file.host + '|File:' + file.name;
      fileTerms.set(key, (fileTerms.get(key) || []).concat(term));
    }
    if (/de\.wikipedia\.org\/wiki\//.test(entry.a || '')) {
      const title = decodeURIComponent(String(entry.a).split('/wiki/')[1] || '').replace(/_/g, ' ');
      if (title) articleTitles.set(title, (articleTitles.get(title) || []).concat(term));
    }
  });

  // picture files, grouped by the wiki that holds them
  for (const base of [COMMONS, WIKI]) {
    const titles = [...fileTerms.keys()].filter((k) => k.startsWith(base + '|')).map((k) => k.slice(base.length + 1));
    if (!titles.length) continue;
    console.log('\nfile categories on', base.includes('commons') ? 'Commons' : 'de.wikipedia', '(' + titles.length + ' files)');
    const cats = await categoriesOf(base, titles, {});
    titles.forEach((title) => {
      const names = [title.replace(/^File:/, '')].concat(cats.get(title) || []);
      if (Safety.isSensitiveMeta(names)) fileTerms.get(base + '|' + title).forEach((t) => flag(t, 'file: ' + names.filter((n) => Safety.isSensitiveMeta([n])).join(' / ').slice(0, 90)));
    });
  }

  // Wikipedia articles
  const titles = [...articleTitles.keys()];
  console.log('\narticle categories (' + titles.length + ' articles)');
  const artCats = await categoriesOf(WIKI, titles, { clshow: '!hidden' });
  titles.forEach((title) => {
    const cats = artCats.get(title) || [];
    if (Safety.isSensitiveMeta(cats)) articleTitles.get(title).forEach((t) => flag(t, 'article: ' + cats.filter((n) => Safety.isSensitiveMeta([n])).join(' / ').slice(0, 90)));
  });

  const sorted = {};
  Object.keys(flagged).sort().forEach((t) => { sorted[t] = flagged[t]; });
  const report = { generated: new Date().toISOString().slice(0, 10), checked: terms.length, flagged: sorted };
  fs.writeFileSync(path.join(ROOT, 'tools', 'image_denylist.json'), JSON.stringify(report, null, 1) + '\n');
  console.log('\n\nflagged', Object.keys(sorted).length, 'of', terms.length, '->  tools/image_denylist.json');
  Object.keys(sorted).slice(0, 80).forEach((t) => console.log(' ', t.padEnd(18), sorted[t][0]));
})().catch((err) => { console.error('\nAUDIT FAILED:', err.message); process.exit(1); });
