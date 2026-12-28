/**
 * Site engine: turns templates + content into HTML.
 *
 * Pure functions only: no file system, no network, no eval. The same file runs
 * in the site's build (Node), in the CMS's live preview (browser) and in a
 * Cloudflare Worker, so a preview is always exactly what gets published.
 *
 * Template tags
 *   {{path}}                     text, always escaped, {tokens} filled in. In a section it can carry styling (text.mjs)
 *   {{lines path}}               the same, and line breaks become <br>
 *   {{rich path}}                the same, wherever it is
 *   {{href path}}                a checked link: page:slug, phone, email or a URL
 *   {{json path}}                data for a script, safe inside an attribute
 *   {{first path}}               first word only
 *   {{longdate path}}            2027-03-06 as "Saturday, March 6, 2027"
 *   {{cycle "a" "b"}}            picks a value by position in the current loop
 *   {{match path "Pantry" "#cfc" "#fff"}}   value lookup: pairs, then a default
 *   {{#each path as x}}…{{else}}…{{/each}}
 *   {{#if path}}…{{else}}…{{/if}}     {{#unless path}}…{{/unless}}
 *   {{> partial}}                shared template
 *   {{from path}}                goes inside a tag and prints nothing. In the CMS, clicking that tag means this content.
 *   {{why "words"}}              the same, for something that has to stay as it is: what to say when it's clicked
 *   {{sections}}                 the page's sections, in content order
 */

import { ORIGIN, dateWords, isDate, prepareDesign, todayIn, upcoming } from './design.mjs';
import { sectionKeys } from './layout.mjs';
import { plainText, readText, styleNames } from './text.mjs';

export class SiteError extends Error {
  constructor(message, where) {
    super(where ? `${message} (in ${where})` : message);
    this.name = 'SiteError';
  }
}

const TAG = /\{\{\s*([^}]+?)\s*\}\}/g;
const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/* ---------- parsing ---------- */

export function parse(source, name = 'template') {
  const root = { type: 'root', body: [] };
  const stack = [{ node: root, out: root.body }];
  const top = () => stack[stack.length - 1];
  let last = 0;
  let inTag = false;

  // Track whether we are between < and >, so attribute values escape quotes too.
  // Inside these, markup would show up as words, so the CMS can't mark where text came from.
  const wordless = (upTo) => { const last = [...source.slice(0, upTo).matchAll(/<(\/?)(title|style|script|textarea|option|svg)\b/gi)].at(-1); return Boolean(last && !last[1]); };
  const text = (chunk) => {
    if (!chunk) return;
    top().out.push({ type: 'text', value: chunk });
    const open = chunk.lastIndexOf('<');
    const close = chunk.lastIndexOf('>');
    if (open !== close) inTag = open > close;
  };

  for (const match of source.matchAll(TAG)) {
    text(source.slice(last, match.index));
    last = match.index + match[0].length;
    const tag = match[1];

    if (tag.startsWith('#')) {
      const each = /^#each\s+(\S+)\s+as\s+(\w+)$/.exec(tag);
      const cond = /^#(if|unless)\s+(\S+)$/.exec(tag);
      if (!each && !cond) throw new SiteError(`Can't read tag {{${tag}}}`, name);
      const node = each
        ? { type: 'each', path: each[1], as: each[2], body: [], other: [] }
        : { type: 'if', path: cond[2], negate: cond[1] === 'unless', body: [], other: [] };
      node.block = each ? 'each' : cond[1];
      top().out.push(node);
      stack.push({ node, out: node.body, inTag });
    } else if (tag === 'else') {
      if (stack.length < 2) throw new SiteError('{{else}} without a block', name);
      inTag = top().inTag;
      top().out = top().node.other;
    } else if (tag.startsWith('/')) {
      const block = tag.slice(1).trim();
      if (stack.length < 2 || top().node.block !== block) {
        throw new SiteError(`{{/${block}}} doesn't close anything`, name);
      }
      stack.pop();
    } else if (tag.startsWith('>')) {
      top().out.push({ type: 'partial', name: tag.slice(1).trim(), bare: inTag || wordless(match.index) });
    } else if (tag === 'sections') {
      top().out.push({ type: 'sections' });
    } else if (tag.startsWith('cycle ')) {
      const values = [...tag.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
      if (!values.length) throw new SiteError('{{cycle}} needs values', name);
      top().out.push({ type: 'cycle', values });
    } else if (tag.startsWith('match ')) {
      const values = [...tag.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
      if (values.length % 2 !== 1) throw new SiteError('{{match}} needs pairs and a default', name);
      top().out.push({ type: 'match', path: tag.split(/\s+/)[1], values });
    } else if (/^(from|why)\s/.test(tag)) {
      const from = /^from\s+(\S+)$/.exec(tag);
      const why = /^why\s+"([^"]+)"$/.exec(tag);
      if (!from && !why) throw new SiteError(`Can't read tag {{${tag}}}`, name);
      if (!inTag) throw new SiteError(`{{${tag}}} belongs inside a tag, like <div{{${tag}}}>`, name);
      top().out.push(from ? { type: 'from', path: from[1] } : { type: 'why', words: why[1] });
    } else {
      const parts = tag.split(/\s+/);
      const filter = parts.length > 1 ? parts[0] : 'text';
      if (parts.length > 2 || !FILTERS[filter]) throw new SiteError(`Can't read tag {{${tag}}}`, name);
      top().out.push({ type: 'value', filter, path: parts[parts.length - 1], inTag, bare: inTag || wordless(match.index) });
    }
  }
  text(source.slice(last));
  if (stack.length > 1) throw new SiteError(`{{#${top().node.block}}} is never closed`, name);
  return root.body;
}

