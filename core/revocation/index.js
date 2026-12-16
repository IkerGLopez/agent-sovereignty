// core/revocation — the two revocation predicates of task T-014 (spec S5): chain validity and
// status at time T (INV-9, REV-01), the publisher-declared `ttl`/`exp` freshness rule under our
// declared max-staleness policy profile (REV-03), fail-closed on unknown state (REV-04, INV-10)
// and expiry with the declared clock skew (REV-05, CRY-05). Contracts: docs/contracts.md row
// `Capability` and §5 of the trust model (core/crypto/trust-model.js).
//
// PLATFORM-NEUTRAL BY RULE: pure ESM importing nothing but ../crypto/trust-model.js (frozen
// constants); no Node built-in module, no I/O, no implicit clock (every entry takes `now`), no
// module-level mutable state. Usable in the browser and in a Cloudflare Worker. `core/attenuation`
// (Node-only today) is NOT imported: where chain verification is needed it arrives as the
// injected `verifyChain(authorization, rootKey)`.
//
// THE REVOCATION LIST'S SIGNATURE IS NOT VERIFIED HERE. Verifying the list over its RFC 8785
// canonical form against the pinned issuer key, resolved by `kid`, with a monotonic `serial`, is
// T-018 (`verifyRevocationList`, REV-07/REV-08); this module consumes an already-fetched list
// document and checks only its shape (`REVOCATION_LIST_FIELDS`), issuer, freshness, rollback
// and the digest entry. It also never fetches: an absent list is `list-unreachable`.
//
// Every export is total and returns a frozen result: a refusal object, never a throw. Malformed
// input refuses. Never an implicit allow (REV-04): only two predicates that both pass give
// `decision: "allow"`.
import {
  CLOCK_SKEW_SECONDS,
  REVOCATION_LIST_FIELDS,
  TRUST_MODEL_REASON_CODES,
} from "../crypto/trust-model.js";

/**
 * Our declared **max-staleness policy profile**, in seconds (REV-03, REV-08). A revocation list
 * is refused once `now` is past `issued_at + min(publisher ttl, MAX_STALENESS_SECONDS)` by more
 * than the clock skew. 3600 s (one hour): long enough for a statically rewritten `.well-known`
 * file served from a CDN, short enough that a revoked short-lived capability cannot hide behind
 * a long publisher `ttl`. The publisher's `ttl`/`next_update` comes FIRST and is never extended:
 * this only caps it. It is our verifier policy profile, **not a normative requirement**
 * (docs/decisions.md D-T014-1); no standard fixes a staleness limit.
 * @type {number}
 */
export const MAX_STALENESS_SECONDS = Object.freeze(3600);

/**
 * Every reason code this module returns; all distinct, checked at import. `revoked`,
 * `status-unknown`, `expired`, `not-yet-valid` and `chain-invalid` are the trust model's own
 * names (TRUST_MODEL_REASON_CODES); the `list-*` codes are the staleness/freshness codes REV-03,
 * REV-04 and REV-08 freeze for the static list. `exp-missing` is the refusal of an authorization
 * with no `exp` (a token without expiry is never unbounded, CRY-05); `malformed-input` is the
 * refusal of input this module cannot parse at all.
 * @type {Readonly<Record<string, string>>}
 */
export const REVOCATION_REASON_CODES = Object.freeze({
  REVOKED: "revoked",
  STATUS_UNKNOWN: "status-unknown",
  LIST_STALE: "list-stale",
  LIST_TTL_MISSING: "list-ttl-missing",
  LIST_UNREACHABLE: "list-unreachable",
  LIST_MALFORMED: "list-malformed",
  LIST_ISSUER_MISMATCH: "list-issuer-mismatch",
  EXPIRED: "expired",
  NOT_YET_VALID: "not-yet-valid",
  CHAIN_INVALID: "chain-invalid",
  EXP_MISSING: "exp-missing",
  MALFORMED_INPUT: "malformed-input",
});

const REASONS = REVOCATION_REASON_CODES;
const REASON_VALUES = Object.values(REASONS);

