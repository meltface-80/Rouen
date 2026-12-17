// @ts-check
"use strict";
/*
 * album-versions.js — an album's versions for its page (dev/design/album-versions.md, v2.0.3-t16), from your server
 * through native mode (lib/roon-direct/versions.js), and since 2.1.2-t11 a version's own page and its plays
 * (lib/roon-direct/version-page.js, §3.3). The official API carries no versions: with native mode off there are none,
 * and the page shows no Versions.
 *
 *   GET  /api/album/versions?title=&artist=
 *        → { versions: [{ id, group, name, version, format, tracks, where, hidden, current }], status, complete?, why? }
 *          status "ok" | "pending" (not yet: native mode connecting, the library being read) | "none" (and why);
 *          versions empty when the album has only itself; complete false while the server is still loading them
 *   GET  /api/album/version-page?title=&artist=&id=   a version's page, as /api/album answers an album's
 *        → 200 { album, tracks: [{ title, subtitle, disc?, seconds? }], discs, actions, version }
 *        · 503 { error, pending: true } (not yet: asked again) · 404 { error } (none)
 *   POST /api/album/version-play { title, artist, id, zone_id, kind }   the whole copy: play_now, shuffle, play_next, queue, radio
 *   POST /api/album/version-track-play { title, artist, id, track, track_title, zone_id, kind }   one of its tracks:
 *        play_now, play_next, queue
 *        → 200 { ok: true, action } · 503 { error } (nothing sent) · 500 { error } (sent, and not answered as asked)
 *   GET  /api/debug/roon-album-versions?run=1&title=&artist=  the probe of §5, by hand; without run=1 it reads nothing
 *
 * title and artist are the album's whose versions they are, as its page asked for them; id is the version's.
 */

const { ACTIONS } = require("../roon-direct/version-page");

/** @param {any} v */
const text = (v) => (typeof v === "string" ? v.trim() : "");
const ID = /^[los][0-9A-Za-z_-]{1,40}$/;
/** A version's plays, and a track's (version-page.js). */
const KINDS = new Set(["play_now", "shuffle", "play_next", "queue", "radio"]), TRACK_KINDS = new Set(["play_now", "play_next", "queue"]);

/**
 * @param {{ get: Function, post: Function }} app
 * @param {{ read: Function }} versions
 * @param {{ run: Function }} probe
 * @param {{ read: Function, play: Function, track: Function }} page  lib/roon-direct/version-page.js
 */
function mountAlbumVersions(app, versions, probe, page) {
  /** @param {any} res @param {any} e */
  const failed = (res, e) => res.status(500).json({ error: String(e && e.message) });

  app.get("/api/album/versions", async (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-store");
    const title = text(req.query.title), artist = text(req.query.artist);
    if (!title) return res.status(400).json({ error: "title required", versions: [] });
    try {
      const got = await versions.read(title, artist);
      if (!got.read) return res.json({ versions: [], status: got.wait ? "pending" : "none", why: got.why });
      res.json({ versions: got.versions, status: "ok", complete: got.complete });
    } catch (e) { failed(res, e); }
  });

  app.get("/api/album/version-page", async (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-store");
    const title = text(req.query.title), artist = text(req.query.artist), id = text(req.query.id);
    if (!title || !ID.test(id)) return res.status(400).json({ error: "title and id required" });
    try {
      const got = await page.read(title, artist, id);
      if (!("page" in got)) return res.status(got.wait ? 503 : 404).json(got.wait ? { error: got.why, pending: true } : { error: got.why });
      const p = got.page;
      res.json({ album: p.album, discs: p.discs, version: p.version, actions: ACTIONS.slice(),
        tracks: p.tracks.map((/** @type {any} */ t) => Object.assign({ title: t.title, subtitle: t.subtitle }, t.disc ? { disc: t.disc } : {}, t.seconds ? { seconds: t.seconds } : {})) });
    } catch (e) { failed(res, e); }
  });

  /** A play's outcome as /api/play answers one. @param {any} res @param {any} got */
  const played = (res, got) => ("ok" in got ? res.json({ ok: true, action: got.invoked })
    : res.status("notSent" in got ? 503 : 500).json({ error: "notSent" in got ? got.notSent : got.error }));

  app.post("/api/album/version-play", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const b = req.body || {};
    const title = text(b.title), artist = text(b.artist), id = text(b.id), zone = text(b.zone_id), kind = text(b.kind);
    if (!title || !ID.test(id) || !zone || !KINDS.has(kind)) return res.status(400).json({ error: "title, id, zone_id and kind required" });
    try { played(res, await page.play(title, artist, id, zone, kind)); } catch (e) { failed(res, e); }
  });

  app.post("/api/album/version-track-play", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const b = req.body || {};
    const title = text(b.title), artist = text(b.artist), id = text(b.id), zone = text(b.zone_id), kind = text(b.kind);
    if (!title || !ID.test(id) || !zone || !TRACK_KINDS.has(kind) || !Number.isInteger(b.track) || b.track < 0) {
      return res.status(400).json({ error: "title, id, track, zone_id and kind required" });
    }
    try { played(res, await page.track(title, artist, id, b.track, text(b.track_title), zone, kind)); } catch (e) { failed(res, e); }
  });

  app.get("/api/debug/roon-album-versions", async (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-store");
    const title = text(req.query.title), artist = text(req.query.artist);
    if (req.query.run !== "1") {
      return res.json({ ran: false, readOnly: true, design: "dev/design/album-versions.md §5",
        how: "Add run=1&title=<album>&artist=<artist>: the album's versions, then each library copy's DuplicateOf, IsUserHidden and Version. Nothing is written." });
    }
    if (!title) return res.status(400).json({ error: "title required" });
    try {
      const got = await probe.run(title, artist);
      if (got && got.error) return res.status(got.status || 500).json({ ran: false, error: got.error });
      res.json(Object.assign({ ran: true, readOnly: true }, got));
    } catch (e) { failed(res, e); }
  });
}

module.exports = { mountAlbumVersions };
