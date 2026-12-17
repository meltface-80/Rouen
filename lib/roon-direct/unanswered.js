// @ts-check
"use strict";
/*
 * unanswered.js — what a write route says when its calls to your server threw (dev/design/roon-native.md §3, "A write
 * that threw is said as maybe done"), and what a read says (2.1.2-t11: not yet, asked again). Pure.
 *
 * Before 2.1.1-t3 every route said "That didn't reach your server", which a write that went out and got no answer in
 * time, or whose connection dropped while it waited, or that was taken before a later call of the same change threw,
 * may well have done: the person was told to try again a change that may already be made (a playlist add made twice).
 */

/**
 * The words for a write that threw: whatever was thrown, as it came, never protocol bytes (it carries none).
 * @param {unknown} e
 * @returns {string}
 */
function writeThrew(e) {
  const m = String((e && /** @type {any} */ (e).message) || e);
  return `That didn't finish (${m}), so Rouen can't tell whether your server did it. Look in Roon before trying again.`;
}

/**
 * The words for a read that threw (a version's page, its tracks: album-versions.md §3.3), which the page asks again:
 * "in time" only when it went unanswered (remoting.js request), not for a connection that closed while it waited or a
 * read not sent because too many calls were waiting.
 * @param {unknown} e
 * @returns {string}
 */
function readThrew(e) {
  const m = String((e && /** @type {any} */ (e).message) || e);
  return /did not answer/.test(m) ? `Your server didn't answer in time (${m}); asking again.` : `The read didn't finish (${m}); asking again.`;
}

module.exports = { writeThrew, readThrew };
