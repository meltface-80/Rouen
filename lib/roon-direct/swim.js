// @ts-check
"use strict";
/*
 * swim.js — Transport::PlaySwim's arguments (dev/design/native-remote.md §19.23, 2.0.10-t24): Start Radio on an album
 * or a playlist, and an artist's Shuffle and Start Radio, as the server's own browse sends them (Universe.cs
 * SwimAlbum, SwimPlaylist, SwimArtist, each through PlayApiSwim). Nothing here sends anything.
 *
 * The arguments, as the decompiled proxy writes them (method 117): the Zone by its object, the profile's id, then
 * SwimParameters by value. SwimParameters as its adapter writes it: each member set, by its 1-based place in the
 * catalogue's declaration, in that order; Priority left out at Now (0), each list a length-prefixed count and its
 * objects (refList, as AlbumQueryCriteria's RequireMainPerformers is sent), each bool only when true.
 */
const { BinaryWriter, BinaryReader } = require("./wire");
const { P, memberOf } = require("./objects");
const { inlineStruct, refList } = require("./struct");

/**
 * SwimParameters, every member as Roon's TypeDirectory declares it (its PropertyType's place: Bool 2, Guid 3, Enum 9,
 * NullableBool 12, Object 23, LengthPrefixed 24), in its order. (The upstream catalogue gives its lists 23; the
 * directory, and AlbumQueryCriteria's proven RequireMainPerformers, 24.)
 * @type {ReadonlyArray<[string, number]>}
 */
const MEMBERS = [
  ["System.Guid Sooloos.Broker.Api.SwimParameters::BrokerId", 3],
  ["Sooloos.Broker.Api.SwimPriority Sooloos.Broker.Api.SwimParameters::Priority", 9],
  ["System.Collections.Generic.IList<Sooloos.Broker.Api.TrackBase> Sooloos.Broker.Api.SwimParameters::Tracks", 24],
  ["System.Collections.Generic.IList<Sooloos.Broker.Api.AlbumBase> Sooloos.Broker.Api.SwimParameters::Albums", 24],
  ["System.Collections.Generic.IList<Sooloos.Broker.Api.PerformerBase> Sooloos.Broker.Api.SwimParameters::Composers", 24],
  ["System.Collections.Generic.IList<Sooloos.Broker.Api.PerformerBase> Sooloos.Broker.Api.SwimParameters::Performers", 24],
  ["System.Collections.Generic.IList<string> Sooloos.Broker.Api.SwimParameters::Genres", 24],
  ["System.Collections.Generic.IList<string> Sooloos.Broker.Api.SwimParameters::Labels", 24],
  ["System.Collections.Generic.IList<Sooloos.Broker.Api.TagBase> Sooloos.Broker.Api.SwimParameters::Tags", 24],
  ["System.Collections.Generic.IList<Sooloos.Broker.Api.PlaylistBase> Sooloos.Broker.Api.SwimParameters::Playlists", 24],
  ["System.Collections.Generic.IList<Sooloos.Broker.Api.MixBase> Sooloos.Broker.Api.SwimParameters::Mixes", 24],
  ["System.Collections.Generic.IList<Sooloos.Broker.Api.WorkBase> Sooloos.Broker.Api.SwimParameters::Works", 24],
  ["System.Collections.Generic.IList<Sooloos.Broker.Api.PerformanceBase> Sooloos.Broker.Api.SwimParameters::Performances", 24],
  ["System.Collections.Generic.IList<System.Sooid> Sooloos.Broker.Api.SwimParameters::Sooids", 24],
  ["bool Sooloos.Broker.Api.SwimParameters::LimitToSeed", 2],
  ["bool Sooloos.Broker.Api.SwimParameters::LimitToLibrary", 2],
  ["bool Sooloos.Broker.Api.SwimParameters::PreplayTrackFromSeed", 2],
  ["Sooloos.Broker.Api.AlbumQueryCriteria Sooloos.Broker.Api.SwimParameters::AlbumCriteria", 23],
  ["Sooloos.Broker.Api.PerformerQueryCriteria Sooloos.Broker.Api.SwimParameters::PerformerCriteria", 23],
  ["Sooloos.Broker.Api.PerformerQueryCriteria Sooloos.Broker.Api.SwimParameters::ComposerCriteria", 23],
  ["Sooloos.Broker.Api.WorkQueryCriteria Sooloos.Broker.Api.SwimParameters::WorkCriteria", 23],
  ["Sooloos.Broker.Api.TrackQueryCriteria Sooloos.Broker.Api.SwimParameters::TrackCriteria", 23],
  ["bool? Sooloos.Broker.Api.SwimParameters::UseLocalGenres", 12],
  ["bool? Sooloos.Broker.Api.SwimParameters::UseMetadataGenres", 12],
  ["bool? Sooloos.Broker.Api.SwimParameters::IncludeHidden", 12],
];
const SWIM_PARAMETERS = Object.freeze({ name: "Sooloos.Broker.Api.SwimParameters", members: MEMBERS });

