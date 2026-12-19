# Clikka website preview

The marketing site directs users to the Companion installers under **Get Started**. Build the public site before previewing or deploying. The firmware release mirror stays available at `/flash/releases/` for device updates.

From the repository root:

```sh
node scripts/build-website.mjs
python3 -m http.server 4173 --bind 127.0.0.1 --directory website/site
```

Open <http://127.0.0.1:4173>. Stop the server with Ctrl+C.

Run the small behavior/integrity check with:

```sh
node website/check.mjs
node --test website/ui.test.mjs website/flash.test.mjs
```

The connection diagram has Simple and Advanced views. Pro pricing converts the
AUD $25 annual charge using [Frankfurter reference rates](https://frankfurter.dev/).
The Worker supplies a visitor country without caching it; static previews fall
back to the browser region. Visitors can also choose a currency. Unsupported
regions or failed rate requests retain the AUD price. Checkout remains in AUD.

Source: <https://github.com/Baralabite/uberclicker>. Local functionality and source remain free under MIT; Cloud Channels are an optional paid Pro feature.

Production is served by the `clikka-website` Cloudflare Worker, using `wrangler.jsonc`. Deploy from the repository root after building with:

```sh
./cloud/node_modules/.bin/wrangler deploy --config website/wrangler.jsonc
```

Cloudflare proxies the apex/www DNS records and routes their traffic to the Worker. Both domains have working HTTPS. The old `/app/` and `/flash/` links redirect to Get Started. The existing GitHub Pages workflow remains a legacy mirror/build check; it does not deploy updates to Cloudflare. See [deployment](../docs/deployment.md) for the current manual release commands and historical Pages evidence.

See `docs/website-design.md` for decisions, sources, checks and known limits. `qa/` contains browser review screenshots; it is outside the served directory.

## Included third-party assets

- Three.js 0.170.0, MIT: `dist/vendor/THREE-LICENSE.txt`.
- Barlow and Barlow Condensed, SIL Open Font License: `dist/assets/Barlow-OFL.txt` and `Barlow-Condensed-OFL.txt`.
- The procedural mesh and fallback SVG were authored for this preview.
- Coming Soon hardware preview: `dist/assets/hardware/lilygo-t-beam-supreme.jpg` is the [official LILYGO product photograph](https://lilygo.cc/products/t-beam-supreme), retrieved 2026-11-01 from its [image CDN](https://lilygo.cc/cdn/shop/files/LILYGO-T-BEAM_10_3bb84be5-da09-4626-8b93-99be997d49b8.jpg?v=1739257071&width=1000). Image rights remain with LILYGO.
- esptool-js 0.7.0 (Apache-2.0) and pako 2.1.0 (MIT/Zlib): `dist/flash/vendor/`.
- App dependency notices and the project license are copied with the app bundle.

### 3D printed hardware

The homepage `#prints` section links directly to STL and 3MF files on GitHub's
`main` branch. The 1280 × 800 WebP images in `dist/assets/hardware/` are Blender
renders of the [M5 docks](../cad/charging-dock.scad) (both bay counts in
assembly view), [T-Beam case](../cad/tbeam-supreme.scad) and
[1U rack](../cad/rack-1u/rack.scad) (with `pull_out=2`). Refresh the renders
when the assemblies change. The website build only needs the finished images.
Wrangler runs `node website/check-prints.mjs --site` from the repository root before uploading the built
site. A build missing the hardware section, renders or print downloads fails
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
matches the paired state in `app/src/sender.ts`, `sender.css` and `main.ts`; it
sends no commands. Both models respect reduced-motion preferences.

The dark accent footer links to GitHub Issues, the MIT license and `privacy.html`.
The privacy contact uses the existing project account address documented in
`docs/cloud.md`: `info@qcecollective.com`.

## Companion installation

Desktop Companion embeds the USB installer prepared by `app/scripts/installer.mjs`. The public build in `website/site/` includes firmware release files and omits the shared app and browser installer.

The Companion download CTA uses Apple and Linux icons from Simple Icons v13 (CC0), with a Windows pane icon drawn as SVG.

ThinkNode M5 product photo: [ameriDroid product listing](https://ameridroid.com/products/thinknode-m5-meshtastic-radio-1), image MSD2573.jpg (retrieved 2026-11-02).

## Bitfocus Companion module

The [Bitfocus Companion setup page](dist/bitfocus.html) is included in the public site build. It links to the independent GitHub module prereleases produced by `.github/workflows/bitfocus.yml` and explains Cloud, local network and trigger setup. The release link stays current as the module is rebuilt.