// Static coherence guard: the reason codes are distinct and carry the trust-model names they
// share by design (INV-9, REV-01: the two predicates never collapse into one code).
if (new Set(REASON_VALUES).size !== REASON_VALUES.length) {
  throw new Error("core/revocation: reason codes must be distinct");
}
for (const shared of ["revoked", "status-unknown", "expired", "not-yet-valid", "chain-invalid"]) {
  if (!TRUST_MODEL_REASON_CODES.includes(shared) || !REASON_VALUES.includes(shared)) {
    throw new Error("core/revocation: reason code outside the trust model: " + shared);
  }
}

/** Bounds on hostile input: the module is total, so every loop is bounded. */
const MAX_ENTRIES = 100000;

// --- frozen results ---

const OK_EXPIRY = Object.freeze({ ok: true });
const OK_CHAIN = Object.freeze({ ok: true });
const OK_ACTIVE = Object.freeze({ ok: true, status: "active" });

function refuse(reasonCode) {
  return Object.freeze({ ok: false, reasonCode });
}

const REFUSED_MALFORMED_INPUT = refuse(REASONS.MALFORMED_INPUT);
const REFUSED_EXPIRED = refuse(REASONS.EXPIRED);
const REFUSED_NOT_YET_VALID = refuse(REASONS.NOT_YET_VALID);
const REFUSED_EXP_MISSING = refuse(REASONS.EXP_MISSING);
const REFUSED_REVOKED = refuse(REASONS.REVOKED);
const REFUSED_STATUS_UNKNOWN = refuse(REASONS.STATUS_UNKNOWN);
const REFUSED_LIST_STALE = refuse(REASONS.LIST_STALE);
const REFUSED_LIST_TTL_MISSING = refuse(REASONS.LIST_TTL_MISSING);
const REFUSED_LIST_UNREACHABLE = refuse(REASONS.LIST_UNREACHABLE);
const REFUSED_LIST_MALFORMED = refuse(REASONS.LIST_MALFORMED);
const REFUSED_LIST_ISSUER_MISMATCH = refuse(REASONS.LIST_ISSUER_MISMATCH);
const REFUSED_CHAIN_INVALID = refuse(REASONS.CHAIN_INVALID);

const SKEW_MS = CLOCK_SKEW_SECONDS * 1000;
const MAX_STALENESS_MS = MAX_STALENESS_SECONDS * 1000;

// --- shared input reading (same semantics as core/attenuation `instantMs`/`ttlToMs`) ---

