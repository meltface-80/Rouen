"use strict";
// ---------------------------------------------------------------------------
// v1.9.67-t7: the Windows build, pinned.
//
// Nothing here can run GitHub Actions or build on Windows, so what would
// quietly break the promise if it drifted is pinned as text:
//   * every release gets the two files (the executable and the payload a
//     Windows install updates from), by the same workflow run that makes the
//     release — so a Windows install is offered the release when every other
//     install is, and finds something to install;
//   * every working-branch push keeps a Windows build with its run, to try
//     before merging, as the test image is; built with Rouen's own window
//     (2.1.5-t1, dev/design/windows-window.md), and dev's on the rolling
//     test-windows pre-release, while a release's executable opens the browser;
//   * the names the workflow attaches are the ones the updater looks for;
//   * the bootstrap inside the executable uses Node's own modules only, since
//     nothing else is there when it first runs;
//   * the build's output never rides into an image, a payload or a commit.
// ---------------------------------------------------------------------------
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { builtinModules } = require("node:module");
const { REPO_ROOT } = require("../lib/extract");
const { EXE_SUFFIX, PAYLOAD_SUFFIX, windowsAssetNames } = require("../../lib/windows-release");
const build = require("../../tools/windows/build");

const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

test("the Windows workflow (v1.9.67-t7)", async (t) => {
  const win = read(".github/workflows/windows.yml");
  const release = read(".github/workflows/release.yml");
  const testImg = read(".github/workflows/test-image.yml");

  await t.test("THE one: release.yml attaches the build to every release, after the release exists", () => {
    const job = /^  windows:\n((?:(?!^  \S)[\s\S])*)/m.exec(release);
    assert.ok(job, "release.yml has no windows job");
    assert.match(job[1], /needs:\s*release/, "the Windows build must follow the release it goes on");
    assert.match(job[1], /uses:\s*\.\/\.github\/workflows\/windows\.yml/);
    assert.match(job[1], /publish:\s*true/, "release.yml does not ask for the build to be attached");
    assert.match(job[1], /contents:\s*write/, "the caller must grant what attaching an asset needs");
  });

  await t.test("test-image.yml keeps a build with every working-branch run, after the checks", () => {
    const job = /^  windows:\n((?:(?!^  \S)[\s\S])*)/m.exec(testImg);
    assert.ok(job, "test-image.yml has no windows job");
    assert.match(job[1], /needs:\s*checks/, "a red branch gets no Windows build, as it gets no image");
    assert.match(job[1], /uses:\s*\.\/\.github\/workflows\/windows\.yml/);
    assert.doesNotMatch(job[1], /publish/, "a test build is never attached to a release");
    assert.match(job[1], /contents:\s*read/, "every branch's build runs with a token that can write");
    assert.match(win, /upload-artifact@v\d+/, "windows.yml no longer keeps the test build with the run");
    assert.match(win, /if:\s*inputs\.publish == false\s*\n\s+uses:\s*actions\/upload-artifact/, "the artifact is kept only for a test build");
  });

  await t.test("the workflow builds on Windows with the build script, and attaches the two names the updater knows", () => {
    assert.match(win, /runs-on:\s*windows-latest/);
    // The image's major (Dockerfile node:20): better-sqlite3 9.6 has a prebuilt
    // binary for it and none for 22, which left npm compiling on a runner whose
    // Visual Studio node-gyp did not know.
    assert.match(win, /node-version:\s*20/, "the executable is built on Node 20, as the image is");
    assert.match(win, /npm install --omit=dev/, "the payload's node_modules come from a production install on the runner");
    assert.match(win, /run:\s*node tools\/windows\/build\.js --out dist/);
    assert.match(win, /gh release upload "\$TAG" "dist\/\$EXE" "dist\/\$PAYLOAD"/, "the two files are not attached to the release");
    assert.match(win, new RegExp('exe=Rouen-v\\$V' + EXE_SUFFIX.replace(/\./g, "\\.")), "the executable's name differs from lib/windows-release.js");
    assert.match(win, new RegExp('payload=Rouen-v\\$V' + PAYLOAD_SUFFIX.replace(/\./g, "\\.")), "the payload's name differs from lib/windows-release.js");
    assert.match(win, /publish:\s*\n\s+description:[^\n]*\n\s+type:\s*boolean\s*\n\s+default:\s*false/, "publish must be opt-in");
    assert.match(win, /gh release view "\$TAG"[\s\S]*exists=/, "windows.yml no longer skips a release that carries the build");
    assert.doesNotMatch(win, /:latest\b/, "windows.yml touches `latest`");
    assert.doesNotMatch(win, /^\s+permissions:/m, "windows.yml asks for permissions of its own: the callers grant them (read for a test build, write to attach)");
    assert.doesNotMatch(win, /\$GITHUB_REPOSITORY(?!_)[^ "]/, "a name derived from the repository would move on a rename");
  });

  await t.test("Rouen's own window: test builds only, built into the payload, dev's on test-windows (2.1.5-t1)", () => {
    const testJob = /^  windows:\n((?:(?!^  \S)[\s\S])*)/m.exec(testImg);
    const relJob = /^  windows:\n((?:(?!^  \S)[\s\S])*)/m.exec(release);
    assert.ok(testJob && relJob);
    assert.match(testJob[1], /with:\s*\n\s+window:\s*true/, "a test build no longer opens Rouen's own window");
    // The owner, 2026-12-21: "Make a test version only for now." A release's executable opens the browser until the
    // owner says otherwise (windows-window.md §3); this line moves with that decision, and the design with it.
    assert.doesNotMatch(relJob[1], /window:/, "a release's executable opens Rouen's own window: the owner has not said so");
    assert.match(win, /window:\s*\n\s+description:[^\n]*\n\s+type:\s*boolean\s*\n\s+default:\s*false/, "the window must be opt-in");
    const at = (/** @type {string} */ text) => { const i = win.indexOf(text); assert.ok(i >= 0, "windows.yml lacks: " + text); return i; };
    const program = at("dotnet publish tools/windows/window/RouenWindow.csproj -c Release -o bin/window");
    assert.ok(program < at("node tools/windows/build.js --out dist"), "the window program is built after the payload is packed: no window in it");
    assert.match(win, /WINDOW: \$\{\{ inputs\.window && '--window' \|\| '' \}\}\n\s+run: node tools\/windows\/build\.js --out dist \$WINDOW/,
      "--window no longer follows the input");
    // dev's executable on test-windows: a job of its own, on dev's pushes alone, the only one here that can write.
    const pub = /^  windows-test:\n((?:(?!^  \S)[\s\S])*)/m.exec(testImg);
    assert.ok(pub, "test-image.yml no longer puts dev's executable on test-windows");
    assert.match(pub[1], /needs:\s*windows/);
    assert.match(pub[1], /if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/dev'/, "test-windows takes something other than dev's pushes");
    assert.match(pub[1], /contents:\s*write/);
    assert.match(pub[1], /persist-credentials:\s*false/);
    assert.match(pub[1], /name: Rouen-v\$\{\{ steps\.v\.outputs\.version \}\}-windows-x64/, "the artifact windows.yml keeps is not the one fetched");
    assert.match(pub[1], /gh release create test-windows [^\n]*--prerelease --latest=false/, "test-windows must be a pre-release, never Latest");
    assert.match(pub[1], /gh release upload test-windows "rouen-windows-test\.exe#\$EXE"/);
    assert.doesNotMatch(pub[1], /gh release (edit|delete)|--latest(?!=false)/, "the job changes a release beyond test-windows' file");
    assert.doesNotMatch(win, /test-windows"? --|gh release (create|upload) test-/, "windows.yml writes to a test pre-release: its token is read-only on branches");
  });

  await t.test("the window program and lib/windows-window.js agree", () => {
    const cs = read("tools/windows/window/Program.cs");
    const proj = read("tools/windows/window/RouenWindow.csproj");
    const ww = require("../../lib/windows-window");
    assert.match(proj, /<TargetFramework>net48<\/TargetFramework>/, ".NET Framework 4.8 is the one every Windows 10 and 11 has");
    assert.match(proj, /<AssemblyName>RouenWindow<\/AssemblyName>/);
    assert.match(proj, /<PackageReference Include="Microsoft\.Web\.WebView2" Version="\d+\.\d+\.\d+\.\d+" \/>/, "WebView2's package is not pinned to one version");
    assert.equal(ww.programOf("A").split(/[\\/]/).join("/"), "A/bin/window/RouenWindow.exe", "the bootstrap looks for the program elsewhere than dotnet publish puts it");
    assert.match(cs, new RegExp("if \\(!HasWebView2\\(\\)\\) return " + ww.NO_WEBVIEW + ";"), "no WebView2 no longer answers what lib/windows-window.js reads as 'open the browser'");
    assert.match(cs, new RegExp("return form\\.Failed \\? " + ww.NO_WEBVIEW + " : 0;"), "WebView2 failing to start no longer answers 'open the browser'");
    assert.match(cs, new RegExp("if \\(o == null\\) return " + ww.BAD_ARGS + ";"));
    for (const arg of ["--url", "--data", "--state", "--pid", "--pid-exe"]) assert.ok(cs.includes('case "' + arg + '":'), "the program no longer takes " + arg);
    // A number Windows has since given to another process is not watched (a console.pid from an earlier run).
    assert.match(cs, /if \(!string\.IsNullOrEmpty\(o\.PidExe\) && !SameFile\(console\.MainModule\.FileName, o\.PidExe\)\)/);
    // Any fault ends with 3, which opens the browser, rather than Windows Forms' error box.
    assert.match(cs, /UnhandledExceptionMode\.ThrowException/);
    assert.match(cs, /catch \(Exception\)\s*\{\s*return 3;\s*\}/);
    // Its place kept as it moves: the window's end may run no close.
    assert.match(cs, /ResizeEnd \+= \(s, e\) => Place\.Keep\(this, o\.State\);/);
    // "ready" once WebView2 has started, which a second Rouen.exe waits for (lib/windows-window.js reads it).
    assert.match(cs, /await web\.EnsureCoreWebView2Async\(env\);[\s\S]*?if \(IsDisposed \|\| closing\) return;\s*Ready\(\);/);
    assert.match(cs, /Console\.Out\.WriteLine\("ready"\);/);
    assert.match(read("lib/windows-window.js"), /\/ready\/\.test\(/);
    // Another site in the default browser, and only http, https and mailto: an address of any other kind is left to
    // WebView2, which asks before handing it to an app, as Edge does.
    assert.match(cs, /NewWindowRequested \+=[\s\S]*?Outside\(ev\.Uri\)/);
    assert.match(cs, /NavigationStarting \+=[\s\S]*?SameSite\(ev\.Uri\)[\s\S]*?ev\.Cancel = true/);
    assert.match(cs, /return u\.Scheme == Uri\.UriSchemeHttp \|\| u\.Scheme == Uri\.UriSchemeHttps \|\| u\.Scheme == Uri\.UriSchemeMailto;/);
    // Closed while WebView2 starts is not WebView2 failing: no browser opens behind a window the person closed.
    assert.match(cs, /catch \(Exception\)\s*\{\s*\/\/[^\n]*\n\s*if \(IsDisposed \|\| closing\) return;\s*Failed = true;/);
    // Sharp on every screen: Windows Forms' own per-monitor scaling, which a dpiAware entry in the manifest overrides.
    assert.match(read("tools/windows/window/App.config"), /<add key="DpiAwareness" value="PerMonitorV2" \/>/);
    assert.doesNotMatch(read("tools/windows/window/app.manifest"), /<dpiAware/);
  });

  await t.test("the names, from one place", () => {
    assert.deepEqual(windowsAssetNames("1.2.3"), { exe: "Rouen-v1.2.3" + EXE_SUFFIX, payload: "Rouen-v1.2.3" + PAYLOAD_SUFFIX });
  });
});

test("the payload's ffmpeg makes the phone's Opus (v2.0.1-t2)", async (t) => {
  // A Windows user, 2026-11-04: lossless played, Opus 256 did not. ffmpeg-static's Windows ffmpeg (gyan.dev's 6.1.1
  // essentials) has no soxr, which the phone's Opus resamples with (lib/phone/session.js), so every Opus session on
  // Windows made nothing. The Docker image's ffmpeg has soxr.
  const win = read(".github/workflows/windows.yml");
  const step = (name) => win.indexOf(name);
  await t.test("THE one: the payload carries FFmpeg 8.0.1's full build, pinned by its SHA-256, in ffmpeg-static's place", () => {
    assert.match(win, /https:\/\/github\.com\/GyanD\/codexffmpeg\/releases\/download\/8\.0\.1\/ffmpeg-8\.0\.1-full_build\.zip/);
    assert.match(win, /\$sha = "[0-9a-f]{64}"/, "the archive is not pinned by its SHA-256");
    assert.match(win, /if \(\$got -ne \$sha\) \{ throw/, "a different archive would not stop the build");
    assert.match(win, /Copy-Item \(Join-Path \$src "bin\/ffmpeg\.exe"\) \(Join-Path \$dst "ffmpeg\.exe"\)/);
    assert.match(win, /\$dst = "node_modules\/ffmpeg-static"/, "not where Rouen looks first (lib/waveform-decode.js)");
    assert.match(win, /\$zip = Join-Path \$env:RUNNER_TEMP/, "the archive is downloaded into the checkout, so the payload would carry it");
  });
  await t.test("after the install it replaces, and checked before the payload is packed", () => {
    const install = step("npm install --omit=dev"), put = step("Put FFmpeg 8.0.1"), check = step("node tools/windows/check-ffmpeg.js"),
      build = step("node tools/windows/build.js --out dist");
    assert.ok(install > 0 && put > install, "the ffmpeg is put in place before npm installs ffmpeg-static's");
    assert.ok(check > put, "the check runs before the ffmpeg is in place");
    assert.ok(build > check, "the payload is packed before its ffmpeg is checked");
  });
  await t.test("the check asks for soxr and libopus, and runs a phone session in Opus and in lossless", () => {
    const check = require("../../tools/windows/check-ffmpeg");
    assert.deepEqual(check.NEEDS, ["--enable-libsoxr", "--enable-libopus"]);
    const src = read("tools/windows/check-ffmpeg.js");
    assert.match(src, /require\("\.\.\/\.\.\/lib\/phone\/session"\)/, "not the phone's own session code");
    assert.match(src, /\["opus", "lossless"\]/);
  });
});

test("the build script (tools/windows/build.js)", async (t) => {
  await t.test("the payload names what goes in: the release tarball's exclusions, the output and the tools' modules out", () => {
    const release = read(".github/workflows/release.yml");
    const tarballExcludes = [...release.matchAll(/--exclude='\.\/([^']+)'/g)].map((m) => m[1]);
    assert.ok(tarballExcludes.length >= 4, "release.yml's tarball excludes not found");
    const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "rouen-root-"));
    try {
      for (const d of [".git", "old", "data", "dist", "lib", "public", "tools/lint/node_modules", "node_modules/node-uuid/dist", "node_modules/.cache"]) {
        fs.mkdirSync(path.join(root, d), { recursive: true });
      }
      for (const f of ["index.js", "package.json", "config.json", ".update", "MusicD-Remote-v1.tar.gz", "package-lock.json"]) fs.writeFileSync(path.join(root, f), "");
      const entries = build.payloadEntries(root, "dist");
      for (const e of tarballExcludes) {
        if (e === "node_modules") continue;   // the one difference: the payload is the tarball WITH node_modules
        assert.ok(!entries.includes(e.replace(/^\*/, "MusicD-Remote-v1")), "the payload no longer leaves out " + e);
      }
      assert.deepEqual(entries, ["index.js", "lib", "node_modules", "package.json", "public", "tools"]);
      // bsdtar (Windows' tar) matches an --exclude at every depth: `./dist`
      // would take node_modules/node-uuid/dist with it, and index.js would not
      // start. So the top level is named outright, and the only patterns left
      // are ones harmless at any depth.
      const args = build.payloadArgs(root, path.join(root, "dist"), "/p.tgz");
      const excludes = args.filter((a) => a.startsWith("--exclude=")).map((a) => a.slice(10));
      assert.deepEqual(excludes, build.NESTED_EXCLUDES);
      for (const e of excludes) assert.ok(e.includes("/") && !e.startsWith("."), "a top-level name as an --exclude pattern: " + e);
      assert.deepEqual(args.slice(-(entries.length + 2)), ["-C", root, ...entries]);
      assert.deepEqual(build.payloadEntries(root, path.join("..", "elsewhere")).includes("dist"), true, "an output outside the checkout excludes nothing");
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  await t.test("the single-executable config: the bootstrap, the payload, the version", () => {
    const out = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "rouen-sea-"));
    try {
      const cfg = build.seaConfig(out, path.join(out, "p.tar.gz"), "1.2.3");
      const json = JSON.parse(fs.readFileSync(cfg.file, "utf8"));
      assert.deepEqual(Object.keys(json.assets).sort(), ["app.tgz", "version.txt"], "a build without --window opens the window");
      const windowed = JSON.parse(fs.readFileSync(build.seaConfig(out, path.join(out, "p.tar.gz"), "1.2.3", true).file, "utf8"));
      assert.ok(fs.existsSync(windowed.assets["window.txt"]), "--window no longer marks the executable");
      assert.equal(json.main, path.join(REPO_ROOT, "lib", "windows-bootstrap.js"));
      assert.equal(json.disableExperimentalSEAWarning, true, "the executable would print a warning at every start");
      assert.equal(json.assets["app.tgz"], path.join(out, "p.tar.gz"));
      assert.equal(fs.readFileSync(json.assets["version.txt"], "utf8").trim(), "1.2.3");
      assert.equal(json.output, cfg.blob);
      assert.ok(path.isAbsolute(json.output));
    } finally { fs.rmSync(out, { recursive: true, force: true }); }
  });

  await t.test("npm knows the build", () => {
    const pkg = JSON.parse(read("package.json"));
    assert.equal(pkg.scripts["build:windows"], "node tools/windows/build.js");
  });
});

test("the bootstrap inside the executable (lib/windows-bootstrap.js)", async (t) => {
  const src = read("lib/windows-bootstrap.js");
  await t.test("requires Node's own modules only: nothing else is on disk when it first runs", () => {
    // lib/windows-window.js too: the bootstrap loads it from an install whose node_modules it has not looked at.
    for (const [file, text] of [["lib/windows-bootstrap.js", src], ["lib/windows-window.js", read("lib/windows-window.js")]]) {
      const required = [...text.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]);
      assert.ok(required.length >= 2, "no requires found in " + file);
      for (const r of required) {
        const bare = r.replace(/^node:/, "");
        assert.ok(builtinModules.includes(bare) || bare === "sea", file + ": " + r + " is not one of Node's own modules");
      }
    }
  });
  await t.test("runs only inside a single executable", () => {
    assert.match(src, /sea\.isSea\(\)/, "the bootstrap no longer checks it is inside an executable: `node lib/windows-bootstrap.js` and every test would run it");
  });
});

test("the build's output stays out of images, payloads and commits", () => {
  assert.ok(read(".gitignore").split("\n").includes("dist/"), ".gitignore lacks dist/");
  for (const d of ["tools/windows/window/bin/", "tools/windows/window/obj/"]) assert.ok(read(".gitignore").split("\n").includes(d), ".gitignore lacks " + d);
  for (const d of ["tools/windows/window/bin", "tools/windows/window/obj"]) assert.ok(build.NESTED_EXCLUDES.includes(d), "the payload carries the window's build folder " + d);
  assert.ok(read(".dockerignore").split("\n").map((l) => l.trim()).includes("dist"), ".dockerignore lacks dist");
  const tsconfig = JSON.parse(read("tools/lint/tsconfig.json").replace(/^\s*"\/\/":.*\n/m, ""));
  assert.ok(tsconfig.include.includes("../windows/**/*.js"), "tools/windows is not type-checked");
  const { judge } = require("../../tools/quality/tscheck");
  assert.deepEqual(judge({ "tools/windows/x.js": false }, []).length, 1, "tools/windows is not required to carry // @ts-check");
});
