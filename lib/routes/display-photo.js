// @ts-check
"use strict";
/*
 * display-photo.js — the wall display's artist photos, passed through from fanart.tv (v1.8.87; moved out of index.js
 * unchanged in 2.0.9-t24, dev/quality.md, "Splitting the monoliths", step 5).
 *
 *   GET /api/display/photo?u=<a fanart.tv address the server handed out>   → the picture, or 403 / 404 / 502
 *
 * Served from this origin, the display can read the pixels behind its Remote button and draw it grey over a light
 * photo and off-white over a dark one — a picture from another host can't be read, by design of the browser.
 * Narrow on purpose, because it fetches on a request's behalf:
 *   * only an address fetchArtistPhotos handed out, and only https on fanart.tv (a cached address is fanart's JSON,
 *     not ours to trust);
 *   * redirects followed by hand, at most three, each to https on fanart.tv — never to another host or an address on
 *     the local network;
 *   * raster images only (no SVG, which would run as a page of this origin), sent with nosniff; at most 15 MB, and a
 *     refused download is cancelled rather than left reading.
 */

const DISPLAY_PHOTO_MAX = 15 * 1024 * 1024;
const DISPLAY_PHOTO_TYPES = /^image\/(jpeg|png|webp|gif)\b/i;

/** An https address on fanart.tv. @param {string} u */
function displayPhotoHostOk(u) {
  try {
    const x = new URL(u);
    return x.protocol === "https:" && (x.hostname === "fanart.tv" || x.hostname.endsWith(".fanart.tv"));
  } catch (e) {
    return false;   // not a URL at all: refused
  }
}

/**
 * An address fetchArtistPhotos handed out, on fanart.tv.
 * @param {unknown} u @param {Map<string, string[]>} artistPhotoCache
 */
function displayPhotoAllowed(u, artistPhotoCache) {
  if (typeof u !== "string" || !displayPhotoHostOk(u)) return false;
  for (const list of artistPhotoCache.values()) if (list.includes(u)) return true;
  return false;
}

/**
 * @param {{ get: Function }} app
 * @param {{ enabled: () => boolean, artistPhotoCache: Map<string, string[]>, userAgent: string, debug: boolean }} deps
 *   as index.js has them: the wall display's switch, the photos it handed out, MB_USER_AGENT and DEBUG
 */
function mountDisplayPhoto(app, deps) {
  app.get("/api/display/photo", async (/** @type {any} */ req, /** @type {any} */ res) => {
    if (!deps.enabled()) return res.status(403).end();
    let u = String(req.query.u || "");
    if (!displayPhotoAllowed(u, deps.artistPhotoCache)) return res.status(404).end();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15000);
    const refuse = (/** @type {number} */ code) => { ctl.abort(); if (!res.headersSent) res.status(code).end(); };
    try {
      /** @type {any} */
      let r = null;
      for (let hop = 0; hop <= 3; hop++) {
        r = await fetch(u, { signal: ctl.signal, redirect: "manual", headers: { "User-Agent": deps.userAgent } });
        if (r.status < 300 || r.status >= 400) break;
        const next = r.headers.get("location");
        const to = next ? new URL(next, u).href : "";
        if (!to || !displayPhotoHostOk(to) || hop === 3) return refuse(502);
        u = to;
      }
      const type = String(r.headers.get("content-type") || "");
      if (!r.ok || !DISPLAY_PHOTO_TYPES.test(type)) return refuse(502);
      if (Number(r.headers.get("content-length") || 0) > DISPLAY_PHOTO_MAX) return refuse(502);
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > DISPLAY_PHOTO_MAX) return refuse(502);
      res.set("Content-Type", type);
      res.set("X-Content-Type-Options", "nosniff");
      // fanart.tv's addresses name one picture for good: cache it a day.
      res.set("Cache-Control", "public, max-age=86400");
      res.send(buf);
    } catch (e) {
      if (deps.debug) console.error("[display:photo]", /** @type {Error} */ (e).message);
      refuse(502);
    } finally {
      clearTimeout(timer);
    }
  });
}

module.exports = { mountDisplayPhoto, displayPhotoHostOk, displayPhotoAllowed, DISPLAY_PHOTO_MAX, DISPLAY_PHOTO_TYPES };
