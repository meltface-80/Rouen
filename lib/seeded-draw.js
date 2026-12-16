// @ts-check
"use strict";
/*
 * seeded-draw.js — the random draws made from the album index: Random albums (Home's row and its wall, one daily
 * draw), "Not played in N months", and the orders a seed makes of a list. Moved out of index.js in 2.1.1-t16 with the
 * fix for #693: one of each album.
 *
 * An album the library holds twice (from its files and from Qobuz, or two Qobuz copies) is two records with the
 * same title and artist. The draw orders records by a hash of title + artist, so the two had the same rank: every
 * draw that took one took the other, next to it ("Pink Moon", "Pink Moon"). A draw now takes one record of each
 * album, by the album identity the caller gives (index.js passes listenKey, the identity plays are counted by:
 * listening.md §5).
 *
 *   seededRank(str, seed)              a polynomial hash of str, seeded: a deterministic order, used for paging
 *   seededMix(str, seed)               seededRank scrambled: a seed that is its own order (see below)
 *   seededPick(pool, want, seed, key)  `want` records, one of each album, in the seed's order
 *   freePick(pool, want, key, rand?)   `want` records, one of each album, drawn afresh
 *   draw(pool, want, seed, key)        seededPick with a seed, freePick without
 *   requestSeed(raw)                   the seed a request asked for, or null
 */

/**
 * @typedef {{ nTitle?: string, nArtist?: string }} DrawRecord
 * @typedef {(al: any) => string | null | undefined} KeyOf  an album's identity; null: a record that is only itself
 */

/**
 * Deterministic shuffle: paging must not reshuffle between requests, so the order is a pure function of (album, seed)
 * rather than Math.random().
 * @param {string} str @param {number} seed
 */
function seededRank(str, seed) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) { h = (h * 31 + str.charCodeAt(i)) >>> 0; }
  return h;
}

/**
 * A seeded CHOICE, for the rows that are random but have to be re-readable (v1.8.65). "Random albums" and "Not played
 * in 6 months" are a random pick the user is looking at, and a live screen re-reads them when the data behind them
 * moves — a badge, a play. A re-read that re-rolled the pick would swap every tile under the user for nothing they
 * could see. With a seed the row is a pure function of (seed, library): the same albums in the same order, less any
 * that stopped qualifying — an album played drops out of "Not played" and the next takes the last place, and nothing
 * else moves. A new seed is a new pick.
 *
 * seededRank alone shuffles badly for this. It is a polynomial hash whose first term is the seed, so every key of the
 * same length is offset by the same amount: a new seed rotates each length's order rather than reshuffling it.
 * murmur3's finaliser (fmix32) scrambles that, making each seed its own order.
 * @param {string} str @param {number} seed
 */
function seededMix(str, seed) {
  let h = seededRank(str, seed);
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * The first `want` records of `ordered`, one of each album: a record whose album is already taken is passed over.
 * @template T @param {Iterable<T>} ordered @param {number} want @param {KeyOf} keyOf @returns {T[]}
 */
function oneEach(ordered, want, keyOf) {
  /** @type {T[]} */
  const out = [];
  const taken = new Set();
  for (const al of ordered) {
    if (out.length >= want) break;
    const k = keyOf(al);
    if (k !== null && k !== undefined) {
      if (taken.has(k)) continue;
      taken.add(k);
    }
    out.push(al);
  }
  return out;
}

/**
 * `want` records of `pool` in the seed's order, one of each album. Ranked by title + artist, as before, so two records
 * of one album rank together and the first in the pool's order is the one drawn.
 * @template {DrawRecord} T
 * @param {T[]} pool @param {number} want @param {number} seed @param {KeyOf} keyOf @returns {T[]}
 */
function seededPick(pool, want, seed, keyOf) {
  const ranked = pool.map((al) => ({ al, r: seededMix(String(al.nTitle || "") + String(al.nArtist || ""), seed) }))
    .sort((a, b) => a.r - b.r)
    .map((x) => x.al);
  return oneEach(ranked, want, keyOf);
}

/**
 * `want` records of `pool` drawn afresh, one of each album: the pool shuffled only as far as the draw needs (a partial
 * Fisher–Yates over its places), so a large library costs one array of places, not a sort.
 * @template T @param {T[]} pool @param {number} want @param {KeyOf} keyOf @param {() => number} [rand]
 * @returns {T[]}
 */
function freePick(pool, want, keyOf, rand = Math.random) {
  const places = pool.map((_, i) => i);
  function* shuffled() {
    for (let i = 0; i < places.length; i++) {
      const j = i + Math.floor(rand() * (places.length - i));
      const t = places[i]; places[i] = places[j]; places[j] = t;
      yield pool[places[i]];
    }
  }
  return oneEach(shuffled(), want, keyOf);
}

/**
 * The draw a request asked for: the seeded one when it gave a seed, a fresh one otherwise.
 * @template {DrawRecord} T @param {T[]} pool @param {number} want @param {number | null | undefined} seed
 * @param {KeyOf} keyOf @returns {T[]}
 */
function draw(pool, want, seed, keyOf) {
  return seed !== null && seed !== undefined ? seededPick(pool, want, seed, keyOf) : freePick(pool, want, keyOf);
}

/**
 * The seed a request asked for, or null for "a fresh random pick" — so every caller that sends none is served exactly
 * as before.
 * @param {any} raw @returns {number | null}
 */
function requestSeed(raw) {
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

module.exports = { seededRank, seededMix, seededPick, freePick, draw, requestSeed, oneEach };
