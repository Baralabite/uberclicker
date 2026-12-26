import { appendFile, cp, copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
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

// Share the homepage navigation and footer on the blog, including subpath deployments.
const home = await readFile(path.join(source, 'index.html'), 'utf8');
const headerPattern = /<header class="site-header wrap">[\s\S]*?<\/header>/;
const header = home.match(headerPattern)[0]
  .replace('href="blog.html"', 'href="blog.html" aria-current="location"');
const footer = home.match(/<footer class="site-footer">[\s\S]*?<\/footer>/)[0];
const sidebar = await readFile(path.join(root, 'website/blog-nav.html'), 'utf8');
const articles = (await readdir(path.join(source, 'blog'))).filter(file => file.endsWith('.html'));
for (const file of ['blog.html', ...articles.map(name => `blog/${name}`)]) {
  const prefix = file === 'blog.html' ? './' : '../';
  const page = await readFile(path.join(source, file), 'utf8');
  const navigation = sidebar.replace(`href="${file}"`, `href="${file}" aria-current="page"`);
  if (navigation === sidebar) throw new Error(`Missing ${file} in website/blog-nav.html`);

  const siteLinks = html => html.replace(/href="(?![a-z]+:)(?:\.\/)?/g, `href="${prefix}`);
  const layout = page
    .replace(headerPattern, () => `${siteLinks(header)}
  <div class="blog-layout wrap">
    ${siteLinks(navigation)}`)
    .replace('</main>', () => `</main>
  </div>
  ${siteLinks(footer)}
  <script src="${prefix}blog/nav.js" defer></script>
  <script type="module" src="${prefix}pricing.mjs"></script>`);
  if (!layout.includes('class="blog-layout wrap"')) throw new Error(`Missing site header in ${file}`);
  await writeFile(path.join(site, file), layout);
}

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
  await writeFile(path.join(site, entry, 'index.html'), `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${downloads}"><title>Get Started</title><a href="${downloads}">Download Clikka Desktop</a>`);
}
