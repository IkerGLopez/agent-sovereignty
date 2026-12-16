# Decision log

Records decisions taken after `plan.md` §6.11 was frozen. The plan's own register (`[P#]`, `[D#]`)
stays the authoritative source for everything recorded there; this file holds the later, owner-made
decisions that the Phase 0 tasks asked for.

## D-T008-1 — Model, cost caps and key custody confirmed by the owner (T-008, 2026-12-16)

Owner answer: **`[P9]` approved with option (a)** — dollar caps priced at list price, with the two
models below. Recorded under `[P2]` (publisher-funded inference, already approved).

| Item | Recorded value |
| --- | --- |
| Funding mode | Publisher-funded (`[P2]`): the visitor needs no key; **no API key in the client, ever** |
| Key custody | The provider key is an **encrypted secret binding of the Cloudflare Pages Function**, read only from `context.env` inside the Function; it never reaches the browser bundle, the network log or the manifest |
| Provider gateway | **OpenCode Go** (Console gateway): OpenAI-compatible Chat Completions at `https://opencode.ai/inference/go/openai/v1` (full path `/openai/v1/chat/completions`), `Authorization: Bearer <personal API key>` (`oc_sk_…` from a Go-subscribed workspace). Per OpenCode docs, every API serves every paid and Go text model, so both models below use that one endpoint; free-tier models are not used (HTTP 403 outside OpenCode). Go **requires** the `x-opencode-session: ses_…` header on every request — **the inference proxy adds it**; the runtime's `LlmClient` does not send it |
| Primary model | `claude-haiku-5-5` — list price **$0.10 / million input tokens, $0.50 / million output tokens** |
| Fallback model | `openai/gpt-6-luna` — same list price (`$0.10` in / `$0.50` out per million tokens) |
| Hard caps | **$10 hard cap for the judging week**, **$2 per day**, **$25 for the whole project** (development $10 + judging $10 + $5 buffer) |
| Cost basis for the budget gate | **Option (a)**: each request is priced at the list price above, and the worst-case reservation of `INV-27`/`NFR-13` equals `max input tokens × $0.10/M + output cap (400 tokens) × $0.50/M` — conservative, independent of what the subscription actually bills |
| Provider-side backstop | Go's monthly usage limits and optional balance replace a prepaid dollar cap: the primary bound remains our proxy's atomic daily counter in D1 (`[D7]`, `NFR-11`, `NFR-13`), with the kill switch and the caps of `NFR-11` (max input 16,000 tokens, max output 400, max 8 turns, max 6 tool calls per session, per-IP counter) |
| Resolved model ids | The exact ids accepted by the gateway are confirmed at T-036 against `GET https://opencode.ai/inference/v1/models`; the manifests' placeholder `alibaba/qwen3.8-flash` is replaced then |

Observed limits that stay declared: `[L22]` (application-level abuse control of the publisher-funded
proxy; the Go subscription can be exhausted if the caps/kill switch fail), `[L12]` (a value in a
prompt is disclosed to the provider — OpenCode/Go in this configuration), `[L23]` (Free-plan CPU /
quota).

## D-T008-2 — Cloudflare access for T-007 and T-009 (owner, 2026-12-16)

Owner answer: **wrangler path**, with a scoped Cloudflare API token kept in the session environment
(not in the repository; `.env*` is gitignored). `npx wrangler` is authorised as a dev tool (not
added to the project dependencies). Permissions needed: Cloudflare Pages: Edit (deploy the origin and
its Pages Function), Account Settings: Read (account id); D1: Edit when the budget counter of `[D7]`
is bound.

## D-T009-1 — `@biscuit-auth/biscuit-wasm` installed under `[D5]`, spike verdict PASS (T-009, 2026-12-16)

Owner go-ahead: asked whether to authorise the install of `@biscuit-auth/biscuit-wasm` under `[D5]`
and the Pages Function for the T-009 spike, the owner answered "Dale" and confirmed proceeding.

