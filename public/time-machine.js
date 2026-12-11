// @ts-check
/*
 * time-machine.js — Audio Time Machine on Home (dev/design/time-machine.md §3–4, 2.0.9-t1), Mandarin's (its
 * public/app/time-machine.js), in Rouen's page.
 *
 * The strip under the greeting (#home-today) is two rows of three small tiles, Album of the day at its right edge
 * (app.js renderHomeToday). Random Album is the first tile, its disc turning as it always did (app.js playUnheard spins
 * it); after it the Time Machine's tiles switched on, in the owner's order: On This Day, Turning, Time Drift, A Year Ago,
 * Spin a Year. A tap asks the server for an album by the tile's rule (lib/time-machine/routes.js) and offers it in Random
 * Album's sheet (random-pick-sheet.js) with why it was chosen; nothing to choose, the server's words in a toast.
 *
 *   window.RouenTimeMachine.box()   the tiles' box, made once and kept (a disc mid-turn keeps turning)
 *   window.RouenTimeMachine.load()  the tiles asked for again (a Home visit; this page coming back into view)
 */
(function timeMachine() {
  "use strict";
  // Each tile's drawing, a 24-unit square stroked in the accent colour (Mandarin's, res/drawable/tm_*.xml there).
  /** @type {Record<string, string>} */
  const ICONS = {
    otd: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/><path d="M10 15l1.6 1.6L15 13"/>',
    turning: '<path d="M4.5 20.5h15M5.5 20.5v-6.5h13v6.5"/><path d="M5.5 16.5c2 1.3 3.5 1.3 5 0s3-1.3 4.5 0 3 1.3 3.5 0"/><path d="M9 14v-3M15 14v-3"/><path d="M9 8.2c-.9-1 0-2.2 0-3.2 1 1 1.3 2.2 0 3.2zM15 8.2c-.9-1 0-2.2 0-3.2 1 1 1.3 2.2 0 3.2z"/>',
    drift: '<path d="M2.5 16c3.2 0 3.2-8 6.4-8s3.2 8 6.4 8c1.9 0 2.8-2.9 3.6-5.3"/><path d="M16.5 10.2l2.4.5.6-2.4"/>',
    ago: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/><path d="M12 8v4.2l2.8 1.8"/>',
    spin: '<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><circle cx="8.5" cy="8.5" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="15.5" cy="15.5" r="1.2"/>',
  };
  const DISC = '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3.2"/><circle cx="12" cy="12" r="0.9" fill="currentColor" stroke="none"/>' +
    '<path d="M6.6 8.4A6.6 6.6 0 0 1 9.4 5.9"/><path d="M17.4 15.6A6.6 6.6 0 0 1 14.6 18.1"/>';
  /** @type {Record<string, string>} */
  const NAMES = { otd: "On This Day", turning: "Turning", drift: "Time Drift", ago: "A Year Ago", spin: "Spin a Year" };
  const COUNTED = ["otd", "turning", "ago"];
  const KEPT = "rra-time-machine";   // this device's copy of the last answer, drawn at once while the next is asked

  /** @typedef {{ id: string, on: boolean, name?: string, label?: string, count?: number }} Tile */
  /** @type {{ tiles: Tile[] } | null} */
  let state = null;
  try { state = JSON.parse(localStorage.getItem(KEPT) || "null"); } catch (e) { state = null; }   // storage off or a bad copy: drawn when the server answers
  /** @type {HTMLElement | null} */
  let box = null;

  /** @param {string} text @param {string} [kind] */
  const toast = (text, kind) => { const w = /** @type {any} */ (window); if (w.__showToast) w.__showToast(text, kind); };
  /** @param {string} paths */
  const svg = (paths) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + paths + "</svg>";

  /** A small tile: its drawing and its name. @param {string} cls @param {string} name @param {string} paths */
  function tile(cls, name, paths) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tm-tile " + cls;
    btn.setAttribute("aria-label", name);
    const icon = document.createElement("span");
    icon.className = "tm-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = svg(paths);
    const label = document.createElement("span");
    label.className = "tm-name";
    label.textContent = name;
    btn.append(icon, label);
    return btn;
  }

  /** Random Album, the first tile: the disc turning on its own centre, faster while it chooses (app.js playUnheard). */
  function unheardTile() {
    const btn = tile("tm-unheard", "Random Album", DISC);
    btn.id = "home-unheard-tile";
    btn.title = "Choose a random album you haven’t heard in 12 months";
    /** @type {HTMLElement} */ (btn.querySelector(".tm-icon")).classList.add("unheard-disc");
    btn.addEventListener("click", () => { const w = /** @type {any} */ (window); if (w.__playUnheard) w.__playUnheard(btn); });
    return btn;
  }

  /** A Time Machine tile: its name as the server says it ("Turning 40"), and how many it has to choose from today. @param {Tile} t */
  function tmTile(t) {
    const name = t.label || NAMES[t.id];
    const btn = tile("tm-" + t.id, name, ICONS[t.id]);
    btn.dataset.tile = t.id;
    if (COUNTED.includes(t.id) && (t.count || 0) > 0) {
      const n = document.createElement("span");
      n.className = "tm-count";
      n.textContent = String(t.count);
      btn.appendChild(n);
    }
    btn.addEventListener("click", () => pick(t.id, btn));
    return btn;
  }

  /** The tiles drawn: Random Album kept as it is (its disc mid-turn), the Time Machine's after it. */
  function draw() {
    if (!box) return;
    const unheard = box.querySelector("#home-unheard-tile") || unheardTile();
    const tiles = ((state && state.tiles) || []).filter((t) => t && t.on && NAMES[t.id]);
    box.textContent = "";
    box.appendChild(unheard);
    for (const t of tiles) box.appendChild(tmTile(t));
    box.classList.toggle("tm-none", !tiles.length);
  }

  /** The tiles' box, made once: app.js puts it at the strip's left. */
  function getBox() {
    if (!box) {
      box = document.createElement("div");
      box.id = "tm-tiles";
      box.className = "tm-tiles";
      draw();
    }
    return box;
  }

  let asking = false;
  /** The tiles as the server says now (their counts turn over with the day), kept on this device. */
  async function load() {
    if (asking) return;
    asking = true;
    try {
      const r = await fetch("/api/time-machine", { cache: "no-store" });
      if (!r.ok) return;   // not paired, or a server from before 2.0.9: what is drawn stays
      const j = await r.json();
      if (!j || !Array.isArray(j.tiles)) return;
      state = { tiles: j.tiles };
      try { localStorage.setItem(KEPT, JSON.stringify(state)); } catch (e) { /* storage off: the tiles are asked for on each visit anyway */ }
      draw();
    } catch (e) {
      return;   // offline or restarting: what is drawn stays
    } finally {
      asking = false;
    }
  }

  /** A tile tapped: the album its rule chooses, offered as Random Album's is, with why. @param {string} id @param {HTMLElement} btn */
  async function pick(id, btn) {
    const zone = /** @type {HTMLSelectElement | null} */ (document.getElementById("zone-select"));
    if (!zone || !zone.value) { toast("Select a zone first"); return; }
    if (btn.classList.contains("is-busy")) return;
    btn.classList.add("is-busy");
    try {
      const r = await fetch("/api/time-machine/pick?tile=" + encodeURIComponent(id), { cache: "no-store" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Could not choose an album");
      if (!j.album) { toast(j.said || "Nothing to choose from"); return; }
      const w = /** @type {any} */ (window);
      if (w.RouenPick) w.RouenPick.show(j.album, j.line || "");
    } catch (e) {
      toast(/** @type {Error} */ (e).message || "Request failed", "error");
    } finally {
      btn.classList.remove("is-busy");
    }
  }

  // Back into view (another app, a locked phone): the day may have turned, and plays been made elsewhere.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && box && box.isConnected) load();
  });

  /** @type {any} */ (window).RouenTimeMachine = { box: getBox, load };
})();
