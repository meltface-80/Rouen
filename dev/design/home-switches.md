# Home switches: the greeting and Album of the day

Status: built in 2.0.9-t4.

The owner (2026-12-11), item 6 of the list before the next release to `main`:

> add toggles to the top of the home screen settings screen to; Show greeting - on/off; Show album of the day - on/off
> (must stop process when off). When album of the day is turned off the random album and audio time machine buttons
> enlarge to fill the width of the screen and go no lower than the album of the day tile would.

## 1. The switches

Two switches at the top of Settings → Setup → Home Screen, above the rows, in one block of their own:

- **Show greeting**: "Good morning" and the date above Home. On by default.
- **Show album of the day**: the album in the strip under the greeting, at its right edge. On by default.

They are kept on the server (`settings.json`: `homeGreeting`, `homeAotd`; absent means on), like the rows' order and
switches, so every device shows the same Home. They are carried in backups as settings (`lib/backup.js` classifies
them by themselves). A change on one device reaches the others through the `settings` live revision, as a row's switch
does.

`GET /api/settings/home-rows` answers them beside the rows (`{ rows, greeting, aotd }`), so Home learns all of its
layout in the one request it already makes. `POST /api/settings/home-top` takes `{ greeting?, aotd? }`, each a
boolean (anything else is refused, 400, saying which), and answers `{ greeting, aotd }` as stored.

## 2. Show greeting off

The greeting (`#home-greeting`) is hidden and not painted; the strip moves up to the top of Home. Nothing else changes.

## 3. Show album of the day off: the work stops

- **The server** answers `/api/home/album-of-the-day` with `{ album: null, off: true, day }` before anything else:
  no library index is built or waited for, no album is chosen, nothing is written to the data volume (`smart_cache`
  `aotd`), and no play is looked up.
- **The `aotd` live revision** reads `off` instead of the day, so no device re-reads the strip at 00:01.
- **Home** never asks for it: the strip draws the tiles alone at once, and a copy saved on the device from before is
  not painted.

Turning it back on asks again, and the server chooses as it always did (the same album for the rest of the day if one
was already chosen today and is still in the library).

## 4. Show album of the day off: the tiles take the width

The strip's tiles (Random Album and Audio Time Machine's, `time-machine.md` §4) drop their 480px limit and fill the
strip's whole width, still in three columns. They keep their height: two rows together as tall as Album of the day's
cover, as now, so the tiles reach no lower than the album's tile would have. With every Time Machine tile switched off, Random Album alone is the full width.

This applies only to the switch. Album of the day withheld because it was played today keeps the strip as before
(`time-machine.md` §4): the album comes back at 00:01, and a strip that widened and narrowed every day would jump.

## 5. Where the code is

- `lib/routes/album-of-the-day.js` (new, moved out of `index.js` with the switch added): the day key, the choice, the
  route.
- `lib/routes/home-rows.js`: the switches' read and save.
- `public/home-top.js` (new): the two switches on the settings page, the greeting (moved out of `app.js`), and the
  state Home reads (`window.RouenHomeTop`).
- `public/time-machine.css`: the strip without Album of the day (`.home-today.no-aotd`).
