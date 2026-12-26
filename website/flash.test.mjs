import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { TBEAM, sha256, validateManifest, validateImage, verifyRelease, verifyLocalRelease, checkDevice } from './dist/flash/validate.mjs';
import { FlashSession, FlashTransport } from './dist/flash/session.mjs';

const bytes = new Uint8Array(128); bytes[0] = 0xe9; bytes[12] = 9;
new DataView(bytes.buffer).setUint32(32, 0xabcd5432, true);
bytes.set(new TextEncoder().encode('0.1.0-test'), 48); bytes.set(new TextEncoder().encode('UberClicker'), 80);
const image = (file, offset) => ({ file, offset, size: bytes.length, sha256: hash });
const hash = await sha256(bytes);
const manifest = { manifestVersion: 1, version: '0.1.0-test', channel: 'prerelease', board: 'thinknode_m5', chip: 'esp32s3', flashSize: 4194304, sourceCommit: 'a'.repeat(40), sourceDirty: false, hardwareValidated: false, settingsSchemaVersion: 1, configProtocolVersion: 1, radioProtocolVersion: 1,
  images: [image('bootloader.bin', 0), image('partitions.bin', 0x8000), image('firmware.bin', 0x10000)],
  partitions: [{ name: 'nvs', type: 1, subtype: 2, offset: 0x9000, size: 0x5000 }, { name: 'app', type: 0, subtype: 0, offset: 0x10000, size: 0x300000 }] };
