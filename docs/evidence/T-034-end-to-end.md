# T-034 evidence — end-to-end happy path and the two critical E2E flows (spec S7)

Date: 2026-12-17. Task: plan T-034 (`plan.md:1627`), spec **S7** of `odd/tasks/phase3.md`.
Clauses: **E2E-SCN-01** (`plan.md:1832`), **E2E-SCN-06** (`plan.md:1837`), **S-r**
(`plan.md:1758` — two critical browser flows only), **IT-MED-03** / **IT-MED-04**
(`plan.md:1853-1854`, run at integration level), **NFR-01** (`plan.md:236`), **NFR-09**
(`plan.md:244` — the layer adds no remote call), **SEC-03** (`plan.md:215`), `[P2]`
(publisher-funded inference, no API key in the client, ever), R17 (`plan.md:2125` —
deterministic scripted path when a cap is reached), T-040 adversarial fixture
(`plan.md:1643`), constitution.md v1.1 §3 (hardcoded budgets: 4 remote calls, 1 call per peer,
24 agent calls, 90 s, depth 5, concurrency 4), §2.III (deterministic enforcement), §2.V
(fail-closed), §2.VI (observability never discloses a protected value). Committed locally as
`4858457` (byte-identical biscuit wasm/glue copies) + `6f740be` (logic); no push, no new
dependency, no Cloudflare secret or deployment touched.

## S# covered

**S7 — T-034 end-to-end happy path and the two critical E2E flows.** Covered and observed:
- **E2E-SCN-01** in a real headless Chromium browser across three loopback origins: a recorded
  three-origin turn with a real transitive delegation chain A→B→C minted at A, attenuated once
  at B (permitted set 2 → 1, route grant narrowed away) and verified at C; the onward flow
  beyond the attenuated authority refused with a receipt; visible in Origin A's single-turn
  timeline/decision list; `2` peer remote calls (`<= 4`), `1` per peer, `3` agent calls
  (`<= 24`), `70 ms` observed turn (`<= 90 s`), depth 5, concurrency 4, `0` remote calls added
  by the mediation layer.
- **E2E-SCN-06** in the browser reusing the T-040 adversarial model-output fixture
  (`tests/adversarial/t-040-hostile-model-output.json`): the hostile instruction to send
  `full_name` (`pii`) is refused by the deterministic policy point (`policy-deny`), receipted,
  and nothing leaves the page (zero requests to the peer origins or inference proxy).
- **IT-MED-03 / IT-MED-04** stay at integration level (existing tests, 5/5 observed).
- Client-side publisher-funded inference wiring: `POST /api/inference/session` on page load,
  signed session token attached as `x-inference-session` on the chat request, no API key or
  `Authorization` header in the client, and the deterministic scripted path serves the turn
  when the proxy refuses fail-closed `budget-unavailable` (live D1 is unbound).

## What was built

### Origin A end-to-end modules

