# Music folder

Status: built in 2.1.3-t5 (Windows); the page on Docker and the install page's command in 2.1.4-t1. The owner,
2026-12-17.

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

The same user's Mac, on Docker, showed the same. Docker gives the folder in its command (`-v <folder>:/music:ro`),
and the install page wrote that line wrong whenever its box was left empty: an example path went in its place
(`/Users/yourusername/Music` on a Mac), and a path that wasn't whole went in as typed. Docker refuses a folder that
isn't on the computer or makes it, empty, and takes a bare name (`Music`) as a volume of that name, empty too; the
page also called the mount optional and for labels alone. So `/music` could hold nothing, every feature above was off,
and nothing in Rouen said so: the class of error both installs shared. The owner, 2026-12-17: "Do those Mac fixes for
the next test cycle" (§2, §4).

## 2. What it is

- **Setup → Music folder**, on the Windows install (`RRA_WINDOWS_EXE`, the executable's own mark,
  `lib/update-routes.js` isWindowsBuild) and on Docker (`DOCKER=1`, the image's own mark), since 2.1.4-t1. Rouen Lite
  has no folder, and a plain `npm start` none of these; there the page and its entry are not there.
- **On Docker the page is there to read only**: the command gives the folder, so there is no box and no Save, and
  the ⓘ says where the folder is given (the `-v` line; on a Mac the path as Finder shows it, a NAS connected in
  Finder first and given as `/Volumes/<name>`). It says what Rouen finds: no `/music` at all (no `-v` line: the image
  has none), `/music` empty (what Docker leaves when the folder named isn't on the computer; hidden files such as
  Finder's don't count), how many albums the last walk found, or none found yet (it looks a minute or so after Rouen
  starts; if that stays, the `-v` line may not name the music).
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
  that none is set; with the folder there, how many albums the last walk found in it (2.1.4-t1).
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
- **That first walk is not given up** (2.1.4-t2, `lib/labels/owed-walk.js`). It waits until Rouen is paired with Roon,
  no label scan is running, the album list is read and a folder given (saved, or `MUSIC_DIR`) is there, asked without
  holding up the server, since a share can come up after Rouen; it is tried again each minute until then, and the
  first wait is said in the log (`[files] tag scan (local keys absent) waits for Roon; tried again each minute`). A
  folder not given (`/music` on Docker, there from the start or not at all) is not waited for. Until 2.1.4-t2 it
  had one try, and a Windows log (2026-12-17) has Roon dropping the pairing from 53 s to 63 s after a start, the
  minute inside it. Every walk says when it starts (`[files] tag scan started (reason) in <folder>`), how many
  folders it found and how long that took, how far it has got every 2,000 album folders, and how long it took; one
  asked for while another runs says which it waits on. A walk said nothing until it ended, so the first log could not
  tell one still running from one never started. A later log of the same run told: the walk the first pairing starts
  (`first pair`) had been running all along, and took 1 h 46 min over a network share (85,135 folders, 63,458 tags
  read, a `\\server\share` folder); Extra was empty because no album's folder was known until it ended. The skipped
  startup walk was real but was not why. The next three are for that.
- **A walk's folders are used as it finds them** (2.1.4-t3, `lib/labels/local-dirs.js`). An album's folder is the
  record's (`data/local-albums.json`); one the record hasn't is looked for among the folders a running walk has found
  so far, under the album's own keys. So the album page's Extra, the credits' tags and the phone's downloads have an
  album's folder once the walk has read it, not once it has read all of them. Never by the title alone there: until
  the walk ends, one folder of a title can't be told from the only one, so that rung waits for the record. The
  record itself, the "local" badges and everything else the walk feeds still change only when it ends.
- **Extra says the folder is still being read** (2.1.4-t3, `album-extra.md` §4). While a first walk runs, with no
  record yet, an album not found yet is answered `reading: { folders, of }` (album folders read, of how many) and
  the page says so where its pictures will be, and asks again every half minute.
- **The walk reads several at once** (2.1.4-t3, `lib/labels/walk-reads.js`). The folders are listed eight at a time,
  then one audio file's tags per folder read eight at a time, and every read is the kind that holds up nothing else
  (until 2.1.4-t3 one folder at a time, its listing and its file's time read in the way that held up every other
  request while the disk answered). Each folder is still used in the walk's own order (a folder, then the folders
  inside it, as the disk lists them), whichever read comes back first, so what it records is what it always was: an
  album key two folders share still goes to the later one.
- The routes are `lib/routes/music-folder.js`'s:

      GET  /api/music-folder          { can, docker, from: "saved" | "env" | "default", dir, mounted, empty?, albums? }
      POST /api/music-folder { dir }  { ok, dir, restarting } | 400 { error } | 403 (not Windows)
                                      | 409 (MUSIC_DIR set, or an update installing)

  `can` is the Windows install run by its launcher (`RRA_WINDOWS_EXE` and `RRA_VIA_LAUNCHER`): only there does Save's
  restart come back by itself. `docker` is the image's `DOCKER=1`; there `dir` is `/music` (or `MUSIC_DIR`) even
  unnamed, since the command mounts it there. With the folder there, `empty` is whether it holds nothing but hidden
  files, and `albums` how many albums the walk's record (`data/local-albums.json`, written only by a walk that found
  some) has a folder for: null with no record, one of another format, or one with keys and no folders (a walk is
  due), and null too when none of its first, middle and last folders is there now. The record outlives the folder: a
  docker command changed to name another still mounts it at `/music`, and a walk that finds nothing there writes none,
  so without that look the page would count the old folder's albums. Both routes look at the folder with `fs.promises`, off the server's one thread: a
  network share asleep can take many seconds to answer, and nothing else waits for it.
- The page is `public/music-folder.js`'s, loaded before app.js as Away from home's is: it puts its entry in Setup,
  hidden until the server's `can` or `docker` says otherwise, and asks again each time the page comes on screen.

## 4. Docs

`docs/windows.html`'s "Music files" note says to choose the folder in Settings → Setup → Music folder, in all nine
languages: moved with v2.1.3's promotion (`dev/release.md`: the docs site moves only then).

The install page (`docs/install.js`, 2.1.4-t1) never writes an example path into the command: with the box empty, or
a bare name Docker would take as a volume (`Music`), the `-v` line carries `<PATH_TO_YOUR_MUSIC>`, which Docker
refuses at once with its own "use absolute path", and the page says why under the box. A path is one Docker reads as
a folder: from `/`, a drive such as `C:\`, `./` (Docker 23 and later, and Compose), or the home folder's `~/`, which
Compose reads as typed and the run command gives as `$HOME`, since a quoted `~` is not read by the shell. Under the box it also says where the path is found: on a Mac as Finder shows
it, a NAS connected in Finder first and given as `/Volumes/<name>`; elsewhere a share mounted on the machine first.
The mount's note (`k137`, all nine languages) says what the folder is for, not "optional" and not labels alone. Like
the rest of the site, it reaches users when `dev` next reaches `main`.
