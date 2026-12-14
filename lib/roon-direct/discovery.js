// @ts-check
"use strict";
/*
 * discovery.js — Rouen finds your Roon server itself, as Roon's own apps do: SOOD (dev/design/native-remote.md §19.21,
 * §17.3 A), so the native link needs no pairing with the extension.
 *
 * One UDP socket of its own (any port) sends SOOD's query for Roon Core's service id to the multicast group, to each
 * IPv4 interface's broadcast address and, when ROON_CORE_IP is set, straight to that address; a Core answers that
 * socket with its unique_id (the core_id, §19.21), its version and its name. Every 10 s until one answers, then every
 * minute, so a server that moves is followed. The packet is node-roon-api's own (`sood.js`), written here so the
 * query can go to one address and the module can be tested without a network.
 *
 * The server used is the one Rouen is tied to (the pairing's, else the one its native mode last read), else the first
 * found; others are said once. Reads only: SOOD calls nothing on the server.
 */

const nodeDgram = require("dgram");
const nodeOs = require("os");
const { randomUUID } = require("crypto");

const PORT = 9003, MULTICAST = "239.255.90.90", CORE_SERVICE = "00720724-5143-4a9b-abac-0e50cba674bb";
const SEEK_MS = 10000, KEEP_MS = 60000, MOVED_MS = 2 * KEEP_MS + SEEK_MS;

/**
 * A SOOD query: "SOOD", version 2, "Q", then each property as a 1-byte name length, the name, a 2-byte value length
 * and the value.
 * @param {Record<string, string>} props
 */
function queryOf(props) {
  /** @type {Buffer[]} */
  const parts = [Buffer.from("SOOD"), Buffer.from([2]), Buffer.from("Q")];
  for (const [n, v] of Object.entries(props)) {
    const name = Buffer.from(n), value = Buffer.from(v);
    parts.push(Buffer.from([name.length]), name, Buffer.from([value.length >> 8, value.length & 0xff]), value);
  }
  return Buffer.concat(parts);
}

/**
 * A SOOD message, or null for anything else (node-roon-api's parse: a value length of 65535 is null; `_replyaddr` and
 * `_replyport` name where to answer).
 * @param {Buffer} buf @param {{ address: string, port: number }} from
 * @returns {{ type: string, from: { ip: string, port: number }, props: Record<string, string | null> } | null}
 */
function parse(buf, from) {
  if (buf.length < 6 || buf.toString("latin1", 0, 4) !== "SOOD" || buf[4] !== 2) return null;
  /** @type {Record<string, string | null>} */
  const props = {};
  let pos = 6;
  while (pos < buf.length) {
    const n = buf[pos++];
    if (!n || pos + n + 2 > buf.length) return null;
    const name = buf.toString("utf8", pos, pos + n);
    pos += n;
    const len = buf.readUInt16BE(pos);
    pos += 2;
    if (len === 65535) { props[name] = null; continue; }
    if (pos + len > buf.length) return null;
    props[name] = buf.toString("utf8", pos, pos + len);
    pos += len;
  }
  const ip = props._replyaddr || from.address, port = props._replyport ? Number(props._replyport) : from.port;
  delete props._replyaddr;
  delete props._replyport;
  return { type: buf.toString("latin1", 5, 6), from: { ip, port }, props };
}

/** @param {string} ip @param {string} mask */
const broadcastOf = (ip, mask) => {
  const m = mask.split(".").map(Number);
  return ip.split(".").map((o, i) => (Number(o) | (~m[i] & 255))).join(".");
};

/**
 * @typedef {{ host: string, coreId: string, coreVersion: string | null, name: string | null, heard: number }} Found
 * @param {{ direct?: string | null, paired?: () => string | null, last?: () => { coreId?: string | null, coreVersion?: string | null },
 *           onFound?: (core: { host: string, coreId: string }) => void, log?: (line: string) => void, dgram?: any, os?: any,
 *           now?: () => number, every?: (fn: () => void, ms: number) => any, stopEvery?: (t: any) => void }} deps
 *   paired: the pairing's core_id; last: the server native mode last read and its version as the pairing gave it. The
 *   server Rouen is tied to (the pairing's, else the last read) is the only one used once known; onFound: it found, or moved.
 */
