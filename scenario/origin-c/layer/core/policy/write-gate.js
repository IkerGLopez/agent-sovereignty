// core/policy/write-gate.js — write replay protection and the request-digest nonce binding
// (spec S10 / T-019: REV-09, RCP-08; contracts docs/contracts.md row `MCP validator`,
// INV-18 fail-closed, INV-19 no trust in client state, INV-20 read expiry rule CRY-06,
// INV-24 write admitted once per capability nonce bound to the request digest, INV-25 / RCP-08
// a receipt is never an authorization, a capability or a nonce). Typedefs: `McpValidator`,
// `Ok`, `Refusal` in core/contracts.js.
//
// Pure ESM, zero external imports: no I/O, no clock, no randomness, no module-level mutable
// state, inputs never mutated. The verdicts are frozen. The store is the caller's in-memory
// store — S-k: there is no durable store and no database here; the caller owns
// `store` and its lifetime.
//
// ---------------------------------------------------------------------------------------------
// THE CREDENTIAL (a presented capability; the trust model's `AuthorizationBinding` names)
//
//   capability = {
//     capabilityId: string,        // required, non-empty; the capability's unique identifier
//     nonce: string | object,      // required: the single-use nonce; `jti` is accepted as its name.
//                                  //   An object form is the nonce's own binding:
//                                  //   { value | nonce | jti: string, requestDigest | digest: string }
//     requestDigest: string        // required, non-empty: the request digest the nonce is bound to
//   }
//
// `requestDigest` (the argument) must equal `capability.requestDigest`, and the nonce's bound
// digest when the nonce is given in the object form (`request-digest-mismatch` otherwise).
//
// `operation = { effect: "write", idempotentByConstruction: boolean, key }`. `admitWrite` is the
// write gate: only `effect: "write"` is understood; any other or missing effect is
// `malformed-input` (reads belong to `admitRead` / the read path, never the write gate).
// A write is admitted ONLY when `idempotentByConstruction === true` (strictly boolean true,
// REV-09 (ii): a replay is observably a no-op) AND `operation.key === capability.capabilityId`
// (REV-09: keyed by the capability's unique identifier). `operation.key` has no other accepted
// derivation. Any other write is denied.
//
// THE STORE CONTRACT (caller-owned, in-memory; accepted shapes)
//   Map            — `has(key)`, `get(key)`, `set(key, value)`
//   Map-like       — any object with `has`, `get`, `set` functions
//   Set            — `has(key)`, `add(key)`
//   Anything else  — refused `malformed-input`, as is a store whose methods throw
// Admitted write: the key `capabilityId + "\u0000" + nonce` is recorded (Set: `add`; Map/Map-like:
// `set(key, requestDigest)`) and returned as `{ ok: true, key }`. A second presentation of the same
// capability identifier + nonce is refused `nonce-replayed`. A refused admission records nothing.
//
// THE READ RULE (CRY-06 / INV-20, expiry-bounded)
//   `admitRead(nonce, requestDigest, store, now, exp)` uses the nonce itself as the store key.
//   Inside the validity window (`now <= exp`): a nonce the store still holds is refused
//   `nonce-replayed` (the cache survived); a nonce the store does not hold is admitted and
//   recorded (a lost cache does not refuse a read — expiry is the outer bound of the risk).
//   After `exp` (`now > exp`) the entry is forgotten: the read is admitted and the store is not
//   consulted or written, so expiry bounds replay. `now` and `exp` are finite numbers.
//
// ADMISSION ORDER (first failing check decides; the verdict never depends on later checks)
//   1. receipt recognition         -> `receipt-not-a-credential` (INV-25 / RCP-08)
//   2. malformed input / unknown    -> `malformed-input`, `unknown-capability`
//      capability
//   3. request-digest binding       -> `request-digest-mismatch`
//   4. operation is a write         -> `malformed-input`
//   5. idempotent by construction   -> `non-idempotent-write`
//   6. keyed by the capability id   -> `write-not-keyed-by-capability`
//   7. replay store                 -> `nonce-replayed`, then record and admit
//
// RECEIPT RECOGNITION (RCP-08; shapes frozen by T-015, `docs/evidence/T-015-receipts.md`):
// a SignedReceipt `{canonical, signature}`, a receipt record (two or more of the record's
// `intentId`, `decision`, `reasonCode`, `labelsInvolved`, `recordedAt`, `sequence`,
// `previousDigest` fields), or a string that parses as either, found in the capability (including
// its fields: the capability identifier, the nonce, or a receipt attached as an "authorization"),
// in the request digest or in the operation. A bare random nonce string with no receipt object
// presented in the call cannot be told apart from a capability nonce; see the limits below.
//
// LIMITS: no durable store and no database (S-k, `[CONST §1]`): the single-use guarantee holds
// only while the caller's store survives within the validity window, and a stateless verifier
// admits only idempotent-by-construction keyed writes (REV-09 (ii), `[L16]`/`[L21]`). The store
// is trusted to remember what it was given; this gate never trusts the presented credential's
// own claims beyond its identifier, nonce and digest binding (INV-19). Read nonces are not
// evicted by this module — an expired entry is ignored, the caller may drop it. A bare receipt
// nonce presented without any receipt shape in the same call is indistinguishable from a
// capability nonce and is not detected here.
// ---------------------------------------------------------------------------------------------

