// core/revocation/list.js — the signed revocation list and its authenticated update (T-018,
// spec S9; REV-07, REV-08; plan.md 6.6.9). Contracts: docs/contracts.md row `KeyLifecycle`
// (INV-23: the revocation list verifies over RFC 8785 canonical bytes against the pinned issuer
// key with a monotonic `serial`) and §5; docs/decisions.md D-T014-1.
//
// PLATFORM-NEUTRAL BY RULE: pure ESM, no Node built-in module, no I/O, no implicit clock (every
// entry takes `now`), no module-level mutable state. Ed25519 and SHA-256 through WebCrypto
// (`globalThis.crypto.subtle`); the network arrives as an injected `fetchImpl` that defaults to
// `globalThis.fetch`. `MAX_STALENESS_SECONDS` is reused from `./index.js` (D-T014-1) and the
// RFC 8785 canonicalisation is reused from `../receipts/index.js` — neither is restated here.
//
// THE SIGNED DOCUMENT (frozen fields `REVOCATION_LIST_FIELDS`; nothing else is accepted):
//   { issuer, kid, serial, issued_at, next_update, ttl, entries, signature }
// `signature` is the Ed25519 signature (RFC 8032) over the UTF-8 bytes of the RFC 8785 JCS
// canonical form of the document WITHOUT `signature`, encoded `base64url-unpadded`
// (`SIGNATURE_ENCODING`). `entries` are SHA-256 digests of random capability identifiers
// (`revocationEntryDigest`), never a subject, postcode or other low-entropy value.
//
// Fetcher rules (`fetchRevocationList`):
//   - `origin + WELL_KNOWN_REVOCATION_LIST_PATH`, sending `If-None-Match: etag` only when an
//     `etag` and a `cached` list both exist;
//   - a 304 reuses the cached list and downloads nothing, but the cached document is still
//     verified (signature, issuer, freshness) at `now`: the document's own `ttl`/`next_update`
//     comes before any HTTP cache header, and a stale cached list is refused `list-stale`;
//   - the response URL's origin and the document's `issuer` must both equal the expected origin
//     (`list-issuer-mismatch`), so a third-party origin's list is never accepted;
//   - a non-2xx status (error body) is `list-unreachable` and its body is never parsed; a
//     non-JSON body or a JSON body missing the frozen fields is `list-malformed`;
//   - a network failure, a timeout rejection (e.g. `AbortError`) or an unusable response is
//     `list-unreachable`. Every failure is a frozen refusal, never an implicit allow.
//
// Limits: one issuing origin and one static file (simplification S-l); `[L8]`/`[L15]` — a
// verifier that never reaches the file cannot learn of a revocation and refuses. The fetcher
// does not itself schedule a timeout: a caller-supplied `AbortSignal`/timeout whose fetch rejects
// becomes `list-unreachable`. HTTPS is the deployment requirement of REV-02; origin equality is
// the security property enforced here.

import {
  CLOCK_SKEW_SECONDS,
  KID_PATTERN,
  REVOCATION_LIST_FIELDS,
  SIGNATURE_ENCODING,
  WELL_KNOWN_REVOCATION_LIST_PATH,
} from "../crypto/trust-model.js";
import { canonicalize } from "../receipts/index.js";
import { MAX_STALENESS_SECONDS } from "./index.js";

/**
 * Every reason code this module returns, frozen and all distinct. `list-stale`,
 * `list-ttl-missing`, `list-malformed`, `list-issuer-mismatch` and `list-unreachable` are
 * intentionally the same strings as the T-014 predicate codes (`REVOCATION_REASON_CODES`);
 * `list-rollback`, `list-signature-invalid` and `unknown-kid` are the list-specific codes
 * REV-07/REV-08 freeze here (`unknown-kid` answers a `kid` that is not in `pinnedKeys`).
 * @type {Readonly<Record<string, string>>}
 */
export const LIST_REASON_CODES = Object.freeze({
  LIST_ROLLBACK: "list-rollback",
  LIST_STALE: "list-stale",
  LIST_TTL_MISSING: "list-ttl-missing",
  LIST_SIGNATURE_INVALID: "list-signature-invalid",
  LIST_MALFORMED: "list-malformed",
  LIST_ISSUER_MISMATCH: "list-issuer-mismatch",
  LIST_UNREACHABLE: "list-unreachable",
  UNKNOWN_KID: "unknown-kid",
});

