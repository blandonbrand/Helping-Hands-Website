/** Reads templates and content from disk into the plain objects the engine takes. */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

async function filesIn(dir, ext, base = dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await filesIn(full, ext, base)));
    else if (entry.name.endsWith(ext)) out.push(path.relative(base, full).slice(0, -ext.length).split(path.sep).join('/'));
  }
  return out.sort();
}

export async function loadSite(root) {
  const templates = {};
  for (const name of await filesIn(path.join(root, 'templates'), '.html')) {
    // Partials are dropped into a line, so the file's final newline is not part of them.
    templates[name] = (await readFile(path.join(root, 'templates', `${name}.html`), 'utf8')).replace(/\n$/, '');
  }
  const content = { pages: {} };
  for (const name of await filesIn(path.join(root, 'content'), '.json')) {
    let data;
    try {
      data = JSON.parse(await readFile(path.join(root, 'content', `${name}.json`), 'utf8'));
    } catch (error) {
      throw new Error(`content/${name}.json isn't valid JSON: ${error.message}`);
    }
    if (name.startsWith('pages/')) content.pages[name.slice(6)] = data;
    else content[name] = data;
  }
  return { templates, content };
}
