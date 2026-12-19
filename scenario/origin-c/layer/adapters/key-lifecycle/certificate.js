// adapters/key-lifecycle/certificate.js — the session certificate, its own purpose and its own
// validator, and the client for the single endpoint of `[P8]` (spec S9 / T-028; clauses CRY-08
// plan.md:416 and CRY-10 plan.md:417; 6.6.10).
//
// D-T028-1 BINDS THIS MODULE. The session certificate and the delegation token share the
// **Biscuit** format (D-T009-2) and carry **independent purposes and independent validations**:
//
//   - certificate authority block (this module's own vocabulary):
//       certificate_purpose("session-certificate");
//       certificate_issuer("<issuing origin>");
//       certificate_kid("<kid of the publisher root key>");
//       certificate_session_key("<base64url-unpadded x of the session public key>");
//       certificate_origin("<the one origin the certificate is scoped to>");
//       certificate_action("<the one action the certificate is scoped to>");
//       certificate_id("<random identifier>");
//       certificate_issued_at("<ISO 8601 instant>");
//       certificate_exp("<ISO 8601 instant, at most CERTIFICATE_MAX_TTL_SECONDS later>");
//
//   - a certificate is NEVER accepted where a delegation token is required: `core/attenuation`
//     knows only the authorization vocabulary (`capability_id`, `binding`, `grant`, `hop`,
//     `narrowing`, `expires`) and refuses unknown facts as `chain-invalid`;
//   - a delegation token is NEVER accepted here: this validator refuses any token carrying a
//     delegation fact, or whose purpose is not `session-certificate`, with the distinct code
//     `not-a-session-certificate`;
//   - the certificate is a key-binding step and is NEVER a grant (`CRY-10`, `INV-26`):
//     verification returns `{authenticates: "session-key-only", permission: null,
//     confersPermission: false}` and the module imports no policy module, so there is no code
//     path that could read a certificate as a permission.
//
// The [L20] limit, stated in the response schema and the README: the certificate binds a session
// key to the publisher root for one origin and one action within a short expiry and proves
// nothing about who is behind the browser — no person is authenticated.
//
// The single endpoint of `[P8]`: `POST <mcp peer origin>/api/session-certificate` with
// `{session_public_key, origin, action}` and the frozen response schema
// `CERTIFICATE_RESPONSE_FIELDS`; no other endpoint is accepted and a client never sends a private
// key. The server-side `mintSessionCertificate` is what the T-035 Pages Function deploys.
//
// LIMITS (declared, not hidden): the token is built and verified with the one hand loader of
// `@biscuit-auth/biscuit-wasm` 0.6.0 (`core/attenuation/biscuit-core.js`), which has no Node-only
// API: the process's single wasm instance is bound before this adapter is used — in Node by
// importing `core/attenuation/biscuit.js`, in a browser or Worker by `instantiateBiscuit(glue,
// bytes)`. A certificate covers one origin, one
// action and at most CERTIFICATE_MAX_TTL_SECONDS; there is no refresh endpoint (re-issued on
// reload, S-m).
// ---------------------------------------------------------------------------------------------

import { getBiscuit } from "../../core/attenuation/biscuit-core.js";
import { CLOCK_SKEW_SECONDS, KID_PATTERN } from "../../core/crypto/trust-model.js";
import { KEY_LIFECYCLE_REASON_CODES, refuse } from "./reasons.js";

const REASONS = KEY_LIFECYCLE_REASON_CODES;

/** The certificate's own purpose fact value; never the delegation purpose (D-T028-1). */
export const CERTIFICATE_PURPOSE = Object.freeze("session-certificate");

/** The frozen maximum lifetime of a session certificate: 15 minutes (CRY-08, "short-lived"). */
export const CERTIFICATE_MAX_TTL_SECONDS = Object.freeze(900);

/** The one endpoint of `[P8]` on the existing serverless MCP peer. */
export const SESSION_CERTIFICATE_ENDPOINT_PATH = Object.freeze("/api/session-certificate");

