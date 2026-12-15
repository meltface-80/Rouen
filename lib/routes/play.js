// @ts-check
"use strict";
/*
 * play.js — playing library albums: an album (/api/play), one of its tracks (/api/play-track) and several albums
 * (/api/play-multi). Moved out of index.js in 2.0.10-t4, where its albums began to play by the server's own PlayAlbum
 * where they can (lib/album-play.js, native-remote.md §19.4), else through the official API's browse as before; and
 * several albums are queued one at a time while that is in force. A track plays by the server's own PlayTrack where it
 * can since 2.0.10-t5 (lib/album-page.js, §19.5). What it reads of Rouen's is passed in.
 */

/**
 * @typedef {object} PlayDeps
 * @property {() => boolean} connected  whether Rouen reaches your server, with the extension or without it (native-remote.md §19.24)
 * @property {(src: any) => any} parseFilter  lib/filter-params.js
 * @property {(offset: number, zoneId: string, kind: string, filter: any, expect: any) => Promise<any>} playAlbumByOffset
 *   lib/album-play.js: the server's own PlayAlbum first, else the official way
 * @property {(offset: number, track: number, title: string, zoneId: string, kind: string, filter: any, expect: any) => Promise<any>} invokeTrackAction
 *   lib/album-page.js: the server's own PlayTrack first, else the official way
 * @property {(kind: string, list: any[]) => any[]} sendOrderFor  lib/queue-history.js
 * @property {() => boolean} [oneByOne]  lib/album-play.js: albums queued one at a time, in order (the server's own play)
 * @property {(offset: number) => boolean} [isLive]  lib/album-play.js: a live wall tile's offset, played while the list
 *   isn't read (native-remote.md §19.30)
 */

