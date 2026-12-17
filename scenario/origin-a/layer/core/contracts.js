// core/contracts.js — frozen contract types for the security core (task T-006, gate G1).
// TYPE DECLARATIONS AND FROZEN CONSTANTS ONLY: no mechanism is implemented here.
// The invariants INV-1..INV-27 are listed in docs/contracts.md; the mechanisms of Phase 1
// (core/labels, core/policy, core/crypto, core/attenuation, core/revocation, core/receipts,
// core/vault, core/observability) must satisfy them.

/** The five decisions a mediation result can carry (INV-3). */
export const DECISIONS = Object.freeze(["allow", "deny", "redact", "require_consent", "require_proof"]);

/** Invariants grouped by the contract that owns them (docs/contracts.md §2). */
export const CONTRACT_INVARIANTS = Object.freeze({
  Label: Object.freeze(["INV-1", "INV-2"]),
  PolicyDecision: Object.freeze(["INV-3", "INV-4"]),
  MediationRequest: Object.freeze(["INV-5"]),
  MediationResult: Object.freeze(["INV-6", "INV-7"]),
  Capability: Object.freeze(["INV-8", "INV-9", "INV-10"]),
  Receipt: Object.freeze(["INV-11", "INV-12"]),
  Observability: Object.freeze(["INV-13"]),
  AdapterHook: Object.freeze(["INV-14"]),
  ConsentHook: Object.freeze(["INV-15", "INV-16", "INV-17"]),
  McpValidator: Object.freeze(["INV-18", "INV-19", "INV-20", "INV-24", "INV-25"]),
  BudgetGate: Object.freeze(["INV-27"]),
  KeyLifecycle: Object.freeze(["INV-21", "INV-22", "INV-23", "INV-26"]),
});

/** Every frozen invariant ID, in order (INV-1..INV-27). */
export const INVARIANTS = Object.freeze(
  Array.from({ length: 27 }, (_, index) => "INV-" + (index + 1)),
);

/**
 * One element of the label lattice. `join` is associative, commutative and idempotent
 * (INV-1); a derived label is >= the join of its contributors (INV-2).
 * @typedef {Object} Label
 * @property {readonly string[]} names Label names involved; never a label value.
 */

/**
 * @typedef {Object} LabelOperations
 * @property {(a: Label, b: Label) => Label} join
 * @property {(a: Label, b: Label) => Label} meet
 * @property {(value: unknown, fieldName: string) => Label} labelOf
 */

/**
 * One of `DECISIONS`. Never `undefined` (INV-3); deny by default (INV-4).
 * @typedef {"allow" | "deny" | "redact" | "require_consent" | "require_proof"} PolicyDecision
 */

/**
 * Every request is attributable to an intent (INV-5, MED-06) and carries label names, never a
 * label value.
 * @typedef {Object} MediationRequest
 * @property {string} operation
 * @property {string} destinationOrigin
 * @property {readonly string[]} labels Label names, never values.
 * @property {string} action
 * @property {string} purpose
 * @property {string} intentId
 * @property {string} payloadRef
 */

/**
 * The result of `mediate(policy, request, context)`: pure, total, synchronous, deterministic
 * (INV-6); independent of whether a receipt can be signed (INV-7).
 * @typedef {Object} MediationResult
 * @property {PolicyDecision} decision
 * @property {string} reasonCode
 * @property {readonly string[]} labelsInvolved Label names only (INV-13).
 * @property {string} intentId
 */

/**
 * @typedef {{ ok: true }} Ok
 * @typedef {{ ok: false, reasonCode: string }} Refusal
 */

/**
 * A narrowing applied to an authorization. The result permits a subset of the input permits
 * (INV-8).
 * @typedef {Object} Narrowing
 * @property {Partial<Record<string, unknown>>} [restrictions]
 */

/**
 * Delegated authority contract. `attenuate` can only narrow (INV-8); `verifyChain` checks
 * authenticity back to the root key; `status` answers active | revoked | unknown separately
 * from chain validity (INV-9) and treats unknown or stale as refusal (INV-10).
 * @typedef {Object} Capability
 * @property {(authorization: unknown, narrowing: Narrowing) => unknown | Refusal} attenuate
 * @property {(authorization: unknown, rootKey: unknown) => Ok | Refusal} verifyChain
 * @property {(authorization: unknown, list: RevocationList, now: string | number) => "active" | "revoked" | "unknown"} status
 */

