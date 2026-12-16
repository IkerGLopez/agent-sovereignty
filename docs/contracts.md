# Contracts and invariants — security core (T-006)

Status: **frozen 2026-12-16** at gate G1 (plan.md §6.7.1). These contracts precede their
mechanisms: no core implementation exists yet, and no core implementation task may start before
the threat model (T-005) and this contract freeze. Contract types live in `core/contracts.js`
(type declarations and frozen constants only, no implementation). A later change to a contract or
an invariant requires a recorded decision; the mechanisms of Phase 1 are written to satisfy these
rows.

Sources: plan.md §6.4.5 (contracts and invariants, verbatim), §6.2.1–6.2.9 (requirement families),
§6.6.3 (guarantees), the T-005 threat model (`docs/threat-model.md`).

## 1. Core contracts

| Contract | Signature (names, not committed code) | Invariants |
| --- | --- | --- |
| `Label` | `join(a, b)`, `meet(a, b)`, `labelOf(value, fieldName)` | `INV-1` associative, commutative, idempotent; `INV-2` a derived label is ≥ the join of its contributors |
| `PolicyDecision` | `allow \| deny \| redact \| require_consent \| require_proof` + a reason code + labels involved (names) | `INV-3` exactly one of the five, never `undefined`; `INV-4` deny by default |
| `MediationRequest` | `{operation, destinationOrigin, labels, action, purpose, intentId, payloadRef}` | `INV-5` every request is attributable to an intent (`MED-06`); no label value is carried in the request record |
| `MediationResult` | `mediate(policy, request, context) -> {decision, reasonCode, labelsInvolved, intentId}` | `INV-6` pure, total, synchronous, deterministic; unparsable input → `deny`; `INV-7` the result is independent of whether a receipt can be signed (`RCP-01`) |
| `Capability` | `attenuate(authorization, narrowing) -> authorization \| refusal`, `verifyChain(authorization, rootKey) -> ok \| refusal`, `status(authorization, list, now) -> active \| revoked \| unknown` | `INV-8` the result permits ⊆ input permits; widening is impossible, not merely refused politely; `INV-9` chain validity and status are separate results (`REV-01`); `INV-10` `unknown` or stale status evaluates as refusal |
| `Receipt` | `record(result) -> auditRecord` (synchronous); `sign(record, key) -> Promise<signedReceipt>`; `verify(signedReceipt, publicKey) -> boolean` | `INV-11` canonical bytes; independent of the evaluator; never contains a protected value, free text or a low-entropy digest; `INV-12` a failed signature marks the record unsigned and leaves the decision enforced |
| Observability | `record(event, labels) -> sanitisedRecord` | `INV-13` output contains label names only |
| Adapter hook | `install(runtimeEngine, policySource, core)` | `INV-14` idempotent; leaves runtime module bytes unchanged on the default path (`[D3]`, conditional on T-004); attaches only to the reachable instance surface and `window.fetch` |
| Consent hook | `engine.onConsent(req) -> Promise<boolean>`, `engine.onActionConfirm(req) -> Promise<boolean>`, `engine.onLinkRequired(req) -> Promise<boolean>` | `INV-15` set after `mountApp`; every `write` and `irreversible` action confirmed; `INV-16` an unset or throwing hook refuses, overriding the runtime's falsy-return-allows default (`[O3]`); `INV-17` a decline releases the remote budget (`[O9]`) |
| MCP validator | `validateAuthorization(authorization, requestDigest, publicKey, now, list, seenNonces) -> ok \| refusal`, plus `admitWrite(capability, requestDigest, store, operation)` | `INV-18` independent implementation; fail-closed; `INV-19` no trust in client state; `INV-20` a read nonce is refused inside the validity window when the cache survived (`CRY-06`); `INV-24` a write is admitted only once per capability nonce bound to the request digest, or when the operation is idempotent by construction and keyed by the capability identifier, otherwise `deny` (`REV-09`); `INV-25` a receipt is never accepted as an authorization, a capability or a nonce (`RCP-08`) |
| Budget gate | `reserveBudget(requestDigest, worstCaseCost, budget) -> reservation \| refusal`; `reconcile(reservation, reportedUsage) -> released` — implemented in the inference proxy on the one D1 binding of `[D7]` | `INV-27` the check and the reservation are **atomic and precede the provider call**, so two concurrent requests cannot both pass on a stale counter; an unreadable or unwritable counter refuses the call (fail-closed, no provider call is attempted); the reservation equals the **maximum cost of that request** — the worst-case token price of the maximum admitted input plus the output cap — not a flat count of calls, and is released or reconciled against the provider's reported usage (`NFR-13`) |
| KeyLifecycle | `generateSessionKey() -> CryptoKey` (`extractable: false`); `issueSessionCertificate(sessionPublicKey, origin, action, exp)`; `signRevocationList(entries, issuerKey, kid, serial, issuedAt, nextUpdate, ttl)`; `verifyRevocationList(doc, pinnedKeys, lastSerial, now)` | `INV-21` the session private key is non-extractable and never serialised; `INV-22` no private key material in any repository, build or published artifact; `INV-23` the revocation list verifies over RFC 8785 canonical bytes against the pinned issuer key with a monotonic `serial` (`REV-07`, `REV-08`); **`INV-26` a session certificate authenticates a key and confers no permission — every protected operation still requires its own policy decision and its own explicit grant, and a freshly certified session with no grant is denied on every protected operation (`CRY-10`)** |

