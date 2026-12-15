// @ts-check
"use strict";
/*
 * devices.js — grouping, transfer, pause all, mute all, standby and the convenience switch sent to your server itself
 * (dev/design/native-remote.md §19.8, 2.0.10-t9), on its Transport, Endpoint and SourceControl objects, each as the
 * official API's own handler calls it (TransportService_3, the decompiled Roon Server 2.75 b1727):
 *
 *   group_outputs        Transport::LinkEndpoints(the first output's Zone, the outputs)     answered
 *   ungroup_outputs      Transport::UnlinkEndpoints(the outputs)                            answered
 *   transfer_zone        Transport::Transfer(from, to)                                       answered
 *   pause_all            Transport::PauseZones()                 watched: no zone that was playing still plays
 *   mute_all             Endpoint::SetMute(bool), each available  watched: each with a volume shows it
 *   standby              SourceControl::Standby() with a key; Endpoint::Standby() without   watched: in standby
 *   toggle_standby       SourceControl::ToggleStandby()           watched: its status changed
 *   convenience_switch   SourceControl::ConvenienceSwitch(cb) with a key; Endpoint::ConvenienceSwitch(cb)   answered
 *
 * Each answers one of:
 *   { ok: true }          answered with success, or sent and seen
 *   { official: why }     nothing reached the server (off, not connected, not found, refused): the official API takes it
 *   { again: why }        sent and not seen, and safe to send twice: the official API is asked as well, unless a newer
 *                         control has followed it (devices-first.js)
 *   { error: why }        sent, or maybe sent, and not known to be taken; not safe to send again (a toggle; an answer
 *                         that never came)
 */
const { BinaryWriter } = require("./wire");
const { SIG } = require("./methods");
const { deviceArgs } = require("./args");
const { field, isRef } = require("./objects");
const { zoneFor } = require("./smart");
const { itemsOf } = require("./zone-feed");

const WAIT_MS = 3000, POLL_MS = 100;
/** How long a control waits for its turn (a library read can hold it for a minute): then the official API. */
const TURN_MS = 500;
const NONE = Buffer.alloc(0);
/** ZoneState (the catalogue): Playing 0, Loading 1. */
const PLAYING = new Set([0, 1]);
/** VolumeControlType (the catalogue): None 0, Fixed 4, TemporarilyUnavailable 6: no mute to watch. */
const NO_VOLUME = new Set([0, 4, 6]);

/** A Sooid's bytes as the official API's id (Sooid.Encode). @param {any} v */
const hex = (v) => (Buffer.isBuffer(v) ? v.toString("hex") : null);
/** @param {any} o @param {string} m */
const flag = (o, m) => field(o, m) === true;
/** @param {any} v */
const num = (v) => (typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : null);

/** The object a reference names, loaded; else null (an inline struct has no object to call). @param {any} graph @param {any} v */
function loadedOf(graph, v) {
  if (!isRef(v)) return null;
  const o = graph.get(BigInt(v.$ref));
  return o && o.loaded ? o : null;
}

/** The Transport the graph holds, loaded, or null. @param {any} graph */
const transportIn = (graph) => graph.ofType("Transport").find((/** @type {any} */ o) => o.loaded) || null;

/**
 * The objects of one of the Transport's lists ("Zones", "Endpoints"), each loaded; null when the Transport or the list
 * isn't held whole (not sent, not read whole, or naming an object never pushed).
 * @param {any} graph @param {"Zones" | "Endpoints"} member
 * @returns {any[] | null}
 */
function listedIn(graph, member) {
  const t = transportIn(graph);
  if (!t || field(t, member) === undefined) return null;
  const items = itemsOf(graph, t, member);
  if (!items) return null;
  const objects = items.map((x) => loadedOf(graph, x));
  return objects.every(Boolean) ? objects : null;
}

/**
 * The Endpoint that is the official output `outputId` (its EndpointId as hex, as EndpointToJson says it): the one
 * loaded; of several (an endpoint remade), the one the Transport lists.
 * @param {any} graph @param {string} outputId
 * @returns {{ endpoint: any } | { official: string }}
 */
