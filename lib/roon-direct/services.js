// @ts-check
"use strict";
/*
 * services.js — what native mode does over its one connection, each made with what it needs from stage1.js: moved
 * out of stage1.js in v1.9.51 (it sat at its length cap), unchanged but for N2e-1's smart playlists (smart.js).
 *
 *   hearts (marks.js, §8) · Roon's own search (find.js, §9.1) · the Listen Later, smart-playlist and album edit-info
 *   probes, read by hand (listen-later.js §10.1, smart-probe.js §12.1, edit-info.js catalogue.md §4) · Roon's Listen Later in place of Rouen's (later.js, §10.4) ·
 *   Roon's own playlists (playlists.js, §11) · the add to the library (adder.js, §9.2) · Roon's smart playlists in
 *   Rouen (smart.js, §12.3) · the one test of a Dynamic Playlist made as one (smart-make.js, §12.7) · their Edit
 *   (smart-edit.js, §12.18) · the zones probe,
 *   read by hand, no call (zone-probe.js, §14.1) · transport through the server itself (transport.js, §14.3) · the
 *   reads full native mode rests on, read by hand (reads-probe.js, §16.4) · a box set's disc's own review (disc-review.js,
 *   box-sets.md §4.1).
 */
const { createMarks } = require("./marks");
const { createFinder } = require("./find");
const { createListenLaterReader } = require("./listen-later");
const { createLater } = require("./later");
const { createSmartProbe } = require("./smart-probe");
const { createEditInfoProbe } = require("./edit-info");
const { createEditFacts, savedFor } = require("./edit-facts");
const { createWalkConnections } = require("./walk-conn");
const { createRoonCredits } = require("./credits");
const { createRoonTrackTimes } = require("./track-times");
const { createAdder } = require("./adder");
const { createPlaylists } = require("./playlists");
const { createPlaylistPage } = require("./playlist-page");
const { createStreamingLevels } = require("./streaming-levels");
const { createStreamingAlbum } = require("./streaming-album");
const { createStreamingArtist } = require("./streaming-artist");
const { createStreamingPlaylist } = require("./streaming-playlist");
const { createStreamingPlay } = require("./streaming-play");
const { createStreamingSearch } = require("./streaming-search");
const { createStreamingOffered } = require("./streaming-offered");
const { createSearchOpen } = require("./streaming-search-open");
const { createSearchArtist } = require("./search-artist");
const { createSmart } = require("./smart");
const { createSmartMaker } = require("./smart-make");
const { createSmartUpdater } = require("./smart-update");
const { createSmartMove } = require("./smart-move");
const { createQueueEditProbe } = require("./queue-edit-probe");
const { createQueueEdit } = require("./queue-edit");
const { createQueueRead } = require("./queue-read");
const { readOfficialQueue } = require("./official-queue");
const { createSmartEditor } = require("./smart-edit");
const { createZoneProbe } = require("./zone-probe");
const { createReadsProbe } = require("./reads-probe");
const { createPlaysOnProbe } = require("./plays-on-probe");
const { createAddedProbe } = require("./added-probe");
const { createLabelFocusProbe } = require("./label-focus");
const { createFormatSets } = require("./format-sets");
const { createSuggestProbe } = require("./suggest-probe");
const { createReviewProbe } = require("./review-probe");
const { createAppearsOn } = require("./appears-on");
const { createPlaylistArtists } = require("./playlist-artists");
const { createZoneSettings } = require("./zone-settings");
const { createSignalPath } = require("./signal-path");
const { createVersions } = require("./versions");
const { createReview } = require("./review");
const { createDiscReview } = require("./disc-review");
const { createVersionsProbe } = require("./versions-probe");
const { createPlaylistEditProbe } = require("./playlist-edit-probe");
const { createProfileProbe } = require("./profile-probe");
const { createProfileWriter } = require("./profile-write");
const { createPlaylistEdit } = require("./playlist-edit");
const { createZoneControls } = require("./zone-controls");
const { createZoneDsp } = require("./zone-dsp");
const { createDspSettings } = require("./dsp-settings");
const { createPeqTry } = require("./peq-try");
const { createFreshPeq } = require("./peq-fresh");
const { createPeq } = require("./peq");
const { createTransport } = require("./transport");
const { createDevices } = require("./devices");
const { createPlay } = require("./play");
const { createAlbumPage } = require("./album-page");
const { createVersionPage } = require("./version-page");
const { createWriteTests, guard } = require("./write-tests");
const { createFirstWrites } = require("./first-writes");

