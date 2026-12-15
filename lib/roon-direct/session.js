// @ts-check
"use strict";
/*
 * session.js — one connection to the Core over its internal protocol, as
 * stage 0's probe (probe.js) and stage 1's read (albums.js) both open it
 * (dev/design/roon-native.md §3: one short connection per run, closed
 * gracefully, nothing kept open):
 *
 *   connectFirst   the handshake with each broker-id candidate in turn
 *   readRoot       the root service, and the graph the Core pushes after it:
 *                  its profiles and its Library (and its storage Locations)
 *
 * Moved here from probe.js in v1.9.18, unchanged, so the two share one way in.
 */
const { RoonConnection } = require("./connection");
const { RemotingClient } = require("./remoting");
const { ObjectGraph, field, waitFor } = require("./objects");
const { ROOT_SERVICE } = require("./methods");
const { startReleases } = require("./release");

const QUIET_MS = 500;

const KEEPALIVE_MS = 10 * 1000;

/**
 * One connection: handshake, remoting, graph. Throws when the handshake fails.
 * Keepalives from the moment it is up (remoting.js startKeepalive, v1.9.24):
 * the server reaps a connection it has heard nothing from for about 30 s.
 * @param {{ host: string, port: number, id: Buffer, timeoutMs: number, maxObjects?: number, keepaliveMs?: number }} o
 *   maxObjects: the graph's cap (objects.js); its own default when not given
 */
async function openSession(o) {
  const conn = new RoonConnection({ host: o.host, port: o.port, serverBrokerId: o.id, handshakeMs: o.timeoutMs });
  const remoting = new RemotingClient(conn, { timeoutMs: o.timeoutMs, maxInFlight: 2 });
  const graph = new ObjectGraph(o.maxObjects);
  remoting.onPush = (f) => { graph.ingest(f); };
  /** @type {ReturnType<typeof startReleases> | null} */
  let releases = null;
  conn.onclosed = () => { if (releases) releases.stop(); remoting.failPending("the connection closed"); };
  try { await conn.connect(); }
  catch (e) { conn.close(); throw e; }
  remoting.startKeepalive(o.keepaliveMs || KEEPALIVE_MS);
  // What this side is done with, told to the server as Roon's own client tells it (2.0.9, release.js).
  const held = startReleases(remoting, graph);
  releases = held;
  return { conn, remoting, graph, releases: held, close: () => { held.stop(); remoting.failPending("probe finished"); conn.close(); } };
}

/** @typedef {Awaited<ReturnType<typeof openSession>>} Session */

/**
 * The handshake with each candidate in turn; the first the Core accepts is used.
 * @param {{ host: string, port: number, timeoutMs: number, candidates: Array<{ label: string, id: Buffer }>, maxObjects?: number, keepaliveMs?: number }} o
 * @returns {Promise<{ session: Session | null, tried: Array<{ label: string, id: string, ok: boolean, error?: string }>, used: string | null }>}
 */
async function connectFirst(o) {
  /** @type {Array<{ label: string, id: string, ok: boolean, error?: string }>} */
  const tried = [];
  for (const c of o.candidates) {
    try {
      const session = await openSession({ host: o.host, port: o.port, id: c.id, timeoutMs: o.timeoutMs, maxObjects: o.maxObjects, keepaliveMs: o.keepaliveMs });
      tried.push({ label: c.label, id: c.id.toString("hex"), ok: true });
      return { session, tried, used: c.label };
    } catch (e) {
      tried.push({ label: c.label, id: c.id.toString("hex"), ok: false, error: e.message });
    }
  }
  return { session: null, tried, used: null };
}

/**
 * GETSVC on the root service, then the graph it brings: wait for a profile
 * and the Library, then until nothing new has arrived for QUIET_MS (a count
 * unchanged between two polls is not quiet: the Locations can follow the
 * Library by a moment). Watched as objects arrive, not by scanning the graph
 * every poll.
 * @param {ReturnType<typeof import("./methods").guarded>} g
 * @param {import("./objects").ObjectGraph} graph
 * @param {number} settleMs
 */
