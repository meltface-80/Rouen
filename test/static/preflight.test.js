"use strict";
// ---------------------------------------------------------------------------
// The CLAUDE.md pre-flight checks, as tests instead of greps run by hand.
//
// Each of these guards a class of bug that actually shipped. Running them from
// `node --test` means they cannot be forgotten, they fail loudly with the
// offending file and line, and CI enforces them.
//
// Pre-flight step 3 ("node -e require('./index.js')") is NOT here: requiring
// index.js starts an Express server and begins Roon pairing, neither of which
// exists in CI. See test/README.md for what that leaves uncovered.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { REPO_ROOT } = require("../lib/extract");

const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
const lines = (rel) => read(rel).split("\n");

function listFiles(dir, filter) {
  const abs = path.join(REPO_ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs).filter(filter).map((f) => path.join(dir, f)).sort();
}

const SHIPPED_JS = [
  "index.js",
  "launcher.js",
  ...listFiles("lib", (f) => f.endsWith(".js")),
  ...listFiles("public", (f) => f.endsWith(".js")),
];

// --- pre-flight 1 — syntax ------------------------------------------------
test("pre-flight 1 — every shipped .js parses", async (t) => {
  for (const rel of SHIPPED_JS) {
    await t.test(rel, () => {
      try {
        execFileSync(process.execPath, ["--check", path.join(REPO_ROOT, rel)],
          { stdio: ["ignore", "ignore", "pipe"] });
      } catch (e) {
        assert.fail(`${rel} has a syntax error:\n${e.stderr ? e.stderr.toString() : e.message}`);
      }
    });
  }
});

// --- pre-flight 2 — stale constant names ----------------------------------
// The DISCOGS_TOKEN vs discogsToken class of bug: a constant moved into
// settings, but a reference to the old UPPER_SNAKE name survived and threw at
// runtime on the auth path only.
const STALE_CONSTANTS = ["DISCOGS_TOKEN", "FANART_TV_KEY"];

test("pre-flight 2 — no stale UPPER_SNAKE constant names in index.js", () => {
  const hits = [];
  lines("index.js").forEach((line, i) => {
    for (const name of STALE_CONSTANTS) {
      if (line.includes(name)) hits.push(`index.js:${i + 1}: ${line.trim()}`);
    }
  });
  assert.deepEqual(hits, [],
    "stale constant name(s) found — these were migrated to settings and every " +
    "reference must use the live camelCase variable:\n" + hits.join("\n"));
});

// --- pre-flight 4 — live-UI round-trip audit ------------------------------
// The v1.6.52 "albums untappable after Back" bug. Reading .innerHTML to save a
// screen serialises it to markup; re-parsing that markup builds fresh elements
// and silently drops every listener and closure attached to the originals.
// Screens must be saved by MOVING the live nodes into a DocumentFragment.
//
// The CLAUDE.md grep classifies a whole LINE as a write if any `.innerHTML =`
// appears on it. That has a real blind spot, confirmed by mutation-testing the
// DOM suite: `grid.innerHTML = tmp.innerHTML;` is a serialise-and-re-parse
// round trip — the exact v1.6.52 bug — and the line-based grep passes it,
// because the write masks the read beside it.
//
// So this classifies each OCCURRENCE: a `.innerHTML` is a write only when it
// is immediately followed by `= value`, `= <eol>` or `+=`. Anything else —
// including `===`, a bare read, or a read on the right of an assignment — is a
// read and fails. Current code passes this stricter rule.
const WRITE_AFTER = /^\s*(=\s*$|=[^=]|\+=)/;
const TOKEN = ".innerHTML";

function innerHtmlReads(rel) {
  const found = [];
  lines(rel).forEach((line, i) => {
    let idx = -1;
    while ((idx = line.indexOf(TOKEN, idx + 1)) > -1) {
      if (!WRITE_AFTER.test(line.slice(idx + TOKEN.length))) {
        found.push(`${rel}:${i + 1}: ${line.trim()}`);
      }
    }
  });
  return found;
}

test("pre-flight 4 — no .innerHTML READS in browser code", () => {
  const violations = [];
  for (const rel of listFiles("public", (f) => f.endsWith(".js"))) {
    violations.push(...innerHtmlReads(rel));
  }
  assert.deepEqual(violations, [],
    "an .innerHTML read serialises live nodes and drops every listener and " +
    "closure attached to them — snapshot the live nodes into a " +
    "DocumentFragment instead:\n" + violations.join("\n"));
});

