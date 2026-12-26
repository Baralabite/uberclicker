import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import './check-prints.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const html = readFileSync(path.join(root, 'index.html'), 'utf8');
const downloads = html.match(/<section id="downloads"[\s\S]*?<\/section>/)?.[0];
assert(downloads, 'The main page must offer desktop downloads');
for (const platform of ['macOS', 'Windows', 'Linux']) {
  assert(downloads.includes(platform), `Missing ${platform} download`);
}
assert.equal([...downloads.matchAll(/href="https:\/\/clikka\.org\/download\/companion"/g)].length, 1, 'The desktop download CTA must open the latest Clikka Desktop release');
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
const promoVideo = html.match(/<dialog id="promo"[\s\S]*?(<video\b[^>]*>)/)?.[1];
assert.match(promoVideo, /preload="none"/);
assert.doesNotMatch(promoVideo, /\s(?:src|poster|autoplay)\b/, 'Wait for a click before loading promo media');
const mobile = html.match(/class="promo-play" href="([^"]+\.mp4)"/)?.[1];
const desktop = promoVideo.match(/data-hd-src="([^"]+\.mp4)"/)?.[1];
assert(mobile && desktop && mobile !== desktop, 'Provide mobile and desktop promo files');
for (const file of [mobile, desktop]) {
  const mp4 = readFileSync(path.join(root, file));
  const metadata = mp4.indexOf('moov');
  assert(metadata > 0 && metadata < mp4.indexOf('mdat'), `Enable MP4 fast start for ${file}`);
}
const nodes = new Map();
function node(selector) {
  if (!nodes.has(selector)) nodes.set(selector, { textContent: '', events: {}, addEventListener(type, handler) { this.events[type] = handler; } });
  return nodes.get(selector);
}
const buyLists = [...html.matchAll(/<ul id="(buy-[^"]+)"[^>]*>([\s\S]*?)<\/ul>/g)].map(([, id, body]) => {
  assert.equal([...body.matchAll(/<a href="https:\/\//g)].length, 3, `${id} needs three product links`);
  return Object.assign(node(`#${id}`), { id });
});
assert.equal(buyLists.length, 4, 'Four buying regions must be available');
const tbeam = html.match(/<section [^>]*id="tbeam"[\s\S]*?<\/section>/)?.[0];
assert(tbeam, 'Missing T-Beam receiver setup and retailers');
assert.match(tbeam, /915 MHz SX1262 with 8 MB flash/);
assert.match(tbeam, /tbeam-supreme-rx\.zip/);
assert.match(tbeam, /href="https:\/\/lilygo\.cc\/products\/t-beam-supreme"/);
assert.match(tbeam, /href="https:\/\/store\.rokland\.com\/products\/lilygo-t-beam-supreme-/);
const tbeamList = node('#tbeam .buy-options');
assert.match(html, /<option value="buy-au" selected>Australia<\/option>/, 'Australia is the default');
node('#buy-country').value = 'buy-au';
const document = {
  querySelector: node,
  querySelectorAll(selector) {
    if (selector === '#buy-results .buy-options') return buyLists;
    if (selector === '#buy .buy-options') return [...buyLists, tbeamList];
    if (selector === '.buy-options') return [...buyLists, tbeamList, node('#downloads-list')];
    return [];
  }
};
vm.runInNewContext(readFileSync(path.join(root, 'app.js'), 'utf8'), { document, setTimeout() {} });
assert.doesNotMatch(html, /name="connection"/, 'Setup links directly to the app instead of offering unavailable transports');
assert.doesNotMatch(html, /Claim and configure|Local BLE setup|No acknowledgement yet/);
assert(!/023|82%|LoRa paired|cue-count/.test(html.replace(/<svg\b[\s\S]*?<\/svg>/g, '')), 'No invented device status or cue counter');
assert.deepEqual(buyLists.filter(list => !list.hidden).map(list => list.id), ['buy-au']);
for (const region of ['buy-nz', 'buy-us', 'buy-eu', 'buy-au']) {
  node('#buy-country').value = region;
  node('#buy-country').events.change();
  assert.deepEqual(buyLists.filter(list => !list.hidden).map(list => list.id), [region], 'Only the selected region is shown');
  assert(!node('#downloads-list').hidden, 'Hardware region selection must not hide Clikka Desktop downloads');
  assert(!tbeamList.hidden, 'M5 region selection must not hide T-Beam retailers');
}
console.log('Pass: local assets, anchors, unique ids, setup links, print files, M5 buying regions and T-Beam retailers.');
