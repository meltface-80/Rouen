// @ts-check
/*
 * lib-wall-pages.js — the Library wall's pages: read page by page as it scrolls, read again where it stands when a
 * revision its order reads moves (moved out of app.js, dev/quality.md's order, item 6), and its first page kept on
 * the device and drawn the moment the wall opens (2.0.10-t42, dev/design/device-cache.md §3.2).
 *
 * The first page is kept for the view it was read in (its sort, order and Focus: app.js's libViewQuery), one view
 * at a time: another view's page replaces it. Drawn at once when the wall opens in that view, then read again, and
 * the live page repainted over it tile by tile (paintRow), so tiles that are the same stay and the scroll position
 * is kept. A tile tapped before the live page comes opens by its title and artist too, which the server already uses
 * to find an album that moved. Never kept: an empty page, or none at all (a 503 while Roon's library is read, an
 * error), both clearing the wall as before; nor a page read under a "Starts with…" filter (keep); nor one the Android
 * app answered from the phone while Rouen can't be reached (offline.js: the downloads, 2.0.10-t44).
 *
 * Loaded before app.js, which creates it with what the wall needs. RouenLibWallPages.refresh() reads the wall again
 * where it stands, if it is on show: offline.js asks it when Rouen is back (dev/design/phone-page.md §3.2).
 */
