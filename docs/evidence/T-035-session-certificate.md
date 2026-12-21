# T-035 evidence — session-certificate endpoint, root key binding and idempotent write

Date: 2026-12-17. Task: plan T-035 (`plan.md:1628`), spec **S5** of `odd/tasks/phase3.md`.
Clauses: **CRY-08** (`plan.md:416`), **CRY-10** (`plan.md:417`), **REV-09** (`plan.md:403`),
**SEC-SECRET-01** (`plan.md:240`), `[P8]` (`plan.md:2157`), D-T028-1, D-T009-2; contracts
`docs/contracts.md` row `KeyLifecycle` (INV-26) and §4 `[L20]`; constitution.md v1.1 §2.VI
(observability is never a disclosure channel), §1 (no durable store).
Deployed origin: **https://agent-sovereignty-origin-b.pages.dev** (Cloudflare Pages project
`agent-sovereignty-origin-b`, Free plan). No push, no new dependency.

## S# covered

**S5** — the session-certificate endpoint on the existing serverless MCP peer, the publisher root
key in the platform secret store as an encrypted binding readable only on `context.env`, and the
single idempotent write keyed by the capability identifier. No linked `S#` is left unsatisfied.

## What was built

### `scenario/origin-b/session-certificate-endpoint.js` — the one endpoint

`POST /api/session-certificate` (`SESSION_CERTIFICATE_ENDPOINT_PATH`) accepts exactly the frozen
request fields `{session_public_key, origin, action}` and returns exactly the frozen response
schema `CERTIFICATE_RESPONSE_FIELDS` (`certificate, kid, issuer, origin, action, exp, session_key,
authenticated, notice`). The publisher root private key, the `kid`, the issuer and the optional
lifetime arrive from the platform secret store through `context.env` only
(`SESSION_CERTIFICATE_ROOT_PRIVATE_KEY`, `SESSION_CERTIFICATE_KID`, `SESSION_CERTIFICATE_ISSUER`,
optional `SESSION_CERTIFICATE_TTL_SECONDS` clamped to the frozen 900 s maximum). Any extra request
field is refused before anything is minted, so the root key can never come from the request.

The certificate **authenticates a key and nothing else** (CRY-10, INV-26): it carries its own
purpose (`session-certificate`), the response states `authenticated: false`, `confersPermission:
false` and the `[L20]` notice, and the module imports no policy or mediation module — no code path
reads a certificate as a permission or a grant.

**Refusals are sanitised, fixed-shape refusals**: `{ok: false, decision: "deny", reasonCode}` and
nothing else (constitution §2.VI). `GET /api/session-certificate` returns the public contract
metadata only — no binding, key-format or parse diagnostics. An unusable root key binding fails
closed `config-missing` (503) before minting.

### `functions/api/session-certificate.js` — the deployable Pages Function entry

Reads the configuration from `context.env` (`sessionCertificateConfigFromEnv`) and delegates to
the offline-tested endpoint. It instantiates no wasm of its own: it reuses the worker's single
Biscuit instance through `functions/_lib/biscuit.js`.

### `functions/_lib/biscuit.js` — the one shared wasm binder of the worker

The published `@biscuit-auth/biscuit-wasm` 0.6.0 glue module is a module-level singleton
(`__wbg_set_wasm(exports)` binds one instance to its heap and memory caches), and a Cloudflare
Pages worker bundles every route module of `functions/**` into one module graph. `functions/_lib/
biscuit.js` is now the **only** module that instantiates or binds the wasm, and it binds it once
at module scope (`export const biscuit = await bindOnce()`); every route module reuses it through
`ensureBiscuit()`.

### `scenario/origin-b/mcp-backend.js` and `functions/api/mcp.js`

Unchanged in this continuation except for reusing the shared wasm binder in the entry. The single
MCP tool `book_relocation_visit` is the only tool schema, handler and test (S-p); the single write
is idempotent by construction keyed by the capability identifier (`core/policy.admitWrite`, S-k,
INV-24); a non-idempotent write is denied; `MCP_ORIGIN` is required fail-closed (never taken from
the request origin).

