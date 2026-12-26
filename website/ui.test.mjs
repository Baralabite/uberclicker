import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { initPricing, localCurrency } from './dist/pricing.mjs';
import { initDiagram } from './dist/diagram.mjs';
import worker from './worker.js';

function element() {
  return {
    value: '', textContent: '', hidden: false, attributes: {}, events: {}, children: [],
    setAttribute(key, value) { this.attributes[key] = value; },
    getAttribute(key) { return this.attributes[key]; },
    addEventListener(type, handler) { this.events[type] = handler; },
    append(child) { this.children.push(child); },
    focus() { this.focused = true; }
  };
}
function fixture() {
  const nodes = new Map();
  const get = id => { if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id); };
  return { get, document: { querySelector: get, createElement: element } };
}
const json = data => ({ ok: true, json: async () => data });
const rate = (quote, value = 0.7) => json({ base: 'AUD', quote, rate: value, date: '2026-10-30' });

test('country takes precedence over browser region, with a safe AUD fallback', () => {
  assert.equal(localCurrency('NZ', ['en-US']), 'NZD');
  assert.equal(localCurrency(null, ['en-GB']), 'GBP');
  assert.equal(localCurrency('BG', ['en-US']), 'EUR');
  assert.equal(localCurrency('XX', ['invalid_locale', 'en', 'ja-JP']), 'JPY');
  assert.equal(localCurrency(null, ['en', 'und']), 'AUD');
});

test('local prices convert the annual AUD amount and allow manual selection', async () => {
  const { get, document } = fixture();
  await initPricing(document, { languages: ['en-US'] }, async url => url === '/api/country' ? json({ country: 'US' }) : rate('USD'));
  assert.equal(get('#annual-price').textContent, '$17.50');
  assert.equal(get('#price-code').textContent, 'USD');
  assert.match(get('#exchange-note').textContent, /Estimate.*Billed at AUD \$25\/year/);
  get('#price-currency').value = 'AUD';
  await get('#price-currency').events.change();
  assert.equal(get('#annual-price').textContent, '$25');
  assert.equal(get('#price-code').textContent, 'AUD');
  assert.equal(get('#price-display').attributes['aria-busy'], 'false');
});

test('unavailable or invalid rates leave the correctly labelled AUD price', async () => {
  for (const response of [() => { throw new Error('offline'); }, () => ({ ok: false }), () => rate('USD', -1), () => rate('GBP')]) {
    const { get, document } = fixture();
    await initPricing(document, { languages: ['en-US'] }, async url => url === '/api/country' ? { ok: false } : response());
    assert.equal(get('#annual-price').textContent, '$25');
    assert.equal(get('#price-code').textContent, 'AUD');
    assert.match(get('#exchange-note').textContent, /unavailable.*Showing AUD/);
  }
});

test('an old exchange request cannot overwrite a newer currency selection', async () => {
  const { get, document } = fixture();
  let resolveOld;
  await initPricing(document, { languages: ['en-AU'] }, async url => {
    if (url === '/api/country') return json({ country: 'AU' });
    if (url.endsWith('USD')) return new Promise(resolve => { resolveOld = resolve; });
    return rate('JPY', 100);
  });
  get('#price-currency').value = 'USD';
  const old = get('#price-currency').events.change();
  get('#price-currency').value = 'JPY';
  await get('#price-currency').events.change();
  resolveOld(rate('USD'));
  await old;
  assert.equal(get('#price-code').textContent, 'JPY');
  assert.equal(get('#annual-price').textContent, '¥2,500');
});

test('country lookup cannot override a manual selection made while it loads', async () => {
  const { get, document } = fixture();
  let resolveCountry;
  const loading = initPricing(document, { languages: ['en-AU'] }, async url => url === '/api/country'
    ? new Promise(resolve => { resolveCountry = resolve; }) : rate('USD'));
  get('#price-currency').value = 'USD';
  await get('#price-currency').events.change();
  resolveCountry(json({ country: 'JP' }));
  await loading;
  assert.equal(get('#price-code').textContent, 'USD');
  assert.equal(get('#price-currency').value, 'USD');
});

