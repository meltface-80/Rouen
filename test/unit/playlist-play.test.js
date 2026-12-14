"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t11 (lib/playlist-play.js, dev/design/native-remote.md §19.10): a whole Roon playlist played by the server's
// own PlayPlaylist first, else the official browse; never both, and an unanswered play never the official way after.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPlaylistPlay } = require("../../lib/playlist-play");

function rig(answer) {
  const official = [], native = [], lines = [];
  const play = answer === null ? null : {
    playlist: async (offset, name, zone, kind) => { native.push([offset, name, zone, kind]); if (answer instanceof Error) throw answer; return answer; } };
  const p = createPlaylistPlay({ official: async (...a) => { official.push(a); return { invoked: "Play Now", playlist: a[1] }; },
    play: () => play, log: (l) => lines.push(l) });
  return { p, official, native, lines };
}

test("played by the server: the official way not asked, the answer the official one's shape with native", async () => {
  const { p, official, native } = rig({ ok: true, invoked: "Add Next" });
  assert.deepEqual(await p.invoke(3, "Sunday", "16aa", "play_next"), { invoked: "Add Next", playlist: "Sunday", native: true });
  assert.deepEqual(native, [[3, "Sunday", "16aa", "play_next"]]);
  assert.equal(official.length, 0);
});

test("not sent or refused: the official way, and the log says why", async () => {
  const { p, official, lines } = rig({ notSent: "Your server lists 2 playlists called \"Sunday\"; Rouen can't tell which." });
  assert.deepEqual(await p.invoke(3, "Sunday", "16aa", "queue"), { invoked: "Play Now", playlist: "Sunday" });
  assert.deepEqual(official, [[3, "Sunday", "16aa", "queue"]]);
  assert.match(lines[0], /the official way for "Sunday": Your server lists 2/);
  const threw = rig(new Error("graph gone"));
  await threw.p.invoke(1, "Sunday", "16aa", "queue");
  assert.equal(threw.official.length, 1, "a throw is from before anything was sent");
});

test("sent and not answered: an error, never the official way as well (it would land twice)", async () => {
  const { p, official } = rig({ error: "Your server didn't answer the play." });
  await assert.rejects(p.invoke(3, "Sunday", "16aa", "queue"), /didn't answer/);
  assert.equal(official.length, 0);
});

// 2.0.10-t24 (native-remote.md §19.23): Start Radio is the server's own too, by PlaySwim.
test("Start Radio goes the server's way, as a play does", async () => {
  const { p, official, native } = rig({ ok: true, invoked: "Start Radio" });
  assert.equal((await p.invoke(3, "Sunday", "16aa", "radio")).native, true);
  assert.deepEqual([official.length, native.length], [0, 1]);
});

test("what the server's way doesn't take goes the official way without asking it", async () => {
  for (const [args, answer] of [[[3, "Sunday", "16aa", "play_later"], {}], [[3, "", "16aa", "queue"], {}], [[3, "Sunday", "", "queue"], {}],
    [[3, "Sunday", "16aa", "queue"], null]]) {
    const { p, official, native } = rig(answer);
    await p.invoke(...args);
    assert.deepEqual([official.length, native.length], [1, 0], JSON.stringify(args));
  }
});
