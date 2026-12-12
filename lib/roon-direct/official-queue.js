// @ts-check
"use strict";
/*
 * official-queue.js — a zone's queue read once through the official API (2.0.9-t13, dev/design/queue-select.md §2.2),
 * as GET /api/queue reads it: subscribed, answered on the first "Subscribed", and unsubscribed at once, so no
 * subscription is left for the Core to keep pushing to. The one playing first.
 */

/**
 * @param {any} core  paired Core, or null
 * @param {string} zoneId
 * @param {number} [ms]  how long the first answer is waited for
 * @returns {Promise<{ items: Array<{ queue_item_id: any, title: string }> } | { error: string }>}
 */
function readOfficialQueue(core, zoneId, ms = 5000) {
  if (!core) return Promise.resolve({ error: "Not paired with Roon Core." });
  return new Promise((resolve) => {
    let done = false;
    /** @type {any} */
    let sub = null;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const finish = (/** @type {any} */ answer) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(answer);
      if (sub) {
        try { sub.unsubscribe(() => {}); } catch (e) { /* the socket is gone, and the subscription with it */ }
      }
    };
    timer = setTimeout(() => finish({ error: "The official queue didn't answer within " + ms / 1000 + " s." }), ms);
    try {
      sub = core.services.RoonApiTransport.subscribe_queue(zoneId, 100, (/** @type {string} */ response, /** @type {any} */ msg) => {
        if (response === "Subscribed") {
          finish({ items: ((msg && msg.items) || []).map((/** @type {any} */ it) => ({ queue_item_id: it.queue_item_id,
            title: (it.three_line && it.three_line.line1) || (it.one_line && it.one_line.line1) || "" })) });
        } else if (response && response !== "Changed" && response !== "Unsubscribed") {
          finish({ error: "The official queue refused: " + response });
        }
      });
      // An answer delivered inside subscribe_queue itself ran finish() before `sub` was set: unsubscribe now.
      if (done && sub) {
        try { sub.unsubscribe(() => {}); } catch (e) { /* the socket is gone, and the subscription with it */ }
      }
    } catch (e) {
      finish({ error: "The official queue couldn't be asked: " + String((e && /** @type {any} */ (e).message) || e) });
    }
  });
}

module.exports = { readOfficialQueue };
