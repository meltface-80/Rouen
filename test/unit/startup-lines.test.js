"use strict";
// The startup banner (lib/startup-lines.js, moved out of index.js in 2.1.1-t1). The owner's 2.1.0 log, 2026-12-15:
// "Make sure to authorise the extension in Roon → Settings → Extensions." at every start, though since 2.1.0 Rouen finds
// your Roon server itself and the extension is optional (dev/design/native-remote.md §19.24). The extension's line now
// says what native mode makes true. Each test was broken on purpose once and failed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { startupLines } = require("../../lib/startup-lines");

const BASE = { version: "2.1.1-t1", debug: true, docker: true, logFile: "/app/data/logs/MusicD-Remote_log.txt", logMaxFiles: 10,
  logDead: false, nativeOff: null, declined: false };

test("THE one: native mode in use: the extension is said to be optional, not asked for", () => {
  const lines = startupLines(BASE);
  assert.ok(!lines.some((l) => /Make sure to authorise the extension/.test(l)), "THE one: asked for an extension Rouen doesn't need");
  assert.ok(lines.includes("Rouen finds your Roon server by itself; enabling Rouen in Roon → Settings → Extensions is optional."), lines.join("\n"));
});

test("native mode turned down at setup: the extension is asked for, and why", () => {
  const lines = startupLines(Object.assign({}, BASE, { declined: true }));
  assert.ok(lines.includes("Native mode is off (No was chosen at setup). Enable Rouen in Roon → Settings → Extensions."), lines.join("\n"));
  assert.ok(!lines.some((l) => /is optional/.test(l)));
});

test("native mode off by the container or the settings file: the extension is asked for, with the reason", () => {
  const why = "The container was started with ROUEN_NATIVE=off.";
  const lines = startupLines(Object.assign({}, BASE, { nativeOff: why, declined: true }));
  assert.ok(lines.includes("Native mode is off. The container was started with ROUEN_NATIVE=off. Enable Rouen in Roon → Settings → Extensions."), lines.join("\n"));
  assert.equal(lines.filter((l) => /Extensions/.test(l)).length, 1, "said once, the stronger reason");
});

test("the rest of the banner, as before, in its order", () => {
  assert.deepEqual(startupLines(BASE), [
    "Rouen v2.1.1-t1 — debug logging ON (Docker default; RRA_DEBUG=0 to quiet)",
    "Log files: /app/data/logs/MusicD-Remote_log.txt (rotates at 8 MB, keeps 10 numbered files)",
    "Rouen finds your Roon server by itself; enabling Rouen in Roon → Settings → Extensions is optional.",
    "Debug logging enabled (RRA_DEBUG=1).",
  ]);
  assert.deepEqual(startupLines(Object.assign({}, BASE, { debug: false, docker: false, logDead: true })), [
    "Rouen v2.1.1-t1 — debug logging off",
    "Log files: /app/data/logs/MusicD-Remote_log.txt (rotates at 8 MB, keeps 10 numbered files) — UNAVAILABLE, stdout only",
    "Rouen finds your Roon server by itself; enabling Rouen in Roon → Settings → Extensions is optional.",
  ]);
});

test("index.js prints the banner from startupLines, with native mode as it stands", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "index.js"), "utf8");
  assert.ok(!/Make sure to authorise the extension/.test(src), "index.js still prints its own extension line");
  assert.match(src, /for \(const line of startupLines\(\{ version: pkg\.version, debug: DEBUG, docker: process\.env\.DOCKER === "1", logFile: logFiles\.file,\n\s+logMaxFiles: logFiles\.maxFiles, logDead: logFiles\.dead\(\), nativeOff: nativeEmergencyOff, declined: choices\.native\(\) === false \}\)\) console\.log\(line\);/);
});
