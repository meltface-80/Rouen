// @ts-check
/*
 * zone-picker.js — the zone picker's markup in Mandarin's look (dev/design/zone-picker.md, 2.0.9-t8). It fills both
 * pickers, the mini bar's (#mt-zone-popover, index.html) and Now playing's (#np-device-popover, album-view.js): ALL
 * ZONES over three boxed buttons, PLAY ON over the rooms, then Group zones and Device power, boxed the same.
 *
 * Loaded before app.js, which finds these buttons by id when it starts and does what it did before (the toasts, the
 * endpoints, the sheets); the rooms are still drawn by app.js into the list. public/zone-picker.css paints it.
 * Copyright (c) 2026 Lewis Menzies (Music Duck / MusicD). Released under the MIT License.
 *
 *   RouenZonePicker.markup(prefix)   the picker's inner HTML; prefix "mt" or "np" names the ids
 *   RouenZonePicker.fill(el, prefix) writes it into el (nothing when el is missing)
 */
(function zonePicker() {
  "use strict";

  const SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"'
    + ' stroke-linejoin="round" aria-hidden="true">';
  /** Each button's glyph (Mandarin's, its item 573). */
  const GLYPH = {
    pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
    mute: '<path d="M11 5 6 9H2v6h4l5 4z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>',
    unmute: '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>',
    group: '<rect x="5" y="2.5" width="14" height="19" rx="2.5"/><circle cx="12" cy="14" r="3.4"/>'
      + '<circle cx="12" cy="6.4" r="1.1"/>',
    power: '<path d="M12 3v9"/><path d="M6.3 6.3a8 8 0 1 0 11.4 0"/>',
  };

  /** Each picker's ids, written whole so a search for one finds it here (and preflight's id audit reads them). */
  const IDS = {
    mt: { pause: 'id="mt-pause-all"', mute: 'id="mt-mute-all"', unmute: 'id="mt-unmute-all"', list: 'id="mt-zone-list"',
      group: 'id="mt-group-open"', power: 'id="mt-power-open"' },
    np: { pause: 'id="np-pause-all"', mute: 'id="np-mute-all"', unmute: 'id="np-unmute-all"', list: 'id="np-device-list"',
      group: 'id="np-group-open"', power: 'id="np-power-open"' },
  };

  /**
   * One boxed button: its glyph over its word, its full name for a screen reader.
   * @param {string} id its id attribute @param {keyof typeof GLYPH} glyph @param {string} word @param {string} name
   */
  function button(id, glyph, word, name) {
    return `<button class="zone-all-btn" type="button" ${id} aria-label="${name}">`
      + `${SVG}${GLYPH[glyph]}</svg><span>${word}</span></button>`;
  }

  /** @param {"mt" | "np"} prefix */
  function markup(prefix) {
    const id = IDS[prefix];
    return '<div class="np-popover-title">All zones</div>'
      + '<div class="zone-all-row">'
      + button(id.pause, "pause", "Pause", "Pause all zones")
      + button(id.mute, "mute", "Mute", "Mute all zones")
      + button(id.unmute, "unmute", "Unmute", "Unmute all zones")
      + '</div>'
      + '<div class="np-popover-title">Play on</div>'
      + `<div class="np-device-list" ${id.list}></div>`
      + '<div class="zone-tools-row">'
      + button(id.group, "group", "Group zones", "Group zones…")
      + button(id.power, "power", "Device power", "Device power…")
      + '</div>';
  }

  /** @param {Element | null} el @param {"mt" | "np"} prefix */
  function fill(el, prefix) { if (el) el.innerHTML = markup(prefix); }

  fill(document.getElementById("mt-zone-popover"), "mt");
  fill(document.getElementById("np-device-popover"), "np");
  /** @type {any} */ (window).RouenZonePicker = { markup, fill };
})();