// --- pre-flight 5 — workflow expression audit -----------------------------
// GitHub Actions evaluates ${{ }} tokens ANYWHERE in a workflow, including
// inside shell comments. An invalid one fails the run at startup with zero
// jobs and no error message — which is why v1.6.52-v1.6.55 shipped with no
// tag and no release at all.
//
// The allowlist is CLAUDE.md's verbatim. Adding a genuinely valid context
// (needs., vars., ...) means extending this list deliberately — that is the
// intended fix, not deleting the check.
const ALLOWED_WORKFLOW_CONTEXTS =
  ["steps", "github", "secrets", "env", "matrix", "runner", "inputs"];
const ALLOWED_TOKEN = new RegExp(
  "^\\$\\{\\{\\s*(" + ALLOWED_WORKFLOW_CONTEXTS.join("|") + ")\\."
);

test("pre-flight 5 — every workflow ${{ }} token is a real expression", () => {
  const workflows = [
    ...listFiles(".github/workflows", (f) => f.endsWith(".yml") || f.endsWith(".yaml")),
  ];
  assert.ok(workflows.length > 0, "no workflow files found — check the path");

  const violations = [];
  for (const rel of workflows) {
    lines(rel).forEach((line, i) => {
      // Per TOKEN, not per line: a line holding one valid and one invalid
      // token would pass a line-based grep and still kill the run.
      for (const m of line.matchAll(/\$\{\{[^}]*\}\}/g)) {
        if (!ALLOWED_TOKEN.test(m[0])) {
          violations.push(`${rel}:${i + 1}: ${m[0]}`);
        }
      }
      // An unterminated token is just as fatal and matches nothing above.
      const opens = (line.match(/\$\{\{/g) || []).length;
      const closes = (line.match(/\}\}/g) || []).length;
      if (opens !== closes) violations.push(`${rel}:${i + 1}: unbalanced \${{ }} — ${line.trim()}`);
    });
  }
  assert.deepEqual(violations, [],
    "invalid workflow expression(s) — Actions evaluates these even in shell " +
    "comments and the run dies at startup with no jobs and no error:\n" +
    violations.join("\n"));
});

