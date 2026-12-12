"use strict";
// 2.0.9-t12: Settings → Audio Devices, how the queue follows the phone (public/transfer-prefs.js,
// dev/design/queue-transfer.md §2.1), as Mandarin lays it out: under the device cards and a divider, Transfer Queue,
// Away from Home Transfer Queue and the Default Home Zone, each with its note; saved on the server at once, put back if
// refused. Rouen's server is stubbed here.

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const STUB = `
window.__posts = [];
window.__refuse = false;
window.__kept = { out: true, in: true, homeZone: "attic" };
window.__installFetch(function (u, o) {
  if (u.indexOf("/api/settings/transfer") > -1) {
    if (o && o.method === "POST") {
      var b = JSON.parse(o.body); window.__posts.push(b);
      if (window.__refuse) return window.__json({ error: "Couldn't save it." }, 500);
      Object.assign(window.__kept, b);
    }
    var snap = Object.assign({}, window.__kept, { zones: [{ id: "k1", name: "Kitchen" }, { id: "l1", name: "<b>Lounge</b>" }] });
    if (window.__hold) {   // a slow read: answered, with what was kept when it was asked, only on __release()
      window.__hold = false;
      return new Promise(function (res) { window.__release = function () { res(window.__json(snap)); }; });
    }
    return window.__json(snap);
  }
  if (u.indexOf("/api/zones") > -1) return window.__json({ zones: [] });
  if (u.indexOf("/api/") > -1) return window.__json({});
  return undefined;
});`;

const DRIVER = `
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  window.__openSettingsPane("playback");
  await sleep(200);
  const pane = document.querySelector('.settings-pane[data-pane="playback"]');
  const box = document.getElementById("transfer-prefs");
  T("after_devices", !!box && box.previousElementSibling.classList.contains("settings-divider")
    && box.previousElementSibling.previousElementSibling.id === "ad-devices-block");
  T("order", [...pane.querySelectorAll("#ad-devices, #transfer-out, #transfer-in, #transfer-home, #waveform-enabled")].map((e) => e.id));
  T("labels", [...box.querySelectorAll(".settings-label")].map((l) => l.firstChild.textContent.trim()));
  const notes = () => [document.getElementById("transfer-out-note").textContent, document.getElementById("transfer-in-note").textContent];
  const sel = document.getElementById("transfer-home");
  T("loaded", [document.getElementById("transfer-out").checked, document.getElementById("transfer-in").checked, notes()]);
  T("choices", [...sel.options].map((o) => [o.value, o.textContent]));
  T("chosen", sel.value);
  T("markup", box.querySelectorAll("option b").length);

  // Away from Home off: saved at once; the Default Home Zone dims.
  const inBox = document.getElementById("transfer-in");
  inBox.click();
  await sleep(150);
  T("in_off", [window.__posts.slice(), inBox.checked, notes()[1], sel.disabled, document.getElementById("transfer-home-block").style.opacity]);
  // A zone chosen.
  sel.value = "k1"; sel.dispatchEvent(new Event("change"));
  await sleep(150);
  T("home_saved", window.__posts.at(-1));
  // Refused: put back as kept.
  window.__refuse = true;
  const outBox = document.getElementById("transfer-out");
  outBox.click();
  await sleep(150);
  T("refused", [window.__posts.at(-1), outBox.checked, notes()[0]]);
  // A slow read begun as the page comes on screen, then a change saved before it answers: the change stays on screen.
  window.__refuse = false;
  window.__hold = true;
  pane.classList.add("hidden"); await sleep(50);
  pane.classList.remove("hidden"); await sleep(50);
  outBox.click(); await sleep(150);
  window.__release(); await sleep(150);
  T("raced", [outBox.checked, window.__kept.out]);
`;

test("Audio Devices: the queue's handover switches under the devices, saved at once, put back if refused (2.0.9-t12)",
  { skip: !harness.available && "no chromium" }, () => {
    const r = harness.renderPage({ name: "transfer-prefs", stub: STUB, driver: DRIVER, windowSize: "430x900" });
    harness.assertNoPageError(assert, r);
    assert.equal(r.after_devices, true, "under the device cards, after a divider");
    assert.deepEqual(r.order, ["ad-devices", "transfer-out", "transfer-in", "transfer-home", "waveform-enabled"]);
    assert.deepEqual(r.labels, ["Transfer Queue (last playing zone)", "Away from Home Transfer Queue", "Default Home Zone"]);
    assert.deepEqual(r.loaded, [true, true, ["Leaving home, its queue waits on this phone for Play.", "Home again, the queue waits in the home zone for Play."]]);
    assert.deepEqual(r.choices, [["", "Last playing zone"], ["k1", "Kitchen"], ["l1", "<b>Lounge</b>"], ["attic", "attic"]],
      "the last zone that played, then the home zones, and a kept one gone from Roon by its id");
    assert.equal(r.chosen, "attic");
    assert.equal(r.markup, 0, "a zone's name is text");
    assert.deepEqual(r.in_off, [[{ in: false }], false, "Off: home again, this phone stops and keeps its queue.", true, "0.45"]);
    assert.deepEqual(r.home_saved, { homeZone: "k1" });
    assert.deepEqual(r.refused, [{ out: false }, true, "Leaving home, its queue waits on this phone for Play."], "put back as kept");
    assert.deepEqual(r.raced, [false, false], "a read begun before a save does not draw over it");
  });
