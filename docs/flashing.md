# Firmware installation and recovery

The [Clikka Desktop installer](https://clikka.org/#downloads) accepts published
experimental ThinkNode M5 and T-Beam Supreme SX1262 releases and local build files.
Stable firmware is unavailable pending device UI review and physical hardware
acceptance. CI and serial mocks do not establish
a successful hardware flash. Do not flash a connected device without its owner's
approval.

## Clikka Desktop installation

Select your device in **Devices**. On an M5 you can open **Flash** immediately,
even while Clikka Desktop is reading settings or the M5 is running Meshtastic.
Choosing **Flash** cancels the pending configuration read. On an M5, choose
**TX** or **RX**. On a T-Beam Supreme, Clikka Desktop selects **RX** automatically.
Leave the receiver connected while it switches USB ports for installation.
The firmware dropdown defaults to the latest version for that board and role.

Leave **Erase** unchecked to keep settings. Checking it removes settings, Wi-Fi
credentials and pairings when you flash. Choose **Flash** to verify the release,
check the chip and partition layout, install the firmware and verify the write.
Keep the cable connected until verification finishes.

Clikka Desktop verifies the published TX/RX archive against GitHub’s SHA-256 digest
before extracting its manifest and images. Clikka Desktop checks the role, version and image
hashes before writing. Preserve mode requires a matching partition layout.
TX/RX firmware keeps its role after a factory reset.

To install a local build in Clikka Desktop, open **Flash → Load local firmware** and
select `manifest.json` and every `.bin` image from a local build directory produced
by `scripts/package-release.py`. Clikka Desktop verifies the images, role and partition
layout and offers the local build in the version dropdown. Leave **Erase** unchecked
to preserve settings. Local builds work without a published GitHub release.
To include a verified M5 TX package in a local Clikka Desktop build, set
`CLIKKA_LOCAL_TX_DIR` to the absolute path of that package when running the
Clikka Desktop build. Its version appears under **TX** as a local build.

## Flash locally as TX or RX

From the repository root, with PlatformIO installed and the intended device
connected by USB:

```sh
./flash.sh tx
./flash.sh rx
```

Each command builds and uploads firmware with that role fixed. RX stays RX after
reboots and factory resets, including when previously saved settings said TX.
The app displays the firmware-selected role and disables changing it. To choose
a specific device, pass its serial port, for example
`./flash.sh rx /dev/cu.wchusbserial210`.

By default the script preserves NVS, including profile names, ownership, Wi-Fi
and compatible pair settings. To start fresh, run `./flash.sh rx --erase` (or
`./flash.sh tx --erase`). The optional serial port can go before or after `--erase`.
This builds first, then erases all flash and uploads firmware. It deletes all
saved settings, including profiles, ownership, Wi-Fi credentials and pair keys.
The fresh device name defaults to the last four hex digits of its Bluetooth MAC.
The selected role is saved atomically with a new settings revision on first boot
when it differs from the stored role. A failed save keeps configuration locked.
Converting a Tx with multiple receivers to Rx requires reducing it to one
relationship first; incompatible saved topology
locks configuration for recovery instead of deleting relationships or loading an
older record. These commands use the current OTA partition layout; an older
single-slot installation needs the explicit migration described below first.
The original `thinknode_m5` environment remains app-configurable.

## LoRa band selection

Use firmware and Clikka Desktop builds with the [LoRa band selector](user-guide.md#choose-a-lora-band)
for EU868 devices. Existing settings default to the original 917 MHz channel.
Older firmware cannot read settings containing the new EU868 field. Avoid
downgrading a configured EU868 device to a build without band selection.

## Upgrading to authenticated LoRa

Use USB to upgrade both ends from radio v1 to v2. OTA requires a matching
radio version. Current manifests use settings schema 4, configuration protocol 2
and radio protocol 2. [Pair directly on the devices](user-guide.md#pair-a-lora-group)
after flashing. A settings-preserving upgrade retains profiles but cannot
create a shared key. After a full flash erase, rotate the key on all devices.

## Preserving settings

Preserve mode checks that image erase sectors avoid NVS. It preserves existing
settings bytes only when the release layout permits; it is not a backup or a
promise that future schema migrations preserve every setting. The current settings
schema is recorded in each release manifest. The installer never retries a write or silently switches to erase.
V2 firmware migrates supported schema-1 records in memory, retaining ownership,
Wi-Fi and the existing single-peer key; the next Apply commits schema 2 atomically.
The manifest separates settings schema 2, logical configuration protocol 2, BLE
framing 1, cue radio 1 and encrypted receiver-management radio 2. Unknown schemas
must not be treated as a settings-preserving upgrade.

## Opt-in Wi-Fi OTA updates

After installing an OTA-capable release by USB, configure Wi-Fi through Clikka Desktop.

- **ThinkNode M5 (TX or RX):** press both buttons to open the menu, choose
  **Check for updates**, then use B1 Check. If a compatible version is offered,
  B1 Install confirms it. B2 exits before installation.
- **T-Beam Supreme (RX):** hold BOOT for six seconds on the home screen to
  open Firmware update. Tap to Check or Retry; hold to exit. When an update
  is available, hold BOOT for one second to Install or tap to exit.
- In Clikka Desktop, **Devices → Configuration → Check for firmware updates** opens
  either device’s screen using the local USB serial request after edits
  and radio operations finish. The **Flash** tab installs firmware over USB on
  both boards.

Opening the screen enables OTA for that session. Checking makes a network
request without writing flash. The newest compatible published experimental
release is offered; selecting a different version can include a manual downgrade.
The installed version appears before checking. Low battery blocks installation.
Keep reliable power connected. Cues pause throughout the session and controls
are locked during checking, installation and restart.

**One-time USB migration:** previous single-slot firmware requires the two-slot
layout in `firmware/partitions.csv`. NVS starts at 0x9000, OTA data at 0xe000,
and the two 0x1f0000-byte app slots at 0x10000 and 0x200000. Use an explicit
erase/reinstall when the layout changes, then configure Wi-Fi and pair again.
For a T-Beam without identifiable Clikka firmware, use the published
`tbeam-supreme-rx.zip` package with its own manifest and flash images, or build and
upload with `pio run -d firmware -e tbeam_supreme_sx1262_rx -t upload` over USB.
Clikka Desktop verifies the T-Beam board ID before enabling installation. Subsequent OTA
updates write the inactive app slot, preserving settings and bonds.

GitHub Actions publishes the configurable M5, fixed TX and RX M5, and T-Beam RX
packages. The `firmware-ota` release carries independent manifests at
`ota.json`, `ota-tx.json`, `ota-rx.json`, and `ota-tbeam.json`.
Clikka's website Worker serves these at `/flash/releases/` and proxies the exact
versioned firmware images over HTTPS. The legacy Pages mirror verifies the
same releases. Fixed-role devices select their corresponding role feed;
older M5 builds that predate role-specific feeds need the matching fixed-role
build installed over USB to opt into that behavior. Schema, radio or partition
changes require USB migration.

The device requires verified HTTPS at `https://clikka.org`, checks certificates
against the bundled CA store, and synchronizes its clock before certificate checks.
Redirects and insecure HTTP are refused. It verifies manifest board, chip, flash,
firmware role, settings/config/radio versions and the exact partition layout, then checks image
size, SHA-256, ESP image validity and embedded Clikka version/project before
selecting the new boot slot. GitHub release and website publishing access is the trust boundary;
there is no separate offline firmware-signing key.

The previous slot remains selected on download/hash/validation failure. Arduino's
early OTA confirmation is deferred until board, BLE/config/reset-journal and
configured radio initialization finish; a pending image that fails those checks
requests rollback. This is a startup check, not complete runtime health validation.
Power-loss recovery, actual bootloader rollback, available heap while BLE/TLS run,
and physical installation still require the hardware acceptance checklist. HTTPS
certificate issuance and a published compatible release must be available before
live OTA can succeed; TLS verification is never bypassed to work around hosting.

## Recovery and command-line installation

If discovery fails, use a known data cable, close other serial clients and check
OS CH340 support. Reconnect/power-cycle if a cancelled connection leaves the device
in its bootloader. For an interrupted write, reconnect in download/bootloader mode
using the manufacturer's instructions, then reinstall. Do not infer an application
failure solely from slow e-paper refresh. A hash/readback error is a failed install.

For the configurable M5, download the manifest, SHA256SUMS and the four
images named in that manifest from one [GitHub release](https://github.com/Baralabite/uberclicker/releases).
For fixed M5 roles or T-Beam, use the matching ZIP and its own manifest and
checksums. Keep images from the same package and use its build-derived offsets. After checking SHA256SUMS, use pinned
Espressif esptool (Python package `esptool==5.1.0`):

```sh
python3 -m pip install esptool==5.1.0
python3 -m esptool --chip esp32s3 --port YOUR_SERIAL_PORT --baud 115200 flash-id
```

Confirm ESP32-S3 and the flash size specified by the package (4 MB M5 or 8 MB T-Beam).
The following prints a write command from the manifest
without running it. Inspect it before deliberate use; this command does not erase
all flash, so use it only with an independently confirmed matching partition table.
For an intentional full replacement, `erase-flash` is a separate destructive step
requiring the device owner's approval.

```sh
python3 - <<'PY'
import hashlib, json, shlex
from pathlib import Path
m = json.loads(Path('manifest.json').read_text())
expected_flash = {'thinknode_m5': 4194304, 'tbeam_supreme_sx1262': 8388608}
assert m['chip'] == 'esp32s3' and m['flashSize'] == expected_flash[m['board']]
command = ['python3', '-m', 'esptool', '--chip', 'esp32s3', '--port', 'YOUR_SERIAL_PORT', '--baud', '115200', 'write-flash']
for image in m['images']:
    data = Path(image['file']).read_bytes()
    assert len(data) == image['size'] and hashlib.sha256(data).hexdigest() == image['sha256']
    command += [hex(image['offset']), image['file']]
print(shlex.join(command))
PY
```

## Release pipeline

Pull requests, main pushes and manual runs build four PlatformIO variants:
configurable M5, fixed TX M5, fixed RX M5 and T-Beam Supreme RX. Package, host and flasher checks must pass
before downloadable artifacts are retained. Main pushes and manual runs on main
publish a GitHub prerelease tagged `v0.1.0-ci.<run-number>.<run-attempt>`; attempts
use distinct versions to avoid replacing published bytes. An explicit semantic
prerelease tag such as `v0.1.0-experimental.1` also builds and publishes a release.
Pull requests never publish releases. Assets are uploaded to a draft before it
becomes public. The top-level manifest/images are configurable M5 firmware; fixed M5 TX/RX and
T-Beam RX packages are separate ZIP assets with their own manifests and source.
The version excluding `v` must fit the 31-character ESP application descriptor. Plain
stable tags are rejected until hardware acceptance and a reviewed promotion change.
Firmware 1.0.0 is an experimental prerelease. Install it over USB using Clikka Desktop
1.0.0. Earlier firmware expects a prerelease suffix in OTA version strings.
The manifest records board/chip/flash, source commit, firmware/settings/config/radio
versions, exact offsets from PlatformIO's actual uploader environment, and image
sizes/SHA-256. No factory image with hidden erase behavior is supplied.

Pages reconstructs a same-origin mirror from every published prerelease, checks
each downloaded image, rejects changed bytes at an existing version path, and
records the manifest hash in `flash/releases/index.json`. All prior published
versions remain selectable. GitHub release download CORS is not assumed. Build failure blocks release; mirror failure blocks legacy deployment. Clikka Desktop can use
M5 releases when published. The production website Worker proxies the published OTA
feeds and versioned app images after its initial deployment; later firmware releases
update the release assets automatically.

Local checks (no device access):

```sh
npm ci --prefix app
python3 scripts/tests/test-package-release.py
python3 firmware/tests/ota/run.py
node --test website/flash.test.mjs scripts/tests/mirror-releases.test.mjs
python3 scripts/package-release.py --version 0.1.0-local.1 --allow-dirty --output /tmp/clikka-candidate
```

The build script uses a fresh temporary build directory and configuration
to embed the candidate version, leaving the developer's PlatformIO file unchanged.
It does not upload. The existing source reference remains outside the public build.
Local dirty builds carry `sourceDirty: true` and cannot enter the published mirror.

## Third-party attribution

The browser bundles [Espressif esptool-js 0.7.0](https://github.com/espressif/esptool-js)
under Apache-2.0, with its license in `website/dist/flash/vendor/`. Its bundled
pako 2.1.0 carries MIT/Zlib attribution. Clikka remains MIT licensed; third-party
licenses retain their own terms. No manufacturer's firmware or private credentials
are redistributed.

The linked firmware includes GPLv3 GxEPD2 and ships under GPLv3 terms with a
corresponding-source archive. Clikka's own source retains MIT permissions.
See [dependency notices](dependencies.md) and the source/license assets in each release.
