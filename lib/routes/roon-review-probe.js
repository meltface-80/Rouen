// @ts-check
"use strict";
/*
 * roon-review-probe.js — the route of the review probe (2.0.9, dev/design/native-remote.md §16.8), run by hand:
 *   GET /api/debug/roon-review[?find=…]                     albums of your library as your server names them, each
 *                                                           with its link to run the probe; asks your server nothing
 *                                                           (a page for a browser, JSON with &format=json)
 *   GET /api/debug/roon-review?run=1&title=…[&artist=…]     where Roon keeps that album's review, read once (JSON)
 * Read only: nothing is written.
 */

const PATH = "/api/debug/roon-review";
const HOW = "Each album below links to a run: it reads over native mode where your server keeps that album's review " +
  "(the album's every member as your server declares them, each push of the album for up to 30 seconds, and its long " +
  "texts in full). Pick one whose review Roon shows. A run takes up to half a minute. Nothing is changed.";

/** @param {string} title @param {string} artist */
const runLink = (title, artist) => `${PATH}?run=1&title=${encodeURIComponent(title)}` +
  (artist ? `&artist=${encodeURIComponent(artist)}` : "");

/** @param {any} s */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] || c);

/**
 * The list as a page: a search box, then each album a link to its run.
 * @param {{ library: number, find: string | null, matched: number | null, albums: Array<{ title: string, artist: string }> }} r
 */
function page(r) {
  const said = r.find === null ? `${r.albums.length} of the ${r.library.toLocaleString("en-GB")} albums your server sent, spread through the library`
    : `${(r.matched || 0).toLocaleString("en-GB")} of ${r.library.toLocaleString("en-GB")} albums hold “${esc(r.find)}”` +
      (r.matched && r.matched > r.albums.length ? `; the first ${r.albums.length}` : "");
  const items = r.albums.map((a) => `<li><a href="${esc(runLink(a.title, a.artist))}">${esc(a.title)}</a>` +
    (a.artist ? ` — ${esc(a.artist)}` : "") + "</li>").join("\n");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Review probe</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:16px;max-width:760px}li{margin:6px 0}input{font:inherit;padding:6px;width:60%}button{font:inherit;padding:6px 12px}</style></head><body>
<h1>Review probe</h1><p>${esc(HOW)}</p>
<form method="get" action="${PATH}"><input name="find" value="${esc(r.find || "")}" placeholder="An artist or a title, e.g. Miles Davis"> <button>Find</button></form>
<p>${said}.</p><ol>
${items}
</ol></body></html>`;
}

/**
 * @param {any} app
 * @param {{ run(o: { title?: string, artist?: string }): Promise<any>,
 *   examples(o: { find?: string, limit?: number }): any } | null | undefined} probe
 */
function mountRoonReviewProbe(app, probe) {
  app.get(PATH, async (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-store");
    const text = (/** @type {any} */ v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 300) : undefined);
    if (!probe) return res.status(503).json({ error: "Native mode isn't available here." });
    if (req.query.run !== "1") {
      const r = probe.examples({ find: text(req.query.find) });
      if (r.error) return res.status(r.status).json({ error: r.error });
      if (req.query.format !== "json" && req.accepts(["json", "html"]) === "html") return res.type("html").send(page(r));
      return res.json({ readOnly: true, ran: false, design: "dev/design/native-remote.md §16.8", how: HOW,
        find: r.find, library: r.library, matched: r.matched,
        albums: r.albums.map((/** @type {{ title: string, artist: string }} */ a) => ({ title: a.title, artist: a.artist, run: runLink(a.title, a.artist) })) });
    }
    try {
      const out = await probe.run({ title: text(req.query.title), artist: text(req.query.artist) });
      if (out && out.error && out.status) return res.status(out.status).json({ error: out.error });
      res.json(out);
    } catch (e) {
      // Unanswered, refused, or the connection gone: the reason as it came.
      res.status(502).json({ error: "That didn't reach your server: " + String((e && /** @type {any} */ (e).message) || e) });
    }
  });
}

module.exports = { mountRoonReviewProbe, runLink };