## The two live failures and their root cause

The first deployment answered `POST /api/session-certificate` with
`400 {"ok":false,"decision":"deny","reasonCode":"malformed-input", ..., "checks":{...
"privateKeyParses":false,"privateKeyError":"InvalidKey||","rootKeyLength":80 ...}}` and refused
every `/api/mcp` write as `malformed-input`.

**Root cause (one defect, both failures).** `functions/api/biscuit-verify.js` — the T-009 spike
Function that still lives in `functions/api/` — instantiated its **own** Biscuit wasm instance at
module scope and called `__wbg_set_wasm` on the same published glue module that
`functions/api/mcp.js` had already bound. The Pages worker bundles all route modules into one
module graph, so two wasm instances shared one glue module and corrupted each other's heap and
memory: `PrivateKey.fromString` threw `InvalidKey` for a well-formed 80-character
`ed25519-private/<64 hex>` binding (the same key parsed fine in Node), `PublicKey.toString()`
returned an empty string, `BiscuitBuilder.build` failed, and every `Biscuit.fromBase64` /
`verifyChain` call failed — which the INV-18 catch-all turned into `malformed-input`.

Reproduced offline inside a real workerd runtime with `npx wrangler pages dev` before touching the
deployment: two instantiations per isolate (`biscuit-wasm loading` printed twice) produced exactly
the live symptom, one instantiation worked. A wasm instantiated lazily inside a request handler
was also observed to be broken inside workerd, which is why the shared binder now binds at module
scope.

**Fix.** One binder (`functions/_lib/biscuit.js`) bound once at module scope; `functions/api/
mcp.js`, `functions/api/session-certificate.js` and `functions/api/biscuit-verify.js` all reuse
it through `ensureBiscuit()` and none of them instantiates the wasm. The T-009 spike endpoint
keeps working on the shared instance.

**Response leak.** The refusal block that carried the `checks` object (and the `stage` field, and
the `diagnostics` object of `GET`) was removed: refusals are the fixed three-field shape and the
GET metadata describes the public contract only.

## Rules and tests (one deterministic test per rule)

| # | Rule | Test |
| --- | --- | --- |
| 1 | **IT-CRY-08 / CRY-08**: the deployed endpoint issues one short-lived (≤ 900 s), narrowly scoped (one origin, one action) certificate bound to the session public key that verifies against the pinned root key and states `authenticated: false` + `[L20]`. | `tests/integration/t-035-session-certificate-endpoint.test.mjs` — `IT-CRY-08 the deployed endpoint issues a short-lived, narrowly scoped certificate ...` |
| 2 | **CRY-08 / `[P8]`**: refused for another origin, another action or another session key; the root key, kid, issuer, expiry and clock never come from the request. | same file — `IT-CRY-08 the certificate is refused for another origin, another action or another session key ...` |
| 3 | **CRY-08 fail-closed**: missing root key binding refuses `config-missing` with no key material in the response; a lifetime over 900 s is clamped. | same file — `IT-CRY-08 the endpoint fails closed without its configured root key binding ...` |
| 4 | **NEW — sanitised refusal (constitution §2.VI: observability is never a disclosure channel)**: every refusal is exactly `{ok, decision, reasonCode}` and the endpoint exposes no binding or parsing diagnostics (no `checks`, `stage`, `diagnostics`, key format or stack). | same file — `IT-CRY-08 a refusal is a sanitised, fixed-shape refusal and the endpoint never exposes internal parsing state` |
| 5 | **NEW — one Biscuit wasm instance per worker module graph (the live root cause)**: exactly one module of `functions/**` instantiates or binds the published wasm, it binds it once at module scope, and every route module reuses it through the shared loader. | `tests/unit/t-035-single-biscuit-instance.test.mjs` — `exactly one Function module instantiates the Biscuit wasm and it binds it once at module scope` |
| 6 | **IT-CRY-10**: a freshly certified session with no grant is denied on the MCP write (`authorization-missing`; a certificate presented as an authorization is `chain-invalid`). | `tests/integration/t-035-cry-10-mcp-write.test.mjs` |
| 7 | **IT-REV-09 / REV-09 / INV-24**: a replayed write returns the original outcome with exactly one effect; a non-idempotent write is denied; a write not keyed by the capability identifier is denied; `MCP_ORIGIN` is required fail-closed. | `tests/integration/rev-09.test.mjs` (3 tests) |
| 8 | **SEC-SECRET-01**: no key material in the repository or in any client bundle; the certificate Function reads its root key from `context.env` only. | `tests/unit/t-035-sec-secret-01.test.mjs` |
| 9 | **S-p one MCP tool only** and the deployable entry wrapping the single backend with the worker wasm loader (updated for the shared binder). | `tests/unit/t-032-origin-b-declarations.test.mjs` (2 tests) |

