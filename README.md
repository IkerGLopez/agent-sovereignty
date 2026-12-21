# Agent Sovereignty

A browser-side sovereignty layer for agents on the open agentic web, demonstrated on a
three-origin relocation scenario: a **Sovereign Wallet** (origin A), a **Relocation Service**
(origin B) and a **Transport Company** (origin C). The layer attaches to the official
Agentic Web reference runtime without editing it and adds least-privilege data access,
monotonic attenuation across origins, fail-closed revocation, verifiable receipts, consent
before writes and label-based non-interference for model context.

Built for the Cognizant AI Lab Open Agentic Web Challenge (2026–2027). All artifacts are in
English. Scenario data is synthetic.

## How it is built

- `core/` — pure-JavaScript security library: label algebra, policy and write gate,
  cryptography and trust model (Ed25519, pinned issuer keys, Biscuit attenuation tokens),
  revocation list checks, Ed25519-signed receipts, opaque value vault, observability
  sanitisation, contracts.
- `adapters/` — attaches the core to the reference runtime through the instance surface and
  the `fetch` catch-all: policy source, enforcement, consent, delegation, LLM guard,
  key lifecycle, fail-closed wrappers.
- `scenario/origin-a`, `scenario/origin-b`, `scenario/origin-c` — three independent static
  origins, each with a byte-identical copy of the runtime and the layer plus its own
  manifest, `links.json`, network definition and page. Origin A hosts the Sovereign Wallet
  page and inspector; origin B hosts the Relocation Service; origin C is the Transport
  Company leaf peer.
- `functions/api/` — Cloudflare Pages Functions (single backend): the MCP write backend
  (`mcp.js`), the session-certificate endpoint (`session-certificate.js`) and the
  publisher-funded inference proxy (`inference/[[path]].js`).
- `scripts/` — offline conformance harness, live HTTPS/CORS probes, guarantee-matrix gate,
  baseline-vs-layer benchmark and probe runners.
- `tests/` — unit, integration, property, contract, adversarial, E2E, browser probes and POC
  fixtures.
- `docs/` — threat model, contracts, decision log, specification baseline and the evidence
  pack (`docs/evidence/`, one file per completed task with the observed run).
- `vendor/` — vendored Apache-2.0 reference runtime, scripts and bridge template.
- `odd/tasks/` — task documents for each phase with the task, spec and evidence log.

## Guarantees and how they are tested

Each guarantee is stated in `docs/threat-model.md` §7 with its evidence, limits and remaining
gaps. The machine-readable guarantee → requirement → task → test matrix is
`scripts/guarantee-matrix.json`, checked by `node scripts/guarantee-matrix.mjs`.

| Guarantee | What is enforced | Representative test ids (positive / negative) |
| --- | --- | --- |
| `[G1]` | Deny-by-default disclosure: nothing leaves for a peer unless the policy allows it | `E2E-SCN-01` / `E2E-SCN-02`, `IT-FLOW-01`, `ADV-PEER-01`, `IT-CRY-10` |
| `[G2]` | Monotonic attenuation: permission only narrows across each hop | `PT-ATT-01` / `PT-ATT-02`, `PT-ATT-03`, `ADV-PEER-01`, `IT-CRY-03` |
| `[G3]` | Deterministic enforcement: code, not the model, decides and enforces | `UT-DEC-01`, `UT-DEC-02` / `ADV-MODEL-01`, `IT-MED-01` |
| `[G4]` | Fail-closed revocation: stale, unreachable, malformed or revoked denies | `IT-REV-03` / `UT-REV-01`, `UT-REV-04`, `IT-REV-05`, `IT-REV-08`, `IT-REV-09` |
| `[G5]` | Verifiable receipt: every decision is signed and verifiable offline | `UT-RCP-01`, `IT-RCP-04` / `UT-RCP-02`, `UT-RCP-05` |
| `[G6]` | Confirmation before write: a write asks first, showing destination and arguments | `E2E-SCN-05` / `UT-ACT-01`, `IT-MED-03` |
| `[G7]` | No observability disclosure: inspector, DOM and error surfaces hold no protected value | `SEC-OBS-01` / `SEC-OBS-02`, `SEC-OBS-03` |
| `[G8]` | Complete mediation: runtime traffic crosses the layer's guards | `IT-CHOKE-01`, `IT-CHOKE-02`, `IT-MED-05` / `IT-FC-02`, `UT-FC-01`, `IT-MED-01` |
| `[G9]` | Labelled values absent from model context, at the declared sinks | `ADV-LLM-01`, `UT-LLM-02` / `ADV-LLM-03`, `UT-LLM-04`, `SEC-LLM-05` |

