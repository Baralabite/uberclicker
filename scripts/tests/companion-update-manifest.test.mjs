import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";

test("Clikka Desktop feed maps each installer and refuses missing or mismatched signatures", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "clikka-updater-"));
  try {
    const version = "0.42.1", tag = "companion-build-123-1";
    const output = path.join(directory, "latest.json");
    const script = fileURLToPath(new URL("../companion-update-manifest.mjs", import.meta.url));
    const run = (candidate = version) => execFileSync(process.execPath, [script, directory, candidate, tag, output], { stdio: "pipe" });
    const signature = Buffer.from("untrusted comment: test fixture\nfixture\ntrusted comment: timestamp:1\tversion:" + version + "\nfixture\n").toString("base64");
    for (const extension of ["app.tar.gz", "exe", "deb", "AppImage"]) {
      const file = path.join(directory, "Clikka.Desktop." + extension);
      await writeFile(file, "package");
      await writeFile(file + ".sig", signature);
    }
    run();
    const manifest = JSON.parse(await readFile(output));
    assert.equal(manifest.version, version);
    assert.equal(manifest.platforms["darwin-aarch64-app"].url, manifest.platforms["darwin-x86_64-app"].url);
    assert.ok(manifest.platforms["windows-x86_64-nsis"].url.endsWith(".exe"));
    assert.ok(manifest.platforms["linux-x86_64-deb"].url.endsWith(".deb"));
    assert.ok(manifest.platforms["linux-x86_64-appimage"].url.endsWith(".AppImage"));
    assert.throws(() => run("0.42.2"), /expected signed version/);
    await writeFile(path.join(directory, "Clikka.Desktop.exe.sig"), "");
    assert.throws(run, /Missing updater artifact or signature/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
