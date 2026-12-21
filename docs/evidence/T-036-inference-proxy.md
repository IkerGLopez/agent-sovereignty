# T-036 evidence — publisher-funded inference proxy and its abuse-control stack

Date: 2026-12-17; live D1 closure and passing probe recorded 2026-12-19. Task: plan T-036 (`plan.md:1629`), spec **S6** of `odd/tasks/phase3.md`.
Clauses: **NFR-11** (`plan.md:246`), **NFR-13** (`plan.md:248`), `INV-27`
(`docs/contracts.md:60`), `[D7]` (`plan.md:2149`), `[O12]` (`plan.md:2404`), `[L22]`
(`plan.md:1235`), `[L23]` (`plan.md:1236`), `[P2]`/`[P9]`, D-T008-1, D-T008-2, S-w
(`plan.md:1763`), `docs/contracts.md` row `Budget gate`, constitution.md v1.1 §2.V (fail-closed
complete mediation), §2.VI (observability is never a disclosure channel).
Deployed origin: **https://agent-sovereignty-origin-b.pages.dev** (Cloudflare Pages project
`agent-sovereignty-origin-b`, Free plan). No push, no commit, no new dependency (Node 22 built-in
`node:sqlite` only, inside tests).

## S# covered

**S6** — the publisher-funded inference proxy Function with the signed short-lived session token,
the hard caps (400 output / 16,000 input / 8 turns / 6 tool calls), the per-IP application
counter, the atomic D1 daily counter and worst-case-cost reservation checked before every
provider call, the kill-switch flag and the provider-side backstop.

Covered and observed: every offline acceptance test (`UT-PROXY-01`, `IT-PROXY-02`,
`UT-BUDGET-01`, `IT-BUDGET-02`), the live deployment of the proxy beside the existing backend,
the live caps/session/refusal/kill-switch checks and the published-artifact key scan.

**Closed 2026-12-19 (see "Resolution"):** the admitted provider request and the live
concurrency check of the daily cap are now observed live — D1 database created, schema applied,
`INFERENCE_DB` bound to the Pages project, `D1 Read` added to the token (the query endpoint
accepts `D1 Read`, so `D1: Edit` was not needed) and the probe exited 0 with `OK: 14/14`. The
original blocked observation of 2026-12-17 is kept below together with the resolution.

## What was built

### `scenario/origin-b/inference-proxy.js` — the controller (shared by Node tests and the Function)

- **Paths**: `POST /api/inference/session` (signed short-lived session token issued on page load),
  `POST /api/inference/chat/completions` (the proxy the runtime's `LlmClient` posts to),
  `GET /api/inference` (public metadata: caps and model ids only, no binding, no key).
- **Provider key custody**: `OPENCODE_API_KEY` is read only from `context.env` through
  `configFromEnv(env)`; the controller is the only caller of the provider. A missing key refuses
  `config-missing` (503) before any D1 row or provider call. Refusals are the fixed sanitised
  shape `{ok:false, decision:"deny", reasonCode}`; the provider's reply (which carries account
  metadata) and the provider session header never reach the client.
- **Session token**: `v1.<base64url(payload)>.<base64url(HMAC-SHA256)>` signed with
  `INFERENCE_SESSION_SIGNING_KEY` from `context.env`. Payload `{v, sid, iph, iat, exp}` where
  `sid` is 16 random bytes hex and `iph` is a keyed hash (HMAC with the signing key) of the client
  address. TTL 900 s (clamped to 900 s maximum), clock skew 120 s. Missing, invalid, tampered,
  expired or other-IP tokens refuse `session-token-*` / `session-ip-mismatch` before any provider
  call.
- **Hard caps** (`NFR-11`, constants, never raised by configuration): `MAX_OUTPUT_TOKENS = 400`
  (a request asking more refuses `output-cap-exceeded`; the provider is always called with
  `max_tokens <= 400`), `MAX_INPUT_TOKENS = 16000` (deterministic estimate: serialised UTF-8
  bytes / 4 rounded up + 4 tokens per message + 8; over the cap refuses `input-cap-exceeded`),
  `MAX_TURNS_PER_SESSION = 8` (rows in the ledger for the session hash; the 9th refuses
  `session-turn-cap`), `MAX_TOOL_CALLS_PER_SESSION = 6` (each call counted once; the 7th refuses
  `tool-call-cap-exceeded`).
- **Per-IP application counter**: keyed by `ip_hash = HMAC(signingKey, "ip:" + client address)`;
  the address comes from `CF-Connecting-IP` (fallback `x-forwarded-for`, else `unknown`) and is
  never stored or returned. Default limit 60 requests per IP per UTC day, overridable downward
  only (`INFERENCE_PER_IP_DAILY_LIMIT`). At the limit: `per-ip-limit-reached` (429).
- **Kill switch**: `INFERENCE_KILL_SWITCH` binding (truthy for `1/on/true/yes`; deployed value
  `0`). On: `kill-switch-on` (503) on both the session endpoint and the chat endpoint, before any
  D1 row or provider call.