test('diagram tabs switch panels and support arrow, Home and End keys', () => {
  const tabs = [element(), element()];
  const panels = [element(), element()];
  tabs.forEach((tab, i) => tab.setAttribute('aria-controls', String(i)));
  initDiagram({ querySelectorAll: () => tabs, getElementById: id => panels[id], querySelector: element });
  tabs[1].events.click();
  assert.equal(panels[0].hidden, true);
  assert.equal(panels[1].hidden, false);
  for (const [index, key, expected] of [[1, 'ArrowRight', 0], [0, 'ArrowLeft', 1], [1, 'Home', 0], [0, 'End', 1]]) {
    tabs[index].events.keydown({ key, preventDefault() {} });
    assert.equal(tabs[expected].attributes['aria-selected'], 'true');
    assert.equal(tabs[expected].tabIndex, 0);
    assert.equal(tabs[expected].focused, true);
    assert.equal(panels[expected].hidden, false);
    assert.equal(panels[1 - expected].hidden, true);
  }
});

test('country endpoint is private and preserves existing asset and app routes', async () => {
  const request = new Request('https://clikka.org/api/country');
  request.cf = { country: 'NZ' };
  const response = await worker.fetch(request, {});
  assert.deepEqual(await response.json(), { country: 'NZ' });
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const redirect = await worker.fetch(new Request('https://clikka.org/app/'), {});
  assert.equal(redirect.headers.get('location'), 'https://clikka.org/#downloads');
  const asset = await worker.fetch(new Request('https://clikka.org/'), { ASSETS: { fetch: () => new Response('asset') } });
  assert.equal(await asset.text(), 'asset');
});

test('the iPhone fallback embeds the same Cue screen as the 3D model', async () => {
  const screen = await readFile(new URL('./dist/assets/iphone-cue-screen.svg', import.meta.url));
  const fallback = await readFile(new URL('./dist/assets/iphone-fallback.svg', import.meta.url), 'utf8');
  assert.ok(fallback.includes(`data:image/svg+xml;base64,${screen.toString('base64')}`));
});

test('home describes the implemented connection routes, software compatibility and hardware status', async () => {
  const html = await readFile(new URL('./dist/index.html', import.meta.url), 'utf8');
  assert.match(html, /href="#downloads">Get Started<\/a>/);
  assert.match(html, /id="downloads-heading">Get Started<\/h2>/);
  assert.doesNotMatch(html, /app\.clikka\.org|>Launch<|>Web clickers<|>Browser displays</);
  assert.match(html, /Slide Control<br>Done Right/);
  assert.match(html, /Robust\. Flexible\.<br>Accessible\. Open Source\./);
  assert.match(html, /Cloud to Clikka Desktop and the Bitfocus module/);
  assert.match(html, /aria-label="Download Clikka Desktop for macOS, Windows, and Linux"/);
  const diagram = html.match(/<div id="simple-diagram"[\s\S]*?<div id="advanced-diagram"/)?.[0];
  assert.equal([...diagram.matchAll(/class="route-stop options-method"/g)].length, 4);
  for (const method of ['LoRa receiver', 'Bluetooth', 'Local network', 'Cloud']) {
    assert.match(diagram, new RegExp(`<h3>${method}</h3>`));
  }
  const local = html.match(/<div class="network local-network"[\s\S]*?<p class="network-note">/)?.[0];
  for (const view of [diagram, local]) {
    assert.match(view, /<a href="#tbeam">T-Beam Supreme<\/a>/);
    assert.match(view, /USB keyboard/);
  }
  assert.match(html, /multiple channels simultaneously/);
  assert.match(html, /duplicate cue suppression/);
  assert.match(html, /Local REST API and MCP/);
  assert.match(html, /Cloud REST API and MCP/);
  assert.match(html, /Cloud cues are available on the App Store/);
  assert.match(html, /use OSC in Settings when available in your installed version/);
  assert.match(html, /917 MHz with no regional frequency selector/);
  assert.match(html, /Clikka firmware is experimental/);
  assert.doesNotMatch(html, /1km Range|Each Companion listens to one channel at a time|Direct Control|Web Clicker/);
  const logos = html.match(/<div class="software-track"[\s\S]*?<\/div>/)?.[0];
  for (const asset of ['powerpoint.svg', 'propresenter.svg', 'easyworship.svg', 'proclaim.svg', 'openlp.png', 'freeshow.png', 'bitfocus-companion.png']) {
    assert.equal(logos.split(`assets/software/${asset}`).length - 1, 2);
  }
  assert.match(html, /class="pro-badge"/);
  assert.match(html, /id="advanced-diagram"[^>]+hidden/);
  const installer = await readFile(new URL('./dist/flash/index.html', import.meta.url), 'utf8');
  assert.match(installer, /id="erase" type="checkbox"/);
  assert.doesNotMatch(installer, /id="(?:board|channel|connect|mode)"/);
});