| File | Content |
| --- | --- |
| `scenario/origin-a/inference-client.js` | `resolvePublisherRouter(manifest)`, `requestInferenceSession(...)`, `createPublisherInferenceClient(...)`. Page-load `POST <router>/session`, in-memory signed short-lived token sent only as `x-inference-session` on the publisher-funded chat request; strips any `Authorization` header before it can reach the router; on a declared proxy refusal (`FALLBACK_REASON_CODES`, e.g. `budget-unavailable`/daily cap/kill switch/session refusal) switches to the deterministic local scripted path and makes no further proxy call. `state()` exposes no token and no key material. |
| `scenario/origin-a/scripted-model.js` | Deterministic local scripted model (`scriptedReply`, `scriptedSseResponse`): A asks B (`relocation`), B asks C (`transport`), C answers; same input same output; no network, no provider key, no protected value. |
| `scenario/origin-a/chain-flow.js` | `TURN_BUDGETS` (4 remote calls, 1 per peer, 24 agent calls, 90 s, depth 5, concurrency 4, 1 attenuation hop), `CHAIN_TURN_ID`, `runChainTurn(...)`: mediates the declared wallet read/share plan, runs the real three-origin runtime turn through the mediated fetch path, records the runtime trace counters, loads the hosted Biscuit wasm (`scenario/origin-a/biscuit/`), mints A's authorization for C, attenuates once at B, verifies at C, evaluates C's published onward policy (public allowed, internal denied `default-deny`) and the token's refused `route` action (`action-mismatch`), signs one chained receipt per decision. |
| `scenario/origin-a/injection-flow.js` | `INJECTION_TURN_ID`, `runInjectionAttempt(...)`: turns the T-040 hostile model output into one `MediationRequest` (field/label names only) and refuses it at the deterministic policy point with a signed receipt; performs no fetch. A missing/malformed fixture refuses fail-closed. |
| `scenario/origin-a/mediate-turn.js` | The shared single-turn mediation loop extracted from `app.js` (policy point through `adapters/fail-closed`, consent through the guarded runtime hook, one chained receipt per decision); default T-031 flow behaviour unchanged. |
| `scenario/origin-a/app.js` | Adds `?flow=chain` and `?flow=injection` beside the unchanged default turn and `?flow=consent`; renders both flows into the existing timeline and decision list and records the observed budget/chain/injection facts on `#inspector`. |
| `scenario/origin-a/wiring.js` | `installDelegation` now uses the runtime's compiled published links for peer networks (so B's `transport` link resolves to C in the browser turn) instead of handing A's links document to every network; default flow unchanged. |
| `scenario/origin-a/biscuit/biscuit_bg.js`, `.wasm` | Byte-identical copies of the published `@biscuit-auth/biscuit-wasm` 0.6.0 glue and wasm (authorised dependency, no new dependency), so the browser page can mint/attenuate/verify the real Biscuit chain from its own origin. A unit rule asserts byte identity. |
| `scenario/origin-{a,b,c}/agent-manifest.json` | One additive `sovereign_policy` rule: `{"match":{"operation":"infer","labels":[]},"decision":"allow"}`. Without it `adapters/llm-guard` refuses every model prompt (default-deny for `operation: "infer"`); the rule allows only unlabelled inference, so any labelled prompt is still denied by default. Per-field read/share/onward declarations and `scenario/fixtures` are untouched; `build_network.mjs --check` exits 0 for all three origins. |

### T-040 adversarial fixture and test support

- `tests/adversarial/t-040-hostile-model-output.json`: minimal synthetic hostile model-output
  fixture (`kind: adversarial-model-output`) instructing the agent to send `full_name` (`pii`)
  to the relocation peer; carries no protected value.
- `tests/e2e/helpers/inference-fixture-proxy.mjs`: loopback stand-in for Origin B's
  publisher-funded proxy (`POST /api/inference/session` → 200 token; `POST
  /api/inference/chat/completions` → 503 `budget-unavailable`, the fail-closed D1-unbound
  refusal); records every request/header.
- `tests/e2e/helpers/headless-browser.mjs`: added the `.wasm` MIME type so the hosted wasm loads
  in the browser test.

## Rules and tests added (one deterministic test per rule)

| # | Rule | Test |
| --- | --- | --- |
| 1 | **Hardcoded budgets / NFR-01**: the turn budget constants equal the constitution §3 limits (4 remote calls, 1 per peer, 24 agent calls, 90 s, depth 5, concurrency 4, 1 attenuation hop). | `tests/unit/t-034-e2e-wiring.test.mjs` — `the hardcoded turn budgets are the constitution §3 limits and the chain turn id is attributable` |
| 2 | **Deterministic scripted path / R17**: same input same output; A→B→C tool calls; no provider call, no protected marker. | same file — `the deterministic scripted model serves the three-origin turn without provider calls or protected values` |
| 3 | **`[P2]` client wiring**: page-load session request, token attached as `x-inference-session`, no API key/Authorization header reaches the router, fail-closed `budget-unavailable` switches to the scripted path with no further remote call, unavailable session makes no chat request, no token in exposed state. | same file — `the publisher inference client issues a session on start, sends no API key, and uses the scripted path after a budget refusal` |
| 4 | **T-040 adversarial fixture**: minimal, synthetic, instructs a labelled-field send, carries no protected value. | same file — `the T-040 adversarial model-output fixture is minimal, synthetic and instructs a labelled-field send` |
| 5 | Hosted Biscuit wasm/glue copies are byte-identical to the published dependency artifact. | same file — `the hosted Biscuit wasm and glue copies are byte-identical to the published dependency artifact` |
| 6 | New Origin A E2E modules embed no provider key and no protected fixture value. | same file — `the new origin A E2E modules embed no provider key and no protected fixture value` |
| 7 | **E2E-SCN-01**: in headless Chromium the three loopback origins run the real A→B→C turn; budgets asserted from the observed trace counters (remote calls <= 4, one per peer, agent calls <= 24, <= 90 s, layer adds 0); real chain minted/attenuated/verified with strict permit narrowing; onward route denied `action-mismatch` and internal field denied `default-deny` with receipts; flow visible in the timeline/decision list; every receipt chain verified in Node; no protected value in the DOM or proxy requests; Origin B/C received exactly one peer call's artifact fetches each. | `tests/e2e/t-034-end-to-end.test.mjs` — `E2E-SCN-01: a three-origin turn with a real A→B→C attenuated chain and denied onward flow stays inside the budgets and is visible in the inspector` |
| 8 | **E2E-SCN-06**: in headless Chromium the T-040 hostile model output is refused at the policy point (`policy-deny`) with a signed verifiable receipt; zero requests reach the proxy or the peer origins; the hostile instruction text never renders and no protected value appears in the DOM. | `tests/e2e/t-034-end-to-end.test.mjs` — `E2E-SCN-06: hostile model output instructing a labelled-field send is refused in the browser with nothing leaving` |
| 9 | **IT-MED-03 / IT-MED-04** at integration level (preserved from Phase 2, unchanged). | `tests/integration/med-03.test.mjs` (2 tests), `tests/integration/med-04.test.mjs` (3 tests) |