const REASONS = LIST_REASON_CODES;
const REASON_VALUES = Object.values(REASONS);
if (new Set(REASON_VALUES).size !== REASON_VALUES.length) {
  throw new Error("core/revocation/list: reason codes must be distinct");
}

const ALGORITHM = "Ed25519";
const SIGNATURE_BYTES = 64;
const MAX_ENTRIES = 100000;
const encoder = new TextEncoder();

function refuse(reasonCode) {
  return Object.freeze({ ok: false, reasonCode });
}

const REFUSED_ROLLBACK = refuse(REASONS.LIST_ROLLBACK);
const REFUSED_STALE = refuse(REASONS.LIST_STALE);
const REFUSED_TTL_MISSING = refuse(REASONS.LIST_TTL_MISSING);
const REFUSED_SIGNATURE_INVALID = refuse(REASONS.LIST_SIGNATURE_INVALID);
const REFUSED_MALFORMED = refuse(REASONS.LIST_MALFORMED);
const REFUSED_ISSUER_MISMATCH = refuse(REASONS.LIST_ISSUER_MISMATCH);
const REFUSED_UNREACHABLE = refuse(REASONS.LIST_UNREACHABLE);
const REFUSED_UNKNOWN_KID = refuse(REASONS.UNKNOWN_KID);

// --- encoding helpers (browser and Worker: btoa/atob, TextEncoder, crypto.subtle) ---

function bytesToBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return globalThis
    .btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Strict base64url-unpadded decode: alphabet, length and canonical trailing bits. */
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

// --- shared reading helpers ---

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(object, fields) {
  const keys = Object.keys(object);
  return keys.length === fields.length && keys.every((key) => fields.includes(key));
}

/** An explicit instant as epoch milliseconds: number (epoch ms), Date or ISO 8601 string. */
function instantMs(value) {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isoInstant(value) {
  const ms = instantMs(value);
  return ms === null ? null : new Date(ms).toISOString();
}

/** `ttl` as milliseconds: positive seconds (number or numeric string) or ISO 8601 duration. */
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

function isCryptoKeyLike(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof value.type === "string" &&
    value.algorithm !== null &&
    typeof value.algorithm === "object"
  );
}

// --- entries: digests of random capability identifiers (REV-07) ---

/**
 * The revocation-list entry of one capability identifier (REV-07): the SHA-256 digest of the
 * identifier's UTF-8 bytes, encoded `base64url-unpadded` (`SIGNATURE_ENCODING`), so the entry
 * never reveals the identifier and an enumeration over a low-entropy space recovers nothing.
 * @param {unknown} capabilityIdValue a capability identifier (high-entropy, random)
 * @returns {Promise<string>}
 */
export async function revocationEntryDigest(capabilityIdValue) {
  if (typeof capabilityIdValue !== "string" || capabilityIdValue.length === 0) {
    throw new TypeError("revocationEntryDigest: capabilityId must be a non-empty string");
  }
  if (SIGNATURE_ENCODING !== "base64url-unpadded") {
    throw new Error("revocationEntryDigest: unexpected SIGNATURE_ENCODING " + String(SIGNATURE_ENCODING));
  }
  const digest = await globalThis.crypto.subtle.digest("SHA-256", encoder.encode(capabilityIdValue));
  return bytesToBase64Url(new Uint8Array(digest));
}

// --- publisher: sign the list over the RFC 8785 canonical form (REV-07, INV-23) ---

/**
 * Signs a revocation list with the issuing origin's Ed25519 key. The document carries exactly
 * `REVOCATION_LIST_FIELDS`; `signature` is the `base64url-unpadded` Ed25519 signature over the
 * UTF-8 bytes of the RFC 8785 canonical form of the document without `signature`. `entries` are
 * capability digests (`revocationEntryDigest`), never plaintext identifiers. Throws `TypeError`
 * on incomplete or malformed input (including a missing `ttl`: a list without one is never
 * accepted).
 * @param {{issuer: string, kid: string, serial: number, issuedAt: string|number|Date, nextUpdate: string|number|Date, ttl: string|number, entries: readonly string[], issuerKey: CryptoKey}} params
 * @returns {Promise<object>} frozen `RevocationList`
 */
