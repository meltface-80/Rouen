"use strict";
// ---------------------------------------------------------------------------
// 2.1.2-t3: the image is built from Google's mirror of Docker Hub alone: its build tools and every base image.
//
// On 2026-12-16 Docker Hub refused the GitHub runner's pulls ("authentication required - incorrect username or
// password", then "429 Too Many Requests: too many failed login attempts"), and every image build failed: first
// booting BuildKit (moby/buildkit), then, with that from the mirror, reading Node's base image. The Dockerfile already
// took Go from mirror.gcr.io for the same reason; QEMU's binfmt, BuildKit and Node now come from there too, in each
// workflow that builds an image, and a step or a FROM that reaches Docker Hub itself fails here.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("../lib/extract");

const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
/** Each step that uses the action, to the next step. @param {string} text @param {string} action */
const steps = (text, action) => text.split(/\n(?= {6}- )/).filter((s) => s.includes(`uses: ${action}@`));

for (const wf of ["test-image", "release", "latest"]) {
  test(`${wf}.yml: binfmt and BuildKit from mirror.gcr.io`, () => {
    const text = read(`.github/workflows/${wf}.yml`);
    const qemu = steps(text, "docker/setup-qemu-action"), kit = steps(text, "docker/setup-buildx-action");
    assert.ok(qemu.length >= 1 && kit.length >= 1, "the workflow sets up QEMU and Buildx");
    for (const s of qemu) assert.match(s, /\n\s+image: mirror\.gcr\.io\/tonistiigi\/binfmt:/, "QEMU's binfmt from the mirror");
    for (const s of kit) assert.match(s, /\n\s+driver-opts: image=mirror\.gcr\.io\/moby\/buildkit:/, "BuildKit from the mirror");
  });
}

test("Dockerfile: every base image from mirror.gcr.io", () => {
  const froms = read("Dockerfile").split("\n").filter((l) => /^FROM\s/i.test(l));
  assert.ok(froms.length >= 2, "the Dockerfile's stages: Go's and Node's");
  for (const l of froms) assert.match(l, /^FROM\s+(--platform=\S+\s+)?mirror\.gcr\.io\//, "a base image straight from Docker Hub: " + l);
});
