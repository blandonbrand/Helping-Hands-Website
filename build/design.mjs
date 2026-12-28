/**
 * Brand colors and dates. Pure, like the engine, so the site's build and the CMS
 * always work things out the same way.
 *
 * A site picks a few brand colors. Every other tint is described as "like this one,
 * but from that brand color", and keeps its own lightness when the brand color
 * changes. That's what keeps text readable whatever is picked.
 */

import { styleRules } from './text.mjs';

/* ---------- color math (OKLCH: lightness, strength, hue) ---------- */

export const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

export function toLch(hex) {
  const [r, g, b] = channels(hex).map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: Math.hypot(A, B), h: Math.atan2(B, A) };
}

function toRgb({ l, c, h }) {
  const A = c * Math.cos(h), B = c * Math.sin(h);
  const L = (l + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const M = (l - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const S = (l - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S, -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S, -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S];
}

/** The strongest version of a color a screen can show, at the same lightness and hue. */
export function toHex(lch) {
  let low = 0, high = lch.c, rgb = toRgb(lch);
  const fits = (v) => v.every((c) => c >= -0.0005 && c <= 1.0005);
  if (!fits(rgb)) {
    for (let i = 0; i < 20; i++) {
      const mid = (low + high) / 2;
      if (fits(toRgb({ ...lch, c: mid }))) low = mid; else high = mid;
    }
    rgb = toRgb({ ...lch, c: low });
  }
  return `#${rgb.map((c) => Math.round(Math.min(1, Math.max(0, toGamma(Math.min(1, Math.max(0, c)))) ) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** WCAG contrast, from 1 (invisible) to 21 (black on white). */
export function contrast(a, b) {
  const [x, y] = [a, b].map((hex) => { const [r, g, bl] = channels(hex).map(toLinear); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; });
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** "like" was designed to go with "from". This is its match for a different brand color. */
export function shade(like, from, brand) {
  if (brand.toLowerCase() === from.toLowerCase()) return like.toLowerCase();
  const [k, f, b] = [like, from, brand].map(toLch);
  return toHex({ l: k.l, c: f.c > 0.005 ? k.c * Math.min(b.c / f.c, 3) : Math.min(k.c, b.c), h: b.h + (k.h - f.h) });
}

/** design: the config's "design" part. chosen: the site's own colors, by name. */
export function palette(design, chosen = {}) {
  const out = {};
  for (const [name, original] of Object.entries(design.brand)) out[name] = (isHex(chosen[name]) ? chosen[name] : original).toLowerCase();
  for (const [name, { like, from }] of Object.entries(design.shades ?? {})) out[name] = shade(like, design.brand[from], out[from]);
  return out;
}

/** Every pair of colors that would be too hard to read. */
export function unreadable(design, chosen) {
  const colors = { ...palette(design, chosen), white: '#ffffff' };
  return (design.readable ?? []).map((p) => ({ ...p, ratio: contrast(colors[p.text], colors[p.on]), colors: [colors[p.text], colors[p.on]] })).filter((p) => p.ratio < (p.min ?? 4.5));
}

/** The nearest color to the one picked that can be read everywhere it is used, or null. */
export function closestReadable(design, chosen, name) {
  const start = toLch(chosen[name] ?? design.brand[name]);
  for (let step = 0; step <= 100; step++) {
    for (const way of [-1, 1]) {
      const l = start.l + (way * step) / 100;
      if (l < 0 || l > 1) continue;
      const hex = step ? toHex({ ...start, l }) : (chosen[name] ?? design.brand[name]).toLowerCase();
      if (!unreadable(design, { ...chosen, [name]: hex }).some((p) => p.fix === name)) return hex;
    }
  }
  return null;
}

/** How big each kind of text is, next to the original. Templates multiply by these, so everything keeps its proportions. */
function sizeRules({ sizes }, chosen = {}) {
  if (!sizes) return '';
  const picked = Object.entries(sizes).map(([kind, options]) => [kind, options.find((o) => o.id === chosen?.[kind]) ?? options.find((o) => o.scale === 1) ?? options[0]]);
  const rule = (by) => `:root{${picked.map(([kind, o]) => `--size-${kind}:${o[by]}`).join(';')}}`;
  // A narrow screen has less room to grow into.
  return `${rule('scale')}@media (max-width: 700px){${rule('phone')}}`;
}

/** Everything the templates need to draw the site in its own colors and fonts. */
export function prepareDesign(design, chosen = {}) {
  if (!design) return null;
  const colors = palette(design, chosen.colors);
  const fonts = design.fonts.find((f) => f.id === chosen.fonts) ?? design.fonts[0];
  const vars = [...Object.entries(colors), ['head', fonts.heading], ['head-weight', fonts.headingWeight ?? 400], ['body', fonts.body], ['hand', fonts.hand]];
  return {
    css: `:root{${vars.map(([k, v]) => `--${k}:${v}`).join(';')}}${sizeRules(design, chosen.sizes)}${styleRules(design)}`,
    hex: Object.fromEntries(Object.entries(colors).map(([k, v]) => [k, v.slice(1)])),
    fontUrl: fonts.url,
    logo: chosen.logo ?? '',
    name: chosen.name,
    skyline: chosen.skyline ?? true,
    icon: chosen.icon || chosen.logo || '',
  };
}

/* ---------- dates ---------- */

/** On something worked out from a list, where in the file it came from. Never printed. */
export const ORIGIN = Symbol('origin');

const DAY = 864e5;
const at = (iso) => new Date(`${iso}T00:00:00Z`);
const isoOf = (date) => date.toISOString().slice(0, 10);
export const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(at(v).getTime()) && isoOf(at(v)) === v;

/** Today's date where the site is, not where the server is. */
export const todayIn = (timeZone, now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

export const dateWords = (iso, options) => new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(at(iso));

/** Is something that starts on "date" and repeats also on "day"? */
export function fallsOn({ date, repeat }, day, closures = []) {
  if (!isDate(date) || day < date) return false;
  if (!repeat || repeat === 'no') return day === date;
  if (closures.includes(day)) return false;
  const [a, b] = [at(date), at(day)];
  if (a.getUTCDay() !== b.getUTCDay()) return false;
  if (repeat === 'weekly') return true;
  // The same week each month: 1st to 4th, and a 5th means the last one.
  const nth = Math.ceil(a.getUTCDate() / 7);
  return nth > 4 ? new Date(b.getTime() + 7 * DAY).getUTCMonth() !== b.getUTCMonth() : Math.ceil(b.getUTCDate() / 7) === nth;
}

/** The events left in the first month from today that has any, with undated ones last. */
export function upcoming(items, today, closures = []) {
  let month = '';
  const rows = [];
  for (let i = 0, d = at(today); i < 400; i++, d = new Date(d.getTime() + DAY)) {
    const day = isoOf(d);
    if (month && !day.startsWith(month)) break;
    for (const item of items) {
      if (!fallsOn(item, day, closures)) continue;
      month ||= day.slice(0, 7);
      rows.push({ ...item, weekday: dateWords(day, { weekday: 'short' }).toLowerCase(), day: String(d.getUTCDate()) });
    }
  }
  return { month: dateWords(`${month || today.slice(0, 7)}-01`, { month: 'long', year: 'numeric' }), rows: [...rows, ...items.filter((i) => !i.date).map((i) => ({ ...i, weekday: 'date', day: 'TBA' }))] };
}
