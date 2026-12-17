// core/crypto/trust-model.js — the crypto trust model of T-012 (spec S3), frozen before any
// authorization code exists (plan.md T-012, `docs/contracts.md` §5).
// TYPE DECLARATIONS AND FROZEN CONSTANTS ONLY: no mechanism is implemented here. No verification,
// signing, pinning or chain code lives in this file; T-013 (attenuation and chain verification),
// T-014/T-018 (revocation and its signed list) and T-028 (key lifecycle) implement the model
// against these names. Every value below is quoted in `docs/contracts.md` §5.

/**
 * Tolerated clock skew, in seconds, applied across the whole trust model: `nbf`, `exp`, the
 * revocation list's `ttl`/`next_update` and `not_before`/`not_after` of a published issuer key
 * (CRY-05, inherits REV-05). A token is accepted inside the skew and refused outside it.
 * @type {number}
 */
export const CLOCK_SKEW_SECONDS = Object.freeze(120);

/**
 * Path of the issuing origin's key document, on the issuing origin itself and never on a third
 * party's (CRY-01). Served statically over HTTPS with CORS, like the revocation list.
 * @type {string}
 */
export const WELL_KNOWN_KEY_DOCUMENT_PATH = Object.freeze("/.well-known/agent-sovereignty-keys.json");

/**
 * Path of the issuing origin's signed revocation list (REV-07). The same issuer key that roots
 * the delegation chain signs it, resolved by `kid`.
 * @type {string}
 */
export const WELL_KNOWN_REVOCATION_LIST_PATH = Object.freeze(
  "/.well-known/agent-sovereignty-revocation.json",
);

/**
 * The one accepted `kid` form: `agent-sovereignty-<yyyy>-<mm>-<first 8 lowercase hex digits of
 * the SHA-256 of the raw 32-byte Ed25519 public key>`. Derived from key material, never from a
 * subject, a label value or any other low-entropy input.
 * @type {RegExp}
 */
export const KID_PATTERN = Object.freeze(/^agent-sovereignty-\d{4}-\d{2}-[0-9a-f]{8}$/);

/** The one issuer-key algorithm (RFC 8032); no in-house primitive is permitted (`[CONST §2.VII]`). */
export const ISSUER_KEY_ALGORITHM = Object.freeze("Ed25519");

/** The one token format of P0, adopted by D-T009-2 under `[P6]`; S-x forbids a second format. */
export const TOKEN_FORMAT = Object.freeze("biscuit");

/** The decision that fixes the token format; the Ed25519 statement chain is documented fallback only. */
export const TOKEN_FORMAT_DECISION = Object.freeze("D-T009-2");

/** Signature encoding used by the key document and the revocation list. */
export const SIGNATURE_ENCODING = Object.freeze("base64url-unpadded");

/**
 * The fixed attenuation hop of the A→B→C path (CRY-02, CRY-03): B attenuates A's authorization
 * for C exactly once. Chain validation replays that one hop and checks that it narrows (INV-8).
 * @type {number}
 */
export const FIXED_ATTENUATION_HOPS = Object.freeze(1);

/**
 * Top-level fields of the key document at `WELL_KNOWN_KEY_DOCUMENT_PATH`, frozen here (CRY-01).
 * `issuer` is the canonical issuing origin and must equal the origin the document was fetched
 * from; `serial` is monotonic (a document with an older `serial` than the last accepted is
 * refused); `keys` carries one entry per valid `kid`, overlapping during a rotation (CRY-09);
 * `signature` is the Ed25519 signature over the RFC 8785 canonical serialisation of the document
 * without `signature`, made by the newest listed key.
 * @type {readonly string[]}
 */
export const KEY_DOCUMENT_FIELDS = Object.freeze(["issuer", "serial", "keys", "signature"]);

/**
 * Fields of one entry of `keys[]`. `public_key_jwk` is an RFC 8037 OKP JWK:
 * `{kty: "OKP", crv: "Ed25519", x: <base64url-unpadded 32-byte raw public key>}`.
 * @type {readonly string[]}
 */
export const KEY_ENTRY_FIELDS = Object.freeze([
  "kid",
  "alg",
  "public_key_jwk",
  "not_before",
  "not_after",
]);

/**
 * Fields of the signed revocation list at `WELL_KNOWN_REVOCATION_LIST_PATH` (REV-07), the same
 * names `RevocationList` in core/contracts.js carries.
 * @type {readonly string[]}
 */
export const REVOCATION_LIST_FIELDS = Object.freeze([
  "issuer",
  "kid",
  "serial",
  "issued_at",
  "next_update",
  "ttl",
  "entries",
  "signature",
]);

