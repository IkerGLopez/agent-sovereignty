// adapters/delegation — the delegation adapter over the reference runtime (spec S4 / T-023).
// Clauses: CRY-02/CRY-03 (the fixed attenuation hop of the A→B→C path), CRY-04 (every
// authorization is bound to the recipient origin, the action and the purpose), CRY-05 (expiry
// with the declared clock skew), ADV-PEER-01 (a hostile peer that tries to widen its permission,
// re-request a labelled field or replay a valid receipt as an authorization is refused
// fail-closed with a receipt). Contracts: docs/contracts.md row `links.json` (`version: 1`,
// `networks[name][ref] -> URL`, distinct origins), row `A delegation` (grantor authorization +
// requested narrowing + peer identity -> attenuated authorization or refusal + audit record;
// narrows only), row `Adapter hook` (INV-14 — idempotent install on the reachable instance
// surface), INV-8 (no widening), INV-13 (a receipt carries no value) and INV-4 (deny by default).
// D-T009-2: the delegation token is a Biscuit token, the one format of P0 (no second format).
//
// ---------------------------------------------------------------------------------------------
// WHAT THIS ADAPTER DOES
//
//   1. Symbolic references. `resolvePeerIdentity(linksDocument, {sourceOrigin, network,
//      reference})` reads a published `links.json` document and turns the symbolic reference of
//      one network into a **peer identity**: `{identity, origin, network}` where `identity` is
//      the canonical peer URL (`origin + "/" + network folder`). Unknown, unparsable, non-http,
//      pathless and self-origin targets are refusals, never guesses.
//   2. Issue (A). `issueAuthorization` mints ONE authorization bound to the recipient peer
//      identity — the recipient origin, the action and the purpose are the trust-model claims of
//      `core/attenuation.mintAuthorization` — with the grantor's permitted set, which must be
//      at the recipient origin and must include the bound (origin, action, purpose).
//   3. Attenuate once (B). `attenuateAuthorization` is the single hop of the fixed A→B→C path
//      (`FIXED_ATTENUATION_HOPS`, CRY-02): it verifies the chain against the root key, refuses a
//      second hop, refuses a hop aimed at another recipient, and delegates the narrowing itself
//      to `core/attenuation.attenuate`, which refuses a widening with `widening-refused` and a
//      recordable refusal record (INV-8). A narrowing never changes the binding.
//   4. Verify (C). `verifyAuthorization` verifies the chain offline against the pinned root key
//      and then the CRY-04 binding: recipient origin, action, purpose, the permitted set, the
//      fixed hop budget, the validity window at the explicit `now` and, when a revocation list
//      is supplied, the separate status predicate (INV-9/INV-10).
//   5. The peer door. `handlePeerRequest` is the one door a peer network talks to; it answers
//      every hostile request of ADV-PEER-01 — a widening delegation request, a labelled-field
//      re-request and a receipt replayed as an authorization — with a refusal and a sanitised
//      receipt, and never with a value.
//   6. Installation. `installDelegation(engine, options)` wraps `engine.resolveLink` on the
//      reachable engine instance only (never a module binding, `[O1]`, never a runtime source
//      byte) so a symbolic reference must resolve to a peer identity from the origin's published
//      `links.json` before the runtime's own link path starts, and records the resolved peers.
//
// DENY BY DEFAULT. Every export is total and returns a frozen result: a refusal object with a
// receipt, never a throw (the one exception is `installDelegation`'s argument check and the
// `DelegationRefusal` thrown at the wrapped `engine.resolveLink`, mirroring the mediation
// adapter's `MediationRefusal`). Unknown shapes, unparsable documents, a receipt where a token
// belongs and any adapter error are refusals. `core/` never imports this adapter
// (constitution.md §2.II), and this adapter imports `core/` only.
//
// LIMITS (declared, not hidden):
//   - `core/attenuation` has no Node-only API (docs/evidence/T-013-attenuation.md), so this
//     adapter is web-loadable, but the consumer binds the process's single wasm instance first:
//     in Node by importing `core/attenuation/biscuit.js`, in a browser or Worker with
//     `instantiateBiscuit(glue, bytes)` from `core/attenuation/biscuit-core.js`.
//   - The fixed P0 path is A→B→C with one attenuation hop (`FIXED_ATTENUATION_HOPS`); deeper
//     chains are refused (`hop-limit-exceeded`, T-102).
//   - The delegation authorization names origin, action and purpose only. It never carries a
//     labelled field, so `handlePeerRequest` refuses every labelled-field request; field-level
//     disclosure stays with the mediation adapter (`adapters/enforcement`, MED-03).
//   - `verifyAuthorization` takes `now` explicitly: there is no hidden clock. A missing or
//     unparsable `now` is a refusal, not an unbounded validity window (CRY-05).
//   - The adapter resolves a symbolic reference against the origin's published `links.json`
//     (or the links document handed to `installDelegation`); a link stored only in the browser
//     (`localStorage`) is not a peer identity.
// ---------------------------------------------------------------------------------------------

