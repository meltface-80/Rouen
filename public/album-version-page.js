// @ts-check
/*
 * album-version-page.js — a version of an album opened as the album view opens any album (2.1.2-t11,
 * dev/design/album-versions.md §3.3; the owner, 2026-12-16: "They must open the proper album view screens. All screen
 * types and sizes"). A row of the Versions (album-versions.js) opens it; its page is /api/album/version-page's, which
 * answers as /api/album does; its plays go to /api/album/version-play and its tracks' to version-track-play. app.js
 * asks here for each, so the page is the album view itself: its tabs on a phone, its columns from 720px up.
 *
 * A version's album is the album its versions are of (its title and artist: the page's credits and review are the
 * album's, and its Versions the same list), with `version`: the version's id, its name and line, and `main`, the album
 * as it was opened, which a Versions row of the album itself opens again. Back goes to the page it was opened from;
 * from a version opened on another version's page, to the album. Its name and line ("FLAC 96kHz 24-bit · 10 tracks ·
 * Library") are shown under the artist (#modal-subtitle's data-version), and its tracks' lengths are its own, from its
 * page (album-view.js).
 *
 *   RouenVersionPage.open(v)                                 a Versions row's tap: that version's page
 *   RouenVersionPage.openMain()                              the album the open version is of
 *   RouenVersionPage.detail(album)                           its page's answer (a Response), asked again while not yet
 *   RouenVersionPage.times(album, then)                      its tracks' lengths to `then`, once its page has come
 *   RouenVersionPage.play(album, kind, zone)                 the whole copy played (a Response)
 *   RouenVersionPage.track(album, kind, index, title, zone)  one of its tracks (a Response)
 */
(function albumVersionPage() {
  "use strict";
  const W = /** @type {any} */ (window);
  /** Not yet (native mode connecting, the server slow): asked again this often, this many times, while it is open. */
  const AGAIN_MS = 4000, TRIES = 4;
  /** The place a version is opened at: past the end of every list, never a library album's (streaming.js UNLISTED). */
  const UNLISTED = 999999;
  const sleep = (/** @type {number} */ ms) => new Promise((r) => { setTimeout(r, ms); });

  /** Its format, track count and where it is, as its Versions row says them. @param {any} v */
  const lineOf = (v) => [v.format, typeof v.tracks === "number" ? `${v.tracks} track${v.tracks === 1 ? "" : "s"}` : null, v.where].filter(Boolean).join(" · ");

  /** The album a page's versions are of: the open one's own, or the one a version's page is of. @param {any} a */
  const mainOf = (a) => (a && a.version ? a.version.main : a);

  /** A version's page, over the page open now. @param {any} v  a row of /api/album/versions */
  function open(v) {
    const a = W.__currentAlbum, main = mainOf(a);
    if (!main || !main.title || !W.__openAlbum) return;
    const of = Object.assign({}, main);
    delete of.version;
    // The list the album was opened from (its source, zone and filter: app.js's opened()), kept to open it again in.
    const opts = a.version ? a.version.opts : W.__openAlbum.opened ? W.__openAlbum.opened() : { filter: null };
    // Back: to the page it was opened from; from another version's, to the album, as the album's own Back would.
    const back = a.version ? { album: of, opts: Object.assign({}, opts) } : true;
    W.__openAlbum({ offset: UNLISTED, title: of.title, subtitle: of.subtitle || "", image_key: null,
      version: { id: String(v.id), name: String(v.name || ""), line: lineOf(v), main: of, opts } }, { filter: null, back });
  }

  /** The album the open version is of, opened again in the list it was opened from. */
  function openMain() {
    const a = W.__currentAlbum;
    if (a && a.version && W.__openAlbum) W.__openAlbum(Object.assign({}, a.version.main), Object.assign({ filter: null }, a.version.opts));
  }

  /** Each version's tracks' lengths, from its page's answer. @type {WeakMap<object, Array<{ title: string, seconds: number }>>} */
  const lengths = new WeakMap();
  /** Who waits for them: the rows drawn before its page came (kept ones), painted once it does. @type {WeakMap<object, Function[]>} */
  const waiting = new WeakMap();
  /** @param {any} album @param {Function} then */
  function times(album, then) {
    const got = lengths.get(album);
    if (got) { then(got); return; }
    waiting.set(album, (waiting.get(album) || []).concat([then]));
  }

  /** @param {any} album */
  const who = (album) => ({ title: String(album.title || ""), artist: String(album.subtitle || ""), id: String(album.version.id) });

  /** Its page, asked again while the server says not yet and it is still the one open. @param {any} album @returns {Promise<Response>} */
  async function detail(album) {
    const q = new URLSearchParams(who(album));
    for (let tries = 1; ; tries++) {
      const r = await fetch("/api/album/version-page?" + q, { cache: "no-store" });
      if (r.ok) {
        const j = await r.clone().json().catch(() => null);
        if (j && Array.isArray(j.tracks)) {
          const got = j.tracks.map((/** @type {any} */ t) => ({ title: String(t.title || ""), seconds: Number(t.seconds) || 0 }));
          lengths.set(album, got);
          const then = waiting.get(album) || [];
          waiting.delete(album);
          then.forEach((f) => f(got));
        }
        return r;
      }
      if (r.status !== 503 || tries >= TRIES || W.__currentAlbum !== album) return r;
      await sleep(AGAIN_MS);
      if (W.__currentAlbum !== album) return r;
    }
  }

  /** @param {string} path @param {any} body */
  const post = (path, body) => fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  W.RouenVersionPage = {
    open, openMain, detail, times,
    /** @param {any} album @param {string} kind @param {string} zone */
    play: (album, kind, zone) => post("/api/album/version-play", Object.assign(who(album), { zone_id: zone, kind })),
    /** @param {any} album @param {string} kind @param {number} index @param {string} title @param {string} zone */
    track: (album, kind, index, title, zone) => post("/api/album/version-track-play",
      Object.assign(who(album), { track: index, track_title: title, zone_id: zone, kind })),
  };

  // Its line, under the artist, while a version's page is open: the artist line's own (album-versions.css), so it is
  // under the artist in every layout (a phone's one column, two columns, three), which a box of its own was not.
  const modal = document.getElementById("album-modal"), sub = document.getElementById("modal-subtitle");
  if (!modal || !sub) return;
  const paint = () => {
    const a = W.__currentAlbum, v = a && a.version && !modal.classList.contains("hidden") && !modal.classList.contains("np-mode") ? a.version : null;
    if (v) sub.dataset.version = [v.name, v.line].filter(Boolean).join(" · ");
    else delete sub.dataset.version;
  };
  const title = document.getElementById("modal-title");
  if (title) new MutationObserver(paint).observe(title, { childList: true, characterData: true, subtree: true });
  new MutationObserver(paint).observe(modal, { attributes: true, attributeFilter: ["class"] });
})();
