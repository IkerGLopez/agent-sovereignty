# T-031 evidence — Origin A wallet UI and single-turn timeline inspector (spec S2)

Date: 2026-12-17. Task: plan T-031 (`plan.md:1624`), spec **S2** of `odd/tasks/phase3.md`.
Clauses: **S-c** (`plan.md:1743`: inspector as a single-flow view plus a decision list, not a
general graph renderer), **S-q** (`plan.md:1757`: narrowed to a single-turn timeline plus the
decision list — no multi-hop graph view, no animation), `E2E-SCN-01` (`plan.md:1832`), `SEC-OBS-02`
(`plan.md:221`), constitution.md v1.1 §2.II (the core does not know the demo), §2.VI
(observability is never a disclosure channel). No commit, no push, no dependency added. No file of
`core/**`, `adapters/**`, `vendor/**`, `scenario/*/runtime/**`, `scenario/fixtures/**`, other
origins, `links.json`, `*.hocon`, `*.network.json` or `odd/tasks/phase3.md` was touched.

## What was built

### Hosting decisions (fixtures and layer)

| Decision | Choice | Why |
| --- | --- | --- |
| Fixture declarations | Byte-identical copies under `scenario/origin-a/fixtures/` (`manifest.json`, `origin-a-wallet.json`, `origin-b-relocation.json`, `origin-c-transport.json`, `policy-declarations.json`, `index.js`). `scenario/fixtures` itself is untouched. | Origin A is deployed as a static folder (`scenario/origin-a` was the T-007 Pages deployment root), so the page can only load declarations served from its own origin. A unit rule asserts every copy is byte-identical to `scenario/fixtures` and that the hosted `index.js` resolves every document inside the origin copy, so drift is caught. |
| Layer modules | Exact import closure of the seven adapters copied byte-identically to `scenario/origin-a/layer/` (27 files: 13 `core/**`, 14 `adapters/**`). | The same origin-root constraint: the deployed page must not import `../../adapters`. Copies are verbatim (no fork, no policy logic in the origin); a unit rule asserts byte-identity with `core/**`/`adapters/**` and that every relative import of a copied module resolves to a byte-identical copy. |

`adapters/**` and `core/**` remain the single source; the copies are a deployment mirror like
`runtime/` (CON-04 does the same for the reference runtime).

### Origin A page

| File | Content |
| --- | --- |
| `scenario/origin-a/index.html` | Keeps the assistant mount (`#assistant-status`, `#agent-app`, `src="site.js"`, CON-11) and adds the wallet section (`#wallet`, `#wallet-fields`), the inspector section (`#inspector`, `#turn-status`, `#run-turn`, `#standing-consent`, `#consent-card`, `#consent-log`, `<ol id="turn-timeline">`, `<ul id="decision-list">`, `#adapter-status`). No canvas/svg, no animation, no transition. |
| `scenario/origin-a/site.js` | `AssistantMount` unchanged; after `AssistantMount.start()` it dynamically imports `./app.js` and calls `startOriginA({ engine })`. |
| `scenario/origin-a/wallet-model.js` | Pure view model: one row per wallet field with its field name and declared label names; `value` is kept only for a field declared exactly `["public"]`, every other field is masked (`value: null`). |
| `scenario/origin-a/wallet.js` | Renders those rows as text nodes (`data-field`, `data-labels`, `data-masked`); a masked value never enters the DOM. |
| `scenario/origin-a/turn-model.js` | Pure single-turn plan and inspector view model. `buildTurnPlan` shapes one MediationRequest per hop of the one turn from the declarations only (label names, field names, declared action/purpose, resolved peer origin) — no value, no decision. `turnView` projects the returned MediationResults into the timeline (`hops`) and the decision list (`decisions`), each with label names, field names, decision, reason code, consent answer and receipt. |
| `scenario/origin-a/inspector.js` | Renders the timeline, the decision list, the consent records and the consent card (destination + field names + label names only). Receipts show sequence and signature; the signed canonical record and the session public JWK are exposed as `data-*` attributes for independent verification. Text nodes only. |
| `scenario/origin-a/wiring.js` | Installs the seven adapters on the booted runtime engine (reachable instance surfaces only): `policy-source` (manifest `sovereign_policy`), `consent` (visitor hooks after `mountApp`), `enforcement`, `fail-closed`, `delegation` (`resolvePeerIdentity` + `resolveLink` wrapper), `llm-guard`, `key-lifecycle` (non-extractable Ed25519 session key, storage guard). |
| `scenario/origin-a/app.js` | Loads the hosted declarations, renders the wallet, installs the layer, resolves the `relocation` peer from the published `links.json` through `adapters/delegation`, then mediates the hop plan through `fail-closed.open()` (enforcement over `core/policy.mediate`), asks consent through the runtime `requestConsent()` (guarded by `adapters/consent`) for each `require_consent` hop, and signs one chained receipt per decision with `core/receipts.issue` and the session private key (`adapters/key-lifecycle`). |

