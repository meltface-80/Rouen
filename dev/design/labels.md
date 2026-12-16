# Labels: Roon's first, and the scan made plain — design

Read before working on the label scan (`lib/labels/`), where an album's label comes from, the Labels screen's scan
status, or Roon's Focus → Labels. `dev/design/catalogue.md` §4 holds the edit-facts walk this builds on;
`dev/design/roon-native.md` §3's rules apply to every private-protocol call here.

## 1. The request (the owner, 2026-12-12)

> Another item to look at, labels. Can the reverse code get these for Rouen? Roon > focus > labels shows almost all.
> How is Rouen getting labels now? A user has complained it's slow at scanning. I think they need a better
> understanding of what's happening here.

## 2. How Rouen gets an album's label today

**Where a label is kept.** Three stores, read in this order by four copies of the same rule in index.js
(`seedLabelsFromCache`, `rebuildLabelsMap`, `resolveAlbumLabelName`, and the scan's `toScan` filter):

1. `data/labels-override.json` (`labelsOverride`), the user's own edits, read once at start.
2. `label_names` in `labels.db` (`labelDiskCache`): one label per album key, **with no record of where it came from**.
   The file tags, the Label folder depth setting, iTunes, Qobuz, Bandcamp, TheAudioDB, MusicBrainz, Discogs, an album
   page's Qobuz review and, since v1.9.67-t4, Roon all write the same table.
3. `qobuzCache`, labels Qobuz gave with an album's page.

**The scan** (`lib/labels/index-scan.js`, Labels on in Settings): every album with no label in 1 or 2 goes through
the passes in turn, each taking the previous one's misses:

| Pass | Source | Pace |
|---|---|---|
| 0 | the files' tags, or the folder at the Label folder depth | the /music walk; no network |
| 0B | Bandcamp, for albums whose tags carry a bandcamp.com link | 1.5 s apart |
| 1 | iTunes | 3 at a time, 0.5 s between batches |
| Q | Qobuz (streaming-only libraries, no /music) | serial |
| 2 | TheAudioDB | 1 a second |
| 3 | MusicBrainz | 1.1 s apart |
| 4 | Discogs (a token given) | 1 a second, about 300 albums a scan |

Each label the scan finds for the first time is also looked up on MusicBrainz for its id (1.1 s), for the logo. The
scan runs at start, every twelve hours, and on Rescan; it waits while Roon imports.

**Roon.** In native mode the edit-facts walk (`lib/roon-direct/edit-facts.js`, `Library::GetMultiAlbumEditInfo`,
forty albums a call, paced by how fast the Core answers (at least 1.5 s apart, `catalogue.md` §4, 2.1.1-t6), on
connections of its own) reads every album's `Labels`: the file's own where it
has one, else Roon's metadata service's. The owner's run (2026-10-26) found labels on all ten albums tried, one the
scan had none for. `lib/roon-releases.js` keeps the first that is plainly a label, **only for an album Rouen has
no label for** (the owner, 2026-10-26: "never over a label known").

**Why a scan is slow.** Three causes, each read from the code:

1. **A miss is never remembered.** An album no source has a label for has no row, so every scan sends it through
   iTunes, TheAudioDB and MusicBrainz again: about 2.3 s an album at the services' paces, twice a day. A library
   with 1,000 such albums spends some 40 minutes a scan on them; 5,000 spend over three hours. Only Discogs keeps
   who it has asked (`releaseLookup.mark`).
2. **The scan runs before Roon's walk.** The first scan starts with Rouen, minutes after the library read; Roon's walk
   takes some nine minutes of calls on a 13,000-album library, longer across connections. So the outside services are
   asked about thousands of albums Roon is about to label, and on a first install that is the whole library.
3. **What it is doing is shown as one thin bar.** Its weighted percentage stands still for minutes in a slow pass, and
   which pass, how many albums are left and why it waits are only in `data/labels-scan.log`.

## 3. The owner's decisions (2026-12-12)

1. **Roon first, replacing.** Roon's label wins over one an outside service found. The user's own edits are never
   touched, and nor is a label from the user's files (tags, or the Label folder depth setting). This supersedes the
   2026-10-26 "never over a label known".
2. **The probe.** A read-only trial of `Library::GetAlbumQueryInfo` (Roon's Focus panel), run once by hand, comparing
   Roon's Focus → Labels with Rouen's.
3. **The order.** Labels right after S1 of `phone-page.md`; then S2 and S3 of it.
4. **A miss remembered** for 30 days (asked the same day): §7.

## 4. L1: Roon's labels in a layer of their own

**The ranking**, one rule in a new module (`lib/labels/resolve.js`), used by all four places that have a copy of it
today, so they can never disagree:

1. the user's edit (`labels-override.json`);
2. the user's files: a label from the tags or the Label folder depth (`label_names` with `src = 'file'`);
3. **Roon** (`label_roon`, new);
4. the outside services (`label_names` with `src = 'net'`);
5. `qobuzCache`.

**The stores.**
- `label_names` gains a column, `src TEXT NOT NULL DEFAULT 'net'`. Pass 0 writes `'file'`. A row from before L1 is
  `'net'` until the next scan's pass 0, which already rewrites every album its walk found a file label for (it
  "corrects stale cache entries") and now marks it `'file'` as it does. Until then a file label from before L1 can
  rank below Roon's; Roon's `Labels` value already prefers the file's own tag where the file has one, so the two
  agree except for a Label folder depth label, and pass 0 settles that at the first scan.
- `label_roon (key TEXT PRIMARY KEY, label TEXT NOT NULL)`, loaded into a map at start. `lib/roon-releases.js` writes
  it for **every** album the walk reads with a label, whatever the other layers hold: a part of a walk merges (written
  over Roon's own, nothing dropped), and a whole pass replaces the layer, dropping what Roon no longer says, as it
  does with the catalogue numbers. The label kept is the first of Roon's that is plainly a label (`isLikelyNotALabel`),
  as today. Nothing is written to Roon.
- With Labels off, nothing is kept (the scan's contract: off means none of it runs). This is unchanged.
- The rows Roon wrote into `label_names` since v1.9.67-t4 stay as `'net'`. Roon's layer now outranks them, and they
  hold the same label.

**The scan.**
- An album is scanned only if no layer has a label for it, Roon's included.
- **It waits for Roon.** With native mode on, the outside passes (0B onwards) do not start while Roon's walk has not
  yet ended on this run of Rouen: under way, going on on its next connection, or not yet started. Pass 0 runs as
  before. While it waits the scan looks again every ten minutes, so it goes on within ten minutes of the walk ending,
  whole or cut short. A wait lasts at most six hours from the first time the scan waited; after that the scan runs as
  it does today, and says so in its log. (As built in 2.0.9-t25: the walk keeps no record across a restart of having
  been whole, so after a restart the outside passes wait for that run's walk too; Roon's layer from the last walk is
  kept meanwhile, so nothing is lost but time.) With native mode off, failing or refused, nothing waits: the public
  extension API carries no labels, so today's scan is the fallback.
- An explicit Rescan does not wait (it already skips the import wait). A Force rescan forgets the outside services'
  labels, as today, and asks again about every album with no label from your edits, your files or Roon: Roon's label
  would outrank whatever an outside service answered for the rest.
- Pass 0 marks every label it reads from the files as the files' own, including for an album that has a label from
  Roon and no row (after a Force rescan, or a new album Roon labelled first): the scan skips that album, so pass 0 is
  where its file label is kept.

**The logo.** A label Roon gives, which no pass found, gets no MusicBrainz id lookup in L1. The logo steps
(`kickFanArtFetches`, `kickDiscogsLogoFetches`) treat it as they treat any label without an id.

**Tests.** `resolve.js`'s ranking (each layer over the next, the user's edit over everything); `roon-releases.js`
writing over an outside label but never touching a file or edited one; a whole pass dropping what Roon no longer says;
the scan's wait (native on and the walk due: no outside pass; the walk whole, cut short, or six hours on: they run;
native off: no wait). Each broken on purpose once.

## 5. L2: the scan, said plainly

`/api/labels-scan-status` gains, beside what it answers today:

- `step`: what the scan is doing now: `"files"`, `"bandcamp"`, `"itunes"`, `"qobuz"`, `"theaudiodb"`,
  `"musicbrainz"`, `"discogs"`, or null;
- `stepDone` / `stepTotal`: albums asked in this step, and to ask;
- `next`: the step after this one, or null (so the page can say "then Discogs"; added in 2.0.9-t27);
- `left`: an estimate of the seconds left, from the steps still to come at each service's own pace; null while the
  files are read or Bandcamp asked, when how many albums the later steps get is not yet known;
- `waiting`: why it is not running, if it is not: `"importing"` (Roon is importing), `"roon-walk"` (waiting for Roon's
  labels, with how far the walk has come), `"stopped"` (a service stopped answering, ten errors in a row or a rate
  limit, and is left until the next scan, named), or null. An import is said for half an hour, then the wait it
  interrupted is said again;
- `sources`: how many albums have their label from each layer (yours, your files, Roon, the outside services) and how
  many have none;
- `nextAt`: when the 12-hour rescan next runs (added in 2.0.9-t27, for "next in 10 h"; the timer moved to
  `lib/labels/rescan-timer.js` to know it).

Settings → Record labels shows these as a short block under Label data and Force rescan, in plain words, for
example: "Asking MusicBrainz: 312 of 1,140 albums, about 20 minutes left", "Waiting for Roon's labels: 6,200 of
13,300 albums read", and under it "13,300 albums: 9,950 from Roon, 2,100 from your files, 640 from outside services,
610 with none". The block lives in a module of its own, `public/labels-status.js`. It is there while that page is open
and Record labels is on, asks again at once when a scan begins from that page (Force rescan, the switch turned on, a
new folder depth), and goes, with its polls, when the page is left, Settings closed or the switch turned off.

From 2.0.9-t27 the block led the Labels screen, in place of the thin bar; the owner moved it to Settings, beside the
rescan it reports on, on 2026-12-15 (#679, 2.1.1-t17), so the Labels screen is the labels alone. Its layout there was
shown to the owner as renders of the real page (a phone and a tablet, light and dark).

## 6. L3: the Focus probe (read only, by hand)

`GET /api/debug/roon-label-focus?run=1`, native mode on. From the catalogue (upstream
`catalog.authoritative.json`):

- `Library::GetAlbumQueryInfo(Sooid profileid, AlbumQueryCriteria criteria, ResultCallback<AlbumQueryInfo>)`, with
  the profile in use and empty criteria (the whole library);
- `AlbumQueryInfo` is passed **by reference**: a live object, with `Dispose()` and a `Changed` event. The probe reads
  `FilteredTotalCount` and calls `AlbumQueryInfo::GetLabels(string, ResultCallback<IList<HistogramItem<string>>>)`
  with an empty string; a `HistogramItem` is `{ Value, Count, IsPriority }` by value. It never subscribes to
  `Changed`. It calls `Dispose()` and releases the object when done, or when anything fails, so nothing is left
  behind in the Core.
- Both methods are added to the allowlist **for this route only**. The test in
  `test/unit/roon-direct-locations.test.js` that refuses `GetAlbumQueryInfo` changes to refuse it from anywhere else.
  Built (2.0.9-t26) as `FOCUS_SIG` in `lib/roon-direct/methods.js`, outside the general allowlist: the three calls
  (`GetAlbumQueryInfo`, `GetLabels`, `Dispose`) go only through the guarded client's `focusProbe()`, which takes
  nothing else, and a test holds `lib/roon-direct/label-focus.js` to be its only caller.

It answers, beside each other: Roon's album count and its labels with their album counts; Rouen's labels with theirs
(from the labels index); the labels in both with differing counts; those only in Roon's; those only in Rouen's; and
how many albums each has a label for. Labels are matched by Rouen's group key with the user's label merges followed,
as the Labels screen groups them, so "Warp" and "Warp Records" are one label; Roon's names under one key are summed
and listed. The answer also names the members the query info object arrived with, so a run shows what else it carries.
Roon's histogram counts albums per label, not which album has which, so the probe compares totals; the per-album
labels are the edit-facts walk's (L1). Never run upstream nor captured, so the argument's and the answer's forms are
this design's reading, and what the run shows is said in the answer: whether an empty string gives every label or a
capped list, and whether an album with two labels counts in both. It also says when Rouen's side is short: Labels off,
its scan running, or its scan waiting for Roon's labels.

## 7. A miss remembered for 30 days (the owner, 2026-12-12: yes)

An album every outside service was asked about, with nothing found, is left alone for 30 days rather than asked
again every twelve hours. With Roon's labels first few albums reach the outside services at all, so this matters most
with native mode off, where the same few hundred albums with no label anywhere were asked of every service twice a day.

- **What counts as a miss.** An album the scan asked of every outside service it reached that run, each answering
  with no label: iTunes, Bandcamp when its files carry a Bandcamp link, Qobuz on a streaming-only library,
  TheAudioDB, MusicBrainz, and Discogs when a Discogs token is set (Discogs' own memory of an album it answered with
  nothing, `release_lookup`, counts as its answer, as the scan already treats it). An album a service failed on (an
  error, or never asked because the service stopped, was rate-limited or ran out of time) is not a miss: it is asked
  again at the next scan, as today. An error is a request that failed (no network, a timeout, an HTTP error, an answer
  that is not JSON); the lookups throw it rather than answer null (`lib/labels/lookups.js`), so a scan with the network
  down remembers nothing. TheAudioDB with no artist cannot be asked at all, which counts as its answer.
- **Kept** in labels.db, `label_misses (key, at)`, the album's label key and when it was found to be a miss
  (`lib/labels/misses.js`). Rows older than 30 days are dropped when the database opens.
- **Used** when the scan picks the albums to ask: one with a miss younger than 30 days is left out, and the scan log
  says how many were (with the albums already labelled when nothing else is left to ask, else once the outside
  services start). A label found for it in the meantime (Roon's, the files', an edit) is unaffected: the scan does not
  ask about an album with a label in any case, and a label its files gained since is still read from them.
- **A Force rescan** (Settings) clears every miss and asks every album, as it already clears the outside services'
  labels. A plain Rescan keeps them: it is the way to look at once for new albums. **A new Discogs token** clears
  them too, as it already clears Discogs' memory: a miss found with no token, or another, never had its answer. A miss
  the database refuses to keep (locked, full) is held in memory until a restart and said in the scan log.
- **Not shown** on the Labels screen beyond the "None yet" count, which includes them.

**Tests.** The store (kept, read back after a reopen, 30 days to the millisecond, dropped when old, cleared); the scan
marking an album only when every service it reached answered with nothing (an error, an abort, a time limit, a Discogs
token with Discogs not yet answered: no mark); a marked album left out of the next scan and asked again 30 days on;
the Force rescan clearing them. Each broken on purpose once.

## 8. Not done, and why

- **Labels written to Roon.** Rouen reads Roon's labels and never writes its own back: a write to the user's Roon
  library is the owner's to decide on, method by method (`roon-native.md`).
- **Roon's label under the user's files.** The owner kept the user's own files and edits above Roon's (§3).
