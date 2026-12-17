"use strict";
// 2.1.3-t5: Settings → Setup → Music folder (public/music-folder.js; dev/design/music-folder.md §2), the Windows
// install's music folder. Its entry is there only where the server says so; a folder saved restarts Rouen and the page
// waits for it to come back with the folder; refused, the reason is said under the box. 2.1.4-t1: on Docker the page
// is there to read only, and says what Rouen finds in /music.

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

/** The server, faked: window.__mf is what GET answers, window.__post what POST does. */
const STUB = (state) => `
window.__mf = ${JSON.stringify(state)};
window.__posts = [];
window.__post = function () { return window.__json({ error: "unset" }, 500); };
window.__installFetch(function (u, opts) {
  if (u.indexOf("/api/music-folder") > -1) {
    if (opts && opts.method === "POST") { window.__posts.push(JSON.parse(opts.body)); return window.__post(JSON.parse(opts.body)); }
    return window.__json(window.__mf);
  }
  if (u.indexOf("/api/zones") > -1) return window.__json({ zones: [] });
  return undefined;
});
`;

const OPEN = `
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const entry = document.querySelector('.settings-nav-item[data-pane="musicfolder"]');
  const pane = document.querySelector('.settings-pane[data-pane="musicfolder"]');
  await sleep(50);
  const shown = () => !!entry && !entry.classList.contains("hidden");
`;

test("on the Windows install: the entry shown; a path refused is said; a new one saved restarts and comes back", () => {
  const r = harness.renderPage({ name: "music-folder-windows", stub: STUB({ can: true, from: "default", dir: "", mounted: false }), driver: OPEN + `
  T("entry", shown());
  if (!shown()) return;
  window.__openSettingsPane("setup");
  await sleep(20);
  const asked = window.__callsMatching("/api/music-folder");
  entry.click();
  await sleep(50);
  T("opened", [!pane.classList.contains("hidden"), window.__callsMatching("/api/music-folder") - asked, $("music-folder-input").value,
    $("music-folder-status").textContent]);
  window.__post = function () { return window.__json({ error: "Give the folder's whole path." }, 400); };
  $("music-folder-input").value = "Music";
  $("music-folder-save").click();
  await sleep(50);
  T("refused", [$("music-folder-status").textContent, $("music-folder-input").classList.contains("is-bad"), window.__posts.slice()]);
  window.__post = function (b) { return window.__json({ ok: true, dir: "D:\\\\Music", restarting: true }); };
  $("music-folder-input").value = '"D:\\\\Music"';
  $("music-folder-save").click();
  await sleep(50);
  T("restarting", [$("music-folder-status").textContent, $("music-folder-input").value, $("music-folder-input").classList.contains("is-bad")]);
  window.__mf = { can: true, docker: false, from: "saved", dir: "D:\\\\Music", mounted: true, empty: false, albums: 1234 };
  await sleep(2300);
  T("back", $("music-folder-status").textContent);
  window.__post = function () { return window.__json({ ok: true, dir: "D:\\\\Music", restarting: false }); };
  $("music-folder-save").click();
  await sleep(50);
  T("same", $("music-folder-status").textContent);
` });
  harness.assertNoPageError(assert, r);
  assert.equal(r.entry, true, "the Windows install's entry hidden");
  assert.deepEqual(r.opened, [true, 1, "", "None chosen: an album's Extra, a box set's disc pictures, waveforms of your files and labels from their tags are off until you give the folder your music is in."],
    "opened, the page asks again");
  assert.deepEqual(r.refused, ["Give the folder's whole path.", true, [{ dir: "Music" }]]);
  assert.deepEqual(r.restarting, ["Saved. Rouen is restarting to read D:\\Music…", "D:\\Music", false]);
  assert.equal(r.back, "Rouen reads your music files in D:\\Music: " + (1234).toLocaleString() + " albums found.",
    "the page did not come back with the folder");
  assert.equal(r.same, "That is already the folder Rouen reads.");
});

