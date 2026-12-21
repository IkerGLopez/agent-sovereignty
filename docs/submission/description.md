# Agent Sovereignty — user-controlled data sharing for the open agentic web

**One-line pitch:** a browser-enforced sovereignty layer that lets a person's agent share
declared, labelled data with other origins under least privilege, monotonic attenuation,
fail-closed revocation, signed receipts and consent before any write.

**Screenshot:** `docs/submission/consent-prompt.png` — the real Sovereign Wallet UI on
`https://agent-sovereignty-origin-a.pages.dev` showing a cross-origin consent prompt with the
destination (`agent-sovereignty-origin-b.pages.dev`), the requested fields
(`move_date, household_size`) and their labels (`internal`), the wallet fields with protected
values never rendered, and the single-turn timeline and decision list.

## What it is

Agent Sovereignty attaches to the official Agentic Web reference runtime without editing it and
adds a pure-JavaScript security core. It is aimed at people who own data in a browser wallet,
publishers who expose an agent-facing website, and developers or judges who want to check a
security claim against a runnable test.

We demonstrate it on one vertical scenario, **relocation**, across three independent HTTPS
origins:

- **Origin A — Sovereign Wallet** (https://agent-sovereignty-origin-a.pages.dev): the person's
  wallet fields, the single-turn timeline inspector and the consent surface.
- **Origin B — Relocation Service** (https://agent-sovereignty-origin-b.pages.dev): a relocation
  network, the single MCP write tool, the session-certificate endpoint and the
  publisher-funded inference proxy (Cloudflare Pages Functions).
- **Origin C — Transport Company** (https://agent-sovereignty-origin-c.pages.dev): the leaf
  peer that receives only the attenuated subset forwarded onward.

All scenario data is **synthetic**; no real personal data is present in the fixtures, the demo
or the repository.

## What it does (capabilities and behaviour)

- **Labels and policy.** Every field carries declared labels (`pii`, `internal`, `public`); a
  policy evaluates share and read hops synchronously. Nothing leaves for a peer unless the
  policy allows it (**`[G1]`** deny-by-default disclosure; tests `E2E-SCN-01`, `E2E-SCN-02`,
  `IT-FLOW-01`, `ADV-PEER-01`, `IT-CRY-10`).
- **Attenuation.** Delegation tokens are Biscuit tokens (`@biscuit-auth/biscuit-wasm` 0.6.0);
  every hop narrows and never widens (**`[G2]`** monotonic attenuation; `PT-ATT-01…03`,
  `ADV-PEER-01`, `IT-CRY-03`). The fixed chain A→B→C carries one real attenuation hop.
- **Deterministic enforcement.** The policy decision is made and enforced by code, not by the
  model (**`[G3]`**; `UT-DEC-01`, `UT-DEC-02`, `ADV-MODEL-01`, `IT-MED-01`).
- **Revocation.** A signed revocation list is checked fail-closed: revoked, stale, unreachable,
  malformed or `ttl`-less lists deny (**`[G4]`**; `IT-REV-03`, `UT-REV-01/04/06/07/08/09`,
  `IT-REV-05/08/09`).
- **Receipts.** Every decision produces an Ed25519-signed receipt that verifies offline
  (**`[G5]`**; `UT-RCP-01`, `IT-RCP-04`, `UT-RCP-02/03/05/06/08`).
- **Consent before write.** A write shows destination and arguments and requires confirmation;
  declining stops the turn with zero sends and releases the budget (**`[G6]`**; `E2E-SCN-05`,
  `UT-ACT-01`, `IT-MED-03`).
- **No observability leak.** The inspector, DOM, error surfaces and receipts hold no protected
  value (**`[G7]`**; `SEC-OBS-01/02/03`, `SEC-LLM-05`).
- **Complete mediation.** Runtime traffic crosses the layer's guards at the `fetch` catch-all
  and the instance surface (**`[G8]`**; `IT-CHOKE-01/02`, `IT-MED-01…09`, `UT-FC-01`,
  `IT-FC-02`).
- **Model context without labelled values.** The model sees opaque reference tokens resolved at
  the render sink; labels propagate conservatively (**`[G9]`** at the declared sinks only;
  `ADV-LLM-01`, `UT-LLM-02`, `ADV-LLM-03`, `UT-LLM-04`, `SEC-LLM-05`).
- **Publisher-funded inference with hard caps.** One proxy Function is the only holder of the
  provider key; a signed session token, hard caps (max 400 output tokens, 16,000 input tokens,
  8 turns, 6 tool calls), a per-IP counter, an atomic global daily budget counter in D1 checked
  before every provider call, a kill switch and the provider-side budget backstop refuse
  before any provider call (`UT-PROXY-01`, `IT-PROXY-02`, `UT-BUDGET-01`, `IT-BUDGET-02`). No
  API key exists in the client.
- **Session certificate confers no permission.** The endpoint authenticates a key, not a
  person; a freshly certified session with no grant is denied on every protected operation
  (`CRY-10`, `INV-26`, `IT-CRY-10`).
- **Inspection.** Origin A renders a single-turn timeline with each hop's labels, decision and
  receipt, and a decision list — with no protected value shown (`E2E-SCN-01`, `SEC-OBS-02`).

The complete guarantee → requirement → task → test matrix is machine-readable in
`scripts/guarantee-matrix.json` and checked by `node scripts/guarantee-matrix.mjs`; the
evidence-backed statement of each guarantee is in `docs/threat-model.md` §7.

## How it works

- `core/` is a dependency-free security library: label algebra, policy and write gate, Ed25519
  verification, pinned issuer keys, Biscuit attenuation tokens, revocation checks, signed
  receipts, an opaque value vault and observability sanitisation.
- `adapters/` attaches the core to the reference runtime through the instance surface and the
  `fetch` catch-all; it never edits the runtime bundle (runtime copies stay byte-identical to
  the vendored upstream, enforced by conformance check `CON-04`).
- `scenario/` holds the three static origins and their manifests, `links.json`,
  `*.network.json` / `.hocon` and fixtures. `functions/api/` holds the single serverless backend
  on origin B: `mcp.js` (one idempotent write tool), `session-certificate.js` and
  `inference/[[path]].js`.
- `scripts/` and `tests/` hold the offline suite (`pnpm test`: unit, integration, property,
  contract, adversarial — 300 tests), the offline conformance harness (42 checks), the live
  probes and the guarantee-matrix gate; `pnpm run test:e2e` drives browser flows separately.
- Live deployment: three Cloudflare Pages projects on the Free plan, each served at
  `<project>.pages.dev`, so three distinct HTTPS origins with no custom domain; secrets live
  only in the platform secret store as encrypted bindings read from `context.env`.

## Limits `[L1]`–`[L23]` (stated next to the claims)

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

## What we do not claim

No prompt-injection immunity (`[L3]`); no implicit-flow freedom or control-flow integrity
(`[L13]`); no tracking of values paraphrased in free text (`[L7]`); no global immediate
revocation for disconnected verifiers (`[L8]`); no protection against a compromised browser
(`[L5]`); no arbitrary writes without a durable replay store (`[L21]`); no account system or
person authentication (`[L20]`). Two matrix test ids are declared unresolved gaps
(`IT-RCP-07`, `SEC-LLM-06`) and are reported by the guarantee-matrix gate rather than hidden.

## Verify it yourself

- Offline: `pnpm install --frozen-lockfile`, `pnpm test` (300 offline tests), `node
  scripts/conformance.mjs` (42 checks), `node scripts/live-probes.mjs --self-test` (4 cases),
  `node scripts/guarantee-matrix.mjs` (gate), `node scripts/benchmark.mjs` (comparability
  descriptor; the report explicitly says `no-results-yet`).
- Live: `node scripts/live-probes.mjs --origin https://agent-sovereignty-origin-a.pages.dev
  --origin https://agent-sovereignty-origin-b.pages.dev --origin
  https://agent-sovereignty-origin-c.pages.dev` (33 checks), and
  `node scripts/freeze-probe.mjs --check` against the frozen digest list in
  `docs/evidence/T-051-freeze-digests.json`.
- Evidence pack: `docs/evidence/` (one file per completed task with observed commands and
  outputs), `docs/threat-model.md`, `docs/contracts.md`, `docs/decisions.md`,
  `docs/spec-baseline.md`.

## Links

- Origin A (Sovereign Wallet): https://agent-sovereignty-origin-a.pages.dev
- Origin B (Relocation Service): https://agent-sovereignty-origin-b.pages.dev
- Origin C (Transport Company): https://agent-sovereignty-origin-c.pages.dev
- Public source repository: https://github.com/IkerGLopez/agent-sovereignty
- Licence: MIT (`LICENSE`); third-party notices in `NOTICE`