export async function signRevocationList(params) {
  if (!isPlainObject(params)) throw new TypeError("signRevocationList: params must be an object");
  const { issuer, kid, serial, issuedAt, nextUpdate, ttl, entries, issuerKey } = params;
  if (typeof issuer !== "string" || issuer.length === 0) {
    throw new TypeError("signRevocationList: issuer is required");
  }
  if (typeof kid !== "string" || !KID_PATTERN.test(kid)) {
    throw new TypeError("signRevocationList: kid must match KID_PATTERN");
  }
  if (!Number.isSafeInteger(serial) || serial < 0) {
    throw new TypeError("signRevocationList: serial must be a non-negative safe integer");
  }
  const issuedAtIso = isoInstant(issuedAt);
  if (issuedAtIso === null) throw new TypeError("signRevocationList: issuedAt must be an explicit instant");
  const nextUpdateIso = isoInstant(nextUpdate);
  if (nextUpdateIso === null) throw new TypeError("signRevocationList: nextUpdate must be an explicit instant");
  if (ttl === undefined || ttl === null || ttl === "") {
    throw new TypeError("signRevocationList: ttl is required; a list without ttl is never accepted");
  }
  if (ttlToMs(ttl) === null) throw new TypeError("signRevocationList: ttl must be positive or an ISO 8601 duration");
  if (!Array.isArray(entries)) {
    throw new TypeError("signRevocationList: entries must be an array of capability digests");
  }
  if (entries.length > MAX_ENTRIES) throw new TypeError("signRevocationList: too many entries");
  for (const entry of entries) {
    if (typeof entry !== "string" || entry.length === 0) {
      throw new TypeError("signRevocationList: entries must be non-empty digest strings");
    }
  }
  if (!isCryptoKeyLike(issuerKey) || issuerKey.type !== "private") {
    throw new TypeError("signRevocationList: issuerKey must be an Ed25519 private CryptoKey");
  }

  const unsigned = {
    issuer,
    kid,
    serial,
    issued_at: issuedAtIso,
    next_update: nextUpdateIso,
    ttl,
    entries: [...entries],
  };
  let signature;
  try {
    signature = new Uint8Array(
      await globalThis.crypto.subtle.sign(
        { name: ALGORITHM },
        issuerKey,
        encoder.encode(canonicalize(unsigned)),
      ),
    );
  } catch {
    throw new TypeError("signRevocationList: issuerKey could not sign the canonical document");
  }
  if (signature.length !== SIGNATURE_BYTES) {
    throw new Error("signRevocationList: unexpected Ed25519 signature length " + signature.length);
  }
  return Object.freeze({
    issuer,
    kid,
    serial,
    issued_at: issuedAtIso,
    next_update: nextUpdateIso,
    ttl,
    entries: Object.freeze([...entries]),
    signature: bytesToBase64Url(signature),
  });
}

// --- pinning: pinnedKeys as a kid -> public key map or an array of {kid, publicKey} ---

function lookupPinnedKey(pinnedKeys, kid) {
  if (pinnedKeys === null || pinnedKeys === undefined) return undefined;
  if (Array.isArray(pinnedKeys)) {
    for (const entry of pinnedKeys) {
      if (!isPlainObject(entry) || entry.kid !== kid) continue;
      if (entry.publicKey !== undefined) return entry.publicKey;
      if (entry.public_key_jwk !== undefined) return entry.public_key_jwk;
      if (entry.key !== undefined) return entry.key;
      return undefined;
    }
    return undefined;
  }
  if (pinnedKeys instanceof Map) return pinnedKeys.get(kid);
  if (typeof pinnedKeys === "object" && Object.hasOwn(pinnedKeys, kid)) return pinnedKeys[kid];
  return undefined;
}

/**
 * Imports a pinned issuer public key: a `CryptoKey`, an RFC 8037 OKP JWK, a
 * `base64url-unpadded` 32-byte raw key, or an entry wrapper `{public_key_jwk}` / `{publicKey}`.
 */