function createDiscovery(deps) {
  const dgram = deps.dgram || nodeDgram, os = deps.os || nodeOs;
  const log = deps.log || (() => {});
  const now = deps.now || Date.now;
  const every = deps.every || ((fn, ms) => { const t = setInterval(fn, ms); if (t.unref) t.unref(); return t; });
  const stopEvery = deps.stopEvery || ((t) => clearInterval(t));
  /** @type {any} */
  let sock = null;
  /** @type {any} */
  let timer = null;
  let lastSent = 0, failed = false, canBroadcast = true;
  /** Every server that answered, by its id, in the order found. @type {Map<string, Found>} */
  const servers = new Map();
  /** Pairings already compared (compare()). */
  const compared = new Set();

  const lastRead = () => (deps.last && deps.last()) || {};

  /**
   * The server used: the one Rouen is tied to (the pairing's, else the one native mode last read) when there is one,
   * else the first found, as Roon's own apps take the only server on the network (§17.3 A).
   */
  function current() {
    const id = (deps.paired && deps.paired()) || lastRead().coreId || null;
    if (id) return servers.get(id) || null;
    // Never tied: the first found still answering (one gone is not kept to), else the first found.
    const all = [...servers.values()];
    return all.find((x) => now() - x.heard <= MOVED_MS) || all[0] || null;
  }

  /** Our own IPv4 interfaces: their addresses and broadcasts. */
  function ifaces() {
    /** @type {Array<{ address: string, netmask: string }>} */
    const out = [];
    /** @type {Record<string, any[]>} */
    let list = {};
    // A system that won't list its interfaces (some Android versions): the multicast group and ROON_CORE_IP are still asked.
    try { list = os.networkInterfaces() || {}; } catch (e) { list = {}; }
    for (const name of Object.keys(list)) {
      for (const e of list[name] || []) if (e && (e.family === "IPv4" || e.family === 4)) out.push(e);
    }
    return out;
  }

  /**
   * An answer, from the address it came from (never one it names: an answer names no other server's address).
   * @param {{ type: string, props: Record<string, string | null> }} msg @param {string} sender
   */
  function answered(msg, sender) {
    const p = msg.props;
    if (msg.type !== "R" || p.service_id !== CORE_SERVICE || !p.unique_id) return;
    // A server on this machine answers from one of its own addresses: reached on the loopback, as node-roon-api does.
    const host = ifaces().some((e) => e.address === sender) ? "127.0.0.1" : sender;
    const id = p.unique_id, t = now(), was = servers.get(id);
    const name = p.name || null, version = p.display_version || null;
    if (!was) {
      servers.set(id, { host, coreId: id, coreVersion: version, name, heard: t });
      const paired = deps.paired ? deps.paired() : null;
      const same = paired ? `; its id ${paired === id ? "is" : "is not"} the pairing's` : "";
      const used = current();
      const unused = used && used.coreId === id ? "" : "; not used: Rouen keeps to the server it is paired with, or last read";
      log(`found Roon server "${name || "?"}" at ${host} (${version || "version unknown"})${same}${unused}`);
      if (!unused && deps.onFound) deps.onFound({ host, coreId: id });
      return;
    }
    Object.assign(was, { coreVersion: version, name });
    if (was.host === host) { was.heard = t; return; }
    // Another address of a server still answering at its own (several network interfaces): kept where it is, unless
    // this is ROON_CORE_IP's or it was silent two whole rounds (a round's own length, give or take, is never a silence).
    if (host !== deps.direct && t - was.heard <= MOVED_MS) return;
    const used = current(), inUse = !!used && used.coreId === id;
    log(`Roon server "${name || "?"}" moved from ${was.host} to ${host}${inUse ? "" : " (not used)"}`);
    Object.assign(was, { host, heard: t });
    if (inUse && deps.onFound) deps.onFound({ host, coreId: id });
  }

  /** A socket that failed: said (once until one opens again), closed, and another opened at the next query. @param {any} s @param {unknown} err */
  function drop(s, err) {
    if (!failed) { failed = true; log("the socket failed: " + (err instanceof Error ? err.message : String(err)) + " (opened again at the next query)"); }
    try { s.close(); } catch (e) { /* already closed: nothing more to release */ }
    if (sock === s) sock = null;
  }

  function open() {
    const s = dgram.createSocket({ type: "udp4" });
    s.on("error", (/** @type {Error} */ err) => { drop(s, err); });
    s.on("message", (/** @type {Buffer} */ buf, /** @type {{ address: string, port: number }} */ from) => {
      const msg = parse(buf, from);
      if (msg) answered(msg, from.address);
    });
    sock = s;
    s.bind({ port: 0 }, () => {
      failed = false;
      try { s.setBroadcast(true); canBroadcast = true; }
      catch (e) { canBroadcast = false; log("the socket can't broadcast: " + (e instanceof Error ? e.message : String(e)) + " (the multicast group and ROON_CORE_IP are still asked)"); }
      try { s.setMulticastTTL(1); }
      catch (e) { /* the default multicast TTL is 1 already: the query stays on the local network either way */ }
      if (sock === s) ask();
    });
  }

  function ask() {
    if (!sock) { open(); return; }
    lastSent = now();
    const buf = queryOf({ query_service_id: CORE_SERVICE, _tid: randomUUID() });
    const to = new Set([MULTICAST]);
    if (canBroadcast) for (const e of ifaces()) if (e.netmask) to.add(broadcastOf(e.address, e.netmask));
    if (deps.direct) to.add(deps.direct);
    for (const addr of to) {
      // An address out of reach (no route, an interface gone): the next query tries again; nothing waits on it.
      try { sock.send(buf, 0, buf.length, PORT, addr, () => {}); }
      catch (e) { drop(sock, e); return; }
    }
  }

  return {
    /** Starts asking (once). */
    start() {
      if (timer) return;
      timer = every(() => { if (!servers.size || now() - lastSent >= KEEP_MS) ask(); }, SEEK_MS);
      ask();
    },
    /**
     * Says, once per server while Rouen runs, whether the server it paired with is one found (§19.21's proof: the pairing usually comes
     * after the first answer, so the found line can't say it).
     */
    compare() {
      const id = deps.paired ? deps.paired() : null;
      if (!id || compared.has(id)) return;
      compared.add(id);
      const s = servers.get(id);
      log(s ? `the pairing's server is "${s.name || "?"}" found at ${s.host}: its id is the pairing's` : `the pairing's server is not among those found (${servers.size})`);
    },
    /** Stops asking and closes the socket. */
    stop() {
      if (timer) { stopEvery(timer); timer = null; }
      if (sock) { try { sock.close(); } catch (e) { /* already closed: nothing more to release */ } sock = null; }
    },
    /**
     * The server used, as the native link takes it (and its name, for `/api/status` alone, §19.24), or null.
     * @returns {{ host: string, coreId: string, coreVersion: string | null, name: string | null } | null}
     */
    core() {
      const c = current();
      if (!c) return null;
      // Its version as a pairing last gave it, else none: SOOD's own string is not proven the same, and a difference would
      // read as a server update, a whole read again (§19.21).
      const last = lastRead();
      return { host: c.host, coreId: c.coreId, coreVersion: (last.coreId === c.coreId && last.coreVersion) || null, name: c.name };
    },
  };
}

module.exports = { createDiscovery, queryOf, parse, broadcastOf, CORE_SERVICE, PORT, MULTICAST };
