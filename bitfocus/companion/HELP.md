# Clikka Cloud and network receiver

Add one connection per Cloud channel or network input. Cloud and local hardware inputs can receive Next and Previous while Clikka Companion is closed.

Download `clikka-cloud-*.tgz` from the [Bitfocus Companion module releases](https://github.com/Baralabite/uberclicker/releases?q=bitfocus-build) and import it under **Modules → Import module package**, then add **Clikka → Cloud and network receiver** in **Connections**. To build the package from source, run `npm ci` and `npm run package` in the repository's `bitfocus` directory with Node 22.22. See the [website setup guide](https://clikka.org/bitfocus.html) for installation and trigger instructions.

## Forward from Clikka Companion

1. In the updated Bitfocus Companion module, open your Clikka connection and choose **Clikka remote / Companion (identified OSC)**. Set its UDP port (default 8000) and optionally the sender IPv4.
2. In Clikka Companion, open the Cloud channel and enable **Bitfocus Companion** under **Cue mappings**. Enter the Bitfocus computer's IPv4 address (or `127.0.0.1` if both apps are on the same computer) and match the port.
3. Enable the channel's output and configure the triggers below. Both directions use keyed OSC automatically, preserving the original press key and, when available, the remote's ID and name. Use a distinct port for each source connection, and use the forwarded mode on a trusted network.

Disable the channel's Keyboard output if Bitfocus is your only destination.

## Clikka Cloud

1. Choose **Clikka Cloud**, enter your Clikka email, tick **Email me a code on save** and save.
2. Reopen the connection, enter the six-digit code and save. With one active channel, listening starts automatically.
3. For multiple active channels, reopen the connection, choose **Cloud channel** and save within ten minutes.

Use an active channel with a clicker already routed to it. Manage channels and clicker routing in Clikka. To change channels, request another code. **Forget saved channel** removes this connection's saved listener credential. Switching to a local input also clears it.

Cloud reception reconnects automatically and discards stale and duplicate cues. A submitted acknowledgement means the module passed the cue to Companion. Check the destination to confirm the action ran.

### Battery monitoring

Cloud connections fetch the last reported battery percentages of the clickers assigned to their channel when configured and once a minute thereafter. Battery monitoring also works while cues are paused.

- `battery_percent` is the percentage for the last cue sender, or for a single assigned clicker before any cue arrives.
- Each assigned clicker has its own **Battery % – device name** variable. Use it for a button label when monitoring multiple clickers.
- `remote_batteries` lists each assigned clicker and its reported percentage. An unavailable reading appears as **Unknown** in the list and an empty individual variable.
- **Cloud clicker low battery** feedback can show a warning when any assigned clicker reaches the selected percentage, or when a specific remote device ID does.

## Identified local remotes

For a phone, computer or hardware clicker, choose **Clikka remote / Companion (identified OSC)**. In Cue's OSC settings, select **Use Bitfocus Companion** for an endpoint. In hardware setup, add a **Bitfocus Companion** action to each button. Enter the module's IP address and UDP port. The presets configure `/clikka/previous` and `/clikka/next` with value `1`, which automatically send keyed cues with the originating device's ID and name. The module triggers once per key and ignores duplicate or conflicting cues for 30 seconds.

Hardware, mobile and Clikka Companion all send `/clikka/previous/key` and `/clikka/next/key` with the key as the first argument, followed by the remote's ID and name when available. Configure the two `/key` addresses explicitly to send the key as the sole argument. The module also accepts legacy identified messages from older senders.

## Local hardware

Choose one input. Set the corresponding actions on the clicker to the Companion computer's LAN IPv4 and the same port (default 8000). Use a trusted network. Set the sender IPv4 to accept a single device.

| Input | Previous | Next |
| --- | --- | --- |
| OSC over UDP | `/previous` | `/next` |
| Raw UDP | `previous` | `next` |
| TCP | `previous` | `next` |

Conventional OSC expects one integer from 0 to 127. The two keyed Clikka OSC addresses accept the key string and an optional pair of identity strings. TCP expects one line per connection. The firmware adds the line ending. Match any custom addresses or payloads exactly. For multicast, enter the same IPv4 group as the UDP destination. Use distinct ports for separate UDP or OSC connections.

## Run actions

1. In **Triggers**, add an **On variable change** event for this connection's **Next cue ID** (`next_id`). Add a condition that the ID is greater than zero to ignore cleared variables.
2. Add the desired actions or use **Internal → Press and release** to run an existing button. Enable the trigger.
3. Repeat for **Previous cue ID** (`previous_id`). Each press changes its ID, including consecutive presses in one direction.

Use `last_cue` and `sender` for button labels. Cloud and identified OSC cues also expose `sender_name` and `sender_id`. The `remote_devices` variable lists the names and IDs heard by this connection. Conventional OSC, raw UDP and TCP inputs expose the sender IP. Use identified OSC input for the remote name and stable device ID. Use **Pause cues**, **Resume cues** or **Toggle pause** on buttons with **Listening for cues** and **Cues paused** feedback. Pause lasts until resumed or the connection restarts.

Send redundant copies of a physical press to the same keyed OSC input for deduplication. Separate Bitfocus connections execute their actions independently.

## Clikka LAN channel (free)

Enable LAN mode on a ThinkNode M5 transmitter or the iOS/Android remote, on the same local network as Bitfocus Companion. Choose **Clikka LAN channel (free)** in the connection settings, save and reopen the connection, select the discovered remotes, and save. The module remembers the selected device IDs and reconnects to them automatically. Use the same Previous and Next cue ID variables as for Cloud input. LAN mode requires no Clikka account and uses a trusted private network.