/** The `[L20]` statement the response schema and the README carry. */
export const CERTIFICATE_NOTICE = Object.freeze(
  "No person was authenticated: the certificate binds the session public key to the publisher root for one origin, one action and a short expiry, and confers no permission ([L20]).",
);

/** The request body fields of the single endpoint. */
export const CERTIFICATE_REQUEST_FIELDS = Object.freeze(["session_public_key", "origin", "action"]);

/** The frozen response schema of the single endpoint; nothing else is accepted. */
export const CERTIFICATE_RESPONSE_FIELDS = Object.freeze([
  "certificate",
  "kid",
  "issuer",
  "origin",
  "action",
  "exp",
  "session_key",
  "authenticated",
  "notice",
]);

/** The certificate's own fact vocabulary (independent of the delegation vocabulary). */
export const CERTIFICATE_FACT_NAMES = Object.freeze([
  "certificate_purpose",
  "certificate_issuer",
  "certificate_kid",
  "certificate_session_key",
  "certificate_origin",
  "certificate_action",
  "certificate_id",
  "certificate_issued_at",
  "certificate_exp",
]);

/** The delegation authorization vocabulary: a certificate carrying any of these is refused. */
const DELEGATION_FACT_NAMES = Object.freeze(new Set([
  "capability_id",
  "binding",
  "grant",
  "hop",
  "narrowing",
  "expires",
]));

const MAX_TOKEN_LENGTH = 65536;
const MAX_VALUE_LENGTH = 256;

// --- small bounded helpers ---

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isCryptoKeyLike(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof value.type === "string" &&
    (value.type === "private" || value.type === "public") &&
    typeof value.extractable === "boolean"
  );
}

/** A printable ASCII value that cannot break out of a Datalog string literal. */
function isSafeValue(value, maxLength = MAX_VALUE_LENGTH) {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength) return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f || code === 0x22 || code === 0x5c || code === 0x2c) return false;
  }
  return true;
}

/** An absolute http(s) origin: canonical, with no path, query, fragment or credentials. */
function isOriginUrl(value) {
  if (!isSafeValue(value)) return false;
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (url.protocol === "http:" || url.protocol === "https:") && url.origin === value;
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

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(text) {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function isPublicKeyX(value) {
  if (typeof value !== "string" || value.length !== 43 || !/^[A-Za-z0-9_-]+$/.test(value)) return false;
  try {
    return base64UrlToBytes(value).byteLength === 32;
  } catch {
    return false;
  }
}

async function sha256Base64Url(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return bytesToBase64Url(new Uint8Array(digest));
}

/** The session public key `x` of a public JWK, or `null` (a private key is never accepted). */
function publicKeyXOf(source) {
  if (!isPlainObject(source)) return null;
  if (Object.hasOwn(source, "d") || source.kty !== "OKP" || source.crv !== "Ed25519") return null;
  if (!isPublicKeyX(source.x)) return null;
  for (const key of Object.keys(source)) {
    if (key !== "kty" && key !== "crv" && key !== "x") return null;
  }
  return source.x;
}

/** The session public key `x` accepted by mint/verify: a public JWK or its 43-char `x` string. */
function sessionKeyXOf(source) {
  if (typeof source === "string") return isPublicKeyX(source) ? source : null;
  return publicKeyXOf(source);
}

function toPrivateKey(value) {
  let text = null;
  if (typeof value === "string") text = value;
  else if (value !== null && typeof value === "object" && typeof value.toString === "function") {
    const printed = String(value);
    if (printed !== "[object Object]") text = printed;
  }
  if (text === null || text.length === 0 || text.length > 512) return null;
  try {
    return getBiscuit().PrivateKey.fromString(text);
  } catch {
    return null;
  }
}

function toPublicKey(value) {
  let text = null;
  if (typeof value === "string") text = value;
  else if (value !== null && typeof value === "object" && typeof value.toString === "function") {
    const printed = String(value);
    if (printed.startsWith("ed25519/")) text = printed;
  }
  if (text === null) return null;
  const hex = text.startsWith("ed25519/") ? text.slice("ed25519/".length) : text;
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return null;
  try {
    const library = getBiscuit();
    return library.PublicKey.fromString(hex, library.SignatureAlgorithm.Ed25519);
  } catch {
    return null;
  }
}

/** A random identifier for one certificate (16 bytes, base64url-unpadded). */
function randomId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

/** Parse the printed facts of one block source: `name("value");` lines, nothing else. */
function parseFacts(source) {
  if (typeof source !== "string" || source.length > MAX_TOKEN_LENGTH) return { ok: false };
  const facts = [];
  for (const rawLine of source.split("\n")) {
    const line = rawLine.trim();
    if (line === "") continue;
    const matched = /^([a-z][a-z0-9_]*)\((.*)\);$/.exec(line);
    if (matched === null) return { ok: false };
    const args = [];
    const body = matched[2];
    if (body.length > 0) {
      for (const part of body.split(",")) {
        const quoted = /^"([^"\\]*)"$/.exec(part.trim());
        if (quoted === null) return { ok: false };
        args.push(quoted[1]);
      }
    }
    facts.push({ name: matched[1], args });
    if (facts.length > 64) return { ok: false };
  }
  return { ok: true, facts };
}

