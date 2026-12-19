# Website deployment

## Cue keys and source details on 19 December 2026

Cloudflare routed 100% of traffic to Worker `131f0297-7ae5-40c3-8c35-f7849c3c37fa`. This deployment adds cue key validation and source forwarding to `ab17f5b6-1f5e-4e74-b9d7-9acbce189f57`. It uses the existing clicker name and WebSocket session for source details. The bindings and runtime matched the previous version, and D1 remained at migration 0005.

The live bundle matched the isolated test build byte for byte. Local WebSocket tests covered direct and linked senders, legacy key fallback, mismatched keys, acknowledgements and reconnects. Production checks covered relay health and account configuration. No live presentation cues were sent. [Testing USB and Cloud together](redundant-clicks.md) requires compatible TX and RX firmware.

## TX reconnect fix on 19 December 2026

Cloudflare deployed Worker version `ab17f5b6-1f5e-4e74-b9d7-9acbce189f57` to 100% of traffic. It contains only the account clicker reconnect changes on top of `c7151448-e394-482e-98ed-4ecd3fdcf8e5`. The deployed bundle matched the isolated test build. Bindings and the production database schema stayed unchanged at migration 0005.

A ThinkNode M5 TX that had repeatedly received HTTP 409 reconnected after two restarts. Both times it registered with HTTP 200, linked to its existing account and synchronized its clock. The local relay test verified first-cue delivery and acknowledgement with an armed listener across a TX restart. No live presentation cue was sent during verification.

## Bitfocus Companion module releases

The **Bitfocus Companion module** GitHub Actions workflow runs the module and shared Cloud cue tests, type-checks the source, and builds the importable `clikka-cloud-<version>.tgz` archive. Relevant pushes to `main` and manual dispatches on `main` publish an independent prerelease tagged `bitfocus-build-<run ID>-<attempt>` after the package passes. Pull requests and dispatches on other branches build and test only.