/**
 * Claims every authorization must carry, and the one optional claim (CRY-04, CRY-05, CRY-06):
 * `origin` (recipient origin), `action`, `purpose`, `exp` (required), `nbf` (optional),
 * `jti` (per-invocation nonce bound to `requestDigest`) and `kid` (the issuer key that roots the
 * chain). Ambient facts — origin, action, purpose — are supplied by the authorizer, never by the
 * token holder (CRY-02).
 * @type {readonly string[]}
 */
export const REQUIRED_AUTHORIZATION_CLAIMS = Object.freeze([
  "kid",
  "origin",
  "action",
  "purpose",
  "exp",
  "jti",
  "requestDigest",
]);

/** The optional authorization claim: not-before, checked with `CLOCK_SKEW_SECONDS` (CRY-05). */
export const OPTIONAL_AUTHORIZATION_CLAIMS = Object.freeze(["nbf"]);

/**
 * Pinning states of the issuer root public key for one issuing origin (CRY-01).
 * `unpinned` — never seen this origin, so the first fetch pins on trust-on-first-use and the
 * `[L14]` limit is recorded with the pin; `pinned` — the stored key matches `kid`; `refused` —
 * the published key differs from the pinned key and the owner has not re-pinned (`key-changed`).
 * @type {readonly string[]}
 */
export const PINNING_STATES = Object.freeze(["unpinned", "pinned", "refused"]);

/**
 * Reason-code names this trust model reserves. The refusal codes are distinct from each other
 * and from the mediation reason codes; revocation-list failure codes (rollback, staleness,
 * missing `ttl`, unreachable, list signature) are owned by REV-07/REV-08 and T-018.
 * `first-use-pinned` is not a refusal: it is the record that the pin was taken on first use
 * under the `[L14]` limit.
 * @type {readonly string[]}
 */
export const TRUST_MODEL_REASON_CODES = Object.freeze([
  "first-use-pinned",
  "key-changed",
  "key-document-invalid",
  "signature-invalid",
  "chain-invalid",
  "revoked",
  "status-unknown",
  "origin-mismatch",
  "action-mismatch",
  "purpose-mismatch",
  "expired",
  "not-yet-valid",
  "nonce-replayed",
]);

/**
 * What a verifier keeps about one issuing origin: the pin state, the pinned keys by `kid`, and
 * the last key-document `serial`. Nothing here is key material; the pin holds public keys only.
 * @typedef {Object} IssuerPin
 * @property {string} origin Canonical issuing origin the document was fetched from.
 * @property {"unpinned" | "pinned" | "refused"} state One of `PINNING_STATES`.
 * @property {Readonly<Record<string, Ed25519PublicJwk>>} keys Pinned public keys, keyed by `kid`.
 * @property {number} serial Monotonic `serial` of the last accepted key document.
 */

/**
 * An RFC 8037 OKP JWK for an Ed25519 public key: public key material only, never a private key
 * (CRY-07 forbids private key material in any published artefact).
 * @typedef {Object} Ed25519PublicJwk
 * @property {"OKP"} kty
 * @property {"Ed25519"} crv
 * @property {string} x base64url-unpadded 32-byte raw public key.
 */

/**
 * One entry of the key document's `keys[]` (fields frozen in `KEY_ENTRY_FIELDS`).
 * @typedef {Object} IssuerKeyEntry
 * @property {string} kid Must match `KID_PATTERN`.
 * @property {"Ed25519"} alg Fixed by `ISSUER_KEY_ALGORITHM`.
 * @property {Ed25519PublicJwk} public_key_jwk
 * @property {string} not_before ISO 8601 instant, inclusive, checked with `CLOCK_SKEW_SECONDS`.
 * @property {string} not_after ISO 8601 instant, inclusive, checked with `CLOCK_SKEW_SECONDS`.
 */

/**
 * The key document published at `WELL_KNOWN_KEY_DOCUMENT_PATH` on the issuing origin (CRY-01).
 * @typedef {Object} KeyDocument
 * @property {string} issuer Canonical issuing origin; must equal the fetch origin.
 * @property {number} serial Monotonic; an older `serial` than the last accepted is refused.
 * @property {readonly IssuerKeyEntry[]} keys Valid `kid`s; overlapping during a rotation.
 * @property {string} signature Ed25519 over the RFC 8785 canonical form without `signature`.
 */

/**
 * The binding of one authorization (CRY-04, CRY-05, CRY-06). Missing `exp` is a refusal, never
 * an unbounded token; `jti` is bound to `requestDigest` and never accepted with a different one.
 * @typedef {Object} AuthorizationBinding
 * @property {string} kid Issuer key that roots the chain.
 * @property {string} origin Recipient origin; a token for another origin is refused.
 * @property {string} action Action the authorization names.
 * @property {string} purpose Purpose the authorization names.
 * @property {string} exp ISO 8601 instant, required.
 * @property {string} [nbf] ISO 8601 instant, optional.
 * @property {string} jti Per-invocation nonce.
 * @property {string} requestDigest Digest of the request the nonce is bound to.
 */
