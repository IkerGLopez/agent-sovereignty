# T-033 evidence — Origin C transport peer, cross-origin consent surface and fixed A→B→C wiring (spec S4)

Date: 2026-12-17. Task: plan T-033 (`plan.md:1626`), spec **S4** of `odd/tasks/phase3.md`.
Clauses: **CON-07** (`plan.md:184`: explicit peer policy and consent at third-party boundaries;
a cross-origin call without consent does not proceed; a denied origin is refused), **S-b**
(`plan.md:1742`: one fixed three-origin path A→B→C with one attenuation hop), `E2E-SCN-04`
(`plan.md:1835`: destination and fields shown before anything is sent; refusal stops the turn
and releases the budget), `IT-PEER-01` / `IT-PEER-02` (`plan.md:184,316`), adapters/delegation
(T-023), adapters/enforcement (T-021), adapters/consent (T-022), constitution.md v1.1 §2.IV
(attenuation only), §2.V (fail-closed complete mediation), §2.VI (observability is never a
disclosure channel), §2.VIII (evidence for every declared guarantee). No commit, no push, no
new dependency. No file of `core/**`, `adapters/**`, `vendor/**`, `scenario/*/runtime/**`,
`scenario/fixtures/**`, `functions/**`, `scenario/origin-a/layer/**`,
`scenario/origin-a/fixtures/**`, `*.hocon`, `*.network.json` or `odd/tasks/phase3.md` was
touched.

## What was built

### Origin C transport peer page and wiring

| File | Content |
| --- | --- |
| `scenario/origin-c/index.html` | Keeps the assistant mount (`#assistant-status`, `#agent-app`, `src="site.js"`, CON-11) and adds the transport peer panel (`#transport`, `#transport-fields`) and the cross-origin consent participant / onward decisions panel (`#transport-peer`, `#peer-status`, `#onward-decisions`, `#adapter-status`). |
| `scenario/origin-c/site.js` | Keeps `AssistantMount` and the runtime boot; after mount, dynamically imports `./app.js` and calls `startOriginC({engine})`. |
| `scenario/origin-c/transport-model.js` | Pure projection of the transport fixture: every field with its declared label names; only a field declared exactly `["public"]` keeps its value, every other field is masked (`value: null`). |
| `scenario/origin-c/transport.js` | Text-node renderers for the transport fields, the onward decision list and the peer status. |
| `scenario/origin-c/peer.js` | `createTransportPeer` — Origin C as peer and cross-origin consent participant: verifies an incoming attenuated authorization through the hosted `adapters/delegation` (root key, recipient, action, purpose, clock and revocation list come from its own configuration), and mediates each onward field through `core/policy.mediate()` over Origin C's published `sovereign_policy` (public allowed, internal/pii denied). |
| `scenario/origin-c/fixed-path.js` | `resolveFixedPath` resolves the shipped `links.json` documents (A `relocation` -> B, B `transport` -> C, distinct origins); `issueFixedPathAuthorization` issues A's authorization for final recipient C; `attenuateFixedPathAuthorization` performs the single attenuation hop at B. |
| `scenario/origin-c/wiring.js` | Installs the seven adapters from the hosted byte-identical `scenario/origin-c/layer/` copies on the booted engine surface, plus the manifest peer-policy gate. |
| `scenario/origin-c/peer-policy.js` | Enforces the published manifest `allowed_peers` / `peer_policy.deny_origins` at `engine.resolveRemote` / `engine.resolveMcp` with `manifestAllowsPeer` and no runtime-granted set, closing the reference runtime's bypass where a resolved `links.json` target is added to `runtimeAllowedPeers`. |
| `scenario/origin-c/app.js` | Loads the hosted declarations (`scenario/origin-c/fixtures/`, byte-identical copies of `scenario/fixtures/`), renders the transport fields, installs the adapters, creates the transport peer and renders Origin C's own mediated onward decisions (public `destination_city` allow; internal `household_size` deny `default-deny`). |

