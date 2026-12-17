# Music folder on Windows

Status: built in 2.1.3-t5. The owner, 2026-12-17.

## 1. Why

A user's Windows 11 screenshots: no Extra button on the album page, and a box set's small disc covers that open no
pictures. The owner's Docker install showed both. The cause was the Windows install, not Extra: every feature that
reads music files (an album's Extra and its booklet, a box set's disc covers, local waveforms, file-tag record labels
and catalogue numbers, the local-files badge, the phone's downloads) reads them under `MUSIC_DIR`, which the docker
command mounts at `/music`. Nothing in the Windows install set it, so Rouen looked for `\music` on the current drive,
found nothing, and every one of them was off. `album-extra.md` §2 is right that no folder means no Extra; the Windows
install simply had no way to give one. The docs page said these features work on Windows "when Rouen runs on the same
computer as your music library", but nothing told Rouen where that library was.

The owner, offered a Setup box, the docs alone, or reading Roon's own watched folders: "If false then i want the fix,
not a workaround", then "Just do the fix". The fix is the Setup box (§2): it works for a folder on the computer and
for one on the network, and it asks nothing of Roon's private protocol.

## 2. What it is

- **Setup → Music folder**, on the Windows install only (`RRA_WINDOWS_EXE`, the executable's own mark,
  `lib/update-routes.js` isWindowsBuild). Docker sets the folder in its command; Rouen Lite has none. Elsewhere the
  page and its entry are not there.
- One box: the folder's whole path, as File Explorer shows it (`D:\Music`, or `\\NAS\Music` on the network), and
  Save. Quotes round it (File Explorer's "Copy as path") are taken off. Empty, and saved, Rouen reads no music
  files again.
- Saved only when it is a folder that is there: a path that isn't whole ("Music"), one that isn't there, or a file is
  refused, said under the box, and nothing changes.
- **Saved, Rouen restarts** to read it: the restart an update uses (exit 75, which the launcher answers by starting
  index.js again), so the console window stays and the page comes back by itself, asking every two seconds until Rouen
  answers with the folder saved. A folder the same as the one saved changes nothing and restarts nothing. Save is
  refused while an update is being downloaded, unpacked or restarted into: the restart would cut it off.
- **The page says how it is**: the folder Rouen reads and whether it is there now ("can't be reached" for a drive
  unplugged or a share asleep: the features are off until it is back, as they are in Docker with nothing mounted), or
  that none is set.
- **`MUSIC_DIR` set in Windows' own environment variables wins** (a user who set it before this existed): the box shows
  it, read-only, and says to change it there.

## 3. How it reaches Rouen

- **From an update, with no new install** (the owner, 2026-12-17: "This must work from an update, and not need a fresh
  installation"). The in-app update replaces the app's files, index.js and `lib/` among them, but not the executable,
  and not the launcher already running: launcher.js and `lib/relaunch.js` stay in memory until Rouen.exe is closed and
  started again. So nothing here is the launcher's: **index.js reads the folder itself as it starts**
  (`lib/music-folder.js` atStart, where `MUSIC_DIR` was read), and every restart, an update's or Save's, starts index.js
  afresh from the files on disk.
- Kept in `data/music-folder.json` (`{ "dir": "D:\\Music" }`, written whole or not at all), a file of its own: the
  settings file is held in memory by `lib/settings.js`, and a write beside it would be lost at its next save. Not in a
  backup: a folder is one computer's, and a backup restores onto another.
- At start, in this order: `MUSIC_DIR` from the environment (Docker's `/music`, or Windows' own variable); else, on the
  Windows install, the saved folder; else `/music` as before. Everything that reads `MUSIC_DIR` is unchanged.
- **A folder changed** (Save with another, or emptied): the file says so (`moved`), and index.js, as it next starts and
  before anything reads it, removes `data/local-albums.json`, the walk's record of which album is in which folder. So
  the first walk is a minute after Rouen starts (as on a first start) and nothing is looked up in the old folder until
  then. The first folder ever set needs it no more than any other: with no folder there was no walk, so no record.
- The routes are `lib/routes/music-folder.js`'s:

      GET  /api/music-folder          { can, from: "saved" | "env" | "default", dir, mounted }
      POST /api/music-folder { dir }  { ok, dir, restarting } | 400 { error } | 403 (not Windows)
                                      | 409 (MUSIC_DIR set, or an update installing)

  `can` is the Windows install run by its launcher (`RRA_WINDOWS_EXE` and `RRA_VIA_LAUNCHER`): only there does Save's
  restart come back by itself. Both routes look at the folder with `fs.promises`, off the server's one thread: a
  network share asleep can take many seconds to answer, and nothing else waits for it.
- The page is `public/music-folder.js`'s, loaded before app.js as Away from home's is: it puts its entry in Setup,
  hidden until the server's `can` says otherwise, and asks again each time the page comes on screen.

## 4. Docs

`docs/windows.html`'s "Music files" note says to choose the folder in Settings → Setup → Music folder, in all nine
languages: moved with v2.1.3's promotion (`dev/release.md`: the docs site moves only then).