function endpointOf(graph, outputId) {
  const id = String(outputId).toLowerCase();
  const all = graph.ofType("Endpoint").filter((/** @type {any} */ e) => e.loaded && hex(field(e, "EndpointId")) === id);
  if (all.length === 1) return { endpoint: all[0] };
  const listed = all.length > 1 ? listedIn(graph, "Endpoints") : null;
  const mine = listed ? all.filter((/** @type {any} */ e) => listed.includes(e)) : [];
  if (mine.length === 1) return { endpoint: mine[0] };
  return { official: `Rouen couldn't tell which of your server's outputs is ${outputId}.` };
}

/**
 * An Endpoint's source controls, each loaded; null when they can't be read whole.
 * @param {any} graph @param {any} endpoint
 * @returns {any[] | null}
 */
function controlsOf(graph, endpoint) {
  const items = itemsOf(graph, endpoint, "SourceControls");
  if (!items) return null;
  const objects = items.map((x) => loadedOf(graph, x));
  return objects.every(Boolean) ? objects : null;
}

/** A source control's status, as the official API says it (lower case), or null. @param {any} sc */
const statusOf = (sc) => { const s = field(sc, "Status"); return typeof s === "string" && s ? s.toLowerCase() : null; };

/**
 * The official output's source control's status (the official feed's), or null.
 * @param {any} zone the official zone, by the output's id @param {string} outputId @param {string} key
 */
function officialStatus(zone, outputId, key) {
  const o = zone && (zone.outputs || []).find((/** @type {any} */ x) => x.output_id === outputId);
  const sc = o && (o.source_controls || []).find((/** @type {any} */ x) => x && x.control_key === key);
  return sc && typeof sc.status === "string" ? sc.status : null;
}

/**
 * @typedef {{ oid: bigint, sig: string, args: Buffer, answers: boolean }} Call
 * @typedef {{ calls: Call[], watch?: () => boolean, safe?: boolean }} Plan
 *   watch: whether the server shows it taken (none: an answered call's success is enough, or sent is enough)
 *   safe: sent again through the official API when not seen (twice does no harm); else said, never sent again
 */

/**
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, on: () => boolean,
 *           zone: (id: string) => any, log?: (line: string) => void, now?: () => number, waitMs?: number, pollMs?: number,
 *           turnMs?: number }} deps
 *   zone: the official zone now, by its id or one of its outputs' ids (index.js's, read anew on every poll)
 */
