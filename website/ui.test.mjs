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
  const prices = [{ dataset: { aud: '86.50' } }, { dataset: { aud: '447', usd: '289' } }];
  const lists = ['buy-au', 'buy-nz', 'buy-us', 'buy-eu', 'buy-world'].map(id => ({ id }));
  const querySelectorAll = selector => selector === '#compare [data-aud]' ? prices : lists;
  return { get, prices, lists, document: { querySelector: get, querySelectorAll, createElement: element } };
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

test('the nav country controls both retailer lists and all prices, even when rates fail', async () => {
  const { document, get, prices, lists } = fixture();
  const fetch = async url => {
    if (url === '/api/country') return json({ country: 'US' });
    if (url.endsWith('JPY')) return { ok: false };
    return rate(url.split('/').pop());
  };
  await initPricing(document, { languages: ['en-AU'] }, fetch);
  assert.equal(get('#country').value, 'US');
  assert.equal(get('#country-code').textContent, 'US');
  assert.equal(get('#tbeam-us').hidden, false);
  assert.deepEqual(lists.filter(list => !list.hidden).map(list => list.id), ['buy-us']);
  assert.equal(get('#compare-code').textContent, 'USD');
  assert.equal(prices[0].textContent, '$60.55');
  assert.equal(prices[1].textContent, '$289.00');
  for (const [country, region, currency] of [
    ['DE', 'buy-eu', 'EUR'], ['GB', 'buy-eu', 'GBP'], ['NZ', 'buy-nz', 'NZD'],
    ['CA', 'buy-world', 'CAD'], ['JP', 'buy-world', 'AUD'], ['AU', 'buy-au', 'AUD']
  ]) {
    get('#country').value = country;
    await get('#country').events.change();
    assert.equal(get('#tbeam-us').hidden, true);
    assert.deepEqual(lists.filter(list => !list.hidden).map(list => list.id), [region]);
    assert.equal(get('#compare-code').textContent, currency);
    assert.equal(get('#price-code').textContent, currency);
  }
  assert.equal(prices[0].textContent, '$86.50');
});

test('selecting a country wins over a pending lookup and automatic mode restores detection', async () => {
  const { document, get } = fixture();
  let resolveCountry;
  const loading = initPricing(document, { languages: ['en-US'] }, async url => url === '/api/country'
    ? new Promise(resolve => { resolveCountry = resolve; }) : rate('NZD'));
  const country = get('#country');
  country.value = 'NZ';
  await country.events.change();
  resolveCountry(json({ country: 'US' }));
  await loading;
  assert.equal(country.value, 'NZ');
  assert.equal(get('#price-code').textContent, 'NZD');
  assert.equal(get('#buy-nz').hidden, false);
  country.value = '';
  const resetting = country.events.change();
  resolveCountry(json({ country: 'AU' }));
  await resetting;
  assert.equal(country.value, 'AU');
  assert.equal(get('#price-code').textContent, 'AUD');
  assert.equal(get('#buy-au').hidden, false);
});

