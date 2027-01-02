/** Builds the site into dist/. Run: node build/build.mjs */
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderSite } from './engine.mjs';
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
  const files = renderSite({ ...site, config });
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  for (const [name, html] of Object.entries(files)) await writeFile(path.join(dist, name), html);
  await writeFile(path.join(dist, '_headers'), headersFor(files));
  await cp(path.join(root, 'assets'), path.join(dist, 'assets'), { recursive: true });
  console.log(`Built ${Object.keys(files).length} pages into dist/`);
} catch (error) {
  console.error(`Build stopped: ${error.message}`);
  process.exit(1);
}
