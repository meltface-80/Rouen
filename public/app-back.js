// @ts-check
/*
 * app-back.js — the Android back button, going back in Rouen (2.0.9-t21; the owner, 2026-12-12: "allow the Android
 * app to use the Android back button to go back in the ui. Mandarin can"). dev/design/android-app.md §4.25.
 * Copyright (c) 2026 Lewis Menzies (Music Duck / MusicD)
 * Released under the MIT License. See the LICENSE file for details.
 *
 *   window.RouenBack.back()   "closed": one thing closed, the top one; "none": nothing to close (the app goes to the back)
 *
 * The apps (android/app and android/lite, BackStep) ask it on each press. One press closes exactly one layer, the
 * topmost open, in the order of STEPS. Each closes the way its own close button does (a tap on it), so what that button
 * does on its way out (a confirmation answered No, Now playing back to the album it opened over) is what back does. A
 * layer with no button of its own is closed as its own code closes it: by its Escape, sent to its own field and to
 * nothing else, or by the window function its module gives.
 *
 * Loaded by index.html, shelf.html and display.html. On the Shelf and the wall display, back is their way back to the
 * remote (#to-remote).
 */
(() => {
  "use strict";
  const W = /** @type {any} */ (window);
  const D = document;

  /** @param {string} sel @returns {HTMLElement | null} */
  const $ = (sel) => /** @type {HTMLElement | null} */ (D.querySelector(sel));
  /** Open: in the page and without the class every layer here is hidden by. @param {Element | null} el */
  const open = (el) => !!el && el.isConnected && !el.classList.contains("hidden");
  /** @param {string} sel */
  const shown = (sel) => open($(sel));
  /** A tap on a button, as the person's own. @param {string} sel */
  const tap = (sel) => { const b = $(sel); if (b) b.click(); return !!b; };
  /** A popover closed as the page closes it on an outside tap. @param {string} pop @param {string} button */
  const shut = (pop, button) => {
    const p = $(pop), b = $(button);
    if (p) p.classList.add("hidden");
    if (b) b.setAttribute("aria-expanded", "false");
    return true;
  };
  /** The field's own Escape (it closes and clears its search or filter), heard by that field alone. @param {Element | null} field */
  const escape = (field) => {
    if (!field) return false;
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: false, cancelable: true }));
    return true;
  };

  /**
   * The layers, top first (§4.25's list). `on`: open now; `off`: closes it, answering whether it could.
   * @type {{ name: string, on: () => boolean, off: () => boolean }[]}
   */
  const STEPS = [
    // 1. Over everything.
    { name: "signal path card", on: () => !!$(".sp-card-wrap"), off: () => { if (W.RouenSignalPath) W.RouenSignalPath.close(); return true; } },
    { name: "versions sheet", on: () => !!$(".vs-wrap"), off: () => tap(".vs-wrap .vs-close") },
    { name: "booklet", on: () => !!$(".bv-wrap"), off: () => tap(".bv-wrap .bv-close") },
    { name: "Extra viewer", on: () => !!$(".xv-wrap"), off: () => tap(".xv-wrap .xv-close") },
    // 2. Dialogs. A confirmation first: it opens over the others (the profile picker's, say).
    { name: "confirmation", on: () => shown("#confirm-overlay"), off: () => tap("#confirm-no") },
    { name: "Time Machine preset", on: () => shown("#tm-preset-overlay"), off: () => tap("#tm-preset-cancel") },
    { name: "random pick", on: () => shown("#random-pick-overlay"), off: () => tap("#random-pick-close") },
    { name: "Why these picks", on: () => shown("#why-picks"), off: () => tap("#why-picks-close") },
    { name: "Tune", on: () => shown("#tune-picks"), off: () => tap("#tune-picks .confirm-backdrop") },
    { name: "profile picker", on: () => shown("#profile-picker"), off: () => tap("#profile-picker-close") },
    // 3. The side menu.
    { name: "side menu", on: () => shown("#menu-overlay"), off: () => tap("#menu-overlay [data-menu-close]") },
    // 4. Bottom sheets, the newest (the last in the page) first; a label's sheets.
    { name: "bottom sheet", on: () => !!$(".lib-sheet-backdrop"),
      off: () => { const all = D.querySelectorAll(".lib-sheet-backdrop .lib-sheet-head button"); const x = /** @type {HTMLElement | undefined} */ (all[all.length - 1]); if (x) x.click(); return !!x; } },
    { name: "label unmerge sheet", on: () => shown("#label-unmerge-sheet"), off: () => tap("#label-unmerge-close") },
    { name: "label logo sheet", on: () => shown("#logo-url-sheet"), off: () => tap("#logo-url-cancel") },
    // 5. Settings, a level at a time: the list closed, any other level back to the one above.
    { name: "settings", on: () => shown("#settings-overlay"),
      off: () => {
        const home = $('#settings-overlay .settings-view[data-view="home"]');
        if (!home || !home.classList.contains("hidden")) return tap("#settings-overlay [data-settings-close]");
        return tap('#settings-overlay .settings-view:not(.hidden) [data-settings-back]');
      } },
    // 6. Pitchfork's reviews: their own history, a level at a time.
    { name: "Pitchfork", on: () => shown("#pitchfork-overlay"), off: () => { history.back(); return true; } },
    // 7. The filter sheet.
    { name: "filter sheet", on: () => shown("#filter-overlay"), off: () => tap("#filter-overlay [data-filter-close]") },
    // 8. Menus and popovers.
    { name: "⋯ menu", on: () => !!$(".overflow-menu:not(.hidden)"), off: () => { if (W.RouenMenus) W.RouenMenus.closeOverflowMenu(); return true; } },
    { name: "selection menu", on: () => shown("#select-menu"), off: () => shut("#select-menu", "#select-menu-btn") },
    { name: "Now playing's zones", on: () => shown("#np-device-popover"), off: () => shut("#np-device-popover", "#np-device") },
    { name: "Now playing's volume", on: () => shown("#np-vol-popover"), off: () => shut("#np-vol-popover", "#np-volbtn") },
    { name: "mini bar's zones", on: () => shown("#mt-zone-popover"), off: () => shut("#mt-zone-popover", "#mt-zone") },
    { name: "mini bar's volume", on: () => shown("#mt-vol-popover"), off: () => shut("#mt-vol-popover", "#mt-vol-btn") },
    // 9. The share card.
    { name: "share card", on: () => shown("#share-overlay"), off: () => { if (typeof W.__closeShareCard === "function") W.__closeShareCard(); return true; } },
    // 10. A selection in the album view, left.
    { name: "tracks selected", on: () => !!$("#album-modal:not(.hidden) #modal-tracks.is-selecting"), off: () => tap('#select-menu [data-sel-act="clear"]') },
    { name: "queue selected", on: () => !!$("#album-modal:not(.hidden) li.q-live-head.is-selecting"), off: () => tap("#album-modal li.q-live-head.is-selecting .q-history-select") },
    { name: "history selected", on: () => !!$('#album-modal:not(.hidden) .q-history-head .q-history-select[aria-pressed="true"]'),
      off: () => tap('#album-modal .q-history-head .q-history-select[aria-pressed="true"]') },
    // 11. The album view, or Now playing: its own back arrow.
    { name: "album view", on: () => shown("#album-modal"), off: () => tap("#modal-close-btn") },
    // 12. On a screen: albums or labels picked.
    { name: "albums selected", on: () => shown("#album-action-bar") || shown("#select-menu-wrap"),
      off: () => { if (typeof W.__exitAlbumSelectMode === "function") W.__exitAlbumSelectMode(); return true; } },
    { name: "labels selected", on: () => shown("#label-merge-bar"),
      off: () => { if (typeof W.__exitLabelSelectMode === "function") W.__exitLabelSelectMode(); return true; } },
    // 12, on: a search or a filter, a playlist's Find or editing, a level inside TIDAL or Qobuz.
    { name: "search", on: () => !!$("#search-row.open") || !!(typeof W.__searchActive === "function" && W.__searchActive()),
      off: () => { if (typeof W.__clearSearchIfActive !== "function") return false; W.__clearSearchIfActive(); return true; } },
    // The labels' search: .labels-searching while its field is on screen (not .open, which outlives the list under a label's albums).
    { name: "labels search", on: () => !!$(".topbar.labels-searching"), off: () => escape($("#labels-search-input")) },
    { name: "starts with", on: () => !!$(".topbar.lib-filtering"), off: () => escape($(".lib-filter-input")) },
    { name: "playlist find", on: () => !!$(".playlist-find:not(.hidden)"), off: () => tap(".playlist-find:not(.hidden) .playlist-find-close") },
    { name: "playlist editing", on: () => !!(W.RouenPlaylistEdit && W.RouenPlaylistEdit.editing()), off: () => { W.RouenPlaylistEdit.stop(); return true; } },
    { name: "streaming level", on: () => open($("#album-grid .streaming-view > .playlist-back")), off: () => tap("#album-grid .streaming-view > .playlist-back") },
    // 13. Any screen but Home: the top bar's back arrow.
    { name: "screen", on: () => shown("#topbar-back"), off: () => tap("#topbar-back") },
    // The Shelf and the wall display: back to the remote.
    { name: "to the remote", on: () => !!$("#to-remote"), off: () => tap("#to-remote") },
  ];

  /** One press. @returns {"closed" | "none"} */
  function back() {
    if (shown("#rouen-gate")) return "none";   // the login screen: nothing under it to go back to
    for (const s of STEPS) {
      let on = false;
      try { on = s.on(); } catch (e) { on = false; /* a layer that can't say it is open is passed over: the next one is asked */ }
      if (!on) continue;
      try { if (s.off()) return "closed"; } catch (e) { /* it threw while closing: what it closed, it closed; the press is spent on it */ return "closed"; }
    }
    return "none";
  }

  W.RouenBack = { back, steps: () => STEPS.map((s) => s.name) };
})();
