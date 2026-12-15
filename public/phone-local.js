// @ts-check
/*
 * phone-local.js — "This phone" in the Android app, offline only: the phone's own player playing its downloads, shown
 * and driven by Rouen's page as one zone while Rouen can't be reached (offline.js answers every route and asks
 * RouenLocal.answer first). Its state, its queue (localQueue), its buttons (localControl, localSeek) and a tap in its
 * queue (localJump) are the phone's own player (RouenPhone.localState / localPlay).
 *
 * Online it shows the phone's own Roon zone only, away from home (v1.9.72-t79, below), and otherwise leaves the zones
 * alone (v1.9.72-t69; dev/design/android-app.md §4.23, the owner, 2026-11-02): the phone is a Roon zone of its own,
 * "Rouen <phone>", run by Rouen's server, which Roon plays like any zone. The standalone "This phone" of §4.22 — its
 * own zone on the page beside Roon's, playing the server's files and your TIDAL albums direct — is gone.
 *
 * Does nothing outside the app (no window.RouenPhone).
 */
(function rouenPhoneLocal() {
  "use strict";
  const W = /** @type {any} */ (window);
  const bridge = W.RouenPhone;
  if (!bridge || typeof bridge.localState !== "function") return;
  const PHONE = "this-phone";
  const offline = () => document.documentElement.classList.contains("rouen-offline");

  /** The bridge's answer. @param {() => string} f @param {any} none @returns {any} */
  const ask = (f, none) => { try { return JSON.parse(f()); } catch (e) { return none; } };
  /** What the phone plays: {state, index, count, position, length, title, artist, album, key}. */
  const state = () => ask(() => bridge.localState(), { state: "stopped" }) || { state: "stopped" };
  const playing = (/** @type {any} */ s) => !!(s && s.state && s.state !== "stopped");

  /** The downloads as the bridge lists them, kept a few seconds: the mini player asks each second while one plays. */
  /** @type {any[] | null} */
  let kept = null, keptAt = 0;
  function downloads() {
    if (!kept || Date.now() - keptAt > 5000) {
      const all = ask(() => bridge.albums(), []);
      kept = Array.isArray(all) ? all : [];
      keptAt = Date.now();
    }
    return kept;
  }
  /** A download's cover, by its key: its own offline, Roon's online. @param {string} key */
  function cover(key) {
    if (!key) return "";
    if (offline()) return "dl:" + key;
    const a = downloads().find((x) => x && x.key === key);
    return (a && a.image_key) || "";
  }
  /** The albums wholly on the phone, as the page's album tiles, A to Z by artist then title: Home's Downloaded, and
   * offline the Library. */
  function albums() {
    const done = downloads().filter((a) => a && a.state === "done");
    done.sort((a, b) => String(a.artist).localeCompare(String(b.artist)) || String(a.title).localeCompare(String(b.title)));
    return done.map((a, i) => ({ offset: i, title: a.title, subtitle: a.artist, image_key: cover(a.key) }));
  }

  /** The queue from the track playing on, as Rouen's /api/queue answers. */
  function queue() {
    const q = ask(() => bridge.localQueue(), []);
    const items = (Array.isArray(q) ? q : []).map((/** @type {any} */ t) => ({ queue_item_id: t.id, title: t.title,
      subtitle: t.artist, image_key: t.image_key || cover(t.key), length: Math.round(Number(t.length) || 0) }));
    return { items, history: [] };
  }

  /** Now playing's format badge (album-view.js npFormat): {kind, text} from what the phone plays, or none. @param {any} s */
  function fmt(s) {
    if (!s || !s.quality) return undefined;
    if (s.quality === "opus") return { kind: "opus", text: "256" };
    const rate = Number(s.rate) || 0;
    return { kind: "lossless", text: rate ? (rate / 1000).toFixed(1).replace(/\.0$/, "") + " kHz" : "" };
  }

  /** "This phone" playing its own, as Roon's zones are drawn. @param {any} s */
  function zone(s) {
    /** @type {any} */
    const z = { zone_id: PHONE, display_name: "This phone", state: s.state || "stopped", outputs: [],
      is_previous_allowed: true, is_next_allowed: true, is_seek_allowed: true,
      settings: { shuffle: false, loop: "disabled", auto_radio: false } };
    if (playing(s)) {
      z.now_playing = { line1: s.title || "", line2: s.artist || "", line3: s.album || "", image_key: s.image_key || cover(s.key),
        length: Math.round(Number(s.length) || 0), seek_position: Math.round(Number(s.position) || 0), format: fmt(s) };
      z.queue_items_remaining = Math.max(0, (Number(s.count) || 0) - (Number(s.index) || 0) - 1);
    }
    return z;
  }

  /** The album playing, as /api/album/now-playing answers. @param {any} s */
  function nowPlaying(s) {
    if (!playing(s)) return { album: null, tracks: [] };
    const a = ask(() => bridge.album(String(s.album || ""), String(s.artist || "")), null);
    return { album: { title: s.album, subtitle: s.artist, image_key: s.image_key || cover(s.key) },
      tracks: ((a && a.tracks) || []).map((/** @type {any} */ t) => ({ title: t.title, subtitle: s.artist, length: t.length })) };
  }

  /** One of the local* calls' answers, as the page's routes answer. @param {any} r @returns {[number, any]} */
  const done = (r) => (r && r.error ? [400, { error: r.error }] : [200, { ok: true }]);
  const failed = { error: "The app could not be asked." };

  /**
   * This phone's own routes — always answered here, since This phone is always the phone's own player (§4.22): the
   * answer, or null for a route that isn't one of them. @param {URL} u @param {string} method @param {any} body
   * @returns {[number, any] | null}
   */
  function answer(u, method, body) {
    const p = u.pathname, s = state();
    if (method === "POST") {
      if (p === "/api/control") return done(ask(() => bridge.localControl(String(body.command || "")), failed));
      if (p === "/api/seek") return done(ask(() => bridge.localSeek(String(Number(body.seconds) || 0)), failed));
      if (p === "/api/play-from-here") return done(ask(() => bridge.localJump(String(Number(body.queue_item_id) || 0)), failed));
      return null;
    }
    if (p === "/api/zone-state") return [200, { zone: zone(s) }];
    if (p === "/api/queue") return [200, queue()];
    if (p === "/api/album/now-playing") return [200, nowPlaying(s)];
    return null;
  }

  // forget: the downloads moved (window.__rouenDownloadsChanged, home-downloads.js), so they are read afresh.
  W.RouenLocal = { PHONE, zone: () => zone(state()), answer, albums, cover, forget: () => { kept = null; } };
  /**
   * The phone's volume keys (v1.9.72-t74; the owner, 2026-11-02: "unlink zone volume from the device buttons … use the
   * phone's volume control"). The app asks here where a press goes (MainActivity): "phone" when the zone selected is the
   * phone's own — its Roon zone ("Rouen <phone>", as the app's hello learned it) or This phone offline — and the app
   * moves the phone's own media volume; otherwise the press nudges the selected Roon zone, as before (window.__rouenVolumeKey,
   * app.js) and "roon" is answered. The phone plays Roon's stream at full gain, so its own volume is the volume. A
   * group with the phone's zone in it is Roon's (its other outputs' volume); a zone renamed in Roon is not known as the
   * phone's until the app's hello learns the new name.
   * @param {number} delta  +1 or -1 @returns {"phone" | "roon"}
   */
  W.__rouenVolumeKeyAt = (delta) => {
    const id = typeof W.__selectedZoneId === "function" ? W.__selectedZoneId() : null;
    const sel = /** @type {HTMLSelectElement | null} */ (document.getElementById("zone-select"));
    const opt = sel && id ? Array.from(sel.options).find((o) => o.value === id) : null;
    const mine = String(state().roon_zone || "");
    if (id === PHONE || (!!mine && !!opt && opt.textContent === mine)) return "phone";
    if (typeof W.__rouenVolumeKey === "function") W.__rouenVolumeKey(delta);
    return "roon";
  };
  /**
   * Away from home, the phone's own zone only (v1.9.72-t79; the owner, 2026-11-02: "It must be a straight drop-off for
   * Roon zones what are on the same subnet as the Roon server. On mobile data or another WiFi I must only see the phone
   * as a zone"). The app says where the phone is (RouenPhone.settings().network: "home" on the Roon server's own
   * network, "away" through Tailscale, "offline"); away, every zone and output list the page is given (/api/zones,
   * /api/outputs) keeps the phone's own Roon zone ("Rouen <phone>", as the app's hello learned it) and nothing else —
   * none at all if the app has not learned its name yet. Home and offline (offline.js's own answer) pass unchanged:
   * offline by the page's own mark ("rouen-offline"), not by "network", which says "away" on mobile data with Rouen out
   * of reach all the same (2.0.10-t44: that list lost This phone, and the page had no zone).
   */
  const network = () => String((ask(() => bridge.settings(), {}) || {}).network || "");
  const LISTS = new Set(["/api/zones", "/api/outputs"]);
  const realFetch = W.fetch.bind(W);
  /** @param {RequestInfo | URL} input @param {RequestInit} [init] */
  W.fetch = async function (input, init) {
    const res = await realFetch(input, init);
    /** @type {URL} */
    let u;
    try { u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href); } catch (e) { return res; /* not a URL the page can mean: not a zone list */ }
    if (u.origin !== location.origin || !LISTS.has(u.pathname) || !res.ok || offline() || network() !== "away") return res;
    const j = await res.clone().json().catch(() => null);
    if (!j || typeof j !== "object") return res;
    const mine = String(state().roon_zone || "");
    const ours = (/** @type {any} */ name) => !!mine && name === mine;
    if (Array.isArray(j.zones)) j.zones = j.zones.filter((/** @type {any} */ z) => z && ours(z.display_name));
    if (Array.isArray(j.outputs)) j.outputs = j.outputs.filter((/** @type {any} */ o) => o && (ours(o.zone_name) || ours(o.display_name)));
    return new Response(JSON.stringify(j), { status: res.status, statusText: res.statusText, headers: { "Content-Type": "application/json" } });
  };
  /**
   * The zones read again, in place (2.0.9-t20; the owner, 2026-12-12, on mobile data: the app "seems to be fully
   * re-rendering … only render what's new"). Reading the whole page afresh, as it did before, cost 8 to 18 s on mobile
   * data in the owner's log, every screen built again. Now app.js's loadZones (window.__rouenLoadZones) reads the list
   * and makes the page's pick from it (the zone kept from home if listed, else the first), and the zone select tells
   * the page's listeners as a change marked quiet: not a choice, so the zone kept from home stays kept and nothing is
   * offered to move. A zone list left open (Now playing's, the mini bar's) is closed, so it offers no zone that just
   * went. A read that fails, as it may while the phone's way to Rouen changes, is tried again, at most READ_TRIES times,
   * READ_GAP_MS apart. Without app.js's loadZones (app.js stopped before it), the page is read afresh, as before.
   * index.html, the one page that loads this, loads app.js after it. Answers whether the page stays.
   */
  const READ_TRIES = 4, READ_GAP_MS = 2000;
  const ZONE_LISTS = [["np-device-popover", "np-device"], ["mt-zone-popover", "mt-zone"]];
  let reading = false;
  async function zonesAgain() {
    if (typeof W.__rouenLoadZones !== "function") { location.reload(); return false; }
    if (reading) return true;   // the read under way gives the list as it is now
    reading = true;
    try {
      for (let i = 0; i < READ_TRIES; i++) {
        if (i) await new Promise((r) => { setTimeout(r, READ_GAP_MS); });
        if (!(await W.__rouenLoadZones())) continue;
        for (const [list, button] of ZONE_LISTS) {
          const el = document.getElementById(list);
          if (el && !el.classList.contains("hidden")) {
            el.classList.add("hidden");
            const b = document.getElementById(button);
            if (b) b.setAttribute("aria-expanded", "false");
          }
        }
        const sel = document.getElementById("zone-select");
        if (sel) sel.dispatchEvent(new CustomEvent("change", { detail: { quiet: true } }));
        return true;
      }
      return true;
    } finally { reading = false; }
  }
  // Leaving home, or coming back: the zones are read again at once, so the other zones drop off (or come back) straight
  // away rather than at the next time a list is asked. The app says so through window.__rouenPhoneChanged.
  let was = network();
  document.addEventListener("rouen:phone", () => {
    const now = network();
    const crossed = now !== was && (now === "away" || was === "away");
    was = now;
    if (crossed) void zonesAgain();
  });
  // Rouen lost, or back, under the page on show (offline.js; dev/design/phone-page.md §3.2, 2.0.10-t44): offline the
  // one zone is the phone's, and back again Roon's return, with the one chosen before (rra-zone).
  document.addEventListener("rouen:reach", () => { void zonesAgain(); });
  /**
   * Away, the phone's own zone is the one selected (v1.9.72-t82; the owner, 2026-11-03: "As soon as I drop the same
   * WiFi/subnet Roon server is on the phones app must become the default selected zone"). The page picks its zone once,
   * as it loads (app.js loadZones: the one kept from before if listed, else the first). Away, the list is the phone's
   * own zone only, so that pick is the phone's whenever it is listed then. It isn't while the phone's way to Rouen is
   * still coming up through Tailscale: the zone leaves Roon after 45 s without the phone (lib/phone/devices.js), and the
   * zones, read again at the crossing, have no zone and keeps "No zones available" after the zone is back. So, away,
   * every few seconds: once the page has made its pick, a selection that isn't the phone's own zone, with that zone
   * listed, has the zones read again so that the page picks it (in place since 2.0.9-t20, zonesAgain). Not more than once
   * in 15 s, should a reading not settle it. What was selected at home is kept (rra-zone), so coming home brings it back.
   */
  const LOOK_MS = 4000, AGAIN_MS = 15000, AGAIN_KEY = "rouen-away-pick";
  /** When the zones were last read again for this, across a read of the whole page where there is one. */
  const lastPick = () => { try { return Number(sessionStorage.getItem(AGAIN_KEY)) || 0; } catch (e) { return 0; /* storage refused: no memory of it, the 15 s from this page on */ } };
  let pickedAt = lastPick();
  async function pickPhone() {
    if (network() !== "away") return;
    const sel = /** @type {HTMLSelectElement | null} */ (document.getElementById("zone-select"));
    if (!sel || !sel.options.length) return;  // the page hasn't made its own pick yet
    const mine = String(state().roon_zone || "");
    const now = sel.options[sel.selectedIndex];
    if (!mine || (now && now.value && now.textContent === mine)) return;
    if (Date.now() - Math.max(pickedAt, lastPick()) < AGAIN_MS) return;
    const j = await W.fetch("/api/zones", { cache: "no-store" }).then((/** @type {Response} */ r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!j || !Array.isArray(j.zones) || !j.zones.some((/** @type {any} */ z) => z && z.display_name === mine)) return;
    pickedAt = Date.now();
    try { sessionStorage.setItem(AGAIN_KEY, String(pickedAt)); } catch (e) { /* storage refused: this page's own memory of it holds the 15 s */ }
    void zonesAgain();
  }
  setInterval(pickPhone, LOOK_MS);
  // Online, nothing more: the phone is its Roon zone (§4.23).
})();
