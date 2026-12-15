// @ts-check
"use strict";
/*
 * core-address.js — where Rouen reaches your Roon server when it is named by hand (ROON_CORE_IP, ROON_CORE_PORT),
 * moved out of index.js unchanged (2.0.10-t22).
 *
 * Docker Desktop on macOS has no host networking, so Roon's SOOD multicast discovery can never reach the LAN.
 * ROON_CORE_IP (already shown in the README's macOS install commands) switches to a direct websocket connection to the
 * Core instead, and is where Rouen's own discovery asks too (lib/roon-direct/discovery.js). 9330 is the Roon Core's
 * API port — the http_port that discovery would have advertised. Users paste all sorts of shapes here
 * ("http://192.168.1.5", "192.168.1.5:9330", a trailing slash), so normalise to a bare host and honour an embedded
 * port; a valid ROON_CORE_PORT wins over an embedded one. IPv6 literals pass through untouched — the host:port match
 * requires exactly one colon.
 */

/** @param {number} n */
const portOk = (n) => Number.isFinite(n) && n > 0 && n < 65536;

/**
 * The server's address named by hand ("" when none), and the port the official API connects to there.
 * @param {Record<string, string | undefined>} env @param {(line: string) => void} warn
 * @returns {{ host: string, port: number }}
 */
function coreAddress(env, warn) {
  const raw = (env.ROON_CORE_IP || "").trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")   // strip a pasted scheme ("http://…")
    .replace(/\/.*$/, "");                     // strip a trailing path or slash
  const hostPort = /^([^:]+):(\d{1,5})$/.exec(raw);
  const host = hostPort ? hostPort[1] : raw;
  const fromEnv = parseInt(env.ROON_CORE_PORT || "", 10);
  if (env.ROON_CORE_PORT && !portOk(fromEnv)) warn("[roon] ROON_CORE_PORT=" + JSON.stringify(env.ROON_CORE_PORT) + " is not a valid port — ignoring it");
  // The embedded port needs the same range check as the env one: \d{1,5} admits 65536–99999, and an out-of-range port
  // makes `new URL()` throw synchronously inside ws_connect — a boot crash-loop, not a retry.
  const embedded = hostPort ? parseInt(hostPort[2], 10) : NaN;
  return { host, port: portOk(fromEnv) ? fromEnv : (portOk(embedded) ? embedded : 9330) };
}

module.exports = { coreAddress };