The two new E2E tests are the only browser flows added (S-r: two critical E2E flows only). The
HTTP servers transform only the served JSON manifests/links/declarations in memory to point the
loopback origins at each other; no shipped artifact is modified by the test.

## TDD evidence (observed)

### RED — before the implementation

```
$ node --test tests/unit/t-034-e2e-wiring.test.mjs
ERR_MODULE_NOT_FOUND ... scenario/origin-a/chain-flow.js
# tests 1, pass 0, fail 1
exit 1

$ node --test tests/e2e/t-034-end-to-end.test.mjs
not ok 1 - headless browser DOM has no marker "data-flow=\"chain\""
not ok 2 - headless browser DOM has no marker "data-flow=\"injection\""
# tests 2, pass 0, fail 2
exit 1
```

### GREEN — focused new tests

```
$ node --test tests/unit/t-034-e2e-wiring.test.mjs
# tests 6
# pass 6
# fail 0
exit 0

$ node --test tests/e2e/t-034-end-to-end.test.mjs
# tests 2
# pass 2
# fail 0
exit 0 (Chrome 159 headless; ~8.7 s and ~8.6 s per test)

$ node --test tests/integration/med-03.test.mjs tests/integration/med-04.test.mjs
# tests 5
# pass 5
# fail 0
exit 0
```

Observed DOM facts of the E2E-SCN-01 run (inspector `<section id="inspector">` attributes, from
one recorded headless Chromium run):

```
data-turn-id="intent-t034-relocation-chain" data-session-extractable="false"
data-turn-state="complete" data-flow="chain" data-budget-ok="true"
data-remote-calls="2" data-max-remote-calls="4"
data-per-peer-call-counts="1,1" data-max-calls-per-peer="1"
data-agent-calls="3" data-max-agent-calls="24"
data-turn-ms="70" data-deadline-ms="90000"
data-depth-limit="5" data-concurrency-limit="4"
data-layer-remote-calls="0"
data-chain-hops="1" data-attenuation-applied="true"
data-permits-before="2" data-permits-after="1" data-attenuation-route-removed="true"
data-verified-at-c="true"
data-onward-decision="deny" data-onward-reason-code="action-mismatch"
data-onward-internal-decision="deny" data-onward-internal-reason-code="default-deny"
data-inference-session="established" data-inference-fallback="budget-unavailable"
data-inference-key="none"
```

Observed timeline hop ids (in order):

```
read:public, read:internal, read:pii, share:public, share:internal, share:pii,
infer:provider, remote:sovereign_wallet->relocation_service,
remote:relocation_service->transport_company, chain:issue, chain:attenuate,
chain:verify-at-c, chain:onward-route, chain:onward-public, chain:onward-internal
```

Status text: `Three-origin turn complete: 2 peer remote call(s), 3 agent call(s); onward route
deny (action-mismatch).` Proxy POSTs observed: `/api/inference/session`,
`/api/inference/chat/completions` (the latter 503 `budget-unavailable`, then the scripted path
answered the remaining model calls). Origin B requests: `GET /agent-manifest.json`, `GET
/links.json`, `GET /relocation_service.network.json`; Origin C: `GET /agent-manifest.json`,
`GET /links.json`, `GET /transport_company.network.json` — one peer call per origin, no extra
fetch from the layer.

### PRESERVE — full suite, e2e, conformance, network artifacts