| Item | Recorded value |
| --- | --- |
| Package | `@biscuit-auth/biscuit-wasm` **0.6.0** (version named in `[P6]`; npm `latest` is 0.7.0) |
| Licence | Apache-2.0 |
| Installed with | `pnpm add @biscuit-auth/biscuit-wasm@0.6.0`; the only dependency added |
| Package-manager setting | `pnpm-workspace.yaml` `nodeLinker: hoisted` — the default pnpm junction layout is unreadable by wrangler's esbuild on this drive |
| Browser evidence | Chrome 159 headless 8/8, Firefox 162 headless 8/8; wasm 2,353,828 B raw / 859,221 B gzip; runtime payload 870,579 B gzip |
| Function evidence | `functions/api/biscuit-verify.js` on `agent-sovereignty-t009-spike.pages.dev`; 6/6 checks; 200 verifications inside one invocation under the Free plan 10 ms CPU limit (< 0.05 ms each) |
| Verdict | **PASS** on both sides of the boundary, with the caveats recorded in `docs/evidence/T-009-biscuit-spike.md` (published entry does not load under the Pages Functions bundler; a browser needs a bundler or the same loader; `PublicKey.fromString` takes bare hex) |

Resolved by D-T009-2 below.

## D-T009-2 — Owner confirms `[P6]`: T-013 adopts Biscuit (S-x, 2026-12-16)

Owner answer: **option A, adopt Biscuit**. The T-009 spike passed on both sides of the boundary, and
the owner confirms the S-x condition that switches the delegation-token format: **T-013 implements
the delegation tokens with `@biscuit-auth/biscuit-wasm` 0.6.0**, and the session certificate of S-m
reuses that same format. The minimal Ed25519-signed statement chain stays documented as the
fallback only, not the P0 format.

What the owner accepted with this choice, as measured in `docs/evidence/T-009-biscuit-spike.md`:

| Accepted cost | Measured value |
| --- | --- |
| Browser payload | 2,353,828 B wasm raw, **859,221 B gzip**; runtime payload 2,457,292 B raw / 870,579 B gzip |
| Loader on both sides | The published entry does not load under the Pages Functions bundler; the Function and any unbundled page instantiate the published `.wasm` with the published glue by hand (`functions/api/biscuit-verify.js`, `scripts/biscuit-probe.mjs`) |
| Function bundle | Deploys on the Pages Free plan with the wasm inside; 200 verifications in one invocation stay under the 10 ms CPU limit (< 0.05 ms each) |

Bound by this decision for the coming tasks: S-x still forbids a dual token-format adapter in P0, so
there is one format, Biscuit. Adding a bundler to ship the browser side is a **new dependency** and
still needs its own `[D5]` authorisation; until the owner grants it, the hand-written loader is the
authorised path. The `[P7]` backend pins the root public key; it never takes it from the request as
the spike endpoint does. `CRY-10`/`INV-26` (a session certificate confers no permission) and
`PT-ATT-01…03` (attenuation never widens) apply to the Biscuit format unchanged.

## D-T012-1 — Crypto trust model frozen before any authorization code (T-012, 2026-12-16)

Recorded at T-012: the trust model of plan.md T-012 (`CRY-01`…`CRY-06`) is written down in
`docs/contracts.md` §5 and frozen as contract-only constants in `core/crypto/trust-model.js`, with
no authorization, verification, signing, pinning or chain code in the repository yet (T-013 onward
implements it). The `[P6]` decision package of the T-012 row is **resolved by D-T009-2**: the token
format is Biscuit, with the Ed25519 statement chain documented as fallback only.

| Item | Recorded value |
| --- | --- |
| Root of authority (`CRY-01`) | The issuing origin's Ed25519 key pair (RFC 8032); its public key is published on its own origin at `/.well-known/agent-sovereignty-keys.json` with fields `issuer`, `serial`, `keys[]` (`kid`, `alg`, `public_key_jwk`, `not_before`, `not_after`), `signature`; the same issuer key signs the revocation list |
| `kid` naming scheme | `agent-sovereignty-<yyyy>-<mm>-<first 8 lowercase hex of the SHA-256 of the raw 32-byte public key>` |
| Pinning and the TOFU limit (`CRY-01`) | First fetch pins the key (states `unpinned`/`pinned`/`refused`); a different key afterwards is refused with `key-changed` until the owner re-pins; only an overlapping `kid` rotation is an accepted change; the `[L14]` first-use limit is stated next to the claim |
| Backend key source (`[P7]`, D-T009-2) | The backend pins the root public key and never takes it from the request |
| Chain validation and token format (`CRY-03`, `CRY-02`) | Offline replay to the pinned root key of `kid`, every hop narrows (`INV-8`), one fixed attenuation hop on the A→B→C path; format **Biscuit** per D-T009-2 (`@biscuit-auth/biscuit-wasm` 0.6.0), no dual-format adapter (S-x), Ed25519 statement chain documented only |
| Binding (`CRY-04`) | Every authorization is bound to recipient origin, action and purpose |
| Expiry and clock skew (`CRY-05`) | `exp` required, optional `nbf`, `CLOCK_SKEW_SECONDS = 120` s across the whole trust model, inheriting `REV-05` |
| Nonce and replay (`CRY-06`) | Per-invocation nonce (`jti`) bound to the request digest; reads best-effort and bounded by expiry (`[L16]`); writes are T-019's gate (`REV-09`, `[L21]`) |
| Revocation list path (`REV-07`) | `/.well-known/agent-sovereignty-revocation.json` on the issuing origin |
| Tests specified | `UT-CRY-01`, `UT-CRY-05` — specified, not yet implemented |
| Status | **decided** (model frozen before implementation); the `[P6]` package is resolved by D-T009-2 |

