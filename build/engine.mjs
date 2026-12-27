/**
 * Site engine: turns templates + content into HTML.
 *
 * Pure functions only: no file system, no network, no eval. The same file runs
 * in the site's build (Node), in the CMS's live preview (browser) and in a
 * Cloudflare Worker, so a preview is always exactly what gets published.
 *
 * Template tags
 *   {{path}}                     text, always escaped, {tokens} filled in
 *   {{lines path}}               text, line breaks become <br>
 *   {{rich path}}                **bold**, *italic* and [links](url) only
 *   {{href path}}                a checked link: page:slug, phone, email or a URL
 *   {{json path}}                data for a script, safe inside an attribute
 *   {{first path}}               first word only
 *   {{longdate path}}            2027-03-06 as "Saturday, March 6, 2027"
 *   {{cycle "a" "b"}}            picks a value by position in the current loop
 *   {{match path "Pantry" "#cfc" "#fff"}}   value lookup: pairs, then a default
 *   {{#each path as x}}…{{else}}…{{/each}}
 *   {{#if path}}…{{else}}…{{/if}}     {{#unless path}}…{{/unless}}
 *   {{> partial}}                shared template
 *   {{sections}}                 the page's sections, in content order
 */

import { dateWords, isDate, prepareDesign, todayIn, upcoming } from './design.mjs';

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
      top().out.push({ type: 'partial', name: tag.slice(1).trim() });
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
    } else {
      const parts = tag.split(/\s+/);
      const filter = parts.length > 1 ? parts[0] : 'text';
      if (parts.length > 2 || !FILTERS[filter]) throw new SiteError(`Can't read tag {{${tag}}}`, name);
      top().out.push({ type: 'value', filter, path: parts[parts.length - 1], inTag });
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

function richText(value, env) {
  const inline = (text) =>
    text
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>');
  let out = '';
  let last = 0;
  const source = fillTokens(value, env);
  for (const m of source.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
    out += inline(escapeHtml(source.slice(last, m.index)));
    const href = escapeHtml(resolveLink(m[2], env.root.site, env.pages), true);
    out += `<a href="${href}">${inline(escapeHtml(m[1]))}</a>`;
    last = m.index + m[0].length;
  }
  return out + inline(escapeHtml(source.slice(last)));
}

/** Fills {phone}, {email}, {street}, {hours} and {hours.<id>} inside any text. */
export function fillTokens(value, env) {
  const { tokens } = env;
  return String(value).replace(/\{([a-z][a-z0-9.-]*)\}/g, (whole, key) => {
    if (!Object.hasOwn(tokens, key)) throw new SiteError(`Text uses ${whole}, which doesn't exist`);
    return tokens[key];
  });
}

const FILTERS = {
  text: (v, env, inTag) => escapeHtml(fillTokens(v, env), inTag),
  first: (v, env, inTag) => escapeHtml(String(v).trim().split(/\s+/)[0], inTag),
  lines: (v, env, inTag) => escapeHtml(fillTokens(v, env), inTag).replace(/\r?\n/g, '<br>'),
  rich: (v, env) => richText(v, env),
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

const isOn = (v) => (Array.isArray(v) ? v.length > 0 : Boolean(v));

function renderNodes(nodes, env) {
  let out = '';
  for (const node of nodes) {
    switch (node.type) {
      case 'text': out += node.value; break;
      case 'value': {
        const value = lookup(node.path, env);
        if (value === undefined || value === null) throw new SiteError(`Missing content: ${node.path}`, env.where);
        out += FILTERS[node.filter](value, env, node.inTag);
        break;
      }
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
          out += renderNodes(node.body, { ...env, scope, loop });
        });
        break;
      }
      case 'partial': out += renderTemplate(`partials/${node.name}`, env); break;
      case 'sections':
        for (const section of env.root.page.sections) {
          if (section.hidden) continue;
          const scope = Object.assign(Object.create(env.scope), { s: section });
          out += renderTemplate(`sections/${section.type}`, { ...env, scope, loop: null }).trimEnd() + '\n\n';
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
  return {
    ...out, ...upcoming(events.items, today, closures),
    all: events.items.map((item) => ({ ...item, weekday: '', day: '' })),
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
  site.today = { timeZone: site.timeZone, date: today };
  return { site, tokens, events: prepareEvents(content.events, site, today), alert: prepareAlert(content.alert, site, today), design: prepareDesign(config?.design, content.design) };
}

/* ---------- public API ---------- */

/**
 * content: { site, pages: { slug: page }, ...shared }. config: the site's cms.config.json.
 * Returns { "file.html": html }.
 */
export function renderSite({ templates, content, config, now }, only) {
  const { site, tokens, events, alert, design } = prepare(content, { config, now });
  const { pages, ...shared } = content;
  const slugs = Object.keys(pages);
  const cache = {};
  const files = {};
  for (const slug of only ? [only] : slugs) {
    const page = pages[slug];
    if (!page) throw new SiteError(`There is no page called ${slug}`);
    const nav = site.nav.map((item) => ({ ...item, active: item.link === `page:${slug}` }));
    const root = { ...shared, ...(events ? { events } : {}), alert, design, site: { ...site, nav }, page: { ...page, slug } };
    const env = { root, scope: root, templates, tokens, pages: slugs, cache, loop: null, where: slug };
    files[slug === 'home' ? 'index.html' : `${slug}.html`] = renderTemplate('layout', env);
  }
  return files;
}
