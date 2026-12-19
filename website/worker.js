const firmwareOrigin = "https://github.com/Baralabite/uberclicker/releases/download/";

async function firmwareFile(pathname, request, env) {
  const feed = /^\/flash\/releases\/(ota(?:-tx|-rx|-tbeam)?\.json)$/.exec(pathname);
  const image = /^\/flash\/releases\/([0-9]+\.[0-9]+\.[0-9]+-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)(?:\/(tx|rx|tbeam))?\/firmware\.bin$/.exec(pathname);
  if (!feed && !image) return null;
  if (image && image[1].length > 31) return new Response(null, { status: 404 });
  const variants = { tx: "thinknode-m5-tx.bin", rx: "thinknode-m5-rx.bin", tbeam: "tbeam-supreme-rx.bin" };
  const remote = feed ? "firmware-ota/" + feed[1] : "v" + image[1] + "/" + (variants[image[2]] || "firmware.bin");
  try {
    const upstream = await fetch(firmwareOrigin + remote);
    if (upstream.status === 404) return env.ASSETS.fetch(request);
    if (!upstream.ok) return new Response("Firmware release unavailable", { status: 503 });
    const data = await upstream.arrayBuffer();
    if (data.byteLength < 1 || data.byteLength > (feed ? 8192 : 0x400000)) {
      return new Response("Invalid firmware release", { status: 502 });
    }
    return new Response(request.method === "HEAD" ? null : data, { headers: {
      "Content-Type": feed ? "application/json" : "application/octet-stream",
      "Content-Length": String(data.byteLength),
      "Cache-Control": feed ? "public, max-age=60" : "public, max-age=86400"
    } });
  } catch {
    return new Response("Firmware release unavailable", { status: 503 });
  }
}

const companionReleases = "https://github.com/Baralabite/uberclicker/releases";
const companionReleaseTag = /^companion-build-(\d+)-(\d+)$/;
const companionInstallers = [".dmg", ".exe", ".deb", ".AppImage"];

async function latestCompanionRelease() {
  let latest;
  try {
    const response = await fetch("https://api.github.com/repos/Baralabite/uberclicker/releases?per_page=100", {
      headers: { "Accept": "application/vnd.github+json", "User-Agent": "Clikka-Website" },
      cf: { cacheEverything: true, cacheTtl: 60 },
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) {
      for (const release of await response.json()) {
        const tag = companionReleaseTag.exec(release.tag_name);
        if (!tag || release.draft || !companionInstallers.every(extension =>
          release.assets?.some(asset => asset.state === "uploaded" && asset.size > 0 && asset.name.endsWith(extension)))) continue;
        const run = Number(tag[1]), attempt = Number(tag[2]);
        if (!latest || run > latest.run || (run === latest.run && attempt > latest.attempt)) {
          latest = { tag: tag[0], run, attempt };
        }
      }
    }
  } catch { /* Fall back to the Companion release list if GitHub is unavailable. */ }
  return new Response(null, { status: 302, headers: {
    Location: latest ? companionReleases + "/tag/" + latest.tag : companionReleases + "?q=companion-build",
    "Cache-Control": "no-store",
  } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (["GET", "HEAD"].includes(request.method) && url.pathname.startsWith("/flash/releases/")) {
      const firmware = await firmwareFile(url.pathname, request, env);
      if (firmware) return firmware;
    }
    if (/^\/(app(?:\/.*)?|flash(?:\/(?:index\.html)?)?)$/.test(url.pathname)) return Response.redirect("https://clikka.org/#downloads", 302);
    if (["uberclicker.com", "www.uberclicker.com"].includes(url.hostname) &&
        !url.pathname.startsWith("/flash/releases/")) {
      url.protocol = "https:";
      url.host = "clikka.org";
      return Response.redirect(url, 308);
    }
    if (["GET", "HEAD"].includes(request.method) && url.pathname === "/download/companion") return latestCompanionRelease();
    if (url.pathname === "/api/country") return Response.json({ country: request.cf?.country ?? null }, { headers: { "Cache-Control": "no-store" } });
    return env.ASSETS.fetch(request);
  }
};