/**
 * @typedef {Object} RevocationList
 * @property {string} issuer
 * @property {string} kid
 * @property {number} serial
 * @property {string} issued_at
 * @property {string} next_update
 * @property {string} ttl
 * @property {readonly unknown[]} entries Digests of random capability identifiers.
 * @property {string} signature
 */

/**
 * An audit record for a decision: canonical bytes, independent of the evaluator, never a
 * protected value, free text or low-entropy digest (INV-11).
 * @typedef {Object} AuditRecord
 * @property {string} intentId
 * @property {PolicyDecision} decision
 * @property {string} reasonCode
 * @property {readonly string[]} labelsInvolved
 * @property {string} recordedAt
 * @property {string} [signature]
 */

/**
 * An audit record with its Ed25519 signature. A failed signature marks the record unsigned and
 * leaves the decision enforced (INV-12).
 * @typedef {Object} SignedReceipt
 * @property {string} canonical
 * @property {string} signature
 */

/**
 * Canonical serialisation and asynchronous Ed25519 sign/verify. `record` is synchronous;
 * `sign` is asynchronous and never blocks or alters a decision; `verify` checks a receipt
 * against a public key.
 * @typedef {Object} Receipt
 * @property {(result: MediationResult) => AuditRecord} record
 * @property {(record: AuditRecord, key: CryptoKey) => Promise<SignedReceipt>} sign
 * @property {(signedReceipt: SignedReceipt, publicKey: CryptoKey) => boolean} verify
 */

/**
 * A log, trace or error record that contains label names only (INV-13).
 * @typedef {Object} SanitisedRecord
 * @property {string} kind
 * @property {readonly string[]} labels Label names only.
 */

/**
 * Adapter hook: idempotent; leaves runtime module bytes unchanged on the default path (INV-14,
 * [D3], conditional on T-004); attaches only to the reachable instance surface and window.fetch.
 * @typedef {(runtimeEngine: unknown, policySource: unknown, core: unknown) => void | Promise<void>} AdapterInstall
 */

/**
 * Consent hooks, set after mountApp (INV-15): every write and irreversible action is confirmed;
 * an unset or throwing hook refuses (INV-16); a decline releases the remote budget (INV-17).
 * @typedef {Object} ConsentHooks
 * @property {(req: unknown) => Promise<boolean>} onConsent
 * @property {(req: unknown) => Promise<boolean>} onActionConfirm
 * @property {(req: unknown) => Promise<boolean>} onLinkRequired
 */

/**
 * Independent, fail-closed MCP validator (INV-18); no trust in client state (INV-19); a read
 * nonce is refused inside the validity window when the cache survived (INV-20); a write is
 * admitted once per capability nonce bound to the request digest, or when idempotent by
 * construction and keyed by the capability identifier, else denied (INV-24); a receipt is never
 * accepted as an authorization, a capability or a nonce (INV-25).
 * @typedef {Object} McpValidator
 * @property {(authorization: unknown, requestDigest: string, publicKey: unknown, now: string | number, list: RevocationList, seenNonces: Set<string> | Map<string, number>) => Ok | Refusal} validateAuthorization
 * @property {(capability: unknown, requestDigest: string, store: unknown, operation: unknown) => Ok | Refusal} admitWrite
 */

/**
 * A budget reservation holds the maximum cost of one request.
 * @typedef {Object} BudgetReservation
 * @property {string} requestDigest
 * @property {number} worstCaseCost
 * @property {boolean} released
 */

/**
 * Atomic, pre-call, fail-closed, cost-aware budget gate (INV-27, NFR-13).
 * @typedef {Object} BudgetGate
 * @property {(requestDigest: string, worstCaseCost: number, budget: unknown) => BudgetReservation | Refusal} reserveBudget
 * @property {(reservation: BudgetReservation, reportedUsage: unknown) => void} reconcile
 */

/**
 * A non-extractable session key (INV-21): never serialised, never in repository, build or
 * published artifacts (INV-22). A session certificate authenticates a key and confers no
 * permission (INV-26).
 * @typedef {Object} KeyLifecycle
 * @property {() => Promise<CryptoKey>} generateSessionKey
 * @property {(sessionPublicKey: CryptoKey, origin: string, action: string, exp: string | number) => Promise<unknown>} issueSessionCertificate
 * @property {(entries: readonly unknown[], issuerKey: CryptoKey, kid: string, serial: number, issuedAt: string, nextUpdate: string, ttl: string) => Promise<RevocationList>} signRevocationList
 * @property {(doc: RevocationList, pinnedKeys: readonly CryptoKey[], lastSerial: number, now: string | number) => Promise<Ok | Refusal>} verifyRevocationList
 */
