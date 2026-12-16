// @ts-check
"use strict";
/*
 * page-files.js — Rouen's page files as Rouen for Android keeps them (dev/design/phone-page.md §3.1, 2.0.9-t24).
 *
 * The app keeps a copy of the page's files (public/) on the phone, one folder per Rouen version, and serves the page
 * from it. GET /api/page/files tells it what this Rouen's are: the version, and every file with its size and SHA-256,
 * so a new version costs only the files that changed. The version is Rouen's plus a mark of the files ("2.0.9+…"),
 * so files changed under the same package.json version (a test build) are new to the phone too. Worked out once, as
 * the server starts: public/ is the image's and does not change under a running server. An ETag makes asking again
 * one short answer.
 *
 * `vendor/` is left out (dev/design/phone-page.md §3.1): pdf.js, for an album's booklet (album-extra.md §6), fetched
 * from Rouen when a booklet is opened rather than with every new version, and sent by Rouen as JavaScript, which the
 * app's copy can't send a `.mjs` as.
 *
 * `pages` names the files express.static and index.js serve at a path of their own ("/" is static's index, "/display"
 * a route): the app serves those from its copy too. "/shelf" is left to Rouen, which sends it to "/" when the Shelf
 * is switched off (lib/shelf-routes.js).
 *
 * Behind the login like every /api route (lib/login-routes.js): the app asks with the WebView's own login (Api.kt).
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

/** @typedef {{ path: string, bytes: number, sha256: string }} PageFile */
/** @typedef {{ version: string, files: PageFile[], pages: Record<string, string>, etag: string }} PageListing */

/** The page's own paths, and the file each is. */
const PAGES = Object.freeze({ "/": "index.html", "/display": "display.html" });
/** Not in the phone's copy: fetched from Rouen when needed (above). */
const LEFT_OUT = /^vendor\//;

/**
 * Every file under [dir], as served (forward slashes, no leading slash), in a fixed order. Dotfiles are left out, as
 * express.static leaves them out.
 * @param {string} dir
 * @returns {string[]}
 */
function walk(dir) {
  /** @type {string[]} */
  const out = [];
  /** @param {string} at @param {string} rel */
  const visit = (at, rel) => {
    for (const e of fs.readdirSync(at, { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) visit(path.join(at, e.name), r);
      else if (e.isFile()) out.push(r);
    }
  };
  visit(dir, "");
  return out.sort();
}

/**
 * The listing of [publicDir] for Rouen [version].
 * @param {string} publicDir
 * @param {string} version
 * @returns {PageListing}
 */
function listPageFiles(publicDir, version) {
  const files = walk(publicDir).filter((p) => !LEFT_OUT.test(p)).map((p) => {
    const body = fs.readFileSync(path.join(publicDir, ...p.split("/")));
    return { path: p, bytes: body.length, sha256: crypto.createHash("sha256").update(body).digest("hex") };
  });
  const pages = Object.fromEntries(Object.entries(PAGES).filter(([, f]) => files.some((x) => x.path === f)));
  const sum = crypto.createHash("sha256").update(JSON.stringify({ version, files, pages })).digest("hex");
  // The app keeps one folder per version and fetches nothing for a version it has, so the files' own mark goes in
  // the version: a test build that changes public/ under the same package.json version is still new to the phone.
  return { version: `${version}+${sum.slice(0, 12)}`, files, pages, etag: `"${sum.slice(0, 32)}"` };
}

/**
 * GET /api/page/files.
 * @param {{ get: Function }} app
 * @param {{ publicDir: string, version: string }} deps
 * @returns {PageListing}
 */
function mountPageFiles(app, deps) {
  const listing = listPageFiles(deps.publicDir, deps.version);
  const body = JSON.stringify({ version: listing.version, files: listing.files, pages: listing.pages });
  app.get("/api/page/files", (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-cache");
    res.set("ETag", listing.etag);
    if (String(req.headers["if-none-match"] || "") === listing.etag) return res.status(304).end();
    res.type("application/json").send(body);
  });
  return listing;
}

module.exports = { mountPageFiles, listPageFiles, PAGES };