const release = { manifest, files: manifest.images.map(i => ({ data: bytes, address: i.offset })) };
function fixture(overrides = {}) {
  let writes = 0;
  const loader = { chip: { CHIP_NAME: 'ESP32-S3' }, async main() {}, async detectFlashSize() { return '4MB'; }, async readFlash() { return bytes; }, async writeFlash() { writes++; }, async after() {}, ...overrides };
  return { session: new FlashSession(release, loader, { async disconnect() {} }), writes: () => writes };
}
test('valid release and exact hashes', async () => { validateManifest(manifest); await validateImage(manifest.images[0], bytes); });
async function localPackage(role = 'tx') {
  const local = { ...structuredClone(manifest), sourceDirty: true, firmwareRole: role };
  const table = new Uint8Array(128);
  const view = new DataView(table.buffer);
  for (const [i, p] of local.partitions.entries()) {
    const offset = i * 32;
    view.setUint16(offset, 0x50aa, true);
    view.setUint8(offset + 2, p.type);
    view.setUint8(offset + 3, p.subtype);
    view.setUint32(offset + 4, p.offset, true);
    view.setUint32(offset + 8, p.size, true);
  }
  local.images[1].sha256 = await sha256(table);
  const files = () => [new File([JSON.stringify(local)], 'manifest.json'), ...local.images.map(i => new File([i.file === 'partitions.bin' ? table : bytes], i.file))];
  return { local, files };
}
test('local firmware requires a role, its exact images and matching partition table', async () => {
  const { local, files } = await localPackage();
  assert.throws(() => validateManifest(local), /Unsupported release metadata/);
  assert.equal((await verifyLocalRelease(files())).manifest.version, local.version);
  await assert.rejects(verifyLocalRelease(files().slice(0, -1)), /Missing or incorrect size/);
  const corrupted = files();
  corrupted[3] = new File([new Uint8Array(bytes.length)], 'firmware.bin');
  await assert.rejects(verifyLocalRelease(corrupted), /SHA-256 mismatch/);
  local.partitions[0].size -= 4096;
  await assert.rejects(verifyLocalRelease(files()), /partition table differs/);
  local.firmwareRole = 'configurable';
  await assert.rejects(verifyLocalRelease(files()), /local TX or RX/);
});
test('v4 releases require USB-only configuration, broadcast radio and complete settings migration', () => {
  const v4 = { ...structuredClone(manifest), settingsSchemaVersion: 4, configProtocolVersion: 2,
    configTransport: 'usb_serial', radioMode: 'broadcast', bleFramingVersion: 0, remoteConfigRadioVersion: 0,
    preserveSettingsSchemas: [1, 2, 3, 4], settingsMigration: 'atomic-on-apply-v1-v3-to-v4' };
  validateManifest(v4);
  validateManifest({ ...v4, radioProtocolVersion: 2 });
  assert.throws(() => validateManifest({ ...v4, radioProtocolVersion: 3 }));
  assert.throws(() => validateManifest({ ...manifest, radioProtocolVersion: 2 }));
  for (const fields of [{ configProtocolVersion: 4 }, { configTransport: 'ble' }, { radioMode: 'paired' },
    { bleFramingVersion: 1 }, { remoteConfigRadioVersion: 2 }, { preserveSettingsSchemas: [4] }, { settingsMigration: 'none' }])
    assert.throws(() => validateManifest({ ...v4, ...fields }));
});
test('v2 schema, logical protocol, BLE framing, radio management and migration stay distinct', () => {
  const v2 = { ...structuredClone(manifest), settingsSchemaVersion: 2, configProtocolVersion: 2,
    bleFramingVersion: 1, remoteConfigRadioVersion: 2, preserveSettingsSchemas: [1, 2], settingsMigration: 'atomic-on-apply-v1-to-v2' };
  validateManifest(v2);
  assert.throws(() => validateManifest({ ...v2, configProtocolVersion: 1 }));
  assert.throws(() => validateManifest({ ...v2, remoteConfigRadioVersion: 1 }));
  assert.throws(() => validateManifest({ ...v2, preserveSettingsSchemas: [2] }));
  assert.throws(() => validateManifest({ ...manifest, remoteConfigRadioVersion: 2 }));
});
test('manifest wrong chip, bounds, overlap, traversal and version rejected', () => {
  for (const mutate of [m => m.chip = 'esp32', m => m.images[2].offset = 4194304, m => m.images[2].offset = 0x8000, m => m.images[0].file = '../bootloader.bin', m => m.version = 'stable']) {
    const copy = structuredClone(manifest); mutate(copy); assert.throws(() => validateManifest(copy));
  }
});
test('corrupted hash and wrong-chip image rejected', async () => {
  const corrupt = bytes.slice(); corrupt[1] = 3;
  await assert.rejects(validateImage(manifest.images[0], corrupt));
  corrupt[12] = 0;
  await assert.rejects(validateImage({ ...manifest.images[0], sha256: await sha256(corrupt) }, corrupt), /ESP32-S3/);
});
test('application descriptor must identify the selected release and OTA project', async () => {
  const application = manifest.images.find(i => i.file === 'firmware.bin');
  await validateImage(application, bytes, manifest.version);
  await assert.rejects(validateImage(application, bytes, '0.1.0-other'), /descriptor/);
  const other = bytes.slice(); other[80] = 88;
  await assert.rejects(validateImage({ ...application, sha256: await sha256(other) }, other, manifest.version), /descriptor/);
});
test('manifest corruption rejected before image fetching', async () => {
  let fetches = 0;
  await assert.rejects(verifyRelease({ version: manifest.version, channel: 'prerelease', manifestSha256: '0'.repeat(64) }, async () => { fetches++; return bytes; }), /Manifest SHA/);
  assert.equal(fetches, 1);
});
test('wrong chip and flash size refuse writes', async () => {
  assert.throws(() => checkDevice('ESP32', '4MB'));
  const f = fixture({ async detectFlashSize() { return '8MB'; } });
  await assert.rejects(f.session.connect('preserve', false)); await assert.rejects(f.session.write()); assert.equal(f.writes(), 0);
});
test('preserve mismatch never falls back to erase', async () => {
  const f = fixture({ async readFlash() { return new Uint8Array(64); } });
  await assert.rejects(f.session.connect('preserve', false), /layout differs/); await assert.rejects(f.session.write()); assert.equal(f.writes(), 0);
});
test('explicit erase consent, disconnect and cancellation', async () => {
  const f = fixture(); await assert.rejects(f.session.connect('erase', false)); assert.equal(f.writes(), 0);
  await f.session.connect('preserve', false); await f.session.disconnect(); await assert.rejects(f.session.write());
  const cancelled = fixture({ async main() { throw new DOMException('cancelled', 'NotFoundError'); } });
  await assert.rejects(cancelled.session.connect('preserve', false)); assert.equal(cancelled.writes(), 0);
});
test('verified write, failed readback, failed transport', async () => {
  const f = fixture(); await f.session.connect('preserve', false); await f.session.write(); assert.equal(f.writes(), 1);
  const bad = fixture({ async readFlash() { return new Uint8Array(64); } }); await bad.session.connect('erase', true); await assert.rejects(bad.session.write(), /Read-back/);
  const lost = fixture({ async writeFlash() { throw new Error('disconnected'); } }); await lost.session.connect('preserve', false); await assert.rejects(lost.session.write(), /disconnected/); assert.equal(lost.session.ready, false);
});
test('progress weights four unequal images by size through writing and verification', async () => {
  const sizes = [10, 10, 20, 960];
  const files = sizes.map((size, index) => ({ data: new Uint8Array(size), address: index * 4096 }));
  const images = await Promise.all(files.map(async file => ({
    offset: file.address, size: file.data.length, sha256: await sha256(file.data),
  })));
  const updates = [];
  const session = new FlashSession({ files, manifest: { images } }, {
    async writeFlash({ reportProgress }) {
      for (const index of files.keys()) {
        reportProgress(index, 0, 8);
        reportProgress(index, 4, 8);
        reportProgress(index, 8, 8);
      }
    },
    async readFlash(address, size, onChunk) {
      const { data } = files.find(file => file.address === address);
      onChunk(data.subarray(0, size / 2), size / 2, size);
      onChunk(data.subarray(size / 2), size, size);
      return data;
    },
    async after() { assert.deepEqual(updates.at(-1), ['Restarting', 99]); },
  }, {});
  session.ready = true;
  await session.write((phase, percent) => updates.push([phase, percent]));
  assert.deepEqual(updates.slice(9), [
    ['Writing', 2], ['Writing', 26], ['Writing', 50], ['Verifying', 50],
    ['Verifying', 50], ['Verifying', 50], ['Verifying', 50], ['Verifying', 51],
    ['Verifying', 51], ['Verifying', 52], ['Verifying', 76], ['Verifying', 99],
    ['Restarting', 99],
  ]);
});
test('failed writes release their writer and a pending USB read closes on disconnect', async () => {
  const port = {
    readable: new ReadableStream(),
    writable: new WritableStream({ write() { throw Error('USB write failed'); } }),
    async close() {
      assert.equal(this.readable.locked, false);
      assert.equal(this.writable.locked, false);
      this.closed = true;
    },
  };
  const transport = new FlashTransport(port);
  const reading = transport.readLoop();
  await assert.rejects(transport.write(new Uint8Array([1])), /USB write failed/);
  await transport.disconnect();
  await reading;
  assert.equal(port.closed, true);
});
test('unsupported browser executes safely with an empty published index', async () => {
  const originals = new Map(['document', 'navigator', 'isSecureContext', 'Option', 'fetch'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const nodes = new Map();
  const html = await readFile(new URL('./dist/flash/index.html', import.meta.url), 'utf8');
  const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map(match => match[1]));
  const get = id => { assert(ids.has(id), `Missing installer control: ${id}`); if (!nodes.has(id)) nodes.set(id, { value: '', events: {}, removeAttribute() {}, addEventListener(type, handler) { this.events[type] = handler; }, replaceChildren() {}, add() {} }); return nodes.get(id); };
  try {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
    Object.assign(globalThis, { document: { getElementById: get }, isSecureContext: false, Option: class {}, fetch: async () => ({ ok: true, headers: new Map(), async arrayBuffer() { return new TextEncoder().encode('{"indexVersion":1,"releases":[]}').buffer; } }) });
    await import('./dist/flash/install.mjs?unsupported-test');
    assert.match(get('status').textContent, /USB flashing requires/);

    assert.equal(get('write').disabled, true);
  } finally {
    for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; }
  }
});

