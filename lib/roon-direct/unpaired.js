// @ts-check
"use strict";
/*
 * unpaired.js — Rouen without the extension (dev/design/native-remote.md §19.24, 2.0.10-t25).
 *
 * Connected: paired with the official API, or native mode in force with the server's library read on this run.
 * Alone: connected without the pairing. Every gate that stands for "Rouen's list can be read" asks `connected`, never
 * the pairing itself; `/api/status` says which (`via`).
 * Reached (§19.27, 2.0.10-t31): paired, or native mode's link open. What talks only to the server (zones, transport,
 * devices, a playlist's play) asks it, so the app opens as soon as the server answers, not once 16,000 albums are read.
 * Reading: reached and not connected. Every route's "not paired" is then said as what it is (readingWords).
 */

/** What a route that reads Rouen's list says while the server answers and its library is still being read (§19.27). */
const READING = "Reading your library from your Roon server…";
/** The words the routes have always answered a 503 with when Rouen's list can't be read. */
const NOT_YET = /^(Not paired with Roon Core|Roon not connected)/;

/**
 * @param {{ core: () => any, native: () => boolean, linked: () => boolean,
 *           found: () => ({ coreId: string, name: string | null } | null) }} d
 *   core: the official API's paired Core, or null; native: whether native mode is in force with the server's list read
 *   (stage1's albums(): after a restart its sources come back from the cache before the list is read again);
 *   linked: whether native mode's link has a session open (link.js), whatever has been read on it;
 *   found: the server Rouen found itself (discovery.js core()), or null
 */
function createConnected(d) {
  const connected = () => !!d.core() || d.native();
  const alone = () => !d.core() && d.native();
  const reachable = () => connected() || d.linked();
  return {
    connected,
    alone,
    reachable,
    /** Reached, and the server's library not read yet on this run: what needs Rouen's list waits for it. */
    reading: () => !connected() && d.linked(),
    /**
     * What `/api/status` says of the connection: paired is reached (§19.27), `via` how, the server's id and name, and
     * `reading` while it answers and its library is still being read.
     * @returns {{ paired: boolean, via: "extension" | "server" | null, core_id: string | null, core_name: string | null, reading: boolean }}
     */
    status() {
      const core = d.core();
      if (core) return { paired: true, via: "extension", core_id: core.core_id || null, core_name: core.display_name || null, reading: false };
      if (!reachable()) return { paired: false, via: null, core_id: null, core_name: null, reading: false };
      const f = d.found();
      return { paired: true, via: "server", core_id: f ? f.coreId : null, core_name: f ? f.name : null, reading: !connected() };
    },
  };
}

/**
 * The library published without the pairing (§19.24); the first time, what the official first build started (the
 * `/music` scan, the labels seed, Smart Picks' and Discover's timers), said once in the log.
 * @param {{ publish: () => void, count: () => number, first: () => void, log: (line: string) => void }} d
 * @returns {() => void}
 */
function aloneStart(d) {
  let started = false;
  return () => {
    d.publish();
    if (started) return;
    started = true;
    d.log(`alone: the server's own list, ${d.count()} albums`);
    d.first();
  };
}

/**
 * Express middleware for /api: a 503 that says Rouen isn't paired ("Not paired with Roon Core…", "Roon not connected")
 * says instead that the library is being read, while it is (§19.27). One place, so every route that needs Rouen's list,
 * and every one added later, says the same; anything else a route answers passes as it is.
 * @param {{ reading: () => boolean }} connection
 * @returns {(req: any, res: any, next: () => void) => void}
 */
function readingWords(connection) {
  return (req, res, next) => {
    const json = res.json.bind(res);
    res.json = (/** @type {any} */ body) => json(res.statusCode === 503 && body && typeof body.error === "string" && NOT_YET.test(body.error) &&
      connection.reading() ? Object.assign({}, body, { error: READING }) : body);
    next();
  };
}

module.exports = { createConnected, aloneStart, readingWords, READING };
