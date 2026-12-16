// @ts-check
"use strict";
/*
 * health.js — the Native mode status board (dev/design/native-remote.md §13, v1.9.63): one row per thing native mode
 * does, each with a light — green (its last read or write worked), red (failing now, why), grey (not used yet on this
 * connection). The owner chose three lights: an unused feature is neither proven working nor failing.
 *
 * Pure: it is handed what each feature already keeps (and the reads the route makes), and writes nothing.
 */

/**
 * @typedef {"green" | "red" | "grey"} Light
 * @typedef {{ id: string, name: string, light: Light, line: string }} Row
 * @typedef {{ read: { entries: any[] } | { notRead: string } | null, move: { running: boolean, total: number, done: any[], error: string | null } | null,
 *             rouen: number }} LaterIn
 * @typedef {{ read: { playlists: any[] } | { notSent: string } | null, move: { running: boolean, total: number, done: any[], error: string | null } | null,
 *             rouen: number }} SmartIn
 * @typedef {{ read: { available: true, playlists: any[] } | { available: false, why: string } | null,
 *             copy: { running: boolean, total: number, done: any[], error: string | null } | null, rouen: number }} PlaylistsIn
 * @typedef {{ walk: { running: boolean, last: any, pass?: { at: number, albums: number } | null } | null,
 *             counts: { albums: number, withCatno: number, withKinds: number, catno: Record<string, number>, kinds: Record<string, number> } | null }} ReleasesIn
 * @typedef {{ status: any, later: LaterIn, smart: SmartIn, playlists: PlaylistsIn,
 *             add: { ok: boolean, why: string | null, at: number, title: string } | null,
 *             controls?: { ok: boolean, why: string | null, at: number, what: string } | null,
 *             releases?: ReleasesIn | null, writes?: WritesIn | null }} Inputs
 * @typedef {ReturnType<ReturnType<typeof import("./first-writes").createFirstWrites>["status"]>} WritesIn
 */

const MISSED = 3;   // keepalives unanswered in a row: the connection is in doubt (as the pane has said since v1.9.21)

/** @param {string} id @param {string} name @param {Light} light @param {string} line @returns {Row} */
const row = (id, name, light, line) => ({ id, name, light, line });
/** "1 album", "12,968 albums". @param {number} n @param {string} one */
const count = (n, one) => `${n.toLocaleString("en-GB")} ${one}${n === 1 ? "" : "s"}`;
/** Each one left, by name, with why; the first three, then how many more. @param {any[]} left */
function said(left) {
  const shown = left.slice(0, 3).map((d) => `"${d.name || d.title}": ${d.why || "not taken"}`);
  return shown.join("; ") + (left.length > 3 ? `; and ${left.length - 3} more` : "");
}

/** @param {any} status @returns {Row} */
function connection(status) {
  const name = "Connection to your server";
  const link = status.link;
  if (!status.on || !link || !link.running) return row("connection", name, "grey", "Native mode isn't running.");
  if (link.up) {
    const missed = link.keepalive ? link.keepalive.missed : 0;
    if (missed >= MISSED) return row("connection", name, "red", `Connected, but your server hasn't answered ${missed} keepalives in a row.`);
    return row("connection", name, "green", "Connected.");
  }
  // A planned reconnect (the nightly one, another server paired) is not a fault.
  if (link.lastDown && !link.lastDown.planned) return row("connection", name, "red", `Not connected: ${link.lastDown.why}. Rouen keeps trying.`);
  return row("connection", name, "grey", link.lastDown ? `Reconnecting (${link.lastDown.why})…` : "Connecting…");
}

/** @param {any} status @returns {Row} */
function library(status) {
  const name = "Library";
  // Suspended (roon-native.md §11.2): the official API serves everything until the next try.
  if (status.suspended && !status.checking) return row("library", name, "red", `Native mode isn't in use: ${status.suspended.why} Rouen is using the official extension API, and tries again at 04:00, when Rouen restarts, or when Rouen or your server updates.`);
  if (!status.on) return row("library", name, "grey", "Native mode isn't running.");
  if (status.fellBack) return row("library", name, "red", `The last read of your server's library failed: ${status.fellBack.why}`);
  // Active stays true across a reconnect: read on this connection is what counts (as the playlists' copy waits for).
  if (status.reading || status.checking || (status.active && status.readHere === false)) return row("library", name, "grey", "Being read…");
  if (status.active) {
    const n = status.library && typeof status.library.albums === "number" ? status.library.albums : null;
    return row("library", name, "green", n === null ? "Your server's own album list, read." : `Your server's own list: ${count(n, "album")}.`);
  }
  return row("library", name, "grey", "Not read yet.");
}

