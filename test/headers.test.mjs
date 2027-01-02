import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { renderSite } from '../build/engine.mjs';
import { headersFor } from '../build/headers.mjs';
import { loadSite } from '../build/load.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(await readFile(path.join(root, 'cms.config.json'), 'utf8'));
const site = await loadSite(root);
const allowed = (rules) => new Set([.../script-src ([^;]*)/.exec(rules)[1].matchAll(/'sha256-([^']+)'/g)].map((m) => m[1]));

test('browsers may only run the scripts built into the pages, with the alert on or off', () => {
  for (const on of [false, true]) {
    const content = structuredClone(site.content);
    if (on) Object.assign(content.alert, { on: true, text: 'Closed today' });
    const pages = renderSite({ ...site, content, config });
    const rules = headersFor(pages);
    const found = Object.values(pages).flatMap((html) => [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]);
    assert.ok(found.length > 6);
    for (const [, attributes, code] of found) {
      assert.equal(attributes, '');
      assert.ok(allowed(rules).has(createHash('sha256').update(code).digest('base64')));
    }
    assert.doesNotMatch(/script-src ([^;]*)/.exec(rules)[1], /unsafe|https?:|\*/);
  }
});

test('no page needs anything the rules would block', () => {
  for (const [name, html] of Object.entries(renderSite({ ...site, config }))) {
    assert.doesNotMatch(html, /<[^>]*\son[a-z]+\s*=/i, `${name} has code written on an element`);
    assert.doesNotMatch(html, /<(iframe|object|embed|base)\b/i, name);
    for (const [, src] of html.matchAll(/<(?:img|script|source)[^>]*\ssrc="([^"]*)"/g)) assert.match(src, /^(assets\/|data:image\/)/, `${name}: ${src}`);
    for (const [, href] of html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]*)"|<link[^>]*href="([^"]*)"[^>]*rel="stylesheet"/g)) if (href) assert.match(href, /^https:\/\/fonts\.googleapis\.com\//);
  }
});
