import assert from 'node:assert/strict';
import { rm, cp, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { verifyLocalRelease } from '../../website/dist/flash/validate.mjs';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.resolve(app, '../website/dist');
const target = path.join(app, 'public/installer');
await rm(target, { recursive: true, force: true });
await cp(path.join(source, 'flash'), target, { recursive: true });
await mkdir(path.join(target, 'assets'), { recursive: true });
for (const file of ['barlow-regular.ttf', 'barlow-semibold.ttf', 'barlow-condensed-bold.ttf', 'Barlow-OFL.txt', 'Barlow-Condensed-OFL.txt'])
  await copyFile(path.join(source, 'assets', file), path.join(target, 'assets', file));
await copyFile(path.join(source, 'style.css'), path.join(target, 'website.css'));
let html = await readFile(path.join(target, 'index.html'), 'utf8');
// Local Clikka Desktop builds can carry their matching TX firmware for offline use.
const localTx = process.env.CLIKKA_LOCAL_TX_DIR;
if (localTx) {
  const names = ['manifest.json', 'bootloader.bin', 'partitions.bin', 'boot_app0.bin', 'firmware.bin'];
  const files = await Promise.all(names.map(async name => new File([await readFile(path.join(localTx, name))], name)));
  const { manifest } = await verifyLocalRelease(files);
  assert.equal(manifest.firmwareRole, 'tx');
  const bundled = path.join(target, 'local-tx');
  await mkdir(bundled);
  for (const file of files) await writeFile(path.join(bundled, file.name), new Uint8Array(await file.arrayBuffer()));
  html = html.replace('<main id="main"', `<main id="main" data-local-tx="${names.join(',')}"`);
  console.log(`Included verified M5 TX firmware ${manifest.version}.`);
}
assert(html.includes('href="../style.css"') && html.includes('<h1>Flash firmware</h1>'), 'Update installer embedding for the changed source template');
html = html.replace(/<header[\s\S]*?<\/header>/, '').replace('<h1>Flash firmware</h1>', '')
  .replace('href="../style.css"', 'href="website.css"').replace(/<link rel="icon"[^>]+>/g, '')
  .replace('</head>', '<link rel="stylesheet" href="embed.css"></head>');
await writeFile(path.join(target, 'index.html'), html);
await writeFile(path.join(target, 'embed.css'), 'body{font-family:"Avenir Next",Avenir,"Segoe UI",sans-serif;font-size:16px}.installer{max-width:none;width:100%;padding:0 4px 24px}');
console.log('Prepared the existing verified USB installer for the web app and Clikka Desktop.');
