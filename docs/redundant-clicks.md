# Using USB and Cloud on one channel

Clikka Desktop checks each press automatically. Use either input on its own or enable both. When two copies arrive, the first valid copy triggers the channel’s mappings immediately. Both arrivals appear in the cue log.

## Set up

1. Update the relay, Clikka Desktop and firmware together so the hardware key survives both paths. [Pair the LoRa group](user-guide.md) and use the same preset for each TX and RX.
2. In **Devices**, add **LoRa** and **Cloud** to each TX button you want to send over both paths. Set up Wi-Fi and link the TX to the [Cloud channel](cloud.md). Disable any direct TX actions that would independently trigger the same destination.
3. Connect the RX over a USB data cable. In **Devices**, edit each keyboard action and change **Send using** to **USB to Desktop**. Apply changes. Keep the cable connected. To use the receiver on its own later, change the same action back to keyboard.
4. Open the channel in Clikka Desktop. With output disabled, choose the port under **USB receiver**. Pick the channel’s keyboard or other output mappings as usual.
5. Choose **Enable output** when ready to control the target. Wait for USB Serial to connect, then press a button. Look for two rows with the same key and different methods, and confirm the target responds once.

The channel remembers the port and the first receiver ID it sees. If the port changes, choose the new port. To replace a receiver on the same port, choose **None** first, then reselect the port. Disable channel output before opening that receiver in Devices. Finish any settings edit and leave Devices before enabling the channel again.

## During a show

- The RX forwards clicks from all paired transmitters on its radio preset to the chosen channel. Browsing signal strength leaves this input unchanged. USB is independent of Cloud clicker assignments and remote pauses. Use **Disable output** on the channel or **Pause output** in the tray to stop both paths.
- If the internet goes down during a show, the already enabled USB input can keep working. If the RX is unplugged, Cloud can keep working. Clikka Desktop retries the connection without replaying queued cues. Initial channel enablement requires account access.
- The log keeps the last 500 arrivals per channel in memory until Clikka Desktop quits. **Export CSV** and **Export JSON** save a snapshot in Downloads. The screen shows local time with milliseconds. The exported `receivedAt` value is Unix time in milliseconds. An action such as **Page Up to Keynote** describes what Clikka Desktop submitted. It cannot confirm the slide actually changed.
- Deduplication is per channel on this computer. Two distinct presses have different keys even when close together. Separate channels, separate computers and direct keyboard outputs work independently. If several channels point at one presentation, only enable the channel intended to control it.

## Protocol and verification

The [radio packet](../firmware/include/radio_broadcast.h) already carries a hardware ID, boot ID and packet sequence. The TX allocates the tuple before dispatch. [Cloud and USB](../firmware/src/output_codec.cpp) format it as `aabbccddeeff:00000002:0000000f`. Cloud keeps its own acknowledgement ID. Software-only senders and legacy Cloud messages use that ID as the fallback key. A legacy relay that strips the hardware key cannot correlate a USB copy.

To preserve that key over general OSC, configure the Next address as `/clikka/next/key` and the Previous address as `/clikka/previous/key`. The only argument is the idempotency key (OSC type `s`). The integer setting is ignored. Choose **Bitfocus Companion** in hardware actions, **Use Bitfocus Companion** in Cue's OSC settings, or the dedicated Clikka Desktop Bitfocus output to send those same addresses automatically with the remote ID and name appended when available (OSC type `sss`, key first). Existing direct `/clikka/next` and `/clikka/previous` mappings with value `1` use this format. Clikka Desktop forwards the key from the incoming USB or Cloud cue. Direct OSC from the Cue remote generates one key per tap and uses it for all of its keyed endpoints. Bitfocus Companion's identified OSC input accepts both formats and suppresses repeated keys (including the opposite direction) for 30 seconds per connection. Other OSC receivers must perform their own deduplication.

[Clikka Desktop](../companion/src-tauri/src/relay.rs) validates freshness and reserves the key before queuing output. The 30-second in-memory cache survives reconnects and output enable/disable changes. A duplicate Cloud delivery receives the original attempt’s outcome. A conflicting button for the same key is rejected. There is no automatic retry after an uncertain result.

For hardware acceptance, test both directions and two rapid presses. Disconnect Wi-Fi, unplug and replug the RX, then restart the TX. Confirm the target moves once per delivered press and never moves on reconnect. Test the receiver’s direct keyboard action separately with the Cloud output disabled.