/**
 * The certificate facts of a token verified with `rootKey`, or a refusal. A token of any other
 * purpose — a delegation authorization, or a certificate with a delegation fact mixed in — is
 * refused `not-a-session-certificate`.
 * @param {unknown} token
 * @param {{rootKey: unknown}} options
 */
export function readCertificateFacts(token, options = {}) {
  const biscuit = getBiscuit();
  try {
    if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
      return refuse("read-certificate", REASONS.MALFORMED_INPUT);
    }
    const settings = isPlainObject(options) ? options : {};
    const publicKey = toPublicKey(settings.rootKey);
    if (publicKey === null) return refuse("read-certificate", REASONS.MALFORMED_INPUT);
    let parsedToken;
    try {
      parsedToken = biscuit.Biscuit.fromBase64(token, publicKey);
    } catch {
      return refuse("read-certificate", REASONS.CERTIFICATE_INVALID);
    }
    if (parsedToken.countBlocks() !== 1) return refuse("read-certificate", REASONS.CERTIFICATE_INVALID);
    const parsed = parseFacts(parsedToken.getBlockSource(0));
    if (!parsed.ok) return refuse("read-certificate", REASONS.CERTIFICATE_INVALID);
    const facts = {};
    for (const fact of parsed.facts) {
      if (DELEGATION_FACT_NAMES.has(fact.name)) {
        return refuse("read-certificate", REASONS.NOT_A_SESSION_CERTIFICATE);
      }
      if (!CERTIFICATE_FACT_NAMES.includes(fact.name) || fact.args.length !== 1) {
        return refuse("read-certificate", REASONS.CERTIFICATE_INVALID);
      }
      if (Object.hasOwn(facts, fact.name)) return refuse("read-certificate", REASONS.CERTIFICATE_INVALID);
      if (!isSafeValue(fact.args[0])) return refuse("read-certificate", REASONS.CERTIFICATE_INVALID);
      facts[fact.name] = fact.args[0];
    }
    if (facts.certificate_purpose !== CERTIFICATE_PURPOSE) {
      return refuse("read-certificate", REASONS.NOT_A_SESSION_CERTIFICATE);
    }
    return Object.freeze({ ok: true, purpose: facts.certificate_purpose, facts: Object.freeze(facts) });
  } catch {
    return refuse("read-certificate", REASONS.ADAPTER_ERROR);
  }
}

