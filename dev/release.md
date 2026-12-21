# Release procedure

Read on demand from `CLAUDE.md`: before every push of a build, after every merge, when the user
says "merged" or "marked/moved to latest", and before touching `README.md`, `docker-compose.yml`,
the docs site, or a workflow. Every rule here is the user's decision; changing one is the user's
call, never a side effect.

## Branches (the owner's model, 2026-10-12 — supersedes "feature branch → main")

```
main   ←── only the owner merges, and only from dev. Merging here cuts a release.
  │
dev    ←── integration. Every finished stage lands here, by a PR the owner merges.
  │         Pushes to dev move the `:dev` image, which the owner's test box pulls.
  ├── roon-direct/stage-0-probe     one concern per branch, cut from dev
  ├── quality/updater-checksums
  └── …
```

- **Every piece of work is its own branch, cut from the current `dev`**, named
  `<area>/<what>` (`roon-direct/stage-0-probe`, `quality/updater-checksums`, `fix/<bug>`). One
  concern per branch. Never commit to `dev` or `main` directly.
- **A build branch carries its own version bump and CHANGELOG entry.** Versions keep counting up
  on `dev`; only the version on `main` when the owner merges becomes a release.
- **Test builds are numbered `X.Y.Z-tN`, with a lowercase `t` (the owner, 2026-10-22).** Every
  build going into `dev` takes the next test number of the coming release — `1.9.66-t1`,
  `1.9.66-t2`, … — where `X.Y.Z` is the version after the current Latest. The plain `X.Y.Z` is given only when the owner says to
  merge to `main` for a stable release: then a last build branch into `dev` bumps `package.json`
  to `X.Y.Z` and adds an `## [X.Y.Z]` entry above the test entries, gathering what they changed
  (`release.yml` takes the release notes from that entry, and tags `vX.Y.Z`). The test image is
  `<image>:X.Y.Z-tN-test`. The updater orders `X.Y.Z-tN` below `X.Y.Z` and above the release
  before it, so a test box is offered the stable release when it lands. 1.9.66 (the settings
  probe), merged into `dev` before this rule, is `1.9.66-t1`; the next build after a stable
  `X.Y.Z` is `X.Y.(Z+1)-t1`. `test/static/changelog.test.js` knows the scheme: a test series
  starts at `t1`, counts up by one, and its stable entry sits above it. `release.yml` refuses to
  release a `-tN` version, so a merge to `main` before the stable bump tags and builds nothing.
- **Betas are `X.Y.Z-betaN` (the owner, 2026-11-03, v2.0.0-beta1)**, cut only when the owner says. Between them
  the test builds go on as `X.Y.Z-tN` (after 2.0.0-beta1: 2.0.0-t1, t2, …, counting on through any later beta), and
  `X.Y.Z` itself ends the series. A beta is a release: the last build branch into `dev` bumps to it with its own
  entry, the merge to `main` releases it (`release.yml` releases every version but a `-tN`), as a pre-release until
  the owner marks it Latest. Both updaters and the APK's versionCode order a series as betas, then test builds, then
  the release (`lib/updater.js` cmpVer, `AppUpdate.compare`, `android.yml`; pinned by
  `test/unit/updater-version.test.js` and `test/static/android-version-code.test.js`), so a box on test builds is
  never offered a beta, which carries nothing it lacks. `test/static/changelog.test.js` counts a series' betas and
  test builds each by one.
- **A release's entry folds its test builds in (the owner, 2026-11-03: "I want all the test builds condensed to a
  single entry").** When the stable or beta entry is written, the `-tN` entries it gathers are removed from
  `CHANGELOG.md`; their detail stays in the git history.
- Push the branch. CI (`test-image.yml`) runs every gate and the whole suite, then builds
  `ghcr.io/meltface-80/musicd-remote:<version>-test`. Once that run is green, give the owner the
  docker command for it (template below).
- **Then open a pull request from the branch into `dev`** — never into `main` — saying what it
  changes, what was broken on purpose to prove the tests, and what is not covered. The owner
  reviews and merges it. **Claude never merges a pull request**, into `dev` or anywhere else.
- **A merged branch is finished.** It is deleted and never reused; follow-up work is a new branch
  from the new `dev`.
