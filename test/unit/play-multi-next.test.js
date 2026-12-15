"use strict";
// ---------------------------------------------------------------------------
// v1.8.80: Play next for several albums (Mandarin v0.6.22).
//
// What the user chose goes straight after the track playing, in the order they
// chose it, and the old queue follows on after. /api/play-multi used to send
// the first album with the chosen kind and QUEUE the rest — which, for Play
// next, put albums 2..N at the far end of the queue, behind everything already
// waiting. Now every album is Roon's Add Next, sent last first (each one lands
// in front of the one before), one at a time.
//
// The handler is the SHIPPING route, mounted from lib/routes/play.js (moved out
// of index.js in 2.0.10-t4) with stand-ins for the Core, so this exercises it.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { mountPlay } = require("../../lib/routes/play");
const { sendOrderFor } = require("../../lib/queue-history");

/** The shipping /api/play-multi handler (lib/routes/play.js), given its stand-ins. */
function loadHandler() {
  return (core, parseFilter, playAlbumByOffset, sendOrderForFn) => {
    let handler = null;
    mountPlay({ post: (p, h) => { if (p === "/api/play-multi") handler = h; } },
      { connected: () => core, parseFilter, playAlbumByOffset, invokeTrackAction: async () => ({}), sendOrderFor: sendOrderForFn });
    assert.ok(handler, "the play-multi route moved");
    return handler;
  };
}

function run(kind, items, opts = {}) {
  const sent = [];
  const handler = loadHandler()(
    {},                                   // core: paired
    () => null,                           // parseFilter
    async (offset, zone, k) => {          // openAlbumByOffset
      if (opts.fail && opts.fail.includes(offset)) {
        const e = new Error("refused " + offset); if (opts.stale) e.stale = true; throw e;
      }
      sent.push({ offset, zone, kind: k });
    },
    sendOrderFor,
  );
  let status = 200, body = null;
  const res = {
    status(c) { status = c; return this; },
    json(b) { body = b; return this; },
  };
  // Whether the zone is free again: one more run on it isn't refused as one still going.
  const free = async () => {
    let again = 200;
    await handler({ body: { items: [], offsets: [1], zone_or_output_id: "z1", kind: "queue" } },
                  { status(c) { again = c; return this; }, json() { return this; } });
    return again !== 409;
  };
  return handler({ body: { items, zone_or_output_id: "z1", kind } }, res)
    .then(() => ({ status, body, sent, free }));
}

const A = { offset: 10, title: "A", subtitle: "x" };
const B = { offset: 20, title: "B", subtitle: "y" };
const C = { offset: 30, title: "C", subtitle: "z" };

test("Play next sends every album as Add Next, last picked first", async () => {
  const r = await run("play_next", [A, B, C]);
  assert.equal(r.status, 200);
  assert.deepEqual(r.sent.map((s) => s.kind), ["play_next", "play_next", "play_next"],
    "an album after the first was queued at the end instead of played next");
  assert.deepEqual(r.sent.map((s) => s.offset), [30, 20, 10],
    "Add Next stacks, so the picks must go out last first to arrive in the order chosen");
  assert.equal(r.body.queued, 3);
  assert.ok(await r.free(), "the per-zone guard was not released");
});

test("Play now and Queue are unchanged: the first with the kind, the rest queued in order", async () => {
  for (const kind of ["play_now", "queue"]) {
    const r = await run(kind, [A, B, C]);
    assert.equal(r.status, 200);
    assert.deepEqual(r.sent.map((s) => s.offset), [10, 20, 30]);
    assert.deepEqual(r.sent.map((s) => s.kind), [kind, "queue", "queue"]);
  }
});

test("one refused album does not abandon the rest; counts travel", async () => {
  const r = await run("play_next", [A, B, C], { fail: [20] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.sent.map((s) => s.offset), [30, 10]);
  assert.equal(r.body.queued, 2);
  assert.equal(r.body.failed, 1);
  assert.match(r.body.first_error, /refused 20/);
});

test("every album refused is an error; a stale offset keeps the 409 contract", async () => {
  const r = await run("play_next", [A, B], { fail: [10, 20] });
  assert.equal(r.status, 500);
  const s = await run("play_next", [A], { fail: [10], stale: true });
  assert.equal(s.status, 409);
  assert.ok(await s.free(), "a failed run left the zone locked");
});

test("a second run on the same zone is refused while one is going", async () => {
  let release = () => {};
  const held = new Promise((r) => { release = r; });
  const handler = loadHandler()({}, () => null, () => held, sendOrderFor);
  const first = handler({ body: { items: [A], zone_or_output_id: "z1", kind: "play_next" } },
                        { status() { return this; }, json() { return this; } });
  let status = 200;
  await handler({ body: { items: [A], zone_or_output_id: "z1", kind: "play_next" } },
                { status(c) { status = c; return this; }, json() { return this; } });
  assert.equal(status, 409);
  release();
  await first;
});

test("2.0.10-t4: while the server's own play is in force, Queue sends one album at a time, landing in the order chosen", async () => {
  const landed = [];
  let inFlight = 0, most = 0;
  /** B goes the official way (several browse round-trips): slow. The rest are the server's one quick call. */
  const open = async (offset) => {
    inFlight++; most = Math.max(most, inFlight);
    await new Promise((r) => { setTimeout(r, offset === 20 ? 30 : 1); });
    landed.push(offset); inFlight--;
  };
  const run = async (oneByOne) => {
    landed.length = 0; most = 0;
    let handler = null;
    mountPlay({ post: (p, h) => { if (p === "/api/play-multi") handler = h; } },
      { connected: () => ({}), parseFilter: () => null, playAlbumByOffset: open, invokeTrackAction: async () => ({}), sendOrderFor, oneByOne: () => oneByOne });
    let body = null;
    await handler({ body: { items: [A, B, C, { offset: 40, title: "D" }], zone_or_output_id: "z1", kind: "queue" } },
                  { status() { return this; }, json(b) { body = b; return this; } });
    return body;
  };
  const body = await run(true);
  assert.deepEqual(landed, [10, 20, 30, 40], "an album that went the official way landed behind the ones after it");
  assert.equal(most, 1);
  assert.equal(body.queued, 4);
  await run(false);
  assert.equal(most, 3, "the official API's library alone: the rest four at once, as before");
});