- **Atomic budget gate** (`NFR-13`, `INV-27`): the check and the reservation are **one**
  conditional SQL statement on the D1 binding, executed **before** the provider call:

  ```sql
  INSERT INTO budget_ledger (reservation_id, day, week, ip_hash, session_hash,
                             reserved_nano, amount_nano, state, created_at, updated_at)
  SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?6, 'reserved', ?7, ?7
  WHERE (SELECT COALESCE(SUM(amount_nano), 0) FROM budget_ledger WHERE day = ?2) + ?6 <= ?8
    AND (SELECT COALESCE(SUM(amount_nano), 0) FROM budget_ledger WHERE week = ?3) + ?6 <= ?9
    AND (SELECT COALESCE(SUM(amount_nano), 0) FROM budget_ledger) + ?6 <= ?10
    AND (SELECT COUNT(*) FROM budget_ledger WHERE ip_hash = ?4 AND day = ?2) < ?11
    AND (SELECT COUNT(*) FROM budget_ledger WHERE session_hash = ?5) < ?12
  ```

  `?6` is the worst-case reservation `16,000 × 100 + 400 × 500 = 1,800,000 nano-USD = $0.0018`;
  `?8/?9/?10` are the daily ($2), weekly ($10) and project ($25) caps in nano-USD from D-T008-1
  (overridable downward only); `?11` the per-IP limit; `?12` the 8-turn cap. `meta.changes === 1`
  admits the request; `0` refuses it and a **read-only** diagnostic then picks the reason code
  (`daily-`/`weekly-`/`project-budget-reached`, `per-ip-limit-reached`, `session-turn-cap`). A
  statement that throws (unreadable or unwritable counter, missing binding) refuses
  `budget-unavailable` (503) — the provider call is refused, not attempted.
- **Reconciliation**: after an admitted provider call, the row's `amount_nano` is replaced by
  the cost of the provider's reported usage (`prompt_tokens × 100 + completion_tokens × 500`
  nano-USD), which releases the unused part of the reservation back to the budget; a reported
  usage above the reservation is charged at the reported amount. Without reported usage, the
  worst-case reservation stays (conservative). A reconciliation write failure leaves the
  worst-case reservation in place.
- **Fallback model**: attempts are `[primary, fallback]` for a primary-model request; each
  attempt performs its own atomic reservation before its provider call, so two provider attempts
  are covered by two reservations.