/** @param {any} status @returns {Row} */
function hearts(status) {
  const name = "Hearts";
  const h = status.hearts;
  if (!status.on || !h) return row("hearts", name, "grey", "Native mode isn't running.");
  const fell = [h.album, h.track].filter((k) => k && k.on === false).map((k) => k.why);
  if (fell.length) return row("hearts", name, "red", fell.join(" "));
  if (h.off) {
    // Waiting for the library to be read is not a failure; a profile to choose (several, none chosen) is something to do.
    const profiles = Array.isArray(h.profiles) ? h.profiles : [];
    const choose = profiles.length > 1 && !profiles.some((/** @type {any} */ p) => p.id === h.profile);
    return row("hearts", name, choose ? "red" : "grey", h.off);
  }
  return row("hearts", name, "green", typeof h.favourites === "number"
    ? `On: your server's list has ${count(h.favourites, "favourite album")}.` : "On.");
}

/** A move's leftovers: the ones it couldn't take, once it has run. @param {any} move @param {string[]} bad */
const leftOf = (move, bad) => (move && !move.running ? move.done.filter((d) => bad.includes(d.result)) : []);

/** @param {LaterIn} l @returns {Row} */
function later(l) {
  const name = "Listen Later";
  if (!l.read) return row("later", name, "grey", "Not read yet.");
  if ("notRead" in l.read) return row("later", name, "red", `Your server's Listen Later can't be read: ${l.read.notRead}`);
  if (l.move && l.move.running) return row("later", name, "grey", `Moving Rouen's own onto your server's… ${l.move.done.length} of ${l.move.total}`);
  if (l.move && l.move.error) return row("later", name, "red", l.move.error);
  const left = leftOf(l.move, ["failed", "not-shown"]);
  if (left.length || l.rouen) {
    return row("later", name, "red", `${count(l.rouen || left.length, "album")} on Rouen's own list ${(l.rouen || left.length) === 1 ? "isn't" : "aren't"} on your server's yet`
      + (left.length ? `: ${said(left)}` : "; Rouen tries again each time it connects."));
  }
  return row("later", name, "green", `Your server's list: ${count(l.read.entries.length, "album")}.`);
}

/** @param {SmartIn} m @returns {Row} */
function smart(m) {
  const name = "Dynamic Playlists";
  if (!m.read) return row("smart", name, "grey", "Not read yet.");
  if ("notSent" in m.read) return m.read.notSent ? row("smart", name, "red", `Your server's smart playlists can't be read: ${m.read.notSent}`)
    : row("smart", name, "grey", "Native mode isn't running.");
  if (m.move && m.move.running) return row("smart", name, "grey", `Moving Rouen's onto your server… ${m.move.done.length} of ${m.move.total}`);
  if (m.move && m.move.error) return row("smart", name, "red", m.move.error);
  const left = leftOf(m.move, ["kept", "failed"]);
  if (left.length) return row("smart", name, "red", `${count(left.length, "Dynamic Playlist")} ${left.length === 1 ? "stays" : "stay"} Rouen's own: ${said(left)}`);
  if (m.rouen) return row("smart", name, "red", `${count(m.rouen, "Dynamic Playlist")} not on your server yet; Rouen tries again each time it connects.`);
  return row("smart", name, "green", `All of them your server's smart playlists: ${count(m.read.playlists.length, "smart playlist")}.`);
}