test('the comparison shows range as text and marks yes-or-no features with accessible symbols', async () => {
  const home = await readFile(new URL('./dist/index.html', import.meta.url), 'utf8');
  assert.match(home, /href="#compare">Compare<\/a>/);
  const section = home.match(/<section id="compare"[\s\S]*?<\/section>/)[0];
  const columns = [...section.matchAll(/<th scope="col">([^<]+)<\/th>/g)].map(match => match[1]);
  assert.deepEqual(columns.slice(0, 2), ['Feature', 'Clikka']);
  for (const name of ['Logitech R400', 'Logitech R500s', 'ProPresenter Remote', 'Proclaim Remote']) {
    assert.ok(columns.includes(name), `Missing comparison with ${name}`);
  }
  const features = section.match(/<tbody>([\s\S]*?)<\/tbody>/)[1];
  assert.match(features, /LoRa tested to 1&nbsp;km/);
  const rows = [...features.matchAll(/<tr>\s*<th scope="row">([^<]+)<\/th>([\s\S]*?)<\/tr>/g)];
  for (const feature of ['Range', 'Redundancy', 'MIDI output', 'Bitfocus Companion', 'Slide control API', 'Built-in MCP server']) {
    assert.ok(rows.some(([, name]) => name === feature), `Missing ${feature} comparison`);
  }
  for (const [, feature, row] of rows) {
    const cells = [...row.matchAll(/<td>([\s\S]*?)<\/td>/g)];
    assert.equal(cells.length, columns.length - 1, feature);
    for (const [index, [, cell]] of cells.entries()) {
      const label = `${columns[index + 1]} — ${feature}`;
      if (feature === 'Range') {
        assert.match(cell, /^[^<✓✕]+(?:<small>[^<✓✕]+<\/small>)?$/, label);
      } else {
        assert.match(cell, /^<span role="img" aria-label="(?:Yes">✓|No">✕)<\/span>(?:<small>.+<\/small>)?$/, label);
      }
    }
  }
});

test('the comparison ends with upfront and ongoing AUD prices for every product', async () => {
  const home = await readFile(new URL('./dist/index.html', import.meta.url), 'utf8');
  const section = home.match(/<section id="compare"[\s\S]*?<\/section>/)[0];
  const footer = section.match(/<tfoot>([\s\S]*?)<\/tfoot>\s*<\/table>/)[1];
  assert.match(footer, /<th scope="row">Pricing \(AUD\)<\/th>/);
  const prices = [...footer.matchAll(/<td>([\s\S]*?)<\/td>/g)];
  assert.equal(prices.length, [...section.matchAll(/<th scope="col">/g)].length - 1);
  for (const [, price] of prices) {
    assert.match(price, /Upfront<strong>\$\d/);
    assert.match(price, /Ongoing<strong>(?:≈ )?\$\d/);
  }
  assert.ok(prices[0][1].includes('<strong>$0 local</strong><strong>$25/year Pro</strong>per channel'));
});

test('Bitfocus setup is linked from downloads and guides users to the published module', async () => {
  const home = await readFile(new URL('./dist/index.html', import.meta.url), 'utf8');
  const downloads = home.match(/<section id="downloads"[\s\S]*?<\/section>/)?.[0];
  assert.match(downloads, /href="bitfocus\.html">Bitfocus Companion setup/);
  const guide = await readFile(new URL('./dist/bitfocus.html', import.meta.url), 'utf8');
  assert.match(guide, /https:\/\/github\.com\/Baralabite\/uberclicker\/releases\?q=bitfocus-build/);
  assert.match(guide, /clikka-cloud-\*\.tgz/);
  for (const section of ['install', 'cloud', 'verify', 'triggers', 'local']) {
    assert.match(guide, new RegExp(`href="#${section}"`));
    assert.match(guide, new RegExp(`id="${section}"`));
  }
  for (const variable of ['listening', 'next_id', 'previous_id', 'sender_name']) {
    assert.match(guide, new RegExp(`<code>${variable}</code>`));
  }
});

test('promo playback supports browser probes and seeks when the asset binding returns a full stream', async t => {
  // Node lacks the Workers fixed-length stream. Check lengths on the responses instead.
  globalThis.FixedLengthStream = class extends TransformStream {
    constructor() { super(); }
  };
  t.after(() => { delete globalThis.FixedLengthStream; });
  const env = { ASSETS: { fetch() {
    const body = new ReadableStream({
      start(controller) {
        for (const chunk of ['abcd', 'efgh', 'ijkl']) controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      }
    });
    return new Response(body, { headers: { 'X-Video-Length': '12', 'Content-Type': 'video/mp4' } });
  } } };
  const get = range => worker.fetch(new Request('https://clikka.org/assets/promo/clikka-720.mp4', {
    headers: { Range: 'bytes=' + range }
  }), env);
  for (const [range, bounds, expected] of [
    ['0-1', '0-1', 'ab'], ['3-8', '3-8', 'defghi'], ['7-', '7-11', 'hijkl'], ['-2', '10-11', 'kl']
  ]) {
    const response = await get(range);
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('Content-Range'), `bytes ${bounds}/12`);
    assert.equal(response.headers.get('Content-Length'), String(expected.length));
    assert.equal(await response.text(), expected);
  }
  assert.equal((await get('12-')).status, 416);
});