/**
 * Mint one short-lived, narrowly scoped session certificate with the publisher root key. This is
 * the server side of the single endpoint of `[P8]` (deployed by T-035): the root private key
 * arrives from the platform secret store and never from a request.
 * @param {object} params `{rootKey, kid, issuer, sessionPublicKey, origin, action, issuedAt, exp, id?}`
 * @returns {object} frozen `{ok: true, certificate, kid, issuer, origin, action, exp, issuedAt,
 *   sessionKey, purpose, confersPermission: false}` or a refusal
 */
export function mintSessionCertificate(params) {
  const biscuit = getBiscuit();
  try {
    if (!isPlainObject(params)) return refuse("mint-certificate", REASONS.MALFORMED_INPUT);
    const { rootKey, kid, issuer, sessionPublicKey, origin, action, issuedAt, exp, id } = params;
    if (typeof kid !== "string" || !KID_PATTERN.test(kid)) return refuse("mint-certificate", REASONS.KID_INVALID);
    const sessionKey = sessionKeyXOf(sessionPublicKey);
    if (sessionKey === null) return refuse("mint-certificate", REASONS.SESSION_KEY_INVALID);
    if (!isSafeValue(issuer) || !isOriginUrl(origin) || !isSafeValue(action)) {
      return refuse("mint-certificate", REASONS.MALFORMED_INPUT);
    }
    const issuedMs = instantMs(issuedAt);
    const expMs = instantMs(exp);
    if (issuedMs === null || expMs === null) return refuse("mint-certificate", REASONS.MALFORMED_INPUT);
    // CRY-08: short-lived. A lifetime of zero, negative or beyond the frozen maximum is refused.
    if (expMs <= issuedMs || expMs - issuedMs > CERTIFICATE_MAX_TTL_SECONDS * 1000) {
      return refuse("mint-certificate", REASONS.CERTIFICATE_LIFETIME_EXCEEDED);
    }
    const certificateId = id === undefined ? randomId() : id;
    if (!isSafeValue(certificateId, 128)) return refuse("mint-certificate", REASONS.MALFORMED_INPUT);

    const privateKey = toPrivateKey(rootKey);
    if (privateKey === null) return refuse("mint-certificate", REASONS.MALFORMED_INPUT);

    const lines = [
      'certificate_purpose("' + CERTIFICATE_PURPOSE + '");',
      'certificate_issuer("' + issuer + '");',
      'certificate_kid("' + kid + '");',
      'certificate_session_key("' + sessionKey + '");',
      'certificate_origin("' + origin + '");',
      'certificate_action("' + action + '");',
      'certificate_id("' + certificateId + '");',
      'certificate_issued_at("' + issuedAt + '");',
      'certificate_exp("' + exp + '");',
    ];
    const builder = new biscuit.BiscuitBuilder();
    builder.addCode(lines.join("\n"));
    const certificate = builder.build(privateKey).toBase64();
    return Object.freeze({
      ok: true,
      certificate,
      kid,
      issuer,
      origin,
      action,
      exp,
      issuedAt,
      sessionKey,
      purpose: CERTIFICATE_PURPOSE,
      confersPermission: false,
    });
  } catch {
    return refuse("mint-certificate", REASONS.ADAPTER_ERROR);
  }
}

/** The validity window of a pinned root key entry at `now`: a refusal code, or `null` when valid. */
function keyWindowRefusal(entry, nowMs) {
  if (entry.retired === true) return REASONS.KID_RETIRED;
  const skewMs = CLOCK_SKEW_SECONDS * 1000;
  const notBefore = instantMs(entry.notBefore);
  const notAfter = instantMs(entry.notAfter);
  if (notBefore !== null && nowMs < notBefore - skewMs) return REASONS.KID_NOT_YET_VALID;
  if (notAfter !== null && nowMs > notAfter + skewMs) return REASONS.KID_EXPIRED;
  return null;
}

