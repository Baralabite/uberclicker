# Firmware installation and recovery

The [Clikka Companion installer](https://clikka.org/#downloads) accepts published
experimental ThinkNode M5 releases and local TX/RX build files. Stable firmware is unavailable pending device
UI review and physical hardware acceptance. CI and serial mocks do not establish
a successful hardware flash. Do not flash a connected device without its owner's
approval.

## Clikka Companion installation

Select the clicker in **Devices**. Companion opens its USB connection and reads
its configuration. Open **Flash** and choose **TX** or **RX**. The device’s
current role is selected when available. The firmware dropdown defaults to the
highest available version for that role and also lists older versions.

Leave **Erase** unchecked to keep settings. Checking it removes settings, Wi-Fi
credentials and pairings when you flash. Choose **Flash** to verify the release,
check the chip and partition layout, install the firmware and verify the write.
Keep the cable connected until verification finishes.

Companion verifies the published TX/RX archive against GitHub’s SHA-256 digest
before extracting its manifest and images. Companion checks the role, version and image
hashes before writing. Preserve mode requires a matching partition layout.
TX/RX firmware keeps its role after a factory reset.

To install a local build in Companion, open **Flash → Load local firmware** and
select `manifest.json` and every `.bin` image from a local build directory produced
by `scripts/package-release.py`. Companion verifies the images, role and partition
layout and offers the local build in the version dropdown. Leave **Erase** unchecked
to preserve settings. Local builds work without a published GitHub release.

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

After installing an OTA-capable release by USB, configure Wi-Fi through the app.
Companion’s device configuration page does not start OTA sessions. Use **Devices → Flash**
for installation over USB. For clients using the serial protocol, the `updates`
request opens the clicker’s OTA screen after any edit has finished. Press
**B1 Check** on the clicker to contact the update feed. Opening this screen enables
OTA for that session only;
B2 or both buttons exit and disable it. There are no background checks, automatic
installs, open upload ports, or app-triggered firmware writes.

The screen offers the newest published compatible **experimental** release after
its GitHub Pages mirror deploys. Review the version and press **B1 Install** to
confirm; B2 exits without installing. A different version can be older than the
installed version: this is a deliberate manual choice, not a version upgrade
policy. The installed version is shown before checking. A low battery reading
blocks installation; keep reliable power connected throughout. During checking,
installation and restart, buttons cannot dismiss the session and cues remain
paused. Errors return to a retry/exit screen. Configure Wi-Fi first if disconnected;
retry clock synchronization if the network blocks NTP.

**One-time USB migration:** earlier `huge_app.csv` installations have one large app
slot. OTA needs `firmware/partitions.csv`: NVS at 0x9000, OTA data at 0xe000, and
app slots at 0x10000 and 0x200000, each 0x1f0000 bytes. The installer's preserve mode
intentionally refuses this layout change. Use its explicit full-erase installation
flow once, then claim, configure Wi-Fi and pair devices again. Future OTA writes
only the inactive app slot, preserving settings and bonds. It never changes the
bootloader or partition table; schema/protocol/layout changes need USB migration.

GitHub Releases hosts the source and binaries. The existing Pages workflow verifies
the published assets, mirrors them under `flash/releases/<version>/`, and writes
`flash/releases/ota.json` as the newest compatible release manifest. Legacy
single-slot releases stay available in the USB installer but cannot enter the OTA
feed. No compatible release produces an empty feed, not sample firmware. Publishing
an explicit prerelease tag runs this pipeline; CI artifacts alone are not OTA offers.

The device requires verified HTTPS at `https://clikka.org`, checks certificates
against the bundled CA store, and synchronizes its clock before certificate checks.
Redirects and insecure HTTP are refused. It verifies manifest board, chip, flash,
settings/config/radio versions and the exact partition layout, then checks image
size, SHA-256, ESP image validity and embedded Clikka version/project before
selecting the new boot slot. GitHub/Pages publishing access is the trust boundary;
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

Download the manifest, SHA256SUMS and **all** `.bin` assets from one
[GitHub release](https://github.com/Baralabite/uberclicker/releases). Never mix
versions or copy generic ESP32 offsets. After checking SHA256SUMS, use pinned
Espressif esptool (Python package `esptool==5.1.0`):

```sh
python3 -m pip install esptool==5.1.0
python3 -m esptool --chip esp32s3 --port YOUR_CH340_PORT --baud 115200 flash-id
```

Confirm ESP32-S3 and 4 MB. The following prints a write command from the manifest
without running it. Inspect it before deliberate use; this command does not erase
all flash, so use it only with an independently confirmed matching partition table.
For an intentional full replacement, `erase-flash` is a separate destructive step
requiring the device owner's approval.

```sh
python3 - <<'PY'
import hashlib, json, shlex
from pathlib import Path
m = json.loads(Path('manifest.json').read_text())
assert m['board'] == 'thinknode_m5' and m['chip'] == 'esp32s3' and m['flashSize'] == 4194304
command = ['python3', '-m', 'esptool', '--chip', 'esp32s3', '--port', 'YOUR_CH340_PORT', '--baud', '115200', 'write-flash']
for image in m['images']:
    data = Path(image['file']).read_bytes()
    assert len(data) == image['size'] and hashlib.sha256(data).hexdigest() == image['sha256']
    command += [hex(image['offset']), image['file']]
print(shlex.join(command))
PY
```

## Release pipeline

Pull requests, main pushes and manual runs build all three PlatformIO variants:
configurable, fixed TX and fixed RX. Package, host and flasher checks must pass
before downloadable artifacts are retained. Main pushes and manual runs on main
publish a GitHub prerelease tagged `v0.1.0-ci.<run-number>.<run-attempt>`; attempts
use distinct versions to avoid replacing published bytes. An explicit semantic
prerelease tag such as `v0.1.0-experimental.1` also builds and publishes a release.
Pull requests never publish releases. Assets are uploaded to a draft before it
becomes public. The top-level manifest/images are configurable firmware; TX/RX
packages are separate ZIP assets with their own manifests and source.
The version excluding `v` must fit the 31-character ESP application descriptor. Plain
stable tags are rejected until hardware acceptance and a reviewed promotion change.
The manifest records board/chip/flash, source commit, firmware/settings/config/radio
versions, exact offsets from PlatformIO's actual uploader environment, and image
sizes/SHA-256. No factory image with hidden erase behavior is supplied.

Pages reconstructs a same-origin mirror from every published prerelease, checks
each downloaded image, rejects changed bytes at an existing version path, and
records the manifest hash in `flash/releases/index.json`. All prior published
versions remain selectable. GitHub release download CORS is not assumed. Build
failure blocks release; mirror failure blocks deployment. Companion can use a release as soon as it is published. Browser/OTA availability
depends on deploying the mirror: the existing Pages workflow does this for legacy
hosting, while the live Cloudflare website currently requires a separate deployment.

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