async function importPinnedKey(value) {
  if (value === null || value === undefined) return null;
  try {
    if (isCryptoKeyLike(value)) return value;
    if (typeof value === "string") {
      const bytes = base64UrlToBytes(value);
      if (bytes === null || bytes.length !== 32) return null;
      return await globalThis.crypto.subtle.importKey("raw", bytes, { name: ALGORITHM }, false, ["verify"]);
    }
    if (typeof value === "object") {
      if (value.publicKey !== undefined) return await importPinnedKey(value.publicKey);
      if (value.public_key_jwk !== undefined) return await importPinnedKey(value.public_key_jwk);
      if (value.kty === "OKP" && value.crv === "Ed25519" && typeof value.x === "string") {
        const jwk = { kty: "OKP", crv: "Ed25519", x: value.x };
        return await globalThis.crypto.subtle.importKey("jwk", jwk, { name: ALGORITHM }, false, ["verify"]);
      }
    }
  } catch {
    return null;
  }
  return null;
}

// --- verifier: shape, issuer, kid, signature, rollback, freshness (REV-07, REV-08, INV-23) ---

function verifyList(doc, pinnedKeys, lastSerial, now, options) {
  const nowMs = instantMs(now);
  if (nowMs === null) return Promise.resolve(REFUSED_MALFORMED);
  if (!isPlainObject(doc)) return Promise.resolve(REFUSED_MALFORMED);

  // A list with no declared ttl is never accepted, whatever else it carries (REV-08).
  if (doc.ttl === undefined || doc.ttl === null || doc.ttl === "") return Promise.resolve(REFUSED_TTL_MISSING);
  const ttlMs = ttlToMs(doc.ttl);
  if (ttlMs === null) return Promise.resolve(REFUSED_MALFORMED);

  // Exactly the frozen fields: no extra field (no plaintext identifier/subject/postcode field).
  if (!hasExactKeys(doc, REVOCATION_LIST_FIELDS)) return Promise.resolve(REFUSED_MALFORMED);
  if (typeof doc.issuer !== "string" || doc.issuer.length === 0) return Promise.resolve(REFUSED_MALFORMED);
  if (typeof doc.kid !== "string" || !KID_PATTERN.test(doc.kid)) return Promise.resolve(REFUSED_MALFORMED);
  if (!Number.isSafeInteger(doc.serial) || doc.serial < 0) return Promise.resolve(REFUSED_MALFORMED);
  const issuedAtMs = instantMs(doc.issued_at);
  const nextUpdateMs = instantMs(doc.next_update);
  if (issuedAtMs === null || nextUpdateMs === null) return Promise.resolve(REFUSED_MALFORMED);
  if (!Array.isArray(doc.entries) || doc.entries.length > MAX_ENTRIES) return Promise.resolve(REFUSED_MALFORMED);
  for (const entry of doc.entries) {
    if (typeof entry !== "string" || entry.length === 0) return Promise.resolve(REFUSED_MALFORMED);
  }
  if (typeof doc.signature !== "string" || doc.signature.length === 0) return Promise.resolve(REFUSED_MALFORMED);

  // The issuer must be the expected issuing origin when one is supplied.
  const opts = isPlainObject(options) ? options : {};
  const expectedIssuer = opts.expectedIssuer;
  if (expectedIssuer !== undefined && expectedIssuer !== null) {
    if (typeof expectedIssuer !== "string" || expectedIssuer.length === 0 || doc.issuer !== expectedIssuer) {
      return Promise.resolve(REFUSED_ISSUER_MISMATCH);
    }
  }

  return verifyAfterShape(doc, pinnedKeys, lastSerial, nowMs, issuedAtMs, nextUpdateMs, ttlMs);
}

