# T-050 — deploy the three origins on three distinct `.pages.dev` origins

Task: plan T-050 (S1 of `odd/tasks/phase5.md`). Date: 2026-12-21. Branch:
`feat/phase5-deployment-delivery`.
Scope: deploy `scenario/origin-a`, `scenario/origin-b`, `scenario/origin-c` to three
Cloudflare Pages projects; wire partner URLs to the deployed origins; run live
`CT-MAN-01`/`CT-SEC-01` probes; record `SUB-QUOTA-01` Function invocation, subrequest and CPU
observations.

## Cloudflare projects

`npx wrangler@4.174.0 pages project list` (token from the Windows session environment, account
`bbc9d0d0fbc1247fd3e3f4aa27c60834`; no token value recorded) showed `agent-sovereignty-origin-a`
and `agent-sovereignty-origin-b` already existing and no origin-c project.

Created origin-c with the T-007 pattern:

```
npx wrangler@4.174.0 pages project create agent-sovereignty-origin-c --production-branch main --force
→ Successfully created the 'agent-sovereignty-origin-c' project
```

Deployed production (`--branch main`) for each origin from the repository root (origin-b with
the repository-root `functions/` as the Functions bundle), then redeployed origin-a and
origin-c from inside their own directories so only origin-b carries the Functions bundle
(single serverless backend):

| Origin | Project | Production URL | Last deployment URL | Functions bundle |
| --- | --- | --- | --- | --- |
| A | `agent-sovereignty-origin-a` | https://agent-sovereignty-origin-a.pages.dev | https://d6b747a9.agent-sovereignty-origin-a.pages.dev | no (static only) |
| B | `agent-sovereignty-origin-b` | https://agent-sovereignty-origin-b.pages.dev | https://f9a05a24.agent-sovereignty-origin-b.pages.dev | yes (`functions/api/*`) |
| C | `agent-sovereignty-origin-c` | https://agent-sovereignty-origin-c.pages.dev | https://4e5c28b2.agent-sovereignty-origin-c.pages.dev | no (static only) |

Secrets/bindings previously provisioned on origin-b (T-035/T-036: nine certificate/MCP
bindings, `OPENCODE_API_KEY`, `INFERENCE_SESSION_SIGNING_KEY`, `INFERENCE_KILL_SWITCH`,
`INFERENCE_DB`, `INFERENCE_DAILY_BUDGET_NANO`) were left untouched and were not re-uploaded.
The three origins are distinct HTTPS origins with no custom domain (`[P1]`).

## Wiring change

Shipped scenario partner wiring moved from the loopback development conventions to the three
deployed origins (`https://agent-sovereignty-origin-a.pages.dev`,
`https://agent-sovereignty-origin-b.pages.dev`, `https://agent-sovereignty-origin-c.pages.dev`):

- `scenario/origin-a/agent-manifest.json` `allowed_peers` → B, C; `scenario/origin-b/agent-manifest.json` `allowed_peers` → C; origin-c stays `[]`.
- `scenario/origin-a/links.json` `relocation` → `https://agent-sovereignty-origin-b.pages.dev/relocation_service`, `transport` → `https://agent-sovereignty-origin-c.pages.dev/transport_company`; `scenario/origin-b/links.json` `transport` → `https://agent-sovereignty-origin-c.pages.dev/transport_company`.
- `scenario/origin-a/sovereign_wallet.hocon` + `sovereign_wallet.network.json` and `scenario/origin-b/relocation_service.hocon` + `relocation_service.network.json` `link_labels` follow the same URLs.
- `scenario/fixtures/*.json` and `scenario/fixtures/policy-declarations.json` (`origins.*.origin`, `destinations`, `forwards.to`) follow the same origins; byte-identical copies under `scenario/origin-a/fixtures/` and `scenario/origin-c/fixtures/` updated identically.
- Tests that asserted the old loopback values on the shipped scenario files were updated to
  the deployed origins (assertions kept, none removed): `tests/unit/t-030-scenario-fixtures.test.mjs`,
  `t-031-origin-a-page.test.mjs`, `t-032-origin-b-declarations.test.mjs`,
  `t-033-cross-origin-consent.test.mjs`, `t-033-origin-c.test.mjs`,
  `tests/e2e/t-033-consent-boundary.test.mjs`, `tests/adversarial/adv-model-01.test.mjs`,
  `tests/integration/helpers/{delegation-harness,peer-harness}.mjs`, `peer-01.test.mjs`,
  `peer-02.test.mjs`.

Observed after the change (Node v22.23.1): `pnpm test` **300/300** pass, 0 fail, exit 0 (33.76 s);
`node scripts/conformance.mjs` **42/42** exit 0; `node scripts/live-probes.mjs --self-test` **4/4**
exit 0; `node scripts/guarantee-matrix.mjs` exit 0 (9 guarantee rows, 5 mandatory blocks, 0
failures, 2 unresolved test ids, 0 polarity discrepancies, 3 documented gaps).

## Live `CT-MAN-01` / `CT-SEC-01` probes

```
node scripts/live-probes.mjs \
  --origin https://agent-sovereignty-origin-a.pages.dev \
  --origin https://agent-sovereignty-origin-b.pages.dev \
  --origin https://agent-sovereignty-origin-c.pages.dev
```