(function libWallPages() {
  "use strict";
  const W = /** @type {any} */ (window);
  const KEPT = "rra-libwall-v1";
  /** The wall app.js made. @type {{ refresh: () => Promise<void> } | null} */
  let last = null;

  /**
   * @typedef {{ offset: number, loading: boolean, done: boolean, seq: number, total: number, readStamp: any }} Wall
   * @typedef {{
   *   wall: Wall, active: () => boolean, labels: () => boolean, grid: HTMLElement, page: number,
   *   query: () => string, stamp: () => any, tile: (a: any) => HTMLElement, key: (a: any) => string,
   *   paintRow: (grid: HTMLElement, entries: Array<{ key: string, build: () => HTMLElement }>) => void,
   *   setBanner: (msg: string | null, isError?: boolean) => void, setCountText: (text: string) => void, countText: () => string,
   * }} Deps
   */

  /** @returns {Storage | null} */
  function store() {
    // Reading localStorage itself throws where the page's storage is blocked: then nothing is kept, as before.
    try { return W.localStorage || null; } catch (e) { return null; }
  }

  /** @param {Deps} d */
  function create(d) {
    const w = d.wall;
    /** The read (its seq) whose first page is the kept one on screen, until the live one comes. */
    let keptUp = -1;

    /** @param {any[]} albums */
    const entries = (albums) => albums.map((a) => ({ key: d.key(a), build: () => d.tile(a) }));

    /** The kept first page of a view, or null. @param {string} view */
    function readKept(view) {
      const s = store();
      if (!s) return null;
      try {
        const v = JSON.parse(s.getItem(KEPT) || "null");
        return v && v.view === view && Array.isArray(v.albums) && v.albums.length ? v : null;
      } catch (e) { return null; } // a corrupt copy reads as none; the live page keeps a good one over it
    }

    /**
     * Kept unless empty, or read under a "Starts with…" filter: that filter is not kept with the view (app.js), so the
     * wall never opens under one, and its page would only push out the one the wall opens with.
     * @param {string} view @param {any[]} albums @param {number} total
     */
    function keep(view, albums, total) {
      const s = store();
      if (!s || !albums.length || new URLSearchParams(view).has("prefix")) return;
      if (document.documentElement.classList.contains("rouen-offline")) return;
      try { s.setItem(KEPT, JSON.stringify({ view, albums: albums.slice(0, d.page), total })); }
      catch (e) { /* the page's storage full: the wall opens as before next time, and the older copy is its view's still */ }
    }

    /** The wall opens (or its view changes): its kept first page at once, when it has one for this view. */
    function drawKept() {
      const kept = readKept(d.query());
      if (!kept) return false;
      d.paintRow(d.grid, entries(kept.albums));
      w.total = typeof kept.total === "number" ? kept.total : kept.albums.length;
      d.setBanner(null);
      d.setCountText(d.countText());
      keptUp = w.seq;
      return true;
    }

    /** @param {number} mySeq @param {boolean} firstPage */
    async function fetchPage(mySeq, firstPage) {
      if (w.loading) return;   // a page is already in flight for this view
      w.loading = true;
      // What this read is against — recorded before the request, so a revision
      // that moves while it is in the air leaves the wall looking stale, not fresh.
      if (firstPage) w.readStamp = d.stamp();
      const view = d.query();
      try {
        const r = await fetch(`/api/library/albums?offset=${w.offset}&count=${d.page}&${view}`);
        // Left the wall (or re-entered, bumping seq) while the fetch was in
        // flight — this response belongs to a dead view; drop it silently.
        if (!d.active() || mySeq !== w.seq) return;
        if (r.status === 503) {
          const j = await r.json().catch(() => ({}));
          if (!d.active() || mySeq !== w.seq) return;
          if (firstPage) { d.grid.innerHTML = ""; d.setBanner(j.error || "Waiting for Roon Core…", true); }
          w.done = true;   // don't hammer while the index builds; re-enter to retry
          return;
        }
        if (!r.ok) throw new Error("HTTP " + r.status);
        const j = await r.json();
        // Re-check after EVERY await: the body read is a second suspension point,
        // and a view change during it would otherwise get tiles appended into it.
        if (!d.active() || mySeq !== w.seq) return;
        const albums = (j && j.albums) || [];
        if (firstPage && keptUp === mySeq) {
          // The kept page is up: the live one painted over it, the same tiles left where they are.
          d.paintRow(d.grid, entries(albums));
          d.setBanner(null);
        } else {
          if (firstPage) { d.grid.innerHTML = ""; d.setBanner(null); }
          const frag = document.createDocumentFragment();
          for (const a of albums) frag.appendChild(d.tile(a));
          d.grid.appendChild(frag);
        }
        w.offset += albums.length;
        // End of library = a short (or empty) page; no separate total bookkeeping.
        w.done = albums.length < d.page;
        w.total = (j && typeof j.total === "number") ? j.total : w.offset;
        if (firstPage) {
          d.setCountText(d.countText());
          if (!albums.length) d.setBanner("Nothing matches this focus — try clearing a filter.", false);
          keep(view, albums, w.total);
        }
      } catch (e) {
        if (!d.active() || mySeq !== w.seq) return;
        if (firstPage) { d.grid.innerHTML = ""; d.setBanner("Couldn’t load: " + /** @type {Error} */ (e).message, true); }
        // Mid-scroll page failure: leave what's loaded; the scroll handler will
        // retry the same offset on the next nudge.
      } finally {
        if (mySeq === w.seq) w.loading = false;
      }
    }

    // Re-read the wall where it stands (v1.8.65), when a revision its order reads
    // has moved — a release day arriving re-sorts a Release date wall, a play a
    // Most played one. Everything already on screen is asked for again, from the
    // top and the same count, and repainted by key (paintRow): tiles that kept
    // their place and their facts are not touched, and the scroll position is
    // kept. It has to be the WHOLE loaded range: pages are read by offset, and a
    // wall assembled from pages of two different orders repeats albums at one
    // join and skips them at another.
    const REFRESH_CHUNK = 200;   // the server's per-request ceiling
    async function refresh() {
      if (!d.active() || d.labels()) return;
      const stamp = d.stamp();
      const want = Math.max(d.page, w.offset);
      w.seq++;                 // any page in flight read the old order — orphan it
      const mySeq = w.seq;
      w.loading = true;
      const view = d.query();
      try {
        const got = [];
        let total = null;
        while (got.length < want) {
          const count = Math.min(REFRESH_CHUNK, want - got.length);
          const r = await fetch(`/api/library/albums?offset=${got.length}&count=${count}&${view}`);
          if (!d.active() || mySeq !== w.seq) return;
          if (!r.ok) return;         // keep what is on screen; the next change tries again
          const j = await r.json();
          if (!d.active() || mySeq !== w.seq) return;
          const page = (j && j.albums) || [];
          if (j && typeof j.total === "number") total = j.total;
          for (const a of page) got.push(a);
          if (page.length < count) break;
        }
        const m = document.querySelector("main");
        const top = m ? m.scrollTop : 0;
        d.paintRow(d.grid, entries(got));
        if (m && m.scrollTop !== top) m.scrollTop = top;
        w.offset = got.length;
        w.done = got.length < want;
        w.total = total !== null ? total : got.length;
        w.readStamp = stamp;
        d.setCountText(d.countText());
        d.setBanner(got.length ? null : "Nothing matches this focus — try clearing a filter.", false);
        keep(view, got, w.total);
      } catch (e) {
        // Offline mid-read. What is on screen stays, and the next change retries.
      } finally {
        if (mySeq === w.seq) w.loading = false;
      }
    }

    last = { fetchPage, refresh, drawKept };
    return last;
  }

  W.RouenLibWallPages = { create, KEPT, refresh: () => (last ? last.refresh() : Promise.resolve()) };
})();