Two matrix entries are declared unresolved gaps (`IT-RCP-07`, `SEC-LLM-06`), so they are not
listed as test ids above and no implemented-test claim is made for them; the gate reports every
gap rather than hiding it.

### Session certificate confers no permission

The session-certificate endpoint authenticates a key and nothing else: a freshly certified
session with no grant is denied on every protected operation, including the MCP write
(`CRY-10`, `INV-26`, `IT-CRY-10`). There is no account system; the certificate binds a session
key to the publisher root for one origin and one action within a short expiry (`[L20]`).

### Degraded path

The read path is origin B's declarative network, fetched through the mediated runtime
`fetch`; when the serverless MCP backend is unreachable, reads still resolve through that
declarative path and no write is attempted. There is no second MCP tool, no read tool and no
alternative write path: the single MCP tool is the idempotent-by-construction write keyed by
the capability identifier, and every write that is not idempotent by construction is denied
(`REV-09`, `[L21]`). A denial fails closed.

### Model context and provider retention

Labelled values never enter the model context: the context carries opaque reference tokens
resolved at the render sink, and labels do not track values paraphrased in free text (`[L7]`,
`[L13]`). A value placed in a prompt is disclosed to the model provider; the provider is the
declared recipient (`PROVIDER_RECIPIENT`), and provider retention is contractual only
(`[L12]`, `LLM-05`). Local inference is the only architecturally verifiable option. The
publisher-funded inference proxy is the only holder of the provider API key; no API key exists
in the client (`IT-PROXY-02`).

## Limits

These limits are stated next to the claims and are part of the deliverable, not footnotes.

