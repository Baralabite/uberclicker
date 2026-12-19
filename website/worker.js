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
    if (url.pathname === "/api/country") return Response.json({ country: request.cf?.country ?? null }, { headers: { "Cache-Control": "no-store" } });
    return env.ASSETS.fetch(request);
  }
};
