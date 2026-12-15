// @ts-check
"use strict";
/*
 * startup-lines.js — the banner Rouen prints once it is listening, moved out of index.js in 2.1.1-t1 with its
 * extension's line made true. Until then every start said "Make sure to authorise the extension in Roon → Settings →
 * Extensions.", written when Rouen could do nothing without it; since 2.1.0 Rouen finds your Roon server itself and
 * the extension is optional (dev/design/native-remote.md §19.24). It is asked for only while native mode is off.
 */

/** Where the extension is enabled, as the docs site and README say it. */
const WHERE = "Roon → Settings → Extensions";

/**
 * @param {{ version: string, debug: boolean, docker: boolean, logFile: string, logMaxFiles: number, logDead: boolean,
 *           nativeOff: string | null, declined: boolean }} o
 *   nativeOff: why native mode is off by the container or the settings file (always-on.js emergencyOff), or null;
 *   declined: No was chosen for native mode at setup (choices.js native() === false)
 * @returns {string[]} the lines, in order
 */
function startupLines(o) {
  const extension = o.nativeOff ? `Native mode is off. ${o.nativeOff} Enable Rouen in ${WHERE}.`
    : o.declined ? `Native mode is off (No was chosen at setup). Enable Rouen in ${WHERE}.`
      : `Rouen finds your Roon server by itself; enabling Rouen in ${WHERE} is optional.`;
  return [
    "Rouen v" + o.version + " — debug logging " + (o.debug ? "ON" : "off") + (o.docker ? " (Docker default; RRA_DEBUG=0 to quiet)" : ""),
    "Log files: " + o.logFile + " (rotates at 8 MB, keeps " + o.logMaxFiles + " numbered files)" + (o.logDead ? " — UNAVAILABLE, stdout only" : ""),
    extension,
    ...(o.debug ? ["Debug logging enabled (RRA_DEBUG=1)."] : []),
  ];
}

module.exports = { startupLines };
