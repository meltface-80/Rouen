// @ts-check
"use strict";
/*
 * status.js — GET /api/status, what the app asks at its start and the Rescan line reads (moved out of index.js in
 * 2.0.10-t25, dev/quality.md). `paired` is reached (dev/design/native-remote.md §19.27, 2.0.10-t31): paired with the
 * extension, or native mode's link open without it; `via` says which ("extension", "server"), with the server's id and
 * name, and `reading` while the server answers and its library is still being read.
 */

/**
 * @param {{ get: Function }} app
 * @param {{ connection: { status: () => { paired: boolean, via: string | null, core_id: string | null, core_name: string | null, reading: boolean } },
 *           zones: () => Record<string, any>, importing: () => boolean, recheckPending: () => boolean,
 *           checkedAt: () => number, index: () => { builtAt?: number, count?: number } }} d
 *   importing: Roon last seen importing (index.js's _statusSync); recheckPending: the watch waiting for the library to
 *   settle (_watchPending); checkedAt: when the watch last looked (_watchLastLookAt)
 */
function mountStatus(app, d) {
  app.get("/api/status", (/** @type {any} */ req, /** @type {any} */ res) => {
    const index = d.index();
    res.json(Object.assign(d.connection.status(), {
      zone_count: Object.keys(d.zones()).length,
      // The extension has always known when it last saw Roon importing — it just
      // had nowhere to say it. `_statusSync` went only to Roon's own Settings →
      // Extensions line, so the app itself could not tell a user why albums were
      // misbehaving. It is a LAGGING indicator (set at the last check, cleared on
      // the next clean one), so it is reported as an observation with a time
      // rather than as a claim about right now.
      library_importing: d.importing(),
      // The watch has seen Roon's library move and is waiting for it to settle
      // before re-reading it (v1.8.68) — "checking again shortly".
      library_recheck_pending: d.recheckPending(),
      // When the watch last looked at Roon. index_built_at is when the snapshot
      // last CHANGED, and a library nobody touched can be days old by that clock
      // while it was confirmed seconds ago.
      library_checked_at: d.checkedAt() || null,
      index_built_at: index.builtAt || null,
      index_count: index.count || 0
    }));
  });
}

module.exports = { mountStatus };
