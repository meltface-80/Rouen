// @ts-check
"use strict";
/*
 * playlist-edit.js — a Roon playlist's tracks moved and removed from its page (2.0.4-t13, dev/design/playlist-edit.md
 * §4.2). The owner, 2026-11-10: "I don't see a way to reorder tracks or delete tracks from playlists". The two methods
 * were proven by the probe on the owner's server first (playlist-edit-probe.js, §3.1).
 *
 * A row is named by its place in the playlist and its title: the page's rows come from the official API, which knows
 * no item ids, and an item's object id belongs to one connection. Each change:
 *   in one turn: the playlist, editable (playlists.js) → the page holding each place (playlist-items.js) → a title not
 *   the one named is stale, and nothing is sent → Playlists::MoveItems or Playlists::RemoveItems;
 *   then read back, a read a turn, until it shows (by the item's id) or five reads have passed.
 * Changes go one at a time, across the server.
 *
 * A move's place (After 2, Before 3) is a plain number: the first move after an update is judged by its read-back
 * (first-places.js, roon-native.md §3, 2.1.1-t22) — shown, moves are checked; read and not shown, the page otherwise as
 * it was, moves are off until Rouen or the server updates again, removing still works; anything else, not known.
 */
const { SIG, playlistArgs } = require("./methods");
const { readItemsPage, PAGE, PAGE_ROOM } = require("./playlist-items");
const { norm } = require("./playlist-artists");
const { profileFor } = require("./session");
const { writeThrew } = require("./unanswered");
const { gated } = require("./first-places");

const READS = 5;
const NOT_TAKEN = "Roon didn't take that change.";
const STALE = "This playlist has changed since it was opened; reopen it.";
/** Read-backs that all failed: the change may have been made, and the page can't say. */
const UNSEEN = "Your server didn't let Rouen read the playlist back to see the change; reopen it to see whether it was made.";
/** The first move since an update read back and not there (§3). */
const MOVES_OFF = "Your server's playlist didn't show Rouen's first move since the last update where it was sent, so moving tracks in Roon playlists is off until Rouen or your server updates again; removing them still works. Reopen the playlist to see where the track went.";

/**
 * @typedef {{ ok: true } | { ok: false, error: string, status: number, stale?: true }} Answer
 * @typedef {{ oid: string, title: string }} Item
 */

/**
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>,
 *           profile: () => string | null,
 *           playlists: { editable(id: string): Promise<{ s: any, svc: any, pl: { oid: bigint, id: string, name: string } } | { notSent: string }> },
 *           log?: (line: string) => void, timeoutMs?: number, settleMs?: number, sleep?: (ms: number) => Promise<void>,
 *           page?: typeof readItemsPage, first?: import("./first-places").FirstWrites }} deps
 *   page: stands in for playlist-items.js's readItemsPage in tests; first: a move's first after an update judged by its
 *   read-back (first-writes.js), none: each goes as before
 */
