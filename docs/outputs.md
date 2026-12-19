# Standalone outputs

Implemented in the experimental M5 firmware, compile/host checked. BLE HID/MIDI
and Wi-Fi device behavior require physical acceptance before stable release.
Configure each profile’s **Previous button click** and **Next button click** action
lists. Each event can contain up to eight actions: LoRa TX, keyboard, USB to Companion, BLE MIDI,
OSC, UDP, TCP, ProPresenter or Cloud TX. Add the same network type multiple
times for independent destinations. Enable, duplicate or remove actions
in the app. RX runs these lists for all paired transmitters on its radio preset. Its buttons browse signal strength.
LoRa TX broadcasts only from a transmitter with a [group key](user-guide.md#pair-a-lora-group). Remove or disable it for local-only clicks.

All routes stop during physical pairing, configuration editing and device menus.
Connecting USB and reading settings leaves the BLE keyboard connected and output
active; Apply/Cancel resumes output after a settings edit.
The device tries LoRa first, then keyboard and MIDI, then Wi-Fi and Cloud.
It visits actions in list order within each group. If an output is busy, the
others proceed immediately. Completion order can differ from submission order.
A mixture of success and failure reports Unknown.

A new click can start immediately. It replaces any actions still waiting for
dispatch. Workers use the original click time and may finish work already
submitted. Late results cannot change the new click’s status. The firmware
allows 80 ms for local sockets, 100 ms to start a keyboard or MIDI report and
150 ms overall, including Cloud acknowledgements and waiting for a busy radio.
A transmission already on air continues. Use Balanced for rapid LoRa clicks.
Long Range can occupy the radio for more than 200 ms, during which other
outputs remain available. No cue is retried after a reconnect. Pause and
profile changes cancel outstanding work on all routes.

Each network action owns its host and port; there are at most 4 profiles. Total
settings and secrets must also fit the existing 8192-byte storage/message limit. Device names are 1..24 UTF-8 bytes, hostname/IPv4
at most 63 ASCII letters/digits/dots/hyphens, and port 1..65535. IPv6 literals and
URL schemes are not accepted. The config service validates complete settings;
codecs enforce wire payload bounds again at submission.

## USB to Companion

Choose **Send using → USB to Companion** on a supported keyboard action. This sends one serial cue carrying the original TX identity and press key. Enabling it disables direct keyboard output for that button. T-Beam Supreme uses USB HID for direct keyboard actions. The M5 uses BLE for direct keyboard actions and its CH340 for serial.

See [channel input, deduplication and log exports](redundant-clicks.md) for setup.

## Cloud TX

Add **Cloud TX** to an event to save the fixed root URL
`https://api.clikka.org`. Actions store this as type `cloud`, host
`api.clikka.org` and port `443`; HTTPS is implicit for this output.
Cloud TX uses a persistent certificate-verified WebSocket to a private relay room.
Add Cloud TX actions and save Wi-Fi, then enter the clicker's displayed pairing
code in **Cloud → Cue Remote → Add** and select its channels. In Companion, open
a channel's modal, configure its mappings and enable output. Older transmitters
can use the manual clicker code shown when creating a channel.
The sender token is write-only over USB, persists with the atomic configuration
record, and is cleared by removing the connection or factory reset. It is never
returned in status or readable settings. The companion maps Previous/Next to
configured cue outputs; the TX sends button events through the cloud.

Cloud work runs in its own task. Offline, stale and busy cues are rejected; a cue
is never resent after reconnect. A companion acknowledgement reports Submitted
when the local OS/network API accepted the output, not that the target application
acted. A lost acknowledgement is Unknown and must not trigger a retry. TX needs
NTP once for TLS certificate validation. See [Cloud setup and protocol](cloud.md).

## ProPresenter direct

Add a **ProPresenter** action to the TX's Previous and Next button lists, enter
the ProPresenter computer's LAN IP address or resolvable hostname and its API
port (default 50001), then save the TX's Wi-Fi network and apply settings.
In ProPresenter, enable Network in Settings and verify the API port. The TX
sends each button's corresponding HTTP trigger directly over Wi-Fi using the
[ProPresenter API](https://openapi.propresenter.com/). Clikka Cloud and Companion
may be closed. A successful HTTP response confirms API acceptance. Missing or
uncertain responses are never retried.

These direct actions control the active playlist or library. Companion's
transmitter-specific presentation assignments apply only to cues handled by
Companion.

## BLE keyboard

Output `ble_keyboard` sends an 8-byte standard keyboard report containing modifier
bits and one HID usage, then a zero report after at least 30 ms. Keys 0..101 and
modifiers 0..255 match the configuration schema. Default Previous/Next are Left
Arrow (80) and Right Arrow (79). This is BLE HID, not USB HID through CH340.

Open **Bluetooth pairing** on the device, select its displayed name (such as
`Clikka RX: John Board`) in the host OS, and enter the six-digit passkey. Exit setup before testing clicks. One BLE output-host connection is supported at a time.
Configuration uses USB serial only and can run while the output host stays connected. A connected,
MITM-authenticated, encrypted, subscribed host and successful initial release are required. After
disconnect, the next connection receives zero reports before it can accept a
new press. Failed release remains pending and blocks another key. Success means
the BLE stack accepted the notification, not that PowerPoint or another app acted.
An old Just Works bond must be forgotten/re-paired through physical setup.

## BLE MIDI

Output `ble_midi` exposes MIDI service
`03b80e5a-ede8-4b33-a751-6ce34ec4c700` and characteristic
`7772e5db-3868-4112-a1a9-f2669d106bf3` on the same BLE server. Open **Bluetooth pairing**, pair, then connect using the host's BLE MIDI tool and subscribe to notifications.
Its UUID is included in the active BLE scan response so MIDI service-filtered
host discovery can find it. MIDI OS support/routing still needs host-specific
physical validation.

Each notification contains a BLE MIDI header/timestamp followed by one complete
MIDI message. Timestamp is the low 13 bits of device milliseconds. Configuration
channel 1..16 maps to wire channel 0..15. Number and value are 0..127:

| Type | Press | Release |
| --- | --- | --- |
| `note` | Note On, number, value | Note Off, same channel/number, velocity 0 after ≥30 ms |
| `cc` | Control Change, number, value | No synthetic reset; controller retains value |
| `program` | Program Change, number (zero based) | None; value field ignored |

Example: type `note`, channel 1, number 60, value 100 sends `90 3c 64`, then
`80 3c 00`. Type `cc`, channel 2, number 64, value 127 sends `b1 40 7f`.
Type `program`, channel 3, number 12 sends `c2 0c`. Reconnect/pause requests CC123
All Notes Off on all 16 channels and blocks new MIDI until successful. A lost
note release is retried as a release only. A reconnect never repeats Note On.
BLE MIDI is the selected MIDI transport; USB MIDI and RTP-MIDI are unavailable.
The packet format follows [Silicon Labs' BLE MIDI description](https://docs.silabs.com/bluetooth/2.13/bluetooth-code-examples-applications/midi-over-ble).

## OSC over UDP

Output `osc_udp` sends one OSC message to its own host/port: mapping `osc` address
and exactly one big-endian signed int32 argument, drawn from mapping `midi.value`
(current configuration range 0..127). OSC strings are NUL terminated and padded
to 4 bytes; type tag is `,i`. Address must start `/`, be 1..64 bytes, and contain
only ASCII letters/digits, `/`, `_` or `-`. There are no bundles or float/string
arguments in protocol 1.

For `/next`, value 100, the exact 16-byte datagram is:

```
2f 6e 65 78 74 00 00 00 2c 69 00 00 00 00 00 64
```

## Raw UDP / TCP

Output `udp` sends the mapping `payload` as one datagram, without a terminator.
Output `tcp` opens a connection for one cue, writes UTF-8 payload plus exactly one
LF byte, and closes it. The receiver must frame by LF and accumulate partial TCP
reads. TCP payloads containing CR or LF are rejected to prevent ambiguous frames.
Payloads are 1..128 UTF-8 bytes for sending; empty messages or TCP line breaks
can be stored but their raw-output actions are rejected at execution. There is no request/reply protocol,
automatic reconnect resend, credential, TLS, or destination authentication on
these output routes. Use a trusted local network.

For payload `next`, UDP bytes are `6e 65 78 74`; TCP bytes are
`6e 65 78 74 0a`. DNS resolves every enabled destination in the active profile in a separate background task; cues are rejected while
the hostname is unresolved. Numeric IPv4 avoids DNS. A worker polls a separate nonblocking
socket for each destination. Connect, write and HTTP response share the 80 ms
budget. The worker checks Wi-Fi, setup state, configuration and expiry before
writing. It attempts one write and never retries a partial write. A successful
socket send is shown as Sent, not Delivered. A partial/uncertain write is
Unknown and must not be retried automatically.

Example receiver on a computer reachable from the M5 (substitute that computer's
LAN address in the profile, port 8000):

```python
# UDP / OSC: print the exact received datagram.
import socket
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
s.bind(('0.0.0.0', 8000))
while True:
    data, peer = s.recvfrom(512)
    print(peer, data, data.hex())
```

```python
# Raw TCP: accumulate bytes until LF; accept a fresh connection per cue.
import socket
with socket.socket() as s:
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(('0.0.0.0', 8000)); s.listen()
    while True:
        c, peer = s.accept()
        with c:
            data = b''
            while b'\n' not in data and len(data) <= 128:
                part = c.recv(129 - len(data))
                if not part: break
                data += part
            print(peer, data)
```

`python3 firmware/tests/run_host.py` runs actual loopback listeners against the
same production codecs and socket transport for all three network formats,
including cancellation after connect and a refused connection. These tests establish
encoding and framing, not ESP32 Wi-Fi/RF performance or destination application
behavior. Physical tests must also cover disconnect during a note/key, MIDI
routing, failed Wi-Fi join, TCP reset/partial write and rapid input during display
refresh. Configuration/recovery details are in the shared configuration protocol.
