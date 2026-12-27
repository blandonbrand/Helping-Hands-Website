import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { closestReadable, contrast, fallsOn, palette, shade, toHex, toLch, unreadable, upcoming } from '../build/design.mjs';
import { renderSite } from '../build/engine.mjs';
import { applyOutline, isInUse, newPage, newSection, pagesOf, readOutline, sectionKeys, sectionNames } from '../build/layout.mjs';
import { loadSite } from '../build/load.mjs';
import { validate } from '../build/validate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = await loadSite(root);
const config = JSON.parse(await readFile(path.join(root, 'cms.config.json'), 'utf8'));
const images = (await readdir(path.join(root, 'assets/img'))).map((n) => `assets/img/${n}`);
const copy = () => structuredClone(site.content);
const errorsIn = (content) => validate({ content, config, images }).filter((p) => p.level === 'error').map((p) => `${p.where}: ${p.message}`);
const render = (content, now = new Date('2027-01-04T15:00:00Z')) => renderSite({ templates: site.templates, content, config, now });

/* ---------- colors and fonts ---------- */

test('the original colors come out exactly as they were designed', () => {
  const colors = palette(config.design, site.content.design.colors);
  for (const [name, { like }] of Object.entries(config.design.shades)) assert.equal(colors[name], like.toLowerCase(), name);
  assert.deepEqual(unreadable(config.design, site.content.design.colors), []);
});

test('color math is right', () => {
  for (const hex of ['#163300', '#9fe870', '#c4572e', '#000000', '#ffffff', '#0b2545']) assert.equal(toHex(toLch(hex)), hex);
  assert.equal(Math.round(contrast('#000000', '#ffffff')), 21);
  assert.equal(contrast('#777777', '#ffffff').toFixed(2), '4.48');
});

test('tints follow a new brand color but keep their own lightness, so text stays readable', () => {
  for (const dark of ['#0b2545', '#4a0e2e', '#222222', '#3b1f00']) {
    const ink = shade('#1F3315', '#163300', dark);
    assert.ok(Math.abs(toLch(ink).l - toLch('#1F3315').l) < 0.02, `${dark} gives ${ink}`);
    assert.ok(contrast(ink, '#faf6ea') > 9);
  }
});