test('a country picked on the blog persists until automatic detection is restored', async () => {
  const saved = new Map();
  const defaultView = { localStorage: {
    getItem: key => saved.get(key),
    setItem: (key, value) => saved.set(key, value),
    removeItem: key => saved.delete(key)
  } };
  const browser = { languages: ['en-GB'] };
  const requests = [];
  const fetch = async url => {
    requests.push(url);
    return url === '/api/country' ? { ok: false } : rate(url.split('/').pop());
  };
  const blog = fixture();
  blog.document.defaultView = defaultView;
  blog.document.querySelector = id => id === '#price-currency' ? null : blog.get(id);
  await initPricing(blog.document, browser, fetch);
  assert.equal(blog.get('#country').value, 'GB');
  blog.get('#country').value = 'US';
  await blog.get('#country').events.change();
  assert.deepEqual(requests, ['/api/country']);

  const home = fixture();
  home.document.defaultView = defaultView;
  await initPricing(home.document, browser, fetch);
  assert.equal(home.get('#country').value, 'US');
  assert.equal(home.get('#price-code').textContent, 'USD');
  assert.equal(requests.length, 2, 'A saved country skips geolocation');
  home.get('#country').value = '';
  await home.get('#country').events.change();
  assert.equal(saved.size, 0);
  assert.equal(home.get('#country').value, 'GB');
  assert.equal(home.get('#buy-eu').hidden, false);
  assert.equal(home.get('#price-code').textContent, 'GBP');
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

test('country lookup updates retailers without overriding a manual currency selection', async () => {
  const { get, document } = fixture();
  let resolveCountry;
  const loading = initPricing(document, { languages: ['en-AU'] }, async url => url === '/api/country'
    ? new Promise(resolve => { resolveCountry = resolve; }) : rate('USD'));
  get('#price-currency').value = 'USD';
  await get('#price-currency').events.change();
  resolveCountry(json({ country: 'JP' }));
  await loading;
  assert.equal(get('#buy-world').hidden, false);
  assert.equal(get('#price-code').textContent, 'USD');
  assert.equal(get('#price-currency').value, 'USD');
});

function diagramFixture() {
  const tabs = Array.from({ length: 7 }, element);
  const tuesday = element(), friday = element();
  const controls = { hidden: true, querySelectorAll: () => [tuesday, friday] };
  const slide = {
    ...element(),
    getBoundingClientRect: () => ({ left: 30, top: 10, width: 380, height: 160 }),
    setPointerCapture(id) { this.capture = id; },
    hasPointerCapture(id) { return this.capture === id; }
  };
  const pointer = {
    style: { setProperty(key, value) { this[key] = value; } },
    querySelector: () => controls,
    querySelectorAll: () => [slide]
  };
  const list = { ...element(), querySelectorAll: () => tabs };
  const compact = element();
  const reduced = { matches: true };
  const panels = tabs.map((tab, i) => {
    tab.setAttribute('aria-controls', String(i));
    const button = element();
    const status = element();
    const offline = element();
    const outage = i === 4 ? { ...element(), parentElement: element(), checked: false } : null;
    const parts = i === 5 ? { '.pointer-demo': pointer } : { '.cue-next': button, '[role="status"]': status, input: outage, '.cloud-path span': offline };
    return {
      button, status, outage, offline, dataset: {},
      querySelector: selector => parts[selector],
      querySelectorAll: () => []
    };
  });
  initDiagram({
    querySelector: () => list, getElementById: id => panels[id],
    defaultView: { matchMedia: query => query.includes('reduced-motion') ? reduced : compact }
  });
  return { tabs, list, panels, compact, pointer, controls, slide, tuesday, friday };
}

test('diagram tabs switch examples and handle vertical and compact keyboard navigation', () => {
  const { tabs, list, panels, compact } = diagramFixture();
  assert.equal(list.attributes['aria-orientation'], 'vertical');
  assert.deepEqual(panels.map(p => p.hidden), [false, true, true, true, true, true, true]);
  tabs[1].events.click();
  assert.equal(panels[0].hidden, true);
  assert.equal(panels[1].hidden, false);
  for (const [index, key, expected] of [[1, 'ArrowDown', 2], [2, 'Home', 0], [0, 'ArrowUp', 6], [6, 'ArrowRight', 0], [0, 'ArrowLeft', 6], [1, 'End', 6]]) {
    tabs[index].events.keydown({ key, preventDefault() {} });
    assert.equal(tabs[expected].attributes['aria-selected'], 'true');
    assert.equal(tabs[expected].tabIndex, 0);
    assert.equal(tabs[expected].focused, true);
    assert.deepEqual(panels.filter(p => !p.hidden), [panels[expected]]);
  }
  compact.matches = true;
  compact.events.change();
  assert.equal(list.attributes['aria-orientation'], 'horizontal');
  tabs[6].events.keydown({ key: 'ArrowDown', preventDefault: assert.fail });
  tabs[6].events.keydown({ key: 'ArrowRight', preventDefault() {} });
  assert.equal(panels[0].hidden, false);
});

test('SuperPointer presets and dragging position the shared halo on both outputs', () => {
  const { tabs, pointer, controls, slide, tuesday, friday } = diagramFixture();
  tabs[5].events.click();
  assert.equal(controls.hidden, false);
  const position = () => ['--x', '--y'].map(key => parseFloat(pointer.style[key]));
  tuesday.events.click();
  assert.deepEqual(position(), [100 * (172 / 760), 100 * (222 / 320)]);
  friday.events.click();
  assert.deepEqual(position(), [100 * (484 / 760), 100 * (199 / 320)]);
  slide.events.pointerdown({ isPrimary: true, button: 0, pointerId: 1, clientX: 220, clientY: 50 });
  assert.deepEqual(position(), [50, 25]);
  slide.events.pointermove({ pointerId: 2, clientX: 0, clientY: 0 });
  assert.deepEqual(position(), [50, 25]);
  slide.events.pointermove({ pointerId: 1, clientX: 420, clientY: -10 });
  assert.deepEqual(position(), [100, 0]);
});

test('each slide example advances one slide per press, including with both paths and during an outage', () => {
  const { tabs, panels } = diagramFixture();
  const { button, status, outage, offline } = panels[4];
  tabs[4].events.click();
  assert.equal(offline.hidden, true);
  button.events.click();
  assert.equal(status.textContent, 'Slide 2 of 3');
  outage.checked = true;
  outage.events.change();
  assert.equal(offline.hidden, false);
  button.events.click();
  assert.equal(status.textContent, 'Slide 3 of 3');
  outage.checked = false;
  outage.events.change();
  assert.equal(offline.hidden, true);
  assert.equal(status.textContent, 'Slide 3 of 3');
  tabs[3].events.click();
  panels[3].button.events.click();
  assert.equal(panels[3].dataset.slide, 2);
  tabs[6].events.click();
  panels[6].button.events.click();
  assert.equal(panels[6].status.textContent, 'Slide 2 of 3');
  tabs[4].events.click();
  button.events.click();
  assert.equal(status.textContent, 'Slide 1 of 3');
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

test('each software guide is an article linked from the homepage, blog and article menu', async () => {
  const read = file => readFile(new URL(file, import.meta.url), 'utf8');
  const home = await read('./dist/index.html');
  const index = await read('./dist/blog.html');
  const menu = await read('./blog-nav.html');
  for (const slug of ['app-quick-start', 'desktop-guide', 'bitfocus-companion']) {
    const file = `blog/${slug}.html`;
    assert.ok(home.includes(`class="software-guide" href="${file}"`), file);
    for (const page of [index, menu]) assert.ok(page.includes(`href="${file}"`), file);
    const article = await read(`./dist/${file}`);
    assert.match(article, /<article>/);
    assert.match(article, /href="guide\.css"/);
    for (const [, hash] of article.matchAll(/href="#([^"]+)"/g)) {
      assert.ok(article.includes(`id="${hash}"`), `${file}#${hash}`);
    }
  }
});

test('old guide bookmarks redirect to the matching article on the Worker and static mirrors', async () => {
  for (const [old, slug] of [['bitfocus', 'bitfocus-companion'], ['app-quick-start', 'app-quick-start']]) {
    for (const suffix of ['', '.html']) {
      const response = await worker.fetch(new Request(`https://clikka.org/${old}${suffix}?tx=mobile`), {});
      assert.equal(response.status, 308);
      assert.equal(response.headers.get('location'), `https://clikka.org/blog/${slug}?tx=mobile`);
    }
    const mirror = await readFile(new URL(`./dist/${old}.html`, import.meta.url), 'utf8');
    assert.ok(mirror.includes(`href="blog/${slug}.html"`));
  }
});

test('the homepage and App Quick Start link to both mobile stores', async () => {
  for (const page of ['index.html', 'blog/app-quick-start.html']) {
    const html = await readFile(new URL(`./dist/${page}`, import.meta.url), 'utf8');
    assert.ok(html.includes('href="https://play.google.com/store/apps/details?id=com.uberclicker.app"'), page);
    assert.ok(html.includes('href="https://apps.apple.com/app/id6829728537"'), page);
    assert.doesNotMatch(html, /available in Australia only/i, page);
  }
});

test('older mobile builds have a free OSC option before optional Cloud', async () => {
  const quick = await readFile(new URL('./dist/blog/app-quick-start.html', import.meta.url), 'utf8');
  assert.match(quick, /Free LAN control requires Clikka 1\.0\.3/);
  assert.match(quick, /1\.0\.2.*OSC for free/);
  assert.doesNotMatch(quick, /No LAN option\? Use Cloud/);
});

test('home describes the implemented connection routes, software compatibility and hardware status', async () => {
  const html = await readFile(new URL('./dist/index.html', import.meta.url), 'utf8');
  assert.match(html, /href="#quick-starts">Get Started<\/a>/);
  assert.match(html, /href="#downloads">Software<\/a>/);
  assert.match(html, /<section id="compare"[\s\S]*?<\/section>\s*<nav [^>]*id="quick-starts"[\s\S]*?<\/nav>\s*<section id="downloads"/);
  assert.match(html, /id="downloads-heading">Software<\/h2>/);
  assert.doesNotMatch(html, /app\.clikka\.org|>Launch<|>Web clickers<|>Browser displays</);
  assert.match(html, /Slide Control<br>Done Right/);
  assert.match(html, /Robust\. Flexible\.<br>Accessible\. Open Source\./);
  assert.match(html, /id="desktop-heading">Clikka Desktop<\/h3>/);
  const diagram = html.slice(html.indexOf('<div id="system"'), html.indexOf('<section id="compare"'));
  const examples = [...diagram.matchAll(/<div id="(\w+)-diagram" role="tabpanel"([\s\S]*?)(?=<div id="\w+-diagram"|$)/g)];
  assert.deepEqual(examples.map(([, name]) => name), ['phone', 'clicker', 'range', 'screens', 'backup', 'superpointer', 'background']);
  for (const [, name, panel] of examples) {
    assert.ok(diagram.includes(`id="${name}-tab" role="tab" aria-controls="${name}-diagram"`));
    assert.ok(panel.includes(`aria-labelledby="${name}-tab"`));
    if (name === 'superpointer') {
      assert.match(panel, /<h3>SuperPointer<\/h3>[\s\S]*Projector[\s\S]*Livestream/);
      assert.equal(panel.match(/class="pointer-slide"/g).length, 2);
      assert.match(panel, /href="blog\/superpointer\.html"/);
      continue;
    }
    assert.match(panel, /class="cue-next" disabled/);
    assert.match(panel, /role="status">Slide 1 of 3/);
    assert.equal(panel.match(/class="cue-laptop"/g).length, name === 'screens' ? 2 : 1);
  }
  assert.match(examples[0][2], /Wi-Fi[\s\S]*blog\/app-quick-start\.html/);
  assert.match(examples[1][2], /Bluetooth keyboard[\s\S]*hardware-quick-start.html/);
  assert.match(examples[2][2], /LoRa[\s\S]*1 km in field testing[\s\S]*<a href="#tbeam">T-Beam Supreme<\/a> for USB keyboard/);
  assert.match(examples[3][2], /Pro Cloud Channels[\s\S]*Clikka Desktop or the Bitfocus module/);
  assert.match(examples[4][2], /LoRa \+ USB[\s\S]*Cloud[\s\S]*Simulate internet outage/);
  assert.match(examples[6][2], /Windows and macOS[\s\S]*foreground-notes[\s\S]*Send keystrokes to[\s\S]*blog\/desktop-guide.html#background/);
  const guide = await readFile(new URL('./dist/blog/desktop-guide.html', import.meta.url), 'utf8');
  assert.match(guide, /id="background"[\s\S]*Refresh applications[\s\S]*Waiting for app/);
  assert.match(html, /multiple channels simultaneously/);
  assert.match(html, /duplicate cue suppression/i);
  assert.match(html, /Local REST API and MCP/);
  assert.match(html, /Cloud REST API and MCP/);
  const mobile = html.match(/<section id="mobile-apps"[\s\S]*?<\/section>/)?.[0];
  assert.match(mobile, /href="blog\/app-quick-start\.html"/);
  const notes = html.match(/<details class="software-notes">[\s\S]*?<\/details>/)?.[0];
  assert.match(notes, /LAN.*1\.0\.3/);
  assert.match(notes, /OSC.*1\.0\.2/);
  const notice = html.match(/<aside class="buy-note"[\s\S]*?<\/aside>/)?.[0].replaceAll('&nbsp;', ' ');
  assert.match(notice, /Buy matching frequency bands/);
  assert.match(notice, /868 MHz or 915 MHz.*LoRa band/);
  assert.doesNotMatch(html, /doesn’t support 868 MHz|868 MHz · for reference only/);
  assert.doesNotMatch(html, /1km Range|Each Companion listens to one channel at a time|Direct Control|Web Clicker/);
  const logos = html.match(/<div class="software-track"[\s\S]*?<\/div>/)?.[0];
  for (const asset of ['powerpoint.svg', 'propresenter.svg', 'easyworship.svg', 'proclaim.svg', 'openlp.png', 'freeshow.png', 'bitfocus-companion.png']) {
    assert.equal(logos.split(`assets/software/${asset}`).length - 1, 2);
  }
  assert.match(html, /class="pro-badge"/);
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
  for (const feature of ['Range', 'Redundancy', 'MIDI output', 'Bitfocus Companion', 'Slide control API', 'Built-in MCP server', 'Laser pointer']) {
    assert.ok(rows.some(([, name]) => name === feature), `Missing ${feature} comparison`);
  }
  for (const [, feature, row] of rows) {
    const cells = [...row.matchAll(/<td>([\s\S]*?)<\/td>/g)];
    assert.equal(cells.length, columns.length - 1, feature);
    for (const [index, [, cell]] of cells.entries()) {
      const label = `${columns[index + 1]} — ${feature}`;
      if (feature === 'Range') {
        assert.match(cell, /^[^<✓✕]+(?:<small>[^<✓✕]+<\/small>)?$/, label);
      } else if (feature === 'Laser pointer' && index === 0) {
        assert.equal(cell, '<a href="blog/superpointer.html">Uses SuperPointer</a>', label);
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
  assert.match(footer, /<th scope="row">Pricing \(<span id="compare-code">AUD<\/span>\)<\/th>/);
  const prices = [...footer.matchAll(/<td>([\s\S]*?)<\/td>/g)];
  assert.equal(prices.length, [...section.matchAll(/<th scope="col">/g)].length - 1);
  for (const [, price] of prices) {
    assert.match(price, /Upfront<strong><span data-aud="[\d.]+">\$\d/);
    assert.match(price, /Ongoing<strong>(?:≈ )?<span data-aud="[\d.]+"[^>]*>\$\d/);
  }
  const fallback = prices[0][1].replace(/<\/?span[^>]*>/g, '');
  assert.ok(fallback.includes('<strong>$0 local</strong><strong>$25/year Pro</strong>per channel'));
  for (const [, amount, label] of section.matchAll(/<span data-aud="([\d.]+)"[^>]*>\$([\d,.]+)<\/span>/g)) {
    assert.equal(Number(amount), Number(label.replaceAll(',', '')));
  }
});

test('Bitfocus setup is linked from downloads and guides users to the published module', async () => {
  const home = await readFile(new URL('./dist/index.html', import.meta.url), 'utf8');
  const downloads = home.match(/<section id="bitfocus"[\s\S]*?<\/section>/)?.[0];
  assert.match(downloads, /href="blog\/bitfocus-companion\.html">Module setup/);
  assert.ok(downloads.includes('href="https://clikka.org/download/bitfocus"'));
  const guide = await readFile(new URL('./dist/blog/bitfocus-companion.html', import.meta.url), 'utf8');
  assert.ok(guide.includes('href="https://clikka.org/download/bitfocus"'));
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

test('Bitfocus downloads select the latest published module and fall back to GitHub releases', async t => {
  const base = 'https://github.com/Baralabite/uberclicker/releases';
  const module = { name: 'clikka-cloud-0.5.0.tgz', state: 'uploaded', size: 123 };
  const build = (tag_name, asset = module) => ({ tag_name, assets: [asset] });
  const releases = [
    { ...build('bitfocus-build-15-1'), draft: true },
    build('bitfocus-build-14-1', { ...module, size: 0 }),
    build('bitfocus-build-13-1', { ...module, state: 'new' }),
    build('bitfocus-build-12-1', { ...module, name: 'unrelated.tgz' }),
    build('companion-build-11-1'),
    build('bitfocus-build-10-1'),
    build('bitfocus-build-10-2'),
    build('bitfocus-build-9-1'),
  ];
  const lookup = t.mock.method(globalThis, 'fetch', async () => Response.json(releases));
  const url = 'https://clikka.org/download/bitfocus';
  const response = await worker.fetch(new Request(url), {});
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), base + '/download/bitfocus-build-10-2/' + module.name);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  lookup.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  const fallback = await worker.fetch(new Request(url, { method: 'HEAD' }), {});
  assert.equal(fallback.headers.get('location'), base + '?q=bitfocus-build');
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


test('Desktop links download installers from the newest complete published build and Other opens its release', async t => {
  const assets = ['.dmg', '.exe', '.deb', '.AppImage'].map(extension => ({
    name: 'Clikka Desktop' + extension, size: 10, state: 'uploaded',
  }));
  const release = (tag_name, more = {}) => ({ tag_name, draft: false, assets, ...more });
  const builds = [
    release('v0.1.0-ci.42.1'),
    release('companion-build-503-1', { draft: true }),
    release('companion-build-502-1', { assets: assets.slice(0, 3) }),
    release('companion-build-501-1'),
    release('companion-build-501-2', { assets: [
      { name: 'empty.exe', size: 0, state: 'uploaded' },
      { name: 'pending.dmg', size: 10, state: 'new' },
      { name: 'Clikka.AppImage.sig', size: 10, state: 'uploaded' },
      ...assets,
    ] }),
    release('companion-build-500-1'),
  ];
  const files = [];
  t.mock.method(globalThis, 'fetch', async (url, { method }) => {
    if (url.startsWith('https://api.github.com/')) return Response.json(builds);
    files.push(url);
    return new Response(method === 'HEAD' ? null : '0123456789', {
      headers: { 'Content-Type': 'application/octet-stream' },
    });
  });
  const html = await readFile(new URL('./dist/index.html', import.meta.url), 'utf8');
  const group = html.match(/<div id="downloads-list"[^>]*>([\s\S]*?)<\/div>/)[1];
  const links = [...group.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)];
  const labels = links.map(([, , body]) => body.replace(/<[^>]+>/g, '').replace('↗', '').trim());
  assert.deepEqual(labels, ['Windows', 'Mac', 'Linux', 'Other']);
  const releases = 'https://github.com/Baralabite/uberclicker/releases';
  const download = releases + '/download/companion-build-501-2/Clikka%20Desktop';
  for (const [index, extension] of ['.exe', '.dmg', '.AppImage'].entries()) {
    const [link, href] = links[index];
    assert.match(link, / download\b/);
    const response = await worker.fetch(new Request(href), {});
    assert.equal(response.status, 200);
    assert.equal(files[index], download + extension);
    assert.equal(response.headers.get('location'), null);
    assert.equal(response.headers.get('Content-Disposition'), 'attachment; filename="Clikka Desktop' + extension + '"');
    assert.equal(response.headers.get('Content-Type'), 'application/octet-stream');
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(await response.text(), '0123456789');
  }
  const head = await worker.fetch(new Request(links[0][1], { method: 'HEAD' }), {});
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
  assert.equal(head.headers.get('Content-Length'), '10');
  const other = await worker.fetch(new Request(links[3][1]), {});
  assert.equal(other.status, 302);
  assert.equal(other.headers.get('location'), releases + '/tag/companion-build-501-2');
});

test('only Other falls back to the release list during a GitHub outage', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  for (const os of ['windows', 'mac', 'linux']) {
    const failed = await worker.fetch(new Request('https://clikka.org/download/companion?os=' + os), {});
    assert.equal(failed.status, 503);
    assert.equal(failed.headers.get('location'), null);
    assert.equal(failed.headers.get('content-disposition'), null);
  }
  const response = await worker.fetch(new Request('https://clikka.org/download/companion', { method: 'HEAD' }), {});
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), 'https://github.com/Baralabite/uberclicker/releases?q=companion-build');
});

test('a GitHub error page cannot be served as an installer', async t => {
  const assets = ['.dmg', '.exe', '.deb', '.AppImage'].map(ext => ({
    name: 'Desktop' + ext, size: 10, state: 'uploaded',
  }));
  t.mock.method(globalThis, 'fetch', async url => url.startsWith('https://api.github.com/')
    ? Response.json([{ tag_name: 'companion-build-123-1', assets }])
    : new Response('<html>Unavailable</html>', { headers: { 'Content-Type': 'text/html' } }));
  const failed = await worker.fetch(new Request('https://clikka.org/download/companion?os=mac'), {});
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.get('location'), null);
  assert.equal(failed.headers.get('content-disposition'), null);
});

test('the main Pro link leads to a single Cloud Channel offer just above the footer', async () => {
  const html = await readFile(new URL('./dist/index.html', import.meta.url), 'utf8');
  const nav = html.match(/<nav aria-label="Main navigation">[\s\S]*?<\/nav>/)?.[0];
  assert.match(nav, /href="#cloud">Pro/);
  assert.match(nav, /<select id="country" aria-label="Country or region">/);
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

test('LoRa guides connect the Desktop and firmware versions with matching hardware', async () => {
  const read = file => readFile(new URL(file, import.meta.url), 'utf8');
  for (const path of ['./dist/index.html', './dist/hardware-quick-start.html', './dist/blog.html', './blog-nav.html']) {
    assert.match(await read(path), /href="blog\/lora-bands\.html"/, path);
  }
  for (const slug of ['desktop-guide', 'setup', 'lora-bands']) {
    const article = await read(`./dist/blog/${slug}.html`);
    assert.match(article, /Desktop 1\.0\.3/);
    assert.match(article, /1\.0\.1-beta\.1/);
    assert.match(article, /LoRa band/);
    if (slug !== 'lora-bands') assert.match(article, /href="lora-bands\.html/);
  }
  const guide = await read('./dist/blog/lora-bands.html');
  assert.match(guide, /868 MHz[\s\S]*869\.525 MHz/);
  assert.match(guide, /915 MHz \(default\)[\s\S]*917 MHz/);
  assert.match(guide, /T-Beam Supreme[\s\S]*first installation/);
  assert.match(guide, /href="setup\.html#lora"/);
});

test('software guides use the selected receiver for LoRa and keyboard output', async () => {
  const { connection } = await import('./dist/blog/guide.mjs');
  for (const rx of ['none', 'm5', 'tbeam']) {
    const direct = connection('m5', rx, false, false).steps.join(' ');
    const desktop = connection('m5', rx, true, false).steps.join(' ');
    assert.equal(direct.includes('setup.html#lora'), rx !== 'none');
    for (const steps of [direct, desktop]) assert.equal(steps.includes('lora-bands.html'), rx !== 'none');
    assert.match(direct, rx === 'tbeam' ? /USB keyboard/ : /Bluetooth keyboard/);
    assert.match(desktop, rx === 'none' ? /setup.html#lan/ : /setup.html#usb/);
    assert.match(desktop, /Enable output/);
  }
});

test('software remotes bypass LoRa in keyboard guides', async () => {
  const { connection } = await import('./dist/blog/guide.mjs');
  for (const tx of ['mobile', 'cue']) {
    // The form remembers the last M5 receiver while its fieldset is hidden.
    const keyboard = connection(tx, 'tbeam', true, false).steps.join(' ');
    assert.doesNotMatch(keyboard, /LoRa|T-Beam/);
    assert.match(keyboard, tx === 'mobile' ? /setup.html#lan/ : /setup.html#cloud/);
    assert.match(connection(tx, 'tbeam', false, false).note, /Clikka Desktop/);
  }
});

test('Bitfocus Companion connects directly even with old receiver settings', async () => {
  const { connection } = await import('./dist/blog/guide.mjs');
  for (const tx of ['m5', 'mobile']) {
    const direct = connection(tx, 'none', false, true);
    assert.deepEqual(connection(tx, 'tbeam', true, true), direct);
    const steps = direct.steps.join(' ');
    assert.match(steps, tx === 'mobile' ? /Clikka LAN channel/ : /identified OSC/);
    assert.doesNotMatch(steps, /LoRa|T-Beam|Clikka Desktop/);
  }
});
