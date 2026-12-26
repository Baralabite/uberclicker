import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.js";

test("firmware download follows the published OTA feed to its GitHub release", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ version: "1.0.0" }));
  const response = await worker.fetch(new Request("https://clikka.org/download/firmware"), {});
  assert.equal(response.headers.get("location"), "https://github.com/Baralabite/uberclicker/releases/tag/v1.0.0");
});

test("firmware feeds and images are proxied from the correct published release", async t => {
  const urls = [];
  t.mock.method(globalThis, "fetch", async url => {
    urls.push(url);
    return new Response(new Uint8Array([1, 2, 3]));
  });
  const env = { ASSETS: { fetch: async () => new Response("fallback") } };
  for (const [path, asset] of [
    ["ota.json", "firmware-ota/ota.json"],
    ["ota-tx.json", "firmware-ota/ota-tx.json"],
    ["ota-tbeam.json", "firmware-ota/ota-tbeam.json"],
    ["1.0.0/tx/firmware.bin", "v1.0.0/thinknode-m5-tx.bin"],
    ["0.1.0-ci.42.1/tbeam/firmware.bin", "v0.1.0-ci.42.1/tbeam-supreme-rx.bin"],
    ["0.1.0-ci.42.1/rx/firmware.bin", "v0.1.0-ci.42.1/thinknode-m5-rx.bin"],
    ["0.1.0-ci.42.1/firmware.bin", "v0.1.0-ci.42.1/firmware.bin"],
  ]) {
    const response = await worker.fetch(new Request("https://clikka.org/flash/releases/" + path), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-length"), "3");
    assert.deepEqual(Array.from(new Uint8Array(await response.arrayBuffer())), [1, 2, 3]);
    assert.equal(urls.at(-1), "https://github.com/Baralabite/uberclicker/releases/download/" + asset);
  }
});

test("firmware proxy retains legacy mirrored releases after a missing upstream asset", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));
  const response = await worker.fetch(new Request("https://clikka.org/flash/releases/ota.json"), {
    ASSETS: { fetch: async () => new Response("mirrored") },
  });
  assert.equal(await response.text(), "mirrored");
});
