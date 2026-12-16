# Rouen's screens on the phone, and the phone's cache (Rouen for Android)

**Status: designed (2026-12-12); builds S1 to S3 below, in order. S1 built in 2.0.9-t24; S3 in 2.0.10-t43, ahead of S2, as `device-cache.md`'s D3; S2 in 2.0.10-t44.** It changes `android-app.md` §4.16 (the page's one
address) and §4.19 (the page carried in the app), which point here.

## 1. The owner's words (2026-12-12)

Asked what to do about the page landing on Home after a long drop away from home:

> "Each screen should be a native item to the app. Each screen is a saved item to the app. The app, instead of pulling
> the whole screen render from the server side of Rouen, stores a template of every screen within the app. The
> albums/track/artist etc data is the only thing that's refreshed/rendered from screen to screen."

> "Caching to the phone is needed to make the app side smooth, regardless of on WiFi or mobile data."

On the Android UI lag: "1 and 2 above should help here".

Asked which way: Rouen's own screens stored in the app, or a native Android rewrite: **"1 for now, then after the next
update to main I want it planned to go fully native android perhaps in C#"**. So this design is the first; the native
app is planned separately, after the next `dev` → `main` merge, and nothing here is built to outlast it.

## 2. What happens today, and what it costs

Rouen's page is drawn on the phone already: the server sends its files (`public/`, about 120 of them, 3 MB) and the
data as JSON, and the page builds each screen from them. What comes from the server each time is the files themselves,
and that is what costs:

- **Every start, and every reload, asks for every file again.** The server marks the page's HTML, scripts and styles
  `no-cache` (`index.js`, so a new release is never mixed with an old one), so the WebView asks for each of them again;
  each answer is a short "not changed", but that is about a hundred requests, each waiting on the network, before the first screen. Away from home
  each goes through Tailscale on mobile data.
- **A long drop loads a different page.** With Rouen out of reach the app swaps in its own copy of the page (§4.19's
  offline copy, `OfflineSite.kt`) by loading it, on Home; when Rouen comes back it loads Rouen's page again, on Home
  (`MainActivity.goOffline`, `follow`). Whatever screen was open is lost twice.
- **Covers come again whenever the WebView lets them go.** The server says a cover never changes (`/api/image`,
  "immutable", a week), but the WebView's own cache is small and shared with everything else the page loads.

## 3. What changes

### 3.1 The page's files come from the phone (S1)

- **The page store:** the app keeps Rouen's page files in its own storage, one folder per Rouen version
  (`files/page/<version>/`), and a note of which is in use.
- **Served from there:** the WebView's requests to the page's own address (`http://127.0.0.1:34600`, §4.16) for
  anything that is not under `/api/` are answered by the app from the store in use (`shouldInterceptRequest`), with no
  trip to Rouen. Everything under `/api/` goes to Rouen as now, through the relay, with the login as now. A page load is
  served wholly from one version's folder: never some files of one version and some of another.