/* ---------- output safety ---------- */

export function escapeHtml(value, inAttribute = false) {
  const out = String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return inAttribute ? out.replace(/"/g, '&quot;') : out;
}

/** Resolves a content link to a safe href, or throws. Empty links become "#". */
export function resolveLink(link, site, pages = []) {
  const value = String(link ?? '').trim();
  if (value === '' || value === '#') return '#';
  if (value === 'phone') return `tel:${site.phoneHref}`;
  if (value === 'email') return `mailto:${site.email}`;
  const page = /^page:([a-z0-9-]+)(#[a-z0-9-]+)?$/.exec(value);
  if (page) {
    if (pages.length && !pages.includes(page[1])) throw new SiteError(`Link points to a page that doesn't exist: ${value}`);
    return (page[1] === 'home' ? 'index.html' : `${page[1]}.html`) + (page[2] ?? '');
  }
  if (/^#[a-z0-9-]+$/i.test(value)) return value;
  if (/^tel:[+0-9() .-]+$/.test(value)) return value;
  if (/^mailto:[^\s<>"']+@[^\s<>"']+$/.test(value)) return value;
  let url;
  try { url = new URL(value); } catch { throw new SiteError(`Not a valid link: ${value}`); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new SiteError(`Links must start with https:// (got ${value})`);
  return value;
}

/** Styled text as HTML. "marks" adds what the CMS needs to read it back. */
export function textHtml(value, env, { lines = false, marks = false } = {}) {
  const { look, runs } = readText(value);
  const names = env.styles;
  const known = (name) => { if (!names.has(name)) throw new SiteError(`Text uses a style that doesn't exist: ${name}`); return `t-${name}`; };
  let out = '';
  let open = null;
  const close = () => { if (open) out += open.link === undefined ? '</span>' : '</a>'; open = null; };
  for (const run of runs) {
    if (open && (open.link !== run.link || open.color !== run.color)) close();
    if (!open && run.link !== undefined) out += `<a href="${escapeHtml(resolveLink(run.link, env.root.site, env.pages), true)}"${marks ? ` data-link="${escapeHtml(run.link, true)}"` : ''}>`;
    else if (!open && run.color !== undefined) out += `<span class="${known(run.color)}"${marks ? ` data-color="${run.color}"` : ''}>`;
    if (run.link !== undefined || run.color !== undefined) open = run;
    let words = escapeHtml(run.token ? fillTokens(run.text, env) : run.text);
    if (lines) words = words.replace(/\r?\n/g, '<br>');
    if (marks && run.token) words = `<span data-token="${run.token}" contenteditable="false">${words}</span>`;
    if (run.bold) words = `<strong>${words}</strong>`;
    if (run.italic) words = `<em>${words}</em>`;
    out += words;
  }
  close();
  return look.length ? `<span class="${look.map(known).join(' ')}">${out}</span>` : out;
}

/** Fills {phone}, {email}, {street}, {hours} and {hours.<id>} inside any text. */
export function fillTokens(value, env) {
  const { tokens } = env;
  return String(value).replace(/\{([a-z][a-z0-9.-]*)\}/g, (whole, key) => {
    if (!Object.hasOwn(tokens, key)) throw new SiteError(`Text uses ${whole}, which doesn't exist`);
    return tokens[key];
  });
}

/** Words that can carry styling: rich text anywhere, and any text in a section on a site that has styles to pick from. */
const canStyle = (filter, env, at) => filter === 'rich' || ((filter === 'text' || filter === 'lines') && env.styles.size > 0 && at?.includes('#sections/'));

const FILTERS = {
  text: (v, env, inTag) => escapeHtml(fillTokens(v, env), inTag),
  first: (v, env, inTag) => escapeHtml(String(v).trim().split(/\s+/)[0], inTag),
  lines: (v, env, inTag) => escapeHtml(fillTokens(v, env), inTag).replace(/\r?\n/g, '<br>'),
  rich: (v, env) => textHtml(v, env),
  href: (v, env) => escapeHtml(resolveLink(v, env.root.site, env.pages), true),
  json: (v) => escapeHtml(JSON.stringify(v), true),
  longdate: (v) => {
    if (!isDate(v)) throw new SiteError(`Not a real date: ${v}`);
    return escapeHtml(dateWords(v, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }), true);
  },
};

/* ---------- rendering ---------- */

function lookup(path, env) {
  if (path.startsWith('@')) return env.loop?.[path.slice(1)];
  let value = env.scope;
  for (const key of path.split('.')) {
    if (BLOCKED_KEYS.has(key) || value === null || typeof value !== 'object') return undefined;
    value = Object.hasOwn(value, key) || value === env.scope ? value[key] : undefined;
  }
  return value;
}

/** Where a value lives in the site's files, in the CMS's own words: "content/pages/home.json#sections/photo-row/photos/2/alt". */
function addressOf(path, env) {
  const [name, ...rest] = path.split('.');
  const at = env.at[name];
  return at === undefined ? null : rest.length ? `${at}${at.endsWith('#') ? '' : '/'}${rest.join('/')}` : at;
}

const isOn = (v) => (Array.isArray(v) ? v.length > 0 : Boolean(v));

function renderNodes(nodes, env) {
  let out = '';
  for (const node of nodes) {
    switch (node.type) {
      case 'text': out += node.value; break;
      case 'value': {
        const value = lookup(node.path, env);
        if (value === undefined || value === null) throw new SiteError(`Missing content: ${node.path}`, env.where);
        const at = addressOf(node.path, env);
        const styled = canStyle(node.filter, env, at);
        const lines = node.filter === 'lines';
        const html = styled && !node.inTag ? textHtml(value, env, { lines, marks: env.marks && !node.bare }) : FILTERS[node.filter](styled ? plainText(value) : value, env, node.inTag);
        if (!env.marks || !at) out += html;
        else if (node.inTag) out += `\u0001${at}\u0002${html}`;
        else if (node.bare || !['text', 'lines', 'rich'].includes(node.filter)) out += html;
        else out += `<span data-at="${escapeHtml(at, true)}">${html}</span>`;
        break;
      }
      case 'from': {
        if ((lookup(node.path, env) ?? undefined) === undefined) throw new SiteError(`Missing content: ${node.path}`, env.where);
        const at = env.marks && addressOf(node.path, env);
        if (at) out += `\u0001${at}\u0002`;
        break;
      }
      case 'why': if (env.marks) out += `\u0001!${node.words}\u0002`; break;
      case 'cycle': {
        if (!env.loop) throw new SiteError('{{cycle}} used outside a list', env.where);
        out += node.values[env.loop.index % node.values.length];
        break;
      }
      case 'match': {
        const at = node.values.findIndex((v, i) => i % 2 === 0 && i < node.values.length - 1 && v === lookup(node.path, env));
        out += at < 0 ? node.values.at(-1) : node.values[at + 1];
        break;
      }
      case 'if': out += renderNodes(isOn(lookup(node.path, env)) !== node.negate ? node.body : node.other, env); break;
      case 'each': {
        const list = lookup(node.path, env);
        if (!Array.isArray(list)) throw new SiteError(`Missing list: ${node.path}`, env.where);
        if (!list.length) { out += renderNodes(node.other, env); break; }
        list.forEach((item, index) => {
          const scope = Object.assign(Object.create(env.scope), { [node.as]: item });
          const loop = { index, number: index + 1, first: index === 0, last: index === list.length - 1 };
          // Something worked out from another list, like the days on a calendar, came from there.
          const from = item?.[ORIGIN];
          const at = from ? env.at[node.path.split('.')[0]] : addressOf(node.path, env);
          out += renderNodes(node.body, { ...env, scope, loop, at: { ...env.at, [node.as]: at ? (from ? at + from : `${at}/${index}`) : undefined } });
        });
        break;
      }
      case 'partial': out += renderTemplate(`partials/${node.name}`, node.bare ? { ...env, marks: false } : env); break;
      case 'sections':
        for (const [i, key] of sectionKeys(env.root.page.sections).entries()) {
          const section = env.root.page.sections[i];
          if (section.hidden) continue;
          const scope = Object.assign(Object.create(env.scope), { s: section });
          out += renderTemplate(`sections/${section.type}`, { ...env, scope, loop: null, at: { ...env.at, s: `content/pages/${env.root.page.slug}.json#sections/${key}` } }).trimEnd() + '\n\n';
        }
        break;
    }
  }
  return out;
}

function renderTemplate(name, env) {
  const source = env.templates[name];
  if (source === undefined) throw new SiteError(`There is no template called ${name}`, env.where);
  env.cache[name] ??= parse(source, name);
  return renderNodes(env.cache[name], { ...env, where: name });
}

/* ---------- hours and contact details ---------- */

function clock(time) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!m) throw new SiteError(`Not a valid time: ${time}`);
  const h = Number(m[1]);
  return { text: `${h % 12 || 12}:${m[2]}`, half: h < 12 ? 'AM' : 'PM' };
}

export function timeRange(opens, closes) {
  const a = clock(opens);
  const b = clock(closes);
  return a.half === b.half ? `${a.text}–${b.text} ${b.half}` : `${a.text} ${a.half}–${b.text} ${b.half}`;
}

/** What a banner needs to know, or null when there is nothing to show. Its dates are checked again in the browser. */
function prepareAlert(alert, site, today) {
  if (!alert?.on || !alert.text || (alert.ends && alert.ends < today)) return null;
  return { ...alert, early: Boolean(alert.starts && alert.starts > today), when: { from: alert.starts || '', until: alert.ends || '', timeZone: site.timeZone } };
}

function prepareEvents(events, site, today) {
  if (!events) return undefined;
  const closures = (site.closures ?? []).map((c) => c.date);
  const date = events.fundraiser?.date;
  const out = { ...events, ...(events.fundraiser ? { fundraiser: { ...events.fundraiser, over: isDate(date) && date < today } } : {}) };
  if (!Array.isArray(events.items)) return out;
  const items = events.items.map((item, i) => ({ ...item, [ORIGIN]: `items/${i}` }));
  return {
    ...out, ...upcoming(items, today, closures),
    all: items.map((item) => ({ ...item, weekday: '', day: '' })),
    data: { timeZone: site.timeZone, closures, items: events.items.map(({ date: d, repeat }) => ({ date: d, repeat })) },
  };
}

/** Adds everything that is worked out from content, so it can never disagree with it. */
export function prepare(content, { config, now } = {}) {
  const site = structuredClone(content.site);
  const digits = site.phone.replace(/\D/g, '');
  site.phoneHref = digits.length === 10 ? `+1${digits}` : `+${digits}`;
  const a = site.address;
  site.address.cityLine = `${a.city}, ${a.state} ${a.zip}`;
  site.address.mapUrl =
    'https://maps.google.com/?q=' + [a.street, a.city, a.state, a.zip].map(encodeURIComponent).join('+').replace(/%20/g, '+');
  site.hours = (site.hours ?? []).map((h) => ({ ...h, time: timeRange(h.opens, h.closes) }));
  site.openingTimes = {
    timeZone: site.timeZone,
    closures: (site.closures ?? []).map((c) => ({ date: c.date })),
    hours: site.hours.map(({ days, week, opens, closes, time }) => ({ days, week, opens, closes, time })),
  };

  const tokens = { phone: site.phone, email: site.email, street: a.street };
  const spoken = site.hours.map((h) => `${h.label} ${h.time}`);
  tokens.hours = spoken.length > 1 ? `${spoken.slice(0, -1).join(', ')} and ${spoken.at(-1)}` : (spoken[0] ?? '');
  for (const h of site.hours) tokens[`hours.${h.id}`] = h.time;
  const today = todayIn(site.timeZone, now);
  site.today = { timeZone: site.timeZone, date: today, year: today.slice(0, 4) };
  return { site, tokens, events: prepareEvents(content.events, site, today), alert: prepareAlert(content.alert, site, today), design: prepareDesign(config?.design, content.design) };
}

/** Moves the notes left inside a tag's attributes into attributes of their own. */
const noteTags = (html) => html.replace(/<([a-z][a-z0-9-]*)([^<>]*\u0001[^<>]*)>/gi, (_, name, rest) => {
  const notes = [...new Set([...rest.matchAll(/\u0001([^\u0002]*)\u0002/g)].map((m) => m[1]))];
  const from = notes.filter((n) => !n.startsWith('!'));
  const why = notes.find((n) => n.startsWith('!'));
  return `<${name}${from.length ? ` data-in="${escapeHtml(from.join(' '), true)}"` : ''}${why ? ` data-why="${escapeHtml(why.slice(1), true)}"` : ''}${rest.replace(/\u0001[^\u0002]*\u0002/g, '')}>`;
}).replace(/\u0001[^\u0002]*\u0002/g, '');

/* ---------- public API ---------- */

/**
 * content: { site, pages: { slug: page }, ...shared }. config: the site's cms.config.json.
 * Returns { "file.html": html }. "marks" is for the CMS only: it notes on each piece of the
 * page which content it came from, as data-at on words and data-in on tags.
 */
export function renderSite({ templates, content, config, now, marks = false }, only) {
  const { site, tokens, events, alert, design } = prepare(content, { config, now });
  const { pages, ...shared } = content;
  const slugs = Object.keys(pages);
  const cache = {};
  const files = {};
  const styles = styleNames(config?.design);
  // Pages are left out: they fill the head of the page, not what visitors read.
  const at = Object.fromEntries(['site', ...Object.keys(shared)].map((k) => [k, `content/${k}.json#`]));
  for (const slug of only ? [only] : slugs) {
    const page = pages[slug];
    if (!page) throw new SiteError(`There is no page called ${slug}`);
    const nav = site.nav.map((item) => ({ ...item, active: item.link === `page:${slug}` }));
    const root = { ...shared, ...(events ? { events } : {}), alert, design, site: { ...site, nav }, page: { ...page, slug } };
    const env = { root, scope: root, templates, tokens, pages: slugs, cache, loop: null, where: slug, styles, marks, at };
    const html = renderTemplate('layout', env);
    files[slug === 'home' ? 'index.html' : `${slug}.html`] = marks ? noteTags(html) : html;
  }
  return files;
}