/** @param {any} app @param {PlayDeps} d */
function mountPlay(app, d) {
  /** @param {any} offset */
  const live = (offset) => !!d.isLive && Number.isFinite(offset) && d.isLive(offset);
  // Play an album: body { offset, zone_or_output_id, kind }
  app.post("/api/play", async (req, res) => {
    if (!d.connected() && !live((req.body || {}).offset)) return res.status(503).json({ error: "Not paired with Roon Core yet" });
    const { offset, zone_or_output_id, kind, title, subtitle } = req.body || {};
    const filter = d.parseFilter(req.body || {});
    if (!Number.isFinite(offset)) return res.status(400).json({ error: "offset required" });
    if (!zone_or_output_id)       return res.status(400).json({ error: "zone_or_output_id required" });
    if (!kind)                    return res.status(400).json({ error: "kind required" });
    // Identity check: never play whatever happens to sit at a stale offset.
    const expect = title ? { title: String(title), subtitle: String(subtitle || "") } : null;
    try {
      const r = await d.playAlbumByOffset(offset, zone_or_output_id, kind, filter, expect);
      res.json({ ok: true, action: r.invoked, offset: r.offset });
    } catch (e) {
      res.status(e.stale ? 409 : 500).json({ error: e.message });
    }
  });

  // Play or queue a single track of an album.
  // body { offset, track (index into /api/album's tracks), title, zone_or_output_id, kind }
  // album_title / album_subtitle are OPTIONAL and carry the album's own identity,
  // which lets a drifted offset be relocated instead of playing whatever record
  // now sits at that position. Callers that have it should send it.
  app.post("/api/play-track", async (req, res) => {
    if (!d.connected() && !live((req.body || {}).offset)) return res.status(503).json({ error: "Not paired with Roon Core yet" });
    const { offset, track, title, zone_or_output_id, kind,
            album_title, album_subtitle } = req.body || {};
    const filter = d.parseFilter(req.body || {});
    if (!Number.isFinite(offset)) return res.status(400).json({ error: "offset required" });
    if (!Number.isInteger(track) || track < 0) return res.status(400).json({ error: "track index required" });
    if (!zone_or_output_id)       return res.status(400).json({ error: "zone_or_output_id required" });
    if (kind !== "play_now" && kind !== "queue" && kind !== "play_next") {
      return res.status(400).json({ error: "kind must be play_now, queue or play_next" });
    }
    try {
      const expect = album_title
        ? { title: String(album_title), subtitle: String(album_subtitle || "") }
        : null;
      const r = await d.invokeTrackAction(offset, track, title || "", zone_or_output_id,
                                        kind, filter, expect);
      res.json({ ok: true, action: r.invoked, track: r.track });
    } catch (e) {
      // stale = the modal's track list no longer matches the library
      res.status(e.stale ? 409 : 500).json({ error: e.message });
    }
  });

  // Play multiple albums: first uses `kind`, subsequent albums are always queued —
  // except play_next, where every album is Add Next, sent last first (below).
  // body { offsets: [N, ...], zone_or_output_id, kind }
  // One play-multi at a time per zone. A 400-album run takes minutes, and the
  // client's fetch has no way to cancel the server side of it — backgrounding
  // the PWA drops the fetch, the button re-enables, and a second tap starts a
  // run whose FIRST album is play_now, wiping the queue the first run is still
  // filling. The two then interleave and the queue order is garbage.
  const playMultiZones = new Set();

  app.post("/api/play-multi", async (req, res) => {
    if (!d.connected()) return res.status(503).json({ error: "Not paired with Roon Core yet" });
    const { offsets, items, zone_or_output_id, kind } = req.body || {};
    const filter = d.parseFilter(req.body || {});
    // Prefer `items` ({offset,title,subtitle} each) so the stale-offset defense
    // covers multi-select too; bare `offsets` kept for backward compatibility.
    // The list each offset indexes travels with it (v1.9.2): an item may name
    // its own, because one selection can hold the whole-library albums of the
    // artist page or a label while a genre filter is on. An item that names none
    // takes the request's — what every page before v1.9.2 sent.
    const ownList = (it) => Object.prototype.hasOwnProperty.call(it, "filter_type");
    const list = Array.isArray(items) && items.length
      ? items.map(it => ({
          offset: it.offset,
          expect: it.title ? { title: String(it.title), subtitle: String(it.subtitle || "") } : null,
          filter: ownList(it) ? d.parseFilter({ filter_type: String(it.filter_type || ""),
                                              filter_value: String(it.filter_value || ""),
                                              filter_parent: String(it.filter_parent || "") })
                              : filter,
        }))
      : (Array.isArray(offsets) ? offsets.map(off => ({ offset: off, expect: null, filter })) : []);
    if (!list.length)       return res.status(400).json({ error: "offsets required" });
    if (!zone_or_output_id) return res.status(400).json({ error: "zone_or_output_id required" });
    if (!kind)              return res.status(400).json({ error: "kind required" });
    if (playMultiZones.has(zone_or_output_id)) {
      return res.status(409).json({
        error: "Still filling this zone's queue — let that finish before starting another"
      });
    }
    playMultiZones.add(zone_or_output_id);
    try {
      // PLAY NEXT (v1.8.80, Mandarin v0.6.22): EVERY album goes in straight after
      // the track playing, in the order picked, with the old queue following on.
      // Queueing the rest behind the first would put them at the END of the
      // queue, after everything already waiting. Each Add Next lands in front
      // of the one before it, so they are sent last album first
      // (sendOrderFor — the one place that order is decided), and one at a time:
      // a parallel batch would land in whatever order the Core finished them.
      if (kind === "play_next") {
        let failed = 0, firstError = null, firstStale = false;
        for (const it of d.sendOrderFor("play_next", list)) {
          try {
            await d.playAlbumByOffset(it.offset, zone_or_output_id, "play_next", it.filter, it.expect);
          } catch (e) {
            // One refusal does not abandon the rest — the same rule as the
            // queue path's allSettled below.
            if (!firstError) { firstError = e.message; firstStale = !!e.stale; }
            failed++;
          }
        }
        if (failed === list.length) {
          return res.status(firstStale ? 409 : 500).json({ error: firstError });
        }
        return res.json({
          ok: true,
          queued: list.length - failed,
          failed,
          total: list.length,
          first_error: firstError,
        });
      }
      // First album uses the requested kind (play_now / queue).
      // Remaining albums are always "queue", in batches of 4 — each open is
      // ~7 browse round-trips on its own session, and an uncapped Promise.all
      // over a large selection burst dozens of parallel navigations onto the
      // single multiplexed Roon websocket (and that many simultaneous sessions
      // onto the Core). allSettled so one failed album doesn't abandon the
      // rest of the selection — every album is attempted, then failures are
      // reported together.
      await d.playAlbumByOffset(list[0].offset, zone_or_output_id, kind, list[0].filter, list[0].expect);
      // One at a time while the server's own play is in force (lib/album-play.js): each is one quick call, and one that
      // goes the official way would otherwise land behind the albums asked for after it.
      const MULTI_QUEUE_BATCH = d.oneByOne && d.oneByOne() ? 1 : 4;
      const rest = list.slice(1);
      let failed = 0, firstError = null;
      for (let i = 0; i < rest.length; i += MULTI_QUEUE_BATCH) {
        const results = await Promise.allSettled(
          rest.slice(i, i + MULTI_QUEUE_BATCH)
              .map(it => d.playAlbumByOffset(it.offset, zone_or_output_id, "queue", it.filter, it.expect))
        );
        for (const r of results) {
          if (r.status === "rejected") {
            failed++;
            if (!firstError) firstError = (r.reason && r.reason.message) || String(r.reason);
          }
        }
      }
      // A partial result is a SUCCESS, not a failure: the first album is already
      // playing and every album that queued is in the queue. Answering 500 threw
      // all of that away — the caller returned early on !ok and could no longer
      // tell the user how much of the playlist made it, or that the request had
      // been truncated at the album cap in the first place. Counts travel instead.
      res.json({
        ok: true,
        queued: list.length - failed,
        failed,
        total: list.length,
        first_error: firstError,
      });
    } catch (e) {
      // stale = the FIRST album's offset drifted and couldn't be relocated —
      // same 409 contract as /api/album and /api/play.
      res.status(e.stale ? 409 : 500).json({ error: e.message });
    } finally {
      // Must release on every path, or one failed run locks the zone out of
      // multi-album playback until the extension restarts.
      playMultiZones.delete(zone_or_output_id);
    }
  });
}

module.exports = { mountPlay };
