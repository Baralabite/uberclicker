# Clikka mobile remote

The Capacitor iOS and Android apps use the same `app/src` frontend as Clikka Desktop. For free local control, use **LAN** (1.0.3 or later) with Clikka Desktop or **OSC** (1.0.2 or later) with compatible receivers. Use a trusted private network. Neither mode requires a Clikka account or internet access. Optional **Cloud** mode sends cues over the internet and requires an active channel. Creating a channel requires a trial or paid Pro subscription. USB configuration
requires Clikka Desktop.

The iOS and Android apps open directly to **Cue**. The remote fills the screen
without a header, account menu or navigation tabs. Old links to other screens
open Cue. Manage channels and clickers in the web portal or Clikka Desktop.

## Settings

Tap the mode name in the top left of Cue to open **Settings**, even before pairing. If LAN is missing, check the store for version 1.0.3 or later. Version 1.0.2 supports direct OSC. Cloud is the default. The mode, endpoints and appearance are saved locally. Under **Appearance**, tap either colour to change the background or arrows, then adjust foreground opacity. **Reset colours** restores blue and white. Tap **Save** to apply changes.

## Direct OSC

1. Choose **OSC**. Enter the receiver’s IPv4 address and UDP port. Use `localhost` only for a receiver on the same device.
2. Select **Use Bitfocus Companion** for a Bitfocus destination. This configures both keyed and identified cue directions automatically. For other OSC destinations, set the Next and Previous addresses and optional values. The defaults send `/next` and `/previous` with integer `1`. Enter a decimal such as `1.0` for a float, other text for a string, or leave the value empty to send only the address.
3. Use **Add endpoint** to control more receivers. Each tap sends one OSC message to every listed endpoint. Save and test the arrows before presenting. Allow local network access if prompted on iOS.

OSC works without internet access, pairing or a Cloud subscription. UDP does not confirm delivery. Switching back to **Cloud** restores the pairing. Direct OSC is available in the mobile apps and Clikka Desktop. The browser supports Cloud only.

Use `/clikka/next/key` and `/clikka/previous/key` to send an automatically generated idempotency key as the sole OSC string argument. Each tap shares one key across every keyed endpoint; the configured values are ignored.

## Pair and use Cloud

1. Choose the number of channel slots for your account and create a channel in the dashboard.
   Each slot can serve multiple phones and hardware clickers.
2. Connect Clikka Desktop with the channel's listener code, configure
   keyboard/OSC mappings, and enable output.
3. Open the phone app. An unpaired phone displays a pairing code. Enter it in the portal's **Cue Remote → Add** form.
4. Tap the clicker in the portal table, tick its Cloud Channels, and save.
5. Once linked, the phone shows white Previous/Next arrows on a blue background. In portrait, the large Next arrow is centered above a small Previous arrow. In landscape, the arrows are the same size, with Previous on the left and Next on the right. The Device button opens a dialog with an editable device name, a persistent 32-character public device ID, and the eight-character pairing code with a **Roll pairing code** action. Supported devices provide light tap haptics. Dim arrows indicate unavailable output. Connection failures never queue or retry clicks.

Additional listeners can use the same pairing ID to link the clicker and select their own Cloud Channels. The code remains valid until you roll it. Rolling the pairing code requires the phone to be online and replaces the code for future pairings while existing listeners stay linked.

The remote reconnects automatically while visible. Account management stays in the portal, with profile editing, Billing and Sign out in the top-right avatar. Previously saved connections are retained; the selected connection remains active.

Native mobile stores codes in iOS Keychain / Android secure storage. iCloud
synchronization is disabled, and iOS entries use WhenUnlockedThisDeviceOnly.
Browser and desktop sender controls keep imported codes only in memory for that
session. Unlink a clicker from its portal dialog to stop sending cues to that account’s channels. If all listeners unlink, the phone shows its pairing ID again and can be linked with that code.
The mobile apps do not use Bluetooth. Direct OSC uses local network access when sending to local devices. For Bitfocus Companion, the **Use Bitfocus Companion** preset sends `/clikka/next/key` and `/clikka/previous/key` with the press key, remote ID and name. Existing `/clikka/next` and `/clikka/previous` mappings with value `1` automatically use this format.

In Cloud mode, going offline or putting the app in the background disconnects the sender and
invalidates pending clicks. Returning to the foreground reconnects the selected
channel; past clicks are never retried. An unconfirmed result means the click
may have reached the computer: check the channel before clicking again.
Submitted means the computer's output API accepted it, not that presentation
software changed slides. The phone needs to remain awake and in the foreground.

## Cloud transport and idle usage

The shared sender opens `wss://api.clikka.org/v1/rooms/{room}/tx` with
subprotocols `clikka.v1` and `auth.{txToken}`. The server authenticates the
upgrade headers and selects the cue subprotocol offered by the client. It also
accepts the original subprotocol from installed apps. Credentials never enter URLs.
The existing relay protocol provides per-connection sessions, increasing sequence
numbers, 750 ms freshness and correlated results. A sender allows only one pending
click and never buffers offline clicks.

There is no periodic clock polling. Heartbeats use the relay's hibernation-safe
auto-response. A real click after more than five minutes refreshes the server
clock before dispatch; its original tap time still bounds its lifetime. Multiple
idle senders do not keep the room awake. The relay's existing ten-minute window
after the latest real click remains unchanged.

## Build

From the repository root:

```sh
npm ci --prefix app
npm test --prefix app
npm run build --prefix app
npm run sync --prefix app
```

For Android, install Android SDK 36 and a compatible Java 21 JDK, then run
`./gradlew --no-daemon assembleDebug` in `app/android`. The installable debug APK
is `app/android/app/build/outputs/apk/debug/app-debug.apk`.

For iOS, use Xcode and open `app/ios/App/App.xcodeproj`, or build the simulator:

```sh
cd app
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath artifacts/ios-simulator CODE_SIGNING_ALLOWED=NO build
```

The simulator bundle is under `app/artifacts/ios-simulator/Build/Products/Debug-iphonesimulator/App.app`.
Installation on a physical iPhone requires the owner's Apple signing/provisioning.
Store releases require release signing and distribution work. The mobile CI
workflow builds Android debug and iOS simulator artifacts without publishing.

## LAN remote mode

Choose **LAN** in Cue settings to publish this phone on your local Wi-Fi. Add it to a LAN Channel in Clikka Desktop or a LAN connection in Bitfocus Companion. See [LAN Channels](lan.md).

### SuperPointer

In version 1.0.4 or later, choose **LAN** and keep the app open. In a compatible version of Clikka Desktop, choose **Pointer → Phone on LAN**, select your device and start output. Press **Hold to point**, drag to aim and release to hide the pointer. To aim by tilting your device, enable **Tilt phone to aim** in LAN settings. The pointer works independently of the slide controls. See [SuperPointer](superpointer.md) for setup and troubleshooting.
