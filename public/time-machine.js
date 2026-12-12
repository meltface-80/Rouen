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
  /** A die's face, as its dots. @type {number[][][]} */
  const FACES = [[], [[12, 12]], [[8.5, 8.5], [15.5, 15.5]], [[8.5, 8.5], [12, 12], [15.5, 15.5]],
    [[8.5, 8.5], [15.5, 8.5], [8.5, 15.5], [15.5, 15.5]], [[8.5, 8.5], [15.5, 8.5], [12, 12], [8.5, 15.5], [15.5, 15.5]],
    [[8.5, 8], [15.5, 8], [8.5, 12], [15.5, 12], [8.5, 16], [15.5, 16]]];
  /** @param {number} n */
  const dots = (n) => FACES[n].map(([x, y]) => '<circle cx="' + x + '" cy="' + y + '" r="1.2"/>').join("");
  // Each tile's drawing, a 24-unit square stroked in the accent colour (Mandarin's, res/drawable/tm_*.xml there). The parts
  // a tap moves are their own (tm-motion classes, time-machine.css), drawn as before: the candles' flames, the clock's
  // arrow and its two hands, the die's dots; the wave carries its own squirm (an SVG <animate>, begun on a tap: CSS can't
  // move a path's shape on every browser).
  // The wave's two humps as high as a (8 drawn at rest); both ends stay where they are, so the arrowhead stays on it.
  const WAVE = (/** @type {number} */ a) => "M2.5 16c3.2 0 3.2 " + -a + " 6.4 " + -a + "s3.2 " + a + " 6.4 " + a + "c1.9 0 2.8-2.9 3.6-5.3";
  /** @type {Record<string, string>} */
  const ICONS = {
    otd: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/><path d="M10 15l1.6 1.6L15 13"/>',
    turning: '<path d="M4.5 20.5h15M5.5 20.5v-6.5h13v6.5"/><path d="M5.5 16.5c2 1.3 3.5 1.3 5 0s3-1.3 4.5 0 3 1.3 3.5 0"/><path d="M9 14v-3M15 14v-3"/>' +
      '<path class="tm-flame" d="M9 8.2c-.9-1 0-2.2 0-3.2 1 1 1.3 2.2 0 3.2z"/><path class="tm-flame tm-flame-2" d="M15 8.2c-.9-1 0-2.2 0-3.2 1 1 1.3 2.2 0 3.2z"/>',
    drift: '<path class="tm-wave" d="' + WAVE(8) + '"><animate attributeName="d" dur="0.7s" repeatCount="4" begin="indefinite" calcMode="spline" ' +
      'keyTimes="0;0.25;0.5;0.75;1" keySplines=".4 0 .6 1;.4 0 .6 1;.4 0 .6 1;.4 0 .6 1" values="' +
      [8, 3, 10, 4, 8].map(WAVE).join(";") + '"/></path><path d="M16.5 10.2l2.4.5.6-2.4"/>',
    ago: '<g class="tm-arrow"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/></g><path class="tm-min" d="M12 12.2V8"/><path class="tm-hour" d="M12 12.2l2.8 1.8"/>',
    spin: '<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><g class="tm-dots">' + dots(3) + "</g>",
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
    btn.addEventListener("click", () => { move(t.id, btn); pick(t.id, btn); });
    return btn;
  }

  /** How long a tap's motion lasts, the longest of them (time-machine.css), for the die's roll and its end. Half the
   * speed of 2.0.9-t19's (2.0.9-t23; the owner, 2026-12-12: "Slow the animations down to half current speed"). */
  const MOVE_MS = 2800;
  const ROLL_MS = 180;
  /**
   * A tap's motion (the owner, 2026-12-12: "The random album icon is animated. Can we add animations to the others"):
   * the calendar flips like a rolodex, the candles flicker and go out, the wave squirms, the clock runs backwards, the
   * die rolls. Played once from the start on each tap, and not at all where the phone asks for less motion.
   * @param {string} id @param {HTMLElement} btn
   */
  function move(id, btn) {
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    btn.classList.remove("is-moving");
    void btn.offsetWidth;   // the class off and on again in one frame would not restart a CSS animation
    btn.classList.add("is-moving");
    clearTimeout(/** @type {any} */ (btn).__moved);
    /** @type {any} */ (btn).__moved = setTimeout(() => btn.classList.remove("is-moving"), MOVE_MS);
    if (id === "drift") {
      const a = /** @type {SVGAnimationElement | null} */ (btn.querySelector(".tm-wave animate"));
      if (a && typeof a.beginElement === "function") a.beginElement();
    }
    if (id === "spin") roll(btn);
  }

  /** The die rolled: its face changes at random, never the same twice running, and comes to rest on its own (three). @param {HTMLElement} btn */
  function roll(btn) {
    const g = btn.querySelector(".tm-dots");
    if (!g) return;
    clearInterval(/** @type {any} */ (g).__roll);
    let last = 3;
    const end = Date.now() + MOVE_MS - ROLL_MS * 2;
    /** @type {any} */ (g).__roll = setInterval(() => {
      if (Date.now() >= end) { clearInterval(/** @type {any} */ (g).__roll); g.innerHTML = dots(3); return; }
      let n = last;
      while (n === last) n = 1 + Math.floor(Math.random() * 6);
      last = n;
      g.innerHTML = dots(n);
    }, ROLL_MS);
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