import {
  CLOCK_SKEW_SECONDS,
  FIXED_ATTENUATION_HOPS,
  TRUST_MODEL_REASON_CODES,
} from "../../core/crypto/trust-model.js";
import {
  ATTENUATION_REASON_CODES,
  attenuate,
  capabilityId,
  mintAuthorization,
  revocationDigest,
  status as capabilityStatus,
  verifyChain,
} from "../../core/attenuation/index.js";

/**
 * Every reason code this adapter returns. The codes of `core/attenuation` and of the trust model
 * keep their own names (`widening-refused`, `chain-invalid`, `origin-mismatch`, ...) so a
 * refusal keeps its identity across the core and the adapter; every adapter-specific code is
 * distinct from them (checked at import).
 * @type {Readonly<Record<string, string>>}
 */
export const DELEGATION_REASON_CODES = Object.freeze({
  LINK_UNRESOLVABLE: "link-unresolvable",
  LINK_UNPARSABLE: "link-unparsable",
  LINK_SELF_ORIGIN: "link-self-origin",
  PEER_IDENTITY_MISSING: "peer-identity-missing",
  HOP_LIMIT_EXCEEDED: "hop-limit-exceeded",
  NOT_GRANTED: "not-granted",
  LABELLED_FIELD_REFUSED: "labelled-field-refused",
  RECEIPT_NOT_AN_AUTHORIZATION: "receipt-not-an-authorization",
  ADAPTER_ERROR: "delegation-adapter-error",
  UNKNOWN_REQUEST: "delegation-unknown-request",
  WIDENING_REFUSED: ATTENUATION_REASON_CODES.WIDENING_REFUSED,
  CHAIN_INVALID: ATTENUATION_REASON_CODES.CHAIN_INVALID,
  MALFORMED_INPUT: ATTENUATION_REASON_CODES.MALFORMED_INPUT,
  BINDING_MISSING: ATTENUATION_REASON_CODES.BINDING_MISSING,
  BINDING_INVALID: ATTENUATION_REASON_CODES.BINDING_INVALID,
  CAPABILITY_ID_MISSING: ATTENUATION_REASON_CODES.CAPABILITY_ID_MISSING,
  CAPABILITY_ID_INVALID: ATTENUATION_REASON_CODES.CAPABILITY_ID_INVALID,
  ORIGIN_MISMATCH: "origin-mismatch",
  ACTION_MISMATCH: "action-mismatch",
  PURPOSE_MISMATCH: "purpose-mismatch",
  EXPIRED: "expired",
  NOT_YET_VALID: "not-yet-valid",
  REVOKED: "revoked",
  STATUS_UNKNOWN: "status-unknown",
});

const REASONS = DELEGATION_REASON_CODES;

// Static coherence guard: the shared codes keep the name of the module that owns them, and every
// adapter-specific code is distinct from the trust-model and attenuation vocabularies.
for (const code of [REASONS.ORIGIN_MISMATCH, REASONS.ACTION_MISMATCH, REASONS.PURPOSE_MISMATCH, REASONS.EXPIRED, REASONS.NOT_YET_VALID, REASONS.REVOKED, REASONS.STATUS_UNKNOWN, REASONS.CHAIN_INVALID]) {
  if (!TRUST_MODEL_REASON_CODES.includes(code)) {
    throw new Error("adapters/delegation: reason code outside the trust model: " + code);
  }
}
const ATTENUATION_CODES = Object.values(ATTENUATION_REASON_CODES);
for (const code of [
  REASONS.LINK_UNRESOLVABLE,
  REASONS.LINK_UNPARSABLE,
  REASONS.LINK_SELF_ORIGIN,
  REASONS.PEER_IDENTITY_MISSING,
  REASONS.HOP_LIMIT_EXCEEDED,
  REASONS.NOT_GRANTED,
  REASONS.LABELLED_FIELD_REFUSED,
  REASONS.RECEIPT_NOT_AN_AUTHORIZATION,
  REASONS.ADAPTER_ERROR,
  REASONS.UNKNOWN_REQUEST,
]) {
  if (TRUST_MODEL_REASON_CODES.includes(code) || ATTENUATION_CODES.includes(code)) {
    throw new Error("adapters/delegation: adapter reason code collides with a core code: " + code);
  }
}

