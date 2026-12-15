// @ts-check
"use strict";
/*
 * kept.js — what the server has sent a session of each library album, by object id, as it said it (v1.9.28; moved out
 * of stage1.js in 2.0.10-t32, dev/quality.md).
 *
 * A later read there is given rows only, and takes the rest from here. Copies, so Rouen's own hearts (marks.js writes
 * them into stage1's `albums`) never pass for the server's word; kept through a failed read (what it read is added)
 * and a fallback, since the server sends none of it again on that connection. What plays and its queue are said from
 * it alone (dev/design/native-remote.md §19.26), and are read again each time it grows (`onKept`, 2.0.10-t32): each page
 * of a read as the page lets its albums go (2.0.10-t33), and the whole read once it ends.
 */

/**
 * @param {{ link: { session(): any } | null, onKept?: () => void }} d
 *   link: the one connection (link.js); onKept: a read kept what it was sent (a page, or the read once it ended, failed
 *   or whole), on the session still open (index.js: zone-live.js keptMore)
 */
function createKept(d) {
  /** @type {Map<string, import("./albums").RoonAlbum>} */
  let sent = new Map();
  /** The session `sent` is of. @type {any} */
  let sentOn = null;
  return {
    /** What `s` was sent, its read whole or not; null for any other session, or none. @param {any} s */
    on: (s) => (s && sentOn === s ? sent : null),
    /**
     * What a read was sent, kept only for the session still open: one closed under its read is never read again.
     * @param {any} session @param {import("./albums").RoonAlbum[]} list
     */
    keep(session, list) {
      if (!session || (d.link && d.link.session() !== session)) return;
      if (sentOn !== session) { sent = new Map(); sentOn = session; }
      for (const a of list) sent.set(a.oid, Object.assign({}, a));
      if (d.onKept && list.length) d.onKept();   // nothing kept: no zone can read more than it did
    },
    /** Let go (the albums with it): a whole read's are kept afresh, and a session gone is never sent anything again. */
    clear() { sent = new Map(); sentOn = null; },
  };
}

module.exports = { createKept };
