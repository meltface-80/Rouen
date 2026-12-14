// @ts-check
"use strict";
/*
 * args.js — the arguments of the calls hearts, the search, Listen Later, the playlists and the smart playlists send
 * (moved out of methods.js in v1.9.70-t3, unchanged); the allowlist and the guard stay there.
 */
const { BinaryWriter } = require("./wire");
const { extraMembers } = require("./focus-write");
const { ALBUM_QUERY_CRITERIA, SEARCH_PARAMETERS, PLAY_PARAMETERS, ALBUM_QUERY_ORDERING, PLAYLIST_PARAMETERS } = require("./schemas");
const { inlineStruct, refList, albumLinks } = require("./struct");

/**
 * The arguments of FavoriteOrBan's album form: the profile, then a
 * LengthPrefixed collection — flexInt(length), flexInt(count), each element
 * an inline AlbumLink { AlbumId, Broker } — then the state (Favorite 1, None 0).
 * @param {ReturnType<typeof import("./methods").guarded>} g @param {Buffer} profileId @param {bigint} brokerOid
 * @param {bigint[]} albumIds @param {boolean} on
 */
function favoriteAlbumsArgs(g, profileId, brokerOid, albumIds, on) {
  const body = albumLinks(g, brokerOid, albumIds);
  return new BinaryWriter().sooid(profileId).flexInt(body.length).bytes(body).flexInt(on ? 1 : 0).toBuffer();
}

/**
 * AddToLibrary's arguments (v1.9.41, native-remote.md §9.2 — this design's reading, never run upstream): the
 * Profile by its object, as GetListenLater's (proven) is sent; then the albums as hearts' album form names them, a
 * LengthPrefixed collection of inline AlbumLink values — the AlbumBase upstream's reflist audit gives this
 * method, and the form it matched to Roon's own app for FavoriteOrBan's IEnumerable<AlbumBase>.
 * @param {ReturnType<typeof import("./methods").guarded>} g @param {bigint} profileOid @param {bigint} brokerOid @param {bigint[]} albumIds
 */
function addToLibraryArgs(g, profileOid, brokerOid, albumIds) {
  const body = albumLinks(g, brokerOid, albumIds);
  return new BinaryWriter().long(profileOid).flexInt(body.length).bytes(body).toBuffer();
}

/** FavoriteOrBan's track form: the profile, the track's object, the state. @param {Buffer} profileId @param {bigint} trackOid @param {boolean} on */
const favoriteTrackArgs = (profileId, trackOid, on) => new BinaryWriter().sooid(profileId).long(trackOid).flexInt(on ? 1 : 0).toBuffer();

/**
 * UnifiedSearch's one argument (v1.9.32): its parameters, for the profile chosen, as upstream's client sends them; the
 * streaming screen's search asks for as many as the server's own browse does (LoadSearch: 50, §19.18).
 * @param {Parameters<typeof inlineStruct>[0]} g @param {Buffer} profileId @param {string} terms @param {number} [count]
 */
const searchArgs = (g, profileId, terms, count = 20) => inlineStruct(g, SEARCH_PARAMETERS, [
  ["System.Sooid Sooloos.Broker.Api.SearchParameters::ProfileId", new BinaryWriter().sooid(profileId).toBuffer()],
  ["string Sooloos.Broker.Api.SearchParameters::Terms", new BinaryWriter().string(terms).toBuffer()],
  ["int Sooloos.Broker.Api.SearchParameters::MaxCount", new BinaryWriter().integer(count).toBuffer()],
  ["int Sooloos.Broker.Api.SearchParameters::MaxTopResultCount", new BinaryWriter().integer(10).toBuffer()],
]);

/**
 * GetListenLater's arguments (v1.9.36, native-remote.md §10.1 — this design's reading, never run
 * upstream): the Profile by its object, as FavoriteOrBan's track form sends a track; then the
 * languages, a collection framed as hearts' album list is — flexInt(length), flexInt(count), each
 * a string.
 * @param {bigint} profileOid @param {string[]} languages
 */