## 2. The frozen invariant set (INV-1…INV-27)

| Invariant | Statement | Contract | Requirement behind it |
| --- | --- | --- | --- |
| `INV-1` | `join` is associative, commutative and idempotent | `Label` | CORE-02 |
| `INV-2` | A derived label is ≥ the join of its contributors | `Label` | CORE-02 |
| `INV-3` | Exactly one of the five decisions, never `undefined` | `PolicyDecision` | CORE-01 |
| `INV-4` | Deny by default | `PolicyDecision` | CORE-09, SEC-04 |
| `INV-5` | Every request is attributable to an intent (`MED-06`); no label value is carried in the request record | `MediationRequest` | MED-06 |
| `INV-6` | `mediate()` is pure, total, synchronous and deterministic; unparsable input → `deny` | `MediationResult` | CORE-03 |
| `INV-7` | The result is independent of whether a receipt can be signed (`RCP-01`) | `MediationResult` | RCP-01 |
| `INV-8` | The result permits ⊆ input permits; widening is impossible, not merely refused politely | `Capability` | CORE-04, CRY-02 |
| `INV-9` | Chain validity and status are separate results (`REV-01`) | `Capability` | REV-01 |
| `INV-10` | `unknown` or stale status evaluates as refusal | `Capability` | REV-04, REV-06 |
| `INV-11` | Receipt canonical bytes; independent of the evaluator; never contains a protected value, free text or a low-entropy digest | `Receipt` | CORE-06, SEC-10, RCP-02…RCP-05 |
| `INV-12` | A failed signature marks the record unsigned and leaves the decision enforced | `Receipt` | RCP-06 |
| `INV-13` | Observability output contains label names only | Observability | CORE-07, SEC-09 |
| `INV-14` | The adapter hook is idempotent and leaves runtime module bytes unchanged on the default path (`[D3]`, conditional on T-004); attaches only to the reachable instance surface and `window.fetch` | Adapter hook | MED-01, MED-02 |
| `INV-15` | Consent hooks set after `mountApp`; every `write` and `irreversible` action confirmed | Consent hook | MED-03, MED-04, SEC-12 |
| `INV-16` | An unset or throwing hook refuses, overriding the runtime's falsy-return-allows default (`[O3]`) | Consent hook | MED-04 |
| `INV-17` | A decline releases the remote budget (`[O9]`) | Consent hook | MED-04 |
| `INV-18` | MCP validator is an independent implementation and fails closed | MCP validator | NFR/MCP |
| `INV-19` | No trust in client state | MCP validator | MCP-01 |
| `INV-20` | A read nonce is refused inside the validity window when the cache survived (`CRY-06`) | MCP validator | CRY-06 |
| `INV-21` | The session private key is non-extractable and never serialised | `KeyLifecycle` | CRY-07 |
| `INV-22` | No private key material in any repository, build or published artifact | `KeyLifecycle` | CRY-07 |
| `INV-23` | The revocation list verifies over RFC 8785 canonical bytes against the pinned issuer key with a monotonic `serial` (`REV-07`, `REV-08`) | `KeyLifecycle` | REV-07, REV-08 |
| `INV-24` | A write is admitted only once per capability nonce bound to the request digest, or when the operation is idempotent by construction and keyed by the capability identifier, otherwise `deny` (`REV-09`) | MCP validator | REV-09, RCP-08 |
| `INV-25` | A receipt is never accepted as an authorization, a capability or a nonce (`RCP-08`) | MCP validator | RCP-08 |
| `INV-26` | A session certificate authenticates a key and confers no permission — every protected operation still requires its own policy decision and its own explicit grant, and a freshly certified session with no grant is denied on every protected operation (`CRY-10`) | `KeyLifecycle` | CRY-10 |
| `INV-27` | The budget check and the reservation are atomic and precede the provider call; an unreadable or unwritable counter refuses the call (fail-closed, no provider call attempted); the reservation equals the maximum cost of that request (worst-case token price of the maximum admitted input plus the output cap), not a flat count of calls, and is released or reconciled against the provider's reported usage (`NFR-13`) | Budget gate | NFR-13 |