/**
 * Verify one session certificate against the pinned publisher root keys, at an explicit `now`.
 *
 * Independent validation (D-T028-1): the token must verify against exactly one pinned key, carry
 * the certificate purpose and the whole certificate fact vocabulary, carry no delegation fact,
 * name the presented session public key, the presented origin and the presented action, have a
 * lifetime within `CERTIFICATE_MAX_TTL_SECONDS` and be valid at `now` with the declared clock
 * skew. A delegation token is refused `not-a-session-certificate`; a key bound to another session
 * `session-key-mismatch`; another origin or action `origin-mismatch` / `action-mismatch`.
 *
 * The result authenticates a key and NOTHING ELSE: it carries `authenticates: "session-key-only"`,
 * `permission: null` and `confersPermission: false`, and no permission field at all (`CRY-10`,
 * `INV-26`).
 * @param {unknown} certificate base64url Biscuit token
 * @param {{pinnedKeys: readonly object[], sessionPublicKey: unknown, origin: string,
 *   action: string, now: string | number}} params
 */
export async function verifySessionCertificate(certificate, params) {
  const biscuit = getBiscuit();
  try {
    if (!isPlainObject(params)) return refuse("verify-certificate", REASONS.MALFORMED_INPUT);
    const { pinnedKeys, sessionPublicKey, origin, action, now } = params;
    if (typeof certificate !== "string" || certificate.length === 0 || certificate.length > MAX_TOKEN_LENGTH) {
      return refuse("verify-certificate", REASONS.MALFORMED_INPUT);
    }
    const nowMs = instantMs(now);
    if (nowMs === null) return refuse("verify-certificate", REASONS.MALFORMED_INPUT);
    const sessionKey = sessionKeyXOf(sessionPublicKey);
    if (sessionKey === null) return refuse("verify-certificate", REASONS.SESSION_KEY_INVALID);
    if (!isSafeValue(origin) || !isSafeValue(action)) {
      return refuse("verify-certificate", REASONS.MALFORMED_INPUT);
    }
    const entries = Array.isArray(pinnedKeys) ? pinnedKeys : [];
    if (entries.length === 0) return refuse("verify-certificate", REASONS.UNKNOWN_KID);

    // The signature chain must verify against one of the pinned publisher root keys.
    let found = null;
    for (const entry of entries) {
      if (!isPlainObject(entry) || typeof entry.publicKey !== "string") continue;
      const publicKey = toPublicKey(entry.publicKey);
      if (publicKey === null) continue;
      try {
        const token = biscuit.Biscuit.fromBase64(certificate, publicKey);
        found = { entry, token };
        break;
      } catch {
        continue;
      }
    }
    if (found === null) return refuse("verify-certificate", REASONS.CERTIFICATE_INVALID);
    const { entry, token } = found;

    let count;
    let source;
    try {
      count = token.countBlocks();
      if (count !== 1) return refuse("verify-certificate", REASONS.CERTIFICATE_INVALID);
      source = token.getBlockSource(0);
    } catch {
      return refuse("verify-certificate", REASONS.CERTIFICATE_INVALID);
    }
    const parsed = parseFacts(source);
    if (!parsed.ok) return refuse("verify-certificate", REASONS.CERTIFICATE_INVALID);

    // Independent purpose: a delegation fact or another purpose is never a certificate.
    const facts = {};
    for (const fact of parsed.facts) {
      if (DELEGATION_FACT_NAMES.has(fact.name)) {
        return refuse("verify-certificate", REASONS.NOT_A_SESSION_CERTIFICATE);
      }
      if (!CERTIFICATE_FACT_NAMES.includes(fact.name) || fact.args.length !== 1) {
        return refuse("verify-certificate", REASONS.CERTIFICATE_INVALID);
      }
      if (Object.hasOwn(facts, fact.name)) return refuse("verify-certificate", REASONS.CERTIFICATE_INVALID);
      if (!isSafeValue(fact.args[0])) return refuse("verify-certificate", REASONS.CERTIFICATE_INVALID);
      facts[fact.name] = fact.args[0];
    }
    if (facts.certificate_purpose !== CERTIFICATE_PURPOSE) {
      return refuse("verify-certificate", REASONS.NOT_A_SESSION_CERTIFICATE);
    }
    for (const name of CERTIFICATE_FACT_NAMES) {
      if (!Object.hasOwn(facts, name)) return refuse("verify-certificate", REASONS.CERTIFICATE_INVALID);
    }

    // The certificate must be under the pinned kid that verified, and that kid valid at `now`.
    const kid = facts.certificate_kid;
    if (!KID_PATTERN.test(kid)) return refuse("verify-certificate", REASONS.KID_INVALID);
    if (kid !== entry.kid) return refuse("verify-certificate", REASONS.CERTIFICATE_INVALID);
    const windowRefusal = keyWindowRefusal(entry, nowMs);
    if (windowRefusal !== null) return refuse("verify-certificate", windowRefusal);

    // Bound to the presented session public key: the certificate names exactly this key.
    const certSessionKey = facts.certificate_session_key;
    if (!isPublicKeyX(certSessionKey)) return refuse("verify-certificate", REASONS.CERTIFICATE_INVALID);
    if (certSessionKey !== sessionKey) return refuse("verify-certificate", REASONS.SESSION_KEY_MISMATCH);

    if (facts.certificate_origin !== origin) return refuse("verify-certificate", REASONS.ORIGIN_MISMATCH);
    if (facts.certificate_action !== action) return refuse("verify-certificate", REASONS.ACTION_MISMATCH);

    // Short-lived: the declared lifetime is bounded, and `now` is inside the window with skew.
    const issuedMs = instantMs(facts.certificate_issued_at);
    const expMs = instantMs(facts.certificate_exp);
    if (issuedMs === null || expMs === null) return refuse("verify-certificate", REASONS.CERTIFICATE_INVALID);
    if (expMs <= issuedMs || expMs - issuedMs > CERTIFICATE_MAX_TTL_SECONDS * 1000) {
      return refuse("verify-certificate", REASONS.CERTIFICATE_INVALID);
    }
    const skewMs = CLOCK_SKEW_SECONDS * 1000;
    if (nowMs > expMs + skewMs) return refuse("verify-certificate", REASONS.EXPIRED);
    if (nowMs < issuedMs - skewMs) return refuse("verify-certificate", REASONS.NOT_YET_VALID);

    const thumbprint = await sha256Base64Url(base64UrlToBytes(certSessionKey));
    return Object.freeze({
      ok: true,
      authenticates: "session-key-only",
      permission: null,
      confersPermission: false,
      purpose: CERTIFICATE_PURPOSE,
      binding: Object.freeze({
        kid,
        issuer: facts.certificate_issuer,
        origin: facts.certificate_origin,
        action: facts.certificate_action,
        sessionKey: certSessionKey,
        sessionKeyThumbprint: thumbprint,
        issuedAt: facts.certificate_issued_at,
        exp: facts.certificate_exp,
        certificateId: facts.certificate_id,
      }),
    });
  } catch {
    return refuse("verify-certificate", REASONS.ADAPTER_ERROR);
  }
}