The [Bitfocus Companion module releases](https://github.com/Baralabite/uberclicker/releases?q=bitfocus-build) contain the package and source commit. The [website setup page](https://clikka.org/bitfocus.html) links to these releases. It is included in `scripts/build-website.mjs` and is deployed with the public site using the existing Cloudflare website deployment command below.

## Update publication

The firmware release workflow builds all four board/role variants and updates
the GitHub `firmware-ota` release manifests after publishing versioned binaries.
Deploy the website Worker using the usual website deployment command once the
new firmware proxy route is merged. Subsequent firmware releases are served
through that route without another website deployment.

Companion's main-branch workflow assigns a unique increasing version from the
workflow run and attempt, signs the updater artifacts using the repository's
`TAURI_SIGNING_PRIVATE_KEY` Actions secret (and optional
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`), and publishes a version-specific release.
The `companion-updates` release provides the stable `latest.json` URL.
The embedded public key and version-bound Tauri signatures verify downloads.
Keep the signing key securely backed up; changing it requires distributing a
new Companion build containing the replacement public key.
Include `[local mac signing]` in the main push commit message to leave the
Companion release in draft and the live feed unchanged. Sign and notarize the
universal app and DMG, rebuild the app archive, sign it with the updater key
for the same version, and regenerate `latest.json` with
`scripts/companion-update-manifest.mjs`. Replace those draft assets and update
the signing notes before publication. Verify the published assets before
uploading the new manifest to `companion-updates`.

PR builds create ordinary unsigned installers without access to that signing
key. OS publisher signing and notarization are separate from updater signing.

The App Store listing and Google Play delivery track determine the versions
offered to phones. Publish an updated mobile build through the stores as usual.

## Clikka domain cutover

- Marketing and privacy: [clikka.org](https://clikka.org) and [www.clikka.org](https://www.clikka.org).
- Companion accounts and billing: `app.clikka.org` with D1, Durable Objects and Cloudflare Email Service.
- Relay: `wss://api.clikka.org`; active Pro entitlement required per destination.
- Store reviewer stage: `review.clikka.org`. See the [store review package](../app/store-review/README.md).
- Pricing: AUD $25/year per channel with one calendar month free. Stripe Checkout, signed webhooks and customer portal are configured. The user confirmed live magic-link sign-in and Checkout.
- **Get Started** opens the Companion download section. The retired app, setup and flash pages direct visitors there. The Stripe return page prompts users to reopen Companion.

On 16 December 2026 (AEST), Cloudflare activated the Clikka zone and the three Workers were deployed. The account and relay version is `c7151448-e394-482e-98ed-4ecd3fdcf8e5`, the website version is `6e3f2843-4875-4e20-96c7-520e58ce2f78`, and the reviewer stage version is `185bf733-b384-4600-ade6-4c91c9f6227b`. D1 applied migration `0005_channel_capacity.sql`, and Cloudflare enabled outbound sending for `clikka.org`.

HTTPS passed on the site, account, relay and reviewer hosts. Both reviewer stages paired a new sender, moved through slides 1 → 2 → 3 → 2, and recognized the pairing after reconnect. The Google stage test ran the Clikka Android app in an emulator. The Apple stage test ran the shared app sender client against the live stage.

On 2 November 2026, website Worker version `6604d144-3472-4fd8-9942-64b670e667ab` and cloud Worker version `bf795706-dab8-431d-b660-bc0716a0d146` retired the hosted UI. [Companion installers](https://github.com/Baralabite/uberclicker/releases/tag/companion-build-41439987992-1) with native account sign-in were published for macOS, Windows and Linux before cutover. The account API, desktop billing return page, relay health and OTA feed were checked in production. The retirement deployment used the released database schema.

Cloud Worker version `c5167e74-2566-4167-b651-43f09e023ff5` added the authenticated channel listener endpoint and relay support for Companion’s **Enable output** button on 2 November 2026. It uses the existing production schema and checks channel ownership and Pro access before issuing a receive-only credential.

Activate the Clikka zone in the existing Cloudflare account and verify DNS and TLS on all five hosts before shipping clients. The website uses Worker routes on proxied DNS records. The API and reviewer stage use Worker custom domains. All three use the existing Workers so their Durable Objects, D1 data and reviewer secrets remain available. The original API and OTA paths support installed clients and published firmware. Old website pages redirect to Clikka. Verify the Clikka login sender, move the Stripe webhook to the new account host, and update any old name in Stripe Checkout, product and portal branding. If Google OAuth is enabled, register the new callback before testing sign-in.

Smoke-test HTTPS for the website, support and privacy pages, phone registration and pairing, WebSocket cue delivery, both reviewer stages, account email and billing. Test an upgrade from build 1 with an existing phone pairing and use the same store app identifiers. The firmware keeps its OTA project identifier so installed devices can accept future branded builds.

Production deployment is manual from this workspace:

```sh
npm ci --prefix app
npm ci --prefix cloud
node scripts/build-website.mjs
node website/check.mjs
npm run check --prefix cloud
npm test --prefix cloud
(cd cloud && npx wrangler d1 migrations apply DB --remote && npm run deploy)
./cloud/node_modules/.bin/wrangler deploy --config website/wrangler.jsonc
```

Secrets are encrypted in the Worker, not in this repository. See [cloud setup](cloud.md) for auth/Stripe configuration. Google sign-in awaits OAuth credentials. GitHub Actions' existing Pages job still builds/mirrors legacy assets; pushing source alone does not update Cloudflare. No new CI deployment credential was created.

Annual-only pricing was deployed on 1 November 2026:

- Cloud Worker: `ed0d7271-8ac5-40ee-b41e-88b079c5fb6f`; website Worker: `52d89e94-f062-4a73-912d-6bcd32f6f303`.
- Stripe's AUD $25/year price is the product default; the monthly price is archived. The product description and checkout retain the first calendar month free, per channel. No existing subscriptions required migration.
- Apex/www pricing and the deployed app bundle were verified. All 48 app tests, 19 cloud tests, type checks, build and website integrity checks passed. No live payment or renewal was performed.

The simplification update was deployed on 1 November 2026 from commit `dbc7962`:

- Cloud Worker version: `a9e96e09-ffbf-4790-9e01-cb7d7277f389`.
- Website Worker version: `e9d631ea-17ec-4da5-86eb-b52768167bde`.
- D1 migrations `0003_clickers.sql` and `0004_clicker_links.sql` applied successfully.
- App, apex/www website, application bundle, installer validator and release index returned HTTP 200 and matched local bytes. Native registration preflight returned HTTP 204 with the required CORS headers.
- Live clicker registration, browser-authenticated pairing and offline-revocation recovery passed. The temporary unclaimed smoke-test record was removed.

Validation: 48 shared-app tests, 17 cloud tests, 21 desktop tests, 13 installer/mirror tests and 13 release-packaging tests passed. Firmware host/configuration/UI/OTA checks passed, and all three firmware build variants succeeded. Android debug, unsigned iOS simulator and macOS Companion packages built locally; both phone builds also passed GitHub Actions. One local OS-login-registration test remained intentionally ignored. Physical hardware, signed iPhone/store distribution, live Stripe renewal charging and signed webhook delivery after a completed subscription remain untested; Checkout itself was user-verified.

## Historical GitHub Pages deployment (superseded)

The notes below record the previous hosting setup and its old HTTPS limitation; they are not the current production configuration.


The public repository is [Baralabite/uberclicker](https://github.com/Baralabite/uberclicker). The website was deployed and verified at [GitHub Pages](https://baralabite.github.io/uberclicker/) on 29 October 2026. The user then confirmed preserving **uberclicker.com** for domain hookup; the Pages address now redirects there. Custom-domain DNS propagation and HTTPS remain pending. Device design remains under review. The project operates noncommercially under the MIT license.

GitHub Actions publishes `website/dist` on pushes to `main` and after successful
firmware publication, using the existing Pages environment and custom domain
**uberclicker.com**. The workflow builds the real browser app, runs site/flasher
checks and mirrors exact verified release assets. Firmware build/prerelease creation
uses `.github/workflows/firmware.yml`. Stable tags remain blocked pending physical
acceptance. The dock is an unmeasured fit prototype, with checked meshes.

During final integration on 29 October, GitHub's Pages health API reported both
apex and `www` DNS valid, pointed to Pages and HTTPS-eligible, with no non-Pages IP.
It still reported `responds_to_https:false` / `peer_failed_verification`; the Pages
certificate was absent and ordinary HTTPS requests failed hostname verification.
The custom domain remains preserved. Hosted Web Bluetooth/Web Serial cannot work
until trusted HTTPS is available; localhost and native development builds are
separate options. No certificate warning was bypassed.

## Experimental implementation deployment

The completed firmware/app/UI integration is published as
[v0.2.0-experimental.1](https://github.com/Baralabite/uberclicker/releases/tag/v0.2.0-experimental.1).
[Pages deployment](https://github.com/Baralabite/uberclicker/actions/runs/40851345405)
serves the real app at `/app/`, current TX review at `/device-preview.html` and
installer at `/flash/`. The homepage, app entry, review and installer source bytes
were verified through GitHub's HTTP origin with the preserved domain Host header.
The release index, versioned manifest/four images and compatible OTA feed match
published GitHub assets exactly. This verifies deployment bytes, not trusted HTTPS
or an actual device installation.

GitHub still reports `cname:uberclicker.com`, `https_certificate:null` and
`https_enforced:false`. Secure hosted BLE/Serial and device OTA remain blocked until
certificate provisioning completes. No TLS verification was bypassed. See
[integration evidence](integration-checks.md) and [installation](flashing.md).

## Deployment verification

- [Initial deployment run](https://github.com/Baralabite/uberclicker/actions/runs/40829738216) and [verification documentation deployment](https://github.com/Baralabite/uberclicker/actions/runs/40830266269) completed successfully.
- All 12 published files, including HTML, CSS, JavaScript, Three.js, fonts and the fallback illustration, returned HTTP 200 under `/uberclicker/` and matched the local source bytes.
- The live Three.js model rendered and responded to pointer movement. Header/footer repository links and the MIT license link point to the public repository.
- Desktop (1280 × 720) and mobile (390 × 844) browser checks found no horizontal overflow or console warnings/errors. Sample Previous/Next actions, connection selection and the factory-reset disclosure worked.
- Production captures are saved locally in ignored `website/qa/`: `production-desktop.jpg`, `production-model-pointer.jpg` and `production-mobile.jpg`.

A custom-domain setting initially redirected visitors to the parked domain. It was temporarily cleared for the checks above, then restored externally during DNS setup; the user explicitly confirmed preserving it. This verification session did not change DNS records.

At 16:38 AEST on 29 October 2026, authoritative DNS returned all four GitHub Pages A records below and `www` pointed to `baralabite.github.io`. Recursive resolvers disagreed: one returned the GitHub addresses while another retained `192.64.119.174`. Direct HTTP requests to GitHub’s IP with the `uberclicker.com` host returned all 12 published files (200), matching source bytes, but normal browser navigation still encountered the stale parking redirect. GitHub had no HTTPS certificate yet. Recheck normal apex/`www` navigation and enable HTTPS once propagation and certificate issuance finish.

## Connect uberclicker.com

The custom domain is saved in GitHub and authoritative DNS already matches these records; propagation and certificate issuance are still in progress. For reference, follow [GitHub’s custom-domain guide](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site):

1. Optionally verify ownership first using the exact TXT record GitHub generates; verification is recommended.
2. In the repository’s Settings → Pages, save **uberclicker.com** as Custom domain **before changing DNS**.
3. In the authoritative DNS provider, add these records, with TTL **Auto**:

| Type | Host | Value |
| --- | --- | --- |
| A | @ | 185.199.108.153 |
| A | @ | 185.199.109.153 |
| A | @ | 185.199.110.153 |
| A | @ | 185.199.111.153 |
| CNAME | www | baralabite.github.io |

The CNAME contains no protocol or repository path. Replace only conflicting parking records for `@` and `www`, including the observed `192.64.119.174` and `parkingpage.namecheap.com` values if still present. Preserve mail, TXT, and unrelated records; these values do not establish who operates the authoritative DNS.

Allow up to 24 hours for propagation. Once GitHub’s DNS check succeeds and its certificate is available, enable **Enforce HTTPS**; certificate availability can also take up to 24 hours. Verify both apex and `www` resolve and load successfully. An Actions-based deployment does not require a source `CNAME` file.
