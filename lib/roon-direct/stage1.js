// @ts-check
"use strict";
/*
 * stage1.js — Roon direct's switch and its reads (dev/design/roon-native.md
 * §10, §8): whether stage 1's sources are in force, when the album list is
 * read, and what happens after an update or a failure.
 *
 *  - Always on (roon-native.md §11, 2.0.6-t21) but for an install that answered No or ROUEN_NATIVE=off (then
 *    nothing connects). When the path fails (§11.2) it is suspended: the official API serves everything until the
 *    next try, at 04:00, at start, or after an update.
 *  - On records Rouen's version, the Core's version and the Core's id, and reads at once (albums.js).
 *  - Reads over the native remote's one connection (link.js, v1.9.21): it runs while native mode is in use or tried,
 *    and every session it opens is read at once (linkUp) — at the start, after a drop, and after the nightly reconnect.
 *  - Reads again after each library change (indexChanged), at most every `minGapMs`; one read at a time, a change
 *    during one asks for another; a library that changed as it was read, once it has settled (read-timing.js, 2.0.10-t30).
 *  - After an update (owner, 2026-10-14; §8.5): if Rouen's version, the
 *    Core's or the Core itself differs from what was recorded, Roon's sources
 *    are set aside and a read runs as the check. Whole: it stays on, the new
 *    versions are recorded and the check is noted. Failed: suspended.
 *  - A failed read (v1.9.21, dev/design/native-remote.md §3.3) falls back to
 *    Rouen's own answers and the official API's list, says why (`fellBack`),
 *    and deletes the saved sources; it stays on, and the next session or
 *    library change reads again; three in a row on three sessions suspend it.
 *  - Its result is saved (`cache`), so a restart uses it as soon as Rouen has
 *    paired and found nothing updated — never before (the Core's version is
 *    known only then), and never while a check after an update is pending.
 *  - A read is tied to what it was started for (`gen`): turning it off or on,
 *    or an update found at pairing, discards a read already running.
 *
 * Everything outside is passed in (deps), so the whole of it is testable without a Core, a clock or a disk.
 */
// The saved sources' file (file-cache.js, moved out in v1.9.32), still offered from here.
const { fileCache } = require("./file-cache");
const { readAlbumsOn } = require("./albums");
const { adopt } = require("./album-facts");
const { profileFor, household, heartAs, NOBODY, WHY_NOBODY, WHY_HOUSEHOLD } = require("./session");
const { createActing } = require("./acting");
const { objectsView } = require("./objects-view");
const { profileBool, profileBools, sameHearts } = require("./profile-data");
const { createServices } = require("./services");
const { buildIndex, sourceOf, matchReport, serialise, deserialise } = require("./source");
const { stored, sameList, statusOf } = require("./always-on");
const { msUntilHour } = require("./link");
const { createTurns } = require("./turns");
const { MIN_GAP_MS, createChangeWatch } = require("./read-timing");
const { createKept } = require("./kept");
const { createLiveAlbums } = require("./live-albums");

