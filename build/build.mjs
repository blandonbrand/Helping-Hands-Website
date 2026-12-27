/** Builds the site into dist/. Run: node build/build.mjs */
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderSite } from './engine.mjs';
import { loadSite } from './load.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

try {
  // Render everything before touching dist, so a bad edit never leaves half a site.
  const files = renderSite(await loadSite(root));
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  for (const [name, html] of Object.entries(files)) await writeFile(path.join(dist, name), html);
  await cp(path.join(root, 'assets'), path.join(dist, 'assets'), { recursive: true });
  console.log(`Built ${Object.keys(files).length} pages into dist/`);
} catch (error) {
  console.error(`Build stopped: ${error.message}`);
  process.exit(1);
}