function createPlaylistEdit(deps) {
  const log = deps.log || (() => {});
  const timeoutMs = deps.timeoutMs || 8000;
  const settleMs = deps.settleMs ?? 1000;
  const sleep = deps.sleep || ((ms) => new Promise((r) => { setTimeout(r, ms); }));
  const page = deps.page || readItemsPage;
  /** The change before this one, settled or not: each waits for it. */
  let chain = Promise.resolve();

  /** @param {string} error @param {number} status @returns {Answer} */
  const no = (error, status) => ({ ok: false, error, status });

  /**
   * The items on the page holding `at`, and the playlist's count; or why not. By a caller in its turn.
   * @param {any} s @param {Buffer} pid @param {bigint} oid @param {number} at
   * @returns {Promise<{ count: number, first: number, items: Array<Item | null> } | { why: Answer }>}
   */
  async function pageOf(s, pid, oid, at) {
    if (s.graph.maxObjects - s.graph.objects.size < PAGE_ROOM) {
      return { why: no("Rouen's copy of what your server has sent on this connection is nearly full; this waits for the next connection.", 503) };
    }
    const p = Math.floor(at / PAGE);
    const got = await page(s, { pid, known: null, timeoutMs, page: p, want: PAGE }, oid);
    if ("error" in got) return { why: no(got.error, 502) };
    if (got.count === null) return { why: no("Your server didn't say how many tracks the playlist has.", 502) };
    const items = got.items.map((it, i) => ("arrived" in it ? null : { oid: got.ids[i], title: it.title }));
    return { count: got.count, first: p * PAGE, items };
  }

  /**
   * The item at a place, when it is the title named and the playlist the length the page has; or why not (stale: the
   * playlist changed, or holds tracks the page's rows don't, which would shift every place after them: the review).
   * From the page given when it holds the place, else read. By a caller in its turn.
   * @param {any} s @param {Buffer} pid @param {bigint} oid @param {{ at: number, title: string, count?: number }} want
   * @param {{ count: number, first: number, items: Array<Item | null> }} [read]  a page already read
   * @returns {Promise<{ item: Item, count: number, page: { count: number, first: number, items: Array<Item | null> } } | { why: Answer }>}
   */
  async function itemAt(s, pid, oid, want, read) {
    const holds = read && Math.floor(want.at / PAGE) * PAGE === read.first;
    const got = holds && read ? read : await pageOf(s, pid, oid, want.at);
    if ("why" in got) return got;
    const stale = { why: /** @type {Answer} */ ({ ok: false, error: STALE, status: 409, stale: true }) };
    if (want.at >= got.count || (want.count !== undefined && want.count !== got.count)) return stale;
    const item = got.items[want.at - got.first];
    if (!item) return { why: no("Your server didn't send that track in time; try again.", 502) };
    if (norm(item.title) !== norm(want.title)) return stale;
    return { item, count: got.count, page: got };
  }

  /**
   * The playlist, editable, and its session and profile; or why not. By a caller in its turn.
   * @param {string} id
   * @returns {Promise<{ why: Answer } | { s: any, svc: any, pl: { oid: bigint, id: string, name: string }, pid: Buffer }>}
   */
  async function open(id) {
    const e = await deps.playlists.editable(id);
    if ("notSent" in e) return { why: no(e.notSent || "Native mode is off.", 503) };
    const pid = profileFor({ profiles: e.s.root.profiles || [], profileId: e.s.root.profileId }, deps.profile());
    if (!Buffer.isBuffer(pid)) return { why: no("Your server sent no profile.", 503) };
    return { s: e.s, svc: e.svc, pl: e.pl, pid };
  }

  /**
   * Read back until `shown` holds, a read a turn, on the session the change was sent on. A read that fails (a query
   * not answered in time, a page refused) is one of the five, not the end (the review): the next may show it.
   * @param {any} s @param {() => Promise<boolean | { why: Answer }>} shown
   * @returns {Promise<Answer>}
   */
  async function believe(s, shown) {
    let seen = false;
    for (let i = 0; i < READS; i++) {
      await sleep(settleMs);
      const r = await deps.inTurn(async () => {
        const now = deps.link ? deps.link.session() : null;
        if (now !== s) return { gone: true };
        return shown();
      });
      if (r === true) return { ok: true };
      if (r && typeof r === "object" && "gone" in r) {
        return no("The connection to your server changed before the change could be seen; reopen the playlist to see whether it was made.", 502);
      }
      if (r === false) seen = true;
    }
    // Read and not there: not taken. Never read: not known either way.
    return no(seen ? NOT_TAKEN : UNSEEN, 502);
  }

  /** One change after another. @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
  function inOrder(fn) {
    const run = chain.then(fn, fn);
    // The next waits for this one, however it ends; its own outcome goes to its caller.
    chain = run.then(() => {}, () => {});
    return run;
  }

  /** @param {any} e @returns {Answer} */
  const thrown = (e) => no(writeThrew(e), 502);   // it may have been taken (roon-native.md §3)

  return {
    /**
     * The track at `from` moved to `to` (its place once moved), believed when the playlist read back shows it.
     * @param {{ id: string, from: number, fromTitle: string, to: number, toTitle: string, count?: number }} o
     *   count: how many tracks the page has, when it has them all: the playlist read must be as long
     * @returns {Promise<Answer>}
     */
    move(o) {
      return inOrder(() => gated(deps.first, "playlistMoves", async () => {
        try {
          const sent = await deps.inTurn(async () => {
            const at = await open(o.id);
            if ("why" in at) return at;
            const a = await itemAt(at.s, at.pid, at.pl.oid, { at: o.from, title: o.fromTitle, count: o.count });
            if ("why" in a) return a;
            // Both places on one page (the usual case): read once (the review).
            const b = await itemAt(at.s, at.pid, at.pl.oid, { at: o.to, title: o.toTitle, count: o.count }, a.page);
            if ("why" in b) return b;
            // Down: after the track now at its new place; up: before it.
            const where = o.to > o.from ? "after" : "before";
            const r = await at.s.g.call(at.svc.oid, SIG.moveItems, playlistArgs.moveItems(at.pl.oid, [BigInt(a.item.oid)], where, BigInt(b.item.oid)));
            if (!r.success) return { why: no(`Your server refused the move ("${r.status}").`, 502) };
            log(`playlist edit: moved ${o.from + 1} to ${o.to + 1} in "${at.pl.name}"`);
            return { s: at.s, pid: at.pid, oid: at.pl.oid, moved: a.item.oid, count: a.count, before: a.page };
          });
          if ("why" in sent) return { out: sent.why };
          // The page as it was but for the move, the moved track on it and not at its old place (nor its new: shown):
          // put elsewhere, nothing else changed it while it was read back (as queue-edit.js has it). Still at its old
          // place is a move not taken (the review). Only a page that held both places, every item on it come: else not known.
          const others = (/** @type {Array<Item | null>} */ items) => items.map((it) => (it ? it.oid : null)).filter((x) => x !== sent.moved);
          const was = others(sent.before.items);
          const still = (/** @type {{ count: number, first: number, items: Array<Item | null> }} */ got) => {
            const at = got.first + got.items.findIndex((it) => !!it && it.oid === sent.moved);
            return got.first === sent.before.first && got.count === sent.count && !was.includes(null) && at >= got.first
              && at !== o.from && others(got.items).join(",") === was.join(",");
          };
          let clean = false;
          const answer = await believe(sent.s, async () => {
            const got = await pageOf(sent.s, sent.pid, sent.oid, o.to);
            if ("why" in got) return got;
            const here = got.items[o.to - got.first];
            const shown = got.count === sent.count && !!here && here.oid === sent.moved;
            if (!shown) clean = still(got);
            return shown;
          });
          // Otherwise only when the page read back was as it was but for the move; else not known (§3).
          /** @type {import("./first-places").Verdict} */
          const verdict = answer.ok ? "shown" : "error" in answer && answer.error === NOT_TAKEN && clean ? "otherwise" : null;
          return { out: answer, check: async () => verdict };
        } catch (e) {
          return { out: thrown(e) };
        }
      }, { refused: (why, status) => no(why, status), off: MOVES_OFF, wrong: () => no(MOVES_OFF, 502) }));
    },

    /**
     * The track at `at` removed, believed when the playlist read back is one shorter and it is gone from its page.
     * @param {{ id: string, at: number, title: string, count?: number }} o  count: as move's
     * @returns {Promise<Answer>}
     */
    remove(o) {
      return inOrder(async () => {
        try {
          const sent = await deps.inTurn(async () => {
            const at = await open(o.id);
            if ("why" in at) return at;
            const a = await itemAt(at.s, at.pid, at.pl.oid, { at: o.at, title: o.title, count: o.count });
            if ("why" in a) return a;
            // No answer comes (the catalogue gives it no callback): what it did is read back.
            at.s.g.callNoReply(at.svc.oid, SIG.removeItems, playlistArgs.removeItems(at.pl.oid, [BigInt(a.item.oid)]));
            log(`playlist edit: removed ${o.at + 1} from "${at.pl.name}"`);
            return { s: at.s, pid: at.pid, oid: at.pl.oid, gone: a.item.oid, count: a.count };
          });
          if ("why" in sent) return sent.why;
          const left = sent.count - 1;
          return await believe(sent.s, async () => {
            const got = await pageOf(sent.s, sent.pid, sent.oid, Math.max(0, Math.min(o.at, left - 1)));
            if ("why" in got) return got;
            return got.count === left && !got.items.some((it) => it && it.oid === sent.gone);
          });
        } catch (e) {
          return thrown(e);
        }
      });
    },
  };
}

module.exports = { createPlaylistEdit, NOT_TAKEN, STALE, UNSEEN, MOVES_OFF };
