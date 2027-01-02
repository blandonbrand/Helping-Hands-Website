/** Builds the site into dist/. Run: node build/build.mjs */
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderSite } from './engine.mjs';
import { notFound, redirects, robots, sitemap, withAddresses } from './extras.mjs';
import { headersFor } from './headers.mjs';
import { loadSite } from './load.mjs';
import { validate } from './validate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

try {
  // Render everything before touching dist, so a bad edit never leaves half a site.
  const site = await loadSite(root);
  const config = JSON.parse(await readFile(path.join(root, 'cms.config.json'), 'utf8'));
  const images = (await readdir(path.join(root, 'assets/img'))).map((name) => `assets/img/${name}`);
  const problems = validate({ content: site.content, config, images });
  const errors = problems.filter((p) => p.level === 'error');
  for (const p of problems) console.log(`${p.level === 'error' ? 'ERROR  ' : 'warning'} ${p.where}: ${p.message}`);
  if (errors.length) throw new Error(`${errors.length} content problem${errors.length > 1 ? 's' : ''} to fix first. The live site hasn't changed.`);
  const { homepage } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const content = withAddresses(site.content, homepage);
  const pages = renderSite({ ...site, content, config });
  const files = { ...pages, '404.html': notFound({ ...site, config }) };
  const extras = { _headers: headersFor(files), _redirects: redirects(), 'robots.txt': robots(homepage), 'sitemap.xml': sitemap(content) };
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  for (const [name, text] of Object.entries({ ...files, ...extras })) await writeFile(path.join(dist, name), text);
  await cp(path.join(root, 'assets'), path.join(dist, 'assets'), { recursive: true });
  // Browsers ask for this one by name.
  await cp(path.join(root, 'assets/favicon.ico'), path.join(dist, 'favicon.ico'));
  console.log(`Built ${Object.keys(pages).length} pages and the "page not found" page into dist/`);
} catch (error) {
  console.error(`Build stopped: ${error.message}`);
  process.exit(1);
}
