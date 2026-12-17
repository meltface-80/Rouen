// @ts-check
/*
 * home-favourites.js — Home's Favourites row (dev/design/favourites.md §3, 2.1.3-t3). The owner, 2026-12-16: "I've also
 * noticed my favourites carousel no long seems to be showing. Nor is it a focus item." Rouen had neither.
 *
 * The albums hearted in Roon for this device's Roon profile, newest in the library first: the Library's own query with
 * its Favourites Focus (lib/library-focus.js favFacetDef), the first 30. One of Home's rows (lib/routes/home-rows.js,
 * "favs"): app.js puts it in its place and hides it when switched off, by its data-row. Built as home-discover.js is:
 * made before app.js runs, named in Settings → Home Screen. It does not hide when empty (a
 * missing row is what the owner reported): it says why. Its title opens the Library focused on Favourites; it is read
 * again when a heart changes, or the library does. What it needs of app.js: __homeTile, __onLive, __showLibraryFocused.
 */
(function rouenHomeFavourites() {
  "use strict";
  const W = /** @type {any} */ (window);
  const SHOWN = 30;
  const QUERY = "/api/library/albums?offset=0&count=" + SHOWN + "&sort=added&dir=desc&fav=fav";
  const NONE = "No favourites yet. Heart an album in Roon, or on its page here, and it appears here " +
               "(favourites are read from your Roon server with native mode on).";

  const sections = document.getElementById("home-sections");
  const box = document.createElement("div");
  box.className = "home-section home-section-favs hidden";
  box.dataset.row = "favs";
  const head = document.createElement("h2");
  head.className = "home-section-title home-section-link";
  head.id = "home-favs-title";
  head.textContent = "Favourites";
  head.setAttribute("role", "button");
  head.tabIndex = 0;
  const row = document.createElement("div");
  row.id = "home-favs";
  row.className = "home-carousel";
  box.append(head, row);
  /** Last: its place is the layout's (app.js applyHomeLayout, by data-row; the server's puts it after Listen later). */
  const place = () => { if (sections) sections.appendChild(box); };
  place();
  // app.js lays Home out by appending the rows its layout lists, in order; a row it doesn't list stays where it was,
  // ahead of them all. The server's layout always lists this row (home-rows.js), but a layout that doesn't (app.js's
  // own default while the server can't be asked, the app's offline copy's) would leave it first, ahead of Downloaded:
  // a layout pass (rows moved at once) that leaves this row out puts it back last.
  if (sections && typeof MutationObserver === "function") {
    new MutationObserver((records) => {
      const moved = records.flatMap((r) => Array.from(r.addedNodes)).filter((n) => n instanceof HTMLElement && n.dataset.row);
      if (moved.length > 1 && !moved.includes(box)) place();
    }).observe(sections, { childList: true });
  }

  const open = () => { if (typeof W.__showLibraryFocused === "function") W.__showLibraryFocused("fav", "fav"); };
  head.addEventListener("click", open);
  head.addEventListener("keydown", (/** @type {KeyboardEvent} */ e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });

  /** @param {string} text */
  function say(text) {
    row.textContent = "";
    const n = document.createElement("div");
    n.className = "home-carousel-empty";
    n.textContent = text;
    row.appendChild(n);
  }
  const hasTiles = () => !!row.querySelector(".album");
  /** The albums shown, so an answer that is the same leaves the tiles (and where the row was scrolled to) as they are. */
  let shown = "";
  /** @param {any[]} albums */
  function paint(albums) {
    if (!albums.length) { shown = ""; say(NONE); return; }
    if (typeof W.__homeTile !== "function") { say("Couldn’t draw Favourites — reload the app."); return; }
    const sig = JSON.stringify(albums.map((a) => [a.offset, a.title, a.subtitle, a.image_key]));
    if (sig === shown && hasTiles()) return;
    shown = sig;
    row.textContent = "";
    for (const a of albums) row.appendChild(W.__homeTile(a));
  }

  /** After a failed ask (a restart, the library being read, a moment's fault): asked again within a minute, as Discover
   * is, not left saying so until a heart or the library changes. */
  const RETRY_MS = 60 * 1000;
  let soon = /** @type {any} */ (null);
  const again = () => { soon = setTimeout(() => { soon = null; load(); }, W.__rouenFavsSoonMs || RETRY_MS); };   // tests: sooner
  /** Only the newest ask paints: a heart set while one is in the air asks again. */
  let seq = 0;
  let loaded = false;
  /** A change heard while the row was switched off: read once it is shown again. */
  let stale = false;
  async function load() {
    if (soon) { clearTimeout(soon); soon = null; }   // this ask is the one a pending retry would have made
    // Switched off in Settings → Home Screen (app.js hides it): not asked, once it has been laid out.
    if (loaded && box.classList.contains("hidden")) { stale = true; return; }
    stale = false;
    const mine = ++seq;
    if (!hasTiles()) say("Loading…");
    try {
      const r = await fetch(QUERY, { cache: "no-store" });
      if (mine !== seq) return;
      if (!r.ok) {
        // The tiles it has stay: a restart (503, the library being read) or a moment's fault isn't "no favourites".
        if (!hasTiles()) say(r.status === 503 && W.RouenStart ? await W.RouenStart.why(r) : "Couldn’t load.");
        if (mine === seq) again();
        return;
      }
      const j = await r.json();
      if (mine !== seq) return;
      loaded = true;
      paint(j && Array.isArray(j.albums) ? j.albums : []);
    } catch (e) {
      // Unreachable for a moment: the row keeps what it had, and asks again soon.
      if (mine !== seq) return;
      if (!hasTiles()) say("Couldn’t load.");
      again();
    }
  }
  if (typeof MutationObserver === "function") {
    new MutationObserver(() => { if (stale && !box.classList.contains("hidden")) load(); })
      .observe(box, { attributes: true, attributeFilter: ["class"] });
  }

  /** Settings → Home Screen names it as Home does (once: app.js's list, with this row). */
  let named = false;
  function name() {
    const titles = W.__homeRowTitles;
    if (named || typeof titles !== "function") return;
    named = true;
    W.__homeRowTitles = () => Object.assign({}, titles(), { favs: "Favourites" });
  }

  const ready = () => {
    name();
    load();
    // A heart set or cleared anywhere, or the library changing (not the page's first answer: this row asked itself).
    if (typeof W.__onLive === "function") {
      W.__onLive((/** @type {Set<string>} */ changed, /** @type {boolean} */ first) => {
        if (!first && (changed.has("hearts") || changed.has("library"))) load();
      });
    }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready);
  else ready();
})();
