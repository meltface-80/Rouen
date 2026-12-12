// @ts-check
/*
 * queue-history-send.js — the Queue tab's "played earlier" rows sent back to the queue: several, in the order they were
 * picked (Play next / Add to queue), or one tapped (played next). Moved out of app.js unchanged in 2.0.9-t16
 * (dev/quality.md, "Splitting the monoliths"); app.js still draws the rows and holds the selection. One change: the
 * buttons stood down while a send is in the air are the history bar's own (.q-history-head), now that the bar over the
 * tracks to come (queue-select.js) wears the same look.
 */
(() => {
  "use strict";
  /** @type {any} */
  const W = window;

  /**
   * @param {{ zoneId: () => string | null, confirm: (msg: string) => Promise<boolean>,
   *           toast: (msg: string, kind?: string | null, ms?: number) => void, reportMs: number, reload: () => void,
   *           done: () => void }} host
   *   done: the selection ended (mode off, picks cleared, the controls repainted at once)
   */
  function create(host) {
    // Send the selection, in the order it was picked.
    /** @param {string} kind @param {any[]} picks */
    async function many(kind, picks) {
      if (!picks.length) return;
      const verb = kind === "queue" ? "Add" : "Play";
      const what = picks.length === 1 ? `"${picks[0].track}"` : `${picks.length} tracks`;
      if (!await host.confirm(
        `${verb} ${what} ${kind === "queue" ? "to the end of the queue" : "next"}?`)) return;

      for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll(".q-history-head .q-hist-act"))) b.disabled = true;
      host.toast(`Adding ${picks.length} track${picks.length === 1 ? "" : "s"}…`,
        null, host.reportMs);
      try {
        const r = await fetch("/api/queue/history-multi", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            zone_or_output_id: host.zoneId(),
            kind,
            // Selection order. The server decides what order to SEND them in so
            // they land this way round — see playNextSendOrder.
            tracks: picks.map((h) => ({ track: h.track, artist: h.artist, album: h.album })),
          }),
        });
        // An answer that isn't JSON says nothing more: the HTTP status is said instead.
        const j = await r.json().catch(() => ({}));
        if (!r.ok) {
          host.toast(j.error || `Couldn't add those: HTTP ${r.status}`, "error", host.reportMs);
          return;
        }
        // Every part of a partial result is worth saying: which went, which the
        // library could not find, which Roon refused.
        let msg = `${kind === "queue" ? "Queued" : "Playing"} ${j.queued} track${j.queued === 1 ? "" : "s"}`;
        // Name them. "1 not in your library" leaves the user to work out WHICH of
        // their picks it meant, and the answer decides whether it is a real
        // absence or something to report.
        const named = (/** @type {string[]} */ list, /** @type {string} */ what) => {
          if (!list || !list.length) return "";
          const shown = list.slice(0, 3).map((t) => `“${t}”`).join(", ");
          return `, ${shown}${list.length > 3 ? ` and ${list.length - 3} more` : ""} ${what}`;
        };
        const missed = (j.unresolved || []).length;
        const failed = (j.failed || []).length;
        msg += named(j.unresolved, "not in your library");
        msg += named(j.failed, "refused by Roon");
        host.toast(msg, (missed || failed) ? "error" : null, host.reportMs);
        // Now, not when the reload lands: the send has finished and the controls
        // have to say so immediately, or they sit there lit over nothing.
        host.done();
        setTimeout(host.reload, 600);
      } catch (e) {
        host.toast("Couldn't reach the extension", "error");
      } finally {
        for (const b of /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll(".q-history-head .q-hist-act"))) b.disabled = false;
      }
    }

    // Add a played track back, after the current one.
    /** @param {any} h */
    async function one(h) {
      const name = h.track || "this track";
      if (!await host.confirm(`Play "${name}" next?`)) return;
      try {
        const r = await fetch("/api/queue/play-history-next", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            // Re-read at tap time, exactly as the live rows do: these rows belong
            // to whichever zone the screen is showing now.
            zone_or_output_id: host.zoneId(),
            track: h.track, artist: h.artist, album: h.album,
          }),
        });
        // An answer that isn't JSON says nothing more: the HTTP status is said instead.
        const j = await r.json().catch(() => ({}));
        if (!r.ok) {
          // "Not in your library" is an outcome, not a fault — a stream, or an
          // album since removed. Saying which stops it reading as a bug.
          host.toast(j.unresolved
            ? `Can't play "${name}" again — it isn't in your library`
            : "Couldn't play that: " + (j.error || `HTTP ${r.status}`), "error");
          return;
        }
        host.toast(`Playing "${j.track || name}" next`);
        setTimeout(host.reload, 600);
      } catch (e) {
        host.toast("Couldn't reach the extension", "error");
      }
    }

    return { many, one };
  }

  W.RouenQueueHistorySend = { create };
})();