/** The single endpoint URL, or `null` when `endpoint` is any other path or origin shape. */
function endpointUrlOf(endpoint) {
  if (typeof endpoint !== "string") return null;
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.pathname !== SESSION_CERTIFICATE_ENDPOINT_PATH) return null;
  if (url.search !== "" || url.hash !== "") return null;
  return url.href;
}

/** Validate the frozen response schema of the single endpoint; anything else is refused. */
function validateResponse(json, expected) {
  if (!isPlainObject(json)) return refuse("request-certificate", REASONS.CERTIFICATE_RESPONSE_INVALID);
  const keys = Object.keys(json);
  if (keys.length !== CERTIFICATE_RESPONSE_FIELDS.length) {
    return refuse("request-certificate", REASONS.CERTIFICATE_RESPONSE_INVALID);
  }
  for (const field of CERTIFICATE_RESPONSE_FIELDS) {
    if (!Object.hasOwn(json, field)) return refuse("request-certificate", REASONS.CERTIFICATE_RESPONSE_INVALID);
  }
  if (json.authenticated !== false) return refuse("request-certificate", REASONS.CERTIFICATE_RESPONSE_INVALID);
  if (json.notice !== CERTIFICATE_NOTICE) return refuse("request-certificate", REASONS.CERTIFICATE_RESPONSE_INVALID);
  if (typeof json.certificate !== "string" || json.certificate.length === 0) {
    return refuse("request-certificate", REASONS.CERTIFICATE_RESPONSE_INVALID);
  }
  if (typeof json.kid !== "string" || !KID_PATTERN.test(json.kid)) {
    return refuse("request-certificate", REASONS.CERTIFICATE_RESPONSE_INVALID);
  }
  if (typeof json.issuer !== "string" || json.issuer.length === 0) {
    return refuse("request-certificate", REASONS.CERTIFICATE_RESPONSE_INVALID);
  }
  if (json.origin !== expected.origin || json.action !== expected.action) {
    return refuse("request-certificate", REASONS.CERTIFICATE_RESPONSE_INVALID);
  }
  if (json.session_key !== expected.x) return refuse("request-certificate", REASONS.CERTIFICATE_RESPONSE_INVALID);
  if (instantMs(json.exp) === null) return refuse("request-certificate", REASONS.CERTIFICATE_RESPONSE_INVALID);
  return Object.freeze({
    ok: true,
    certificate: json.certificate,
    kid: json.kid,
    issuer: json.issuer,
    origin: json.origin,
    action: json.action,
    exp: json.exp,
    session_key: json.session_key,
    authenticated: false,
    notice: CERTIFICATE_NOTICE,
  });
}

