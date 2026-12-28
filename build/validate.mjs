/**
 * Checks content against cms.config.json. Pure, like the engine, so the CMS can
 * run the same checks before publishing that the build runs before deploying.
 *
 * Returns [{ level: 'error' | 'warning', where, message }]. Errors stop a build.
 */
import { closestReadable, isHex, unreadable } from './design.mjs';
import { SiteError, fillTokens, prepare, resolveLink, timeRange } from './engine.mjs';
import { isInUse, pagesOf, sectionKeys, sectionNames } from './layout.mjs';
import { plainText, readText, styleNames } from './text.mjs';

const TYPES = new Set(['text', 'longtext', 'rich', 'image', 'imageFile', 'icon', 'link', 'phone', 'email', 'date', 'time',
  'number', 'toggle', 'select', 'choices', 'list', 'group', 'id', 'color', 'font', 'size']);
const STARTER = /\[\[[^\]]*\]\]/;
const PLACEHOLDER = /\[[A-Z][A-Z :,/·-]*[A-Z\]]|\[[^\]]+\](?!\()/;

/** Problems in the config file itself, in words a developer can act on. */
export function checkConfig(config) {
  const problems = [];
  const add = (where, message) => problems.push({ level: 'error', where: `cms.config.json › ${where}`, message });
  const walk = (field, where, fields = []) => {
    if (!TYPES.has(field.type)) return add(where, `Unknown field type "${field.type}"`);
    if (field.with && !fields.some((f) => f.key === field.with)) add(where, `"with" points to "${field.with}", which isn't beside it`);
    if (['text', 'longtext', 'rich'].includes(field.type) && !(field.max > 0)) add(where, 'Text fields need a "max" length');
    if (['select', 'choices'].includes(field.type) && !field.options?.length) add(where, 'Needs "options"');
    if (field.type === 'size' && !config.design?.sizes?.[field.key]) add(where, `There are no "sizes" for "${field.key}"`);
    if (field.type === 'group' && !field.fields) add(where, 'Groups need "fields"');
    if (field.type === 'list' && !field.fields && !field.item) add(where, 'Lists need "fields" or "item"');
    field.fields?.forEach((f) => walk(f, `${where} › ${f.key}`, field.fields));
    if (field.item) walk(field.item, `${where} › item`);
  };
  if (config.version !== 1) add('version', 'Must be 1');
  if (!['direct', 'needs-approval'].includes(config.publishing)) add('publishing', 'Must be "direct" or "needs-approval"');
  for (const screen of config.screens) {
    if (!/^content\/[a-z0-9/-]+\.json$/.test(screen.file)) add(screen.id, `"${screen.file}" isn't a file inside content/`);
    screen.fields.forEach((f) => walk(f, `${screen.id} › ${f.key}`, screen.fields));
  }
  for (const page of config.pages) if (!/^content\/pages\/[a-z0-9-]+\.json$/.test(page.file)) add(page.id, 'Bad page file');
  for (const [type, section] of Object.entries(config.sections)) section.fields.forEach((f) => walk(f, `${type} › ${f.key}`, section.fields));
  for (const [type, { add: starter, top, fields }] of Object.entries(config.sections)) {
    if (starter && top) add(type, 'A section at the top of a page can\'t also be one people add');
    if (starter) for (const f of fields) if (!(f.key in (starter.starter ?? {}))) add(type, `The starter needs "${f.key}"`);
  }
  for (const t of config.pageTemplates ?? []) {
    if (!config.sections[t.top?.type]?.top) add(`pageTemplates › ${t.id}`, 'Needs a "top" section');
    for (const type of t.sections) if (!config.sections[type]?.add) add(`pageTemplates › ${t.id}`, `"${type}" isn't a section people can add`);
  }
  if (config.design) {
    const known = new Set(['white', ...Object.keys(config.design.brand), ...Object.keys(config.design.shades ?? {})]);
    for (const { from } of Object.values(config.design.shades ?? {})) if (!config.design.brand[from]) add('design', `No brand color called "${from}"`);
    for (const p of config.design.readable ?? []) for (const c of [p.text, p.on]) if (!known.has(c)) add('design', `No color called "${c}"`);
    if (!config.design.fonts?.length) add('design', 'Needs at least one font pairing');
    for (const [kind, options] of Object.entries(config.design.sizes ?? {})) if (!options.some((o) => o.scale === 1 && o.phone === 1)) add('design › sizes', `"${kind}" needs a choice that leaves the size as it was`);
    const { sizes = [], fonts = [], colors = [] } = config.design.text ?? {};
    const ids = [...sizes, ...fonts, ...colors].map((s) => s.id);
    if (new Set(ids).size !== ids.length) add('design › text', 'Two styles share an ID');
    if (ids.some((id) => !/^[a-z][a-z0-9-]*$/.test(id))) add('design › text', 'Style IDs are lowercase letters, numbers and dashes');
    for (const f of fonts) if (!['head', 'body', 'hand'].includes(f.id)) add('design › text', `No font called "${f.id}"`);
    for (const c of colors) for (const name of [c.text, c.behind]) if (name && !known.has(name)) add('design › text', `No color called "${name}"`);
  }
  for (const s of config.shortcuts) if (!config.screens.some((x) => x.id === s.screen)) add('shortcuts', `No screen called "${s.screen}"`);
  return problems;
}

/** images: list of files that exist, e.g. "assets/img/cart.svg". Leave out to skip that check. */
export function validate({ content, config, images }) {
  const problems = checkConfig(config);
  if (problems.length) return problems;

  const push = (level, where, message) => problems.push({ level, where, message });
  let prepared;
  try {
    prepared = prepare(content, { config });
  } catch (error) {
    if (!(error instanceof SiteError)) throw error;
    return [{ level: 'error', where: 'Hours & closures', message: error.message }];
  }
  const { site, tokens } = prepared;
  const pages = Object.keys(content.pages);
  const attempt = (where, fn) => {
    try { fn(); } catch (error) {
      if (!(error instanceof SiteError)) throw error;
      push('error', where, error.message);
    }
  };

  const checkAll = (fields, data, where) => fields.forEach((f) => { if (isInUse(f, fields, data)) checkField(data?.[f.key], f, `${where} › ${f.label}`, data); });
  const styles = styleNames(config.design);
  let inSection = false;
  const checkStyles = (value, where) => {
    const { look, runs } = readText(value);
    const kinds = look.map((name) => styles.get(name));
    if (kinds.includes(undefined) || new Set(kinds).size !== kinds.length || runs.some((r) => r.color !== undefined && styles.get(r.color) !== 'color')) push('error', where, "Has a style this site doesn't use");
    for (const r of runs) if (r.link !== undefined) attempt(where, () => resolveLink(r.link, site, pages));
  };
  const checkText = (written, field, where) => {
    if (typeof written !== 'string') return push('error', where, 'Must be text');
    const styled = field.type === 'rich' || (inSection && styles.size > 0);
    // Styling doesn't count toward the length, because visitors never see it.
    const value = styled ? plainText(written) : written;
    if (value.length > field.max) push('error', where, `Too long: ${value.length} characters, the limit is ${field.max}`);
    if (STARTER.test(value)) return push('error', where, 'Fill this in first');
    if (PLACEHOLDER.test(value)) push('warning', where, `Still has placeholder text: ${value}`);
    attempt(where, () => fillTokens(value, { tokens }));
    if (styled) checkStyles(written, where);
  };

  const checkField = (value, field, where, siblings) => {
    if (value === undefined) return push('error', where, 'Missing');
    const empty = value === '' || value === null;
    if (empty) {
      if (field.type === 'link' && !field.required && !field.with) push('warning', where, "This link doesn't go anywhere yet");
      else if (field.required !== false && field.type !== 'toggle') push('error', where, "Can't be empty");
      return;
    }
    switch (field.type) {
      case 'text': case 'longtext': case 'rich': checkText(value, field, where); break;
      case 'link': attempt(where, () => resolveLink(value, site, pages)); break;
      case 'image':
        checkField(value.src, { type: 'imageFile' }, `${where} › photo`);
        checkField(value.alt, { type: 'text', max: 140 }, `${where} › description`);
        break;
      case 'imageFile':
        if (!/^assets\/img\/[a-z0-9][a-z0-9._-]*\.(jpg|jpeg|png|webp|avif)$/.test(value)) push('error', where, `Not an allowed image: ${value}`);
        else if (images && !images.includes(value)) push('error', where, `This photo is missing: ${value}`);
        break;
      case 'icon': if (!config.icons.includes(value)) push('error', where, `Unknown picture: ${value}`); break;
      case 'phone': if (!/^1?\d{10}$/.test(String(value).replace(/\D/g, ''))) push('error', where, 'Needs a 10-digit US phone number'); break;
      case 'email':
        if (PLACEHOLDER.test(value)) push('warning', where, `Still has placeholder text: ${value}`);
        else if (!/^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/i.test(value)) push('error', where, 'Not a valid email address');
        break;
      case 'date':
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) push('error', where, `Not a real date: ${value}`);
        else if (field.after && siblings?.[field.after] && value < siblings[field.after]) push('error', where, "Can't be before the first day");
        break;
      case 'color': if (!isHex(value)) push('error', where, 'Not a color'); break;
      case 'font': if (!config.design?.fonts.some((f) => f.id === value)) push('error', where, `"${value}" isn't one of the choices`); break;
      case 'size': if (!config.design?.sizes?.[field.key]?.some((o) => o.id === value)) push('error', where, `"${value}" isn't one of the choices`); break;
      case 'time':
        attempt(where, () => timeRange(value, value));
        if (field.after && value <= siblings[field.after]) push('error', where, 'Must be later than the opening time');
        break;
      case 'number': if (typeof value !== 'number' || value < field.min || value > field.max) push('error', where, `Must be a number from ${field.min} to ${field.max}`); break;
      case 'toggle': if (typeof value !== 'boolean') push('error', where, 'Must be on or off'); break;
      case 'select': if (!field.options.some((o) => o.value === value)) push('error', where, `"${value}" isn't one of the choices`); break;
      case 'choices':
        if (!Array.isArray(value) || !value.length) push('error', where, 'Pick at least one');
        else for (const v of value) if (!field.options.some((o) => o.value === v)) push('error', where, `"${v}" isn't one of the choices`);
        break;
      case 'id': if (!/^[a-z][a-z0-9-]*$/.test(value)) push('error', where, 'Bad ID'); break;
      case 'group': checkAll(field.fields, value, where); break;
      case 'list':
        if (!Array.isArray(value)) return push('error', where, 'Must be a list');
        if (value.length < field.min) push('error', where, `Needs at least ${field.min}`);
        if (value.length > field.max) push('error', where, `Can have at most ${field.max}`);
        value.forEach((item, i) => {
          const at = `${where} › ${field.itemLabel} ${i + 1}`;
          if (field.item) checkField(item, field.item, at);
          else checkAll(field.fields, item, at);
        });
        break;
    }
  };

  const dataFor = (file) => file.replace(/^content\/(pages\/)?/, '').replace(/\.json$/, '');
  for (const screen of config.screens) {
    const data = content[dataFor(screen.file)];
    if (!data) { push('error', screen.label, `${screen.file} is missing`); continue; }
    checkAll(screen.fields, data, screen.label);
  }
  const called = new Set();
  for (const page of pagesOf(config, content)) {
    if (called.has(page.label.toLowerCase())) push('error', page.label, 'Two pages have this name');
    called.add(page.label.toLowerCase());
    const data = content.pages[page.id];
    if (!data) { push('error', page.label, `${page.file} is missing`); continue; }
    if (page.added) checkField(data.label ?? '', { type: 'text', max: 40 }, `${page.label} › Page name`);
    checkAll(config.pageFields, data, page.label);
    if (!Array.isArray(data.sections) || !data.sections.length) { push('error', page.label, 'This page has nothing on it'); continue; }
    const keys = sectionKeys(data.sections);
    const names = sectionNames(config, data.sections);
    if (new Set(keys).size !== keys.length) push('error', page.label, 'Two sections share an ID');
    if (config.maxSections && data.sections.length > config.maxSections) push('error', page.label, `Can have at most ${config.maxSections} sections`);
    data.sections.forEach((section, i) => {
      if (config.maxSections && Boolean(config.sections[section.type]?.top) !== (i === 0)) push('error', page.label, 'The top of the page has to stay first');
      const known = config.sections[section.type];
      if (!known) return push('error', page.label, `Unknown section "${section.type}"`);
      inSection = true;
      checkAll(known.fields, section, `${page.label} › ${names[i]}`);
      inSection = false;
    });
  }
  if (config.design && content.design) {
    const screen = config.screens.find((s) => s.file === 'content/design.json');
    const group = screen?.fields.find((f) => f.key === 'colors');
    const chosen = content.design.colors ?? {};
    if (Object.values(chosen).every(isHex)) {
      // One problem per color, however many places it would be hard to read.
      const found = new Map(unreadable(config.design, chosen).reverse().map((p) => [p.fix, p]));
      for (const bad of found.values()) {
        const better = closestReadable(config.design, chosen, bad.fix);
        const field = group?.fields.find((f) => f.key === bad.fix);
        push('error', [screen?.label, group?.label, field?.label].join(' › '), `${bad.label} would be hard to read${better ? `. The closest color that works is ${better.toUpperCase()}` : ''}`);
      }
    }
  }
  const ids = site.hours.map((h) => h.id);
  if (new Set(ids).size !== ids.length) push('error', 'Hours & closures', 'Two time slots share an ID');
  return problems;
}
