"use strict";
// The stub server and in-page helpers live-state.test.js and random-albums.test.js share (moved out of
// live-state.test.js, 2.0.9): canned answers whose data and revisions a driver changes mid-test.

const tile = (offset, title, subtitle) => ({ offset, title, subtitle, image_key: "k" + offset });
// The report's two lists. Ride Lonesome is in both, at the same offset, so it
// is the SAME tile before and after — which is what reuse is checked on.
const BEFORE = [
  tile(10, "Ride Lonesome", "Beck"),
  tile(11, "Hope Is the Thing with Feathers", "Rhiannon Giddens"),
  tile(12, "You May Offend", "The Proclaimers"),
];
const AFTER = [
  tile(20, "Los Ojos Del Cóndor", "Hermanos Gutiérrez"),
  tile(21, "The Meaning of Flowers", "Agnes Obel"),
  tile(22, "Cursum Perficio", "Anthrax"),
  tile(23, "Pylon", "Beabadoobee"),
  tile(10, "Ride Lonesome", "Beck"),
];
const RANDOM = [tile(30, "Smash", "Patricia Barber"), tile(31, "Time Stand Still", "Rush")];
const UNPLAYED = [tile(40, "Strictly Personal", "Captain Beefheart"), tile(41, "Green", "R.E.M.")];

const ZONE = (np, remaining) => ({
  zone_id: "z1", display_name: "Living Room", state: "playing",
  is_previous_allowed: true, is_next_allowed: true, is_seek_allowed: true,
  settings: { shuffle: false, loop: "disabled", auto_radio: false },
  queue_items_remaining: remaining,
  outputs: [{ output_id: "o1", display_name: "Living Room", is_muted: false, volume: null }],
  now_playing: { line1: np, line2: "R.E.M.", line3: "Green", artists: [], length: 200, seek_position: 5 },
});