## D-T014-1 — Declared max-staleness policy profile for the revocation list (T-014, 2026-12-16)

Recorded at T-014 (S5, REV-03/REV-04/REV-08): no standard fixes a staleness limit for a status
list, so the bound is **our declared verifier policy profile, not a normative requirement**.

| Item | Recorded value |
| --- | --- |
| Profile constant | `MAX_STALENESS_SECONDS = 3600` in `core/revocation/index.js` (one hour) |
| Rule | A revocation list is refused with `list-stale` once `now` is past `issued_at + min(publisher ttl, MAX_STALENESS_SECONDS)` by more than `CLOCK_SKEW_SECONDS` (120 s), or past `next_update` by more than the same skew |
| Order of precedence | The publisher's `ttl`/`next_update` comes **first**: a shorter declared `ttl` refuses sooner and this profile never extends it; the profile only **caps** a longer one |
| Why 3600 s | Long enough for a statically rewritten `.well-known` file served from a CDN, short enough that a revoked short-lived capability cannot hide behind a long publisher `ttl` |
| Fail-closed | Missing `ttl` (`list-ttl-missing`), unreachable list (`list-unreachable`), unparsable list (`list-malformed`) and a **shorter** publisher `ttl` all refuse; the availability cost is the accepted trade-off `[L15]` |
| Applied where | The single platform-neutral `checkStatus` predicate (`core/revocation`), so the browser verifier and the MCP backend of T-018/T-032 apply it identically |

## D-T042-CI — Owner: CI with GitHub Actions belongs to T-042 (2026-12-16)

Owner answer to "¿nos interesa tener CI con GitHub Actions?": **annotate it in T-042** (plan.md
note in the Phase 4 section). T-042 already owns the `pnpm test` entrypoint and `CT-SUITE-01`, so
the CI workflow is planned there rather than as a separate task: one `.github/workflows/ci.yml`
on Node 22 for push and pull request, running `pnpm test`, `node scripts/conformance.mjs` and
`node scripts/live-probes.mjs --self-test`; `pnpm install --frozen-lockfile`; no new dependency
(`node --test` is built into Node 22, pnpm via corepack).

Bound by this decision: CI stays out of the Phase 1 branch and the P0 work before T-042; the
browser probes (`scripts/receipts-probe.mjs`) join the workflow only if a runner's preinstalled
Chrome or Firefox works with the existing `--browser` argument, otherwise they stay a local check
with the limit recorded; wrangler deploys and their secrets are never part of CI; the workflow
change itself is risk item 5 (`delivery or environment`) and gets the ordinary review the switch
requires. Observed before deciding, all offline and exit 0: the core suite 60/60, the conformance
harness 42/42 checks, the live-probes self-test 4/4.


## D-T028-1 — Session certificate shares the Biscuit format with an independent purpose (T-028, 2026-12-16)

Owner answer to the T-028 conflict between plan S-m ("the same Ed25519 statement-chain format as
the delegation token") and D-T009-2 (Biscuit adopted): the session certificate and the delegation
token **share the Biscuit format**, and the owner added one condition that binds this task: they
must carry **independent purposes and independent validations**.

Bound by this decision: the session certificate is minted and verified through its own purpose
and its own validator, never accepted where a delegation token is required and never accepting a
delegation token where a certificate is required; a certificate is a key-binding step only and is
never consulted as permission (`CRY-10`, `INV-26`). The parenthetical in S9 of
`odd/tasks/phase2.md` is rewritten to this text; the plan's own register stays as frozen.