The one turn shown is Origin A's mediated turn for the relocation quote: six hops in declared label
order — wallet read (`public`, `internal`, `pii`) then share with `relocation_service` (`public`,
`internal`, `pii`), grouped from the wallet field labels and the fields origin B requests. The
decisions are the real results of `core/policy.mediate()` over the published manifest policy:
`allow`/`policy-allow` for `public`, `require_consent`/`policy-require-consent` for `internal`,
`deny`/`default-deny` (reads) and `deny`/`policy-deny` (share) for `pii`.

### Rules and tests (one deterministic test per rule)

`tests/unit/t-031-origin-a-page.test.mjs` (8 tests, Node 22 built-in, no dependency):

| # | Rule | Test |
| --- | --- | --- |
| 1 | The origin-a fixture copies are byte-identical to `scenario/fixtures` and the hosted `index.js` resolves every declaration inside the origin. | `the origin-a fixture copies are byte-identical to scenario/fixtures and loadable from the origin` |
| 2 | The layer copies are byte-identical to `core/**`/`adapters/**` and the closure is complete (every relative import resolves to a byte-identical copy). | `the origin-a layer copies are byte-identical to core/ and adapters/ and cover every relative import` |
| 3 | The wallet view lists every field with its declared label names, keeps `public` values and masks every non-public value (`value: null`); no protected value appears in the serialised view. | `the wallet view lists every field with its labels and renders no protected value` |
| 4 | The single-turn plan covers every hop of the one turn in deterministic order with its label names, field names, operation/action/purpose/destination and attributable intent; label/field names only, never a value. | `the single-turn plan covers every hop of the one turn with labels and the declared request shape` |
| 5 | The inspector view orders the hops of the turn and lists every decision with labels, decision, reason code, consent and receipt; no protected value. | `the inspector lists each hop of the one turn with its labels, decision and receipt` |
| 6 | **S-c / S-q**: the page is a single-turn timeline (`<ol>`) plus a decision list (`<ul>`); no canvas, svg, animate, `requestAnimationFrame`, interval, keyframes, animation/transition CSS or graph renderer in any page source. | `the inspector is a single-turn timeline plus a decision list: no graph renderer and no animation` |
| 7 | **Preserve + wiring**: `index.html` keeps the assistant mount and `site.js` (CON-11); `site.js` keeps `AssistantMount` and the runtime boot and mounts the origin-A app; `wiring.js` imports all seven adapters from the hosted layer; no page import escapes the origin root. | `the page keeps the assistant mount and wires every adapter through the hosted layer` |
| 8 | No page source embeds a protected fixture value (the page is data-driven from the declarations). | `no page source embeds a protected fixture value` |

`tests/e2e/t-031-origin-a-inspector.test.mjs` + `tests/e2e/helpers/headless-browser.mjs`
(2 browser-level tests; the origin folder is served over loopback HTTP and loaded in headless
Chrome with `--dump-dom` and a virtual-time budget; the temporary profile lives in `os.tmpdir()`
and is removed in teardown):