- **[L1]** The system cannot guarantee the later behaviour of an untrusted external recipient once it has received information in cleartext
- **[L2]** The system cannot guarantee anything about any communication channel outside the mediation perimeter
- **[L3]** It is not prompt-injection immunity; a model can be manipulated, only the policy point is enforced
- **[L4]** Once data leaves the browser, the guarantee ends
- **[L5]** Nothing protects a compromised browser or browser extension
- **[L6]** The manifest and the network definition are public artifacts and MUST NOT be treated as confidential
- **[L7]** Labels do not track information embedded in the model's free text. We do not claim to detect a value paraphrased or re-derived in free text; we claim explicit secrecy and non-interference at declared sinks only
- **[L8]** Revocation is enforced only by verifiers that consult the issuing origin's revocation source. A disconnected verifier cannot learn of a revocation it never sees and is bounded by the capability's expiry. No global, immediate revocation is promised
- **[L9]** Ed25519 support in WebCrypto is not universal across browsers (see `[P3]`); one primary browser is supported and tested, others degrade gracefully (`[L17]`). T-003 evidence: Chrome 159 and Firefox 152 passed the probe; Safari/mobile untested
- **[L10]** A valid signature proves who said what, never that the decision was right (`[CONST §2.VII]`)
- **[L11]** Per-turn budgets are hardcoded; a scenario that does not fit is not defended by the layer
- **[L12]** A value placed in a prompt is disclosed to the model provider; provider retention is contractual only. Local inference is the only architecturally verifiable option (`LLM-05`)
- **[L13]** We do not claim implicit-flow freedom (order, timing, whether a tool ran), control-flow integrity (the plan is the model's own tool-call sequence), or that a receipt proves nothing left through free text. Residual attacks: inference from predicates and field names, covert signalling by placeholder choice, history accumulation, template framing at the render sink
- **[L14]** The issuing origin's public key is pinned on first use from a `.well-known` URL; a verifier that has never seen the origin cannot distinguish the real key from an attacker's on that first fetch (`CRY-01`)
- **[L15]** Fail-closed revocation has an availability cost: an unreachable, expired or `ttl`-less revocation list denies every authorization — a dead static file denies everything. This is an accepted trade-off (`REV-04`)
- **[L16]** Replay protection is split by operation kind. A read tolerates expiry-bounded replay: the seen-nonce cache lives in module scope in the stateless serverless function, is lost on cold start, and the risk window is therefore the validity window. A write does not tolerate that: it requires a reachable durable replay store or an operation idempotent by construction keyed by the capability identifier, and is otherwise denied (`REV-09`). A stateless function cannot prevent replay inside the validity window without one of those two mechanisms, so expiry is the outer bound of the risk (`CRY-06`, `REV-09`)
- **[L17]** One primary demo browser is supported and tested end to end; other browsers degrade gracefully and are not guaranteed
- **[L18]** The upstream runtime follows MCP redirects without review (`[O10]`) and its module cannot be patched (`[D3]`). The layer defends at its own fetch wrapper (`redirect: "manual"`, re-evaluate the new origin as a new destination, deny when unpermitted, `MED-08`); a request that does not pass through the wrapper, or a redirect inside the runtime's own transport path that our wrapper never sees, is unmediated — that residual is this limit (`[L2]`)
- **[L19]** Declared unmediated channels. The layer mediates or refuses what it can see (6.8.2 disposition table), but it does not intercept: the internal channels of the coded-tool sandbox worker; a navigation or form target followed outside our guard; a channel opened by code that captured a native constructor before the layer installed its guard; `WebSocket`, `EventSource`, `navigator.sendBeacon` and a form target where no guard is installed (P0 carries them as static disposition rows with this limit, S-o, not as executed tests); and any channel the scenario does not declare. No guarantee is claimed for a channel outside the mediation perimeter (`[L2]`)
- **[L20]** The session certificate authenticates a key, not a person. There is no account system and no user authentication (`[CONST §1]`), so any browser can obtain a short-lived, narrowly scoped certificate for its own session key. It binds the session key to the publisher root for one origin and one action within a short expiry; it grants nothing beyond that and proves nothing about who is behind the browser (`CRY-08`)
- **[L21]** Without a durable replay store (a database, out of scope by `[CONST §1]`), only writes that are idempotent by construction and keyed by the capability identifier can be performed; every other write is denied by construction (`REV-09`, S-k). The system therefore cannot perform an arbitrary write, and it says so instead of offering a best-effort window
- **[L22]** Abuse control of the publisher-funded proxy is application-level, not a hard platform limiter. On the Cloudflare Free plan, WAF rate limiting is one rule with a 10-second window, its counter lags a few seconds and is per data centre; Durable Objects and a strict cross-location limiter need a Worker and/or the paid plan (and a Durable Object cannot be created inside a Pages project, `[O12]`). Turnstile has a free plan but is not integrated in P0 (S-w). What actually bounds the spend is the atomic global daily counter checked before every provider call, the hard caps of `NFR-11` and the provider-side prepaid budget as the last backstop. The residual is the seconds of counter lag inside a single day, not an uncapped loop — that residual is this limit. The D1 binding behind that counter is scoped by `[D7]` to consumption control, budget enforcement and abuse prevention: it holds the counters and the budget reservation ledger only — never personal data, authorizations, credentials or conversations — and may not be extended to any other functionality without the owner's explicit approval — and its Free-tier limit of 100,000 row writes/day (`[O12]`) is part of this limit
- **[L23]** Cloudflare Free-plan quota is a stated limit, not an assumption of infallibility (`[O11]`): Pages Functions count against the Workers quota — Free: 100,000 requests/day, 10 ms CPU per invocation, 50 subrequests per invocation — and guardrail limits apply. A launch-day traffic spike, or an invocation whose signature verification or certificate issuance exceeds the 10 ms CPU budget, would fail closed at the platform edge. No measurement of the CPU cost of Ed25519 verification or of certificate issuance inside a Pages Function exists yet; `SUB-QUOTA-01` reports the counts and the CPU limit is named as a risk (R21), not as solved

Additional declared limits: `[L7]`–`[L23]` cover model context, revocation, replay, channels,
the session certificate, abuse control and platform quota. The full guarantee/limit register,
the threat model and the evidence for each demonstrated guarantee are in
`docs/threat-model.md`.

## Requirements

- Node.js 22 or newer (observed on Node v22.23.1; the reference runtime requires Node 22+)
- pnpm 12.21.0 through Corepack (`corepack enable`)
- A Chromium-based browser for `pnpm run test:e2e` and the browser probe scripts (one
  primary browser; see `[L9]` and `[L17]`)
- No API key and no Cloudflare account for the offline suite: the provider key and the
  publisher root key live only in the Cloudflare secret store as encrypted bindings read from
  `context.env`

## Setup

```sh
corepack enable
pnpm install --frozen-lockfile
```

The only runtime dependency is `@biscuit-auth/biscuit-wasm` 0.6.0 (Apache-2.0, see `NOTICE`).
No other package is installed.

## Tests and checks

```sh
pnpm test                           # offline suite: unit, integration, property, contract, adversarial
pnpm run test:guarantee-matrix      # GUARANTEE-MATRIX-01 gate (also available standalone below)
node scripts/conformance.mjs        # offline conformance harness over the three scenario sites
node scripts/live-probes.mjs --self-test   # self-test of the live CT-MAN-01 / CT-SEC-01 probe
node scripts/guarantee-matrix.mjs   # guarantee -> requirement -> task -> test gate (exit 0/1/2)
node scripts/benchmark.mjs          # comparable-arm descriptor; report says "no results yet"
pnpm run test:e2e                   # browser/model-dependent E2E flows, separate from pnpm test
```

`pnpm test` runs `node --test` over `tests/unit`, `tests/integration`, `tests/property`,
`tests/contract` and `tests/adversarial`. It never calls a model provider or the network.
`pnpm run test:e2e` drives the browser flows and is not part of `pnpm test`.

The deployed artifact digest list is `docs/evidence/T-051-freeze-digests.json`;
`node scripts/freeze-probe.mjs --check` re-fetches every recorded path from the three live
origins and fails on any digest change or lost reachability (run on the submission day and
during the judging window).

Observed results are recorded with the command output in `docs/evidence/` (for example
`docs/evidence/T-042-regression-suite.md`, `docs/evidence/T-040-adversarial.md` and
`docs/evidence/T-052-public-repository.md`). The latest observed run for this repository
state (2026-12-21, Node v22.23.1): `pnpm test` 300/300 exit 0, `node scripts/conformance.mjs`
42/42 exit 0, `node scripts/live-probes.mjs --self-test` 4/4 exit 0,
`node scripts/guarantee-matrix.mjs` exit 0 (2 unresolved test ids and 3 documented gaps
reported), `node scripts/benchmark.mjs` exit 0 in the explicit `no-results-yet` state.
`pnpm run test:e2e` was not run in CI and remains a local check; the GitHub Actions workflow
(`.github/workflows/ci.yml`) runs `pnpm test`, conformance and the live-probes self-test on
Node 22, and no deploy.

## Running the site locally

The three origins are static directories. Serve each one on the loopback convention used by
the scenario manifests (`http://localhost:8181`, `http://localhost:8082`,
`http://localhost:8083`):

```sh
python3 -m http.server 8181 --directory scenario/origin-a
python3 -m http.server 8082 --directory scenario/origin-b
python3 -m http.server 8083 --directory scenario/origin-c
```

Then open `http://localhost:8181/` (Sovereign Wallet) in a browser. The Pages Functions under
`functions/api/` (MCP backend, session-certificate endpoint, inference proxy) run locally with
`npx wrangler pages dev scenario/origin-b`; `wrangler` is authorised as a dev tool and is not
a project dependency.

## Deployment

Each origin is a Cloudflare Pages project served at `<project>.pages.dev`, so the three
origins are distinct with no custom domain (`[P1]`). Origin B additionally serves the
Functions in `functions/api/`. Deploy commands and secret bindings are recorded in
`docs/evidence/T-007-live-probes.md`, `docs/evidence/T-035-session-certificate.md` and
`docs/evidence/T-036-inference-proxy.md`; the final three-origin wiring, live-origin probes and
platform usage counts are recorded by T-050. Deploys and their secrets are never part of CI,
and `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` are read from the session environment,
never from the repository (`.env*` is gitignored; see `docs/decisions.md` D-T008-2).

## Security and secrets

- No key material is committed: no `.env` files, no private keys, no provider API key. The
  `pnpm test` suite includes `SEC-SECRET-01`, which scans repository text files for private-key
  and provider-key patterns, and `IT-PROXY-02`, which confirms client bundles hold no key.
- Scenario fixtures are synthetic; no real personal data enters fixtures, the demo or the
  repository.
- The provider key and the session-certificate root private key are Cloudflare secret bindings
  read only from `context.env`.

## Evidence and traceability

- `docs/threat-model.md` — threat model, guarantees `[G1]`–`[G9]`, limits `[L1]`–`[L23]`.
- `docs/evidence/` — observed commands and outputs for every completed task.
- `docs/contracts.md` — internal contracts frozen before implementation.
- `docs/decisions.md` — owner decisions taken after the plan froze.
- `docs/spec-baseline.md` — pinned specification baseline and vendor pin with checksums.
- `odd/tasks/` — task documents (`phase0.md` … `phase5.md`) with specs, tasks and evidence log.

## Licence

MIT — see `LICENSE`. Third-party components and their licences are listed in `NOTICE`.