/** @param {PlaylistsIn} p @returns {Row} */
function playlists(p) {
  const name = "Playlists";
  if (!p.read) return row("playlists", name, "grey", "Not read yet.");
  if ("why" in p.read) return p.read.why ? row("playlists", name, "red", `Your server's playlists can't be read: ${p.read.why}`)
    : row("playlists", name, "grey", "Native mode isn't running.");
  if (p.copy && p.copy.running) return row("playlists", name, "grey", `Copying Rouen's own onto your server… ${p.copy.done.length} of ${p.copy.total}`);
  if (p.copy && p.copy.error) return row("playlists", name, "red", p.copy.error);
  // Copied but kept (tracks not found, or changed in Rouen meanwhile), skipped (Roon has the name), or failed: each stays
  // Rouen's own, said (§13).
  const left = p.copy && !p.copy.running ? p.copy.done.filter((d) => d.result === "failed" || d.result === "skipped"
    || (d.result === "copied" && !d.moved)).map((d) => (d.result !== "copied" ? d : Object.assign({}, d, { why: d.missing && d.missing.length
      ? `${count(d.missing.length, "track")} not found on your server` : "changed in Rouen while it was copied; your server has it as it was" }))) : [];
  if (left.length) return row("playlists", name, "red", `${count(left.length, "playlist")} of Rouen's own ${left.length === 1 ? "stays" : "stay"} in Rouen: ${said(left)}`);
  if (p.rouen) return row("playlists", name, "red", `${count(p.rouen, "playlist")} of Rouen's own not on your server yet; Rouen copies it each time it connects.`);
  return row("playlists", name, "green", `Your server's playlists: ${count(p.read.playlists.length, "playlist")}.`);
}

/** @param {Inputs["add"]} a @returns {Row} */
function add(a) {
  const name = "Add to library";
  if (!a) return row("add", name, "grey", "None asked for since Rouen started.");
  return a.ok ? row("add", name, "green", `Last: "${a.title}"${a.why ? ` (${a.why})` : ", taken"}.`)
    : row("add", name, "red", `Last: "${a.title}" wasn't sent: ${a.why}`);
}

/** What a control is called on the board. @type {Record<string, string>} */
const CONTROL = { play: "Play", pause: "Pause", playpause: "Play/pause", stop: "Stop", next: "Next", previous: "Previous",
  seek: "Seek", volume: "Volume", volumeBy: "Volume", mute: "Mute", settings: "Shuffle, repeat or Radio" };

/**
 * Playback controls (v1.9.65, native-remote.md §14.3): the last one, through your server and seen, or why not — what
 * the route did then (the official API, or only said) is its own, and not claimed here.
 * @param {any} status @param {Inputs["controls"]} c
 */
function controls(status, c) {
  const name = "Playback controls";
  if (!status.on) return row("controls", name, "grey", "Native mode isn't running.");
  if (!c) return row("controls", name, "grey", "None used since Rouen started.");
  const what = CONTROL[c.what] || c.what;
  return c.ok ? row("controls", name, "green", `Last: ${what}, through your server.`)
    : row("controls", name, "red", `Last: ${what} wasn't seen through your server: ${c.why}`);
}

/** What each source has given, in a breath: "tags 300, Discogs 800, your server 104, elsewhere 2" (a source the
 * board doesn't name — an older row with none — is not dropped from the sum it explains; the review). @param {Record<string, number>} by */
function bySource(by) {
  const NAMED = { file: "tags", discogs: "Discogs", roon: "your server" };
  const parts = Object.entries(NAMED).filter(([s]) => by[s]).map(([s, n]) => `${n} ${by[s].toLocaleString("en-GB")}`);
  const other = Object.entries(by).filter(([s]) => !(s in NAMED)).reduce((a, [, n]) => a + n, 0);
  return parts.concat(other ? [`elsewhere ${other.toLocaleString("en-GB")}`] : []).join(", ");
}
/** One fact held: how many albums, each once, and who gave it. @param {string} what @param {number} n @param {Record<string, number>} by */
const fact = (what, n, by) => `${what} for ${count(n, "album")}${n ? ` (${bySource(by)})` : ""}`;
/** The numbers and kinds Rouen holds, whoever said them. @param {ReleasesIn["counts"]} c */
function held(c) {
  if (!c || !c.albums) return "Rouen holds no catalogue numbers or kinds yet.";
  return `${fact("Numbers held", c.withCatno, c.catno)}; ${fact("kinds", c.withKinds, c.kinds)}.`;
}
/**
 * Catalogue numbers and kinds of release (v1.9.67-t4, catalogue.md §4; the row v1.9.67-t6): the walk of your
 * server's edit info after each library read — whole and kept, cut short and why, read but not kept, under way, or
 * not yet — and how many albums Rouen holds a number and a kind for, from each source (per album, the probe:
 * catalogue.md §4). The "roon" layer stays when native mode goes off: what was last read stands.
 * @param {any} status @param {ReleasesIn | null | undefined} r
 */
