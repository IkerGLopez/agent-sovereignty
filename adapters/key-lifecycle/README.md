# adapters/key-lifecycle — the key lifecycle (T-028, spec S9)

Clauses: `CRY-07`, `CRY-08`, `CRY-09`, `CRY-10` (plan.md:415-418); 6.6.10; contracts
`docs/contracts.md` row `KeyLifecycle` (`INV-21`, `INV-22`, `INV-23`, `INV-26`) and `[L20]`;
decisions `docs/decisions.md` D-T028-1 and D-T009-2.

## What it does

| Surface | What it is |
| --- | --- |
| `generateSessionKey()` | WebCrypto `generateKey({name: "Ed25519"}, false, ["sign", "verify"])`: the private half is a non-extractable `CryptoKey` (`extractable === false`) and refuses every `exportKey`. The public half exports as `{kty: "OKP", crv: "Ed25519", x}`, with `thumbprint = sha256(raw public key)` in `base64url-unpadded` |
| `createSessionKeyStore({indexedDB?})` | Custody as a `CryptoKey` in memory, or as an IndexedDB **structured clone** (`persist`/`load`). Bytes, strings, JWKs and plain objects are refused and leave the custody unchanged; `clear()` is the session loss of `CRY-09` |
| `installKeyStorageGuard({localStorage, sessionStorage, document, location, history})` | Refuses key material — a `CryptoKey`, a tracked session's public key or thumbprint, a PEM/private-key marker, a JWK with `d` — in `localStorage`, `sessionStorage`, cookies, `location` and `history` **before** anything is stored, with a receipt holding the channel, the key name and the reason code only |
| `mintSessionCertificate` / `verifySessionCertificate` | The session certificate in the shared **Biscuit** format, with its own purpose and its own validator (D-T028-1) |
| `createSessionCertificateClient({endpoint})` | The client for the single endpoint of `[P8]`: `POST <mcp peer>/api/session-certificate` with `{session_public_key, origin, action}`; no other path is accepted and a private key is never sent |
| `createKeyRegistry({issuer})` | Pinned publisher root **public** keys by `kid`: `deriveKid`, overlapping rotation, retirement and the recorded recovery step of `CRY-09` |
| `installKeyLifecycle(engine, options)` | Idempotent per engine instance (INV-14): generates the ephemeral key, attaches the storage guard, certifies the session and returns the key-binding proof |

## No person was authenticated (`[L20]`)

The certificate binds a session public key to the publisher root for **one origin, one action
and a short expiry (at most 900 s)**. It authenticates the **key**, not the person: there is no
user authentication anywhere in this system (`[CONST §1]`), so the certificate `confers no
permission` at all by itself.

The response schema of the single endpoint states the same thing: `authenticated: false` and
`notice: "No person was authenticated: the certificate binds the session public key to the
publisher root for one origin, one action and a short expiry, and confers no permission ([L20])."`
A response with any other value — `authenticated: true`, a missing notice, an extra field such
as a grant — is refused (`certificate-response-invalid`).

## The certificate is never a grant (`CRY-10`, `INV-26`)

- Verification returns `{authenticates: "session-key-only", permission: null,
  confersPermission: false}` and no permission field.
- This adapter imports no policy module and exposes no `mediate`, `permit` or `grant` surface.
- The certificate and the delegation token share the Biscuit format and carry **independent
  purposes and independent validations**: a certificate is refused where a delegation token is
  required (`chain-invalid`, the authorization vocabulary is different) and a delegation token is
  refused here (`not-a-session-certificate`).
- A freshly certified session with no grant is denied on every protected operation; only an
  explicit grant (a policy rule, a capability) permits.

## Verified by

`node --test tests/unit/cry-07.test.mjs` (UT-CRY-07), `node --test tests/integration/cry-08.test.mjs`
(IT-CRY-08), `node --test tests/unit/cry-09.test.mjs` (UT-CRY-09) and
`node --test tests/integration/cry-10.test.mjs` (IT-CRY-10). Evidence:
`docs/evidence/T-028-key-lifecycle.md`.

## Declared limits

- Certificate minting and verification are web-loadable (`core/attenuation/biscuit-core.js` has
  no Node-only API), but the consumer binds the process's single wasm instance first: import
  `core/attenuation/biscuit.js` in Node, or `await instantiateBiscuit(glue, bytes)` in a browser or
  Worker.
- The deployed endpoint, its Pages Function and the publisher root key in the platform secret
  store are T-035; the scripted endpoint in this task's harness is the stand-in.
- The storage guard wraps the objects it is handed; a storage API outside them is not
  intercepted (`[L5]`, `[L19]`), though the custody rule still keeps the key a non-extractable
  `CryptoKey`.