function stub(extra) {
  return `
window.__rev = { snapshot: "1", library: "1.0", dates: "0", plays: "0", settings: "0",
                 labels: "0.0.0", picks: "0", discover: "0", day: "2026-09-27" };
window.__libList = ${JSON.stringify(BEFORE)};
window.__asks = { lib: [], random: [], unplayed: [], queue: 0, live: 0, date: 0 };
window.__zone = ${JSON.stringify(ZONE("Pop Song 89", 2))};
window.__queue = { items: [
  { queue_item_id: 1, title: "Pop Song 89", subtitle: "R.E.M.", length: 200 },
  { queue_item_id: 2, title: "Get Up", subtitle: "R.E.M.", length: 160 },
  { queue_item_id: 3, title: "You Are the Everything", subtitle: "R.E.M.", length: 220 }
], history: [] };
window.__releaseDate = "2026";
// Per-endpoint delays, for the tests that need the network's ORDER to be the
// real one rather than the stub's (everything answers at once otherwise).
window.__delays = {};
function __route(url) {
  var q = new URLSearchParams(url.split("?")[1] || "");
  if (url.indexOf("/api/live") > -1) {
    window.__asks.live++;
    return window.__json({ rev: JSON.parse(JSON.stringify(window.__rev)) });
  }
  if (url.indexOf("/api/library/facets") > -1)
    return window.__json({ total: 5, dated: 5, decades: [], sources: [], hasPlays: true });
  if (url.indexOf("/api/library/albums") > -1) {
    var off = +q.get("offset") || 0, cnt = +q.get("count") || 60;
    // The Library row's and wall's asks only: Home's Favourites row (2.1.3-t3) reads the same endpoint with its own Focus.
    if (q.get("fav") !== "fav") window.__asks.lib.push({ sort: q.get("sort"), count: cnt, offset: off });
    var list = window.__libList;
    return window.__json({ albums: list.slice(off, off + cnt), offset: off, total: list.length });
  }
  // Recorded as "count:seed" — the Home rows ask for 30, the walls for more,
  // so one list tells the row and the wall apart.
  if (url.indexOf("/api/random-albums") > -1) {
    window.__asks.random.push(q.get("count") + ":" + q.get("seed"));
    return window.__json({ albums: ${JSON.stringify(RANDOM)}, total: 2,
                           filtered: !!q.get("filter_type") });
  }
  if (url.indexOf("/api/home/unplayed") > -1) {
    window.__asks.unplayed.push(q.get("count") + ":" + q.get("seed"));
    return window.__json({ albums: ${JSON.stringify(UNPLAYED)}, total: 2, months: 6 });
  }
  if (url.indexOf("/api/album/release-date") > -1) {
    window.__asks.date++;
    return window.__json({ release_date: window.__releaseDate });
  }
  if (url.indexOf("/api/album/extras") > -1)
    return window.__json({ year: 2026, release_date: window.__releaseDate });
  if (url.indexOf("/api/album") > -1)
    return window.__json({ title: "Ride Lonesome", subtitle: "Beck", image_key: "k10",
      actions: [{ kind: "play_now", title: "Play Now" }], tracks: [{ title: "One", subtitle: "Beck" }] });
  if (url.indexOf("/api/queue") > -1) {
    window.__asks.queue++;
    var body = JSON.parse(JSON.stringify(window.__queue));
    // A real queue read is a Core round trip. Held open when asked, so a
    // re-read that blanks the list or says "Loading…" first stays that way
    // long enough to be seen.
    if (!window.__queueDelay) return window.__json(body);
    return new Promise(function (res) {
      setTimeout(function () { res(new Response(JSON.stringify(body),
        { status: 200, headers: { "Content-Type": "application/json" } })); }, window.__queueDelay);
    });
  }
  if (url.indexOf("/api/zone-state") > -1) {
    // A playing zone's position moves on every read, the way Roon's does —
    // so a queue check that keyed on it would fire on every poll.
    if (window.__zone && window.__zone.now_playing) window.__zone.now_playing.seek_position++;
    return window.__json({ zone: JSON.parse(JSON.stringify(window.__zone)) });
  }
  if (url.indexOf("/api/zones") > -1)      return window.__json({ zones: [window.__zone] });
  if (url.indexOf("/api/filters") > -1)    return window.__json({ genres: [] });
  if (url.indexOf("/api/home/") > -1)      return window.__json({ albums: [], label: null, album: null });
  if (url.indexOf("/api/smart-picks") > -1) return window.__json({ picks: [] });
  if (url.indexOf("/api/user-playlists") > -1) return window.__json({ playlists: [] });
  if (url.indexOf("/api/status") > -1)     return window.__json({ paired: true });
  if (url.indexOf("/api/settings") > -1)   return window.__json({});
  return undefined;
}
window.__installFetch(function (url) {
  var res = __route(url);
  for (var k in window.__delays) {
    if (res && url.indexOf(k) > -1) {
      var ms = window.__delays[k];
      return res.then(function (r) { return new Promise(function (ok) { setTimeout(function () { ok(r); }, ms); }); });
    }
  }
  return res;
});
try {
  localStorage.setItem("rra-zone", "z1");
  localStorage.setItem("rra-library-view", JSON.stringify({ v: 2, sort: "year", dir: "desc", seed: 1, played: "any" }));
  localStorage.removeItem("rra-home-cache-v1");
} catch (e) { /* storage optional here: every test below sets what it needs */ }
${extra || ""}
`;
}

const HELPERS = `
  function titlesIn(el) {
    return Array.prototype.map.call(el.querySelectorAll(".album"), function (t) {
      var x = t.querySelector(".album-title");
      return x ? x.textContent : "";
    });
  }
  function homeTitles() { return titlesIn(document.getElementById("home-library")); }
  function homeTile(title) {
    var tiles = document.getElementById("home-library").querySelectorAll(".album");
    for (var i = 0; i < tiles.length; i++) {
      var x = tiles[i].querySelector(".album-title");
      if (x && x.textContent === title) return tiles[i];
    }
    return null;
  }
  function rowAsks() { return window.__asks.lib.filter(function (c) { return c.count === 30; }).length; }
  function homeShown() { return !document.getElementById("home-view").classList.contains("hidden"); }
  // One poll (3 s) plus the idle window (1.2 s) plus slack.
  var LIVE_WAIT = 4700;
`;

module.exports = { tile, BEFORE, AFTER, RANDOM, UNPLAYED, ZONE, stub, HELPERS };
