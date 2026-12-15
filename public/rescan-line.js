// @ts-check
/*
 * rescan-line.js — the menu's Rescan row's sub-line: what the library snapshot is right now (moved out of app.js
 * unchanged in 2.0.10-t31, dev/quality.md; "reading", dev/design/native-remote.md §19.27).
 *
 * Every phrase here is deliberately PAST tense or explicitly a schedule, because none of it can be a claim about this
 * instant: `library_importing` is set at the last check and cleared at the next clean one, and Roon publishes no
 * import-finished event to make it live. Saying "Roon is importing" would be a confident lie dressed up as a status
 * line.
 *
 * window.RouenRescanLine.refresh(): read /api/status and say it under the row (#rescan-sub).
 */
(function () {
  /** @param {number} ms */
  function libraryAgeText(ms) {
    const mins = Math.round((Date.now() - ms) / 60000);
    if (mins < 2)    return "just now";
    if (mins < 60)   return mins + " min ago";
    const hrs = Math.round(mins / 60);
    if (hrs < 48)    return hrs + (hrs === 1 ? " hour ago" : " hours ago");
    return Math.round(hrs / 24) + " days ago";
  }

  async function refresh() {
    const el = document.getElementById("rescan-sub");
    if (!el) return;
    try {
      const r = await fetch("/api/status");
      const j = await r.json();
      if (!j.paired || j.reading) { el.textContent = j.paired ? "Reading your library from your Roon server…" : "Not connected to Roon"; return; }
      const albums = (j.index_count || 0).toLocaleString() + " albums";
      if (j.library_importing) {
        el.textContent = albums + " · Roon was importing at the last check — refresh paused";
      } else if (j.library_recheck_pending) {
        el.textContent = albums + " · the library moved, checking again shortly";
      } else if (j.library_checked_at || j.index_built_at) {
        // When the library watch last LOOKED (v1.8.68), not when the snapshot
        // last changed: an untouched library confirmed a minute ago is not
        // "checked 3 days ago".
        el.textContent = albums + " · checked " + libraryAgeText(j.library_checked_at || j.index_built_at);
      } else {
        el.textContent = "No snapshot yet";
      }
    } catch (e) {
      // The drawer must open regardless. An empty sub-line reads as "no
      // information", which is exactly what a failed status call means.
      el.textContent = "";
    }
  }

  /** @type {any} */ (window).RouenRescanLine = { refresh };
})();
