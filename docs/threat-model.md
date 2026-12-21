# Threat model — Agent Sovereignty (T-005)

Status: formalised 2026-12-16 from `plan.md` §6.6.1, §6.6.3 and §6.6.4 (extends them; nothing
new is claimed here). **Revised 2026-12-21 by T-043 in the light of the Phase 3–4 results:
every guarantee `[G1]`–`[G9]` is marked demonstrated with its observed evidence, the gaps
that remain, and its declared scope limits; `[G9]` is demonstrated only at declared sinks.
No new limit was found beyond `[L1]`–`[L23]`.** Evidence record:
`docs/evidence/T-043-threat-model-revision.md`.

The T-004 mediation proof of concept (`docs/evidence/T-004-mediation-poc.md`) settles
feasibility hypotheses `[H1]`–`[H3]` on the unmodified runtime and observes the
`effect === "write"` confirmation gap; the T-003 WebCrypto probe
(`docs/evidence/T-003-ed25519-webcrypto.md`) measures the `[L9]`/`[L17]` support floor.
Neither is a guarantee test; the guarantee demonstrations below rest on the observed passing
test runs recorded in `docs/evidence/`.

## 1. Actors

| Actor | Description | Trust level |
| --- | --- | --- |
| The person (principal) | Owner of the wallet and the policy | Trusted for policy authoring |
| Origin A agent | Runs in the person's browser | Semi-trusted; policy enforces |
| Origin B peer | Third-party site and agent, plus its MCP backend | Untrusted for disclosure; trusted only to be honest about its own identity, which the origin boundary pins |
| Origin C peer | Transport company | Untrusted for disclosure |
| Hostile peer network | Adversarial peer: tries to widen its permission, request a labelled field, or replay a receipt as a new authorisation | Hostile; must be defeated |
| Model provider | A declared recipient under the disclosure policy (`LLM-05`): sees the prompt and context sent to it. Trusted for availability only, not for confidentiality beyond what we send | Untrusted recipient; retention terms are contractual only |
| Issuing origin as key holder | Publishes its public key at a `.well-known` URL and its static revocation list | Trusted as the root of authority; its key is pinned on first use (`[L14]`) |
| Verifier | The browser core and the MCP validator | Trusted to enforce its own policy; its reach to the revocation source is bounded (`[L8]`) |
| Browser and extensions | Execution environment | Assumed out of our control: a compromised browser or extension is not protected against (`[L5]`) |

## 2. Assets

Labelled personal data; the policy; the publisher root private key and each session's ephemeral
private key; the **provider API key** of the publisher-funded inference proxy and the **spending
budget** it draws on (`[P2]`); the verifiable receipt chain; authority (the authorization itself);
the integrity of a decision and of the revocation list with its `serial`; the labelled-value
vault; the remote budget; the sequence and timing of tool calls.

## 3. Trust boundaries

Each of these is a mediation point (a crossing where policy is evaluated, or — for the
inference proxy — where cost caps are enforced):

- origin A ↔ origin B
- origin A ↔ origin C
- origin B ↔ its MCP backend
- browser ↔ model provider
- verifier ↔ revocation source
- verifier ↔ key-pinning endpoint (`.well-known`)
- session key ↔ the session-certificate endpoint on the serverless peer
- browser ↔ the publisher-funded inference proxy (a Cloudflare Pages Function, the only holder of
  the provider key, `[P2]`)

Every crossing is mediated by the policy point or by the MCP validator (`[CONST §2.V]`) — subject
to the feasibility finding in `[O1]` and the T-004 proof of concept. The inference proxy is a
**cost** boundary rather than a disclosure decision point: it enforces caps (`NFR-11`), not
policy, and it never makes a disclosure decision.

## 4. Attack surfaces

Manifest of a peer (untrusted input, tolerant parse); network definition of a peer (tolerant
parse); tool arguments; return data from a peer; peer origin rename; replayed receipt; replayed
invocation nonce or write nonce; revocation unavailability, staleness or rollback; a revocation
list signed by the wrong key or served from a third-party origin; a 302/307 redirect to an
unpermitted origin; concurrent operations racing the budget or the revocation state; an alternate
channel outside the fetch catch-all; a private key placed in a published artefact; error
messages; observability output; the prompt and model context; the render sink that substitutes a
reference for a value; the fetch wrapper itself (a catch-all is code the attacker can try to
reach); the published inference endpoint (a request crafted to exhaust the daily budget, to forge
or replay the short-lived session token, or to bypass a cap; `NFR-11`, `NFR-13`, `INV-27`).

