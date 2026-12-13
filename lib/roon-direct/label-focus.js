// @ts-check
"use strict";
/*
 * label-focus.js — L3 of dev/design/labels.md (§6, 2.0.9-t26): Roon's own Focus → Labels, read once by hand over
 * native mode's connection and set beside Rouen's labels. Read only: nothing is written, nothing subscribed to.
 *
 *   Library::GetAlbumQueryInfo(the profile in use, criteria with nothing required) → an AlbumQueryInfo, a live object
 *   (by reference) the server pushes; its FilteredTotalCount read from what it pushed → AlbumQueryInfo::GetLabels("")
 *   → a list of HistogramItem<string> { Value, Count, IsPriority }, by value → AlbumQueryInfo::Dispose(), sent once
 *   without waiting, on success or failure, and this side's copy let go. Its Changed event is never added to.
 *
 * The three calls are allowed for this probe only: through the guarded client's focusProbe() (methods.js FOCUS_SIG),
 * never its call(). Never run upstream nor captured, so the argument's and the answer's forms are this design's
 * reading; the answer says what the run showed of them (a capped list, an album counted under two labels).
 */
const { BinaryWriter, readFlexLong } = require("./wire");
const { field, memberOf, plain, waitFor } = require("./objects");
const { FOCUS_SIG } = require("./methods");
const { ALBUM_QUERY_CRITERIA } = require("./schemas");
const { inlineStruct } = require("./struct");
const { profileFor } = require("./session");
const { noRoom } = require("./find");
const { readAnswer, said } = require("./edit-info");

const SETTLE_MS = 4000, LIST_MAX = 100;
/** Lengths a server's list is often cut at: a histogram of exactly one of these may be capped. */
const ROUND = new Set([50, 100, 200, 250, 500, 1000, 2000, 5000, 10000]);

/** GetAlbumQueryInfo's arguments: the profile, then criteria holding only the language. @param {any} g @param {Buffer} profileId */
function queryInfoArgs(g, profileId) {
  const criteria = inlineStruct(g, ALBUM_QUERY_CRITERIA, [["string Sooloos.Broker.Api.AlbumQueryCriteria::UiLanguage", new BinaryWriter().string("en").toBuffer()]]);
  return Buffer.concat([new BinaryWriter().sooid(profileId).toBuffer(), criteria]);
}

/** GetLabels' argument: its text filter, empty (every label, if the server reads it so). */
const labelsArgs = () => new BinaryWriter().string("").toBuffer();

/**
 * The histogram's items as names and counts; an item not of that form is said as it came, and counted apart.
 * @param {any[]} items
 * @returns {{ labels: Array<{ name: string, albums: number, priority: boolean }>, odd: any[] }}
 */
function histogramOf(items) {
  /** @type {Array<{ name: string, albums: number, priority: boolean }>} */
  const labels = [];
  const odd = [];
  for (const it of items) {
    // A member an inline struct leaves out is its default (edit-info.js): no Value is null, no Count is 0.
    const raw = memberOf(it, "Value"), c = memberOf(it, "Count");
    const v = raw === undefined ? null : raw, n = c === undefined ? 0 : plain(c);
    if (it && typeof it === "object" && (typeof v === "string" || v === null) && typeof n === "number" && Number.isInteger(n) && n >= 0) {
      labels.push({ name: v === null ? "" : v, albums: n, priority: memberOf(it, "IsPriority") === true });
    } else {
      // Said member by member: a struct said whole is only its type's name.
      odd.push(it && typeof it === "object" && !Buffer.isBuffer(it)
        ? { members: Object.keys(it).filter((k) => k !== "$type").map((k) => k.slice(k.lastIndexOf("::") + 2)), value: said(v), count: said(memberOf(it, "Count")) }
        : said(it));
    }
  }
  return { labels, odd };
}

/**
 * Rouen's labels as the Labels screen has them: each group of the index (its key Rouen's group key, or a merge's
 * target) with its album count, how many of the library's albums are under one, and why the counts may be short.
 * @param {{ map: Map<string, { display: string, albums: Array<{ offset: number }> }>, building?: any, waitingForRoon?: any, builtAt?: number }} index
 * @param {number} albums  the library's album count
 * @param {boolean} [enabled]  Labels on in Settings (default true)
 */
