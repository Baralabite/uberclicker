import { VERSION } from "./dist/flash/validate.mjs";

const firmwareOrigin = "https://github.com/Baralabite/uberclicker/releases/download/";

async function firmwareFile(pathname, request, env) {
  const feed = /^\/flash\/releases\/(ota(?:-tx|-rx|-tbeam)?\.json)$/.exec(pathname);
  const image = /^\/flash\/releases\/([^/]+)(?:\/(tx|rx|tbeam))?\/firmware\.bin$/.exec(pathname);
  if (!feed && !image) return null;
  if (image && (!VERSION.test(image[1]) || image[1].length > 31)) return new Response(null, { status: 404 });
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
async function latestFirmwareRelease() {
  let location = companionReleases + "?q=v";
  try {
    const feed = await fetch(firmwareOrigin + "firmware-ota/ota.json", { signal: AbortSignal.timeout(5000) });
    if (feed.ok) {
      const { version } = await feed.json();
      if (typeof version === "string" && version.length <= 31 && VERSION.test(version)) {
        location = companionReleases + "/tag/v" + version;
      }
    }
  } catch { /* Fall back to the GitHub release list. */ }
  return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
}
const companionReleaseTag = /^companion-build-(\d+)-(\d+)$/;
const bitfocusReleaseTag = /^bitfocus-build-(\d+)-(\d+)$/;
const isModulePackage = asset => /^clikka-cloud-[\w.+-]+\.tgz$/.test(asset.name);
const desktopFormats = new Map([["windows", ".exe"], ["mac", ".dmg"], ["linux", ".AppImage"]]);
const companionInstallers = [...desktopFormats.values(), ".deb"];

async function latestBuild(tagPattern, hasInstallers) {
  let latest;
  try {
    const response = await fetch("https://api.github.com/repos/Baralabite/uberclicker/releases?per_page=100", {
      headers: { "Accept": "application/vnd.github+json", "User-Agent": "Clikka-Website" },
      cf: { cacheEverything: true, cacheTtl: 60 },
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) {
      for (const release of await response.json()) {
        const tag = tagPattern.exec(release.tag_name);
        if (!tag || release.draft) continue;
        const assets = release.assets?.filter(asset => asset.state === "uploaded" && asset.size > 0);
        if (!assets || !hasInstallers(assets)) continue;
        const run = Number(tag[1]), attempt = Number(tag[2]);
        if (!latest || run > latest.run || (run === latest.run && attempt > latest.attempt)) {
          latest = { tag: tag[0], run, attempt, assets };
        }
      }
    }
  } catch { /* The release lookup is unavailable. */ }
  return latest;
}

async function bitfocusDownload() {
  const latest = await latestBuild(bitfocusReleaseTag, assets => assets.some(isModulePackage));
  const location = latest
    ? companionReleases + "/download/" + latest.tag + "/" + encodeURIComponent(latest.assets.find(isModulePackage).name)
    : companionReleases + "?q=bitfocus-build";
  return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
}

async function companionDownload(request, os) {
  const latest = await latestBuild(companionReleaseTag, assets =>
    companionInstallers.every(extension => assets.some(asset => asset.name.endsWith(extension))));
  if (os === null) {
    const location = latest ? companionReleases + "/tag/" + latest.tag : companionReleases + "?q=companion-build";
    return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
  }

  const extension = desktopFormats.get(os);
  const installer = extension && latest?.assets.find(asset => asset.name.endsWith(extension));
  if (installer) {
    const url = companionReleases + "/download/" + latest.tag + "/" + encodeURIComponent(installer.name);
    try {
      // Follow GitHub's redirects server-side and stream the file without buffering it.
      const file = await fetch(url, { method: request.method, redirect: "follow" });
      if (file.status === 200 && file.headers.get("Content-Type")?.startsWith("application/octet-stream")) {
        const filename = installer.name.replace(/[^a-zA-Z0-9._ -]/g, "_");
        return new Response(file.body, { headers: {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": 'attachment; filename="' + filename + '"',
          "Content-Length": String(installer.size),
          "Cache-Control": "no-store",
        } });
      }
      await file.body?.cancel();
    } catch { /* Report a failed download locally. */ }
  }
  return new Response(request.method === "HEAD" ? null : "Clikka Desktop download unavailable. Please try again later.", {
    status: 503, headers: { "Cache-Control": "no-store" },
  });
}

// The static asset binding may return the entire movie even for a Range request.
// Stream only the requested bytes, including short probes and seeks near the end.
async function copyRange(body, writable, start, end) {
  const reader = body.getReader();
  const writer = writable.getWriter();
  let offset = 0;
  try {
    while (offset <= end) {
      const { value, done } = await reader.read();
      if (done) throw new Error("Incomplete video asset");
      if (offset + value.length > start) {
        await writer.write(value.subarray(Math.max(0, start - offset), end + 1 - offset));
      }
      offset += value.length;
    }
    await writer.close();
  } catch (error) {
    await writer.abort(error);
  } finally {
    await reader.cancel();
  }
}

async function promoVideo(request, env) {
  const asset = await env.ASSETS.fetch(request);
  const size = Number(asset.headers.get("Content-Length") || asset.headers.get("X-Video-Length"));
  if (asset.status !== 200 || !size) return asset;
  const headers = new Headers(asset.headers);
  headers.delete("X-Video-Length");
  headers.set("Accept-Ranges", "bytes");
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("Range") || "");
  const validator = request.headers.get("If-Range");
  if (request.method !== "GET" || !range || (!range[1] && !range[2]) ||
      (validator && validator !== headers.get("ETag"))) {
    return new Response(asset.body, { headers });
  }
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
  if (start > end) {
    await asset.body.cancel();
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  headers.set("Content-Length", String(end - start + 1));
  if (start === 0 && end === size - 1) return new Response(asset.body, { status: 206, headers });
  const { readable, writable } = new FixedLengthStream(end - start + 1);
  void copyRange(asset.body, writable, start, end);
  return new Response(readable, { status: 206, headers });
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
    const oldGuide = url.pathname.match(/^\/(bitfocus|app-quick-start)(?:\.html)?\/?$/);
    if (oldGuide && ["GET", "HEAD"].includes(request.method)) {
      url.pathname = oldGuide[1] === "bitfocus" ? "/blog/bitfocus-companion" : "/blog/app-quick-start";
      return Response.redirect(url, 308);
    }
    if (["GET", "HEAD"].includes(request.method) && url.pathname === "/download/companion") {
      return companionDownload(request, url.searchParams.get("os"));
    }
    if (["GET", "HEAD"].includes(request.method) && url.pathname === "/download/bitfocus") return bitfocusDownload();
    if (["GET", "HEAD"].includes(request.method) && url.pathname === "/download/firmware") return latestFirmwareRelease();
    if (["GET", "HEAD"].includes(request.method) && /^\/assets\/promo\/clikka-(720|1080)\.mp4$/.test(url.pathname)) {
      return promoVideo(request, env);
    }
    if (url.pathname === "/api/country") return Response.json({ country: request.cf?.country ?? null }, { headers: { "Cache-Control": "no-store" } });
    return env.ASSETS.fetch(request);
  }
};