- Before starting a branch, and before every follow-up push to one, check whether its PR has
  already been merged (`git ls-remote`, the PR's state). Pushing to a merged branch is how
  v1.8.63 and v1.8.85 lost work.
- If `dev` has moved on while a branch was open, merge `dev` into the branch (never rebase or
  force-push a pushed branch) and re-run `npm run check`.
- **No conflicts to start with (the owner, 2026-10-21).** v1.9.32, v1.9.33 and v1.9.34 were open
  at once, each with its own entry at the top of `CHANGELOG.md` and its own `package.json`
  version. Every merge after the first conflicted, and resolving a conflict by taking one side
  lost 1.9.33's whole entry and part of 1.9.32's. So:
  - **One build branch with an open pull request at a time.** The next one opens only after the
    last is merged into `dev`. Work started meanwhile goes on its own branch without a version
    bump or CHANGELOG entry until then.
  - **The version bump and CHANGELOG entry are the branch's last commit.** Merge the latest `dev`
    in first, then bump to the version after `dev`'s, so the pull request opens with nothing to
    resolve. If `dev` moves before the merge, merge it in again (Claude, not the owner) and
    re-check.
  - **A CHANGELOG conflict keeps both entries, never one side**, newest version on top.
    `test/static/changelog.test.js` fails a CHANGELOG with a version missing, one twice, or a
    marker left in it, and a top entry that isn't `package.json`'s version. It cannot see a
    section lost from an entry still there, which is why the rule above comes first.
- **`dev` → `main` is the owner's alone.** Claude never opens that PR unless asked.
- Recommended to the owner (set in GitHub → Settings → Branches, not by Claude): protect `main` and
  `dev` — pull requests only, and the `Checks` jobs required to pass.
- **No tarball is committed** (since v1.8.70 — see "Images" below).
- **Two-phase release handshake (revised 2026-07-28 — supersedes the earlier rule).**
  - **"merged"** (to `main`) = the owner tested `dev` and merged it. This is the nod to
    **cut the release**: confirm the tag `vX.Y.Z` and a **pre-release** exist for it, and
    create them if the workflow didn't. Also confirm the version IMAGE
    `ghcr.io/meltface-80/musicd-remote:X.Y.Z` was pushed (release.yml's `image` job — check
    its run). Do NOT touch README / docs-site versions yet.
  - **"marked/moved to latest"** = the user is happy and has promoted the release. `latest.yml`
    then points `ghcr.io/…:latest` at it by itself — confirm that run went green. NOW run
    the full promotion pass: every README version reference, the docs-site fallback
    version/examples, **`docker-compose.yml`**, and the current-stable note (under README.md below) + the
    version-history table (`dev/history.md`), as a docs-only commit on the freshly-restarted branch. Since
    v1.8.72's promotion every install command pulls `ghcr.io/…:latest` with `--pull always`
    (Compose: `pull_policy: always`) and names no version, so what moves per release is the
    README title, the "new in" feature entries and the docs site's badge and fallback — but
    still read the install commands and `docker-compose.yml` against the builder's output.
    `docker-compose.yml` is on that list because it was NOT, and sat at v1.7.73 through
    twenty releases: nothing generates it (the docs-site builder writes its own, per user), so
    it only ever changes when someone remembers.
  - After every merge, VERIFY the release actually appeared (`list_releases` / `git
    ls-remote --tags`). The workflow failing silently is how v1.6.52-v1.6.55 shipped with
    no tag and no release at all.
- **Never write a literal `${{ ... }}`-style expression token in a workflow file**, not even
  inside a shell comment: Actions evaluates them anywhere in the file, and an invalid one
  fails the run at startup with zero jobs — which looks like "nothing happened", not an
  error. (Caused the v1.6.52-55 release outage.)
- The `old/` folder is gone: the owner deleted it on 2026-06-26 (`de19f90`, "Delete old directory").
  Its two historical tarballs (v1.5.37 and v1.5.49) are in git history —
  `git show de19f90^:old/roon-random-albums-v1.5.37-docker.tar.gz > v1.5.37.tar.gz` recovers one.
  It is not recreated: tarballs are not committed (above). The `old/` ignores in `.dockerignore`,
  the length gate and ESLint stay, harmless, so a local copy can never ship or be linted.

---

## Every build — required steps (in order)

**Docs-only exception:** a change that touches only `docs/` (the GitHub Pages site) and/or
repo documentation (`README.md`, `CHANGELOG.md`, `CLAUDE.md`, `dev/**`, `docker-compose.yml`) is NOT a
build. `docker-compose.yml` counts because it can only ever name an ALREADY-PUBLISHED image —
so it is a post-release edit by nature, exactly like the README's install commands. It skips
the version bump, the CHANGELOG entry and the docker install command, and builds no test image
(`test-image.yml` ignores pushes that touch only `docs/**`, `*.md` and `docker-compose.yml`) — `docs/` is never part
of the running extension. `npm run gates` still runs (it is cheap and index.js must stay
untouched), and the change still gets a normal review before commit. The v1.6.36 bump for the original docs page was reverted
for exactly this reason — do not repeat it.

1. Make code changes
2. Bump `package.json` version
3. Add a CHANGELOG.md entry (see format below)
4. `npm run check` — gates and the whole suite (`dev/quality.md`)
5. Commit in a single commit: code + `package.json` + `CHANGELOG.md`
6. Push the branch (cut from `dev` — see Branches above)
7. Wait for that commit's **Test image** run (`test-image.yml`) to finish green — check it via
   the GitHub API (`actions_list` workflow runs for the branch, matching the pushed SHA). Its
   `checks` job (gates + suite) runs first and the image is built only if it passes. A failed or
   cancelled run means there is nothing to test yet: fix it, don't hand out the command. The same
   run's `windows` job builds the Windows files and keeps them as the run's artifact (below).
8. Give the user the docker command for `:<version>-test` (see template below), and the link to
   the run's `Rouen-v<version>-windows-x64` artifact when the change is one a Windows install
   would show
9. Open a pull request from the branch into `dev` (never `main`). The owner merges it; once
   merged, the branch is finished — delete it, and start the next piece from the new `dev`

---

## Images (since v1.8.70)

Everything is published to **`ghcr.io/meltface-80/musicd-remote`**, for `linux/amd64` and
`linux/arm64`, by three workflows:

| Workflow | When | Tags |
|----------|------|------|
| `test-image.yml` | every push to a non-`main` branch (not docs-only), after `checks.yml` passes | `<version>-test` (pinned — use this one), `test` (last test build, any branch), and `dev` when the branch is `dev` (what the owner's test box pulls) |
| `release.yml` → `image` job | every merge to `main` that creates a new version | `<version>` |
| `latest.yml` | a release marked Latest (`released`/`edited`), or run by hand with a version | `latest` → `<version>` (built from the tag first if missing) |

- **Every install keeps the one-tap in-app update, the image included — a user requirement
  (2026-10-02).** v1.8.70 replaced it on the image with the pull command; the user rejected
  that and v1.8.71 restored it. Do not reintroduce a pull-only image.
- **The update check runs every 7 days, plus once at startup — the user's decision
  (2026-10-02).** v1.8.72 moved it to every 12 hours to match Mandarin; the user put it back
  in v1.8.73. `UPDATE_CHECK_MS` is pinned by a test. Do not change it unless asked.
- An in-app update unpacks the release INSIDE the container, so it lasts until the container is
  recreated. That is why every install command carries `--pull always` (Compose:
  `pull_policy: always`): a recreate then fetches the current `:latest` rather than restarting
  the stale local copy, which would quietly put the user back on an older version.
- The published image is built with `MUSICD_IMAGE=ghcr.io/…`. The app reads it to offer
  `docker pull …:latest` BESIDE the Update button (Settings → System, Roon's Settings page) —
  only for a release that exists as an image (`FIRST_IMAGE` = 1.8.70 in `lib/updater.js`).
- The image keeps the paths, port and (root) user it always had: an existing `musicd-remote-data`
  volume must keep working when a tarball install switches to the image.
- The release still carries a tarball asset, and must keep it: EVERY one-tap update installs from
  it — native, locally built container and published image alike.
- The package is PUBLIC: it took the public repository's visibility on its first push
  (v1.8.70's test image), verified by pulling the manifest with an anonymous token — no
  `docker login` is needed. If a pull ever answers `denied`, check GitHub → Packages →
  musicd-remote → Package settings before anything else.
- No tarballs are committed to the repo any more.

---

## The Windows build (since v1.9.67-t7)

A native Windows install: one executable, no Docker and no Node.js on the machine. Two files,
named in `lib/windows-release.js` and made by `tools/windows/build.js` on a Windows runner
(`windows.yml`, called after `checks.yml` by the two workflows below):

| File | What it is |
|------|------------|
| `Rouen-vX.Y.Z-windows-x64.exe` | node.exe with `lib/windows-bootstrap.js`, the payload and the version inside it (Node's single-executable application). Run, it unpacks the payload into `%LOCALAPPDATA%\Rouen\app` the first time, or when it is newer than what is there — never older — and runs `launcher.js` from there in a second copy of itself, which supervises `index.js` in a third, exactly as `npm start` does. Closing its console window stops Rouen. |
| `Rouen-vX.Y.Z-windows-x64.tar.gz` | The payload: the app with `node_modules` built for Windows (`npm install --omit=dev` on the runner). What the executable unpacks, and **what a Windows install's one-tap update downloads** instead of the source tarball — the tarball carries no modules, and the build has no npm to install any. |

| Workflow | When | Where the files go |
|----------|------|--------------------|
| `test-image.yml` → `windows` | every push to a working branch (not docs-only), after `checks`; built with `--window` | the run's artifact `Rouen-v<version>-windows-x64`, kept 14 days — Actions → the run → Artifacts; on a push to `dev`, the `windows-test` job (the only one here that can write) puts the executable on the rolling **`test-windows`** pre-release as `rouen-windows-test.exe` (created once, never Latest, its tag not a version) |
| `release.yml` → `windows` | every merge to `main` that creates a release, after the `release` job | attached to that version's release, beside the tarball; skipped when the release already carries both, so a re-run or a docs-only merge never rebuilds them |

- **A Windows install is offered a release the moment every other install is, and installs it the
  same way (the user's ask, 2026-10-26: "update at the same time as Linux").** Same check, same
  release, same button; `lib/updater.js` picks the payload by its name (`windows` option, set
  from `RRA_WINDOWS_EXE`, which the executable puts in the environment). The payload lands a few
  minutes after the release is cut; asked to update before then, the install says so and installs
  nothing. The runner uses Node 20, the image's major: better-sqlite3 9.6 has a prebuilt binary
  for it and none for 22, and node-gyp cannot find a Visual Studio it knows on windows-latest, so
  on 22 the install failed outright (run 250 of this branch). The launcher applies a staged payload's `node_modules` whole and
  runs no npm (`.update/READY` carries `modules: true`; `lib/relaunch.js`).
- **Rouen's own window, in test builds only (since 2.1.5-t1, `dev/design/windows-window.md`).** An executable built
  with `--window` (the asset `window.txt`) opens Rouen in a WebView2 window of its own instead of the browser:
  `windows.yml` builds `tools/windows/window` (C#, .NET Framework 4.8) into `bin/window/` before the payload is packed,
  so every payload carries it, and passes `--window` only when `test-image.yml` calls it (`window: true`). A release's
  executable opens the browser until the owner says otherwise; then `release.yml` passes `window: true` and the docs
  site describes it at that promotion. Hand a Windows tester
  `https://github.com/meltface-80/Rouen/releases/download/test-windows/rouen-windows-test.exe`: running a newer one
  unpacks it over the install, keeping `data\` and `config.json`.
- The executable is **not code-signed**: Windows SmartScreen warns on first run (More info → Run
  anyway). Signing needs a certificate the owner would have to buy; nothing here assumes one.
- **The payload's ffmpeg is gyan.dev's FFmpeg 8.0.1 full build (since v2.0.1-t2), not ffmpeg-static's.**
  ffmpeg-static installs gyan.dev's "essentials" build on Windows (6.1.1 at 5.3.0), which has no soxr. The phone's
  Opus resamples with soxr (`lib/phone/session.js`), so on Windows every Opus session made nothing while lossless
  played (a Windows user, 2026-11-04). The Docker image's ffmpeg-static (johnvansickle.com, Linux) has soxr.
  `windows.yml` downloads the full build after the install, checks it against its pinned SHA-256, and copies its
  `ffmpeg.exe` (with its licence and readme) over `node_modules/ffmpeg-static/ffmpeg.exe`, where Rouen looks first
  (`lib/waveform-decode.js`). Moving to a newer FFmpeg means changing the URL and the SHA-256 together. Then
  `node tools/windows/check-ffmpeg.js` fails the build unless that ffmpeg has soxr and libopus and a phone session
  (`lib/phone/session.js` itself) makes sound in Opus and in lossless. The full build's `ffmpeg.exe` is 211 MB
  (the essentials one was 83 MB), which makes the payload and the executable about 50 MB larger.
- `data/` and `config.json` under the app directory are never overlaid — the pairing, the
  account and the history survive every update and every newer `.exe` run over the install.
- `node tools/windows/build.js` (`npm run build:windows`) on Linux or macOS builds the same thing
  for that platform, named `Rouen-v<version>-<platform>-<arch>`, which is how the bootstrap is
  tried without a Windows machine: run it with `RRA_HOME=<dir>` and `PORT=<port>`. The output
  (`dist/`) is ignored by git, the image and the payload itself.
- Pinned by `test/static/windows.test.js` (the workflows and the names) and tested in
  `test/unit/windows-bootstrap.test.js`, `test/unit/updater-windows.test.js` and
  `test/unit/relaunch.test.js`. Nothing in CI runs the executable on Windows; the owner's try of
  the run artifact is what proves a build there, before it is merged.
- The docs site describes the Windows install since v1.9.67's promotion (`docs/v1.9.67-promotion`):
  a "Native on Windows" card, an "Install on Windows" section and a Windows uninstall entry. Every
  promotion reads them against the release's assets as it reads the Docker commands.

---

## GitHub releases — user-controlled

The user manually publishes releases on GitHub when they are satisfied with testing.

- **Never create a GitHub release yourself.**
- **Never change the latest/pre-release status yourself.** Marking a release Latest is also
  what moves the `:latest` image — that is the user's call, every time.

---

## The docs site (since 2.0.8)

The owner, 2026-11-27: "Make the GitHub.io look like Mandarin's version which is much cleaner." Until 2.0.8 the site was
one page (`docs/index.html`, 8,317 lines, its eight languages inline). Since 2.0.8 it is laid out as Mandarin's site is:

- `index.html`: the contents. The hero (the two logos, the version badge, Install, What's new, Features), then cards in
  three groups (Get started, Using Rouen, Setting up and help), one per page. An address of the one-page site
  (`#install`, `#native`, `#how-shelf` …) opens its page (a script at the top of `index.html`).
- One page a subject: `install.html` (with `install.js`, the command builder), `windows.html`, `unraid.html`,
  `android.html`, `features.html`, `hqpweb.html`, `api-keys.html`, `environment.html`, `first-run.html`,
  `uninstall.html`; `queue-history.html` is the one page with its own look, as before.
- `site.css`: Mandarin's site's, with Rouen's own parts at its end. `site.js`: the feature cards' ⓘ, the Copy buttons
  and the contents page's live version. `i18n.js`: Mandarin's (stored as `rouen-lang`); each language's words are
  `i18n/<lang>.json`, keyed by `data-i18n` as before, English being the pages' own text. `fonts/`: Manrope and Young
  Serif, Mandarin's.

**A promotion's version** is in: `index.html` (the badge and the two `.ver`), `install.js` (`FALLBACK_VERSION`),
`install.html` (`ver-line`), `windows.html` and `features.html` (the Windows file names), `android.html`, and the same
places in each `i18n/<lang>.json`. `grep -rn "<old version>" docs` finds every one.

## README.md — frozen until told otherwise

- The README contains version references: its title and the "new in vX" feature entries. Its
  install commands pull `ghcr.io/meltface-80/musicd-remote:latest` (since v1.8.72's promotion) and
  carry none.
- **Do not change any version number in README.md** unless the user explicitly says
  "promote to latest" or "update the README".
- **The README points to the docs site and repeats nothing (the owner, 2026-11-03: "For the readme.md point users to
  the GitHub.io site. No point repeating everything").** Its title line carries the version; its links go to the
  site's sections (Features, Install, Windows, Unraid, Rouen for Android, Rouen + HQPWeb, Uninstall). The Windows
  steps and the hqpweb usage live on the site only; the README keeps the hqpweb credit and its link. One exception,
  since v2.1.0 (the owner, 2026-12-15, of the README and the site: "they need to state [what] this does and also what
  it doesn't do short hooked concise"): a short **What it does / What it doesn't**, the same bullets as the site's
  contents page (`about.*` in `docs/index.html` and each `i18n/<lang>.json`). A change to what Rouen does or doesn't
  moves all three.
- Current version in the README: **v2.1.4**, at the owner's word (2026-12-18: "Once merged and dev green, merge to main
  as a update. Update in usual style"). The music folder on Docker and on a network share; one short entry (What's
  new, What's fixed, What's changed) for everything since v2.1.3, 2.1.4-t1 to t3 folded in. Its release branch into
  `dev` bumped 2.1.4-t3 to 2.1.4 and carried the promotion (the README's title, the docs site's badge, fallback,
  version lines, "What's new" line and Windows file names in all nine languages, this note, `dev/history.md`). Claude
  merges it into `dev`, then `dev` into `main`, at that word; the owner marks it Latest.
- Before that the README pointed at **v2.1.3**, at the owner's word (2026-12-17: "When merged and dev is green do the
  update release to main"). Favourites on Home, every album of two or more discs as a box set, and the music folder on
  Windows; one short entry (What's new, What's fixed, What's changed) for everything since v2.1.2, 2.1.3-t1 to t5
  folded in. Its release branch into `dev` bumped 2.1.3-t5 to 2.1.3 and carried the promotion (the README's title, the
  docs site's badge, fallback, version lines, "What's new" line and Windows file names in all nine languages, the
  Windows page's "Music files" note for Setup → Music folder (`dev/design/music-folder.md` §4), this note,
  `dev/history.md`). Claude merges it into `dev`, then `dev` into `main`, at that word; the owner marks it Latest.
- Before that the README pointed at **v2.1.2**, at the owner's word (2026-12-17: "As soon as that's done I want to put an
  update out. Normal style with What's new / What's fixed / What's changed. I'll mark it latest when I want to"). Box
  sets, an album's booklet and artwork, and fixes; one short entry (What's new, What's fixed, What's changed) for
  everything since v2.1.1, 2.1.2-t1 to t18 folded in. Its release branch into `dev` bumped 2.1.2-t18 to 2.1.2 and
  carried the promotion (the README's title, the docs site's badge, fallback, version lines, "What's new" line and
  Windows file names in all nine languages, this note, `dev/history.md`). Claude merges it into `dev`, then `dev` into
  `main`, at that word; the owner marks it Latest.
- Before that the README pointed at **v2.1.1**, at the owner's word (2026-12-16: "Go for a 2.1.1 release … Just refer to
  making things more robust and compliant and [list] the bugs and tweaks done … short n sweet but correct and factual.
  I'll mark as latest"). One short entry (New, Changed, Fixed) for everything since v2.1.0, 2.1.1-t1 to t22 folded in;
  the robustness work is named in general terms only, at the owner's word. Its release branch into `dev` bumped
  2.1.1-t22 to 2.1.1 and carried the promotion (the README's title, the docs site's badge, fallback, version lines,
  "What's new" line and Windows file names in all nine languages, this note, `dev/history.md`). Claude merges it into
  `dev`, then `dev` into `main`, at that word; the owner marks it Latest.
- Before that the README pointed at **v2.1.0**, at the owner's word (2026-12-15: "Merged to Dev do another release run but
  this will be a promotion to version 2.1 for both apps and the docker installer … leave it for me to [mark] latest").
  An unofficial Roon remote with no extension needed; one short entry (New, Changed, Fixed, Good to know) for everything
  since v2.0.9, the last Latest (v2.0.10 was released and set back to pre-release; its own entry stays), with
  2.0.11-t1 folded in. Its release branch into `dev` bumped 2.0.11-t1 to 2.1.0 and carried the promotion (the README's
  title and its What it does / What it doesn't, the docs site's badge, fallback, version lines, "What's new" line and
  Windows file names in all nine languages, the site's new "What Rouen is, and isn't", the pages that said the
  extension must be enabled, this note, `dev/history.md`). Claude merges it into `dev`, then `dev` into `main`, at that
  word; the owner marks it Latest.
- Before that the README pointed at **v2.0.9**, at the owner's word (2026-12-12: "look for anything obviously wrong and
  then fix it before I want you to update to 2.0.9"). The Audio Time Machine, a queue that follows the phone, labels
  from Roon first and the Shelf as rows or off; one short entry (New, Changed, Fixed) for everything since v2.0.8, with
  2.0.9-t1 to t29 folded into it. Its release branch into `dev` bumped 2.0.9-t29 to 2.0.9 and carried the promotion
  (the README's title, the docs site's badge, fallback, version lines, "What's new" line and Windows file names in all
  nine languages, this note, `dev/history.md`). Claude merges it into `dev`, then `dev` into `main`, at that word.
- Before that the README pointed at **v2.0.8**, at the owner's word (2026-11-27: "Let's do the merge from dev to main").
  Profiles shared with Roon both ways, Smart Picks found and added through Roon with no streaming sign-in, and Discover
  on Home; one short entry (New, Changed, Fixed) for everything since v2.0.5, as v2.0.6 and v2.0.7 were held and never
  released; 2.0.8-t1 to t11 folded into it. Its release branch into `dev` bumped 2.0.8-t11 to 2.0.8 and carried the
  promotion (the README's title, the docs site's badge, fallback, version lines and Windows file names in all nine
  languages, this note, `dev/history.md`). Claude merges it into `dev`, then `dev` into `main`, at that word. The docs
  site's restyle after Mandarin's ("Make the GitHub.io look like Mandarin's version which is much cleaner") follows on
  a docs-only branch.
- Before that the README pointed at **v2.0.7** (never released: held for profiles shared with Roon), at the owner's word (2026-11-26: "Fix flaky test and the update dev to
  main. Again, release notes are short and precise: New, Changed, Fixed. Not war and peace"). Profiles, and Smart Picks
  that follow the listening; one short entry (New, Changed, Fixed) for everything since v2.0.5, as v2.0.6 was held and
  never released; 2.0.7-t1 to t6 folded into it. Its release branch into `dev` bumped 2.0.7-t6 to 2.0.7 and carried the
  promotion (the README's title, the docs site's badge, fallback, version lines and Windows file names in all nine
  languages, this note, `dev/history.md`). Claude merges it into `dev`, then `dev` into `main`, at that word.
- Before that the README pointed at **v2.0.6** (never released: held for profiles), at the owner's word (2026-11-26: "Merge dev into main to update. Release
  notes, only lists what new, changed, fixed since the last latest version. Do not list each stage of the Dev builds
  between last latest and this latest. Short but concise release notes. Not war and peace"). Smart Picks follows the
  listening, native mode always on, suggestions open inside Rouen; 2.0.6-t1 to t22 are folded into one short entry
  (New, Changed, Fixed), Rouen Lite left out (it is released only on `test-lite`). Its release branch into `dev` bumped
  2.0.6-t22 to 2.0.6 and carried the promotion (the README's title, the docs site's badge, fallback, version lines and
  Windows file names in all nine languages, native mode's "how to" now saying it has no switch, this note,
  `dev/history.md`). Claude merges it into `dev`, then `dev` into `main`, at that word.
- Before that the README pointed at **v2.0.5**, at the owner's word (2026-11-11: "bump to v2.0.5 and merge to main. Do
  the usual and promote etc. PR and merge when all green. Keep release notes brief. Fixed playlists artist used"). A
  playlist's tracks show their artist, not the composers; 2.0.5-t1 is folded into its entry (Fixed only). Its release
  branch into `dev` bumped 2.0.5-t1 to 2.0.5 and carried the promotion (the README's title, the docs site's badge,
  fallback, version lines and Windows file names in all nine languages, this note, `dev/history.md`). Claude merges
  it into `dev`, then `dev` into `main`, at that word.
- Before that the README pointed at **v2.0.4**, at the owner's word (2026-11-11: "All playlists work is working. Bump
  version to main as per normal. Promote as per normal. New, Fixed, Changed. Mark release as latest. Merge to main in
  shortest path possible"). Edit playlist, Shuffle, find and the A–Z slider on a playlist's page, its top held in view,
  with playlist and Appears on fixes; 2.0.4-t1 to t13 are folded into its entry (New / Fixed / Changed). Its release
  branch into `dev` bumped 2.0.4-t13 to 2.0.4 and carried the promotion (the README's title, the docs site's badge,
  fallback, version lines and Windows file names in all nine languages, a "New in v2.0.4" line on the library card
  (k082a), this note, `dev/history.md`). Claude merges it into `dev`, then `dev` into `main`, at that word.
- Before that the README pointed at **v2.0.3**, at the owner's word (2026-11-10: "Time to bump to v2.0.3 and promote.
  Readme.md and GitHub.io need updating. Release notes to state in the below format. Not war and peace. Short and
  accurate — New, Fixed, Changed. PR and merge to main accordingly"). Album versions, Roon's signal path on Now
  playing, Appears on, the phone album screen like Mandarin's and the playlist page, with away-from-home and
  native-mode fixes; 2.0.3-t1 to t21 are folded into its entry, whose sections are **New / Fixed / Changed**, one short
  line each (the owner's form for release notes from this release on). Its release branch into `dev` bumped 2.0.3-t21
  to 2.0.3 and carried the promotion (the README's title, the docs site's badge, fallback, version lines and Windows
  file names in all nine languages, its menu text moved to the bar, a "New in v2.0.3" line on the album card, this
  note, `dev/history.md`). Claude merges it into `dev`, then `dev` into `main`, at that word. Latest is the owner's
  click.
- Before that the README pointed at **v2.0.2**, a small stable fix release for the Rouen Android app, at the owner's word
  (2026-11-06: "Bump to 2.0.2 and merge to Main. Do the promotion and update to github.io site at the same time"). It
  fixes the Home search hiding the first letters typed (the results count moved to its own line below the field) and
  makes Rouen's own UI Settings the only text-size control in the app (the WebView's text zoom pinned to 100% and
  pinch-zoom disabled, so the phone's system font-size setting can't over-enlarge and break the layout). A special
  thanks to gert_mogensen from the Roon forum, who found and clearly reported both. Its release branch into `dev` bumped
  2.0.2-t1 to 2.0.2 and carried the promotion (the README's title, the docs site's badge, fallback, version lines and
  Windows file names, this note, `dev/history.md`), after merging `main` into it; Claude merges it into `dev`, then
  `dev` into `main`. Latest is the owner's click.
- Before that the README pointed at **v2.0.1**, a stable hotfix release, at the owner's word (2026-11-04: "When Dev is
  green do a pr and merge to main … Update and promote in the same pr/merge. This is a hotfix", then "do the version
  v2.0.1 and drop beta"). It fixes Opus on Windows (FFmpeg with soxr), makes the built-in Tailscale off until wanted with
  no diagnostic upload, and adds the stutter logs; 2.0.1-t1 to t3 are folded into its entry. Its release branch into
  `dev` bumped 2.0.1-t3 to 2.0.1 and carried the promotion (the README's title, the docs site's badge, fallback, version
  lines and Windows file names, this note, `dev/history.md`), as v1.9.71's hotfix did. Claude merges it into `dev`, then
  `dev` into `main` (#466, #467). The owner marked it Latest on 2026-11-04 ("Marked latest"); `latest.yml` pointed
  `:latest` at it (runs 82–84 green). The docs site's first deploy of it timed out on GitHub's side and passed when re-run.
- Before that the README pointed at **v2.0.0-beta2**, a beta, marked Latest by the owner on 2026-11-03 ("Marked latest").
  Released from `dev` by #457 at the owner's word ("Next will be V2.0 beta2. Merge to main when done"); its promotion
  (the README's title, the docs site's badge, fallback and Windows file names, this note, `dev/history.md`) is a
  docs-only branch into `dev` after it was marked, and reaches the site with the next merge to `main`.
- Before that the README pointed at **v2.0.0-beta1**, a beta, at the owner's word (2026-11-03, above). The release
  branch into `dev` bumped 1.9.72-t83 to 2.0.0-beta1 and carried the promotion (the README, the docs site with its
  new Rouen for Android section, this note, `dev/history.md`). At the owner's answer ("I merge to main", meaning
  Claude: "I merge dev into main when green"), Claude merges it into `dev`, then `dev` into `main`. Latest is the
  owner's click.
- Before that the README pointed at **v1.9.71**, a hotfix. At the user's word
  ("Once done, tested and verified push a fix out to main and cut a new release, promote etc. v1.9.71 a hotfix update",
  2026-10-28): one release branch into `dev` bumped 1.9.71-t2 to 1.9.71 and carried the promotion (the README's title
  and Windows file name, the docs site, this note, `dev/history.md`), after merging `main` into it; Claude merged it into
  `dev` and `dev` into `main` at that word. Latest is the user's click (Claude has no tool that edits a release).
- Before that the README pointed at **v1.9.70**. At the user's word ("Cut a
  release to main 1.9.70. Update and promote in the same pr and auto merge and set release to latest", 2026-10-28):
  one release branch into `dev` bumped 1.9.70-t14 to 1.9.70 and carried the promotion (the README's title and Windows
  file name, the docs site, this note, `dev/history.md`), after merging `main` into it; Claude merged it into `dev`,
  merged `dev` into `main`, each at that word and for this release only. Latest was left to the user's click: no tool
  Claude has edits a release (the release stayed a pre-release until then).
- Before that the README pointed at **v1.9.69**. At the user's word ("Release
  1.9.69 to main … it's time to let users test it across their different devices to help find bugs. Promote and cut
  a new release tag in the same PR/Merge and don't [merge] to main automatically", 2026-10-27): one release branch
  into `dev` bumped 1.9.69-t1 to 1.9.69 and carried the promotion (the README's title and Windows file name, the docs
  site, this note, `dev/history.md`), after merging `main` into it so its docs were current; the `dev` → `main`
  pull request that cuts the release and promotes in one merge is the user's to merge. Latest is left to the user.
- Before that the README pointed at **v1.9.68**. Released from `dev` at the
  user's word ("When pr #322 (the other sessions) has merged do a full 1.9.68 release to main and maintain the
  GitHub.io site and readme.md instructions for Windows users", 2026-10-27), after a release branch bumped
  1.9.68-t3 to 1.9.68. The README's title and its Windows steps, the docs site, this note and `dev/history.md`
  moved on `docs/v1.9.68-promotion`, a docs-only branch from `main`, in the same request. Latest is left to the
  user: until it is marked, `:latest`, the docs site's live version check and the update offer stay on v1.9.67.
- Before that the README pointed at **v1.9.67**. Released from `dev` by #318 at the
  user's word ("Monitor Dev and when completed cut a new release on main … This will be v1.9.67", 2026-10-27), after
  #317 bumped 1.9.67-t8 to 1.9.67; Claude merged #317 and #318 at that word. The README's title, the docs site (with
  the Windows install, new in this release), this note and `dev/history.md` moved on `docs/v1.9.67-promotion`, a
  docs-only branch from `main`, in the same request ("Update readme.md and GitHub.io site"), before the release was
  marked Latest: until it is, `:latest`, the docs site's live version check and the update offer stay on v1.9.66.
- Before that the README pointed at **v1.9.66**. Released from `dev` by #307 at the
  user's word ("Cut a new release to main and merge"; they let users report back rather than test it), after #306
  bumped 1.9.66-t16 to 1.9.66. The user then said "Mark it Latest and update the README": the README's title, the
  docs site, this note and `dev/history.md` moved on `docs/v1.9.66-promotion`, a docs-only branch from `main`.
- Before that the README pointed at **v1.9.65**. Released from `dev` by #283 and
  marked Latest by the user on 2026-10-22; the user moved the README's title themselves (#284, "Native Mode for direct
  server control"), and the docs site, this note and `dev/history.md` followed on `docs/v1.9.65-promotion`, a docs-only
  branch from `main` the user asked for. `docker-compose.yml` names no version (`:latest`), so had nothing to move.
- Before that the README pointed at **v1.9.7**. Moved there at the user's word
  ("Also update readme.md and GitHub.io") on `claude/v1.9.7-docs`, a docs-only branch from main made after v1.9.7's
  merge (#199) — v1.9.7's own branch was already merged when the docs were ready, so they could not ride in it.
  v1.9.7 was marked Latest the same evening. v1.9.4–v1.9.6 were never promoted on their own; the README's
  "new in v1.9.4–v1.9.7" Shelf entry and the docs site's Shelf card cover all four.
- Before that the README pointed at **v1.9.3**. Promoted at the user's word
  ("promote to latest") on `claude/lastfm-api`, after v1.9.3 was marked Latest, in the same branch as the Last.fm
  key instructions and the uninstall section, so one merge brings all three. v1.9.2 was never promoted on its own
  (it shipped inside v1.9.3's merge); its fix is listed in v1.9.3's README entry. Before that the README pointed at
  v1.9.1, moved there in v1.9.1's own branch ("I only want a single merge"), which also folded in v1.8.87's
  never-run promotion.
- **The README and the docs site are titled "Rouen + HQPWeb"** (the user's wording, 2026-10-08), and
  each carries a section of that name crediting statelycurmudgeon's hqpweb, linking its repository,
  and giving its usage steps — Rouen's own and hqpweb run on its own, the latter taken from hqpweb's
  README. The project spells itself "hqpweb"; body text uses that. CrystalGipsy / HQPlayer Bridge is
  NOT credited anywhere, at hqpweb's developer's request — and nothing from that project is used.
- The extension is named **Rouen** since v1.8.74 (it was MusicD Remote; "for Roon" is descriptive, not part of the name). The rename is display-only: the Docker image/container/volume (`musicd-remote`, `musicd-remote-data`), log file names and the repository keep their names. The Roon `extension_id` must NEVER change — it would force every user to re-authorize.
- **Releases are titled `Rouen + HQPWeb vX.Y.Z`** (since v1.9.1, the user's wording — v1.8.87 was
  renamed to it by hand; from v1.8.74 to v1.8.85 they were `Rouen vX.Y.Z`), never `MusicD Remote
  vX.Y.Z`. `release.yml` sets the title (`--title "Rouen + HQPWeb $TAG"`), pinned by
  `test/static/images.test.js`. Every release from v1.8.74 to v1.8.76 came out as "MusicD Remote …"
  because the rename missed the workflow, and the user renamed each by hand. After every merge,
  check the new release's TITLE as well as its existence.
- **The repository is now `meltface-80/Rouen`** (renamed by the user; the old `MusicD-Remote` URL
  redirects). Nothing may derive a published name from the repository name. All three image
  workflows derived the image from `$GITHUB_REPOSITORY`, so the rename silently moved every image
  to `ghcr.io/meltface-80/rouen` while every install command still pulled `musicd-remote`, and its
  `:latest` stayed at v1.8.73 (fixed in the v1.8.76 reissue). The image is NAMED `musicd-remote`
  in the workflows, and a test fails if it is derived again.
- **The release tarball keeps its name**, `MusicD-Remote-vX.Y.Z.tar.gz`. The updater finds the
  asset by extension, so renaming it would be safe, but it is not part of the display name and
  stays as it is unless the user asks.

---

## CHANGELOG.md format

Add a new section at the top, above the previous version:

```
## [X.Y.Z-tN] — YYYY-MM-DD

### Added / Fixed / Changed
- Description of change
```

`X.Y.Z-tN` for a test build into `dev`; `X.Y.Z` only for the stable release (see Branches).

**A release's entry (the owner, 2026-11-10, v2.0.3): "Not war and peace. Short and accurate."** It is the GitHub
release notes (`release.yml` takes it whole), so it has a sentence or two, then **What's new**, **What's fixed** and
**What's changed** (the owner's headings from v2.1.2, 2026-12-17: "Normal style with What's new / What's fixed / What's
changed"), each a few one-line bullets a user can read. The why, the class of error and the tests stay in the test builds'
entries in git history, not in the release's.

---

## After each build — docker install command template

Once the test image's run is green, give this command with the version filled in. It pulls
FIRST, and everything after the pull sits inside `&& { … }`, so a failed pull leaves the
running container untouched. **Lines pasted one after another do not do that**: a shell runs
each one whatever the last one did. That is how the template stood until 2026-10-03, when the
user ran it for v1.8.74 before the image was built — the pull failed, and the stop and the
remove ran anyway. Use the music path the user actually runs with (that day it was
`/mnt/dietpi_userdata/MyMusic`). Drop the `/music` mount line when the user is testing a
Qobuz/Tidal streaming-only scenario.

```bash
sudo docker pull ghcr.io/meltface-80/musicd-remote:NEW-test && {
  sudo docker stop musicd-remote
  sudo docker rm musicd-remote
  sudo docker run -d \
    --name musicd-remote \
    --restart unless-stopped \
    --network host \
    -v musicd-remote-data:/app/data \
    -v /mnt/dietpi_userdata/MyMusic:/music:ro \
    ghcr.io/meltface-80/musicd-remote:NEW-test
}
# NOTE: the volume holds the Roon pairing + history. New installs (and the
# user's box, after the one-time v1.6.32 copy migration) use
# musicd-remote-data; pre-v1.6.32 installs must copy roon-random-albums-data
# into it once (see README Updating) — a wrong/renamed volume silently
# starts empty (re-pairing, lost history).
```

Old locally built images (`musicd-remote:<version>`, from the tarball days) can be removed once
the switch is made: `sudo docker images musicd-remote` lists them, `sudo docker image rm
musicd-remote:<version>` removes one. Never suggest `docker image prune -a` — it takes every
unused image on the machine, not just this app's. Removing an image never touches a volume.

---