/** Bounded record lists: an audit trail must not grow without limit. */
const MAX_RECORDS = 512;
const MAX_TEXT = 200;

/** Marks an engine instance this adapter is already installed on (INV-14 idempotency). */
const INSTALLED = Symbol.for("agent-sovereignty.delegation-installed");

/**
 * The refusal thrown by the wrapped `engine.resolveLink`. It carries the reason code and the
 * sanitised receipt; the message holds no request data and no protected value.
 */
export class DelegationRefusal extends Error {
  /**
   * @param {{ reasonCode: string }} receipt
   * @param {string} [action] The surface that refused: `resolve-link`.
   */
  constructor(receipt, action = "resolve-link") {
    super(`delegation refused: ${receipt.reasonCode} (${action})`);
    this.name = "DelegationRefusal";
    this.code = "DELEGATION_REFUSED";
    this.reasonCode = receipt.reasonCode;
    this.receipt = receipt;
  }
}

// --- small frozen helpers ---

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** A bounded printable string for a receipt field: never a value, never unbounded. */
function text(value) {
  if (typeof value !== "string") return "";
  return value.length > MAX_TEXT ? value.slice(0, MAX_TEXT) : value;
}

function stringList(value) {
  if (!Array.isArray(value)) return Object.freeze([]);
  const names = new Set();
  for (const entry of value) {
    if (typeof entry === "string" && entry.length > 0 && entry.length <= MAX_TEXT) names.add(entry);
  }
  return Object.freeze([...names].sort());
}

function boundedPush(list, record) {
  list.push(record);
  if (list.length > MAX_RECORDS) list.shift();
}

/** An explicit instant as epoch milliseconds: number or ISO 8601 string. Never the clock. */
function instantMs(value) {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Canonical http(s) origin of a URL or origin string, or `null`. */
function originOf(value) {
  let raw = null;
  if (typeof value === "string") raw = value;
  else if (value !== null && typeof value === "object" && typeof value.href === "string") raw = value.href;
  if (raw === null || raw.length === 0 || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** One receipt: a fixed key set per action, so a refusal record is deterministic. */
function receiptOf(action, reasonCode, fields) {
  if (action === "resolve-link") {
    return Object.freeze({
      kind: "delegation-refusal",
      action,
      reasonCode,
      sourceOrigin: text(fields.sourceOrigin),
      network: text(fields.network),
      reference: text(fields.reference),
    });
  }
  if (action === "issue") {
    return Object.freeze({
      kind: "delegation-refusal",
      action,
      reasonCode,
      destinationOrigin: text(fields.destinationOrigin),
      grantedOrigin: text(fields.grantedOrigin),
      requestedAction: text(fields.requestedAction),
      purpose: text(fields.purpose),
    });
  }
  if (action === "attenuate") {
    return Object.freeze({
      kind: "delegation-refusal",
      action,
      reasonCode,
      destinationOrigin: text(fields.destinationOrigin),
      capabilityDigest: text(fields.capabilityDigest),
      narrowing: Object.freeze([...(fields.narrowing || [])]),
      permits: Object.freeze([...(fields.permits || [])]),
    });
  }
  if (action === "verify") {
    return Object.freeze({
      kind: "delegation-refusal",
      action,
      reasonCode,
      destinationOrigin: text(fields.destinationOrigin),
      capabilityDigest: text(fields.capabilityDigest),
    });
  }
  return Object.freeze({
    kind: "delegation-refusal",
    action: "peer-request",
    reasonCode,
    requestKind: text(fields.requestKind),
    field: text(fields.field),
    labels: stringList(fields.labels),
  });
}

function refuse(action, reasonCode, fields = {}) {
  const receipt = receiptOf(action, reasonCode, fields);
  return Object.freeze({ ok: false, decision: "deny", reasonCode, receipt });
}

/** The revocation digest of a token, readable from the bytes, or "" when unreadable. */
function digestOf(authorization) {
  try {
    const id = capabilityId(authorization);
    if (typeof id !== "string") return "";
    const digest = revocationDigest(id);
    return typeof digest === "string" ? digest : "";
  } catch {
    return "";
  }
}

/**
 * A token is a base64url string. A receipt — a signed receipt (`{canonical, signature}`), its
 * JSON text, or a recordable refusal record — is not an authorization and never becomes one
 * (ADV-PEER-01, RCP-08).
 */
function isReceipt(value) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed.startsWith("{")) return false;
    try {
      return isReceipt(JSON.parse(trimmed));
    } catch {
      return false;
    }
  }
  if (!isPlainObject(value)) return false;
  if (typeof value.canonical === "string" && typeof value.signature === "string") return true;
  if (value.kind === "attenuation-refusal" || value.kind === "delegation-refusal") return true;
  if (value.kind === "receipt" || typeof value.signedReceipt === "object") return true;
  return false;
}

