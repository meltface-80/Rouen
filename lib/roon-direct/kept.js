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
  /** When each album was last kept, by object id, counted (`begin` reads the count). @type {Map<string, number>} */
  let at = new Map();
  let count = 0;
  /** @param {any} session */
  const usable = (session) => !!session && !(d.link && d.link.session() !== session);
  /** @param {any} session */
  const holdFor = (session) => { if (sentOn !== session) { sent = new Map(); sentOn = session; at = new Map(); } };
  /**
   * What a read was sent, kept only for the session still open: one closed under its read is never read again.
   * @param {any} session @param {import("./albums").RoonAlbum[]} list
   */
  function keep(session, list) {
    if (!usable(session)) return;
    holdFor(session);
    for (const a of list) { sent.set(a.oid, Object.assign({}, a)); at.set(a.oid, ++count); }
    if (d.onKept && list.length) d.onKept();   // nothing kept: no zone can read more than it did
  }
  return {
    /** What `s` was sent, its read whole or not; null for any other session, or none. @param {any} s */
    on: (s) => (s && sentOn === s ? sent : null),
    keep,
    /**
     * A read begins on `session` (2.0.10-t38): what it is given (`on`) is held from now, so whatever is kept while it runs
     * (the live wall's albums, native-remote.md §19.30) is seen by it. The mark `renew` takes.
     * @param {any} session @returns {number}
     */
    begin(session) {
      if (usable(session)) holdFor(session);
      return count;
    },
    /**
     * A whole read's albums kept afresh, with those kept since its mark that it doesn't hold (an album the live wall was
     * sent, added to the library after the read's query counted it): never sent again on this session either.
     * @param {any} session @param {import("./albums").RoonAlbum[]} list @param {number} mark  `begin`'s
     */
    renew(session, list, mark) {
      // A session closed under its read is never sent anything again: what it holds goes (a newer session's stays).
      if (!usable(session)) { if (sentOn === session) { sent = new Map(); sentOn = null; at = new Map(); } return; }
      const read = new Set(list.map((a) => a.oid));
      const since = sentOn === session ? [...sent.values()].filter((a) => !read.has(a.oid) && (at.get(a.oid) || 0) > mark) : [];
      sent = new Map(); sentOn = session; at = new Map();
      keep(session, [...list, ...since]);
    },
    /** Let go (the albums with it): a whole read's are kept afresh, and a session gone is never sent anything again. */
    clear() { sent = new Map(); sentOn = null; at = new Map(); },
  };
}

module.exports = { createKept };