import { RECORD_FIELDS, SIGNED_RECEIPT_FIELDS } from "../receipts/index.js";

/** The reason codes of the write gate (frozen, distinct, stable). */
export const WRITE_GATE_REASON_CODES = Object.freeze({
  MALFORMED_INPUT: "malformed-input",
  UNKNOWN_CAPABILITY: "unknown-capability",
  RECEIPT_NOT_A_CREDENTIAL: "receipt-not-a-credential",
  REQUEST_DIGEST_MISMATCH: "request-digest-mismatch",
  NON_IDEMPOTENT_WRITE: "non-idempotent-write",
  WRITE_NOT_KEYED_BY_CAPABILITY: "write-not-keyed-by-capability",
  NONCE_REPLAYED: "nonce-replayed",
});

/** The receipt-record fields that identify a record shape (every frozen record field but `nonce`). */
const RECORD_MARKERS = Object.freeze(RECORD_FIELDS.filter((field) => field !== "nonce"));

/** The capability fields that identify a presented credential. */
const CAPABILITY_FIELDS = Object.freeze(["capabilityId", "nonce", "jti", "requestDigest"]);

/** Separator of the composite replay key `capabilityId + SEPARATOR + nonce`. */
const KEY_SEPARATOR = "\u0000";

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.length > 0;
}

function refuse(reasonCode) {
  return Object.freeze({ ok: false, reasonCode });
}

function admit(key) {
  return Object.freeze({ ok: true, key });
}

/** A SignedReceipt `{canonical, signature}` or a receipt record (RCP-08, T-015 shapes). */
function isReceiptShape(value) {
  if (!isPlainObject(value)) return false;
  const keys = Object.keys(value);
  if (SIGNED_RECEIPT_FIELDS.every((field) => keys.includes(field))) return true;
  let markers = 0;
  for (const field of RECORD_MARKERS) if (keys.includes(field)) markers += 1;
  return markers >= 2;
}

/** A JSON string that parses to a receipt shape (a receipt's canonical bytes). */
function isReceiptJson(value) {
  if (typeof value !== "string" || value.length < 3 || value.charCodeAt(0) !== 0x7b) return false;
  try {
    return isReceiptShape(JSON.parse(value));
  } catch {
    return false;
  }
}