/**
 * A peer identity from a peer identity object, a peer URL, or `{origin, network}`:
 * `{identity, origin, network}` frozen, or `null` for anything else.
 */
function peerFrom(value) {
  let raw = null;
  if (typeof value === "string") raw = value;
  else if (isPlainObject(value)) {
    if (typeof value.identity === "string") raw = value.identity;
    else if (typeof value.origin === "string" && typeof value.network === "string") {
      raw = value.origin.replace(/\/+$/, "") + "/" + value.network;
    }
  }
  if (raw === null || raw.length === 0 || raw.length > 512) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.search !== "" || url.hash !== "") return null;
  const path = url.pathname.replace(/\/+$/, "");
  const segments = path.split("/").filter(Boolean);
  if (segments.length === 0) return null;
  const peer = Object.freeze({
    identity: url.origin + path,
    origin: url.origin,
    network: segments[segments.length - 1],
  });
  if (isPlainObject(value)) {
    if (typeof value.origin === "string" && value.origin !== peer.origin) return null;
    if (typeof value.network === "string" && value.network !== peer.network) return null;
  }
  return peer;
}

// --- 1. symbolic references of links.json -> peer identities ---

/**
 * Resolve one symbolic reference of a published `links.json` document to a peer identity.
 * Total, frozen: an unresolvable, unparsable, pathless or self-origin target is a refusal.
 * @param {unknown} linksDocument parsed `links.json`: `{version: 1, networks: {name: {ref: url}}}`
 * @param {{sourceOrigin: string, network: string, reference: string}} query
 * @returns {{ok: true, decision: "allow", peer: object, reference: string, sourceOrigin: string}
 *   | {ok: false, decision: "deny", reasonCode: string, receipt: object}}
 */
export function resolvePeerIdentity(linksDocument, query) {
  try {
    const fields = {
      sourceOrigin: isPlainObject(query) ? text(query.sourceOrigin) : "",
      network: isPlainObject(query) ? text(query.network) : "",
      reference: isPlainObject(query) ? text(query.reference) : "",
    };
    const source = originOf(fields.sourceOrigin);
    if (source === null) return refuse("resolve-link", REASONS.MALFORMED_INPUT, fields);
    fields.sourceOrigin = source;
    if (!isPlainObject(query) || fields.network === "" || fields.reference === "") {
      return refuse("resolve-link", REASONS.LINK_UNRESOLVABLE, fields);
    }
    if (!isPlainObject(linksDocument) || linksDocument.version !== 1 || !isPlainObject(linksDocument.networks)) {
      return refuse("resolve-link", REASONS.LINK_UNPARSABLE, fields);
    }
    if (!Object.hasOwn(linksDocument.networks, fields.network)) {
      return refuse("resolve-link", REASONS.LINK_UNRESOLVABLE, fields);
    }
    const table = linksDocument.networks[fields.network];
    if (!isPlainObject(table) || !Object.hasOwn(table, fields.reference)) {
      return refuse("resolve-link", REASONS.LINK_UNRESOLVABLE, fields);
    }
    const target = table[fields.reference];
    if (typeof target !== "string" || target.length === 0 || target.length > 512) {
      return refuse("resolve-link", REASONS.LINK_UNPARSABLE, fields);
    }
    let url;
    try {
      url = new URL(target);
    } catch {
      return refuse("resolve-link", REASONS.LINK_UNPARSABLE, fields);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return refuse("resolve-link", REASONS.LINK_UNPARSABLE, fields);
    }
    if (url.search !== "" || url.hash !== "") {
      return refuse("resolve-link", REASONS.LINK_UNPARSABLE, fields);
    }
    const peer = peerFrom(url.origin + url.pathname);
    if (peer === null) return refuse("resolve-link", REASONS.PEER_IDENTITY_MISSING, fields);
    // docs/contracts.md `links.json`: the target is at a distinct origin from the publisher.
    if (peer.origin === source) return refuse("resolve-link", REASONS.LINK_SELF_ORIGIN, fields);
    return Object.freeze({
      ok: true,
      decision: "allow",
      peer,
      reference: fields.reference,
      sourceOrigin: source,
    });
  } catch {
    return refuse("resolve-link", REASONS.ADAPTER_ERROR, {});
  }
}

