// @ts-check
/*
 * queue-select.js — choosing several tracks still to come in the Queue tab, and removing them, playing them next or
 * moving them to the end (2.0.9-t16, dev/design/queue-select.md §1). The owner, 2026-12-11: "Queue multi-select via
 * the Roon reverse code"; the look is the history's own multi-select (2026-12-12).
 *
 *   A bar above the tracks to come: "Up next" and Select (offered when GET /api/roon-queue/edit says so; a queue too long to
 *   read shows Select dimmed, and a tap says why). Select → each track to come takes a tick and a tap picks it; the bar
 *   shows how many, and Play next · Move to end · Remove · Clear. Remove asks first. Each goes to POST /api/roon-queue/edit
 *   by the rows' queue_item_ids, and is said done only when the server read the queue back and saw it; the queue is
 *   then read again. The one playing is not offered.
 *
 * app.js builds the rows and calls mount() after each read of the queue; while a selection is open its silent re-reads
 * wait (selecting()), as the history's do. Brings its stylesheet.
 */
(() => {
  "use strict";
  /** @type {any} */
  const W = window;
  document.body.appendChild(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "queue-select.css" }));
  /** How long a result stays up: as long as the history's (app.js's TOAST_REPORT_MS). */
  const REPORT_MS = 9000;

  /** @param {string} msg @param {string | null} [kind] @param {number} [ms] */
  const toast = (msg, kind, ms) => { if (W.RouenHost) W.RouenHost.toast(msg, kind || null, ms); };
  /** @param {string} n @param {string} one */
  const tracks = (n, one = "track") => `${n} ${one}${n === "1" ? "" : "s"}`;

  /**
   * @param {{ zoneId: () => string | null, isOpen: () => boolean, reload: () => void }} host
   *   zoneId: the zone the tab shows (read at each send); isOpen: whether the Queue tab is on screen; reload: read it
 *   again where it is, keeping the scroll (app.js's silent re-read)
   */
  function create(host) {
    let on = false;
    /** The picked rows' queue_item_ids. @type {Set<number>} */
    let picked = new Set();
    let busy = false;
    /** What GET /api/roon-queue/edit said, for which zone. @type {{ zone: string, offered: boolean, why?: string, tooLong?: boolean } | null} */
    let known = null;
    /** The rows on screen, and the bar's parts, from the last mount. */
    /** @type {Array<{ li: HTMLElement, id: number, title: string }>} */
    let rows = [];
    /** @type {null | { head: HTMLElement, sel: HTMLButtonElement, actions: HTMLElement, count: HTMLElement, acts: HTMLButtonElement[] }} */
    let bar = null;

    /**
     * Whether the server offers to change this zone's queue. A yes is kept for the zone until forgotten; a no is asked
     * again at the next read of the queue (the review): native mode connecting, or a queue grown shorter, changes it.
     * @param {string} zone
     */
    async function offer(zone) {
      if (known && known.zone === zone) return known;
      try {
        const r = await fetch(`/api/roon-queue/edit?zone=${encodeURIComponent(zone)}`);
        const j = await r.json();
        const k = { zone, offered: !!(j && j.offered), why: j && j.why, tooLong: !!(j && j.tooLong) };
        if (k.offered) known = k;
        return k;
      } catch (e) {
        // Rouen not reached: nothing is offered this time, and the next read of the queue asks again.
        return { zone, offered: false };
      }
    }

    function paint() {
      if (!bar) return;
      const n = picked.size;
      bar.sel.textContent = on ? "Done" : "Select";
      bar.sel.setAttribute("aria-pressed", String(on));
      bar.actions.classList.toggle("hidden", !on);
      bar.head.classList.toggle("is-selecting", on);
      bar.count.textContent = n ? `${n} selected` : "Tap tracks to choose them";
      for (const b of bar.acts) b.disabled = busy || (b.dataset.act !== "clear" && n === 0);
      for (const r of rows) {
        r.li.classList.toggle("q-live-selecting", on);
        r.li.classList.toggle("q-live-picked", on && picked.has(r.id));
        // Said only while choosing (the review): outside a selection a row is not "not selected", it is a row.
        if (on) r.li.setAttribute("aria-selected", String(picked.has(r.id))); else r.li.removeAttribute("aria-selected");
      }
    }

    /** @param {string} action */
    async function run(action) {
      const chosen = rows.filter((r) => picked.has(r.id));
      if (!chosen.length) return;
      const what = chosen.length === 1 ? `"${chosen[0].title || "this track"}"` : `${chosen.length} tracks`;
      if (action === "remove") {
        const menus = W.RouenMenus;
        const yes = menus ? await menus.confirmDialog(`Remove ${what} from the queue?`, { yes: "Remove", no: "Cancel" }) : false;
        if (!yes) return;
      }
      const zone = host.zoneId();
      if (!zone) return;
      busy = true;
      paint();
      toast(action === "remove" ? `Removing ${what}…` : `Moving ${what}…`, null, REPORT_MS);
      try {
        const r = await fetch("/api/roon-queue/edit", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ zone_or_output_id: zone, action, ids: chosen.map((c) => c.id) }) });
        // An answer that isn't JSON (a proxy's error page) says nothing more: the HTTP status is said instead.
        const j = await r.json().catch(() => ({}));
        const left = Array.isArray(j.gone) && j.gone.length ? `; ${tracks(String(j.gone.length))} had left the queue` : "";
        if (!r.ok || !j.ok) {
          toast((j.error || `Couldn't change the queue: HTTP ${r.status}`) + left, "error", REPORT_MS);
        } else {
          const done = tracks(String(j.done));
          toast((action === "remove" ? `Removed ${done}` : action === "next" ? `${done} will play next` : `Moved ${done} to the end`) + left,
            left ? "error" : null, REPORT_MS);
        }
      } catch (e) {
        toast("Couldn't reach Rouen.", "error");
      } finally {
        busy = false;
        on = false;
        picked = new Set();
        paint();
        // Whatever the answer, the queue on screen may no longer be Roon's: read it again, quietly, where it is (the
        // review: a fresh read emptied the list and went back to the top).
        host.reload();
      }
    }

    /**
     * After app.js has built a read of the queue: the bar above the tracks to come, and each row's pick, once the server
     * says it offers them (asked once a zone); until then, and where it doesn't, the rows are left exactly as built.
     * @param {DocumentFragment | HTMLElement} _list where the rows are @param {Array<{ li: HTMLElement, item: any }>} toCome
     *   the rows of the tracks to come (not the one playing), in order, each with its official queue item
     */
    function mount(_list, toCome) {
      rows = toCome.filter((r) => Number.isSafeInteger(r.item && r.item.queue_item_id))
        .map((r) => ({ li: r.li, id: r.item.queue_item_id, title: String(r.item.title || "") }));
      // Rows are rebuilt only outside a selection (app.js: a silent re-read waits for it to end, a fresh one resets it),
      // so no pick outlives the rows it was made on.
      bar = null;
      const mine = rows;
      const zone = host.zoneId();
      if (!rows.length || !zone) { on = false; return; }
      offer(zone).then((k) => {
        // A later read has built other rows, or nothing is offered: left alone. A queue too long to read: Select
        // dimmed, a tap saying why.
        if (rows !== mine || !(k.offered || k.tooLong)) { if (rows === mine) on = false; return; }
        place(k);
      });
    }

    /** The bar and the ticks, on the rows of the last mount. @param {{ offered: boolean, why?: string }} k */
    function place(k) {
      const first = rows[0].li;
      if (!first.parentNode) return;
      const head = document.createElement("li");
      head.className = "q-live-head";
      const top = document.createElement("div");
      top.className = "q-history-bar";
      const label = document.createElement("span");
      label.className = "q-live-label";
      label.textContent = "Up next";
      const sel = document.createElement("button");
      sel.type = "button";
      sel.className = "q-history-select" + (k.offered ? "" : " is-unoffered");
      top.append(label, sel);
      const actions = document.createElement("div");
      actions.className = "q-hist-actions hidden";
      const count = document.createElement("span");
      count.className = "q-hist-count";
      const mk = (/** @type {string} */ text, /** @type {string} */ act, /** @type {string} */ cls) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "q-hist-act" + (cls ? " " + cls : "");
        b.dataset.act = act;
        b.textContent = text;
        return b;
      };
      const acts = [mk("Play next", "next", "primary"), mk("Move to end", "end", ""), mk("Remove", "remove", "q-live-remove"), mk("Clear", "clear", "")];
      actions.append(count, ...acts);
      head.append(top, actions);
      first.parentNode.insertBefore(head, first);
      bar = { head, sel, actions, count, acts };
      if (!k.offered) on = false;

      sel.addEventListener("click", () => {
        if (!k.offered) { toast(k.why || "The queue can't be changed here.", "error", REPORT_MS); return; }
        on = !on;
        if (!on) picked = new Set();
        paint();
      });
      for (const b of acts) {
        b.addEventListener("click", () => {
          if (b.dataset.act === "clear") { picked = new Set(); paint(); return; }
          run(String(b.dataset.act));
        });
      }
      for (const r of rows) {
        const tick = document.createElement("span");
        tick.className = "q-live-tick";
        tick.setAttribute("aria-hidden", "true");
        r.li.insertBefore(tick, r.li.firstChild);
        // app.js's own tap (Play from here) stands aside while selecting (selecting()).
        r.li.addEventListener("click", () => {
          if (!on) return;
          if (picked.has(r.id)) picked.delete(r.id); else picked.add(r.id);
          paint();
        });
      }
      paint();
    }

    return {
      mount,
      /** Whether a selection is open on screen: app.js's row tap and silent re-reads wait while it is. */
      selecting: () => on && host.isOpen(),
      /** A fresh read of the queue (the tab opened, or the zone changed): the selection ends, and what is offered is asked again. */
      reset() { on = false; picked = new Set(); known = null; },
    };
  }

  W.RouenQueueSelect = { create };
})();
