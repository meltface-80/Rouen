// @ts-check
"use strict";
/*
 * unpaired.js — Rouen without the extension (dev/design/native-remote.md §19.24, 2.0.10-t25).
 *
 * Connected: paired with the official API, or native mode in force with the server's library read on this run.
 * Alone: connected without the pairing. Every gate that stands for "the server can be reached" asks `connected`, never
 * the pairing itself; `/api/status` says which (`via`).
 */

/**
 * @param {{ core: () => any, native: () => boolean, found: () => ({ coreId: string, name: string | null } | null) }} d
 *   core: the official API's paired Core, or null; native: whether native mode is in force with the server's list read
 *   (stage1's albums(): after a restart its sources come back from the cache before the list is read again);
 *   found: the server Rouen found itself (discovery.js core()), or null
 */
function createConnected(d) {
  const connected = () => !!d.core() || d.native();
  const alone = () => !d.core() && d.native();
  return {
    connected,
    alone,
    /**
     * What `/api/status` says of the connection: paired is connected, `via` how, the server's id and name.
     * @returns {{ paired: boolean, via: "extension" | "server" | null, core_id: string | null, core_name: string | null }}
     */
    status() {
      const core = d.core();
      if (core) return { paired: true, via: "extension", core_id: core.core_id || null, core_name: core.display_name || null };
      if (!d.native()) return { paired: false, via: null, core_id: null, core_name: null };
      const f = d.found();
      return { paired: true, via: "server", core_id: f ? f.coreId : null, core_name: f ? f.name : null };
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

module.exports = { createConnected, aloneStart };
