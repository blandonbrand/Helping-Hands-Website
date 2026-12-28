/**
 * Text that carries a little styling. It stays one plain string, so it can be moved,
 * compared, undone and published like any other words:
 *
 *   ::large hand:: at the very start    how the whole text looks
 *   **bold**  *italic*
 *   [words](page:events)                a link
 *   [words](color:leaf)                 a color for just those words
 *   {phone}                             filled in from the site's details
 *
 * Pure, and shared with the CMS, so what people see while typing is what gets built.
 * Sizes, fonts and colors are names from the site's config, never values.
 */

const LOOK = /^::([a-z0-9-]+(?: [a-z0-9-]+)*)::/;
const TOKEN = /\{([a-z][a-z0-9.-]*)\}/g;

const addWords = (runs, text, style) => {
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > last) runs.push({ text: text.slice(last, m.index), ...style });
    runs.push({ text: m[0], token: m[1], ...style });
    last = m.index + m[0].length;
  }
  if (last < text.length) runs.push({ text: text.slice(last), ...style });
};
const addStyled = (runs, text, style) => {
  let last = 0;
  for (const m of text.matchAll(/\*\*\*([^*]+)\*\*\*|\*\*([^*]+)\*\*|\*([^*]+)\*/g)) {
    addWords(runs, text.slice(last, m.index), style);
    addWords(runs, m[1] ?? m[2] ?? m[3], { ...style, ...(m[3] === undefined ? { bold: true } : {}), ...(m[2] === undefined ? { italic: true } : {}) });
    last = m.index + m[0].length;
  }
  addWords(runs, text.slice(last), style);
};

/** { look: ["large"], runs: [{ text, bold?, italic?, link?, color?, token? }] } */
export function readText(value) {
  const source = String(value);
  const look = LOOK.exec(source);
  const body = look ? source.slice(look[0].length) : source;
  const runs = [];
  let last = 0;
  for (const m of body.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
    addStyled(runs, body.slice(last, m.index), {});
    addStyled(runs, m[1], m[2].startsWith('color:') ? { color: m[2].slice(6) } : { link: m[2] });
    last = m.index + m[0].length;
  }
  addStyled(runs, body.slice(last), {});
  return { look: look ? look[1].split(' ') : [], runs };
}

const alike = (a, b) => Boolean(a.bold) === Boolean(b.bold) && Boolean(a.italic) === Boolean(b.italic) && a.link === b.link && a.color === b.color;

/** The other way round. Characters that would be mistaken for styling are swapped for ones that look the same. */
export function writeText({ look = [], runs }) {
  const groups = [];
  for (const run of runs) {
    if (!run.text) continue;
    const last = groups.at(-1);
    if (last && alike(last, run)) last.text += run.text; else groups.push({ ...run });
  }
  const spans = [];
  for (const g of groups) {
    const styled = g.bold || g.italic;
    const words = styled ? g.text.replaceAll('*', '\u2217') : g.text;
    const marks = (g.bold ? '**' : '') + (g.italic ? '*' : '');
    const text = marks + words + marks;
    const target = g.link ?? (g.color ? `color:${g.color}` : null);
    const last = spans.at(-1);
    if (last && last.target === target) last.text += text; else spans.push({ target, text });
  }
  const body = spans.map(({ target, text }) => (target === null ? text : `[${text.replaceAll('[', '(').replaceAll(']', ')')}](${target})`)).join('');
  return (look.length && body ? `::${look.join(' ')}::` : '') + body;
}

/** Just the words. */
export const plainText = (value) => readText(value).runs.map((r) => r.text).join('');

/** Every styling name the site allows, with what kind it is. */
export function styleNames(design) {
  const { sizes = [], fonts = [], colors = [] } = design?.text ?? {};
  return new Map([...sizes.map((s) => [s.id, 'size']), ...fonts.map((f) => [f.id, 'font']), ...colors.map((c) => [c.id, 'color'])]);
}

/** The CSS behind the names. Colors and fonts follow the site's own, so they change along with them. */
export function styleRules(design) {
  const { sizes = [], fonts = [], colors = [] } = design?.text ?? {};
  const color = (name) => (name === 'white' ? '#fff' : `var(--${name})`);
  return [
    ...sizes.map((s) => `.t-${s.id}{font-size:${s.scale}em;overflow-wrap:break-word${s.scale > 1 ? ";white-space:normal" : ""}}`),
    ...(sizes.length ? [`@media (max-width: 700px){${sizes.map((s) => `.t-${s.id}{font-size:${s.phone}em}`).join('')}}`] : []),
    ...fonts.map((f) => `.t-${f.id}{font-family:var(--${f.id})${f.id === 'head' ? ';font-weight:var(--head-weight)' : ''}}`),
    ...colors.map((c) => `.t-${c.id}{color:${color(c.text)}${c.behind ? `;background:linear-gradient(${color(c.behind)},${color(c.behind)}) 50%/100% 1.14em no-repeat;padding:0 .16em;-webkit-box-decoration-break:clone;box-decoration-break:clone` : ''}}`),
  ].join('');
}
