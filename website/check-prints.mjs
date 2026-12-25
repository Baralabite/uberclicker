import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), process.argv.includes('--site') ? 'site' : 'dist');
const html = readFileSync(path.join(root, 'index.html'), 'utf8');
const prints = html.match(/<section id="prints"[\s\S]*?<\/section>/)?.[0];
assert(prints, 'Missing 3D printed hardware section');
assert(html.includes('href="#prints"'), 'Missing link to 3D printed hardware');
for (const render of ['docks', 'case', 'rack']) {
  const asset = `assets/hardware/${render}.webp`;
  assert(prints.includes(`src="${asset}"`) && existsSync(path.join(root, asset)), `Missing hardware render: ${render}`);
}
const raw = 'https://github.com/Baralabite/uberclicker/raw/refs/heads/main/';
const models = [...prints.matchAll(/href="([^"]+\.(?:stl|3mf))"/g)].map(match => match[1]);
for (const file of [
  'exports/dock-1-bay.stl', 'exports/dock-2-bay.stl', 'exports/cable-kit.stl', 'exports/fit-coupon.stl',
  'exports/tbeam-supreme.3mf', 'exports/tbeam-base.stl', 'exports/tbeam-lid.stl', 'exports/tbeam-lettering.stl', 'exports/tbeam-key.stl',
  'rack-1u/exports/kobra-plate.stl', 'rack-1u/exports/tray-m5.stl', 'rack-1u/exports/tray-tbeam.stl', 'rack-1u/exports/case-clip.stl',
]) {
  assert(models.includes(raw + 'cad/' + file), `Missing hardware download: ${file}`);
}
for (const url of models) {
  assert(url.startsWith(raw + 'cad/'), `Expected a GitHub CAD download: ${url}`);
  assert(existsSync(path.resolve(root, '../..', url.slice(raw.length))), `Missing print file: ${url}`);
}