/**
 * @param {{ link: any, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, log: (line: string) => void, deps: any,
 *           on: () => boolean, profile: () => string | null, readAs?: () => string | null, acting: () => string | null, heartsOff: () => string | null,
 *           playAs?: (zoneId?: string) => string | null,
 *           inForce: () => any[] | null, readOn: () => any, known: (s: any) => Map<string, any> | null, off: () => string | null,
 *           kept: (s: any) => Map<string, any> | null, checking?: () => boolean, onFacts?: () => void, sent?: (album: any) => boolean,
 *           writes?: { load(): any, save(v: any): void, since: () => string | null } }} c
 *   deps: stage1's own (keyOf, now, inLibrary, onLaterChange, zone, zones); inForce: the library list in force, or null;
 *   readOn: the session it was read on; known: what a session was sent of each library album, once read whole there;
 *   kept: the same, read whole or not (what plays and its queue, native-remote.md §19.26); off: why no read may run;
 *   checking: a check after an update is pending (2.0.10-t11); onFacts: a heart changed an album's favourite (shelf-focus.md §2);
 *   sent: an album the live wall was sent on this connection, played and opened before the library is read (§19.30);
 *   writes: where the first writes since an update are kept, and the versions they are for (first-writes.js, roon-native.md §3)
 */
