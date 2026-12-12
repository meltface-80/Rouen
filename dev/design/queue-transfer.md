# Moving the queue between zones

Status: §1 built in 2.0.9-t9. §2 built in 2.0.9-t12 (the owner, 2026-12-12: "Yes, build it that way").

The owner (2026-12-11), item 2 of the list before the next release to `main`:

> Auto queue transfer, as in Mandarin

Mandarin has two kinds of move. One is by hand: choose another room, and the remote offers to bring the music along.
The other is automatic: Mandarin's "Transfer Queue" (its bug list item 570), where the queue follows the phone as it
leaves or reaches home Wi-Fi. Rouen has only the first, and it says nothing once you answer.

## 1. By hand: say where the music went (built, 2.0.9-t9)

Choosing another zone, in the top bar's list or either zone picker, switches the remote to it at once, as
before. If the zone left behind is playing an album, the remote asks "Move what's playing in A to B?". On Yes it asks the
server (`POST /api/transfer-zone`, Roon's `transfer_zone`). Then, as Mandarin does:

| What happened | What the remote says |
|---|---|
| Moved | "Moved to B" |
| The server refused | its reason, or "Couldn't move the music" when it gives none, as an error toast |
| No answer | "Couldn't reach the server to move the music", as an error toast |

Either way the zones are read again. Before 2.0.9-t9 a refusal went only to the browser's console. A reason that read
like "nothing is queued" was not even written there.

The offer is `public/zone-move.js` (`RouenZoneMove.offer`), moved out of `app.js`'s zone switch.

## 2. Automatic: the queue follows the phone (built, 2.0.9-t12)

The owner, 2026-12-12, on the proposal below: "Yes, build it that way".

In Rouen the phone is a Roon zone of its own, "Rouen <phone>" (`android-app.md` §4.23). So the move is Roon's own
`transfer_zone`, between a home zone and the phone's zone, in either direction. Nothing has to rebuild the queue, which
Mandarin must do.

### 2.1 The settings

**Settings → Audio Devices**, under the device cards and a divider, with no title of their own, as Mandarin lays them
out (`public/transfer-prefs.js`):

| Setting | Default | On | Off |
|---|---|---|---|
| **Transfer Queue (last playing zone)** | on | "Leaving home, its queue waits on this phone for Play." | "Off: leaving home takes no zone's queue." |
| **Away from Home Transfer Queue** | on | "Home again, the queue waits in the home zone for Play." | "Off: home again, this phone stops and keeps its queue." |
| **Default Home Zone** | Last playing zone | a list: "Last playing zone", then every zone that is not a phone's | (dimmed while Away from Home Transfer Queue is off) |

Under the Default Home Zone: "If that zone is playing, the queue stays on This phone." Each of the first two has an ⓘ
saying how a queue follows you. A change is saved on the server at once and put back if refused.

They are the server's, so the page and every phone share them: `settings.json` key `transferQueue`
(`{ out, in, homeZone }`), read and written at `GET`/`POST /api/settings/transfer`. Backups carry them in the settings
part, which takes every key not denied. `homeZone` is a zone id of this Core; one that is no longer in Roon falls back
to the last playing zone, and the list still shows it, by its id, so it can be changed.

### 2.2 The last zone that played

The server looks at Roon's zones every 5 seconds (`lib/phone/handover.js`). The last zone is the one that most recently
began playing, among zones that are not a phone's (a zone whose name, or one of whose outputs' names, is a known phone's
Roon name, as the phone's own zone is found; a home zone grouped with a phone is the phone's). It is kept while it
pauses or stops, and forgotten if it leaves Roon. It lives in memory: after a restart, until a zone plays, it is any
zone that is paused with something on it.

### 2.3 Leaving home: `POST /api/phone/take { device_id }`

Answered `{ moved: true, name }`, `{ none: true, why }`, or an error:

1. Transfer Queue off: `{ none, why }`.
2. The phone's zone not in Roon yet: **503**. It joins Roon a few seconds after the phone's way in comes up through
   Tailscale, so the app asks again.
3. The phone's zone playing (listening on the phone already): `{ none, why }`. What it plays is not replaced.
4. No last zone, or nothing on it: `{ none, why }`.
5. Otherwise the last zone is paused if it plays, its queue moved to the phone's zone with `transfer_zone`, and the
   phone's zone paused, at once and again 1.5 s later (Roon may start it as the move lands). Held there, paused.

### 2.4 Coming home: `POST /api/phone/give { device_id }`

1. Away from Home Transfer Queue off: the phone's zone is paused, keeping its queue; `{ none, why }`.
2. The phone's zone not in Roon, or nothing on it: `{ none, why }`.
3. The home zone is the Default Home Zone if it is in Roon, else the last zone that played. None: the phone's zone is
   paused; `{ none, why }`.
4. **The home zone is playing:** nothing moves, the phone's zone is paused, and the answer is **409** "B is playing".
   The app shows "B is playing, so your queue stayed on the phone."
5. Otherwise the phone's zone is paused, its queue moved to the home zone, and the home zone paused, at once and again
   1.5 s later. Held there, paused.

Both routes need Rouen's login, as every route does, and a phone that has said hello: one Rouen does not know yet (it
has just restarted, the phone's hello still to come) is answered **503**, so the app asks again. A failure inside
either is answered 500 with its reason. A setting that could not be saved is left as it was, in the store's memory too.

### 2.5 The app

Rouen for Android starts it (`HomeAway.kt`, the rules in `Handover.kt`), so it works with the screen off, as Mandarin's
does. The player service starts it; it follows `Away`'s way to Rouen.

- **Home or away** is `Way.homeNetwork`, as the page's quality and the zone list use it, and only a way that reaches
  Rouen counts: one still connecting, or not reaching it, decides nothing.
- **A crossing** is a change from the way last decided. The first way decided in a run is only noted: an app opened
  already away takes nothing.
- **Leaving** takes the queue only when the phone was seen at home in the last 10 minutes. While at home, the app notes
  the time every minute the phone is awake and when its screen comes on (picked up), so a phone left asleep at home
  overnight and woken on mobile data takes nothing. It notes it only from a way that has settled (`Away.settled`): a
  phone woken away still shows home until the look its network change asked for has settled, and that is not home.
- **Asking again:** leaving, every 5 seconds for 2 minutes; coming home, every 5 seconds for 30 seconds. Only an
  unanswered request or a 5xx is asked again; a 4xx is the answer. A crossing back cancels the asking.
- **Said:** each outcome goes to the app's log. A 409 coming home is shown as a toast.

One difference from Mandarin: its **Stop Transfer Zone Playing** switch leaves the home room playing a copy unless it
is on. Roon's `transfer_zone` moves the queue and never copies it, so the zone left behind always stops. Rouen leaves
the switch out.
