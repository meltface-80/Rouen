"use strict";
// ---------------------------------------------------------------------------
// 2.0.9-t15. The owner, 2026-12-12, with a log: opening the Shelf on a phone froze the server for three and a half
// minutes. liveProfiles (lib/roon-direct/session.js) found the Account by looking through every object the connection
// held (about 107,000), and it was asked twice for each of 16,897 albums. The Shelf now asks once per answer
// (shelf-native-facts.test.js); here, liveProfiles remembers where the Account is and looks again only when it is gone.
// The graph is a stand-in that holds what it is given. It is not evidence of what Roon sends.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { liveProfiles } = require("../../lib/roon-direct/session");

const PID = "System.Sooid Sooloos.Broker.Api.Profile::ProfileId", PNAME = "string Sooloos.Broker.Api.Profile::Name";
const P = (oid, id, name) => ({ oid, typeName: "Sooloos.Broker.Api.Profile", loaded: true, fields: { [PID]: Buffer.from(id, "hex"), [PNAME]: name } });
const ACCOUNT = (oid, list) => ({ oid, typeName: "Sooloos.Broker.Api.Account", loaded: true,
  fields: { "x Sooloos.Broker.Api.Account::Profiles": { $ref: list } } });

/** A connection holding MENZIES and Kid on its Account's list, and a count of each look through the whole graph. */
function connection() {
  const objects = new Map();
  const put = (x) => objects.set(x.oid.toString(), x);
  [P(2n, "cafebabe", "MENZIES"), P(3n, "0def", "Kid"),
    { oid: 10n, typeName: "System.Collections.Generic.IList", loaded: true, fields: { $items: [{ $ref: 2n }, { $ref: 3n }] } },
    ACCOUNT(9n, 10n)].forEach(put);
  const looks = { n: 0 };
  const graph = { objects, get: (oid) => objects.get(oid.toString()),
    ofType: (t) => { looks.n++; return [...objects.values()].filter((x) => x.typeName === t || x.typeName.endsWith("." + t)); } };
  const s = { graph, root: { profiles: [P(2n, "cafebabe", "MENZIES")] } };
  return { s, objects, put, looks };
}
const names = (list) => list.map((p) => p.fields[PNAME]);

test("THE one: the Account is looked for through the whole graph once, not on every call", () => {
  const c = connection();
  for (let i = 0; i < 50; i++) assert.deepEqual(names(liveProfiles(c.s)), ["MENZIES", "Kid"]);
  assert.equal(c.looks.n, 1, "THE one: the whole graph looked through " + c.looks.n + " times for 50 calls");
});

test("the review: an Account gone is looked for again; one sent anew is found; another connection keeps its own", () => {
  const c = connection();
  liveProfiles(c.s);
  c.objects.delete("9");
  assert.deepEqual(names(liveProfiles(c.s)), ["MENZIES"], "a forgotten Account still read: the root's list, as read at connect");
  assert.equal(c.looks.n, 2, "the Account gone, and not looked for again");
  // The review (2.0.9-t15): with no Account held, and nothing arrived or gone since the last look, none is looked for
  // again, or each call would still look through every object.
  for (let i = 0; i < 20; i++) liveProfiles(c.s);
  assert.equal(c.looks.n, 2, "no Account held: the whole graph looked through on every call");
  c.put(ACCOUNT(70n, 10n));
  assert.deepEqual(names(liveProfiles(c.s)), ["MENZIES", "Kid"], "an Account sent anew, under another id, not found");
  // An object of another kind under the remembered id is not the Account: the one elsewhere is found.
  c.objects.set("70", { oid: 70n, typeName: "Sooloos.Broker.Api.Zone", loaded: true, fields: {} });
  c.put(ACCOUNT(80n, 10n));
  assert.deepEqual(names(liveProfiles(c.s)), ["MENZIES", "Kid"], "a Zone under the Account's old id read as the Account");
  const d = connection();
  d.objects.get("10").fields.$items.pop();
  assert.deepEqual(names(liveProfiles(d.s)), ["MENZIES"], "another connection read through the first's Account");
  assert.deepEqual(names(liveProfiles({ graph: null, root: { profiles: [P(2n, "cafebabe", "MENZIES")] } })), ["MENZIES"], "no graph");
});
