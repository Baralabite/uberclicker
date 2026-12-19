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
assert.equal([...downloads.matchAll(/href="https:\/\/clikka\.org\/download\/companion"/g)].length, 1, 'The desktop download CTA must open the latest Companion release');
assert.match(html, /id="annual-price">\$25<\/strong>/);
assert.match(html, /id="price-code">AUD<\/span> \/ year/);
assert.match(html, /One channel free for 30 days from signup\./);
assert.match(html, /No payment method needed for the trial\./);
assert.doesNotMatch(html, /\$3|AUD \/ month|monthly/i, 'Only annual pricing is advertised');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
assert.equal(new Set(ids).size, ids.length, 'HTML ids must be unique');
for (const [, anchor] of html.matchAll(/href="#([^"]+)"/g)) {
  assert(ids.includes(anchor), `Missing anchor: ${anchor}`);
}
for (const [, asset] of html.matchAll(/(?:src|href)="(?!#)([^":]+)"/g)) {
  assert(existsSync(path.join(root, asset.split('?')[0])), `Missing local asset: ${asset}`);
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
assert.match(html, /<option value="buy-au" selected>Australia<\/option>/, 'Australia is the default');
node('#buy-country').value = 'buy-au';
const document = {
  querySelector: node,
  querySelectorAll: selector => selector === '#buy .buy-options' ? buyLists : selector === '.buy-options' ? [...buyLists, node('#downloads-list')] : []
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
  assert(!node('#downloads-list').hidden, 'Hardware region selection must not hide Companion downloads');
}
console.log('Pass: local assets, anchors, unique ids, direct setup links, print files, buying regions and three links per region.');