function createServices(c) {
  // profile: the household's Roon profile, for everything but what a device does as its own (profiles.md §13.2): its
  // hearts, adds and Roon's Listen later, which act for c.acting — the device's paired Roon profile in its routes, or NOBODY;
  // and its plays, which name c.playAs — the same, or the household's for a device with none of its own (2.0.10-t35).
  const { link, inTurn, log, deps, profile, known, off } = c;
  // The first write of each kind after an update read back before a second is sent (roon-native.md §3, 2.1.1-t10, gap 5).
  const firstWrites = c.writes ? createFirstWrites({ store: c.writes, since: c.writes.since, log, now: deps.now }) : null;
  const first = firstWrites || undefined;
  const marks = createMarks({ link, albums: c.inForce, keyOf: deps.keyOf, log, inTurn, profile: c.acting, chosen: c.readAs || profile, enabled: c.heartsOff, readOn: c.readOn, onFacts: c.onFacts, first });
  // N2b-1 (§9.1): the server's own search, read only; library albums it names by reference are known from what the
  // session was sent, once its library has been read whole on it.
  const finder = createFinder({ link, inTurn, keyOf: deps.keyOf, log, profile, known, off });
  // Read by hand on the same terms: N2c-0's Listen Later (§10.1), N2e-0's smart playlists (§12.1).
  const later = createListenLaterReader({ link, inTurn, log, profile: c.acting, known, off });
  const smartProbe = createSmartProbe({ link, inTurn, log, profile, known, off });
  // t3 (catalogue.md §4): what Roon holds of a few albums' catalogue numbers, labels and kinds, read by hand.
  const editInfoProbe = createEditInfoProbe({ link, inTurn, log, known, off, release: deps.release });
  // t4 (catalogue.md §4): every album's catalogue number, kinds and labels as Roon holds them, after each library read.
  // The catalogue walk on connections of its own (catalogue.md §4.1, 2.0.8-t5), to the link's server and port, never
  // filling native mode's; a stage 1 given no Core walks on the link as before.
  // Its last whole pass kept beside the saved sources, so a restart doesn't walk again within twelve hours (2.1.2-t9).
  const coreIdNow = () => { const k = deps.core ? deps.core() : null; return k && k.coreId ? String(k.coreId) : ""; };
  const editFacts = createEditFacts({ link, inTurn, log, on: c.on, known, keep: deps.roonRelease || null, now: deps.now,
    saved: deps.cache && typeof deps.cache.sibling === "function" ? savedFor(deps.cache.sibling("roon-walk.json"), coreIdNow) : null,
    fresh: deps.core ? createWalkConnections({ core: deps.core, port: link && link.port ? link.port() : undefined, log }).open : null });
  // v1.9.70-t1 (album-credits.md §2.1): an album's credits as your server shows them, read when its page asks.
  const credits = createRoonCredits({ link, inTurn, log, known, off, keyOf: deps.keyOf });
  // v1.9.70-t14 (native-remote.md §16.6): an album's track lengths, read when its page asks.
  const trackTimes = createRoonTrackTimes({ link, inTurn, known, off, on: c.on, keyOf: deps.keyOf, log });
  // N2c-2 (§10.4): Roon's Listen Later in place of Rouen's.
  const listenLater = createLater({ reader: later, link, inTurn, on: c.on, profile: c.acting, chosen: profile, albums: c.inForce, finder, keyOf: deps.keyOf, log, now: deps.now,
    onChange: deps.onLaterChange, first });
  // N2d (§11): Roon's own playlists, made and changed by your server itself.
  const playlists = createPlaylists({ link, inTurn, on: c.on, profile, albums: c.inForce, readOn: c.readOn, keyOf: deps.keyOf, log, first });
  // N2b-2 (§9.2): a catalogue album added by your server itself, found by the same search.
  const adder = createAdder({ link, inTurn, finder, keyOf: deps.keyOf, log, now: deps.now, on: c.on, profile: c.acting, inLibrary: deps.inLibrary || (() => null) });
  // N2e-1 (§12.3): Roon's smart playlists in Rouen — listed, read, played on the official API's zone.
  const smart = createSmart({ link, inTurn, on: c.on, profile, playAs: c.playAs, known, playlists, log, now: deps.now, zone: deps.zone || (() => null) });
  // N2e-2b (§12.7): the one test, a Dynamic Playlist made by hand as a Roon smart playlist.
  const smartMaker = createSmartMaker({ link, inTurn, on: c.on, profile, log });
  // N2e-3a (§12.9): Roon's update tried once by hand, before Rouen's Edit is built on it.
  const smartUpdater = createSmartUpdater({ link, inTurn, on: c.on, profile, log });
  // N2e-3b-3 (§12.16): Rouen's Dynamic Playlists moved onto Roon's smart playlists by themselves.
  // N2e-3b-4 (§12.18): any of Roon's smart playlists edited from Rouen, through the update; the routes reach it by the move.
  const smartEditor = createSmartEditor({ link, inTurn, on: c.on, profile, log });
  const smartMove = createSmartMove({ maker: () => smartMaker, editor: () => smartEditor, on: c.on, connection: () => (link ? link.session() : null), log });
  // N3-0 (§14.1): the zones, outputs and audio devices the connection holds, beside the official zones; no call.
  // It reads nothing of the library, so it waits for no library read: native mode on is enough (the review).
  const zoneProbe = createZoneProbe({ link, inTurn, log, off: () => (c.on() ? null : "Native mode is off."), zones: deps.zones || (() => []) });
  // N7-0 (§16.4, v1.9.70-t3): the reads full native mode rests on, each once, by hand; nothing written.
  const readsProbe = createReadsProbe({ link, inTurn, log, off, known, keyOf: deps.keyOf, zones: deps.zones || (() => []), profile });
  // Plays on (plays-on.md §4, candidate a): the library records that credit an artist, read by hand; nothing written.
  const playsOnProbe = createPlaysOnProbe({ link, inTurn, log, off, known, profile });
  // Recently added (recently-added.md §3, 2.0.6-t5): the library in Roon's order of date added, read by hand; nothing written.
  const addedProbe = createAddedProbe({ link, inTurn, log, off, known, profile });
  // Labels' Focus (labels.md §6, 2.0.9-t26, L3): Roon's Focus → Labels for the library, read by hand; nothing written.
  const labelFocus = createLabelFocusProbe({ link, inTurn, log, off, profile });
  // Focus counted as Roon counts it (shelf-focus.md §4, 2.0.10-t3): each album's formats, rates, bit depths and channel
  // layouts from Roon's own Focus, read after each library read in the background; nothing written.
  const formatSets = createFormatSets({ link, inTurn, log, on: c.on, profile, onFacts: c.onFacts, now: deps.now, enabled: !!deps.formatSets });
  // Suggestions from Roon (roon-suggestions.md §4, 2.0.6-t17): See also, similar artists and Roon's search, read by hand.
  const suggestProbe = createSuggestProbe({ link, inTurn, log, off, known, keyOf: deps.keyOf, zones: deps.zones || (() => []), profile });
  // Roon's album review (native-remote.md §16.8, 2.0.9): where the Album keeps it, read by hand; nothing written.
  const reviewProbe = createReviewProbe({ link, inTurn, log, off, known, keyOf: deps.keyOf });
  // And then Roon's own review on the album view (§16.8): GetLocalizedEntityText, as Roon's own album page asks for it.
  const review = createReview({ link, inTurn, log, off, on: c.on, known, keyOf: deps.keyOf });
  // Appears on (plays-on.md §6, v2.0.3-t3): the probe made a read — the library records crediting an artist, kept per artist.
  const appearsOn = createAppearsOn({ link, inTurn, log, off, known, profile, now: deps.now });
  // Playlist artists (playlist-artists.md, v2.0.3-t4): each track's own artist in a Roon playlist, read when its page asks.
  const playlistArtists = createPlaylistArtists({ link, inTurn, on: c.on, profile, known, playlists, log, now: deps.now });
  // N3-2 (§14.3): play, pause, skip, seek, volume, shuffle, repeat and Radio sent to the server itself; believed by the official zone.
  const transport = createTransport({ link, inTurn, log, on: c.on, zone: deps.zone || (() => null), now: deps.now, first });
  // Devices (§19.8, 2.0.10-t9): grouping, transfer, pause and mute all, standby and the convenience switch, through the server.
  const devices = createDevices({ link, inTurn, log, on: c.on, zone: deps.zone || (() => null), now: deps.now });
  // N3-3b (§15.6): a zone's crossfade, volume levelling and sleep timer, read from the Zone the connection holds.
  const zoneSettings = createZoneSettings({ link, on: c.on });
  // The signal path on Now playing (signal-path.md, v2.0.3-t15): read from the Zone the connection holds.
  const signalPath = createSignalPath({ link, on: c.on });
  // An album's versions (album-versions.md, v2.0.3-t16): read when its page asks, a version's tracks, and one played whole;
  // and the probe of what makes one the default one (§5), by hand.
  const versions = createVersions({ link, inTurn, log, known, off, on: c.on, keyOf: deps.keyOf, now: deps.now });
  const versionsProbe = createVersionsProbe({ link, inTurn, log, off, versions });
  // A library album played by the server's own PlayAlbum (native-remote.md §19.4, 2.0.10-t4), and a playlist by PlayPlaylist (§19.10).
  // A playlist waits for no library read, but for the check after an update as everything sent does.
  const playlistOff = () => (!c.on() ? "Native mode is off." : c.checking && c.checking() ? "Native mode is checking your server after an update." : null);
  const play = createPlay({ link, inTurn, log, off, playlistOff, inForce: c.inForce, profile, playAs: c.playAs, sent: c.sent, playlists, zone: deps.zone || (() => null), first });
  // The playlist list and a playlist's page from the server's own playlists (§19.11, 2.0.10-t12).
  const playlistPage = createPlaylistPage({ link, inTurn, off: playlistOff, playlists, profile, known, log });
  // TIDAL's and Qobuz's menus and lists from the server's own browse (§19.12, 2.0.10-t13), an album opened from one of
  // them (§19.13, 2.0.10-t14), an artist's page and its albums (§19.14, 2.0.10-t15): no library read waited for.
  const levels = createStreamingLevels({ link, inTurn, off: playlistOff, log });
  // Their plays by the server's own Transport, on the very objects shown (§19.17, 2.0.10-t18).
  const artist = createStreamingArtist({ levels, log });
  const streamingPlaylist = createStreamingPlaylist({ levels, rows: (s, oid) => playlistPage.rowsOf(s, oid), log });
  const streamingAlbum = createStreamingAlbum({ levels, artist, playlist: streamingPlaylist, link, inTurn, off: playlistOff, log });
  // Roon's search as the streaming screen shows it, and its lists (§19.18, 2.0.10-t19).
  const streamingSearch = createStreamingSearch({ link, inTurn, off: playlistOff, profile, log });
  // A box set's disc's own review (box-sets.md §4.1, 2.1.2-t17): the library's album of its title, else Roon's search's.
  const discReview = createDiscReview({ review, search: streamingSearch, link, keyOf: deps.keyOf, log });
  // What it opens and plays: an album's versions and pages, and their plays and a track's (§19.19, 2.0.10-t20).
  // An artist's page from it (§19.22, 2.0.10-t23): a library album query, named from the library read.
  const searchArtist = createSearchArtist({ search: streamingSearch, link, inTurn, off, known, profile, log, now: deps.now });
  const searchOpen = createSearchOpen({ search: streamingSearch, artist: searchArtist, album: streamingAlbum, playlist: streamingPlaylist, play: () => play, off: playlistOff, log });
  const streamingLevels = Object.assign(streamingAlbum, createStreamingPlay({ levels, album: streamingAlbum, playlist: streamingPlaylist, artist, play: () => play }),
    { search: searchOpen.search, seen: streamingSearch.seen, searchPlay: searchOpen.play, searchPlayTrack: searchOpen.playTrack,
      // Which of them the server's own browse root lists (§19.31, 2.0.10-t39): read from what it sent, nothing asked.
      offered: createStreamingOffered({ link, off: playlistOff }).offered });
  // A library album's page from the server's own album, and its tracks played by PlayTrack (§19.5, 2.0.10-t5).
  const albumPage = createAlbumPage({ link, inTurn, log, off, on: c.on, inForce: c.inForce, sent: c.sent, sentOff: playlistOff });
  // A version's own page and its plays (album-versions.md §3.3, 2.1.2-t11): the copy versions.js finds, played as a
  // TIDAL album is (play.js streamed) and its tracks as a playlist's (playlistTrack).
  const versionPage = createVersionPage({ link, inTurn, log, off, on: c.on, versions, play: () => play });
  // A playlist's items moved and removed, tried once by hand on a playlist it makes and deletes (playlist-edit.md §3).
  const playlistEditProbe = createPlaylistEditProbe({ link, inTurn, off, profile, albums: c.inForce, playlists, log });
  // A Roon profile made and renamed, tried once by hand (profiles.md §13.6, P3-probe).
  const profileProbe = createProfileProbe({ link, inTurn, off, playlists, log });
  // A queue's last track moved and back, and removed when asked, tried once by hand (queue-select.md §2).
  const queueEditProbe = createQueueEditProbe({ link, inTurn, off, zones: deps.zones || (() => []), log,
    official: (zoneId) => readOfficialQueue(deps.officialCore ? deps.officialCore() : null, zoneId) });
  // And then from the Queue tab: tracks to come removed, played next or moved to the end, each believed when shown (§1).
  const queueEdit = createQueueEdit({ link, inTurn, on: c.on, zones: deps.zones || (() => []), log, first });
  // The Queue tab's list, the peeks at the next tracks, and play from here, through the server itself (§19.7, 2.0.10-t8).
  const queueRead = createQueueRead({ link, inTurn, on: c.on, zones: deps.zones || (() => []), log, known: c.kept });
  // A Roon profile made and renamed for a Rouen profile (profiles.md §13.2, P3b), the probe's calls, proven.
  const profileWriter = createProfileWriter({ link, inTurn, on: c.on, log });
  // And then from a playlist's page, each change believed when the playlist read back shows it (§4, 2.0.4-t13).
  const playlistEdit = createPlaylistEdit({ link, inTurn, profile, playlists, log, first });
  // N3-3c (§15.7): those settings changed, each believed only when the server shows it.
  const zoneControls = createZoneControls({ link, inTurn, log, on: c.on, now: deps.now });
  // N3-4 (§15.9): each DSP item of the zone's outputs read, and turned on or off, believed only when the server shows it.
  const zoneDsp = createZoneDsp({ link, inTurn, log, on: c.on, now: deps.now });
  // N3-5a (§15.12): an item's settings, on its part, each believed only when the server shows it.
  const dspSettings = createDspSettings({ zoneDsp, link, inTurn, log, on: c.on, now: deps.now });
  // N3-5b (§15.14): one Parametric EQ band's gain, tried by hand, before anything is built on SetSpec.
  const peqTry = createPeqTry({ zoneDsp, link, inTurn, log, on: c.on, zones: deps.zones || (() => []) });
  // N3-5c (§15.15): a Parametric EQ's bands, read afresh on a short connection of its own, and changed on the link.
  const peq = createPeq({ zoneDsp, fresh: createFreshPeq({ core: deps.core || (() => null), log }), link, inTurn, log, on: c.on });
  // Gap 8 (2.1.1-t9, roon-native.md §3): what a hand-run link writes waits for Settings → Updates' Allow write tests. Only
  // the objects handed out are guarded: smartMove keeps the unguarded maker above, so the Dynamic Playlists' move is untouched.
  const writeTests = createWriteTests({ log });
  const byHand = {
    writeTests, smartMaker: guard(writeTests, smartMaker, "make"), smartUpdater: guard(writeTests, smartUpdater, "update"),
    playlistEditProbe: guard(writeTests, playlistEditProbe, "run"), profileProbe: guard(writeTests, profileProbe, "run"),
    queueEditProbe: guard(writeTests, queueEditProbe, "run", (/** @type {any} */ o) => !(o && o.ids)),
    peqTry: guard(writeTests, peqTry, "run", (/** @type {any} */ a) => !!(a && a.send)),
  };
  return { marks, finder, later, smartProbe, editInfoProbe, editFacts, formatSets, credits, trackTimes, listenLater, playlists, adder, smart, smartMaker, smartUpdater, smartMove, zoneProbe, readsProbe, playsOnProbe, addedProbe, labelFocus, suggestProbe, reviewProbe, review, discReview, appearsOn, playlistArtists, transport, devices, zoneSettings, zoneControls,
    zoneDsp, dspSettings, peqTry, peq, signalPath, versions, versionsProbe, versionPage, playlistEditProbe, playlistEdit, profileProbe, profileWriter, queueEditProbe, queueEdit, queueRead, play, albumPage, playlistPage, streamingLevels, playlistOff, firstWrites, ...byHand };
}

module.exports = { createServices };