function listenLaterArgs(profileOid, languages) {
  const inner = new BinaryWriter().flexInt(languages.length);
  for (const l of languages) inner.string(l);
  const body = inner.toBuffer();
  return new BinaryWriter().long(profileOid).flexInt(body.length).bytes(body).toBuffer();
}

// ListenLaterState (the catalogue's enum): None 0, Pending 1, Played 2.
const LATER_STATE = Object.freeze({ none: 0, pending: 1, played: 2 });

/**
 * SetListenLaterState's album form (v1.9.45, native-remote.md §10.4 — this design's reading, never run
 * upstream): FavoriteOrBan's album form, proven (§8) — the profile's id, the albums as inline AlbumLink
 * values, the state an enum.
 * @param {ReturnType<typeof import("./methods").guarded>} g @param {Buffer} profileId @param {bigint} brokerOid @param {bigint[]} albumIds
 * @param {number} state  a LATER_STATE
 */
function listenLaterStateArgs(g, profileId, brokerOid, albumIds, state) {
  const body = albumLinks(g, brokerOid, albumIds);
  return new BinaryWriter().sooid(profileId).flexInt(body.length).bytes(body).flexInt(state).toBuffer();
}

/**
 * Transport::PlayPlaylist's arguments (v1.9.51, native-remote.md §12.3 — this design's reading, after upstream's
 * generated client and its PlayAlbum heard playing, proven §12.4): the Zone by its object, the profile's id,
 * PlayParameters with Shuffle (and since 2.0.10-t11 its Priority when not Now, §19.10, as playParameters writes it for
 * PlayAlbum: at Now the bytes proven), the Playlist by its object, no item to start from (a null reference).
 * @param {ReturnType<typeof import("./methods").guarded>} g @param {bigint} zoneOid @param {Buffer} profileId @param {boolean} shuffle @param {bigint} playlistOid
 * @param {number} [priority]  PlayPriority: Now 0 (the default), Next 3, Queue 4
 */
function playPlaylistArgs(g, zoneOid, profileId, shuffle, playlistOid, priority = 0) {
  return Buffer.concat([new BinaryWriter().long(zoneOid).sooid(profileId).toBuffer(), playParameters(g, shuffle, priority),
    new BinaryWriter().long(playlistOid).long(0n).toBuffer()]);
}

/**
 * Transport::PlayAlbum's arguments (v2.0.3-t16, album-versions.md §4 — this design's reading, as PlayPlaylist's, proven):
 * the Zone by its object, the profile's id, PlayParameters with Shuffle (and since 2.0.10-t4 its Priority when not Now,
 * native-remote.md §19.4: an enum as an integer, member 1, left out at its default as the adapter leaves it), the album
 * by its object, favouritesonly false, includehidden true (a copy hidden as a duplicate plays whole).
 * @param {ReturnType<typeof import("./methods").guarded>} g @param {bigint} zoneOid @param {Buffer} profileId @param {boolean} shuffle @param {bigint} albumOid
 * @param {number} [priority]  PlayPriority: Now 0 (the default), Next 3, Queue 4
 */
function playAlbumArgs(g, zoneOid, profileId, shuffle, albumOid, priority = 0) {
  return Buffer.concat([new BinaryWriter().long(zoneOid).sooid(profileId).toBuffer(), playParameters(g, shuffle, priority),
    new BinaryWriter().long(albumOid).boolean(false).boolean(true).toBuffer()]);
}

/**
 * Transport::PlayTrack's arguments (2.0.10-t5, native-remote.md §19.5 — the proxy's form, never sent before): PlayAlbum's
 * without its two flags, the track (a Track of GetAlbum's Album) by its object.
 * @param {ReturnType<typeof import("./methods").guarded>} g @param {bigint} zoneOid @param {Buffer} profileId @param {bigint} trackOid
 * @param {number} [priority]  PlayPriority: Now 0 (the default), Next 3, Queue 4
 */
