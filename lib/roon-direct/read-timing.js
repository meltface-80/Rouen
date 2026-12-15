// @ts-check
"use strict";
/*
 * read-timing.js — when stage 1 reads the album list again (dev/design/roon-native.md §10.2, §10.4):
 *
 *  - MIN_GAP_MS: one read a minute at most, after a library change (stage1.js, moved here in 2.0.10-t30).
 *  - createChangeWatch (2.0.10-t30): a library that changed while it was read (an import: albums.js `changed`,
 *    `changing`) is read again once it has had time to settle. A read that came whole as the library changed
 *    goes into use, and the list is read again in REREAD_MS; one that came short as it changed is not the path
 *    failing (§10.4) — nothing is suspended or set aside for it, and it is read again in RETRY_MS. A whole read
 *    of a library that held still ends it.
 */

// One read a minute at most: each is one query on the connection already open, not a connection of its own as before v1.9.21 (30 minutes then).
const MIN_GAP_MS = 60 * 1000;
// A library read as it changed is read again this much later: long enough for an import to have moved on.
const REREAD_MS = 2 * 60 * 1000;
// One that came short as it changed has given the screens nothing new; it is tried again sooner.
const RETRY_MS = MIN_GAP_MS;

/**
 * @param {{ log: (line: string) => void, request: () => void, rereadMs?: number, retryMs?: number }} o
 *   request: a read now, whatever the gap (stage1.js request(true))
 */
function createChangeWatch(o) {
  const reread = o.rereadMs === undefined ? REREAD_MS : o.rereadMs;
  const retry = o.retryMs === undefined ? RETRY_MS : o.retryMs;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  const stop = () => { if (timer) clearTimeout(timer); timer = null; };
  /** @param {number} ms */
  const later = (ms) => {
    stop();
    timer = setTimeout(() => { timer = null; o.request(); }, ms);
    if (typeof timer.unref === "function") timer.unref();
  };
  return {
    /**
     * What a read said of the library changing under it. True when its failure is the library's and not the path's:
     * the caller leaves things as they were, and a read follows.
     * @param {any} res  albums.js ReadOk | ReadFailed
     */
    after(res) {
      if (res.changing) {   // only a failure says it (albums.js ReadFailed)
        o.log(`the library changed while it was read (${res.changing.from} albums, then ${res.changing.to === null ? "uncounted" : res.changing.to}); it is read again in ${Math.round(retry / 1000)} s`);
        later(retry);
        return true;
      }
      if (res.ok && res.changed) {
        const c = res.changed;
        o.log(`read as the library changed: ${c.read} albums (${c.from} when it began, ${c.to === null ? "uncounted" : c.to} after, ${c.repeats} sent twice); read again in ${Math.round(reread / 1000)} s`);
        later(reread);
        return false;
      }
      if (res.ok) stop();
      return false;
    },
    stop,
    /** @returns {boolean} a read is waiting for the library to settle */
    waiting: () => timer !== null,
  };
}

module.exports = { MIN_GAP_MS, REREAD_MS, RETRY_MS, createChangeWatch };
