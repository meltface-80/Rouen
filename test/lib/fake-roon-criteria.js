"use strict";
// ---------------------------------------------------------------------------
// The fake Core's reading of a query's criteria (moved out of fake-roon-core.js in 2.0.10-t30, unchanged), and an
// import running while the album list is read (2.0.10-t30, dev/design/roon-native.md §10.2).
// ---------------------------------------------------------------------------
const { BinaryReader } = require("../../lib/roon-direct/wire");

// What the client asked for: read its declared criteria type and the inline
// struct it sent — the source criterion a track query set, and the Location
// ids an album query's RequireLocations listed (null when not sent).
function readCriteria(r, clientTypes) {
  /** @type {{ source: string, locations: bigint[] | null, albumTitle: string | null, albumArtist: string | null, hidden: boolean, order: { ordering: number, direction: number } | null }} */
  const out = { source: "none", locations: null, albumTitle: null, albumArtist: null, hidden: false, order: null };
  if (r.long() !== 1n) return out;
  const t = clientTypes.get(r.integer());
  const sub = new BinaryReader(r.bytes(r.integer()));
  for (;;) {
    const idx = sub.flexInt();
    if (idx === 0) break;
    const [name, prop] = t.members[idx - 1];
    if (prop === 2) { const v = sub.boolean(); const m = /RequireIs(Local|Tidal|Qobuz)$/.exec(name); if (v && m) out.source = m[1].toLowerCase(); if (v && /::IncludeHidden$/.test(name)) out.hidden = true; }
    else if (prop === 20) {
      const v = sub.string();
      if (name.endsWith("::AlbumTitleTextFilter")) out.albumTitle = v;
      else if (name.endsWith("::AlbumPerformedByTextFilter")) out.albumArtist = v;
    }
    else if (prop === 0) sub.integer();
    else if (prop === 23 && name.endsWith("AlbumQueryCriteria::Ordering")) out.order = readOrdering(sub, clientTypes);   // 2.0.10-t38
    else if (prop === 24 && name.endsWith("::RequireLocations")) {
      const list = new BinaryReader(sub.bytes(sub.integer()));
      out.locations = [];
      for (let n = list.flexInt(); n > 0; n--) out.locations.push(list.long());
      if (list.pos !== list.buf.length) throw new Error("RequireLocations carried bytes after its elements");
    }
    else throw new Error("the fake reads only bool, string, int and a LengthPrefixed RequireLocations: " + name + " as " + prop);
  }
  // the parameters struct follows; read and ignored
  return out;
}

/**
 * An album query's AlbumQueryOrdering, an inline value (native-remote.md §19.30): its Ordering and Direction, each an enum
 * (9); anything else sent throws. Direction left out is its default, 0.
 * @param {any} r @param {Map<number, any>} clientTypes
 */
function readOrdering(r, clientTypes) {
  if (r.long() !== 1n) throw new Error("AlbumQueryOrdering not sent as an inline value");
  const t = clientTypes.get(r.flexInt());
  if (!t || t.name !== "Sooloos.Broker.Api.AlbumQueryOrdering") throw new Error("not the AlbumQueryOrdering type as declared");
  const body = new BinaryReader(r.bytes(r.flexInt()));
  const out = { ordering: 0, direction: 0 };
  for (let idx = body.flexInt(); idx !== 0; idx = body.flexInt()) {
    const [name, prop] = t.members[idx - 1];
    const m = /::(Ordering|Direction)$/.exec(name);
    if (!m || prop !== 9) throw new Error("AlbumQueryOrdering: a member the fake does not take: " + name);
    out[m[1] === "Ordering" ? "ordering" : "direction"] = body.integer();
  }
  if (body.pos !== body.buf.length) throw new Error("bytes after AlbumQueryOrdering's terminator");
  return out;
}

/**
 * An album query's members in the order asked (native-remote.md §19.30): Title 4 by title, MainPerformerName 0 by
 * artist then title, Date 2 by `originalReleaseDate`, ImportDate 1 by `importDate`; Descending 2 the reverse. A plain
 * comparison of the fake's strings, not Roon's (which sets articles and punctuation aside). Any other ordering throws.
 * @param {number[]} members  indexes into `albums` @param {any[]} albums @param {{ ordering: number, direction: number } | null} order
 */
function ordered(members, albums, order) {
  if (!order) return members;
  /** @type {Record<number, (a: any) => Array<string | number>>} */
  const KEYS = { 4: (a) => [a.title], 0: (a) => [a.artist, a.title], 2: (a) => [a.originalReleaseDate || "", a.title], 1: (a) => [a.importDate || 0, a.title] };
  const key = KEYS[order.ordering];
  if (!key) throw new Error("the fake orders an album query only by Title, MainPerformerName, Date or ImportDate: " + order.ordering);
  const cmp = (/** @type {number} */ x, /** @type {number} */ y) => {
    const a = key(albums[x]), b = key(albums[y]);
    for (let i = 0; i < a.length; i++) { if (a[i] < b[i]) return -1; if (a[i] > b[i]) return 1; }
    return x - y;
  };
  const out = members.slice().sort(cmp);
  return order.direction === 2 ? out.reverse() : out;
}

/**
 * An import moving the album list while it is read (the owner's library, 2026-12-15: 2,524 albums added in a quarter
 * of an hour from an SSD). When `page` is retained, `insert` new albums join the library, ahead of the read's place in
 * the open query (each later page's rows move on by as many, as a list sorted by title moves when albums are added
 * before the place a reader has reached) or, `behind`, after the last; `remove` albums leave it from its end (an album
 * renamed, so sorted elsewhere: the count unchanged). At most `times` times (1 when left out), each time on the next
 * page. The open query's Count is not pushed again; a query opened afterwards counts the library as it is.
 * @param {{ albums: number[], imported?: number }} q  the open query: its members, by index into `albums`
 * @param {number} page
 * @param {Array<{ title: string, artist: string, source: string, tracks: number, removed?: boolean }>} albums  the library, changed in place
 * @param {{ page: number, insert: number, times?: number, behind?: boolean, remove?: number }} f
 */
function importAhead(q, page, albums, f) {
  const done = q.imported || 0;
  if (done >= (f.times || 1) || page !== f.page + done) return;
  q.imported = done + 1;
  const gone = f.remove ? q.albums.slice(-f.remove) : [];
  for (const i of gone) albums[i].removed = true;
  const kept = gone.length ? q.albums.slice(0, -gone.length) : q.albums;
  const added = [];
  for (let n = 0; n < f.insert; n++) {
    albums.push({ title: `Imported ${done}.${n}`, artist: "New Artist", source: "local", tracks: 1 });
    added.push(albums.length - 1);
  }
  q.albums = f.behind ? kept.concat(added) : added.concat(kept);
}

module.exports = { readCriteria, importAhead, ordered };
