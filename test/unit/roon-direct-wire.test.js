"use strict";
// ---------------------------------------------------------------------------
// v1.9.11: lib/roon-direct's wire format, held to the upstream it was ported
// from (arthursoares/roon-api-reverse-engineering, MIT, commit 8b67208): its
// own byte vectors (src/proto/flex.ts, encoding.test.ts, frame.ts), its
// captured ConnectRequest, and its captured DEFMETHOD string for the album
// query whose shape the track query follows (catalog/fixtures/
// captured_signatures.json). The vectors are copied here so no test needs the
// upstream checked out.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { writeFlexInt, writeFlexLong, readFlexLong, BinaryReader, BinaryWriter } = require("../../lib/roon-direct/wire");
const { encodeRequest, encodeResponse, FrameParser } = require("../../lib/roon-direct/frame");
const { CONNECT_REQUEST_TEMPLATE } = require("../../lib/roon-direct/connection");
const { SIG, ALLOWED, guarded, ROOT_SERVICE } = require("../../lib/roon-direct/methods");
const { STREAM_READS } = require("../../lib/roon-direct/streaming-sig");
const { parseCallResult } = require("../../lib/roon-direct/remoting");
const { dotnetGuidBytes, plainGuidBytes, brokerIdCandidates } = require("../../lib/roon-direct/brokerid");

const hex = (arr) => Buffer.from(arr).toString("hex");
const flexInt = (v) => { const o = []; writeFlexInt(o, v); return hex(o); };
const flexLong = (v) => { const o = []; writeFlexLong(o, v); return hex(o); };

test("flex integers: big-endian base-128, as RemotingUtils writes them", () => {
  assert.equal(flexInt(0), "00");
  assert.equal(flexInt(127), "7f");
  assert.equal(flexInt(143), "810f", "the upstream's own example: (1<<7)|15");
  assert.equal(flexInt(16383), "ff7f");
  assert.equal(flexInt(16384), "818000");
  assert.equal(flexInt(-1), "8fffffff7f", "the null length is the uint32 0xFFFFFFFF");
  assert.equal(flexLong(0n), "00");
  assert.equal(flexLong(123456789012n), "83cbf4e4b414", "an object id past 2^32, worked out by hand");
  for (const v of [0, 1, 127, 128, 300, 16384, 2097151, 2097152, 268435455, 268435456, 0xffffffff]) {
    assert.equal(new BinaryReader(Buffer.from(flexInt(v), "hex")).flexInt(), v >>> 0, "round trip " + v);
  }
  for (const v of [0n, 1n, 1000n, 2n ** 53n + 1n, 2n ** 63n]) {
    const r = readFlexLong(Buffer.from(flexLong(v), "hex"), 0);
    assert.equal(r[0], v, "round trip " + v);
  }
  assert.equal(readFlexLong(Buffer.from("81", "hex"), 0), null, "a long cut short is not invented");
});

test("reader and writer: the upstream's encoding vectors", () => {
  const sooid = Buffer.from("0116", "hex");
  assert.equal(new BinaryWriter().sooid(sooid).toBuffer().toString("hex"), "020116");
  assert.equal(new BinaryWriter().string("joão").toBuffer().toString("hex"), "056a6fc3a36f");
  assert.equal(new BinaryWriter().string(null).toBuffer().toString("hex"), "8fffffff7f");
  const r = new BinaryReader(Buffer.from("033f0116" + "8fffffff7f" + "012a" + "02" + "2a", "hex"));
  assert.equal(r.optionalSooid().toString("hex"), "3f0116");
  assert.equal(r.optionalSooid(), null);
  assert.equal(r.optionalInteger(), 42);
  assert.equal(r.optionalBoolean(), null, "2 is null for a nullable bool");
  assert.equal(r.integer(), 42);
  assert.equal(r.remaining, 0);
  assert.throws(() => new BinaryReader(Buffer.from("05ab", "hex")).string(), RangeError, "a string longer than the bytes left is refused");
  assert.equal(new BinaryReader(new BinaryWriter().string("Sooloos").toBuffer()).string(), "Sooloos");
});

