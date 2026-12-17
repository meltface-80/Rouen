# Catalogue numbers, labels and kinds of release — design

Read before working on the Shelf's Labels, Types or Order, the Library's Album type focus or its Label & catalogue №
sort, or anything that reads an album's catalogue number or kind.

## 1. The request (a user, relayed by the owner, 2026-10-26)

> What I miss in Roon is an easy way to browse on catalogue number. It would be awesome to add the cat nr in the spine of
> the shelf (book view), and add the possibility to sort by label / cat nr. This is my main go-to way to sort electronic
> music vinyls and something I miss in Roon.

And a second: sort and focus by album type — albums, LPs, EPs and so on. The owner: Roon's own support for labels is
weak and this needs improving; keep the feel of the Shelf's sort/focus pane and add these as further ways to narrow the
shelf; add them to the Library's Focus and Sort where missing; it must work with native mode off and on; the layout to be
sanctioned from renders before it is built.

## 2. The owner's decisions (2026-10-26)

1. **The version**: 1.9.67-t1 (the next test build after the stable 1.9.66; "v1.1.97-t1" was a typo — it would sort
   below 1.9.66, so the updater would never offer it and the CHANGELOG gate refuses it).
2. **Where catalogue numbers and kinds come from**: the files' tags, Discogs, and Roon's own values — all three, in that
   order of builds (§4). A tag the owner wrote outranks Roon's identification, which outranks a Discogs match
   (`lib/release-facts.js` RANK; Roon has the same preference as a setting, `AlbumPreferLocalCatalogNumber`).
3. **The Shelf as rendered** (five renders of the real page, 2026-10-26): the catalogue number at the foot of the spine;
   divider cards where each label begins when filed by label, tiered when two sit side by side; Labels and Types tabs
   beside Genres, Artists and Years; Random grown into an Order tab (A → Z by artist, by label and catalogue №, by year,
   random); label · catalogue № · kind on the back of the case (since t5, the album view the case turns into, `album-view.md`).
4. **The Library screen too**: Album type in Focus, Label & catalogue № in Sort, and the catalogue number and kind on the
   album page beside the label. Dynamic Playlists can hold both (§5).

## 3. What is built (v1.9.67-t1)

**Reading** (`lib/release-facts.js`, pure; `lib/labels/file-walk.js`). The /music walk already parses one file
per album folder for its label, year and format; it now keeps the same file's CATALOGNUMBER and RELEASETYPE too, as
MusicBrainz Picard and beets write them: a kind is MusicBrainz's secondary type where it says more (compilation,
soundtrack, live, remix — dj-mix and mixtape count as remix), else its primary (album, ep, single; broadcast and other as
other), else iTunes' COMPILATION flag; a catalogue number is the tag tidied to one line, and nothing when it only says
there is none. Nothing is guessed: an album whose tags say nothing has no kind and no number. Kept under the badge's
album keys (`albumKeys`, as the file facts are) in the labels database (`album_release`: key, catno, rtype, src), so an
album is found by its title and artist in both modes, native mode's Core list included. A tie keeps the first writer (a
set's second disc). `libraryMetaVersion` moves when the walk writes any, so the Library's and the Shelf's answers follow.

**The Shelf** (`lib/shelf.js`, `public/shelf-pick.js`, `shelf.js`, `shelf-back.js`, `shelf.css`). The one list the
page is sent carries each album's label (an index into a list commonest first, as genres are), catalogue number and kind.
The lane's tabs are Genres · Artists · Years · Labels · Types · Order (one row, two on a lane narrower than 540px).
Labels are tiles as the genre tiles are (a fan of three covers, the name, the count); Types are tiles as the decades are
(Albums, EPs, Singles, Compilations, Live, Soundtracks, Remixes, Other, Unknown — only those the library has). Both
narrow the shelf as genres do, with counts that follow every tap, chips, Clear all and Reset shelf. The Order tab holds
one order at a time: A → Z by artist (the default, no chip), by label and catalogue № (each label together, its
releases in a shop's catalogue order — numbers as numbers, "WARP 61" before "WARP 123" — then by title; albums with no
label last, by artist), by year (oldest first, undated last), random (Shuffle again and Spin as before). An order other
than the artist's is a chip; Undo never takes an order back (it only refiles the shelf). The spines' brass tabs follow
the order: a letter where a new one begins by artist, a divider card with the label's name by label and the decade by
year; a card beside another is raised, so neither hides the other. Every spine with a catalogue number shows it at its
foot, smaller than the title; the back of a case says label · catalogue № · kind under the title.

