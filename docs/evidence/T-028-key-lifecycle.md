# T-028 evidence — key lifecycle, spec S9

Date: 2026-12-16. Task: plan T-028 (`plan.md:1602`), spec **S9** of `odd/tasks/phase2.md`.
Branch: `feat/phase2-adapters` (T-021 at `625c8ed`, T-022 at `6bd695b`, T-023 at `a1ec7d8`, T-024 at
`1f8d014`, T-026 at `c1ef6bf`, T-027 at `9616f19` committed). No commit, no push, no dependency
added or modified (`[D5]`). No runtime module byte edited (`[D3]`): `vendor/runtime/**` and
`scenario/*/runtime/**` untouched (`git status --short -- vendor/runtime scenario/*/runtime` empty).

Clauses: **CRY-07** (`plan.md:415`), **CRY-08** (`:416`), **CRY-09** (`:418`), **CRY-10** (`:417`);
6.6.10 (`plan.md:1357`); contracts `docs/contracts.md` row `KeyLifecycle` (`INV-21`…`INV-23`,
`INV-26`) and `[L20]`; catalogue `UT-CRY-07` (`plan.md:1862`), `IT-CRY-08` (`:1863`),
`UT-CRY-09` (`:1864`), `IT-CRY-10` (`:1865`).

Owner decision **D-T028-1** binds the slice: the session certificate and the delegation token share
the **Biscuit** format (D-T009-2) and carry **independent purposes and independent validations**.

## What was built

### Session key and custody (`adapters/key-lifecycle/session.js`)

| Surface | Implementation |
| --- | --- |
| `generateSessionKey()` | WebCrypto `generateKey({name: "Ed25519"}, false, ["sign", "verify"])`. The private half has `extractable === false` and refuses every `exportKey` (`pkcs8`, `jwk`, `raw` → `InvalidAccessException`); it still signs. The public half exports as the frozen three-field RFC 8037 OKP JWK `{kty: "OKP", crv: "Ed25519", x}` (32 raw bytes, 43 base64url chars, no `d`), with `thumbprint = sha256(raw public key)` in `base64url-unpadded` |
| `createSessionKeyStore({indexedDB?})` | Custody as `CryptoKey`: memory channel by default, or an IndexedDB **structured clone** (`persist`/`load`). The stored record holds the two `CryptoKey` objects; bytes, strings, JWKs, PEM and plain objects are refused (`private-key-material-not-accepted`) and leave the custody unchanged. `clear()` is the session loss of CRY-09 |
| `installKeyStorageGuard({localStorage, sessionStorage, document, location, history})` | Refuses key material — a `CryptoKey`-shaped value, a tracked session's public key `x` or thumbprint, a PEM/`ed25519-private/` marker, a JWK with `d` — **before** the write reaches `setItem`, the cookie setter, `location.href`/`assign`/`replace` or `history.pushState`/`replaceState`. The receipt holds the channel, the key name, the reason code and the intent id only; a benign value passes through |

### Certificate with its own purpose and its own validation (`adapters/key-lifecycle/certificate.js`)

The authority block carries this module's own fact vocabulary:

```
certificate_purpose("session-certificate");
certificate_issuer("<issuing origin>");
certificate_kid("<kid of the publisher root key>");
certificate_session_key("<x of the session public key>");
certificate_origin("<the one origin>");
certificate_action("<the one action>");
certificate_id("<random identifier>");
certificate_issued_at("<ISO 8601>");
certificate_exp("<ISO 8601, at most CERTIFICATE_MAX_TTL_SECONDS = 900 s later>");
```

- `mintSessionCertificate` (the server side the T-035 endpoint deploys): refuses a lifetime of
  zero, negative or beyond 900 s (`certificate-lifetime-exceeded`).