// --- 2. issue (A): one authorization bound to the recipient origin, action and purpose ---

/**
 * Mint one delegation authorization bound to a recipient peer identity (CRY-04): the binding
 * claims are the recipient origin, the action and the purpose, and the permitted set is the
 * grantor's grants, which must all be at the recipient origin and must include the binding.
 * @param {object} params `{issuerKey, kid, recipient, action, purpose, grants, exp, nbf?, jti,
 *   requestDigest, capabilityId?}`
 * @returns {{ok: true, decision: "allow", authorization: string, peer: object, binding: object}
 *   | {ok: false, decision: "deny", reasonCode: string, receipt: object}}
 */
export function issueAuthorization(params) {
  try {
    if (!isPlainObject(params)) return refuse("issue", REASONS.MALFORMED_INPUT, {});
    const { issuerKey, kid, recipient, action, purpose, grants, exp, nbf, jti, requestDigest, capabilityId: injectedId } =
      params;
    const fields = {
      destinationOrigin: "",
      grantedOrigin: "",
      requestedAction: typeof action === "string" ? action : "",
      purpose: typeof purpose === "string" ? purpose : "",
    };
    const peer = peerFrom(recipient);
    if (peer === null) return refuse("issue", REASONS.PEER_IDENTITY_MISSING, fields);
    fields.destinationOrigin = peer.origin;
    if (typeof action !== "string" || action === "" || typeof purpose !== "string" || purpose === "") {
      return refuse("issue", REASONS.MALFORMED_INPUT, fields);
    }
    if (!Array.isArray(grants)) return refuse("issue", REASONS.MALFORMED_INPUT, fields);
    const grantList = [];
    for (const entry of grants) {
      if (
        !isPlainObject(entry) ||
        typeof entry.origin !== "string" ||
        typeof entry.action !== "string" ||
        typeof entry.purpose !== "string"
      ) {
        return refuse("issue", REASONS.MALFORMED_INPUT, fields);
      }
      if (entry.origin !== peer.origin) {
        // CRY-04: the authorization is bound to its recipient origin; a grant elsewhere is a mismatch.
        fields.grantedOrigin = entry.origin;
        return refuse("issue", REASONS.ORIGIN_MISMATCH, fields);
      }
      grantList.push({ origin: entry.origin, action: entry.action, purpose: entry.purpose });
    }
    if (!grantList.some((grant) => grant.action === action && grant.purpose === purpose)) {
      return refuse("issue", REASONS.NOT_GRANTED, fields);
    }

    const minted = mintAuthorization({
      issuerKey,
      kid,
      grants: grantList,
      exp,
      nbf,
      jti,
      requestDigest,
      action,
      purpose,
      origin: peer.origin,
      capabilityId: injectedId,
    });
    if (typeof minted !== "string") {
      const reasonCode = isPlainObject(minted) && typeof minted.reasonCode === "string"
        ? minted.reasonCode
        : REASONS.MALFORMED_INPUT;
      return refuse("issue", reasonCode, fields);
    }
    return Object.freeze({
      ok: true,
      decision: "allow",
      authorization: minted,
      peer,
      binding: Object.freeze({ origin: peer.origin, action, purpose }),
    });
  } catch {
    return refuse("issue", REASONS.ADAPTER_ERROR, {});
  }
}

// --- 3. attenuate once (B): the one narrowing hop of the fixed A→B→C path ---

/**
 * The one attenuation hop of the fixed A→B→C path (CRY-02, CRY-03). The chain is verified
 * against `rootKey` first; a second hop, a hop aimed at another recipient and a widening request
 * are refusals. The narrowing itself is `core/attenuation.attenuate`, which never widens (INV-8).
 * @param {unknown} authorization the grantor's authorization
 * @param {{rootKey: unknown, from?: unknown, to: unknown, narrowing: object, action?: string,
 *   purpose?: string}} params
 * @returns {{ok: true, decision: "allow", authorization: string, peer: object, hops: number,
 *   binding: object} | {ok: false, decision: "deny", reasonCode: string, receipt: object,
 *   recordable?: object}}
 */
