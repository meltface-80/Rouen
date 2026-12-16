// @ts-check
"use strict";
// GET /api/page/files (dev/design/phone-page.md §3.1, §5): Rouen's page files as Rouen for Android keeps them —
// every file of public/ with its size and SHA-256, the version, the ETag, and nothing outside public/.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { mountPageFiles, listPageFiles } = require("../../lib/page-files");
const { needsLogin } = require("../../lib/login-routes");
const { indexSource } = require("../lib/extract");

const sha = (/** @type {Buffer|string} */ b) => crypto.createHash("sha256").update(b).digest("hex");

/** A public/ of its own, beside a file that is not in it. */
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "page-files-"));
  const pub = path.join(root, "public");
  fs.mkdirSync(path.join(pub, "icons", "small"), { recursive: true });
  fs.writeFileSync(path.join(pub, "index.html"), "<!doctype html><title>Rouen</title>");
  fs.writeFileSync(path.join(pub, "display.html"), "<!doctype html><title>Wall</title>");
  fs.writeFileSync(path.join(pub, "app.js"), "console.log(1);");
  fs.writeFileSync(path.join(pub, "icons", "small", "a.png"), Buffer.from([137, 80, 78, 71, 0, 1, 2]));
  fs.writeFileSync(path.join(pub, ".DS_Store"), "x");
  fs.writeFileSync(path.join(root, "secret.json"), "{}");
  return { root, pub };
}

/** The route mounted on a stand-in app, and a call to it. */
function mounted(/** @type {string} */ pub, version = "2.0.9-t24") {
  /** @type {Record<string, Function>} */
  const routes = {};
  mountPageFiles({ get: (/** @type {string} */ p, /** @type {Function} */ fn) => { routes[p] = fn; } }, { publicDir: pub, version });
  return (/** @type {Record<string, string>} */ headers = {}) => {
    /** @type {{ status: number, headers: Record<string, string>, body: string|undefined }} */
    const out = { status: 200, headers: {}, body: undefined };
    const res = {
      set(/** @type {string} */ k, /** @type {string} */ v) { out.headers[k.toLowerCase()] = v; return res; },
      type(/** @type {string} */ t) { out.headers["content-type"] = t; return res; },
      status(/** @type {number} */ s) { out.status = s; return res; },
      send(/** @type {string} */ b) { out.body = b; return res; },
      end() { return res; },
    };
    routes["/api/page/files"]({ headers }, res);
    return out;
  };
}

test("THE ONE: every file of public/ with its size and SHA-256, and the version", () => {
  const { pub } = fixture();
  const r = mounted(pub)();
  assert.equal(r.status, 200);
  const body = JSON.parse(String(r.body));
  assert.match(body.version, /^2\.0\.9-t24\+[0-9a-f]{12}$/, "Rouen's version and its files' own mark");
  assert.deepEqual(body.files, [
    { path: "app.js", bytes: 15, sha256: sha("console.log(1);") },
    { path: "display.html", bytes: 34, sha256: sha("<!doctype html><title>Wall</title>") },
    { path: "icons/small/a.png", bytes: 7, sha256: sha(Buffer.from([137, 80, 78, 71, 0, 1, 2])) },
    { path: "index.html", bytes: 35, sha256: sha("<!doctype html><title>Rouen</title>") },
  ]);
});

test("a file changed under the same Rouen version is a new version for the app (it keeps one folder per version)", () => {
  const { pub } = fixture();
  const before = listPageFiles(pub, "2.0.9");
  assert.equal(listPageFiles(pub, "2.0.9").version, before.version, "the same files: the same version");
  fs.writeFileSync(path.join(pub, "app.js"), "console.log(2);");
  const after = listPageFiles(pub, "2.0.9");
  assert.notEqual(after.version, before.version, "new files under 2.0.9 must not read as the copy the phone has");
  assert.notEqual(after.etag, before.etag);
  assert.match(after.version, /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/, "a name PageStore.kt takes for a folder");
});

