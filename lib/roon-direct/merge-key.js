// @ts-check
"use strict";
/*
 * merge-key.js — Roon's KeyNameHelper.DefaultMergeKey (Base.dll), the key by which its official browse counts two
 * artist names as one when it writes a track's line (Universe.cs MakeTrackItem; dev/design/native-remote.md §19.5).
 *
 * Each UTF-16 unit of the name in turn: punctuation or a symbol becomes a space; it is lowercased (invariant, one unit
 * for one); white space is dropped; below U+0300 it goes through Roon's table (accents folded, æ → ae, ß → ss, and
 * Roon's own slips kept: most of U+01D3–U+02FF becomes "a", as its table makes it); from U+0300 it is kept as is. The table below is Roon's, read from its code for every unit below U+0300 (test/lib/roon-merge-key.json);
 * punctuation and symbols are told apart by this engine's Unicode tables, which name a dozen rare units that Roon's
 * runtime does not (the test lists them).
 */

/** Roon's table where it differs from the unit lowercased: "first-last:key", hexadecimal, a space between. */
const RUNS = "0: b5:mu ba:o c0-c5:a c6:ae c7:c c8-cb:e cc-cf:i d1:n d2-d6:o d8:o d9-dc:u df:ss e0-e5:a e6:ae e7:c "
  + "e8-eb:e ec-ef:i f1:n f2-f6:o f8:o f9-fc:u 100-105:a 106-10d:c 10e-111:d 112-11b:e 11c-123:g 124-127:h 128-12f:i "
  + "131:i 132-133:ij 134-135:j 136-138:k 139-142:l 143-14b:n 14c-151:o 152-153:oe 154-159:r 15a-161:s 162-167:t "
  + "168-173:u 174-175:w 176-177:y 179-17f:z 181:a 186:a 189-18a:a 18e-190:a 193-194:a 196-197:a 19c-19d:a 19f:a "
  + "1a6:a 1a9:a 1ae:a 1b1-1b2:a 1b7:a 1cd-1ce:a 1cf-1d0:i 1d1-1d2:o 1d3-1e1:a 1ea-1eb:o 1fa-1fb:a 1fc-1fd:ae "
  + "1fe-21f:a 221-239:a 23b-23c:a 23f-242:a 244-2c1:a 2c6-2d1:a 2e0-2e4:a 2ec:a 2ee:a";

/** @type {Map<number, string>} */
const TABLE = new Map();
for (const run of RUNS.split(" ")) {
  const [span, key] = run.split(":");
  const [first, last = first] = span.split("-").map((h) => parseInt(h, 16));
  for (let c = first; c <= last; c++) TABLE.set(c, key);
}

const PUNCTUATION_OR_SYMBOL = /[\p{P}\p{S}]/u;
/** .NET's char.IsWhiteSpace: the space separators, line and paragraph separators, U+0009–U+000D and U+0085. */
const WHITE = /[\p{Zs}\p{Zl}\p{Zp}\t-\r\u0085]/u;

/**
 * A name's merge key, as Roon makes it.
 * @param {string} name
 * @returns {string}
 */
function mergeKey(name) {
  let out = "";
  for (let i = 0; i < name.length; i++) {
    let ch = name[i];
    if (PUNCTUATION_OR_SYMBOL.test(ch)) continue;   // a space, which is then dropped
    ch = ch.toLowerCase()[0];
    if (WHITE.test(ch)) continue;
    // Roon's table ends at U+0300: a unit past it, or not in it, is kept as it is.
    out += TABLE.get(ch.charCodeAt(0)) ?? ch;
  }
  return out;
}

module.exports = { mergeKey };