- `verifySessionCertificate(certificate, {pinnedKeys, sessionPublicKey, origin, action, now})`:
  tries only the pinned publisher root **public** keys (the backend pins the root and never takes
  it from the request), requires exactly one block, requires the certificate purpose and every
  certificate fact, verifies `certificate_kid` equals the pinned `kid` that verified and that the
  `kid` is valid at `now` (retired / not-yet-valid / expired), binds the session public key, one
  origin and one action, and enforces `exp`/`issued_at` with `CLOCK_SKEW_SECONDS = 120` s.
  The result is frozen `{authenticates: "session-key-only", permission: null,
  confersPermission: false, purpose, binding}` — **no `decision`, no `permits`, no `grant`**.
- `readCertificateFacts(token, {rootKey})`: the facts of a verified certificate, refused
  `not-a-session-certificate` for any other purpose.
- `createSessionCertificateClient({endpoint})`: the **single** endpoint of `[P8]` —
  `POST <mcp peer origin>/api/session-certificate` (`SESSION_CERTIFICATE_ENDPOINT_PATH`) with
  `{session_public_key, origin, action}`, `redirect: "manual"`, the public JWK only (a `CryptoKey`
  or a JWK with `d` is refused before any fetch, `session-key-invalid`), and the frozen response
  schema `CERTIFICATE_RESPONSE_FIELDS = [certificate, kid, issuer, origin, action, exp,
  session_key, authenticated, notice]`. `authenticated` must be `false` and `notice` must be
  `CERTIFICATE_NOTICE` (`[L20]`); any other value, an extra field such as a grant, a non-200
  response, or any endpoint path other than the single one is refused
  (`certificate-response-invalid` / `certificate-endpoint-invalid`).

**Independence (D-T028-1).** Same format, two vocabularies, two validators: a delegation token is
refused here `not-a-session-certificate`, and a certificate is refused by
`adapters/delegation.verifyAuthorization` as `chain-invalid` (the authorization validator only
knows `capability_id`/`binding`/`grant`/`hop`/`narrowing`/`expires`). A token with a wrong purpose
or with a `grant(...)` fact mixed into the certificate facts is refused `not-a-session-certificate`.

### Root key registry (`adapters/key-lifecycle/registry.js`)

`deriveKid(publicKey, {year, month})` implements the frozen `kid` scheme
`agent-sovereignty-<yyyy>-<mm>-<first 8 lowercase hex of sha256(raw public key)>`; `pin` and
`recover` refuse a `kid` whose hash does not derive from the public key (`kid-invalid`). Pinned
entries hold **public keys only** with `notBefore`/`notAfter`, checked with the 120 s skew.
`rotate` pins the new `kid` while the previous stays valid until its `not_after` (overlapping
validity); `retire` ends one `kid` at an instant (`kid-retired` afterwards); `recovery()` returns
the written-down step `RECOVERY_STEPS` with `requiresRedeployment: true`, and `recover` retires
every previous `kid` and pins the new root's public key (the new root is generated offline and
redeployed into the platform secret store; a refused recovery changes nothing).

### Installation (`adapters/key-lifecycle/index.js`)

`installKeyLifecycle(engine, options)` is idempotent per engine instance (INV-14, `[O1]`): it
generates the ephemeral session key, keeps it in the custody store, attaches the storage guard,
certifies the session at the single endpoint and returns the key-binding proof
(`{kind: "session-binding", authenticates: "session-key-only", permission: null,
confersPermission: false}`; before certification `proof()` is refused `certificate-missing`). The
controller exposes **no** `permit`, `permits`, `mediate`, `decide`, `authorize`, `grant`, `policy`
or `isAllowed` surface, and no file of the adapter imports `core/policy` or `adapters/enforcement`.
`signRevocationList`/`verifyRevocationList` of the `KeyLifecycle` contract row are T-018's and are
re-exported, not restated.

## Limits (declared, not hidden)

- `core/attenuation/biscuit.js` is Node-only today, so certificate minting and verification are
  Node-runnable in this slice; the browser/Workers loader is the debt recorded for T-032/T-033
  (L4, `docs/evidence/T-013-attenuation.md`).
