// scenario/origin-c/fixed-path.js — the fixed A→B→C path wiring from the shipped `links.json`
// documents (spec S4 / T-033; S-b plan.md:1742; CON-03). The module resolves A's `relocation`
// reference to origin B and B's `transport` reference to origin C through
// `adapters/delegation`, issues A's authorization for the final recipient C, and performs the
// single attenuation hop at B. It adds no authority logic of its own: every result is the
// adapter's frozen result.

import {
  attenuateAuthorization,
  issueAuthorization,
  resolvePeerIdentity,
} from "./layer/adapters/delegation/index.js";

/**
 * Resolve the fixed A→B→C path from the two shipped `links.json` documents.
 * @param {object} input `{linksA, linksB, originA, originB, networkA, networkB}`
 * @returns {object} frozen `{ok: true, decision: "allow", peerB, peerC, hops}` or a refusal
 */
export function resolveFixedPath(input) {
  const { linksA, linksB, originA, originB, networkA, networkB } = input || {};
  const aToB = resolvePeerIdentity(linksA, {
    sourceOrigin: originA,
    network: networkA,
    reference: "relocation",
  });
  if (!aToB.ok) return aToB;
  const bToC = resolvePeerIdentity(linksB, {
    sourceOrigin: originB,
    network: networkB,
    reference: "transport",
  });
  if (!bToC.ok) return bToC;
  return Object.freeze({
    ok: true,
    decision: "allow",
    peerB: aToB.peer,
    peerC: bToC.peer,
    hops: Object.freeze([aToB, bToC]),
  });
}

/** Issue A's authorization for the path's final recipient C. */
export function issueFixedPathAuthorization(path, params) {
  const resolved = path && path.ok === true ? path : null;
  if (resolved === null) {
    return Object.freeze({ ok: false, decision: "deny", reasonCode: "link-unresolvable" });
  }
  return issueAuthorization({
    ...(params || {}),
    recipient: resolved.peerC,
  });
}

/** Perform the one attenuation hop at B, narrowing what is bound to C. */
export function attenuateFixedPathAuthorization(path, authorization, params) {
  const resolved = path && path.ok === true ? path : null;
  if (resolved === null) {
    return Object.freeze({ ok: false, decision: "deny", reasonCode: "link-unresolvable" });
  }
  const source = params || {};
  return attenuateAuthorization(authorization, {
    rootKey: source.rootKey,
    from: resolved.peerB,
    to: resolved.peerC,
    narrowing: source.narrowing,
    action: source.action,
    purpose: source.purpose,
  });
}
