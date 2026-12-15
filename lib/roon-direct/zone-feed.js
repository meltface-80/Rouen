// @ts-check
"use strict";
/*
 * zone-feed.js — your zones as your Roon server itself holds them (dev/design/native-remote.md §18.3, 2.0.9): the zone
 * list, what plays, its state, position and volume, read from the Zone and Endpoint objects the server pushes on the
 * native connection, and said in the official API's own zone shape, so every reader of `zones` stays as it is.
 *
 * The shape is the server's own: TransportService_3.ZoneToJson and EndpointToJson (Roon.Broker.RoonApi, the decompiled
 * Roon Server 2.75 b1727) build the official API's zone from these very objects; here each member is turned the same
 * way. What plays is said as Roon.Broker.Transport.Zone composes its LastStatus.NowPlaying for a track (Zone.cs): the
 * title; the track's credits of type MainPerformer, Conductor and Ensemble (and Composer when the album's genres name
 * Jazz, Classical or "vocal"), each name once, joined " / "; the album's title; "Title - artists" on one line.
 *
 * Pure: the graph in, plain values out. Nothing is asked of the server.
 *
 * What it does not say (the official feed's, kept beside it by zone-live.js): a radio channel's or an audio input's now
 * playing (Mode other than Track, or an AudioInput), whose lines come from objects not read here; the zone's svg icon;
 * artist images; source controls (their Status enum isn't in the catalogue). A track whose TrackLite or AlbumLite the
 * server named but never pushed is "not whole": its now playing is the official feed's.
 *
 * A library album is the exception (2.0.10-t28): the library read lets each album go once read, and the server sends an
 * album once a connection (v1.9.28), so a library album playing is named and never pushed again. It is said as that
 * read kept it for this connection (`known`, stage1.js keptOn: its title, genres and cover).
 */
const { field, memberOf, isRef, inlineList, fullNameOf, imageKeyFrom } = require("./objects");
const { readList } = require("./focus");

/** ZoneState (the catalogue): Playing 0, Loading 1, Paused 2, Stopped 3, as the official API says each. */
const STATE = Object.freeze(["playing", "loading", "paused", "stopped"]);
/** LoopMode (the catalogue): Disabled 0, Loop 1, LoopOne 2. */
const LOOP = Object.freeze(/** @type {Record<number, string>} */ ({ 1: "loop", 2: "loop_one" }));
/** VolumeControlType (the catalogue): None 0, DigitalAttenuationDb 1, …, Fixed 4, Incremental 5, TemporarilyUnavailable 6. */
const VOL = Object.freeze({ NONE: 0, DB: 1, FIXED: 4, INCREMENTAL: 5, UNAVAILABLE: 6 });
/** CreditType (the catalogue): Composer 1, Conductor 2, MainPerformer 3, Ensemble 5. */
const CREDIT = Object.freeze({ COMPOSER: 1, CONDUCTOR: 2, MAIN: 3, ENSEMBLE: 5 });
/** ZoneToJson ellipsizes each line past this. */
const LINE_MAX = 256;

/** A Sooid's bytes as the official API's id (Sooid.Encode: hex; proven for a zone, §14.2). @param {any} v */
const hex = (v) => (Buffer.isBuffer(v) ? v.toString("hex") : null);
/** A number as sent, or null. @param {any} v */
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "bigint" ? Number(v) : null);
/** A member that is a bool: absent is its default, false (§15.4). @param {any} o @param {string} m */
const flag = (o, m) => field(o, m) === true;
/** As the server's EllipsizeIfNeeded. @param {string | null} s */
const ellipsize = (s) => (s && s.length > LINE_MAX ? s.slice(0, LINE_MAX - 3) + "..." : s);

/**
 * The objects the read in progress named, loaded or not, so a push of any of them is known to move a zone
 * (zone-live.js). Set by zonesOf for its read. @type {Set<string> | null}
 */
let touched = null;