- **Provider call**: `POST https://opencode.ai/inference/go/openai/v1/chat/completions`, headers
  `Authorization: Bearer <OPENCODE_API_KEY>` and `x-opencode-session: ses_<24 hex>` (derived per
  proxy session from the signing key and the session id; accepted by the gateway, never returned),
  body `{model, messages, max_tokens, stream:false, tools?}`. The completion is sanitised to
  `{id, object, created, model, choices, usage}`; when the client asks for `stream:true` (the
  runtime's `LlmClient`) the completion is framed as an SSE stream.

### `functions/api/inference/[[path]].js` — the deployable Pages Function entry

One catch-all route module on origin B's existing Pages project: reads `context.env` through
`configFromEnv`, delegates to `createInferenceProxy`, exports `onRequestGet`, `onRequestPost` and
`onRequestOptions`. It holds no key literal, instantiates no Biscuit wasm, and imports no other
route module.

### D1 schema (the only storage binding, `[D7]`)

`INFERENCE_D1_SCHEMA` (applied to the live D1 database `6908e810-0484-4021-a5fb-f005695700cc`
on 2026-12-19; see "Resolution"):

| Table | Columns | Purpose |
| --- | --- | --- |
| `budget_ledger` | `reservation_id TEXT PRIMARY KEY, day TEXT, week TEXT, ip_hash TEXT, session_hash TEXT, reserved_nano INTEGER, amount_nano INTEGER, state TEXT, created_at INTEGER, updated_at INTEGER` | the budget reservation/reconciliation ledger **and** the counters: `SUM(amount_nano)` per day/week/project is the committed budget, the per-IP row count is the per-IP counter, the per-session row count is the turn counter |
| indexes | `budget_ledger_day_idx(day)`, `budget_ledger_week_idx(week)`, `budget_ledger_ip_day_idx(ip_hash, day)`, `budget_ledger_session_idx(session_hash)` | lookup for the atomic statement |

No personal data, authorization, credential, conversation, prompt, message or raw client address
column exists (`UT-BUDGET-01` asserts it); the address and the session id appear only as hashes.

### Manifests and declarations

- `scenario/origin-a|b|c/agent-manifest.json`: `llm_router` now declares
  `base_url: "https://agent-sovereignty-origin-b.pages.dev/api/inference"`,
  `publisher_funded: true`, `model: "claude-haiku-5-5"`, `fallback_model: "gpt-6-luna"`, with
  `byok_router` kept at `https://api.otari.ai/api/v1` (a visitor's own key never reaches the
  proxy — `build_network.mjs` enforces the different URL).
- `scenario/origin-b/relocation_service.hocon`: `llm_config.model_name` changed from the
  placeholder `alibaba/qwen3.8-flash` to the confirmed `claude-haiku-5-5`;
  `relocation_service.network.json` regenerated by `vendor/scripts/build_network.mjs`
  (`--check` exits 0 for all three origins; `agent-mcp.json` and `.well-known/**` stayed
  byte-identical).

### Bindings on the Pages project

| Binding | Kind | State |
| --- | --- | --- |
| `OPENCODE_API_KEY` | encrypted secret binding | set (value never printed, logged or written) |
| `INFERENCE_SESSION_SIGNING_KEY` | encrypted secret binding | set (fresh random 48 bytes, value never printed) |
| `INFERENCE_KILL_SWITCH` | binding | `0` (off) after the kill-switch cycle |
| `INFERENCE_DB` | D1 binding | bound 2026-12-19 to D1 database `agent-sovereignty-inference-budget` (`6908e810-0484-4021-a5fb-f005695700cc`) |
| `INFERENCE_DAILY_BUDGET_NANO` | binding | set to the temporary cycle cap `3600000` during `--budget-cycle`, restored to `2000000000` ($2/day, D-T008-1) at the end |

The nine T-035 bindings were left untouched; `GET /api/session-certificate` still answers
`200 authenticated=false` and `POST /api/mcp` still answers `initialize`.

## Provider facts confirmed live at T-036 (and discrepancies with D-T008-1)

All observations were made with the provider key from the inherited environment, never printed.

| Question | Observed |
| --- | --- |
| Model list | `GET https://opencode.ai/inference/v1/models` → **200**, 103 models; `GET https://opencode.ai/inference/go/openai/v1/models` → **200**, 37 models |
| Primary model id | `claude-haiku-5-5` present (canonical id `anthropic/claude-haiku-5-5`); Chat Completions accepted it (200) |
| Fallback model id | **Discrepancy**: D-T008-1 recorded `openai/gpt-6-luna`. The model list's id is `gpt-6-luna` (canonical id `openai/gpt-6-luna`), and Chat Completions with `openai/gpt-6-luna` answers `400 "Model openai/gpt-6-luna isn't included in OpenCode Go"`. `gpt-6-luna` answers **200**. Configuration adapted to `gpt-6-luna` |
| Gateway path | `https://opencode.ai/inference/go/openai/v1/chat/completions` → **200** (as D-T008-1). `https://opencode.ai/inference/v1/chat/completions` answers `402` balance-empty (the non-Go path is unusable, as recorded) |
| Session header | Without `x-opencode-session`: `400 {"type":"error","error":{"type":"MissingSessionID",...}}`. With a `ses_` value derived by the proxy: **200**. The proxy adds it; the runtime's `LlmClient` does not send it |
| List price | A probe completion (12 prompt + 4 completion tokens) reported `opencode.list_cost: 0.0000032` = 12 × $0.10/M + 4 × $0.50/M — matches D-T008-1 |

## Rules and tests (one deterministic test per rule)

18 tests added; none existing test was weakened.

| # | Rule | Test |
| --- | --- | --- |
| 1 | **UT-PROXY-01**: each hard cap (output over 400, input over 16,000, 9th turn, 7th tool call) and an unknown model refuse before any provider call with a reason code, no ledger row, fixed refusal shape. | `tests/unit/t-036-proxy-caps.test.mjs` — `UT-PROXY-01 each hard cap refuses before any provider call with a reason code` |
| 2 | **UT-PROXY-01 / NFR-11**: the kill switch refuses both the session endpoint and the chat endpoint before any provider call; off admits the same token. | same file — `UT-PROXY-01 the kill switch refuses before any provider call` |
| 3 | **UT-PROXY-01 / NFR-11**: the per-IP application counter refuses at its limit before any provider call; another client address has its own counter. | same file — `UT-PROXY-01 the per-IP application counter refuses at its limit` |
| 4 | **UT-PROXY-01 / NFR-11 / INV-27**: the global daily counter refuses at its limit before any provider call. | same file — `UT-PROXY-01 the global daily counter refuses at its limit` |
| 5 | **UT-PROXY-01 / INV-27**: the global daily counter never overshoots under concurrency (12 parallel requests, 3 admitted, 9 refused, no refused request reached the provider). | same file — `UT-PROXY-01 the global daily counter never overshoots under concurrency` |
| 6 | **UT-PROXY-01 / NFR-11**: the signed short-lived session token issued on page load is required, bound to the client address hash, short-lived (900 s) and refuses missing/invalid/tampered/expired tokens before any provider call. | same file — `UT-PROXY-01 the signed short-lived session token issued on page load is required and short-lived` |
| 7 | **IT-PROXY-02 / SEC-SECRET-01**: no provider key material in any repository file, client bundle or published artifact; the client bundle dirs hold no binding name and no provider gateway path; the Function reads the key from `context.env` only. | `tests/integration/t-036-proxy-key-custody.test.mjs` — `IT-PROXY-02 no provider key material exists in any repository file or client bundle` |
| 8 | **IT-PROXY-02**: a refused request makes zero provider calls through the deployable Function entry; the one admitted call goes to the gateway with the key from the binding and the derived `x-opencode-session`, and no response leaks either. | same file — `IT-PROXY-02 a refused request makes zero provider calls through the deployable Function entry` |
| 9 | **IT-PROXY-02 / NFR-11**: no provider key binding means no provider call (`config-missing`, fail-closed). | same file — `IT-PROXY-02 an unconfigured proxy fails closed: no provider key binding means no provider call` |
| 10 | **UT-BUDGET-01 / INV-27**: the reservation equals the worst-case cost ($0.0018 = 1,800,000 nano-USD) and is committed BEFORE the provider call; the row is reconciled against reported usage (3,500 nano-USD for 10 in + 5 out) and an oversized reported usage is charged at the reported amount. | `tests/unit/t-036-budget-gate.test.mjs` — `UT-BUDGET-01 the reservation equals the worst-case cost of the request and precedes the provider call` |
| 11 | **UT-BUDGET-01 / INV-27**: the difference against reported usage is released back to the budget (a cap of one reservation plus one actual cost admits the second request; the third breaching request refuses with zero provider calls). | same file — `UT-BUDGET-01 the difference against reported usage is released back to the budget` |
| 12 | **UT-BUDGET-01 / INV-27**: an unreadable counter, an unwritable counter, a missing D1 binding and a failed diagnostic refusal all refuse with zero provider calls. | same file — `UT-BUDGET-01 an unreadable or unwritable counter refuses with zero provider calls` |
| 13 | **`[D7]`**: the D1 schema holds only budget counters and the reservation ledger (no personal data, authorizations, credentials, conversations, prompts, raw address). | same file — `UT-BUDGET-01 the D1 schema holds only budget counters and the reservation ledger` |
| 14 | **IT-BUDGET-02 / INV-27**: 16 parallel requests against a cap of 4 worst-case reservations admit exactly 4, refuse 12 `daily-budget-reached`, call the provider 4 times, never exceed the cap, and perform exactly one atomic gate statement per request. | `tests/integration/t-036-budget-concurrency.test.mjs` — `IT-BUDGET-02 parallel requests against the same budget never exceed the cap and no breaching request is executed` |
| 15 | **IT-BUDGET-02 / INV-27**: a budget below one worst-case reservation refuses every parallel request before any provider call, zero ledger rows. | same file — `IT-BUDGET-02 a budget below one worst-case reservation refuses every parallel request before any provider call` |
| 16 | **D-T008-1 confirmation**: gateway URL, session header name, model ids, caps and token version are the confirmed ones. | `tests/unit/t-036-manifests.test.mjs` — `the provider gateway, model ids and hard caps match D-T008-1 as confirmed live at T-036` |
| 17 | **`[P2]` manifests**: the three manifests point their publisher-funded router at the proxy with the confirmed model ids, `byok_router` unchanged and different, no placeholder model in the manifest/discovery copies. | same file — `the three manifests point their publisher-funded router at the proxy with the confirmed model ids` |
| 18 | **Entry structure**: the deployable Function is a route module with no provider key literal and no wasm of its own. | same file — `the deployable inference proxy Function is a route module with no provider key literal` |

The D1-shaped fake used by UT-PROXY-01 / UT-BUDGET-01 / IT-BUDGET-02 is
`tests/helpers/d1-fake.mjs`: it runs the **real** SQL statements of the controller against a real
in-memory SQLite (`node:sqlite`) and yields one macrotask before each statement executes, so a
check-then-use window written as two JavaScript statements would be exposed while the single
conditional statement stays atomic. It also injects statement failures for the
unreadable/unwritable counter cases and exposes the ledger rows for observation.

## Commands and observed output

Working directory: repository root. Runner: Node v22.23.1 built-in `node:test`.

### RED — the new rule tests before the feature existed

```
$ node --test tests/unit/t-036-proxy-caps.test.mjs tests/unit/t-036-budget-gate.test.mjs \
    tests/unit/t-036-manifests.test.mjs tests/integration/t-036-proxy-key-custody.test.mjs \
    tests/integration/t-036-budget-concurrency.test.mjs
ERR_MODULE_NOT_FOUND ... scenario/origin-b/inference-proxy.js
# tests 5
# pass 0
# fail 5
exit code 1
```

### GREEN — the new rule tests after the implementation

```
$ node --test tests/unit/t-036-proxy-caps.test.mjs tests/unit/t-036-budget-gate.test.mjs \
    tests/unit/t-036-manifests.test.mjs tests/integration/t-036-proxy-key-custody.test.mjs \
    tests/integration/t-036-budget-concurrency.test.mjs
# tests 18
# pass 18
# fail 0
exit code 0
```

### PRESERVE — full suite, e2e, conformance, network artifacts

```
$ node --test tests/unit/*.test.mjs tests/integration/*.test.mjs tests/property/*.test.mjs
# tests 260
# pass 260
# fail 0
exit code 0
```

`260 = 242 pre-existing + 18 new`.

```
$ node --test tests/e2e/*.test.mjs
# tests 4
# pass 4
# fail 0
exit code 0

$ node scripts/conformance.mjs
OK: 42/42 checks passed
exit code 0

$ node vendor/scripts/build_network.mjs --check scenario/origin-a/sovereign_wallet.hocon --manifest scenario/origin-a/agent-manifest.json
OK: these files are up to date ... exit 0
$ node vendor/scripts/build_network.mjs --check scenario/origin-b/relocation_service.hocon --manifest scenario/origin-b/agent-manifest.json
OK: these files are up to date ... exit 0
$ node vendor/scripts/build_network.mjs --check scenario/origin-c/transport_company.hocon --manifest scenario/origin-c/agent-manifest.json
OK: these files are up to date ... exit 0
```

### Local workerd simulation (`npx wrangler pages dev`, schema applied to a local D1)

Before deploying, the exact Function bundle was run under workerd with the local D1 schema and
throwaway bindings: `GET /api/inference → 200`, `POST /api/inference/session → 200` (token with
three parts), `POST /api/inference/chat/completions` without a token `→ 401 session-token-missing`,
with a token and `max_tokens: 401 → 400 output-cap-exceeded`, and an admitted request with the
throwaway provider key `→ 502 provider-error` (the atomic reservation was inserted and the
provider call was attempted).

## Live deployment and probe

Deployed with `npx wrangler pages deploy scenario/origin-b --project-name
agent-sovereignty-origin-b --branch main` (the repository-root `functions/` is the Pages Function
bundle). Secrets uploaded with `npx wrangler pages secret put <NAME> --project-name
agent-sovereignty-origin-b` on stdin (`OPENCODE_API_KEY`, `INFERENCE_SESSION_SIGNING_KEY`,
`INFERENCE_KILL_SWITCH=0`); no secret value appears in any output or file.

```
$ node scripts/t-036-live-probe.mjs --kill-switch-cycle
PASS [published-no-key] no provider key material in 10 published artifacts (/:200 /index.html:200 /site.js:200 /app.js:200 /agent-manifest.json:200 /runtime/llm.js:200 /runtime/engine.js:200 /inference-proxy.js:200 /mcp-backend.js:200 /session-certificate-endpoint.js:200)
PASS [metadata] GET /api/inference -> 200 caps={"max_input_tokens":16000,"max_output_tokens":400,"max_turns":8,"max_tool_calls":6} models={"primary":"claude-haiku-5-5","fallback":"gpt-6-luna"}
PASS [session-issued] POST /api/inference/session -> 200 ttl=900 expires_at=2026-12-17T22:09:04.000Z
PASS [refusal-no-token] 401 {"ok":false,"decision":"deny","reasonCode":"session-token-missing"}
PASS [refusal-output-cap] 400 {"ok":false,"decision":"deny","reasonCode":"output-cap-exceeded"}
PASS [refusal-input-cap] 400 {"ok":false,"decision":"deny","reasonCode":"input-cap-exceeded"}
PASS [refusal-tool-cap] 400 {"ok":false,"decision":"deny","reasonCode":"tool-call-cap-exceeded"}
PASS [refusal-unknown-model] 400 {"ok":false,"decision":"deny","reasonCode":"model-not-allowed"}
PASS [refusal-sanitised-shape] every refusal carries exactly {ok, decision, reasonCode} and no provider data
BLOCKED [valid-request-admitted] 503 {"ok":false,"decision":"deny","reasonCode":"budget-unavailable"} — the atomic D1 budget gate is unbound or unreadable; the proxy refuses fail-closed and makes zero provider calls
BLOCKED [refusal-zero-provider-calls] no --account-id/--database-id given: the D1 ledger observation needs the Cloudflare D1 API (offline tests prove zero provider calls with a counting provider fetch)
PASS [preserve-t035-session-certificate] GET /api/session-certificate -> 200 authenticated=false
PASS [kill-switch-off-before] session before: 200
INFO  [secret] uploaded encrypted binding INFERENCE_KILL_SWITCH (value not shown)
INFO  [deploy] ✨ Deployment complete! ...
PASS [kill-switch-on-session] POST /api/inference/session -> 503 {"ok":false,"decision":"deny","reasonCode":"kill-switch-on"}
PASS [kill-switch-on-chat] POST /api/inference/chat/completions -> 503 {"ok":false,"decision":"deny","reasonCode":"kill-switch-on"}
INFO  [secret] uploaded encrypted binding INFERENCE_KILL_SWITCH (value not shown)
INFO  [deploy] ✨ Deployment complete! ...
PASS [kill-switch-restored] session after restore: 200
INCOMPLETE: 14/16 passed, 0 failed, 2 blocked
exit code 2
```

The kill switch is back at `0` on the live project. `POST /api/mcp` (`initialize`) still answers
`200` with the T-035 backend after the deployment.

`--budget-cycle` (the live daily-cap concurrency check) is part of the same script and is blocked
by the same missing D1 binding; it uploads a temporary `INFERENCE_DAILY_BUDGET_NANO`, fires 8
parallel valid requests, asserts the refusal reasons and reads the ledger through the D1 API.

## The D1 blocker (exact observations, 2026-12-17)

Every D1 operation is denied for the supplied Cloudflare API token:

```
$ curl -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" https://api.cloudflare.com/client/v4/user/tokens/verify
{"result":{"id":"9e6019e3f913e55c2c7a32baa337bcaf","status":"active"},"success":true}
$ curl -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" https://api.cloudflare.com/client/v4/accounts/bbc9d0d0fbc1247fd3e3f4aa27c60834/pages/projects/agent-sovereignty-origin-b
http=200
$ curl -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" https://api.cloudflare.com/client/v4/accounts/bbc9d0d0fbc1247fd3e3f4aa27c60834/d1/database
http=401 {"result":null,"success":false,"errors":[{"code":10000,"message":"Authentication error"}]}
$ curl -X POST -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H "Content-Type: application/json" \
    -d '{"name":"agent-sovereignty-inference-budget"}' https://api.cloudflare.com/client/v4/accounts/bbc9d0d0fbc1247fd3e3f4aa27c60834/d1/database
http=401 {"result":null,"success":false,"errors":[{"code":10000,"message":"Authentication error"}]}
$ npx wrangler d1 create agent-sovereignty-inference-budget
ERROR A request to the Cloudflare API (/accounts/bbc9d0d0fbc1247fd3e3f4aa27c60834/d1/database) failed.
Authentication error [code: 10000]
```

The token is active and has Pages access (the deploy succeeds, the Pages project reads 200); it
lacks the D1 permission (`D1: Edit`) that D-T008-2 names for the `[D7]` binding. No substitute
storage was used: KV is rejected by `[O12]` and `[D7]` allows D1 only, and fail-closed was not
weakened to get a green run.

Remaining steps once the token carries `D1: Edit` (or the owner supplies a D1 database id):

1. `npx wrangler d1 create agent-sovereignty-inference-budget` → database id.
2. Apply `INFERENCE_D1_SCHEMA` (`node -e 'import("./scenario/origin-b/inference-proxy.js").then(m => ...)'`
   to a SQL file in the system temp directory, then `npx wrangler d1 execute <name> --remote --file=<tmp>`).
3. Bind it to the Pages project as `INFERENCE_DB` (`deployment_configs.production.d1_databases`
   through the Cloudflare API, or the dashboard) and redeploy.
4. `node scripts/t-036-live-probe.mjs --budget-cycle --account-id <id> --database-id <uuid>` and a
   final probe without `--kill-switch-cycle` (expected `OK: 12/12`).

## Resolution (2026-12-19)

Owner route: `npx wrangler login` (OAuth) for the CLI, and the existing token `AGENT_SOVEREIGNTY`
(`9e6019e3f913e55c2c7a32baa337bcaf`) got **`Account · D1 · Read`** added — not `D1: Edit`. The
probe's only D1 API calls are read-only `SELECT COUNT(*) ...` queries through
`POST /accounts/{account_id}/d1/database/{database_id}/query`
(`scripts/t-036-live-probe.mjs:228-232`, call sites 388/390/500), and Cloudflare's API reference
lists `D1 Read` among the token permissions accepted by that endpoint (`D1 Read` grants read
access to D1).

1. `npx wrangler d1 create agent-sovereignty-inference-budget` → database id
   `6908e810-0484-4021-a5fb-f005695700cc`. The token lacks `D1: Edit`, so wrangler ran with the
   OAuth login (with `CLOUDFLARE_API_TOKEN` exported, wrangler uses the token instead).
2. `INFERENCE_D1_SCHEMA` applied to the remote database. `wrangler d1 execute --file` failed in
   this environment with `fetch failed` at the upload step; the same SQL passed through
   `wrangler d1 execute agent-sovereignty-inference-budget --remote --command "<schema sql>"` and
   created `budget_ledger` and its four indexes (verified in `sqlite_master`).
3. `INFERENCE_DB` bound to Pages project `agent-sovereignty-origin-b` via the dashboard
   (Settings → Bindings → D1 database → variable name `INFERENCE_DB`), then
   `npx wrangler pages deploy scenario/origin-b --project-name agent-sovereignty-origin-b --branch main`.
4. Live probe with `--budget-cycle` — `OK: 14/14`, exit 0:

```
$ NODE_OPTIONS="--require /tmp/pin-origin-b.cjs" node scripts/t-036-live-probe.mjs --budget-cycle \
    --account-id bbc9d0d0fbc1247fd3e3f4aa27c60834 \
    --database-id 6908e810-0484-4021-a5fb-f005695700cc
PASS [published-no-key] no provider key material in 10 published artifacts (/:200 /index.html:200 /site.js:200 /app.js:200 /agent-manifest.json:200 /runtime/llm.js:200 /runtime/engine.js:200 /inference-proxy.js:200 /mcp-backend.js:200 /session-certificate-endpoint.js:200)
PASS [metadata] GET /api/inference -> 200 caps={"max_input_tokens":16000,"max_output_tokens":400,"max_turns":8,"max_tool_calls":6} models={"primary":"claude-haiku-5-5","fallback":"gpt-6-luna"}
PASS [session-issued] POST /api/inference/session -> 200 ttl=900 expires_at=2026-12-19T18:57:59.000Z
PASS [refusal-no-token] 401 {"ok":false,"decision":"deny","reasonCode":"session-token-missing"}
PASS [refusal-output-cap] 400 {"ok":false,"decision":"deny","reasonCode":"output-cap-exceeded"}
PASS [refusal-input-cap] 400 {"ok":false,"decision":"deny","reasonCode":"input-cap-exceeded"}
PASS [refusal-tool-cap] 400 {"ok":false,"decision":"deny","reasonCode":"tool-call-cap-exceeded"}
PASS [refusal-unknown-model] 400 {"ok":false,"decision":"deny","reasonCode":"model-not-allowed"}
PASS [refusal-sanitised-shape] every refusal carries exactly {ok, decision, reasonCode} and no provider data
PASS [valid-request-admitted] POST /api/inference/chat/completions -> 200 model=claude-haiku-5-5 usage={"prompt_tokens":10,"completion_tokens":13,"total_tokens":23}
PASS [refusal-zero-provider-calls] ledger rows 4 -> 4, committed 391600 -> 391600 nano-USD across a refused request
PASS [preserve-t035-session-certificate] GET /api/session-certificate -> 200 authenticated=false
INFO  [secret] uploaded encrypted binding INFERENCE_DAILY_BUDGET_NANO (value not shown)
INFO  [deploy] Deployment complete! ...
PASS [daily-cap-concurrency-refusals] parallel=8 admitted=1 refused=7 reasons=["daily-budget-reached"] cap_nano=3600000
PASS [daily-cap-never-exceeded] ledger rows=5 committed=592900 nano-USD <= cap 3600000
INFO  [budget-cycle] refused responses carry no provider data: true
INFO  [secret] uploaded encrypted binding INFERENCE_DAILY_BUDGET_NANO (value not shown)
INFO  [deploy] Deployment complete! ...
OK: 14/14 live T-036 checks passed
```

At the end of `--budget-cycle` the probe restores `INFERENCE_DAILY_BUDGET_NANO` to `2000000000`
($2/day, D-T008-1) and redeploys; `INFERENCE_KILL_SWITCH` stays `0`.

Environment notes (not code changes):
- **Network block on the resolved `pages.dev` IPs**: on this network
  `agent-sovereignty-origin-b.pages.dev` resolves to `188.114.96.5` / `188.114.97.5` (and IPv6
  `2a06:98c1:3120::5`), and those Cloudflare addresses are intercepted by a court-ordered La Liga /
  Telefónica block (HTTP notice page, self-signed TLS certificate `CN=core1.netops.test`); Node
  fetch reports `fetch failed` (`self-signed certificate`). The unchanged probe ran with a
  process-local DNS pin to another Cloudflare anycast edge IP (`104.21.33.151`) through a
  temporary preload outside the repository (`/tmp/pin-origin-b.cjs`); URL, SNI and Host stay the
  canonical ones and TLS verifies.
- **Token source**: the token value lives in the Windows environment variable
  `CLOUDFLARE_API_TOKEN_AGENT_SOVEREIGNTY` and was exported into the WSL shell via
  `cmd.exe /c 'echo %CLOUDFLARE_API_TOKEN_AGENT_SOVEREIGNTY%'`; it is never written to a
  repository file.

## Declared limits

- **`[L22]`** abuse control is application-level, not a hard platform limiter: what bounds the
  spend is the atomic global daily counter checked before every provider call, the hard caps, the
  kill switch and the provider-side backstop. KV (eventually consistent, one write/s/key) cannot
  hold the atomic counter (`[O12]`); no Turnstile, no Durable Object, no paid-plan cross-location
  limiter (S-w). The D1 Free-tier limit of 100,000 row writes/day applies: each admitted provider
  attempt adds one ledger row.
- **`[L23]`** Cloudflare Free-plan quota: Pages Functions count against the Workers quota
  (100,000 requests/day, 10 ms CPU, 50 subrequests). One proxy invocation performs one HMAC check,
  one D1 statement and one provider subrequest; the CPU cost was not measured here
  (`SUB-QUOTA-01`, T-050).
- **`[L12]`** a value in a prompt is disclosed to the provider (OpenCode Go in this configuration).
- **Input cap is an estimate**: `estimateInputTokens` (bytes/4 + per-message overhead) bounds the
  request size; the provider's tokenizer is not available in the Function. The budget reservation
  always assumes the full 16,000 input tokens regardless of the estimate.
- **Session issuance is not rate-limited on its own**: an attacker can request many session
  tokens, but every admitted provider call still consumes the per-IP daily counter (60/day) and
  the atomic global budget; the token only binds a client address hash to the per-session
  turn/tool caps.
- **Browser wiring landed in T-034**: this slice could not edit the origin page scripts, so the
  page-load `POST /api/inference/session` call and the `x-inference-session` header were added
  afterwards by T-034 in `scenario/origin-a/inference-client.js` (with a deterministic scripted
  fallback when the proxy refuses `budget-unavailable`). Before that landing a browser turn
  without a token was refused `session-token-missing` (fail-closed, no provider call).
- **Network artifact placeholder model resolved in this slice**: `scenario/origin-a/sovereign_wallet.hocon|.network.json`
  and `scenario/origin-c/transport_company.hocon|.network.json` were updated to
  `model_name: claude-haiku-5-5` and their discovery copies regenerated with
  `vendor/scripts/build_network.mjs` (`--check` exits 0 for all three origins), matching origin B.
- **Page-edge rollout**: a Pages deployment rolls out across edge isolates over a few seconds;
  the live probe confirms a state change on consecutive requests instead of a single one.
- **Committed locally as `2c71fc9`; no push.**

## Follow-up 2026-12-19 — independent verify of the closed S6 evidence and the session tool-call counter

An independent `gentle-ai-verify` of S6 against this evidence returned: IT-PROXY-02, UT-BUDGET-01
and IT-BUDGET-02 MET offline (270/270 unit+integration+property, `scripts/conformance.mjs` 42/42);
UT-PROXY-01 partially met — the 6-tool-call cap was enforced only on the current request body
(`countToolCalls(body.messages)`), while the runtime does not carry tool messages between
top-level turns (`scenario/origin-a/runtime/engine.js:609-614`), so seven one-tool-call turns in
one session were all admitted with seven provider calls. Live re-observation stayed unverified; the
recorded live Resolution (OK: 14/14) is consistent with the code.

Fix: `budget_ledger` gains a `tool_calls` counter column (`INFERENCE_D1_SCHEMA`); the ONE atomic
`RESERVE_SQL` gate now also requires
`(SELECT COALESCE(SUM(tool_calls), 0) FROM budget_ledger WHERE session_hash = ?5) + ?13 <= ?14`, so
the seventh tool call of a session is refused before any provider call, and `DIAGNOSE_SQL` names
`tool-call-cap-exceeded` for it. `INFERENCE_D1_MIGRATIONS` carries the one
`ALTER TABLE budget_ledger ADD COLUMN tool_calls INTEGER NOT NULL DEFAULT 0` statement for an
existing database. Durable regression test: `tests/unit/t-036-tool-call-session-cap.test.mjs`
(RED on the pre-fix proxy, GREEN after: 7 one-tool turns → 6 admitted, 7th refused 400
`tool-call-cap-exceeded`, 6 provider calls).

Advisories left as declared: a fallback-model attempt still consumes a second ledger row and
per-IP count for one request (and now a second `tool_calls` row), so the session counters advance
conservatively; `scripts/t-036-live-probe.mjs:488,514` `noProviderCallObserved` is never populated.

Live closure (2026-12-21, owner go-ahead): the migration and the deploy went together.
1. `wrangler d1 execute agent-sovereignty-inference-budget --remote --command "ALTER TABLE
   budget_ledger ADD COLUMN tool_calls INTEGER NOT NULL DEFAULT 0"` (OAuth login, `d1` write):
   `has_col=1`, rows 5, committed 592900 nano-USD, tools 0 before the deploy.
2. `wrangler pages deploy scenario/origin-b --project-name agent-sovereignty-origin-b --branch main`
   (OAuth login, `pages` write): deployment complete (51 assets unchanged, Functions bundle
   uploaded); every could-not-deploy window was closed because the old code ignores the new column.
3. Live probe `node scripts/t-036-live-probe.mjs --budget-cycle --account-id
   bbc9d0d0fbc1247fd3e3f4aa27c60834 --database-id 6908e810-0484-4021-a5fb-f005695700cc` (with the
   temporary /tmp DNS-pin preload for the blocked pages.dev IPs and `CLOUDFLARE_API_TOKEN` taken
   from the Windows environment variable, never written to the repo): **OK: 14/14, exit 0** —
   valid request admitted 200 `claude-haiku-5-5` usage 10/13; refused request ledger rows 6→6,
   committed 600400→600400 nano-USD; parallel daily-cap run admitted=3 refused=5
   (`daily-budget-reached`) cap 3600000; committed 1159300 <= 3600000; `INFERENCE_DAILY_BUDGET_NANO`
   restored to 2000000000 and redeployed.
4. Live cross-turn tool-call check (temporary script outside the repo): one session, 7 turns each
   carrying one `role:"tool"` message → statuses `[200,200,200,200,200,200,400]`, the 7th refused
   `{"ok":false,"decision":"deny","reasonCode":"tool-call-cap-exceeded"}`; D1 ledger before 9 rows /
   tools 0 / committed 1159300 nano-USD, after 15 rows / tools 6 / committed 1234300 nano-USD — one
   row and one reconciled provider cost per admitted turn, none for the refused 7th.
