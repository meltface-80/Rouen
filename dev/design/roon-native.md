# Roon-native library — design

Status: **stage 0 (the probe) built in v1.9.11, run on the owner's Core with v1.9.12 and, with its Locations probe, v1.9.13
(2026-10-13; results in §9.1); its album pages run with v1.9.16, and its sample page of the largest Locations with v1.9.17. Stage 1 (§10), OK'd by the owner on 2026-10-14, built in v1.9.18 and run on the owner's Core the same day; v1.9.20 follows that run (§10.3).** The owner's answers to §8 are recorded there (2026-10-12);
any question still open goes to the owner before code that depends on it. This document is the specification for the work it describes: code matches it,
or this document changes first, in the same commit (see `CLAUDE.md`, "Spec authority").

## 1. Goal (the owner's words, 2026-10-12)

> All the information/data of the library comes from Roon. Favouriting in Rouen fires Roon's
> favourite. Adding a TIDAL or Qobuz album in Rouen adds it to Roon directly, not via the
> streaming service and then into Roon.

And on 2026-10-14: *"I want Rouen to become as closely possible to being a native UI to Roon as
Roon Remote is."* So Roon's private protocol becomes the source wherever it has been proven, area by
area, each read-only before any write; the public extension API stays as the fallback for whatever
is off, failing, or not yet moved (§3, and `CLAUDE.md`).

And on 2026-11-24, of an album's dates: *"We are using the Roon reverse code here so the date on the album
screen should be coming from there and therefore the date on the share card should be from the same source. We
need to stop relying on API's wherever possible and use the official API and the reverse code to bridge missing
gaps."* So **outside services (MusicBrainz, Qobuz's and TIDAL's own APIs, Discogs and the rest) are gap-fillers,
not sources**: where Roon's private protocol or its public API states a fact, Rouen shows Roon's, and an outside
service is asked only for what neither of Roon's gives. The dates are the first moved (`recently-added.md` §4–5,
2.0.6-t15).

That means retiring three workarounds:

| Workaround today | Why it exists | What it gets wrong |
|---|---|---|
| A `/music` path mounted into the container, walked for tags | The extension API never says whether an album is local | Badges are a name-match between file tags and Roon's metadata, which Roon rewrites |
| Qobuz and TIDAL sign-ins inside Rouen | The only way to learn which albums are streamed, and to favourite/add | A second account view that can disagree with Roon's; tokens to keep alive |
| Source inferred by elimination (`albumSource()` / `unclaimedIsLocal()`, `index.js` ~4380–4455) | Same | **Reported 2026-10-12: a test library of 2 local + 6 TIDAL albums showed 4 as local.** Any album the extension's own lookups fail to claim falls through to "local" whenever Roon's services are not detected, or matches a local title by name |

The fault is structural, not a bug in the matcher: the public extension API (port 9330) carries no
source for an album, so every answer Rouen gives is an inference. No amount of matching fixes an
inference. The fix is to ask the Core.

## 2. The source: Roon's internal protocol

`arthursoares/roon-api-reverse-engineering` **v0.1.1** (MIT, © 2026 Arthur Soares): a TypeScript
client for the protocol Roon's own desktop app speaks to the Core — `Sooloos.Broker.Remoting`,
binary, raw TCP **port 9332**. Decoded from Roon's decompiled assemblies; 146 services / 1,509
methods catalogued; typed wrappers generated for all of them.

### What it offers this design (from `src/catalog/catalog.json`)