export function attenuateAuthorization(authorization, params) {
  const digest = digestOf(authorization);
  try {
    if (!isPlainObject(params)) return refuse("attenuate", REASONS.MALFORMED_INPUT, { capabilityDigest: digest });
    const { rootKey, from, to, narrowing, action, purpose } = params;
    const fields = { destinationOrigin: "", capabilityDigest: digest, narrowing: [], permits: [] };

    const peer = peerFrom(to);
    if (peer === null) return refuse("attenuate", REASONS.PEER_IDENTITY_MISSING, fields);
    fields.destinationOrigin = peer.origin;
    if (isReceipt(authorization)) {
      return refuse("attenuate", REASONS.RECEIPT_NOT_AN_AUTHORIZATION, { ...fields, capabilityDigest: "" });
    }

    if (from !== undefined && from !== null) {
      const source = peerFrom(from);
      if (source === null) return refuse("attenuate", REASONS.PEER_IDENTITY_MISSING, fields);
      // Distinct origins on the path: a hop from a peer to itself is not a hop.
      if (source.origin === peer.origin) return refuse("attenuate", REASONS.LINK_SELF_ORIGIN, fields);
    }

    const inspected = verifyChain(authorization, rootKey);
    if (!inspected.ok) return refuse("attenuate", inspected.reasonCode, fields);
    const claims = inspected.claims;

    if (claims.hops >= FIXED_ATTENUATION_HOPS) {
      return refuse("attenuate", REASONS.HOP_LIMIT_EXCEEDED, fields);
    }
    if (claims.origin !== peer.origin) return refuse("attenuate", REASONS.ORIGIN_MISMATCH, fields);
    if (typeof action === "string" && claims.action !== action) {
      return refuse("attenuate", REASONS.ACTION_MISMATCH, fields);
    }
    if (typeof purpose === "string" && claims.purpose !== purpose) {
      return refuse("attenuate", REASONS.PURPOSE_MISMATCH, fields);
    }
    // A hop may only narrow what is bound to the recipient origin (CRY-04).
    if (isPlainObject(narrowing) && Array.isArray(narrowing.grants)) {
      for (const entry of narrowing.grants) {
        if (isPlainObject(entry) && typeof entry.origin === "string" && entry.origin !== peer.origin) {
          return refuse("attenuate", REASONS.ORIGIN_MISMATCH, fields);
        }
      }
    }

    const narrowed = attenuate(authorization, narrowing, rootKey);
    if (!narrowed.ok) {
      const recordable = narrowed.recordable;
      if (isPlainObject(recordable)) {
        fields.capabilityDigest = typeof recordable.capabilityDigest === "string"
          ? recordable.capabilityDigest
          : fields.capabilityDigest;
        fields.narrowing = [...recordable.narrowing];
        fields.permits = [...recordable.permits];
      }
      const refused = refuse("attenuate", narrowed.reasonCode, fields);
      return isPlainObject(recordable) ? Object.freeze({ ...refused, recordable }) : refused;
    }

    return Object.freeze({
      ok: true,
      decision: "allow",
      authorization: narrowed.authorization,
      peer,
      hops: claims.hops + 1,
      binding: Object.freeze({ origin: claims.origin, action: claims.action, purpose: claims.purpose }),
    });
  } catch {
    return refuse("attenuate", REASONS.ADAPTER_ERROR, { capabilityDigest: digest });
  }
}

// --- 4. verify (C): the CRY-04 binding and the validity window at the recipient ---

/**
 * Verify an authorization presented to a recipient for one action and purpose (CRY-04).
 * Offline: the chain verifies against `rootKey`, then the binding (recipient origin, action,
 * purpose), the permitted set, the fixed hop budget, the validity window at the explicit `now`
 * (CRY-05) and — when a list is supplied — the separate status predicate (INV-9/INV-10).
 * @param {unknown} authorization
 * @param {{rootKey: unknown, recipient: unknown, action: string, purpose: string,
 *   now: string | number, revocationList?: object}} params
 * @returns {{ok: true, decision: "allow", peer: object, binding: object, permits: readonly string[],
 *   hops: number, capabilityDigest: string} | {ok: false, decision: "deny", reasonCode: string,
 *   receipt: object}}
 */