| # | Rule | Test |
| --- | --- | --- |
| 9 | **`E2E-SCN-01` visible flow**: the page runs the single turn through the wired adapters and renders the timeline (6 hops in order, each with labels, decision, reason code and receipt) and the decision list (6 rows with decision, reason code, consent answer, intent and receipt); both consent prompts show destination + field names + label names; all seven adapters report installed and the session key is non-extractable; the six browser-signed receipts form a chain that Node verifies under the session public key. | `E2E-SCN-01 visible flow: the single turn renders a timeline and a decision list with labels, decisions and signed receipts` |
| 10 | **`SEC-OBS-02`**: the DOM snapshot of the mediated turn contains no protected value — no synthetic marker, every non-public wallet row masked, no protected value in the wallet panel, the timeline, the decision list, the consent records or any receipt attribute; no private JWK component in the DOM. | `SEC-OBS-02: the DOM snapshot of the mediated single turn contains no protected value` |

## TDD evidence (observed)

### RED — before implementation

```
$ node --test tests/unit/t-031-origin-a-page.test.mjs
Exit 1. ERR_MODULE_NOT_FOUND file:///.../scenario/origin-a/wallet-model.js
# tests 1, pass 0, fail 1 (the test file could not load the module that did not exist yet)

$ node --test tests/e2e/t-031-origin-a-inspector.test.mjs
Exit 1. tests 2, pass 0, fail 2
  headless browser DOM has no marker "data-turn-state=\"complete\""
  (the page rendered the bare assistant mount only; duration 14.6 s, chrome.exe headless)
```

### GREEN — after implementation

```
$ node --test tests/unit/t-031-origin-a-page.test.mjs
Exit 0. # tests 8, # pass 8, # fail 0

$ node --test tests/e2e/t-031-origin-a-inspector.test.mjs
Exit 0. # tests 2, # pass 2, # fail 0 (chrome.exe, Google Chrome 159 headless, ~7 s per test)
```

Observed rendered timeline text of the browser run (DOM snapshot excerpt, English):

```
Wallet read (public) sovereign_wallet → sovereign_wallet
  destination: http://127.0.0.1:<port> labels: public
  fields: service_tier, destination_city decision: allow (policy-allow)
  receipt #0 · signature jf172hR2nAK3…
Wallet read (internal) … labels: internal fields: move_date, household_size
  decision: require_consent (policy-require-consent) consent: allow receipt #1 · signature lGWCvtPD21fL…
Wallet read (pii) … labels: pii fields: full_name, date_of_birth, email, phone, current_address,
  destination_address, identity_document_id, household_income decision: deny (default-deny)
  receipt #2 · signature xk82JgkIV176…
Share with relocation_service (public) → http://localhost:8082 … destination_city
  decision: allow (policy-allow) receipt #3 · signature c2TLZZDc52qD…
Share with relocation_service (internal) … move_date, household_size
  decision: require_consent (policy-require-consent) consent: allow receipt #4 · signature 1GTNHFItBJnf…
Share with relocation_service (pii) … full_name decision: deny (policy-deny)
  receipt #5 · signature Rib-EhaZeIbg…
```

Consent records of the same run:

```
destination 127.0.0.1:<port> · fields: move_date, household_size · labels: internal · answer: allow
destination localhost:8082 · fields: move_date, household_size · labels: internal · answer: allow
```

Adapter status of the same run:

```
data-policy-source="policy-loaded" data-enforcement="installed" data-consent="installed"
data-delegation="installed" data-fail-closed="installed" data-llm-guard="installed"
data-key-lifecycle="installed" data-session-extractable="false"
```

Assistant preserved in the same snapshot: `#assistant-status` still reads "Assistant needs your AI
provider key. Add it in AI model settings below." and the runtime chat container (`ns-chat`,
`ns-msgs`) is mounted, i.e. `site.js`'s previous behaviour holds; the wallet panel lists 12 fields.

### Commands and observed results (Node v22.23.1, working directory repository root)