- **Kept Rouen's own:** a new route, `GET /api/page/files`, answers Rouen's version and its page files, each with its
  size and SHA-256, worked out once as the server starts (with an ETag, so asking again costs one short answer). It
  also names the page's own paths and the file each is (`pages`: "/" is `index.html`, "/display" is `display.html`);
  "/shelf" is left to Rouen, which sends it to "/" when the Shelf is switched off. `public/vendor/` (pdf.js, for the
  album's booklet, `album-extra.md` §6) is not listed: it is fetched from Rouen when a booklet is opened. It is behind
  Rouen's login like every
  `/api` route, and the app asks it with the WebView's own login, as the player does (`Api.kt`). The app asks it as it
  starts, whenever the way to Rouen changes, when the app comes back on screen, and when the page is loaded: a load
  waits for that one short answer (1.5 seconds to connect and 1.5 to answer, at most) and uses the store only when the
  answer says it is Rouen's version, so a load after Rouen was updated never takes the old folder.
  - The version it answers is Rouen's plus a mark of its files (`2.0.9+` and 12 hex of the listing's hash): a test
    build that changes the page under the same `package.json` version is a new version to the app too. Without the
    mark the app kept its older copy of the same version for good (2.0.9: the Shelf's DSD tiles stayed split by rate
    until the app's data was cleared).
  - The same version as the store: nothing to do.
  - A new version (Rouen updated): the files whose hash differs are fetched into a new folder, beside the old, which
    stays in use until the new one is whole and checked; then the new one is used from the next page load, and the old
    is removed. The app reloads the page itself at the next quiet moment: when the app comes back on screen after being
    away. A reload the page makes on its own (Rouen's update offer makes one) takes the new folder if it is whole, and
    Rouen's own files if not (below). Nothing in the page has to know.
- **When the store can't be used:** Rouen's answer for the load says another version (the new folder isn't whole yet),
  there is no store, or the answer didn't come (Rouen not reached yet, slow, or not logged in): the page loads from
  Rouen, as today. Rouen out of reach: the copy the APK carries (§4.19), as today, so the page's `offline.js` is always
  the app's own, made with the bridge it talks to (S2 reworks offline).
- **The APK's copy** seeds the store on the first start when its version is Rouen's (the usual case after an update of
  both), so the first start needs no fetching.
- **What the user sees:** the app opens on its screens at once; only the data (Home's rows, the album, the queue) comes
  over the network, and each screen fills in as before.

### 3.2 No reload on a drop (S2)

- **One page, online and offline.** `offline.js` is put first in the page's `<head>` by the app whenever the page is
  the app's (today only for the offline copy). It answers the page's `/api` from the phone only while the app says the
  phone is offline (`RouenPhone.settings().network`, asked at each request), and lets every request through otherwise.
- **The app no longer loads the page to go offline or come back.** It tells the page (`window.__rouenPhoneChanged`, as
  for every other change); the page marks itself offline or not (`rouen-offline` on `<html>`), and the screen on show
  asks its data again. Going offline, a screen whose data is Rouen's says Rouen can't be reached and offers what is on
  the phone; coming back, it shows Rouen's again. The screen itself stays where it was: an album stays open, the Queue
  stays the Queue.
- **A load still happens** only for what needs one today and has nothing to do with a drop: the first start, Rouen
  updated (3.1), and the page failing to load at all.
- This replaces §4.19's "When Rouen is back, the page is loaded from Rouen again, on the same screen" and
  `MainActivity.goOffline`'s load.
- **As built (2.0.10-t44; `offline.js`, `PageFiles.kt`, `MainActivity.kt`, `RouenPhone.pageOffline`):**
  - **Which pages carry it:** the phone's copy of Rouen's page (3.1) has the app's own `offline.js` first in its
    `<head>`, served from the APK, never the copy's (an older Rouen's answers every request from the phone, online or
    not). A page loaded from Rouen itself, the phone's copy not usable for that load, has none: a drop under it loads
    the app's copy, on Home, as before. The app's copy loaded offline is not Rouen's version, so when Rouen is back it
    is replaced by Rouen's page, as before.
  - **Offline by the app's word:** `RouenPhone.pageOffline()`, the app's "Rouen can't be reached" (the same flag that
    sends the page's address to the app's copy), not `settings().network` as written above: that says where the phone
    is, and reads "away" on mobile data with Rouen out of reach all the same. An app that can't say (none since this
    build) is taken as offline, as before.
  - **The page's files while offline** keep coming from the phone's copy the page was loaded from: never mixed with the
    APK's.
  - **Going offline, the screen on show keeps what Rouen sent** rather than asking its data again, a departure from
    the second point above: offline, most of Rouen's routes are answered empty, which would empty the screen. The page
    says Rouen can't be reached (a toast, and Home's note over Downloaded), Home's rows are Downloaded alone, and the
    zone is the phone's; what is asked from then on is answered from the phone, as the app's copy answers it.
  - **Coming back,** Home's rows and the zones are Rouen's again (the zone chosen before), and the live poll asks at
    once: offline it was answered as Rouen out of reach, so its first answer has every screen check itself. The
    Library wall and the Queue are read again where they stand, and an album, Smart Picks, Listen later or Discover
    read from the phone meanwhile is read again from Rouen. Another screen first opened offline (playlists, an artist,
    search, the random and genre walls) shows what the phone answered until it is opened again.
  - **Never kept as Rouen's:** a track list or the Library wall's first page read from the phone (`device-cache.md`
    D1, D2) is not kept.
  - **Fixed on the way:** on mobile data with Rouen out of reach, `phone-local.js`'s "away: the phone's Roon zone
    only" dropped This phone from the offline zones, leaving the page with none. Offline lists now pass unchanged, by
    the page's own mark.

### 3.3 The phone's cache (S3)

- **Images from Rouen are kept on the phone** as the server says they may be: a cover (`/api/image/<key>`, "immutable")
  is kept until room is needed; an image with a time to live (an artist's photo, "a day") is kept that long. The page
  asks for them as now; the app answers from the phone when it has them (`shouldInterceptRequest`), otherwise fetches
  them from Rouen, through the way and with the login, and keeps them. The same on Wi-Fi and on mobile data: an image
  is fetched once, whichever.
- **Room:** least recently shown goes first, within a limit chosen in **Settings → Downloads & Offline → Cover cache**:
  250 MB, 500 MB (the default), 1 GB or 2 GB, with how much it holds and **Clear**. It lives in the app's cache folder,
  which Android may empty itself when the phone is short of room; nothing is lost but the time to fetch again.
- **Downloaded albums' covers** stay where they are (with the album, §4.19).
- **As built (2.0.10-t43, `CoverCache.kt`, `PageImages.kt`):**
  - **Which requests:** an image request (its Accept names an image: an `<img>`, a CSS background) to an `/api/`
    address of the page's own. A miss is fetched by the app itself (`Api.image`); one Rouen does not answer with a 200,
    or cannot be reached for, goes on through the page's address as before, so the page never shows less than it did.
    Offline, the phone's copy answers a hit, and a miss goes to the app's own copy (§4.19), as before.
  - **Kept as Rouen says:** "immutable" with a max-age, until room is needed; a max-age alone, that long; no-store,
    no-cache, private, no max-age or max-age 0, not kept. An image bigger than a tenth of the room is not kept.
  - **Room:** an image's time is when it was kept or last shown, touched at most every ten minutes (showing a cover is
    not a write each time). Over the room, the images shown longest ago go until the cache is at 90% of it. A smaller
    room chosen trims at once. One file per image in the app's cache folder (`cache/covers`), named by a hash of its
    address.
  - **The app's log** says, every 200 images, how many came from the phone and how many from Rouen, and what the cache
    holds.

### 3.4 What stays as it is

- **The data is always Rouen's, live.** Every `/api` answer that is not an image goes to Rouen each time, so a heart,
  the queue, Now playing and the library are never shown stale. Keeping the big lists (the library's albums, the
  artists) on the phone to show at once and refresh behind is a later step, not in these builds: taken up by
  `device-cache.md` (2026-12-15) for track lists and the Library wall, which also puts S3 in order with them.
- **Rouen in a browser, and the home-screen shortcut,** are unchanged.
- **Rouen Lite** runs Rouen on the phone itself: its page and covers are on the phone already. Unchanged.
- **The way to Rouen** (§4.15, §4.16): the relay stays, for `/api`; the page keeps its one address.

## 4. Builds

Each is a build of its own, tried on the owner's phone before the next.

1. **S1, the page store:** `GET /api/page/files` (a new module under `lib/`), the app's page store and its
   `shouldInterceptRequest` for the page's files, the swap on a new version, the reload when the app comes back on
   screen.
2. **S2, no reload on a drop:** `offline.js` always first in the app's page and switched at each request; the app's
   offline and back again told, not loaded; the screens on show asking their data again.
3. **S3, the cover cache:** the app's image cache, honouring the server's cache headers; the Cover cache setting.

## 5. Tests

- **Server:** `/api/page/files` (unit): every file of `public/` with its size and hash, the version, the ETag, nothing
  outside `public/`.
- **The app, on the JVM** (as `Relay` and `OfflineSite` are): the store's choice of folder (same version, new version
  part-fetched, none, Rouen unknown), the fetch of only the changed files, the swap only when whole and checked, a page
  load never mixing versions, paths kept inside the store; the image cache's room (least recently shown out first,
  within the limit) and its following of `immutable` and `max-age`. `BackStep`'s standalone Kotlin check is the way
  these are tried locally; CI's APK job runs them.
- **The page (DOM):** `offline.js` switching at each request with a fake bridge, a screen staying open across offline
  and back with its data asked again (`offline-switch.test.js`, 2.0.10-t44: Rouen lost at home, then on mobile data,
  then back; the zones, Home's rows, the album, the live poll; a request finding the change before the app's word).
  Unit: what the phone answers is never kept (`lib-wall-pages.test.js`, `track-cache.test.js`).
- **Not testable here:** the WebView's own interception and the drop itself on a real phone; the owner's trial is the
  evidence for those.

## 6. Settled here rather than asked

- The cover cache's default is 500 MB, with 250 MB, 1 GB and 2 GB offered, under Downloads & Offline.
- A new page version is used from the next load, never swapped under a page on show.
- The data is not kept on the phone in these builds (3.4).
