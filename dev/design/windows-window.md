# Windows app window

Status: test builds only, since 2.1.5-t1 (the owner, 2026-12-21). The release's executable is unchanged until the
owner says otherwise (§3).

## 1. Why

Windows users of the executable reported that the album page's Extra button was missing and that the queue showed
nothing. The owner put this down to the browser, asked for "its own native UI", and then asked to "Make a test version
only for now. So a single windows.exe installer with Rouen and ui".

The evidence points at the server, not the browser. The 2.1.3 log from the same user has no finished walk of the music
folder in two days: there is no `[local:walk]` line and no `[local] … album keys recorded` line, and Extra lists only
albums whose folder the walk has recorded (`album-extra.md` §2). The same user saw the same on their Mac, on Docker,
where no executable is involved. A window of Rouen's own shows the same page and gets the same answers from the same
server, so on its own it brings back neither. A log from 2.1.4, which says when the walk starts, how far it has got
and when it ends (`music-folder.md`), is what will settle the cause.

The owner was told this and chose to build the window as a test: an app window drawn by Microsoft Edge WebView2, put
on a rolling `test-windows` pre-release. A Windows-only UI written from scratch was offered and not chosen.

## 2. What it is

- **The test executable opens Rouen in a window of its own** every time it starts. The window is titled "Rouen", has
  Rouen's icon, and has no address bar or tabs. It shows Rouen's own pages from the server it runs
  (`http://localhost:<PORT>/`), drawn by WebView2. WebView2 is the Edge engine that Windows 11 includes and that Edge's
  updates put on Windows 10. The browser no longer opens on the first run, because the window does.
- **The server is unchanged.** Phones and browsers on the network reach Rouen as before, and Rouen's pages are the
  same pages in the window as in a browser.
- **Closing the window leaves Rouen running**, as closing a browser tab does now (the owner, 2026-12-21). Closing the
  console window still stops Rouen, and the app window closes with it. So does Rouen stopping on its own, with an
  error: the console keeps the reason, and no window is left showing a page that cannot come back.
- **Starting Rouen.exe again while Rouen runs** opens the window again and starts nothing else. If that executable
  holds a newer version than the install, the console says to close Rouen's console window and start it again to
  install that version.
