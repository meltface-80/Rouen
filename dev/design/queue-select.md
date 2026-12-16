# Choosing several tracks in the queue

Status: §2's probe built in 2.0.9-t10; `MoveItems` and `RemoveItems` proven on the owner's Core (2026-12-12, §2.1).
§2.2's ids trial built in 2.0.9-t13 and run by the owner (2026-12-12, §2.3): a `TransportItem`'s `TransportItemId` is
the official API's `queue_item_id`, so a row is named to Roon by its id. §1 built in 2.0.9-t16, in the look proposed to
the owner on 2026-12-12 (the history's multi-select), which the owner left as it is; how it works is §1.1 to §1.4.

The owner (2026-12-11), item 7 of the list before the next release to `main`:

> Queue multi-select via the Roon reverse code

Roon's public API can read a zone's queue and play from one of its tracks, and nothing more. Its private protocol has
`Queue::RemoveItems` and `Queue::MoveItems`. Rouen has never run either: they are in the protocol's catalogue only.
`dev/design/roon-native.md` allows a method only once it has run on the owner's Core, so a probe comes first, as it did
for a playlist's items (`playlist-edit.md` §3, proven 2026-11-10).

## 1. What it will be (after the probe)

In the Queue tab, **Select** marks tracks still to come. The bar then offers **Remove**, **Play next** (moved to just
after the one playing) and **Move to end**. Each change is believed only once the queue read back shows it, as a
playlist's edits are (`playlist-edit.md` §4). The tracks already played (the history under the queue) keep their own
multi-select. The look, and anything the probe finds, are settled before §1 is built.

### 1.1 The Queue tab (2.0.9-t16)

Between the one playing and the tracks to come, a bar: "Up next" and **Select**, in the history's look (its bar and
buttons). Select turns to **Done**; each track to come takes a tick, and a tap picks it or lets it go instead of asking
to play from it. The bar then says how many are picked and offers **Play next**, **Move to end**, **Remove** and
**Clear**. Remove asks first ("Remove … from the queue?", Cancel · Remove); the moves do not, as the history's sends do
not ask twice. The one playing takes no tick. While the bar is choosing it stays pinned at the top of the tab.

Each action sends the picked rows' ids, waits for the server's answer, says it (how many were done, and how many had
left the queue meanwhile), and reads the queue again. Picked tracks keep their queue order whatever order they were
tapped in: Play next puts them straight after the one playing, Move to end after the last track not picked.

While a selection is open the tab's silent re-reads wait for it to end, as the history's do (also one already on its
way when Select is tapped); a fresh read (the tab opened, the zone changed) ends it.

The bar is shown only where the server offers it (§1.2). Where it doesn't, the rows are exactly as before. A queue
too long to read (§1.3) shows Select dimmed, and a tap on it says why.

### 1.2 The server (2.0.9-t16)

`GET /api/roon-queue/edit?zone=<zone id>` answers `{ offered: true }`, or `{ offered: false, why }` (with
`tooLong: true` for a queue past the cap), from what native mode already holds: native mode on and connected, the zone
matched, its `Queue` sent by reference, its `Count` held and within the cap. No call is made.

`POST /api/roon-queue/edit` takes `{ zone_or_output_id, action: "remove" | "next" | "end", ids: [queue_item_id, …] }`,
1 to 100 ids (the official queue the page shows is read 100 at a time). One change at a time across the server, each
in the native connection's turn:

1. The zone's queue under the cap, and **GetItems** (proven), as the probe reads it; where the tracks to come start, as
   §2 step 1 finds it. Nothing is sent when it can't be told.
2. Each id is found among the tracks to come only: the item whose `TransportItemId` is that id, exactly (§2.3). The
   items' ids come in their own pushes a moment after the answer, so they are waited for, up to 3 seconds, while an
   item to come is still a stub. An id not found (gone, playing now, or already played) is left alone and reported as
   gone; when none is found, nothing is sent (409).
3. **Remove**: `Queue::RemoveItems`, one track a call (the shape proven), no answer awaited. **Play next** and **Move to
   end**: `Queue::MoveItems`, one track a call, each `After` the one before it, the first after the one playing (Play
   next) or after the last track not picked (Move to end; after the one playing when every track to come is picked).
   A move refused stops there, and the answer says how many were moved. Tracks already where asked are not moved.
4. Read back, a read a turn, up to three times a second apart, until the queue shows it: the tracks gone (Remove), or
   each straight after the one before it from the anchor (the moves), judged by places relative to each other so a
   track Roon Radio adds, or the one playing moving on, changes nothing. Read and not there: "Roon didn't take that
   change". Never read: said as not known. The connection changing between: said too.

The answer is `{ ok: true, done, gone }`, or `{ ok: false, error, gone? }` with 400, 404, 409, 503 or 502, as
`lib/routes/queue-edit.js` lists.

### 1.3 The cap (2.0.9-t16)

