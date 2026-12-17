// @ts-check
"use strict";
/*
 * queue-history-multi.js — POST /api/queue/history-multi, moved out of index.js unchanged in 2.0.9-t1, and the one
 * track's POST /api/queue/play-history-next beside it, moved out unchanged in 2.1.2-t17 (dev/quality.md, "Splitting
 * the monoliths").
 *
 * Several played tracks at once, in the order they were picked.
 * body: { zone_or_output_id, kind: "play_next" | "queue", tracks: [{track, artist, album}] }
 *
 * `tracks` arrives in SELECTION order — the order the user tapped them, which
 * is not the order they are shown in. lib/queue-history decides the order to
 * send them in so they arrive that way; see playNextSendOrder for the one
 * assumption in it.
 *
 * Sequential by necessity, like every other multi-track path here: there is no
 * batch form on the Roon side, and firing these in parallel would interleave
 * into an arbitrary queue order — which is the whole thing this route exists
 * to get right.
 */

const { sendOrderFor, MULTI_MAX } = require("../queue-history");

/**
 * @param {{ post: Function }} app
 * @param {{ connected: () => boolean, resolvePlayedTrack: (title: string, artist?: string, album?: string) => any,
 *           invokeTrackAction: (offset: number, n: number, title: string, zone: string, kind: string, x: null, rec: any) => Promise<any> }} d
 */
function mountHistoryMulti(app, d) {
  // Play a track from the zone's played-earlier list, NEXT.
  // body: { zone_or_output_id, track, artist, album }
  //
  // Not "play from here", and the difference is the whole design. A played track
  // is gone from Roon's queue, so its queue_item_id is spent and play_from_here
  // cannot reach it. Rebuilding the queue around it is the only way to reproduce
  // Roon's own behaviour, and the extension API has no queue-write verb to do it
  // with — every track would have to go back through the browse hierarchy at
  // roughly eight Core round trips each, after a play_now that destroys the live
  // queue first. A forty-track queue is well over three hundred calls, and an
  // interruption anywhere in the middle leaves the zone worse off than before.
  //
  // So: insert the one track after the current one. It is a single browse
  // navigation, it leaves the queue standing, and it is honest about being a
  // different thing from what Roon's own UI does.
  //
  // Resolution is by NAME because that is all a departed track leaves behind,
  // and it costs no Roon calls at all: album_tracks maps the title to the album,
  // the in-memory index maps that to an offset, and invokeTrackAction re-matches
  // the title inside the album anyway. resolveSharedByTrackIndex declines when
  // two albums hold the same title, so an ambiguous track reports that rather
  // than playing a coin flip.
  app.post("/api/queue/play-history-next", async (/** @type {any} */ req, /** @type {any} */ res) => {
    if (!d.connected()) return res.status(503).json({ error: "Not paired with Roon Core" });
    const { zone_or_output_id, track, artist, album } = req.body || {};
    if (!zone_or_output_id) return res.status(400).json({ error: "zone_or_output_id required" });
    const title = String(track || "").trim();
    if (!title) return res.status(400).json({ error: "track required" });

    const hit = d.resolvePlayedTrack(title, artist, album);
    if (!hit) {
      // A real outcome, not a failure: streamed radio, a track whose album has
      // left the library, or a title two albums share. Saying which is why the
      // client can explain it instead of showing "something went wrong".
      return res.status(404).json({
        error: "Couldn't find that track in your library to play it again",
        unresolved: true,
      });
    }
    try {
      const r = await d.invokeTrackAction(
        hit.offset, 0, title, zone_or_output_id, "play_next", null,
        { title: hit.title, subtitle: hit.subtitle });
      res.json({ ok: true, action: r.invoked, track: r.track, album: hit.title });
    } catch (/** @type {any} */ e) {
      res.status(e.stale ? 409 : 500).json({ error: e.message });
    }
  });

  const historyMultiZones = new Set();

  app.post("/api/queue/history-multi", async (/** @type {any} */ req, /** @type {any} */ res) => {
    if (!d.connected()) return res.status(503).json({ error: "Not paired with Roon Core" });
    const { zone_or_output_id, kind, tracks } = req.body || {};
    if (!zone_or_output_id) return res.status(400).json({ error: "zone_or_output_id required" });
    if (kind !== "play_next" && kind !== "queue") {
      return res.status(400).json({ error: "kind must be play_next or queue" });
    }
    if (!Array.isArray(tracks) || !tracks.length) {
      return res.status(400).json({ error: "tracks required" });
    }
    if (tracks.length > MULTI_MAX) {
      return res.status(400).json({ error: `at most ${MULTI_MAX} tracks at a time` });
    }
    // One run at a time per zone. Two interleaved runs would each be issuing
    // ordered inserts into the same queue, and both would come out shuffled —
    // the same reasoning as play-multi, which learned it the hard way.
    if (historyMultiZones.has(zone_or_output_id)) {
      return res.status(409).json({ error: "Still adding the last selection to this zone" });
    }

    // Resolve EVERY track before touching the Core. Resolution is free (the
    // track index, in memory), so doing it up front means a selection with an
    // unplayable track in it reports that instead of getting half way through
    // and leaving the queue holding an arbitrary prefix of what was asked for.
    /** @type {{ title: string, hit: any }[]} */
    const resolved = [];
    /** @type {string[]} */
    const unresolved = [];
    for (const t of tracks) {
      const title = String((t && t.track) || "").trim();
      if (!title) continue;
      const hit = d.resolvePlayedTrack(title, (t && t.artist), (t && t.album));
      if (hit) resolved.push({ title, hit });
      else unresolved.push(title);
    }
    if (!resolved.length) {
      return res.status(404).json({
        error: "None of those are in your library to play again",
        unresolved, queued: 0,
      });
    }

    historyMultiZones.add(zone_or_output_id);
    let queued = 0;
    /** @type {string | null} */
    let firstError = null;
    /** @type {string[]} */
    const failed = [];
    try {
      for (const item of sendOrderFor(kind, resolved)) {
        try {
          await d.invokeTrackAction(item.hit.offset, 0, item.title, zone_or_output_id,
                                  kind, null, { title: item.hit.title, subtitle: item.hit.subtitle });
          queued++;
        } catch (/** @type {any} */ e) {
          // One refusal does not abandon the rest: the others are still tracks
          // the user asked for, and stopping here would leave a partial insert
          // with no explanation of where it stopped.
          failed.push(item.title);
          if (!firstError) firstError = e.message;
        }
      }
    } finally {
      historyMultiZones.delete(zone_or_output_id);
    }

    if (!queued) {
      return res.status(500).json({ error: firstError || "Roon refused those tracks",
                                    queued: 0, failed, unresolved });
    }
    res.json({ ok: true, kind, queued, failed, unresolved, error: firstError || undefined });
  });
}

module.exports = { mountHistoryMulti };
