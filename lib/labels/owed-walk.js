// @ts-check
"use strict";
/*
 * owed-walk.js — the /music walk's record read back as Rouen starts, and the walk it calls for (out of index.js in
 * 2.1.4-t2). The record is data/local-albums.json: which albums the last walk found, and in which folder; Extra, the
 * disc pictures, the local badges and the waveform all read it. Missing (a first start, or a music folder just
 * changed), of an older format, or with albums but no folders, it calls for a walk a minute after start. Until 2.1.4-t2
 * that walk had one try, given up for good if Rouen was not paired with Roon at that moment or a label scan was
 * running; now it is tried again each minute until it runs.
 *
 *   readRecord(file, o)   → { keys, dirs, owed }   the record, and the walk it calls for ("" for none)
 *   createOwedWalk(d)     → { owe(reason), owed() } that walk, run once Rouen can
 */

const nodeFs = require("fs");

/**
 * The walk's record as the last walk wrote it, and the walk it calls for: "local keys absent" (no record, or one that
 * can't be read), "local keys missing" (an older format: its keys would match nothing) or "local dirs missing" (albums
 * but no folders, as every record before v1.7.90 has), else "".
 * @param {string} file
 * @param {{ version: number, musicDir: string, debug?: boolean, fs?: typeof import("fs"), log?: (line: string) => void }} o
 * @returns {{ keys: Set<string>, dirs: Map<string, string>, owed: string }}
 */
function readRecord(file, o) {
  const fs = o.fs || nodeFs;
  const log = o.log || ((line) => { console.log(line); });
  /** @type {Set<string>} */
  let keys = new Set();
  /** @type {Map<string, string>} */
  let dirs = new Map();
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!(raw && raw.v === o.version && Array.isArray(raw.keys))) {
      log("[local] stored keys are an older format — rescanning /music to rebuild badges");
      return { keys, dirs, owed: "local keys missing" };
    }
    keys = new Set(raw.keys);
    dirs = new Map(Array.isArray(raw.dirs) ? raw.dirs : []);
  } catch (e) {
    // Absent on a first start or after the music folder changed, or unreadable: the walk writes it afresh. Keys read
    // before the folders failed to are kept until it does, as index.js kept them.
    return { keys, dirs, owed: "local keys absent" };
  }
  if (o.debug) log("[local] loaded " + keys.size + " local album keys, " + dirs.size + " directories");
  if (keys.size && !dirs.size) {
    log("[local] " + keys.size + " album keys but no directories — rescanning " + o.musicDir +
        " so waveforms can resolve local files");
    return { keys, dirs, owed: "local dirs missing" };
  }
  return { keys, dirs, owed: "" };
}

/**
 * The walk the record calls for: a minute after start, and each minute after that until it can run (Rouen paired with
 * Roon, no label scan running, the album list read, a music folder given there: index.js's waitsFor), the first wait
 * said once in the log.
 * @param {{ waitsFor: () => string | Promise<string>, run: (reason: string) => Promise<unknown>,
 *   log?: (line: string) => void, everyMs?: number, later?: (fn: () => void, ms: number) => unknown }} d
 *   waitsFor: what the walk waits for, said in the log ("Roon", "the label scan", the music folder), or "" when it
 *   can run; it may answer later, so that a folder on a share is asked after without holding up the server
 */
function createOwedWalk(d) {
  const every = d.everyMs || 60000;
  const later = d.later || ((/** @type {() => void} */ fn, /** @type {number} */ ms) => {
    const t = setTimeout(fn, ms);
    if (t.unref) t.unref();
    return t;
  });
  const log = d.log || ((/** @type {string} */ line) => { console.log(line); });
  let owed = "", said = false;
  async function tick() {
    const reason = owed;
    if (!reason) return;
    // Not given up: until 2.1.4-t2 this was the only try, so a minute that fell in one of the few seconds Roon drops
    // a pairing soon after a start left the folder unread until the 12-hour rescan (a Windows log, 2026-12-17).
    const wait = await d.waitsFor();
    if (wait) {
      if (!said) log("[files] tag scan (" + reason + ") waits for " + wait + "; tried again each minute");
      said = true;
      arm();
      return;
    }
    owed = "";
    try { await d.run(reason); }
    catch (e) { log("[files] tag scan (" + reason + ") could not start: " + String(e && /** @type {any} */ (e).message)); }
  }
  function arm() {
    later(() => {
      // Only waitsFor can land here (index.js's cannot reject): said, since the walk is then not tried again.
      tick().catch((/** @type {any} */ e) => {
        log("[files] tag scan (" + owed + ") not tried again: " + String(e && e.message));
      });
    }, every);
  }
  return {
    /** @param {string} reason */
    owe(reason) {
      if (owed || !reason) return;
      owed = reason;
      arm();
    },
    /** The walk still owed, or "". */
    owed: () => owed,
  };
}

module.exports = { readRecord, createOwedWalk };