async function verifyAfterShape(doc, pinnedKeys, lastSerial, nowMs, issuedAtMs, nextUpdateMs, ttlMs) {
  const pinned = lookupPinnedKey(pinnedKeys, doc.kid);
  if (pinned === undefined) return REFUSED_UNKNOWN_KID;
  const publicKey = await importPinnedKey(pinned);
  if (publicKey === null) return REFUSED_SIGNATURE_INVALID;

  // Ed25519 over the RFC 8785 canonical form of the document WITHOUT `signature`.
  const unsigned = {};
  for (const field of REVOCATION_LIST_FIELDS) {
    if (field !== "signature") unsigned[field] = doc[field];
  }
  let canonical;
  try {
    canonical = canonicalize(unsigned);
  } catch {
    return REFUSED_MALFORMED;
  }
  const signatureBytes = base64UrlToBytes(doc.signature);
  if (signatureBytes === null || signatureBytes.length !== SIGNATURE_BYTES) return REFUSED_SIGNATURE_INVALID;
  let verified = false;
  try {
    verified = await globalThis.crypto.subtle.verify(
      { name: ALGORITHM },
      publicKey,
      signatureBytes,
      encoder.encode(canonical),
    );
  } catch {
    verified = false;
  }
  if (verified !== true) return REFUSED_SIGNATURE_INVALID;

  // Rollback (REV-08): an older serial than the last accepted is refused, even though its
  // signature verifies.
  if (typeof lastSerial === "number" && Number.isFinite(lastSerial) && doc.serial < lastSerial) {
    return REFUSED_ROLLBACK;
  }

  // Freshness (REV-03, REV-08, D-T014-1): the publisher's ttl/next_update first, capped by our
  // declared max-staleness profile, with the declared clock skew on both ends.
  const skewMs = CLOCK_SKEW_SECONDS * 1000;
  const capMs = MAX_STALENESS_SECONDS * 1000;
  if (nowMs < issuedAtMs - skewMs) return REFUSED_STALE;
  const ttlDeadlineMs = issuedAtMs + Math.min(ttlMs, capMs);
  if (nowMs > ttlDeadlineMs + skewMs) return REFUSED_STALE;
  if (nowMs > nextUpdateMs + skewMs) return REFUSED_STALE;

  return Object.freeze({
    ok: true,
    serial: doc.serial,
    kid: doc.kid,
    expiresAt: new Date(Math.min(ttlDeadlineMs, nextUpdateMs)).toISOString(),
  });
}

/**
 * Verifies a revocation list document at `now`. Checks the frozen shape, that `issuer` is the
 * expected issuing origin when `options.expectedIssuer` is supplied, resolves `doc.kid` in
 * `pinnedKeys` (a `Map`/object `kid -> public key` or an array of `{kid, publicKey}`), verifies
 * the Ed25519 signature over the RFC 8785 canonical form without `signature`, refuses a `serial`
 * older than `lastSerial` (`list-rollback`) and refuses a missing `ttl` (`list-ttl-missing`) or a
 * list past `issued_at + min(ttl, MAX_STALENESS_SECONDS)` / `next_update` beyond the declared
 * skew (`list-stale`). Total: never throws; resolves either
 * `{ok: true, serial, kid, expiresAt}` (ISO instant at which the document's own freshness ends,
 * before the skew) or a frozen `{ok: false, reasonCode}`.
 * @param {unknown} doc
 * @param {unknown} pinnedKeys
 * @param {number} lastSerial
 * @param {string|number|Date} now
 * @param {{expectedIssuer?: string}} [options]
 * @returns {Promise<{ok: true, serial: number, kid: string, expiresAt: string} | {ok: false, reasonCode: string}>}
 */
export async function verifyRevocationList(doc, pinnedKeys, lastSerial, now, options) {
  try {
    return await verifyList(doc, pinnedKeys, lastSerial, now, options);
  } catch {
    return REFUSED_MALFORMED;
  }
}

// --- authenticated fetcher (REV-07, REV-08; conditional update, ttl before HTTP headers) ---

async function readJsonBody(response) {
  if (typeof response.json === "function") return await response.json();
  if (typeof response.text === "function") return JSON.parse(await response.text());
  throw new TypeError("fetchRevocationList: the response carries no readable body");
}

function readEtag(response) {
  const headers = response.headers;
  if (headers === null || headers === undefined) return null;
  if (typeof headers.get === "function") {
    try {
      const value = headers.get("ETag");
      return typeof value === "string" && value.length > 0 ? value : null;
    } catch {
      return null;
    }
  }
  if (typeof headers === "object") {
    const value = headers.ETag ?? headers.etag;
    return typeof value === "string" && value.length > 0 ? value : null;
  }
  return null;
}

