import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse, renderSite } from '../build/engine.mjs';
import { loadSite } from '../build/load.mjs';
import { checkConfig, validate } from '../build/validate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(await readFile(path.join(root, 'cms.config.json'), 'utf8'));
const site = await loadSite(root);
const images = (await readdir(path.join(root, 'assets/img'))).map((n) => `assets/img/${n}`);
const now = new Date('2027-01-04T15:00:00Z');
const render = (edit = () => {}, more = {}) => { const content = structuredClone(site.content); edit(content); return renderSite({ templates: site.templates, content, config, now, ...more }); };
const errorsIn = (edit) => { const content = structuredClone(site.content); edit(content); return validate({ content, config, images }).filter((p) => p.level === 'error').map((p) => `${p.where}: ${p.message}`); };

/* ---------- text sizes ---------- */

test('text sizes on the Theme page change that kind of text everywhere, and start at the original', () => {
  assert.match(render()['index.html'], /:root\{--size-head:1;--size-hand:1;--size-body:1\}/);
  const page = render((c) => { c.design.sizes = { head: 'largest', hand: 'small', body: 'large' }; })['index.html'];
  assert.match(page, /:root\{--size-head:1\.25;--size-hand:0\.88;--size-body:1\.1\}@media \(max-width: 700px\)\{:root\{--size-head:1\.12;--size-hand:0\.92;--size-body:1\.08\}\}/);
});

test('every text size in every template follows the theme', async () => {
  for (const [name, source] of Object.entries(site.templates)) {
    for (const [, style] of source.matchAll(/style="((?:[^"{]|\{\{[^}]*\}\}|\{)*)"/g)) {
      const size = /font-size: ([^;]*)/.exec(style)?.[1];
      if (!size) continue;
      const kind = style.includes('--head)') ? 'head' : style.includes('--hand)') ? 'hand' : 'body';
      assert.ok(size.endsWith(`* var(--size-${kind}))`), `${name}: "font-size: ${size}" should follow --size-${kind}`);
    }
  }
});

test('only the sizes on offer can be picked, and each kind has to offer the original', () => {
  assert.deepEqual(errorsIn((c) => { c.design.sizes.head = '400px'; }), ['Theme › Text sizes › Headings: "400px" isn\'t one of the choices']);
  const bad = structuredClone(config);
  bad.design.sizes.head = [{ id: 'huge', label: 'Huge', scale: 2, phone: 2 }];
  delete bad.design.sizes.hand;
  assert.deepEqual(checkConfig(bad).map((p) => p.message), ['There are no "sizes" for "hand"', '"head" needs a choice that leaves the size as it was']);
});

test('a site whose files were saved before sizes, names and the skyline existed still builds the same way', () => {
  const page = render((c) => { delete c.design.sizes; delete c.design.skyline; })['index.html'];
  assert.equal(page, render()['index.html']);
});

/* ---------- what used to be fixed ---------- */

