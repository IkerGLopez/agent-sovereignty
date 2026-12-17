// adapters/key-lifecycle/reasons.js — the frozen reason-code vocabulary and the refusal type of
// the key-lifecycle adapter (spec S9 / T-028; clauses CRY-07…CRY-10).
//
// The codes this adapter shares with the trust model keep the trust-model names (`origin-mismatch`,
// `action-mismatch`, `expired`, `not-yet-valid`, `chain-invalid`); every key-lifecycle-specific
// code is distinct from them and from `core/attenuation` (checked at import). `unknown-kid` is the
// list vocabulary of REV-07/REV-08 (`core/revocation/list.js`). The certificate purpose and its
// validation codes are independent of the delegation vocabulary (D-T028-1): a certificate is never
// accepted where a delegation token is required and a delegation token is never accepted here.

import { TRUST_MODEL_REASON_CODES } from "../../core/crypto/trust-model.js";

/**
 * Every reason code this adapter returns, frozen and stable.
 * @type {Readonly<Record<string, string>>}
 */
export const KEY_LIFECYCLE_REASON_CODES = Object.freeze({
  MALFORMED_INPUT: "malformed-input",
  KEY_STORAGE_FORBIDDEN: "key-storage-forbidden",
  SESSION_KEY_INVALID: "session-key-invalid",
  SESSION_KEY_MISSING: "session-key-missing",
  PRIVATE_KEY_MATERIAL_NOT_ACCEPTED: "private-key-material-not-accepted",
  SESSION_KEY_MISMATCH: "session-key-mismatch",
  NOT_A_SESSION_CERTIFICATE: "not-a-session-certificate",
  CERTIFICATE_INVALID: "certificate-invalid",
  CERTIFICATE_LIFETIME_EXCEEDED: "certificate-lifetime-exceeded",
  CERTIFICATE_RESPONSE_INVALID: "certificate-response-invalid",
  CERTIFICATE_ENDPOINT_INVALID: "certificate-endpoint-invalid",
  CERTIFICATE_MISSING: "certificate-missing",
  KID_INVALID: "kid-invalid",
  UNKNOWN_KID: "unknown-kid",
  KID_RETIRED: "kid-retired",
  KID_EXPIRED: "kid-expired",
  KID_NOT_YET_VALID: "kid-not-yet-valid",
  ORIGIN_MISMATCH: "origin-mismatch",
  ACTION_MISMATCH: "action-mismatch",
  EXPIRED: "expired",
  NOT_YET_VALID: "not-yet-valid",
  CHAIN_INVALID: "chain-invalid",
  ADAPTER_ERROR: "key-lifecycle-adapter-error",
});

const REASONS = KEY_LIFECYCLE_REASON_CODES;

// Static coherence guard: the shared codes carry the trust-model names, and every adapter-specific
// code is distinct from the trust-model and attenuation vocabularies.
const TRUST_MODEL_CODES = new Set(TRUST_MODEL_REASON_CODES);
const SHARED_CODES = Object.freeze([
  REASONS.ORIGIN_MISMATCH,
  REASONS.ACTION_MISMATCH,
  REASONS.EXPIRED,
  REASONS.NOT_YET_VALID,
  REASONS.CHAIN_INVALID,
  REASONS.MALFORMED_INPUT,
]);
for (const code of Object.values(REASONS)) {
  const shared = SHARED_CODES.includes(code);
  if (shared && code !== REASONS.MALFORMED_INPUT && !TRUST_MODEL_CODES.has(code)) {
    throw new Error("adapters/key-lifecycle: reason code outside the trust model: " + code);
  }
  if (!shared && TRUST_MODEL_CODES.has(code)) {
    throw new Error("adapters/key-lifecycle: adapter reason code collides with a trust-model code: " + code);
  }
}

/** Bounded record lists: an audit trail must not grow without limit (INV-13). */
export const MAX_RECORDS = 512;

/** Marks an engine instance this adapter is already installed on (INV-14 idempotency). */
export const INSTALLED = Symbol.for("agent-sovereignty.key-lifecycle-installed");

function boundedPush(list, record) {
  list.push(record);
  if (list.length > MAX_RECORDS) list.shift();
}

/**
 * A bounded refusal result: frozen `{ok: false, decision: "deny", reasonCode, receipt}`. The
 * receipt carries the action and the reason code only — never a key byte, a certificate or a
 * value (INV-13).
 */
export function refuse(action, reasonCode) {
  const receipt = Object.freeze({ kind: "key-lifecycle-refusal", action, reasonCode });
  return Object.freeze({ ok: false, decision: "deny", reasonCode, receipt });
}

/**
 * The refusal thrown by the storage guard: it carries the reason code and the sanitised receipt
 * (channel and key name only, never the value).
 */
export class KeyLifecycleRefusal extends Error {
  /**
   * @param {{ reasonCode: string }} receipt
   * @param {string} action The surface that refused: a storage channel, `location` or `history`.
   */
  constructor(receipt, action) {
    super(`key lifecycle refused: ${receipt.reasonCode} (${action})`);
    this.name = "KeyLifecycleRefusal";
    this.code = "KEY_LIFECYCLE_REFUSED";
    this.reasonCode = receipt.reasonCode;
    this.action = action;
    this.receipt = receipt;
  }
}

export { boundedPush };
