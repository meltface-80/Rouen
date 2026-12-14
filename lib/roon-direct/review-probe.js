// @ts-check
"use strict";
/*
 * review-probe.js — where Roon keeps an album's review (dev/design/native-remote.md §16.8, 2.0.9), read once by hand
 * over native mode's connection, so Rouen's album view can show Roon's own review, built on what the owner's server
 * sends. Read only: nothing is written, and the one call is GetAlbum, already proven (§16.6) and in use (versions.js).
 *
 * §16.6 found no review in GetAlbum's Album, which came with IsLoading true: the Album was read as it first came. This
 * reads what came after it:
 *
 *   the types the connection has declared (no call): Album's, AlbumLite's, Performer's and AlbumEditInfo's every member
 *     by name and property type, whether or not a push has carried it; and any type, or member, whose name speaks of a
 *     review, a description, notes or a biography
 *   Library::GetAlbum(AlbumBase) for the album, sent in the connection's turn
 *   outside the turn, for up to `waitMs` (30 s): every later push of that Album, each with the members it carried and
 *     IsLoading as it stood; stopped a little after IsLoading goes false
 *   then the Album as it stands: each member it holds by name and kind, and every text member in full (up to 6,000
 *     characters) that is long or whose name speaks of a review; an object such a member names, whole
 *   and the types first declared during the read (a review type of its own, pushed with the Album later, would be one)
 *
 * Nothing is sent while the graph has too little room (find.js noRoom), or after a call went unanswered.
 */
const { BinaryWriter } = require("./wire");
const { SIG } = require("./methods");
const { P, field, isRef, waitFor, shortType } = require("./objects");
const { whole } = require("./settings-probe");
const { ask } = require("./reads-probe");
const { noRoom } = require("./find");
const { visibleFirst } = require("./hidden");

const WAIT_MS = 30000, SETTLE_MS = 2000, ALBUM_WAIT_MS = 8000, TEXT_MAX = 6000, LONG_TEXT = 200, MAX_PUSHES = 60, MAX_TYPES = 40;
/** Names that may hold a review, a description, notes or a biography. */
const SPEAKS = /review|descri|note|bio|blurb|editorial|article|summary|about|text|critic|rating/i;
/** The types whose every member is said. */
const TYPES = ["Album", "AlbumLite", "Performer", "AlbumEditInfo"];
const PROP = Object.fromEntries(Object.entries(P).map(([k, v]) => [v, k]));

/** A member's short name ("type Namespace.Type::Member" → "Member"). @param {string} k */
const shortName = (k) => (k.includes("::") ? k.slice(k.lastIndexOf("::") + 2) : k);

/** A type's members, each by its short name and property type. @param {import("./objects").TypeDef} t */
const membersOf = (t) => t.members.map((m) => ({ name: shortName(m.name), type: PROP[m.propType] || String(m.propType) }));

/**
 * The connection's declared types: TYPES' members whole, and every type or member whose name speaks of a review.
 * @param {any} graph @param {Set<number>} [only]  those type ids alone (the types first declared during the read)
 */
function declared(graph, only) {
  /** @type {Record<string, any>} */
  const types = {};
  /** @type {Array<{ type: string, member: string, propType: string }>} */
  const speaking = [];
  /** @type {string[]} */
  const speakingTypes = [];
  // What a cap left out is counted, never dropped unsaid (the review).
  const more = { types: 0, speakingTypes: 0, speakingMembers: 0 };
  for (const t of graph.types.values()) {
    if (only && !only.has(t.id)) continue;
    const name = shortType(t.name);
    if (TYPES.includes(name) || only) {
      if (only && Object.keys(types).length >= MAX_TYPES) more.types++;
      else types[name] = membersOf(t);
    }
    if (SPEAKS.test(name)) { if (speakingTypes.length < MAX_TYPES) speakingTypes.push(name); else more.speakingTypes++; }
    for (const m of membersOf(t)) {
      if (!SPEAKS.test(m.name)) continue;
      if (speaking.length < MAX_TYPES * 3) speaking.push({ type: name, member: m.name, propType: m.type }); else more.speakingMembers++;
    }
  }
  const cut = Object.fromEntries(Object.entries(more).filter(([, n]) => n > 0));
  return Object.assign({ types, speakingTypes, speakingMembers: speaking }, Object.keys(cut).length ? { notSaid: cut } : {});
}

/** An object's text members in full (to TEXT_MAX), by name. @param {any} o */
function textsOf(o) {
  /** @type {Record<string, any>} */
  const out = {};
  for (const [k, v] of Object.entries(o.fields)) {
    if (typeof v === "string") out[shortName(k)] = Object.assign({ length: v.length, text: v.slice(0, TEXT_MAX) }, v.length > TEXT_MAX ? { cut: true } : {});
  }
  return out;
}

/**
 * The Album as it stands: each member by kind, every text that is long or speaks of a review in full, and what such a
 * member names, whole. @param {any} graph @param {any} album
 */