function createDevices(deps) {
  const log = deps.log || (() => {});
  const now = deps.now || Date.now;
  const waitMs = deps.waitMs ?? WAIT_MS, pollMs = deps.pollMs ?? POLL_MS, turnMs = deps.turnMs ?? TURN_MS;

  /**
   * One control: planned and sent in its turn, then watched for.
   * @param {string} what  how the log and an error name it
   * @param {(s: any) => Plan | { official: string }} plan
   * @returns {Promise<{ ok: true } | { official: string } | { again: string } | { error: string }>}
   */
  async function run(what, plan) {
    if (!deps.on()) return { official: "Native mode is off." };
    let started = false, abandoned = false;
    /** @type {Plan | null} */
    let planned = null;
    /** @type {Promise<any>} */
    const turn = deps.inTurn(async () => {
      if (abandoned) return { official: "skipped" };   // the official API has taken it meanwhile: nothing is sent
      started = true;
      const s = deps.link ? deps.link.session() : null;
      if (!s) return { official: "Native mode isn't connected to your server right now." };
      if (s.g.uncertain()) return { official: "The connection to your server is being checked." };
      const p = plan(s);
      if ("official" in p) return p;
      planned = p;
      let handed = false;
      try {
        for (const c of p.calls) {
          if (c.answers) {
            // An answered call is its plan's only one: refused, nothing was done.
            const asked = s.g.call(c.oid, c.sig, c.args);
            handed = true;
            const res = await asked;
            if (!res.success) return { official: `Your server refused it (${res.status}).` };
          } else {
            if (!s.g.callNoReply(c.oid, c.sig, c.args)) {
              return handed ? { maybe: "The connection closed while it was being sent." } : { official: "The connection closed before it could be sent." };
            }
            handed = true;
          }
        }
      } catch (e) {
        // An answered call that never came back may still have been taken: never sent again, never assumed not sent.
        const why = String(e && /** @type {any} */ (e).message);
        return handed ? { maybe: why } : { official: why };
      }
      return { sent: true };
    });
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const late = new Promise((r) => {
      timer = setTimeout(() => { if (!started) { abandoned = true; r({ official: "Native mode was busy reading your server; the official API took it." }); } }, turnMs);
    });
    /** @type {any} */
    const sent = await Promise.race([turn, late]);
    clearTimeout(timer);
    if (sent.official !== undefined) return { official: sent.official };
    const p = /** @type {Plan} */ (/** @type {unknown} */ (planned));
    if (sent.maybe !== undefined && !p.watch) return { error: `Your server didn't answer the ${what} (${sent.maybe}).` };
    if (!p.watch) return { ok: true };
    for (const until = now() + waitMs; ;) {
      if (p.watch()) return { ok: true };
      if (now() >= until) break;
      await new Promise((r) => { setTimeout(r, pollMs); });
    }
    const why = (sent.maybe ? sent.maybe + " " : "") + `Your server didn't show it within ${Math.round(waitMs / 1000)} s.`;
    log(`${what}: sent to your server, not seen: ${why}`);
    if (p.safe) return { again: why };
    return { error: `Your server took the ${what}, but didn't show it in time, so Rouen didn't send it again. ${why}` };
  }

  /** The Endpoints of `ids`, in order. @param {any} graph @param {string[]} ids @returns {{ endpoints: any[] } | { official: string }} */
  function endpointsOf(graph, ids) {
    const endpoints = [];
    for (const id of ids) {
      const e = endpointOf(graph, id);
      if ("official" in e) return e;
      endpoints.push(e.endpoint);
    }
    return { endpoints };
  }

  /** The Transport, or why the official API takes it. @param {any} s */
  const transportOf = (s) => transportIn(s.graph);
  const NO_TRANSPORT = { official: "Your server's graph came without its Transport." };

  /** The output's Endpoint and its source controls. @param {any} s @param {string} outputId */
  function controlled(s, outputId) {
    const e = endpointOf(s.graph, outputId);
    if ("official" in e) return e;
    const controls = controlsOf(s.graph, e.endpoint);
    if (!controls) return { official: "Your server's source controls for that output weren't read whole." };
    return { endpoint: e.endpoint, controls };
  }

  return {
    /** Outputs grouped, the first output's zone's queue kept (LinkEndpoints, as group_outputs). @param {string[]} ids */
    group(ids) {
      return run("grouping", (s) => {
        const t = transportOf(s);
        if (!t) return NO_TRANSPORT;
        const e = endpointsOf(s.graph, ids);
        if ("official" in e) return e;
        const zone = loadedOf(s.graph, field(e.endpoints[0], "Zone"));
        if (!zone) return { official: "Your server didn't say which zone the first output is in." };
        return { calls: [{ oid: t.oid, sig: SIG.linkEndpoints, args: deviceArgs.link(zone.oid, e.endpoints.map((x) => x.oid)), answers: true }] };
      });
    },
    /** Outputs out of their group (UnlinkEndpoints, as ungroup_outputs). @param {string[]} ids */
    ungroup(ids) {
      return run("ungrouping", (s) => {
        const t = transportOf(s);
        if (!t) return NO_TRANSPORT;
        const e = endpointsOf(s.graph, ids);
        if ("official" in e) return e;
        return { calls: [{ oid: t.oid, sig: SIG.unlinkEndpoints, args: deviceArgs.unlink(e.endpoints.map((x) => x.oid)), answers: true }] };
      });
    },
    /** The queue moved from one zone to another (Transfer, as transfer_zone). @param {string} from @param {string} to  zone or output ids */
    transfer(from, to) {
      return run("transfer", (s) => {
        const t = transportOf(s);
        if (!t) return NO_TRANSPORT;
        const zf = deps.zone(from), zt = deps.zone(to);
        if (!zf || !zt) return { official: "The zone list doesn't hold both zones now." };
        const a = zoneFor(s.graph, zf), b = zoneFor(s.graph, zt);
        if (!("zone" in a)) return { official: a.notSent };
        if (!("zone" in b)) return { official: b.notSent };
        return { calls: [{ oid: t.oid, sig: SIG.transferZone, args: deviceArgs.transfer(a.zone.oid, b.zone.oid), answers: true }] };
      });
    },
    /** Every zone paused (PauseZones; pause_all pauses each zone itself). */
    pauseAll() {
      return run("pause all", (s) => {
        const t = transportOf(s);
        if (!t) return NO_TRANSPORT;
        const zones = listedIn(s.graph, "Zones");
        if (!zones) return { official: "Your server's zone list isn't held whole, so the pause couldn't be watched for." };
        const playing = zones.filter((z) => PLAYING.has(num(field(z, "State")) ?? 0) && flag(z, "IsPauseAllowed"));
        return { calls: [{ oid: t.oid, sig: SIG.pauseZones, args: NONE, answers: false }], safe: true,
          watch: () => playing.every((z) => !PLAYING.has(num(field(z, "State")) ?? 0)) };
      });
    },
    /** Every available output muted or unmuted (SetMute on each, as mute_all). @param {boolean} on */
    muteAll(on) {
      return run(on ? "mute all" : "unmute all", (s) => {
        const endpoints = listedIn(s.graph, "Endpoints");
        if (!endpoints) return { official: "Your server's output list isn't held whole." };
        const available = endpoints.filter((e) => flag(e, "IsAvailable"));
        const watched = available.filter((e) => !NO_VOLUME.has(num(field(e, "VolumeControlType")) ?? 0));
        const args = new BinaryWriter().boolean(on).toBuffer();
        return { calls: available.map((e) => ({ oid: e.oid, sig: SIG.endpointMute, args, answers: false })), safe: true,
          watch: () => watched.every((e) => flag(e, "IsMuted") === on) };
      });
    },
    /**
     * An output's device in standby: one source control by its key, or (no key) the output, when one of its controls can be.
     * @param {string} outputId @param {string} [key]
     */
    standby(outputId, key) {
      return run("standby", (s) => {
        const c = controlled(s, outputId);
        if ("official" in c) return c;
        const inStandby = (/** @type {any} */ sc) => statusOf(sc) === "standby" || officialStatus(deps.zone(outputId), outputId, field(sc, "ControlKey")) === "standby";
        if (key !== undefined) {
          const sc = c.controls.find((x) => field(x, "ControlKey") === key);
          if (!sc) return { official: "Your server doesn't list that source control." };
          if (!flag(sc, "SupportsStandby")) return { official: "That source control has no standby." };
          return { calls: [{ oid: sc.oid, sig: SIG.controlStandby, args: NONE, answers: false }], safe: true, watch: () => inStandby(sc) };
        }
        const can = c.controls.filter((x) => flag(x, "SupportsStandby"));
        if (!can.length) return { official: "None of that output's source controls has a standby." };
        return { calls: [{ oid: c.endpoint.oid, sig: SIG.endpointStandby, args: NONE, answers: false }], safe: true,
          watch: () => flag(c.endpoint, "IsStandby") || can.every(inStandby) };
      });
    },
    /** One source control's standby turned over. @param {string} outputId @param {string} key */
    toggle(outputId, key) {
      return run("standby toggle", (s) => {
        const c = controlled(s, outputId);
        if ("official" in c) return c;
        const sc = c.controls.find((x) => field(x, "ControlKey") === key);
        if (!sc) return { official: "Your server doesn't list that source control." };
        if (!flag(sc, "SupportsStandby")) return { official: "That source control has no standby." };
        const was = statusOf(sc), wasOfficial = officialStatus(deps.zone(outputId), outputId, key);
        // Neither status known: a toggle couldn't be told taken, and isn't sent twice.
        if (was === null && wasOfficial === null) return { official: "That source control's status isn't known, so a toggle couldn't be watched for." };
        return { calls: [{ oid: sc.oid, sig: SIG.controlToggle, args: NONE, answers: false }], safe: false,
          watch: () => (was !== null && statusOf(sc) !== was) || (wasOfficial !== null && officialStatus(deps.zone(outputId), outputId, key) !== wasOfficial) };
      });
    },
    /** An output's device switched to Roon's input: one source control by its key, or (no key) every one. @param {string} outputId @param {string} [key] */
    convenience(outputId, key) {
      return run("convenience switch", (s) => {
        const e = endpointOf(s.graph, outputId);
        if ("official" in e) return e;
        if (key === undefined) return { calls: [{ oid: e.endpoint.oid, sig: SIG.endpointSwitch, args: NONE, answers: true }] };
        const controls = controlsOf(s.graph, e.endpoint);
        if (!controls) return { official: "Your server's source controls for that output weren't read whole." };
        const sc = controls.find((x) => field(x, "ControlKey") === key);
        if (!sc) return { official: "Your server doesn't list that source control." };
        return { calls: [{ oid: sc.oid, sig: SIG.controlSwitch, args: NONE, answers: true }] };
      });
    },
  };
}

module.exports = { createDevices, endpointOf, controlsOf, listedIn, statusOf, WAIT_MS };
