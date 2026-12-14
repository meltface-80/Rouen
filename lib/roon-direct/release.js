// @ts-check
"use strict";
/*
 * release.js — telling your Roon server what Rouen is done with, as Roon's own app does (2.0.9,
 * dev/design/roon-native.md §12, native-remote.md §4).
 *
 * The server keeps every object it has sent a connection until the connection says it is done with it, or closes.
 * Roon's own client (RemotingClientV2) says so: a timer beside its keepalive gathers the objects it no longer holds
 * and sends their ids in one GCOBJS (cmd 4), with no request id and no answer:
 *
 *   [0x04] [flexInt body length] [flexInt count] [flexLong object id] × count
 *
 * (arthursoares/roon-api-reverse-engineering, docs/protocol/object-lifetime.md: read from Roon.Broker.Remoting.dll,
 * RemotingClientV2._CompactTable and RemotingServerV2.OnGcObjs, Roon 2.74 build 1716.) Until 2.0.9 Rouen never sent
 * it (its layout was not known), so its copy of what the server sent, and the server's own, only grew: on the owner's
 * server, 152,982 tag lists — the fresh one the server sends with each album on every library read, read by nothing
 * in Rouen — filled the connection within minutes and stopped reviews and playlists.
 *
 * What is released (roon-native.md §12's ownership rule) — never an album, a profile, a zone or anything else Rouen
 * names in a call, whose id must stay good:
 *   - what a reader hands over with `graph.release(oid)`: the library read's per-album lists and AlbumFormat, once
 *     read (albums.js);
 *   - every tag list (DataList<TagLite>) the server sends, GRACE_MS after it arrives: the library read reads an album's
 *     own as it reads the album (album-facts.js tagsOf, 2.0.10-t10), and lets it go then; nothing reads the rest.
 * Only ids this side holds are sent, each once a push: one the server sends again is held again (a release not yet sent
 * is called off), and released again.
 */
const { encodeRequest, Cmd } = require("./frame");
const { BinaryWriter } = require("./wire");

/** How often the releases go: with the keepalive, as Roon's own client sends them. */
const EVERY_MS = 10 * 1000;
/** How long a tag list stays before it goes: a call that returns one (Library::GetAllTagLites) is read long before. */
const GRACE_MS = 30 * 1000;
/** The most ids in one message. */
const BATCH = 4096;
/** Tag lists: sent with every album on every read; read, if at all, with the album, well within GRACE_MS. */
const UNREAD = /(?:^|\.)DataList<Sooloos\.Broker\.Api\.TagLite>$/;

/**
 * One GCOBJS frame for these ids.
 * @param {bigint[]} oids @returns {Buffer}
 */
function gcObjsFrame(oids) {
  const w = new BinaryWriter().flexInt(oids.length);
  for (const oid of oids) w.long(oid);
  return encodeRequest(Cmd.GCOBJS, w.toBuffer(), null);
}

/**
 * Releases for one connection, from when it is up until `stop` (session.js).
 * @param {{ transport: { send: (b: Buffer) => any }, closedReason?: string | null }} remoting
 * @param {import("./objects").ObjectGraph} graph
 * @param {{ everyMs?: number, graceMs?: number, now?: () => number, timers?: boolean }} [opts]  timers false: flush by hand (tests)
 */
function startReleases(remoting, graph, opts = {}) {
  const everyMs = opts.everyMs || EVERY_MS, graceMs = opts.graceMs === undefined ? GRACE_MS : opts.graceMs;
  const now = opts.now || Date.now;
  /** Tag lists held, by id, with when each arrived (in arrival order). @type {Map<string, { oid: bigint, at: number }>} */
  const unread = new Map();
  const stats = { released: 0, messages: 0 };
  /** @param {any} o */
  const watch = (o) => {
    if (!UNREAD.test(o.typeName)) return;   // however it came: whole, a stub, or an update (the review)
    const key = String(o.oid);
    unread.delete(key);   // sent again: its time starts again
    unread.set(key, { oid: o.oid, at: now() });
  };
  graph.watchers.add(watch);
  graph.telling = true;

  function flush() {
    if (remoting.closedReason) return;
    const t = now();
    for (const [key, u] of unread) {
      if (t - u.at < graceMs) break;   // in arrival order: the rest came later
      unread.delete(key);
      graph.release(u.oid);
    }
    const ids = graph.takeReleased();
    for (let i = 0; i < ids.length; i += BATCH) {
      remoting.transport.send(gcObjsFrame(ids.slice(i, i + BATCH)));
      stats.messages++;
    }
    stats.released += ids.length;
  }

  /** @type {ReturnType<typeof setInterval> | null} */
  let timer = null;
  if (opts.timers !== false) {
    timer = setInterval(flush, everyMs);
    if (typeof timer.unref === "function") timer.unref();
  }
  return {
    flush, stats,
    /** Tag lists waiting for their time. */
    waiting: () => unread.size,
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      graph.watchers.delete(watch);
      unread.clear();
      // The connection is gone, and the Core with it lets go of all it held: nothing more is kept to tell it.
      graph.telling = false;
      graph.takeReleased();
    }
  };
}

module.exports = { startReleases, gcObjsFrame, EVERY_MS, GRACE_MS, BATCH };