function playTrackArgs(g, zoneOid, profileId, trackOid, priority = 0) {
  return Buffer.concat([new BinaryWriter().long(zoneOid).sooid(profileId).toBuffer(), playParameters(g, false, priority),
    new BinaryWriter().long(trackOid).toBuffer()]);
}

/**
 * PlayParameters, inline: its Priority when not Now (an enum as an integer, member 1, left out at its default as the
 * adapter leaves it), then Shuffle.
 * @param {ReturnType<typeof import("./methods").guarded>} g @param {boolean} shuffle @param {number} priority
 */
function playParameters(g, shuffle, priority) {
  /** @type {Array<[string, Buffer]>} */
  const members = priority ? [["Sooloos.Broker.Api.PlayPriority Sooloos.Broker.Api.PlayParameters::Priority", new BinaryWriter().integer(priority).toBuffer()]] : [];
  members.push(["bool Sooloos.Broker.Api.PlayParameters::Shuffle", new BinaryWriter().boolean(shuffle).toBuffer()]);
  return inlineStruct(g, PLAY_PARAMETERS, members);
}

// InsertionPoint (the catalogue's enum): Beginning 0, End 1, After 2, Before 3.
const AT_THE_END = 1;
const INSERTION = Object.freeze({ beginning: 0, end: 1, after: 2, before: 3 });
/** A collection of objects by reference, framed as InsertTracks's tracks are (proven, v1.9.42). @param {bigint[]} oids */
const refsOf = (oids) => {
  const inner = new BinaryWriter().flexInt(oids.length);
  for (const oid of oids) inner.long(oid);
  const body = inner.toBuffer();
  return new BinaryWriter().flexInt(body.length).bytes(body).toBuffer();
};

/**
 * The playlist calls' arguments (v1.9.42, native-remote.md §11.2 — this design's reading, never run upstream).
 * Objects by reference (a Profile, a Playlist, a track's session object) as GetListenLater and the track heart
 * send theirs; a collection framed as hearts' album list is, flexInt(length) + flexInt(count) + its elements —
 * here each a bare object id, as the official client's captured collection arguments carry by-reference
 * objects; the insertion point an enum, as FavoriteBanState is sent; "after no item" a null reference (0).
 */
const playlistArgs = {
  /** @param {bigint} profileOid @param {string} name */
  create: (profileOid, name) => new BinaryWriter().long(profileOid).string(name).string("").boolean(false).toBuffer(),
  /** @param {bigint} playlistOid @param {bigint[]} trackOids */
  tracks(playlistOid, trackOids) {
    const inner = new BinaryWriter().flexInt(trackOids.length);
    for (const oid of trackOids) inner.long(oid);
    const body = inner.toBuffer();
    return new BinaryWriter().long(playlistOid).flexInt(body.length).bytes(body).flexInt(AT_THE_END).long(0n).toBuffer();
  },
  /** @param {ReturnType<typeof import("./methods").guarded>} g @param {bigint} playlistOid @param {bigint} brokerOid @param {bigint[]} albumIds */
  albums(g, playlistOid, brokerOid, albumIds) {
    const body = albumLinks(g, brokerOid, albumIds);
    return new BinaryWriter().long(playlistOid).flexInt(body.length).bytes(body).flexInt(AT_THE_END).long(0n).toBuffer();
  },
  /** @param {bigint} playlistOid @param {string} name */
  rename: (playlistOid, name) => new BinaryWriter().long(playlistOid).string(name).boolean(false).toBuffer(),
  /** @param {bigint} playlistOid */
  remove: (playlistOid) => new BinaryWriter().long(playlistOid).toBuffer(),
  /**
   * MoveItems (2.0.4-t12, playlist-edit.md §2): the items, by reference, to before or after one of the playlist's own.
   * @param {bigint} playlistOid @param {bigint[]} itemOids @param {"before" | "after"} where @param {bigint} relativeOid
   */
  moveItems: (playlistOid, itemOids, where, relativeOid) => Buffer.concat([new BinaryWriter().long(playlistOid).toBuffer(), refsOf(itemOids),
    new BinaryWriter().flexInt(INSERTION[where]).long(relativeOid).toBuffer()]),
  /** RemoveItems (2.0.4-t12): the items, by reference. @param {bigint} playlistOid @param {bigint[]} itemOids */
  removeItems: (playlistOid, itemOids) => Buffer.concat([new BinaryWriter().long(playlistOid).toBuffer(), refsOf(itemOids)]),
};