- The deployed certificate endpoint, its Pages Function and the publisher root key in the platform
  secret store are T-035. The scripted single endpoint in the test harness is the stand-in, and
  the publisher root key pair is generated at runtime in the test process — never written to a
  file, never committed.
- The client accepts an injected `fetchImpl`; wired to the browser `window.fetch`, the request is a
  network request like any other and is mediated by `adapters/enforcement` (no exemption is
  added).
- The storage guard wraps the objects it is handed (`[L5]`/`[L19]`); a storage API outside them is
  not intercepted, though the custody rule still keeps the key a non-extractable `CryptoKey`.
- `docs/threat-model.md` and the README limits are revised in T-043; the `[L20]` statement lives
  in the response schema, `adapters/key-lifecycle/README.md` and this record.

## Files

| File | Change |
| --- | --- |
| `adapters/key-lifecycle/reasons.js` | new: frozen reason-code vocabulary, `KeyLifecycleRefusal`, `refuse`, install symbol |
| `adapters/key-lifecycle/session.js` | new: `generateSessionKey`, `exportSessionPublicKey`, `sessionKeyThumbprint`, `createSessionKeyStore`, `installKeyStorageGuard` |
| `adapters/key-lifecycle/certificate.js` | new: `mintSessionCertificate`, `verifySessionCertificate`, `readCertificateFacts`, `createSessionCertificateClient`, frozen constants and response schema |
| `adapters/key-lifecycle/registry.js` | new: `deriveKid`, `createKeyRegistry` (pin/rotate/retire/recover/validKids/pinnedKeys), `RECOVERY_STEPS` |
| `adapters/key-lifecycle/index.js` | new: re-exports and `installKeyLifecycle` |
| `adapters/key-lifecycle/README.md` | new: the `[L20]` statement, the no-grant rule and the limits |
| `tests/unit/cry-07.test.mjs` | new: **UT-CRY-07** (4 tests) |
| `tests/unit/cry-09.test.mjs` | new: **UT-CRY-09** (4 tests) |
| `tests/integration/cry-08.test.mjs` | new: **IT-CRY-08** (3 tests, including the independence test of D-T028-1) |
| `tests/integration/cry-10.test.mjs` | new: **IT-CRY-10** (4 tests) |
| `tests/integration/helpers/key-lifecycle-harness.mjs` | new: runtime-generated root key, key registry, scripted single certificate endpoint |
| `docs/evidence/T-028-key-lifecycle.md` | this file |

No existing file was modified. `git diff --stat` is empty (all changes are new files).

## Observed runs

Working directory: repository root. Runner: Node v22.23.1 built-in `node --test`.

### RED — before the implementation

```
$ node --test tests/unit/cry-07.test.mjs
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../adapters/key-lifecycle/index.js'
# tests 1  # pass 0  # fail 1     (exit 1)

$ node --test tests/unit/cry-09.test.mjs
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../adapters/key-lifecycle/index.js'
# tests 1  # pass 0  # fail 1     (exit 1)

$ node --test tests/integration/cry-08.test.mjs
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../adapters/key-lifecycle/index.js'
# tests 1  # pass 0  # fail 1     (exit 1)

$ node --test tests/integration/cry-10.test.mjs
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../adapters/key-lifecycle/index.js'
# tests 1  # pass 0  # fail 1     (exit 1)
```

The four files were written first and captured failing against the absent adapter module.

### GREEN — acceptance tests

```
$ node --test tests/unit/cry-07.test.mjs tests/unit/cry-09.test.mjs \
    tests/integration/cry-08.test.mjs tests/integration/cry-10.test.mjs
1..15
# tests 15
# pass 15
# fail 0          (exit 0)
```

Per file, after implementation: `tests/unit/cry-07.test.mjs` 4/4, `tests/unit/cry-09.test.mjs` 4/4,
`tests/integration/cry-08.test.mjs` 3/3, `tests/integration/cry-10.test.mjs` 4/4.

### Full suite and conformance

