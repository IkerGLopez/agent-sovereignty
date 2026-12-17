// core/receipts — canonical JSON receipts with asynchronous Ed25519 sign/verify, a provenance
// chain and random per-request nonce commitments (spec S6 / T-015, plan.md T-015).
// Contracts: docs/contracts.md row `Receipt`; invariants INV-11 (canonical bytes; independent of
// the evaluator; never a protected value, free text or a low-entropy digest) and INV-12 (a
// failed signature marks the record unsigned and leaves the decision enforced).
// Typedefs: `AuditRecord`, `SignedReceipt` in core/contracts.js.
//
// Pure ESM, no dependency. Standard cryptography only: Ed25519 (RFC 8032) and SHA-256 through
// WebCrypto (`globalThis.crypto.subtle`), whichever runtime provides it (Node 22+, Chrome 159,
// Firefox 152+ — docs/evidence/T-003-ed25519-webcrypto.md). No in-house primitive.
//
// ---------------------------------------------------------------------------------------------
// THE RECORD SHAPE (frozen; keys in this order, `RECORD_FIELDS`)
//
//   record = {
//     intentId: string,          // attributable intent of the MediationResult (INV-5)
//     decision: PolicyDecision,  // one of the five decisions, unchanged from the result
//     reasonCode: string,        // the result's reason code
//     labelsInvolved: string[],  // label NAMES only, never a value (INV-11, RCP-05)
//     recordedAt: string,        // ISO 8601 instant from `options.now` (no hidden clock when supplied)
//     nonce: string,             // base64url-unpadded 128-bit random per-request commitment
//     sequence: number,          // provenance: position in the chain, starts at 0
//     previousDigest: string|null // provenance: digest of the previous signed receipt, null at genesis
//   }
//
// Nothing else is copied from a result: no payload, no free text, no label value and no digest of
// any low-entropy value (INV-11, RCP-03, RCP-05). `record()` never hashes anything and reads only
// the four MediationResult fields, so an extra property on the result cannot reach a receipt.
//
// A signed receipt is exactly `{canonical, signature}` (frozen; `SIGNED_RECEIPT_FIELDS`):
//   canonical — the RFC 8785 JCS canonical JSON string of the record, which states the decision
//               and the provenance (`sequence`, `previousDigest`) separately from the signature;
//   signature — the base64url-unpadded Ed25519 signature over the UTF-8 bytes of `canonical`
//               (`SIGNATURE_ENCODING` from core/crypto/trust-model.js).
//
// A signature proves who recorded what; it never proves the decision was correct (RCP-05, [L10]).
//
// Provenance chain: the link value of a receipt is the SHA-256 digest (base64url-unpadded) of
// the domain separator, the previous receipt's `canonical` bytes and its `signature`, so it
// commits to a signed receipt carrying a random 128-bit nonce — never to a low-entropy value.
// Build a chain with `link(record, previousSignedReceipt)` (asynchronous: the digest is WebCrypto)
// or with `issue(result, key, { previous })`. `validateChain(entries, publicKey)` verifies every
// signature and every link and returns the distinct reason codes:
//   signature-invalid   a signature does not verify under the given public key
//   malformed-record    canonical bytes / a receipt entry are not a well-formed record
//   chain-reordered     the sequence numbers are a permutation of 0..n-1 in the wrong order
//   chain-link-dropped  a sequence is missing or duplicated (a dropped link)
//   chain-link-broken   the previous-link digest does not match the previous signed receipt
//
// Reconciliation with the contracts table: the `Receipt` row describes `verify` as returning a
// boolean. WebCrypto verifies asynchronously, so `verify` returns `Promise<boolean>` and the
// table's `-> boolean` is the resolved value. `sign` is asynchronous as the spec states.
//
// `issue(result, privateKey, options?)` is the off-decision-path entry point (RCP-01, INV-12):
// it never throws. On a signing failure it resolves `{record, signedReceipt: null,
// unsignedReason: "signer-failed"}` with the record still carrying the unchanged decision; on a
// malformed result it resolves `{record: null, signedReceipt: null, unsignedReason:
// "malformed-record"}`.
//
// Limits: `verify` checks that the canonical bytes are the JCS form of a well-formed record and
// that the signature matches; it does not know whether the decision was right (`[L10]`), and a
// receipt is never an authorization, a capability or a write nonce (RCP-08, T-019). The
// provenance chain is a hash chain, not a transparency log: a verifier that never saw the head
// cannot detect a truncated tail. A receipt carries no clock-skew window of its own; `recordedAt`
// is the recorder's instant.
// ---------------------------------------------------------------------------------------------

