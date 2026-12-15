"use strict";
// ---------------------------------------------------------------------------
// Settings → Native mode (v1.9.18, dev/design/roon-native.md §10.4; always on since 2.0.6-t21, §11): no switch, and
// its status line, in the real page — that the page is in the Settings list and opens, and says what the server's
// status says: in use, not in use (suspended) and why and when it tries again, or off by ROUEN_NATIVE=off.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const DAY = Date.UTC(2026, 9, 14, 9, 30);
const ON = { on: true, active: true, reading: false, checking: null, suspended: null, emergency: null,
  lastRead: { at: DAY, ms: 95000, albums: 12968, pages: 130 },
  checked: { after: "Your server updated from 2.0 (1500) to 2.0 (1600)", at: DAY },
  report: { albums: 12968, matched: 12961, bySource: { local: 19, qobuz: 12937, tidal: 5 }, twoSources: 2, noSource: 0, notListed: 5,
    left: 7, coverSame: 0, unmatched: [] } };
const SUSPENDED = { on: true, active: false, reading: false, checking: null, suspended: { why: "The Core refused the connection.", at: DAY },
  emergency: null, lastRead: null, checked: null, report: null };
const EMERGENCY = { on: false, active: false, reading: false, checking: null, suspended: null,
  emergency: "The container was started with ROUEN_NATIVE=off.", lastRead: null, checked: null, report: null };

function stub(first) {
  return `
window.__posts = [];
window.__state = ${JSON.stringify(first)};
window.__installFetch(function (u, init) {
  if (u.indexOf("/api/roon-direct") > -1) {
    if (init && init.method === "POST") window.__posts.push(u);
    return window.__json(window.__state);
  }
  if (u.indexOf("/api/status") > -1) return window.__json({ paired: true });
  if (u.indexOf("/api/") > -1) return window.__json({});
  return undefined;
});`;
}

const DRIVER = `
  var st = document.createElement("style"); st.textContent = ".settings-sheet { animation: none !important; }";
  document.head.appendChild(st);
  document.getElementById("settings-toggle").click();
  await window.__sleep(300);
  var nav = document.querySelector('.settings-nav-item[data-pane="roon"]');
  T("nav", { there: !!nav, after: nav && nav.previousElementSibling && nav.previousElementSibling.getAttribute("data-pane"),
             before: nav && nav.nextElementSibling && nav.nextElementSibling.getAttribute("data-pane"),
             title: nav && nav.querySelector(".settings-nav-title").textContent });
  nav.click();
  await window.__sleep(500);
  var pane = document.querySelector('.settings-pane[data-pane="roon"]');
  var line = document.getElementById("roon-direct-status");
  var always = line.parentElement;
  var info = always.querySelector(".settings-info-btn");
  var notice = pane.querySelector(".roon-direct-notice");
  // Everything the page shows but its notice (v1.9.23: Roon is named once, there).
  var rest = pane.cloneNode(true); var rn = rest.querySelector(".roon-direct-notice"); if (rn) rn.remove();
  var infos = Array.prototype.map.call(rest.querySelectorAll(".settings-info-btn"), function (b) { return b.getAttribute("data-info") + b.getAttribute("aria-label"); });
  T("names", { rest: rest.textContent + " " + infos.join(" "), infos: infos.length,
               notice: notice ? (notice.textContent.match(/Roon/g) || []).length : -1 });
  T("notice", { text: notice ? notice.textContent.replace(/\\s+/g, " ").trim() : "",
                links: notice ? Array.prototype.map.call(notice.querySelectorAll("a"), function (a) { return a.href; }) : [],
                after_status: !!notice && !!(line.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING) });
  // The page's blocks, top to bottom (the owner, 2026-12-15; roon-native.md §11.1).
  T("order", Array.prototype.map.call(pane.querySelectorAll(".settings-block"), function (b) {
    return b === notice ? "notice" : b === always ? "always on" : b.id || "?";
  }));
  // Gap 7 (2.1.1-t7, roon-native.md §11.1): what Rouen writes by itself, in plain sight, not only in an ⓘ.
  var writes = document.getElementById("roon-writes-note");
  T("writes", { text: writes ? writes.textContent.replace(/\\s+/g, " ").trim() : "", inAlways: !!writes && always.contains(writes),
                seen: !!writes && writes.getBoundingClientRect().height > 0 });
  T("opened", { shown: !pane.classList.contains("hidden"), switches: pane.querySelectorAll('input[type="checkbox"]').length,
                line: line.textContent, info: info && info.getAttribute("aria-label"), label: always.querySelector(".settings-label").textContent,
                which: (document.querySelector("#roon-direct-status a") || {}).href || null, posts: window.__posts });
`;

