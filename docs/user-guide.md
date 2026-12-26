# Using Clikka

## Configure a device

Each TX and RX stores its own profiles, output destinations, mappings and Wi-Fi settings. Connect directly to the device you want to edit.

Connect a USB data cable and select the device in [Clikka Desktop](https://clikka.org/#downloads). Serial is trusted automatically and needs no screen code or prior physical setup. Connecting USB or reading settings leaves the BLE keyboard connected and cues running. Cues keep running while you edit and pause briefly when you apply changes. USB serial setup works while a Bluetooth keyboard/MIDI host is connected.

**Bluetooth configuration is disabled on both TX and RX.** To pair a computer for keyboard/MIDI output, press and release both buttons, select **Bluetooth pairing**, choose the device name shown on screen (for example **Clikka RX: John Board**) in the host OS, and enter the displayed passkey. Exit pairing before testing clicks. Opening serial configuration does not enable Bluetooth pairing.

Edit the device name, Wi-Fi, button actions and LoRa settings directly in **Configuration**. **Apply changes** saves your edits to the device. **Cancel** discards them. If saving times out, use **Refresh** to check the device before trying again. Both buttons open the menu. B1 moves and B2 selects.

On a ThinkNode M5, toggle **Enable backlight** in **Devices → Configuration** and select **Apply changes**. You can also open the device menu with both buttons, move to **Backlight** with B1 and toggle it with B2. The setting defaults to off and applies to every profile on that device.

A new or factory-reset device uses the last four uppercase hex digits of its Bluetooth MAC as its default device name, such as **0A8F**. Saved device names are preserved. BLE advertises **Clikka TX: John Board** or **Clikka RX: John Board**, using the device name; the default therefore advertises **Clikka TX: 0A8F** or **Clikka RX: 0A8F**. Applying a device rename updates advertising without disconnecting the output host. Legacy scan responses allow 29 UTF-8 bytes of name, so longer names are shortened without splitting a character.

## TX screen

The status bar shows the device name in place of the device/output type label, beside the mode icons and battery percentage. TX home also centres the device name in the body. Names wrap at spaces; the text scales to fill the available width and height. There are no button instructions on TX home. LoRa uses cellular bars. A configured TX shows full bars and RX shows the highlighted TX’s signal strength. Bluetooth, Wi-Fi, keyboard, MIDI, OSC waveform, UDP packet and TCP link icons identify active modes. A slashed Wi-Fi icon means disconnected. Battery percentage is an estimate from the existing voltage reading; an unavailable reading shows “--%”.

## Choose a LoRa band

Use matching radios and antennas for the clicker and every receiver. Check that
the channel and power are permitted where you will present.

1. Connect each device over USB and open **Devices → Configuration → LoRa band**.
2. Choose **868 MHz** for EU868 hardware (869.525 MHz channel) or **915 MHz**
   for 915 MHz hardware (917 MHz channel). Choose the same **LoRa preset** on each device.
3. Select **Apply changes** on each device before starting LoRa pairing. If the
   devices were already paired, keep their saved keys and wait for rediscovery.

Older firmware uses 917 MHz. If the band selector is missing, use builds of
Clikka Desktop and firmware that both support band selection. A factory reset
restores the 915 MHz setting. Set the band again before pairing EU868 radios.

**Balanced** is recommended for frequent clicks on EU868. Long range uses more
airtime. When the hourly airtime budget runs out, the radio skips transmissions
until capacity returns. Skipped clicks are never sent later.

## Pair a LoRa group

You can use configured direct outputs without pairing LoRa. When you need to send clicks to a receiver, open **LoRa pairing** from the M5 menu.

### Pair directly on the devices

Both devices need firmware with **LoRa pairing**. Once installed, pairing works without Clikka Desktop, USB, Bluetooth or Wi-Fi. Clicks pause while the pairing screen is open. Pair one TX and one RX at a time.

1. On the M5 transmitter, press and release both buttons together, then press **B2** to select **LoRa pairing**.
2. Repeat on the M5 receiver. On a T-Beam Supreme receiver, hold **BOOT** for three seconds and release instead.
3. Wait for both screens to show a six-digit code. **Only if all six digits match**, press **B2 on both devices**. On a T-Beam, hold **BOOT** for one second and release to confirm. If the codes differ, cancel on both devices with **B1** or a short **BOOT** tap and start again.
4. Wait for **Paired** on both screens. Exit on the receiver first, then on the transmitter, with either button or a **BOOT** tap. Wait for the TX name before testing a click.

**To add another transmitter**, repeat these steps with the same receiver and the new TX. The receiver keeps the others and accepts clicks from all of them on the same radio preset. Re-pairing a known TX updates only that entry.

The RX remembers up to **eight directly paired transmitters** across restarts. An existing USB group or a key from earlier single-key firmware takes one slot, leaving seven direct pairings. **RX list full** means the new TX was declined. All saved pairings stay in place.

**To add another receiver**, repeat the steps with the same TX and the new RX. The TX keeps its group key. A single click still broadcasts to every receiver listening to it.

The exchange expires after two minutes. **Check RX** means the TX did not receive a save confirmation. Check the receiver screen before retrying. A receiver that shows **Paired** has already saved the key. Exiting after key transfer begins cannot revoke it.

### Optional USB setup

USB setup lets multiple transmitters intentionally share one group key. It also works with earlier authenticated firmware that lacks direct pairing. Unsigned v1 broadcasts remain incompatible.

1. Connect the TX over trusted USB. In **Devices → Configuration → LoRa preset**, choose a preset and **Set group key**.
2. Select **Generate key**, then **Copy key** before **Apply changes**. Keep a private copy in a password manager if you want to add receivers later. Clikka Desktop cannot read a saved key back.
3. Connect each RX in turn. Choose the same preset and **Set group key**, paste the same key and apply. Repeat for any additional TXs in the group. Clear your clipboard when finished.
4. Wait for the TX name on each RX before testing a click. All receivers listening to that TX can act on a single broadcast.

**Applying Replace group key or Clear key and disable LoRa on an RX removes all its direct pairings.** Leave **Keep all pairings** selected for ordinary settings changes. Anyone with a group key can send valid clicks for that group. To exclude a lost device, rotate the affected group key on the TX and pair it again with each trusted RX.

## Listen to multiple transmitters

**All paired transmitters on the receiver’s radio preset can trigger the same Previous and Next actions.** Leave the receiver on its home screen. It accepts clicks from any of them without switching. This also applies to transmitters that share a USB group key. When upgrading from single-TX selection, check that you trust every member of the group.

Use **Balanced** on all devices or **Long range** on all devices. A new receiver adopts the first TX’s preset. Adding another TX keeps that preset. If the receiver asks you to change the TX preset, the pairing is saved. In Clikka Desktop, open **Devices → Configuration → LoRa preset** on that TX, match the receiver’s preset and apply. Keep the saved key. You can check the preset on the M5 transmitter under **Radio status**.

Discovery is automatic. An idle TX announces its name and ID every 10–12 seconds, or every 38–40 seconds with Long range on EU868. Wait for each name and a fresh signal before testing. The first packet from each TX after discovery, a restart, a preset change or 45 seconds of silence establishes its baseline without emitting a cue. The other transmitters can keep sending clicks.

On the M5, **B1** and **B2** move the highlight to show each transmitter’s signal strength. On the T-Beam Supreme, tap **BOOT** to view the next transmitter. These buttons only change the display. Direct pairings stay visible while offline. After a restart, a short TX ID appears until the name arrives.

Avoid pressing two transmitters at exactly the same time. Overlapping radio packets can collide and a click may be missed.

TX sends Previous/Next broadcasts. Outside direct pairing, RX sends no radio replies. TX therefore cannot report whether any RX received a cue. Check the destination application during rehearsal.

HMAC authenticates discovery and clicks. Names, IDs and clicks remain visible over the air. RX rejects previously accepted and older packets from each TX, even after reboot or roster expiry. A valid recording newer than everything that RX has heard can still look current. Direct pairing gives the RX a starting counter for that TX. Use a fresh group key after erasing flash or when adding a receiver manually without trusted counter history.

## Outputs

Each profile has **Previous button** and **Next button** action lists. Choose an output from **Add action** for the button you want to configure. Available outputs include LoRa TX, keyboard, [USB to Desktop](redundant-clicks.md), BLE MIDI, OSC, Bitfocus Companion, UDP, TCP or Cloud TX. The Bitfocus Companion preset sends keyed OSC cues to the configured destination. Each click can run up to eight actions. The device tries LoRa first, then keyboard and MIDI, then Wi-Fi and Cloud. A busy output does not delay the others. For rapid LoRa clicks, use Balanced. Long Range can keep the radio busy for more than 200 ms. Duplicate an OSC action and change its host/port to send the same click to another destination. Use the checkbox to enable or disable an action. Select an action name to edit its settings. For Cloud TX, enable a Cloud action and Wi-Fi, then enter the code displayed on the clicker in Clikka Desktop’s Cloud page. See [Cloud setup](cloud.md).

On TX, open the two-button menu and select **Cloud pairing** to show the current code, connection status or account-linked state. B1 retries the connection when prompted. B2 returns to the menu and both buttons return home.

Add **LoRa TX** to broadcast that event; remove it for local-only clicks. RX runs its own actions when it accepts a click from any paired TX. Wi-Fi settings and destinations belong to each device independently. Saved single-output settings migrate automatically, retaining inactive local mappings as disabled actions on LoRa-only transmitters. Update the app and firmware together. Existing dedicated ProPresenter actions are removed when the updated firmware loads settings. On older firmware, applying settings from the updated app removes these actions.

Under **Wi-Fi**, enter the network name and password. Use **Add network** for
additional networks. Leave a password marked **Saved** blank to keep it, or type
a new password to replace it. For an open network, select **No password**.
If you rename a network, enter its password again or select **No password**.
Select **Apply changes** to save. The device tries the list in order, allowing 15 seconds per
network, and keeps trying until one connects. Removing all entries disables Wi-Fi
joining. List size depends on the device's available settings storage. Update the
app and firmware together; existing saved Wi-Fi credentials are preserved.

OSC, raw UDP and TCP use the device's Wi-Fi connection. The existing MIDI output is BLE MIDI. USB serial supports configuration, programming and the USB to Desktop action.

## Standalone outputs and working examples

On TX, combine a **LoRa TX** action with local actions as needed. On RX, configure
actions for events from all paired transmitters. Add actions to each event in the active profile. Firmware
supports BLE keyboard, BLE MIDI, OSC/UDP, raw UDP and raw TCP. Native USB HID/MIDI
and RTP-MIDI are unavailable. Output settings and exact encodings are documented
in [outputs](outputs.md).

| Output | Configure and test |
| --- | --- |
| BLE keyboard | `ble_keyboard`, Previous usage 80 / Next 79, modifiers 0. Open **Bluetooth pairing** to pair the host OS with the displayed passkey, then exit setup. In a focused slideshow or keyboard event viewer, press/release B2 once for Right Arrow and B1 for Left Arrow. Firmware sends a zero report after each press. |
| BLE MIDI | `ble_midi`; Next type `note`, channel 1, number 60, value 100. Open **Bluetooth pairing**, pair, connect in the host's BLE MIDI utility, route to a MIDI monitor, then exit setup. Expect Note On `90 3c 64` followed by Note Off `80 3c 00`; BLE timestamp bytes precede the MIDI bytes. Host routing/release remains a physical test. |
| OSC over UDP | `osc_udp`, host = the computer's LAN IPv4, port 8000, Next OSC `/next`, MIDI value 100. Run the UDP listener below. Expect `2f6e6578740000002c69000000000064`, one OSC int32 argument. |
| Raw UDP | `udp`, same host/port, Next payload `next`. The UDP listener prints bytes `6e657874`; no terminator is added. |
| Raw TCP | `tcp`, same host/port, Next payload `next`. Run the TCP listener below. Expect `6e6578740a`, payload plus LF, and one connection per cue. |

For network outputs, provision Wi-Fi on the same trusted LAN as your computer,
allow the chosen local port through its firewall, and substitute the computer's
address for each action’s destination host. `127.0.0.1` on the M5 means the M5, not your computer.
These output routes have no destination authentication/TLS. Configuration secrets
are provisioned over trusted USB serial. Sending OSC/UDP/TCP on a LAN does not
require a LAN configuration service.

Save this as `udp-listener.py` on the destination computer and run
`python3 udp-listener.py` for either UDP example:

```python
import socket
with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as listener:
    listener.bind(('0.0.0.0', 8000))
    while True:
        data, peer = listener.recvfrom(512)
        print(peer, repr(data), data.hex(), flush=True)
```

For TCP, save as `tcp-listener.py` and run `python3 tcp-listener.py`:

```python
import socket
with socket.socket() as listener:
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    listener.bind(('0.0.0.0', 8000))
    listener.listen()
    while True:
        connection, peer = listener.accept()
        with connection:
            connection.settimeout(3)
            data = b''
            while b'\n' not in data and len(data) < 129:
                part = connection.recv(129 - len(data))
                if not part:
                    break
                data += part
            print(peer, repr(data), data.hex(), flush=True)
```

Production codec bytes were checked against actual local UDP/TCP listeners by
`python3 firmware/tests/run_host.py`, including the exact examples above. That
establishes encoding/framing on the host, not Wi-Fi delivery from an M5. Keyboard,
BLE MIDI and receiving application behavior still need physical host testing.

No cue is automatically retried after reconnect. Busy input is rejected rather
than queued. A **Sent** result means local send completion; **Submitted** means an
output API accepted the event; **Received** means a receiver acknowledged it.
None proves the slide advanced. **Unconfirmed** means delivery is unknown; verify
the application before deciding whether to press again.


## Reset and recovery

A refresh or disconnect never requires a factory reset. Reconnect over USB serial and reread settings.

For deliberate erasure: Both → Factory reset → B1 selects Erase → B2 arms → hold both for three seconds. This erases settings, LoRa pairings and Bluetooth bonds. Firmware remains. Releasing early cancels.

This implementation has host tests and builds; physical radio, serial, Bluetooth and output acceptance still require testing on devices.

## LAN Channels

Add the **LAN channel** action to the M5 transmitter’s Previous and Next buttons and configure Wi-Fi. The M5 advertises itself for discovery by Clikka Desktop or Bitfocus Companion. See [LAN Channels](lan.md) for receiver setup.