test('the top and bottom of every page come from the settings', () => {
  for (const page of Object.values(render((c) => {
    c.design.name = { first: 'New Name', second: 'of Hanahan' };
    c.design.skyline = false;
    c.site.donate = { label: 'Give now', link: 'https://give.example/a' };
    c.site.phoneButtons.first.label = 'Find food';
    c.site.footer = [{ title: 'Only column', links: [{ label: 'One link', link: 'page:events' }] }];
  }))) {
    assert.equal(page.match(/>New Name</g).length, 2);
    assert.equal(page.match(/href="https:\/\/give\.example\/a"[^>]*>Give now</g).length, 2);
    assert.match(page, />Find food</);
    assert.match(page, />Only column<\/div><a href="events\.html"[^>]*>One link<\/a><br><a href="https:\/\/facebook\.com/);
    assert.doesNotMatch(page, /town\.svg|>First visit</);
  }
});

test('any drawing can be swapped or taken away', () => {
  const drawings = (page) => [...page.matchAll(/assets\/img\/([a-z-]+)\.svg/g)].map((m) => m[1]);
  let count = 0;
  for (const [slug, page] of Object.entries(site.content.pages)) for (const [i, section] of page.sections.entries()) {
    const spots = [];
    const walk = (fields, at) => { for (const f of fields) if (f.type === 'icon' && f.required === false) spots.push([...at, f.key]); else if (f.type === 'group') walk(f.fields, [...at, f.key]); };
    walk(config.sections[section.type].fields, []);
    for (const spot of spots) {
      const file = slug === 'home' ? 'index.html' : `${slug}.html`;
      const set = (icon) => (c) => { let node = c.pages[slug].sections[i]; for (const key of spot.slice(0, -1)) node = node[key]; node[spot.at(-1)] = icon; };
      const before = drawings(render()[file]);
      assert.equal(drawings(render(set('ticket'))[file]).filter((d) => d === 'ticket').length, before.filter((d) => d === 'ticket').length + 1, `${slug} ${section.type} ${spot.join('.')}`);
      assert.equal(drawings(render(set(''))[file]).length, before.length - 1, `${slug} ${section.type} ${spot.join('.')} without one`);
      assert.deepEqual(errorsIn(set('')), []);
      count++;
    }
  }
  assert.ok(count >= 20, `only ${count} drawings`);
});

/* ---------- saying where things come from ---------- */

const small = (source, content = {}) => {
  const templates = { layout: source };
  return renderSite({ templates, content: { ...structuredClone(site.content), ...content, pages: { home: { title: 'T', description: 'D', sections: [] } } }, now, marks: true })['index.html'];
};

test('"from" and "why" only show up in the CMS, and only work inside a tag', () => {
  const source = '<div{{from site.hours}} class="a">Open</div><p{{why "Asked for by law"}}>Law</p><b{{from site.phone}}{{why "Both"}}>x</b>';
  assert.equal(small(source), '<div data-in="content/site.json#hours" class="a">Open</div><p data-why="Asked for by law">Law</p><b data-in="content/site.json#phone" data-why="Both">x</b>');
  assert.equal(renderSite({ templates: { layout: source }, content: { ...site.content, pages: { home: { sections: [] } } }, now })['index.html'], '<div class="a">Open</div><p>Law</p><b>x</b>');
  assert.throws(() => parse('<div>{{from site.hours}}</div>'), /belongs inside a tag/);
  assert.throws(() => parse('<div{{why no quotes}}>'), /Can't read tag/);
  assert.throws(() => small('<div{{from site.hourz}}>'), /Missing content: site\.hourz/);
});

test('a day on the calendar leads back to its event, whatever order the days are in', () => {
  const page = render(undefined, { marks: true })['events.html'];
  const rows = [...page.matchAll(/data-in="content\/events\.json#items\/(\d+)"[^>]*>.*?<span data-at="content\/events\.json#items\/(\d+)\/title">([^<]*)</g)];
  assert.ok(rows.length > site.content.events.items.length);
  for (const [, row, title, words] of rows) { assert.equal(row, title); assert.equal(words, site.content.events.items[row].title); }
  assert.doesNotMatch(render()['events.html'], /items\/\d/);
});

/** Walks a page and hands over every word and picture with the tags around it. */
function walk(html, visit) {
  const VOID = /^(meta|link|img|br|input|hr)$/;
  const body = html.slice(html.indexOf('<body')).replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/g, '');
  const stack = [];
  for (const [whole, close, name, rest] of body.matchAll(/<(\/?)([a-z][a-z0-9-]*)((?:[^>"]|"[^"]*")*)>|[^<]+/g)) {
    if (name === undefined) { if (whole.trim()) visit(whole.trim(), stack); continue; }
    if (close) { while (stack.length && stack.pop().name !== name); continue; }
    const tag = { name, rest, named: / data-(at|in|why)="/.test(rest), words: 0 };
    if (/ data-at="/.test(rest)) for (const t of stack) t.words++;
    if (name === 'img' || name === 'input') visit(whole, [...stack, tag]);
    if (!VOID.test(name)) stack.push(tag);
  }
}

test('everything on every page can be changed, or says why not', () => {
  for (const [file, html] of Object.entries(render(undefined, { marks: true }))) {
    walk(html, (what, around) => {
      if (around.some((t) => t.named)) return;
      // The month buttons, and signs that decorate the words of the link or button they're in.
      assert.ok(/^[‹›→$]$/.test(what) && around.some((t) => /^(a|button)$/.test(t.name)), `${file}: nobody could change "${what.slice(0, 90)}"`);
    });
  }
});

test('an animation never fights a rule marked !important, which would always win and leave it stuck', () => {
  const css = site.templates['partials/styles'];
  for (const [, name, steps] of css.matchAll(/@keyframes ([a-z-]+)\{((?:[^{}]*\{[^{}]*\})+)\}/g)) {
    const moves = new Set([...steps.matchAll(/([a-z-]+):/g)].map((m) => m[1]));
    for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!new RegExp(`animation(-name)?:[^;]*\\b${name}\\b`).test(body)) continue;
      for (const [, property] of body.matchAll(/([a-z-]+):[^;]*!important/g)) assert.ok(!moves.has(property), `${selector.trim()} holds ${property} still, so ${name} can't move it`);
    }
  }
});