/** Walk the presented values (bounded depth) looking for any receipt shape. */
function receiptPresented(roots) {
  const seen = new Set();
  let found = false;

  function walk(value, depth) {
    if (found) return;
    if (typeof value === "string") {
      if (isReceiptJson(value)) found = true;
      return;
    }
    if (value === null || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (isReceiptShape(value)) {
      found = true;
      return;
    }
    if (depth >= 2) return;
    if (Array.isArray(value)) {
      for (const entry of value) {
        walk(entry, depth + 1);
        if (found) return;
      }
      return;
    }
    if (!isPlainObject(value)) return;
    for (const field of Object.keys(value)) {
      walk(value[field], depth + 1);
      if (found) return;
    }
  }

  for (const root of roots) {
    walk(root, 0);
    if (found) break;
  }
  return found;
}

/** The store shape: "map" (has/get/set), "set" (has/add) or `null` when not a usable store. */
function storeKind(store) {
  if (store === null || (typeof store !== "object" && typeof store !== "function")) return null;
  if (
    typeof store.has === "function" &&
    typeof store.get === "function" &&
    typeof store.set === "function"
  ) {
    return "map";
  }
  if (typeof store.has === "function" && typeof store.add === "function") return "set";
  return null;
}

function storeHas(store, key) {
  return Boolean(store.has(key));
}

function storeRecord(kind, store, key, value) {
  if (kind === "set") store.add(key);
  else store.set(key, value);
}

/**
 * The credential's nonce: `{ value, boundDigest }`, or `null` when the nonce is malformed. A
 * string is the nonce itself; an object form carries the nonce's own bound digest.
 */
function nonceOf(capability) {
  const raw = capability.nonce !== undefined ? capability.nonce : capability.jti;
  if (isNonEmptyString(raw)) return { value: raw, boundDigest: null };
  if (!isPlainObject(raw)) return null;
  const value = raw.value !== undefined ? raw.value : raw.nonce !== undefined ? raw.nonce : raw.jti;
  const boundDigest =
    raw.requestDigest !== undefined ? raw.requestDigest : raw.digest !== undefined ? raw.digest : null;
  if (!isNonEmptyString(value) || !isNonEmptyString(boundDigest)) return null;
  return { value, boundDigest };
}

function decideWrite(capability, requestDigest, store, operation) {
  // 1. INV-25 / RCP-08: a receipt is never an authorization, a capability or a nonce.
  if (receiptPresented([capability, requestDigest, operation])) {
    return refuse(WRITE_GATE_REASON_CODES.RECEIPT_NOT_A_CREDENTIAL);
  }

  // 2. Malformed inputs and unknown capabilities refuse, never throw.
  if (!isPlainObject(capability)) return refuse(WRITE_GATE_REASON_CODES.MALFORMED_INPUT);
  let presentsIdentity = false;
  for (const field of CAPABILITY_FIELDS) {
    if (capability[field] !== undefined) presentsIdentity = true;
  }
  if (!presentsIdentity) return refuse(WRITE_GATE_REASON_CODES.UNKNOWN_CAPABILITY);

  const capabilityId = capability.capabilityId;
  if (!isNonEmptyString(capabilityId)) return refuse(WRITE_GATE_REASON_CODES.MALFORMED_INPUT);
  if (!isNonEmptyString(requestDigest)) return refuse(WRITE_GATE_REASON_CODES.MALFORMED_INPUT);
  if (!isNonEmptyString(capability.requestDigest)) {
    return refuse(WRITE_GATE_REASON_CODES.MALFORMED_INPUT);
  }
  const nonce = nonceOf(capability);
  if (nonce === null) return refuse(WRITE_GATE_REASON_CODES.MALFORMED_INPUT);
  const kind = storeKind(store);
  if (kind === null) return refuse(WRITE_GATE_REASON_CODES.MALFORMED_INPUT);
  if (!isPlainObject(operation)) return refuse(WRITE_GATE_REASON_CODES.MALFORMED_INPUT);
  if (operation.effect !== "write") return refuse(WRITE_GATE_REASON_CODES.MALFORMED_INPUT);

  // 3. The nonce is bound to the request digest it was issued for.
  if (capability.requestDigest !== requestDigest) {
    return refuse(WRITE_GATE_REASON_CODES.REQUEST_DIGEST_MISMATCH);
  }
  if (nonce.boundDigest !== null && nonce.boundDigest !== requestDigest) {
    return refuse(WRITE_GATE_REASON_CODES.REQUEST_DIGEST_MISMATCH);
  }

  // 4. REV-09 (ii): only a write idempotent by construction, keyed by the capability identifier.
  if (operation.idempotentByConstruction !== true) {
    return refuse(WRITE_GATE_REASON_CODES.NON_IDEMPOTENT_WRITE);
  }
  if (operation.key !== capabilityId) {
    return refuse(WRITE_GATE_REASON_CODES.WRITE_NOT_KEYED_BY_CAPABILITY);
  }

  // 5. Single-use replay store: admitted once per capability identifier + nonce.
  const key = capabilityId + KEY_SEPARATOR + nonce.value;
  if (storeHas(store, key)) return refuse(WRITE_GATE_REASON_CODES.NONCE_REPLAYED);
  storeRecord(kind, store, key, requestDigest);
  return admit(key);
}

/**
 * Admit one write: single-use nonce bound to the request digest, admitted once per capability
 * identifier + nonce, and only when the operation is idempotent by construction and keyed by the
 * capability identifier (INV-24 / REV-09); a receipt presented anywhere is refused (INV-25 /
 * RCP-08). Total: malformed inputs refuse and never throw. Inputs are never mutated.
 * @param {unknown} capability The presented credential `{capabilityId, nonce | jti, requestDigest}`.
 * @param {unknown} requestDigest Digest of the request the credential was bound to.
 * @param {unknown} store Caller-owned in-memory `Map` / Map-like `{has,get,set}` / `Set`.
 * @param {unknown} operation `{effect: "write", idempotentByConstruction: boolean, key}`.
 * @returns {{ ok: true, key: string } | { ok: false, reasonCode: string }} Frozen verdict.
 */
export function admitWrite(capability, requestDigest, store, operation) {
  try {
    return decideWrite(capability, requestDigest, store, operation);
  } catch {
    // Fail-closed totality net (INV-18) for a hostile credential whose getter or store throws.
    return refuse(WRITE_GATE_REASON_CODES.MALFORMED_INPUT);
  }
}

/**
 * Admit one read under the expiry-bounded CRY-06 rule (INV-20): inside the validity window
 * (`now <= exp`) a nonce the store still holds is refused `nonce-replayed` and a nonce the store
 * does not hold is recorded and admitted; after `exp` the entry is forgotten and the read is
 * admitted. Total: malformed inputs refuse and never throw. Inputs are never mutated.
 * @param {unknown} nonce Single-use read nonce (a string), or a receipt -> refused.
 * @param {unknown} requestDigest Digest of the request the read nonce belongs to.
 * @param {unknown} store Caller-owned in-memory `Map` / Map-like `{has,get,set}` / `Set`.
 * @param {unknown} now Current instant, a finite number (seconds or milliseconds, like `exp`).
 * @param {unknown} exp Expiry instant of the nonce, a finite number.
 * @returns {{ ok: true, key: string } | { ok: false, reasonCode: string }} Frozen verdict.
 */
export function admitRead(nonce, requestDigest, store, now, exp) {
  try {
    if (receiptPresented([nonce, requestDigest])) {
      return refuse(WRITE_GATE_REASON_CODES.RECEIPT_NOT_A_CREDENTIAL);
    }
    if (!isNonEmptyString(nonce)) return refuse(WRITE_GATE_REASON_CODES.MALFORMED_INPUT);
    if (!isNonEmptyString(requestDigest)) return refuse(WRITE_GATE_REASON_CODES.MALFORMED_INPUT);
    const kind = storeKind(store);
    if (kind === null) return refuse(WRITE_GATE_REASON_CODES.MALFORMED_INPUT);
    if (typeof now !== "number" || !Number.isFinite(now)) {
      return refuse(WRITE_GATE_REASON_CODES.MALFORMED_INPUT);
    }
    if (typeof exp !== "number" || !Number.isFinite(exp)) {
      return refuse(WRITE_GATE_REASON_CODES.MALFORMED_INPUT);
    }
    // CRY-06 / INV-20: past exp the entry is forgotten; expiry is the outer bound of replay.
    if (now > exp) return admit(nonce);
    if (storeHas(store, nonce)) return refuse(WRITE_GATE_REASON_CODES.NONCE_REPLAYED);
    storeRecord(kind, store, nonce, { requestDigest, exp });
    return admit(nonce);
  } catch {
    return refuse(WRITE_GATE_REASON_CODES.MALFORMED_INPUT);
  }
}
