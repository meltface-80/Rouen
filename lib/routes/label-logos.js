// @ts-check
"use strict";
/*
 * label-logos.js — a label's logo as Rouen keeps it, Discogs' candidates for the logo picker, and a logo set by hand
 * (moved out of index.js unchanged: the two reads in 2.0.10-t38, the setting in 2.0.10-t40; dev/quality.md's order, the
 * label pipeline).
 *
 *   GET  /api/labels/logo-image/:filename  a logo cached under data/cache/logos (downloaded at save time); 404 if absent
 *   GET  /api/labels/logo-candidates?label=<name>  → { candidates: [{ id?, title, img }] }, at most six
 *   POST /api/labels/logo {label, url}  → { ok, storedUrl }: the image downloaded and cached under data/cache/logos, so
 *        any URL works reliably on a phone (a Discogs label page's: its first usable image, by Discogs' Labels API);
 *        not an image, or not reached: the URL as given, and the tile fails gracefully
 *
 * The candidates come first from a Discogs label search (25 results). If none of those has a usable image, the full
 * label of the best name match is read from Discogs' Labels API, whose images[] has URIs even when the search's
 * cover_image is absent.
 */
const fs = require("node:fs");
const path = require("node:path");

const BAD = /no[-_]image|no[-_]label|spacer|avatar|default[-_]label/i;

/**
 * @param {{ get: Function, post: Function }} app
 * @param {{ dir: string, token: () => string, userAgent: string, wait: () => Promise<any>,
 *   http: (url: string, headers: any, timeoutMs: number) => Promise<any>, groupKey: (name: string) => string,
 *   searchTerm: (name: string) => string, setLogo: (groupKey: string, url: string) => void, entries: () => Map<string, any>,
 *   tried: Set<string>, debug: boolean, fetch?: typeof fetch }} d
 *   dir: where logos are cached (index.js's data/cache/logos); token: the Discogs token, read on each request;
 *   wait: the Discogs limiter; groupKey: labelGroupKey; searchTerm: sanitizeDiscogsSearchTerm; setLogo: setLabelLogo;
 *   entries: the labels' map (labelsIndex.map); tried: discogsLogoTried, the logo lookups not to repeat this session;
 *   fetch: the download (the global's, unless a test gives its own)
 */