import { DECISIONS } from "../contracts.js";
import { SIGNATURE_ENCODING } from "../crypto/trust-model.js";

export { SIGNATURE_ENCODING };

/** The one signature algorithm (RFC 8032) through WebCrypto. */
const ALGORITHM = "Ed25519";

/** 128-bit random per-request nonce (RCP-03); 16 bytes encode to 22 base64url-unpadded chars. */
export const NONCE_BYTES = 16;

/** Ed25519 signature size in bytes. */
export const SIGNATURE_BYTES = 64;

/** SHA-256 digest size in bytes (the previous-link digest). */
export const DIGEST_BYTES = 32;

/** The frozen field list of an audit record, in canonical record order. */
export const RECORD_FIELDS = Object.freeze([
  "intentId",
  "decision",
  "reasonCode",
  "labelsInvolved",
  "recordedAt",
  "nonce",
  "sequence",
  "previousDigest",
]);

/** The frozen field list of a signed receipt: the format is decision+provenance then signature. */
export const SIGNED_RECEIPT_FIELDS = Object.freeze(["canonical", "signature"]);

/** Domain separator of the previous-link digest, so the digest is not reusable elsewhere. */
const LINK_DIGEST_DOMAIN = "agent-sovereignty/receipt-link/v1";

/**
 * The reason codes this module returns, frozen and distinct from each other. `signer-failed` and
 * `malformed-record` are `issue()`'s `unsignedReason`; the others are `validateChain()` refusals.
 */
export const RECEIPT_REASON_CODES = Object.freeze({
  SIGNER_FAILED: "signer-failed",
  MALFORMED_RECORD: "malformed-record",
  SIGNATURE_INVALID: "signature-invalid",
  CHAIN_REORDERED: "chain-reordered",
  CHAIN_LINK_DROPPED: "chain-link-dropped",
  CHAIN_LINK_BROKEN: "chain-link-broken",
});

// ---------------------------------------------------------------------------------------------
// Encoding helpers (browser and Node: TextEncoder/TextDecoder, btoa/atob, crypto.subtle)

const encoder = new TextEncoder();

function utf8Bytes(text) {
  return encoder.encode(text);
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return globalThis
    .btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Decodes base64url-unpadded strictly: alphabet, length and canonical trailing bits. */
function base64UrlToBytes(text) {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]*$/.test(text)) return null;
  const remainder = text.length % 4;
  if (remainder === 1) return null;
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(remainder === 0 ? 0 : 4 - remainder);
  let binary;
  try {
    binary = globalThis.atob(padded);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  if (bytesToBase64Url(bytes) !== text) return null;
  return bytes;
}

function isNonce(value) {
  if (typeof value !== "string") return false;
  const bytes = base64UrlToBytes(value);
  return bytes !== null && bytes.length === NONCE_BYTES;
}

function isDigest(value) {
  if (typeof value !== "string") return false;
  const bytes = base64UrlToBytes(value);
  return bytes !== null && bytes.length === DIGEST_BYTES;
}

function randomNonce() {
  const bytes = new Uint8Array(NONCE_BYTES);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

// ---------------------------------------------------------------------------------------------
// RFC 8785 JCS canonicalisation

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** JCS strings are valid Unicode: a lone surrogate is not representable and must throw. */
function assertWellFormedString(value) {
  for (let i = 0; i < value.length; i++) {
    const unit = value.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        throw new TypeError("canonicalize: lone high surrogate in a string is not valid JCS input");
      }
      i++;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      throw new TypeError("canonicalize: lone low surrogate in a string is not valid JCS input");
    }
  }
}