- **A link to another site** (a new window or tab, or the page going to an address other than Rouen's own) opens in
  the default browser. Other addresses (`blob:`, `data:`, an app's own link) stay with WebView2, which handles them as
  Edge does.
- **The window keeps its size and place** (and whether it was maximised) from one run to the next. If the place is no
  longer on any screen, the window opens centred on the main screen.
- **If WebView2 is missing**, or the window program is not in the install, cannot start or ends with a fault (no .NET
  Framework 4.8, say), the browser opens as it did before. The console says why.
- **WebView2's own data** (its cache and the pages' storage) is kept in `%LOCALAPPDATA%\Rouen\webview`. That is
  outside `app\`, which every update overlays.
- **The developer tools stay on** (F12) in the test build, so a console's messages can be read when something goes
  wrong.

## 3. Test builds only

- The executable opens the window only when it carries the asset `window.txt`, which `tools/windows/build.js --window`
  puts in. `windows.yml` passes `--window` when `test-image.yml` calls it (`window: true`). It does not pass it when
  `release.yml` calls it, so a release's executable opens the browser as it always has.
- Every build carries the window program in its payload (`bin\window\`). So an in-app update to a release keeps the
  window for someone who installed with a test executable, and a release executable never starts the program.
- Making the window part of releases is the owner's call. When made, `release.yml` passes `window: true`, this design
  says so, and the docs site describes the window at that promotion (`dev/release.md`).

## 4. Where the test build is

- On a push to `dev`, `test-image.yml`'s `windows-test` job attaches the executable to the rolling **`test-windows`**
  pre-release as `rouen-windows-test.exe`, labelled with the version's file name. It is a job of its own, on `dev`
  alone and fetching the build's artifact, so the build itself runs with a read-only token on every branch. The pre-release is created once, is never Latest,
  and its tag is not a version, as with `test-lite` (`rouen-lite.md`). The download is always
  `https://github.com/meltface-80/Rouen/releases/download/test-windows/rouen-windows-test.exe`.
- A working branch's build stays the run's artifact, as before, and is built with the window.
- **To update a test install**, download the newer executable and run it: the bootstrap unpacks a newer version over
  the install and keeps `data\` and `config.json`. The in-app update offers releases as it does now. A test build
  (X.Y.Z-tN) is never offered an older release. Once X.Y.Z is released, the in-app update installs its payload, and the
  test executable keeps its window, because that payload carries the window program.

## 5. How it works

- **The window program** is in `tools/windows/window/`: C# on .NET Framework 4.8, a Windows Forms window holding the
  WebView2 control. .NET Framework 4.8 is part of Windows 10 (1903 and later) and Windows 11, so it needs nothing
  installed. The `Microsoft.Web.WebView2` package is pinned to one version. `windows.yml` builds it with
  `dotnet publish` into `bin/window/` before the payload is packed. It is told:
  - `--url`, the page;
  - `--data`, WebView2's folder;
  - `--state`, the file holding the window's place, written as the window is moved or resized and as it closes;
  - `--pid` and `--pid-exe`, the process holding the console and its executable. The window closes itself when that
    process ends. It watches the process only while it is that executable, since Windows gives a finished process's
    number to the next one; a process not running when the window starts is not watched.

  It exits 0 when closed, 2 on arguments it does not know, and 3 when WebView2 is not on the computer or cannot start,
  or on any fault. If the server stops answering, the window loads the page again every two seconds.
- **It runs from a copy outside the install**, `%LOCALAPPDATA%\Rouen\window\<version>\`, copied from `app\bin\window`
  once per version. Windows will not overwrite a program that is running, or a library it has loaded, so a window run
  from `app\` would make every in-app update, and a newer executable's unpack, fail while it is open. The copies of
  other versions are removed once no window runs from them.
- **`lib/windows-window.js`**, in the payload, is loaded by the bootstrap from the install, as the bootstrap loads
  `lib/updater.js`, using only Node's own modules. For a windowed executable:
  1. With an install there, the bootstrap itself asks `GET /api/status` on Rouen's port, at 127.0.0.1, with Node's own
     `http`. It asks before loading anything from the install, so an install from before the window, which has no
     `lib/windows-window.js`, is never unpacked over while it runs. An answer that is Rouen's (a 200 with `zone_count`,
     or a 401 from one of its gates: the login's `login` or `setup`, or the one-time choice's `choose`) means Rouen
     already runs. In that case the bootstrap starts the window, given the console's process and executable from
     `%LOCALAPPDATA%\Rouen\console.pid`, and exits once the window says it is ready (a line, `ready`, once WebView2
     has started), once it has ended, or after a minute. That way a window that cannot start still gets the browser.
     An install with no window to open gets the browser, and the console says how to install this executable.
  2. Otherwise the bootstrap starts Rouen as before and waits for `/api/status` to answer as in step 1 (every half
     second, for up to three minutes). Once it answers, it writes its own process id and executable to `console.pid`,
     so that a start that fails never takes the place of the Rouen that runs, and starts the window, watching this
     process. If Rouen stops, the bootstrap closes the window it started.
  3. The window is always started detached: it closes itself when the console's process ends, and keeps its place,
     rather than being killed with it.
  4. If the program is missing, cannot be copied out of the install, cannot start, or ends with anything but 0, the
     browser opens instead.
  5. The bootstrap reads the module afresh after an unpack, so the window is opened by the unpacked version.
- Tested here: `test/unit/windows-window.test.js`, `test/unit/windows-bootstrap.test.js` and
  `test/static/windows.test.js` (the workflows, the build's `--window`, the window program's source). No test builds
  the window program, because building it needs the package from nuget.org. CI's Windows runner builds it on every
  push, and it was compiled on Linux against .NET Framework's reference assemblies when it was written. Nothing here
  runs it. The owner's try of `test-windows` is what proves it on Windows.
