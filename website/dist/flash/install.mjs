import { ESPLoader } from './vendor/esptool-js-0.7.0.js';
import { BOARD, TBEAM, verifyLocalRelease, verifyRelease } from './validate.mjs';
import { FlashSession, FlashTransport } from './session.mjs';

const $ = id => document.getElementById(id);
let selected;
try { if (window.parent.location.origin === location.origin) selected = window.parent.clikkaInstaller; } catch {}
if (selected?.onResize) {
  // WebKit can report a different MessageEvent.source for the embedded installer.
  new ResizeObserver(() => selected.onResize(document.body.offsetHeight)).observe(document.body);
}
const supported = !!crypto.subtle && (!!selected?.bytes || (isSecureContext && 'serial' in navigator));
let entries = [], localRelease, bundledTx, session, busy = false, removed = false;
const status = message => { $('status').textContent = message; };
const board = selected?.board ?? BOARD;
if (board === TBEAM) {
  $('roles').hidden = true;
  $('fixed-role').hidden = false;
  $('local-hint').textContent = 'Select manifest.json and the .bin files from a T-Beam Supreme RX build.';
}
const role = () => board === TBEAM || $('rx').checked ? 'rx' : 'tx';
const releases = () => entries.filter(entry => (entry.board ?? BOARD) === board && entry.firmwareRole === role());
const availableLocal = () => localRelease?.manifest.firmwareRole === role();
function controls() {
  for (const id of ['tx', 'rx', 'erase']) $(id).disabled = busy || removed;
  $('local-files').disabled = !supported || busy || removed;
  $('release').disabled = busy || removed || (!releases().length && !availableLocal());
  $('write').disabled = !supported || removed || busy || !$('release').value;
  $('erase-note').hidden = !$('erase').checked;
}
function versions(previous = '') {
  if (!busy) $('progress').hidden = true;
  const available = releases();
  const options = available.map((entry, i) => new Option(i === 0 ? `${entry.version} (latest published)` : entry.version, entry.version));
  if (availableLocal()) options.unshift(new Option(`${localRelease.manifest.version} (local build)`, 'local'));
  $('release').replaceChildren(...options);
  if (options.some(option => option.value === previous)) $('release').value = previous;
  if (!options.length) $('release').add(new Option('No firmware available', ''));
  if (!busy) status(!supported ? 'USB flashing requires desktop Chrome, Edge or Clikka Desktop.' :
    options.length ? '' : `No published ${role().toUpperCase()} firmware is available.`);
  controls();
}
async function bytes(path, expectedSha256) {
  if (selected?.bytes) return new Uint8Array(await selected.bytes(path, expectedSha256));
  const response = await fetch(path, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`Firmware download failed (${response.status}).`);
  if (Number(response.headers.get('Content-Length')) > 4194304) throw new Error('Download exceeds maximum image size.');
  const data = new Uint8Array(await response.arrayBuffer());
  if (data.length > 4194304) throw new Error('Download exceeds maximum image size.');
  return data;
}
if (selected?.role === 'rx') $('rx').checked = true;
$('local-picker').hidden = !selected?.bytes;
$('local-files').addEventListener('change', async () => {
  if (busy || removed || !$('local-files').files.length) return;
  busy = true; selected.onLock(true); controls();
  $('progress').hidden = true;
  status('Verifying local firmware…');
  try {
    localRelease = await verifyLocalRelease($('local-files').files, board);
    if (removed) throw Error('USB device disconnected.');
    $(localRelease.manifest.firmwareRole).checked = true;
    versions();
    $('release').value = 'local';
    status(`Local ${role().toUpperCase()} firmware verified. Ready to flash.`);
  } catch (error) {
    localRelease = bundledTx;
    versions();
    status(`Local firmware unavailable. ${error.message ?? error}`);
  } finally {
    $('local-files').value = '';
    busy = false; controls(); selected.onLock(false);
  }
});
for (const id of ['tx', 'rx']) $(id).addEventListener('change', () => versions());
$('erase').addEventListener('change', controls);
$('release').addEventListener('change', () => { $('progress').hidden = true; status(''); });
$('write').addEventListener('click', async () => {
  if ($('write').disabled) return;
  busy = true; controls(); selected?.onLock(true);
  const erase = $('erase').checked;
  const progress = $('progress');
  progress.hidden = false; progress.removeAttribute('value');
  status('Selecting USB device…');
  let flashed, failure;
  try {
    // A standalone installer needs the chooser inside the user's click gesture.
    const port = selected ? selected.port() : await navigator.serial.requestPort();
    status('Verifying firmware…');
    const verified = $('release').value === 'local' && availableLocal() ? localRelease :
      await verifyRelease(releases().find(entry => entry.version === $('release').value), bytes, board);
    if (removed) throw Error('USB device disconnected.');
    await selected?.releasePort();
    status('Checking chip and flash layout…');
    const transport = new FlashTransport(port);
    const loader = new ESPLoader({ transport, baudrate: 115200, terminal: { clean() {}, write() {}, writeLine() {} }, debugLogging: false });
    session = new FlashSession(verified, loader, transport);
    await session.connect(erase ? 'erase' : 'preserve', erase);
    if (removed) throw Error('USB device disconnected.');
    status(erase ? 'Erasing flash…' : 'Preparing to write firmware…');
    await session.write((phase, percent) => {
      progress.value = percent;
      const message = `${percent}% · ${phase} ${role().toUpperCase()}…`;
      if ($('status').textContent !== message) status(message);
    });
    flashed = `${role().toUpperCase()} firmware ${verified.manifest.version}`;
    status('99% · Releasing USB…');
  } catch (error) {
    failure = error.name === 'NotFoundError' ? 'Port selection cancelled.' : `Flash failed. ${error.message ?? error}`;
    if (failure.includes('Unsupported release metadata') && selected?.bytes) {
      failure += availableLocal() ? ' Select the local build in Firmware version.' : ' Try another version or use Load local firmware.';
    }
    status(failure);
  } finally {
    let cleanupError;
    try { await session?.disconnect(); } catch (error) { cleanupError = `USB disconnect failed. ${error.message ?? error}`; }
    session = undefined; busy = false; controls(); selected?.onLock(false);
    progress.hidden = !flashed;
    if (flashed) progress.value = 100;
    const result = flashed ? `100% · Flash complete. ${flashed} verified.` : failure;
    status(cleanupError ? `${result} ${cleanupError}` : result);
  }
});
function disconnected() {
  removed = !!selected; session?.invalidate();
  if ($('progress').hidden || $('progress').value !== 100) status('USB device disconnected.');
  controls();
}
if (selected) window.addEventListener('clikka:usb-disconnect', disconnected);
if (!selected?.bytes && 'serial' in navigator) navigator.serial.addEventListener('disconnect', event => {
  if (!selected || event.target === selected.port()) disconnected();
});

// A local build is available before the network request for published versions.
const bundledFiles = selected?.bytes && board === BOARD && $('main').dataset?.localTx;
if (bundledFiles) {
  busy = true;
  controls();
  try {
    const files = await Promise.all(bundledFiles.split(',').map(async name =>
      new File([await bytes('local-tx/' + name)], name)));
    bundledTx = localRelease = await verifyLocalRelease(files, board);
    versions();
  } catch (error) {
    status(`Bundled firmware unavailable. ${error.message ?? error}`);
  } finally {
    busy = false;
    controls();
  }
}
try {
  const index = JSON.parse(new TextDecoder().decode(await bytes('releases/index.json')));
  if (index.indexVersion !== 1 || !Array.isArray(index.releases)) throw Error('Unsupported release index.');
  entries = index.releases.sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }));
  if (!busy) versions($('release').value);
} catch (error) {
  if (!busy && !availableLocal()) {
    versions();
    status(`Firmware list unavailable. ${error.message ?? error}`);
  }
}