function serializeValue(value, visiting) {
  if (value === null) return "null";
  const kind = typeof value;
  if (kind === "boolean") return value ? "true" : "false";
  if (kind === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError("canonicalize: JCS cannot represent " + String(value));
    }
    // ECMAScript Number::toString is the JCS number serialisation (JSON.stringify(-0) is "0").
    return JSON.stringify(value);
  }
  if (kind === "string") {
    assertWellFormedString(value);
    return JSON.stringify(value);
  }
  if (kind !== "object") {
    throw new TypeError("canonicalize: JCS cannot represent a value of type " + kind);
  }
  if (visiting.has(value)) {
    throw new TypeError("canonicalize: JCS cannot represent a circular structure");
  }
  visiting.add(value);
  try {
    if (Array.isArray(value)) {
      const parts = [];
      for (let i = 0; i < value.length; i++) {
        if (!(i in value)) throw new TypeError("canonicalize: JCS cannot represent a sparse array");
        parts.push(serializeValue(value[i], visiting));
      }
      return "[" + parts.join(",") + "]";
    }
    if (!isPlainObject(value)) {
      throw new TypeError("canonicalize: JCS cannot represent a non-plain object");
    }
    if (Object.getOwnPropertySymbols(value).length > 0) {
      throw new TypeError("canonicalize: JCS cannot represent symbol-keyed properties");
    }
    const keys = [];
    for (const key of Object.keys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !("value" in descriptor)) {
        throw new TypeError("canonicalize: JCS cannot represent an accessor property");
      }
      keys.push(key);
    }
    // RFC 8785 sorts object keys by UTF-16 code units, which is the default JS string sort.
    keys.sort();
    const parts = keys.map((key) => JSON.stringify(key) + ":" + serializeValue(value[key], visiting));
    return "{" + parts.join(",") + "}";
  } finally {
    visiting.delete(value);
  }
}

/**
 * RFC 8785 JSON Canonicalization Scheme: sorted object keys in JCS order, no whitespace, JCS
 * number handling. Throws `TypeError` for every value JCS cannot represent instead of emitting
 * something (functions, `undefined`, `NaN`/`Infinity`, non-plain objects, sparse arrays,
 * circular structures, symbol keys, accessors, lone surrogates).
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalize(value) {
  return serializeValue(value, new Set());
}

// ---------------------------------------------------------------------------------------------
// Record shape

function isoTimestamp(now) {
  let date;
  if (now instanceof Date) {
    date = new Date(now.getTime());
  } else if (typeof now === "number") {
    date = new Date(now);
  } else {
    throw new TypeError("record: options.now must be a number or a Date");
  }
  if (Number.isNaN(date.getTime())) throw new TypeError("record: options.now is not a valid instant");
  return date.toISOString();
}

function hasExactKeys(object, fields) {
  const keys = Object.keys(object);
  return keys.length === fields.length && keys.every((key) => fields.includes(key));
}

function isWellFormedRecord(value) {
  if (!isPlainObject(value)) return false;
  if (!hasExactKeys(value, RECORD_FIELDS)) return false;
  if (typeof value.intentId !== "string") return false;
  if (!DECISIONS.includes(value.decision)) return false;
  if (typeof value.reasonCode !== "string" || value.reasonCode.length === 0) return false;
  if (!Array.isArray(value.labelsInvolved)) return false;
  if (!value.labelsInvolved.every((name) => typeof name === "string")) return false;
  if (typeof value.recordedAt !== "string") return false;
  try {
    if (new Date(value.recordedAt).toISOString() !== value.recordedAt) return false;
  } catch {
    return false;
  }
  if (!isNonce(value.nonce)) return false;
  if (!Number.isSafeInteger(value.sequence) || value.sequence < 0) return false;
  if (value.sequence === 0) return value.previousDigest === null;
  return isDigest(value.previousDigest);
}

/**
 * Builds a frozen `AuditRecord` from a `MediationResult`. Synchronous and never hashing: it
 * copies only decision, reason code, label names, intent id, the instant, the nonce and the
 * provenance fields (INV-11, RCP-03, RCP-05).
 * @param {{decision: string, reasonCode: string, labelsInvolved: string[], intentId: string}} result
 * @param {{now?: number|Date, nonce?: string, sequence?: number, previousDigest?: string|null, previous?: string|null}} [options]
 */
