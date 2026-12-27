import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse, prepare, renderSite, resolveLink, timeRange } from '../build/engine.mjs';
import { loadSite } from '../build/load.mjs';
import { validate } from '../build/validate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = await loadSite(root);
const config = JSON.parse(await readFile(path.join(root, 'cms.config.json'), 'utf8'));
const images = (await readdir(path.join(root, 'assets/img'))).map((n) => `assets/img/${n}`);
const copy = () => structuredClone(site.content);
const errorsIn = (content) => validate({ content, config, images }).filter((p) => p.level === 'error');
const render = (content, more = {}) => renderSite({ templates: site.templates, content, config, ...more });
const tiny = (template, page) =>
  renderSite({
    templates: { layout: '{{sections}}', 'sections/t': template },
    content: { site: { ...site.content.site, nav: [] }, pages: { home: { sections: [{ type: 't', ...page }] } } },
  })['index.html'].trim();

test('the real content is valid and every page builds with no leftover tags', () => {
  assert.deepEqual(errorsIn(copy()), []);
  const files = render(copy());
  assert.equal(Object.keys(files).length, 6);
  for (const html of Object.values(files)) assert.doesNotMatch(html, /\{\{|undefined|\[object/);
});

test('every internal link and image on the built pages exists', () => {
  const files = render(copy());
  for (const [name, html] of Object.entries(files)) {
    for (const [, href] of html.matchAll(/href="([a-z-]+\.html)(?:#[^"]*)?"/g)) assert.ok(files[href], `${name} links to ${href}`);
    for (const [, src] of html.matchAll(/(?:src="|url\()(assets\/[^")]+)/g)) assert.ok(images.includes(src), `${name} uses ${src}`);
  }
});

test('every piece of content is either editable or listed as developer-only', () => {
  const editable = {};
  for (const s of config.screens) (editable[s.file] ??= new Set(config.managedByDeveloper.filter((m) => m.startsWith(s.file)).flatMap((m) => m.split(': ')[1].split(', ')))), s.fields.forEach((f) => editable[s.file].add(f.key));
  for (const [file, keys] of Object.entries(editable)) {
    const data = site.content[file.replace('content/', '').replace('.json', '')];
    for (const key of Object.keys(data)) assert.ok(keys.has(key), `${file}: ${key}`);
  }
  for (const page of Object.values(site.content.pages)) {
    for (const s of page.sections) {
      const keys = new Set(['type', 'hidden', ...config.sections[s.type].fields.map((f) => f.key)]);
      for (const key of Object.keys(s)) assert.ok(keys.has(key), `${s.type}: ${key}`);
    }
  }
});

test('changing the hours once changes them on every page', () => {
  const content = copy();
  content.site.hours[1].opens = '17:00';
  content.site.hours[1].closes = '19:15';
  assert.deepEqual(errorsIn(content), []);
  for (const [name, html] of Object.entries(render(content))) {
    assert.doesNotMatch(html, /4:30–6:30/, name);
    assert.match(html, /5:00–7:15 PM/, name);
  }
});

test('hours read naturally', () => {
  assert.equal(timeRange('09:00', '11:15'), '9:00–11:15 AM');
  assert.equal(timeRange('10:00', '13:00'), '10:00 AM–1:00 PM');
  assert.equal(timeRange('12:00', '12:30'), '12:00–12:30 PM');
  assert.throws(() => timeRange('9am', '11:15'));
});

test('hidden sections are left out', () => {
  const content = copy();
  content.pages.home.sections.find((s) => s.type === 'shelves').hidden = true;
  assert.doesNotMatch(render(content)['index.html'], /What's on our shelves/);
});

test('text from editors can never become markup', () => {
  const evil = '"><img src=x onerror=alert(1)>';
  assert.equal(tiny('<p>{{s.x}}</p>', { x: evil }), '<p>"&gt;&lt;img src=x onerror=alert(1)&gt;</p>');
  assert.equal(tiny('<img alt="{{s.x}}">', { x: evil }), '<img alt="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;">');
  assert.equal(tiny('<p>{{rich s.x}}</p>', { x: '**hi** <b>no</b>' }), '<p><strong>hi</strong> &lt;b&gt;no&lt;/b&gt;</p>');
  assert.throws(() => tiny('<p>{{rich s.x}}</p>', { x: '[click](javascript:alert)' }), /Links must start with https/);
  assert.equal(tiny('<p>{{lines s.x}}</p>', { x: 'a\n<b>' }), '<p>a<br>&lt;b&gt;</p>');
});

test('only safe links are allowed', () => {
  const { site: s } = prepare(site.content);
  const pages = Object.keys(site.content.pages);
  assert.equal(resolveLink('page:home', s, pages), 'index.html');
  assert.equal(resolveLink('page:get-food#prereg', s, pages), 'get-food.html#prereg');
  assert.equal(resolveLink('phone', s, pages), 'tel:+18435537132');
  assert.equal(resolveLink('https://www.zeffy.com', s, pages), 'https://www.zeffy.com');
  for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x', 'vbscript:x', '//evil.com', '/etc/passwd', 'page:nope', 'zeffy.com']) {
    assert.throws(() => resolveLink(bad, s, pages), undefined, bad);
  }
});

test('templates cannot reach object internals', () => {
  assert.throws(() => tiny('{{s.constructor}}', {}), /Missing content/);
  assert.throws(() => tiny('{{s.__proto__}}', {}), /Missing content/);
  assert.throws(() => tiny('{{s.x}}', { x: 'Hi {constructor}' }), /doesn't exist/);
});

test('broken templates say what is wrong', () => {
  assert.throws(() => parse('{{#if a}}x', 'demo'), /never closed \(in demo\)/);
  assert.throws(() => parse('{{/if}}', 'demo'), /doesn't close anything/);
  assert.throws(() => parse('{{shout a}}', 'demo'), /Can't read tag/);
});

test('bad edits are caught with a plain-English message', () => {
  const cases = [
    [(c) => { c.site.hours[0].closes = '08:00'; }, /later than the opening time/],
    [(c) => { c.site.hours[0].opens = '25:00'; }, /Not a valid time/],
    [(c) => { c.site.hours[1].id = 'evening'; }, /\{hours\.thursday\}, which doesn't exist/],
    [(c) => { c.site.phone = '553-7132'; }, /10-digit/],
    [(c) => { c.site.email = 'nobody'; }, /valid email/],
    [(c) => { c.site.facebook = 'javascript:alert(1)'; }, /https/],
    [(c) => { c.site.closures = [{ date: '2027-02-30', reason: '' }]; }, /real date/],
    [(c) => { c.pages.home.sections[0].titleStart = 'x'.repeat(200); }, /Too long/],
    [(c) => { c.pages.home.sections[0].photo.src = '../../etc/passwd'; }, /Not an allowed image/],
    [(c) => { c.pages.home.sections[0].photo.src = 'assets/img/x.svg'; }, /Not an allowed image/],
    [(c) => { c.pages.home.sections[0].photo.src = 'assets/img/gone.jpg'; }, /photo is missing/],
    [(c) => { c.pages.home.sections[0].photo.alt = ''; }, /Can't be empty/],
    [(c) => { c.pages.home.sections[3].items[0].icon = '../logo'; }, /Unknown picture/],
    [(c) => { c.needs.items = Array(20).fill('Soup'); }, /at most 8/],
    [(c) => { delete c.team.staff[0].name; }, /Missing/],
  ];
  for (const [edit, expected] of cases) {
    const content = copy();
    edit(content);
    const found = errorsIn(content).map((p) => p.message);
    assert.ok(found.some((m) => expected.test(m)), `expected ${expected}, got ${JSON.stringify(found)}`);
  }
});

test('a broken config is explained', () => {
  const bad = structuredClone(config);
  bad.screens[0].file = '.github/workflows/x.yml';
  bad.sections.board.fields[0].type = 'html';
  const found = validate({ content: copy(), config: bad }).map((p) => p.message).join('\n');
  assert.match(found, /isn't a file inside content/);
  assert.match(found, /Unknown field type "html"/);
});

test('the "open today" line is right, in the pantry\'s own time zone', () => {
  const openStatus = new Function(`${site.templates['partials/open-today'].split('(function () {')[0]}; return openStatus;`)();
  const { site: s } = prepare(site.content);
  const at = (iso, closures = []) => openStatus({ ...s.openingTimes, closures }, new Date(iso));
  // 2027: Jan 4 is a Monday, Jan 16 is the 3rd Saturday. Eastern is UTC-5 in winter, UTC-4 in summer.
  assert.equal(at('2027-01-04T13:00:00Z'), 'Open today 9:00–11:15 AM');
  assert.equal(at('2027-01-04T15:00:00Z'), 'Open now until 11:15 AM');
  assert.equal(at('2027-01-04T16:15:00Z'), 'Open tomorrow 9:00–11:15 AM');
  assert.equal(at('2027-01-07T17:00:00Z'), 'Open today 4:30–6:30 PM');
  assert.equal(at('2027-01-08T20:00:00Z'), 'Next open Mon 9:00 AM');
  assert.equal(at('2027-01-15T20:00:00Z'), 'Open tomorrow 9:00–11:15 AM');
  assert.equal(at('2027-01-16T15:00:00Z'), 'Open now until 11:15 AM');
  assert.equal(at('2027-01-10T15:00:00Z'), 'Open tomorrow 9:00–11:15 AM');
  assert.equal(at('2027-01-05T03:30:00Z'), 'Open tomorrow 9:00–11:15 AM', 'late Monday night in South Carolina is still Monday');
  assert.equal(at('2027-07-05T13:05:00Z'), 'Open now until 11:15 AM');
  assert.equal(at('2027-01-04T15:00:00Z', [{ date: '2027-01-04' }]), 'Open tomorrow 9:00–11:15 AM');
});