function releases(status, r) {
  const name = "Catalogue numbers and kinds";
  const what = held(r ? r.counts : null);
  if (!status.on) return row("releases", name, "grey", `Native mode isn't running: what was last read stands. ${what}`);
  const w = r && r.walk;
  if (w && w.running) return row("releases", name, "grey", w.pass ? `Reading your server's values: ${count(w.pass.at, "album")} of ${w.pass.albums.toLocaleString("en-GB")} so far, kept as they come… ${what}`
    : `Reading your server's values… ${what}`);
  if (!w || !w.last) return row("releases", name, "grey", `Your server's values not read yet: after the library read. ${what}`);
  const l = w.last;
  if (l.whole && !l.why) {
    const changed = l.kept && typeof l.kept.kept === "number" ? `, ${count(l.kept.kept, "change")}` : "";
    return row("releases", name, "green", `Your server's values read: ${count(l.read, "album")}${changed}. ${what}`);
  }
  // Out of room on a connection (edit-facts.js): not a fault — the pass goes on on the next one, of the walk's own since
  // 2.0.8-t5 (catalogue.md §4.1), opened as soon as the last is closed.
  if (!l.whole && l.next === "connection") {
    return row("releases", name, "grey", `Your server's values read for ${count(l.read, "album")} of ${l.albums.toLocaleString("en-GB")} so far, kept; the rest on the walk's next connection of its own, a part each, going on by itself. ${what}`);
  }
  // Read whole but not kept (the keeper threw), or cut short: each says how far it got; both are tried again ten
  // minutes on, a pass cut short going on where it stopped with what it read already kept (edit-facts.js, v1.9.68-t3).
  return row("releases", name, "red", l.whole ? `Your server's values read (${count(l.read, "album")}) but not kept: ${l.why}; tried again ten minutes on. ${what}`
    : `Your server's values cut short after ${count(l.read, "album")} of ${l.albums.toLocaleString("en-GB")}, those kept: ${l.why}; going on where it stopped ten minutes on. ${what}`);
}

/** Kinds named in a line: "album hearts, repeat". @param {Array<{ name: string }>} ks */
const names = (ks) => ks.map((k) => k.name).join(", ");
/**
 * The writes read back on their first since an update (first-writes.js, roon-native.md §3, 2.1.1-t10): each kind
 * checked, off and why, being read back, or not used yet. Red while one is off: it stays off until the next update.
 * @param {any} status @param {WritesIn | null | undefined} w
 */
function writes(status, w) {
  const name = "Checked since the last update";
  if (!status.on) return row("writes", name, "grey", "Native mode isn't running.");
  if (!w || w.since === null) return row("writes", name, "grey", "Waiting for the check after an update.");
  const off = w.kinds.filter((k) => k.state === "off"), checked = w.kinds.filter((k) => k.state === "checked");
  const checking = w.kinds.filter((k) => k.state === "checking"), unused = w.kinds.filter((k) => k.state === "unused");
  const rest = [checked.length ? `Read back as sent: ${names(checked)}.` : "", checking.length ? `Being read back: ${names(checking)}.` : "",
    unused.length ? `Not used since the update: ${names(unused)} (each read back on its first use).` : ""].filter(Boolean).join(" ");
  if (off.length) {
    return row("writes", name, "red", `Off until Rouen or your server updates again: ${off.map((k) => `${k.name} (${k.why})`).join("; ")}.${rest ? " " + rest : ""}`);
  }
  return row("writes", name, checked.length ? "green" : "grey", rest);
}

/** The board's rows, in the order the pane shows them. @param {Inputs} i @returns {Row[]} */
function boardRows(i) {
  return [connection(i.status), library(i.status), hearts(i.status), later(i.later), smart(i.smart), playlists(i.playlists), add(i.add),
    controls(i.status, i.controls || null), writes(i.status, i.writes), releases(i.status, i.releases)];
}

module.exports = { boardRows };