/** An object of the graph a value names, loaded; an inline struct as one; else null. @param {any} graph @param {any} v */
function objOf(graph, v) {
  if (isRef(v)) {
    if (touched) touched.add(String(v.$ref));
    const o = graph.get(BigInt(v.$ref));
    return o && o.loaded ? o : null;
  }
  return v && typeof v === "object" && !Buffer.isBuffer(v) && "$type" in v ? { fields: v, loaded: true } : null;
}

/**
 * A list member's items: a list object by reference (its $items), a list held as its bytes (focus.js readList), a list
 * inline (a DataList value), or an array. Absent: [] (an empty list is left out at its default). Null when it is there
 * and can't be read whole.
 * @param {any} graph @param {any} o @param {string} member
 * @returns {any[] | null}
 */
function itemsOf(graph, o, member) {
  const v = field(o, member);
  if (v === undefined || v === null) return [];
  if (Array.isArray(v)) return v;
  if (isRef(v)) {
    if (touched) touched.add(String(v.$ref));
    const list = graph.get(BigInt(v.$ref));
    return list && list.loaded && Array.isArray(list.fields.$items) && list.fields.$count !== -1 ? list.fields.$items : null;
  }
  if (Buffer.isBuffer(v)) {
    const list = readList(graph, fullNameOf(o.fields, member), v);
    return list && list.whole ? list.items : null;
  }
  // A list inline, as an AlbumLite's Genres comes (2.0.10-t34, native-remote.md §19.28).
  const list = inlineList(v);
  return list && list.whole ? list.items : null;
}

/**
 * A PerformerLite's Name, by reference or inline; undefined when it is named and never pushed (so what plays isn't
 * whole: a name would be missing from the line).
 * @param {any} graph @param {any} p
 * @returns {string | null | undefined}
 */
function performerName(graph, p) {
  const o = objOf(graph, p);
  if (!o) return isRef(p) ? undefined : null;
  const n = field(o, "Name");
  return typeof n === "string" && n.trim() ? n.trim() : null;
}

/**
 * The official output an Endpoint is (EndpointToJson).
 * @param {any} graph @param {any} ep the Endpoint @param {string | null} zoneId
 */
function outputOf(graph, ep, zoneId) {
  /** @type {Record<string, any>} */
  const out = { output_id: hex(field(ep, "EndpointId")), zone_id: zoneId,
    can_group_with_output_ids: (itemsOf(graph, ep, "LinkCandidates") || []).map((x) => objOf(graph, x))
      .map((x) => (x ? hex(field(x, "EndpointId")) : null)).filter(Boolean),
    display_name: typeof field(ep, "Name") === "string" ? field(ep, "Name") : "Unnamed" };
  const type = num(field(ep, "VolumeControlType")) ?? VOL.NONE;
  if (type !== VOL.NONE && type !== VOL.FIXED && type !== VOL.UNAVAILABLE) {
    /** @type {Record<string, any>} */
    const v = { type: type === VOL.DB ? "db" : type === VOL.INCREMENTAL ? "incremental" : "number" };
    if (type !== VOL.INCREMENTAL) {
      v.min = num(field(ep, "MinVolumeDouble")) ?? 0; v.max = num(field(ep, "MaxVolumeDouble")) ?? 0;
      v.value = num(field(ep, "VolumeDouble")) ?? 0; v.step = num(field(ep, "VolumeStepDouble")) ?? 0;
      v.is_muted = flag(ep, "IsMuted");
    }
    if (flag(ep, "SupportsVolumeLimits")) {
      v.hard_limit_min = num(field(ep, "VolumeHardLimitMin")) ?? 0; v.hard_limit_max = num(field(ep, "VolumeHardLimitMax")) ?? 0;
      v.soft_limit = num(field(ep, "VolumeSoftLimit")) ?? 0;
    }
    out.volume = v;
  }
  return out;
}

