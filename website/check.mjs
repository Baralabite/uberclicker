import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import './check-prints.mjs';
import { initRetailers } from './dist/country.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const html = readFileSync(path.join(root, 'index.html'), 'utf8');
const downloads = html.match(/<section id="configure"[\s\S]*?<\/section>/)?.[0];
assert(downloads, 'The main page must offer desktop downloads');
for (const platform of ['Windows', 'Mac', 'Linux', 'Other']) {
  const query = platform === 'Other' ? '' : `?os=${platform.toLowerCase()}`;
  assert(downloads.includes(`href="https://clikka.org/download/companion${query}"`), `Missing ${platform} download`);
}
assert.match(html, /id="annual-price">\$25<\/strong>/);
assert.match(html, /id="price-code">AUD<\/span> \/ year/);
assert.match(html, /One channel free for 30 days from signup\./);
assert.match(html, /No payment method needed for the trial\./);
const clikkaPlans = html.match(/<section id="cloud"[\s\S]*?<\/section>/)?.[0];
assert(clikkaPlans, 'Missing Clikka pricing section');
assert.doesNotMatch(clikkaPlans, /\$3|AUD \/ month|monthly/i, 'Clikka Pro only offers annual billing');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
assert.equal(new Set(ids).size, ids.length, 'HTML ids must be unique');
for (const [, anchor] of html.matchAll(/href="#([^"]+)"/g)) {
  assert(ids.includes(anchor), `Missing anchor: ${anchor}`);
}
for (const [, asset] of html.matchAll(/(?:src|href|poster)="(?!#)([^":]+)"/g)) {
  assert(existsSync(path.join(root, asset.split(/[?#]/)[0])), `Missing local asset: ${asset}`);
}
assert.doesNotMatch(html, /<video\b|class="promo-play"|assets\/promo\//, 'Keep the homepage free of the promo video');
const nodes = new Map();
function node(selector) {
  if (!nodes.has(selector)) nodes.set(selector, { textContent: '', events: {}, addEventListener(type, handler) { this.events[type] = handler; } });
  return nodes.get(selector);
}
const buyLists = [...html.matchAll(/<ul id="(buy-[^"]+)"[^>]*>([\s\S]*?)<\/ul>/g)].map(([, id, body]) => {
  assert.equal([...body.matchAll(/<a href="https:\/\//g)].length, id === 'buy-world' ? 2 : 3, `Missing product links in ${id}`);
  return Object.assign(node(`#${id}`), { id });
});
assert.equal(buyLists.length, 5, 'Four regional lists plus international retailers');
const tbeam = html.match(/<section [^>]*id="tbeam"[\s\S]*?<\/section>/)?.[0];
assert(tbeam, 'Missing T-Beam receiver setup and retailers');
assert.match(tbeam, /SX1262 with 8 MB flash/);
assert.match(tbeam, /href="#frequency-heading"/);
assert.match(tbeam, /tbeam-supreme-rx\.zip/);
assert.match(tbeam, /href="https:\/\/lilygo\.cc\/products\/t-beam-supreme"/);
assert.match(tbeam, /href="https:\/\/store\.rokland\.com\/products\/lilygo-t-beam-supreme-/);
const tbeamList = node('#tbeam .buy-options');
assert.match(html, /<ul id="buy-au" class="buy-options" aria-label="Retailers for Australia">/, 'Australia is the default');
const document = {
  querySelector: node,
  querySelectorAll(selector) {
    if (selector === '#buy-results .buy-options') return buyLists;
    if (selector === '#buy .buy-options') return [...buyLists, tbeamList];
    if (selector === '.buy-options') return [...buyLists, tbeamList, node('#downloads-list')];
    return [];
  }
};
const context = { document, navigator: { userAgent: '' }, setTimeout() {} };
vm.runInNewContext(readFileSync(path.join(root, 'app.js'), 'utf8'), context);
for (const [userAgent, platform, maxTouchPoints = 0] of [
  ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'windows'],
  ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'mac'],
  ['Mozilla/5.0 (X11; Linux x86_64)', 'linux'],
  ['Mozilla/5.0 (Linux; Android 14)', 'android'],
  ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'ios'],
  ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'ios', 5],
  ['Mozilla/5.0 (X11; CrOS x86_64)', undefined],
  ['unknown', undefined],
]) {
  assert.equal(context.downloadPlatform({ userAgent, maxTouchPoints }), platform, userAgent);
  if (platform) assert(html.includes(`data-platform="${platform}"`), `Missing download for ${platform}`);
}
assert.doesNotMatch(html, /name="connection"/, 'Setup links directly to the app instead of offering unavailable transports');
assert.doesNotMatch(html, /Claim and configure|Local BLE setup|No acknowledgement yet/);
assert(!/023|82%|LoRa paired|cue-count/.test(html.replace(/<svg\b[\s\S]*?<\/svg>/g, '')), 'No invented device status or cue counter');
const showRetailers = initRetailers(document);
for (const [country, region] of [
  ['AU', 'buy-au'], ['NZ', 'buy-nz'], ['US', 'buy-us'], ['DE', 'buy-eu'], ['JP', 'buy-world']
]) {
  showRetailers(country);
  assert.deepEqual(buyLists.filter(list => !list.hidden).map(list => list.id), [region], 'Only the selected region is shown');
  assert(!node('#downloads-list').hidden, 'Hardware region selection must not hide Clikka Desktop downloads');
  assert.equal(node('#tbeam-us').hidden, region !== 'buy-us');
  assert(!tbeamList.hidden, 'M5 region selection must not hide T-Beam retailers');
}
console.log('Pass: local assets, anchors, unique ids, setup links, print files, M5 buying regions and T-Beam retailers.');