/**
 * @typedef {{ host: string | null, coreId: string | null, coreVersion: string | null }} CoreInfo
 * @typedef {object} Deps
 * @property {{ load(): any, save(v: any): void }} settings  the stored state (settings.json's roonDirect)
 * @property {{ read(): any, write(v: any): void, remove(): void }} cache  the saved sources
 * @property {() => CoreInfo | null} core              the paired Core, as the public API gives it
 * @property {string} rouenVersion
 * @property {() => Array<{ keys: string[], title?: string, artist?: string, imageKey?: string | null }> | null} records  Rouen's albums, once indexed
 * @property {import("./source").KeyOf} keyOf
 * @property {() => void} [onChange]                    the sources in force changed
 * @property {() => void} [onFacts]                     a favourite, format or genre moved in place (shelf-focus.md §2)
 * @property {() => void} [onKept]                      a read kept what it was sent: each page, and at its end, failed or whole (zone-live.js keptMore, #89)
 * @property {{ start(): void, stop(why?: string): void, refresh(): void, cycle(why: string): void, session(): any, status(): any }} [link]
 *                                                    the one connection (link.js); none: read is called with null
 * @property {(session: any, o: { profile: string | null, known: Map<string, import("./albums").RoonAlbum> | null, onRead: (albums: import("./albums").RoonAlbum[]) => void,
 *                               turn: <T>(fn: () => Promise<T>) => Promise<T> }) => Promise<import("./albums").ReadOk | import("./albums").ReadFailed>} [read]
 * @property {() => any} [view]                         what the screens were given of the last read (index.js)
 * @property {() => number} [now]
 * @property {number} [minGapMs]
 * @property {{ rereadMs?: number, retryMs?: number }} [changeWatch]  when a library read as it changed is read again (read-timing.js)
 * @property {(line: string) => void} [log]
 * @property {() => boolean | null} [chosen]  native mode chosen at the one-time choice (login.md §5, v1.9.32); false: never on
 * @property {() => string | null} [emergency]  why native mode must not start (ROUEN_NATIVE=off, always-on.js), or null
 * @property {(title: string, artist: string) => number | null} [inLibrary]  an album's place in the library Rouen plays from (adder.js, v1.9.41)
 * @property {() => void} [onLaterChange]  a read of Roon's own Listen Later found it changed (later.js, v1.9.45)
 * @property {(zoneId: string) => any} [zone]  the official API's zone now, by its id (smart.js's play, v1.9.51)
 * @property {() => any[]} [zones]  the official API's zones now, for the zones probe (v1.9.64, §14.1)
 * @property {() => any} [officialCore]  the paired Core of the official API (RoonApi's core), for the queue ids trial
 *   (queue-select.md §2.2, 2.0.9-t13); null while unpaired
 * @property {(title: string, artist: string) => import("./edit-info").RouenRelease | null} [release]  what Rouen holds of
 *   an album's label, catalogue number and kind, for the edit-info probe (v1.9.67-t3, catalogue.md §4)
 * @property {(records: import("./edit-facts").RoonRelease[], whole: boolean) => any} [roonRelease]  what index.js keeps of a
 *   walk of Roon's edit info (v1.9.67-t4): the cache's "roon" layer, and the labels Rouen had none for
 * @property {() => string | null} [requestProfile]  the Roon profile (hex) paired with the asking device's Rouen profile in
 *   its own routes and its plays, NOBODY when it has none (Guest included), or null outside them: the household's (profiles.md §13.2)
 */

