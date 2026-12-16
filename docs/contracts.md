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
