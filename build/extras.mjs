/**
 * Everything a finished site has besides its pages: the "page not found" page, where old
 * addresses go, and what search engines and shared links need. Only the real build uses this.
 */
import { renderSite } from './engine.mjs';

/** Addresses on the old site, and where each one lives now. */
export const MOVED = [
  ['/our-story', '/about'],
  ['/staff', '/about#team'],
  ['/upcoming-events', '/events'],
  ['/empty-bowls-fundraiser', '/events#fundraiser'],
  ['/get-help', '/get-food'],
  ['/connect', '/get-food#visit'],
  ['/help-us', '/get-involved'],
  ['/donate', '/get-involved'],
  ['/lend-a-hand', '/get-involved#ways'],
  ['/pti', '/get-involved#ways'],
  ['/donations-needed', '/get-involved#ways'],
  ['/hurricane-guide', '/resources#local-help'],
  ['/hurricane-guide/*', '/resources#local-help'],
  ['/hurricane-resourcing', '/resources#local-help'],
  ['/unhoused-resources', '/resources#local-help'],
];

/** With and without the slash at the end, because both are out there on the web. */
export const redirects = () =>
  MOVED.flatMap(([from, to]) => (from.endsWith('*') ? [[from, to]] : [[from, to], [`${from}/`, to]])).map(([from, to]) => `${from} ${to} 301\n`).join('');

const LOST = {
  title: 'Page not found',
  eyebrow: 'well, this shelf is empty',
  heading: "We can't find that page.",
  text: 'It may have moved when we built our new site. The pantry is right where it always was, though, and so is everything below.',
  links: [
    { icon: 'cart', label: 'Get food', note: 'Hours, parking and what to bring', link: 'page:get-food' },
    { icon: 'clipboard', label: 'Pre-register', note: 'Save time on your first visit', link: 'page:get-food#prereg' },
    { icon: 'hearthands', label: 'Give or volunteer', note: 'Every can, dollar and hour helps', link: 'page:get-involved' },
    { icon: 'calendar', label: 'Events', note: 'Pantry days and fundraisers', link: 'page:events' },
    { icon: 'house', label: 'Local resources', note: 'Meals, shelter and storm help', link: 'page:resources' },
    { icon: 'phone', label: 'Call {phone}', note: "We're happy to point the way", link: 'phone' },
  ],
};

/** It can show up at any address, however deep, so every link on it starts from the top of the site. */
const fromTheTop = (html) =>
  html.replace(/(\s(?:href|src)=")(?![a-z][a-z0-9+.-]*:|[/#])/gi, '$1/').replace(/url\((["']?)assets\//g, 'url($1/assets/');

export function notFound(site) {
  const page = { title: `${LOST.title} — ${site.content.site.name}`, description: LOST.text, unlisted: true, sections: [{ type: 'not-found', ...LOST }] };
  const pages = { ...site.content.pages, 404: page };
  return fromTheTop(renderSite({ ...site, content: { ...site.content, pages } }, '404')['404.html']);
}

/** Gives each page its full address and a picture, for search engines and for links people share. */
export function withAddresses(content, home) {
  const at = (slug) => new URL(slug === 'home' ? '/' : `/${slug}`, home).href;
  const picture = new URL('/assets/share.jpg', home).href;
  return { ...content, pages: Object.fromEntries(Object.entries(content.pages).map(([slug, page]) => [slug, { ...page, url: at(slug), picture }])) };
}

const xml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export const sitemap = (content) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${Object.values(content.pages).map((page) => `  <url><loc>${xml(page.url)}</loc></url>\n`).join('')}</urlset>\n`;

export const robots = (home) => `User-agent: *\nAllow: /\n\nSitemap: ${new URL('/sitemap.xml', home).href}\n`;