/**
 * The queue's MoveItems and RemoveItems (2.0.9-t10, queue-select.md §2): the playlist's (proven) without the playlist, as
 * the catalogue's signatures have them; the calls go to the zone's Queue object.
 */
const queueArgs = {
  /** @param {bigint[]} itemOids @param {"before" | "after"} where @param {bigint} relativeOid */
  moveItems: (itemOids, where, relativeOid) => Buffer.concat([refsOf(itemOids), new BinaryWriter().flexInt(INSERTION[where]).long(relativeOid).toBuffer()]),
  /** @param {bigint[]} itemOids */
  removeItems: (itemOids) => refsOf(itemOids),
  /** PlayFromHere(long) (2.0.10-t8, native-remote.md §19.7): the item's TransportItemId, WriteLong's flex form. @param {bigint} itemId */
  playFromHere: (itemId) => new BinaryWriter().long(itemId).toBuffer(),
};

/**
 * The Transport's device calls (native-remote.md §19.8, 2.0.10-t9), as the server's own proxy writes them
 * (Roon_Broker_Api_Transport_Proxy): each object by reference (PutObject, a long), a collection of endpoints framed as
 * refsOf's (BeginLengthPrefix, WriteInteger(count), each PutObject).
 */
const deviceArgs = {
  /** LinkEndpoints(Zone, IEnumerable<Endpoint>, cb): the zone whose queue is kept, then the endpoints. @param {bigint} zoneOid @param {bigint[]} endpointOids */
  link: (zoneOid, endpointOids) => Buffer.concat([new BinaryWriter().long(zoneOid).toBuffer(), refsOf(endpointOids)]),
  /** UnlinkEndpoints(IEnumerable<Endpoint>, cb). @param {bigint[]} endpointOids */
  unlink: (endpointOids) => refsOf(endpointOids),
  /** Transfer(Zone from, Zone to, cb). @param {bigint} fromOid @param {bigint} toOid */
  transfer: (fromOid, toOid) => new BinaryWriter().long(fromOid).long(toOid).toBuffer(),
};

/** A Focus's member, by its short name. @param {string} short */
const AQC = (short) => /** @type {[string, number]} */ (ALBUM_QUERY_CRITERIA.members.find(([n]) => n.endsWith("::" + short)))[0];
/** An enum or an int, as a struct member carries it. @param {number} n */
const int = (n) => new BinaryWriter().integer(n).toBuffer();

/**
 * Playlists::CreatePlaylistFromParameters's argument (v1.9.53, §12.7): a PlaylistParameters of the Profile by reference,
 * the Name, and an album Focus of its order, UiLanguage "en", and its genres, each a GenreLite by reference
 * (GenresMode Or, as Rouen's are any-of). Only what is given is sent: every other member is the server's default.
 * @param {ReturnType<typeof import("./methods").guarded>} g @param {bigint} profileOid @param {string} name
 * @param {{ ordering: number, direction: number, seed: number | null, require: bigint[], exclude: bigint[], genresMode?: number,
 *           extra?: import("./focus-map").Extra, kept?: Array<[string, Buffer]>, uiLanguage?: string }} f  extra: the filters
 *   beyond the genres (§12.15), when made; kept, uiLanguage: an edit's other order members and language, carried over (§12.18)
 *   genresMode: how the genres combine, when carried over as a playlist holds it (an update, §12.9); else Or
 * @param {Buffer} [playlistId]  the playlist's own PlaylistId, when the parameters change one (UpdatePlaylist, §12.9)
 * @param {{ profile?: boolean, description?: string | null, folder?: Buffer | null }} [form]  an update's form, varied to find
 *   what the server refuses (§12.10): the Profile left out; the playlist's Description and PlaylistFolderId carried over
 */
