# T-012 evidence — crypto trust model formalisation (`CRY-01`…`CRY-06`)

Date: 2026-12-16. Task: plan T-012 (spec S3 of `odd/tasks/phase1.md`), "Crypto trust model
formalisation: root of authority, `.well-known` key pinning with the TOFU limit, chain validation,
binding to origin/action/purpose, expiry, nonce/replay — written before any authorization code".
Branch: `feat/phase1-security-core`.

**No authorization code exists.** This task wrote documentation and one contract-only module: no
verification, signing, pinning, nonce or chain code, no dependency added, no other file touched.
`core/crypto/trust-model.js` holds JSDoc typedefs and frozen constants only.

## Files written

| File | Content |
| --- | --- |
| `docs/contracts.md` §5 | New section `## 5. Trust model — root of authority, key pinning, chain validation, binding, expiry, nonce/replay (T-012)`: §5.1 root of authority and the frozen key-document path/fields and `kid` scheme; §5.2 pinning states and the `[L14]` first-use limit; §5.3 offline chain validation, `INV-8`, the one fixed A→B→C hop, Biscuit per D-T009-2 and no dual-format adapter (S-x); §5.4 binding to origin/action/purpose; §5.5 `exp`/`nbf` and `CLOCK_SKEW_SECONDS = 120`; §5.6 nonce bound to the request digest, reads best-effort under `[L16]`, writes left to T-019; §5.7 reserved reason codes; §5.8 limits `[L14]`, `[L16]`, `[L9]`/`[L17]`, `[L8]`; §5.9 the two specified tests |
| `core/crypto/trust-model.js` | Contract-only module: JSDoc typedefs (`IssuerPin`, `Ed25519PublicJwk`, `IssuerKeyEntry`, `KeyDocument`, `AuthorizationBinding`) and frozen constants, no function with behaviour |
| `docs/decisions.md` `D-T012-1` | Decision entry recording the trust model as decided and stating that the `[P6]` decision package of the T-012 row is resolved by D-T009-2 |
| `docs/evidence/T-012-trust-model.md` | This file |

## Frozen constants declared (`core/crypto/trust-model.js`)

| Constant | Value |
| --- | --- |
| `CLOCK_SKEW_SECONDS` | `120` |
| `WELL_KNOWN_KEY_DOCUMENT_PATH` | `"/.well-known/agent-sovereignty-keys.json"` |
| `WELL_KNOWN_REVOCATION_LIST_PATH` | `"/.well-known/agent-sovereignty-revocation.json"` |
| `KID_PATTERN` | `/^agent-sovereignty-\d{4}-\d{2}-[0-9a-f]{8}$/` (frozen `RegExp`) |
| `ISSUER_KEY_ALGORITHM` | `"Ed25519"` |
| `TOKEN_FORMAT` | `"biscuit"` |
| `TOKEN_FORMAT_DECISION` | `"D-T009-2"` |
| `SIGNATURE_ENCODING` | `"base64url-unpadded"` |
| `FIXED_ATTENUATION_HOPS` | `1` |
| `KEY_DOCUMENT_FIELDS` | `["issuer", "serial", "keys", "signature"]` |
| `KEY_ENTRY_FIELDS` | `["kid", "alg", "public_key_jwk", "not_before", "not_after"]` |
| `REVOCATION_LIST_FIELDS` | `["issuer", "kid", "serial", "issued_at", "next_update", "ttl", "entries", "signature"]` |
| `REQUIRED_AUTHORIZATION_CLAIMS` | `["kid", "origin", "action", "purpose", "exp", "jti", "requestDigest"]` |
| `OPTIONAL_AUTHORIZATION_CLAIMS` | `["nbf"]` |
| `PINNING_STATES` | `["unpinned", "pinned", "refused"]` |
| `TRUST_MODEL_REASON_CODES` | `["first-use-pinned", "key-changed", "key-document-invalid", "signature-invalid", "chain-invalid", "revoked", "status-unknown", "origin-mismatch", "action-mismatch", "purpose-mismatch", "expired", "not-yet-valid", "nonce-replayed"]` |