/** An explicit instant as epoch milliseconds: number (epoch ms) or ISO 8601 string. Never the clock. */
function instantMs(value) {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** `ttl` as milliseconds: seconds (number or numeric string) or an ISO 8601 duration `PT#H#M#S`. */
function ttlToMs(value) {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value * 1000 : null;
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (/^\d+(\.\d+)?$/.test(text)) {
    const seconds = Number(text);
    return seconds > 0 ? seconds * 1000 : null;
  }
  const matched = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(text);
  if (matched === null) return null;
  if (!matched[1] && !matched[2] && !matched[3] && !matched[4]) return null;
  const seconds =
    Number(matched[1] || 0) * 86400 +
    Number(matched[2] || 0) * 3600 +
    Number(matched[3] || 0) * 60 +
    Number(matched[4] || 0);
  return seconds > 0 ? seconds * 1000 : null;
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// --- predicate 1: authorization validity in time (CRY-05, REV-05) ---

/**
 * The authorization's validity window at `now`: `exp` is required (`expired` once `now` is past
 * `exp + CLOCK_SKEW_SECONDS`), `nbf` is optional (`not-yet-valid` before `nbf - CLOCK_SKEW_SECONDS`).
 * A missing `exp` (`exp-missing`), an unparsable `exp`/`nbf` or a malformed `now` (`malformed-input`)
 * refuses. Total: never throws.
 * @param {unknown} claims
 * @param {string | number} now
 * @returns {{ readonly ok: true } | { readonly ok: false, readonly reasonCode: string }}
 */
export function checkExpiry(claims, now) {
  const nowMs = instantMs(now);
  if (nowMs === null) return REFUSED_MALFORMED_INPUT;
  if (!isPlainObject(claims)) return REFUSED_MALFORMED_INPUT;
  const { exp, nbf } = claims;
  if (exp === undefined || exp === null || exp === "") return REFUSED_EXP_MISSING;
  const expMs = instantMs(exp);
  if (expMs === null) return REFUSED_MALFORMED_INPUT;
  if (nowMs > expMs + SKEW_MS) return REFUSED_EXPIRED;
  if (nbf !== undefined && nbf !== null) {
    const nbfMs = instantMs(nbf);
    if (nbfMs === null) return REFUSED_MALFORMED_INPUT;
    if (nowMs < nbfMs - SKEW_MS) return REFUSED_NOT_YET_VALID;
  }
  return OK_EXPIRY;
}

// --- predicate 2: status at time T against the issuing origin's static list (REV-01…REV-04) ---

/**
 * The status predicate: is `revocationDigest` revoked according to `list` at `now`? Independent
 * of chain verification (INV-9). Fail-closed (REV-04, INV-10): a missing list is
 * `list-unreachable`, a non-object list or a broken document shape (`REVOCATION_LIST_FIELDS`) is
 * `list-malformed`, a missing/empty `ttl` is `list-ttl-missing`, an unparsable or non-positive
 * `ttl` is `list-malformed`, an issuer that is not `expectedIssuer` is `list-issuer-mismatch`,
 * a list past `issued_at + min(ttl, MAX_STALENESS_SECONDS)` or past `next_update` beyond the
 * clock skew, or older than `lastSerial`, is `list-stale`, and a digest that cannot be resolved
 * at all is `status-unknown`. Only a fresh list from the expected issuer without the digest in
 * `entries` is `active`. The list signature is T-018's. Total: never throws.
 * @param {unknown} options `{ revocationDigest, list, now, expectedIssuer, lastSerial? }`
 * @returns {{ readonly ok: true, readonly status: "active" } | { readonly ok: false, readonly reasonCode: string }}
 */
export function checkStatus(options) {
  if (!isPlainObject(options)) return REFUSED_MALFORMED_INPUT;
  const { revocationDigest, list, now, expectedIssuer, lastSerial } = options;
  const nowMs = instantMs(now);
  if (nowMs === null) return REFUSED_MALFORMED_INPUT;
  if (list === undefined || list === null) return REFUSED_LIST_UNREACHABLE;
  if (!isPlainObject(list)) return REFUSED_LIST_MALFORMED;

  // The declared freshness is checked first: a list with no usable `ttl` is never accepted.
  if (list.ttl === undefined || list.ttl === null || list.ttl === "") return REFUSED_LIST_TTL_MISSING;
  const ttlMs = ttlToMs(list.ttl);
  if (ttlMs === null) return REFUSED_LIST_MALFORMED;

  for (const field of REVOCATION_LIST_FIELDS) {
    if (!Object.hasOwn(list, field)) return REFUSED_LIST_MALFORMED;
  }
  if (typeof expectedIssuer !== "string" || expectedIssuer.length === 0) {
    return REFUSED_LIST_ISSUER_MISMATCH;
  }
  if (typeof list.issuer !== "string" || list.issuer !== expectedIssuer) {
    return REFUSED_LIST_ISSUER_MISMATCH;
  }
  if (typeof list.kid !== "string" || typeof list.signature !== "string") {
    return REFUSED_LIST_MALFORMED;
  }
  if (typeof list.serial !== "number" || !Number.isFinite(list.serial)) return REFUSED_LIST_MALFORMED;
  // Rollback (REV-08): a list older than the last accepted serial is stale.
  if (typeof lastSerial === "number" && Number.isFinite(lastSerial) && list.serial < lastSerial) {
    return REFUSED_LIST_STALE;
  }
  if (!Array.isArray(list.entries) || list.entries.length > MAX_ENTRIES) {
    return REFUSED_LIST_MALFORMED;
  }
  for (const entry of list.entries) {
    if (typeof entry !== "string") return REFUSED_LIST_MALFORMED;
  }
  const issuedAtMs = instantMs(list.issued_at);
  if (issuedAtMs === null) return REFUSED_LIST_MALFORMED;
  const nextUpdateMs = instantMs(list.next_update);
  if (nextUpdateMs === null) return REFUSED_LIST_MALFORMED;

  // Freshness (REV-03, REV-08): the publisher's ttl/next_update first, capped by our profile.
  if (nowMs < issuedAtMs - SKEW_MS) return REFUSED_LIST_STALE;
  if (nowMs > issuedAtMs + Math.min(ttlMs, MAX_STALENESS_MS) + SKEW_MS) return REFUSED_LIST_STALE;
  if (nowMs > nextUpdateMs + SKEW_MS) return REFUSED_LIST_STALE;

  if (typeof revocationDigest !== "string" || revocationDigest.length === 0) {
    return REFUSED_STATUS_UNKNOWN;
  }
  return list.entries.includes(revocationDigest) ? REFUSED_REVOKED : OK_ACTIVE;
}

// --- the two predicates reported separately (INV-9, REV-01) ---

/** The `revocationDigest` an authorization exposes, or `undefined` when it exposes none. */
function readDigest(authorization) {
  if (!isPlainObject(authorization)) return undefined;
  return typeof authorization.revocationDigest === "string" ? authorization.revocationDigest : undefined;
}

/**
 * The claims an authorization exposes for the expiry check, or `null` when it exposes none (a
 * bare token: expiry is then the injected `verifyChain`'s responsibility).
 */
function readClaims(authorization) {
  if (!isPlainObject(authorization)) return null;
  if (Object.hasOwn(authorization, "claims")) {
    const claims = authorization.claims;
    return claims === undefined || claims === null ? null : claims;
  }
  if (Object.hasOwn(authorization, "exp") || Object.hasOwn(authorization, "nbf")) return authorization;
  return null;
}

/** The injected chain verifier's verdict, fail-closed: `ok:true` only for an explicit `{ok:true}`. */
function checkChain({ authorization, rootKey, now, verifyChain }) {
  if (typeof verifyChain !== "function") return REFUSED_CHAIN_INVALID;
  let verdict;
  try {
    verdict = verifyChain(authorization, rootKey);
  } catch {
    return REFUSED_CHAIN_INVALID;
  }
  if (!isPlainObject(verdict)) return REFUSED_CHAIN_INVALID;
  if (verdict.ok !== true) {
    const code = typeof verdict.reasonCode === "string" && verdict.reasonCode.length > 0
      ? verdict.reasonCode
      : REASONS.CHAIN_INVALID;
    return refuse(code);
  }
  const claims = readClaims(authorization);
  if (claims !== null) {
    const expiry = checkExpiry(claims, now);
    if (!expiry.ok) return refuse(expiry.reasonCode);
  }
  return OK_CHAIN;
}

/**
 * Evaluate an authorization at `now` and report the two predicates SEPARATELY (INV-9, REV-01):
 * `chain` — the injected `verifyChain(authorization, rootKey)` result (absent or failing verifier
 * → `chain-invalid`) plus the authorization's own expiry when it exposes claims; `status` — the
 * `checkStatus` result for its `revocationDigest` (option, else `authorization.revocationDigest`)
 * against the list. `decision` is `"allow"` only when both predicates pass (REV-04). Total:
 * malformed input denies and never throws.
 * @param {unknown} options
 * @returns {{ readonly chain: { readonly ok: boolean, readonly reasonCode?: string }, readonly status: { readonly ok: boolean, readonly status?: string, readonly reasonCode?: string }, readonly decision: "allow" | "deny" }}
 */
export function evaluate(options) {
  if (!isPlainObject(options)) {
    return Object.freeze({
      chain: REFUSED_CHAIN_INVALID,
      status: REFUSED_STATUS_UNKNOWN,
      decision: "deny",
    });
  }
  const { authorization, rootKey, list, now, expectedIssuer, verifyChain, lastSerial } = options;
  const chain = checkChain({ authorization, rootKey, now, verifyChain });
  const revocationDigest =
    typeof options.revocationDigest === "string" ? options.revocationDigest : readDigest(authorization);
  const status = checkStatus({ revocationDigest, list, now, expectedIssuer, lastSerial });
  return Object.freeze({
    chain,
    status,
    decision: chain.ok === true && status.ok === true ? "allow" : "deny",
  });
}

// T-018 (S9, REV-07/REV-08): the signed revocation list and its authenticated update live in
// ./list.js and reuse MAX_STALENESS_SECONDS above. Re-exported here so the browser verifier and
// the MCP backend import one module.
export {
  LIST_REASON_CODES,
  fetchRevocationList,
  revocationEntryDigest,
  signRevocationList,
  verifyRevocationList,
} from "./list.js";
