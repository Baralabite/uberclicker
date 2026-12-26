# Clikka store review

The native apps are free presentation remotes. [LAN](../../docs/lan.md) and direct OSC work locally without an account, subscription or internet connection. Cloud is optional and uses an active channel. To demonstrate Cloud for review, the hosted stage pairs a fresh phone, listens to the production relay and advances a three-slide presentation in the reviewer's browser.

Use the [listing copy and assets](listing.md) for the two existing store records.

## Review instructions for the Cloud demo

1. Open the stage for the relevant store on a second device. Use the access code saved in that store’s private review notes.
2. Keep the stage visible and launch Clikka on the phone. If needed, tap the current mode, select **Cloud** and save. Enter the eight-character code from the phone and choose **Pair phone**. A phone paired on a previous run can send immediately.
3. Tap the large forward arrow twice. The presentation moves from the opening slide to **The live cue** and then **Closing slide**. Tap the small back arrow to return to **The live cue**.
4. Reopen the app to verify that pairing persists. Closing the receiver pauses output. Reopening the stage makes it available again.

[Apple stage](https://review.clikka.org/?stage=Apple) · [Google stage](https://review.clikka.org/?stage=Google) · [Captioned walkthrough](assets/clikka-review-walkthrough.mp4)

## Keeping the stage available

The review Worker has two isolated demo accounts and channels. No physical clicker, customer account, checkout or email verification is required. Its STAGES secret contains the per-store review email, password, access code and channel ID. The Apple and Google reviewer codes unlock only their respective stage. Keep those values out of release notes, public listings and source control. The demo channel grants created for this submission run through 2 November 2027. Renew them before expiry if the stores still need access.

The stage uses the shared ManualClient for the same clock sync, cue freshness checks and acknowledgements as the presentation receiver. To rebuild and deploy the stage from the repository root with the existing Worker secret and the reviewed video:

```sh
app/node_modules/.bin/tsc app/src/manual-client.ts --ignoreConfig --skipLibCheck --target es2022 --module ESNext --outDir app/store-review/stage/public
cp app/store-review/assets/clikka-review-walkthrough.mp4 app/store-review/stage/public/walkthrough.mp4
cloud/node_modules/.bin/wrangler deploy --config app/store-review/stage/wrangler.jsonc
```

The previous submission is archived locally under `app/artifacts/store-review`. The Android release bundle for this update must use the original Play upload key, which is stored outside the repository.