test('legacy installer entry points redirect to Clikka Desktop downloads', async () => {
  for (const path of ['/flash', '/flash/', '/flash/index.html']) {
    const response = await worker.fetch(new Request(`https://clikka.org${path}`), {});
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), 'https://clikka.org/#downloads');
  }
});

test('old website links move to Clikka and installed firmware keeps its OTA feed', async t => {
  const legacy = await worker.fetch(new Request('https://www.uberclicker.com/privacy.html?from=app'), {});
  assert.equal(legacy.status, 308);
  assert.equal(legacy.headers.get('location'), 'https://clikka.org/privacy.html?from=app');
  const manifest = { version: '0.1.0-ci.20.1' };
  t.mock.method(globalThis, 'fetch', async () => Response.json(manifest));
  const feed = await worker.fetch(new Request('https://uberclicker.com/flash/releases/ota.json'), {
    ASSETS: { fetch: request => new Response(new URL(request.url).pathname) },
  });
  assert.deepEqual(await feed.json(), manifest);
});


test('Clikka Desktop download redirects to the newest complete published desktop build', async t => {
  const assets = ['.dmg', '.exe', '.deb', '.AppImage'].map(extension => ({
    name: 'Clikka Desktop' + extension, size: 10, state: 'uploaded',
  }));
  const release = (tag_name, more = {}) => ({ tag_name, draft: false, assets, ...more });
  t.mock.method(globalThis, 'fetch', async () => Response.json([
    release('v0.1.0-ci.42.1'),
    release('companion-build-503-1', { draft: true }),
    release('companion-build-502-1', { assets: assets.slice(0, 3) }),
    release('companion-build-501-1'),
    release('companion-build-501-2'),
    release('companion-build-500-1'),
  ]));
  const response = await worker.fetch(new Request('https://clikka.org/download/companion'), {});
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), 'https://github.com/Baralabite/uberclicker/releases/tag/companion-build-501-2');
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});

test('Clikka Desktop download falls back to the release list during a GitHub outage', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  const response = await worker.fetch(new Request('https://clikka.org/download/companion', { method: 'HEAD' }), {});
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), 'https://github.com/Baralabite/uberclicker/releases?q=companion-build');
});

test('the main Pro link leads to a single Cloud Channel offer just above the footer', async () => {
  const html = await readFile(new URL('./dist/index.html', import.meta.url), 'utf8');
  const nav = html.match(/<nav aria-label="Main navigation">[\s\S]*?<\/nav>/)?.[0];
  assert.match(nav, /href="#cloud">Pro/);
  const pro = html.match(/<section id="cloud"[\s\S]*?<\/section>/)?.[0];
  assert.ok(pro);
  assert.match(html.split(pro)[1], /^\s*<\/main>\s*<footer\b/);
  assert.match(pro, /<h2[^>]*>Pro<svg/);
  assert.match(pro, /only need Pro to create Cloud Channels/);
  assert.match(pro, /Everything else is free/);
  assert.doesNotMatch(pro, /pricing-card|plan-features/);
});