| Need | Method / field | Upstream status |
|---|---|---|
| Is an album local / TIDAL / Qobuz | Query criteria `RequireIsLocal` / `RequireIsTidal` / `RequireIsQobuz` (and `Exclude…`) on `TrackQueryCriteria`, used by `Library.VirtualTrackQuery`. **Corrected in v1.9.11:** this table first named `Album.GetAlbums`, which is a performer page's album list (`GetAlbumsMode`, `PerformerAlbumQueryCriteria`) and takes no source criterion; and `AlbumQueryCriteria` has no source flags at all, only `RequireLocations` (Location objects). An album's source is its tracks' | **Not run live**. The path it runs on is: the upstream's `VirtualAlbumQuery` (run live) and its history export's Count → pages → `Dispose` lifecycle (run live) |
| Favourite an album (Roon's heart) | `Library.FavoriteOrBan(profileid, album: AlbumBase, state, cb)` | **Run live** — album favourite UI-confirmed |
| Add a streaming album to the library | `Library.AddToLibrary`, twelve overloads: by an `AlbumBase`, a `TrackBase` or a `long` media id, one or a collection, with or without a `Profile`; none takes a callback. N2b-2 uses `(Profile, IEnumerable<AlbumBase>)` (`native-remote.md` §9.2) | **Not run live** |
| Find a streaming album to add | Core `UnifiedSearch` | **Run live** (in-library scope validated) |
| The Home search's streaming albums (`native-remote.md` §16.9, 2.0.9) | Core `UnifiedSearch` | **Run live**, as Smart Picks ask it; the official search gives the pictures, and the albums when it can't be asked |
| Roon's own Listen Later | `Library.SetListenLaterState(...)`, `GetListenLater(...)` | `GetListenLater` proven (v1.9.37); `SetListenLaterState` proven, its add (Pending) by the copy and its removal (None) by hand (v1.9.45–47, `native-remote.md` §10.5) |
| Roon's smart playlists: their tracks, and played | `Playlist::VirtualItemsQuery` and its pages (read); `Transport::PlayPlaylist(Zone, Sooid, PlayParameters, Playlist, PlaylistItem, ResultCallback<PlayFeedback>)` (N2e-1, v1.9.51, `native-remote.md` §12.3) | The items query proven on the owner's server (v1.9.50, §12.2); `PlayPlaylist` **proven on the owner's server**, Play and Shuffle (v1.9.51, 2026-10-22, `native-remote.md` §12.4) |
| A Roon smart playlist made from one of Rouen's Dynamic Playlists | `Playlists::CreatePlaylistFromParameters(PlaylistParameters, ResultCallback<Playlist>)` (N2e-2b, v1.9.53, `native-remote.md` §12.7: the one test, by hand) | **Proven on the owner's server** (v1.9.53, 2026-10-22, `native-remote.md` §12.8): checked in Roon |
| A Roon profile made, and renamed (two-way profiles, `profiles.md` §13) | `Account::CreateProfile(ProfileCreate, ResultCallback<Profile>)` on the root graph's Account, only its Name sent; `Profile::Edit(ProfileEdit, ResultCallback)`, only its Name (P3-probe, `profile-probe.js`, by hand: `GET /api/debug/roon-profile-probe?run=1`) | **Proven on the owner's server** (P3-probe, 2026-11-26 19:45): made, on the Account's own list, renamed and read back. A rename from Rouen kept what Roon links to the profile (the owner, 2026-12-15: an imported Roon profile renamed in Rouen took the new name in Roon and kept its ListenBrainz account; `profiles.md` §13.5). `Profile::Delete`: never sent; on no allowlist since 2.1.1-t8 (the owner, 2026-12-15: `profiles.md` "Deleting, both ways") |
| A Roon smart playlist's Focus changed from Rouen | `Playlists::UpdatePlaylist(Playlist, PlaylistParameters, ResultCallback)` (N2e-3a, v1.9.55, `native-remote.md` §12.9: tried once, by hand; its form varied by hand in v1.9.56, §12.10: the parameters with or without `PlaylistId` and `Profile`, and with the playlist's `Description` and `PlaylistFolderId`, never without `Name`) | **Refused "InvalidArgument"** on the owner's server in its v1.9.55 form (§12.10) |
| Play, pause, next, previous, stop, seek, shuffle, repeat, Radio, volume and mute | `Zone::Play()` / `Pause()` / `PlayPause()` / `Stop()` / `Next()` / `Previous()` / `Seek(int, ResultCallback)` / `SetShuffle(bool)` / `SetLoop(LoopMode)` / `SetAutoSwim(bool)`; `Endpoint::SetVolumeDouble(double, ResultCallback)` / `IncrementVolumeDouble(double, ResultCallback)` / `SetMute(bool)` (N3-2, v1.9.65, `native-remote.md` §14.3; the zone found by its id, proven by §14.2's probe) | `Zone::Pause` run live upstream; the rest not run by Rouen before v1.9.65 |
| TIDAL / Qobuz favourites, as Roon sees them | `Tidal.GetFavoriteAlbums`, `Qobuz.GetFavoriteAlbums` | Not run live |
| Play history | bounded history reads (`history-export.ts`) | Run live |

### What it costs — stated by its author and by Roon's CTO

1. **It will break.** Private, unversioned; Roon changes it in lockstep with its own client. Any
   Roon update can break it without warning.
2. **It can hurt the Core.** The protocol assumes trusted callers: handles must be released,
   subscriptions torn down, callbacks completed. A reverse-engineered client may not get those
   right, and the cost is memory/compute leaked *inside the user's Core*.
3. **Little of it is proven.** One person, one Core. Favourite, play, pause, standby, a metadata
   edit, search and history were run live; the other ~1,500 methods were generated, never run.
4. **No authentication.** Anyone on the LAN can drive the Core with it. Rouen adding it does not
   create that exposure, but Rouen must never widen it (no proxying of raw calls to the browser).
5. **It needs the Core's 16-byte server broker id**, which upstream reads off a packet capture.
   *Hypothesis to test first:* it is the `core_id` UUID the public API already hands Rouen at
   pairing. If it is not, the feature needs a way to find it without the user running tcpdump.
   Upstream's own notes (v1.9.11 reading) sharpen it: discovery gives the Core's `unique_id` as a
   textual UUID whose wire bytes are in .NET Guid order (first three groups byte-reversed), and
   node-roon-api pairs with the Core it found by that `unique_id`. So the probe tries, in turn, an
   id given by hand (`&broker=`) when there is one, then the `core_id` in .NET order, then as
   written.
6. **It is TypeScript and not published to npm.** Rouen is plain JavaScript with no build step.

## 3. Principles for using it "lightly"

- **The private protocol is the source wherever it has been proven; the public API is the
  fallback** (owner, 2026-10-14; before then the public API was the foundation). Pairing, zones,
  transport, browse and images stay on the public API until an area is moved, each move a stage of
  its own: proven read-only on the owner's Core, then switched on. Whatever is off or failing falls
  back to the public API's way, so Rouen always works without it.
- *(Replaced by §11 on 2026-11-26: always on, suspended rather than off when it fails.)* **Optional, and off until
  proven.** Settings → Roon → "Roon direct (experimental)". Off: Rouen
  behaves exactly as today. On and failing: Rouen says so plainly and falls back to today's
  behaviour; nothing silently degrades to a guess presented as fact.
- **One connection, a short allowlist of methods.** A module may call only the methods named in
  §4; adding one is a spec change. No generated 12,000-line API is vendored.
- **Keepalives** (v1.9.24, not a method): from the moment a connection is up, a PING frame asking
  for an answer every 10 s (`remoting.js` `startKeepalive`). The server reaps a connection it has
  heard nothing from for about 30 s ("no keepalive from … in 34289ms; reaping dead peer to release
  its held session", the owner's server log, 2026-10-14) — and on that reap it "reclaimed 1 held
  object(s)": the server does release what a connection held when it closes, which the bullet
  below assumed and this verifies. A keepalive holds nothing; one unanswered makes nothing
  uncertain.
- **Every handle released, every subscription closed** — pinned by tests against recorded
  replies, and a connection-level budget (max in-flight calls, timeouts) so a stall cannot pile up
  work inside the Core. What "released" means, as found in v1.9.11: a query is let go by its own
  `Dispose()`, a retained page by `ReleasePage(n)` — both sent without waiting, because the Core
  never answers them, and each exactly once (releasing twice corrupts the Core's count). The
  protocol's general release command (`GCOBJS`) is listed upstream but its format was never worked
  out (since worked out, and used by Rouen from 2.0.9: §12), so objects the Core pushes on its own (the graph) cannot be released one by one: stage 0
  opens one short connection per run and closes it gracefully — writes flushed before the FIN, so
  the last `Dispose` is not lost — on the assumption that the Core drops a client's objects when
  its connection closes. That assumption is unverified; it is why stage 0 is a one-off by hand and
  not a connection Rouen keeps open.
- **A slow answer** (2.1.2-t8; the owner's logs of 2026-12-16). A call unanswered within its limit (10 s) has made the
  connection uncertain since v1.9.21: the Core may have opened something for it (a query, a retained page) whose handle
  was in the answer this side dropped, so nothing more is sent, every read refuses ("The connection to your server is
  being checked"), and at the next minute's check the connection is replaced and the library read again. That is right
  for a query, a page, a write or a play; for a **plain read** it was not. A plain read (`methods.js` `PLAIN`: `GetAlbum`,
  `GetAlbumTrackLites` and its IncludingHidden twin, `GetPerformer`, `GetToplevelGenres`, `GetAllTagLites`,
  `GetMultiAlbumEditInfo`, `GetTrackEditInfo`, `Queue::GetItems`, `GetListenLater`, `GetConfigInfo`, `GetDspConfig`)
  changes nothing and opens nothing the server holds for a reply; its answer is values and references to objects the
  server pushes in frames of their own, which the graph takes whatever becomes of the answer. So a plain read is always
  sent `late` (`remoting.js`): past its limit its caller is told, its place among the calls out (`maxInFlight`) is given
  back as any call's is, and the connection stays trusted; only one still unanswered a minute after its limit makes the
  connection uncertain, as any call did, and the link replaces it. The quiet calls keep their own rule
  (`native-remote.md` §16.8: never uncertain, however late). A caller whose plain read names an object the server then
  holds for this connection asks `late: false` and keeps the old rule: a TIDAL or Qobuz album's `GetAlbum`
  (`native-remote.md` §19.13). What a dropped late answer brought stays in the graph until the connection ends (a few
  dozen objects each; the graph's cap, 200,000, replaces the connection when reached, as before). What the owner saw:
  a version's tracks answered in 15 s on a busy server, and every album page refused for a minute, the connection
  replaced, the library read again (more work for a server already slow), four times in twelve minutes.
- **Reads before writes.** No mutating call ships until the read path has run on the owner's Core.
- **A write that threw is said as maybe done** (2.1.1-t3; gap 6 of the risk analysis of Rouen's writes, the owner,
  2026-12-15). A write route whose calls threw can't tell what your server did: the call may have gone out and got
  no answer in time, the connection may have dropped while it waited, or an earlier call of the same change (a batch
  of tracks, a move of several) or the write before a read-back may already have been taken. So it never says "That
  didn't reach your server"; it says "That didn't finish (…), so Rouen can't tell whether your server did it. Look in
  Roon before trying again." Nothing is sent again. One helper says it (`lib/roon-direct/unanswered.js`); reads keep
  their wording, since a read that threw changed nothing. The reads that are "not yet" when a call threw (a version's
  page and the versions list, an album's track lengths: 2.1.2-t11) say it with the same file's `readThrew`: "in time"
  only for a call unanswered in time, "The read didn't finish" for a connection closed or too many calls waiting.
- **A write tried by hand waits for a switch** (2.1.1-t9; gap 8 of the risk analysis of Rouen's writes, the owner,
  2026-12-15: "Switch, off after 1 h"). The links that try a write by hand are plain GET links: the profile probe
  (`/api/debug/roon-profile-probe?run=1`), the playlist-edit probe (`roon-playlist-edit?run=1`), the queue-edit probe
  (`roon-queue-edit?run=1`, but not its read-only `&ids=1`), a Dynamic Playlist made in Roon
  (`roon-smart-make?…&make=1`), a smart playlist updated (`roon-smart-update?…&update=1`) and a Parametric EQ band sent
  (`roon-peq?…&send=1`). A link opened by mistake, or one a browser loaded ahead, used to write. Now each of those
  writes runs only while Settings → Updates' **Allow write tests** is on (Updates & Logging in the app), and answers 403
  with what to turn on while it is off. The switch turns itself off an hour after it is turned on (turning it on again
  starts the hour again) and is off at every start of Rouen: it is kept in memory only. What the links read, and their
  previews and "how" answers, are unchanged, but a write link asks the switch first: while it is off the link answers
  403 before it looks at its own input, so a link with a mistake in it says only to turn the switch on, and says the
  mistake once it is. The guard wraps the objects the links reach, where services.js hands them out
  (`lib/roon-direct/write-tests.js`), not the routes, so what else holds the same objects keeps them unguarded: the
  Dynamic Playlists' move uses the same maker, and Rouen's own writes (hearts, playlists, the queue tab, a zone's
  settings) are not tests and never wait for it. The page shows the switch with one note, and "On until <time>." while
  it is on, and reads the switch again when the server says the hour is up (the answer carries the time left by the
  server's clock as well as the time it ends, so a phone whose clock is wrong still turns it off on time). If Rouen
  can't be reached, the page says whether write tests are allowed isn't known and the switch can't be flipped; a flip
  that fails is put back, saying whether Rouen refused it or wasn't reached. It is the one addition to the Updates page
  Mandarin's look otherwise keeps to its version rows (`test/dom/updates-like-mandarin.test.js`). A server without the
  switch shows no block.
- **Checked after every update, closed on any failure** (owner, 2026-10-14, §8.5). After a Rouen or
  a Roon Core update, nothing read before it is used until a read-only check has passed; a failure
  of that check, or of anything else, turns the feature off and says why. It does not retry in a
  loop.
- **The first write of each kind after an update is read back** (2.1.1-t10; gap 5 of the risk analysis of Rouen's writes,
  the owner, 2026-12-15: "Read back first write"). Some writes carry a state as a plain number: a heart's favourite or
  ban, Listen Later's state, a queue move's place (before or after), a zone's repeat mode, and from 2.1.1-t22 (the owner,
  2026-12-16: "Yes, add them to the read-back") a play's place in the queue and an add's or a move's in a Roon playlist.
  If an update of Rouen or of your server changed what a number means, the write would still be taken, and wrong. So after each update the first
  write of each of these kinds is read back from the server before a second one is sent, and a kind whose first write
  reads back otherwise stays off until Rouen or your server updates again, kept across restarts.
  - **The kinds**, each checked on its own: album hearts and track hearts (`Library::FavoriteOrBan`, its two forms),
    Listen Later (`SetListenLaterState`, a put on and a take off alike), queue moves (`Queue::MoveItems`: played next and
    moved to the end; a removal carries no number and is not one), and repeat (`Zone::SetLoop`; shuffle and Radio are
    true or false and are not); and (2.1.1-t22, `first-places.js`, `first-queue.js`) Add Next plays and Queue plays
    (`PlayParameters`' Priority, Next 3 and Queue 4, as `PlayAlbum`, `PlayTrack` and `PlayPlaylist` send it, for an album,
    a track or a playlist of the library or of TIDAL or Qobuz; Play Now and Shuffle send none, and Start Radio is
    `PlaySwim`'s, which has none), playlist adds (`InsertTracks` and `InsertAlbums` at End, 1) and playlist moves
    (`Playlists::MoveItems`, After 2 or Before 3; a removal carries none).
  - **An update** is what the check after every update (above) already finds: Rouen's version, your server's version or
    your server itself differing from what was recorded. A version not known on one side (your server found before it
    has said its version, or by a way that doesn't say it) is no update, as that check counts it: the state is kept, and
    the version recorded once it is known. Until that check has passed, none of these kinds is sent. Once it has, every
    kind starts unchecked. A new install starts unchecked too.
  - **Read back as sent**: the server's own value, read after the write, is what was asked — a track's favourite as the
    server pushes the track back; an album's at the next read of the library (the server does not push the album back,
    `native-remote.md` §8.5), or a push showing it; Listen Later's list read again; the queue read again; the zone's
    repeat as the official API shows it once the control's watch ends; for a play, the zone's queue read before it is
    sent and again after (`Queue::GetItems`), the new tracks all straight after the one playing, which still plays (Add
    Next), or all straight after the last track to come (Queue); for a playlist add, the playlist's page holding its last
    track read before and after (`VirtualItemsQuery`), longer, with that track still where it stood; a playlist move, as
    every move is (`playlist-edit.md` §4.2). The kind is checked, and its writes go as before until the next update.
  - **Read back otherwise**: the server's own value, read after the write, is something else (for repeat, a mode that is
    neither the one sent nor the one before: still the one before is not read back, below; for a track heart, a push
    that doesn't show it is waited past for twice as long again, as it may be one for something else; for a queue move,
    only a queue otherwise as it was: one another app changed meanwhile is not read back; for a play, none of the new
    tracks where asked, the new ones one run, and from the one playing on every track as it was, in order (new tracks in
    two places, or a track to come moved, gone or not read, may be another app's: not read back), Roon Radio off, since
    a track it adds may stand where the new ones would go; for a playlist add, the playlist's old last track still its
    last, so what was added went before it; for a playlist move, only a page otherwise as it was, with the moved track on
    it and not at its old place: still there, the move wasn't made, and that is not read back). The kind is off until the
    next update: each write of it is refused with why, naming what was written so it can be looked at in your server's
    own app, and what has a fallback falls back to it (repeat to the official API; Add Next and Queue to the official
    API, as any play native mode can't send, except an album of the Library read from your server while your library is
    being read, which has no official way yet (`native-remote.md` §19.30): refused, why said and that it plays once the
    library has been read; a playlist add to Rouen's own playlist of that name, as an add Roon didn't take, and with
    adds off or the check after an update pending no new playlist is made for one in Roon, to stand there empty);
    queue moves and playlist moves are refused, removing tracks still works. The write read back otherwise is
    answered with that why, not as done (it was made, somewhere else), and never made again another way; a playlist
    add's tracks your server didn't take are still kept in Rouen's own playlist of that name, as on an add believed. Listen Later off is as native mode off for it (2.1.1-t13, the review): Rouen's own list is the
    list, shown and changed, and nothing is sent until the next update moves it onto your server's. Album hearts off
    leaves the album's heart shown as your server has it, a tap on it saying why, and track hearts as they are: each kind
    is checked on its own. Nothing is written to undo it: an undo would send the same number.
  - **Not read back** (refused, no answer, the connection gone, nothing pushed in time, the list or queue not readable, a
    queue move with nothing to move, a repeat the zone left as it was or already showed; a play on a queue with no track
    to come, where Add Next's place is Queue's, or whose one playing moved on under an Add Next, where Play Now's place
    looks the same; an add to an empty playlist, where its end is its start): nothing is known, so the kind
    is not counted checked, each kind's own fallback for that connection applies as before, and its next write is read
    back as the first. An album heart's read-back at the next library read (or a push) still decides it, while the kind
    is unchecked.
  - **One at a time**: while a kind's first write waits to be read back, a second of that kind waits for it (2.1.1-t13,
    the review: refused, a second tap would have gone through a fallback, or been lost), up to 30 s, then goes as the
    read-back decided: as before, refused when the kind went off, or as the first again when it was not read back; still
    waiting after 30 s, it is refused ("checking"), and a play or a playlist add refused so goes its fallback's way. A
    first play or playlist add is answered once it is read back (a second or so; up to three reads a second apart).
    Track hearts, queue edits and playlist edits already go one at a time. Rouen's own
    Listen Later moving onto your server's sends its first album alone and the rest only once that one reads back. Album
    hearts are the exception: their read-back waits for the next library read, so each is answered at once, and each sent
    before that read is judged by it.
  - **Where it shows**: the Native mode board's row "Checked since the last update" lists each kind: checked, off and why,
    or not used yet; each line logged. Kept in settings.json's `roonDirect.firstWrites` with the versions it is for
    (`lib/roon-direct/first-writes.js`).

## 4. Scope by stage

Each stage is its own version and its own review. A stage starts only when the previous one has
run on the owner's Core.

| Stage | Delivers | Methods allowed | Replaces |
|---|---|---|---|
| **0 — probe** | `GET /api/debug/roon-direct?run=1` (without `run=1` it connects to nothing): handshake with each broker-id candidate, then what the Core pushes on connect (profiles, the Library's own album and track totals, the storage Locations), then per source a track query with `RequireIsLocal` / `IsTidal` / `IsQobuz` and its Count; a source with at most 2,000 tracks is paged through and the albums its tracks belong to are counted. Then (v1.9.13, the Locations probe, §9.1) an album query with no criterion as a control, and one per Location the Core pushed with `RequireLocations` = [that Location]; only each query's Count is read. A failed control asks about no Location; a Location's query object that never arrives stops the rest. The verdict is "filtered" only when two Counts the Core sent as numbers differ, one of them between 0 and the control (see §9.1). Then (v1.9.16, the owner's choice, §9.1) each Location that stands for a source (category 100 or 300: local; type 406: TIDAL; 407: Qobuz) and holds at most 2,000 albums is paged, every page released, within a budget of 60 pages in all: its albums (its rows' Data, each page waited on until their fields arrive) are checked, by object id in the same session, against the albums its source's tracks belong to — only when every Location of that source was read whole, and only when those tracks were; otherwise one page is read as a sample, as it is (v1.9.17) for a Location of more than 2,000 albums — and each album's own `ContentSource` is read against its Location's source, with its cover's image key and its title and artist reported for the first few (what stage 1 would match Rouen's albums by). Read-only, run by hand. On the 8-album test library the right answer is 2 / 6 / 0 | GETSVC on the root service; `Library::VirtualTrackQuery`; `VirtualTrackLiteQuery::RetainPage`, `::ReleasePage`, `::Dispose`; `Library::VirtualAlbumQuery`; `VirtualAlbumLiteQuery::RetainPage`, `::ReleasePage` (v1.9.16), `::Dispose` (signatures in `lib/roon-direct/methods.js`) | nothing |
| **1 — source from Roon** (§10, v1.9.18) | Badges and the Source focus read from the Core: each album's `ContentSource`, matched to Rouen's album by title and artist; an album not matched keeps today's inference | GETSVC on the root service; `Library::VirtualAlbumQuery` (no criterion); `VirtualAlbumLiteQuery::RetainPage`, `::ReleasePage`, `::Dispose` — all already run in stage 0 | `albumSource()` inference, for the albums matched |
| **2 — Roon favourites** (now N2 of `native-remote.md` §8; built in v1.9.27) | The heart in Rouen = Roon's favourite, read back from the Core | `Library::FavoriteOrBan` in two forms, the album's (`IEnumerable<AlbumBase>` of inline `AlbumLink`) and the track's (`TrackBase`), and the album's track query (`VirtualTrackQuery` with the album's title and artist as text filters, and its pages) — signatures in `lib/roon-direct/methods.js` | — (Qobuz/TIDAL favourites stay Rouen's for waveforms) |
| **3 — add to library** (now N2b of `native-remote.md` §9) | "Add to library" on a TIDAL/Qobuz album found in Rouen calls Roon | `Library::UnifiedSearch(SearchParameters, ResultCallback<UnifiedSearchResults>)` and `UnifiedSearchResults::Dispose()` (N2b-1, v1.9.32, read-only); `Library::AddToLibrary(Profile, IEnumerable<AlbumBase>)` (N2b-2, v1.9.41: the Profile by its object, the albums as inline `AlbumLink` values by `AlbumId`; no answer; the owner waived reads-before-writes for it, `native-remote.md` §9.2) | add-via-service-favourite (now its fallback) |
| **3c — Roon's playlists** (N2d of `native-remote.md` §11) | Playlists made and changed in Rouen are Roon's own, with native mode on | `Playlists::CreatePlaylist`, `::InsertTracks`, `::InsertAlbums`, `::Rename`, `::Delete` (v1.9.42; signatures in `lib/roon-direct/methods.js`; the owner chose one build, each change believed once the official API's playlist list shows it; CreatePlaylist and InsertTracks proven on the owner's server by the copy, 2026-10-21, `native-remote.md` §11.5); read only, the smart-playlist probe's `Playlist::VirtualItemsQuery` and `VirtualPlaylistItemQuery::RetainPage`, `::ReleasePage`, `::Dispose()` (N2e-0, v1.9.50, `native-remote.md` §12.1; the first two captured from Roon's own app), and from v1.9.51 Roon's smart playlists listed, read and played with `Transport::PlayPlaylist` (N2e-1, §12.3) | Rouen's own playlists (now their fallback) |
| **3b — Roon's Listen Later** (N2c of `native-remote.md` §10) | Listen Later is Roon's own list, shared with Roon's apps (decision 3 below, brought forward by the owner on 2026-10-21) | `Library::GetListenLater(Profile, IList<string>, ResultCallback<DataList<ListenLaterItem>>)` (N2c-0, v1.9.36, read-only probe; proven on the owner's server in v1.9.37); `Library::SetListenLaterState(Sooid, IEnumerable<AlbumBase>, ListenLaterState, ResultCallback)` (N2c-2, v1.9.45: FavoriteOrBan's album form, Pending 1 to add, None 0 to remove; the owner chose one build, each change believed once `GetListenLater` shows it, `native-remote.md` §10.4) | Rouen's own Listen Later |
| **3d — album credits** (`album-credits.md` §2.1, v1.9.70-t1) | An album's credits as Roon shows them on its page, read when Rouen's album page asks, beside the files' and MusicBrainz's | `Library::GetMultiAlbumEditInfo` (proven by `catalogue.md` t3, run by t4) for the album's own `Credits`, and `Library::GetTrackEditInfo(AlbumBase, ResultCallback<IList<TrackEditInfo>>)` for each track's: read only, never run upstream nor captured, its argument and answer the design's reading until the owner's server proves them (`/api/debug/album-credits`) | — (the files' tags and MusicBrainz stand beside it, and alone when it gives nothing) |
| **3e — track times** (`native-remote.md` §16.6, v1.9.70-t14) | Each track's length on the album page, read when the page asks | `Library::GetAlbumTrackLites(AlbumBase)`: read only, proven on the owner's server by the reads probe (2026-10-28) | — (Roon's public API gives none) |
| **N7-0 — the reads full native mode rests on** (`native-remote.md` §16.4, v1.9.70-t3) | Each read once, by hand (`/api/debug/roon-native-reads?run=1`), answers given whole, so the builds of §16.3 are written against what the server sends | `Queue::GetItems`; `Library::GetAlbum(AlbumBase)`, `GetAlbumTrackLites(AlbumBase)`, `GetPerformer(PerformerBase)`, `GetToplevelGenres(GetGenreParameters)`, `GetAllTagLites(Profile)`: read only, never run upstream nor by Rouen | — (a probe) |
| **Plays on / Appears on** (`plays-on.md`, v2.0.3-t1 to -t3) | The library records that credit an artist, by credit kind: a probe run by hand (`/api/debug/roon-plays-on?run=1`), then the artist page's "Appears on" | none new: `VirtualAlbumQuery` with the four `Require…` performer lists (LengthPrefixed, as `RequireLocations`), its paging and Dispose, and `GetAlbum` — run on the owner's server by the probe (v2.0.3-t2) | read only |
| **Recently added from Roon** (`recently-added.md`, 2.0.6-t5) | Roon's own date added for the Recently added sort (the owner, 2026-11-23); first a probe run by hand (`/api/debug/roon-added?run=1`, §3) | none new: `VirtualAlbumQuery` with an `Ordering` {`ImportDate`, a `Direction`} in its criteria (the `AlbumQueryOrdering` a smart playlist's Focus carries, §12.15 of `native-remote.md`), its paging and Dispose — run on the owner's server three times (§3.1–3.3) | read only |
| **Roon's album review** (`native-remote.md` §16.8, 2.0.9) | An album's review as Roon shows it, on the album view; first a probe run by hand (`/api/debug/roon-review?run=1&title=&artist=`), then Roon's own read, found in Roon Server 2.75's code (`AlbumPage.cs`) | `Library::GetLocalizedEntityText(Sooid?, long, string, IList<string>, ResultCallback<LocalizedDescriptionContainer>)`, new: Roon's own mobile album page's call, its string as `Roon.Broker.Api.Remote.dll` names it and its arguments as its client proxy writes them (pinned byte for byte), not yet run by Rouen; with `GetAlbum` (proven) for its two ids | read only |
| **Suggestions from Roon** (`roon-suggestions.md`, 2.0.6-t17) | Smart Picks and the share card's suggestions from Roon alone: its `SeeAlso`, its similar artists (`SimilarTo`), and its own search (the owner, 2026-11-24: "they must come from Roon and not Qobuz or other means"); first a probe run by hand (`/api/debug/roon-suggest?run=1`, §4) | none new: `GetAlbum`, `GetPerformer` (also on a performer `SimilarTo` names, not yet tried), `UnifiedSearch` and its `Dispose` | read only |
| **Dates from Roon** (`recently-added.md` §4–5, 2.0.6-t15) | Each album's `ImportDate` (Recently added, Added in the last) and `OriginalReleaseDate` / `ReleaseDate` (the album screen, the share card, the Release date sort, Decade) from the library read Rouen already makes; outside services only fill the gaps (§1, the owner, 2026-11-24) | none: the members the library read's `AlbumLite` already carries, their forms proven on the owner's server (§3.3) | read only |
| **Playlist artists** (`playlist-artists.md`, v2.0.3-t4) | Each track's own artist in an ordinary Roon playlist, for its page, and a probe beside the official API's line (`/api/debug/roon-playlist-artists?run=1`) | none new: `Playlist::VirtualItemsQuery`, its paging and Dispose, as proven for smart playlists (§12.2) — not yet run on an ordinary playlist on the owner's server | read only |
| **An album's versions** (`album-versions.md`, v2.0.3-t16) | The album view's Versions: the library's copies, its other releases and the streaming ones, each opened as an album page of its own (2.1.2-t11), played whole or a track of it; and a probe run by hand of what makes one the default one (`/api/debug/roon-album-versions?run=1`, §5) | `Transport::PlayAlbum(Zone, Sooid, PlayParameters, AlbumBase, bool favoritesonly, bool includehidden, ResultCallback<PlayFeedback>)`, new: upstream's generated client's, heard playing upstream; its arguments read as `PlayPlaylist`'s (proven, §12.4), not yet run by Rouen. The read is `GetAlbum` (proven), on a version's own `AlbumLite` for its page (2.1.2-t11), whose track plays are `PlayTrack` and radio `PlaySwim` (both proven); a version's sheet read its tracks with `GetAlbumTrackLitesIncludingHidden(AlbumBase)` until then (2.0.3-t21: the catalogue's twin of the proven `GetAlbumTrackLites`, its argument and answer read as the twin's, a duplicate's hidden tracks included; refused, the plain read is asked), the probe `GetMultiAlbumEditInfo` (proven). The write that makes a version the default one (`Library::Edit`, an `AlbumEdit`'s `DuplicateOf`) is not on the allowlist: designed from the probe's run, tried once by hand first (`album-versions.md` §6) | — (the official API carries no versions) |
| **A playlist's items moved and removed** (`playlist-edit.md`, 2.0.4-t12) | Reorder and remove a Roon playlist's tracks; first a probe run by hand (`/api/debug/roon-playlist-edit?run=1`, §3) on a playlist it makes and deletes | `Playlists::MoveItems(Playlist, IEnumerable<PlaylistItem>, InsertionPoint, PlaylistItem, ResultCallback)` and `Playlists::RemoveItems(Playlist, IEnumerable<PlaylistItem>)`, the catalogue's; **proven** by the probe on the owner's server (2026-11-10: moved as asked by the same item ids, removed, §3.1), and used from 2.0.4-t13 by the page's edit mode (§4), each change read back before it is believed. Their arguments read as `InsertTracks`'s, the items `VirtualItemsQuery`'s. Around the probe's only proven calls: `CreatePlaylist`, `InsertAlbums`, `Delete` | — (the official API can't change a playlist) |
| **A queue's tracks moved and removed** (`queue-select.md`, 2.0.9-t10) | Several of the queue's tracks chosen at once, then removed or moved (the owner, 2026-12-11); first a probe run by hand (`/api/debug/roon-queue-edit?run=1`, §2) that moves the queue's last track and back, and removes it only with `&remove=1` | `Queue::MoveItems(IEnumerable<TransportItem>, InsertionPoint, TransportItem, ResultCallback)` and `Queue::RemoveItems(IEnumerable<TransportItem>)`, the catalogue's. Both **proven** by the probe on the owner's server (2026-12-12, `queue-select.md` §2.1): `MoveItems` on a 336-item and a 69-item queue, both moves answered Success and read back as asked, the queue left as it was; `RemoveItems` on the 69-item one, the last track gone when read back (68 items). Their arguments read as the playlist's proven pair without the playlist, sent to the zone's `Queue` object. The read is `Queue::GetItems` (proven, §16.5 of `native-remote.md`), refused on a queue over 4,000 items (1,000 until 2.1.2-t6) | — (the official API can't change a queue) |
| **Covers from the server** (`native-remote.md` §18.2, 2.0.9) | Every cover by the server's own key, from its own web server, as its apps fetch them; the official image service the fallback | none: an HTTP GET of `/mobile/1/api/image/<key>.<size>.jpg` on the server's web server (`Server.ev_http_get_image`, read from the decompiled server), no call on the native link | read only |
| **Zone state from the server's own zones** (`native-remote.md` §18.3, 2.0.9) | The zone list, now playing, state, position, volume, mute, the allowed controls and play settings, said in the official zone shape as the server's own `ZoneToJson` builds it; the official feed beside it for what the server's can't say, and alone without the connection | none: members of the `Transport`, `Zone`, `Endpoint`, `Queue`, `TransportItem`, `TransportTrack`, `TrackLite`, `AlbumLite`, `PerformerLite` and `Image` objects the connection already holds | read only |
| **Focus from Roon's Focus** (`shelf-focus.md` §4, 2.0.10-t3) | The Shelf's Format, Quality and Channels and the Library Focus's Format, Sample rate, Bit depth and Channels, each album under every value its tracks hold, as Roon's Focus counts them; read in the background after a library read | `Library::GetAlbumQueryInfo(Sooid, AlbumQueryCriteria, ResultCallback<AlbumQueryInfo>)` and `AlbumQueryInfo::Dispose()`, until now the labels probe's alone (`labels.md` §6, through `focusProbe()`), now on the general allowlist; its four histograms read from the lists it pushes. `VirtualAlbumQuery` (proven) with one of `RequireFileFormats`, `RequireSampleRates`, `RequireBitsPerSample` (each sent and read back by a smart playlist's make, `native-remote.md` §12.15) or `RequireChannelLayout` (never sent before), its paging and Dispose. **Each facet believed only when every value's query count equals its histogram count** (§4.1 point 3 there), else each album keeps its `AlbumFormat`'s one value | read only |
| **Playing an album** (`native-remote.md` §19.4, 2.0.10-t4) | Play Now, Add Next, Queue and Shuffle of a library album, the server's own album played (a duplicate as itself); the official browse the way back when the call can't be sent or is refused | `Transport::PlayAlbum` (proven, §12.3) with `PlayParameters.Priority` Next 3 or Queue 4, never sent before (the adapter's form: an enum as an integer); Now 0 is the default, left out | a play: the zone's queue changes |
| **Album pages** (`native-remote.md` §19.5, 2.0.10-t5) | A library album's page from the server's own album (its shown tracks, their artists, its discs), and a track's Play Now, Add Next and Queue; the official browse the way back when it can't be read or the play can't be sent | `Library::GetAlbum` (proven, §16.6); `Transport::PlayTrack(Zone, Sooid, PlayParameters, TrackBase)` (method 89, never sent: the proxy's form, `PlayAlbum`'s without its two flags) | a track play: the zone's queue changes |
| **Hidden albums shown** (`native-remote.md` §19.6, 2.0.10-t6) | The library and its Focus as Roon's "Show hidden" has them: hidden albums (duplicates, and albums hidden by hand) listed as their own tiles, and every track on an album page | none new: `IncludeHidden` (`AlbumQueryCriteria`, the stock schema's member, never sent before) in the library read's `VirtualAlbumQuery` and the Focus's `GetAlbumQueryInfo` and per-value `VirtualAlbumQuery`; track lengths read with `GetAlbumTrackLitesIncludingHidden` first (on the allowlist since 2.0.3-t21), the plain read when refused | read only |
| **The queue** (`native-remote.md` §19.7, 2.0.10-t8) | The Queue tab's list, the waveform's and the zone dump's peek at the next tracks, and play from here, from the server's own queue, each item said as the official API's `MakeQueueItem` says it; the official API the way back when the queue is over 4,000 items (1,000 until 2.1.2-t6), an item is not whole in time, or the call can't be sent | `Queue::GetItems` (proven, §16.5); `Queue::PlayFromHere(long)` (method 174, never sent: the proxy's form, the item's `TransportItemId` as a long; the official API's own `play_from_here` calls it on the server) | play from here: the zone plays from that item |
| **Devices** (`native-remote.md` §19.8, 2.0.10-t9) | Grouping and ungrouping, transfer (and the phone's handover), pause all, mute all, a device's standby and its toggle, and the convenience switch, each as the official API's own handler calls it; the official API the way back when not sent, refused, or (pause all, mute all, standby) not seen | `Transport::LinkEndpoints(Zone, IEnumerable<Endpoint>, cb)`, `UnlinkEndpoints(IEnumerable<Endpoint>, cb)`, `Transfer(Zone, Zone, cb)`, `PauseZones()`; `Endpoint::Standby()`, `ConvenienceSwitch(cb)`; `SourceControl::Standby()`, `ToggleStandby()`, `ConvenienceSwitch(cb)`: TypeDirectory's strings, the proxies' forms, none sent before. `Endpoint::SetMute(bool)` (proven, §14.3) on each available output for mute all | a device's power and grouping; never its configuration |
| **Genres and tags** (`native-remote.md` §19.9, 2.0.10-t10) | The filter sheet's Genre and Tag lists, the Library Focus's Tag (2.1.1-t20, `shelf-focus.md` §4.4), Home's genre buttons and the walls they open, from the server's own albums: an album in a genre when one of its genres is it or under it (the server's `LibraryAlbumMatcher`), in a tag its own tags name; the official browse the way back when not read | none: `AlbumLite::GenreObjects` and `GenreLite::Parent` (read since v1.9.70-t7 and 2.0.9), and `AlbumLite::Tags`, a `DataList<TagLite>` the library read is already sent, now read with its album | read only |
| **Playing a playlist** (`native-remote.md` §19.10, 2.0.10-t11) | A whole Roon playlist's Play Now, Shuffle, Add Next and Queue, the playlist at its place with its name, else the one of that name (§19.11), played by the server itself; the official browse the way back when the call can't be sent or is refused | `Transport::PlayPlaylist` (proven for smart playlists, §12.4) with no item, and `PlayParameters.Priority` Next 3 or Queue 4 as §19.4 sends it to `PlayAlbum`; Now 0 is the default, left out | a play: the zone's queue changes |
| **Playlist pages** (`native-remote.md` §19.11, 2.0.10-t12) | The playlist list, a playlist's page (each row's title, artists and cover as the server's own browse makes them), and its tracks' Play Now, Add Next and Queue and a run in the order shown; the official browse the way back when the list or the page can't be read whole, or the play can't be sent | none new: `Playlist::VirtualItemsQuery` (proven, §12.2) read page by page, `Transport::PlayTrack` (§19.5) | a track play: the zone's queue changes |
| **TIDAL and Qobuz levels** (`native-remote.md` §19.12, 2.0.10-t13) | A service's menus and lists (albums, playlists, tracks, artists, moods, genres) as the server's own browse makes them; an item of a list, a search and every play stay the official browse's; the official browse the way back when a list can't be read whole | 33 new reads, none sent before: `Tidal::Get…` (17) and `Qobuz::Get…` (16), `streaming-sig.js`, each believed when the owner's levels show as before | none: reads only |
| **TIDAL and Qobuz album pages** (`native-remote.md` §19.13, 2.0.10-t14) | An album opened from a TIDAL or Qobuz list: its Play Album menu and its tracks, each line as the server's own browse makes it; the official page the way back when it can't be read whole, and every play stays the official browse's | none new: `Library::GetAlbum` (proven, §16.6), with the list's album object | none: reads only |
| **TIDAL and Qobuz artist pages** (`native-remote.md` §19.14, 2.0.10-t15) | An artist opened from a TIDAL or Qobuz list of artists: its Play Artist menu and its albums, as the server's own browse makes them, and an album opened from it (§19.13); the official page the way back when it can't be read whole, and Shuffle, Start Radio and every play stay the official browse's (plays: §19.17, §19.23) | 2 new reads, never sent before: `Tidal::GetPerformerMainAlbumLites(long, cb)` and `Qobuz::GetPerformerMainAlbumLites(long, cb)`, the artist's `PerformerId`, each believed when the owner's artist pages show as before | none: reads only |
| **TIDAL and Qobuz playlist pages** (`native-remote.md` §19.15, 2.0.10-t16) | A playlist opened from a TIDAL or Qobuz list: its Play Playlist menu and its tracks, each line as the server's own browse makes it; the official page the way back when it can't be read whole, and every play stays the official browse's | none new: `Playlist::VirtualItemsQuery` (proven, §12.2), with the list's playlist object | none: reads only |
| **TIDAL's moods and genres** (`native-remote.md` §19.16, 2.0.10-t17) | A TIDAL mood's playlists, a genre's menu and its New Playlists, New Albums and New Tracks, as the server's own browse makes them, and an album or a playlist opened from them (§19.13, §19.15); the official level the way back when one can't be read whole, and every play stays the official browse's | 4 new reads, never sent before: `Tidal::GetMoodPlaylists(TidalMood, int, int, cb)`, `GetGenrePlaylists`, `GetGenreAlbums`, `GetGenreTracks(TidalGenre, int, int, cb)`, the mood or genre object by reference, each believed when the owner's levels show as before | none: reads only |
| **TIDAL's and Qobuz's plays** (`native-remote.md` §19.17, 2.0.10-t18) | An album's or a playlist's page's Play Now, Add Next, Queue (and a playlist's Shuffle), and a track's Play Now, Add Next, Queue, sent on the very object shown; Play From Here and a search stay the official browse's (Start Radio and an artist's Shuffle: §19.23's since 2.0.10-t24), as does any play not sent | none new: `Transport::PlayAlbum`, `PlayTrack`, `PlayPlaylist` (proven, §19.4, §19.5, §19.10), with the TIDAL or Qobuz object | plays only, as the server's own menus send them |
| **Roon's search on the streaming screen** (`native-remote.md` §19.18, 2.0.10-t19) | The search's level (top hit, then its lists with "N Results") and its Artists, Albums, Playlists and Tracks lists, as the server's own browse makes them; the result kept a minute and let go by Dispose; anything opened from a list, Composers, Tags, Works and every play stay the official browse's | none new: `Library::UnifiedSearch` with `MaxCount` 50 and `UnifiedSearchResults::Dispose` (proven, §9.1) | none: reads only |
| **What Roon's search opens and plays** (`native-remote.md` §19.19, 2.0.10-t20) | An album of the search's top hit or Albums list: its versions, one alone entered; a version's page; its plays and its tracks', and a track of the top hit or the Tracks list played; an artist's or a playlist's page and every other play stay the official browse's | none new: `Library::GetAlbum` (§16.6), `Transport::PlayAlbum` and `Transport::PlayTrack` (§19.17) | the plays only (Play Now, Add Next, Queue), as §19.17 |
| **A box set's disc's own review** (`box-sets.md` §4.1, 2.1.2-t17) | The review of the album a disc is: the library's album of the disc's title and the box's artist, else the first exact match among a search's top albums and Albums list, the search held while read and then let go; the box's review when none is found | none new: `Library::UnifiedSearch` and its `Dispose` (§9.1), `Library::GetAlbum` on the search's album, sent as `native-remote.md` §19.13's, `Library::GetLocalizedEntityText` (`native-remote.md` §16.8) | none: reads only |
| **A playlist opened from Roon's search** (`native-remote.md` §19.20, 2.0.10-t21) | Its page (Play Playlist and its items) and its plays, as a service playlist's (§19.15, §19.17); an artist's page from the search is §19.22's | none new: `Playlist::VirtualItemsQuery` (§12.2), `Transport::PlayPlaylist` and `PlayTrack` (§19.17) | the plays only, as §19.17 |
| **An artist's page opened from Roon's search** (`native-remote.md` §19.22, 2.0.10-t23) | Its albums by `Library::VirtualAlbumQuery` (`RequireMainPerformers` and the `Title` order, as `LoadArtist`), named from the library read; an album opened from it and its plays as §19.19 | the order beside a performer: believed (§19.22) | the plays only, as §19.17 |
| **Finding the server** (`native-remote.md` §19.21, 2.0.10-t22) | The server's address and id without the pairing: SOOD's query for Roon Core's service id (UDP 9003: multicast, each interface's broadcast, `ROON_CORE_IP`), its answer's `unique_id` as the `core_id`; the pairing's while paired, else the last read, else the first found | none: SOOD is discovery, not a method of the server | none |
| **Start Radio and Play Artist** (`native-remote.md` §19.23, 2.0.10-t24) | An album's and a playlist's Start Radio (the library's, TIDAL's and Qobuz's, and the search's) and an artist's Shuffle and Start Radio (a TIDAL or Qobuz artist's page, an artist from the search), on the object the play beside it goes by, as the server's own browse sends them; a track's Start Radio, and anything not held as those plays ask, stay the official browse's | 1 new, never sent before: `Transport::PlaySwim(Zone, Sooid, SwimParameters, ResultCallback<PlayFeedback>)` with an inline `SwimParameters` (`Albums`, `Playlists` or `Performers`, `LimitToSeed`, `PreplayTrackFromSeed`), believed when the owner's radios and an artist's Shuffle start as Roon's own | plays only, as the server's own menus send them |
| **Which services the server offers** (`native-remote.md` §19.31, 2.0.10-t39) | Whether the menu shows TIDAL and Qobuz, as the server's own browse root lists them (`Universe.cs`: while each one's `IsLoggedIn`), with or without the extension | none: the `LoginStatus` member of the `Tidal` and `Qobuz` objects the `Broker` names, as the connection already holds them (LoginSucceeded, 4, offered); the `Username` member never read | read only |
| **A suggestion's album** (`native-remote.md` §19.32, 2.0.10-t40) | A suggestion not in the library (and any place of the whole library that holds nothing, by the album's name): its album view, its plays and its tracks' through §19.19's search, the album chosen as the official way's search chooses it; the library's own album first when it holds it; anything not sent, the official way | none new: §19.18's and §19.19's | the plays only, as §19.19 |
| **4 — retire workarounds** | Service sign-ins and the `/music` mount become optional extras for what Roon cannot provide (§5), or go | — | — |

### Module layout (all under the 500-line gate, `// @ts-check`)

```
lib/roon-direct/                      as built for stage 0 (v1.9.11)
  wire.js, frame.js                  wire format: flex integers, reader, writer, frames
  connection.js                      socket, handshake, graceful close
  remoting.js                        calls, method/type declarations, pings, the budget
  objects.js                         the pushed object graph (capped in size)
  schemas.js                         the by-value structs sent, member for member
  methods.js                         the §4 allowlist, typed by hand, and the guard that refuses the rest
  brokerid.js                        broker-id candidates from the core_id
  probe.js, route.js                 stage 0
  locations.js                       stage 0's Locations probe (v1.9.13), and its album pages (v1.9.16)
  paging.js                          a query's pages, retained, gathered, released (tracks and albums, v1.9.16)
  albumsource.js                     what the album pages say: against the tracks, and ContentSource (v1.9.16)
  session.js                         one connection: handshake, root service, graph (shared, v1.9.18)
  albums.js                          stage 1: the whole album list read (v1.9.18)
  source.js                          stage 1: matching Rouen's albums to Roon's, by title and artist (v1.9.18)
  stage1.js                          stage 1: the switch, the reads, the check after an update (v1.9.18)
  LICENSE                            the upstream's MIT notice
```

Ported, not depended on: upstream is not on npm, TypeScript, and changes under us. Each ported file
names its upstream path and commit (8b67208); `lib/roon-direct/LICENSE` carries the MIT notice.
`source.js` and the start/stop/fallback module (`stage1.js`) came with stage 1. The one change to the captured
ConnectRequest: its client name ("HQ-00452", the machine it was captured on) is "RouenApp", the
same length, so no length byte in the template moves.

## 5. What Roon cannot provide

Roon never gives an extension — public or internal API — the audio. So:

- **Waveforms** need the samples: local files through `/music`, streaming through the service's own
  signed URLs (the Qobuz/TIDAL sign-ins). Retire both and waveforms go.
- **File-tag dates and labels** come from the `/music` walk today. Roon's album objects may carry
  both; unverified until stage 0/1. **Dates: verified and moved** (2.0.6-t15): Roon's album carries its release
  dates and its date added, and they are Rouen's first source (`recently-added.md` §3.3–5); file tags and the
  outside services fill only what Roon leaves out.

## 6. Testing

- Wire format: round-trip tests against upstream's captured fixtures (`captured_signatures.json`,
  `search-collections.json`), copied with attribution.
- `source.js`: pure, fixture-driven, including the reported 2 + 6 library.
- Handle lifetime: a fake Core that records every handle opened and fails the test if one is
  still open at teardown.
- Each test broken on purpose once (`dev/quality.md`).
- **The fake is not evidence.** Stage 0 on the owner's Core is the authority; nothing ships as
  "works" from the fake alone.

## 7. Security

Rouen gains the ability to change the user's Roon library. That raised the stakes on the gap
then noted in `dev/quality.md` ("Security"): anyone who could reach port 3399 could drive Rouen.
**The login lands before stage 2** (the first write) — optional as first written. *Kept by the owner on 2026-10-14
as the native remote widens to writes: the login comes first (`dev/design/native-remote.md` §1.6,
`dev/design/login.md`) — since v1.9.26 a mandatory account guarding all of Rouen.*

## 8. Decisions (owner, 2026-10-12)

1. **Waveforms stay.** The `/music` path and the Qobuz/TIDAL sign-ins are kept, as optional extras,
   for waveforms only. Once Roon direct is on and working, nothing else reads them for library data.
   - **Confirmed and carried out (owner, 2026-11-02):** "Services from tidal and Qobuz logins are still showing in
     the app. You must remove these and their code"; asked, the owner kept the sign-ins for waveforms only, and
     Smart Picks (built on them) goes, to be rebuilt on Roon's search and Add to library. In order, one build each:
     (1) v1.9.72-t76, the Services page goes and the two sign-ins sit under Settings → Audio Devices → Waveform
     ("Qobuz waveforms", "TIDAL waveforms"); (2) v1.9.72-t77, Rouen's own Qobuz/TIDAL browsers, catalogue and search; (3) Smart
     Picks; (4) the service favourites (Add to library's fallback, the favourites harvest and what reads it, the
     services' artist bios); (5) what is left (stored keys not used by waveforms, backup, debug fields). Browsing
     TIDAL and Qobuz through Roon (the side menu, `public/streaming.js`, `lib/roon-direct/`) is Roon's and stays.
2. **Stage 0 probe:** explained to the owner; to run on the owner's Core when built.
3. **Listen Later moves to Roon's own** (`SetListenLaterState` / `GetListenLater`) once the write path
   is approved — a stage of its own after stage 2.
4. **Profile picker.** Favourites, Listen Later and add-to-library act for the Roon profile chosen in
   Settings → Roon; the list comes from the Core. Since 2.0.7-t4, a Rouen profile linked to another of the Core's
   profiles does those three as that one on its devices (`profiles.md` §5, §11 P2).
5. **Opt-in, always.** Roon direct is off until the user turns it on. Both versions are recorded when
   the user opts in. **Changed on 2026-10-14 (the owner, as Rouen moves towards a native Roon UI):**
   after any update — a new Rouen version, a new Roon Core version, or another Core — it no longer
   turns itself off. It runs a read-only check first; until that passes nothing read before the
   update is used. Passed: it stays on and the new versions are recorded. Failed: it turns off and
   says why (6). A write (stage 2 on) stays off until the check has passed. (Before: any update
   turned it off until the user turned it on again.)
6. **Auto-revert.** If Roon direct fails (handshake, decode, timeout, a call the Core rejects), Rouen
   switches it off by itself and goes back to today's behaviour, and says so in Settings → Roon.

## 9. Still open

1. **How stage 1 reads an album's source** (from v1.9.11; for the owner once stage 0 has run). The
   source criteria exist on tracks only, so either (a) every source's track query is paged and each
   track's album collected — exact, but a library of 13,000 albums is some 150,000 tracks to page
   at every sync — or (b) `AlbumQueryCriteria::RequireLocations` is used, if the Locations the
   Core reports (stage 0 lists them) include TIDAL and Qobuz as locations. Stage 0's answer says
   which is possible; the choice is the owner's.

   **What stage 0 found (v1.9.12, the owner's Core, 2026-10-13).** The broker id was the core_id in
   .NET order, accepted first time. Library: 25 albums, 382 tracks. Per source, from tracks: local
   19 albums / 226 tracks, TIDAL 6 / 156; Qobuz's query returned a query id but no Count was ever read (whether its
   object arrived was not recorded; a 0 sent sparsely, as no member at all, is the likely story,
   not proven). Every page released, every query
   disposed. The Locations, as category/type: TIDAL 400/406, TIDAL Library 400/406, QOBUZ 400/407,
   Iron & Wine 100/104 (226 files), Internet Media 500/501, Metadata Service 500/502, Offline
   500/503. So TIDAL and Qobuz ARE Locations, and (b) may be possible.

   **The Locations probe (v1.9.13) tests (b) before stage 1 relies on it.** What it cannot know in
   advance is how the Core reads an `IList<Location>` inside the criteria struct: Rouen had not sent one, and the upstream has not.
   It is sent the way the one list encoding run live on this protocol was (upstream, `Library::Edit`):
   the member declared LengthPrefixed (24), its value flexInt(length) + flexInt(count) + the
   elements, each in its element type's own encoding — for a by-reference object such as a Location,
   its object id alone, as in the official client's captured collection arguments. The upstream's generated
   schema says 23 for every list member, but its own notes call that an unchecked default; this is
   the one property type `schemas.js` changes. A misread criterion has three
   faces, none of which may pass as a filter: every Location counts the whole library ("ignored"),
   every Location counts 0, or one counts more than the library ("misread"). So the verdict is
   "filtered" only when two Counts the Core sent as numbers differ and one of them lies strictly
   between 0 and the control's. A query object with no Count member is read as 0 after a grace of
   3 s and marked inferred; an inferred 0 is never evidence for "filtered" (a late Count reads as
   one). A Count that is there but is not a count, or no query object at all, is an error. Without
   a control nothing is judged, so a failed control asks about no Location. One limitation: the
   control is declared with the same AlbumQueryCriteria type, so a Core that refused the type
   itself would fail the control too, and the run could not tell that from album queries failing.
   The recommendation to the owner: consider (b) only on a "filtered" verdict whose counts agree with
   the track-derived ones above. The choice stays the owner's.

   **What the Locations probe found (v1.9.13, the owner's Core, 2026-10-13): "filtered".** Control
   25; Iron & Wine 19, TIDAL Library 6, every other Location 0 — exactly the track-derived 19 local
   and 6 TIDAL, and 19 + 6 = 25. The library's TIDAL albums are under "TIDAL Library", not "TIDAL",
   so a Location is read by its category and type, never its name. Every Location that certainly
   holds nothing (Internet Media, Metadata Service, Offline) also came with no Count member at all:
   the Core sends a Count of 0 by leaving it out, which explains v1.9.12's Qobuz. 11 queries opened
   and disposed, 5 pages retained and released, 26 s.

   **A correction, and what it does not show.** v1.9.13 wrote here and in `schemas.js` that
   `RequireLocations` declared as the generated 23 rather than 24 "would be misread". That was never
   shown. deep-roon-mcp (below) ships the same bytes at 23 — its `structArg` refuses any other — but
   nothing in it shows its storage filter was checked against a Core either. So: 24 ran on the
   owner's Core and is kept; whether 23 would also filter is not known.

   **A second source: deep-roon-mcp** (René Bouwmeester, Apache-2.0, 0.4.5 at aeea5e9, built on the
   same upstream; facts only, no code taken). It reads an album's source from its `ContentSource`, a
   MediaSource (the catalogue's enum: Local 1, Tidal 128, Qobuz 256, among others), and notes that
   the plain `Source` says Local for a streaming album in the library (its measurement, 12 Oct
   2026). If `ContentSource` holds on the owner's Core, stage 1 could take an album's source from
   the album itself: (c). It reads a page's items as its rows (`VirtualQueryElement<…>`, `Data`)
   and waits for their fields, which come after them. It also reads the Focus panel
   (`Library::GetAlbumQueryInfo`), whose `Locations` histogram gives every Location's album count in
   one call; not on the allowlist, and not needed while (b)'s per-Location count is one call each.
   Since `labels.md` §6 (L3), its Labels histogram is read by a probe run by hand, and allowed for that
   route only.

   **The owner's choice (2026-10-13): probe the album pages first.** v1.9.16 pages each source's
   Locations and answers both: whether the albums paged by Location ARE the albums of that source's
   tracks (by object id, one session: `pagesVerdict` — "same", "differ", or "unknown", with the
   sources not compared named), and whether each album's `ContentSource` names its Location's source
   (`contentSourceVerdict` — "agrees"; "incomplete" when the rest carry none; "disagrees" only when
   one names another source; "absent"). The rules, each from the review of its first draft:
   - a page's items are its rows' `Data`, and only those: any album the Core pushes while the query
     is open is counted in `via`, never taken for an item (an earlier Location's late push would
     pass for this one's);
   - a page is whole only when each album's Title has arrived; an album whose fields never come is
     left out of the ContentSource verdict and said so;
   - a source is compared only when every one of its Locations that holds albums was read whole
     (exactly its Count) and its tracks were read whole; otherwise it is "not compared", with why. A
     source with no tracks is a whole, empty set. Every source either side found is compared, so
     albums only the tracks found are a difference, not hidden;
   - where there is nothing to compare with, one page is read, as a sample of `ContentSource`;
   - a page that comes short ends that Location's reading; 60 album pages in all, at most;
   - a Count already read stands whatever its Location's paging does.

   Stage 1's method — (b), or (c) — is chosen on that run, by the owner.

   **What the album pages found (v1.9.16, the owner's Core, 2026-10-13).** The library had grown to
   13,013 albums: the owner's Qobuz library (Location "qobuz Library", type 407) holds 12,944.
   Iron & Wine 19 + TIDAL Library 5 + qobuz Library 12,944 = 12,968, the unfiltered control's Count
   and Rouen's own album count alike. TIDAL: "same" — its 5 albums by Location are its tracks' 5.
   Local: the 19 albums by Location are the 19 its tracks named, title for title, but were not
   compared, as 225 of its 226 tracks were seen. `ContentSource` agreed for all 24 albums paged
   (19 Local = 1, 5 TIDAL = 128); the plain `Source` said 1 for the TIDAL albums too, so it cannot
   tell a source. Pages came as rows alone (`albumsPushed` 0): those albums had been pushed by the
   track pages before. Not known: Qobuz — over the 2,000 a probe compares, its Location was not
   paged at all — and whether an album not pushed before arrives with its fields.

   **The owner's choice (2026-10-13): stage 1 is the source, for Focus's counts and the tiles'
   source icons** (Home and the grid screens) — "the rest we will bring in slowly". v1.9.17 reads one
   page of a Location over the limit, so the qobuz Library's albums show what they say, and reports
   each paged album's cover key and title for the matching.

   **What the sample page found (v1.9.17, the owner's Core, 2026-10-13).** The qobuz Library's first
   page, 100 albums: `ContentSource` 256 (Qobuz) on all 100, their Title arrived for all 100, and 99
   of them were pushed during that page — not seen earlier in the session — with their fields. So an
   album not pushed before arrives whole. `contentSourceVerdict`: agrees, all 124 albums paged (19
   Local = 1, 5 TIDAL = 128, 100 Qobuz = 256); the plain `Source` said 1 for every one. Local and
   TIDAL again "same" by Location and by tracks. Every album carried a cover key (124 of 124, none
   unresolved); the keys are short ids such as `obaaaaaa` and `vrvnaaaa`. Whether they equal the
   public API's `image_key` is not shown, and stage 1 does not depend on it (§10.3). 12 queries
   opened and disposed, 8 pages retained and released, 16.8 s. Not explained: the Core's Library
   total says 13,013 albums, the album query with no criterion 12,968 (Rouen's own count too).

   So §10 proposes option (c) for stage 1: an album's source is its own `ContentSource`. The choice
   is the owner's.

New questions go here before the code that depends on them.

## 10. Stage 1 — the source, from Roon (proposed 2026-10-13; OK'd 2026-10-14; built in v1.9.18)

The owner's answers to §10.6 are recorded there.

### 10.1 What the user sees

With Roon direct on and its last read whole, every album Rouen can match to an album the Core
lists takes that album's source (Local, Qobuz or TIDAL), and that one answer drives both:
- **Focus → Source**: "Local albums", "Qobuz" and "TIDAL" are counted from it (`libFacetDefs`);
- **the source icon on tiles**: Home's rows, the Library grid, and every other grid that draws one
  (`withSource`, read by the client's `sourceBadge`). An album whose source Roon gave is badged
  even where today's rule would hide every badge as uninformative.

An album not matched keeps today's inference (`albumSource`), unchanged — never a guess presented
as Roon's answer. Off, Rouen behaves exactly as without stage 1.

### 10.2 The read

- One short connection per read, closed gracefully (§3: no connection is kept open). *Since
  v1.9.21 every read runs on the native remote's one connection, kept open
  (`dev/design/native-remote.md` §4).*
- One `VirtualAlbumQuery` with no criterion (stage 0's control), paged through its whole Count,
  100 albums a page (about 130 pages for 12,968 albums) with `paging.js`: each page retained, its
  rows' `Data` read once their fields have arrived, released; the query disposed at the end.
- Kept per album: title, artist, `ContentSource`, cover key. Nothing else. Each page's albums are
  dropped from Rouen's own copy of the object graph once read, so its size cap holds over 130 pages.
- When: once after Rouen pairs with the Core, then after each rebuild of Rouen's album index (the
  library changed), and not more often than once every 30 minutes. Estimated one to three minutes
  for this library; each read records its real duration. *Since v1.9.21: also on every new session
  of the kept connection, and at most once a minute (`native-remote.md` §4).*
- The result is saved in the data volume (`data/roon-sources.json`, keyed by the Core's id), so a
  restart shows Roon's sources as soon as Rouen has paired and found nothing updated, rather than
  today's for the minutes the read after pairing takes. Not before pairing (only then is the Core's
  version known), not while a check after an update is due (§10.4), and deleted when Roon direct
  turns off.
- A read is tied to what it was started for: turning Roon direct off or on, or an update found at
  pairing, discards a read already running, and the read asked for meanwhile follows at once.
- A read is whole only if the Count arrived: a Count left out reads as 0 (a sparse 0) only of a
  Library that holds no albums; an album has arrived once its Title, or for an album with an empty
  title its ContentSource, has. Each page's albums and rows are dropped from Rouen's copy of the
  graph once read; covers, which albums may share, are kept.
- A read is whole only when every album of the Count arrived with its fields. Anything less is a
  failure (§10.4); a partial read is never used. *Departed from in 2.0.10-t30 for a library that
  changes while it is read (below).*
- **A library that changes while it is read (2.0.10-t30; the owner, 2026-12-15, importing 2,524
  albums from an SSD: "It should not matter that I am importing music … Roon remote app is full
  working. Rouen is meant to be using the same protocols").** The list is a live query: albums
  added, removed or renamed ahead of the read's place move every later row, so a page repeats the
  last albums of the one before and never brings as many new ones as it holds — the check after
  the update to t28 came short ("11700 of 13822"), native mode was suspended until 04:00, and
  without the extension (t25) no screen had Roon at all. The rule held only while the official API
  was a cheap fallback; alone, a read that fails is no Rouen.
  - A page is done once every row it holds has arrived with its album's fields, whether or not
    each album is new to the read (`paging.js` `rows`); a row an earlier page pushed, pushed again
    (an update), is not one of them. A new row for an album already read is counted (`repeats`);
    the album is kept once, and the row, and the album if pushed again, are let go as the first.
  - A read that doesn't add up (short, a page refused, more or fewer albums than the Count) or
    whose rows came twice counts the library again, on a query of its own opened, disposed and
    let go at once. A count that
    differs, or rows sent twice, say the library changed; a count that does not come says nothing.
  - Read whole as it changed: the list read goes into use, said to have changed (`changed`:
    the count when it began and after, the albums read, the rows sent twice), and the library is
    read again two minutes later, and so on until a read finds it still (`read-timing.js`).
  - Short as it changed (`changing`), or a page refused past the end of a list that shrank: not
    the path failing. Nothing is suspended, set aside or counted as a failure; a list in use stays
    in use, a check after an update stays due, and the library is read again a minute later, for
    as long as it keeps changing (an import of a large library takes hours; the owner: "it should
    not matter").
  - Short, or not adding up, with nothing to say the library changed: the failure it always was.

### 10.3 Matching an album

- By title and artist, through `albumKeys()`, as the rest of Rouen identifies an album: its exact
  key, and only that. A key the Core gives two or more albums of different sources, or an album
  with no `ContentSource` (1, 128 or 256), is not matched.
- **The owner's first run (v1.9.18, 2026-10-14)** matched the sources right, but a handful of Qobuz
  albums kept no Q on the Library screen and fell out of Focus → Qobuz: they were not matched, and
  an album not matched kept Rouen's own inference — which, with no service signed in to Rouen, says
  local by elimination for any album no favourite claims.
- **While Roon direct is in force, Rouen's own inference is not asked (the owner, 2026-10-14).** An
  album not matched has no source — no badge, in no source's Focus count — rather than a guess from
  Rouen's file tags and service favourites; Focus's "every album came from your own files" note is
  not sent either. Off, Rouen is as before. (This changes §10.6's answer 3, which left an album
  not matched to today's inference.)
- **Matching by title alone was proposed and not taken** (v1.9.20; the owner: "I thought Roon
  direct now tells us where it came from"). The pairing between Rouen's albums and the Core's must
  be sure. Why the handful are not matched is read from the list below on the owner's install
  before anything else changes; the cover key (next) is the candidate for a pairing that is.
- The cover key is not used to match yet. Each read reports, of the albums matched, how many also
  have a cover key equal to Rouen's `image_key` (`coverSame`, in `GET /api/roon-direct`): if they
  are the same identity in both lists, it can pair every album exactly.
- Settings → Roon shows the outcome: "Matched 12,961 of 12,968 albums — Local 19 · Qobuz 12,937 ·
  TIDAL 5." and "7 not matched, so shown with no source", with a link to every one not matched,
  why ("not listed", "two sources", "no source"), and the Core's albums of the same title beside
  it (`GET /api/roon-direct/unmatched`, up to 200).

### 10.4 On, off and failure (§8.5, §8.6)

- **Named "Native mode" on the page since v1.9.23 (the owner, 2026-10-14):** the Settings entry and
  the page are "Native mode", the switch "Native mode (experimental)", and the Core is "your server"
  throughout. The page names Roon once, in its notice, to say that native mode is an unofficial
  development and Rouen is not affiliated with Roon Labs. (Code, routes and settings keep their
  `roonDirect` names.)
- **Settings → Roon → "Roon direct (experimental)"**: a page in the Settings list after Services,
  with a switch, off by default, and a status line beneath it: the last read's time and match line,
  the last check after an update, or why it is off.
- **Above the switch, "Read this first" (v1.9.20, the owner's wording, after deep-roon-mcp's README
  with Rouen's names):** unofficial, not made, endorsed or supported by Roon Labs; Roon's internal
  protocol through Arthur Soares' roon-api-reverse-engineering (linked), which Roon Labs allows for
  tinkering with your own system; Brian Luczkiewicz (Roon Labs): "not hardened for 3rd party use",
  can change with any Roon update, misuse can leak memory or compute in the Core; read Arthur's
  Roon Community thread (linked) first; at your own risk, no warranty (Rouen's licence, linked);
  if the Core misbehaves, turn Roon direct off and restart the Core; report problems to Rouen
  (its issues, linked), not to Roon's support; keep port 9332 on your own network; a Roon update
  can break it until Rouen is updated; off, only Roon's official extension API is used.
- Turning it on records Rouen's version and the Core's version (`display_version`, from the public
  API) and starts a read.
- At start, and each time Rouen pairs with a Core: if Rouen's version, the Core's version or the
  Core itself differs from what was recorded, Roon's sources are set aside and a read runs as the
  check (§8.5, as changed on 2026-10-14). Whole: it stays on, the new versions are recorded, and
  Settings says "Checked after Roon Core updated from … to …: passed." Not: it turns off, as below,
  naming the update.
- Any failure — handshake, decode error, a timeout, a call the Core refuses, a read not whole, the
  graph cap reached — turns it off, deletes the saved sources, and says what failed and when. No
  retry; turning it on again tries once more. *Since v1.9.21 (`native-remote.md` §3.3) a failed
  read falls back instead — the official API's list and Rouen's own answers, the saved sources
  deleted, why shown — and the next session or library change reads again; only the check after an
  update still turns it off.* *Since 2.0.10-t30 a read that came short as the library changed under
  it (an import) is neither (§10.2): it is read again a minute later.*
- Stored with the other settings (`savePersistedSettings`): `roonDirect: { on, rouenVersion,
  coreVersion, coreId, offReason, offAt, lastRead, checked }`.
- Turning it on is refused, with why, when Rouen is not paired or does not know the Core's
  address; a Core paired without one turns it off the same way.
- The stage 0 probe (`/api/debug/roon-direct`) stays as it is, whatever the switch says.

### 10.5 How it is built

- One version (v1.9.18 at the time of writing). New modules, each `// @ts-check` and under 500
  lines with its tests: `lib/roon-direct/source.js` (matching; pure), `lib/roon-direct/albums.js`
  (the read), `lib/roon-direct/stage1.js` (on, off, the recorded versions, the check, revert), the routes in
  `lib/roon-direct/route.js`, and `public/roon-settings.js` (the Settings section, built in
  script, loaded before `app.js`; `index.html` is at its baseline). `lib/roon-direct/session.js`
  holds the connection probe.js and albums.js share. `index.js` gets only the hooks: `albumSource`
  and the tile's badge (`albumBadge`) ask stage 1 first, and pairing and index rebuilds tell it.
- The feature move this change owes `index.js` (CLAUDE.md, "Code"): the self-updater's wiring —
  its options, its scheduled check and its three routes — to `lib/update-routes.js`, the first item
  in `dev/quality.md`'s order.
- Tests, against the fake Core and with the read stood in for: a whole library paged and
  matched; a key with two sources; an unmatched album and an unknown `ContentSource` with no
  source (Rouen's inference not asked, v1.9.20); a short page, a refused page, a missing Count and more albums than the Count each a
  failure with every page released; a failure turning it off; the check after a Rouen update, a
  Core update and another Core, passing and failing; a read running when an update is found or the
  switch is flipped; the saved sources deleted when off; a DOM test for the Settings section. Each
  broken on purpose once.
- Before it is pushed: the multi-agent review (`dev/lessons.md`) — private protocol, settings
  persistence, new UI.

### 10.6 The owner's answers (2026-10-14)

1. This design, as a whole: yes, build it.
2. When it reads — after pairing and after each library change, at most every 30 minutes: yes.
3. Matching by title and artist, with an album not matched, or matched to two sources, left to
   today's inference: yes. (Changed by the owner the same day, v1.9.20: while Roon direct is in
   force, an album not matched has no source; §10.3.)

Asked with them, and answered the same day: the goal is now a native Roon UI (§1), so the private
protocol becomes the source wherever proven (§3, `CLAUDE.md`); and after an update Roon direct
checks itself rather than turning off (§8.5).

## 11. Always on (the owner, 2026-11-26; 2.0.6-t21)

> "I also want native mode to be permanently on no toggle switch to turn it off. But I do want fall back to full
> official API if native mode starts to have errors due to roon closing the reverse code path."

And, asked the same day:

1. **When it tries again after failing: "Nightly + on updates".** At the nightly reconnect (04:00), when Rouen or the
   server updates, and when Rouen restarts. In between, everything runs on the official API.
2. **An emergency off: "Container setting only".** No switch in the app. Whoever runs the container can start it with
   `ROUEN_NATIVE=off`, as `ROUEN_RESET_PASSWORD` is set; Rouen Lite reads the same from `"native": "off"` in its
   `settings.json`, for whoever can reach the app's files (adb).
3. **Installs whose owner answered No at the one-time choice (`login.md` §5): "Keep their No".** They were told the
   answer was permanent: native mode stays off for them, as now. Everyone who answered Yes, and every new install,
   has it always on. The setup sheet stops asking the native-mode question; a new install is on.

This replaces §3's "Optional, and off until proven", §8.5's "it turns off and says why", §8.6 and §10.4's switch and
"turns it off", and `native-remote.md` §3.3's "only the check after an update still turns it off".

### 11.1 What the user sees

- **Settings → Native mode** keeps its page, its notice ("Read this first") and its status board. The switch's row
  becomes "Native mode: always on" with its ⓘ, and no switch. Top to bottom (the owner, 2026-12-15; 2.0.10-t36): the
  status board, then "Native mode: always on" with its note and status line, then the notice, last. Until then the
  notice came first, above the status. The status line reads, in turn:
  - in use: the connection, what was matched and the last read, as before;
  - "Checking after an update (…)…" after an update, or "Trying native mode again (…)…" for a try (§11.2);
  - "Not in use since <when>: <why>" and "Rouen is using the official extension API for everything. It tries native
    mode again at 04:00, or when Rouen or your server updates, or when Rouen restarts.";
  - "Off: The container was started with ROUEN_NATIVE=off." (the emergency off).
  - A server whose address Rouen doesn't know is a suspension like any other (it used to turn native mode off), said
    with that why and tried again as below.
- **What Rouen writes by itself, said in plain sight** (2.1.1-t7; a review of what Rouen writes to the server,
  2026-12-15). Under "Native mode: always on", beside its note, a second note: "What Rouen writes to your library by
  itself: Rouen's own Listen later, Dynamic Playlists and playlists move onto your server's own each time Rouen
  connects, and a Dynamic Playlist or playlist again when you save one in Rouen. What has moved leaves Rouen's own list
  and is shown from your server's (a Dynamic Playlist's is kept as a backup). Anything else Rouen changes in your
  library, such as a heart, an add or an edit, waits for you to ask." Hidden while native mode is off by
  `ROUEN_NATIVE=off`, when nothing is written. These three moves are the only writes to the library no tap asks for,
  each tried on its own: Listen later's (`lib/routes/listen-later.js`, `later.js`) on a read of the server's list (the
  Listen later screen, its 5-minute read, the status board), once a connection; the Dynamic Playlists'
  (`lib/routes/smart-playlists.js`, `smart-move.js`) every 5 minutes and on a save, once a connection and again after a
  save; Rouen's own playlists' (`lib/playlists-native.js`) every 5 minutes, on a read of the server's list and on a
  save, once the library is read on a connection and again after a save. Until now the page said so only inside its
  ⓘs. "Library", not "server": a zone's Random Album Radio, once its switch is on, queues albums by itself, which is
  playback, not the library. Like the rest of the page outside the notice, it doesn't name Roon.
- The notice says how to turn it off in an emergency (`ROUEN_NATIVE=off`; Rouen Lite's settings file) and that a
  server update can break it, Rouen then using only the official API until the next try.
- **An install that answered No** sees no Native mode page, as now.
- **The setup sheet** (a new install) asks only about accounts, and says native mode is always on.
- **Hearts' profile** is still chosen on the page when the server has several.

### 11.2 Failing, and trying again

Two kinds of trouble, told apart:

- **A dropped connection** (the server restarting, the network gone): the link opens again as now (30 s, doubling to
  5 min), and features fall back one by one meanwhile (`native-remote.md` §3.3). Not "failing": nothing is
  suspended, nothing waits for 04:00, whatever was pending (a check waits for the next opening).
- **The path closed or broken** — what a Roon update that closes the private protocol looks like:
  1. the check after an update, or a try (below), fails: its read fails;
  2. the server answers the connection and refuses it: every broker id tried refused (one id is the wrong one and is
     refused as such, so a refusal beside a timeout on the other is a drop);
  3. openings that reach the server and fail before a session is up (the handshake closed or garbled, the root
     service unanswered or closed, the graph without its Library), **three or more, for half an hour**: a server
     restarting can look like this for a few minutes;
  4. three reads of the library in a row that fail, on three different sessions.

  Any of these **suspends** native mode: the link is stopped, every feature steps aside as when native mode is off
  (the official list, Rouen's own answers, the official API's ways), the saved sources are deleted, and the page says
  why and since when. Nothing native is sent until the next try. A server that only times out is never called
  broken: one that is off cannot be told from one that ignores Rouen.
- **The next try:** at 04:00 by the container's clock (the nightly reconnect's hour; Docker's is UTC unless set), at
  Rouen's start, and when pairing shows the server's version, or the server itself, changed. A try opens the link and
  reads the library as the check after an update does; whole, native mode is in use again and the suspension is
  cleared; failed, it stays suspended with the new why until the next try. Never more often than that (the owner's
  answer 1). A try whose server is out of reach waits for it, saying "Trying native mode again", as a check does.

### 11.3 How it is kept and built

- Native mode is in use unless the install answered No (`choices.native === false`) or the emergency off is set. A
  saved `on: false` from the switch is read as on.
- `roonDirect.suspended: { why, at }` (null when in use) replaces `offReason` and `offAt`. In `stage1.js`, `turnOff`
  with a reason suspends (and arms the 04:00 try); without one it is the No's off. The features' `on` is false while
  suspended, so each takes today's way.
- The link has no state of its own for this: `stage1.js` stops it when suspended and starts it for a try. It says
  when the path is broken (`onBroken`, items 2 and 3 above); `always-on.js` `openingFault` reads its errors.
- `POST /api/roon-direct` (the switch) is gone; `POST /api/roon-direct/profile` went in 2.0.8-t2 (`profiles.md` §13.2: native
  mode is not tied to a profile; each Rouen profile's own is paired in Settings → Profiles).
- The emergency off: `ROUEN_NATIVE=off` on the container, or `"native": "off"` in the settings file (meant for Rouen
  Lite, read in every build). Read at start only. Never in a backup (`lib/backup.js` NEVER_KEYS), so a restore
  cannot turn native mode off: nothing in the app does.
- `lib/choices.js`: the native question goes from the sheet; `POST /api/choices` ignores a `native` sent and records
  `native: true`; an install that already chose keeps its answer.
- Tests, each broken on purpose once (`test/unit/roon-direct-always-on.test.js`, the stage 1 tests, the page's and
  the setup sheet's DOM tests): a saved `on: false` is on; a No stays off, with no page; the emergency off, which the
  choice cannot pass; each of §11.2's failures suspends and the features step aside; a drop, a refusal beside a
  timeout, and failures for less than half an hour do not; the tries at 04:00, at start, after an update, and none
  between; a try that works clears the suspension; the page has no switch.

## 12. Releasing what Rouen is done with: `GCOBJS` (2.0.9; the owner, 2026-12-12)

The owner: *"Rouen is just using the reverse code to be a different front end to Roon using exactly the same method
to use Roon server as Roon remote does … Find a solution."* The fault it answers: the native connection filled within
minutes of each reconnect (the objects view, 2026-12-12: 182,962 held of 200,000, 152,982 of them
`DataList<TagLite>`), so reviews and playlists were refused "under 25,000 objects of room left" until the night.

**What the server holds.** The server keeps every object it has sent a connection until the connection releases it
or closes (`RemotingServerV2._remote_objs`). Rouen's `graph.forget` drops an object from Rouen's copy only, so the
server's copy, and each connection's cost to the server, only grew. And tag lists Rouen reads nothing of piled up in
Rouen's copy: 27,202 a minute after the 21:24 connect, 152,982 after the 21:27 read and the minutes after it, against
15 albums held. Which of the server's pushes brings them (a fresh list with each album on each read is the likeliest)
is not proven; the release below does not depend on it.

**How Roon's own client releases** (arthursoares/roon-api-reverse-engineering, `docs/protocol/object-lifetime.md`,
from `Roon.Broker.Remoting.dll` of Roon 2.74 build 1716, `RemotingClientV2._CompactTable` and
`RemotingServerV2.OnGcObjs`; upstream issue #32): a timer beside its keepalive gathers the objects it no longer
holds and sends them in one message, command 4, with no request id, so the server answers nothing:

    [0x04] [flexInt body length] [flexInt count] [flexLong object id] × count

The server unbinds each id, drops it from its tables, and cancels any call still bound to it.

**What Rouen releases (the ownership rule).** Upstream's warning stands: an id released while something still names
it breaks that thing. So Rouen releases only what nothing will name again (`lib/roon-direct/release.js`):
- what a reader hands over with `graph.release(oid)`, which drops it from Rouen's copy at once: in 2.0.9 only the
  library read's per-album lists and AlbumFormat, once read (`albums.js`; Rouen dropped these already, §4 of
  `native-remote.md`; now the server is told too);
- every `DataList<TagLite>` the server sends, 30 s after it arrives (a call that returns one, `GetAllTagLites`, is
  read long before): nothing in Rouen reads one.

Never released: an album, a profile, a zone, an endpoint, a query (its own `Dispose`), a page (`ReleasePage`), or any
object Rouen names in a call; their ids must stay good for the connection. Only ids Rouen holds are sent, each once a
push: one the server sends again is held again (a release not yet sent is called off), and released again. A tag list
goes however it first came (whole, a stub or an update). Once a connection is closed, nothing is kept to tell it.
`album-facts.js` keeps what an AlbumFormat or genres' list said by object id; that the server never gives a released
id to another object is assumed (its ids only grow, as far as seen), not proven. Every 10 s, at most 4,096 ids a message, on every
connection (`session.js`): the native one and the walk's own.

**What is not known yet.** That the owner's server takes the message as Roon's own client sends it is read from the
shipped code, not yet seen on a server. The objects view (`/api/debug/roon-objects`) now says how many ids each
connection released (`released`, `releaseMessages`, `releaseWaiting`), so the first run shows it. Rouen's own copy
stays small whatever the server does with the message; if the server ever refused it, it would answer nothing (no
request id), and the nightly reconnect stays the fallback for the server's side.
