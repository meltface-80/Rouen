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
 */
const { field, memberOf, isRef, fullNameOf, imageKeyFrom } = require("./objects");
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
 * A list member's items: a list object by reference (its $items), a list held as its bytes (focus.js readList), or an
 * array. Absent: [] (an empty list is left out at its default). Null when it is there and can't be read whole.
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
  return null;
}

/** A PerformerLite's Name, by reference or inline. @param {any} graph @param {any} p */
function performerName(graph, p) {
  const o = objOf(graph, p);
  const n = o ? field(o, "Name") : null;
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

/**
 * What a zone plays (Zone.cs, the track case), said as ZoneToJson says it: `none` when nothing plays, `whole: false`
 * when what plays can't be said from the server's objects (another mode, an audio input, a track or album named and
 * never pushed).
 * @param {any} graph @param {any} zone
 * @returns {{ none: true } | { whole: false, why: string } | { whole: true, np: Record<string, any> }}
 */
function nowPlayingOf(graph, zone) {
  if ((num(field(zone, "Mode")) ?? 0) !== 0) return { whole: false, why: "not a track (a channel or an audio input)" };
  if (field(zone, "AudioInput") !== undefined) return { whole: false, why: "an audio input" };
  const ref = field(zone, "NowPlaying");
  if (ref === undefined || ref === null) return { none: true };
  const item = objOf(graph, ref);
  if (!item) return { whole: false, why: "its TransportItem named, never pushed" };
  const tracks = itemsOf(graph, item, "Tracks");
  // An item is one track as Roon queues them; the server's own "current" is its own, not on the wire: the first.
  const tt = tracks && tracks.length ? objOf(graph, tracks[0]) : null;
  const track = tt ? objOf(graph, field(tt, "Track")) : null;
  if (!track) return { whole: false, why: "its track named, never pushed" };
  const album = objOf(graph, field(track, "Album"));
  const title = field(track, "Title");
  const albumTitle = album ? field(album, "Title") : undefined;
  if (typeof title !== "string" || !album || typeof albumTitle !== "string") return { whole: false, why: "its track or album came without a title" };
  const credits = itemsOf(graph, track, "Credits");
  if (credits === null) return { whole: false, why: "its credits couldn't be read whole" };
  const genres = (itemsOf(graph, album, "Genres") || []).filter((g) => typeof g === "string");
  const withComposers = genres.includes("Jazz") || genres.includes("Classical") || genres.includes("vocal");
  /** @type {string[]} */
  const names = [];
  const add = (/** @type {any} */ c, /** @type {number[]} */ types) => {
    if (!c || typeof c !== "object" || isRef(c)) return;
    if (!types.includes(num(memberOf(c, "Type")) ?? 0)) return;
    const n = performerName(graph, memberOf(c, "Performer"));
    if (n && !names.includes(n)) names.push(n);
  };
  for (const c of credits) add(c, [CREDIT.MAIN, CREDIT.CONDUCTOR, CREDIT.ENSEMBLE]);
  if (withComposers) for (const c of credits) add(c, [CREDIT.COMPOSER]);
  const artists = names.join(" / ");
  /** @type {Record<string, any>} */
  const np = { seek_position: num(field(zone, "SeekPosition")) };
  const length = num(field(track, "LengthSeconds"));
  if (length !== null) np.length = length;
  np.one_line = { line1: ellipsize(title + " - " + artists) };
  np.two_line = { line1: ellipsize(title), line2: ellipsize(artists) };
  np.three_line = { line1: ellipsize(title), line2: ellipsize(artists), line3: ellipsize(albumTitle) };
  objOf(graph, field(album, "Image"));   // named, so its push is heard (zone-live.js)
  const image = imageKeyFrom(graph, field(album, "Image"));
  if (image) np.image_key = image;
  return { whole: true, np };
}

/**
 * One zone in the official API's shape (ZoneToJson), from its Zone and Endpoint objects. `nowPlaying` says whether its
 * now playing is the server's own (whole) or must be someone else's.
 * @param {any} graph @param {any} zone the Zone
 * @returns {{ zone: Record<string, any>, nowPlaying: "native" | "none" | "unread", why?: string }}
 */
function zoneOf(graph, zone) {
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
    queue_items_remaining: queue && current !== null ? (num(field(queue, "Count")) ?? 0) - current : 0,
    settings: { loop: LOOP[num(field(zone, "Loop")) ?? 0] || "disabled", shuffle: flag(zone, "Shuffle"), auto_radio: flag(zone, "AutoSwim") },
  };
  const left = queue ? num(field(queue, "LengthSecondsRemaining")) : null;
  if (left !== null) z.queue_time_remaining = left - (num(field(zone, "SeekPosition")) ?? 0);
  const np = nowPlayingOf(graph, zone);
  if ("none" in np) return { zone: z, nowPlaying: "none" };
  if (np.whole === false) return { zone: z, nowPlaying: "unread", why: np.why };
  z.now_playing = np.np;
  return { zone: z, nowPlaying: "native" };
}

/**
 * Every zone the server has now, by its official id: the Transport's own Zones list, as Roon's apps read it. A zone
 * remade comes as a new Zone object with the same ZoneId and the old one is never forgotten (§15.5), so the graph's
 * other Zones are not zones any more. `listed` false: the Transport or its list wasn't held whole, and the zones are
 * every Zone the graph holds (the last taken in winning an id), to say what each is but not which there are.
 * `touched`: every object the read named (zone-live.js listens for a push of any of them).
 * @param {any} graph
 * @returns {{ listed: boolean, zones: Map<string, ReturnType<typeof zoneOf>>, touched: Set<string> }}
 */
function zonesOf(graph) {
  /** @type {Map<string, ReturnType<typeof zoneOf>>} */
  const zones = new Map();
  const mine = new Set();
  touched = mine;
  try { return Object.assign(read(graph, zones), { touched: mine }); }
  finally { touched = null; }
}

/** zonesOf's read. @param {any} graph @param {Map<string, ReturnType<typeof zoneOf>>} zones */
function read(graph, zones) {
  const transport = graph.ofType("Transport").find((/** @type {any} */ t) => t.loaded);
  const items = transport ? itemsOf(graph, transport, "Zones") : null;
  const listed = !!items && field(transport, "Zones") !== undefined;
  const objects = listed ? /** @type {any[]} */ (items).map((x) => objOf(graph, x)).filter(Boolean) : graph.ofType("Zone").filter((/** @type {any} */ o) => o.loaded);
  for (const o of objects) {
    if (touched) touched.add(String(o.oid));
    if (!hex(field(o, "ZoneId"))) continue;
    const z = zoneOf(graph, o);
    zones.set(/** @type {string} */ (z.zone.zone_id), z);
  }
  return { listed, zones };
}

/** The kinds of object that always move the zones when pushed: a new zone, output, queue or what plays. */
const MOVES = /(?:^|\.)(?:Transport|Zone|Endpoint|Queue|TransportItem)$/;

module.exports = { zonesOf, zoneOf, nowPlayingOf, outputOf, itemsOf, STATE, LOOP, MOVES };
