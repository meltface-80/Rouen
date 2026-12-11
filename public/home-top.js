// @ts-check
/*
 * home-top.js — the two switches at the top of Settings → Setup → Home Screen, and what they govern on Home
 * (dev/design/home-switches.md, 2.0.9-t4):
 *
 *   Show greeting          "Good morning" and the date above Home (painted here: moved out of app.js).
 *   Show album of the day  the album at the strip's right edge; off, the server stops choosing it and the strip's
 *                          tiles take its width (time-machine.css .home-today.no-aotd).
 *
 * Kept on the server for every device. Home learns them with its rows (app.js loadHomeLayout hands the answer to
 * apply()); this device keeps the last answer (`rra-home-top`) so Home opens drawn as it was left, without a flash
 * of a greeting or an album that is switched off.
 *
 * window.RouenHomeTop = { aotdOn(), greetingOn(), apply(answer) }. app.js's strip asks aotdOn() before it asks for
 * Album of the day, and window.__homeTodayChanged() (app.js) is called when that switch changes.
 */
(function () {
  "use strict";
  const KEY = "rra-home-top";
  /** @type {{ greeting: boolean, aotd: boolean }} */
  const state = { greeting: true, aotd: true };
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) || "null");
    if (kept && typeof kept === "object") {
      state.greeting = kept.greeting !== false;
      state.aotd = kept.aotd !== false;
    }
  } catch (e) { /* storage blocked or junk kept: both on, as a fresh install, until the server answers */ }

  // The greeting above Home: the part of the day, and the date. Not painted while switched off.
  function paintGreeting() {
    const box = document.getElementById("home-greeting");
    if (box) box.classList.toggle("hidden", !state.greeting);
    if (!state.greeting) return;
    const d = new Date(), h = d.getHours();
    const t = document.getElementById("home-greeting-text");
    const dt = document.getElementById("home-greeting-date");
    if (t) t.textContent = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
    if (dt) {
      try { dt.textContent = d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }); }
      catch (e) { dt.textContent = ""; }   // an engine without Intl options: no date rather than a wrong one
    }
  }

  function paint() {
    paintGreeting();
    const strip = document.getElementById("home-today");
    if (strip) strip.classList.toggle("no-aotd", !state.aotd);
    for (const [id, on] of [["home-greeting-on", state.greeting], ["home-aotd-on", state.aotd]]) {
      const cb = /** @type {HTMLInputElement | null} */ (document.getElementById(id));
      if (cb) cb.checked = on;
    }
  }

  /** The server's answer (the rows' GET, or a save's), taken as the truth. @param {any} j */
  function apply(j) {
    if (!j || typeof j.greeting !== "boolean" || typeof j.aotd !== "boolean") return;
    const was = state.aotd;
    state.greeting = j.greeting;
    state.aotd = j.aotd;
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { /* storage blocked: the server still has it, and Home asks again on the next open */ }
    paint();
    const w = /** @type {any} */ (window);
    if (was !== state.aotd && typeof w.__homeTodayChanged === "function") w.__homeTodayChanged();
  }

  // ----- the settings page: the two switches above the rows -----
  const SWITCH = (/** @type {string} */ id, /** @type {string} */ label) =>
    `<label class="switch"><input type="checkbox" id="${id}" aria-label="${label}">` +
    `<span class="switch-track"><span class="switch-thumb"></span></span></label>`;
  const INFO = (/** @type {string} */ text, /** @type {string} */ label) =>
    `<button class="settings-info-btn" data-info="${text}" aria-label="${label}">&#9432;</button>`;

  function addSwitches() {
    const pane = document.querySelector('.settings-pane[data-pane="homescreen"]');
    const first = pane && pane.querySelector(".settings-block");
    if (!pane || !first || document.getElementById("home-top-block")) return;
    first.insertAdjacentHTML("beforebegin", `
        <div class="settings-block" id="home-top-block">
          <div class="settings-row">
            <span class="settings-label">Show greeting ${INFO("Good morning, afternoon or evening, and the date, above Home. Shared by every device.", "About Show greeting")}</span>
            ${SWITCH("home-greeting-on", "Show greeting")}
          </div>
          <div class="settings-row">
            <span class="settings-label">Show album of the day ${INFO("One album from your library each day, at the right of the tiles under the greeting, until it is played. Off, the server stops choosing it, and Random Album and Audio Time Machine take its width. Shared by every device.", "About Show album of the day")}</span>
            ${SWITCH("home-aotd-on", "Show album of the day")}
          </div>
        </div>`);
    for (const [id, field] of [["home-greeting-on", "greeting"], ["home-aotd-on", "aotd"]]) {
      const cb = /** @type {HTMLInputElement | null} */ (document.getElementById(id));
      if (cb) cb.addEventListener("change", () => save(field, cb));
    }
  }

  /** @param {string} field @param {HTMLInputElement} cb */
  async function save(field, cb) {
    const want = cb.checked;
    try {
      const r = await fetch("/api/settings/home-top", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [field]: want }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error) throw new Error(j.error || "Couldn't save");
      apply(j);
    } catch (e) {
      cb.checked = !want;   // refused or unreachable: the switch shows what is kept, not what was asked
      const w = /** @type {any} */ (window);
      if (w.__showToast) w.__showToast(/** @type {Error} */ (e).message, "error");
    }
  }

  addSwitches();
  paint();
  setInterval(paintGreeting, 60 * 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) paintGreeting(); });

  /** @type {any} */ (window).RouenHomeTop = { aotdOn: () => state.aotd, greetingOn: () => state.greeting, apply };
})();