async function readRoot(g, graph, settleMs) {
  await g.getService(ROOT_SERVICE);
  let sawProfile = graph.ofType("Profile").length > 0, sawLibrary = graph.ofType("Library").length > 0;
  graph.onObject = (obj) => {
    if (obj.typeName.endsWith(".Profile")) sawProfile = true;
    else if (obj.typeName.endsWith(".Library")) sawLibrary = true;
  };
  await waitFor(settleMs, () => (sawProfile && sawLibrary ? true : undefined));
  graph.onObject = () => {};
  let last = graph.objects.size, changed = Date.now();
  await waitFor(settleMs, () => {
    const n = graph.objects.size;
    if (n !== last) { last = n; changed = Date.now(); }
    return Date.now() - changed >= QUIET_MS ? true : undefined;
  });
  const profiles = graph.ofType("Profile");
  const library = graph.ofType("Library")[0] || null;
  const withId = profiles.find((p) => Buffer.isBuffer(field(p, "ProfileId")));
  /** @type {Buffer | null} */
  const profileId = withId ? field(withId, "ProfileId") : null;
  return { profiles, library, profileId, profileName: withId ? (field(withId, "Name") || "(unnamed)") : null };
}

/**
 * No Roon profile at all (profiles.md §13.2, 2.0.8-t2): what a device on Guest, or on a Rouen profile paired with none, acts
 * as in its own routes. Never a profile's id (those are hex), so nothing falls back from it to another profile: hearts,
 * adds and Roon's Listen later are refused for it, never written for someone else.
 */
const NOBODY = "none";
/** Said where something would be written for NOBODY. */
const WHY_NOBODY = "This profile has no Roon profile, so no favourites, adds or Listen later of its own: pair it with one in Settings → Profiles. Guest has none.";
/** Said where the household's work would be written and Rouen's first profile has no Roon profile, on a server of several. */
const WHY_HOUSEHOLD = "Pair Rouen's first profile with its Roon profile in Settings → Profiles first.";

/**
 * The household's Roon profile (profiles.md §13.2, the owner, 2026-11-26: "Native mode is not tied to any profile"): the
 * one paired with Rouen's first profile, set by lib/profiles (setHousehold), or null. What names a Roon profile without
 * being anyone's (the library read, search, background work) goes as it; none, as the server's first (profileFor).
 */
let householdOf = () => /** @type {string | null} */ (null);
/** @param {() => string | null} fn */
function setHousehold(fn) { householdOf = fn; }
/** @returns {string | null} */
function household() {
  try { return householdOf() || null; } catch (e) { return null; }   // no database to read the pairing from: as none paired
}

/**
 * Whose a play no device asks for is (profiles.md §13.2, 2.0.10-t35), Rouen's radio topping a zone up: the zone's
 * player, the Roon profile paired with the Rouen profile its plays count for (attribution.js whose), or NOBODY when
 * that one has none; set by lib/profiles (setZonePlayer), or null (none set: the household's).
 */
let zonePlayerOf = /** @type {(zoneId: string) => string | null} */ (() => null);
/** @param {(zoneId: string) => string | null} fn */
function setZonePlayer(fn) { zonePlayerOf = fn; }
/** @param {string} zoneId @returns {string | null} */
function zonePlayer(zoneId) {
  try { return zonePlayerOf(zoneId) || null; } catch (e) { return null; }   // no database to read whose it is: the household's
}

/**
 * A Roon profile, as its object (v1.9.27, roon-native.md §8.4): the one asked for, by its id; none asked for, or that one
 * gone, the first with an id (readRoot's). NOBODY is none at all. A call that takes the Profile itself sends this
 * (v1.9.36, GetListenLater).
 * @param {{ profiles: any[] }} root @param {string | null | undefined} chosen  its id, as hex
 * @returns {any | null}
 */
function profileObjectFor(root, chosen) {
  if (chosen === NOBODY) return null;
  const withId = root.profiles.filter((x) => Buffer.isBuffer(field(x, "ProfileId")));
  return (chosen && withId.find((x) => field(x, "ProfileId").toString("hex") === chosen)) || withId[0] || null;
}

