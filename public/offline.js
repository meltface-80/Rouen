// @ts-check
/*
 * offline.js — Rouen's page in the Android app with Rouen out of reach (dev/design/android-app.md §4.19,
 * v1.9.72-t29). The owner, 2026-10-30: "Offline use requires the app to have the same Rouen UI".
 *
 * Never loaded by Rouen's own page. The app puts it first in <head> of every page it serves itself: its own copy of
 * public/ when Rouen can't be reached as the page loads (OfflineSite.kt), and, from 2.0.10-t44, the phone's copy of
 * Rouen's page (PageFiles.kt; dev/design/phone-page.md §3.2, S2). Always the app's own copy of this file, made with
 * the bridge it talks to. So it runs before any of the page's scripts, and answers the page's /api from what is on
 * the phone, through the app's bridge (window.RouenPhone: albums(), album(title, artist), and the local* calls below),
 * only while the app says Rouen can't be reached (RouenPhone.pageOffline(), asked at each request; an app that can't
 * say: always, as before):
 *
 *   - the downloaded albums are the Library, and Home's "Downloaded" (home-downloads.js, a Home row from v1.9.72-t32);
 *   - an album's page is its download, its tracks as they were downloaded, with their lengths (v1.9.72-t32);
 *   - Home's other rows are off (they are Roon's);
 *   - the one zone is "This phone" (v1.9.72-t31): Play Now on an album or a track plays it on the phone's own player
 *     (RouenPhone.localPlay), and Queue and Play Next add to the phone's own queue (localAdd, v1.9.72-t32). The mini
 *     player, Now playing and the Queue screen are phone-local.js's, asked first (RouenLocal.answer);
 *   - every other route answers as empty, so a screen shows nothing rather than an error;
 *   - covers are not asked here: <img> goes to the app, which serves /api/image/dl:<key> from the album's cover.jpg.
 *
 * Home says the phone is offline, over its rows.
 *
 * Rouen lost, or back, under a page on show (S2): the app tells the page (window.__rouenPhoneChanged, heard as
 * "rouen:phone") and the next request finds it too. The screen stays where it was. Going offline, the page says Rouen
 * can't be reached, Home's rows are Downloaded alone, and the zone is the phone's (phone-local.js, "rouen:reach");
 * what is on screen stays. Coming back, Home's rows and the zones are Rouen's again, the live poll asks at once (it was
 * told Rouen was out of reach: every screen checks itself), and a screen read from the phone meanwhile is read again
 * from Rouen (AGAIN).
 */