## Commands and observed output

Working directory: repository root. Runner: Node v22.23.1 built-in `node:test`, no dependency.

### RED — the two new rule tests against the pre-fix code

```
$ node --test tests/unit/t-035-single-biscuit-instance.test.mjs tests/integration/t-035-session-certificate-endpoint.test.mjs
not ok 5 - IT-CRY-08 a refusal is a sanitised, fixed-shape refusal ...
  400 !== 503
not ok 6 - exactly one Function module instantiates the Biscuit wasm ...
  [ 'functions/_lib/biscuit.js', 'functions/api/biscuit-verify.js', 'functions/api/mcp.js' ]
# tests 6
# pass 4
# fail 2
exit code 1
```

### GREEN — the same tests after the fix

```
$ node --test tests/unit/t-035-single-biscuit-instance.test.mjs tests/integration/t-035-session-certificate-endpoint.test.mjs tests/unit/t-032-origin-b-declarations.test.mjs
# tests 8
# pass 8
# fail 0
exit code 0
```

### PRESERVE — full suite, e2e, conformance

```
$ node --test tests/unit/*.test.mjs tests/integration/*.test.mjs tests/property/*.test.mjs
# tests 242
# pass 242
# fail 0
exit code 0
```

`242 = 230 pre-existing (at 127727d) + 12 new`. No existing test was weakened; the two structural assertions of
`tests/unit/t-032-origin-b-declarations.test.mjs` now point at the shared loader
(`functions/_lib/biscuit.js`) instead of `functions/api/mcp.js`, which is where the single wasm
bind moved.

```
$ node --test tests/e2e/*.test.mjs
# tests 4
# pass 4
# fail 0
exit code 0

$ node scripts/conformance.mjs
OK: 42/42 checks passed
exit code 0
```

### Local workerd simulation of the deployed bundle (before deploying)

The fixed worker was run with `npx wrangler pages dev` against a throwaway in-memory root key and
driven end to end: `OK: 11/11 local checks passed` with exactly one `biscuit-wasm loading`
(`grep -c` = 1) — certificate mint + verify, sanitised refusal, IT-CRY-10 denials, the idempotent
write, the replay, the non-idempotent denial and the T-009 spike route all on one wasm instance.

## Live deployment and probe

Origin: `https://agent-sovereignty-origin-b.pages.dev` (project `agent-sovereignty-origin-b`).
Secrets are encrypted Pages bindings (`SESSION_CERTIFICATE_ROOT_PRIVATE_KEY`,
`SESSION_CERTIFICATE_KID`, `SESSION_CERTIFICATE_ISSUER`, `MCP_ROOT_PUBLIC_KEY`, `MCP_ISSUER`,
`MCP_ORIGIN`, `MCP_ACTION`, `MCP_PURPOSE`, `MCP_REVOCATION_LIST`); no secret value is recorded
here or in any file. The publisher root public key and kid of the final deployment are:

```
root public key: ed25519/b455fc63c8751337c11617115067cdb86551aee7ab0cb82a950f345b6f57fcfb
kid:             agent-sovereignty-2026-12-7a2bfbef
```

