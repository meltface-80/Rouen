// @ts-check
"use strict";
/*
 * images.js — covers from your server itself, as its own apps fetch them (dev/design/native-remote.md §18.2, 2.0.9).
 *
 * Roon names every picture in its own protocol by an Image whose Url is broker:///image/<key>.__ROON_IMAGE_SIZE__.<ext>
 * (Roon.Broker.Image, the decompiled server): <key> eight letters a–z, the image's id in base 26
 * (ImageCollection.ImageIdToImageKey). Its apps turn that into an address on the server's own web server, the one the
 * extension API's WebSocket is on (its `http_port`): GET /mobile/1/api/image/<key>.<size>.jpg, answered by
 * Server.ev_http_get_image with no session and no token — the picture, or 404 when the server has none by that key.
 * <size> is an ImageScaleSpec: a number alone fits the picture's longer side to it (Mode.Default), as the official
 * image service's `scale: "fit"` does.
 *
 * No call on the native link: a plain HTTP GET, so it works whenever the server's web server answers.
 */
const http = require("http");

/** The server's own key for a picture: eight letters a–z (ImageIdToImageKey). */
const KEY = /^[a-z]{8}$/;
const TIMEOUT_MS = 8000;
/** A cover is a few hundred kilobytes; a body past this is not one. */
const MAX_BYTES = 16 * 1024 * 1024;

/** Whether a key is one of the server's own (not the official API's). @param {any} key */
const isNativeKey = (key) => typeof key === "string" && KEY.test(key);

/**
 * The address of a picture on the server's own web server.
 * @param {string} host @param {number} port @param {string} key @param {number} size
 */
function imageUrl(host, port, key, size) {
  if (!isNativeKey(key)) throw new Error("not one of the server's own image keys: " + key);
  const s = Math.max(1, Math.round(size));
  const h = host.includes(":") && !host.startsWith("[") ? "[" + host + "]" : host;
  return `http://${h}:${port}/mobile/1/api/image/${key}.${s}.jpg`;
}

/**
 * @param {{ host: () => string | null, port: () => number | null, get?: typeof http.get, timeoutMs?: number }} d
 *   host, port: the server's address and its web server's port (the official pairing's, core.moo.transport)
 */
function createImages(d) {
  const get = d.get || http.get;
  const timeoutMs = d.timeoutMs || TIMEOUT_MS;
  /**
   * A picture by the server's own key, fitted to `size`.
   * @param {string} key @param {number} size @returns {Promise<{ content_type: string, body: Buffer }>}
   */
  function fetch(key, size) {
    const host = d.host(), port = d.port();
    if (!host || !port) return Promise.reject(new Error("the server's address isn't known yet"));
    let url;
    try { url = imageUrl(host, port, key, size); } catch (e) { return Promise.reject(e); }
    return new Promise((done, fail) => {
      /** @type {NodeJS.Timeout | undefined} */
      let all;
      const resolve = (/** @type {{ content_type: string, body: Buffer }} */ v) => { clearTimeout(all); done(v); };
      const reject = (/** @type {any} */ e) => { clearTimeout(all); fail(e); };
      const req = get(url, (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error("the server answered " + res.statusCode + " for image " + key));
          return;
        }
        /** @type {Buffer[]} */
        const parts = [];
        let bytes = 0;
        res.on("data", (/** @type {Buffer} */ c) => {
          bytes += c.length;
          if (bytes > MAX_BYTES) { req.destroy(new Error("image " + key + " is larger than a cover")); return; }
          parts.push(c);
        });
        res.on("end", () => {
          if (bytes > MAX_BYTES) return;
          const body = Buffer.concat(parts);
          if (!body.length) { reject(new Error("the server sent an empty image " + key)); return; }
          resolve({ content_type: String(res.headers["content-type"] || "image/jpeg"), body });
        });
        res.on("error", reject);
      });
      // The whole fetch, not only a silence, is bounded: a server trickling bytes must not hold the cover open.
      all = setTimeout(() => req.destroy(new Error("the server didn't send image " + key + " in " + timeoutMs + "ms")), timeoutMs);
      req.on("error", reject);
    });
  }
  return { fetch };
}

module.exports = { createImages, isNativeKey, imageUrl };
