// adapters/enforcement/state.js — the MED-07 concurrency state snapshot of the mediation
// adapter (spec S8 / T-027). Clause MED-07 (plan.md:459), acceptance IT-MED-07 (plan.md:1854).
// Contracts: docs/contracts.md INV-4 (deny by default), INV-13 (a receipt holds label names,
// field names and reason codes only, never a value); constitution.md §2.V.
//
// ---------------------------------------------------------------------------------------------
// WHAT THIS MODULE DOES
//
// One immutable **state snapshot** carries everything a mediation decision reads:
//
//   { revision, policy, revoked, claims }
//
//   - `revision` — the state generation. It moves by one on every state change (`setPolicy`,
//     `revoke`) and never on an effect claim, so a decision taken over an older generation is
//     recognisably stale.
//   - `policy` — the declaration this install mediates with; every decision reads the snapshot's
//     policy, never a module-level binding that a later state change could leave behind.
//   - `revoked` — the bounded list of revocation entries (`intentId`, `destinationOrigin`,
//     `operation`, `action`, `purpose`; every field present must match exactly).
//   - `claims` — the capabilities whose effect is currently in flight (a `Map` of capability key
//     to a sanitised summary). A claim is committed into a snapshot derived from the same
//     snapshot the decision read, so the decision and the effect claim are one atomic step and
//     parallel mediations of one capability cannot both effect.
//
// A capability is the canonical tuple `(operation, action, purpose, intentId, destinationOrigin,
// labels)` of one mediated request. Its key is unambiguous (JSON of the sorted tuple) and its
// summary holds no value — names, origins, actions and the attributable intent id only (INV-13).
//
// LIMITS (declared, not hidden):
//   - Snapshots are per install (one `Engine` instance and its fetch wrapper); two installs do
//     not share state. The runtime's own `maxConcurrency: 4` and 90 s composition deadline bound
//     the work an install sees; this module adds no timer and no remote call (NFR-09).
//   - The revocation list is bounded (`MAX_REVOCATIONS`); the oldest entry is dropped first.
//     Revocation entries are exact string matches — no patterns, no prefixes.
// ---------------------------------------------------------------------------------------------

/** The fields one revocation entry may constrain; every present field must match exactly. */
export const REVOCATION_FIELDS = Object.freeze([
  "intentId",
  "destinationOrigin",
  "operation",
  "action",
  "purpose",
]);

/** Upper bound on the revocation list: observability must not grow without limit. */
const MAX_REVOCATIONS = 512;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function freezeNames(names) {
  return Object.freeze(Array.isArray(names) ? [...names] : []);
}

function sortedLabels(labels) {
  return Array.isArray(labels) ? [...labels].sort() : [];
}

function text(value) {
  return typeof value === "string" ? value : "";
}

/**
 * The capability of one MediationRequest: an unambiguous key plus a value-free summary.
 * @param {object} request
 * @returns {{ readonly key: string, readonly summary: object }}
 */
export function capabilityOf(request) {
  const operation = text(request && request.operation);
  const action = text(request && request.action);
  const purpose = text(request && request.purpose);
  const intentId = text(request && request.intentId);
  const destinationOrigin = text(request && request.destinationOrigin);
  const labels = sortedLabels(request && request.labels);
  return Object.freeze({
    key: JSON.stringify([operation, action, purpose, intentId, destinationOrigin, labels]),
    summary: Object.freeze({
      operation,
      action,
      purpose,
      intentId,
      destinationOrigin,
      labels: Object.freeze(labels),
    }),
  });
}

/** Validate one revocation entry; a malformed or empty entry is a caller error (TypeError). */
export function validateRevocation(entry) {
  if (!isPlainObject(entry)) {
    throw new TypeError("enforcement state: a revocation entry must be a plain object.");
  }
  const keys = Object.keys(entry);
  if (keys.length === 0) {
    throw new TypeError("enforcement state: a revocation entry must name at least one field.");
  }
  const copy = {};
  for (const key of keys) {
    if (!REVOCATION_FIELDS.includes(key)) {
      throw new TypeError(`enforcement state: unknown revocation field '${key}'.`);
    }
    const value = entry[key];
    if (typeof value !== "string" || value.length === 0) {
      throw new TypeError(`enforcement state: revocation field '${key}' must be a non-empty string.`);
    }
    copy[key] = value;
  }
  return Object.freeze(copy);
}

/** Whether any revocation entry of the snapshot matches this request. */
export function matchesRevocation(revoked, request) {
  if (!Array.isArray(revoked) || revoked.length === 0) return false;
  if (!isPlainObject(request)) return false;
  for (const entry of revoked) {
    let matched = true;
    for (const key of REVOCATION_FIELDS) {
      if (entry[key] === undefined) continue;
      if (request[key] !== entry[key]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

function freezeSnapshot(revision, policy, revoked, claims) {
  return Object.freeze({ revision, policy, revoked: Object.freeze(revoked), claims });
}

/** The initial snapshot of one install: revision 0, no revocation, no claim. */
export function initialSnapshot(policy) {
  return freezeSnapshot(0, policy, [], new Map());
}

/** A state change: a new policy generation, keeping the revocations and the in-flight claims. */
export function withPolicy(snapshot, policy) {
  return freezeSnapshot(snapshot.revision + 1, policy, snapshot.revoked, snapshot.claims);
}

/** A state change: one more revocation, a new generation, keeping policy and claims. */
export function withRevocation(snapshot, entry) {
  const revoked = [...snapshot.revoked, entry];
  if (revoked.length > MAX_REVOCATIONS) revoked.shift();
  return freezeSnapshot(snapshot.revision + 1, snapshot.policy, revoked, snapshot.claims);
}

/** The atomic commit of one effect claim: same generation, derived from the snapshot read. */
export function withClaim(snapshot, key, summary) {
  const claims = new Map(snapshot.claims);
  claims.set(key, summary);
  return freezeSnapshot(snapshot.revision, snapshot.policy, snapshot.revoked, claims);
}

/** Release one effect claim: same generation, derived from the current snapshot. */
export function withoutClaim(snapshot, key) {
  if (!snapshot.claims.has(key)) return snapshot;
  const claims = new Map(snapshot.claims);
  claims.delete(key);
  return freezeSnapshot(snapshot.revision, snapshot.policy, snapshot.revoked, claims);
}

/** The public, frozen view of one snapshot: no values, no internal Map (INV-13). */
export function publicSnapshot(snapshot) {
  return Object.freeze({
    revision: snapshot.revision,
    policy: snapshot.policy,
    revoked: Object.freeze(snapshot.revoked.map((entry) => Object.freeze({ ...entry }))),
    claims: Object.freeze(
      [...snapshot.claims.values()].map((summary) =>
        Object.freeze({ ...summary, labels: freezeNames(summary.labels) }),
      ),
    ),
  });
}
