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
