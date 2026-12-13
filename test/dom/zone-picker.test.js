"use strict";
// ---------------------------------------------------------------------------
// 2.0.9-t8: the zone picker in Mandarin's look (dev/design/zone-picker.md) — the owner, 2026-12-11, item 1 of the list
// before the next release: "Zone picker in Mandarin's style (mini bar and Now Playing)".
//
// Both pickers, the mini bar's and Now playing's, in both themes: what they hold and in what order (ALL ZONES over
// three boxed buttons, PLAY ON over the rooms, Group zones and Device power boxed under a hairline), and the numbers
// the design takes from Mandarin's zone-picker.css — 252 wide, its ground the page's at .97, corners of 14 and 10.
// Colours are read against the theme's own variables, resolved on the page, so a palette change moves both together.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const ZONES = [
  { zone_id: "z1", display_name: "Lounge", state: "playing", outputs: [{ output_id: "o1", display_name: "Lounge" }],
    is_play_allowed: true, is_pause_allowed: true, is_next_allowed: true, is_previous_allowed: true,
    now_playing: { line1: "So What", line2: "Miles Davis", line3: "Kind of Blue",
      artists: [{ name: "Miles Davis", linkable: false }], length: 545, seek_position: 30 } },
  { zone_id: "z2", display_name: "Kitchen + Study", state: "stopped",
    outputs: [{ output_id: "o2", display_name: "Kitchen" }, { output_id: "o3", display_name: "Study" }] },
];

const STUB = (theme) => `
try { localStorage.setItem("rra-zone", "z1"); localStorage.setItem("rra-theme-v2", "${theme}"); } catch (e) {}
window.__installFetch(function (url) {
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: ${JSON.stringify(ZONES[0])} });
  if (url.indexOf("/api/zones") > -1)      return window.__json({ zones: ${JSON.stringify(ZONES)} });
  if (url.indexOf("/api/queue") > -1)      return window.__json({ items: [] });
  if (url.indexOf("/api/filters") > -1)    return window.__json({ genres: [] });
  if (url.indexOf("/api/home/") > -1)      return window.__json({ albums: [], label: null });
  if (url.indexOf("/api/status") > -1)     return window.__json({ paired: true });
  if (url.indexOf("/api/settings") > -1)   return window.__json({});
  if (url.indexOf("/api/random-albums") > -1) return window.__json({ albums: [], total: 0, filtered: false });
  return undefined;
});
`;

const DRIVER = `
  await window.__sleep(400);
  var bar = document.getElementById("mini-transport");
  for (var w = 0; w < 40 && bar.classList.contains("hidden"); w++) await window.__sleep(100);
  // A colour as the page resolves it: a probe painted with the variable.
  function colourOf(v) {
    var p = document.createElement("div");
    p.style.color = v;
    document.body.appendChild(p);
    var c = getComputedStyle(p).color;
    p.remove();
    return c;
  }
  function read(pop) {
    var cs = getComputedStyle(pop);
    var parts = Array.prototype.map.call(pop.children, function (el) {
      if (el.classList.contains("np-popover-title")) return "title:" + el.textContent.trim();
      if (el.classList.contains("np-device-list"))
        return "rooms:" + Array.prototype.map.call(el.querySelectorAll(".np-device-item"), function (b) {
          return b.textContent.trim() + (b.classList.contains("is-current") ? "*" : "");
        }).join("|");
      return el.className + ":" + Array.prototype.map.call(el.querySelectorAll("button"), function (b) {
        return b.textContent.trim();
      }).join("|");
    });
    var btn = pop.querySelector(".zone-all-btn");
    var bs = getComputedStyle(btn), svg = btn.querySelector("svg");
    var all = pop.querySelector(".zone-all-row"), tools = pop.querySelector(".zone-tools-row");
    var cur = pop.querySelector(".np-device-item.is-current");
    return {
      parts: parts,
      width: pop.getBoundingClientRect().width,
      padding: cs.padding, radius: cs.borderTopLeftRadius, align: cs.textAlign,
      ground: cs.backgroundColor, edge: cs.borderTopColor, shadow: cs.boxShadow,
      btn: { ground: bs.backgroundColor, edge: bs.borderTopColor, radius: bs.borderTopLeftRadius,
        size: bs.fontSize, weight: bs.fontWeight, dir: bs.flexDirection,
        glyph: Math.round(svg.getBoundingClientRect().width), glyphColour: getComputedStyle(svg).color },
      widths: Array.prototype.map.call(all.querySelectorAll("button"), function (b) {
        return Math.round(b.getBoundingClientRect().width);
      }),
      allLine: getComputedStyle(all).borderBottomColor + " " + getComputedStyle(all).borderBottomWidth,
      toolsLine: getComputedStyle(tools).borderTopColor + " " + getComputedStyle(tools).borderTopWidth,
      current: cur ? { ground: getComputedStyle(cur).backgroundColor, colour: getComputedStyle(cur).color,
        weight: getComputedStyle(cur).fontWeight } : null,
      labels: Array.prototype.map.call(pop.querySelectorAll(".zone-all-btn"), function (b) {
        return b.getAttribute("aria-label");
      }),
    };
  }
  var root = getComputedStyle(document.documentElement);
  T("vars", {
    page: colourOf(root.getPropertyValue("--bg")), edge: colourOf("var(--glass-edge)"),
    hairline: colourOf("var(--panel-hairline)"), elev: colourOf("var(--bg-elev)"),
    accent: colourOf("var(--accent-text)"), soft: colourOf("var(--accent-soft)"),
    shadow: root.getPropertyValue("--shadow-modal").trim(), theme: document.documentElement.dataset.theme,
  });
  document.getElementById("mt-zone").click();
  await window.__sleep(400);
  T("mt", read(document.getElementById("mt-zone-popover")));
  document.getElementById("mt-zone").click();
  await window.__sleep(200);
  document.querySelector(".mt-info").click();
  await window.__sleep(800);
  document.getElementById("np-device").click();
  await window.__sleep(400);
  T("np", read(document.getElementById("np-device-popover")));
`;

