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
  /** @type {{ source: string, locations: bigint[] | null, albumTitle: string | null, albumArtist: string | null, hidden: boolean }} */
  const out = { source: "none", locations: null, albumTitle: null, albumArtist: null, hidden: false };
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

module.exports = { readCriteria, importAhead };