function rouenLabelsOf(index, albums, enabled = true) {
  const offsets = new Set();
  const groups = [];
  for (const [key, e] of index.map) {
    groups.push({ key, name: e.display, albums: e.albums.length });
    for (const a of e.albums) offsets.add(a.offset);
  }
  /** @type {string[]} */
  const notes = [];
  if (!enabled) notes.push("Labels is off in Settings: Rouen keeps no labels, so its side is empty or out of date.");
  else if (!index.builtAt && !index.building) notes.push("Rouen's label scan hasn't run since Rouen started: its side holds only what was kept before.");
  if (index.building) notes.push("Rouen's label scan is running: its counts are still growing.");
  if (index.waitingForRoon) notes.push("Rouen's label scan is waiting for Roon's labels before asking the outside services: its counts are partial.");
  return { groups, albums, labelled: offsets.size, scanning: !!index.building, notes };
}

/**
 * Roon's labels beside Rouen's, matched by Rouen's group key (so "Warp" and "Warp Records" are one label, as on the
 * Labels screen). Roon's histogram counts albums per label, not which album has which: totals are compared.
 * @param {Array<{ name: string, albums: number }>} roon
 * @param {ReturnType<typeof rouenLabelsOf>} rouen
 * @param {(name: string) => string} groupKey
 */
function compareLabels(roon, rouen, groupKey) {
  /** @type {Map<string, { names: string[], albums: number }>} */
  const r = new Map();
  let unnamed = 0;
  for (const l of roon) {
    const k = groupKey(l.name);
    if (!k) { unnamed += l.albums; continue; }
    const e = r.get(k) || { names: [], albums: 0 };
    e.names.push(l.name);
    e.albums += l.albums;
    r.set(k, e);
  }
  const ours = new Map(rouen.groups.map((g) => [g.key, g]));
  const differing = [], roonOnly = [], rouenOnly = [];
  let same = 0;
  for (const [k, e] of r) {
    const o = ours.get(k);
    if (!o) roonOnly.push({ label: e.names.join(" / "), albums: e.albums });
    else if (o.albums === e.albums) same++;
    else differing.push({ label: o.name, roon: e.albums, rouen: o.albums, ...(e.names.length > 1 || e.names[0] !== o.name ? { roonNames: e.names } : {}) });
  }
  for (const [k, o] of ours) if (!r.has(k)) rouenOnly.push({ label: o.name, albums: o.albums });
  /** @template T @param {T[]} list @param {(x: T) => number} by */
  const top = (list, by) => list.sort((a, b) => by(b) - by(a)).slice(0, LIST_MAX);
  return {
    inBoth: { sameCount: same, differingCount: differing.length, differing: top(differing, (d) => Math.abs(d.roon - d.rouen)) },
    onlyRoon: { count: roonOnly.length, albums: roonOnly.reduce((s, x) => s + x.albums, 0), labels: top(roonOnly, (x) => x.albums) },
    onlyRouen: { count: rouenOnly.length, albums: rouenOnly.reduce((s, x) => s + x.albums, 0), labels: top(rouenOnly, (x) => x.albums) },
    ...(unnamed ? { roonUnnamedAlbums: unnamed } : {}),
    shownUpTo: LIST_MAX,
  };
}

/**
 * What the run showed of the forms this design read (§6): whether the list may be capped, and whether an album is
 * counted under two labels (the counts adding up to more albums than the library holds).
 * @param {Array<{ name: string, albums: number }>} labels @param {number | null} total
 * @param {number} [came]  the items that came, odd ones too (default: the labels)
 */
function readingOf(labels, total, came = labels.length) {
  const sum = labels.reduce((s, l) => s + l.albums, 0);
  const named = labels.filter((l) => l.name !== "");
  const unlabelled = labels.filter((l) => l.name === "").reduce((s, l) => s + l.albums, 0);
  return {
    items: came,
    countsAddUpTo: sum,
    mayBeCapped: came === 0
      ? "Nothing came: the empty filter may match no label, or the library has none."
      : ROUND.has(came)
        ? `${came} items came, a round number: the list may be cut short there.`
        : `${came} items came, not a round number: no sign of a cap.`,
    twoLabels: total === null
      ? "Unknown: the album count did not arrive."
      : sum > total
        ? `Yes: the counts add up to ${sum}, more than the ${total} albums, so an album is counted under each of its labels.`
        : `Not shown: the counts add up to ${sum} of ${total} albums.`,
    ...(unlabelled ? { emptyValueAlbums: unlabelled } : {}),
    albumsLabelled: total !== null && unlabelled && named.length ? total - unlabelled : null,
    ...(total !== null && unlabelled && named.length ? {} : { albumsLabelledWhy: total === null
      ? "Unknown: the album count did not arrive."
      : "Unknown: Roon's histogram counts albums per label, and gave no bucket of albums with none." }),
  };
}

/**
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, off: () => string | null,
 *           profile: () => string | null, log?: (line: string) => void, settleMs?: number }} deps
 */