/**
 * The session-certificate client for the **single** endpoint of `[P8]`. It sends the exported
 * public key JWK only (never a private key), issues one POST with `redirect: "manual"`, and
 * accepts only the frozen response schema with `authenticated: false` and the `[L20]` notice.
 * @param {{endpoint: string, fetchImpl?: Function, origin: string, action: string}} options
 */
export function createSessionCertificateClient(options = {}) {
  const settings = isPlainObject(options) ? options : {};
  const fetchImpl = typeof settings.fetchImpl === "function" ? settings.fetchImpl : globalThis.fetch;
  const origin = settings.origin;
  const action = settings.action;
  const requests = [];

  return {
    endpoint: settings.endpoint,
    requests,
    /**
     * Request one short-lived, narrowly scoped session certificate for the session public key.
     * @param {{sessionPublicKey: unknown}} params the public JWK only
     */
    async requestCertificate(params) {
      try {
        const url = endpointUrlOf(settings.endpoint);
        if (url === null) return refuse("request-certificate", REASONS.CERTIFICATE_ENDPOINT_INVALID);
        const body = isPlainObject(params) ? params : {};
        const x = publicKeyXOf(body.sessionPublicKey);
        if (x === null) return refuse("request-certificate", REASONS.SESSION_KEY_INVALID);
        if (!isSafeValue(origin) || !isSafeValue(action)) {
          return refuse("request-certificate", REASONS.MALFORMED_INPUT);
        }
        const payload = Object.freeze({
          session_public_key: Object.freeze({ kty: "OKP", crv: "Ed25519", x }),
          origin,
          action,
        });
        requests.push(payload);
        let response;
        try {
          response = await fetchImpl(url, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
            redirect: "manual",
          });
        } catch {
          return refuse("request-certificate", REASONS.CERTIFICATE_RESPONSE_INVALID);
        }
        if (!response || response.status !== 200) {
          return refuse("request-certificate", REASONS.CERTIFICATE_RESPONSE_INVALID);
        }
        let json;
        try {
          json = await response.json();
        } catch {
          return refuse("request-certificate", REASONS.CERTIFICATE_RESPONSE_INVALID);
        }
        return validateResponse(json, { x, origin, action });
      } catch {
        return refuse("request-certificate", REASONS.ADAPTER_ERROR);
      }
    },
  };
}