test("vendor/ is not in the phone's copy: pdf.js comes from Rouen when a booklet opens (2.1.2-t5)", () => {
  const { pub } = fixture();
  fs.mkdirSync(path.join(pub, "vendor", "pdfjs", "wasm"), { recursive: true });
  fs.writeFileSync(path.join(pub, "vendor", "pdfjs", "pdf.min.mjs"), "export {};");
  fs.writeFileSync(path.join(pub, "vendor", "pdfjs", "wasm", "jbig2.wasm"), "\0asm");
  fs.mkdirSync(path.join(pub, "icons", "vendor"), { recursive: true });
  fs.writeFileSync(path.join(pub, "icons", "vendor", "b.png"), "x");
  const names = listPageFiles(pub, "1").files.map((f) => f.path);
  assert.ok(!names.some((n) => n.startsWith("vendor/")), names.join(", "));
  assert.ok(names.includes("icons/vendor/b.png"), "only the top folder named vendor is left out");
});

test("nothing outside public/, no dotfiles, and plain paths the app can keep", () => {
  const { pub } = fixture();
  const { files } = listPageFiles(pub, "1");
  const names = files.map((f) => f.path);
  assert.ok(!names.some((n) => n.includes("secret")), "the file beside public/ is not listed");
  assert.ok(!names.some((n) => n.split("/").some((part) => part.startsWith("."))), "dotfiles are left out, as express.static leaves them");
  for (const n of names) assert.match(n, /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/);
});

test("Rouen's own public/: every file listed, each as it is on disk", () => {
  const pub = path.join(__dirname, "..", "..", "public");
  const { files, pages } = listPageFiles(pub, "x");
  /** @type {string[]} */
  const onDisk = [];
  const walk = (/** @type {string} */ d, /** @type {string} */ rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue;
      if (e.isDirectory()) walk(path.join(d, e.name), rel + e.name + "/"); else onDisk.push(rel + e.name);
    }
  };
  walk(pub, "");
  assert.ok(onDisk.some((f) => f.startsWith("vendor/pdfjs/")), "Rouen's public/ has pdf.js");
  assert.deepEqual(files.map((f) => f.path), onDisk.filter((f) => !f.startsWith("vendor/")).sort(), "every file but vendor/'s");
  const index = files.find((f) => f.path === "index.html");
  const html = fs.readFileSync(path.join(pub, "index.html"));
  assert.deepEqual(index, { path: "index.html", bytes: html.length, sha256: sha(html) });
  assert.deepEqual(pages, { "/": "index.html", "/display": "display.html" });
});

test("the page's own paths: / and /display; /shelf left to Rouen, which may send it to /", () => {
  const { pub } = fixture();
  fs.writeFileSync(path.join(pub, "shelf.html"), "<!doctype html>");
  assert.deepEqual(JSON.parse(String(mounted(pub)().body)).pages, { "/": "index.html", "/display": "display.html" });
  fs.rmSync(path.join(pub, "display.html"));
  assert.deepEqual(listPageFiles(pub, "1").pages, { "/": "index.html" }, "a page that is not there is not named");
});

test("the ETag: asked again with it, one short answer; a changed file, a new ETag", () => {
  const { pub } = fixture();
  const ask = mounted(pub);
  const first = ask();
  const etag = first.headers.etag;
  assert.match(etag, /^"[0-9a-f]{32}"$/);
  assert.equal(first.headers["cache-control"], "no-cache");
  const again = ask({ "if-none-match": etag });
  assert.equal(again.status, 304);
  assert.equal(again.body, undefined);
  assert.equal(ask({ "if-none-match": "\"other\"" }).status, 200);
  fs.writeFileSync(path.join(pub, "app.js"), "console.log(2);");
  assert.notEqual(mounted(pub)().headers.etag, etag);
  assert.notEqual(mounted(pub, "2.0.9-t25")().headers.etag, mounted(pub, "2.0.9-t24")().headers.etag, "a new version, a new ETag");
});

test("behind Rouen's login, as every /api route, and wired after the login's guard with this Rouen's version", () => {
  assert.equal(needsLogin("GET", "/api/page/files"), true);
  const src = indexSource();
  const at = src.indexOf('mountPageFiles(app, { publicDir: path.join(__dirname, "public"), version: pkg.version });');
  assert.ok(at > 0, "index.js mounts it on public/ with package.json's version");
  assert.ok(src.indexOf("app.use(choices.guard);") < at, "after the guard, so the login applies");
});