### Probe-only against the previously provisioned key (no secret rotation)

```
$ node scripts/t-035-live-probe.mjs --origin https://agent-sovereignty-origin-b.pages.dev \
    --issuer https://agent-sovereignty-origin-a.pages.dev \
    --root-public-key ed25519/d48a7f3c679ec3516cb2a0f6594541cef2f74ec912d2f9995d0a695b4b1edf37 \
    --kid agent-sovereignty-2026-12-6e649641
PASS [endpoint-answers] GET /api/session-certificate -> 200 authenticated=false
PASS [certificate-issued] schema exact, authenticated=false, origin=https://agent-sovereignty-origin-a.pages.dev, action=quote, exp=2026-12-17T21:17:11.713Z
PASS [certificate-short-lived-scoped] purpose=session-certificate, ttl_ms=900000, session_key bound
PASS [certificate-verifies-against-pinned-root] authenticates=session-key-only, permission=null, confersPermission=false
PASS [certificate-refused-other-origin-action] other-origin=origin-mismatch, other-action=action-mismatch
PASS [root-key-never-from-request] extra request field -> 400 malformed-input
PASS [cry-10-mcp-write-denied-no-grant] no-authorization=authorization-missing, certificate-as-authorization=chain-invalid
OK: 7/7 live T-035 checks passed
exit code 0
```

### Full probe with provisioning (IT-REV-09 live needs the root private key in memory)

`IT-REV-09` mints attenuated authorizations signed by the publisher root key, and the previous
root private key exists only inside the platform secret store, so one `--provision` run was
strictly necessary: it generates a fresh root key in memory, uploads the nine bindings, deploys
`scenario/origin-b`, waits until the new root key is the one the endpoint mints with, and probes.
The root private key is never written to a file, a log, this document or any output.

```
$ node scripts/t-035-live-probe.mjs --provision --origin https://agent-sovereignty-origin-b.pages.dev \
    --issuer https://agent-sovereignty-origin-a.pages.dev
INFO  [secret] uploaded encrypted binding SESSION_CERTIFICATE_ROOT_PRIVATE_KEY (value not shown)
INFO  [secret] uploaded encrypted binding SESSION_CERTIFICATE_KID (value not shown)
INFO  [secret] uploaded encrypted binding SESSION_CERTIFICATE_ISSUER (value not shown)
INFO  [secret] uploaded encrypted binding MCP_ROOT_PUBLIC_KEY (value not shown)
INFO  [secret] uploaded encrypted binding MCP_ISSUER (value not shown)
INFO  [secret] uploaded encrypted binding MCP_ORIGIN (value not shown)
INFO  [secret] uploaded encrypted binding MCP_ACTION (value not shown)
INFO  [secret] uploaded encrypted binding MCP_PURPOSE (value not shown)
INFO  [secret] uploaded encrypted binding MCP_REVOCATION_LIST (value not shown)
INFO  [deploy] ✨ Deployment complete! Take a peek over at https://30e40f33.agent-sovereignty-origin-b.pages.dev
INFO  [deploy] publisher root key live after 0 s
INFO  [root-public-key] ed25519/b455fc63c8751337c11617115067cdb86551aee7ab0cb82a950f345b6f57fcfb
INFO  [kid] agent-sovereignty-2026-12-7a2bfbef
PASS [endpoint-answers] GET /api/session-certificate -> 200 authenticated=false
PASS [certificate-issued] schema exact, authenticated=false, origin=https://agent-sovereignty-origin-a.pages.dev, action=quote, exp=2026-12-17T21:20:30.620Z
PASS [certificate-short-lived-scoped] purpose=session-certificate, ttl_ms=900000, session_key bound
PASS [certificate-verifies-against-pinned-root] authenticates=session-key-only, permission=null, confersPermission=false
PASS [certificate-refused-other-origin-action] other-origin=origin-mismatch, other-action=action-mismatch
PASS [root-key-never-from-request] extra request field -> 400 malformed-input
PASS [cry-10-mcp-write-denied-no-grant] no-authorization=authorization-missing, certificate-as-authorization=chain-invalid
PASS [rev-09-first-write] outcome=booked ref=reloc-V-brpW5tgnl4
PASS [rev-09-replay-original-outcome] same outcome returned: reloc-V-brpW5tgnl4
PASS [rev-09-same-token-replay] refused: nonce-replayed
PASS [rev-09-non-idempotent-denied] reasonCode=non-idempotent-write
OK: 11/11 live T-035 checks passed
exit code 0
```