test('colors that would be hard to read stop the build, and a working one is suggested', () => {
  const content = copy();
  content.design.colors = { dark: '#163300', bright: '#1f5c1f', paper: '#FAF6EA' };
  const found = errorsIn(content);
  assert.match(found[0], /^Colors, fonts and logo › Colors › Bright color: Bright words on the dark bars would be hard to read\. The closest color that works is #[0-9A-F]{6}$/);
  content.design.colors.bright = closestReadable(config.design, content.design.colors, 'bright');
  assert.deepEqual(errorsIn(content), []);
  for (const bad of ['red', '#fff', '#12345g', 'url(x)', '']) { content.design.colors.dark = bad; assert.ok(errorsIn(content).length, bad); }
});

test('every font pairing builds, and only approved ones are allowed', () => {
  for (const { id, url } of config.design.fonts) {
    const content = copy(); content.design.fonts = id;
    assert.deepEqual(errorsIn(content), []);
    assert.ok(render(content)['index.html'].includes(url.replaceAll('&', '&amp;')), id);
  }
  const content = copy(); content.design.fonts = 'comic';
  assert.match(errorsIn(content)[0], /isn't one of the choices/);
});

test('a new logo replaces the old one everywhere', () => {
  const content = copy(); content.design.logo = 'assets/img/photo-1637.jpg';
  const html = render(content)['index.html'];
  assert.match(html, /<link rel="icon" href="assets\/img\/photo-1637\.jpg">/);
  assert.doesNotMatch(html, /logo\.svg/);
});

/* ---------- alert ---------- */

const alertOn = (more) => { const c = copy(); c.alert = { ...c.alert, on: true, text: 'Closed Monday for snow', ...more }; return c; };
test('the alert shows on every page while it should, and not after', () => {
  assert.doesNotMatch(render(copy())['index.html'], /data-alert/);
  for (const html of Object.values(render(alertOn()))) assert.match(html, /Closed Monday for snow/);
  assert.doesNotMatch(render(alertOn({ ends: '2027-01-03' }))['index.html'], /Closed Monday/);
  assert.match(render(alertOn({ ends: '2027-01-04' }))['index.html'], /Closed Monday/);
  assert.match(render(alertOn({ starts: '2027-01-05' }))['index.html'], /data-alert="[^"]*" style="display: none;/);
  // 9 PM Eastern on Jan 4 is already Jan 5 in UTC. The pantry's own date is what counts.
  assert.match(render(alertOn({ ends: '2027-01-04' }), new Date('2027-01-05T02:00:00Z'))['index.html'], /Closed Monday/);
});
test('an alert needs its words, a link needs somewhere to go, and dates need to be in order', () => {
  assert.match(errorsIn(alertOn({ text: '' }))[0], /What it says: Can't be empty/);
  assert.match(errorsIn(alertOn({ linkLabel: 'Details' }))[0], /Link goes to: Can't be empty/);
  assert.match(errorsIn(alertOn({ starts: '2027-01-05', ends: '2027-01-04' }))[0], /Can't be before the first day/);
  assert.deepEqual(errorsIn(alertOn({ starts: '2027-01-05', ends: '2027-01-05' })), []);
  assert.doesNotMatch(render(alertOn({ text: '<script>alert(1)</script>' }))['index.html'], /<script>alert/);
});

/* ---------- events ---------- */

test('past events go away, and repeating ones move on to their next date', () => {
  const items = [{ title: 'Once', date: '2027-01-10', repeat: 'no' }, { title: 'Weekly', date: '2027-01-07', repeat: 'weekly' }, { title: 'Third Saturday', date: '2027-01-16', repeat: 'monthly' }, { title: 'Someday', date: '', repeat: 'no' }];
  const on = (today, closures) => { const { month, rows } = upcoming(items, today, closures); return [month, ...rows.map((r) => `${r.title} ${r.weekday} ${r.day}`)]; };
  assert.deepEqual(on('2027-01-04'), ['January 2027', 'Weekly thu 7', 'Once sun 10', 'Weekly thu 14', 'Third Saturday sat 16', 'Weekly thu 21', 'Weekly thu 28', 'Someday date TBA']);
  assert.deepEqual(on('2027-01-15'), ['January 2027', 'Third Saturday sat 16', 'Weekly thu 21', 'Weekly thu 28', 'Someday date TBA']);
  assert.deepEqual(on('2027-01-29').slice(0, 2), ['February 2027', 'Weekly thu 4']);
  assert.ok(!on('2027-01-04', ['2027-01-14']).includes('Weekly thu 14'), 'closed that day');
  assert.ok(fallsOn({ date: '2027-01-29', repeat: 'monthly' }, '2027-02-26'), 'a 5th Friday means the last one');
});

test('the fundraiser comes off the site the day after', () => {
  const content = copy(); content.events.fundraiser.date = '2027-03-06';
  assert.deepEqual(errorsIn(content), []);
  assert.match(render(content)['events.html'], /Saturday, March 6, 2027/);
  assert.match(render(content, new Date('2027-03-06T20:00:00Z'))['index.html'], /Empty Bowls/);
  const after = render(content, new Date('2027-03-07T20:00:00Z'));
  assert.doesNotMatch(after['index.html'] + after['events.html'], /Empty Bowls/);
});

test("the browser's idea of when an event happens always matches the build's", () => {
  const inPage = new Function(`${site.templates['partials/calendar-script'].split('(function () {')[0]}; return eventFallsOn;`)();
  const closures = ['2027-05-27'];
  for (const date of ['2027-01-07', '2027-01-16', '2027-01-29', '2027-03-31', '']) for (const repeat of ['no', 'weekly', 'monthly']) {
    for (let d = Date.UTC(2027, 0, 1); d < Date.UTC(2028, 2, 1); d += 864e5) {
      const day = new Date(d).toISOString().slice(0, 10);
      assert.equal(inPage({ date, repeat }, day, closures), fallsOn({ date, repeat }, day, closures), `${date} ${repeat} on ${day}`);
    }
  }
});

/* ---------- sections and pages ---------- */

test('sections can be put in order, hidden, added and removed without losing words', () => {
  const page = copy().pages.home;
  const outline = readOutline(page);
  assert.deepEqual(applyOutline(config, page, outline).sections.map(({ id, ...s }) => s), page.sections);
  const next = [outline[0], outline[5], { id: 'new-1', type: 'text-block', hidden: false }, { ...outline[3], hidden: true }];
  const changed = applyOutline(config, page, next);
  assert.deepEqual(sectionKeys(changed.sections), ['home-hero', 'photo-row', 'new-1', 'shelves']);
  assert.equal(changed.sections[1].title, page.sections[5].title);
  assert.deepEqual(readOutline(changed), next);
  assert.deepEqual(applyOutline(config, changed, next), changed);
});

test('every block people can add works once its starter words are replaced, and is blocked until then', () => {
  const finish = (v) => (typeof v === 'string' ? v.replace(/\[\[(.*?)\]\]/g, 'Real words') : Array.isArray(v) ? v.map(finish) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, finish(x)])) : v);
  const addable = Object.entries(config.sections).filter(([, s]) => s.add).map(([type]) => type);
  assert.ok(addable.length >= 10);
  for (const type of addable) {
    const content = copy();
    content.pages.about = applyOutline(config, content.pages.about, [...readOutline(content.pages.about), { id: 'new-1', type, hidden: false }]);
    assert.ok(errorsIn(content).every((e) => /Replace the starter words first/.test(e)) && errorsIn(content).length, type);
    content.pages.about.sections[7] = finish(content.pages.about.sections[7]);
    assert.deepEqual(errorsIn(content), [], type);
    assert.match(render(content)['about.html'], /Real words/, type);
  }
});

test('every page template makes a working page', () => {
  for (const { id } of config.pageTemplates) {
    const content = copy();
    content.pages['open-house'] = newPage(config, content.site.name, { label: 'Open house', template: id });
    assert.ok(errorsIn(content).every((e) => /^Open house › .*Replace the starter words first$/.test(e)), errorsIn(content).join('\n'));
    content.site.nav.push({ label: 'Open house', link: 'page:open-house' });
    const files = render(content);
    assert.match(files['open-house.html'], /<title>Open house — Helping Hands of Goose Creek<\/title>/);
    assert.match(files['index.html'], /href="open-house\.html"/);
    assert.deepEqual(pagesOf(config, content).at(-1), { id: 'open-house', label: 'Open house', file: 'content/pages/open-house.json', added: true });
  }
});

test('sections of the same kind get their own names, so a mistake points at the right one', () => {
  const content = copy();
  const page = content.pages.about;
  page.sections.push(newSection(config, 'steps', 'new-a'), newSection(config, 'steps', 'new-b'));
  assert.deepEqual(sectionNames(config, page.sections).slice(-2), ['Steps', 'Steps 2']);
  assert.ok(sectionNames(config, content.pages['get-food'].sections).includes('Your first visit'), "the site's own sections keep their own names");
  const found = errorsIn(content);
  assert.ok(found.some((e) => e.startsWith('Our story › Steps 2 › ')) && found.some((e) => e.startsWith('Our story › Steps › ')));
});

test('a field that depends on another is ignored, all the way down, until it is needed', () => {
  const { fields } = config.screens.find((s) => s.id === 'alert');
  const link = fields.find((f) => f.key === 'link');
  assert.equal(isInUse(link, fields, { on: true, linkLabel: 'Details' }), true);
  assert.equal(isInUse(link, fields, { on: true, linkLabel: '' }), false);
  assert.equal(isInUse(link, fields, { on: false, linkLabel: 'Details' }), false);
  assert.deepEqual(errorsIn(alertOn({ on: false, linkLabel: 'Details', text: '' })), []);
});

test('the layout rules hold', () => {
  const broken = (edit) => { const c = copy(); edit(c); return errorsIn(c).join('\n'); };
  assert.match(broken((c) => c.pages.home.sections.reverse()), /The top of the page has to stay first/);
  assert.match(broken((c) => c.pages.home.sections.push(...Array.from({ length: 10 }, (_, i) => ({ ...c.pages.home.sections[3], id: `x-${i}` })))), /at most 14 sections/);
  assert.match(broken((c) => c.pages.home.sections.push({ ...c.pages.home.sections[3], id: 'shelves' })), /share an ID/);
  assert.match(broken((c) => { c.site.nav[0].link = 'page:gone'; }), /page that doesn't exist/);
  assert.match(broken((c) => { c.site.nav[0].link = ''; }), /Can't be empty/);
  const twin = (label) => (c) => { c.pages.x = { ...newPage(config, 'x', { label: 'Any', template: 'simple' }), label }; };
  assert.match(broken(twin('our STORY')), /our STORY: Two pages have this name/);
  assert.match(broken(twin('')), /Page name: Can't be empty/);
});