export function record(result, options) {
  if (result === null || typeof result !== "object" || Array.isArray(result)) {
    throw new TypeError("record: result must be a MediationResult object");
  }
  const { decision, reasonCode, labelsInvolved, intentId } = result;
  if (!DECISIONS.includes(decision)) {
    throw new TypeError("record: decision must be one of " + DECISIONS.join(", "));
  }
  if (typeof reasonCode !== "string" || reasonCode.length === 0) {
    throw new TypeError("record: reasonCode must be a non-empty string");
  }
  if (typeof intentId !== "string") throw new TypeError("record: intentId must be a string");
  if (!Array.isArray(labelsInvolved) || !labelsInvolved.every((name) => typeof name === "string")) {
    throw new TypeError("record: labelsInvolved must be an array of label names");
  }

  const opts = options === undefined || options === null ? {} : options;
  if (typeof opts !== "object" || Array.isArray(opts)) throw new TypeError("record: options must be an object");

  const recordedAt = isoTimestamp(opts.now === undefined ? Date.now() : opts.now);
  const nonce = opts.nonce === undefined ? randomNonce() : opts.nonce;
  if (!isNonce(nonce)) throw new TypeError("record: nonce must be a base64url-unpadded 128-bit value");

  const sequence = opts.sequence === undefined ? 0 : opts.sequence;
  if (!Number.isSafeInteger(sequence) || sequence < 0) {
    throw new TypeError("record: sequence must be a non-negative integer");
  }

  // `previous` is an alias of `previousDigest` for a digest string or null. A signed receipt is
  // asynchronous to digest: pass it to link(record, previous) or issue(result, key, { previous }).
  if (opts.previous !== undefined && opts.previous !== null && typeof opts.previous === "object") {
    throw new TypeError("record: previous must be a digest string; pass a signed receipt to link() or issue()");
  }
  const aliasDigest = opts.previous === undefined ? undefined : opts.previous;
  if (opts.previousDigest !== undefined && aliasDigest !== undefined && opts.previousDigest !== aliasDigest) {
    throw new TypeError("record: previous and previousDigest disagree");
  }
  const previousDigest = opts.previousDigest !== undefined ? opts.previousDigest : aliasDigest === undefined ? null : aliasDigest;

  if (sequence === 0) {
    if (previousDigest !== null) {
      throw new TypeError("record: a genesis record (sequence 0) must have previousDigest null");
    }
  } else if (!isDigest(previousDigest)) {
    throw new TypeError("record: previousDigest must be a base64url-unpadded 32-byte digest when sequence > 0");
  }

  return Object.freeze({
    intentId,
    decision,
    reasonCode,
    labelsInvolved: Object.freeze([...labelsInvolved]),
    recordedAt,
    nonce,
    sequence,
    previousDigest,
  });
}

// ---------------------------------------------------------------------------------------------
// Signed receipts

function normalizeSignedReceipt(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  if (!hasExactKeys(value, SIGNED_RECEIPT_FIELDS)) return null;
  if (typeof value.canonical !== "string" || typeof value.signature !== "string") return null;
  const signatureBytes = base64UrlToBytes(value.signature);
  if (signatureBytes === null || signatureBytes.length !== SIGNATURE_BYTES) return null;
  return { canonical: value.canonical, signature: value.signature };
}

/** Parses canonical bytes back to a well-formed record and requires they are the JCS form. */
function parseCanonicalRecord(canonical) {
  if (typeof canonical !== "string") throw new TypeError("malformed-record: canonical must be a string");
  let parsed;
  try {
    parsed = JSON.parse(canonical);
  } catch {
    throw new TypeError("malformed-record: canonical bytes are not JSON");
  }
  if (!isWellFormedRecord(parsed)) throw new TypeError("malformed-record: canonical bytes are not a well-formed receipt record");
  if (canonicalize(parsed) !== canonical) {
    throw new TypeError("malformed-record: canonical bytes are not the RFC 8785 canonical form");
  }
  return parsed;
}

async function signatureValid(signedReceipt, publicKey) {
  if (publicKey === null || typeof publicKey !== "object") return false;
  const signatureBytes = base64UrlToBytes(signedReceipt.signature);
  if (signatureBytes === null || signatureBytes.length !== SIGNATURE_BYTES) return false;
  try {
    const ok = await globalThis.crypto.subtle.verify(
      { name: ALGORITHM },
      publicKey,
      signatureBytes,
      utf8Bytes(signedReceipt.canonical),
    );
    return ok === true;
  } catch {
    return false;
  }
}

/** The previous-link digest: SHA-256 over the domain separator and the previous signed receipt. */
async function linkDigest(signedReceipt) {
  const material = LINK_DIGEST_DOMAIN + "\n" + signedReceipt.canonical + "\n" + signedReceipt.signature;
  const digest = await globalThis.crypto.subtle.digest("SHA-256", utf8Bytes(material));
  return bytesToBase64Url(new Uint8Array(digest));
}

