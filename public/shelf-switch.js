// @ts-check
/*
 * shelf-switch.js — the Shelf's switch (dev/design/shelf-switch.md, 2.0.9-t5): its block on Settings → Wall Display &
 * Shelf, and what it takes away while off. The page is marked html.no-shelf, and touchnav.css hides the side menu's
 * Shelf entry and the bottom bar's Shelf button by it, whichever of their scripts draws them first.
 *
 * Kept on the server for every device (GET/POST /api/settings/display's `shelf`). This device keeps the last answer
 * (`rra-shelf-on`) so the page opens without a flash of a Shelf that is switched off; a change made on another device
 * arrives through the `settings` live revision (window.__live, app.js), read once every script has run.
 */
(function () {
  "use strict";
  const KEY = "rra-shelf-on";
  let on = true;
  try { on = localStorage.getItem(KEY) !== "0"; }
  catch (e) { /* storage blocked: on, as a fresh install, until the server answers */ }

  function paint() {
    document.documentElement.classList.toggle("no-shelf", !on);
    const cb = /** @type {HTMLInputElement | null} */ (document.getElementById("shelf-toggle"));
    if (cb) cb.checked = on;
  }

  /** The server's answer, taken as the truth. @param {any} j */
  function apply(j) {
    if (!j || typeof j.shelf !== "boolean") return;   // an older server: the Shelf stays as it was
    on = j.shelf;
    try { localStorage.setItem(KEY, on ? "1" : "0"); }
    catch (e) { /* storage blocked: the server still has it, and the page asks again when it opens */ }
    paint();
  }

  async function read() {
    try {
      const r = await fetch("/api/settings/display", { cache: "no-store" });
      if (r.ok) apply(await r.json());
    } catch (e) { /* unreachable: the page stays as it was last drawn */ }
  }

  function addBlock() {
    const pane = document.querySelector('.settings-pane[data-pane="display"]');
    if (!pane || document.getElementById("shelf-block")) return;
    pane.insertAdjacentHTML("beforeend", `
        <div class="settings-block" id="shelf-block">
          <h3 class="settings-block-title">Shelf</h3>
          <div class="settings-row">
            <span class="settings-label">Shelf <button class="settings-info-btn" data-info="On by default. Shelf flicks through your records as a record shop's racks. Off, it leaves the side menu, the bottom bar and the wall display, and its address goes to the remote. Shared by every device." aria-label="About Shelf">&#9432;</button></span>
            <label class="switch">
              <input type="checkbox" id="shelf-toggle" aria-label="Shelf">
              <span class="switch-track"><span class="switch-thumb"></span></span>
            </label>
          </div>
        </div>`);
    const cb = /** @type {HTMLInputElement} */ (document.getElementById("shelf-toggle"));
    cb.addEventListener("change", () => save(cb));
  }

  /** @param {HTMLInputElement} cb */
  async function save(cb) {
    const want = cb.checked;
    try {
      const r = await fetch("/api/settings/display", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shelf: want }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error || j.shelf !== want) throw new Error(j.error || "The Shelf's switch didn't save");
      apply(j);
    } catch (e) {
      cb.checked = on;   // refused or unreachable: the switch shows what is kept, not what was asked
      const w = /** @type {any} */ (window);
      if (w.__showToast) w.__showToast(/** @type {Error} */ (e).message, "error");
    }
  }

  addBlock();
  paint();
  read();
  const follow = () => {
    const live = /** @type {any} */ (window).__live;
    if (live) live.on((/** @type {Set<string>} */ changed, /** @type {boolean} */ first) => { if (changed.has("settings") && !first) read(); });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", follow, { once: true });
  else follow();
})();