const render = (name, first) => harness.renderPage({ name, windowSize: "390x844", budgetMs: 15000, driver: DRIVER, stub: stub(first) });

test("Settings → Native mode: no switch; not in use, says why and when it tries again", async (t) => {
  const r = render("roon-settings", SUSPENDED);
  harness.assertNoPageError(assert, r);

  // First in the list, where it followed Services until Services went (v1.9.72-t76).
  await t.test("a Native mode page first in the Settings list, before Audio Devices", () => {
    assert.equal(r.nav.there, true);
    assert.equal(r.nav.after, null);
    assert.equal(r.nav.before, "playback");
    assert.equal(r.nav.title, "Native mode");
  });

  // The owner, v1.9.23: the page names Roon once — in its notice, to say Rouen is not affiliated.
  await t.test("Roon is named in the notice only, and once", () => {
    assert.doesNotMatch(r.names.rest, /Roon/, "THE one: the page names Roon outside its notice");
    assert.equal(r.names.notice, 1);
    assert.equal(r.names.infos, 2, "the ⓘ of the status board and of native mode, each read for its name");
  });

  // The owner, 2026-12-15 (2.0.10-t36): the status board first, then native mode, always on, then the notice, last.
  await t.test("THE one for 2.0.10-t36: the status board at the top, native mode always on under it, Read this first last", () => {
    assert.deepEqual(r.order, ["roon-board-block", "always on", "notice"]);
  });

  await t.test("Read this first: below the status, with its links (v1.9.20), and what happens when it fails (§11)", () => {
    assert.match(r.notice.text, /^Read this first\. Native mode is an unofficial development\. Rouen is not affiliated with Roon Labs, and native mode is not made, endorsed or supported by them — this is the only place Rouen names them\./);
    assert.match(r.notice.text, /“not hardened for 3rd party use”/);
    assert.match(r.notice.text, /turn native mode off with ROUEN_NATIVE=off on Rouen's container \(Rouen Lite: "native": "off" in its settings file\) and restart your server\./);
    assert.match(r.notice.text, /Keep port 9332 on your own network, never forward it to the internet\./);
    assert.match(r.notice.text, /Rouen then uses only the official extension API, and tries native mode again at 04:00, when Rouen restarts, or when Rouen or your server updates\.$/);
    assert.deepEqual(r.notice.links, [
      "https://github.com/arthursoares/roon-api-reverse-engineering",
      "https://community.roonlabs.com/t/reverse-engineering-the-roon-desktop-clients-local-protocol-typescript-client-docs/321731",
      "https://github.com/meltface-80/Rouen/blob/main/LICENSE",
      "https://github.com/meltface-80/Rouen/issues",
    ]);
    assert.equal(r.notice.after_status, true);
  });

  await t.test("gap 7 (2.1.1-t7): what Rouen writes to the library by itself, said under native mode, not only in an ⓘ", () => {
    assert.equal(r.writes.text, "What Rouen writes to your library by itself: Rouen's own Listen later, Dynamic Playlists and playlists move " +
      "onto your server's own each time Rouen connects, and a Dynamic Playlist or playlist again when you save one in Rouen. " +
      "What has moved leaves Rouen's own list and is shown from your server's (a Dynamic Playlist's is kept as a backup). " +
      "Anything else Rouen changes in your library, such as a heart, an add or an edit, waits for you to ask.");
    assert.equal(r.writes.inAlways, true, "not under Native mode: always on");
    assert.equal(r.writes.seen, true, "drawn with no height: hidden");
  });

  await t.test("THE one (2.0.6-t21): no switch; not in use, why, and when it tries again", () => {
    assert.equal(r.opened.shown, true);
    assert.equal(r.opened.switches, 0, "a switch to turn native mode off");
    assert.match(r.opened.label, /^Native mode: always on/);
    assert.match(r.opened.line, /^Not in use since .+: The Core refused the connection\.\nRouen is using the official extension API for everything\. It tries native mode again at 04:00, or when Rouen or your server updates, or when Rouen restarts\.$/);
    assert.equal(r.opened.info, "About native mode");
    assert.deepEqual(r.opened.posts, [], "nothing posted by opening the page");
  });
});

test("Settings → Native mode: in use, says what it matched", async (t) => {
  const r = render("roon-settings-on", ON);
  harness.assertNoPageError(assert, r);
  await t.test("gap 7 (2.1.1-t7): in use, what Rouen writes to the library by itself is said", () => {
    assert.equal(r.writes.seen, true);
    assert.match(r.writes.text, /^What Rouen writes to your library by itself: /);
  });
  await t.test("the match shown", () => {
    assert.match(r.opened.line, /^Matched 12,961 of 12,968 albums — Local 19 · Qobuz 12,937 · TIDAL 5\./);
    assert.match(r.opened.line, /TIDAL 5\.\n/);
    assert.match(r.opened.line, /\n7 not matched, so shown with no source \(2 listed by your server under two sources\)\./);
    assert.match(r.opened.which || "", /\/api\/roon-direct\/unmatched$/, "no way to see which albums were not matched");
    assert.match(r.opened.line, /\nLast read .+, in 1 min 35 s\./);
    assert.doesNotMatch(r.opened.line, /Roon/, "the status names Roon (v1.9.23: only the notice does)");
    assert.match(r.opened.line, /\nChecked after Your server updated from 2\.0 \(1500\) to 2\.0 \(1600\), .+: passed\.\n/);
  });
});

test("Settings → Native mode: off by the container's ROUEN_NATIVE=off, said so", async () => {
  const r = render("roon-settings-emergency", EMERGENCY);
  harness.assertNoPageError(assert, r);
  assert.equal(r.opened.line, "Off: The container was started with ROUEN_NATIVE=off.");
  assert.equal(r.writes.seen, false, "gap 7's note on what is written by itself, shown while nothing is (the review)");
  assert.equal(r.writes.inAlways, true);
});

// v1.9.21 (dev/design/native-remote.md §3.3, §4): Native status — the one
// connection, and the library the screens were given from Roon's own list.
const NATIVE = Object.assign({}, ON, { report: null,
  link: { running: true, up: true, session: 3, since: DAY, objects: 486, reconnects: 2, lastDown: { at: DAY, why: "the nightly reconnect" },
    keepalive: { sent: 6, answered: 5, missed: 1 } },
  library: { albums: 12968, paired: 12963, unpaired: 3, hidden: 2, bySource: { local: 19, qobuz: 12944, tidal: 5, none: 0 } } });
const KA_SILENT = Object.assign({}, NATIVE, { link: Object.assign({}, NATIVE.link, { keepalive: { sent: 9, answered: 5, missed: 4 } }) });
// v1.9.27: hearts — album hearts fallen back, tracks working.
const HEARTS = Object.assign({}, NATIVE, { hearts: { album: { on: false, why: "Your server refused an album heart (\"Refused\")." },
  track: { on: true }, albumSet: 2, albumConfirmed: 1, awaiting: 1, trackSet: 3 } });
const FELL_BACK = Object.assign({}, ON, { report: null, library: null,
  link: { running: true, up: false, session: null, since: null, objects: null, reconnects: 0, lastDown: null },
  fellBack: { at: DAY, why: "The Core refused page 3: Busy." } });

test("Settings → Roon: Native status — the connection, Roon's list, and a fallback", async (t) => {
  const r = render("roon-settings-native", NATIVE);
  harness.assertNoPageError(assert, r);
  await t.test("THE one: the connection and the library, as the server says", () => {
    assert.match(r.opened.line, /^Connected to your server since .+ · 486 objects held · reconnected 2×\.\n/);
    assert.match(r.opened.line, /\nLast reconnect .+: the nightly reconnect\.\n/);
    assert.match(r.opened.line, /\nYour library is your server's own list: 12,968 albums — Local 19 · Qobuz 12,944 · TIDAL 5\.\n/);
    assert.match(r.opened.line, /\n3 of them the official API lists under another name: those open through your server's search\.\n/);
    assert.match(r.opened.line, /\n2 of them hidden on your server \(duplicates, or hidden by hand\), shown as its "Show hidden" shows them\.\n/, "2.0.10-t6, §19.6");
    assert.doesNotMatch(render("roon-settings-native-nohidden", Object.assign({}, NATIVE, { library: Object.assign({}, NATIVE.library, { hidden: 0 }) })).opened.line,
      /hidden on your server/, "none hidden: nothing said");
    assert.doesNotMatch(r.opened.line, /Matched/, "the old match shown beside Roon's own list");
    assert.doesNotMatch(r.opened.line, /Roon/, "the status names Roon (v1.9.23: only the notice does)");
  });
  const k = render("roon-settings-keepalive", KA_SILENT);
  harness.assertNoPageError(assert, k);
  await t.test("v1.9.24: keepalives the server stopped answering (three in a row) are said; one missed is not", () => {
    assert.match(k.opened.line, /\nYour server is not answering Rouen's keepalives\.\n/);
    assert.doesNotMatch(r.opened.line, /keepalives/);
  });
  const h = render("roon-settings-hearts", HEARTS);
  harness.assertNoPageError(assert, h);
  await t.test("v1.9.27: hearts — a kind that fell back says why; what was sent is counted", () => {
    assert.match(h.opened.line, /\nAlbum hearts are off until the next reconnect: Your server refused an album heart \("Refused"\)\./);
    assert.doesNotMatch(h.opened.line, /Track hearts are off/);
    assert.match(h.opened.line, /\nHearts sent to your server: 2 albums \(1 seen in its next read\), 3 tracks\./);
    assert.doesNotMatch(r.opened.line, /hearts/i, "hearts said when the status had none");
  });
  const f = render("roon-settings-fellback", FELL_BACK);
  harness.assertNoPageError(assert, f);
  await t.test("a failed read: why, and that the official API's list is back meanwhile", () => {
    assert.match(f.opened.line, /^Connecting to your server…\nThe last read failed .+: The Core refused page 3: Busy\. Until a read succeeds, your library is the official API's list\./);
    assert.doesNotMatch(f.opened.line, /Roon/);
  });
});

// v1.9.63 (the owner, native-remote.md §13): hearts are always on — no switch; and since 2.0.8-t2 no "Whose favourites"
// either (profiles.md §13.2, the owner, 2026-11-26: "I don't want this profile selector here for favourites"; "Native mode
// is not tied to any profile. It's on, simple as that").
const HEARTS_ON = Object.assign({}, NATIVE, { hearts: { album: { on: true }, track: { on: true }, albumSet: 0, albumConfirmed: 0, awaiting: 0, trackSet: 0,
  off: null, profiles: [{ id: "cafebabe", name: "Owner" }, { id: "deadbeef", name: "Guest" }], profile: "cafebabe", favourites: 1234 } });
const HEARTS_DRIVER = `
  var st = document.createElement("style"); st.textContent = ".settings-sheet { animation: none !important; }";
  document.head.appendChild(st);
  document.getElementById("settings-toggle").click();
  await window.__sleep(300);
  document.querySelector('.settings-nav-item[data-pane="roon"]').click();
  await window.__sleep(500);
  var pane = document.querySelector('.settings-pane[data-pane="roon"]');
  T("seen", { switches: pane.querySelectorAll('input[type="checkbox"]').length, selects: pane.querySelectorAll("select").length,
    whose: /Whose favourites/.test(pane.textContent), block: !!document.getElementById("roon-hearts-block") });
`;
const HEARTS_STUB = (status) => `
window.__installFetch(function (u, init) {
  if (u.indexOf("/api/roon-direct") > -1) return window.__json(${JSON.stringify(status)});
  if (u.indexOf("/api/status") > -1) return window.__json({ paired: true });
  if (u.indexOf("/api/") > -1) return window.__json({});
  return undefined;
});`;

test("THE one for v1.9.63 and §13.2: Settings → Native mode — no switch for hearts, and no Whose favourites, with several Roon profiles too", async () => {
  if (!harness.available) return;
  const r = harness.renderPage({ name: "roon-settings-hearts-block", windowSize: "390x844", budgetMs: 15000, driver: HEARTS_DRIVER, stub: HEARTS_STUB(HEARTS_ON) });
  harness.assertNoPageError(assert, r);
  assert.equal(r.seen.switches, 0, "a switch on the page: hearts, or native mode itself (always on since 2.0.6-t21)");
  assert.deepEqual([r.seen.whose, r.seen.block, r.seen.selects], [false, false, 0], "THE one for the owner's screenshot: native mode tied to a profile");
});

// v1.9.63 (the owner, native-remote.md §13): the status board — one row per thing native mode does, a green, red or
// grey light and a line; asked for on each open of the pane, not on every status poll.
const ROWS = [
  { id: "connection", name: "Connection to your server", light: "green", line: "Connected." },
  { id: "library", name: "Library", light: "green", line: "Your server's own list: 12,968 albums." },
  { id: "hearts", name: "Hearts", light: "green", line: "On: your server's list has 1,234 favourite albums." },
  { id: "later", name: "Listen Later", light: "red", line: "1 album on Rouen's own list isn't on your server's yet: \"Blue\": not found" },
  { id: "smart", name: "Dynamic Playlists", light: "green", line: "All of them your server's smart playlists: 4 smart playlists." },
  { id: "playlists", name: "Playlists", light: "grey", line: "Not read yet." },
  { id: "add", name: "Add to library", light: "grey", line: "None asked for since Rouen started." }];
const BOARD_STUB = (status) => `
window.__boards = 0;
window.__installFetch(function (u, init) {
  if (u.indexOf("/api/native/status") > -1) { window.__boards++; return window.__json({ rows: ${JSON.stringify(ROWS)} }); }
  if (u.indexOf("/api/roon-direct") > -1) return window.__json(${JSON.stringify(status)});
  if (u.indexOf("/api/status") > -1) return window.__json({ paired: true });
  if (u.indexOf("/api/") > -1) return window.__json({});
  return undefined;
});`;
const BOARD_DRIVER = `
  var st = document.createElement("style"); st.textContent = ".settings-sheet { animation: none !important; }";
  document.head.appendChild(st);
  document.getElementById("settings-toggle").click();
  await window.__sleep(300);
  document.querySelector('.settings-nav-item[data-pane="roon"]').click();
  await window.__sleep(700);
  var block = document.getElementById("roon-board-block");
  T("shown", !block.classList.contains("hidden"));
  // Where each block is drawn, from one source (getBoundingClientRect): the board, native mode, the notice.
  T("tops", [block, document.getElementById("roon-direct-status").parentElement, document.querySelector(".roon-direct-notice")]
    .map(function (b) { return Math.round(b.getBoundingClientRect().top); }));
  T("rows", Array.prototype.map.call(document.querySelectorAll("#roon-board li"), function (li) {
    var dot = li.firstElementChild;
    return { id: li.dataset.row, light: li.dataset.light, colour: getComputedStyle(dot).backgroundColor, said: dot.getAttribute("aria-label"),
      text: li.textContent, width: dot.getBoundingClientRect().width };
  }));
  T("old", ["roon-find-block", "roon-copy-block", "roon-later-block", "roon-smart-move-block"].filter(function (id) { return document.getElementById(id); }));
  T("asked", window.__boards);
`;

test("THE one for v1.9.63: Settings → Native mode — the status board, each row's light and line, in place of the old blocks", async () => {
  if (!harness.available) return;
  const r = harness.renderPage({ name: "roon-settings-board", windowSize: "390x844", budgetMs: 15000, driver: BOARD_DRIVER, stub: BOARD_STUB(NATIVE) });
  harness.assertNoPageError(assert, r);
  assert.equal(r.shown, true, "no board with native mode on");
  assert.ok(r.tops[0] < r.tops[1] && r.tops[1] < r.tops[2], `the board, native mode and the notice drawn at ${r.tops}: not in that order (2.0.10-t36)`);
  assert.deepEqual(r.rows.map((x) => [x.id, x.light]), ROWS.map((x) => [x.id, x.light]));
  const colours = { green: "rgb(46, 204, 113)", red: "rgb(229, 72, 77)", grey: "rgb(138, 138, 138)" };
  for (const x of r.rows) {
    assert.equal(x.colour, colours[x.light], `${x.id}'s light isn't ${x.light}`);
    assert.equal(x.width, 10, `${x.id}'s light isn't drawn`);
  }
  assert.deepEqual(r.rows.map((x) => x.said), ["working", "working", "working", "failing", "working", "not used yet", "not used yet"]);
  assert.equal(r.rows[3].text, "Listen Later — 1 album on Rouen's own list isn't on your server's yet: \"Blue\": not found");
  assert.deepEqual(r.old, [], "the old blocks are still on the page");
  assert.equal(r.asked, 1, "the board asked for more than once on one open");
  const off = harness.renderPage({ name: "roon-settings-board-off", windowSize: "390x844", budgetMs: 15000, driver: BOARD_DRIVER, stub: BOARD_STUB(EMERGENCY) });
  harness.assertNoPageError(assert, off);
  assert.deepEqual([off.shown, off.asked], [false, 0], "a board with native mode off");
});