/** Why what plays can't be said when its album is neither held nor kept (zone-live.js reads again for this one). */
const ALBUM_PENDING = "its album named, never pushed, and not one the library read kept";

/**
 * The album a track names: held, else as the library read kept it for this connection (`known`, by object id).
 * Held but sent again in part after the read let it go (a heart, a rename: only what changed comes, objects.js), each
 * member it lacks is the kept one's. `pending`: named by reference, neither held nor kept. `genres` null: its list
 * couldn't be read whole. The cover is `imageRef` (the album's Image member) when held, `imageKey` when kept. `kept`:
 * something came from what was kept (zone-live.js then prefers the official now playing where there is one).
 * @param {any} graph @param {any} track @param {Map<string, any> | null | undefined} known
 * @returns {{ pending: boolean, kept?: boolean, title?: any, genres?: string[] | null, imageRef?: any, imageKey?: string | null }}
 */
function albumOf(graph, track, known) {
  const ref = field(track, "Album");
  const album = objOf(graph, ref);
  const kept = isRef(ref) && known ? known.get(String(ref.$ref)) : undefined;
  if (!album && !kept) return isRef(ref) ? { pending: true } : { pending: false, title: undefined, genres: [] };
  const has = (/** @type {string} */ m) => !!album && field(album, m) !== undefined;
  const list = has("Genres") || !kept ? itemsOf(graph, album, "Genres") : null;
  return {
    pending: false,
    kept: !!kept && !(has("Title") && has("Genres") && has("Image")),
    title: has("Title") || !kept ? field(album, "Title") : kept.title,
    genres: has("Genres") || !kept ? list && list.filter((g) => typeof g === "string") : kept.genres || [],
    ...(has("Image") || !kept ? { imageRef: field(album, "Image") } : { imageKey: kept.imageKey || null }),
  };
}

/**
 * What a zone plays (Zone.cs, the track case), said as ZoneToJson says it: `none` when nothing plays, `whole: false`
 * when what plays can't be said from the server's objects (another mode, an audio input, a track or album named and
 * never pushed; a library album as the read kept it, albumOf).
 * @param {any} graph @param {any} zone @param {Map<string, any> | null} [known]
 * @returns {{ none: true } | { whole: false, why: string } | { whole: true, np: Record<string, any>, kept: boolean }}
 */
function nowPlayingOf(graph, zone, known) {
  if ((num(field(zone, "Mode")) ?? 0) !== 0) return { whole: false, why: "not a track (a channel or an audio input)" };
  if (field(zone, "AudioInput") !== undefined) return { whole: false, why: "an audio input" };
  const ref = field(zone, "NowPlaying");
  if (ref === undefined || ref === null) return { none: true };
  const item = objOf(graph, ref);
  if (!item) return { whole: false, why: "its TransportItem named, never pushed" };
  const tracks = (itemsOf(graph, item, "Tracks") || []).map((t) => objOf(graph, t));
  // The track the server marks current (TransportTrack.IsCurrent, written only when true); none marked, the first.
  const tt = tracks.find((t) => t && flag(t, "IsCurrent")) || tracks[0] || null;
  const track = tt ? objOf(graph, field(tt, "Track")) : null;
  if (!track) return { whole: false, why: "its track named, never pushed" };
  const album = albumOf(graph, track, known);
  if (album.pending) return { whole: false, why: ALBUM_PENDING };
  const title = field(track, "Title");
  const albumTitle = album.title;
  if (typeof title !== "string" || typeof albumTitle !== "string") return { whole: false, why: "its track or album came without a title" };
  const credits = itemsOf(graph, track, "Credits");
  if (credits === null) return { whole: false, why: "its credits couldn't be read whole" };
  const genres = album.genres;
  if (genres === null) return { whole: false, why: "its album's genres couldn't be read whole" };
  const withComposers = genres.includes("Jazz") || genres.includes("Classical") || genres.includes("vocal");
  /** @type {string[]} */
  const names = [];
  let missing = false;
  const add = (/** @type {any} */ c, /** @type {number[]} */ types) => {
    if (!c || typeof c !== "object" || isRef(c)) return;
    if (!types.includes(num(memberOf(c, "Type")) ?? 0)) return;
    const n = performerName(graph, memberOf(c, "Performer"));
    if (n === undefined) missing = true;
    else if (n && !names.includes(n)) names.push(n);
  };
  for (const c of credits) add(c, [CREDIT.MAIN, CREDIT.CONDUCTOR, CREDIT.ENSEMBLE]);
  if (withComposers) for (const c of credits) add(c, [CREDIT.COMPOSER]);
  if (missing) return { whole: false, why: "a performer it credits named, never pushed" };
  const imageRef = album.imageRef;
  if (isRef(imageRef) && !objOf(graph, imageRef)) return { whole: false, why: "its album's image named, never pushed" };
  const artists = names.join(" / ");
  /** @type {Record<string, any>} */
  const np = { seek_position: num(field(zone, "SeekPosition")) };
  np.length = num(field(track, "LengthSeconds")) ?? 0;   // left out at its default, 0; the official API always says it
  np.one_line = { line1: ellipsize(title + " - " + artists) };
  np.two_line = { line1: ellipsize(title), line2: ellipsize(artists) };
  np.three_line = { line1: ellipsize(title), line2: ellipsize(artists), line3: ellipsize(albumTitle) };
  const image = album.imageKey !== undefined ? album.imageKey : imageKeyFrom(graph, imageRef);
  if (image) np.image_key = image;
  return { whole: true, np, kept: !!album.kept };
}

