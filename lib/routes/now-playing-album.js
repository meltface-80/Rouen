// @ts-check
"use strict";
/*
 * now-playing-album.js — GET /api/album/now-playing?zone=…: the album playing in a zone, with its tracks, found through
 * Roon's browse (search, Albums, the matching album); moved out of index.js in 2.0.9-t29 with one change. The album
 * modal asks it (public/app.js), and so does the zone switch, of the zone it leaves, to offer moving what plays there
 * (public/zone-move.js).
 *
 * The change: a zone with nothing playing, or no such zone, is a 404, not a 500. The owner's log, 2026-12-12, flagged
 * "HTTP 500 for /api/album/now-playing" twice, each a zone switch just after the music stopped: the page took it as
 * "nothing playing", rightly, but the phone's log counts a 500 as Rouen failing.
 *
 * Without the extension (2.0.10-t28, native-remote.md §19.26): while Rouen reaches your server (`connected`), the answer is
 * the zone's own album, from what plays (its title, artist and cover, no tracks), as when the browse finds nothing. The
 * zone switch's offer to move what plays asks only that.
 *
 *   mountNowPlayingAlbum(app, { core, connected, zones, withBrowseSession, browse, load, normalize, creditHasArtist, debug? })
 *     → { findNowPlayingAlbum }
 */

/**
 * @param {any} app
 * @param {{ core: () => any, connected: () => boolean, zones: () => Record<string, any>, withBrowseSession: (fn: (key: string) => Promise<any>) => Promise<any>,
 *   browse: (o: any) => Promise<any>, load: (o: any) => Promise<any>, normalize: (s: string) => string,
 *   creditHasArtist: (credit: string, artist: string) => boolean, debug?: boolean }} d
 */
function mountNowPlayingAlbum(app, d) {
  // Resolve the currently playing album for a zone, via Roon's browse hierarchy
  // (search → Albums → matching item). Returns tracks + the bio shape used by
  // the album modal.  If anything fails, returns the basic info we already have
  // from now_playing so the modal still works (no tracks but no error either).
  async function findNowPlayingAlbum(zoneId) {
    if (!d.connected()) throw new Error("Not paired with Roon Core");
    const zone = d.zones()[zoneId];
    // An ordinary answer, not a fault (2.0.9-t29): the zone switch asks it of the zone it leaves (public/zone-move.js),
    // which is often stopped. It was a 500, which the phone's log flags as Rouen failing.
    if (!zone) throw Object.assign(new Error("No such zone"), { status: 404 });
    if (!zone.now_playing) throw Object.assign(new Error("Nothing playing in this zone"), { status: 404 });

    const tl    = zone.now_playing.three_line || {};
    const title = tl.line3 || (zone.now_playing.one_line && zone.now_playing.one_line.line1) || "";
    const artist= tl.line2 || "";
    const image = zone.now_playing.image_key || null;

    const fallback = {
      album:  { title, subtitle: artist, image_key: image },
      tracks: []
    };
    if (!title || !d.core()) return fallback;   // alone: the zone's own album, no browse to ask (§19.26)

    const hier = "browse";

    try {
      return await d.withBrowseSession(async (sessionKey) => {
        // Root with EXPLICIT count: 100 — without this the search entry can be on
        // a later page and we never see it.
        await d.browse({ hierarchy: hier, pop_all: true, multi_session_key: sessionKey, zone_or_output_id: zoneId });
        const root = await d.load({ hierarchy: hier, offset: 0, count: 100, multi_session_key: sessionKey });
        const items0 = root.items || [];

        const searchItem = items0.find(i => i.input_prompt)
                        || items0.find(i => /search/i.test(i.title || ""));
        if (!searchItem) {
          if (d.debug) console.log("[np] no search at root, items were:",
            items0.map(i => ({ title: i.title, hint: i.hint })));
          return fallback;
        }

        const query = `${title} ${artist}`.trim();
        await d.browse({
          hierarchy: hier, multi_session_key: sessionKey,
          item_key: searchItem.item_key, input: query, zone_or_output_id: zoneId
        });
        const results = await d.load({ hierarchy: hier, offset: 0, count: 100, multi_session_key: sessionKey });
        const sections = results.items || [];

        const albumsSection = sections.find(s => /album/i.test(s.title || "") && s.item_key);
        if (!albumsSection) return fallback;

        await d.browse({ hierarchy: hier, multi_session_key: sessionKey, item_key: albumsSection.item_key });
        const albs = await d.load({ hierarchy: hier, offset: 0, count: 50, multi_session_key: sessionKey });

        // Whole-name artist agreement, and no blind first-result guess: this
        // decides which album's tracklist and art are shown as "now playing", so
        // a Kate Bush album must never answer for the band Bush.
        const titleN  = d.normalize(title);
        const artistOk = (i) => !artist || d.creditHasArtist(i.subtitle, artist);
        const albItems = albs.items || [];
        // `artist` here is the TRACK artist, which legitimately differs from the
        // album credit on compilations, soundtracks and classical ("Aretha
        // Franklin" on a "Various Artists" album), so an exact title on its own
        // is still accepted — this only chooses which tracklist to DISPLAY, it
        // never starts playback, so a miss (no tracklist at all) is worse than a
        // rare mismatch. The play resolver above stays strict for that reason.
        const albumItem =
             albItems.find(i => d.normalize(i.title) === titleN && artistOk(i))
          || albItems.find(i => d.normalize(i.title) === titleN)
          || albItems.find(i => d.normalize(i.title).includes(titleN) && artistOk(i))
          || null;
        if (!albumItem || !albumItem.item_key) return fallback;

        await d.browse({ hierarchy: hier, multi_session_key: sessionKey, item_key: albumItem.item_key });
        const inside = await d.load({ hierarchy: hier, multi_session_key: sessionKey, offset: 0, count: 500 });
        const items = inside.items || [];

        const playMenu = items.find(i => i.hint === "action_list" && !i.subtitle && /^play/i.test(i.title || ""))
                      || items.find(i => i.hint === "action_list" && !i.subtitle);
        const tracks = items
          .filter(t => {
            if (t === playMenu) return false;
            if (t.hint === "action_list" && !t.subtitle) return false;
            if (t.hint === "header") return false;
            return true;
          })
          .map(t => ({
            title:    (t.title || "").replace(/^\d+\.\s+/, ""),
            subtitle: t.subtitle || ""
          }));

        return {
          album: {
            title:     albumItem.title    || title,
            subtitle:  albumItem.subtitle || artist,
            image_key: albumItem.image_key || image
          },
          tracks
        };
      });
    } catch (e) {
      if (d.debug) console.error("[np lookup]", e.message);
      return fallback;
    }
  }

  app.get("/api/album/now-playing", async (/** @type {any} */ req, /** @type {any} */ res) => {
    if (!d.connected()) return res.status(503).json({ error: "Not paired with Roon Core" });
    const zoneId = req.query.zone;
    if (!zoneId) return res.status(400).json({ error: "zone required" });
    try {
      res.json(await findNowPlayingAlbum(zoneId));
    } catch (e) {
      res.status(/** @type {any} */ (e).status || 500).json({ error: /** @type {any} */ (e).message });
    }
  });

  return { findNowPlayingAlbum };
}

module.exports = { mountNowPlayingAlbum };