async function fetchList(params) {
  if (!isPlainObject(params)) return REFUSED_MALFORMED;
  const { origin, pinnedKeys, lastSerial, now } = params;
  const etag = typeof params.etag === "string" && params.etag.length > 0 ? params.etag : null;
  const cached = params.cached === undefined ? null : params.cached;
  const fetchImpl = params.fetchImpl === undefined ? globalThis.fetch : params.fetchImpl;
  if (typeof fetchImpl !== "function") return REFUSED_UNREACHABLE;
  if (typeof origin !== "string" || origin.length === 0) return REFUSED_MALFORMED;
  let expectedOrigin;
  try {
    expectedOrigin = new URL(origin).origin;
  } catch {
    return REFUSED_MALFORMED;
  }

  // The list lives on the issuing origin itself, at the frozen well-known path.
  const url = expectedOrigin + WELL_KNOWN_REVOCATION_LIST_PATH;
  const headers = { Accept: "application/json" };
  const conditional = etag !== null && isPlainObject(cached);
  if (conditional) headers["If-None-Match"] = etag;

  let response;
  try {
    response = await fetchImpl(url, { method: "GET", headers });
  } catch {
    return REFUSED_UNREACHABLE;
  }
  if (response === null || typeof response !== "object") return REFUSED_UNREACHABLE;
  const status = typeof response.status === "number" ? response.status : NaN;
  if (!Number.isFinite(status)) return REFUSED_UNREACHABLE;

  // The response must have come from the expected origin itself.
  if (typeof response.url === "string" && response.url.length > 0) {
    let responseOrigin = null;
    try {
      responseOrigin = new URL(response.url).origin;
    } catch {
      responseOrigin = null;
    }
    if (responseOrigin !== expectedOrigin) return REFUSED_ISSUER_MISMATCH;
  }

  // 304: reuse the cached document, download nothing, but re-validate it at `now`.
  if (status === 304) {
    if (!conditional) return REFUSED_MALFORMED;
    const verdict = await verifyRevocationList(cached, pinnedKeys, lastSerial, now, {
      expectedIssuer: expectedOrigin,
    });
    if (verdict.ok !== true) return refuse(verdict.reasonCode);
    return Object.freeze({
      ok: true,
      list: cached,
      etag: readEtag(response) ?? etag,
      notModified: true,
    });
  }

  // A non-2xx status is an error body, never a list: its body is not parsed.
  if (status < 200 || status > 299) return REFUSED_UNREACHABLE;

  let body;
  try {
    body = await readJsonBody(response);
  } catch {
    return REFUSED_MALFORMED;
  }
  if (!isPlainObject(body)) return REFUSED_MALFORMED;
  for (const field of REVOCATION_LIST_FIELDS) {
    if (!Object.hasOwn(body, field)) return REFUSED_MALFORMED;
  }
  const verdict = await verifyRevocationList(body, pinnedKeys, lastSerial, now, {
    expectedIssuer: expectedOrigin,
  });
  if (verdict.ok !== true) return refuse(verdict.reasonCode);
  return Object.freeze({ ok: true, list: body, etag: readEtag(response), notModified: false });
}

/**
 * Fetches and verifies the issuing origin's signed revocation list. Requests
 * `origin + WELL_KNOWN_REVOCATION_LIST_PATH` with an injected `fetchImpl` (defaults to
 * `globalThis.fetch`), sending `If-None-Match: etag` when an `etag` and a `cached` list both
 * exist. A 304 reuses the cached list without downloading anything and still re-validates
 * freshness and signature at `now` (the document's `ttl`/`next_update` before HTTP cache
 * headers). The response URL's origin and the document's `issuer` must both equal the expected
 * origin (`list-issuer-mismatch`); a non-2xx status or a transport failure/timeout is
 * `list-unreachable`; a non-JSON body or a JSON body without the frozen fields is `list-malformed`.
 * Never throws; every failure is a frozen refusal, never an implicit allow.
 * @param {{origin: string, fetchImpl?: Function, pinnedKeys: unknown, lastSerial?: number, now: string|number|Date, etag?: string|null, cached?: object|null}} params
 * @returns {Promise<{ok: true, list: object, etag: string|null, notModified: boolean} | {ok: false, reasonCode: string}>}
 */
export async function fetchRevocationList(params) {
  try {
    return await fetchList(params);
  } catch {
    return REFUSED_UNREACHABLE;
  }
}
