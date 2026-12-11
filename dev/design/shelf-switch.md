# The Shelf switch, and Settings → Wall Display & Shelf

Status: built in 2.0.9-t5.

The owner (2026-12-11), item 4 of the list before the next release to `main`:

> shelf - add a toggle to the wall display settings page to all shelf to be turn on/off. When off remove shelf from the
> bottom button bar and side menu. Rename the 'Wall Display' settings menu item to 'Wall Display & Shelf'

## 1. The page

Settings' **Wall Display** entry and its page are renamed **Wall Display & Shelf**, and the page's line under its title
reads "Always-on screen, screensaver &amp; the Shelf". Only the Settings entry and its page are renamed: the side
menu's "Wall display" entry, the wall display itself and the Shelf's "Wall Display" button keep their names, because
they open the wall display alone.

A block of its own under the wall display's, titled **Shelf**, holds one switch, **Shelf**: on by default. It is kept
on the server (`settings.json`: `shelfEnabled`; absent means on) for every device, and carried in backups as a setting.

`GET /api/settings/display` answers it as `shelf` beside `enabled` and `seconds`; `POST /api/settings/display` takes
`shelf` (true or false; anything else leaves it as it was, as the route does with its other values) and answers it.
A save of the wall display's own values that does not send `shelf` leaves it alone.

**Rouen Lite** has the Shelf but no wall display (`rouen-lite.md` §4). Its Settings showed no Wall Display entry; now
the entry shows there as **Shelf**, and its page holds only the Shelf block.

## 2. Off

- The **side menu's Shelf** entry and the **bottom bar's Shelf** button go (the bar's other buttons share its width,
  as they already do). The page is marked `html.no-shelf`, and the stylesheet hides both, so it does not matter which
  script draws them first.
- The **wall display's Shelf ›** button goes (`display.js` reads the same answer it already polls).
- **`/shelf`** sends the browser to the remote (`/`) instead of the page, so a bookmark or a home-screen shortcut to it
  does not open a screen that is switched off. A Shelf already open when it is switched off, on this device or
  another, goes to the remote at its next look at the settings (`shelf-ways.js` already polls them).
- Nothing else: the Shelf's server routes still answer, as they cost nothing until asked.

A device learns a change on another through the `settings` live revision, as with every other switch.

## 3. Where the code is

- `lib/routes/display-settings.js`: the switch, read and saved.
- `lib/shelf-routes.js`: `/shelf` sends the browser home while it is off.
- `public/shelf-switch.js` (new): the Shelf block in Settings, `html.no-shelf`, and following a change made elsewhere.
- `public/settings-sheet.js`, `public/settings-panes.js`: the names; Rouen Lite's page.
- `public/touchnav.css`: what `html.no-shelf` hides.
- `public/display.js`, `public/shelf-ways.js`: the wall display's button, and an open Shelf leaving.