const PARTS = [
  "title:All zones",
  "zone-all-row:Pause|Mute|Unmute",
  "title:Play on",
  "rooms:Lounge*|Kitchen + StudyKitchen + Study",
  "zone-tools-row:Group zones|Device power",
];

/** "rgb(23, 25, 28)" → "rgba(23, 25, 28, 0.97)": the page's ground at .97. */
function at97(rgb) { return rgb.replace(/^rgb\((.*)\)$/, "rgba($1, 0.97)"); }

for (const theme of ["graphite-brass", "brass-light"]) {
  test(`the zone picker in Mandarin's look (${theme})`, async (t) => {
    if (!harness.available) { t.skip("no chromium binary available"); return; }
    const r = harness.renderPage({ name: "zone-picker-" + theme, windowSize: "390x844",
      stub: STUB(theme), driver: DRIVER, budgetMs: 30000 });
    harness.assertNoPageError(assert, r);
    const v = r.vars;
    assert.equal(v.theme, theme === "brass-light" ? "light" : "dark");

    for (const which of ["mt", "np"]) {
      const p = r[which];
      await t.test(`${which}: ALL ZONES, three buttons, PLAY ON, the rooms, then Group zones and Device power`, () => {
        assert.deepEqual(p.parts, PARTS);
        assert.deepEqual(p.labels, ["Pause all zones", "Mute all zones", "Unmute all zones", "Group zones…",
          "Device power…"]);
      });
      await t.test(`${which}: 252 wide on the page's ground at .97, its edge, corners of 14, the modal shadow`, () => {
        assert.equal(p.width, 252);
        assert.equal(p.padding, "10px");
        assert.equal(p.radius, "14px");
        assert.equal(p.align, "left");
        assert.equal(p.ground, at97(v.page));
        assert.equal(p.edge, v.edge);
        assert.ok(p.shadow.includes("64px"), "the modal shadow: " + p.shadow);
      });
      await t.test(`${which}: boxed buttons, the glyph over the word, sharing the row`, () => {
        assert.equal(p.btn.ground, v.elev);
        assert.equal(p.btn.edge, v.edge);
        assert.equal(p.btn.radius, "10px");
        assert.equal(p.btn.size, "11px");
        assert.equal(p.btn.weight, "600");
        assert.equal(p.btn.dir, "column");
        assert.equal(p.btn.glyph, 18);
        assert.equal(p.btn.glyphColour, v.accent);
        assert.equal(new Set(p.widths).size, 1, "the three share the row equally: " + p.widths);
      });
      await t.test(`${which}: a hairline under the all-zones row and over the tools`, () => {
        assert.equal(p.allLine, v.hairline + " 1px");
        assert.equal(p.toolsLine, v.hairline + " 1px");
      });
      await t.test(`${which}: the room playing here in the accent, bold, on the soft accent`, () => {
        assert.deepEqual(p.current, { ground: v.soft, colour: v.accent, weight: "600" });
      });
    }
  });
}

