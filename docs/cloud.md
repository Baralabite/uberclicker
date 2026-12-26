# Cloud Channels and listeners

Clickers publish to a Cloud Channel; listeners subscribe to it. Clikka Desktop can listen to multiple channels. Each channel can also receive [USB serial cues](redundant-clicks.md). Existing `room` fields, storage keys and API paths remain for compatibility.

The TX connects over Wi-Fi to `wss://api.clikka.org`. Clikka Desktop
receives button events and submits keyboard presses and/or OSC messages on the
computer. The relay is deployed in the info@qcecollective.com Cloudflare account.
Firmware still requires a physical hardware test; compile/host checks do not
establish Wi-Fi, TLS, input or latency performance on a real M5.

For scripts and AI clients, see [REST API and MCP setup, key management and logs](integrations.md).

## Connect

1. Open **Cloud** in [Clikka Desktop](https://clikka.org/#downloads) and sign in with the emailed code.
2. Create a Cloud Channel using the free trial slot. New accounts receive one free channel for 30 days from account creation, with no payment method required. Buy channels at any time for AUD $25/year per slot.
3. On an M5, select the clicker in **Devices** to save Wi-Fi and enable Cloud actions. The clicker connects and displays an eight-character code. To reopen the code or check Cloud status, press both TX buttons, select **Cloud pairing** with B1/B2, and retry with B1 if prompted. Open the iOS or Android app to see its pairing code.
4. In **Cloud → Cue Remote → Add**, enter that code. Hardware codes expire after ten minutes and can be claimed once. The app’s pairing ID remains available after linking and additional accounts can use it to route cues to their channels. Tap **Roll pairing code** in the app to invalidate the old code for future pairing.
5. Tap a clicker in the **Cue Remote** table, tick the channels it should send to, and **Save**. **Unlink** is in the same dialog. Use **Add Channel** above the channels table to create another channel; tap a channel to rename or revoke it.
6. In each listener’s **Listen**, paste the channel's listener code while output is paused. Save keyboard/OSC mappings, then choose **Enable output**. Up to eight listeners can connect to a channel.

Manual publisher codes remain available for older clients. Account-linked clickers have their own stored credentials, independent of the account’s channel allowance. **Unlink** removes a reusable-code app clicker from the current account and stops cues to that account’s channels. For hardware that uses one-time pairing, unlinking revokes its account credentials. Reset the hardware’s account connection before linking it again.

The Cue Remote table shows each linked device name and public device ID, and **Last seen**, newest first. Hardware clickers that report battery level show a battery icon with the last reported percentage on hover. The table refreshes every 30 seconds while the portal is visible and no form is being edited. Remote heartbeats contribute to presence; M5 activity reflects its latest connection, clock sync, battery report, click, or disconnect.

The new linking flow uses migrations `0003_clickers.sql` and `0004_clicker_links.sql`, the `CLICKERS` Durable Object binding/migration, and matching Worker/app/firmware releases. The migrations, Worker and web app were deployed on 1 November 2026. Live registration, pairing and recovery after offline revocation passed smoke checks. No hardware was flashed; native apps require installation of the updated builds.

The account plan sets how many channels can receive. The free trial ends when 30 days have elapsed or when a subscription is purchased, whichever comes first. A purchase replaces the trial slot with the purchased channel quantity. If the trial expires, its channel pauses until a paid slot is available. Change a paid quantity under **Manage channel quantity**. If you reduce it, the oldest channels stay active. Excess channels appear greyed out and their receivers disconnect. Increasing the quantity or revoking an active channel makes the next oldest channel available again. **Revoke** disconnects the channel immediately and frees its slot. To reduce your bill, change the quantity in Stripe. Paid subscriptions require a payment method and renew automatically. Pairing tokens cannot be recovered after their initial display; revoke and replace a channel if its codes are lost or exposed.

Accounts and sessions use Better Auth with Cloudflare D1. Cloudflare Email Service sends sign-in, verification and reset links. Passwords require at least 12 characters, email verification is required, and reset revokes existing sessions. Google sign-in is implemented but disabled until a Google OAuth client is configured; it is not advertised as available.

Clikka Desktop enables output automatically after connecting to its saved channel on
startup. In **Startup settings**, turn off **Enable output on startup** to start paused;
the preference is saved, including across upgrades. New channels stay paused while
you pair and configure them. A channel can keep running through a Cloud outage while its configured USB receiver is connected.

**Start on boot** is off by default. Enable it under **Startup settings** to launch Clikka Desktop
when you sign in on macOS, Windows, or Linux. This uses a macOS LaunchAgent,
Windows user startup registration, or a Linux XDG desktop autostart entry through
the [Tauri autostart plugin](https://v2.tauri.app/plugin/autostart/). It runs in your
desktop session, not before login. Install the app in its permanent location first;
if you move it, turn Start on boot off and on again to update the launch path.
Linux requires a desktop session supporting XDG autostart. The startup output
preference applies equally to automatic and manual launches.

Closing its window
leaves it in the menu bar/system tray. Use its **Pause output** or **Quit** menu
items when finished. The app needs an active desktop session. Computer sleep
and disconnected networks cannot deliver cues.

OSC supports one message per button, with one signed int32 argument and an address
containing ASCII letters/digits, `/`, `_` and `-` (at most 64 bytes). The reserved
addresses `/clikka/next/key` and `/clikka/previous/key` send the original press
key as a single OSC string instead. Hosts are IP
addresses or `localhost`. Keyboard supports common presentation/navigation keys
and Ctrl/Alt/Shift/Cmd-Win modifiers. macOS needs Accessibility permission.
Windows cannot inject into applications with a higher integrity level. Linux X11
is supported by the chosen input library; Wayland input remains experimental and
requires desktop-specific validation. The UI must not claim arbitrary Wayland
desktops are supported for keyboard injection. OSC does not use input injection.

## Public globe

The homepage shows the globe when at least three distinct Cloud accounts
have confirmed clicks with a known region in the last 24 hours. It checks
`GET https://api.clikka.org/v1/activity` before showing the section. While
visible, the homepage opens a read-only WebSocket to
`wss://api.clikka.org/v1/activity/live`. The first message contains the active
continents and, when available, grid cell IDs. A pulse contains a continent
and optional cell ID. Earlier clients can still render the continent alone.
There is no batching, intentional delay or replay. Live area and timing
information can be correlated with known presentations. Expiry sends a new
snapshot. Snapshots and pulses include the boolean `showGlobe` so the page
can hide the section when activity falls below the threshold.

A receiver's `submitted` acknowledgement triggers a background report.
Cloudflare network estimates are quantized on connection for WebSockets
and per request for REST and MCP. The latter can locate the calling server.
The grid has 144 rows of 1.25 degrees, with fewer columns near the poles.
Cell centres are within about 100 km of the network estimate. Accuracy
relative to the person is unknown. Missing coordinates fall back to the
continent, and unknown continents are skipped.
Routing and acknowledgements never wait for reporting. Errors drop reports
without retries. The globe stores one rounded minute per area, updated at
most once a minute and expired within 24 hours. To check the threshold, it
also keeps the last active minute for up to three distinct channel owners,
identified by a private hash that expires within 24 hours. The relay keeps recent
transport IDs in memory to avoid duplicate pulses from multiple listeners.
Account hashes and transport IDs never reach the public feed.

The cloud Worker uses the `ACTIVITY` binding and Durable Object migration `v4`.
There is no D1 migration for this feature.

## Idle behavior and cost

Idle WebSockets stay connected using Durable Object hibernation. Clikka Desktop
sends `ping`, answered by Cloudflare's built-in `setWebSocketAutoResponse`; the TX
uses protocol Ping/Pong. Neither heartbeat wakes the object or incurs idle-duration
charges. Clickers make no periodic cloud clock requests. Hardware sends its battery level on connection and when the once-per-minute reading changes, waking its own object briefly to save the reading.
An open account portal refreshes presence every thirty seconds, reading the latest heartbeat/activity timestamp from each linked clicker's Durable Object. These reads can wake objects; a closed portal does not poll. Unclaimed hardware clickers renew their pairing code every ten minutes. App pairing IDs retain their value until rolled. A single entitlement-expiry alarm closes sockets when paid access ends.

A real click holds the room awake for ten minutes after the last click; expiration
removes the keep-awake timer so Cloudflare may hibernate it. Being armed does not
keep a room awake. Ordinary heartbeats and clock sync do not renew that window.
At the paid duration rate, a full isolated ten-minute window consumes 76.8 GB-s,
about US$0.00096 before included allowances and billing rounding. Usage is per room,
not per connected receiver.

Cloudflare's Free plan can run this relay within its daily quotas, including
13,000 GB-s/day of Durable Object duration. It stops serving over-quota operations;
production activity across thousands of rooms will need capacity planning and may
need the paid plan. Paid Workers has a US$5/month minimum even when all rooms idle.
Room credentials occupy a few KB of durable storage, covered by the current 5 GB
included allocation. Creation, reconnects, real messages and initialization are
activity and can consume quotas. An idle connection has no per-minute fee.
See [Cloudflare's billing](https://developers.cloudflare.com/durable-objects/platform/pricing/).

After a gap of over five minutes, the next click resynchronizes the TX and receiver
clocks using the existing connection. This adds a round trip to the first click
after a long idle and avoids idle clock traffic. The relay keeps its 750 ms
expiry. Hardware clickers allow 150 ms locally for sync, send and acknowledgement.
A missing acknowledgement leaves delivery uncertain and never triggers a retry.
There is no fixed latency guarantee; measure cold and warm p50/p95/p99 separately.

## Remote identity

Hardware uses its existing 12-character hardware ID and configured name. Phone and computer remotes generate a 32-character ID stored with their editable name in local device preferences. Changing the name or rolling the pairing code does not change that ID. Cloud cues carry the public ID and name through to Clikka Desktop's channel activity and Bitfocus module. Older account-linked publishers use their registered clicker ID and name until they advertise their device identity.

## Relay protocol 1

`POST /v1/rooms` creates a random 128-bit room ID and independent random 256-bit
publisher/receiver capabilities. Creation requires a verified account, is limited to five requests
per minute per user, and requires an unused account slot. The service stores only SHA-256 token hashes; Clikka Desktop
stores its capabilities in Keychain / Credential Manager / Secret Service. Ordinary
settings files contain mappings and the startup output preference. The TX stores its publisher capability in
the existing NVS record; physical flash extraction is outside its confidentiality
guarantees. Pairing codes contain `{v:1,room,token}` with only the publisher token.

Connect to `/v1/rooms/{room}/tx` or `/client` with `Authorization: Bearer {token}`
in the WebSocket upgrade headers. Credentials never go into URLs. There are at most eight TX connections
and eight listening clients per channel. Neither role can use the other role's token.
Rooms are independent Durable Objects with an Oceania placement hint. Global
deployments should choose placement based on the endpoints' locations.

An account-linked TX has one active session per clicker. After a power loss,
the relay accepts a fresh connection with the saved credentials even if the
old socket still appears open. It closes the old socket, drops its pending
acknowledgements and issues a new session. The TX can restart its sequence at
one. Channel assignments and armed Clikka Desktop listeners stay in place.

An account clicker reconnecting with its valid but revoked token receives a
WebSocket close with code `1008` and reason `Clicker unlinked`, matching live
revocation. It receives no ready message or usable session. Unknown identities
and incorrect tokens still fail the upgrade with HTTP 401. This lets browsers
recover after offline revocation without exposing authentication response bodies.

The relay sends `{v:1,type:"ready",session,now,receivers}`. A clock request
`{v:1,type:"sync",nonce}` receives `{v:1,type:"sync",nonce,now}` with Unix milliseconds.
An account clicker's ready message advertises `batteryTelemetry:true` when supported.
The clicker can then send `{v:1,type:"battery",batteryPercent}` with an integer from 0 to 100, or `null` when no reading is available. The cloud stores this value for the clicker's account view. Bitfocus Companion uses `GET /v1/rooms/{room}/batteries` with its account listener bearer token to read the last reported battery percentages of clickers currently assigned to that active channel. This read-only request returns `{v:1,room,devices:[{id,transmitterId,name,batteryPercent}]}` and can be used before any cues arrive.
Endpoints use monotonic local clocks and the midpoint of a round trip no longer
than 500 ms. Clients send `{v:1,type:"arm",armed:true|false}` to opt into delivery.
TX frames are `{v:1,type:"click",seq,button:"previous"|"next",sentAt,transmitterId,idempotencyKey}` with strictly
increasing uint32 sequence numbers scoped to the relay-issued connection session.

Updated hardware TXs always send an `idempotencyKey`, for example
`aabbccddeeff:83af291b:00000412`. It encodes the existing LoRa packet's
transmitter ID, boot ID and packet sequence as 12, 8 and 8 lowercase hex digits,
respectively. Each value is nonzero. The first field must match the click's
`transmitterId`. The TX assigns the tuple once per press before dispatch, even
for Cloud-only clicks. Beacons share the packet counter, so gaps are expected.
Both direct rooms and linked clickers forward the key unchanged when present.
Older clients can omit it. The WebSocket sequence and acknowledgement ID remain
independent. Software senders use the session and sequence as the key. The relay supplies that same fallback for legacy clients and integration cues. Clikka Desktop checks the key on every delivery, including [USB to Desktop](redundant-clicks.md), and logs duplicate arrivals without dispatching a second action.

Modern TXs include `transmitterId` and `transmitterName` with clock sync. The ID is a lowercase 12-digit hardware ID or 32-digit app-generated ID. The name is UTF-8, up to 80 bytes. The relay attaches the stored identity to each cue. Older account-linked publishers use the registered name and ID, including an existing hardware ID sent with a click. Legacy direct publishers may omit identity. All TXs with the room's publisher token are trusted to report their own public device identity.

The server rejects clicks older than 750 ms or over 100 ms in the future. It
forwards `{v:1,type:"click",id,idempotencyKey,transmitterId,transmitterName,button,sentAt,expiresAt}` only to armed, connected
receivers. `id` is `session:seq`. Receivers reject duplicates, stale events, and
events invalidated by pause/reconnect/mapping changes, including before native
output. Clicks are never retained for offline delivery or replayed on reconnect.

Clikka Desktop responds `{v:1,type:"ack",id,status}` with `submitted`, `rejected`,
or `unknown`. The relay forwards each listener’s correlated `result` to the TX. Current clickers display the first listener response; it does not confirm that all listeners acted. Check each output when delivery is uncertain. Submitted means
the local API accepted the output, not that PowerPoint/QLab/etc. acted. Lost ACKs
remain uncertain; no automatic cue retry is safe. Both keyboard and OSC can be
enabled, so partial output may be Unknown. Message limits are 512 bytes and 40
application messages/second per connection. Secrets and click payloads are not
logged by the worker.

## Build and deploy

```sh
cd cloud
npm ci --prefix ../app
npm run build --prefix ../app
npm ci
npm run check
npm test
npm run deploy

cd ../companion
npm ci --prefix ../app
npm ci
npm run tauri dev
npm run tauri build
```

Rust stable and the platform Tauri prerequisites are required. Windows uses
WebView2; Linux uses WebKitGTK and a running Secret Service credential store.
The macOS build produces `.app` and `.dmg`; native Windows/Linux runners produce
their installers. macOS signing/notarization and Windows signing require the
release owner's certificates. No signing identity is configured here. The Cloudflare account uses Workers Paid for outbound login email.

The **Cloud and Clikka Desktop** GitHub Actions workflow tests and packages
the desktop app on pull requests and relevant pushes to `main`. After all cloud
and desktop checks pass on `main`, it creates a GitHub draft tagged
`companion-build-<run ID>-<attempt>`. You can also publish by running the workflow
manually on `main`; dispatches on other branches only build and test. Each release
records its source commit and contains a universal macOS `.dmg` (Apple silicon
and Intel), a Windows x64 `.exe`, and Linux x64 `.deb` and `.AppImage` installers.
CI artifacts remain available for each platform. A draft becomes public only
after all four installers have uploaded successfully and the Mac app, updater
and disk image have been signed, notarized and verified.

Download from the main page's **Downloads** section or
[the latest Clikka Desktop release](https://clikka.org/download/companion).
Expand **Assets** to choose the installer for your operating system.

Both targets use `app/src`: the shared shell, device editor, receiver UI and serial
protocol. Tauri embeds `app/dist`; `companion` contains only the desktop build
wrapper and Rust services. Browser USB uses Web Serial, while desktop USB uses
Rust `serialport` with the same TypeScript framing, bounds and request correlation.
Switching sections preserves edits and receiver state. Cloud reception and native
output continue in Rust independently of the displayed section or hidden window.

`cloud/wrangler.jsonc` publishes the relay at `api.clikka.org` and the Clikka Desktop account API at `app.clikka.org`. Browser pages, including `/setup/`, redirect to Clikka Desktop downloads. WebSocket clickers use D1 on connection and account activity. REST API and MCP requests check the key and channel allowance in D1 on each call and record the outcome in a bounded account log. The billing Durable Object serializes checkout, revocation and webhook reconciliation per account. Webhooks verify Stripe signatures and reread current subscriptions, so delayed events cannot restore canceled access.

For a fresh deployment, apply D1 migrations with `npx wrangler d1 migrations apply DB --remote`, then set encrypted secrets `BETTER_AUTH_SECRET`, `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` using `wrangler secret put`. Keep credentials out of source control. The annual Stripe price and fixed application origin are in `wrangler.jsonc`. Apply all migrations required by the Worker version before deploying it. Migrations through `0007_account_trial.sql` pool legacy channel entitlements by account and provide the signup-based trial slot while preserving previous subscription entitlements. The Clikka Desktop clicker Pause and Resume controls require `0008_clicker_pauses.sql` and the matching Worker API. Checkout offers AUD $25/year per slot, with a quantity of 1–20. Enable subscription quantity updates for the annual price in the Stripe customer portal so subscribers can change their allowance. The archived monthly price remains configured solely for legacy subscription reconciliation; it cannot be selected for a new checkout. The live restricted key has customer, Checkout, subscription and billing portal write access and price read access.

The Stripe webhook is `https://app.clikka.org/api/billing/webhook`, listening to Checkout completion, subscription created/updated/deleted/paused/resumed and invoice paid/payment_failed. Enable email sending for `clikka.org` in Cloudflare Email Service before setting `EMAIL_ENABLED=true`.

Verified on 1 November 2026: local password/session and relay integration tests; destination isolation, revocation and billing reconciliation tests; user-confirmed live email sign-in and Stripe Checkout. A completed paid charge, renewal, physical hardware and live phone-to-native output have not been validated by this deployment task.

### Flash hardware from Clikka Desktop

The **Flash** panel in **Devices** flashes ThinkNode M5 firmware through native USB on macOS,
Windows and Linux. Select a port and published prerelease, verify the downloads,
then explicitly start the write. Apply or cancel configuration edits before
switching to Flash. Keep settings is the default; a full erase needs separate consent. See
[desktop installation and recovery](flashing.md#clikka-desktop-installation).

### Desktop account management

Clikka Desktop’s Cloud tab supports email-code sign-in, channel management and linked-clicker routing. Enter the emailed six-digit code in Clikka Desktop; the session is stored in the operating system credential store, separately from receiver credentials. Checkout and billing open Stripe in the system browser, then show a reminder to return to Clikka Desktop. Returning to the Cloud tab refreshes the account allowance. Deploy the updated cloud worker and capacity migration before distributing this Clikka Desktop build.