/**
 * Signs a well-formed audit record with an Ed25519 private key. Resolves to the frozen
 * `SignedReceipt` `{canonical, signature}`; rejects when the record is malformed or the key is
 * unusable. Asynchronous and never blocks a decision (RCP-01).
 * @param {object} recordValue
 * @param {CryptoKey} privateKey
 * @returns {Promise<{canonical: string, signature: string}>}
 */
export async function sign(recordValue, privateKey) {
  if (!isWellFormedRecord(recordValue)) {
    throw new TypeError("sign: record is not a well-formed audit record");
  }
  const canonical = canonicalize(recordValue);
  if (privateKey === null || typeof privateKey !== "object") {
    throw new TypeError("sign: privateKey must be an Ed25519 private CryptoKey");
  }
  const signature = await globalThis.crypto.subtle.sign({ name: ALGORITHM }, privateKey, utf8Bytes(canonical));
  const signatureBytes = new Uint8Array(signature);
  if (signatureBytes.length !== SIGNATURE_BYTES) {
    throw new Error("sign: unexpected Ed25519 signature length " + signatureBytes.length);
  }
  return Object.freeze({ canonical, signature: bytesToBase64Url(signatureBytes) });
}

/**
 * Verifies a signed receipt under an Ed25519 public key: the signature over the canonical bytes
 * AND that those bytes are the JCS form of a well-formed receipt record, so tampering any field
 * breaks verification. Never throws; resolves `false` on any malformed input or unusable key.
 * @param {unknown} signedReceipt
 * @param {CryptoKey} publicKey
 * @returns {Promise<boolean>}
 */
export async function verify(signedReceipt, publicKey) {
  try {
    const normalized = normalizeSignedReceipt(signedReceipt);
    if (normalized === null) return false;
    if (!(await signatureValid(normalized, publicKey))) return false;
    parseCanonicalRecord(normalized.canonical);
    return true;
  } catch {
    return false;
  }
}

/**
 * Chains a genesis record onto a previous signed receipt: sets `sequence` to the previous
 * record's sequence + 1 and `previousDigest` to the previous-link digest. Asynchronous because
 * the digest is WebCrypto SHA-256.
 * @param {object} recordValue a genesis record (`sequence` 0, `previousDigest` null)
 * @param {{canonical: string, signature: string}} previousSignedReceipt
 * @returns {Promise<object>} a frozen chained record
 */
export async function link(recordValue, previousSignedReceipt) {
  if (!isWellFormedRecord(recordValue)) {
    throw new TypeError("link: record is not a well-formed audit record");
  }
  if (recordValue.sequence !== 0 || recordValue.previousDigest !== null) {
    throw new TypeError("link: pass a genesis record (sequence 0, previousDigest null)");
  }
  const previous = normalizeSignedReceipt(previousSignedReceipt);
  if (previous === null) throw new TypeError("link: previousSignedReceipt must be {canonical, signature}");
  const parsed = parseCanonicalRecord(previous.canonical);
  const previousDigest = await linkDigest(previous);
  return Object.freeze({
    intentId: recordValue.intentId,
    decision: recordValue.decision,
    reasonCode: recordValue.reasonCode,
    labelsInvolved: Object.freeze([...recordValue.labelsInvolved]),
    recordedAt: recordValue.recordedAt,
    nonce: recordValue.nonce,
    sequence: parsed.sequence + 1,
    previousDigest,
  });
}

/**
 * Records and signs a `MediationResult` off the decision path. Never throws: a signing failure
 * resolves `{record, signedReceipt: null, unsignedReason: "signer-failed"}` with the record still
 * carrying the unchanged decision (INV-12, RCP-01); a malformed result resolves `{record: null,
 * signedReceipt: null, unsignedReason: "malformed-record"}`. `options.previous` chains onto a
 * previous signed receipt; `options.signer` is the injectable signer seam for tests and limits.
 * @param {object} result
 * @param {CryptoKey} privateKey
 * @param {{now?: number|Date, nonce?: string, sequence?: number, previous?: object|null, signer?: Function}} [options]
 * @returns {Promise<{record: object|null, signedReceipt: {canonical: string, signature: string}|null, unsignedReason: string|null}>}
 */
