// Reconstruct the Pages mirror from immutable published GitHub release assets.
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { VERSION, sha256, validateManifest, validateImage } from '../website/dist/flash/validate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const destination = path.resolve(process.argv[2] || path.join(root, 'website/dist/flash/releases'));
const releases = JSON.parse(execFileSync('gh', ['api', '--paginate', '--slurp', 'repos/Baralabite/uberclicker/releases'], { encoding: 'utf8' })).flat();
const index = [];
const configHeader = await readFile(path.join(root, 'firmware/include/config_service.h'), 'utf8');
const radioHeader = await readFile(path.join(root, 'firmware/include/radio_broadcast.h'), 'utf8');
const radioProtocol = Number(radioHeader.match(/\bProtocolVersion\s*=\s*(\d+)/)?.[1]);
const settingsSchema = Number(configHeader.match(/kConfigSchemaVersion\s*=\s*(\d+)/)?.[1]);
const configProtocol = Number(configHeader.match(/kConfigProtocolVersion\s*=\s*(\d+)/)?.[1]);
if (radioProtocol !== 2 || ![1, 2, 4].includes(settingsSchema) || configProtocol !== (settingsSchema === 1 ? 1 : 2)) throw new Error('Review OTA client/schema compatibility before deploying');
// The USB partition CSV is also the OTA compatibility contract.
const types = { app: 0, data: 1, nvs: 2, ota: 0, ota_0: 16, ota_1: 17, coredump: 3 };
const otaPartitions = (await readFile(path.join(root, 'firmware/partitions.csv'), 'utf8')).split('\n')
  .filter(line => line.trim() && !line.trim().startsWith('#')).map(line => {
    const [, type, subtype, offset, size] = line.split(',').map(s => s.trim());
    return { type: types[type], subtype: types[subtype], offset: Number(offset), size: Number(size) };
  });
async function mirrorFile(directory, name, bytes) {
  const output = path.join(directory, name);
  let prior;
  try { prior = await readFile(output); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (prior && !prior.equals(bytes)) throw new Error(`Published bytes changed: ${output}`);
  if (!prior) await writeFile(output, bytes);
}
const otaManifests = { 'ota': {}, 'ota-tx': {}, 'ota-rx': {}, 'ota-tbeam': {} };
function offer(name, manifest) {
  const app = manifest.images.find(image => image.file === 'firmware.bin');
  if (!otaManifests[name].version && manifest.radioProtocolVersion === radioProtocol &&
      manifest.settingsSchemaVersion === settingsSchema && manifest.configProtocolVersion === configProtocol &&
      manifest.version.length <= 31 && app.offset === 0x10000 && app.size <= 0x1f0000 &&
      manifest.partitions.length === otaPartitions.length && otaPartitions.every(expected =>
        manifest.partitions.filter(p => Object.entries(expected).every(([key, value]) => p[key] === value)).length === 1)) {
    otaManifests[name] = manifest;
  }
}
await mkdir(destination, { recursive: true });
for (const release of releases.filter(r => !r.draft && r.prerelease && VERSION.test(r.tag_name.replace(/^v/, ''))).sort((a, b) => b.published_at.localeCompare(a.published_at))) {
  const version = release.tag_name.replace(/^v/, '');
  const temp = await mkdtemp(path.join(os.tmpdir(), 'uc-mirror-'));
  try {
    const download = name => execFileSync('gh', ['release', 'download', release.tag_name, '--repo', 'Baralabite/uberclicker', '--pattern', name, '--dir', temp], { stdio: 'pipe' });
    download('manifest.json');
    const raw = await readFile(path.join(temp, 'manifest.json'));
    const manifest = validateManifest(JSON.parse(raw));
    if (manifest.version !== version) throw new Error('Release tag and manifest differ');
    for (const image of manifest.images) {
      download(image.file);
      await validateImage(image, new Uint8Array(await readFile(path.join(temp, image.file))), manifest.version);
    }
    const output = path.join(destination, version);
    await mkdir(output, { recursive: true });
    for (const name of ['manifest.json', ...manifest.images.map(i => i.file)]) {
      await mirrorFile(output, name, await readFile(path.join(temp, name)));
    }
    for (const variantName of ['tx', 'rx', 'tbeam']) {
      const tbeam = variantName === 'tbeam';
      const role = tbeam ? 'rx' : variantName;
      const name = tbeam ? 'tbeam-supreme-rx.zip' : `thinknode-m5-${role}.zip`;
      const asset = release.assets?.find(asset => asset.name === name && asset.state === 'uploaded');
      if (!asset) continue;
      download(name);
      const archive = path.join(temp, name);
      if ('sha256:' + await sha256(await readFile(archive)) !== asset.digest) throw Error(`Package digest mismatch: ${name}`);
      // Only read verified manifest entries; never extract arbitrary archive paths.
      const member = file => execFileSync('unzip', ['-p', archive, file], {maxBuffer: 4194304});
      const rawRole = member('manifest.json');
      const variant = validateManifest(JSON.parse(rawRole), { board: tbeam ? "tbeam_supreme_sx1262" : "thinknode_m5" });
      if (variant.version !== version || variant.firmwareRole !== role) throw Error('Role package mismatch');
      const roleDir = path.join(output, variantName);
      await mkdir(roleDir, { recursive: true });
      for (const image of variant.images) {
        const data = member(image.file);
        await validateImage(image, data, version, variant.board);
        await mirrorFile(roleDir, image.file, data);
      }
      await mirrorFile(roleDir, 'manifest.json', rawRole);
      offer("ota-" + variantName, variant);
      if (!tbeam) index.push({ version, channel: 'prerelease', firmwareRole: role, manifestSha256: await sha256(rawRole), publishedAt: release.published_at, releaseUrl: release.html_url });
    }
    offer("ota", manifest);
    index.push({ version, channel: 'prerelease', manifestSha256: await sha256(raw), publishedAt: release.published_at, releaseUrl: release.html_url });
    console.log(`Verified exact GitHub/Pages bytes: ${version}`);
  } finally { await rm(temp, { recursive: true, force: true }); }
}
await writeFile(path.join(destination, 'index.json'), JSON.stringify({ indexVersion: 1, releases: index }, null, 2) + '\n');
for (const [name, manifest] of Object.entries(otaManifests)) {
  await writeFile(path.join(destination, name + '.json'), JSON.stringify(manifest, null, 2) + '\n');
}
console.log(`Mirrored ${index.length} published prereleases; no stable release is available before hardware acceptance.`);