**The Library** (`index.js` libFacetDefs, libraryView; `public/lib-view.js`, `app.js`). Focus gains **Album type**,
counted per album with TYPES' names in TYPES' order; Sort gains **Label & catalogue №** (the same order as the Shelf's;
descending is the same reversed). The album page's subtitle line shows the catalogue number and the kind after the label
(`/api/album/extras`). A saved view (a Dynamic Playlist) holds both, as every facet and sort is held.

**Moved out, unchanged** (the length rule): the Labels switch and label-folder-depth routes (`lib/routes/labels-settings.js`),
the Discogs, FanArt.tv and Last.fm key routes (`lib/routes/api-keys.js`), and the Library's Sort/Focus vocabulary
(`public/lib-view.js`).

**Discogs** (v1.9.67-t2; `lib/discogs.js`, `lib/labels-discogs-pass.js`). For an album whose tags gave no catalogue
number, the label scan's Discogs pass (pass 4, a token in Settings) looks the release up and keeps its catalogue
number, its kind and, for an album still without a label, its label — one request per album, a second apart
(the client's one limiter, shared with the logo search), after the label misses, five minutes a scan, so a large
library's numbers arrive over a few scan windows. The release taken is the one whose title IS the album's (a catalogue
number is an edition's: "Geogaddi" over "Geogaddi (Remixes)"), else one whose title holds it, else Discogs' first. The
kind comes from Discogs' format descriptions, the most telling first: Compilation; Mixed, Partially Mixed, Mixtape and
DJ Mix are remix; EP and Mini-Album; Single, Maxi-Single and a 7"; Album and LP. A bare 12" or 10" is not guessed at,
and Live and Soundtrack are not Discogs formats. Kept under the album's keys with `src: "discogs"`, so a tag (and, in
t4, Roon) outranks it. An album Discogs has answered about, with something or nothing, is in `release_lookup` and not
asked about again; a failed request is not, so it is asked again next scan; ten failures in a row end the pass. A
Force rescan and a changed token clear `release_lookup`. A label miss Discogs answered with nothing is not asked
again either (the other label sources still are, every scan).

**Ranked fact by fact** (v1.9.67-t2, the review). The cache (`lib/release-facts.js`, table `release_facts`, one row
per key and source) keeps what each source said apart and reads each fact from the best-ranked source that has it:
an album whose tags say "EP" but give no number takes Discogs' number and keeps the tag's kind. `src` is the best
source that contributed a fact. A tie within a source keeps the first writer; a source read whole again
(`replaceSource`) replaces only its own layer.

## 4. The builds after this one

- **Roon's own values** (t3, a read-only probe run by hand; t4, the build): the private protocol holds a
  `CatalogNumber`, `Labels` and a `Type` (AlbumType) per album in its `AlbumEditInfo`
  (`Library::GetMultiAlbumEditInfo(AlbumEditInfoParameters)`, batched). Unproven: the probe reads a few albums'
  edit info and shows it beside the tags; the build then fills what the tags and Discogs left empty, in native mode,
  ranked between them, fact by fact. `dev/design/roon-native.md` §3's rules apply: tried, not trusted; read only; nothing proxied.

  **The probe as built (v1.9.67-t3, `lib/roon-direct/edit-info.js`)**, on native mode's connection, by hand:
  `GET /api/debug/roon-album-edit-info?run=1[&n=1..25][&title=][&artist=]`. The catalogue (upstream
  `catalog.authoritative.json`): `AlbumEditInfoParameters { IList<AlbumBase> Albums, IList<string> LanguagePreferences }`,
  answered with `IList<AlbumEditInfo>` by value; `AlbumEditInfo` holds `Album` (the AlbumLite), `Title`, `Type`
  (`EditOptionalValInfo<AlbumType>`), `IsLive`, `IsBootleg`, `IsCompilation`, `IsPick`, `IsUserHidden` (`<bool>`),
  `Labels`, `Genres` (`EditListInfo<string>`), `CatalogNumber`, `ProductCode`, `Country`, `Version`
  (`EditOptionalRefInfo<string>`), `MetadataAlbumId` (`<long>`), the dates, performers, credits, images and
  relationships. Each `Edit*Info` carries `Value` (what Roon shows), `LocalValue` (the file's own), `MetadataValue`
  (the service's), `BaseValue`, `EditValue` (the user's), `PreferLocalValue`, and `HasLocalLayer` / `HasMetadataLayer` /
  `HasEditLayer`; a list's are `Values`, `LocalValues` and so on. Never run upstream nor captured, so two things are
  this design's reading, each said in the answer as tried: the argument (both lists declared LengthPrefixed, as the
  owner's server declares every list, §12.2 of native-remote.md; languages none, then `["en"]` if refused, as the
  Listen Later read) and the answer's form (a LengthPrefixed collection of inline structs, else the collection bare,
  else its bytes in hex). The albums are the connection's own objects of them (`known`, the library read on it), up to
  25 a call, the first five by default. Shown per album: Rouen's label, number, kind and source beside Roon's Title,
  Type (number and name), the three flags, Labels, CatalogNumber, ProductCode, Country, Version and MetadataAlbumId,
  each with its layers; and the first album whole, every member under the server's own name. The owner's counts
  (above) say Roon's "Live" and "Bootleg" are these flags, not Types — so t4's question is whether Rouen keeps a
  kind and flags apart (an album is a Main release AND live) or folds the flags into one kind as the tag mapping
  does (live over album). The run settles it.

  **What the owner's run showed (2026-10-26, ten albums)**: the call succeeded with no languages, answered as a
  LengthPrefixed collection of inline structs — both readings right. Type was Main for nine and Unknown for a remix
  album; `IsLive` true on MTV Unplugged and `IsCompilation` true on a compilation, each beside Type Main: Roon's
  "Live" and "Compilation" counts are these flags, and so is "Bootleg". `CatalogNumber` was empty in every layer of
  every album (Roon's own numbers are sparse); `ProductCode` (a barcode) was on all ten, not taken. `Labels` was on
  all ten: the file's own where it has one (`BasePreferLocalValues`), else the service's — and on one the label scan
  had none for. The library's object is `Sooloos.Broker.Api.Library`.

  **The owner's decisions on it (2026-10-26)**: several kinds per album, as Roon has them (not folded into one);
  Roon's label taken where Rouen has none. Superseded on 2026-12-12 by the owner's "Roon first, replacing": `labels.md` §3–4.

- **t4, as built (v1.9.67-t4, `lib/roon-direct/edit-facts.js`)**. With native mode on, after each whole library read
  on a connection (stage1), a walk of every album the connection was sent, forty a call
  (`Library::GetMultiAlbumEditInfo`, no languages), 1.5 s between calls (paced by the Core since 2.1.1-t6, below), each call in turn with the connection's
  other traffic, once a connection and again after twelve hours. Per album, the value Roon shows: `CatalogNumber`
  (tidied as a tag is), the kinds from `Type` and the flags (`kindsFromRoon`: Main → album, Single, Show → live,
  Compilation, Other, ExtendedPlay → ep, Soundtrack; `IsLive` adds live, `IsCompilation` adds compilation; Unknown
  and `IsBootleg` add nothing), and `Labels`. A whole walk replaces the cache's "roon" layer (`replaceSource`, as the
  file walk does: a walk cut short — the connection changed, native mode off, three refusals, an answer that can't
  be read — keeps nothing and says why in the log, and is tried again ten minutes on at the next library read). Each
  item is taken by the album the answer itself names, and only one of its batch — never by position (the review: a
  short or reordered answer must not give one album its neighbour's facts); one it can't name is left out, counted.
  What is kept is `lib/roon-releases.js`'s doing, in one transaction: a record that says nothing takes no key (two
  editions under a shared key; a number cleared in Roon drops, as `replaceSource` drops a key named with nothing);
  Roon's labels go to the label cache for the albums that have none, the first that is plainly a label, only with
  Labels on in Settings, never over a label known. Nothing is written to Roon.

  **Several kinds per album** (every build, from t4): `lib/release-facts.js` holds each source's kinds as one list,
  in TYPES' order (`normTypes`; the database's `rtype` holds "album,live"), read whole from the best source that has
  any (never two sources' mixed); `type` is the one that says most (`TELLING`: compilation, soundtrack, live, remix,
  ep, single, album, other), for what shows one. The tags give both primary and secondary types (`releaseTypes`),
  Discogs every format word that is a kind (`typesFromFormats`). The Shelf's list carries `ty` as a list; a Types
  tile counts every album that has its kind and a chosen kind shows them all (several chosen: any of them, as
  genres); the back of a case and the album page's subtitle name every kind. The Library's Album type facet is
  multi-valued as genres are. The smart-playlist mapping (§5) is unchanged: a Focus's kinds are the facet's values.
  The owner's Roon (2026-10-26, 13,298 albums) counts Main 12,565 · Live 2,285 · Compilations 1,764 · EP 424 ·
  Singles 156 · Soundtracks 147 · Other 6 · Bootleg 4 — more than the library, so Roon gives an album more than one
  type (a live compilation is both), and Bootleg is not in the AlbumType enum §5 maps. Two questions for the probe,
  settled before t4 is written: whether Rouen keeps several kinds per album or the most telling one (as the tag
  mapping picks), and where Roon holds Bootleg. The same Roon shows how far tags alone reach: Rouen t1 read 143
  albums, 30 compilations, 9 live, 2 EPs, 2 soundtracks and 13,112 unknown from the owner's tags.

