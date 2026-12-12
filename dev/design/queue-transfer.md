# Moving the queue between zones

Status: §1 built in 2.0.9-t9. §2 proposed, not built.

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

## 2. Automatic: the queue follows the phone (proposed)

In Rouen the phone is a Roon zone of its own, "Rouen <phone>" (`android-app.md` §4.23). So the move is Roon's own
`transfer_zone`, between a home zone and the phone's zone, in either direction. Nothing has to rebuild the queue, which
Mandarin must do.

As in Mandarin:

- **Settings → Audio Devices**, under the devices: **Transfer Queue** (out, on by default), **Away from Home Transfer
  Queue** (in, on by default) and **Default Home Zone** ("Last playing zone", or a zone). These are kept on the server
  (`settings.json`: `transferQueue`) and carried in backups.
- **The last zone that played**: the server notes the last zone other than a phone's that started playing.
- **Leaving home**, when the phone was on the home network in the last 10 minutes: the last zone's queue moves to the
  phone's zone and is held there, paused. The phone's zone joins Roon a few seconds after the phone's way in comes up
  through Tailscale, so the app tries again every 5 seconds for 2 minutes.
- **Coming home**: what the phone took or played on the trip moves to the Default Home Zone, or else the last zone that
  played, and is held there, paused. If that zone is playing, nothing moves, and the app says "B is playing, so your
  queue stayed on the phone."
- **Started by the app** (`Away.kt`, which already sees every crossing between home and away), so it works with the
  screen off, as Mandarin's does. That needs a Rouen for Android build, on the `test-android` pre-release.

One difference: Mandarin's **Stop Transfer Zone Playing** switch leaves the home room playing a copy unless it is on.
Roon's `transfer_zone` moves the queue and never copies it, so the zone left behind always stops. Rouen leaves the
switch out.