(function rouenOffline() {
  "use strict";
  const W = /** @type {any} */ (window);
  const bridge = W.RouenPhone;
  if (!bridge || typeof bridge.albums !== "function") return;

  /** As the app said last. @type {boolean} */
  let off = true;
  /** What the page shows: offline or not, null before the first paint. @type {boolean | null} */
  let shown = null;
  /** The routes answered from the phone since Rouen was lost. @type {Set<string>} */
  const asked = new Set();
  /** Rouen can't be reached, as the app says now; the page follows once this request is answered. */
  function offlineNow() {
    if (typeof bridge.pageOffline === "function") {
      try { off = !!bridge.pageOffline(); } catch (e) { /* the app could not be asked: what it said last stands */ }
    }
    if (off !== shown) setTimeout(paint, 0);
    return off;
  }

  /** The bridge's answer. @param {() => string} f @param {any} none @returns {any} */
  const ask = (f, none) => { try { return JSON.parse(f()); } catch (e) { return none; } };
  /** The albums wholly on the phone, as the page's album tiles (phone-local.js's, loaded before any route is asked). */
  /** @returns {any[]} */
  const albums = () => { const local = /** @type {any} */ (window).RouenLocal; return local ? local.albums() : []; };
  /** An album's page, from its download. @param {URLSearchParams} q */
  function album(q) {
    const title = q.get("title") || "", artist = q.get("subtitle") || "";
    const a = ask(() => bridge.album(title, artist), null);
    if (!a || a.state !== "done") return null;
    return {
      title: a.title, subtitle: a.artist, image_key: "dl:" + a.key, offset: Number(q.get("offset")) || 0,
      actions: [{ kind: "play_now", title: "Play Now" }, { kind: "queue", title: "Queue" }, { kind: "play_next", title: "Play Next" }],
      tracks: (a.tracks || []).map((/** @type {any} */ t) => ({ title: t.title, subtitle: a.artist, length: t.length })),
    };
  }

  const HOME_ROWS = ["unplayed", "history", "later", "picks", "discover", "random", "library", "lotw", "genres"];
  /** One of the local* calls' answers, as the page's routes answer. @param {any} r @returns {[number, any]} */
  const done = (r) => (r && r.error ? [400, { error: r.error }] : [200, { ok: true }]);
  const failed = { error: "The app could not be asked." };
  /** Play Now plays; Queue and Play Next add to the phone's own queue. @param {any} b @param {string} t @param {string} a @param {string} track */
  function play(b, t, a, track) {
    if (b.kind === "queue" || b.kind === "play_next") return done(ask(() => bridge.localAdd(t, a, track, b.kind === "play_next" ? "1" : "0"), failed));
    return done(ask(() => bridge.localPlay(t, a, track || "0"), failed));
  }
  /** An album's track lengths, as /api/album/track-times answers. @param {URLSearchParams} q */
  function trackTimes(q) {
    const a = ask(() => bridge.album(q.get("title") || "", q.get("artist") || ""), null);
    if (!a || a.state !== "done") return { status: "none" };
    return { status: "ok", tracks: (a.tracks || []).map((/** @type {any} */ t) => ({ title: t.title, seconds: Math.round(Number(t.length) || 0) })) };
  }

  /** @param {URL} u @param {string} method @param {any} body @returns {[number, any]} */
  function answer(u, method, body) {
    const p = u.pathname;
    asked.add(p);
    // The live poll told Rouen is out of reach, so the first answer after it asks every screen to check itself.
    if (p === "/api/live") return [503, { error: "Rouen can't be reached." }];
    const local = /** @type {any} */ (window).RouenLocal;
    const own = local ? local.answer(u, method, body) : null;
    if (own) return own;
    if (method === "POST") {
      if (p === "/api/play") return play(body, String(body.title || ""), String(body.subtitle || ""), "");
      if (p === "/api/play-track") return play(body, String(body.album_title || ""), String(body.album_subtitle || ""), String(Number(body.track) || 0));
      return [503, { error: "Rouen can't be reached." }];
    }
    if (p === "/api/choices") return [200, { made: true, accounts: false, native: false }];
    // Rouen's own Tailscale can't be read from the phone: not answered as an empty state, which Away from home read as
    // "Tailscale is not in this install" (the owner's screen, 2026-11-10), but as Rouen out of reach.
    if (p === "/api/tailscale") return [503, { error: "Rouen can't be reached." }];
    // The page waits for Rouen to be paired with Roon before it shows Home: offline, what there is to show is here.
    if (p === "/api/status") return [200, { paired: true }];
    if (p === "/api/settings/home-rows") return [200, { rows: [{ id: "downloads", on: true }, ...HOME_ROWS.map((id) => ({ id, on: false }))] }];
    if (p === "/api/zones") return [200, { zones: local ? [local.zone()] : [] }];
    if (p === "/api/album/track-times") return [200, trackTimes(u.searchParams)];
    if (p === "/api/library/albums") {
      const all = albums(), from = Number(u.searchParams.get("offset")) || 0, n = Number(u.searchParams.get("count")) || all.length;
      return [200, { albums: all.slice(from, from + n), total: all.length }];
    }
    if (p === "/api/random-albums") return [200, { albums: albums(), total: albums().length, filtered: false }];
    if (p === "/api/album") {
      const a = album(u.searchParams);
      return a ? [200, a] : [404, { error: "Not on this phone." }];
    }
    return [200, {}];
  }

  const realFetch = window.fetch.bind(window);
  /** @param {RequestInfo | URL} input @param {RequestInit} [init] */
  window.fetch = function (input, init) {
    const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
    if (u.origin !== location.origin || !u.pathname.startsWith("/api/") || u.pathname.startsWith("/api/image/") || !offlineNow()) {
      return realFetch(input, init);
    }
    const method = String((init && init.method) || (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
    let sent = {};
    try { sent = init && typeof init.body === "string" ? JSON.parse(init.body) : {}; } catch (e) { sent = {}; /* not JSON: the route answers as for no body */ }
    const [status, out] = answer(u, method, sent);
    return Promise.resolve(new Response(JSON.stringify(out), { status, headers: { "Content-Type": "application/json" } }));
  };

  // Home: offline, it says so, over its rows (Downloaded is home-downloads.js's).
  function paintHome() {
    const home = document.getElementById("home-view");
    const was = document.getElementById("offline-home");
    if (!shown) { if (was) was.remove(); return; }
    if (!home || was) return;
    const note = document.createElement("div");
    note.id = "offline-home";
    note.className = "offline-note";
    note.textContent = albums().length ? "Offline: Rouen can't be reached. Here is what's on this phone."
      : "Offline: Rouen can't be reached, and there are no albums on this phone. Download one from its ⋯ when Rouen can be reached.";
    home.insertBefore(note, home.firstChild);
  }

  /** Home's rows as they are now: Downloaded alone offline (above), Rouen's own back again. */
  async function relayout() {
    if (typeof W.__applyHomeLayout !== "function") return;
    try {
      const j = await (await window.fetch("/api/settings/home-rows")).json();
      if (W.RouenHomeTop) W.RouenHomeTop.apply(j);
      W.__applyHomeLayout(j && j.rows);
    } catch (e) { /* Rouen not answering after all: Home keeps the rows it shows, and the app says when it changes */ }
  }

  /** A screen read from the phone while Rouen was lost, by its route: read again from Rouen, in place, when Rouen is back. */
  const AGAIN = /** @type {Record<string, () => void>} */ ({
    "/api/album": () => {
      const modal = document.getElementById("album-modal");
      const open = modal && !modal.classList.contains("hidden") && !modal.classList.contains("np-mode");
      if (open && W.__currentAlbum && typeof W.__openAlbum === "function") W.__openAlbum(W.__currentAlbum);
    },
    "/api/smart-picks": () => { if (typeof W.__showSmartPicks === "function") W.__showSmartPicks({ live: true }); },
    "/api/listen-later": () => { if (typeof W.__showListenLater === "function") W.__showListenLater({ live: true }); },
    "/api/discover": () => { if (typeof W.__showDiscover === "function") W.__showDiscover({ live: true }); },
  });

  /** Rouen lost, or back: the page follows, on the screen it is on. */
  function paint() {
    const now = off;
    if (now === shown) return;
    const first = shown === null;
    shown = now;
    document.documentElement.classList.toggle("rouen-offline", now);
    if (document.readyState !== "loading") paintHome();
    if (first) return;
    document.dispatchEvent(new CustomEvent("rouen:reach", { detail: { offline: now } }));
    if (typeof W.__showToast === "function") {
      W.__showToast(now ? "Offline: Rouen can't be reached. What's on this phone is on Home." : "Rouen can be reached again.");
    }
    void relayout();
    if (now) { asked.clear(); return; }
    window.dispatchEvent(new Event("online"));   // the live poll asks now
    // The Library wall and the Queue read again where they stand, if on show (each checks); the rest if read meanwhile.
    if (W.RouenLibWallPages && typeof W.RouenLibWallPages.refresh === "function") void W.RouenLibWallPages.refresh();
    if (typeof W.__queueMoved === "function") W.__queueMoved();
    for (const p of asked) { const again = AGAIN[p]; if (again) again(); }
    asked.clear();
  }
  offlineNow();
  paint();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", paintHome);
  // The app says something changed: Rouen lost or back is among what it says.
  document.addEventListener("rouen:phone", () => { offlineNow(); });

  const style = document.createElement("style");
  style.textContent = `
    .offline-note { margin: 0 0 14px; padding: 10px 14px; border-radius: 12px; background: var(--bg-elev-2); color: var(--text-dim); font-size: 14px; }`;
  (document.head || document.documentElement).appendChild(style);
})();