test('globe precedes Pro, omits action links and accepts a single regional pulse', async () => {
  const { readActivity } = await import('./dist/globe.mjs');
  const html = await readFile(new URL('./dist/index.html', import.meta.url), 'utf8');
  assert.match(html, /<section class="globe wrap"[\s\S]*?<\/section>\s*<section id="cloud" class="pricing-section/);
  assert.doesNotMatch(html, /Pause animation|How we protect privacy|globe-actions/);
  assert.equal(readActivity({ active: [] }).description, 'No recent activity to show yet.');
  const first = readActivity({ ping: 'OC' });
  assert.deepEqual(first.active, ['OC']);
  assert.equal(first.ping, 'OC');
  assert.deepEqual(readActivity({ ping: 'OC' }, first.active), first);
  assert.deepEqual(readActivity({ ping: 'EU' }, first.active).active, ['OC', 'EU']);
  assert.equal(readActivity({ active: ['EU'], pings: ['EU'] }).ping, undefined);
  assert.throws(() => readActivity({ ping: 'Sydney' }));
  assert.throws(() => readActivity({ active: ['Sydney'] }));
  assert.throws(() => readActivity(null));
});

test('the whole globe section follows the activity threshold on snapshots and live updates', async t => {
  const { initGlobe } = await import('./dist/globe.mjs');
  const { get } = fixture();
  const document = element();
  const root = { hidden: true, querySelector: get };
  get('canvas').getContext = () => ({});
  let intersect, socket, snapshot = { active: ['EU', 'NA', 'OC'], showGlobe: false };
  const globals = {
    document, matchMedia: () => ({ matches: true }), cancelAnimationFrame: () => {},
    ResizeObserver: class { observe() {} },
    IntersectionObserver: class { constructor(callback) { intersect = callback; } observe() {} },
    WebSocket: class { constructor() { socket = this; } close() {} }
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = globalThis[key];
    globalThis[key] = value;
    t.after(() => { globalThis[key] = previous; });
  }
  t.mock.method(globalThis, 'fetch', async () => json(snapshot));
  initGlobe(root);
  await intersect([{ isIntersecting: false }]);
  assert.equal(root.hidden, true);
  snapshot = { active: ['OC'], showGlobe: true };
  await document.events.visibilitychange();
  assert.equal(root.hidden, false);
  await intersect([{ isIntersecting: true }]);
  socket.onmessage({ data: JSON.stringify({ active: ['OC'], showGlobe: false }) });
  assert.equal(root.hidden, true);
  snapshot = { active: ['OC'] };
  await intersect([{ isIntersecting: false }]);
  assert.equal(root.hidden, true);
});

test('live area markers replace continent placeholders and merge nearby activity', async () => {
  const { readActivity } = await import('./dist/globe.mjs');
  const first = readActivity({ ping: 'OC', area: 'OC:44:218' }, ['OC']);
  assert.deepEqual(first.active, ['OC:44:218']);
  const second = readActivity({ ping: 'OC', area: 'OC:41:208' }, first.active);
  assert.deepEqual(second.active, ['OC:44:218', 'OC:41:208']);
  assert.equal(second.description, 'Active regions: Oceania.');
  const snapshot = readActivity({ active: ['OC','EU'], areas: [...second.active, first.ping] });
  assert.deepEqual(snapshot.active, ['EU', ...second.active]);
  assert.throws(() => readActivity({ ping: 'AS', area: 'OC:44:218' }));
  assert.throws(() => readActivity({ ping: 'OC', area: 'OC:-33.861:151.206' }));
});

test('software guides use the selected receiver for LoRa and keyboard output', async () => {
  const { connection } = await import('./dist/blog/guide.mjs');
  for (const rx of ['none', 'm5', 'tbeam']) {
    const direct = connection('m5', rx, false, false).steps.join(' ');
    const desktop = connection('m5', rx, true, false).steps.join(' ');
    assert.equal(direct.includes('setup.html#lora'), rx !== 'none');
    assert.match(direct, rx === 'tbeam' ? /USB keyboard/ : /Bluetooth keyboard/);
    assert.match(desktop, rx === 'none' ? /setup.html#lan/ : /setup.html#usb/);
    assert.match(desktop, /Enable output/);
  }
});

test('software remotes bypass LoRa and can reach Companion directly', async () => {
  const { connection } = await import('./dist/blog/guide.mjs');
  for (const tx of ['mobile', 'cue']) {
    // The form remembers the last M5 receiver while its fieldset is hidden.
    const keyboard = connection(tx, 'tbeam', true, false).steps.join(' ');
    assert.doesNotMatch(keyboard, /LoRa|T-Beam/);
    assert.match(keyboard, tx === 'mobile' ? /setup.html#lan/ : /setup.html#cloud/);
    assert.match(connection(tx, 'tbeam', false, false).note, /Clikka Desktop/);
    const companion = connection(tx, 'tbeam', false, true).steps.join(' ');
    assert.match(companion, tx === 'mobile' ? /Clikka LAN channel/ : /Use Bitfocus Companion/);
    assert.doesNotMatch(companion, /LoRa|T-Beam/);
  }
});