export async function issue(result, privateKey, options) {
  let rec;
  let signer = sign;
  try {
    const opts = options === undefined || options === null ? {} : options;
    if (typeof opts !== "object" || Array.isArray(opts)) throw new TypeError("issue: options must be an object");
    if (typeof opts.signer === "function") signer = opts.signer;
    const predecessor = opts.previous;
    const recordOptions = { ...opts, previous: undefined };
    delete recordOptions.previous;
    if (predecessor !== undefined && predecessor !== null) {
      const previous = normalizeSignedReceipt(predecessor);
      if (previous === null) throw new TypeError("issue: previous must be a signed receipt");
      const parsed = parseCanonicalRecord(previous.canonical);
      const sequence = parsed.sequence + 1;
      if (opts.sequence !== undefined && opts.sequence !== sequence) {
        throw new TypeError("issue: sequence must follow the previous record");
      }
      recordOptions.sequence = sequence;
      recordOptions.previousDigest = await linkDigest(previous);
    }
    rec = record(result, recordOptions);
  } catch {
    return Object.freeze({
      record: null,
      signedReceipt: null,
      unsignedReason: RECEIPT_REASON_CODES.MALFORMED_RECORD,
    });
  }
  try {
    const produced = await signer(rec, privateKey);
    const normalized = normalizeSignedReceipt(produced);
    if (normalized === null) throw new TypeError("issue: the signer returned a malformed signed receipt");
    return Object.freeze({
      record: rec,
      signedReceipt: Object.freeze({ canonical: normalized.canonical, signature: normalized.signature }),
      unsignedReason: null,
    });
  } catch {
    return Object.freeze({
      record: rec,
      signedReceipt: null,
      unsignedReason: RECEIPT_REASON_CODES.SIGNER_FAILED,
    });
  }
}

function refuse(reasonCode) {
  return Object.freeze({ ok: false, reasonCode });
}

function entrySignedReceipt(entry) {
  if (entry !== null && typeof entry === "object" && !Array.isArray(entry) && !("canonical" in entry) && "signedReceipt" in entry) {
    return normalizeSignedReceipt(entry.signedReceipt);
  }
  return normalizeSignedReceipt(entry);
}

/**
 * Validates a provenance chain: every signature, every previous-link digest and the sequence
 * order. Each entry is a `SignedReceipt` or an `issue()` result carrying one. Resolves
 * `{ok: true}` or `{ok: false, reasonCode}` with a distinct reason code per failure: reordering
 * (`chain-reordered`), a dropped link (`chain-link-dropped`), a forged link
 * (`chain-link-broken`), a bad signature (`signature-invalid`), a malformed record
 * (`malformed-record`). Never throws.
 * @param {unknown} entries
 * @param {CryptoKey} publicKey
 * @returns {Promise<{ok: true}|{ok: false, reasonCode: string}>}
 */
export async function validateChain(entries, publicKey) {
  try {
    if (!Array.isArray(entries)) return refuse(RECEIPT_REASON_CODES.MALFORMED_RECORD);
    if (entries.length === 0) return Object.freeze({ ok: true });

    const signedReceipts = [];
    const records = [];
    for (const entry of entries) {
      const signedReceipt = entrySignedReceipt(entry);
      if (signedReceipt === null) return refuse(RECEIPT_REASON_CODES.MALFORMED_RECORD);
      if (!(await signatureValid(signedReceipt, publicKey))) {
        return refuse(RECEIPT_REASON_CODES.SIGNATURE_INVALID);
      }
      let parsed;
      try {
        parsed = parseCanonicalRecord(signedReceipt.canonical);
      } catch {
        return refuse(RECEIPT_REASON_CODES.MALFORMED_RECORD);
      }
      signedReceipts.push(signedReceipt);
      records.push(parsed);
    }

    const sequences = records.map((item) => item.sequence);
    if (!sequences.every((value, index) => value === index)) {
      const sorted = [...sequences].sort((a, b) => a - b);
      const isPermutation = sorted.every((value, index) => value === index);
      return refuse(
        isPermutation ? RECEIPT_REASON_CODES.CHAIN_REORDERED : RECEIPT_REASON_CODES.CHAIN_LINK_DROPPED,
      );
    }

    for (let index = 0; index < records.length; index++) {
      if (index === 0) {
        if (records[0].previousDigest !== null) return refuse(RECEIPT_REASON_CODES.CHAIN_LINK_BROKEN);
        continue;
      }
      const expected = await linkDigest(signedReceipts[index - 1]);
      if (records[index].previousDigest !== expected) {
        return refuse(RECEIPT_REASON_CODES.CHAIN_LINK_BROKEN);
      }
    }

    return Object.freeze({ ok: true });
  } catch {
    return refuse(RECEIPT_REASON_CODES.MALFORMED_RECORD);
  }
}
