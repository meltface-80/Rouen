"use strict";
// ---------------------------------------------------------------------------
// The share card's genres and its review switch (dev/design/share-card-genres.md, 2.0.9-t7), in the page: the genres
// the card's answer carries reach the card, and are drawn (the real renderer, a taller card than without them only
// when the words' column needs it); the switch sits at the top of Settings → Share Card's Reviews, shows the server's
// answer, and saves; a refused save puts it back.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const ANSWER = { year: 1959, album: { description: "A record.", description_source: "Wikipedia", year: 1959 }, artist: null,
  links: { services: [], reviews: [] }, card: { genres: ["Jazz", "Modal", "Cool"], review: true } };

const STUB = `
try { localStorage.setItem("rra-zone", "z1"); } catch (e) { /* storage optional here */ }
window.__review = false; window.__posts = [];
window.__installFetch(function (u, o) {
  if (u.indexOf("/api/album/extras") > -1) return window.__json(${JSON.stringify(ANSWER)});
  if (u.indexOf("/api/settings/share-links") > -1) {
    if (o && o.method === "POST") {
      var b = JSON.parse(o.body); window.__posts.push(b);
      if (window.__refuse) return window.__json({ error: "no" }, 500);
      if (typeof b.cardReview === "boolean") window.__review = b.cardReview;
    }
    return window.__json({ services: { all: [], enabled: [] }, reviews: { all: [], enabled: [] }, cardReview: window.__review });
  }
  if (u.indexOf("/api/zones") > -1) return window.__json({ zones: [{ zone_id: "z1", display_name: "Zone", state: "stopped", outputs: [] }] });
  if (u.indexOf("/api/zone-state") > -1) return window.__json({ zone: null });
  if (u.indexOf("/api/status") > -1) return window.__json({ paired: true });
  if (u.indexOf("/api/") > -1) return window.__json({});
  return undefined;
});`;

const DRIVER = `
  await window.__sleep(900);
  // the switch: the server says off
  var cb = document.getElementById("share-card-review"), list = document.getElementById("share-reviews-list");
  T("switch", { there: !!cb, checked: cb && cb.checked, beforeList: !!cb && cb.closest(".settings-row").nextElementSibling === list,
    label: cb && cb.closest(".settings-row").querySelector(".settings-label").firstChild.textContent.trim() });
  window.__refuse = true; cb.click(); await window.__sleep(400);
  T("refused", cb.checked);
  window.__refuse = false; cb.click(); await window.__sleep(400);
  T("saved", { checked: cb.checked, posts: window.__posts });
  // the card: what the renderer is given, then the real renderer's size with and without the genres
  var real = ShareCard.render, seen = null;
  ShareCard.render = function (data, timing) { seen = data; return real.call(ShareCard, data, timing); };
  window.__openShareCard({ title: "Kind of Blue", artist: "Miles Davis", image_key: "k0" });
  for (var w = 0; w < 80 && !seen; w++) await window.__sleep(100);
  T("given", seen && seen.genres);
  var c = document.createElement("canvas").getContext("2d");
  var plain = ShareCard.measure(c, { title: "Kind of Blue", artist: "Miles Davis", releaseRaw: "1959" });
  var chips = ShareCard.measure(c, { title: "Kind of Blue", artist: "Miles Davis", releaseRaw: "1959", genres: seen && seen.genres });
  T("measured", { chips: chips.genres.chips.map(function (x) { return x.text; }), grew: chips.headerTextH - plain.headerTextH, sameCard: chips.cardH === plain.cardH });
`;

test("the share card's genres reach it, and its review switch saves", { skip: !harness.available }, async (t) => {
  const r = harness.renderPage({ name: "share-card-genres", windowSize: "1280x900", budgetMs: 30000, stub: STUB, driver: DRIVER });
  harness.assertNoPageError(assert, r);
  await t.test("THE one (the owner): the card is given the album's genres, three, and lays them out as chips", () => {
    assert.deepEqual(r.given, ["Jazz", "Modal", "Cool"]);
    assert.deepEqual(r.measured.chips, ["Jazz", "Modal", "Cool"]);
    assert.equal(r.measured.grew, 24 + 50, "the chips' row under the artist");
    assert.equal(r.measured.sameCard, true, "a short title and its chips fit beside the cover: the card is no taller");
  });
  await t.test("THE one (the owner): Review on the share card, at the top of Reviews, shows the server's answer", () => {
    assert.deepEqual(r.switch, { there: true, checked: false, beforeList: true, label: "Review on the share card" });
  });
  await t.test("a refused save puts the switch back; a saved one keeps it", () => {
    assert.equal(r.refused, false);
    assert.equal(r.saved.checked, true);
    assert.deepEqual(r.saved.posts, [{ cardReview: true }, { cardReview: true }]);
  });
});