- **t6 (v1.9.67-t6, the owner's report of 2026-10-27: "catalogue numbers missing", "album types not correctly
  sorted", "where's the probe")**. The probe stays: `/api/debug/roon-album-edit-info?run=1` (`&n=` up to 25,
  `&title=`, `&artist=`), native mode on. What was missing was the way to see what each source had given: the Native
  mode status board (`lib/roon-direct/health.js`, native-remote.md §13) gains a row, "Catalogue numbers and kinds" —
  the walk's state (read whole: albums and changes; cut short: why, tried again at the next library read; under way;
  not yet; read but not kept) and how many albums Rouen holds a number and a kind for, each once, with what each
  source gave (`lib/release-facts.js` `counts()`); for one album, the probe. On the spine the
  number is pinned to the foot (a long artist or title is cut with an ellipsis rather than pushing it off the case)
  and, since v1.9.69-t1 (the owner), shown on a phone too (t6 had kept it off a screen narrower than a tablet,
  720px); the album view carries it in its line of facts.

- **t8 (v1.9.67-t8, the owner: "give me a debug for a random 100 albums")**: `/api/debug/release-facts`
  (`lib/routes/release-debug.js`) — a random hundred of the library (`?n=` up to 1,000; `?n=0` the whole library;
  `?q=` a search of title, artist and label instead), each with what the Shelf shows (the number, the kinds, the
  source that won) and what every source said (`lib/release-facts.js` `layersOf`), with the board's counts. It reads
  the cache only; the probe (t3) reads your server. t7 is the native Windows build's number.

