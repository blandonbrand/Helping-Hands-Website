/**
 * Pages and the sections on them: listing, adding, hiding and putting in order.
 * Pure, and shared with the CMS, so both always agree on what a change means.
 */

/** The site's own pages first, then the ones added in the CMS. */
export function pagesOf(config, content) {
  const own = new Set(config.pages.map((p) => p.id));
  const added = Object.keys(content.pages).filter((id) => !own.has(id)).map((id) => ({ id, label: String(content.pages[id]?.label || id), file: `content/pages/${id}.json`, added: true }));
  return [...config.pages, ...added.sort((a, b) => a.label.localeCompare(b.label))];
}

/** A lasting name for each section. Older content has no IDs, so the type stands in: "photo-row", then "photo-row~2". */
export function sectionKeys(sections) {
  const seen = new Map();
  return sections.map((s) => {
    if (s.id) return s.id;
    const n = (seen.get(s.type) ?? 0) + 1;
    seen.set(s.type, n);
    return n === 1 ? s.type : `${s.type}~${n}`;
  });
}

/** Just the order, and what is hidden. The words stay with the sections. */
export function readOutline(page) {
  const keys = sectionKeys(page.sections);
  return page.sections.map((s, i) => ({ id: keys[i], type: s.type, hidden: Boolean(s.hidden) }));
}

export const newSection = (config, type, id) => ({ type, id, ...structuredClone(config.sections[type].add?.starter ?? {}) });

/** Puts a page's sections in the outline's order. New ones get their starter words. Missing ones are dropped. */
export function applyOutline(config, page, outline) {
  const keys = sectionKeys(page.sections);
  const byKey = new Map(page.sections.map((s, i) => [keys[i], s]));
  return {
    ...page,
    sections: outline.map(({ id, type, hidden }) => {
      const { type: _t, id: _i, hidden: _h, ...words } = byKey.get(id) ?? newSection(config, type, id);
      return { type, id, ...(hidden ? { hidden: true } : {}), ...words };
    }),
  };
}

/** A whole new page from one of the config's page templates. */
export function newPage(config, siteName, { label, template }) {
  const from = config.pageTemplates.find((t) => t.id === template);
  if (!from) throw new Error(`No page template called ${template}`);
  const fill = (v) => (typeof v === 'string' ? v.replaceAll('{name}', label) : v);
  const top = Object.fromEntries(Object.entries(from.top).map(([k, v]) => [k, fill(v)]));
  const sections = [top, ...from.sections.map((type) => newSection(config, type))];
  const keys = sectionKeys(sections.map(({ type }) => ({ type })));
  return { label, template, title: `${label} — ${siteName}`.slice(0, 70), description: `${label} at ${siteName}`.slice(0, 200), sections: sections.map(({ type, id: _i, ...words }, i) => ({ type, id: keys[i], ...words })) };
}