function smartPlaylistArgs(g, profileOid, name, f, playlistId, form = {}) {
  /** @type {Array<[string, Buffer]>} */
  const order = [["Sooloos.Broker.Api.AlbumOrdering Sooloos.Broker.Api.AlbumQueryOrdering::Ordering", int(f.ordering)],
    ["Sooloos.Broker.Api.OrderingDirection Sooloos.Broker.Api.AlbumQueryOrdering::Direction", int(f.direction)]];
  if (f.seed !== null) order.push(["int Sooloos.Broker.Api.AlbumQueryOrdering::RandomSeed", int(f.seed)]);
  // An edit's order carries the rest of Roon's own as read (§12.18), each in its declared place.
  if (f.kept) order.push(...f.kept);
  order.sort((a, b) => ALBUM_QUERY_ORDERING.members.findIndex(([m]) => m === a[0]) - ALBUM_QUERY_ORDERING.members.findIndex(([m]) => m === b[0]));
  /** @type {Array<[string, Buffer]>} */
  const focus = [[AQC("Ordering"), inlineStruct(g, ALBUM_QUERY_ORDERING, order)], [AQC("UiLanguage"), new BinaryWriter().string(f.uiLanguage || "en").toBuffer()]];
  if (f.require.length) focus.push([AQC("GenresMode"), int(f.genresMode === undefined ? 1 : f.genresMode)], [AQC("RequireGenreObjects"), refList(f.require)]);
  if (f.exclude.length) focus.push([AQC("ExcludeGenreObjects"), refList(f.exclude)]);
  // Every other filter Roon can hold (§12.15), only those set.
  if (f.extra) for (const [short, bytes] of extraMembers(f.extra)) focus.push([AQC(short), bytes]);
  /** @type {Array<[string, Buffer]>} */
  const params = playlistId ? [["System.Sooid? Sooloos.Broker.Api.PlaylistParameters::PlaylistId",
    new BinaryWriter().integer(playlistId.length).bytes(playlistId).toBuffer()]] : [];
  if (!form.profile) params.push(["Sooloos.Broker.Api.Profile Sooloos.Broker.Api.PlaylistParameters::Profile", new BinaryWriter().long(profileOid).toBuffer()]);
  params.push(["string Sooloos.Broker.Api.PlaylistParameters::Name", new BinaryWriter().string(name).toBuffer()]);
  if (form.description !== undefined) params.push(["string Sooloos.Broker.Api.PlaylistParameters::Description", new BinaryWriter().string(form.description).toBuffer()]);
  if (form.folder !== undefined) params.push(["System.Sooid? Sooloos.Broker.Api.PlaylistParameters::PlaylistFolderId",
    form.folder ? new BinaryWriter().integer(form.folder.length).bytes(form.folder).toBuffer() : new BinaryWriter().integer(-1).toBuffer()]);
  return inlineStruct(g, PLAYLIST_PARAMETERS, [...params,
    ["Sooloos.Broker.Api.AlbumQueryCriteria Sooloos.Broker.Api.PlaylistParameters::AlbumCriteria", inlineStruct(g, ALBUM_QUERY_CRITERIA, focus)],
  ]);
}

module.exports = { queueArgs, deviceArgs, favoriteAlbumsArgs, favoriteTrackArgs, searchArgs, listenLaterArgs, addToLibraryArgs, playlistArgs, listenLaterStateArgs,
  LATER_STATE, playPlaylistArgs, playAlbumArgs, playTrackArgs, smartPlaylistArgs };
