import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), process.argv.includes('--site') ? 'site' : 'dist');
const html = readFileSync(path.join(root, 'index.html'), 'utf8');
const prints = html.match(/<section id="prints"[\s\S]*?<\/section>/)?.[0];
assert(prints, 'Missing Accessories section');
assert(html.includes('href="#prints"'), 'Missing link to Accessories');
for (const render of ['docks', 'case', 'rack']) {
  const asset = `assets/hardware/${render}.webp`;
  assert(prints.includes(`src="${asset}"`) && existsSync(path.join(root, asset)), `Missing hardware render: ${render}`);
}
const raw = 'https://github.com/Baralabite/uberclicker/raw/refs/heads/main/';
const models = [...prints.matchAll(/href="([^"]+\.(?:stl|3mf))"/g)].map(match => match[1]);
const stls = ['cad/exports', 'cad/rack-1u/exports'].flatMap(dir =>
  readdirSync(path.resolve(root, '../..', dir)).filter(name => name.endsWith('.stl')).map(name => `${dir}/${name}`)
);
assert(prints.includes(`printed and verified all ${stls.length} STL files`), 'Check the verified STL count');
const files = [...stls, 'cad/exports/tbeam-supreme.3mf', 'cad/exports/tbeam-full-depth-usb.3mf'];
assert.deepEqual(models.sort(), files.map(file => raw + file).sort(), 'List each accessory download once');
for (const file of files) {
  assert(existsSync(path.resolve(root, '../..', file)), `Missing print file: ${file}`);
}