/** @param {string} name */
const member = (name) => {
  const m = MEMBERS.find(([n]) => n.endsWith("::" + name));
  if (!m) throw new Error("SwimParameters has no member " + name);
  return m[0];
};

/** Which list a seed goes in, by what it is (Universe.cs: SwimAlbum's Albums, SwimPlaylist's Playlists, SwimArtist's Performers). */
const LISTS = Object.freeze({ album: "Albums", playlist: "Playlists", artist: "Performers" });

/**
 * Transport::PlaySwim's arguments: a radio of one seed at Now, its first track from the seed (PreplayTrackFromSeed),
 * kept to the seed when `limitToSeed` (an artist's Shuffle).
 * @param {Parameters<typeof inlineStruct>[0]} g @param {bigint} zoneOid @param {Buffer} profileId
 * @param {{ what: "album" | "playlist" | "artist", oid: bigint, limitToSeed?: boolean }} seed
 */
function swimArgs(g, zoneOid, profileId, seed) {
  const list = LISTS[seed.what];
  if (!list) throw new Error("not a seed a radio starts from: " + String(seed.what));
  const yes = new BinaryWriter().boolean(true).toBuffer();
  /** @type {Array<[string, Buffer]>} */
  const values = [[member(list), refList([seed.oid])]];
  if (seed.limitToSeed) values.push([member("LimitToSeed"), yes]);
  values.push([member("PreplayTrackFromSeed"), yes]);
  return Buffer.concat([new BinaryWriter().long(zoneOid).sooid(profileId).toBuffer(), inlineStruct(g, SWIM_PARAMETERS, values)]);
}

/** PlayAction, as Roon.Broker.Api has it: what the server did with a play (PlayFeedback.Action, None when left out). */
const ACTION = Object.freeze({ None: 0, PlayedTracks: 1, SwimStarted: 5, FailedInMeasurementMode: 6 });

/**
 * What PlaySwim's answer says the server did (its PlayFeedback, by value): started (SwimStarted, a radio; PlayedTracks,
 * an artist's Shuffle, Module.cs PlaySwim), or why not. The server answers success when it couldn't make the radio
 * (Action None, the zone stopped) or is measuring a zone (FailedInMeasurementMode): neither is a play.
 * @param {{ readValue(r: BinaryReader, t: number): any }} graph @param {Buffer | undefined} payload
 * @returns {{ started: true } | { why: string }}
 */
function swimFeedback(graph, payload) {
  /** @type {any} */
  let v;
  try { v = payload && payload.length ? graph.readValue(new BinaryReader(payload), P.Object) : undefined; }
  catch (e) { return { why: "Your server's answer to the radio isn't one Rouen reads (" + String(e && /** @type {any} */ (e).message) + ")." }; }
  if (!v || typeof v !== "object") return { why: "Your server's answer to the radio isn't one Rouen reads." };
  const action = memberOf(v, "Action");
  const n = action === undefined ? ACTION.None : Number(action);
  if (n === ACTION.SwimStarted || n === ACTION.PlayedTracks) return { started: true };
  if (n === ACTION.FailedInMeasurementMode) return { why: "Your server is measuring a zone, and plays nothing until it is done." };
  if (n === ACTION.None) return { why: "Your server couldn't start it (it made no radio, and stopped the zone)." };
  return { why: `Your server answered the radio with ${n}, which isn't a play Rouen knows.` };
}

/** How long PlaySwim is waited for: the server answers once its radio is made (Roon's cloud), or an artist's Shuffle
 * gathered (up to 5000 tracks) and played, not when it is asked (Module.cs PlaySwim). */
const SWIM_MS = 30000;

module.exports = { swimArgs, swimFeedback, SWIM_PARAMETERS, ACTION, SWIM_MS };