## 5. Attack classes addressed

Unauthorised disclosure of a labelled field; privilege widening by a peer; replay of a valid
receipt or nonce as a new authorisation; downgrade by downgrading a label; leak through
logs/traces/errors/visualisations; a leak through the model context or a receipt digest; leak
through an "obvious" side channel we forgot to label; a peer that misreports what it received; a
stale or unreachable revocation source treated as valid.

## 6. Prompt injection and untrusted external content

External content — manifest of a peer, network definition, tool result, peer text — is treated as
data only, never as instruction. It is never passed to `eval`, never used to construct policy,
never followed as a directive. Prompt injection is not claimed to be solved (`[L3]`): a model that
has been injected can request a labelled field; the policy point refuses it and emits the receipt
(`ADV-MODEL-01`). Llama-style injection content in a peer's manifest cannot change our policy
because policy is loaded from our own artifacts and the peer's fields are read as data.

## 7. Declared guarantees (`[G#]`)

Each guarantee is marked **demonstrated** or **not demonstrated** on the observed Phase 3–4
evidence. Each names its backing requirements, its positive and negative tests (6.6.4), the
observed evidence record and any unresolved test-id gap, and the limits stated next to the
claim it bounds.

### `[G1]` Deny-by-default disclosure of labelled fields across origin boundaries

- Backing requirements: CORE-09, SEC-04.
- Planned tests: positive `E2E-SCN-01` (allowed field crosses); negative `E2E-SCN-02`,
  `IT-FLOW-01`, `ADV-PEER-01`, `IT-CRY-10` (a certified session with no grant is denied on every
  protected operation).