function mountLabelLogos(app, d) {
  app.get("/api/labels/logo-image/:filename", (/** @type {any} */ req, /** @type {any} */ res) => {
    const filename = path.basename(req.params.filename);
    const filepath = path.join(d.dir, filename);
    if (!fs.existsSync(filepath)) return res.status(404).end();
    res.sendFile(filepath);
  });

  app.get("/api/labels/logo-candidates", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const name = (req.query.label || "").trim();
    if (!name) return res.status(400).json({ error: "label required" });
    const token = d.token();
    if (!token) return res.status(400).json({ error: "Discogs token not configured — add it in Settings" });
    const headers = {
      "Authorization": `Discogs token=${token}`,
      "User-Agent": d.userAgent
    };
    const normTarget = d.groupKey(name);
    try {
      await d.wait();
      const searchTerm = d.searchTerm(name);
      const json = await d.http(
        `https://api.discogs.com/database/search?type=label&q=${encodeURIComponent(searchTerm)}&per_page=25`,
        headers, 10000
      );
      /** @type {any[]} */
      const results = (json && json.results) || [];

      // First pass — use whatever images search results include
      const withImages = results
        .map(r => ({ id: r.id, title: r.title || "", img: r.cover_image || r.thumb || null }))
        .filter(c => c.img && !c.img.endsWith(".gif") && !BAD.test(c.img));
      if (withImages.length) return res.json({ candidates: withImages.slice(0, 6) });

      // No usable images in search results — fetch full label data for best name match.
      // The Labels API images[] array has URIs even when search cover_image is absent.
      const bestMatch = results.find(r => d.groupKey(r.title || "") === normTarget)
        || results.find(r => d.groupKey(r.title || "").includes(normTarget))
        || results[0];
      if (bestMatch && bestMatch.id) {
        await d.wait();
        const labelData = await d.http(
          `https://api.discogs.com/labels/${bestMatch.id}`,
          headers, 10000
        );
        /** @type {any[]} */
        const images = Array.isArray(labelData && labelData.images) ? labelData.images : [];
        const candidates = images
          .filter(i => i.uri && !i.uri.endsWith(".gif") && !BAD.test(i.uri))
          .slice(0, 6)
          .map(i => ({ title: bestMatch.title, img: i.uri }));
        return res.json({ candidates });
      }

      res.json({ candidates: [] });
    } catch (e) {
      res.status(500).json({ error: /** @type {Error} */ (e).message });
    }
  });

  // Manually set (or override) the logo URL for a label tile.
  // Downloads and caches the image locally so any URL (including Discogs page
  // URLs that aren't direct image links) works reliably on mobile.
  // Body: { label: displayName, url: imageUrl }
  app.post("/api/labels/logo", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const { label, url } = req.body || {};
    if (!label) return res.status(400).json({ error: "label required" });
    if (!url)   return res.status(400).json({ error: "url required" });
    const groupKey = d.groupKey(label);
    if (!groupKey) return res.status(400).json({ error: "invalid label name" });

    let imageUrl = url;

    // If the URL is a Discogs label page (or image viewer), extract the label ID
    // and use the Discogs API to get a real i.discogs.com CDN image URL.
    // Handles: discogs.com/label/1495-~scape  and  discogs.com/label/1495-~scape/image/…
    const discogsIdMatch = url.match(/discogs\.com\/label\/(\d+)/i);
    if (discogsIdMatch) {
      try {
        await d.wait();
        const labelData = await d.http(
          `https://api.discogs.com/labels/${discogsIdMatch[1]}`,
          { "Authorization": `Discogs token=${d.token()}`, "User-Agent": d.userAgent },
          10000
        );
        /** @type {any[]} */
        const images = Array.isArray(labelData && labelData.images) ? labelData.images : [];
        const img = images.find(i => i.uri && !i.uri.endsWith(".gif") && !BAD.test(i.uri));
        if (img && img.uri) imageUrl = img.uri;
      } catch (_) { /* Discogs API unavailable — fall through to download the CDN URL directly */ }
    }

    let storedUrl = imageUrl;
    try {
      const ctl = new AbortController();
      const tid = setTimeout(() => ctl.abort(), 15000);
      const resp = await (d.fetch || fetch)(imageUrl, {
        redirect: "follow",
        signal: ctl.signal,
        headers: { "User-Agent": d.userAgent, "Accept": "image/*,*/*;q=0.8" }
      });
      clearTimeout(tid);
      const ct = (resp.headers.get("content-type") || "").toLowerCase();
      if (ct.startsWith("image/")) {
        const ext = ct.includes("png") ? "png" : ct.includes("gif") ? "gif" : ct.includes("webp") ? "webp" : "jpg";
        fs.mkdirSync(d.dir, { recursive: true });
        fs.writeFileSync(path.join(d.dir, groupKey + "." + ext), Buffer.from(await resp.arrayBuffer()));
        storedUrl = `/api/labels/logo-image/${groupKey}.${ext}`;
      } else {
        // Non-image response — could be a Discogs auth redirect (login page HTML).
        // Do NOT store resp.url: it may be a Discogs login page URL which would render as broken.
        // Keep storedUrl as the original imageUrl and let the tile fail gracefully.
        if (d.debug) console.warn("[labels:logo] unexpected content-type:", ct.slice(0, 40), "for", imageUrl.slice(0, 80));
      }
    } catch (_) { /* timeout or network error — storedUrl stays as imageUrl, tile fails gracefully */ }

    try {
      d.setLogo(groupKey, storedUrl);
      const entry = d.entries().get(groupKey);
      if (entry) entry.logo_url = storedUrl;
      d.tried.delete(groupKey);
      res.json({ ok: true, storedUrl });
    } catch (e) {
      res.status(500).json({ error: /** @type {Error} */ (e).message });
    }
  });
}

module.exports = { mountLabelLogos };