// --- checklist — element IDs match between markup and script --------------
// "Any new HTML element ID matches the getElementById call in app.js exactly."
// A typo here yields a silent null and a dead control, with no console error
// until something dereferences it.
// `selectors`: also audit the page's own lookup helper — "hash" for "#id" at
// the start of $(), querySelector(All)() and closest() (shelf.js, v1.9.1);
// "bare" for display.js's $("id"), which is getElementById by another name.
// `markupRel` may be a list: index.html and the scripts that insert part of
// its markup before app.js runs (random-pick-sheet.js, v1.9.14) — ids
// declared there are in the page when app.js looks them up.
// index.html's own markup includes what album-view.js inserts where its tag stands (the album view and Now playing,
// moved out of it in v1.9.70-t10), select-bars.js (the selection bars, v1.9.71-t1), settings-sheet.js and
// settings-panes.js (the Settings sheet and its pages, v1.9.72-t33), settings-pages.js (Discover's and the Home
// Screen's Settings pages, v1.9.72-t7 and t9) and filter-sheet.js (the Filter sheet, v1.9.72-t59): an audit against
// index.html reads them all.
const INDEX_PARTS = ["public/index.html", "public/album-view.js", "public/select-bars.js", "public/settings-sheet.js", "public/settings-panes.js", "public/settings-pages.js", "public/filter-sheet.js"];
function idAudit(scriptRel, markupRel, selectors) {
  const script = read(scriptRel);
  const markup = [].concat(markupRel).flatMap((m) => (m === "public/index.html" ? INDEX_PARTS : [m])).map(read).join("\n");
  const declared = new Set();
  for (const m of markup.matchAll(/\bid="([^"]+)"/g)) declared.add(m[1]);
  // IDs the script itself creates (template literals, or el.id = "...").
  for (const m of script.matchAll(/\bid="([^"]+)"/g)) declared.add(m[1]);
  for (const m of script.matchAll(/\.id\s*=\s*"([^"]+)"/g)) declared.add(m[1]);

  const missing = [];
  for (const m of script.matchAll(/getElementById\(\s*"([^"]+)"\s*\)/g)) {
    if (!declared.has(m[1])) missing.push(m[1]);
  }
  if (selectors === "hash") {
    for (const m of script.matchAll(/(?:\$|querySelector(?:All)?|closest)\(\s*[`"']#([A-Za-z][\w-]*)/g)) {
      if (!declared.has(m[1])) missing.push(m[1]);
    }
  } else if (selectors === "bare") {
    // display.js's $ IS getElementById, called with the bare id.
    for (const m of script.matchAll(/\$\(\s*"([A-Za-z][\w-]*)"\s*\)/g)) {
      if (!declared.has(m[1])) missing.push(m[1]);
    }
  }
  return [...new Set(missing)];
}

test("checklist — every getElementById target actually exists", async (t) => {
  await t.test("app.js against index.html", () => {
    // The zone pickers' buttons and rooms are zone-picker.js's markup (2.0.9-t8).
    const missing = idAudit("public/app.js", ["public/index.html", "public/random-pick-sheet.js", "public/login.js", "public/streaming.js",
      "public/zone-picker.js"]);
    assert.deepEqual(missing, [],
      "getElementById targets that are neither in index.html nor created by " +
      "app.js — these silently return null:\n" + missing.join("\n"));
  });

  // The wall display's section, moved out of app.js (v1.9.66-t16): index.html's ids, audited as they were in app.js.
  await t.test("wall-display.js against index.html (v1.9.66-t16)", () => {
    const missing = idAudit("public/wall-display.js", "public/index.html");
    assert.deepEqual(missing, [], "getElementById targets wall-display.js never finds:\n" + missing.join("\n"));
  });

  // Settings → System and the password sheet (v1.9.22): login.js's $ is getElementById.
  await t.test("login.js against the markup it inserts (v1.9.22)", () => {
    const missing = idAudit("public/login.js", "public/login.js", "bare");
    assert.deepEqual(missing, [], "getElementById targets login.js never creates:\n" + missing.join("\n"));
  });

  // The ⋯ menu and the confirm dialog (v1.9.25): its own markup, and the mini
  // transport it measures against, which is index.html's.
  await t.test("menus.js against its markup and index.html (v1.9.25)", () => {
    const missing = idAudit("public/menus.js", ["public/index.html", "public/menus.js"]);
    assert.deepEqual(missing, [], "getElementById targets menus.js never finds:\n" + missing.join("\n"));
  });

  // The album view's row and the selection menu's items (v1.9.27): index.html's ids and its own.
  await t.test("album-actions.js against its markup and index.html (v1.9.27)", () => {
    const missing = idAudit("public/album-actions.js", ["public/index.html", "public/album-actions.js"], "bare");
    assert.deepEqual(missing, [], "getElementById targets album-actions.js never finds:\n" + missing.join("\n"));
  });

  // TIDAL and Qobuz through Roon (v1.9.39): index.html's ids, and the top-bar toggles it inserts.
  await t.test("streaming.js against its markup and index.html (v1.9.39)", () => {
    const missing = idAudit("public/streaming.js", ["public/index.html", "public/streaming.js"]);
    assert.deepEqual(missing, [], "getElementById targets streaming.js never finds:\n" + missing.join("\n"));
  });

  await t.test("phone-settings.js against the markup it inserts and Updates (login.js) (v1.9.72-t9)", () => {
    const missing = idAudit("public/phone-settings.js", ["public/phone-settings.js", "public/login.js"]);
    assert.deepEqual(missing, [], "getElementById targets phone-settings.js never creates:\n" + missing.join("\n"));
  });

  // They read the Settings sheet too (#settings-overlay: they stop asking once Settings closes, v1.9.72-t62, t65).
  for (const f of ["away", "audio-devices"]) await t.test(f + ".js against the markup it inserts and the page's", () => {
    // audio-devices.js puts the phone's quality rows (phone-settings.js's #phone-quality) on its page (v1.9.72-t73).
    const missing = idAudit("public/" + f + ".js", ["public/" + f + ".js", "public/index.html"].concat(f === "audio-devices" ? ["public/phone-settings.js"] : []));
    assert.deepEqual(missing, [], "getElementById targets " + f + ".js never creates:\n" + missing.join("\n"));
  });

  await t.test("roon-settings.js against the markup it inserts (v1.9.18)", () => {
    const missing = idAudit("public/roon-settings.js", "public/roon-settings.js");
    assert.deepEqual(missing, [], "getElementById targets roon-settings.js never creates:\n" + missing.join("\n"));
  });

  // The HQPlayer plugin (v1.9.19): its files against the markup it inserts
  // (hqp/settings.js, hqp/plugin.js) and the page plugins.js makes for it.
  for (const f of ["plugins.js", "hqp/core.js", "hqp/render.js", "hqp/pickers.js", "hqp/shaper.js", "hqp/screen.js", "hqp/settings.js", "hqp/plugin.js"]) {
    await t.test(f + " against the plugin's markup", () => {
      const missing = idAudit("public/" + f, ["public/plugins.js", "public/hqp/settings.js", "public/hqp/plugin.js"]);
      assert.deepEqual(missing, [], "getElementById targets no plugin markup declares:\n" + missing.join("\n"));
    });
  }

  await t.test("display.js against display.html", () => {
    const missing = idAudit("public/display.js", "public/display.html", "bare");
    assert.deepEqual(missing, [],
      "getElementById targets that are neither in display.html nor created by " +
      "display.js:\n" + missing.join("\n"));
  });

  // shelf.js and the parts moved out of it (v1.9.10, v1.9.66), each against the one page.
  for (const f of ["shelf.js", "shelf-page.js", "shelf-volume.js", "shelf-pick.js", "shelf-back.js", "shelf-player.js", "shelf-queue.js", "shelf-ways.js", "shelf-panes.js", "shelf-faces.js", "shelf-handoff.js"]) {
    await t.test(f + " against shelf.html (v1.9.1)", () => {
      const missing = idAudit("public/" + f, "public/shelf.html", "hash");
      assert.deepEqual(missing, [],
        "getElementById targets that are neither in shelf.html nor created by " +
        f + ":\n" + missing.join("\n"));
    });
  }
});

// --- CSS integrity --------------------------------------------------------
// An unterminated /* comment is the quietest possible CSS bug: the parser
// swallows everything up to the next "*/" — potentially dozens of rules — and
// reports nothing. No syntax error, no console warning, just a screen that
// silently lost its layout.
//
// This is here because it happened: flattening the Home screen deleted a
// watermark rule together with its comment's CLOSING "*/" while leaving the
// opening "/*" behind, which commented out the entire .home-carousel
// definition. Caught by a screenshot, not by any check — hence this one.
const SHIPPED_CSS = listFiles("public", (f) => f.endsWith(".css"));

test("CSS integrity", async (t) => {
  await t.test("at least one stylesheet was found to check", () => {
    assert.ok(SHIPPED_CSS.length > 0, "no .css files found under public/");
  });

  for (const rel of SHIPPED_CSS) {
    await t.test(`${rel} — comments are balanced and terminated`, () => {
      const src = read(rel);
      let i = 0, opened = 0;
      let unterminatedAt = -1;
      while (true) {
        const open = src.indexOf("/*", i);
        if (open === -1) break;
        const close = src.indexOf("*/", open + 2);
        if (close === -1) { unterminatedAt = open; break; }
        opened++;
        i = close + 2;
      }
      if (unterminatedAt !== -1) {
        const line = src.slice(0, unterminatedAt).split("\n").length;
        assert.fail(
          `${rel}:${line} opens a comment that is never closed. Everything after ` +
          "it is swallowed by the CSS parser with no error reported."
        );
      }
      // A stray "*/" outside a comment is equally silent.
      assert.equal(src.split("/*").length - 1, src.split("*/").length - 1,
        `${rel}: unbalanced comment markers`);
    });

    await t.test(`${rel} — braces are balanced`, () => {
      const src = read(rel)
        .replace(/\/\*[\s\S]*?\*\//g, "")     // strip comments
        .replace(/"(?:\\.|[^"\\])*"/g, '""')  // and string literals (data: URIs)
        .replace(/'(?:\\.|[^'\\])*'/g, "''");
      let depth = 0, minDepth = 0;
      for (const ch of src) {
        if (ch === "{") depth++;
        else if (ch === "}") { depth--; if (depth < minDepth) minDepth = depth; }
      }
      assert.equal(minDepth, 0, `${rel}: a "}" appears with no matching "{"`);
      assert.equal(depth, 0, `${rel}: ${depth} unclosed "{" block(s)`);
    });
  }
});

// --- API field-name drift between client and server ------------------------
// v1.7.16: every smart-playlist track tap returned HTTP 400 because the client
// posted the PLAYLIST route's field names (`track_index`/`track_title`) to the
// ALBUM route, which destructures `track`/`title`. The DOM test was green
// throughout — its stub accepts any body, so only the real names bite.
//
// A route's required fields are the ones it 400s on, so that is what this
// checks: for each guarded route, the client's POST body must contain every
// field the handler refuses to run without.
function requiredFieldsOf(indexSrc, route) {
  const at = indexSrc.indexOf(`app.post("${route}"`);
  if (at < 0) return null;
  const rel = indexSrc.slice(at + 10).search(/\n[ \t]*app\./), end = rel < 0 ? -1 : at + 10 + rel;   // the next route, or a module's
  const body = indexSrc.slice(at, end < 0 ? indexSrc.length : end);
  // Only names the route actually takes OUT of req.body count — a 400 guard can
  // just as easily test a local derived from them (play-multi guards on `list`,
  // which it builds from `items`/`offsets`).
  const fromBody = new Set();
  for (const m of body.matchAll(/const\s*\{([^}]*)\}\s*=\s*req\.body/g)) {
    for (const part of m[1].split(",")) {
      const n = part.split("=")[0].trim();
      if (n) fromBody.add(n);
    }
  }
  // Scanned line by line, NOT with a paren-matching regex: an earlier version
  // used /if\s*\(([^)]*?)\)\s*return\s+res\.status\(400\)/ and silently matched
  // nothing, because a guard like `if (!Number.isFinite(offset))` contains a
  // nested ")". The test passed while asserting absolutely nothing.
  const need = new Set();
  for (const line of body.split("\n")) {
    if (!/res\.status\(400\)/.test(line)) continue;
    const cond = line.slice(0, line.indexOf("res.status(400)"));
    for (const id of cond.matchAll(/\b([a-z_][a-z0-9_]*)\b/gi)) {
      if (fromBody.has(id[1])) need.add(id[1]);
    }
  }
  return need;
}

function clientBodiesFor(appSrc, route) {
  const out = [];
  let i = 0;
  while ((i = appSrc.indexOf(`"${route}"`, i)) > -1) {
    const open = appSrc.indexOf("JSON.stringify({", i);
    if (open < 0) break;
    // Balanced scan from the object's brace — bodies here contain nested calls.
    let depth = 0, j = appSrc.indexOf("{", open);
    for (; j < appSrc.length; j++) {
      if (appSrc[j] === "{") depth++;
      else if (appSrc[j] === "}") { depth--; if (!depth) break; }
    }
    out.push(appSrc.slice(open, j + 1));
    i = j;
  }
  return out;
}

test("checklist — POST bodies carry the fields their route requires", async (t) => {
  const index = read("index.js");
  const app   = read("public/app.js");

  // Routes whose 400 guards name concrete body fields.
  // /api/control moved to lib/routes/transport.js in v1.9.65, /api/play-track and /api/play-multi to lib/routes/play.js in 2.0.10-t4.
  const where = { "/api/control": read("lib/routes/transport.js"), "/api/play-track": read("lib/routes/play.js"), "/api/play-multi": read("lib/routes/play.js") };
  for (const route of ["/api/play-track", "/api/play-multi", "/api/control"]) {
    await t.test(route, () => {
      const need = requiredFieldsOf(where[route] || index, route);
      assert.ok(need, `${route} not found in index.js or its module`);
      const bodies = clientBodiesFor(app, route);
      assert.ok(bodies.length, `no client call to ${route} found — update this test`);
      for (const body of bodies) {
        for (const field of need) {
          // `kind:` or ES6 shorthand `kind,` / `kind}` — both are the field.
          assert.ok(new RegExp("\\b" + field + "\\s*[:,}]").test(body),
            `${route}: a client body omits "${field}", which the route 400s without.\n` +
            `body was:\n${body}`);
        }
      }
    });
  }
});

// ---------------------------------------------------------------------------
// v1.7.50: Labels off means the label scan does NOTHING, and the /music tag
// walk is a separate job that keeps running.
//
// v1.7.48 put the gate in the middle of runLabelsIndexScan, which was the
// right boundary but the wrong shape: "off" still entered a function named for
// labels, flipped labelsIndex.building, seeded the label map (which writes
// label names and kicks logo fetches) and wrote "[labels] …" into the labels
// scan log. From the outside that is label scanning, whatever the gate did
// afterwards.
//
// The walk is now its own function. What still depends on it, and why it must
// not be gated:
//   release years        -> the Decade filter
//   local album keys     -> the "local files" badge
//   container/bits/rate  -> the Format, Sample rate, Bit depth, Channels filters
//
// The separation is asserted on the source here; since v1.9.72-t60 both halves
// are also unit-tested on their own (test/unit/labels-scan.test.js).
// ---------------------------------------------------------------------------
test("Labels off stops label work, and only label work", async (t) => {
  const src = require("../lib/extract").indexSource();
  // The scan and the walk moved to lib/labels/ in v1.9.72-t60; the logo fetchers and the timer stay in index.js.
  const scanSrc = read("lib/labels/index-scan.js");
  const walkSrc = read("lib/labels/file-walk.js");

  await t.test("the gate is the FIRST thing the label scan does", () => {
    const fn = scanSrc.slice(scanSrc.indexOf("async function runLabelsIndexScan(force) {"));
    const head = fn.slice(0, 400);
    assert.ok(/if \(!labelsEnabled\) return;/.test(head),
      "runLabelsIndexScan does not bail on the flag before doing anything else");
    // Nothing label-shaped may precede it.
    const gateAt = head.indexOf("if (!labelsEnabled) return;");
    const before = head.slice(0, gateAt);
    for (const forbidden of ["labelsIndex.building = true", "seedLabelsFromCache",
                             "appendLabelsLog", "buildFileLabelMap"]) {
      assert.ok(!before.includes(forbidden),
        "'" + forbidden + "' runs before the gate — with Labels off that is " +
        "still label work, and still looks like a scan from the log");
    }
  });

  await t.test("the /music walk is a separate job, not part of the label scan", () => {
    assert.ok(walkSrc.includes("async function runFileMetadataScan("),
      "the tag walk is not separable — gating the label scan would take the " +
      "Decade, Format, Sample rate, Bit depth and Channels filters with it");
    const walk = walkSrc.slice(walkSrc.indexOf("async function runFileMetadataScan("));
    // To the function's own closing brace: read to the end of the file, the module's exports (which name
    // buildFileLabelMap) would answer the checks below whatever the function did.
    const body = walk.slice(0, walk.indexOf("\n}\n"));
    assert.ok(body.length > 0 && !body.includes("module.exports"), "the walk's body could not be cut out of file-walk.js");
    assert.ok(!/if \(!labelsEnabled\)/.test(body),
      "the tag walk is gated on the Labels switch — it is not label work");
    assert.ok(body.includes("buildFileLabelMap"), "the walk stopped reading tags");
    assert.ok(body.includes("harvestAlbumYears"), "the walk stopped collecting years");
    assert.ok(body.includes("setLocalAlbumKeys"), "the walk stopped recording local albums");
  });

  await t.test("the logo fetches are gated too", () => {
    // They hang off seedLabelsFromCache, which has callers of its own, so the
    // gate has to be on the fetchers rather than only on the scan.
    for (const fn of ["kickFanArtFetches", "kickDiscogsLogoFetches"]) {
      const at = src.indexOf("async function " + fn + "(");
      assert.ok(at > 0, fn + " moved");
      assert.ok(/if \(!labelsEnabled\) return;/.test(src.slice(at, at + 700)),
        fn + " can still reach the network with Labels switched off");
    }
  });

  await t.test("the 12-hour timer runs the walk but not the labels", () => {
    // lib/labels/rescan-timer.js since 2.0.9-t27 (tested in labels-rescan-timer.test.js): index.js hands it these two.
    const at = src.indexOf("startLabelsRescan({"), call = src.slice(at, src.indexOf("});", at));
    assert.ok(at > 0 && /fileScan: \(reason\) => runFileMetadataScan\(reason\)/.test(call),
      "the timer no longer refreshes the tag-derived filters");
    assert.ok(call.includes("labelsEnabled: () => labelsEnabled"),
      "the timer no longer reads the Labels switch as it is — this is the " +
      "line that wrote '[labels] 12-hour auto-rescan triggered' to the log");
  });
});