function createLabelFocusProbe(deps) {
  const log = deps.log || (() => {});
  const settleMs = deps.settleMs || SETTLE_MS;
  let busy = false;
  return {
    /**
     * @param {{ rouen: ReturnType<typeof rouenLabelsOf>, groupKey: (name: string) => string }} o
     * @returns {Promise<any>}
     */
    async run(o) {
      const why = deps.off();
      if (why) return { error: why, status: 503 };
      if (busy) return { error: "A probe is already running; wait for it.", status: 409 };
      busy = true;
      try {
        return await deps.inTurn(async () => {
          const s = deps.link ? deps.link.session() : null;
          if (!s) return { error: "Native mode isn't connected to your server right now.", status: 503 };
          const full = noRoom(s);
          if (full) return { error: full, status: 503 };
          const { g, graph, root } = s;
          if (g.uncertain()) return { error: "The connection to your server is being checked.", status: 503 };
          if (!root.library) return { error: "The Core's graph arrived without its Library.", status: 503 };
          if (!root.profileId) return { error: "The Core's graph arrived without a profile.", status: 503 };
          // The household's profile (the read every probe makes); one chosen as nobody reads as the account's own, as the
          // library is the same for every profile and a Sooid must be sent.
          const pid = /** @type {Buffer} */ (profileFor({ profiles: root.profiles || [], profileId: root.profileId }, deps.profile()) || root.profileId);
          const focus = g.focusProbe();
          const t0 = Date.now();
          /** @type {Record<string, any>} */
          const out = { readOnly: true, design: "dev/design/labels.md §6" };
          const res = await focus.call(root.library.oid, FOCUS_SIG.queryInfo, queryInfoArgs(g, pid));
          if (!res.success) return Object.assign(out, { error: `Your server refused the album query info ("${res.status}").` });
          const r = readFlexLong(res.payload, 0);
          if (!r || r[0] < 2n) return Object.assign(out, { error: "Your server's album query info came back with no object." });
          const qid = r[0];
          try {
            const q = await waitFor(settleMs, () => { const x = graph.get(qid); return x && x.loaded ? x : undefined; });
            const total = q ? plain(field(q, "FilteredTotalCount")) : undefined;
            out.roon = { albums: typeof total === "number" ? total : null,
              object: q ? { arrived: true, members: Object.keys(q.fields).map((k) => k.slice(k.lastIndexOf("::") + 2)) } : { arrived: false } };
            const lr = await focus.call(qid, FOCUS_SIG.labels, labelsArgs());
            if (!lr.success) return Object.assign(out, { error: `Your server refused the labels ("${lr.status}").` });
            const got = readAnswer(graph, lr.payload);
            if ("undecoded" in got) return Object.assign(out, { error: "Your server's labels couldn't be read.", answer: got });
            const h = histogramOf(got.items);
            out.roon.form = got.form;
            out.roon.labels = h.labels.filter((l) => l.name !== "").length;
            if (h.odd.length) out.roon.oddItems = { count: h.odd.length, first: h.odd.slice(0, 5) };
            out.reading = readingOf(h.labels, out.roon.albums, got.items.length);
            out.roon.albumsLabelled = out.reading.albumsLabelled;
            out.rouen = { labels: o.rouen.groups.length, albums: o.rouen.albums, albumsLabelled: o.rouen.labelled,
              ...(o.rouen.notes.length ? { notes: o.rouen.notes } : {}) };
            out.compared = compareLabels(h.labels.filter((l) => l.name !== ""), o.rouen, o.groupKey);
            out.roonLabels = h.labels.slice().sort((a, b) => b.albums - a.albums).slice(0, LIST_MAX)
              .map((l) => (l.name === "" ? { ...l, name: "(no label)" } : l));
          } finally {
            // Let go on this side first, so a send that throws leaves no copy; then on the server, once, whatever happened
            // above. A send that throws is said, not raised: it would replace the error, or the answer, it came after.
            graph.forget(qid);
            try {
              out.disposed = focus.callNoReply(qid, FOCUS_SIG.dispose, Buffer.alloc(0)) ? "sent" : "not sent: the connection had closed";
            } catch (e) {
              out.disposed = "not sent: " + String(e && /** @type {any} */ (e).message);
            }
          }
          out.ms = Date.now() - t0;
          log(`label focus probe: ${out.roon && out.roon.labels !== undefined ? out.roon.labels + " Roon labels" : "no labels read"}`);
          return out;
        });
      } finally {
        busy = false;
      }
    },
  };
}

module.exports = { createLabelFocusProbe, rouenLabelsOf, compareLabels, histogramOf, readingOf, queryInfoArgs, labelsArgs };