test('Clikka Desktop uses native USB, unlocks after cleanup and keeps the flash result visible', async t => {
  const originals = new Map(['window', 'location', 'document', 'navigator', 'isSecureContext', 'Option', 'fetch', 'ResizeObserver'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, { value: '', events: {}, removeAttribute() {}, addEventListener(type, handler) { this.events[type] = handler; }, replaceChildren(...options) { this.options = options; this.value = options[0]?.value ?? ''; }, add(option) { this.value = option.value; } });
    return nodes.get(id);
  };
  const downloads = [];
  const heights = [];
  const body = { offsetHeight: 333 };
  let resize;
  let opens = 0;
  const native = {
    onLock(value) { this.locked = value; },
    onResize(height) { heights.push(height); },
    releasePort() { assert.fail("Keep the configuration connection until firmware has been verified"); },
    port() { assert.equal(this.locked, true); return { getInfo() { return {}; }, async open() { opens++; } }; },
    async bytes(path) {
      downloads.push(path);
      if (path === 'releases/index.json') return new TextEncoder().encode(JSON.stringify({ indexVersion: 1, releases: [{ version: manifest.version, channel: 'prerelease', manifestSha256: '0'.repeat(64) }, ...['tx', 'rx'].flatMap(firmwareRole => ['0.0.1-old', manifest.version].map((version, i) => ({ version, publishedAt: i ? '2026-11-02' : '2025-10-31', channel: 'prerelease', firmwareRole, packageSha256: 'a'.repeat(64) })))] }));
      throw 'Download unavailable'; // Native IPC errors can be strings.
    },
  };
  try {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
    Object.assign(globalThis, {
      window: { addEventListener() {}, parent: { location: { origin: 'tauri://localhost' }, clikkaInstaller: native } },
      location: { origin: 'tauri://localhost' },
      document: { getElementById: get, body },
      isSecureContext: true,
      Option: class { constructor(text, value) { Object.assign(this, { text, value }); } },
      fetch() { assert.fail('Native installer must use native downloads'); },
      ResizeObserver: class {
        constructor(callback) { resize = callback; }
        observe(target) { assert.equal(target, body); }
      },
    });
    await import('./dist/flash/install.mjs?native-test');
    assert.equal(get('release').value, manifest.version);
    assert.equal(get('release').options.length, 2);
    assert.equal(get('write').disabled, false);
    resize();
    get('erase').checked = true;
    get('erase').events.change();
    assert.equal(get('erase-note').hidden, false);
    body.offsetHeight = 366;
    resize();
    assert.deepEqual(heights, [333, 366]);
    get('erase').checked = false;
    get('erase').events.change();
    for (const role of ['tx', 'rx']) {
      get('rx').checked = role === 'rx'; get(role).events.change();
      assert.equal(get('release').value, manifest.version);
      if (role === 'tx') get('release').value = '0.0.1-old';
      await get('write').events.click();
      assert.equal(downloads.at(-1), `releases/${get('release').value}/thinknode-m5-${role}.zip`);
      assert.equal(opens, 0);
      assert.equal(native.locked, false);
      assert.match(get('status').textContent, /Download unavailable/);
    }
    const download = native.bytes;
    native.board = TBEAM;
    native.bytes = async path => {
      if (path !== 'releases/index.json') return download(path);
      const index = JSON.parse(new TextDecoder().decode(await download(path)));
      index.releases.push({ ...index.releases.at(-1), board: TBEAM, version: '0.1.0-tbeam' });
      return new TextEncoder().encode(JSON.stringify(index));
    };
    await import('./dist/flash/install.mjs?native-tbeam-test');
    assert.equal(get('roles').hidden, true);
    assert.equal(get('fixed-role').hidden, false);
    assert.equal(get('release').options.length, 1);
    assert.equal(get('release').value, '0.1.0-tbeam');
    await get('write').events.click();
    assert.equal(downloads.at(-1), 'releases/0.1.0-tbeam/tbeam-supreme-rx.zip');
    delete native.board;
    native.bytes = async () => { throw Error('Offline'); };
    await import('./dist/flash/install.mjs?native-offline-test');
    assert.match(get('status').textContent, /Offline/);
    assert.equal(get('write').disabled, true);
    const { files } = await localPackage('rx');
    get('local-files').files = files();
    await get('local-files').events.change();
    assert.equal(get('release').value, 'local');
    assert.equal(get('write').disabled, false);
    assert.match(get('status').textContent, /Local RX firmware verified/);
    assert.equal(native.locked, false);
    // A bundled TX must be selectable offline, before any published index arrives.
    const bundled = (await localPackage('tx')).files();
    get('main').dataset = { localTx: bundled.map(file => file.name).join(',') };
    native.bytes = async path => {
      const file = bundled.find(file => path === 'local-tx/' + file.name);
      if (!file) throw Error('Offline');
      return new Uint8Array(await file.arrayBuffer());
    };
    get('rx').checked = false;
    await import('./dist/flash/install.mjs?native-bundled-test');
    assert.equal(get('release').value, 'local');
    assert.equal(get('write').disabled, false);
    assert.equal(opens, 0);
    delete get('main').dataset;
    get('rx').checked = true;
    native.bytes = download;
    await import('./dist/flash/install.mjs?native-reloaded-test');
    assert.equal(native.locked, false);
    assert.equal(get('write').disabled, false);

    const bundle = { manifest: { ...manifest, firmwareRole: 'rx' },
      images: Object.fromEntries(manifest.images.map(image => [image.file, [...bytes]])) };
    native.bytes = async () => new TextEncoder().encode(JSON.stringify(bundle));
    native.releasePort = async () => {};
    // Hold cleanup open as a real USB port can be slow to release after reset.
    const cleaning = Promise.withResolvers(), closed = Promise.withResolvers();
    t.mock.method(FlashSession.prototype, 'connect', async () => {});
    t.mock.method(FlashSession.prototype, 'write', async function (report) {
      report('Restarting', 99);
      assert.match(get('status').textContent, /99% · Restarting/);
    });
    t.mock.method(FlashSession.prototype, 'disconnect', () => { cleaning.resolve(); return closed.promise; });
    const flashing = get('write').events.click();
    await Promise.race([cleaning.promise, flashing.then(() => assert.fail(get("status").textContent))]);
    assert.equal(native.locked, true);
    assert.equal(get('write').disabled, true);
    assert.match(get('status').textContent, /99% · Releasing USB/);
    closed.resolve();
    await flashing;
    assert.equal(native.locked, false);
    for (const id of ['write', 'rx', 'tx', 'release', 'erase']) assert.equal(get(id).disabled, false);
    assert.equal(get('progress').hidden, false);
    assert.equal(get('progress').value, 100);
    assert.match(get('status').textContent, /100% · Flash complete\. RX firmware .* verified/);
  } finally {
    for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; }
  }
});


