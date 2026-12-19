import test from "node:test";
import assert from "node:assert/strict";
import { appStoreVersion, compareStoreVersions } from "../src/updates";

test("store version comparison is numeric and rejects invalid versions", () => {
  assert.equal(compareStoreVersions("1.0.10", "1.0.2"), 1);
  assert.equal(compareStoreVersions("1.0", "1.0.0"), 0);
  assert.equal(compareStoreVersions("1.0.1", "1.1"), -1);
  assert.throws(() => compareStoreVersions("unknown", "1.0"));
});

test("Apple lookup accepts only the Clikka store listing", () => {
  assert.equal(appStoreVersion({ results: [{ trackId: 6829728537, bundleId: "com.uberclicker.app", version: "1.0.10" }] }), "1.0.10");
  assert.throws(() => appStoreVersion({ results: [] }));
  assert.throws(() => appStoreVersion({ results: [{ trackId: 6829728537, bundleId: "other", version: "1.0.10" }] }));
});
