# LAN Channels

LAN Channels receive Next and Previous cues directly on your local network. They are free and need no Clikka account, internet connection, Cloud Channel or subscription.

## Enable a remote

- **ThinkNode M5:** Install firmware that supports LAN. In Clikka Desktop, connect the M5 over USB, open its transmitter profile, configure your Wi-Fi network, and add the **LAN channel** action to Previous and Next. Apply the settings. You can also use LoRa, Cloud or other actions in the same profile.
- **Mobile Remote (iOS and Android):** Open Cue settings and select **LAN**. Allow local network access if prompted. The remote displays when Clikka Desktop listeners are connected. Keep the app open in the foreground while presenting.

Use the same local Wi-Fi or wired/Wi-Fi network on the receivers and remotes. The network must allow Bonjour/mDNS (UDP 5353) and direct device-to-device TCP. Guest networks that isolate clients may block discovery or cues.

## Clikka Desktop

1. Open **LAN**, then **Add Channel**, and name the channel.
2. Open the channel. Under **Discovered remotes**, find the M5 or phone by its name and device ID and choose **Add**. Add more as needed.
3. Set up the channel's keyboard, OSC or Bitfocus output mappings and choose **Enable output**.
4. Press Previous or Next on the remote. The cue log identifies the device and the LAN transport.

Added remotes stay assigned to the channel even when offline. They reconnect automatically when available on the network. Disable output to edit remote assignments or mappings. You can create independently configured LAN Channels and use them simultaneously with Cloud Channels.

## Bitfocus Companion

1. Install the Clikka module that supports LAN.
2. Add a Clikka connection and select **Clikka LAN channel (free)** as its cue input.
3. Save, then reopen its configuration to see discovered LAN remotes. Enable the remotes you want in the multi-select list and save again.
4. Use the **Next cue ID** and **Previous cue ID** variables to trigger your actions. The existing remote ID/name variables identify the source.

Each Bitfocus connection can select a different group of remotes. It automatically reconnects to the saved device IDs after Wi-Fi changes or reconnection.

## Network trust

LAN Channels use device selection on a trusted private network. Cues are sent over local TCP without cryptographic authentication or encryption. Device IDs identify remotes and support deduplication. A device on the same network could advertise another remote's ID. Keep the presentation network private.

See [the wire protocol](../contracts/lan-protocol.md) for interoperability and compatibility.