/** @param {Deps} deps */
function createStage1(deps) {
  const now = deps.now || Date.now;
  const read = deps.read || ((/** @type {any} */ s, /** @type {any} */ o) => readAlbumsOn(s, o));
  const link = deps.link || null;
  const minGap = deps.minGapMs === undefined ? MIN_GAP_MS : deps.minGapMs;
  const log = deps.log || (() => {});
  const changed = deps.onChange || (() => {});
  let factsRev = 0; const facts = () => { factsRev++; if (deps.onFacts) deps.onFacts(); };   // the Shelf's (shelf-focus.md §2)
  let st = stored(deps.settings.load());
  /** @type {import("./source").SourceIndex | null} */
  let index = null;
  /** Why a check after an update is due, or null. @type {string | null} */
  let pending = null, actedOn = null;   // the check, and the one paired() last set going
  /** @type {Promise<void> | null} */
  let reading = null;
  let again = false, againForce = false, lastReadAt = 0, gen = 0;
  /** The saved sources, held until pairing shows nothing has been updated. @type {import("./source").SourceIndex | null} */
  let saved = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  /** @type {ReturnType<typeof matchReport> | null} */
  let report = null;
  /** The Core's albums from the last whole read, for the screens' library (library.js). @type {import("./albums").RoonAlbum[] | null} */
  let albums = null;
  /** Why the last read failed and Rouen fell back to the official API, until one succeeds. @type {{ why: string, at: number } | null} */
  let fellBack = null;
  /** The session `albums` was read on (v1.9.28). @type {any} */
  let albumsOn = null;
  // What the server has sent each session of each album (kept.js, moved out in 2.0.10-t32): a later read there takes
  // the rest from it, and what plays alone is said from it.
  const kept = createKept({ link, onKept: deps.onKept });
  /** Favourites pushed on `pushedOn` since its read began, by object id, every profile's: laid over that read's result (the second review). */
  let pushedFav = new Map();
  /** @type {any} */
  let pushedOn = null;
  // One thing at a time on the session's graph (v1.9.27; turns.js, moved out in 2.0.7-t4).
  const inTurn = createTurns();
  const changes = createChangeWatch(Object.assign({ log, request: () => request(true) }, deps.changeWatch));
  // Hearts go only on the list in force: on, checked after any update, and read whole.
  // Who a call acts for, and whose a play is (acting.js, moved out in 2.0.10-t37).
  const { profilesNow, actingFor, playAs } = createActing({ link, deps });
  /** The Roon profile the last library read was made as (§13.2): its `favorite` is that one's; null, the server's first. @type {string | null} */
  let readAs = null;
  const heartsFor = () => { const w = actingFor(); return (/** @type {any} */ a) => heartAs(a, w, readAs); };   // who acts asked once (2.0.9-t15)
  /** Why hearts are not offered, or null. */
  const heartsOff = () => {
    if (actingFor() === NOBODY) return WHY_NOBODY;
    if (profilesNow().length > 1 && !profilesNow().some((p) => p.id === actingFor())) return WHY_HOUSEHOLD;
    // Said here too, so the page says why there is no heart (v1.9.28: there was none, and nothing said).
    if (fellBack) return "Hearts wait for a read of your server's library to succeed; the last one failed (above).";
    if (!albums) return "Hearts wait for your server's library to be read.";
    return null;
  };
  // N2b-1 (native-remote.md §9.1): library albums a read names by reference are known from what the session was
  // sent, once its library has been read whole on it (a failed read records what it saw).
  const knownOn = (/** @type {any} */ s) => (albumsOn === s ? kept.on(s) : null);
  // What s was sent, its read whole or not: what plays alone and its queue (native-remote.md §19.26).
  const keptOn = kept.on;
  const readsOff = () => (!st.on ? "Native mode is off." : pending ? "Native mode is checking your server after an update." : st.suspended ? "Native mode isn't in use: " + st.suspended.why : !albums ? "Your library hasn't been read yet."
    : !link || albumsOn !== link.session() ? "Your library hasn't been read on this connection to your server yet; check again in a minute." : null);
  // The Library and Home's row from the server's own query while the list isn't read (live-albums.js, native-remote.md §19.30).
  // Its tiles wait for what their pages and plays wait for (services' playlistOff, set below once services are made).
  /** @type {() => string | null} */
  let liveOff = () => "Native mode is off.";
  const live = createLiveAlbums({ link, inTurn, kept, profile: () => household(), log, off: () => liveOff() });
  // What native mode does over the connection (services.js, moved out in v1.9.51).
  const { marks, finder, later, smartProbe, editInfoProbe, editFacts, formatSets, credits, trackTimes, listenLater, playlists, adder, smart, smartMaker, smartUpdater, smartMove, zoneProbe, readsProbe, playsOnProbe, addedProbe, labelFocus, suggestProbe, reviewProbe, review, discReview, appearsOn, playlistArtists, transport, devices, zoneSettings, zoneControls, zoneDsp, dspSettings, peqTry, peq, signalPath, versions, versionsProbe, versionPage, playlistEditProbe, playlistEdit, profileProbe, profileWriter, queueEditProbe, queueEdit, queueRead, play, albumPage, playlistPage, streamingLevels, playlistOff, writeTests, firstWrites } = createServices({ link, inTurn, log, deps, heartsOff,
    known: knownOn, kept: keptOn, off: readsOff, on: () => st.on && !(st.suspended && !pending), profile: () => household(), readAs: () => readAs, acting: actingFor, playAs, inForce: () => (st.on && !pending && !fellBack ? albums : null),
    readOn: () => albumsOn, checking: () => !!pending, onFacts: facts, sent: (a) => live.sent(a), writes: { load: () => st.firstWrites, save: (v) => { st.firstWrites = v; deps.settings.save(Object.assign({}, st)); }, since: () => (pending ? null : [st.rouenVersion, st.coreVersion, st.coreId].join("|")) } });
  liveOff = playlistOff;
  /** The session whose pushes are watched for favourites changed elsewhere, and how many came (v1.9.28). @type {any} */
  let watchedOn = null;
  let liveFavourites = 0;
  /**
   * A favourite changed (in your server's own apps, or by a heart of Rouen's): the server pushes the
   * album again to a client it believes holds it. Taken at once, rather than at the next read.
   * @param {any} s  the session
   */
  function watchFavourites(s) {
    if (!s || !s.graph || !s.graph.watchers || watchedOn === s) return;
    watchedOn = s;
    liveFavourites = 0;   // counted for this connection
    s.graph.watchers.add((/** @type {any} */ o, /** @type {Record<string, any>} */ pushed) => {
      if (!/\.AlbumLite$/.test(o.typeName)) return;
      const keys = Object.keys(pushed);
      const key = keys.find((k) => k.endsWith("::IsFavorite"));
      // The whole album again — its AlbumId, which never changes, so no update of a field carries it — is a
      // sparse struct: an IsFavorite left out is no one's favourite, and the graph, which merges, must not
      // keep the one it held (the review). One field sent alone (a rename) says nothing of the favourite.
      const whole = keys.some((k) => k.endsWith("::AlbumId"));
      if (!key && whole) for (const k of Object.keys(o.fields)) if (k.endsWith("::IsFavorite")) delete o.fields[k];
      if (!key && !whole) return;
      const fav = key ? profileBool(pushed[key], /** @type {Buffer} */ (profileFor(s.root, readAs))) : false;
      if (fav === undefined) return;
      // Every Roon profile's, as the read keeps them (profiles.md §5): left out, no one's.
      const by = key ? profileBools(pushed[key]) : {};
      const oid = o.oid.toString();
      if (pushedOn !== s) { pushedFav = new Map(); pushedOn = s; }
      pushedFav.set(oid, { fav, by });
      const sent = kept.on(s);
      const was = sent ? sent.get(oid) : undefined;
      if (!was) return;
      // A heart of Rouen's that the server shows is its own, not a change made elsewhere.
      const own = !!was.albumId && marks.observed(was.albumId, fav, by);
      const rec = albumsOn === s && albums ? albums.find((a) => a.oid === was.oid) : null;
      const moved = fav !== (rec ? rec.favorite : was.favorite) || (by !== undefined && !sameHearts(by, rec ? rec.favBy : was.favBy));   // as Rouen showed it, to any profile (§5)
      was.favorite = fav;
      if (rec) rec.favorite = fav;
      if (by !== undefined) { was.favBy = by; if (rec) rec.favBy = by; }
      if (moved && !own) liveFavourites++;
      if (moved) facts();
    });
  }
  const save = () => { deps.settings.save(Object.assign({}, st)); };
  const refreshReport = () => {
    const recs = index ? deps.records() : null;
    report = recs && index ? matchReport(recs, index) : null;
  };
  /** The nightly try while suspended; reads failed in a row, and the last one's session (§11.2: three, on three). */
  let nightly = /** @type {ReturnType<typeof setTimeout> | null} */ (null), failedReads = 0, failedOn = /** @type {any} */ (null);
  // Always on (§11), but never for an install that answered No (login.md §5), nor with the emergency off.
  const enabled = () => !(deps.chosen && deps.chosen() === false) && !(deps.emergency && deps.emergency());
  if (!enabled()) { turnOff(null); log("off: " + (deps.emergency && deps.emergency() || "native mode wasn't chosen for this Rouen")); }
  if (st.on) {
    // At start a suspended native mode is tried again (§11.2), as the check after an update is.
    if (st.suspended) pending = `Rouen restarted; native mode had stopped: ${st.suspended.why}`;
    // Never read (a new install, or one switched off before 2.0.6-t21): nothing from before to check, only a read.
    else if (st.rouenVersion && st.rouenVersion !== deps.rouenVersion) pending = `Rouen updated from ${st.rouenVersion} to ${deps.rouenVersion}`;
    else {
      const c = deps.cache.read();
      saved = c && c.coreId === st.coreId ? deserialise(c.index) : null;
    }
    if (link) link.start();   // it waits for pairing
  }
  /**
   * Off (`reason` null: the install answered No), or suspended (§11.2: the path failed, `reason` why): nothing native
   * runs, the official API serves everything, and a suspended one is tried again at 04:00, at start, or after an update.
   * @param {string | null} reason
   */
  function turnOff(reason) {
    gen++;
    const was = st.on && !!index && !pending;
    st = Object.assign(stored(null), { on: !!reason, suspended: reason ? { why: reason, at: now() } : null,
      rouenVersion: st.rouenVersion, coreVersion: st.coreVersion, coreId: st.coreId, lastRead: st.lastRead, profile: st.profile, firstWrites: st.firstWrites });
    index = null; saved = null; pending = null; report = null; albums = null; fellBack = null; failedReads = 0;
    if (nightly) { clearTimeout(nightly); nightly = null; }
    if (reason) {
      nightly = setTimeout(() => { nightly = null; retry("the nightly try at 04:00"); }, msUntilHour(4, new Date(now())));
      if (typeof nightly.unref === "function") nightly.unref();
    }
    kept.clear();
    marks.reset();
    editFacts.stop(); formatSets.stop(); changes.stop();
    if (link) link.stop(reason ? "native mode suspended: " + reason : "native mode off");
    if (timer) { clearTimeout(timer); timer = null; }
    try { deps.cache.remove(); } catch (e) { log("could not delete the saved sources: " + (e && /** @type {any} */ (e).message)); }
    save();
    if (reason) log("suspended, on the official API until the next try: " + reason);
    if (was) changed();
  }

  /** A suspended native mode tried again: the link opened and the library read, as a check (§11.2). @param {string} why */
  function retry(why) {
    if (!st.on || !st.suspended || pending) return;
    if (nightly) { clearTimeout(nightly); nightly = null; }
    gen++;
    pending = `Trying native mode again (${why}); it had stopped: ${st.suspended.why}`;
    log(pending);
    if (link) link.start();
    request(true);
  }

  /** A read failed: the official API's list and Rouen's own answers until one succeeds. @param {string} why */
  function fallBack(why) {
    const was = st.on && !!index && !pending;
    index = null; saved = null; report = null; albums = null;
    fellBack = { why, at: now() };
    try { deps.cache.remove(); } catch (e) { log("could not delete the saved sources: " + (e && /** @type {any} */ (e).message)); }
    log("fell back to the official API: " + why);
    if (was) changed();
  }

  function run() {
    const core = deps.core();
    // Not paired yet: pairing calls paired(), which asks again.
    if (!core || !core.coreId) return;
    if (!core.host) { if (!st.suspended || pending) turnOff("Rouen does not know your server's address to connect to (set it in Rouen's container settings)."); return; }
    const session = link ? link.session() : null;
    // Not connected yet (or between sessions): the next session asks (linkUp).
    if (link && !session) { link.refresh(); return; }
    if (timer) { clearTimeout(timer); timer = null; }   // this read is the one it was waiting to start
    const mine = gen;
    const coreId = core.coreId;
    // Each step in a turn of its own, not the read in one (native-remote.md §19.29): a play, a control or a page waits a page.
    reading = (async () => {
      /** @type {import("./albums").ReadOk | import("./albums").ReadFailed} */
      let res;
      // As the household's Roon profile (profiles.md §13.2), every profile's hearts from it (§10.15); with what
      // this session has been sent, which the server does not send twice (v1.9.28).
      const mark = kept.begin(session);   // held from now: what the live wall keeps meanwhile, the read is given (§19.30)
      const known = session ? kept.on(session) : null;
      pushedFav = new Map(); pushedOn = session;
      const as = household();   // readAs follows only a read that succeeds, with the albums it describes (the review)
      /** The hearts answered before its query opened: those it must show (marks.mark, in its first turn). @type {number | null} */
      let upTo = null;
      const turn = /** @type {<T>(fn: () => Promise<T>) => Promise<T>} */ ((fn) => inTurn(() => { if (upTo === null) upTo = marks.mark(); return fn(); }));
      // Each page's albums kept as it lets them go (2.0.10-t33): what plays is said from them before the read ends.
      try { res = await read(session, { profile: as, known, onRead: (list) => kept.keep(session, list), turn }); }
      catch (e) { res = { ok: false, why: String(e && /** @type {any} */ (e).message || e), ms: 0, lifetime: null }; }
      // What it read put in force in a turn of its own: no heart is answered between the list and the screens.
      await inTurn(async () => {
        const got = res.ok ? res.albums : ("seen" in res && res.seen) || [];
        // A favourite pushed while it ran may have come after its album was read: the push is the later word.
        if (pushedOn === session) for (const a of got) { const p = pushedFav.get(a.oid); if (p) { a.favorite = p.fav; if (p.by) a.favBy = p.by; } }
        // Whatever became of it, what it read is not sent again on this session (the review of v1.9.28).
        if (res.ok) kept.renew(session, got, mark);
        else kept.keep(session, got);
        if (mine !== gen || !st.on) return;   // turned off or on, or an update found, while it ran
        lastReadAt = now();
        // Its connection was closed under it on purpose (the nightly reconnect,
        // another Core paired): no fault of the read's, and the next session
        // reads again (linkUp) — a fallback now would flip every screen twice.
        if (!res.ok && link && session && link.session() !== session) return;
        if (changes.after(res)) return;   // short as the library changed under it: not the path failing (2.0.10-t30, §10.4)
        if (!res.ok) {
          const why = /** @type {import("./albums").ReadFailed} */ (res).why;
          if (!session || session !== failedOn) { failedReads++; failedOn = session; }
          if (pending) turnOff(`${pending}, and the check that followed failed: ${why}`);
          else if (failedReads >= 3) turnOff(`three reads of your library failed in a row; the last: ${why}`);
          else fallBack(why);
          return;
        }
        failedReads = 0; failedOn = null;
        // The same list as the screens have (each new session reads it afresh):
        // nothing for them to redo, so they are not told (v1.8.68's rule).
        // Read as another Roon profile (the household's pairing changed): its `favorite` means another's, so hearts set
        // and not yet seen start again (marks.reset), as a change of profile always has (v1.9.28).
        const asChanged = as !== readAs;
        if (asChanged) { readAs = as; marks.reset(); }
        const same = !pending && !fellBack && !!index && !asChanged && sameList(albums, res.albums);
        const list = same ? /** @type {import("./albums").RoonAlbum[]} */ (albums) : res.albums;
        const moved = same && adopt(list, res.albums);   // the objects the records hold kept (shelf-focus.md §2)
        index = buildIndex(list, deps.keyOf);
        albums = list;
        albumsOn = session;
        marks.afterRead(list, upTo);
        editFacts.start(session); formatSets.start(session, list, !same);   // Roon's catalogue facts (t4) and Focus (shelf-focus.md §4), in the background
        fellBack = null;
        if (pending) {
          st.suspended = null;   // a try that succeeded: in use again (§11.2)
          st.checked = { after: pending, at: now() };
          log("checked after an update: " + pending);
          pending = null;
        }
        st.rouenVersion = deps.rouenVersion;
        st.coreVersion = core.coreVersion;
        st.coreId = coreId;
        st.lastRead = { at: now(), ms: res.ms, albums: res.albums.length, pages: res.pages };
        try { deps.cache.write({ coreId, index: serialise(index) }); }
        catch (e) { log("could not save the sources read: " + (e && /** @type {any} */ (e).message)); }
        save();
        refreshReport();
        if (!same) changed();
        else if (moved) facts();
      });
    })().finally(() => {
      reading = null;
      if (again) { const force = againForce; again = againForce = false; request(force); }
    });
  }

  /** @param {boolean} force  read now, whatever the gap */
  function request(force) {
    if (!st.on || (st.suspended && !pending)) return;
    if (reading) { again = true; againForce = againForce || force; return; }
    const wait = lastReadAt + minGap - now();
    if (!force && lastReadAt && wait > 0) {
      if (!timer) {
        timer = setTimeout(() => { timer = null; request(true); }, wait);
        if (typeof timer.unref === "function") timer.unref();
      }
      return;
    }
    run();
  }

  return {
    /** Hearts (marks.js, native-remote.md §8, v1.9.27): over the link, on the list last read. */
    marks, live, factsRev: () => factsRev, actingFor, playAs, objectsHeld: () => objectsView(link), roonProfiles: () => (st.on && !pending && !!index ? { profiles: profilesNow(), chosen: household(), former: st.profile, reread: () => { if (link) link.cycle("Read Roon's profiles again"); },
      create: (/** @type {string} */ n) => profileWriter.create(n), rename: (/** @type {string} */ id, /** @type {string} */ n) => profileWriter.rename(id, n) } : null),
    /** An album's heart for the profile a call acts for (§13.2, session.js heartAs); heartsFor reads many, asking who acts once. @param {any} a */
    heartOf: (a) => heartsFor()(a), heartsFor, knownOn, keptOn, finder, later, adder, playlists, listenLater, smartProbe, editInfoProbe, editFacts, formatSets, credits, trackTimes, smart, smartMaker, smartUpdater, smartMove, zoneProbe, readsProbe, playsOnProbe, addedProbe, labelFocus, suggestProbe, reviewProbe, review, discReview, appearsOn, playlistArtists, transport, devices, zoneSettings, zoneControls, zoneDsp, dspSettings, peqTry, peq, signalPath, versions, versionsProbe, versionPage, playlistEditProbe, playlistEdit, profileProbe, queueEditProbe, queueEdit, queueRead, play, albumPage, playlistPage, streamingLevels, firstWrites, writeTests,
    /**
     * The source Roon gives an album, by its keys (albumKeys: exact first), or
     * null — not matched, or Roon direct not in force (see active()).
     * @param {string[] | string | null | undefined} keys
     */
    sourceOf(keys) {
      if (!st.on || pending || !index) return null;
      // Every one of Rouen's albums is answered once per report (matchReport's
      // `resolved`): this runs for each album of every list and Focus count.
      const k = Array.isArray(keys) ? keys[0] : keys;
      if (report && k && report.resolved.has(k)) return report.resolved.get(k) || null;
      return sourceOf(index, keys);
    },
    /** Whether Roon's sources are in force. */
    active() { return st.on && !pending && !!index; },
    /** The connection the library was last read on whole, or null (v1.9.63: the playlists' copy waits for it, §13). */
    readOn() { return albumsOn; },
    /** The Core's albums from the last whole read, while in force (null after a restart until one is read). */
    albums() { return this.active() ? albums : null; },
    /** The link opened a session: everything is read on it afresh. */
    linkUp() { if (st.on) { watchFavourites(link ? link.session() : null); request(true); } },
    /**
     * The link closed, or could not open: a drop, retried by the link (§11.2), whatever was pending. Since 2.0.6-t21
     * only the path closed or broken (linkBroken) suspends native mode.
     * @param {string} _why @param {boolean} _planned  closed on purpose
     */
    linkDown(_why, _planned) {
      kept.clear();   // its session's, never sent again
    },
    /** The path closed or broken (link.js, §11.2: refused, or three openings that reached the server failed). @param {string} why */
    linkBroken(why) {
      if (!st.on || (st.suspended && !pending)) return;
      turnOff(pending ? `${pending}, and the check that followed failed: ${why}` : why);
    },
    /** Rouen paired with a Core (or again). */
    paired() {
      if (!st.on) return;
      const core = deps.core();
      if (!core) return;
      if (st.coreId && st.coreId === core.coreId && !st.coreVersion && core.coreVersion) { st.coreVersion = core.coreVersion; save(); }   // read unpaired (§19.21): the pairing's version kept, so its next update is seen
      /** @type {string[]} */
      const why = [];
      if (st.coreId && core.coreId !== st.coreId) why.push("Rouen is paired with a different server");
      // Never read yet, or a version unknown on either side (a server found by SOOD, native-remote.md §19.21): no update.
      else if (st.coreId && st.coreVersion && core.coreVersion && st.coreVersion !== core.coreVersion) why.push(`Your server updated from ${st.coreVersion} to ${core.coreVersion}`);
      // Suspended (§11.2): tried again only when the server, or its version, changed; else it waits for 04:00.
      if (st.suspended && !pending) { if (why.length) retry(why.join("; ")); return; }
      if (!why.length && pending && pending === actedOn) { if (link) link.refresh(); return; }   // nothing new since it was set going (SOOD's answer, then the pairing, §19.21)
      if (pending) why.unshift(pending);
      if (link) link.refresh();
      if (why.length) {
        const was = !!index && !pending;
        gen++;   // a read already running was started before this was known
        pending = actedOn = why.join("; ");
        index = null; saved = null; albums = null;
        marks.reset();   // hearts set before are not checked against another server, or another version
        if (was) changed();
        // The check is read on a connection opened now, to the Core as it is
        // now — never on one held from before (another Core, or an old version).
        if (link) link.cycle(pending);
        request(true);
      } else {
        if (!index && saved) { index = saved; saved = null; refreshReport(); changed(); }
        request(!index);
      }
    },
    /** Rouen's album index changed: the report follows now, a read when the gap allows. */
    indexChanged() {
      if (!st.on) return;
      refreshReport();
      request(false);
    },
    /** On, now: at the one-time choice's Yes (optIn), and in the tests. There is no switch (§11). */
    turnOn() {
      if (deps.emergency && deps.emergency()) return { error: /** @type {string} */ (deps.emergency()) };
      if (deps.chosen && deps.chosen() === false) return { error: "Native mode wasn't chosen for this Rouen. That changes only by removing Rouen and its data, and installing it again." };
      const core = deps.core();
      if (!core || !core.coreId) return { error: "Rouen is not paired with your server." };
      if (!core.host) return { error: "Rouen does not know your server's address to connect to (set it in Rouen's container settings)." };
      gen++;
      st = Object.assign(stored(null), { on: true, rouenVersion: deps.rouenVersion, coreVersion: core.coreVersion, coreId: core.coreId, profile: st.profile, firstWrites: st.firstWrites });
      index = null; saved = null; pending = null; report = null; lastReadAt = 0; albums = null; fellBack = null; failedReads = 0;
      if (nightly) { clearTimeout(nightly); nightly = null; }
      save();
      if (link) link.start();
      request(true);
      return this.status();
    },
    /** Off for good: the one-time choice's No (optOut). There is no switch (§11). */
    turnOff() { turnOff(null); return this.status(); },
    /** Chosen at the one-time choice (login.md §5): on now, or — not paired yet — at the first pairing. */
    optIn() {
      // Always on since 2.0.6-t21 (§11): on already, as it is, its after-an-update check included; never past the
      // emergency off or a No (the review). Nothing else is left for the choice to do.
      if (st.on || !enabled()) return;
      st = Object.assign(stored(null), { on: true, rouenVersion: deps.rouenVersion, profile: st.profile });
      save();
      if (link) link.start();   // it waits for pairing
    },
    status() {
      if (!report && index) refreshReport();
      return statusOf({ st, active: this.active(), reading: !!reading, offered: !(deps.chosen && deps.chosen() === false),
        pending, emergency: deps.emergency ? deps.emergency() : null, fellBack, link, view: deps.view, report, albumsOn,
        hearts: () => Object.assign(marks.status(), { off: heartsOff(), profiles: profilesNow(), profile: household(),
          live: liveFavourites, favourites: albums ? albums.filter((a) => a.favorite === true).length : null }) });
    },
    /** Rouen's albums Roon's list did not give a source for, each with why (up to 200). */
    unmatched() {
      if (!report && index) refreshReport();
      return st.on && !pending && report ? report.unmatched : [];
    },
    /** For tests: resolves once no read is running. */
    async settled() { while (reading) await reading; },
  };
}

module.exports = { createStage1, fileCache, MIN_GAP_MS };