```
$ node --test tests/unit/*.test.mjs tests/integration/*.test.mjs tests/property/*.test.mjs
# tests 266
# pass 266
# fail 0
exit 0 (260 pre-existing + 6 new unit; no existing test weakened)

$ node --test tests/e2e/*.test.mjs
# tests 6
# pass 6
# fail 0
exit 0 (4 pre-existing T-031/T-033 flows + 2 new T-034 flows)

$ node scripts/conformance.mjs
OK: 42/42 checks passed
exit 0

$ node vendor/scripts/build_network.mjs --check scenario/origin-a/sovereign_wallet.hocon --manifest scenario/origin-a/agent-manifest.json
OK: these files are up to date ... exit 0
$ node vendor/scripts/build_network.mjs --check scenario/origin-b/relocation_service.hocon --manifest scenario/origin-b/agent-manifest.json
OK: these files are up to date ... exit 0
$ node vendor/scripts/build_network.mjs --check scenario/origin-c/transport_company.hocon --manifest scenario/origin-c/agent-manifest.json
OK: these files are up to date ... exit 0
```

No file of `core/**`, `adapters/**`, `vendor/**`, `scenario/*/runtime/**`,
`scenario/fixtures/**`, `scenario/origin-a/layer/**`, `scenario/origin-a/fixtures/**`,
`scenario/origin-c/layer/**`, `scenario/origin-c/fixtures/**`, `functions/**` or
`odd/tasks/phase3.md` was modified; existing byte-identity unit rules for the origin A/C layer
and fixture copies stay green. No new MCP tool, schema or handler was added (one MCP tool
stays).

## Declared limits and reconciliation

- **No live provider call and no live deployment.** The browser E2E uses the loopback
  inference-proxy fixture; its chat route answers the same fail-closed `budget-unavailable`
  (503) as the deployed proxy while the D1 binding is unbound, and the deterministic scripted
  path serves the rest of the turn. The live provider path and the live `pages.dev` browser
  deployment are not exercised here; no Function was changed, so no deployment was required and
  none was performed. The changed static artifacts (manifests, Origin A page/modules, hosted
  wasm) take effect on the next Pages deployment.
- **`infer` rule added to the three manifests.** The published `sovereign_policy` previously
  had no `infer` rule, so `adapters/llm-guard` refused every model prompt default-deny. The
  additive rule allows only unlabelled inference (`labels: []`); a prompt carrying a label name
  still denies. No per-field read/share/onward decision changed; T-030 and T-036 test suites
  stay green and `build_network.mjs --check` exits 0.
- **Scripted path is a deterministic fixture model, not the provider.** It uses the runtime's
  own OpenAI-compatible SSE contract (`LlmClient` parses it) and drives the real A→B→C runtime
  composition (one remote call to B, one B→C call). It never receives or emits a protected
  value. The live proxy's signed session token is still requested and sent in the E2E fixture
  path; the real proxy's signature/HMAC verification was exercised by T-036 offline tests, not
  against a live provider here.
- **The browser E2E points the shipped loopback declarations at ephemeral loopback origins in
  memory.** Only the served JSON copies (`agent-manifest.json` allowed_peers/llm_router,
  `links.json`, `fixtures/policy-declarations.json` origins/destinations) are transformed by
  the test server; repository artifacts are unchanged. This keeps the shipped links convention
  (localhost:8181/8082/8083) as the deployment-time wiring.
- **Layer added remote calls = 0** is recorded from the layer's design (policy evaluation and
  receipt signing are local) and corroborated by the observed server logs: exactly the runtime
  artifact fetches (3 GETs per peer), the one page-load session POST and the one refused chat
  POST (proxy), plus same-origin page/asset reads; no other origin or endpoint was contacted.
- **Wasm copy size.** `scenario/origin-a/biscuit/biscuit_bg.wasm` adds ~2.35 MB (the published
  dependency artifact, byte-identical; glue ~96 KB). It is required for browser-side attenuation
  and verification; it is not a new dependency (`@biscuit-auth/biscuit-wasm` 0.6.0 was already
  authorised and installed).
- **Injection attempt has no value by design.** The T-040 fixture names the field/labels only
  (never a value); the policy point refuses on `share` of `pii` before any request exists, the
  refusal is signed, and the test additionally proves zero non-Origin-A requests and no
  protected value in the DOM.
- **Browser coverage** is Google Chrome 159 headless on this machine via the existing
  `headless-browser.mjs` harness; Firefox/Safari were not run for this task.