4,000 items, history with it, as the probe (§2) and the Queue tab's read (`native-remote.md` §19.7): `GetItems`
answers the whole queue, and 8,000 items took 10.5 s on the owner's server, so 4,000 about 5 s; `GetItems` is given
20 s, not the connection's 10 s for a call, past which the connection is cycled. A longer queue is not read, and the
tab says so. Each change reads the queue before and after, so near 4,000 items one takes several seconds.

It was 1,000 from 2.0.9-t16 (the owner, 2026-12-12: proceed with the work as lined up, which named 1,000). In 2.1.2-t6
the owner's queue held 1,204, so Select was dimmed and the tab's read failed without the extension; the owner chose
4,000 for both, Select too (2026-12-16: "4,000 now, paging next"; "Raise Select to 4,000"). There is no paged read
to come: `Queue::ItemsQuery` sends the whole queue too (`native-remote.md` §19.7, from the decompiled source).

### 1.4 Why one track a call

The probe proved each method with one item in its collection (§2.1), as the playlist's edits use them. A call naming
several items has the same shape, but whether Roon keeps their order in it has not been seen, so §1 sends one track a
call and gets the order from the anchors. A hundred moves is a hundred short calls in one turn.

## 2. The probe (2.0.9-t10)

`GET /api/debug/roon-queue-edit` says what a run does and touches nothing.
`GET /api/debug/roon-queue-edit?run=1` runs it on a paused zone, else the one playing, or on `&zone=<zone id>`. A
paused zone is best: its queue stands still while the probe works, which takes up to a minute or two. Roon Radio may
stay on: the checks go by the two tracks' places relative to each other, so a track it adds at the end changes
nothing.

The zone needs at least three tracks still to come, so neither of the two is next even if one track ends during the
run, and a queue of at most 4,000 items, history with it (1,000 until 2.1.2-t6, §1.3). `GetItems` answers the whole
queue: 8,000 items took 10.5 s on the owner's server, past the shared connection's 10 s for a call, so it is given
20 s. A call not answered in time leaves the connection uncertain. The queue's `Count` is held without a call, so it
is looked at first, and a longer queue is refused with that said. The probe touches only the last two tracks:

1. **Read** (`Queue::GetItems`, proven by the reads probe, §16.5 of `native-remote.md`): the queue's items in order,
   each in its place (an item not sent by reference keeps its place, unnamed). Where the tracks to come start is the
   zone's `NowPlaying` item found in that list; else the queue's `CurrentItemIndex`; else its `Count` less
   `TrackCountRemaining` (which counts the one playing: 8000, 7980, 20 in §16.5). Each is used only when it falls
   inside the queue read, since a value held from before the queue was cleared may linger; the answer shows all
   three. Every read is the whole queue; only the first waits for the tracks' names.
2. **MoveItems** (new): the last track to before the one ahead of it. Read back.
3. **MoveItems** again (new): the same track to after that one, which puts the queue back as it was. Read back. It is
   sent also when the first answered Success but could not be read back, since it leaves the queue as it was either
   way; it is not sent if the zone has reached the two tracks, which the answer then names to check in Roon.
4. **RemoveItems** (new), only with `&remove=1`, and only when step 3 read the queue back as it was with both tracks
   still to come: the last track. No answer comes; the queue is read back until it has gone, at most three times. The
   answer names the track removed, to add again in Roon if wanted.

Each step says what was sent, what came back, and the last tracks' order read before and after. Each method gets a
verdict: "moved as asked", "answered Success, but the order read back is not the one asked", or "refused"; "removed"
or "not removed". Whenever the queue may have been left changed (the move back failed, or a read could not be made
after a write answered Success), the answer names the two tracks to check or put back in Roon.

The whole trial holds the native connection's turn, so no other native call lands between a read and the move that
depends on it; other native calls wait the minute or two it takes. It is run once, by hand.

The arguments are read as the playlist's proven `MoveItems` and `RemoveItems` read, without the playlist: the items by
reference, framed as a collection; the insertion point as an enum (Before 3, After 2); the item it is relative to, by
reference. The calls go to the zone's `Queue` object, which the zone sends by reference.

### 2.1 What the owner's runs found (2026-12-12)

On zone SR11 (found by id), queue 5443018: 336 items, the one playing at 325, found by `NowPlaying` and agreeing with
`CurrentItemIndex` 325 and `TrackCountRemaining` 11; 10 tracks to come. The last four read 28100552, 28100553,
28100554, 28100555.

- **MoveItems**, the last before the one ahead of it: answered Success; read back 28100552, 28100553, 28100555,
  28100554, as asked.
- **MoveItems** back, after it: answered Success; read back 28100552, 28100553, 28100554, 28100555, as it was.
- **RemoveItems**: not asked.

