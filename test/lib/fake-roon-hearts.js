"use strict";
// ---------------------------------------------------------------------------
// The fake Core's hearts (native-remote.md §8, v1.9.27): Library::FavoriteOrBan
// as lib/roon-direct/marks.js sends it, read back strictly, so a test fails on
// bytes the client got wrong. Kept apart from fake-roon-core.js, which calls
// it from its handler. Like the rest of the fake, built from the wire rules
// Rouen ports — not evidence that a real Core behaves this way (§2's "live"
// column is).
//
//  - the album form: Sooid, then a LengthPrefixed collection (flexInt(length),
//    flexInt(count), elements) of inline AlbumLink values, each the client's
//    declared type (AlbumId long, Broker object, Source enum) holding AlbumId
//    and a Broker reference to the root graph's Broker; then the state.
//  - the track form: Sooid, a TrackLite's object id, the state; the track's
//    updated object is pushed (it is held by the query that named it).
//  - an album's update is NOT pushed: the client let it go after reading it.
// ---------------------------------------------------------------------------

const { BinaryReader, BinaryWriter } = require("../../lib/roon-direct/wire");

const OWNER = Buffer.from("cafebabe", "hex");
const OTHER = Buffer.from("deadbeef", "hex");
const BROKER_OID = 9n;

/**
 * A ProfileData<bool> body: another profile's value, then the owner's. The other's is the opposite of the owner's
 * unless it was set (a heart sent for it, 2.0.7-t4). @param {boolean} fav @param {boolean} [other]
 */
function profileData(fav, other) {
  const w = new BinaryWriter().flexInt(2);
  w.flexInt(OTHER.length).bytes(OTHER).bytes(Buffer.from([(other === undefined ? !fav : other) ? 1 : 0]));
  w.flexInt(OWNER.length).bytes(OWNER).bytes(Buffer.from([fav ? 1 : 0]));
  return w.toBuffer();
}

/**
 * A LengthPrefixed collection of inline AlbumLink values, read strictly (hearts' album form, and the add's):
 * each the client's declared type (AlbumId long, Broker object, Source enum) holding an AlbumId and a Broker
 * reference to the root graph's Broker. Returns the AlbumIds.
 * @param {BinaryReader} r @param {Map<number, { name: string, members: Array<[string, number]> }>} clientTypes
 */
function readAlbumLinks(r, clientTypes) {
  const list = new BinaryReader(r.bytes(r.flexInt()));
  const ids = [];
  for (let n = list.flexInt(); n > 0; n--) {
    if (list.long() !== 1n) throw new Error("an AlbumLink not sent as an inline value");
    const t = clientTypes.get(list.flexInt());
    if (!t || t.name !== "Sooloos.Broker.Api.AlbumLink" || t.members.length !== 3) throw new Error("not the AlbumLink type as declared: " + JSON.stringify(t));
    const body = new BinaryReader(list.bytes(list.flexInt()));
    let albumId = null, broker = null;
    for (let idx = body.flexInt(); idx !== 0; idx = body.flexInt()) {
      const [name, prop] = t.members[idx - 1];
      if (name.endsWith("::AlbumId") && prop === 1) albumId = body.long();
      else if (name.endsWith("::Broker") && prop === 23) broker = body.long();
      else throw new Error("an AlbumLink member the fake does not expect: " + name);
    }
    if (body.pos !== body.buf.length) throw new Error("bytes after an AlbumLink's terminator");
    if (broker !== BROKER_OID) throw new Error("an AlbumLink whose Broker is not the graph's: " + broker);
    ids.push(albumId);
  }
  if (list.pos !== list.buf.length) throw new Error("bytes after the AlbumLink collection");
  return ids;
}

/**
 * @param {{ sig: string, r: BinaryReader, rid: number, clientTypes: Map<number, { name: string, members: Array<[string, number]> }>,
 *           albums: any[], albumIdOf: (i: number) => bigint, trackFav: Map<string, boolean>, tracksByOid: (oid: bigint) => any,
 *           pushTrack: (t: any) => void, ok: (rid: number, payload?: Buffer) => void, refuse: (rid: number, why: string) => void,
 *           albumChanged: (i: number) => void, rec: any, faults: any }} c
 * @returns {boolean} whether it was a heart
 */
function handleHeart(c) {
  if (!c.sig.includes("Library::FavoriteOrBan")) return false;
  const r = c.r;
  const profile = r.sooid();
  if (!profile.equals(OWNER) && !profile.equals(OTHER)) throw new Error("FavoriteOrBan for a profile the fake does not have: " + profile.toString("hex"));
  if (c.sig.includes("IEnumerable<Sooloos.Broker.Api.AlbumBase>")) {
    const ids = readAlbumLinks(r, c.clientTypes);
    const state = r.flexInt();
    if (r.pos !== r.buf.length) throw new Error("bytes after the album heart's state");
    c.rec.hearts.push(Object.assign({ albums: ids.map(String), state }, profile.equals(OTHER) ? { profile: "deadbeef" } : {}));
    if (c.faults.refuseHearts) { c.refuse(c.rid, "Refused"); return true; }
    const changed = [];
    for (const id of ids) {
      const i = c.albums.findIndex((_a, k) => c.albumIdOf(k) === id);
      // Each profile's own (2.0.7-t4): a heart for the other profile leaves the owner's as it was.
      if (i >= 0 && !c.faults.heartsIgnored) { c.albums[i][profile.equals(OTHER) ? "favOther" : "favorite"] = state === 1; changed.push(i); }
    }
    // albumHeartPushed: the album sent again to each connection holding it, as a change made elsewhere
    // is — after the answer, or ("first") before it.
    if (c.faults.albumHeartPushed === "first") changed.forEach(c.albumChanged);
    c.ok(c.rid);
    if (c.faults.albumHeartPushed === true) changed.forEach(c.albumChanged);
    return true;
  }
  if (c.sig.includes("Sooloos.Broker.Api.TrackBase,")) {
    const oid = r.long();
    const state = r.flexInt();
    if (r.pos !== r.buf.length) throw new Error("bytes after the track heart's state");
    c.rec.hearts.push({ track: String(oid), state });
    if (c.faults.refuseHearts || !c.tracksByOid(oid)) { c.refuse(c.rid, c.faults.refuseHearts ? "Refused" : "NoSuchObject"); return true; }
    c.ok(c.rid);
    const t = c.tracksByOid(oid);
    // trackHeartOtherwise (2.1.1-t10): the track pushed again showing the other state, as a server that read the call's
    // state as something else would.
    if (t && c.faults.trackHeartOtherwise) { c.trackFav.set(String(oid), state !== 1); c.pushTrack(t, true); }
    // trackHeartLate (the review of 2.1.1-t13): the track pushed at once for something else, as it was, and the heart's own
    // push only after that many ms, as a busy server might.
    else if (t && c.faults.trackHeartLate) {
      c.pushTrack(t, true);
      setTimeout(() => { c.trackFav.set(String(oid), state === 1); c.pushTrack(t, true); }, c.faults.trackHeartLate);
    }
    else if (t && !c.faults.heartsIgnored && !c.faults.noTrackHeartUpdate) { c.trackFav.set(String(oid), state === 1); c.pushTrack(t, true); }
    return true;
  }
  throw new Error("a FavoriteOrBan form the fake does not take: " + c.sig);
}

module.exports = { handleHeart, readAlbumLinks, profileData, OWNER, OTHER, BROKER_OID };