`scenario/origin-c/layer/` (27 modules) and `scenario/origin-c/fixtures/` (6 files) are byte-identical
copies of the exact `core/**`/`adapters/**` closure and `scenario/fixtures/**`; a unit rule asserts
byte identity and the complete relative-import closure. The page imports nothing outside its origin.

### Origin A cross-origin consent surface

| File | Content |
| --- | --- |
| `scenario/origin-a/cross-origin-consent.js` | `createBoundaryComposition`, `buildConsentBoundaryPlan`, `runConsentBoundary`: reuses the runtime's own `consumeRemoteBudget` / `releaseRemoteBudget` (`./runtime/runner.js`). The budget is charged before the consent card, the card shows destination + field names + label names only, nothing is sent until allowed, a decline releases the budget and stops the turn before the next hop. |
| `scenario/origin-a/app.js` | Adds the `?flow=consent` boundary flow beside the unchanged default single-turn flow. It resolves the destination from the published `links.json` through `adapters/delegation`, renders the existing interactive consent card, waits for the actual `Allow` / `Decline` button click, and records the sanitised event order and budget state on `#inspector` for the E2E test. |
| `scenario/origin-a/inspector.js` | The non-interactive consent card no longer labels a declined result as standing consent (`remembered: true` only for the standing-consent branch). |
| `scenario/origin-a/wiring.js` | Installs the manifest peer-policy gate inside the fail-closed guard beside the seven adapters. |
| `scenario/origin-a/peer-policy.js` | The same manifest peer-policy gate for Origin A's wiring (used by the IT-PEER-02 integration test). |

### Manifest / artifact preservation

No manifest, `links.json`, `.hocon` or `.network.json` was changed. The shipped
`scenario/origin-a/links.json` (`relocation` -> `http://localhost:8082/relocation_service`,
`transport` -> `http://localhost:8083/transport_company`) and `scenario/origin-b/links.json`
(`transport` -> `http://localhost:8083/transport_company`) are the wiring under test;
`scenario/origin-c/links.json` remains the leaf with no outbound ref. No CORS/HTTPS rule was
changed and conformance remains 42/42.

## Rules and tests added (one deterministic test per rule)