## 3. Contract type files

`core/contracts.js` holds the frozen contract types as JSDoc typedefs and the frozen constant
lists (`DECISIONS`, `CONTRACT_INVARIANTS`, `INVARIANTS`). It contains **no mechanism**: no
`mediate()`, no crypto call, no policy logic. Phase 1 tasks (T-010 onward) add the modules that
satisfy these contracts (`core/labels`, `core/policy`, `core/crypto`, `core/attenuation`,
`core/revocation`, `core/receipts`, `core/vault`, `core/observability`).

## 4. Notes bound to these contracts

- `[L16]`/`[L21]` bound the MCP validator: without a durable replay store, only writes idempotent
  by construction and keyed by the capability identifier are admitted; reads tolerate
  expiry-bounded replay.
- `[L20]` bounds `INV-26`: the certificate binds a session key to the publisher root for one
  origin and one action within a short expiry and proves nothing about who is behind the browser.
- `[L8]`/`[L15]` bound `INV-9`/`INV-10`: revocation fails closed with an availability cost; a
  disconnected verifier cannot learn of a revocation it never sees.
- `[L9]`/`[L17]` bound the Ed25519 contracts (`Receipt`, `KeyLifecycle`): T-003 evidence shows
  Chrome 159 and Firefox 152 pass the WebCrypto probe; other browsers are not guaranteed.
- `INV-14` is conditional on `[D3]` and the T-004 PoC result: the default path edits no runtime
  module (`docs/evidence/T-004-mediation-poc.md`, checksum diff empty), and the write-confirmation
  surface observed to work is `engine.actions.execute` (ladder step (a)).

## 5. Trust model — root of authority, key pinning, chain validation, binding, expiry, nonce/replay (T-012)

