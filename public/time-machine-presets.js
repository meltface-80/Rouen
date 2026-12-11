// @ts-check
/*
 * time-machine-presets.js — Settings → Audio Time Machine's six presets (dev/design/time-machine.md §7, 2.0.9-t3),
 * Mandarin's (time-machine-presets.js) and its words: six boxes across the top of the page in Home's tiles' sleeves, 1
 * to 6 or the name each is given. A tap on one holding settings loads them; a long press (a right click) saves the
 * page's settings into it under a name; an empty one saves on a tap. The one in use is lit. Every setting but where
 * Time Drift has got to; kept on the server (POST /api/settings/time-machine/preset, lib/time-machine/presets.js).
 *
 * time-machine-settings.js draws the page and calls paint(state, send) each time it does: `send` posts, draws the
 * answer, reads Home's tiles again, and says a refusal itself.
 */
(function timeMachinePresets() {
  "use strict";
  const HOLD_MS = 500;
  const URL = "/api/settings/time-machine/preset";

  document.body.insertAdjacentHTML("beforeend", `
  <div id="tm-preset-overlay" class="confirm-overlay hidden" role="dialog" aria-modal="true" aria-labelledby="tm-preset-title">
    <div class="confirm-backdrop"></div>
    <div class="confirm-box">
      <p class="confirm-msg" id="tm-preset-title"></p>
      <input class="tm-preset-name" id="tm-preset-name" type="text" maxlength="24" autocomplete="off" aria-label="Name">
      <div class="confirm-actions">
        <button class="confirm-btn" id="tm-preset-cancel" type="button">Cancel</button>
        <button class="confirm-btn confirm-primary" id="tm-preset-save" type="button">Save</button>
      </div>
    </div>
  </div>`);

  const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const input = /** @type {HTMLInputElement} */ ($("tm-preset-name"));
  /** @param {string} text */
  const toast = (text) => { const w = /** @type {any} */ (window); if (w.__showToast) w.__showToast(text); };

  /** The page's state as last drawn ({ presets, preset }). @type {any} */
  let state = null;
  /** time-machine-settings.js's send. @type {((url: string, body: any) => Promise<boolean>) | null} */
  let send = null;
  /** The box being saved into while the name is asked for (0–5); null while the dialog is shut. @type {number | null} */
  let asking = null;

  /** A box's words: its name, or its number. @param {any} p @param {number} i */
  const nameOf = (p, i) => (p && p.name) || String(i + 1);

  /** [ask] sent; [said] told once it is taken (a refusal is said by send). @param {any} ask @param {string} said */
  async function press(ask, said) {
    if (send && await send(URL, ask)) toast(said);
  }

  /** The name asked for, to keep the page's settings in box [i]: its name now offered, all of it chosen to type over. @param {number} i */
  function ask(i) {
    const p = state && Array.isArray(state.presets) ? state.presets[i] : null;
    asking = i;
    $("tm-preset-title").textContent = "Save to preset " + (i + 1) + (p ? "?" : "");
    input.value = (p && p.name) || "";
    input.placeholder = String(i + 1);
    $("tm-preset-overlay").classList.remove("hidden");
    input.focus();
    input.select();
  }

  /** The dialog shut; [keep] saves the settings under the name typed. @param {boolean} keep */
  function shut(keep) {
    const i = asking;
    asking = null;
    $("tm-preset-overlay").classList.add("hidden");
    if (!keep || i === null) return;
    const name = input.value.trim();
    press({ slot: i + 1, save: true, name }, "Saved to preset " + (name || i + 1));
  }

  /**
   * A hold of HOLD_MS on [el] calls [held], and the click that ends it does nothing else; a finger that moves is a
   * scroll, not a hold. A right click is a hold at once.
   * @param {HTMLElement} el @param {() => void} held
   */
  function onHold(el, held) {
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    let ate = false, x = 0, y = 0;
    const stop = () => { if (timer) clearTimeout(timer); timer = null; };
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      ate = false; x = e.clientX; y = e.clientY;
      stop();
      timer = setTimeout(() => {
        timer = null;
        ate = true;
        if (navigator.vibrate) navigator.vibrate(25);
        held();
      }, HOLD_MS);
    });
    el.addEventListener("pointermove", (e) => { if (Math.abs(e.clientX - x) > 10 || Math.abs(e.clientY - y) > 10) stop(); });
    for (const ev of ["pointerup", "pointercancel", "pointerleave"]) el.addEventListener(ev, stop);
    el.addEventListener("contextmenu", (e) => { e.preventDefault(); stop(); held(); });
    el.addEventListener("click", (e) => {
      if (!ate) return;
      ate = false;
      e.stopImmediatePropagation();
      e.preventDefault();
    }, true);
  }

  /** The six boxes from the page's state, the one in use lit. @param {any} st @param {(url: string, body: any) => Promise<boolean>} post */
  function paint(st, post) {
    state = st;
    send = post;
    const row = $("tm-presets");
    if (!row || !st) return;
    const boxes = Array.isArray(st.presets) ? st.presets : [null, null, null, null, null, null];
    row.textContent = "";
    boxes.forEach((/** @type {any} */ p, /** @type {number} */ i) => {
      const on = st.preset === i + 1;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tm-tile tm-preset" + (p ? "" : " is-empty") + (on ? " is-on" : "");
      b.setAttribute("aria-label", (p ? "Load preset " : "Save to preset ") + nameOf(p, i));
      b.setAttribute("aria-pressed", String(on));
      b.appendChild(Object.assign(document.createElement("span"), { className: "tm-name", textContent: nameOf(p, i) }));
      if (p && p.name) b.appendChild(Object.assign(document.createElement("span"), { className: "tm-count", textContent: String(i + 1) }));
      b.addEventListener("click", () => (p ? press({ slot: i + 1 }, nameOf(p, i) + " loaded") : ask(i)));
      onHold(b, () => ask(i));
      row.appendChild(b);
    });
  }

  $("tm-preset-cancel").addEventListener("click", () => shut(false));
  $("tm-preset-save").addEventListener("click", () => shut(true));
  $("tm-preset-overlay").addEventListener("click", (e) => {
    if (e.target instanceof Element && e.target.classList.contains("confirm-backdrop")) shut(false);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); shut(true); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); shut(false); }
  });

  /** @type {any} */ (window).RouenTMPresets = { paint };
})();
