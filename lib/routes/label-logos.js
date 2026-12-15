// @ts-check
"use strict";
/*
 * label-logos.js — a label's logo as Rouen keeps it, and Discogs' candidates for the logo picker (moved out of index.js
 * unchanged in 2.0.10-t38, dev/quality.md's order, the label pipeline).
 *
 *   GET /api/labels/logo-image/:filename  a logo cached under data/cache/logos (downloaded at save time); 404 if absent
 *   GET /api/labels/logo-candidates?label=<name>  → { candidates: [{ id?, title, img }] }, at most six
 *
 * The candidates come first from a Discogs label search (25 results). If none of those has a usable image, the full
 * label of the best name match is read from Discogs' Labels API, whose images[] has URIs even when the search's
 * cover_image is absent.
 */
const fs = require("node:fs");
const path = require("node:path");

const BAD = /no[-_]image|no[-_]label|spacer|avatar|default[-_]label/i;

/**
 * @param {{ get: Function }} app
 * @param {{ dir: string, token: () => string, userAgent: string, wait: () => Promise<any>,
 *   http: (url: string, headers: any, timeoutMs: number) => Promise<any>, groupKey: (name: string) => string,
 *   searchTerm: (name: string) => string }} d
 *   dir: where logos are cached (index.js's data/cache/logos); token: the Discogs token, read on each request;
 *   wait: the Discogs limiter; groupKey: labelGroupKey; searchTerm: sanitizeDiscogsSearchTerm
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
}

module.exports = { mountLabelLogos };
