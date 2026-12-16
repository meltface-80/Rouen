// @ts-check
/*
 * shelf-handoff.js — an album opened on the Shelf is the remote's own album page (2.1.2-t2, dev/design/album-view.md
 * §7; the owner, 2026-12-16: "All albums viewed from the shelf must share the look of albums views from anywhere else
 * in Rouen. This is a must"). The Shelf hands the album over and loads the remote in the same tab; the album page's ‹
 * comes back. Loaded by shelf.html and index.html.
 * Copyright (c) 2026 Lewis Menzies (Music Duck / MusicD)
 * Released under the MIT License. See the LICENSE file for details.
 *
 *   RouenShelfHandoff.go(a, zoneId)   the Shelf: album a ({o, t, a, k}) to the remote's album page; false if it can't go
 *   RouenShelfHandoff.returned(kept)  the Shelf, as it loads (kept false) or comes back from the browser's cache (true):
 *                                     the album it left ({o, t, a}), once, or null
 *   RouenShelfHandoff.pending()       the remote, as it starts: the open album it keeps, when the Shelf handed it over
 *   RouenShelfHandoff.back()          the remote: the Shelf album's ‹, back to the Shelf
 *
 * What goes along, in the tab's sessionStorage:
 *   rra-modal          the album, as the remote keeps an open album across a reload (app.js openAlbum), source "shelf"
 *   rra-shelf-return   the album in front, and whether the remote was the page behind the Shelf
 *   rra-shelf-back     set by back(): the Shelf being returned to takes up rra-shelf-return; loaded any other way, the
 *                      Shelf forgets it
 * and the Shelf's zone as the remote's (localStorage rra-zone): the album page plays where the Shelf did.
 */
(() => {
  "use strict";
  const MODAL = "rra-modal", RETURN = "rra-shelf-return", BACK = "rra-shelf-back";
  // The remote's mark that it is the page behind the Shelf (wall-display.js). The remote spends it on arriving, so the
  // Shelf's place carries it and puts it back on return: the Shelf's Remote button goes BACK again, not to a new page.
  const FROM = "rra-display-from-remote";
  const ss = {
    /** @param {string} k */
    get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; /* storage blocked: as if nothing was kept */ } },
    /** @param {string} k @param {string} v */
    set(k, v) { try { sessionStorage.setItem(k, v); return true; } catch (e) { return false; /* the caller says what that means */ } },
    /** @param {string} k */
    drop(k) { try { sessionStorage.removeItem(k); } catch (e) { /* storage blocked: there was nothing to drop */ } },
  };
  /** @param {string | null} s @returns {any} */
  const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch (e) { return null; /* not ours, or cut short: nothing */ } };

  /**
   * The Shelf: hand album a to the remote's album page and load it. Nothing happens (false) when the tab's storage
   * can't hold the album: the remote would open at Home, a tap that went nowhere it meant.
   * @param {{o: any, t: string, a: string, k?: string | null}} a
   * @param {string | null} zoneId  the Shelf's zone, once known
   */
  function go(a, zoneId) {
    const album = { offset: a.o, title: a.t, subtitle: a.a, image_key: a.k || null };
    const from = ss.get(FROM) === "1";
    if (!ss.set(MODAL, JSON.stringify({ album, source: "shelf", zoneId: zoneId || null, filter: null }))) return false;
    if (!ss.set(RETURN, JSON.stringify({ o: a.o, t: a.t, a: a.a, from }))) { ss.drop(MODAL); return false; }
    ss.drop(BACK);
    if (zoneId) {
      try { localStorage.setItem("rra-zone", zoneId); } catch (e) { /* the remote keeps its own zone: the page still opens */ }
    }
    location.assign("/");
    return true;
  }

  /**
   * The Shelf, as it loads or comes back: the album it handed over, and the remote again the page behind it when it was
   * before. Kept by the browser (its cache), the Shelf is coming back from the remote however it came. Loaded afresh, it
   * is coming back only when the album page's ‹ sent it (rra-shelf-back); loaded any other way (its menu entry, a
   * bookmark) a place left from before is forgotten. Asked once: it is spent.
   * @param {boolean} kept  the page came back from the browser's cache
   * @returns {{o: any, t: string, a: string} | null}
   */
  function returned(kept) {
    const ret = parse(ss.get(RETURN)), back = ss.get(BACK) === "1";
    ss.drop(RETURN);
    ss.drop(BACK);
    // The Shelf is showing, so no album page it handed over is: one left by the browser's own Back, not the page's ‹,
    // would open again the next time the remote loads.
    if (pending()) ss.drop(MODAL);
    if (!ret || !(back || kept)) return null;
    if (ret.from) ss.set(FROM, "1");
    return { o: ret.o, t: String(ret.t || ""), a: String(ret.a || "") };
  }

  /** The remote, as it starts: the album it keeps open, when the Shelf handed it over. @returns {any} */
  function pending() {
    const m = parse(ss.get(MODAL));
    return m && m.source === "shelf" && m.album ? m : null;
  }

  /**
   * The remote: the ‹ of an album the Shelf handed over. Back in the tab's history when the Shelf is the page behind
   * (it handed this album over, and has not been loaded since), the Shelf loaded otherwise; a back that goes nowhere
   * loads it after 3 s. The album is no longer kept open: this page, should it be loaded again, opens at Home.
   */
  function back() {
    const behind = !!ss.get(RETURN);
    ss.drop(MODAL);
    ss.set(BACK, "1");
    if (behind && window.history.length > 1) {
      const timer = setTimeout(() => location.assign("/shelf"), 3000);
      window.addEventListener("pagehide", () => clearTimeout(timer), { once: true });
      window.history.back();
      return;
    }
    location.assign("/shelf");
  }

  /** @type {any} */ (window).RouenShelfHandoff = { go, returned, pending, back };
})();