The live endpoint was also checked directly for the removed leak: an extra request field answers
`400 {"ok":false,"decision":"deny","reasonCode":"malformed-input"}` (three fields, no `checks`,
no `stage`), and `GET /api/session-certificate` answers the seven public metadata fields only (no
`diagnostics`).

## Declared limits

- **No durable store (constitution §1, `[L16]`, `[L21]`).** The seen-nonce cache, the write
  admission store and the idempotent outcomes live in module memory of one isolate and are lost on
  cold start. A replayed write is answered from memory only while the isolate that admitted it
  lives; the token expiry is the outer bound. Caches are bounded (512 records) and fail closed
  `capacity-exceeded` instead of evicting.
- **Isolate lifetime.** The idempotent outcome of a capability is remembered for the lifetime of
  the isolate; a cold start forgets it (the capability stays idempotent by construction, but the
  original outcome string is not replayed from a store).
- **`[L20]` no person was authenticated.** The endpoint authenticates a key and nothing else: the
  response states `authenticated: false` and carries the `[L20]` notice. It issues one short-lived
  (≤ 900 s), narrowly scoped (one origin, one action) certificate for any browser's session public
  key, with no refresh endpoint (the client re-issues on reload, S-m).
- **Revocation list.** The list is supplied as the `MCP_REVOCATION_LIST` binding; the deployed
  backend checks shape, issuer, freshness, rollback bound and staleness profile, and does not fetch
  or re-sign it. A missing or stale list fails closed `list-unreachable`.
- **Free-plan limits (`[O11]`, `[L23]`).** CPU and quota of the deployed Functions were not
  measured in this slice (T-050).
- **The T-009 spike endpoint** `functions/api/biscuit-verify.js` remains deployed and now shares
  the worker's single wasm instance. It is a spike endpoint that takes its root public key from the
  request body; it is not part of the MCP backend and grants nothing.
  **Follow-up 2026-12-19 (owner decision):** the spike route, its probe
  `scripts/biscuit-function-probe.mjs` and the route-list entry in
  `tests/unit/t-035-single-biscuit-instance.test.mjs` were removed from the repository; the T-009
  evidence stays as history. Origin B redeployed 2026-12-21: `GET /api/biscuit-verify` now returns
  the static SPA fallback HTML, not the spike JSON endpoint.
- **Committed as `997546c` locally; no push.**
- **Origin string not URL-validated at mint (fixed 2026-12-19).** The endpoint minted a
  certificate for any `origin` safe string the request named; verification still enforced the exact
  origin/action match and the certificate confers no grant (advisory from independent verification,
  not a widening path). `mintSessionCertificate` now refuses any origin that is not a canonical
  absolute http(s) origin (`url.origin === origin`, no path, query, fragment or credentials) with
  `malformed-input`; the byte-identical layer copies in `scenario/origin-a/layer` and
  `scenario/origin-c/layer` were refreshed; regression test
  `tests/unit/t-035-mint-origin-validation.test.mjs`. Live re-observation 2026-12-21 on the
  redeployed origin B: `https://origin-a.example/path`, `not-a-url`, `http://localhost:8191/`,
  `ftp://origin-a.example` and `https://u@origin-a.example` each returned 400
  `{"ok":false,"decision":"deny","reasonCode":"malformed-input"}`; a canonical
  `https://agent-sovereignty-origin-a.pages.dev` minted 200 with a certificate
  (`kid agent-sovereignty-2026-12-7a2bfbef`, `authenticated: false`, 900 s exp).