Status: **written before any authorization code exists** (plan.md T-012, requirement family `CRY-01`…`CRY-06`).
The contract names and frozen constants live in `core/crypto/trust-model.js` (JSDoc typedefs and
frozen constants only, no mechanism). Nothing in this section verifies, signs, pins or replays
anything: **T-013** implements attenuation and offline chain verification, **T-014**/**T-018**
revocation and its signed list, **T-028** the key lifecycle, **T-019** the write gate.

### 5.1 Root of authority (`CRY-01`)

The root of authority is the **issuing origin's Ed25519 key pair** (RFC 8032). Its public key is
published by that origin as a static document on its own origin, over HTTPS with CORS, and the
verifier **pins** it. The document path and field names are chosen and **frozen here**:

| Item | Frozen value |
| --- | --- |
| Key document path | `/.well-known/agent-sovereignty-keys.json` on the issuing origin (`WELL_KNOWN_KEY_DOCUMENT_PATH`) |
| Document fields | `issuer`, `serial`, `keys[]`, `signature` (`KEY_DOCUMENT_FIELDS`) |
| `issuer` | Canonical issuing origin; must equal the origin the document was fetched from |
| `serial` | Monotonic integer; a document whose `serial` is older than the last accepted one is refused |
| `keys[]` entry fields | `kid`, `alg`, `public_key_jwk`, `not_before`, `not_after` (`KEY_ENTRY_FIELDS`) |
| `alg` | `Ed25519` only; no in-house primitive (`[CONST §2.VII]`) |
| `public_key_jwk` | RFC 8037 OKP JWK `{kty: "OKP", crv: "Ed25519", x: "<base64url-unpadded 32-byte raw public key>"}` |
| `signature` | Ed25519 over the RFC 8785 canonical serialisation of the document without `signature`, by the newest listed key |
| `kid` naming scheme | `agent-sovereignty-<yyyy>-<mm>-<first 8 lowercase hex digits of the SHA-256 of the raw 32-byte public key>`, pattern `KID_PATTERN` — derived from key material only, never from a subject, a label value or another low-entropy input |
| Revocation list path | `/.well-known/agent-sovereignty-revocation.json` on the issuing origin (`WELL_KNOWN_REVOCATION_LIST_PATH`, `REV-07`) |

**The same issuer key** that roots the delegation chain signs the revocation list (`REV-07`), so
authenticity of the list derives from the chain the verifier already trusts and no second trust
anchor is introduced. The verifier consults the key document and the revocation list of the
issuer of the capability's root key only, never a third party's.

**`[P7]` backend rule, as recorded in D-T009-2:** the backend **pins the root public key and never
takes it from the request**. The T-009 spike endpoint took the public key from the request; that
shape is not carried into this model — a caller-supplied key is never a trust anchor.

### 5.2 Key pinning and the trust-on-first-use limit (`CRY-01`)

For one issuing origin the verifier keeps an `IssuerPin`: a pin state, the pinned public keys by
`kid`, and the last accepted key-document `serial`. The three states are frozen as
`PINNING_STATES`:

| State | Meaning |
| --- | --- |
| `unpinned` | The verifier has never seen this origin. The first fetch pins the published key and records the result as `first-use-pinned` |
| `pinned` | The published key resolves by `kid` to a key already pinned for this origin |
| `refused` | The published key differs from the pinned key and the owner has not re-pinned: refusal with the distinct reason code `key-changed` |

**Only a `kid` rotation is an accepted change** (`CRY-01`, `CRY-09`): the document lists the old and
the new key with overlapping `not_before`/`not_after` validity, the verifier resolves the key by
`kid`, and a retired `kid` verifies nothing newly issued. A different key under a new or unchanged
`kid` is refused until the owner re-pins — the verifier never silently adopts a changed key.

**`[L14]` — the first-use limit, stated next to the claim:** the issuing origin's public key is
pinned **on first use** from the `.well-known` document; a verifier that has never seen the origin
**cannot distinguish the real key from an attacker's on that first fetch**. Pinning protects every
fetch after the first, not the first one. `UT-CRY-01` asserts that a verifier which has never seen
the origin **records** this limit; no text may present pinning as authenticating the first fetch.

### 5.3 Chain validation, attenuation and the token format (`CRY-02`, `CRY-03`)

**Chain validation is offline** (`CRY-03`): the verifier replays the authorization to the pinned
root key of `kid` with no network call and checks that **every hop narrows**. A chain that verifies
offline is accepted; a hop that widens is refused (`chain-invalid`); re-ordering or dropping a hop
breaks verification. Each hop narrows (`INV-8`): the result permits a subset of the input permits,
widening is impossible and not merely refused politely.

The A→B→C path has **one fixed attenuation hop** (`CRY-02`): B attenuates A's authorization for C
exactly once (`FIXED_ATTENUATION_HOPS = 1`). The holder never supplies the ambient facts for
audience, action and purpose — the authorizer supplies them (`CRY-02`), which is why a widening
request cannot be laundered through caller-supplied context.

**Format: Biscuit** per **D-T009-2** (`TOKEN_FORMAT = "biscuit"`, `@biscuit-auth/biscuit-wasm`
0.6.0). **No dual-format adapter (S-x)**: there is one token format in P0. The minimal
Ed25519-signed statement chain is **documented only**, as the fallback that was not taken; no code
path selects between two formats. `CRY-10`/`INV-26` (a session certificate confers no permission)
and `PT-ATT-01…03` apply to the Biscuit format unchanged.

### 5.4 Binding to origin, action and purpose (`CRY-04`)

Every authorization is bound to the **recipient origin**, the **action** and the **purpose**
(`REQUIRED_AUTHORIZATION_CLAIMS`: `kid`, `origin`, `action`, `purpose`, `exp`, `jti`,
`requestDigest`). A token issued for origin C and action `quote` is refused at origin B
(`origin-mismatch`) or for action `book` (`action-mismatch`); a purpose mismatch is refused with
`purpose-mismatch`. Each mismatch has its own reason code and the three are never collapsed into a
single generic refusal. SD-JWT's `cnf`/`aud`+`nonce` is a design reference only.

### 5.5 Expiry and clock skew (`CRY-05`)

`exp` is **required** on every authorization — a token without `exp` is refused, never unbounded —
and `nbf` is optional (`OPTIONAL_AUTHORIZATION_CLAIMS`). The clock-skew tolerance is
**`CLOCK_SKEW_SECONDS = 120`** and it applies across the **whole trust model**: `exp` and `nbf` of an
authorization, the revocation list's `ttl`/`next_update`, and `not_before`/`not_after` of a
published issuer key. This inherits `REV-05`. Expired tokens are refused with `expired`, tokens
before `nbf` with `not-yet-valid`; a boundary case **inside** the declared skew is accepted and one
**outside** it is refused. A disconnected verifier is bounded by expiry (`[L8]`).

### 5.6 Nonce and replay (`CRY-06`)

Every authorization carries a per-invocation nonce (`jti`) **bound to the request digest**: a nonce
replayed with a different request digest is refused. A replayed nonce inside the validity window is
refused with `nonce-replayed` when the seen-nonce cache survived.

**Reads are best-effort and bounded by expiry.** The seen-nonce cache lives in module scope in the
stateless serverless function and is lost on cold start, so read replay protection there is
best-effort and the risk window is the validity window (`INV-20`). **`[L16]`, stated next to the
claim:** a stateless function cannot prevent replay inside the validity window without a durable
store or an idempotent operation, so expiry is the outer bound of the risk; the test asserts this
documented behaviour, not a stronger claim.

**Writes are T-019's gate, not this section's.** A write does not tolerate that window: `REV-09`
admits a write only when the operation is idempotent by construction and keyed by the capability
identifier (S-k: no durable replay store, a database is out of scope by `[CONST §1]`), binds the
single-use nonce to the request digest, and denies every other write (`[L21]`, `INV-24`). A receipt
is never accepted as an authorization, a capability or a nonce (`INV-25`).

### 5.7 Reserved reason codes

`TRUST_MODEL_REASON_CODES` freezes the names this model reserves: `first-use-pinned` (a record, not
a refusal), `key-changed`, `key-document-invalid`, `signature-invalid`, `chain-invalid`, `revoked`,
`status-unknown`, `origin-mismatch`, `action-mismatch`, `purpose-mismatch`, `expired`,
`not-yet-valid`, `nonce-replayed`. Revocation-list failure codes (rollback, staleness, missing
`ttl`, unreachable, list signature) belong to `REV-07`/`REV-08` and T-018 and are frozen there.

### 5.8 Limits bound to these guarantees

- **`[L14]`** — trust-on-first-use key pinning: the first fetch of an issuing origin's key cannot be
authenticated (see §5.2).
- **`[L16]`** — expiry-bounded read replay in a stateless function; writes require the `REV-09` gate
(see §5.6).
- **`[L9]`/`[L17]`** — Ed25519 support in WebCrypto is not universal across browsers, so these
guarantees hold for the one supported primary browser (Chrome 159 and Firefox 152 pass the T-003
probe, `docs/evidence/T-003-ed25519-webcrypto.md`) and other browsers degrade gracefully and are
not guaranteed. A verifier in Node or in the MCP backend is not affected by this limit.
- **`[L8]`** — a disconnected verifier cannot learn of a revocation it never sees and is bounded by
  expiry.

### 5.9 Tests specified by this model

Both are **specified, not yet implemented**: this task writes the model; the tests land with the
mechanisms of T-013 and T-014.

| Test | Requirement | What it asserts | Expected outcome | Status |
| --- | --- | --- | --- | --- |
| `UT-CRY-01` | `CRY-01` | "First fetch pins the key; a different key afterwards produces `deny` with a distinct reason code; a verifier that has never seen the origin records the first-use limit" | First fetch moves the origin from `unpinned` to `pinned` and records `first-use-pinned`; a different published key afterwards yields `deny` with `key-changed` (distinct from every other reason code); the record of the first-use limit (`[L14]`) is present | specified, not yet implemented |
| `UT-CRY-05` | `CRY-05` | "Expired or not-yet-valid tokens are refused; boundary cases follow the declared skew" | A token past `exp` by more than `CLOCK_SKEW_SECONDS` is refused with `expired`, one before `nbf` by more than the skew with `not-yet-valid`; the boundary inside the 120 s skew is accepted and the boundary outside it is refused | specified, not yet implemented |
