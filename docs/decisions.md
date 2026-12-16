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

Open: `[P6]`/S-x asks the owner to confirm whether T-013 adopts Biscuit instead of the minimal
Ed25519-signed statement chain, accepting the ~859 KB gzipped browser payload and the loader.