A second run, with `&remove=1`, on the same zone, queue 39041372: 69 items, the one playing at 61 (`NowPlaying`,
`CurrentItemIndex` 61, `TrackCountRemaining` 8), 7 to come. Both moves as asked and back as before; then
**RemoveItems** of the last, 39334212: no answer, as expected, and the queue read back with 68 items, ending 39334208,
39334209, 39334210, 39334211.

So `Queue::MoveItems` and `Queue::RemoveItems` work as the playlist's do: items by reference as a collection, Before 3 /
After 2, relative to an item by reference, sent to the zone's `Queue` object. The three ways of finding where the
tracks to come start agreed both times.

One thing the runs did not show: the tracks came back named only by object id ("item 39334212"). That is the probe's
own reach, not Roon's: it looks for a title two steps from the item, and a `TransportItem`'s title is four steps away
(its `Tracks`, a `TransportTrack`, its `Track`, the `TrackLite`'s `Title`, §16.5 of `native-remote.md`). So whether
`GetItems` brings the titles, and whether a `TransportItem`'s `TransportItemId` is the official API's `queue_item_id`,
are still to be seen. §1 names Roon's items by the page's rows, which come from the official API, so one of the two is
needed to tie a row to an item before §1 is built.

### 2.2 Tying a row to Roon's item: the ids trial (2.0.9-t13)

`GET /api/debug/roon-queue-edit?run=1&ids=1` (with `&zone=<zone id>` as before) writes nothing. On a paused zone, else
the one playing:

1. **The official queue**, read once as `GET /api/queue` reads it (subscribed, answered on the first "Subscribed",
   unsubscribed at once; `lib/roon-direct/official-queue.js`): each row's `queue_item_id` and title, the one playing
   first.
2. **The server's queue** (`Queue::GetItems`, proven), in the connection's turn, under the same 4,000-item cap. Where
   the tracks to come start is found as in §2 step 1.
3. **Each of the first ten places from the one playing**, as the server holds it (`lib/roon-direct/queue-items.js`):
   the item's `TransportItemId`, and its first track's title, found where §16.5 of `native-remote.md` puts it (the
   item's `Tracks` list, its first `TransportTrack`, that one's `Track`, the `TrackLite`'s `Title`). Titles come in the
   items' own pushes a moment after the answer, so they are waited for, up to 3 seconds, while an object on the way to
   one is still a stub; an item held whole without a title is not waited for.
4. **Side by side**, place by place: the official id and title, the server's id and title, and whether each pair
   agrees. Titles are compared as the playlist's are (`playlist-artists.js`'s `norm`: case, accents and spacing aside).
   The answer gives a verdict for each: the ids "the same: TransportItemId is the official queue_item_id", "different"
   or "not held"; the titles "the same", "different" or "not come". One pair held on both sides that disagrees makes
   the verdict "different", whatever else is missing; a row whose official title is empty is left out of the titles'.

The official read is made just before the server's, outside its turn, so a queue that moves between the two shows as a
shift by one place: a paused zone is best, as before.

What §1 is built on follows from it. If the ids are the same, a row is named to the server by its `queue_item_id` and
found by it, exactly. If only the titles agree, a row is named by its place from the one playing and its title, and a
place whose title differs is refused as stale, as the playlist's rows are (`playlist-edit.md` §4.2).

### 2.3 What the owner's ids run found (2026-12-12)

On zone SR11 (found by id), queue 39041372, paused: 15 items on both sides, the one playing at 77 by `NowPlaying`. The
first ten places from the one playing were held on the server's side, titles and all:

| Place | Official `queue_item_id`, title | Server's item, `TransportItemId`, title |
|---|---|---|
| 0 | 216, Counterpart | 43979359, 216, Counterpart |
| 1 | 217, Sapien | 43979360, 217, Sapien |
| 2 | 218, Day by Day | 43979361, 218, Day by Day |
| 3 | 287, Nine Acre Court | 46950900, 287, Nine Acre Court |
| 4 | 288, Feeling Holy | 46950901, 288, Feeling Holy |
| 5 | 289, Just Lookin' | 46950902, 289, Just Lookin' |
| 6 | 290, Crashin' In | 46950903, 290, Crashin' In |
| 7 | 291, Bullet Comes | 46950904, 291, Bullet Comes |
| 8 | 292, Here Comes a Soul Saver | 46950905, 292, Here Comes a Soul Saver |
| 9 | 293, Just When You're Thinkin' Things Over | 46950906, 293, Just When You're Thinkin' Things Over |

Verdicts: the ids "the same: TransportItemId is the official queue_item_id"; the titles "the same". Every pair agreed,
ids and titles, including where the queue jumps from one album to another (218, then 287).

So §1 names a row by its `queue_item_id`: the server's item for it is the one in the queue read whose `TransportItemId`
is that id, exactly. A row whose id is not in the queue read back is refused as gone, never matched by its place or its
title. The titles are not needed to tie them; `GetItems` does bring them (four steps from the item, as §16.5 of
`native-remote.md` says), in the items' pushes.
