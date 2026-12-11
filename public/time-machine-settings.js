// @ts-check
/*
 * time-machine-settings.js — Settings → Setup → Audio Time Machine (dev/design/time-machine.md §6, 2.0.9-t2), Mandarin's
 * page and words: Home's tiles in their order, each on or off (dragged by the grip, row-drag.js); the years and genres
 * the tiles keep to (the genres ticked in a dropdown, saved on Save); widening; Time Drift's start, step and where it has
 * got to; the birthdays Turning marks; how many albums know their release day; the presets above them all
 * (time-machine-presets.js, 2.0.9-t3). Kept on the server for every
 * device (/api/settings/time-machine, lib/time-machine/routes.js); each change is sent as it is made, and Home's tiles
 * drawn again with it.
 *
 * Its own script, so app.js is untouched: the Setup entry and the page are put in place here, after the Home Screen's.
 */
(function timeMachineSettings() {
  "use strict";
  const MARKS = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 75];
  /** @type {Record<string, string>} */
  const NAMES = { otd: "On This Day", turning: "Turning", drift: "Time Drift", ago: "A Year Ago", spin: "Spin a Year" };
  const STEPS = [["1m", "1 month"], ["3m", "3 months"], ["1y", "1 year"]];
  const CLOCK = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/><path d="M12 8v4.2l2.8 1.8"/></svg>';
  const BACK = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>';
  /** @param {string} id @param {string} label */
  const sw = (id, label) => `<label class="switch"><input type="checkbox" id="${id}" aria-label="${label}"><span class="switch-track"><span class="switch-thumb"></span></span></label>`;
  const CARET = '<svg class="settings-caret" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';
  /** A select in its wrap with the caret, as Settings' other selects. @param {string} id @param {string} label @param {string} [options] */
  const sel = (id, label, options) => `<div class="settings-select-wrap"><select id="${id}" class="settings-select" aria-label="${label}">${options || ""}</select>${CARET}</div>`;
  /** A row: its words, and its control. @param {string} words @param {string} control */
  const row = (words, control) => `<div class="settings-row"><span class="settings-label">${words}</span>${control}</div>`;

  const entry = document.querySelector('.settings-nav-item[data-pane="homescreen"]');
  const after = document.querySelector('.settings-pane[data-pane="homescreen"]');
  if (!entry || !after) return;
  entry.insertAdjacentHTML("afterend", `
          <button class="settings-nav-item" type="button" data-pane="timemachine">
            <span class="settings-nav-ico" aria-hidden="true">${CLOCK}</span>
            <span class="settings-nav-txt"><span class="settings-nav-title">Audio Time Machine</span></span>
          </button>`);
  after.insertAdjacentHTML("afterend", `
      <div class="settings-view settings-pane hidden" data-view="pane" data-pane="timemachine" data-parent="setup">
        <div class="settings-pane-head">
          <button class="settings-back" type="button" data-settings-back aria-label="Back to Setup">${BACK}</button>
          <h2>Audio Time Machine</h2>
        </div>
        <p class="settings-pane-desc">The tiles beside Random Album on Home, each choosing an album from your release dates and plays</p>

        <div class="settings-block">
          <div class="settings-block-title">Presets</div>
          <div class="tm-presets" id="tm-presets" role="group" aria-label="Presets"></div>
          <div class="settings-note">A tap loads one; hold one, or tap an empty one, to keep these settings in it.</div>
        </div>

        <div class="settings-block">
          <div class="settings-block-title">Tiles</div>
          <div class="settings-note tm-note-first">In their order on Home. Hold the handle to drag one; Random Album stays first.</div>
          <ul class="home-rows-list" id="tm-tile-list"></ul>
        </div>

        <div class="settings-block">
          <div class="settings-block-title">Years and genres</div>
          ${row("From the year", sel("tm-from", "From the year"))}
          ${row("To the year", sel("tm-to", "To the year"))}
          <div class="settings-row tm-genres-row">
            <span class="settings-label">Genres</span>
            <button class="settings-update-btn tm-genres-btn" id="tm-genres-btn" type="button" aria-expanded="false"><span id="tm-genres-words">All genres</span>${CARET}</button>
          </div>
          <div class="tm-genres-drop hidden" id="tm-genres-drop">
            <div class="tm-genres-none hidden" id="tm-genres-none">Roon sent no genres with your albums, so there are none to choose from yet.</div>
            <div class="tm-genres-list" id="tm-genres-list"></div>
            <div class="tm-genres-foot">
              <button class="settings-update-btn" id="tm-genres-cancel" type="button">Cancel</button>
              <button class="settings-update-btn tm-genres-save" id="tm-genres-save" type="button">Save</button>
            </div>
          </div>
          ${row("No album that day? Widen to the days either side", sw("tm-widen", "Widen to the days either side"))}
        </div>

        <div class="settings-block">
          <div class="settings-block-title">Time Drift</div>
          ${row("Time Drift starts in", sel("tm-drift-from", "Time Drift starts in"))}
          ${row("Each album moves the clock on", sel("tm-drift-step", "Each album moves the clock on", STEPS.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")))}
          <div class="settings-row"><span class="settings-label" id="tm-drift-now">Now at</span><button class="settings-update-btn tm-restart" id="tm-drift-restart" type="button">Start again</button></div>
        </div>

        <div class="settings-block">
          <div class="settings-block-title">Turning</div>
          <div class="settings-note tm-note-first">The birthdays Turning marks</div>
          <div class="lib-chips tm-marks" id="tm-marks"></div>
        </div>

        <div class="settings-block">
          <div class="settings-block-title">Release days</div>
          <div class="settings-row"><span class="settings-label" id="tm-days"></span></div>
          <div class="settings-note">On This Day and Turning choose from the albums that know their day. The days are Roon's own first, then your files' tags.</div>
        </div>
      </div>`);

  const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
  /** @param {string} text @param {string} [kind] */
  const toast = (text, kind) => { const w = /** @type {any} */ (window); if (w.__showToast) w.__showToast(text, kind); };
  /** The page as the server last answered ({ settings, genres, days, drift, presets, preset }). @type {any} */
  let state = null;
  /** The genres left out as ticked so far while the dropdown is open, sent only on Save; null while it is shut. @type {string[] | null} */
  let genresOut = null;

  /** @param {string} url @param {any} [body] */
  async function call(url, body) {
    const r = await fetch(url, body === undefined ? { cache: "no-store" }
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(j.error || "Couldn't save");
    return j;
  }
  async function load() {
    try { state = await call("/api/settings/time-machine"); } catch (e) { return; }   // what is drawn stays
    paint();
  }
  /**
   * A change sent; the answer drawn, Home's tiles read again. A refusal said, and the server's state drawn back.
   * @param {string} url @param {any} [body] @returns {Promise<boolean>} whether it was taken
   */
  async function send(url, body) {
    try {
      state = await call(url, body === undefined ? {} : body);
      paint();
      const w = /** @type {any} */ (window);
      if (w.RouenTimeMachine) w.RouenTimeMachine.load();
      return true;
    } catch (e) {
      toast(/** @type {Error} */ (e).message, "error");
      load();
      return false;
    }
  }
  /** @param {any} change */
  const save = (change) => send("/api/settings/time-machine", change);

  /** A select's years, newest first, with "Any" first where asked. @param {HTMLSelectElement} sel @param {number | null} value @param {boolean} any */
  function years(sel, value, any) {
    const now = new Date().getFullYear();
    const want = (any ? [["", "Any"]] : []).concat(Array.from({ length: now - 1899 }, (_, i) => [String(now - i), String(now - i)]));
    if (sel.options.length !== want.length) {
      sel.textContent = "";
      for (const [v, t] of want) sel.appendChild(Object.assign(document.createElement("option"), { value: v, textContent: t }));
    }
    sel.value = value == null ? "" : String(value);
  }

  /** The tiles' list: a grip, the name and a switch each, as the Home Screen's rows. @param {Array<{ id: string, on: boolean }>} tiles */
  function paintTiles(tiles) {
    const list = $("tm-tile-list");
    const drag = /** @type {any} */ (window).RouenRowDrag;
    if (drag && drag.dragging()) return;   // never redrawn under a finger
    list.textContent = "";
    for (const t of tiles) {
      const li = document.createElement("li");
      li.className = "home-row-item";
      li.dataset.tile = t.id;
      const grip = Object.assign(document.createElement("span"), { className: "home-row-grip", textContent: "⠿" });
      grip.setAttribute("aria-hidden", "true");
      const name = Object.assign(document.createElement("span"), { className: "home-row-name", textContent: NAMES[t.id] || t.id });
      const label = document.createElement("label");
      label.className = "switch";
      label.innerHTML = '<input type="checkbox"><span class="switch-track"><span class="switch-thumb"></span></span>';
      const cb = /** @type {HTMLInputElement} */ (label.querySelector("input"));
      cb.checked = t.on;
      cb.setAttribute("aria-label", NAMES[t.id] || t.id);
      cb.addEventListener("change", () => save({ tiles: tiles.map((x) => ({ id: x.id, on: x.id === t.id ? cb.checked : x.on })) }));
      li.append(grip, name, label);
      if (drag) drag.attach(list, li, grip, ".home-row-item", (/** @type {HTMLElement[]} */ rows) => {
        const order = rows.map((r) => r.dataset.tile);
        save({ tiles: order.map((id) => tiles.find((x) => x.id === id)) });
      });
      list.appendChild(li);
    }
  }

  /** The genres' list: the library's, most albums first, then those left out the library hasn't. */
  function genreNames() {
    const names = (state.genres || []).map((/** @type {any} */ g) => g.name);
    for (const g of state.settings.leaveOut || []) if (!names.some((/** @type {string} */ n) => n.toLowerCase() === g.toLowerCase())) names.push(g);
    return names;
  }
  /** @param {string[]} out @param {string} g */
  const ticked = (out, g) => !out.some((x) => x.toLowerCase() === g.toLowerCase());
  function paintGenres() {
    const names = genreNames();
    const saved = state.settings.leaveOut || [];
    const left = names.filter((/** @type {string} */ g) => !ticked(saved, g)).length;
    // None sent by Roon at all: said, rather than "All genres" over an empty list.
    const none = !(state.genres || []).length;
    $("tm-genres-words").textContent = none && !names.length ? "No genres from Roon"
      : left === 0 ? "All genres" : left >= names.length ? "None" : "All but " + left;
    $("tm-genres-none").classList.toggle("hidden", !none);
    $("tm-genres-save").classList.toggle("hidden", !names.length);
    const open = genresOut !== null;
    $("tm-genres-drop").classList.toggle("hidden", !open);
    $("tm-genres-btn").setAttribute("aria-expanded", String(open));
    if (!open) return;
    const list = $("tm-genres-list");
    list.textContent = "";
    for (const g of names) {
      const row = document.createElement("label");
      row.className = "tm-genre";
      const cb = Object.assign(document.createElement("input"), { type: "checkbox", checked: ticked(/** @type {string[]} */ (genresOut), g) });
      cb.addEventListener("change", () => {
        const out = /** @type {string[]} */ (genresOut).filter((x) => x.toLowerCase() !== g.toLowerCase());
        genresOut = cb.checked ? out : out.concat([g]);
      });
      row.append(cb, Object.assign(document.createElement("span"), { className: "tm-genre-name", textContent: g }));
      list.appendChild(row);
    }
  }

  function paint() {
    const st = state && state.settings;
    if (!st) return;
    paintTiles(st.tiles || []);
    const presets = /** @type {any} */ (window).RouenTMPresets;
    if (presets) presets.paint(state, send);
    years(/** @type {HTMLSelectElement} */ ($("tm-from")), st.from, true);
    years(/** @type {HTMLSelectElement} */ ($("tm-to")), st.to, true);
    years(/** @type {HTMLSelectElement} */ ($("tm-drift-from")), st.driftFrom, false);
    /** @type {HTMLSelectElement} */ ($("tm-drift-step")).value = st.driftStep;
    /** @type {HTMLInputElement} */ ($("tm-widen")).checked = !!st.widen;
    $("tm-drift-now").textContent = "Now at " + ((state.drift && state.drift.line) || "");
    const d = state.days || { known: 0, total: 0 };
    $("tm-days").textContent = Number(d.known).toLocaleString() + " of " + Number(d.total).toLocaleString() + " albums know their release day";
    paintGenres();
    const marks = $("tm-marks");
    marks.textContent = "";
    for (const age of MARKS) {
      const on = (st.marks || []).includes(age);
      const chip = Object.assign(document.createElement("button"), { type: "button", className: "lib-chip" + (on ? " is-on" : ""), textContent: String(age) });
      chip.setAttribute("aria-pressed", String(on));
      chip.setAttribute("aria-label", (on ? "Don't mark " : "Mark ") + age + " years");
      chip.addEventListener("click", () => {
        const next = on ? st.marks.filter((/** @type {number} */ m) => m !== age) : (st.marks || []).concat([age]);
        if (!next.length) { toast("Turning needs one birthday at least", "error"); return; }
        save({ marks: next });
      });
      marks.appendChild(chip);
    }
  }

  /** @param {string} id @param {string} key @param {(v: string) => any} as */
  const onSelect = (id, key, as) => $(id).addEventListener("change", () => save({ [key]: as(/** @type {HTMLSelectElement} */ ($(id)).value) }));
  const yearOf = (/** @type {string} */ v) => (v === "" ? null : Number(v));
  onSelect("tm-from", "from", yearOf);
  onSelect("tm-to", "to", yearOf);
  onSelect("tm-drift-from", "driftFrom", Number);
  onSelect("tm-drift-step", "driftStep", String);
  $("tm-widen").addEventListener("change", () => save({ widen: /** @type {HTMLInputElement} */ ($("tm-widen")).checked }));
  $("tm-drift-restart").addEventListener("click", () => send("/api/time-machine/drift/restart"));
  $("tm-genres-btn").addEventListener("click", () => {
    genresOut = genresOut === null && state ? (state.settings.leaveOut || []).slice() : null;
    if (state) paintGenres();
  });
  $("tm-genres-cancel").addEventListener("click", () => { genresOut = null; paintGenres(); });
  $("tm-genres-save").addEventListener("click", () => {
    const out = genresOut;
    genresOut = null;
    if (out) save({ leaveOut: out }); else paintGenres();
  });
  // Read each time the page is opened: the count moves as the library and its dates do.
  document.addEventListener("click", (e) => {
    const t = /** @type {HTMLElement} */ (e.target);
    if (t.closest && t.closest('.settings-nav-item[data-pane="timemachine"]')) { genresOut = null; load(); }
  });
})();