/**
 * One zone in the official API's shape (ZoneToJson), from its Zone and Endpoint objects. `nowPlaying` says whether its
 * now playing is the server's own (whole) or must be someone else's.
 * @param {any} graph @param {any} zone the Zone @param {Map<string, any> | null} [known] the library's albums kept (albumOf)
 * @returns {{ zone: Record<string, any>, nowPlaying: "native" | "none" | "unread", why?: string, kept?: boolean }}
 *   kept: its now playing's album as the library read kept it (albumOf)
 */
function zoneOf(graph, zone, known) {
  const zoneId = hex(field(zone, "ZoneId"));
  const listed = itemsOf(graph, zone, "Endpoints");
  // Its Endpoints list; else (not sent, or not read whole) the Endpoints that name it as their Zone.
  const all = listed && listed.length ? listed.map((x) => objOf(graph, x)).filter(Boolean)
    : graph.ofType("Endpoint").filter((/** @type {any} */ e) => { const r = e.loaded && field(e, "Zone"); return r && isRef(r) && String(r.$ref) === String(zone.oid); });
  if (touched) for (const e of all) touched.add(String(e.oid));
  const available = all.filter((/** @type {any} */ e) => flag(e, "IsAvailable"));
  const name = field(zone, "Name");
  const first = available.map((/** @type {any} */ e) => field(e, "Name")).find((n) => typeof n === "string");
  const state = num(field(zone, "State")) ?? 0;
  const mode = num(field(zone, "Mode")) ?? 0;
  const queue = objOf(graph, field(zone, "Queue"));
  const current = queue ? num(field(queue, "CurrentItemIndex")) : null;
  /** @type {Record<string, any>} */
  const z = {
    zone_id: zoneId,
    display_name: ((typeof name === "string" ? name : first) || "Unnamed") + (available.length > 1 ? " + " + (available.length - 1) : ""),
    outputs: available.map((/** @type {any} */ e) => outputOf(graph, e, zoneId)),
    state: STATE[state] || "stopped",
    is_next_allowed: flag(zone, "IsNextAllowed"),
    is_previous_allowed: flag(zone, "IsPreviousAllowed"),
    is_pause_allowed: flag(zone, "IsPauseAllowed") || (mode === 1 && (state === 0 || state === 1)),
    is_play_allowed: flag(zone, "IsPlayAllowed"),
    is_seek_allowed: flag(zone, "IsSeekAllowed"),
    settings: { loop: LOOP[num(field(zone, "Loop")) ?? 0] || "disabled", shuffle: flag(zone, "Shuffle"), auto_radio: flag(zone, "AutoSwim") },
  };
  // The queue's members (each left out at its default, 0); a queue named and never pushed says nothing, and the official
  // feed's values stand (zone-live.js).
  if (queue) {
    z.queue_items_remaining = current !== null ? (num(field(queue, "Count")) ?? 0) - current : 0;
    z.queue_time_remaining = (num(field(queue, "LengthSecondsRemaining")) ?? 0) - (num(field(zone, "SeekPosition")) ?? 0);
  }
  const np = nowPlayingOf(graph, zone, known);
  if ("none" in np) return { zone: z, nowPlaying: "none" };
  if (np.whole === false) return { zone: z, nowPlaying: "unread", why: np.why };
  z.now_playing = np.np;
  return np.kept ? { zone: z, nowPlaying: "native", kept: true } : { zone: z, nowPlaying: "native" };
}

