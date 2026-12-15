// @ts-check
"use strict";
/*
 * streaming-offered.js — which of TIDAL and Qobuz your server offers, from your server itself (dev/design/native-remote.md
 * §19.31, 2.0.10-t39), as its own browse root decides (Universe.cs: "TIDAL" listed while Tidal.IsLoggedIn, "Qobuz"
 * while Qobuz.IsLoggedIn). The Broker sends each service's object as it sends the Library (PutObject, its members
 * Broker::Tidal and Broker::Qobuz), and each carries its LoginStatus (member 1, an enum written as an integer, left out
 * while NotSupported). IsLoggedIn is exactly LoginStatus LoginSucceeded as the object says it: Qobuz's own status, and
 * TIDAL's with StartupWithCredentials said as LoginSucceeded (Tidal Module._ToExternalStatus).
 *
 * The Broker always names both: its members are the server's `_state.Tidal` and `_state.Qobuz`, which the browse root
 * reads unguarded (ApiRoot.cs, Universe.cs), and the adapter leaves out only a null one. So a member left out, or
 * named as none, is a Broker not yet sent whole, never "not offered".
 *
 * Nothing is sent and nothing waited for: what the connection already holds, read when asked. Each service's Username
 * (member 2) is never read.
 */
const { isRef, memberOf } = require("./objects");

/** Roon.Broker.Api LoginStatus: NotSupported 0, Disabled 1, NoAccountConfigured 2, AttemptingLogin 3, LoginSucceeded 4, … */
const LOGIN_SUCCEEDED = 4;
/** Rouen's name for each service, its Broker member, as streaming.js's SERVICES lists them. */
const MEMBER = Object.freeze({ tidal: "Tidal", qobuz: "Qobuz" });
const TITLE = Object.freeze({ tidal: "TIDAL", qobuz: "Qobuz" });

/**
 * @typedef {{ notSent: string }} NotSent
 * @typedef {{ services: Array<"tidal" | "qobuz"> }} Offered
 */

/**
 * @param {{ link: { session(): any } | null, off: () => string | null }} deps
 *   off: why nothing may be read from the server (native mode off, a check after an update)
 */
function createStreamingOffered(deps) {
  return {
    /**
     * The services your server's browse root lists now, by Rouen's names, in its order; or why that can't be said.
     * @returns {Offered | NotSent}
     */
    offered() {
      const off = deps.off();
      if (off) return { notSent: off };
      const s = deps.link ? deps.link.session() : null;
      if (!s) return { notSent: "Rouen isn't connected to your server." };
      if (s.g.uncertain()) return { notSent: "The connection to your server is being checked." };
      const broker = s.graph.ofType("Broker")[0];
      if (!broker || !broker.loaded) return { notSent: "Your server hasn't sent its Broker." };
      /** @type {Array<"tidal" | "qobuz">} */
      const services = [];
      for (const key of /** @type {Array<"tidal" | "qobuz">} */ (["tidal", "qobuz"])) {
        const v = memberOf(broker.fields, MEMBER[key]);
        if (v === undefined || v === null) return { notSent: `Your server hasn't named its ${TITLE[key]} service.` };
        if (!isRef(v)) return { notSent: `Your server sent its ${TITLE[key]} service in a form Rouen doesn't read.` };
        const o = s.graph.get(BigInt(v.$ref));
        if (!o || !o.loaded) return { notSent: `Your server hasn't sent its ${TITLE[key]} service.` };
        if (memberOf(o.fields, "LoginStatus") === LOGIN_SUCCEEDED) services.push(key);   // an enum: read as an Int32
      }
      return { services };
    },
  };
}

module.exports = { createStreamingOffered, LOGIN_SUCCEEDED };
