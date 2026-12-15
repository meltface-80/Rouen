"use strict";
// Backup & restore's routes (lib/routes/backups.js), moved out of index.js unchanged in 2.0.10-t31 (dev/quality.md).
// Against a fake store and app: what each route answers, and that a restore keeps a copy first, freezes the settings
// and restarts. Each test was broken on purpose once and failed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { mountBackups } = require("../../lib/routes/backups");

const SRC = fs.readFileSync(path.join(__dirname, "..", "..", "index.js"), "utf8");

function rig(o = {}) {
  const routes = {};
  const app = {};
  for (const m of ["get", "post", "delete"]) app[m] = (p, ...h) => { routes[m.toUpperCase() + " " + p] = h[h.length - 1]; if (h.length > 1) routes["MW " + p] = h[0]; };
  const w = { saved: [], removed: [], frozen: !!o.frozen, exits: [], applied: [] };
  const held = { b1: { text: '{"v":1}', backup: { parts: ["settings", "later"] } } };
  const store = {
    list: () => Object.keys(held).map((id) => ({ id })),
    save: (b, _x, after) => { if (o.saveFails) throw new Error("disk full"); const id = "n" + (w.saved.length + 1); w.saved.push({ id, b, after }); return id; },
    read: (id) => { if (!held[id]) throw new Error("No such backup."); return held[id]; },
    remove: (id) => { if (!held[id]) return false; delete held[id]; w.removed.push(id); return true; },
  };
  const backup = {
    PARTS: ["settings", "later", "profiles"], KEEP: 10,
    partsFrom: (p) => (Array.isArray(p) ? p.filter((x) => ["settings", "later", "profiles"].includes(x)) : []),
    build: (live, parts, kind) => ({ live, parts, kind }),
    parse: (text) => { const j = JSON.parse(text); if (!j.v) throw new Error("Not a Rouen backup."); return j; },
  };
  mountBackups(app, { store, backup, boot: "boot1", live: () => "LIVE",
    apply: (b, parts, state) => { if (o.applyFails) { state.changed = !!o.partWay; throw new Error("bad part"); } w.applied.push(parts); state.changed = true; return parts; },
    settings: { frozen: () => w.frozen, freeze: () => { w.frozen = true; } }, raw: "RAW", exit: (code) => w.exits.push(code) });
  const call = (key, req = {}) => new Promise((resolve) => {
    const res = { code: 200, headers: {}, set(k, v) { this.headers[k] = v; return this; }, status(c) { this.code = c; return this; },
      json(body) { resolve({ code: this.code, body, headers: this.headers }); }, send(body) { resolve({ code: this.code, body, headers: this.headers }); } };
    routes[key](Object.assign({ params: {}, body: {} }, req), res);
  });
  return { w, routes, call };
}

test("the list, and a backup made of the parts chosen; none chosen is refused", async () => {
  const r = rig();
  assert.deepEqual((await r.call("GET /api/backups")).body, { boot: "boot1", parts: ["settings", "later", "profiles"], keep: 10, backups: [{ id: "b1" }] });
  assert.equal((await r.call("POST /api/backups", { body: { parts: [] } })).code, 400);
  const made = await r.call("POST /api/backups", { body: { parts: ["later", "nonsense"] } });
  assert.equal(made.body.id, "n1");
  assert.deepEqual(r.w.saved[0].b, { live: "LIVE", parts: ["later"], kind: "manual" });
});

test("an uploaded file is kept as uploaded, through the raw body parser; one that isn't a backup is refused", async () => {
  const r = rig();
  assert.equal(r.routes["MW /api/backups/upload"], "RAW", "the app-wide JSON limit would refuse a large backup");
  assert.equal((await r.call("POST /api/backups/upload", { body: Buffer.from('{"x":1}') })).code, 400);
  const ok = await r.call("POST /api/backups/upload", { body: Buffer.from('{"v":1}') });
  assert.equal(ok.body.ok, true);
  assert.equal(r.w.saved[0].b.kind, "uploaded");
});

test("download and delete: the file as it is, a backup that isn't there a 404", async () => {
  const r = rig();
  const dl = await r.call("GET /api/backups/:id/download", { params: { id: "b1" } });
  assert.equal(dl.body, '{"v":1}');
  assert.equal(dl.headers["Content-Disposition"], 'attachment; filename="b1.json"');
  assert.equal((await r.call("GET /api/backups/:id/download", { params: { id: "zz" } })).code, 404);
  assert.equal((await r.call("DELETE /api/backups/:id", { params: { id: "zz" } })).code, 404);
  assert.equal((await r.call("DELETE /api/backups/:id", { params: { id: "b1" } })).body.ok, true);
});

test("THE one: a restore keeps how things are first, restores only the parts the backup holds, freezes and restarts", async () => {
  const r = rig();
  const out = await r.call("POST /api/backups/:id/restore", { params: { id: "b1" }, body: { parts: ["later", "profiles"] } });
  assert.deepEqual(out.body, { ok: true, restored: ["later"], before: "n1", restarting: true });
  assert.deepEqual(r.w.saved[0], { id: "n1", b: { live: "LIVE", parts: ["settings", "later", "profiles"], kind: "before-restore" }, after: "b1" });
  assert.equal(r.w.frozen, true);
  await new Promise((ok) => { setTimeout(ok, 700); });
  assert.deepEqual(r.w.exits, [75], "restarted as an update restarts");
});

test("a restore refused: already restarting, no copy kept, or failed before anything changed (no restart)", async () => {
  assert.equal((await rig({ frozen: true }).call("POST /api/backups/:id/restore", { params: { id: "b1" }, body: { parts: ["later"] } })).code, 409);
  const noCopy = rig({ saveFails: true });
  const a = await noCopy.call("POST /api/backups/:id/restore", { params: { id: "b1" }, body: { parts: ["later"] } });
  assert.equal(a.code, 500);
  assert.deepEqual(noCopy.w.applied, [], "nothing restored without a copy of how things were");
  const clean = rig({ applyFails: true });
  const b = await clean.call("POST /api/backups/:id/restore", { params: { id: "b1" }, body: { parts: ["later"] } });
  assert.match(b.body.error, /Nothing was changed/);
  await new Promise((ok) => { setTimeout(ok, 700); });
  assert.deepEqual(clean.w.exits, []);
  const partWay = rig({ applyFails: true, partWay: true });
  const c = await partWay.call("POST /api/backups/:id/restore", { params: { id: "b1" }, body: { parts: ["later"] } });
  assert.equal(c.body.restarting, true);
  await new Promise((ok) => { setTimeout(ok, 700); });
  assert.deepEqual(partWay.w.exits, [75], "part-way: restarted so what runs is what is stored");
});

test("index.js mounts them, and keeps none of its own", () => {
  assert.match(SRC, /mountBackups\(app, \{ store: backupStore, backup: BACKUP, boot: BACKUP_BOOT, live: backupLive, apply: backupApply, settings: settingsStore,\n  raw: express\.raw\(\{ type: "\*\/\*", limit: "32mb" \}\), exit: \(code\) => process\.exit\(code\) \}\);/);
  assert.ok(!/app\.(get|post|delete)\("\/api\/backups/.test(SRC));
});