- **t3 of 1.9.68: why the owner's library held nothing from the server or Discogs** (the owner's debug read,
  2026-10-27: 13,325 albums, a number for 301 and a kind for 239, every one from the tags; nothing from Roon or
  Discogs; the owner: "it needs to read all local music tags and access Roon directly"). What this build changes:
  - **The server's walk keeps what it reads as it goes** (`lib/roon-direct/edit-facts.js`). Thirteen thousand albums
    are some nine minutes of calls, and a walk kept only whole was lost to anything in them — the connection being
    checked ended it at once — and then waited for the next library read. Now every ten calls, and at a cut, what has
    been read is merged into the "roon" layer (`mergeSource`: written over Roon's own, nothing dropped); a cut walk
    goes on where it stopped ten minutes later on its own timer (a new connection starts again from the first album —
    until 2.0.3-t17, below: since then it goes on where it stopped);
    while the connection is being checked it waits (up to forty pauses) instead of ending; only a pass that reached
    the last album replaces the layer whole, dropping what Roon no longer says. The status board says how far a pass
    has come. Which of these ended the owner's walks is not known from here: the board row and the debug read now say.
  - **Every tag name for a catalogue number** (`lib/release-facts.js` catalogueNumber): music-metadata maps
    CATALOGNUMBER, DISCOGS_CATALOG and CATALOGID (and their ID3, MP4, APE and ASF forms); the names hand-made tags use
    — CATALOG, CATALOG #, CATALOGUE, CATALOG NUMBER, CATALOGNO, CATNO, LABELNO, LABEL NUMBER — are read from the
    file's native tags where the mapped one is missing. One file per album folder is read, as before: a catalogue
    number is an album tag, the same on every track.
  - **Why Discogs gives nothing, said** (`lib/routes/release-debug.js` `why`): Discogs is asked only in the label
    scan, so it needs both a token and Labels on; and it asks about 300 albums a scan (five minutes, one a second) with a
    scan every twelve hours — a library of thirteen thousand albums would take some three weeks. The debug read now
    says which applies, how many albums have been asked and how many wait. Whether to let the catalogue-number
    lookups run on outside the label scan (about four hours for this library at Discogs' own rate) is the owner's
    call, not this build's.

- **2.0.3-t17: the walk stops short of the connection's cap, and goes on on the next connection** (the owner's board,
  2026-11-10, red: "cut short after 3,560 albums of 13,554 … the connection changed"; Native mode: "reconnected 2× …
  the Core's objects reached the cap Rouen keeps"; the owner: "the item marked red keeps showing"). The cause: every
  object an answer names stays in the connection's graph — the server sends each once a connection, so none can be let
  go and asked again — some thirty-five an album here ((200,000 − 74,757 after the library read) ÷ 3,560). A walk of
  thirteen thousand albums needs several times the graph's cap, so it filled it, the link cycled the connection, and
  the next connection began the walk at its first album again: never whole, red for ever, the connection itself
  cycled every quarter of an hour. Now:
  - before each call the walk checks the graph's room and stops while 60,000 objects of it are left (a smart
    playlist's page needs 50,000, a search or an album's page the rest), never cycling the connection; it is not tried
    again on that connection, whose room only shrinks;
  - a pass goes on on the next connection (the nightly one, or native mode turned off and on) where it stopped, by
    album: the albums it has read are kept by title and artist, the library read again on the new connection, and the
    pass replaces Roon's layer whole once every album has been read, across as many connections as it takes (some six
    on the owner's library). Any other cut (refusals, a check too long) goes on at once on a new connection too, and on
    its ten-minute timer on the same one;
  - a whole pass stands twelve hours whichever connection asks (until now: a new walk on every connection, which a
    pass across several connections would make a walk without end);
  - since 2.1.2-t9 it stands across a restart too: the whole pass's time is kept in `data/roon-walk.json`, beside the
    saved sources (`file-cache.js` `sibling`), with the pass's summary, the Core it was walked on and a digest of the
    code that read it (`edit-facts.js` `savedFor`, `READER`: this file, `edit-info.js`, `release-facts.js`), and read at
    the walk's first start, when the Core is known. Another Core's, another code's (an update that changed how Roon's
    values are read walks again at once), a time in the future, unreadable or twelve hours old walks as before. The
    summary comes back as the walk's last, so the board says the values were read and the label scan's outside passes
    don't wait six hours for a walk that won't run (`labels/roon-wait.js`). Not covered: Roon's layer itself lost while
    the file stays (`labels.db` deleted by hand, or a database that couldn't open and kept it in memory); its values
    come back with the next whole pass, at most twelve hours on. Until then each restart began a whole pass again (the owner restarted eleven
    times on 2026-12-16: some 260 calls and a library read on each of about three connections of its own, twenty
    minutes of work each time, for a server that was already slow). A pass cut short keeps no time;
  - the board says it in grey, not red: read for so many albums so far, the rest on the next connection.
  Letting the walk's own objects go to read more a connection would lose a performer's name the album page's credits
  read from the graph (credits.js) on that connection, so it is not done: which objects an answer brings is not yet
  read, and that is the owner's to decide on with it.
- **2.0.8-t5, §4.1: the walk on connections of its own** (the owner's server, 2026-11-26: native mode's connection held
  175,752 objects six minutes after it opened, the walk having read 600 albums of 13,095 on it, so some 230 objects an
  album on this library, not thirty-five; playlists then refused for want of room, "under 25,000 objects of room left").
  Filling native mode's connection to within 60,000 of its cap left every other read a share of what remained for the
  whole day, and walked the library 600 albums a night. Now the walk opens a connection for itself, as the Parametric
  EQ's fresh read does (`walk-conn.js`, `peq-fresh.js`): its own client id, the root and the library read on it, the
  walk to within 15,000 of its cap (`OWN_ROOM`), the connection closed, the next opened where it stopped, up to 40 in a
  pass (`MAX_CONNECTIONS`) before it waits for the next start. Native mode's connection is never called on by it, so
  its room is whole for everything else, and the library is walked in one evening. The objects a connection of the
  walk's own brings go with it, so the album page's credits never read from them. Only reads are sent on it (GETSVC,
  the album query, GetMultiAlbumEditInfo); a connection it can't open is said, and tried again on its ten-minute timer,
  never on native mode's in its place. The board says the rest goes on by itself. The review: past `MAX_CONNECTIONS`,
  after a call that threw, and when a connection was full before its first answer, the walk goes on on its own
  ten-minute timer (not at the next library read, hours on), never after native mode is turned off; an answer past the
  room left (objects dropped at the cap) is not read, its batch asked again first on the next connection.
- **2.1.1-t6: paced by how fast the Core answers** (a review of Rouen's load on Roon Server, 2026-12-15; the owner's
  log: a pass of 21,880 albums over three connections of its own, some 260 calls and eight minutes each, the Core
  answering a call in about 0.3 s). A fixed 1.5 s between calls asks a slow or busy Core as often as a fast idle one.
  Now each call is followed by a rest four times as long as the Core took to answer it (`SPACE`), and each next
  connection of the walk's own waits four times as long as the last one's library read took (`walk-conn.js` times the
  read alone, not a broker-id candidate's timeout nor the root's settle); never less than 1.5 s, never more than a
  minute (`SPACE_MAX_MS`). So the walk is waiting on the Core at most a fifth of the
  time (unless one answer takes over 15 s), and a Core that slows down is asked less often. On the owner's server
  nothing changes between calls (4 × 0.3 s is under 1.5 s); each next connection waits up to a minute rather than
  1.5 s. The log line of
  each connection says how fast the Core answered (typical and slowest) and how long its library read took, so the
  owner's logs measure it. The review: a rest ends at once when the walk is stopped (native mode off), and none is
  taken after the call that leaves a connection without room, since no call follows it there. The times are the wall
  clock's; a clock step during a call gives one rest of at most a minute, or of 1.5 s, and nothing else.

## 5. Roon's smart playlists (`dev/design/native-remote.md` §12.19)

Album type maps to the Focus's `Require/ExcludeTypes` (AlbumType: album Main 0, single 1, live Show 2, compilation 3,
other 4, ep ExtendedPlay 6, soundtrack 7); Remix has no Roon type, so a playlist with it stays Rouen's, said. The Label
& catalogue № order has no Roon order (AlbumOrdering has none), so a Dynamic Playlist in that order stays Rouen's, said,
as Last played does. Roon's Unknown (5) is no kind of Rouen's, so a Roon smart playlist that names it can't be opened in
Rouen's editor, said.

## 6. Not done, and why

- **No guessing a kind** from the track count or the length: an EP by its tags is an EP; one with no tags is Unknown,
  and the tile says so.
- **Labels from file tags with the Labels switch off**: the walk hands them to the label scan, which only runs with the
  switch on; the Labels tile says so. The switch is about the label scan's network lookups, and changing what it means
  is the owner's call.
- **The catalogue number as a Focus facet**: thousands of values, one album each — the sort and the spine are what
  browsing by catalogue number needs; the Library's search finds one typed.