Every constant is `Object.freeze`d; there is no `export function`.

## Well-known key document: chosen path and field names

Frozen in this task (they did not exist before): path `/.well-known/agent-sovereignty-keys.json` on
the issuing origin, fields `issuer`, `serial`, `keys[]`, `signature`, with `keys[]` entries
`kid`, `alg`, `public_key_jwk` (RFC 8037 OKP JWK `{kty:"OKP", crv:"Ed25519", x}`),
`not_before`, `not_after`. The revocation list keeps the path and fields `REV-07` already fixed.

## Verification

| Command | Exit code | Observed result |
| --- | --- | --- |
| `node --check core/crypto/trust-model.js` | `0` | no output (syntax clean) |
| `node -e 'import("./core/crypto/trust-model.js").then(m=>console.log(Object.keys(m).length, m.CLOCK_SKEW_SECONDS, m.WELL_KNOWN_KEY_DOCUMENT_PATH, m.KID_PATTERN.test("agent-sovereignty-2026-12-a1b2c3d4")))'` | `0` | `16 120 /.well-known/agent-sovereignty-keys.json true` — 16 exports, importable under Node v22.23.1 with `"type": "module"` |

No test was added: the task is documentation plus a constants-only module, so there is no behaviour
to drive test-first; `UT-CRY-01` and `UT-CRY-05` are **specified, not yet implemented** and land
with the mechanisms of T-013/T-014.

## Requirements and limits covered

| Id | Where |
| --- | --- |
| `CRY-01` | `docs/contracts.md` §5.1–5.2, `D-T012-1`, `WELL_KNOWN_KEY_DOCUMENT_PATH`, `KEY_DOCUMENT_FIELDS`, `KEY_ENTRY_FIELDS`, `KID_PATTERN`, `PINNING_STATES`, `TRUST_MODEL_REASON_CODES`, `UT-CRY-01` specified |
| `CRY-02` | `docs/contracts.md` §5.3, `FIXED_ATTENUATION_HOPS`, `TOKEN_FORMAT`, `TOKEN_FORMAT_DECISION`, `REQUIRED_AUTHORIZATION_CLAIMS` (ambient facts are the authorizer's) |
| `CRY-03` | `docs/contracts.md` §5.3 (`INV-8`, offline replay to the pinned root, `chain-invalid`) |
| `CRY-04` | `docs/contracts.md` §5.4, `REQUIRED_AUTHORIZATION_CLAIMS`, `origin-mismatch`/`action-mismatch`/`purpose-mismatch` |
| `CRY-05` | `docs/contracts.md` §5.5, `CLOCK_SKEW_SECONDS = 120`, `OPTIONAL_AUTHORIZATION_CLAIMS`, `UT-CRY-05` specified |
| `CRY-06` | `docs/contracts.md` §5.6, `jti` + `requestDigest`, `nonce-replayed`, writes left to T-019 |
| `REV-07` path/key | `docs/contracts.md` §5.1, `WELL_KNOWN_REVOCATION_LIST_PATH`, `REVOCATION_LIST_FIELDS` |
| `[L14]` | `docs/contracts.md` §5.2 and §5.8, next to the pinning claim |
| `[L16]` | `docs/contracts.md` §5.6 and §5.8, next to the read-replay claim |
| `[L9]`/`[L17]` | `docs/contracts.md` §5.8, next to the Ed25519 guarantees they bound |
| `[L8]` | `docs/contracts.md` §5.5 and §5.8 |
| `[P7]` backend rule | `docs/contracts.md` §5.1, as recorded in D-T009-2 (backend pins the root key, never takes it from the request) |
| `[P6]` package | Resolved by D-T009-2 (Biscuit), restated in `D-T012-1` |

## What is deliberately not here

No verification, signature, pinning, nonce or chain code (T-013 onward); no `S-x` dual-format
adapter (Biscuit is the one format); no write replay gate (T-019, `REV-09`); no revocation-list
failure codes (owned by `REV-07`/`REV-08`, T-014/T-018).
