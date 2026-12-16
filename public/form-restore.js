// @ts-check
/*
 * form-restore.js — Rouen's controls never take the browser's restored state (#678, 2.1.1-t19).
 *
 * A page brought back through its history — the Rouen app's WebView restores its page when Android has recreated the
 * app, and a browser's Back does the same — has its form controls' saved states put back by Chromium right after the
 * page's load event. By then Rouen has painted every switch, slider and list from its own truth (the server, this
 * device's last answer), and the restore overwrites that silently: no change event, nothing painting it again. That is
 * how the Shelf's switch showed off while the Shelf was on. What the browser saved is never Rouen's truth, so no
 * control takes it: each one there at load is marked autocomplete="off", which Chromium honours when it restores (a
 * control made after load is never restored). A control that sets its own autocomplete (a sign-in's) keeps it.
 *
 * Loaded last on each page that has controls (index.html, shelf.html, display.html's sign-in:
 * test/static/form-restore.test.js), so its load listener runs after every other script has made its controls, and
 * before the restore.
 */
(function () {
  "use strict";
  const CONTROLS = 'input[type="checkbox"], input[type="radio"], input[type="range"], select';
  function optOut() {
    for (const el of document.querySelectorAll(CONTROLS)) {
      if (!el.hasAttribute("autocomplete")) el.setAttribute("autocomplete", "off");
    }
  }
  window.addEventListener("load", optOut);
})();