- Limits next to this claim: `[L1]` (no guarantee for the recipient's later behaviour),
  `[L2]` (nothing outside the mediation perimeter), `[L3]` (not prompt-injection immunity),
  `[L4]` (once data leaves the browser the guarantee ends), `[L5]` (compromised browser or
  extension), `[L6]` (public artifacts are not confidential), `[L7]` (labels do not track free
  text), `[L12]` (a value in a prompt is disclosed to the provider), `[L13]` (no implicit-flow
  freedom).
- Demonstrated? **demonstrated**. Positive: `E2E-SCN-01` (`tests/e2e/t-034-end-to-end.test.mjs`,
  `tests/e2e/t-031-origin-a-inspector.test.mjs`; observed browser runs recorded in
  `docs/evidence/T-031-origin-a-inspector.md`, `docs/evidence/T-034-end-to-end.md`, 2/2 and
  6/6 exit 0; under declaration-name resolution the id resolves only to the browser E2E suite —
  `tests/unit/t-030-scenario-fixtures.test.mjs`, `tests/unit/t-031-origin-a-page.test.mjs` and
  `tests/unit/t-034-e2e-wiring.test.mjs` name it in comments only). Negative:
  `ADV-PEER-01`
  (`tests/adversarial/adv-peer-01.test.mjs`, `tests/integration/att-adapter.test.mjs`),
  `IT-CRY-10` (`tests/integration/cry-10.test.mjs`,
  `tests/integration/t-035-cry-10-mcp-write.test.mjs`), observed in `pnpm test` and
  `docs/evidence/T-035-session-certificate.md`, `docs/evidence/T-040-adversarial.md`. Gaps:
  `IT-FLOW-01` is unresolved in the matrix (no test file names it; S-r makes `E2E-SCN-02` its
  integration-level carrier) and `E2E-SCN-02` is unresolved too (the flow is exercised at
  integration level by `IT-CHOKE-02` in `tests/integration/choke-02.test.mjs`, which names
  `E2E-SCN-02` only in a comment). Scope: disclosure across origin boundaries inside the mediation
  perimeter only; the limits above remain.

### `[G2]` Monotonic attenuation of delegated authority

- Backing requirements: CORE-04, SEC-05, CRY-02 (plus the delegation-token line, T-013/T-009).
- Planned tests: positive `PT-ATT-01` (narrowing accepted); negative `PT-ATT-02`, `PT-ATT-03`,
  `ADV-PEER-01`, `IT-CRY-03`.
- Limits next to this claim: `[L14]` (root key pinned on first use — TOFU on the first fetch),
  `[L10]` (a valid signature proves who said what, not that the decision was right),
  `[L9]`/`[L17]` (WebCrypto Ed25519 support floor, one primary browser), `[L8]` (revocation
  reach), `[L16]` (replay protection split by operation kind).
- Demonstrated? **demonstrated**. Positive: `PT-ATT-01`
  (`tests/property/attenuation.test.mjs`, `tests/property/attenuation-adapter.test.mjs`).
  Negative: `PT-ATT-02`, `PT-ATT-03` (same files), `ADV-PEER-01`
  (`tests/adversarial/adv-peer-01.test.mjs`, `tests/integration/att-adapter.test.mjs`),
  `IT-CRY-03` (`tests/integration/cry-03.test.mjs`). Observed in `pnpm test`,
  `docs/evidence/T-013-attenuation.md`, `docs/evidence/T-023-delegation-adapter.md`,
  `docs/evidence/T-040-adversarial.md`; the T-033 chain tests and `E2E-SCN-01` additionally
  observe a real single attenuation hop (`docs/evidence/T-033-origin-c-peer.md`,
  `docs/evidence/T-034-end-to-end.md`). Scope and limits above remain.

### `[G3]` Deterministic enforcement by the runtime where the model cannot widen a permission

- Backing requirements: CORE-01, CORE-03, SEC-03.
- Planned tests: positive `UT-DEC-02` (determinism of `mediate()`); negative `ADV-MODEL-01`,
  `IT-MED-01`.
- Limits next to this claim: `[L3]` (the model can be manipulated; only the policy point is
  enforced), `[L11]` (per-turn budgets are hardcoded), `[L5]` (compromised browser), `[L13]`
  (no implicit-flow freedom or control-flow integrity), `[L23]` (Free-plan CPU budget can fail
  closed at the platform edge).
- Demonstrated? **demonstrated**. Positive: `UT-DEC-02` (`tests/unit/policy.test.mjs`).
  Negative: `ADV-MODEL-01` (`tests/adversarial/adv-model-01.test.mjs`,
  `tests/adversarial/suite.test.mjs`), `IT-MED-01` (`tests/integration/med-01.test.mjs`).
  Observed in `pnpm test`, `docs/evidence/T-011-policy.md`,
  `docs/evidence/T-021-mediation-adapter.md`, `docs/evidence/T-040-adversarial.md`. Gaps
  (polarity discrepancies reported by `GUARANTEE-MATRIX-01`): `IT-MED-01` has declared negative
  polarity in §6.6.4 but is absent from the §6.8.8 test list; `UT-DEC-01` is in the §6.8.8
  list with no §6.6.4 polarity (both tests exist in `tests/integration/med-01.test.mjs` and
  `tests/unit/policy.test.mjs` and pass). Scope: deterministic enforcement at the policy point,
  not prompt-injection immunity (`[L3]`); limits above remain.

### `[G4]` Revocation that fails closed, with chain validity and status as separate predicates

- Backing requirements: CORE-05, SEC-07, REV-01…REV-09.
- Planned tests: positive `IT-REV-03` (active accepted); negative `UT-REV-01`, `UT-REV-04`,
  `IT-REV-05`, `UT-REV-06`, `UT-REV-07`, `UT-REV-08`, `IT-REV-08`, `UT-REV-09`, `IT-REV-09`.
- Limits next to this claim: `[L8]` (a disconnected verifier cannot learn of a revocation it
  never sees; bounded by expiry), `[L15]` (a dead static file denies everything — accepted
  availability cost), `[L16]` (replay: reads tolerate expiry-bounded replay; writes need an
  idempotent-by-construction operation or a durable store, else denied), `[L21]` (arbitrary
  writes denied without a durable replay store), `[L14]` (key pinned on first use),
  `[L9]`/`[L17]` (Ed25519 WebCrypto support floor).
- Demonstrated? **demonstrated**, with named test-id gaps. Negative: `UT-REV-01`,
  `UT-REV-04`, `UT-REV-06` (`tests/unit/revocation.test.mjs`), `UT-REV-07`, `UT-REV-08`
  (`tests/unit/revocation-list.test.mjs`), `IT-REV-08` (`tests/integration/rev-08.test.mjs`),
  `UT-REV-09` (`tests/unit/write-gate.test.mjs`), `IT-REV-09`
  (`tests/integration/rev-09.test.mjs`). Positive: the declared positive id `IT-REV-03` is
  unresolved in the matrix (no test file names it); the active-accepted behaviour is observed in
  `UT-REV-01` (`tests/unit/revocation.test.mjs`, both predicates pass with status active →
  `allow`) and in `IT-CRY-03` (`tests/integration/cry-03.test.mjs`, a chain that verifies
  offline is accepted), as recorded in the matrix resolution note. Observed in `pnpm test`,
  `docs/evidence/T-014-revocation.md`, `docs/evidence/T-018-revocation-list.md`,
  `docs/evidence/T-019-write-replay.md`, and live `IT-REV-09` checks in
  `docs/evidence/T-035-session-certificate.md` (11/11 exit 0). Gap: `IT-REV-05` is unresolved
  in the matrix (fail-closed unknown status exercised by `UT-REV-04` and `UT-REV-08`). Limits
  above remain (`[L8]`, `[L14]`, `[L15]`, `[L16]`, `[L21]`, `[L9]`/`[L17]`).

### `[G5]` A verifiable receipt with provenance for every decision, recording label names and never values

- Backing requirements: CORE-06, SEC-10, CORE-08, RCP-01…RCP-08.
- Planned tests: positive `UT-RCP-01`, `IT-RCP-04`; negative `UT-RCP-02`, `UT-RCP-03`,
  `UT-RCP-05`, `UT-RCP-06`, `IT-RCP-07`, `UT-RCP-08`.
- Limits next to this claim: `[L7]` (a receipt does not prove nothing left through free text),
  `[L10]` (a signature proves who said what, not that the decision was right), `[L13]` (no
  implicit-flow freedom), `[L16]` (expiry-bounded replay for reads; write replay rules),
  `[L9]`/`[L17]` (Ed25519 WebCrypto support floor).
- Demonstrated? **demonstrated**, with named test-id gaps. Positive: `UT-RCP-01`
  (`tests/unit/receipts.test.mjs`); `IT-RCP-04` is unresolved in the matrix (independent receipt
  verification exercised by `UT-RCP-01`). Negative: `UT-RCP-02`, `UT-RCP-03`, `UT-RCP-05`,
  `UT-RCP-06` (`tests/unit/receipts.test.mjs`), `UT-RCP-08` (`tests/unit/write-gate.test.mjs`);
  `IT-RCP-07` is unresolved in the matrix and no other test file names it — the gap stays
  reported. Observed in `pnpm test`, `docs/evidence/T-015-receipts.md`,
  `docs/evidence/T-019-write-replay.md`; signed verifiable receipts also observed in the
  browser runs of `docs/evidence/T-031-origin-a-inspector.md`,
  `docs/evidence/T-034-end-to-end.md`, `docs/evidence/T-040-adversarial.md`. Scope: receipt
  content and independent verification; limits above remain.

### `[G6]` Destination and arguments shown before any write or irreversible action

- Backing requirements: SEC-12 (`CON-09`).
- Planned tests: positive `E2E-SCN-05` (confirmation shown); negative `UT-ACT-01` (write
  without confirmation refused), `IT-MED-03` (plus the T-004 ladder-(a) surface: a wrapper on
  `engine.actions.execute` routes `effect === "write"` through `engine.onActionConfirm`;
  `docs/evidence/T-004-mediation-poc.md`).
- Limits next to this claim: `[L5]` (compromised browser), `[L19]` (declared unmediated
  channels, e.g. a navigation or form target outside the guard), `[L21]` (only writes idempotent
  by construction are performed), `[L11]` (hardcoded per-turn budgets).
- Demonstrated? **demonstrated**, with a named test-id gap. Negative: `UT-ACT-01`
  (`tests/unit/act-01.test.mjs`, write/irreversible declined, unset, throwing and malformed
  cases do not execute) and `IT-MED-03` (`tests/integration/med-03.test.mjs`, a write without
  confirmation does not execute). Positive: the declared positive id `E2E-SCN-05` is unresolved
  in the matrix (no test file names it; S-r keeps the id and runs the flow at integration level
  under `IT-MED-03`); confirmation shown before execution is observed in `IT-MED-03`
  (`tests/integration/med-03.test.mjs`, a confirmed write executes once with destination and
  arguments shown first) and `UT-ACT-01` (`tests/unit/act-01.test.mjs`, a write is confirmed
  with destination and arguments before it executes). Observed in `pnpm test`,
  `docs/evidence/T-022-consent-adapter.md`, `docs/evidence/T-034-end-to-end.md` (IT-MED-03/04
  5/5). Scope: wrapped `actions.execute` on the runtime instance; limits above remain.

### `[G7]` Observability artifacts never disclose protected information

- Backing requirements: CORE-07, SEC-09, RCP-03…RCP-05.
- Planned tests: positive `SEC-OBS-01` (clean trace); negative `SEC-OBS-02`, `SEC-OBS-03`,
  `SEC-LLM-05`.
- Limits next to this claim: `[L7]` (labels do not track free text), `[L13]` (implicit flows,
  covert signalling by placeholder choice, history accumulation, template framing at the render
  sink), `[L6]` (public artifacts), `[L12]` (a value in a prompt is disclosed to the provider).
- Demonstrated? **demonstrated**, with a named test-id gap. Positive: `SEC-OBS-01`
  (`tests/unit/observability.test.mjs`). Negative: `SEC-OBS-02` resolves only to the browser E2E
  suite (`tests/e2e/t-031-origin-a-inspector.test.mjs`, `tests/e2e/t-034-end-to-end.test.mjs`,
  observed in `docs/evidence/T-031-origin-a-inspector.md` and
  `docs/evidence/T-034-end-to-end.md`; the unit file `tests/unit/t-031-origin-a-page.test.mjs`
  exercises the DOM-snapshot claim but names `SEC-OBS-02` only in a comment), `SEC-LLM-05`
  (`tests/unit/sec-llm-05.test.mjs`);
  `SEC-OBS-03` is unresolved in the matrix (error-path sanitisation assertions live in
  `SEC-OBS-01` and `tests/adversarial/adv-model-01.test.mjs`, recorded in
  `docs/evidence/T-040-adversarial.md`). Observed in `pnpm test`,
  `docs/evidence/T-016-observability.md`, `docs/evidence/T-025-llm-guard.md`. Scope: declared
  observability sinks; limits above remain.

### `[G8]` Complete mediation with no alternate route inside the controlled perimeter

- Backing requirements: SEC-06, SEC-07, MED-01…MED-09.
- Planned tests: positive `IT-CHOKE-01`, `IT-CHOKE-02`; negative `IT-FC-02`, `UT-FC-01`,
  `IT-MED-06`, `IT-MED-07`, `IT-MED-08`, `IT-MED-09`.
- Feasibility: `[H1]`/`[H2]` were settled by the T-004 PoC on the unmodified runtime
  (pre-deny at `resolveRemote`/`resolveMcp`, response filtering at `registry.set`, consent hook;
  write confirmation observed to need the `engine.actions.execute` surface, ladder (a)). That is
  feasibility evidence, not a guarantee test.
- Limits next to this claim: `[L2]` (nothing outside the mediation perimeter), `[L5]`
  (compromised browser), `[L11]` (hardcoded per-turn budgets), `[L17]`/`[L9]` (browser support
  floor), `[L18]` (upstream MCP redirects followed without review; defended only at our fetch
  wrapper), `[L19]` (declared unmediated channels: sandbox worker internals, navigation/form
  target, captured native constructors, WebSocket/EventSource/sendBeacon/form target static rows,
  undeclared channels), `[L20]` (session certificate authenticates a key, not a person; confers
  no permission).
- Demonstrated? **demonstrated**, with polarity discrepancies named. Positive: `IT-CHOKE-01`
  (`tests/integration/choke-01.test.mjs`), `IT-CHOKE-02`
  (`tests/integration/choke-02.test.mjs`). Negative: `IT-FC-02`
  (`tests/integration/fc-02.test.mjs`), `IT-MED-06`
  (`tests/integration/med-06.test.mjs`), `IT-MED-07` (`tests/integration/med-07.test.mjs`),
  `IT-MED-08` (`tests/integration/med-08.test.mjs`), `IT-MED-09`
  (`tests/integration/med-09.test.mjs`). Observed in `pnpm test`,
  `docs/evidence/T-021-mediation-adapter.md`, `docs/evidence/T-024-fail-closed.md`,
  `docs/evidence/T-026-redirects-channels.md`, `docs/evidence/T-027-concurrency.md`. Gaps
  (polarity discrepancies reported by `GUARANTEE-MATRIX-01`): `IT-MED-01`, `IT-MED-02`,
  `IT-MED-03`, `IT-MED-04`, `IT-MED-05` are in the §6.8.8 test list with no positive/negative
  polarity in §6.6.4 (all exist in `tests/integration/med-01.test.mjs` … `med-05.test.mjs` and
  pass). `UT-FC-01` is unresolved in the matrix: `tests/unit/fc-01.test.mjs` exercises the
  fail-closed unit behaviour but names `UT-FC-01` only in its catalogue comment. Scope: inside the
  mediation perimeter; limits above remain (`[L2]`, `[L5]`, `[L11]`, `[L17]`/`[L9]`, `[L18]`,
  `[L19]`, `[L20]`).

### `[G9]` Explicit secrecy of labelled values in the model context

No labelled literal leaves in a prompt, and model text carries at least the join of its context
label.

- Backing requirements: LLM-01…LLM-06.
- Planned tests: positive `ADV-LLM-01`, `UT-LLM-02`; negative `ADV-LLM-03`, `UT-LLM-04`,
  `SEC-LLM-06`.
- Limits next to this claim: `[L1]` (recipient's later behaviour), `[L3]` (prompt injection is
  not solved), `[L6]` (public artifacts), `[L7]` (labels do not track free text), `[L12]` (a
  value placed in a prompt is disclosed to the provider; retention contractual only), `[L13]`
  (no implicit-flow freedom; residual attacks: inference from predicates and field names, covert
  signalling by placeholder choice, history accumulation, template framing at the render sink).
- Demonstrated? **demonstrated at declared sinks only**, with named gaps. Positive: `ADV-LLM-01`
  (`tests/integration/adv-llm-01.test.mjs`, `tests/adversarial/suite.test.mjs`,
  `tests/adversarial/run.mjs`), `UT-LLM-02` (`tests/unit/vault.test.mjs`). Negative:
  `ADV-LLM-03` (`tests/integration/adv-llm-03.test.mjs`, `tests/adversarial/suite.test.mjs`),
  `UT-LLM-04` (`tests/unit/vault.test.mjs`), `SEC-LLM-05` (`tests/unit/sec-llm-05.test.mjs`);
  `SEC-LLM-06` is unresolved in the matrix (no test file names it; the claim-scope sentence is
  documentation only: `docs/threat-model.md`, `docs/evidence/T-025-llm-guard.md`). Observed in
  `pnpm test`, `docs/evidence/T-025-llm-guard.md`, `docs/evidence/T-040-adversarial.md`;
  `E2E-SCN-06` observes the hostile model-output refusal in the browser
  (`docs/evidence/T-034-end-to-end.md`). Polarity discrepancy: `SEC-LLM-05` is listed in §6.8.8
  with no positive/negative polarity in §6.6.4. Scope limit: explicit secrecy at declared sinks
  only; free-text paraphrase or re-derivation has no test and no mechanism (`[L7]`, `[L13]`),
  and a value placed in a prompt is disclosed to the provider (`[L12]`).

## 8. Declared limits (`[L#]`) and the claims they bound

| Limit | Claim it bounds | Limit (verbatim from plan.md §6.6.3) |
| --- | --- | --- |
| `[L1]` | G1, G5, G9 | The system cannot guarantee the later behaviour of an untrusted external recipient once it has received information in cleartext |
| `[L2]` | G1, G8 | The system cannot guarantee anything about any communication channel outside the mediation perimeter |
| `[L3]` | G1, G3, G9 | It is not prompt-injection immunity; a model can be manipulated, only the policy point is enforced |
| `[L4]` | G1 | Once data leaves the browser, the guarantee ends |
| `[L5]` | G1, G3, G6, G8 | Nothing protects a compromised browser or browser extension |
| `[L6]` | G1, G7, G9 | The manifest and the network definition are public artifacts and MUST NOT be treated as confidential |
| `[L7]` | G1, G5, G7, G9 | Labels do not track information embedded in the model's free text. We do not claim to detect a value paraphrased or re-derived in free text; we claim explicit secrecy and non-interference at declared sinks only |
| `[L8]` | G2, G4 | Revocation is enforced only by verifiers that consult the issuing origin's revocation source. A disconnected verifier cannot learn of a revocation it never sees and is bounded by the capability's expiry. No global, immediate revocation is promised |
| `[L9]` | G2, G4, G5, G8 | Ed25519 support in WebCrypto is not universal across browsers (see `[P3]`); one primary browser is supported and tested, others degrade gracefully (`[L17]`). T-003 evidence: Chrome 159 and Firefox 152 passed the probe; Safari/mobile untested |
| `[L10]` | G2, G5 | A valid signature proves who said what, never that the decision was right (`[CONST §2.VII]`) |
| `[L11]` | G3, G6, G8 | Per-turn budgets are hardcoded; a scenario that does not fit is not defended by the layer |
| `[L12]` | G1, G7, G9 | A value placed in a prompt is disclosed to the model provider; provider retention is contractual only. Local inference is the only architecturally verifiable option (`LLM-05`) |
| `[L13]` | G1, G3, G5, G7, G9 | We do not claim implicit-flow freedom (order, timing, whether a tool ran), control-flow integrity (the plan is the model's own tool-call sequence), or that a receipt proves nothing left through free text. Residual attacks: inference from predicates and field names, covert signalling by placeholder choice, history accumulation, template framing at the render sink |
| `[L14]` | G2, G4 | The issuing origin's public key is pinned on first use from a `.well-known` URL; a verifier that has never seen the origin cannot distinguish the real key from an attacker's on that first fetch (`CRY-01`) |
| `[L15]` | G4 | Fail-closed revocation has an availability cost: an unreachable, expired or `ttl`-less revocation list denies every authorization — a dead static file denies everything. This is an accepted trade-off (`REV-04`) |
| `[L16]` | G2, G4, G5 | Replay protection is split by operation kind. A read tolerates expiry-bounded replay: the seen-nonce cache lives in module scope in the stateless serverless function, is lost on cold start, and the risk window is therefore the validity window. A write does not tolerate that: it requires a reachable durable replay store or an operation idempotent by construction keyed by the capability identifier, and is otherwise denied (`REV-09`). A stateless function cannot prevent replay inside the validity window without one of those two mechanisms, so expiry is the outer bound of the risk (`CRY-06`, `REV-09`) |
| `[L17]` | G2, G4, G5, G6, G8 | One primary demo browser is supported and tested end to end; other browsers degrade gracefully and are not guaranteed |
| `[L18]` | G8 | The upstream runtime follows MCP redirects without review (`[O10]`) and its module cannot be patched (`[D3]`). The layer defends at its own fetch wrapper (`redirect: "manual"`, re-evaluate the new origin as a new destination, deny when unpermitted, `MED-08`); a request that does not pass through the wrapper, or a redirect inside the runtime's own transport path that our wrapper never sees, is unmediated — that residual is this limit (`[L2]`) |
| `[L19]` | G1, G6, G8 | Declared unmediated channels. The layer mediates or refuses what it can see (6.8.2 disposition table), but it does not intercept: the internal channels of the coded-tool sandbox worker; a navigation or form target followed outside our guard; a channel opened by code that captured a native constructor before the layer installed its guard; `WebSocket`, `EventSource`, `navigator.sendBeacon` and a form target where no guard is installed (P0 carries them as static disposition rows with this limit, S-o, not as executed tests); and any channel the scenario does not declare. No guarantee is claimed for a channel outside the mediation perimeter (`[L2]`) |
| `[L20]` | G8, G1 (via `IT-CRY-10`) | The session certificate authenticates a key, not a person. There is no account system and no user authentication (`[CONST §1]`), so any browser can obtain a short-lived, narrowly scoped certificate for its own session key. It binds the session key to the publisher root for one origin and one action within a short expiry; it grants nothing beyond that and proves nothing about who is behind the browser (`CRY-08`) |
| `[L21]` | G4, G6 | Without a durable replay store (a database, out of scope by `[CONST §1]`), only writes that are idempotent by construction and keyed by the capability identifier can be performed; every other write is denied by construction (`REV-09`, S-k). The system therefore cannot perform an arbitrary write, and it says so instead of offering a best-effort window |
| `[L22]` | Inference proxy cost claim (`[P2]`, `NFR-11`, `NFR-13`; not a `[G#]`) | Abuse control of the publisher-funded proxy is application-level, not a hard platform limiter. On the Cloudflare Free plan, WAF rate limiting is one rule with a 10-second window, its counter lags a few seconds and is per data centre; Durable Objects and a strict cross-location limiter need a Worker and/or the paid plan (and a Durable Object cannot be created inside a Pages project, `[O12]`). Turnstile has a free plan but is not integrated in P0 (S-w). What actually bounds the spend is the atomic global daily counter checked before every provider call, the hard caps of `NFR-11` and the provider-side prepaid budget as the last backstop. The residual is the seconds of counter lag inside a single day, not an uncapped loop — that residual is this limit. The D1 binding behind that counter is scoped by `[D7]` to consumption control, budget enforcement and abuse prevention: it holds the counters and the budget reservation ledger only — never personal data, authorizations, credentials or conversations — and may not be extended to any other functionality without the owner's explicit approval — and its Free-tier limit of 100,000 row writes/day (`[O12]`) is part of this limit |
| `[L23]` | G3 and the deployment / availability claims (`SUB-QUOTA-01`) | Cloudflare Free-plan quota is a stated limit, not an assumption of infallibility (`[O11]`): Pages Functions count against the Workers quota — Free: 100,000 requests/day, 10 ms CPU per invocation, 50 subrequests per invocation — and guardrail limits apply. A launch-day traffic spike, or an invocation whose signature verification or certificate issuance exceeds the 10 ms CPU budget, would fail closed at the platform edge. No measurement of the CPU cost of Ed25519 verification or of certificate issuance inside a Pages Function exists yet; `SUB-QUOTA-01` reports the counts and the CPU limit is named as a risk (R21), not as solved |

### Declared limits recorded in evidence, not numbered in plan.md §6.6.3

These limits are implemented and observed in the evidence records; plan.md §6.6.3 has no `[L#]` for
them, so no `[L#]` is invented. They are stated in the evidence's own wording, with the evidence
record named beside each one.

- **State snapshot (MED-07, `docs/evidence/T-027-concurrency.md`).** The snapshot is **per install**
  (one `Engine` instance and its fetch wrapper); two installs do not share state. The revocation list
  is bounded to 512 entries and matches exactly (no patterns, no prefixes) on the five request fields
  (`intentId`, `destinationOrigin`, `operation`, `action`, `purpose`) — never a payload value. The
  storage guard of `adapters/enforcement/channels.js` keeps its own install-time policy snapshot;
  MED-07 is asserted on the mediation surfaces (`open`, `engine.resolveRemote`, `globalThis.fetch`,
  redirect hops).
- **Key custody storage guard (`docs/evidence/T-028-key-lifecycle.md`, `adapters/key-lifecycle/README.md`).**
  The storage guard wraps the objects it is handed (`[L5]`/`[L19]`); a storage API outside them is not
  intercepted, though the custody rule still keeps the key a non-extractable `CryptoKey`.

## 9. Evidence discipline

- Evidence for a claim is a reproducible command plus its observed output, stating what was
  checked, on which candidate and in which environment (`[CONST §4]`, plan §6.6.8). Evidence that
  does not exist is recorded as missing, not implied.
- The guarantee demonstrations above rest on the observed passing test runs recorded in
  `docs/evidence/` and the T-043 revision evidence
  (`docs/evidence/T-043-threat-model-revision.md`), including the gaps reported by
  `GUARANTEE-MATRIX-01` (unresolved test ids and polarity discrepancies). A guarantee is marked
  demonstrated only where both positive and negative evidence was observed; every residual gap
  is named beside the claim rather than hidden.
- The T-004 PoC result table (`docs/evidence/T-004-mediation-poc.md`) records the write
  confirmation gap observed with `engine.onActionConfirm` alone and the reachable surface
  (`engine.actions.execute`, ladder (a) of 6.4.12) that closes it without touching runtime
  modules. The PoC itself is feasibility evidence, not a guarantee test; `[G6]` and `[G8]` are
  marked demonstrated on the later test evidence above, not on the PoC.