Exit 0, `OK: 33/33 live checks passed` — for each origin: HTTPS scheme; `agent-manifest.json`
answers 200 with `Access-Control-Allow-Origin: *`, parses as JSON and carries no `http://`
artifact URL; `links.json`, `runtime/index.js`, the network JSON and `/` answer 200 with CORS;
`validateNetwork()` errors=0; `links.json` version === 1. The three origins are distinct
hostnames. The public pages of the three origins were also read through the T-036 probe's
`published-no-key` check: no provider key material in any published artifact.

## Live Function probes after deploy

`scripts/t-035-live-probe.mjs` (probe-only, no secret rotation) against
`https://agent-sovereignty-origin-b.pages.dev` with issuer
`https://agent-sovereignty-origin-a.pages.dev` and the published root key
`ed25519/b455fc63c8751337c11617115067cdb86551aee7ab0cb82a950f345b6f57fcfb` (kid
`agent-sovereignty-2026-12-7a2bfbef`): **7/7** checks, exit 0.

`scripts/t-036-live-probe.mjs --origin https://agent-sovereignty-origin-b.pages.dev
--account-id bbc9d0d0fbc1247fd3e3f4aa27c60834 --database-id 6908e810-0484-4021-a5fb-f005695700cc`:
**12/12** checks, exit 0. Observed: `GET /api/inference` caps
`{"max_input_tokens":16000,"max_output_tokens":400,"max_turns":8,"max_tool_calls":6}`; session
token issued (ttl 900); refusals `session-token-missing`, `output-cap-exceeded`,
`input-cap-exceeded`, `tool-call-cap-exceeded`, `model-not-allowed` each refuse before any
provider call; one admitted request answered 200 with model `claude-haiku-5-5`
(`usage={"prompt_tokens":10,"completion_tokens":13,"total_tokens":23}`); a refused request
left the D1 ledger unchanged (rows 17 -> 17, committed 1,249,300 -> 1,249,300 nano-USD); the
T-035 session-certificate endpoint still answers 200.

## `SUB-QUOTA-01` — Function invocations, subrequests and CPU

### Recorded invocation trace

A `npx wrangler@4.174.0 pages deployment tail f9a05a24-0a96-4275-82fb-c2a6fe694038
--project-name agent-sovereignty-origin-b --format json` session was active while the two
Function probes above ran. It captured **17 Function invocations**, all `outcome: "ok"`, 0
exceptions, 0 log lines:

| Endpoint | Invocations | Statuses | CPU ms per invocation |
| --- | ---: | --- | --- |
| `GET /api/inference` | 3 | 200, 200, 200 | 0, 1, 0 |
| `POST /api/inference/session` | 1 | 200 | 2 |
| `POST /api/inference/chat/completions` | 7 | 401, 400, 400, 400, 400, 200, 400 | 2, 1, 0, 0, 0, 2, 1 |
| `GET /api/session-certificate` | 2 | 200, 200 | 0, 0 |
| `POST /api/session-certificate` | 2 | 200, 400 | 1, 0 |
| `POST /api/mcp` | 2 | 200, 200 | 1, 2 |

Totals from the tail: **17 invocations, total CPU 13 ms, max CPU 2 ms per invocation** (well
under the 10 ms Free-plan limit); the longest wall time was 521 ms on the one admitted
provider call. The 400/401 responses are the documented probe refusals, not errors; the tail
reports `outcome: "ok"` for all 17.

### Subrequest count per invocation

From the code path exercised (outbound `fetch` sites): `scenario/origin-b/session-certificate-endpoint.js`
and `scenario/origin-b/mcp-backend.js` make no outbound `fetch` → **0 subrequests** per
invocation; `scenario/origin-b/inference-proxy.js` checks the budget gate (`:822-823`) before
the only provider `fetch` (`:834`), so the 11 non-admitted inference invocations make **0**
provider calls and the one admitted `POST /api/inference/chat/completions` makes **1**
provider subrequest. Total across the recorded trace: **1 subrequest**, max **1 per invocation**
against the 50-per-invocation Free-plan limit.

### Free-plan comparison

Observed against the Free-plan quotas (100,000 requests/day, 10 ms CPU per invocation, 50
subrequests per invocation; D1 Free 100,000 row writes/day): a recorded trace of 17
invocations and 1 subrequest, max observed CPU 2 ms; the provider call is bounded by the
per-session caps and the atomic daily budget (`INFERENCE_DAILY_BUDGET_NANO` at $2/day,
D-T008-1), far below the quota. No design element assumes a Durable Object, a cross-location
limiter or a paid-plan feature.

### Dashboard usage read (owner)

Pending: the token has no analytics permission (Cloudflare GraphQL `workersInvocationsAdaptive`
answered `authorization denied`), so the dashboard read is supplied by the owner for the
window **2026-12-21 (UTC)** and recorded here:

- Workers & Pages → `agent-sovereignty-origin-b` metrics: requests, errors, CPU time.
- Workers & Pages account usage: Workers requests used vs 100,000/day.
- D1 `agent-sovereignty-inference-budget`: rows read/written vs 100,000 writes/day.