test('TX/RX packages must match the chosen role, version and every image hash', async () => {
  for (const role of ['tx', 'rx']) {
    const entry = { version: manifest.version, channel: 'prerelease', firmwareRole: role, packageSha256: 'a'.repeat(64) };
    const bundle = { manifest: { ...manifest, firmwareRole: role }, images: Object.fromEntries(manifest.images.map(image => [image.file, [...bytes]])) };
    const fetch = async (path, hash) => {
      assert.equal(path, `releases/${manifest.version}/thinknode-m5-${role}.zip`);
      assert.equal(hash, entry.packageSha256);
      return new TextEncoder().encode(JSON.stringify(bundle));
    };
    assert.equal((await verifyRelease(entry, fetch)).manifest.firmwareRole, role);
    bundle.manifest.firmwareRole = role === 'tx' ? 'rx' : 'tx';
    await assert.rejects(verifyRelease(entry, fetch), /role mismatch/);
    bundle.manifest.firmwareRole = role;
    bundle.images['firmware.bin'][0] = 0;
    await assert.rejects(verifyRelease(entry, fetch), /SHA-256 mismatch/);
    await assert.rejects(verifyRelease({ ...entry, packageSha256: 'bad' }, fetch), /Invalid package hash/);
  }
});

test('browser verifies role-specific mirrored images before flashing', async () => {
  const raw = new TextEncoder().encode(JSON.stringify({ ...manifest, firmwareRole: 'rx' }));
  const entry = { version: manifest.version, channel: 'prerelease', firmwareRole: 'rx', manifestSha256: await sha256(raw) };
  const mirrored = path => {
    assert.ok(path.startsWith(`releases/${manifest.version}/rx/`));
    return path.endsWith('manifest.json') ? raw : bytes;
  };
  assert.equal((await verifyRelease(entry, mirrored)).files.length, 3);
  await assert.rejects(verifyRelease({ ...entry, firmwareRole: 'tx' }, () => raw), /role mismatch/i);
});

