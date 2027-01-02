import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { renderSite } from '../build/engine.mjs';
import { MOVED, notFound, redirects, robots, sitemap, withAddresses } from '../build/extras.mjs';
import { loadSite } from '../build/load.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(await readFile(path.join(root, 'cms.config.json'), 'utf8'));
const { homepage } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const site = { ...(await loadSite(root)), config };
// A day before the fundraiser, since its section takes itself down afterward.
const files = renderSite({ ...site, now: new Date('2027-01-02T15:00:00Z') });
/** Whether "/about#team" is a real page with a real spot called "team" on it. */
const lands = (to) => {
  const [page, spot] = to.replace(/^\//, '').split('#');
  const html = files[`${page || 'index'}.html`.replace('.html.html', '.html')];
  return Boolean(html) && (!spot || html.includes(` id="${spot}"`));
};

test('every page on the old site is forwarded to a real spot on this one', () => {
  const old = ['our-story', 'staff', 'upcoming-events', 'get-help', 'connect', 'hurricane-guide', 'hurricane-resourcing', 'unhoused-resources', 'help-us', 'lend-a-hand', 'pti', 'donations-needed', 'donate', 'empty-bowls-fundraiser'];
  for (const name of old) assert.ok(MOVED.some(([from]) => from === `/${name}`), name);
  for (const [from, to] of MOVED) {
    assert.ok(lands(to), `${from} goes to ${to}`);
    assert.ok(!files[`${from.slice(1)}.html`], `${from} is a page here, so forwarding it would hide it`);
  }
  for (const line of redirects().trim().split('\n')) assert.match(line, /^\/[a-z-]+(\/\*?)? \/[a-z-]+(#[a-z-]+)? 301$/);
});

test('every link on the site goes somewhere', () => {
  for (const [name, html] of Object.entries(files)) {
    for (const [, href] of html.matchAll(/<a\b[^>]*\shref="([^"]*)"/g)) {
      assert.notEqual(href, '#', `${name} has a link that goes nowhere`);
      if (href.startsWith('#')) assert.ok(href === '#main' || lands(`/${name}${href}`), `${name}: ${href}`);
      else if (/^[a-z0-9-]+\.html/.test(href)) assert.ok(lands(`/${href}`), `${name}: ${href}`);
    }
    for (const [, rest] of html.matchAll(/<button\b([^>]*)>/g)) assert.match(rest, /\b(id|class|data-[a-z]+|aria-controls|aria-expanded)\b/, `${name} has a button that does nothing`);
    assert.doesNotMatch(html, /<(form|input)\b/, `${name} asks for details it has nowhere to send`);
  }
});

test('the amount buttons open the donation page with the amount filled in', () => {
  for (const name of ['index.html', 'get-involved.html']) {
    for (const { amount } of site.content.site.giving.amounts) assert.ok(files[name].includes(`href="${site.content.site.giving.link}?amount=${amount}"`), `${name}: $${amount}`);
  }
});

test('the "page not found" page works at any address', async () => {
  const html = notFound(site);
  const assets = await readdir(path.join(root, 'assets'), { recursive: true });
  for (const [, , to] of html.matchAll(/\s(href|src)="([^"]*)"/g)) {
    assert.match(to, /^(\/|#main$|https:|tel:|mailto:)/, `${to} would break on a deeper address`);
    if (to.startsWith('/assets/')) assert.ok(assets.includes(to.slice(8)), to);
    else if (to.startsWith('/')) assert.ok(lands(to), to);
  }
  assert.doesNotMatch(html, /url\(["']?assets/);
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.ok(html.includes(site.content.site.phone));
  assert.ok(!Object.keys(files).includes('404.html'), 'the CMS never lists it');
});

test('search engines and shared links get full addresses', () => {
  const content = withAddresses(site.content, homepage);
  const built = renderSite({ ...site, content });
  assert.match(built['index.html'], /<link rel="canonical" href="https:\/\/helpinghandsofgoosecreek\.org\/">/);
  assert.match(built['get-food.html'], /<meta property="og:url" content="https:\/\/helpinghandsofgoosecreek\.org\/get-food">/);
  for (const html of Object.values(built)) assert.match(html, /<meta property="og:image" content="https:\/\/helpinghandsofgoosecreek\.org\/assets\/share\.jpg">/);
  assert.equal(sitemap(content).match(/<loc>/g).length, Object.keys(files).length);
  assert.doesNotMatch(sitemap(content), /404/);
  assert.match(robots(homepage), /Sitemap: https:\/\/helpinghandsofgoosecreek\.org\/sitemap\.xml/);
  // The CMS's preview has no address of its own, so it leaves these out.
  assert.doesNotMatch(files['index.html'], /og:url|canonical/);
  assert.equal(new Set(Object.values(site.content.pages).map((p) => p.description)).size, Object.keys(files).length, 'each page describes itself');
});