export function verifyAuthorization(authorization, params) {
  const digest = digestOf(authorization);
  try {
    if (!isPlainObject(params)) return refuse("verify", REASONS.MALFORMED_INPUT, { capabilityDigest: digest });
    const { rootKey, recipient, action, purpose, now, revocationList } = params;
    const fields = { destinationOrigin: "", capabilityDigest: digest };

    const peer = peerFrom(recipient);
    if (peer === null) return refuse("verify", REASONS.PEER_IDENTITY_MISSING, fields);
    fields.destinationOrigin = peer.origin;
    if (isReceipt(authorization)) {
      return refuse("verify", REASONS.RECEIPT_NOT_AN_AUTHORIZATION, { ...fields, capabilityDigest: "" });
    }

    const inspected = verifyChain(authorization, rootKey);
    if (!inspected.ok) return refuse("verify", inspected.reasonCode, fields);
    const claims = inspected.claims;
    fields.capabilityDigest = claims.capabilityDigest;

    if (claims.origin !== peer.origin) return refuse("verify", REASONS.ORIGIN_MISMATCH, fields);
    if (claims.action !== action) return refuse("verify", REASONS.ACTION_MISMATCH, fields);
    if (claims.purpose !== purpose) return refuse("verify", REASONS.PURPOSE_MISMATCH, fields);
    if (claims.hops > FIXED_ATTENUATION_HOPS) return refuse("verify", REASONS.HOP_LIMIT_EXCEEDED, fields);
    const required = claims.origin + "|" + claims.action + "|" + claims.purpose;
    if (!claims.permits.includes(required)) return refuse("verify", REASONS.NOT_GRANTED, fields);

    // No hidden clock: a missing or unparsable `now` is a refusal, never an unbounded window.
    const nowMs = instantMs(now);
    if (nowMs === null) return refuse("verify", REASONS.MALFORMED_INPUT, fields);
    const skewMs = CLOCK_SKEW_SECONDS * 1000;
    if (nowMs > Date.parse(claims.exp) + skewMs) return refuse("verify", REASONS.EXPIRED, fields);
    if (claims.nbf !== null && nowMs < Date.parse(claims.nbf) - skewMs) {
      return refuse("verify", REASONS.NOT_YET_VALID, fields);
    }
    if (revocationList !== undefined && revocationList !== null) {
      const state = capabilityStatus(authorization, revocationList, nowMs);
      if (state !== "active") {
        return refuse("verify", state === "revoked" ? REASONS.REVOKED : REASONS.STATUS_UNKNOWN, fields);
      }
    }

    return Object.freeze({
      ok: true,
      decision: "allow",
      peer,
      binding: Object.freeze({ origin: claims.origin, action: claims.action, purpose: claims.purpose }),
      permits: claims.permits,
      hops: claims.hops,
      capabilityDigest: claims.capabilityDigest,
    });
  } catch {
    return refuse("verify", REASONS.ADAPTER_ERROR, { capabilityDigest: digest });
  }
}

// --- 5. the peer door: every hostile ADV-PEER-01 request is refused with a receipt ---

/**
 * Answer one peer network request. Three shapes are recognised and every other shape is refused:
 *   `{kind: "delegate", authorization, narrowing, to?}`  — a delegation/attenuation request; a
 *      widening request is refused with `widening-refused` and the recordable refusal record;
 *   `{kind: "labelled-field", field, labels?}`            — a labelled-field request; a
 *      delegation never carries a labelled field, so it is always refused, and the receipt holds
 *      the field name and the label names only (INV-13);
 *   `{kind: "authorization", authorization}`              — an authorization presented by a peer;
 *      a receipt presented in its place is refused as `receipt-not-an-authorization`.
 * @param {unknown} request
 * @param {{rootKey?: unknown, from?: unknown, to?: unknown, recipient?: unknown, action?: string,
 *   purpose?: string, now?: string | number, revocationList?: object}} [context]
 * @returns {object} a frozen result: `{ok: true, ...}` or a refusal with a receipt
 */
export function handlePeerRequest(request, context = {}) {
  try {
    const ctx = isPlainObject(context) ? context : {};
    if (!isPlainObject(request)) {
      return refuse("peer-request", REASONS.UNKNOWN_REQUEST, {});
    }
    if (request.kind === "delegate") {
      return attenuateAuthorization(request.authorization, {
        rootKey: ctx.rootKey,
        from: ctx.from,
        to: request.to === undefined ? ctx.to : request.to,
        narrowing: request.narrowing,
        action: request.action === undefined ? ctx.action : request.action,
        purpose: request.purpose === undefined ? ctx.purpose : request.purpose,
      });
    }
    if (request.kind === "labelled-field") {
      // A delegation names origin, action and purpose only: there is no path by which a peer
      // obtains a labelled field here, so the request is refused without reading any value.
      return refuse("peer-request", REASONS.LABELLED_FIELD_REFUSED, {
        requestKind: "labelled-field",
        field: request.field,
        labels: request.labels,
      });
    }
    if (request.kind === "authorization") {
      // The untrusted peer request carries the token only. Every verification input
      // (recipient, action, purpose, clock, status list) comes from the caller's context, so a
      // hostile peer cannot make the binding checks tautological or supply its own clock or list.
      return verifyAuthorization(request.authorization, {
        rootKey: ctx.rootKey,
        recipient: ctx.recipient === undefined ? ctx.to : ctx.recipient,
        action: ctx.action,
        purpose: ctx.purpose,
        now: ctx.now,
        revocationList: ctx.revocationList,
      });
    }
    return refuse("peer-request", REASONS.UNKNOWN_REQUEST, {});
  } catch {
    return refuse("peer-request", REASONS.ADAPTER_ERROR, {});
  }
}

