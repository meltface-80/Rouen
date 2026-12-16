// @ts-check
"use strict";
/*
 * first-places.js — where the first play or playlist change of each kind after an update landed, read back
 * (dev/design/roon-native.md §3, 2.1.1-t22; the owner, 2026-12-16: "Yes, add them to the read-back").
 *
 * Add Next and Queue send PlayParameters' Priority as a plain number (PlayPriority: Next 3, Queue 4); an add to a Roon
 * playlist sends InsertionPoint End (1), and a playlist move After (2) or Before (3). Were an update of Rouen or of the
 * server to change what one of those numbers means, the server would still take it, and put the tracks somewhere else.
 * So, as first-writes.js has it for hearts, Listen later, queue moves and repeat, the first of each kind after an update
 * is read back before a second is sent:
 *
 *   gated(first, kind, write, say)   a write let through by first-writes.js, its first since an update judged and told
 *   readBack(d, s, judge)            a read a turn, READS at most, SETTLE_MS apart, on the session the write was sent on
 *   endMark / endRead                a playlist's last track before an add, and where it stands after
 *
 * A play's are first-queue.js's (apart, as the queue's reads bring in smart.js, which needs playlists.js, which needs
 * this). A playlist move is read back by playlist-edit.js, as every move is; it is gated here.
 */
const { readItemsPage, PAGE, PAGE_ROOM } = require("./playlist-items");

const READS = 3;
const SETTLE_MS = 1000;

/**
 * @typedef {"shown" | "otherwise" | null} Verdict  null: not read back, nothing known
 * @typedef {ReturnType<typeof import("./first-writes").createFirstWrites>} FirstWrites
 * @typedef {keyof typeof import("./first-writes").KINDS} Kind
 * @typedef {{ count: number, last: string }} EndMark  the playlist's length and its last item's id
 * @typedef {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>,
 *             sleep?: (ms: number) => Promise<void>, settleMs?: number }} Reader
 */

/**
 * A write of `kind` let through by first-writes.js; when it is the kind's first since an update, its read-back judged
 * and told. A first ends shown, otherwise or unknown, however the write ends.
 * A second of the kind while the first is read back waits for it (first-writes.js turn), as Listen later's does; that
 * wait is the only one, so a kind already checked goes with no wait, in the order asked.
 * @template T
 * @param {FirstWrites | undefined} first  none: every write goes, unread
 * @param {Kind} kind
 * @param {(firstOne: boolean) => Promise<{ out: T, check?: () => Promise<Verdict> }>} write
 *   check: given when the write was sent and where it landed can be read back
 * @param {{ refused: (why: string, status: number) => T, off: string, wrong: (out: T) => T }} say
 *   refused: what a write the gate stops answers; off: why the kind is off once a first reads back otherwise; wrong:
 *   what that first answers (it was made, somewhere else)
 * @returns {Promise<T>}
 */
async function gated(first, kind, write, say) {
  let g = first ? first.gate(kind) : { go: /** @type {const} */ (true), first: false };
  if (first && "checking" in g) g = await first.turn(kind);
  if ("why" in g) return say.refused(g.why, g.status);
  /** @type {Verdict} */
  let verdict = null;
  try {
    const r = await write(g.first);
    if (g.first && r.check) verdict = await r.check();
    return verdict === "otherwise" ? say.wrong(r.out) : r.out;
  } finally {
    if (g.first && first) {
      if (verdict === "shown") first.shown(kind);
      else if (verdict === "otherwise") first.otherwise(kind, say.off);
      else first.unknown(kind);
    }
  }
}

/**
 * Read back until a read shows the write where it was sent, a read a turn, READS at most; the last read's verdict
 * otherwise. Never throws: what was written was taken, and a read that fails only leaves it not known.
 * @param {Reader} d @param {any} s the session it was sent on @param {() => Promise<Verdict>} judge one read, in the turn
 * @returns {Promise<Verdict>}
 */
async function readBack(d, s, judge) {
  const sleep = d.sleep || ((/** @type {number} */ ms) => new Promise((r) => { setTimeout(r, ms); }));
  /** @type {Verdict} */
  let last = null;
  for (let i = 0; i < READS; i++) {
    await sleep(d.settleMs ?? SETTLE_MS);
    /** @type {Verdict | "gone"} */
    let v = null;
    try {
      v = await d.inTurn(async () => ((d.link ? d.link.session() : null) === s ? judge() : "gone"));
    } catch (e) {
      v = null;   // a read that threw is one not made: the write stands, and its place is not known from it
    }
    if (v === "gone") return null;   // another connection: nothing read on this one says where it went
    if (v === "shown") return "shown";
    last = v;
  }
  return last;
}

/**
 * The page of a playlist holding place `at`: its length, its first place, and each item's id; null when it can't be
 * read (too little room on the connection, refused, no count).
 * @param {any} s @param {Buffer} pid @param {bigint} plOid @param {number} at @param {typeof readItemsPage} page @param {number} timeoutMs
 * @returns {Promise<{ count: number, first: number, ids: string[] } | null>}
 */
async function pageAt(s, pid, plOid, at, page, timeoutMs) {
  if (s.graph.maxObjects - s.graph.objects.size < PAGE_ROOM) return null;
  const p = Math.floor(Math.max(0, at) / PAGE);
  const got = await page(s, { pid, known: null, timeoutMs, page: p, want: PAGE }, plOid);
  if ("error" in got || got.count === null) return null;
  return { count: got.count, first: p * PAGE, ids: got.ids };
}

/**
 * A playlist's length and last item before an add at its end; null when there is no last item to tell the end from the
 * start by (an empty playlist), or it can't be read. By the add, in its turn.
 * @param {any} s @param {Buffer} pid @param {bigint} plOid @param {number | null} listed the length the list said
 * @param {typeof readItemsPage} [page] @param {number} [timeoutMs]
 * @returns {Promise<EndMark | null>}
 */
async function endMark(s, pid, plOid, listed, page = readItemsPage, timeoutMs = 8000) {
  let p = await pageAt(s, pid, plOid, (listed || 1) - 1, page, timeoutMs);
  if (!p || p.count === 0) return null;
  const at = p.count - 1;
  if (Math.floor(at / PAGE) * PAGE !== p.first) p = await pageAt(s, pid, plOid, at, page, timeoutMs);
  const last = p ? p.ids[at - p.first] : undefined;
  return last ? { count: at + 1, last } : null;
}

/**
 * One read of the playlist after the add, judged: shown when it is longer and its old last item still stands where it
 * stood (what was added went after it); otherwise when its old last item is still its last (what was added went before
 * it); null when it isn't longer yet, or the item stands anywhere else. In a turn.
 * @param {any} s @param {Buffer} pid @param {bigint} plOid @param {EndMark} mark
 * @param {typeof readItemsPage} [page] @param {number} [timeoutMs]
 * @returns {Promise<Verdict>}
 */
async function endRead(s, pid, plOid, mark, page = readItemsPage, timeoutMs = 8000) {
  const p = await pageAt(s, pid, plOid, mark.count - 1, page, timeoutMs);
  if (!p || p.count <= mark.count) return null;
  if (p.ids[mark.count - 1 - p.first] === mark.last) return "shown";
  const end = p.count - 1;
  const q = Math.floor(end / PAGE) * PAGE === p.first ? p : await pageAt(s, pid, plOid, end, page, timeoutMs);
  return q && q.ids[end - q.first] === mark.last ? "otherwise" : null;
}

module.exports = { gated, readBack, endMark, endRead, READS, SETTLE_MS };
