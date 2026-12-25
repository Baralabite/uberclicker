import { appendFile, cp, copyFile, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'website/dist');
const site = path.join(root, 'website/site');
await rm(site, { recursive: true, force: true });
await cp(source, site, {
  recursive: true,
  filter: file => !['app', 'flash'].includes(path.relative(source, file)),
});
await cp(path.join(source, 'flash/releases'), path.join(site, 'flash/releases'), { recursive: true });
await copyFile(path.join(root, 'device-preview.html'), path.join(site, 'device-preview.html'));

// Workers may only add Content-Length after ASSETS.fetch returns. Give the
// range handler the exact sizes of the published MP4s without buffering them.
for (const height of [720, 1080]) {
  const file = `assets/promo/clikka-${height}.mp4`;
  const { size } = await stat(path.join(site, file));
  await appendFile(path.join(site, '_headers'), `\n/${file}\n  X-Video-Length: ${size}\n`);
}

// Static mirrors also send old bookmarks to the supported client.
const downloads = 'https://clikka.org/#downloads';
for (const entry of ['app', 'flash']) {
  await mkdir(path.join(site, entry), { recursive: true });
  await writeFile(path.join(site, entry, 'index.html'), `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${downloads}"><title>Get Started</title><a href="${downloads}">Download Clikka Companion</a>`);
}
