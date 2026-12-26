# SuperPointer

SuperPointer draws a temporary pointer on top of presentation video. Clikka Desktop can send the same position to several outputs at once. The pointer follows the whole output rectangle, so align your slides and overlay to the same aspect ratio and crop.

## Try it locally

1. In **Clikka Desktop → Pointer**, choose **Desktop preview**.
2. Choose **Dot**, **Halo** or **Spotlight**. Adjust the size and colour or the amount of dimming outside the spotlight.
3. Drag over the example slide to preview the effect privately.
4. Select a display or the OBS capture window and choose **Start output**. Hold and drag on the example slide again to test the live output. Release to clear it.

Use **Stop output** before changing the source, style or destinations. Clikka remembers the last style you started. Output stays off on launch. Closing the main window leaves active output running. The tray menu’s **Pause output** stops the pointer and pauses cue channels.

## Use a phone

Put the phone and computer on the same trusted private network. On the native iOS or Android app, open **Settings → LAN**, optionally enable **Tilt phone to aim**, then save. Keep the phone app open. Allow local network access and, if prompted for tilt, motion access.

On the computer, select **Pointer → Phone on LAN**. Match the phone name and the last six characters of its device ID. Select the video outputs and choose **Start output**. On the phone, press **Hold to point**. The mark starts near the top centre. Drag anywhere on the phone while holding, then release to clear it. Tilt mode uses the pose at the start of each hold. Dragging still works if motion data is unavailable.

The pointer has its own LAN connection. For Previous and Next, also assign the phone to an enabled [LAN channel](lan.md). The arrow buttons stay disabled with only a pointer connection. Cloud and OSC modes on the phone do not send pointer coordinates.

If discovery fails, check local network access, Bonjour/mDNS and client isolation, then choose **Refresh**. Each computer uses one of eight phone connections for the pointer, plus one per connected cue channel. The phone and computer exchange [unencrypted LAN frames](../contracts/lan-protocol.md#optional-superpointer-stream). Any listener on this network can subscribe. A lost release clears automatically after 600 ms without a fresh position.

## Choose where the pointer appears

| Destination | Setup |
| --- | --- |
| Display | Choose every screen carrying the presentation. Clikka places a transparent, click-through window above each one. The presentation must already be on that display. Test full-screen behaviour on the show computer. |
| OBS capture window | Capture the **Clikka Pointer** window above the slide source. Use the window content without borders or cursor and preserve alpha. Keep the window open and unminimized. If the capture method shows black instead of transparency, use an alpha-capable capture method or the NDI output. |
| NDI® | Install the NDI 6 runtime on the presenting computer. Select **Clikka Pointer** from that computer in an NDI receiver such as ProPresenter. Layer the 1920 × 1080, 30 fps source above the slides with alpha enabled. Only the pointer layer is transmitted. |
| DeckLink (experimental) | Install Blackmagic Desktop Video and an [FFmpeg build with DeckLink output](https://ffmpeg.org/ffmpeg-devices.html#decklink-1) on the executable search path. Check that `ffmpeg -hide_banner -sinks decklink` lists the desired output. Select the card and a supported 1080p frame rate. Chroma-key blue (#0000ff) at the switcher. Use a contrasting dot or halo. This sends a single fill, with no separate key signal or spotlight. |

For a projector and livestream fed by the same switcher, composite the pointer before the feeds split. Avoid applying a second overlay to video that already includes the pointer. Double application makes spotlights darker.

NDI is loaded only when selected. The runtime is separate from Clikka. If automatic discovery fails, set `NDI_RUNTIME_DIR_V6` to the absolute directory containing the installed NDI library before launching Clikka Desktop. Check the result in the receiving application before going live.
