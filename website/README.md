# Clikka website preview

The homepage **Software** section includes Clikka Desktop, mobile store links and the Bitfocus Companion module. Build the public site before previewing or deploying. The firmware release mirror stays available at `/flash/releases/` for device updates.

From the repository root:

```sh
node scripts/build-website.mjs
python3 -m http.server 4173 --bind 127.0.0.1 --directory website/site
```

Open <http://127.0.0.1:4173>. Stop the server with Ctrl+C.

The build adds the homepage header and footer and the article menu from
`website/blog-nav.html` to the blog index and every article in `website/dist/blog/`.
When adding a post, link it from the menu and `website/dist/blog.html`. Preview
`website/site/` to see the shared navigation.

The Software cards link to the [App Quick Start](dist/blog/app-quick-start.html),
[Desktop guide](dist/blog/desktop-guide.html) and [Bitfocus Companion guide](dist/blog/bitfocus-companion.html).
The Worker redirects old `/app-quick-start` and `/bitfocus` bookmarks, including
their `.html` variants. Keep the two redirect pages in `dist/` for static mirrors.

The [LoRa band guide](dist/blog/lora-bands.html) covers the M5 TX, M5 RX and
recognised T-Beam Supreme RX. Desktop reads published prereleases directly from
GitHub. Confirm that its installer recognises the version and all three role
archives before advertising a new build. Keep the setup and Desktop guides in sync.

Run the small behavior/integrity check with:

```sh
node website/check.mjs
node --test website/ui.test.mjs website/flash.test.mjs
```

The interactive connection diagram at `#system` groups seven examples under
Simple and Advanced. **Try Next** cycles a local three-slide illustration.
The backup example can simulate an internet outage. The SuperPointer preview
mirrors a halo on two charts. Drag on either chart or choose Tuesday or Friday.
The Background example advances slides behind a notes window. These demos
run locally. Without JavaScript all seven diagrams remain visible.

The country selector
in the shared header sets the Pro and comparison currencies and hardware retailer
region. The Worker supplies a country without caching it. Static previews use the
browser region, with Australia as the fallback. Manual country choices persist
in local storage until the visitor chooses **Detect automatically**.
Australia, New Zealand, the US and Europe have dedicated retailer lists. Other
countries see international links. Changing just the display currency applies
to the current page.