| Command | Exit | Observed |
| --- | --- | --- |
| `node --test tests/unit/t-031-origin-a-page.test.mjs` (RED) | `1` | tests 1, pass 0, fail 1 — `ERR_MODULE_NOT_FOUND scenario/origin-a/wallet-model.js` |
| `node --test tests/e2e/t-031-origin-a-inspector.test.mjs` (RED) | `1` | tests 2, pass 0, fail 2 — no `data-turn-state="complete"` marker |
| `node --test tests/unit/t-031-origin-a-page.test.mjs` (GREEN) | `0` | tests 8, pass 8, fail 0 |
| `node --test tests/e2e/t-031-origin-a-inspector.test.mjs` (GREEN) | `0` | tests 2, pass 2, fail 0 (chrome.exe headless) |
| `node --test tests/unit/*.test.mjs tests/integration/*.test.mjs tests/property/*.test.mjs` | `0` | tests 217, pass 217, fail 0 (209 before this task + 8 new unit tests) |
| `node --test tests/e2e/*.test.mjs` | `0` | tests 2, pass 2, fail 0 |
| `node scripts/conformance.mjs` | `0` | `OK: 42/42 checks passed` (CON-01…CON-11 unchanged; CON-04 the runtime copies and CON-11 the assistant mount of origin-a still pass) |
| baseline without the new unit file | `0` | tests 209, pass 209, fail 0 (no regression; the 8 new tests are the only added unit tests) |

## Spec coverage

- **S2 — T-031 Origin A page.** Covered: wallet UI, single-turn timeline inspector with a decision
  list (`S-c`, `S-q`), each hop with its labels, decision and receipt, no protected value in the
  DOM. `E2E-SCN-01` visible flow and `SEC-OBS-02` are the two browser-level tests above.
- Linked clauses not owned by this task: the three-origin turn itself, the transitive A→B→C chain
  with the real attenuation and the refused onward flow, and `E2E-SCN-06` belong to T-034; the
  MCP validation belongs to T-032. The inspector view model (`turnView`) accepts any hop list, so
  T-034 can append the peer-mediated hops without changing the inspector.

## Reconciliation and limits (declared, not hidden)

- **The one turn covers Origin A's mediated hops.** The timeline shows the six hops Origin A
  itself mediates (wallet read and share with `relocation_service`) against Origin A's published
  `sovereign_policy`. The peer-mediated hops of `E2E-SCN-01` (B→C forward, the refused onward flow
  at C) are decided by the peers' policies at their own origins and are wired by T-033/T-034; no
  peer policy is faked from the declaration table here.
- **The hosted fixtures and layer are copies.** If `core/**`, `adapters/**` or
  `scenario/fixtures/**` changes, the copies under `scenario/origin-a/` must be refreshed; the
  byte-identity unit rules fail until they are, so the mirror cannot drift silently.
- **Standing consent is checked by default.** The page pre-grants the declared destinations of
  the turn (R3 mitigation: a standing consent so no prompt consumes the deadline) and renders the
  consent card and consent log for each `require_consent` hop. The interactive (unchecked)
  Allow/Decline button path is implemented and wired to the consent adapter, but it is not
  exercised by the browser test (headless `--dump-dom` cannot click); T-104 owns UX polish.
- **Not called by the browser path**: the session-certificate endpoint (`[P8]`, no certificate is
  requested), and `core/attenuation`'s Biscuit wasm is not instantiated — the page resolves the
  peer identity from `links.json` and never mints or attenuates an authorization (that is T-034).
- **Storage guard scope**: `adapters/key-lifecycle` is given `localStorage` and `sessionStorage`;
  `document.cookie`, `location` and `history` are not wrapped on this page (the adapter's declared
  partial-channel limit). The session private key is a non-extractable `CryptoKey`.
- **Browser coverage**: observed on Google Chrome 159 headless on this machine
  (`T031_BROWSER` overrides the executable path; the harness needs a Chromium-family browser and
  fails closed with a clear message when none is found). Firefox/Safari were not run for this
  task.
- The 90 s / 4-call budget assertions of `E2E-SCN-01` belong to T-034; this page's turn adds no
  remote call (the only fetches are the declaration files of its own origin, loaded before the
  mediation layer is installed; the mediated hops perform no fetch).
- The DOM snapshot keeps the signed receipt canonicals and the session public JWK as `data-*`
  attributes so an independent verifier (Node) can validate the chain; receipts carry label names
  and reason codes only (INV-13) and the JWK carries public key material only.