function albumNow(graph, album) {
  /** @type {Record<string, string>} */
  const members = {};
  /** @type {Record<string, any>} */
  const texts = {};
  for (const [k, v] of Object.entries(album.fields)) {
    if (k.startsWith("$")) continue;
    const name = shortName(k);
    members[name] = typeof v === "string" ? `text, ${v.length} characters` : Buffer.isBuffer(v) ? `bytes, ${v.length}`
      : isRef(v) ? `object ${String(v.$ref)}` : v === null ? "null" : Array.isArray(v) ? `list of ${v.length}` : typeof v;
    if (typeof v === "string" && (v.length >= LONG_TEXT || SPEAKS.test(name))) {
      texts[name] = Object.assign({ length: v.length, text: v.slice(0, TEXT_MAX) }, v.length > TEXT_MAX ? { cut: true } : {});
    } else if (SPEAKS.test(name) && v !== null && v !== undefined) {
      // Whole, as the reads probe says an object; whole() shortens a long text, so the object's own texts in full beside it.
      const o = isRef(v) ? graph.get(BigInt(v.$ref)) : null;
      texts[name] = Object.assign(whole(graph, v, new Set()), o && o.loaded ? { textsInFull: textsOf(o) } : {});
    }
  }
  return { isLoading: field(album, "IsLoading") ?? "not sent", members, texts };
}

/** At most this many albums listed for a run (`examples`). */
const EXAMPLES_MAX = 40;

/**
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, off: () => string | null,
 *           known: (s: any) => Map<string, any> | null, keyOf: (title: string, artist: string) => string | null,
 *           log?: (line: string) => void, waitMs?: number, settleMs?: number, albumWaitMs?: number }} deps
 */