Prices use [Frankfurter reference rates](https://frankfurter.dev/) against AUD.
The comparison retains published USD and GBP plan amounts when displaying
those currencies. Failed conversions leave all prices labelled in AUD.
Checkout remains in AUD.

Source: <https://github.com/Baralabite/uberclicker>. Local functionality and source remain free under MIT; Cloud Channels are an optional paid Pro feature.

Production is served by the `clikka-website` Cloudflare Worker, using `wrangler.jsonc`. Deploy from the repository root after building with:

```sh
./cloud/node_modules/.bin/wrangler deploy --config website/wrangler.jsonc
```

Cloudflare proxies the apex/www DNS records and routes their traffic to the Worker. Both domains have working HTTPS. The old `/app/` and `/flash/` links redirect to Get Started. The existing GitHub Pages workflow remains a legacy mirror/build check; it does not deploy updates to Cloudflare. See [deployment](../docs/deployment.md) for the current manual release commands and historical Pages evidence.

[Cloudflare Web Analytics](https://dash.cloudflare.com/ecb7d7f0a38ffceb8ad7f96c022b43f2/web-analytics) is enabled for `clikka.org` through automatic setup, excluding visitors in the EEA, UK and Switzerland. The dashboard reports visits, page views, referrers and page performance. Cloudflare injects its analytics beacon at the edge.

See `docs/website-design.md` for decisions, sources, checks and known limits. `qa/` contains browser review screenshots; it is outside the served directory.

## Cloud activity

The homepage checks the activity snapshot and shows the globe above pricing
when at least three Cloud accounts have confirmed clicks with a known region
in the last 24 hours. While visible, the globe subscribes to the read-only live feed at
`wss://api.clikka.org/v1/activity/live`, including in local previews. On networks
that block WebSockets it falls back to the [activity snapshot](https://api.clikka.org/v1/activity)
and retries the live connection. The globe never simulates activity or replays old pulses.
See the [relay notes](../docs/cloud.md#public-globe) for the data sent and retained.

## Included third-party assets

- Globe land dots in `dist/globe-land.mjs` are derived from public domain Natural Earth 4.1.0 land at 1:110m via [world-atlas 2.0.2](https://github.com/topojson/world-atlas). Each row samples latitude in 1.55° steps with equally spaced longitude cell centres, scaled by the cosine of latitude.

- Three.js 0.170.0, MIT: `dist/vendor/THREE-LICENSE.txt`.
- Barlow and Barlow Condensed, SIL Open Font License: `dist/assets/Barlow-OFL.txt` and `Barlow-Condensed-OFL.txt`.
- The procedural mesh and fallback SVG were authored for this preview.
- T-Beam Supreme receiver: `dist/assets/hardware/lilygo-t-beam-supreme.jpg` is the [official LILYGO product photograph](https://lilygo.cc/products/t-beam-supreme), retrieved 2026-11-01 from its [image CDN](https://lilygo.cc/cdn/shop/files/LILYGO-T-BEAM_10_3bb84be5-da09-4626-8b93-99be997d49b8.jpg?v=1739257071&width=1000). Image rights remain with LILYGO.
- esptool-js 0.7.0 (Apache-2.0) and pako 2.1.0 (MIT/Zlib): `dist/flash/vendor/`.
- App dependency notices and the project license are copied with the app bundle.

### Accessories

The homepage `#prints` section links to every STL in `cad/exports` and
`cad/rack-1u/exports` and two T-Beam 3MF files. Publish the matching exports
and guides on GitHub's `main` branch before deploying. Update the verified
count only after printing new parts. The 1280 × 800 WebP images in `dist/assets/hardware/` are Blender
renders of the [M5 docks](../cad/charging-dock.scad) (both bay counts in
assembly view), [T-Beam case](../cad/tbeam-supreme.scad) and
[1U rack](../cad/rack-1u/rack.scad) (with `pull_out=2`). Refresh the renders
when the assemblies change. The website build only needs the finished images.
Wrangler runs `node website/check-prints.mjs --site` from the repository root before uploading the built
site. A build missing the Accessories section, renders or print downloads fails
this check. Rebuild from the latest shared sources before deploying.

### Presentation software marquee

The homepage logo strip uses local assets in `dist/assets/software/`, displayed
in greyscale with CSS. It scrolls continuously across the full viewport width;
reduced motion displays one wrapping, stationary set. The second animated set is hidden
from assistive technology. No JavaScript or dependencies are needed for the marquee.

Logo sources (retrieved 2026-11-01; trademarks remain with their respective owners):

- `powerpoint.svg`: [Microsoft PowerPoint via Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Microsoft_Office_PowerPoint_(2025%E2%80%93present).svg), Microsoft application icon.
- `propresenter.svg`: [ProPresenter](https://www.propresenter.com/), official navigation wordmark.
- `easyworship.svg`: [EasyWorship](https://easyworship.com/), official inline wordmark, with its styles bundled and SVG viewBox casing normalized for standalone use.
- `proclaim.svg`: [Proclaim](https://proclaim.logos.com/), official navigation wordmark.
- `openlp.png`: [OpenLP](https://openlp.org/assets/images/logo.png), official application icon.
- `bitfocus-companion.png`: [Bitfocus Companion](https://bitfocus.io/companion), official product icon from `/assets/products/companion/companion.png`.
- `freeshow.png`: [FreeShow](https://freeshow.app/images/favicon.png), official application icon.

## Hero previews and footer

The hero shows the procedural ThinkNode M5 and iPhone models side by side, with
local SVG fallbacks when WebGL is unavailable. The pair pivots subtly around its
shared centre with pointer movement. `python3 scripts/build-hero-screen.py`
compiles the real firmware renderer and updates `assets/m5-tx-screen.png` and its
embedded fallback with example name Joe Presenter. The iPhone Cue illustration
shows paired Cloud mode with an example code. When updating
`assets/iphone-cue-screen.svg`, refresh the embedded copy in
`assets/iphone-fallback.svg` for the WebGL fallback.
Both models respect reduced-motion preferences.

The standalone promo files remain available by direct URL under
`/assets/promo/`. The homepage does not link to or load them.

To refresh the promo from the master, run these commands in the repository
root before building the site. The build copies only the web files.

```sh
for height in 720 1080; do
  if [ "$height" = 720 ]; then peak=1800k; buf=3600k; else peak=3400k; buf=6800k; fi
  ffmpeg -i promo/Clikka.mp4 -vf "scale=-2:${height}:flags=lanczos" \
    -c:v libx264 -preset slow -crf 24 -maxrate "$peak" -bufsize "$buf" -g 60 \
    -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart \
    "website/dist/assets/promo/clikka-$height.mp4"
done
cwebp -resize 960 540 -q 82 promo/Clikka.jpg -o website/dist/assets/promo/clikka.webp
```

The dark accent footer links to GitHub Issues, the MIT license and `privacy.html`.
The privacy contact uses the existing project account address documented in
`docs/cloud.md`: `info@qcecollective.com`.

## Clikka Desktop installation

Clikka Desktop embeds the USB installer prepared by `app/scripts/installer.mjs`. The public build in `website/site/` includes firmware release files and omits the shared app and browser installer.

The homepage highlights the matching desktop installer or mobile store when it recognises the platform. The Worker streams
the latest complete Desktop build’s EXE, universal DMG and AppImage as attachments
through `/download/companion?os=windows`, `?os=mac` and `?os=linux`. If the release
or file is unavailable, these routes return HTTP 503. Only **Other** uses
`/download/companion` to open the GitHub release, including the Linux DEB package,
or the Desktop release list if the lookup fails.

The download buttons use Apple and Linux icons from Simple Icons v13 (CC0), with a Windows pane icon drawn as SVG.

ThinkNode M5 product photo: [ameriDroid product listing](https://ameridroid.com/products/thinknode-m5-meshtastic-radio-1), image MSD2573.jpg (retrieved 2026-11-02).

## Bitfocus Companion module

The homepage and [Bitfocus Companion setup page](dist/blog/bitfocus-companion.html) use
`/download/bitfocus`. The Worker redirects to the newest published
`clikka-cloud-*.tgz` from `.github/workflows/bitfocus.yml` or to the module
release list when no package is available.