/**
 * The same profile, by its id — what most calls take; NOBODY, none.
 * @param {{ profiles: any[], profileId: Buffer | null }} root @param {string | null | undefined} chosen  its id, as hex
 * @returns {Buffer | null}
 */
function profileFor(root, chosen) {
  const p = profileObjectFor(root, chosen);
  return p ? field(p, "ProfileId") : chosen === NOBODY ? null : root.profileId;
}

/**
 * Where each connection's Account is (2.0.9-t15). Finding it looks through every object the connection holds (about
 * 107,000 on the owner's server), and the Shelf asked for the profiles twice per album: three and a half minutes with
 * the server frozen. Its id is kept, and the graph is looked through again only when that id no longer holds an
 * Account. A look that found none is kept while the graph holds the same number of objects (the review): nothing has
 * arrived since, so there is still none.
 * @type {WeakMap<object, { oid: bigint } | { none: number }>}
 */
const accountAt = new WeakMap();

/** The connection's Account, or null. @param {any} graph @returns {any} */
function accountOf(graph) {
  if (!graph || !graph.ofType) return null;
  const at = accountAt.get(graph), size = graph.objects ? graph.objects.size : -1;
  if (at && "oid" in at) {
    const held = graph.get(at.oid);
    if (held && (held.typeName === "Account" || held.typeName.endsWith(".Account"))) return held;
  } else if (at && "none" in at && size >= 0 && at.none === size) return null;
  const acc = graph.ofType("Account")[0] || null;
  accountAt.set(graph, acc ? { oid: acc.oid } : { none: size });
  return acc;
}

/**
 * The server's profiles as they are now (profiles.md §13.2, P3b): the Account's own list when this connection holds it
 * (the P3-probe showed a profile made there at once), else the root's as read at connect. A profile made, or one made in
 * Roon's app, is then a profile writes can name without a reconnect; profileObjectFor never falls back past it.
 * @param {{ graph: any, root: { profiles: any[] } }} s @returns {any[]}
 */
function liveProfiles(s) {
  const acc = accountOf(s.graph);
  const ref = acc ? field(acc, "Profiles") : undefined;
  const list = ref && typeof ref === "object" && "$ref" in ref ? s.graph.get(ref.$ref) : null;
  const items = list && Array.isArray(list.fields.$items) ? list.fields.$items : null;
  const objs = items ? items.map((/** @type {any} */ x) => (x && typeof x === "object" && "$ref" in x ? s.graph.get(x.$ref) : null))
    .filter((/** @type {any} */ o) => o && Buffer.isBuffer(field(o, "ProfileId"))) : [];
  return objs.length ? objs : s.root.profiles || [];
}

/**
 * An album's heart for the profile a call acts for (profiles.md §13.2): the read's own `favorite` for the one it was read
 * as, another's from `favBy`; for NOBODY, or a profile the read said nothing of, none (null). Moved out of stage1.js in
 * 2.0.9-t15, unchanged, when the Shelf began asking who acts once for all its albums (stage1.js heartsFor).
 * @param {any} a  a Roon album as read @param {string | null} w  who acts @param {string | null} readAs  whom the read was made as
 * @returns {boolean | null}
 */
const heartAs = (a, w, readAs) => (w === NOBODY ? null : w && w !== readAs && a.favBy ? a.favBy[w] === true : w === readAs ? a.favorite : null);

/** Every profile with an id, for the picker: its id as hex, and its name. @param {{ profiles: any[] }} root */
const profilesOf = (root) => root.profiles.filter((p) => Buffer.isBuffer(field(p, "ProfileId")))
  .map((p) => ({ id: field(p, "ProfileId").toString("hex"), name: String(field(p, "Name") || "(unnamed)") }));

module.exports = { openSession, connectFirst, readRoot, profileFor, profileObjectFor, profilesOf, NOBODY, WHY_NOBODY, WHY_HOUSEHOLD,
  setHousehold, household, setZonePlayer, zonePlayer, liveProfiles, heartAs };
