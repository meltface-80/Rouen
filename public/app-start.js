// @ts-check
/*
 * app-start.js — the app's start (moved out of app.js in 2.0.10-t31; dev/design/native-remote.md §19.27).
 *
 * The last Home is painted from cache at once, then /api/status is asked until Rouen reaches your Roon server: with
 * the extension, or by itself (`paired` is reached, §19.27, not "the whole library read"). Then the zones, Home (or a
 * filtered wall restored), and an album that was open.
 *
 * It never gives up (2.0.10-t31). Until then it asked thirty times, two seconds apart, and stopped for good: a server
 * that came back a minute later — a restart, an update, a library still being read — left every app saying "Still
 * not paired" until it was reloaded. Now: every two seconds for a minute, then every ten, saying so.
 *
 * window.RouenStart(h), called once by app.js with what it owns:
 *   layout, menu   Home's layout and the feature menu, from the server, before the first paint (the layout again
 *                  once the server answers, if it didn't at first)
 *   hydrate        paint the last Home from cache; true when it did
 *   setBanner      app.js's banner (text, sticky)
 *   loadZones      the zones, read again every 15 s once started
 *   land           Home, or the filtered wall that survived a reload
 *   early          an album the Shelf handed over (shelf-handoff.js), opened before anything is painted; true when it
 *                  did (2.1.2-t2: Home showed first otherwise, for as long as the server took to answer)
 *   reopen         the album that was open, if any (not asked when early opened one)
 * window.RouenStart.timing: the waits. window.RouenStart.why(r): what a screen says for a 503 from a route that needs
 * the library.
 */
(function () {
  const timing = { fast: 2000, slow: 10000, fastTries: 30, zonesEvery: 15000 };
  const LOOKING = "Looking for your Roon server…";
  const STILL = "Rouen hasn’t reached your Roon server yet. It keeps trying — or enable Rouen in Roon → Settings → Extensions.";

  /** @param {any} h */
  async function start(h) {
    const early = h.early();
    // The layout is server-persisted, so it is the same on every device. Read it before the first paint; on failure
    // the table's own default order stands, which is a working Home rather than a blank one.
    await h.layout();
    h.menu();
    // Instant open: paint the last Home from cache before we've reconnected, so reopening the PWA shows content
    // immediately instead of reloading the whole screen. Skipped when a filtered wall is being restored, and when
    // there's nothing cached (first-ever launch) we fall back to the banner.
    if (!h.hydrate()) h.setBanner("Connecting to Roon…");
    for (let i = 0; ; i++) {
      let paired = false;
      try {
        const r = await fetch("/api/status");
        paired = !!(await r.json()).paired;
      } catch (e) {
        // /api/status failed: the server isn't up yet. Silence is safe: the banner below says so and it is asked again.
      }
      if (paired) {
        h.setBanner(null);
        // Not answering at first, the server may not have answered Home's layout either: the table's default stood, which
        // lists app.js's own rows only, so Discover and Favourites stayed hidden until a reload. Read it again now.
        if (i > 0) await h.layout();
        await h.loadZones();
        h.land();
        if (!early) h.reopen();
        setInterval(h.loadZones, timing.zonesEvery);
        return;
      }
      const slow = i >= timing.fastTries;
      h.setBanner(slow ? STILL : LOOKING, slow);
      await new Promise((r) => { setTimeout(r, slow ? timing.slow : timing.fast); });
    }
  }

  /**
   * What a screen says for a 503 from a route that needs the library (§19.27): "Reading your library…" while the
   * server says it is read, else the server's own words.
   * @param {Response} r
   */
  async function why(r) {
    let e = "";
    try { e = String(((await r.json()) || {}).error || ""); } catch (x) {
      // A 503 that isn't JSON (a proxy's, say): said as the library being read, the usual cause of a 503 here.
    }
    return !e || e.startsWith("Reading your library") ? "Reading your library…" : e;
  }

  /** @type {any} */ (window).RouenStart = Object.assign(start, { timing, why });
})();