| # | Rule | Test |
| --- | --- | --- |
| 1 | **IT-PEER-01**: a declined cross-origin call with the shipped Origin A manifest/network/links never fetches the peer; the consent surface asks every time, the remote budget is released (five sequential declines never trip the limit or record a composition limit), and the refusal records no request text. | `tests/integration/peer-01.test.mjs` — `IT-PEER-01 a declined cross-origin call never reaches the peer and releases the remote budget` |
| 2 | **IT-PEER-01 (unset hook)**: an unset consent hook refuses the cross-origin call fail-closed instead of the runtime's allow default, with zero fetches and a sanitised `consent-hook-unset` record. | `tests/integration/peer-01.test.mjs` — `IT-PEER-01 an unset consent hook refuses the cross-origin call instead of allowing it` |
| 3 | **IT-PEER-02 (closed list)**: an origin outside the manifest's `allowed_peers`, introduced through a modified test `links.json`, is refused before any fetch, with the runtime policy message and zero fetches to the denied origin. | `tests/integration/peer-02.test.mjs` — `IT-PEER-02 an origin outside the manifest's allowed_peers is refused with zero fetches` |
| 4 | **IT-PEER-02 (deny list)**: an origin named in `peer_policy.deny_origins` is refused even in open mode, while a non-denied origin remains allowed by the manifest floor; the turn contacts neither origin. | `tests/integration/peer-02.test.mjs` — `IT-PEER-02 an origin named in peer_policy.deny_origins is refused even in open mode` |
| 5 | **IT-PEER-02 (leaf peer)**: Origin C declares no allowed peer and refuses an outbound `engine.resolveRemote` fail-closed with zero fetches. | `tests/integration/peer-02.test.mjs` — `IT-PEER-02 the leaf Origin C allows no peer and refuses an outbound call fail-closed` |
| 6 | **T-033 chain / one real attenuation**: the shipped `links.json` files resolve the fixed A→B→C path on two distinct origins; A issues two permits, B attenuates once (strict subset, one hop, second hop refused `hop-limit-exceeded`), and Origin C verifies the attenuated chain through its hosted layer copy with the published wasm bound by `core/attenuation/biscuit-core.js`; the onward flow is denied (token refused `action-mismatch` with receipt, internal field denied `default-deny` by Origin C's own policy, public field allowed). | `tests/integration/t-033-chain.test.mjs` |
| 7 | **E2E-SCN-04**: in headless Chromium the Origin A page loads the consent flow, renders the destination and field/label names (no value), and the actual Decline button click stops the turn, records zero sends, releases the remote budget and preserves consent-before-send order. | `tests/e2e/t-033-consent-boundary.test.mjs` |
| 8 | **Origin C page**: in headless Chromium the Origin C page renders the seven transport fields (public `quote_eur` visible, internal `availability_note` masked, no protected value in the DOM), shows the denied onward flow (`destination_city` allow, `household_size` deny `default-deny`), installs all seven adapters and keeps the assistant mount. | `tests/e2e/t-033-origin-c-peer.test.mjs` |
| 9 | **Origin C copies and wiring**: the hosted layer/fixture copies are byte-identical and the relative-import closure complete; the transport view masks protected fields and carries no protected value; the shipped `links.json` wiring resolves the fixed path to two distinct peer origins; the Origin C page keeps the assistant mount, wires every hosted adapter, has no import escaping the origin root and embeds no protected fixture value. | `tests/unit/t-033-origin-c.test.mjs` (4 tests) |
| 10 | **Consent boundary controller**: the boundary plan carries destination/fields/labels and no protected value; a decline stops the turn, sends nothing and releases the remote call and per-peer budget; an allow shows consent before sending and keeps the budget charge. | `tests/unit/t-033-cross-origin-consent.test.mjs` (3 tests) |

The E2E helper `tests/e2e/helpers/headless-browser.mjs` gained an optional `serveDir` text
transform (used only to append the test's in-page click driver to the served `index.html`; the
repository page source is untouched) and a request log for the loopback server.

## TDD evidence (observed)

### RED — before the new modules existed

Command:

```
node --test tests/unit/t-033-cross-origin-consent.test.mjs tests/unit/t-033-origin-c.test.mjs tests/integration/peer-01.test.mjs tests/integration/peer-02.test.mjs tests/integration/t-033-chain.test.mjs tests/e2e/t-033-consent-boundary.test.mjs tests/e2e/t-033-origin-c-peer.test.mjs
```

Observed: exit `1`, `# tests 10`, `# pass 1`, `# fail 9`. The new unit/integration/chain tests
failed on missing modules before implementation:
`ERR_MODULE_NOT_FOUND .../scenario/origin-a/cross-origin-consent.js`,
`ERR_MODULE_NOT_FOUND .../scenario/origin-c/transport-model.js`,
`ERR_MODULE_NOT_FOUND .../scenario/origin-c/layer/core/attenuation/biscuit-core.js`; the first
peer harness run also exposed a harness defect (the shipped manifest has `mock: false`, so the
offline engine needs a fixture BYOK key to reach the injected scripted SSE loader), which was
fixed in the test harness, not in product code. The E2E tests failed their required DOM markers
before the new flow/page existed.

### GREEN — focused new acceptance tests

```
$ node --test tests/unit/t-033-cross-origin-consent.test.mjs tests/unit/t-033-origin-c.test.mjs tests/integration/peer-01.test.mjs tests/integration/peer-02.test.mjs tests/integration/t-033-chain.test.mjs
# tests 13
# pass 13
# fail 0
exit code 0

$ node --test tests/e2e/t-033-consent-boundary.test.mjs tests/e2e/t-033-origin-c-peer.test.mjs
# tests 2
# pass 2
# fail 0
exit code 0 (Google Chrome 159 headless, ~9 s per test)
```

