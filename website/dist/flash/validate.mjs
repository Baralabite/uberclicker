export const BOARD = 'thinknode_m5';
export const TBEAM = 'tbeam_supreme_sx1262';
export const VERSION = /^(?:1\.0\.0|\d+\.\d+\.\d+-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)$/;
const fail = message => { throw new Error(message); };
export async function sha256(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(n => n.toString(16).padStart(2, '0')).join('');
}
export function validateManifest(m, {local = false, board = BOARD} = {}) {
  const tbeam = board === TBEAM;
  if (!tbeam && board !== BOARD) fail("Unsupported board.");
  if (!m || m.manifestVersion !== 1 || typeof m.version !== 'string' || !VERSION.test(m.version) ||
      m.version.length > 31 || m.channel !== 'prerelease') fail('Unsupported release metadata. Check the manifest format and version.');
  if (m.board !== board || m.chip !== 'esp32s3' || m.flashSize !== (tbeam ? 8388608 : 4194304) || (tbeam && m.firmwareRole !== 'rx'))
    fail(`Unsupported release metadata. Choose firmware for ${tbeam ? 'T-Beam Supreme RX' : 'ThinkNode M5'}.`);
  if (m.sourceDirty === true && !local) fail('Unsupported release metadata. This build requires Load local firmware.');
  if (!/^[0-9a-f]{40}$/.test(m.sourceCommit) || (m.sourceDirty !== false && !(local && m.sourceDirty === true)) || m.hardwareValidated !== false)
    fail('Unsupported release metadata. Check the source and hardware validation fields.');
  if (![1, 2, 4].includes(m.settingsSchemaVersion) || m.configProtocolVersion !== (m.settingsSchemaVersion === 1 ? 1 : 2) ||
      !(m.radioProtocolVersion === 1 || (m.settingsSchemaVersion === 4 && m.radioProtocolVersion === 2)))
    fail('Unsupported release metadata. This installer does not support the firmware protocol versions.');
  if (m.firmwareRole !== undefined && !['configurable', 'tx', 'rx'].includes(m.firmwareRole)) fail('Unsupported firmware role.');
  if (m.settingsSchemaVersion === 4 && (m.configTransport !== 'usb_serial' || m.radioMode !== 'broadcast' ||
      m.bleFramingVersion !== 0 || m.remoteConfigRadioVersion !== 0 ||
      JSON.stringify(m.preserveSettingsSchemas) !== '[1,2,3,4]' || m.settingsMigration !== 'atomic-on-apply-v1-v3-to-v4')) fail('Unsupported v4 migration or transport.');
  if (m.settingsSchemaVersion === 2 && (m.bleFramingVersion !== 1 || m.remoteConfigRadioVersion !== 2 ||
      JSON.stringify(m.preserveSettingsSchemas) !== '[1,2]' || m.settingsMigration !== 'atomic-on-apply-v1-to-v2')) fail('Unsupported v2 migration or remote-management protocol.');
  if (m.settingsSchemaVersion === 1 && ((m.bleFramingVersion !== undefined && m.bleFramingVersion !== 1) ||
      (m.remoteConfigRadioVersion !== undefined && m.remoteConfigRadioVersion !== 0) ||
      (m.preserveSettingsSchemas !== undefined && JSON.stringify(m.preserveSettingsSchemas) !== '[1]') ||
      (m.settingsMigration !== undefined && m.settingsMigration !== 'none'))) fail('Unsupported legacy protocol metadata.');
  if (!Array.isArray(m.images) || m.images.length < 3 || m.images.length > 8 || !Array.isArray(m.partitions) || m.partitions.length < 2 || m.partitions.length > 95) fail('Invalid flash layout.');
  let end = 0;
  const names = new Set();
  for (const image of [...m.images].sort((a, b) => a.offset - b.offset)) {
    if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.bin$/.test(image.file) || names.has(image.file) ||
        !Number.isSafeInteger(image.offset) || image.offset < end || image.offset % 4096 ||
        !Number.isSafeInteger(image.size) || image.size <= 0 || !/^[0-9a-f]{64}$/.test(image.sha256)) fail('Invalid or overlapping image.');
    end = image.offset + Math.ceil(image.size / 4096) * 4096;
    if (end > m.flashSize) fail('Image exceeds flash bounds.');
    names.add(image.file);
  }
  for (const name of ['bootloader.bin', 'partitions.bin', 'firmware.bin']) if (!names.has(name)) fail(`Missing ${name}.`);
  let partitionEnd = 0;
  for (const p of [...m.partitions].sort((a, b) => a.offset - b.offset)) {
    if (!Number.isSafeInteger(p.offset) || !Number.isSafeInteger(p.size) || p.size <= 0 || p.offset < partitionEnd || p.offset % 4096 ||
        p.offset + p.size > m.flashSize || !Number.isInteger(p.type) || !Number.isInteger(p.subtype)) fail('Invalid partition.');
    partitionEnd = p.offset + p.size;
  }
  const app = m.images.find(i => i.file === 'firmware.bin');
  if (!m.partitions.some(p => p.type === 0 && p.offset === app.offset && p.size >= app.size)) fail('Application does not fit partition.');
  const settings = m.partitions.filter(p => p.type === 1 && p.subtype === 2);
  if (!settings.length) fail('Missing settings partition.');
  for (const p of settings) for (const i of m.images) {
    if (i.offset < p.offset + p.size && i.offset + Math.ceil(i.size / 4096) * 4096 > p.offset) fail('Image would erase settings.');
  }
  return m;
}
export async function validateImage(image, bytes, version, board = BOARD) {
  if (bytes.length !== image.size || await sha256(bytes) !== image.sha256) fail(`Size or SHA-256 mismatch: ${image.file}`);
  if (['bootloader.bin', 'firmware.bin'].includes(image.file) &&
      (bytes.length < 24 || bytes[0] !== 0xe9 || new DataView(bytes.buffer, bytes.byteOffset).getUint16(12, true) !== 9)) fail('Image is not ESP32-S3 firmware.');
  if (image.file === 'firmware.bin' && version !== undefined) {
    const field = offset => new TextDecoder().decode(bytes.subarray(offset, offset + 32)).split('\0')[0];
    if (bytes.length < 112 || new DataView(bytes.buffer, bytes.byteOffset).getUint32(32, true) !== 0xabcd5432 ||
        field(48) !== version || field(80) !== (board === TBEAM ? 'ClikkaTBeam' : 'UberClicker')) fail('Application descriptor version/project mismatch.');
  }
  return bytes;
}
export function checkDevice(chip, flashSize, board = BOARD) {
  const expected = board === TBEAM ? '8MB' : '4MB';
  if (chip !== 'ESP32-S3' || flashSize !== expected) fail(`Detected chip/flash is incompatible. Expected ESP32-S3 with exactly ${expected}.`);
}
export async function verifyLocalRelease(selectedFiles, board = BOARD) {
  const files = new Map();
  for (const file of selectedFiles) {
    if (files.has(file.name)) fail(`Duplicate local file: ${file.name}`);
    files.set(file.name, file);
  }
  async function read(name, limit) {
    const file = files.get(name);
    if (!file) fail(`Select ${name} from the local firmware build.`);
    if (file.size > limit) fail(`Local file exceeds maximum size: ${name}`);
    return new Uint8Array(await file.arrayBuffer());
  }
  const manifest = validateManifest(JSON.parse(new TextDecoder().decode(await read('manifest.json', 65536))), {local: true, board});
  if (!['tx', 'rx'].includes(manifest.firmwareRole)) fail('Select a local TX or RX firmware build.');
  const verified = [];
  for (const image of manifest.images) {
    if (files.get(image.file)?.size !== image.size) fail(`Missing or incorrect size: ${image.file}`);
    verified.push({ data: await validateImage(image, await read(image.file, manifest.flashSize), manifest.version, board), address: image.offset });
  }
  // Ensure the selected partition table describes the same settings and application layout.
  const table = verified[manifest.images.findIndex(image => image.file === 'partitions.bin')];
  if (table.address !== 0x8000) fail('Unexpected partition table address.');
  const view = new DataView(table.data.buffer, table.data.byteOffset, table.data.byteLength);
  let index = 0;
  for (let position = 0; position + 32 <= view.byteLength && view.getUint16(position, true) === 0x50aa; position += 32) {
    const p = manifest.partitions[index++];
    if (!p || p.type !== view.getUint8(position + 2) || p.subtype !== view.getUint8(position + 3) ||
        p.offset !== view.getUint32(position + 4, true) || p.size !== view.getUint32(position + 8, true)) fail('Local partition table differs from manifest.');
  }
  if (index !== manifest.partitions.length) fail('Local partition table differs from manifest.');
  return { manifest, files: verified };
}
export async function verifyRelease(entry, fetchBytes, board = BOARD) {
  if ((entry?.board ?? BOARD) !== board || (board === TBEAM && entry?.firmwareRole !== 'rx')) fail('Firmware board or role mismatch.');
  if (!entry || !VERSION.test(entry.version) || entry.channel !== 'prerelease') fail('Invalid release index entry.');
  const fixed = ['tx', 'rx'].includes(entry.firmwareRole);
  const mirroredRole = fixed && entry.packageSha256 === undefined;
  const base = `releases/${entry.version}/${mirroredRole ? entry.firmwareRole + '/' : ''}`;
  let manifest, packageImages;
  if (fixed && !mirroredRole) {
    if (!/^[0-9a-f]{64}$/.test(entry.packageSha256)) fail('Invalid package hash.');
    // The native bridge verifies the archive hash before extracting these bytes.
    const archive = board === TBEAM ? 'tbeam-supreme-rx.zip' : `thinknode-m5-${entry.firmwareRole}.zip`;
    const raw = await fetchBytes(base + archive, entry.packageSha256);
    const bundle = JSON.parse(new TextDecoder().decode(raw));
    manifest = validateManifest(bundle.manifest, {board});
    packageImages = bundle.images;
  } else {
    if (!/^[0-9a-f]{64}$/.test(entry.manifestSha256)) fail('Invalid release index entry.');
    const raw = await fetchBytes(base + 'manifest.json');
    if (await sha256(raw) !== entry.manifestSha256) fail('Manifest SHA-256 mismatch.');
    manifest = validateManifest(JSON.parse(new TextDecoder().decode(raw)), {board});
  }
  if (fixed && manifest.firmwareRole !== entry.firmwareRole) fail('Firmware role mismatch.');
  if (manifest.version !== entry.version) fail('Release version mismatch.');
  const files = [];
  for (const image of manifest.images) files.push({ data: await validateImage(image, packageImages ? new Uint8Array(packageImages[image.file] ?? []) : await fetchBytes(base + image.file), manifest.version, board), address: image.offset });
  return { manifest, files };
}