test("elsewhere (Rouen Lite, a plain npm start, a server too old to have it): no entry", () => {
  for (const [name, stub] of [["music-folder-lite", STUB({ can: false, docker: false, from: "default", dir: "", mounted: false })],
    ["music-folder-old", ""]]) {
    const r = harness.renderPage({ name, stub, driver: OPEN + `T("entry", shown()); T("there", !!entry && !!pane);` });
    harness.assertNoPageError(assert, r);
    assert.deepEqual([r.there, r.entry], [true, false], name);
  }
});

test("MUSIC_DIR set in Windows: shown read-only, no Save, said where to change it; a folder away said", () => {
  const r = harness.renderPage({ name: "music-folder-env", stub: STUB({ can: true, from: "env", dir: "E:\\Tunes", mounted: false }), driver: OPEN + `
  T("env", [shown(), $("music-folder-input").value, $("music-folder-input").readOnly, $("music-folder-save").classList.contains("hidden"),
    $("music-folder-status").textContent]);
  window.__mf = { can: true, from: "saved", dir: "\\\\\\\\NAS\\\\Music", mounted: false };
  window.__openSettingsPane("musicfolder");
  await sleep(50);
  T("away", [$("music-folder-input").readOnly, $("music-folder-save").classList.contains("hidden"), $("music-folder-status").textContent]);
` });
  harness.assertNoPageError(assert, r);
  assert.deepEqual(r.env, [true, "E:\\Tunes", true, true, "Set by MUSIC_DIR in Windows' environment variables: change it there. E:\\Tunes can't be reached right now."]);
  assert.deepEqual(r.away, [false, false, "\\\\NAS\\Music can't be reached right now: an album's Extra, a box set's disc pictures, waveforms of your files and labels from their tags are off until it is back."],
    "opened straight to the page, it did not ask again");
});

test("on Docker (2.1.4-t1): the entry shown, nothing to type, and what Rouen finds in /music said", () => {
  const r = harness.renderPage({ name: "music-folder-on-docker",
    stub: STUB({ can: false, docker: true, from: "default", dir: "/music", mounted: false }), driver: OPEN + `
  const look = () => [$("music-folder-row").classList.contains("hidden"), $("music-folder-status").textContent];
  T("entry", shown());
  T("none", look());
  T("about", document.getElementById("music-folder-info").dataset.info);
  const again = async (mf) => { window.__mf = mf; window.__openSettingsPane("setup"); await sleep(20);
    window.__openSettingsPane("musicfolder"); await sleep(50); return look(); };
  T("empty", await again({ can: false, docker: true, from: "default", dir: "/music", mounted: true, empty: true, albums: null }));
  T("found", await again({ can: false, docker: true, from: "default", dir: "/music", mounted: true, empty: false, albums: 1 }));
  T("yet", await again({ can: false, docker: true, from: "env", dir: "/srv/tunes", mounted: true, empty: false, albums: null }));
` });
  harness.assertNoPageError(assert, r);
  assert.equal(r.entry, true, "Docker's entry hidden");
  const OFF = "an album's Extra, a box set's disc pictures, waveforms of your files and labels from their tags";
  assert.deepEqual(r.none, [true, "No music folder: " + OFF + " are off. Add -v followed by your music folder's path and "
    + ":/music:ro to Rouen's docker command, then run it again."]);
  assert.match(r.about, /On Docker the docker command gives it, in its -v line/);
  assert.doesNotMatch(r.about, /File Explorer/);
  assert.deepEqual(r.empty, [true, "/music is empty: the folder the docker command gives Rouen isn't on this computer, or has "
    + "nothing in it. " + OFF + " are off until its -v line names the folder your music is in."]);
  assert.deepEqual(r.found, [true, "Rouen reads your music files in /music: 1 album found."]);
  assert.deepEqual(r.yet, [true, "Rouen hasn't found any albums in /srv/tunes yet. It looks a minute or so after it starts; "
    + "if this stays, the docker command's -v line may not name the folder your music is in."]);
});