Observed E2E-SCN-04 snapshot facts: `#turn-status data-state="refused"`; `#inspector`
`data-flow="consent"`, `data-boundary-state="refused"`, `data-sent-count="0"`,
`data-budget-remote-calls="0"`, `data-budget-released="true"`,
`data-consent-shown-before-send="true"`; consent card/log show
`localhost:8082` and `move_date, household_size` and `labels: internal`; no protected fixture
value appears in the DOM.

### PRESERVE — full suite, conformance and syntax

| Command | Exit | Observed |
| --- | --- | --- |
| `node --test tests/unit/*.test.mjs tests/integration/*.test.mjs tests/property/*.test.mjs` | `0` | `# tests 230`, `# pass 230`, `# fail 0` (`217` baseline + `13` new unit/integration tests; no existing test edited) |
| `node --test tests/e2e/*.test.mjs` | `0` | `# tests 4`, `# pass 4`, `# fail 0` (T-031 two + T-033 two) |
| `node scripts/conformance.mjs` | `0` | `OK: 42/42 checks passed` |
| `node --check` on the ten new/changed page and peer modules | `0` | no syntax errors |
| `git diff --name-only -- core adapters vendor 'scenario/*/runtime' scenario/fixtures scenario/origin-a/layer scenario/origin-a/fixtures functions odd/tasks/phase3.md` | `0` | empty |

## Spec coverage

- **S4 — T-033 Origin C page and wiring.** Covered: Origin C transport peer page and hosted
  layer/fixture wiring, cross-origin consent participant, `links.json` wiring resolving the fixed
  A→B→C path, one real attenuation issued by A and narrowed once by B, chain verified at Origin C
  with the attenuated authorization, and the denied onward flow (attenuated token and Origin C
  policy). `IT-PEER-01`, `IT-PEER-02`, `E2E-SCN-04` and the chain verification all pass.
- Linked clauses not owned by this task: the full recorded end-to-end turn within all hardcoded
  budgets (≤ 4 remote calls, 1 per peer, ≤ 90 s, no added call from the layer), the complete
  transitive happy path with the browser inspector and the injection flow belong to T-034 /
  T-040; the session-certificate endpoint and provider proxy belong to T-035/T-036. The
  `turnView` model accepts any hop list, and the fixed path/peer participant expose the chain for
  T-034 to compose the recorded turn.

## Declared limits (not hidden)

- **Chain verification runs in Node through Origin C's hosted layer copy with the browser/Node
  hand loader bound to the published `biscuit_bg.wasm`; the Origin C page does not instantiate
  Biscuit on load.** This closes the browser/Node loader path for the chain test (the layer
  `core/attenuation/biscuit-core.js` receives the published glue + wasm bytes), but the browser
  E2E flow of the full A→B→C token exchange remains T-034. No private key material is shipped or
  generated into an artifact: the test root key pair is generated at runtime.
- **The consent E2E uses an in-page click driver injected by the test server** (the existing
  `--dump-dom` headless harness cannot click externally and a DevTools port was unreachable from
  this WSL environment). The driver clicks the real `button[data-consent-answer="decline"]` DOM
  node, so the page's own listener, guarded consent adapter, budget release and outcome path run
  in Chromium; the tested page source contains no test mode other than the `?flow=consent`
  boundary flow it exposes for the drill.
- **Manifest peer policy is enforced by a scenario wiring wrapper** (`peer-policy.js`) on the
  reachable `engine.resolveRemote` / `engine.resolveMcp` surfaces because the reference runtime
  adds resolved link targets to `runtimeAllowedPeers` and would otherwise bypass
  `allowed_peers`/`deny_origins`; no runtime module was edited.
- **`links.json` targets remain the declared loopback conventions** (`localhost:8181/8082/8083`)
  used by the offline integration tests; deployment URLs (`*.pages.dev`) stay with T-050.
- **Origin C's page is a static peer participant**; there is no hosted HTTP endpoint on Origin C,
  and its peer module is exercised offline in Node. No origin-c `.hocon`/`.network.json` change was
  needed; conformance stays 42/42.
