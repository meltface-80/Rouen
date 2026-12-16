// @ts-check
/*
 * queue-rows.js — the Queue tab's summary line, its "Now playing" divider and a track's row (art, title, artist,
 * length), moved out of app.js's loadQueue unchanged in 2.1.1-t12 (dev/quality.md, "Splitting the monoliths"). app.js
 * still fetches the queue, puts the rows in the list and wires a row's tap (Play from here).
 *
 * One fix came with it, in app.js: an answer that isn't 200 (Rouen's 503 while it cannot read the zone's queue) was
 * read as a queue of nothing and said "Queue is empty." while a queue played. It now says the queue couldn't be read
 * (unread below); a later read that answers puts the rows back.
 */
(() => {
  "use strict";
  /** @type {any} */
  const W = window;

  /** "3 tracks · 12:04 remaining", or "Nothing more queued" when only what played earlier is left. @param {any[]} items */
  function summary(items) {
    let totalSec = 0;
    for (const it of items) if (it.length) totalSec += it.length;
    return items.length
      ? `${items.length} track${items.length === 1 ? "" : "s"} · ${W.fmtDuration(totalSec)} remaining`
      : "Nothing more queued";
  }

  /** What the tab says when the queue couldn't be read: the answer's status, not its words (they may name the server's
   * maker, and a page other than Native mode's says "your server"). @param {number} status */
  function unread(status) {
    return "your server couldn't read it just now (HTTP " + status + ")";
  }

  /** The Roon-style "Now playing" divider above the playing track. */
  function divider() {
    const div = document.createElement("li");
    div.className = "q-divider";
    div.setAttribute("aria-hidden", "true");
    div.innerHTML =
      '<span class="q-divider-line"></span>' +
      '<span class="q-divider-label">Now playing</span>' +
      '<span class="q-divider-line"></span>';
    return div;
  }

  /** A track's row: the playing one (the first) marked, the rest tappable. @param {any} it @param {number} i */
  function row(it, i) {
    const li = document.createElement("li");
    if (i === 0) li.classList.add("is-now");
    else li.classList.add("is-tappable");

    const art = document.createElement("img"); art.className = "q-art";
    if (it.image_key) art.src = `/api/image/${encodeURIComponent(it.image_key)}?size=120`;
    else art.style.visibility = "hidden";
    const tx = document.createElement("div"); tx.className = "q-text";
    const tt = document.createElement("div"); tt.className = "q-title";  tt.textContent = it.title || "";
    const ts = document.createElement("div"); ts.className = "q-sub";    ts.textContent = it.subtitle || "";
    tx.appendChild(tt); tx.appendChild(ts);
    const len = document.createElement("span"); len.className = "q-len";
    if (it.length) len.textContent = W.fmtDuration(it.length);
    li.appendChild(art); li.appendChild(tx); li.appendChild(len);
    return li;
  }

  W.RouenQueueRows = { summary, unread, divider, row };
})();
