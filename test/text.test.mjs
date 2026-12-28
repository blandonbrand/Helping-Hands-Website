import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { renderSite } from '../build/engine.mjs';
import { loadSite } from '../build/load.mjs';
import { plainText, readText, writeText } from '../build/text.mjs';
import { validate } from '../build/validate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = await loadSite(root);
const config = JSON.parse(await readFile(path.join(root, 'cms.config.json'), 'utf8'));
const images = (await readdir(path.join(root, 'assets/img'))).map((n) => `assets/img/${n}`);
const now = new Date('2027-01-04T15:00:00Z');
const withTitle = (title) => { const c = structuredClone(site.content); c.pages.home.sections.find((s) => s.type === 'shelves').title = title; return c; };
const html = (title, more = {}) => renderSite({ templates: site.templates, content: withTitle(title), config, now, ...more }, 'home')['index.html'];
const errorsIn = (title) => validate({ content: withTitle(title), config, images }).filter((p) => p.level === 'error').map((p) => p.message);

test('styled text reads and writes back exactly the same', () => {
  for (const value of ['Plain words', '::large hand::Whole thing', 'Some **bold** and *italic* and ***both*** words', 'A [link](page:events) and [green](color:leaf)', '::small leaf::Mixed [**bold green**](color:leaf) **bold**', 'Call {phone} or **{phone}**', 'Two\nlines', '**a***b*', '*a***b**', '5 * 3 = 15', '[ITEM]', '']) {
    assert.equal(writeText(readText(value)), value, value);
  }
  assert.equal(plainText('::large hand::Some **bold** and [green](color:leaf), call {phone}'), 'Some bold and green, call {phone}');
});

test('joins neighbors that look the same, and keeps characters from being mistaken for styling', () => {
  assert.equal(writeText({ runs: [{ text: 'one ', bold: true }, { text: 'two', bold: true }, { text: '', italic: true }] }), '**one two**');
  assert.equal(plainText(writeText({ runs: [{ text: 'a*b', bold: true }] })), 'a\u2217b');
  assert.equal(plainText(writeText({ runs: [{ text: 'see [1]', color: 'leaf' }] })), 'see (1)');
  assert.equal(writeText({ look: ['large'], runs: [] }), '');
});

test('styling shows up on the page by name, and everything else stays escaped', () => {
  const page = html('::large hand::Fresh [food](color:leaf) & **more** <b>x</b>');
  assert.match(page, /<span class="t-large t-hand">Fresh <span class="t-leaf">food<\/span> &amp; <strong>more<\/strong> &lt;b&gt;x&lt;\/b&gt;<\/span>/);
  assert.match(page, /\.t-large\{font-size:1\.25em;overflow-wrap:break-word;white-space:normal\}/);
  assert.match(page, /\.t-marker\{color:var\(--ink\);background:linear-gradient\(var\(--bright\),var\(--bright\)\)/);
});

test('only styles from the list, and only safe links, can be published', () => {
  assert.deepEqual(errorsIn('::large hand leaf::Fine [words](color:marker) [link](page:events)'), []);
  for (const bad of ['::enormous::x', '::large small::x', '[x](color:red)', '[x](color:large)', '[x](color:#ff0000)']) assert.deepEqual(errorsIn(bad), ["Has a style this site doesn't use"], bad);
  assert.match(errorsIn('[x](javascript:alert(1))')[0], /Links must start with https/);
  assert.match(errorsIn('[x](page:nowhere)')[0], /page that doesn't exist/);
  assert.throws(() => html('[x](color:red;background:url)'), /style that doesn't exist/);
});

test("styling doesn't count toward the length", () => {
  const { max } = config.sections.shelves.fields.find((f) => f.key === 'title');
  assert.deepEqual(errorsIn(`::large hand::**${'x'.repeat(max)}**`), []);
  assert.match(errorsIn('x'.repeat(max + 1))[0], /Too long/);
});

test('attributes and the head of the page only ever get plain words', () => {
  const c = structuredClone(site.content);
  const row = c.pages.home.sections.find((s) => s.type === 'photo-row');
  row.photos[0].alt = 'A **bold** [volunteer](color:leaf)';
  c.pages.home.title = 'Not **styled**';
  const page = renderSite({ templates: site.templates, content: c, config, now }, 'home')['index.html'];
  assert.match(page, /alt="A bold volunteer"/);
  assert.match(page, /<title>Not \*\*styled\*\*<\/title>/);
});

test('for the CMS, every piece of the page says which content it came from', () => {
  const page = html('Call {phone}', { marks: true });
  assert.match(page, /<span data-at="content\/pages\/home\.json#sections\/shelves\/title">Call <span data-token="phone" contenteditable="false">\(843\) 553-7132<\/span><\/span>/);
  assert.match(page, /<img data-in="content\/pages\/home\.json#sections\/photo-row\/photos\/0\/src content\/pages\/home\.json#sections\/photo-row\/photos\/0\/alt"/);
  assert.match(page, /<a data-in="content\/pages\/home\.json#sections\/home-hero\/primary\/link"/);
  assert.match(page, /data-at="content\/site\.json#hours\/0\/time"/);
  assert.match(page, /<title>[^<]*<\/title>/);
  // Take the notes away, and it is exactly the page that gets published.
  const bare = page.replace(/ data-(in|why|link|color)="[^"]*"/g, '').replace(/<span data-token="[^"]*" contenteditable="false">([^<]*)<\/span>/g, '$1').replace(/<span data-at="[^"]*">([^<]*)<\/span>/g, '$1');
  assert.equal(bare, html('Call {phone}'));
  for (const [name, file] of Object.entries(renderSite({ templates: site.templates, content: site.content, config, now, marks: true }))) {
    assert.doesNotMatch(file, /[\u0001\u0002]/, name);
    for (const [, , inside] of file.matchAll(/<(script|style|title)[^>]*>([\s\S]*?)<\/\1>/g)) assert.doesNotMatch(inside, /data-at/, `${name}: a note inside a script or style`);
  }
});