// --- 6. installation on the reachable engine instance surface (INV-14) ---

/**
 * Install the delegation adapter on one runtime engine instance: `engine.resolveLink` is wrapped
 * so the symbolic reference is resolved to a peer identity from the origin's published
 * `links.json` before the runtime's own link path starts. A reference that does not resolve is
 * refused with `DelegationRefusal` and no fetch is made for it. Idempotent per instance.
 *
 * @param {object} engine the reachable `Engine` instance (never a module binding)
 * @param {object} [options]
 * @param {(base: string, networkName: string) => unknown | Promise<unknown>} [options.links] the
 *   published `links.json` documents; without it the links the runtime compiled from the
 *   origin's `links.json` are used (never a link stored only in the browser).
 * @param {string} [options.intentId] the attributable intent of this install (INV-5).
 * @returns {object} a controller with `receipts`, `peers`, `installed`, `uninstall()` and the
 *   delegation exports.
 */
export function installDelegation(engine, options = {}) {
  if (!engine || typeof engine !== "object" || typeof engine.resolveLink !== "function") {
    throw new TypeError("installDelegation: a runtime engine instance with resolveLink is required.");
  }
  const existing = engine[INSTALLED];
  if (existing && existing.installed) return existing;

  const settings = isPlainObject(options) ? options : {};
  const intentBase = typeof settings.intentId === "string" ? settings.intentId : "";
  const linksSource = typeof settings.links === "function" ? settings.links : null;
  const receipts = [];
  const peers = [];
  const originalResolveLink = engine.resolveLink;

  async function publishedLinksFor(base, network, networkName) {
    try {
      if (linksSource) return await linksSource(base, networkName);
      const compiled = network && network.config ? network.config.links : null;
      if (isPlainObject(compiled)) return { version: 1, networks: { [networkName]: compiled } };
      return null;
    } catch {
      return null;
    }
  }

  engine.resolveLink = async function resolveLink(reference, network, base, parentSpan, composition) {
    const networkName = network && typeof network.name === "string" ? network.name : "";
    const document = await publishedLinksFor(base, network, networkName);
    const resolved = resolvePeerIdentity(document, { sourceOrigin: base, network: networkName, reference });
    if (!resolved.ok) {
      boundedPush(receipts, resolved.receipt);
      throw new DelegationRefusal(resolved.receipt, "resolve-link");
    }
    boundedPush(
      peers,
      Object.freeze({
        identity: resolved.peer.identity,
        origin: resolved.peer.origin,
        network: resolved.peer.network,
        reference: resolved.reference,
        sourceOrigin: resolved.sourceOrigin,
        intentId: intentBase ? `${intentBase}:resolve-link:${resolved.reference}` : "",
      }),
    );
    if (typeof originalResolveLink !== "function") {
      const refused = refuse("resolve-link", REASONS.ADAPTER_ERROR, {
        sourceOrigin: resolved.sourceOrigin,
        network: networkName,
        reference,
      });
      boundedPush(receipts, refused.receipt);
      throw new DelegationRefusal(refused.receipt, "resolve-link");
    }
    return originalResolveLink.call(engine, reference, network, base, parentSpan, composition);
  };

  let installed = true;

  const controller = {
    receipts,
    peers,
    resolvePeerIdentity,
    issueAuthorization,
    attenuateAuthorization,
    verifyAuthorization,
    handlePeerRequest,
    get installed() {
      return installed;
    },
    uninstall() {
      if (!installed) return;
      installed = false;
      engine.resolveLink = originalResolveLink;
      if (engine[INSTALLED] === controller) delete engine[INSTALLED];
    },
  };

  engine[INSTALLED] = controller;
  return controller;
}