function createReviewProbe(deps) {
  const log = deps.log || (() => {});
  let busy = false;

  return {
    /**
     * Albums of the library as your server names them, to run the probe on (the owner, 2026-12-12: not knowing how
     * Roon needs the title and artist laid out). Nothing is sent: only what the connection's library read holds.
     * With words, the albums whose title and artist hold every one of them (accents and case aside), in title order;
     * without, `limit` spread evenly through the library in title order.
     * @param {{ find?: string, limit?: number }} o
     * @returns {{ error: string, status: number } | { library: number, find: string | null, matched: number | null,
     *   albums: Array<{ title: string, artist: string }> }}
     */
    examples(o) {
      const why = deps.off();
      if (why) return { error: why, status: 503 };
      const s = deps.link ? deps.link.session() : null;
      if (!s) return { error: "Native mode isn't connected to your server right now.", status: 503 };
      const known = deps.known(s);
      if (!known) return { error: "Your library hasn't been read on this connection to your server yet.", status: 503 };
      const fold = (/** @type {any} */ x) => String(x || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
      const all = [...known.values()].filter((a) => a && typeof a.title === "string" && a.title.trim())
        .map((a) => ({ title: a.title, artist: typeof a.artist === "string" ? a.artist : "" }))
        .sort((a, b) => a.title.localeCompare(b.title) || a.artist.localeCompare(b.artist));
      const find = typeof o.find === "string" && o.find.trim() ? o.find.trim() : null;
      const words = fold(find).split(/\s+/).filter(Boolean);
      const limit = Math.max(1, Math.min(EXAMPLES_MAX, Math.floor(Number(o.limit) || EXAMPLES_MAX)));
      if (words.length) {
        const pool = all.filter((a) => { const h = fold(a.title + " " + a.artist); return words.every((w) => h.includes(w)); });
        return { library: all.length, find, matched: pool.length, albums: pool.slice(0, limit) };
      }
      const n = Math.min(limit, all.length);
      return { library: all.length, find: null, matched: null,
        albums: Array.from({ length: n }, (_, i) => all[Math.floor((i * all.length) / n)]) };
    },

    /**
     * The probe of native-remote.md §16.8, once, for the album of this title (and artist).
     * @param {{ title?: string, artist?: string }} o
     * @returns {Promise<any>}
     */
    async run(o) {
      if (!o || !o.title) return { error: "Name the album: add &title=…&artist=… for an album of your library that has a review in Roon.", status: 400 };
      if (busy) return { error: "A read is already running; wait for it.", status: 409 };
      busy = true;
      /**
       * Album pushes before the answer names its object (any Album's, sorted after), and the Album's own after it: apart,
       * so other albums pushed with the answer never use up the room for its own later pushes (the review).
       * @type {Array<{ oid: string, ms: number, kind: number | null, members: string[], isLoading: any }>}
       */
      const early = [], pushes = [];
      let pushesNotSaid = 0;
      /** @type {any} */
      let watched = null;
      /** @type {any} */
      let session = null;
      try {
        const out = /** @type {Record<string, any>} */ ({ readOnly: true, design: "dev/design/native-remote.md §16.8" });
        /** @type {bigint | null} */
        let albumRef = null;
        let t0 = 0;
        /** @type {Set<number>} */
        let typesBefore = new Set();
        const first = await deps.inTurn(async () => {
          // Asked in the turn, where the call is sent: a run waiting behind a long turn sees native mode as it is then (the review).
          const why = deps.off();
          if (why) return { error: why, status: 503 };
          const s = deps.link ? deps.link.session() : null;
          if (!s) return { error: "Native mode isn't connected to your server right now.", status: 503 };
          const full = noRoom(s);
          if (full) return { error: full, status: 503 };
          const known = deps.known(s);
          if (!known) return { error: "Your library hasn't been read on this connection to your server yet.", status: 503 };
          const want = deps.keyOf(/** @type {string} */ (o.title), o.artist || "");
          if (!want) return { error: "That title can't be matched: try it as Roon shows it.", status: 400 };
          // The visible copies first (native-remote.md §19.6): a hidden one is read only where it is alone.
          const all = visibleFirst([...known.values()], (a) => (o.artist ? deps.keyOf(a.title, a.artist) : deps.keyOf(a.title, "")));
          const hits = all.filter((a) => (o.artist ? deps.keyOf(a.title, a.artist) : deps.keyOf(a.title, "")) === want);
          if (!hits.length) return { error: "No album of that title" + (o.artist ? " and artist" : "") + " in your server's library on this connection.", status: 404 };
          if (hits.length > 1 && !o.artist) return { error: `${hits.length} albums of your library have that title: add &artist=….`, status: 404 };
          // The same title and artist twice (two copies): the first is read, and that said.
          if (hits.length > 1) out.sameTitleAndArtist = `${hits.length} albums of your library have this title and artist; the first was read.`;
          const album = hits[0];
          session = s;
          out.asked = { title: album.title, artist: album.artist };
          out.declaredBefore = declared(s.graph);
          typesBefore = new Set(s.graph.types.keys());
          // Every push of an Album from here on: the answer's own is told from the rest once its object is known.
          watched = (/** @type {any} */ obj, /** @type {Record<string, any>} */ fields, /** @type {number} */ cmd) => {
            if (shortType(obj.typeName) !== "Album") return;
            if (albumRef !== null && obj.oid !== albumRef) return;
            const into = albumRef === null ? early : pushes;
            if (into.length >= MAX_PUSHES) { pushesNotSaid++; return; }
            into.push({ oid: String(obj.oid), ms: Date.now() - t0, kind: cmd ?? null, members: Object.keys(fields).map(shortName),
              isLoading: "IsLoading" in Object.fromEntries(Object.keys(fields).map((k) => [shortName(k), 1])) ? field(obj, "IsLoading") : "not in this push" });
          };
          s.graph.watchers.add(watched);
          t0 = Date.now();
          const oid = BigInt(album.oid);
          const got = await ask(s, s.root.library.oid, SIG.getAlbum, () => new BinaryWriter().long(oid).toBuffer(),
            { what: `the album, object ${oid}`, waitMs: deps.albumWaitMs ?? ALBUM_WAIT_MS });
          out.getAlbum = { ms: got.ms, refused: got.refused, error: got.error, skipped: got.skipped };
          if (got.answer && got.answer.oid) albumRef = BigInt(got.answer.oid);
          return null;
        });
        if (first) return first;
        if (albumRef === null) { out.album = { skipped: "GetAlbum named no Album (getAlbum, as it came)." }; return out; }
        const ref = albumRef, s = session;
        // Outside the turn: native mode's other work goes on while the Album's later pushes are waited for.
        // The connection gone during the wait ends it, and is said: an Album that stopped coming is not one still loading (the review).
        const gone = () => !deps.link || deps.link.session() !== s;
        const loaded = () => { if (gone()) return null; const a = s.graph.get(ref); return a && a.loaded && field(a, "IsLoading") !== true ? a : undefined; };
        const done = await waitFor(deps.waitMs ?? WAIT_MS, loaded);
        if (done) await waitFor(deps.settleMs ?? SETTLE_MS, () => (gone() ? null : undefined));   // what follows IsLoading's going false, too
        const a = s.graph.get(ref);
        out.waited = { ms: Date.now() - t0, loadedWithin: gone() ? "The connection to your server closed during the read: what had come is below; run it again."
          : done ? "IsLoading went false (or never came true)" : `still loading after ${(deps.waitMs ?? WAIT_MS) / 1000} s` };
        if (gone()) out.connectionClosed = true;
        out.pushes = early.concat(pushes).filter((p) => p.oid === String(ref)).map(({ oid, ...rest }) => rest);
        if (pushesNotSaid) out.pushesNotSaid = pushesNotSaid;
        out.album = a && a.loaded ? albumNow(s.graph, a) : { skipped: "The Album named was never pushed." };
        const fresh = new Set([...s.graph.types.keys()].filter((id) => !typesBefore.has(id)));
        out.typesDeclaredDuringRead = declared(s.graph, fresh);
        log("native review probe: run");
        return out;
      } finally {
        if (session && watched) session.graph.watchers.delete(watched);
        busy = false;
      }
    },
  };
}

module.exports = { createReviewProbe, declared, albumNow };