test('T-Beam accepts only matching RX builds, 8 MB flash and the selected bootloader', async () => {
  const { local, files } = await localPackage('rx');
  await assert.rejects(verifyLocalRelease(files(), TBEAM), /release metadata/);
  const app = bytes.slice();
  app.set(new TextEncoder().encode('ClikkaTBeam'), 80);
  Object.assign(local, { board: TBEAM, flashSize: 8388608, sourceDirty: false });
  local.images[2].sha256 = await sha256(app);
  const selected = files();
  selected[3] = new File([app], 'firmware.bin');
  const verified = await verifyLocalRelease(selected, TBEAM);
  const entry = { board: TBEAM, version: local.version, channel: local.channel, firmwareRole: 'rx', packageSha256: 'a'.repeat(64) };
  const images = Object.fromEntries(verified.files.map((file, i) => [local.images[i].file, [...file.data]]));
  const download = () => new TextEncoder().encode(JSON.stringify({ manifest: local, images }));
  assert.equal((await verifyRelease(entry, download, TBEAM)).files.length, 3);
  await assert.rejects(verifyRelease(entry, download), /board or role/);
  await assert.rejects(verifyRelease({ ...entry, firmwareRole: 'tx' }, download, TBEAM), /board or role/);
  assert.throws(() => checkDevice('ESP32-S3', '4MB', TBEAM));
  const loader = {
    async main(reset) { assert.equal(reset, 'no_reset'); },
    chip: { CHIP_NAME: 'ESP32-S3', async readMac() { return 'aa:bb:cc:dd:ee:ff'; } },
    async detectFlashSize() { return '8MB'; },
  };
  const session = new FlashSession(verified, loader, { device: { matchesSerial: () => false } });
  await assert.rejects(session.connect('erase', true), /does not match/);
  await assert.rejects(session.write(), /verify compatibility/);
});

test('T-Beam waits for the receiver after native USB drops the last reset acknowledgement', async () => {
  const loader = {
    chip: { CHIP_NAME: 'ESP32-S3', async readMac() { return 'aa:bb:cc:dd:ee:ff'; } },
    async main() {}, async detectFlashSize() { return '8MB'; },
    async readFlash() { return bytes; }, async writeFlash() {},
    async writeReg(address, value) {
      if (address === 0x600080b0 && value === 0) throw Error('USB disconnected');
    },
  };
  let returned = false;
  const device = { matchesSerial: () => true, async waitForReceiver() { returned = true; } };
  const session = new FlashSession({ ...release, manifest: { ...manifest, board: TBEAM } }, loader, { device });
  await session.connect('preserve', false);
  await session.write();
  assert.equal(returned, true);
});