test("frames: requests, responses, and a parser that waits for whole frames", () => {
  assert.equal(encodeRequest(6, Buffer.from("ab", "hex"), null).toString("hex"), "0601ab", "DEFMETHOD, no reply wanted");
  assert.equal(encodeRequest(3, Buffer.from("ab", "hex"), 5).toString("hex"), "430501ab", "CALL expecting reply 5");
  assert.equal(encodeResponse(9, Buffer.alloc(0)).toString("hex"), "c00900", "the empty acknowledgement");
  const two = Buffer.concat([encodeRequest(3, Buffer.alloc(200, 1), 300), encodeResponse(7, Buffer.from("ok"))]);
  const p = new FrameParser();
  const got = [];
  for (const b of two) got.push(...p.push(Buffer.from([b])));   // one byte at a time
  assert.equal(got.length, 2);
  assert.deepEqual([got[0].isResponse, got[0].cmd, got[0].rid, got[0].body.length], [false, 3, 300, 200]);
  assert.deepEqual([got[1].isResponse, got[1].isFinal, got[1].rid, got[1].body.toString()], [true, true, 7, "ok"]);
  assert.throws(() => new FrameParser(100).push(encodeRequest(3, Buffer.alloc(101), 1)), /over the 100-byte limit/);
});

test("the ConnectRequest is the official client's, but for its name", () => {
  // The upstream's template, as captured (connection.ts, commit 8b67208).
  const upstream = "470181670000000100012c536f6f6c6f6f732e4d73672e446973747269627574656442726f6b65722e436f6e6e6563745265717565737424840e436c69656e7442726f6b65724964XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX228110436c69656e7442726f6b65724e616d650000000848512d30303435321b810f50726f746f636f6c56657273696f6e0000000232383e810c50726f746f636f6c48617368000000286161656464323265326536653435323233316537346464333039666662396432376139373531656420810c436c69656e744272616e63680000000a70726f64756374696f6e05030503";
  const name = (s) => s.replace(Buffer.from("HQ-00452").toString("hex"), "").replace(Buffer.from("RouenApp").toString("hex"), "");
  assert.equal(CONNECT_REQUEST_TEMPLATE.length, upstream.length, "a length byte would have moved");
  assert.equal(name(CONNECT_REQUEST_TEMPLATE), name(upstream), "only the client name differs");
  assert.ok(CONNECT_REQUEST_TEMPLATE.includes(Buffer.from("RouenApp").toString("hex")));
  const f = new FrameParser().push(Buffer.from(CONNECT_REQUEST_TEMPLATE.replace(/X{32}/, "00".repeat(16)), "hex"));
  assert.equal(f.length, 1, "the template parses as one whole SENDMSG frame");
  assert.equal(f[0].cmd, 7);
});

