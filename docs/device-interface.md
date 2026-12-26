> See the [current pairing instructions](user-guide.md#pair-a-lora-group). LoRa pairing is the only two-way radio operation. Clicks remain one-way. General configuration uses USB serial. Bluetooth is reserved for keyboard and MIDI output. Earlier BLE configuration and remote administration sections below are historical.

# Minimal device interface

The status bar shows the device name instead of the device/output type
label, beside mode icons and voltage-estimated battery percentage. LoRa uses cellular bars:
A paired TX shows full bars. RX uses the highlighted transmitter’s measured RSSI.
An unpaired M5 keeps its normal home screen with empty signal bars. On TX,
**Radio status** shows **LoRa unpaired**. Choose [**LoRa pairing**](user-guide.md#pair-a-lora-group)
from the menu when you want to use the radio.
Bluetooth, Wi-Fi, keyboard, MIDI, OSC, UDP and TCP have distinct icons; disconnected
Wi-Fi is slashed. Unknown battery readings show **--%**.
TX home centres the device name in its body too. Names wrap at spaces and scale to fill the available width and height. Button instructions
are hidden. With one recent TX, RX home shows a bold **Receiving:** heading above its device
name, scaled to fill the remaining space, with Last Seen beneath it. The list includes saved transmitters even when offline. A short TX ID appears
until the receiver hears the name. Fresh entries show Last Seen. Offline entries
show **Saved** or **Waiting for TX**.
[Open the review](../device-preview.html).

![Actual minimal TX renderer examples](../designs/firmware/tx-review-sheet.png)

These are exact 200×200 firmware framebuffer renders with demonstration values,
not hardware measurements. Rows show all fresh / partial offline, unknown / menu,
and mixed receiver status / a later page. The browser labels its data as fixtures.
**Minimal TX** is implemented; **Count first** and **Larger count** are review
variations using the same bitmap pixels. Earlier action-first proposals remain
[archived](../designs/device-interface-proposals.html) and do not describe this UI.

## Signal and count semantics

Core supplies configured receiver membership and `radio_health::Observation` data
through `Snapshot.receivers[8]`. `receiverRosterKnown` means the list came from
committed settings. `linkMonitoringAvailable` means the radio monitor is available.
No UI timer, cue send, cached acknowledgement or unauthenticated RSSI can create a
connected receiver. Defaults are unknown.

A receiver counts as connected only if it is paired, has a nonempty unique ID,
and core marks it **Connected and fresh**. Unpaired slots, duplicate IDs and stale
Connected samples are excluded. Core only refreshes observations on accepted
fresh authenticated radio traffic/probe responses. `radio_health.h` owns its
elapsed-time policy and rollover-safe checks. Probe spacing depends on actual
packet airtime; freshness allows a complete round across paired receivers.
An explicit missed probe or expired observation is Offline; an initial receiver
without a response or completed probe is Unknown.

Connected means recently confirmed by authenticated radio traffic within that
window. It is not a continuous socket, a guarantee that the next cue arrives,
or proof of application effect. Offline means not recently confirmed; it does
not prove power is off. Busy radio management or interference can also prevent a
fresh response. Actual freshness/range and probe timing require physical tests.

**AVG** is the integer arithmetic mean of RSSI dBm measured at TX from fresh,
connected paired receivers that have a valid signal sample. The renderer accepts
reported RSSI from −160 through 0 dBm, excluding missing/invalid values. It maps
the mean into four coarse bands: ≤−115, ≤−100, ≤−85, and >−85 dBm. These are display
bands, not a calibrated distance, delivery probability or range estimate. A fresh
receiver with unknown RSSI can count as connected while contributing no average.
No eligible sample shows `?`, not zero signal or a fabricated measurement.

The home shows `?/? RX` when membership is unknown, `?/N RX` when monitoring is
unavailable, and `0/0 RX` only for a known empty pairing list. Missing receivers
produce a separate inverted **N RX OFFLINE**, **N RX UNKNOWN**, or **N RX MISSING**
line. Thus an average of four bars can coexist with `2/3 RX` and `1 RX OFFLINE`.
The battery symbol is unknown/low/medium/high from core voltage bands; these bands
still need physical calibration. No charging or remaining-runtime claim is made.

## Two buttons and the TX menu

B1 is GPIO21 and B2 GPIO14, active low. At TX home, a debounced release still
requests Previous or Next, with no held repeat. The paper stays quiet: it does
not redraw a last-action message after each cue. A chord opens Menu only after
both buttons debounce and are released; raw overlap suppresses individual cues.
Buttons held at startup must first be released.

The TX menu contains exactly:

1. **LoRa pairing**
2. **Bluetooth pairing**
3. **Cloud pairing**
4. **Factory reset**
5. **Radio status**
6. **Check for updates**
7. **Backlight**

B1 moves, B2 selects, Both returns home. Menus pause cues. Radio status explains
the one-way broadcast and shows the preset to match on all devices.

Bluetooth pairing opens the output-host pairing window for Bluetooth keyboard and
MIDI. Either button requests pairing exit. Cloud pairing displays the current
eight-character code, or shows Wi-Fi and account-link status. B1 retries a pending
Cloud connection when prompted, B2 returns to Menu, and Both returns home.

RX buttons browse signal strength. Every paired TX on the same preset can
trigger actions regardless of the highlight. The RX
menu contains **LoRa pairing**, **Bluetooth pairing**, **Factory reset**, **Check for updates**, **Back** and **Backlight**.

On either M5, select **Backlight** with B2 to toggle the light. The menu shows
the current state. Both buttons return home. The device saves the setting across
restarts and defaults to off after a factory reset.

Open **LoRa pairing** on both devices. B2 confirms matching six-digit codes and B1
cancels. After both screens show **Paired**, either button exits. T-Beam RX uses
a three-second BOOT hold to start, a one-second hold to confirm and a tap to
cancel or exit. Release BOOT after each hold. On the home screen tap BOOT to
view the next TX. Pairing highlights the newest TX and preserves other
entries. When presets differ, the RX shows the preset to use on the TX. **RX list full** leaves the saved list unchanged.

## Deliberate reset and exceptional recovery

Factory reset starts on **Cancel**. B1 selects Erase, B2 arms it, then both must
remain continuously held for three seconds after debounce. Early raw release,
a short chord, an individual button or leaving confirmation cancels without
leaking a cue. The UI emits one reset request and never claims a successful wipe
merely because the hold completed. Core owns persistence, bond removal and restart.

`ConfigStatus.recoveryRequired` maps to `Snapshot.recoveryRequired`. Unsupported
or damaged settings show **Recovery / Claim/config blocked**, pause cues, and
expose only **Factory reset / Back** through Both. App authorization cannot bypass
this. The guarded reset preserves firmware while clearing local settings,
credentials, profiles, controller keys and bonds. A local reset cannot delete an
offline cloud record; no account service is required or implemented.

Clikka Desktop installs firmware over USB from **Devices → Flash**. The firmware also
supports **Check for updates** in the M5 menu and a six-second BOOT hold on
the T-Beam. A local serial request can open the same screen. Each device requires
physical check and install confirmation. Busy updates suppress ordinary controls.
USB installation and recovery remain available.

## Remote configuration and durable results

Administrator selection stays separate from `peers[activePeer]` cue routing.
Exceptional remote setup screens show the full selected receiver identity and
friendly name, plus a separate Cue RX footer. Changing the admin target never
broadcasts a cue, changes cue destination, or applies to every receiver.

![Remote receiver examples](../designs/firmware/remote-review-sheet.png)

Pending means no definitive receiver response. Apply confirmed requires a matching
authenticated successful Apply response. Rejected, unreachable, cached and unknown
states remain distinct. A missing Apply reply is unknown even if the receiver
committed; it is never automatically retried.

![Durable receipt and recovery examples](../designs/firmware/recovery-review-sheet.png)

Protocol-v2 `result {transactionId}` maps to `RemoteOperation::Result`. Core sets
`remote.resultApplied` only when a matching authenticated reply contains
`result.state == "applied"`. `ok:true` with `state:"unknown"` still shows **Apply
unknown / No matching stored receipt**. A missing, rejected or cached lookup
cannot confirm Apply. The pending screen says **No new Apply sent**. Bounded
receipt history can be evicted; absence never proves that nothing committed.

The service uses 120 seconds without fresh authenticated progress for abandoned
remote-edit recovery. Duplicates/replay must not renew it; 3600 seconds is the
absolute transfer ceiling, not an hour-long disconnect grace period. UI follows
actual service state and owns no duplicate timeout or animated estimate. Physical
reset remains available. Receipt persistence, authority, encryption, correlation,
lease cleanup and final combined acceptance belong to config/radio integration.

## Boundary, rendering and evidence

`firmware/include/device_ui.h` is the portable presentation boundary. Core copies
committed membership and actual measurements, supplies pause/setup/recovery state,
consumes actions, and honors `cuesPaused()` for local and incoming cues. UI owns no
BLE, radio lifecycle, settings cache or secrets. The authoritative settings model
remains [config.schema.json](../contracts/config.schema.json).

Core maps TX `ConfigStatus.remoteDeviceId` to the admin identity; RX uses its
authenticated controller identity. `remotePending` maps to Pending, RX remote
editing maps to `Setup::RemoteEditing`, and Result requires its separate applied
flag. `cueReceiverId` comes only from committed cue selection. Core's current
`updateSnapshot()` populates receiver rows from its peer observations; no measured
signal is inferred from the review fixtures.

The original bitmap font is 5×7 in a 6×8 cell, uppercase ASCII with explicit
ellipsis/`?` fallback. TX uses ×13 scaling; its letters occupy 143×91 pixels.
Renderer output is 5,000 row-major bytes, MSB first, 1 = black. Actual small-text
readability, orientation and optics remain physical acceptance tests.

The independent FreeRTOS display task has a length-one overwrite queue, coalesces
the latest frame, skips identical frames and starts refreshes at least 2.5 s
apart. After the initial full refresh, it compares against the displayed buffer
and partially refreshes the bounding rectangle of changed bytes on every screen.
Horizontal bounds align to the panel's 8-pixel addressing. This keeps routine
RX “Last Seen” updates within the changed text area. The reference full refresh
takes approximately 2 s. Input/radio do not wait for it. Display HSPI uses SCK38,
MOSI45, CS39, DC40, reset41, busy42, independently
of the radio. Allocation failure returns false; a retained paper image cannot
prove power or readiness.

Rebuild/check from the repository root:

```sh
python3 scripts/build-device-preview.py
python3 scripts/build-device-preview.py --check
c++ -std=c++17 -Wall -Wextra -Werror -fsanitize=undefined -Ifirmware/include \
  firmware/src/device_ui.cpp firmware/src/device_controls.cpp firmware/tests/ui/device_ui_test.cpp \
  -o /tmp/clikka-ui-test
/tmp/clikka-ui-test
```

The standard-library script compiles production UI assertions, generates 84 PBM/PNG
frames and review sheets, embeds the exact pixels into `designs/device-interface.html`
and synchronizes `device-preview.html`. It removes obsolete generated PNG/PBM files.
Keep code, authored fragment and generated preview together. Alternative header
layouts are review-only; the first variant matches firmware.

Tests cover minimal menu/navigation, paging, paired-only fresh counts/RSSI mean,
unpaired/duplicate/stale/invalid exclusion, strong average with a missing peer,
unchanged home after a cue, RX no-cue, button debounce/chord/no-repeat/startup-held,
reset cancellation/hold/rollover, pause transitions, durable receipt semantics,
remote target isolation and physical recovery. A mocked FreeRTOS/SPI/panel test
executes the production display task to check coalescing, cadence, identical-frame
skipping, partial refresh bounds, pixel erasure and allocation failures. UBSan passes; the host ASan runtime previously
stalled before test entry, so no ASan coverage is claimed.

[Hardware acceptance](hardware-validation.md) remains pending. UI preview/build
success does not validate RF freshness, RSSI calibration, BLE behavior or flashing.
