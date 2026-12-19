// Build the static Tauri updater feed from the signed, published release assets.
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const [directory, version, tag, output] = process.argv.slice(2);
if (!directory || !/^\d+\.\d+\.\d+$/.test(version) || !/^companion-build-\d+-\d+$/.test(tag) || !output) {
  throw Error("Expected package directory, release version, tag and output");
}
const files = await readdir(directory, { recursive: true });
const platforms = {};
for (const [suffix, targets] of [
  [".app.tar.gz", ["darwin-x86_64", "darwin-aarch64", "darwin-x86_64-app", "darwin-aarch64-app"]],
  [".exe", ["windows-x86_64", "windows-x86_64-nsis"]],
  [".deb", ["linux-x86_64-deb"]],
  [".AppImage", ["linux-x86_64", "linux-x86_64-appimage"]],
]) {
  const matches = files.filter(file => file.endsWith(suffix + ".sig"));
  if (matches.length !== 1) throw Error(`Expected one signed ${suffix} updater, found ${matches.length}`);
  const signature = (await readFile(path.join(directory, matches[0]), "utf8")).trim();
  const artifact = matches[0].slice(0, -4);
  if (!signature || !files.includes(artifact)) throw Error(`Missing updater artifact or signature for ${suffix}`);
  const signedComment = Buffer.from(signature, "base64").toString("utf8").split("\n")
    .find(line => line.startsWith("trusted comment: "));
  if (!signedComment?.trimEnd().split("\t").includes("version:" + version)) {
    throw Error(`Updater signature is missing the expected signed version: ${suffix}`);
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(path.basename(artifact))) throw Error("Unsafe release asset name");
  const url = `https://github.com/Baralabite/uberclicker/releases/download/${tag}/${encodeURIComponent(path.basename(artifact))}`;
  for (const target of targets) platforms[target] = { signature, url };
}
await writeFile(output, JSON.stringify({ version, platforms }, null, 2) + "\n");