test("the allowlist: the signatures, and a guard that refuses the rest", async () => {
  const TRANSPORT = [SIG.zonePlay, SIG.zonePause, SIG.zonePlayPause, SIG.zoneStop, SIG.zoneNext, SIG.zonePrevious, SIG.zoneSeek, SIG.zoneShuffle,
    SIG.zoneLoop, SIG.zoneRadio, SIG.endpointVolume, SIG.endpointVolumeBy, SIG.endpointMute];
  // N3-3a's two reads (§15.1, v1.9.66).
  const SETTINGS = [SIG.configInfo, SIG.dspConfig];
  // N3-3c's four zone writes (§15.7, v1.9.66-t7): the catalogue's strings (catalog.authoritative.json, 8b67208). t7's
  // fifth, DspConfig::SetEnabled, a master MUSE never shows, is no longer allowed (§15.8, v1.9.66-t8).
  const ZONE_SETTINGS = [SIG.zoneCrossfade, SIG.zoneLeveling, SIG.zoneLevelTarget, SIG.zoneSleep];
  // N3-4's write (§15.9, v1.9.66-t9): a DSP item on or off, the catalogue's string.
  const DSP_ITEMS = [SIG.dspItemEnabled];
  // N3-5a's nine (§15.12, v1.9.66-t12): an item's settings on its part, the catalogue's strings (the DSD modulator's left
  // until it is recorded, the review).
  const DSP_SETTINGS = [SIG.dspHeadroomGain, SIG.dspHeadroomClipping, SIG.dspCrossfeedPreset, SIG.dspCrossfeedCut, SIG.dspCrossfeedFeed, SIG.dspSrcMode,
    SIG.dspSrcFilter, SIG.dspSrcDsdToPcm, SIG.dspSrcRule];
  // N3-5b's one (§15.14, v1.9.66-t14): a Parametric EQ's bands, sent whole, tried by hand first.
  const DSP_PEQ = [SIG.dspPeqSpec];
  // The official client's captured album query, whose shape the track query follows.
  const capturedAlbum = "Sooloos.Broker.Api.Library::VirtualAlbumQuery(System.Sooid, Sooloos.Broker.Api.AlbumQueryCriteria, Sooloos.Broker.Api.VirtualQueryParameters, Base.ResultCallback<Sooloos.Broker.Api.VirtualAlbumLiteQuery>)";
  assert.equal(SIG.trackQuery, capturedAlbum.replace(/Album/g, "Track"));
  assert.equal(SIG.retainPage, "Sooloos.Broker.Api.VirtualTrackLiteQuery::RetainPage(int, Base.ResultCallback)");
  assert.equal(SIG.albumQuery, capturedAlbum, "the album query (v1.9.13) is the captured string itself");
  assert.equal(SIG.albumDispose, "Sooloos.Broker.Api.VirtualAlbumLiteQuery::Dispose()");
  assert.equal(SIG.albumRetainPage, "Sooloos.Broker.Api.VirtualAlbumLiteQuery::RetainPage(int, Base.ResultCallback)", "the official client's captured string");
  // The eight dev/design/roon-native.md §4 names for stage 0 (v1.9.16), the two hearts of
  // dev/design/native-remote.md §8.2 (v1.9.27), N2b-1's search and its Dispose (§9.1, v1.9.32,
  // read only), N2c-0's read of Roon's Listen Later (§10.1, v1.9.36), and N2b-2's add to the library
  // (§9.2, v1.9.41), N2d's five playlist writes (§11.2, v1.9.42), N2c-2's Listen Later write (§10.4, v1.9.45) and
  // N2e-0's four playlist-item reads (§12.1, v1.9.50), N2e-1's play of a playlist (§12.3, v1.9.51) and N2e-2b's smart
  // playlist made by hand (§12.7, v1.9.53) and N2e-3a's update of one by hand (§12.9, v1.9.55), and N3-2's thirteen
  // transport calls (§14.3, v1.9.65), N3-3a's two reads (§15.1, v1.9.66) and N3-3c's four zone writes (§15.7,
  // v1.9.66-t7, less t7's DSP master in t8, §15.8) and N3-4's DSP item write (§15.9, v1.9.66-t9) and N3-5a's
  // nine settings (§15.12, v1.9.66-t12) and N3-5b's Parametric EQ (§15.14, v1.9.66-t14), and t3's read of a few albums'
  // edit info (dev/design/catalogue.md §4, v1.9.67-t3), and an album's tracks' edit info for their credits (album-credits.md §2.1,
  // v1.9.70-t1), and N7-0's six reads (native-remote.md §16.4, v1.9.70-t3); another is a design change first.
  // 2.0.4-t12 (playlist-edit.md §2-3): a playlist's items moved and removed, the catalogue's strings, by the probe first.
  const PLAYLIST_EDIT = [SIG.moveItems, SIG.removeItems];
  // P3-probe (profiles.md §13.5): a Roon profile made and renamed, the catalogue's strings, by the probe first; never a delete.
  // 2.1.1-t8 (the owner, 2026-12-15, profiles.md "Deleting, both ways"): never a delete. 2.0.8-t7's Profile::Delete is
  // gone, the probe's included: a Roon profile deleted can't be got back. Refused below.
  const PROFILES = [SIG.createProfile, SIG.editProfile];
  assert.deepEqual(PROFILES.map((x) => x.replace(/Sooloos\.Broker\.Api\./g, "")), ["Account::CreateProfile(ProfileCreate, Base.ResultCallback<Profile>)",
    "Profile::Edit(ProfileEdit, Base.ResultCallback)"]);
  // 2.0.9-t10 (queue-select.md §2): a queue's tracks moved and removed, the catalogue's strings, by the probe first.
  const QUEUE_EDIT = [SIG.queueMoveItems, SIG.queueRemoveItems];
  assert.deepEqual(QUEUE_EDIT.map((x) => x.replace(/Sooloos\.Broker\.Api\.|System\.Collections\.Generic\./g, "")), [
    "Queue::MoveItems(IEnumerable<TransportItem>, InsertionPoint, TransportItem, Base.ResultCallback)", "Queue::RemoveItems(IEnumerable<TransportItem>)"]);
  // 2.0.10-t8 (native-remote.md §19.7): play from a queue item on, as the official API's own play_from_here calls it.
  const QUEUE_PLAY = [SIG.queuePlayFromHere];
  assert.deepEqual(QUEUE_PLAY.map((x) => x.replace(/Sooloos\.Broker\.Api\./g, "")), ["Queue::PlayFromHere(long)"]);
  const READS_N7 = [SIG.queueItems, SIG.getAlbum, SIG.albumTrackLites, SIG.getPerformer, SIG.toplevelGenres, SIG.allTagLites];
  assert.deepEqual(READS_N7.map((x) => x.replace(/Sooloos\.Broker\.Api\.|System\.Collections\.Generic\./g, "")), [
    "Queue::GetItems(Base.ResultCallback<IList<TransportItem>>)", "Library::GetAlbum(AlbumBase, Base.ResultCallback<Album>)",
    "Library::GetAlbumTrackLites(AlbumBase, Base.ResultCallback<IList<TrackLite>>)", "Library::GetPerformer(PerformerBase, Base.ResultCallback<Performer>)",
    "Library::GetToplevelGenres(GetGenreParameters, Base.ResultCallback<ToplevelGenres>)", "Library::GetAllTagLites(Profile, Base.ResultCallback<DataList<TagLite>>)"],
  "the catalogue's strings (8b67208), each a read with an answer");
  // 2.0.9 (native-remote.md §16.8): an album's review, as Roon's own album page asks it (review.js), read only.
  const REVIEW = [SIG.localizedEntityText];
  assert.deepEqual(REVIEW.map((x) => x.replace(/Sooloos\.Broker\.Api\.|System\.Collections\.Generic\./g, "")),
    ["Library::GetLocalizedEntityText(System.Sooid?, long, string, IList<string>, Base.ResultCallback<LocalizedDescriptionContainer>)"]);
  // 2.0.10-t3 (shelf-focus.md §4.1): Roon's own Focus, read after a library read (format-sets.js) — until then the labels
  // probe's alone, through focusProbe().
  const FOCUS = [SIG.albumQueryInfo, SIG.albumQueryInfoDispose];
  assert.deepEqual(FOCUS.map((x) => x.replace(/Sooloos\.Broker\.Api\./g, "")), [
    "Library::GetAlbumQueryInfo(System.Sooid, AlbumQueryCriteria, Base.ResultCallback<AlbumQueryInfo>)", "AlbumQueryInfo::Dispose()"]);
  // 2.0.10-t9 (native-remote.md §19.8): grouping, transfer, pause all, standby and the convenience switch, TypeDirectory's
  // strings, each as the official API's own handler calls it (TransportService_3).
  const DEVICES = [SIG.linkEndpoints, SIG.unlinkEndpoints, SIG.transferZone, SIG.pauseZones, SIG.endpointStandby, SIG.endpointSwitch,
    SIG.controlStandby, SIG.controlToggle, SIG.controlSwitch];
  assert.deepEqual(DEVICES.map((x) => x.replace(/Sooloos\.Broker\.Api\.|System\.Collections\.Generic\./g, "")), [
    "Transport::LinkEndpoints(Zone, IEnumerable<Endpoint>, Base.ResultCallback)", "Transport::UnlinkEndpoints(IEnumerable<Endpoint>, Base.ResultCallback)",
    "Transport::Transfer(Zone, Zone, Base.ResultCallback)", "Transport::PauseZones()", "Endpoint::Standby()", "Endpoint::ConvenienceSwitch(Base.ResultCallback)",
    "SourceControl::Standby()", "SourceControl::ToggleStandby()", "SourceControl::ConvenienceSwitch(Base.ResultCallback)"]);
  // 2.0.10-t24 (native-remote.md §19.23): Start Radio and an artist's Shuffle, as Roon's own browse sends them
  // (Universe.cs PlayAlbum/PlayPlaylist/PlayArtist), TypeDirectory's string.
  const SWIM = [SIG.playSwim];
  assert.deepEqual(SWIM.map((x) => x.replace(/Sooloos\.Broker\.Api\./g, "")),
    ["Transport::PlaySwim(Zone, System.Sooid, SwimParameters, Base.ResultCallback<PlayFeedback>)"]);
  assert.deepEqual([...ALLOWED].sort(), [SIG.trackQuery, SIG.retainPage, SIG.releasePage, SIG.dispose, SIG.albumQuery, SIG.albumDispose, SIG.albumEditInfo, SIG.trackEditInfo,
    ...READS_N7,
    SIG.albumRetainPage, SIG.albumReleasePage, SIG.favoriteAlbums, SIG.favoriteTrack, SIG.unifiedSearch, SIG.searchDispose,
    SIG.getListenLater, SIG.addToLibrary, SIG.createPlaylist, SIG.insertTracks, SIG.insertAlbums, SIG.renamePlaylist, SIG.deletePlaylist, SIG.setListenLater,
    SIG.playlistItems, SIG.playlistItemsRetainPage, SIG.playlistItemsReleasePage, SIG.playlistItemsDispose, SIG.playPlaylist, SIG.playAlbum, SIG.playTrack, SIG.albumTrackLitesIncludingHidden,
    SIG.createSmartPlaylist, SIG.updateSmartPlaylist, ...PLAYLIST_EDIT, ...QUEUE_EDIT, ...QUEUE_PLAY, ...PROFILES, ...TRANSPORT, ...SETTINGS, ...ZONE_SETTINGS, ...DSP_ITEMS, ...DSP_SETTINGS, ...DSP_PEQ, ...REVIEW, ...FOCUS, ...DEVICES, ...STREAM_READS, ...SWIM].sort());
  assert.equal(SIG.dspPeqSpec, "Sooloos.Broker.Api.ParametricEqualizerItem::SetSpec(Sooloos.Broker.Api.ParametricEqualizerSpec, bool, Base.ResultCallback)",
    "the catalogue's string (8b67208)");
  assert.deepEqual(DSP_SETTINGS.map((x) => x.replace(/Sooloos\.Broker\.Api\./g, "")), ["HeadroomAdjustmentItem::SetGainDb(double, Base.ResultCallback)",
    "HeadroomAdjustmentItem::SetClippingIndicator(bool, Base.ResultCallback)", "BS2BItem::SetPreset(string, Base.ResultCallback)",
    "BS2BItem::SetCutFrequency(int, Base.ResultCallback)", "BS2BItem::SetFeedLevelDb(double, Base.ResultCallback)",
    "SampleRateConversionItem::SetSampleRateConversionMode(string, Base.ResultCallback)", "SampleRateConversionItem::SetSRCFilterType(string, Base.ResultCallback)",
    "SampleRateConversionItem::SetDsdToPcmFilter(string, Base.ResultCallback)",
    "SampleRateConversionRule::SetOutputSampleRate(int?, Base.ResultCallback)"]);
  assert.deepEqual(ZONE_SETTINGS.map((x) => x.replace(/Sooloos\.Broker\.Api\./g, "")), ["Zone::SetCrossFade(int)",
    "Zone::SetVolumeLeveling(VolumeLeveling)", "Zone::SetVolumeLevelingTargetLevel(double)",
    "Zone::SetSleepTimer(bool?, int?, Base.ResultCallback)"]);
  assert.ok(![...ALLOWED].some((x) => x.includes("DspConfig::SetEnabled")), "t7's DSP master can't be sent (§15.8)");
  assert.equal(SIG.dspItemEnabled, "Sooloos.Broker.Api.DspConfigItem::SetEnabled(bool, Base.ResultCallback)");
  assert.deepEqual(SETTINGS.map((x) => x.replace(/Sooloos\.Broker\.Api\./g, "")), ["AudioDeviceCommonConfig::GetConfigInfo(Base.ResultCallback<AudioDeviceCommonConfigInfo>)",
    "AudioDeviceCommonConfig::GetDspConfig(Base.ResultCallback<DspConfig>)"]);
  assert.equal(SIG.albumEditInfo, "Sooloos.Broker.Api.Library::GetMultiAlbumEditInfo(Sooloos.Broker.Api.AlbumEditInfoParameters, Base.ResultCallback<System.Collections.Generic.IList<Sooloos.Broker.Api.AlbumEditInfo>>)",
    "the catalogue's string, a read (catalogue.md §4)");
  assert.equal(SIG.trackEditInfo, "Sooloos.Broker.Api.Library::GetTrackEditInfo(Sooloos.Broker.Api.AlbumBase, Base.ResultCallback<System.Collections.Generic.IList<Sooloos.Broker.Api.TrackEditInfo>>)",
    "the catalogue's string, the album overload: a read (album-credits.md §2.1)");
  assert.equal(SIG.getListenLater, "Sooloos.Broker.Api.Library::GetListenLater(Sooloos.Broker.Api.Profile, System.Collections.Generic.IList<string>, Base.ResultCallback<Sooloos.Broker.Api.DataList<Sooloos.Broker.Api.ListenLaterItem>>)");
  assert.equal(SIG.unifiedSearch, "Sooloos.Broker.Api.Library::UnifiedSearch(Sooloos.Broker.Api.SearchParameters, Base.ResultCallback<Sooloos.Broker.Api.UnifiedSearchResults>)");
  assert.equal(SIG.searchDispose, "Sooloos.Broker.Api.UnifiedSearchResults::Dispose()");
  // N3-2's (§14.3): every one a write, on the Zone or the Endpoint, as upstream's generated client names them.
  assert.deepEqual(TRANSPORT.map((x) => x.replace("Sooloos.Broker.Api.", "")), ["Zone::Play()", "Zone::Pause()", "Zone::PlayPause()", "Zone::Stop()",
    "Zone::Next()", "Zone::Previous()", "Zone::Seek(int, Base.ResultCallback)", "Zone::SetShuffle(bool)",
    "Zone::SetLoop(Sooloos.Broker.Api.LoopMode)", "Zone::SetAutoSwim(bool)", "Endpoint::SetVolumeDouble(double, Base.ResultCallback)",
    "Endpoint::IncrementVolumeDouble(double, Base.ResultCallback)", "Endpoint::SetMute(bool)"]);
  // The reads whose names hold a write's word ("Playlist" holds "Play"; "AlbumEditInfo" holds "Edit"), named so the
  // pattern stays as wide as it was. "TrackEditInfo" holds "Edit" too (v1.9.70-t1): a read.
  // TIDAL's and Qobuz's list reads (§19.12, 2.0.10-t13) are every one a Get, and "…Playlists" holds "Play" too.
  assert.ok(STREAM_READS.length === 39 && STREAM_READS.every((x) => /^Sooloos\.Broker\.Api\.(Tidal|Qobuz)::Get[A-Za-z]+\(/.test(x) && x.includes("Base.ResultCallback<")),
    "39 reads, each a service's Get…, each answering");
  const READS = [SIG.playlistItems, SIG.playlistItemsRetainPage, SIG.playlistItemsReleasePage, SIG.playlistItemsDispose, SIG.albumEditInfo, SIG.trackEditInfo, ...STREAM_READS];
  const writes = [...ALLOWED].filter((sig) => !READS.includes(sig) && !TRANSPORT.includes(sig)
    && /FavoriteOrBan|AddToLibrary|Edit|Play|Set|Remove|Delete|Ban\b|Create|Insert|Rename|Move/.test(sig));
  assert.deepEqual(writes.sort(), [SIG.favoriteAlbums, SIG.favoriteTrack, SIG.addToLibrary, SIG.createPlaylist, SIG.insertTracks, SIG.insertAlbums,
    SIG.renamePlaylist, SIG.deletePlaylist, SIG.setListenLater, SIG.playPlaylist, SIG.playAlbum, SIG.playTrack, SIG.createSmartPlaylist, SIG.updateSmartPlaylist, ...PLAYLIST_EDIT, ...QUEUE_EDIT, ...QUEUE_PLAY, ...PROFILES, ...ZONE_SETTINGS,
    ...DSP_ITEMS, ...DSP_SETTINGS, ...DSP_PEQ, ...SWIM].sort(),
  "the only writes beside transport are the two hearts, the add, the five playlist calls, Listen Later's, a playlist's play, an album version's play (album-versions.md §4), a track's play (native-remote.md §19.5), a smart playlist made and updated, a playlist's items moved and removed (playlist-edit.md §2), a queue's tracks moved and removed (queue-select.md §2), a play from a queue item on (native-remote.md §19.7), Start Radio and an artist's Shuffle (native-remote.md §19.23), a Roon profile made and renamed, never deleted (profiles.md §13.5, 2.1.1-t8), N3-3c's four zone settings, N3-4's DSP item, N3-5a's nine settings and N3-5b's Parametric EQ");
  assert.equal(SIG.playAlbum, "Sooloos.Broker.Api.Transport::PlayAlbum(Sooloos.Broker.Api.Zone, System.Sooid, Sooloos.Broker.Api.PlayParameters, Sooloos.Broker.Api.AlbumBase, bool, bool, Base.ResultCallback<Sooloos.Broker.Api.PlayFeedback>)",
    "the catalogue's string (8b67208): PlayAlbum(zone, profileid, parameters, album, favoritesonly, includehidden, cb)");
  assert.equal(SIG.setListenLater, "Sooloos.Broker.Api.Library::SetListenLaterState(System.Sooid, System.Collections.Generic.IEnumerable<Sooloos.Broker.Api.AlbumBase>, Sooloos.Broker.Api.ListenLaterState, Base.ResultCallback)");
  assert.equal(SIG.addToLibrary, "Sooloos.Broker.Api.Library::AddToLibrary(Sooloos.Broker.Api.Profile, System.Collections.Generic.IEnumerable<Sooloos.Broker.Api.AlbumBase>)");
  assert.equal(SIG.favoriteAlbums, "Sooloos.Broker.Api.Library::FavoriteOrBan(System.Sooid, System.Collections.Generic.IEnumerable<Sooloos.Broker.Api.AlbumBase>, Sooloos.Broker.Api.FavoriteBanState, Base.ResultCallback)");
  assert.equal(SIG.favoriteTrack, "Sooloos.Broker.Api.Library::FavoriteOrBan(System.Sooid, Sooloos.Broker.Api.TrackBase, Sooloos.Broker.Api.FavoriteBanState, Base.ResultCallback)");
  const sent = [];
  const fake = { call: async (o, s) => { sent.push(s); return { success: true }; }, callNoReply: (o, s) => sent.push(s), getService: async () => 1n, defineType: () => 1 };
  const g = guarded(/** @type {any} */ (fake));
  await g.call(1n, SIG.retainPage, Buffer.alloc(0));
  // The add's other forms: by an album's session object (found ignored for hearts, §8.2), and by a bare id.
  assert.throws(() => g.callNoReply(1n, "Sooloos.Broker.Api.Library::AddToLibrary(Sooloos.Broker.Api.Profile, Sooloos.Broker.Api.AlbumBase)", Buffer.alloc(0)), /not on the allowlist/);
  assert.throws(() => g.callNoReply(1n, "Sooloos.Broker.Api.Library::AddToLibrary(Sooloos.Broker.Api.Profile, long)", Buffer.alloc(0)), /not on the allowlist/);
  assert.throws(() => g.call(1n, "Sooloos.Broker.Api.Library::FavoriteOrBan(System.Sooid, Sooloos.Broker.Api.PerformerBase, Sooloos.Broker.Api.FavoriteBanState, Base.ResultCallback)", Buffer.alloc(0)), /not on the allowlist/);
  // Zone::Pause() is allowed since v1.9.65 (§14.3), standby since 2.0.10-t9 (§19.8: a device's power, as the official
  // API's standby; not a device setting). Device settings stay as §15 has them: nothing else of a device is written, and
  // the Endpoint's own toggle (the official API never sends it) is not sent.
  assert.throws(() => g.callNoReply(1n, "Sooloos.Broker.Api.Endpoint::ToggleStandby()", Buffer.alloc(0)), /not on the allowlist/);
  assert.throws(() => g.callNoReply(1n, "Sooloos.Broker.Api.Endpoint::SetName(string)", Buffer.alloc(0)), /not on the allowlist/);
  assert.throws(() => g.callNoReply(1n, "Sooloos.Broker.Api.RaatAudioDevice::SetMaxBitsPerSample(int?)", Buffer.alloc(0)), /not on the allowlist/);
  // A Roon profile is never deleted (2.1.1-t8, the owner, 2026-12-15).
  assert.throws(() => g.call(1n, "Sooloos.Broker.Api.Profile::Delete(Base.ResultCallback)", Buffer.alloc(0)), /not on the allowlist/);
  assert.throws(() => g.getService(Buffer.alloc(16)), /only the root service/);
  await g.getService(ROOT_SERVICE);
  assert.deepEqual(sent, [SIG.retainPage], "nothing refused reached the Core");
});

test("call results: the status string first", () => {
  assert.deepEqual(parseCallResult(Buffer.concat([new BinaryWriter().string("Success").toBuffer(), Buffer.from([5])])), { status: "Success", success: true, payload: Buffer.from([5]) });
  assert.equal(parseCallResult(new BinaryWriter().string(null).toBuffer()).success, true, "a null status is success");
  assert.equal(parseCallResult(new BinaryWriter().string("InvalidArgument").toBuffer()).success, false);
  assert.equal(parseCallResult(Buffer.from([0x81])).status, "malformed reply");
});

test("broker ids: the core_id in .NET Guid order, then as written, then one by hand first", () => {
  // the upstream's own example: 01234567-89ab-cdef-0123-456789abcdef -> 67452301ab89efcd0123456789abcdef
  assert.equal(dotnetGuidBytes("01234567-89ab-cdef-0123-456789abcdef").toString("hex"), "67452301ab89efcd0123456789abcdef");
  assert.equal(plainGuidBytes("01234567-89ab-cdef-0123-456789abcdef").toString("hex"), "0123456789abcdef0123456789abcdef");
  assert.equal(dotnetGuidBytes("not a uuid"), null);
  const c = brokerIdCandidates({ coreId: "01234567-89ab-cdef-0123-456789abcdef", override: "AA".repeat(16) });
  assert.deepEqual(c.map((x) => x.label), ["given by hand", "core_id, .NET Guid order", "core_id, as written"]);
  assert.deepEqual(brokerIdCandidates({ override: "zz" }), [], "a malformed override is not tried");
  const same = brokerIdCandidates({ coreId: "00000000-0000-0000-0000-000000000000" });
  assert.equal(same.length, 1, "an id that reads the same both ways is tried once");
});