```
$ node --test tests/unit/*.test.mjs tests/integration/*.test.mjs tests/property/*.test.mjs
1..175
# tests 175
# pass 175
# fail 0          (exit 0)   — the 160 previous tests plus the 15 new ones

$ node scripts/conformance.mjs
OK: 42/42 checks passed        (exit 0)

$ git status --short -- vendor/runtime scenario/*/runtime
(empty)
```

## What the tests assert (one line each)

- **UT-CRY-07** (unit, 4): `extractable === false`, `exportKey` of the private half refused in three
  formats, the OKP public JWK and its sha256 thumbprint, the frozen session record with no export
  surface; memory and IndexedDB structured-clone custody refusing bytes/strings/JWKs with the
  custody unchanged; the storage guard refusing 7 key-material writes across localStorage,
  sessionStorage, cookies, `location` and `history` with exact receipts, nothing stored, no key
  byte in any receipt or in what was stored, and a benign value still persisted; and a scan of
  `adapters`, `core`, `functions`, `scenario`, `scripts` (including the runtime trees) finding no
  private key material.
- **IT-CRY-08** (integration, 3): one POST to `/api/session-certificate` on the MCP peer origin
  with the public JWK only, the frozen response schema (`authenticated: false`, the `[L20]` notice),
  the 900 s lifetime, one origin, one action, the session public key, verification against the
  pinned root and the frozen fact set; the README carries the same statement; another origin /
  action / session key / expired / not-yet-valid / tampered token / over-long lifetime / rogue
  response schema / wrong endpoint all refused with pinned keys unchanged and zero extra fetches;
  and the independence test of D-T028-1: a genuine delegation token from the same root is refused
  `not-a-session-certificate` here, a certificate is refused `chain-invalid` by
  `verifyAuthorization` and at `handlePeerRequest`, a wrong-purpose token and a certificate with a
  mixed `grant` fact are refused, and the two block sources carry disjoint vocabularies.
- **UT-CRY-09** (unit, 4): two overlapping `kid`s both verify during the overlap (and the `kid`
  hash derives from key material), the expired `kid` is refused `kid-expired` afterwards and the
  new one verifies, a not-yet-valid `kid` is refused; session `clear()` yields a new key whose
  verification of the old certificate is refused `session-key-mismatch`, the registry is untouched
  and the new certificate verifies with `permission: null`, `confersPermission: false` and no
  decision/grant field; a retired `kid` verifies nothing before or after retirement while the
  current one does, and retiring an unknown `kid` changes nothing; `RECOVERY_STEPS` and
  `RECOVERY_REQUIRES_REDEPLOYMENT` are frozen, a recovery with a non-deriving `kid` is refused
  leaving the registry unchanged, and the exercised recovery retires both old `kid`s so the old
  root's fresh certificate is refused `kid-retired` while the re-issued one under the new root
  verifies.
- **IT-CRY-10** (integration, 4): a freshly certified session with an empty policy is denied on
  `engine.resolveRemote` (`default-deny`, zero peer fetches), `engine.resolveMcp` (zero MCP
  fetches), the `window.fetch` catch-all (`mediation-unattributed-request`, zero fetches),
  `enforcement.open` (`default-deny`), the returned `sly_data` re-filter (both fields dropped,
  nothing echoed), the persistence guard (`default-deny`, nothing stored) and each of the five
  `DECISIONS` under an empty policy (all `deny`, identical to `mediate` without the certificate),
  with zero network requests and no certificate or key byte in any receipt; an explicit grant
  permits the same certified session, withdrawing it denies the next request, and a session with a
  grant and no certificate is still permitted; the MCP write gate refuses the certificate as a
  token (`malformed-input`), as a record and as the session proof (`unknown-capability`) leaving
  the store at size 0, the runtime MCP write is pre-denied, and an explicit capability admits
  exactly one write; and structurally, no file of the adapter imports `core/policy` or
  `adapters/enforcement`, the controller exposes no permission surface and the proof carries
  `permission: null` and no decision/grant field.