/**
 * Every zone the server has now, by its official id: the Transport's own Zones list, as Roon's apps read it. A zone
 * remade comes as a new Zone object with the same ZoneId and the old one is never forgotten (§15.5), so the graph's
 * other Zones are not zones any more. `listed` false: the Transport or its list wasn't held whole, and the zones are
 * every Zone the graph holds (the last taken in winning an id), to say what each is but not which there are.
 * `touched`: every object the read named (zone-live.js listens for a push of any of them).
 * @param {any} graph @param {Map<string, any> | null} [known] the library's albums kept for this connection (albumOf)
 * @returns {{ listed: boolean, zones: Map<string, ReturnType<typeof zoneOf>>, touched: Set<string> }}
 */
function zonesOf(graph, known) {
  /** @type {Map<string, ReturnType<typeof zoneOf>>} */
  const zones = new Map();
  const mine = new Set();
  touched = mine;
  try { return Object.assign(read(graph, zones, known || null), { touched: mine }); }
  finally { touched = null; }
}

/** The Transport each graph holds, found once (a scan of every object) and kept while it stays. @type {WeakMap<object, any>} */
const transports = new WeakMap();
/** @param {any} graph */
function transportOf(graph) {
  const kept = transports.get(graph);
  if (kept && kept.loaded && graph.get(kept.oid) === kept) return kept;
  const t = graph.ofType("Transport").find((/** @type {any} */ o) => o.loaded);
  if (t) transports.set(graph, t);
  return t || null;
}

/** zonesOf's read. @param {any} graph @param {Map<string, ReturnType<typeof zoneOf>>} zones @param {Map<string, any> | null} known */
function read(graph, zones, known) {
  const transport = transportOf(graph);
  const items = transport ? itemsOf(graph, transport, "Zones") : null;
  const listed = !!items && field(transport, "Zones") !== undefined;
  const objects = listed ? /** @type {any[]} */ (items).map((x) => objOf(graph, x)).filter(Boolean) : graph.ofType("Zone").filter((/** @type {any} */ o) => o.loaded);
  for (const o of objects) {
    if (touched) touched.add(String(o.oid));
    if (!hex(field(o, "ZoneId"))) continue;
    const z = zoneOf(graph, o, known);
    zones.set(/** @type {string} */ (z.zone.zone_id), z);
  }
  return { listed, zones };
}

/**
 * The kinds of object whose push may add a zone or an output, heard whether or not a read named it. A queue, what plays
 * and the rest are heard by being named (zonesOf's `touched`).
 */
const MOVES = /(?:^|\.)(?:Transport|Zone|Endpoint)$/;

module.exports = { zonesOf, zoneOf, nowPlayingOf, albumOf, ALBUM_PENDING, outputOf, itemsOf, objOf, performerName, ellipsize, STATE, LOOP, MOVES, CREDIT };
